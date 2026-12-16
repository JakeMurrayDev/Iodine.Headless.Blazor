import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { delayCircuit } from './helpers/circuit';
import { Fixture } from './helpers/navigation';
import { isScrollLocked } from './helpers/scrollLock';
import { readDiagnostics } from './helpers/session';
import type { RenderMode } from './helpers/test';

/** One opened scenario page: its container and what the page reported while it ran. */
export interface Scenario {
  container: Locator;
  mode: RenderMode;
  /** The page's console errors, console warnings and uncaught exceptions so far. */
  problems: string[];
}

/** The Server circuit's one-way delays every scenario runs under, in milliseconds; WebAssembly runs the first alone. */
export const scenarioDelays = [0, 100] as const;

/**
 * The red check's tag (decision record 11) for a title of the suite, by what rc.2 (`f94dd56f`) did with it: one it passed is
 * coverage in the modes it passed, and one it failed proves the change.
 * @param same Whether rc.2 passed the title on every mode that runs it, or the one mode on which it did.
 */
export function sameOnRc2(same: boolean | RenderMode): { tag?: string } {
  return same === false ? {} : { tag: same === true ? '@coverage' : `@coverage-${same}` };
}

declare global {
  interface Window {
    scenarioListeners: { counts: Record<string, number> };
  }
}

/**
 * Counts the listeners on `window` and `document`, by target and type, from before the page's first script: what a closed
 * popup leaves behind is a count that grows with every cycle.
 */
async function countGlobalListeners(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counts: Record<string, number> = {};
    window.scenarioListeners = { counts };
    for (const [target, name] of [[window, 'window'], [document, 'document']] as const) {
      const live = new Map<string, Set<unknown>>();
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      const key = (type: string, options: unknown): string =>
        `${name}:${type}:${typeof options === 'object' && options !== null ? !!(options as AddEventListenerOptions).capture : !!options}`;
      const drop = (id: string, listener: unknown): void => {
        live.get(id)?.delete(listener);
        counts[id] = live.get(id)?.size ?? 0;
      };
      target.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        add(type, listener, options);
        if (typeof options === 'object' && options?.once) {
          return;
        }
        const id = key(type, options);
        (live.get(id) ?? live.set(id, new Set()).get(id)!).add(listener);
        counts[id] = live.get(id)!.size;
        if (typeof options === 'object') {
          options?.signal?.addEventListener('abort', () => drop(id, listener), { once: true });
        }
      }) as typeof target.addEventListener;
      target.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        remove(type, listener, options);
        drop(key(type, options), listener);
      }) as typeof target.removeEventListener;
    }
  });
}

/** The listeners on `window` and `document` now, by `target:type:capture`, without the types nothing listens to. */
export function globalListeners(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => Object.fromEntries(Object.entries(window.scenarioListeners.counts).filter(([, count]) => count > 0)));
}

/**
 * Opens a scenario and records everything the page complains about from its first script on.
 * @param options `query` is appended to the address; `delay` is the Server circuit's one-way delay in milliseconds;
 * `impatient` uses the page the moment it shows, instead of waiting until its parts listen; `popupFollowsScroll` expects
 * Firefox's advice about that (`SCROLL_LINKED_ADVICE`).
 */
