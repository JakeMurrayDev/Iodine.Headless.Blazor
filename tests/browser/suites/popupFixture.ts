import { type Locator, type Page } from '@playwright/test';
import { expect, Fixture, fixtureUrl, type RenderMode } from '../helpers';

// The fixture contract the shared popup suites read (ADR 06 Amendments 2026-10-27, design point 7 of M4 track 1): a page
// inheriting PopupSuiteFixtureBase takes the root's props from its query and renders the root's callbacks on its container
// (`data-open-changes`: space-separated `open:reason` entries; `data-open-change-completes`: space-separated booleans;
// `data-attached` once every handle attached; `data-sync` counting the sync button). Documented in tests/browser/CONTEXT.md.

/** A query option of a popup suite fixture. */
export type PopupFixtureOptions = Record<string, string | number | boolean | undefined>;

/** Opens a popup suite fixture with options and waits until it is interactive and attached. */
export async function gotoPopupFixture(page: Page, mode: RenderMode, name: string, options: PopupFixtureOptions = {}): Promise<Locator> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) {
      query.set(key, String(value));
    }
  }

  const search = query.toString();
  await page.goto(search ? `${fixtureUrl(mode, name)}?${search}` : fixtureUrl(mode, name), { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.container(name));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  return fixture;
}

// A click on a family's fixture control (the barrier, a controlled `open`, a phase, the root's mount, the handle's calls)
// is an outside press, which the family's dismissal answers by closing: under intentional mode (FLT-PTR-28) even a
// press-less `detail: 1` click counts once a primary `pointerdown` happened while open. Base UI changes the same things
// through `rerender` and direct handle calls, which touch no DOM. A control carrying `data-key-control` takes a dispatched
// Shift keydown instead, which no dismissal mode reads and which moves no focus (gap 11 of M4 track 5, settled by the
// orchestrator 2026-10-28); track 1's test-only host, whose dismissal ignores outside presses, keeps the click.
function activateControl(element: Element): void {
  if (element.hasAttribute('data-key-control')) {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
  } else {
    (element as HTMLElement).click();
  }
}

/** Activates a fixture control: a Shift keydown when it carries `data-key-control`, else Playwright's click. */
export async function pressControl(control: Locator): Promise<void> {
  if ((await control.getAttribute('data-key-control')) !== null) {
    await control.evaluate(activateControl);
  } else {
    await control.click();
  }
}

/** Activates a fixture control in the page, never moving focus: a Shift keydown when it carries `data-key-control`, else a DOM click. */
export async function pressInPage(control: Locator): Promise<void> {
  await control.evaluate(activateControl);
}

/**
 * A barrier: presses the fixture's sync button and waits for C# to count it. Server processes one circuit's events in
 * order (ADR-04/1) and WebAssembly synchronously, so every event dispatched before has reached C# afterwards.
 */
export async function settle(fixture: Locator): Promise<void> {
  const before = Number(await fixture.getAttribute('data-sync'));
  await fixture.locator('[data-sync-button]').evaluate(activateControl);
  await expect(fixture).toHaveAttribute('data-sync', String(before + 1));
}

/**
 * Waits until one of a module's handles is on an element. On WebAssembly the scripts of a page's first popup, and those of a page that has just
 * loaded on a busy computer, can arrive after the element shows: a key or a move before that finds nothing to answer it (known limitations).
 * @param element The element.
 * @param handles The descriptions of the symbols the module keeps the handles under.
 */
export async function waitForHandle(element: Locator, ...handles: string[]): Promise<void> {
  await expect
    .poll(() => element.evaluate((node, names) => Object.getOwnPropertySymbols(node).some((symbol) => names.includes(symbol.description ?? '')), handles))
    .toBe(true);
}

/** The root's recorded open changes, as `open:reason` entries. */
export async function openChanges(fixture: Locator): Promise<string[]> {
  return splitList(await fixture.getAttribute('data-open-changes'));
}

/** The root's recorded completions. */
export async function openChangeCompletes(fixture: Locator): Promise<string[]> {
  return splitList(await fixture.getAttribute('data-open-change-completes'));
}

/** Sets a controlled root's `open` through the fixture's `[data-set-open]` buttons, as the suite's rerender does. */
export async function setRootOpen(fixture: Locator, open: boolean): Promise<void> {
  await pressControl(fixture.locator(`[data-set-open="${open}"]`));
}