export async function openScenario(
  page: Page,
  mode: RenderMode,
  name: string,
  options: { query?: string; delay?: number; path?: string; impatient?: boolean; popupFollowsScroll?: boolean } = {},
): Promise<Scenario> {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const expected = PLAYWRIGHT_LAYOUT_WARNING.test(message.text()) || (options.popupFollowsScroll && SCROLL_LINKED_ADVICE.test(message.text()));
    if ((message.type() === 'error' || message.type() === 'warning') && !expected) {
      problems.push(`console.${message.type()}: ${message.text()}`);
    }
  });
  countLoadingScripts(page);
  await countGlobalListeners(page);
  if (mode === 'server' && options.delay) {
    await delayCircuit(page, options.delay);
  }
  await page.goto(`${options.path ?? `/${mode}/${name}`}${options.query ?? ''}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  if (!options.impatient) {
    await partsListen(page);
  }
  return { container: page.locator(Fixture.container(name)), mode, problems };
}

/** Firefox's warning about a layout before the page has loaded, when the script that forced it is Playwright's own, not the page's. */
const PLAYWRIGHT_LAYOUT_WARNING = /^\[JavaScript Warning: "Layout was forced before the page was fully loaded\..*\{file: "debugger eval code"/s;

/**
 * Firefox's advice about an element moved from a scroll listener. Floating UI's `autoUpdate` keeps an open popup at its
 * anchor that way (`ancestorScroll`), in Base UI too, so a title that scrolls a list under an open popup expects it:
 * `popupFollowsScroll`. Any other message still counts as a problem there.
 */
const SCROLL_LINKED_ADVICE = /^\[JavaScript Warning: "This site appears to use a scroll-linked positioning effect\./;

// The library's scripts each page is still loading.
const loadingScripts = new WeakMap<Page, Set<Request>>();

function countLoadingScripts(page: Page): void {
  const loading = new Set<Request>();
  loadingScripts.set(page, loading);
  page.on('request', (request) => {
    if (request.url().includes('/_content/Iodine.Headless.Blazor/js/')) {
      loading.add(request);
    }
  });
  page.on('requestfinished', (request) => loading.delete(request));
  page.on('requestfailed', (request) => loading.delete(request));
}

/**
 * Waits until no more browser halves of the parts attach, which starts after the page shows them and takes two round trips
 * on Server: a key or a right click before that reaches nothing, as on any page whose scripts still load (ADR 01). A test is
 * faster than a person there; the titles about an impatient user pass `impatient` instead. The same holds for the first
 * popup of a page, whose scripts load as it opens: closed before they are there, it returns no focus.
 */
export async function partsListen(page: Page): Promise<void> {
  // A round trip through the renderer's queue: C# has run all that came before it. Without it a host that stood still for a
  // second looks like one with nothing left to attach.
  const answers = () =>
    page.evaluate(() => {
      const token = document.querySelector('[data-interactive="true"][data-session]')?.getAttribute('data-session');
      return token ? window.iodineFixture.diagnostics(token).then(() => true, () => false) : true;
    });
  const attached = () => page.evaluate(() => (globalThis as unknown as Record<symbol, Set<unknown> | undefined>)[Symbol.for('iodine.circuitHandles')]?.size);
  let before: number | undefined;
  let same = 0;
  await expect
    .poll(async () => {
      const last = before;
      const answered = await answers();
      before = await attached();
      same = answered && before === last && !loadingScripts.get(page)?.size ? same + 1 : 0;
      // A build without the count, which the red check runs the suite against, gets a fixed while instead. Two quiet
      // intervals: a part attaches a moment after its script has loaded.
      return before === undefined ? same > 5 : before > 0 && same > 1;
    }, { intervals: [100] })
    .toBe(true);
}

/**
 * Loads the scripts the first popup of a page loads as it opens. A title that presses keys at a fixed pace needs them there:
 * on a slow machine they come after the second key, and what a popup does without them is not what the title is about.
 */
export async function popupScripts(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(['popup', 'positioning', 'focus-manager', 'transitions'].map((name) => import(new URL(`_content/Iodine.Headless.Blazor/js/${name}.js`, document.baseURI).href))));
}

/** Asserts that the page and C# reported nothing: no console error or warning, no exception, no logged warning or error. */
export async function expectNoProblems(page: Page, scenario: Scenario): Promise<void> {
  const logged = (await readDiagnostics(page, scenario.mode, scenario.container)).filter((entry) => /Warning|Error|Critical/.test(entry.level));
  expect(logged, 'C# logged warnings or errors').toEqual([]);
  expect(scenario.problems, 'the page reported problems').toEqual([]);
  await expect(page.locator('#blazor-error-ui')).toBeHidden();
}

/**
 * Asserts that nothing an open popup put on the page is left: no visible portal content (the toast viewport's own excepted;
 * a closed Select keeps its hidden list mounted), no scroll lock, no element hidden from assistive technology or made inert
 * for a modal.
 */
export async function expectNoLeftovers(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        portals: [...document.querySelectorAll('[data-base-ui-portal]')]
          .filter((portal) => !portal.querySelector('.sc-toasts') && [...portal.querySelectorAll('*')].some((element) => element.checkVisibility({ visibilityProperty: true })))
          .map((portal) => portal.innerHTML.slice(0, 120)),
        marked: [...document.querySelectorAll('[data-base-ui-inert]')].map((element) => element.outerHTML.slice(0, 120)),
        hiddenRoots: [...document.body.children].filter((element) => element.getAttribute('aria-hidden') === 'true').map((element) => element.outerHTML.slice(0, 120)),
      })),
    )
    .toEqual({ portals: [], marked: [], hiddenRoots: [] });
  await expect.poll(() => isScrollLocked(page)).toBe(false);
}