/** What the page saw when an animation started on an element: the marker the animation titles assert (ADR 06 §2). */
export interface AnimationStartRecord {
  name: string;
  endingStyle: boolean;
  visible: boolean;
  completes: string;
}

/**
 * Records every `animationstart` in the page from now on, with the element's `data-ending-style`, its visibility and the
 * fixture's recorded completions at that moment, so a state that lasts one animation is witnessed by a record, never by a
 * poll of the live style.
 */
export async function recordAnimationStarts(page: Page, fixtureName: string): Promise<void> {
  await page.evaluate((name) => {
    const records: AnimationStartRecord[] = [];
    (window as unknown as { popupAnimationStarts: AnimationStartRecord[] }).popupAnimationStarts = records;
    document.addEventListener(
      'animationstart',
      (event) => {
        const target = event.target as HTMLElement;
        records.push({
          name: (event as AnimationEvent).animationName,
          endingStyle: target.hasAttribute('data-ending-style'),
          visible: target.checkVisibility(),
          completes: document.querySelector(`[data-fixture="${name}"]`)?.getAttribute('data-open-change-completes') ?? '',
        });
      },
      true,
    );
  }, fixtureName);
}

/** The animation starts recorded since recordAnimationStarts. */
export function animationStarts(page: Page): Promise<AnimationStartRecord[]> {
  return page.evaluate(() => (window as unknown as { popupAnimationStarts?: AnimationStartRecord[] }).popupAnimationStarts ?? []);
}

/** A popup's (open, transition status), as Base UI's `onState` sees it; `transitionStatus` is absent while idle. */
export interface TransitionStateRecord {
  open: boolean;
  transitionStatus?: 'starting' | 'ending';
}

/**
 * Records, from the page's first script on, each change of the (open, transition status) of the element with the test id:
 * its first render (its insertion, a portal's move included) and every later change of its open and transition attributes,
 * deduplicated as Base UI's `onState` is. Call it before the page is opened. Each record is read in a microtask queued after
 * the checkpoint's observers, so the `transitions` module's writes of the same checkpoint are in it (issue 153); the
 * insertion of an element its handle has not attached yet records what C# rendered.
 */
export async function recordTransitionStates(page: Page, testId: string): Promise<{ states: () => Promise<TransitionStateRecord[]>; clear: () => Promise<void> }> {
  await page.addInitScript((id) => {
    const states: { open: boolean; transitionStatus?: string }[] = [];
    (window as unknown as { transitionStates: typeof states }).transitionStates = states;
    const selector = `[data-testid="${id}"]`;
    const record = (element: Element) => {
      if (!element.isConnected) {
        return;
      }
      const transitionStatus = element.hasAttribute('data-starting-style') ? 'starting' : element.hasAttribute('data-ending-style') ? 'ending' : undefined;
      const state = transitionStatus === undefined ? { open: element.hasAttribute('data-open') } : { open: element.hasAttribute('data-open'), transitionStatus };
      const previous = states.at(-1);
      if (previous?.open !== state.open || previous?.transitionStatus !== state.transitionStatus) {
        states.push(state);
      }
    };
    new MutationObserver((records) => {
      for (const entry of records) {
        if (entry.type === 'attributes') {
          const target = entry.target as Element;
          if (target.matches(selector)) {
            queueMicrotask(() => record(target));
          }
          continue;
        }
        for (const node of entry.addedNodes) {
          const element = node instanceof Element ? (node.matches(selector) ? node : node.querySelector(selector)) : null;
          if (element !== null) {
            queueMicrotask(() => record(element));
          }
        }
      }
    }).observe(document, { attributes: true, childList: true, subtree: true, attributeFilter: ['data-open', 'data-closed', 'data-starting-style', 'data-ending-style'] });
  }, testId);
  return {
    states: () => page.evaluate(() => (window as unknown as { transitionStates: TransitionStateRecord[] }).transitionStates),
    clear: () => page.evaluate(() => {
      (window as unknown as { transitionStates: unknown[] }).transitionStates.length = 0;
    }),
  };
}

function splitList(value: string | null): string[] {
  return value ? value.split(' ').filter(Boolean) : [];
}
