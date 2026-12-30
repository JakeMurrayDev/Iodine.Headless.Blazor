/// <reference types="node" />
import type { BrowserContext, Page } from '@playwright/test';
import { writeClipboard } from '../browser/helpers/clipboard';
import type { RenderMode } from '../browser/helpers/test';

/** A page of the fixture host, and what its cells start from. */
export interface Root {
  page: string;
  query?: Record<string, string>;
  /** The test id of the element that has the focus before the first step; `input` by default, `none` for no focus. */
  focus?: string;
  /** The value the page starts with, where the query's `defaultValue`, `defaultValues` or `value` doesn't say it. */
  start?: string;
  css?: string;
}

/** The time between two steps, the delay each way and the time the server's messages are joined for, in milliseconds. */
export type Speed = readonly [pace: number, delay: number, frame?: number];

/** What the page and C# hold once nothing more comes. */
export interface End {
  /** Each field by its test id, a checkbox as `on` or `off`. */
  fields: Record<string, string>;
  /** The fixture container's recorded callbacks and state. */
  records: Record<string, string>;
  chips: string;
  /** The data of each form as it was submitted, without the fields that have no name. */
  submits: string[];
  /** The data each form would send at the end: a value the page holds shows nowhere else. */
  holds: string[];
  /** The controls that say they are expanded, and the popups on the page. */
  open: string[];
  focus: string;
  errors: string[];
  /** A step that found nothing to act on. */
  note?: string;
  /** The presses that met something else than what they were aimed at, as the page had moved it since. */
  missed?: string[];
  log?: string[];
}

const KEYS: Record<string, string> = { A: 'ControlOrMeta+a', B: 'Backspace', D: 'ArrowDown', E: 'Escape', F: 'End', H: 'Home', L: 'ArrowLeft', N: 'Enter', R: 'ArrowRight', T: 'Tab', U: 'ArrowUp', X: 'Delete' };
const keyOf = (name: string): string => KEYS[name] ?? name;

interface Circuit {
  slow(delay: number, frame: number): void;
  /** When the last message passed. */
  last(): number;
  lose(what: 'report' | 'answer'): void;
  drop(): Promise<void>;
}

// The delay begins once the page has loaded, whose parts attach over many round trips. Messages keep their order.
async function connect(page: Page): Promise<Circuit> {
  let delay = 0;
  let frame = 0;
  let last = Date.now();
  let sockets = 0;
  let lost: 'report' | 'answer' | null = null;
  let close = (): void => {};
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    const own = ++sockets;
    let closed = false;
    // The connection that comes back loses nothing.
    lost = own > 1 ? null : lost;
    const later = (message: string | Buffer, wait: number, send: () => void): void => {
      last = message.length > 4 ? Date.now() + wait : last;
      setTimeout(() => (closed ? undefined : send()), wait);
    };
    close = () => {
      closed = true;
      void socket.close({ code: 1006 }).catch(() => socket.close());
      void server.close();
    };
    socket.onMessage((message) => (own === sockets && lost !== 'report' ? later(message, delay, () => server.send(message)) : undefined));
    let pending: Buffer[] = [];
    server.onMessage((message) => {
      if (own !== sockets || lost === 'answer') {
        return;
      }
      if (frame === 0 || typeof message === 'string') {
        later(message, delay, () => socket.send(message));
        return;
      }
      pending.push(message);
      if (pending.length === 1) {
        later(message, delay + frame, () => {
          const whole = Buffer.concat(pending);
          pending = [];
          socket.send(whole);
        });
      }
    });
  });
  return {
    slow(oneWay, joined) {
      delay = oneWay;
      frame = joined;
    },
    last: () => last,
    lose(what) {
      lost = what;
    },
    async drop() {
      const before = sockets;
      close();
      for (const limit = Date.now() + 15_000; sockets <= before && Date.now() < limit; ) {
        await page.waitForTimeout(50);
      }
      await page.locator('#components-reconnect-modal').waitFor({ state: 'hidden', timeout: 15_000 });
    },
  };
}

async function open(page: Page, mode: RenderMode, root: Root): Promise<void> {
  const late = process.env.COMPARISON_LATE;
  if (late) {
    await page.route(new RegExp(`/js/${late}[.][^/]*js$`), async (route) => {
      await new Promise((done) => setTimeout(done, 600));
      await route.continue().catch(() => undefined);
    });
  }
  await page.goto(`/${mode}/${root.page}?${new URLSearchParams(root.query)}`, { waitUntil: 'commit' });
  await page.locator('html[data-iodine-started]').waitFor({ state: 'attached', timeout: 90_000 });
  // With a script held back the keys come before a trigger's handles do; else the person finds the page loaded.
  const ready = `[data-fixture="${root.page}"][data-interactive="true"]:not([data-attached="false"])${late ? '' : ':not([data-trigger-attached="false"])'}`;
  await page.locator(ready).waitFor({ state: 'attached', timeout: 90_000 });
  if (root.css) {
    await page.addStyleTag({ content: root.css });
  }
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const start = performance.now();
    const nameOf = (target: EventTarget | null): string => (target instanceof Element ? (target.getAttribute('data-testid') ?? target.getAttribute('aria-label') ?? target.textContent!.slice(0, 20)) : '');
    const seen = { at: start, submits: [] as string[], log: [] as string[], missed: [] as string[], aim: null as [step: string, element: Element, name: string] | null, nameOf };
    (window as unknown as { seen: typeof seen }).seen = seen;
    const note = (text: string): void => {
      seen.at = performance.now();
      seen.log.push(`${Math.round(seen.at - start)} ${text}`);
    };
    // A page that submits for real would leave; what matters is what the form held as the browser would send it, so behind every
    // other listener: the library holds a submission back in the window's capture phase, and asks for it again.
    window.addEventListener('submit', (event) => {
      const data = [...new FormData(event.target as HTMLFormElement).entries()].map(([name, value]) => `${name}=${String(value)}`).join('&');
      const texts = [...(event.target as HTMLFormElement).querySelectorAll('input:not([type=checkbox]):not([type=radio]), textarea')].map((field) => (field as HTMLInputElement).value).join(',');
      seen.submits.push(data);
      note(`submit ${data}|${texts}`);
      event.preventDefault();
    });
    for (const type of ['keydown', 'click', 'focusin'] as const) {
      window.addEventListener(type, (event) => note(`${type} ${event instanceof KeyboardEvent ? `${event.key} ` : ''}${event.isTrusted ? '' : '(made) '}${nameOf(event.target)}`), true);
    }
    // A mouse is aimed and then pressed, and the page can move or change what is there in between.
    window.addEventListener('pointerdown', (event) => {
      // Without a `@key` the element stays and says something else.
      if (seen.aim !== null && (!event.composedPath().includes(seen.aim[1]) || nameOf(seen.aim[1]) !== seen.aim[2])) {
        seen.missed.push(`${nameOf((event.target as Element).closest('[role=option], [role^=menuitem], button, input') ?? event.target)} for ${seen.aim[0]}`);
      }
      seen.aim = null;
    }, true);
    let state = '';
    const sample = (): void => {
      const fixture = document.querySelector('[data-fixture]')!;
      const now = [
        ...[...fixture.attributes].filter(({ name }) => name.startsWith('data-') && name !== 'data-sync').map(({ name, value }) => `${name.slice(5)}=${value}`),
        ...[...document.querySelectorAll('input, textarea')].map((field) => `"${(field as HTMLInputElement).value}"`),
        ...[...document.querySelectorAll('[aria-expanded=true], [data-highlighted], [data-open]')].map((element) => `${nameOf(element)}${element.hasAttribute('data-highlighted') ? '*' : '+'}`),
      ].join(' ');
      if (now !== state) {
        state = now;
        note(now);
      }
      requestAnimationFrame(sample);
    };
    sample();
  });
}

async function read(page: Page, errors: readonly string[], log: boolean): Promise<End> {
  const end = await page.evaluate((withLog) => {
    const seen = (window as unknown as { seen: { submits: string[]; log: string[]; missed: string[] } }).seen;
    const nameOf = (element: Element): string => element.getAttribute('data-testid') ?? element.getAttribute('aria-label') ?? element.textContent!.slice(0, 20);
    // What says who renders the page and whether it is ready, and what only follows an open or a highlight.
    const own = new Set(['data-fixture', 'data-interactive', 'data-attached', 'data-trigger-attached', 'data-sync', 'data-renderer', 'data-session', 'data-development-warnings', 'data-highlights', 'data-open-change-completes']);
    const active = document.activeElement;
    return {
      fields: Object.fromEntries([...document.querySelectorAll('input, textarea')].filter((field) => field.hasAttribute('data-testid')).map((field) => {
        const input = field as HTMLInputElement;
        return [input.getAttribute('data-testid')!, input.type === 'checkbox' || input.type === 'radio' ? (input.checked ? 'on' : 'off') : input.value];
      })),
      records: Object.fromEntries([...document.querySelector('[data-fixture]')!.attributes].filter(({ name }) => name.startsWith('data-') && !own.has(name)).map(({ name, value }) => [name.slice(5), value])),
      chips: [...document.querySelectorAll('[aria-label^="Remove "]')].map((chip) => chip.getAttribute('aria-label')!.slice(7)).join(','),
      submits: seen.submits,
      holds: [...document.forms].map((form) => new URLSearchParams([...new FormData(form)].map(([name, value]) => [name, String(value)])).toString()),
      open: [...document.querySelectorAll('[aria-expanded=true], [role=menu][data-open], [role=dialog][data-open]')].map(nameOf),
      focus: active === null || active === document.body ? '' : nameOf(active),
      ...(seen.missed.length > 0 ? { missed: seen.missed } : {}),
      ...(withLog ? { log: seen.log } : {}),
    };
  }, log);
  return { ...end, errors: [...errors] };
}

/** The middle of what a step after `@` acts on. A box without a size, such as a checkbox without styles, takes no press. */
async function pointAt(page: Page, kind: string, name: string): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(([what, label]) => {
    const all = (selector: string): Element[] => [...document.querySelectorAll(selector)];
    const element =
      what === 'remove' ? all(`[aria-label="Remove ${label}"]`)[0]
      : what === 'chip' ? all(`[aria-label="${label}"]`)[0]
      : what === 'item' ? all('[role=option], [role^=menuitem]').find((item) => item.textContent!.trim() === label)
      : all(`[data-testid="${label}"]`)[0];
    const box = element?.getBoundingClientRect();
    const { seen } = window as unknown as { seen: { aim: unknown; nameOf(element: Element): string } };
    seen.aim = element ? [`${what}:${label}`, element, seen.nameOf(element)] : null;
    return box && box.width > 0 && box.height > 0 ? { x: what === 'chip' ? box.x + 4 : box.x + box.width / 2, y: box.y + box.height / 2 } : null;
  }, [kind, name] as const);
  if (point === null) {
    throw new Error(`nothing at ${kind}:${name}`);
  }
  return point;
}

async function hold(page: Page, key: string, until: () => Promise<boolean>): Promise<void> {
  const began = Date.now();
  await page.keyboard.down(key);
  for (let next = began + 33; Date.now() - began < 6_000 && !(await until()); next += 33) {
    await page.waitForTimeout(Math.max(0, next - Date.now()));
    await page.keyboard.down(key);
  }
  await page.keyboard.up(key);
}

async function act(page: Page, mode: RenderMode, step: string, circuit: Circuit, quiet: () => Promise<void>): Promise<void> {
  if (!step.startsWith('@')) {
    await page.keyboard.press(keyOf(step));
    return;
  }
  const [what = '', first = '', second = ''] = step.slice(1).split(':');
  const devtools = async (method: 'Input.dispatchDragEvent' | 'Input.imeSetComposition' | 'Input.insertText' | 'Input.synthesizeTapGesture', parameters: object): Promise<void> => {
    const session = await page.context().newCDPSession(page);
    await session.send(method, parameters as never);
    await session.detach();
  };
  const tap = async (kind: string): Promise<void> => {
    const { x, y } = await pointAt(page, kind, first);
    await devtools('Input.synthesizeTapGesture', { x: Math.round(x), y: Math.round(y), gestureSourceType: 'touch', duration: 40 });
  };
  switch (what) {
    case 'click': case 'remove': case 'item': case 'chip': {
      const { x, y } = await pointAt(page, what, first);
      await page.mouse.click(x, y);
      break;
    }
    case 'tap': await tap('click'); break;
    case 'tapitem': await tap('item'); break;
    case 'tapremove': await tap('remove'); break;
    case 'call': await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click(), first); break;
    case 'focus': await page.getByTestId(first).focus(); break;
    case 'wait': await page.waitForTimeout(Number(first)); break;
    case 'quiet': await quiet(); break;
    case 'paste': await writeClipboard(page, first); await page.keyboard.press('ControlOrMeta+v'); break;
    case 'compose': await devtools('Input.imeSetComposition', { text: first, selectionStart: first.length, selectionEnd: first.length }); break;
    case 'commit': await devtools('Input.insertText', { text: first }); break;
    case 'droptext': {
      const { x, y } = await pointAt(page, 'click', 'input');
      const data = { items: [{ mimeType: 'text/plain', data: first }], dragOperationsMask: 1 };
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await devtools('Input.dispatchDragEvent', { type, x, y, data });
      }
      break;
    }
    case 'hold': {
      const ends = Date.now() + Number(second);
      await hold(page, keyOf(first), () => Promise.resolve(Date.now() >= ends));
      break;
    }
    case 'holdto':
      await hold(page, keyOf(first), () => page.evaluate((goal) => (/^\d+$/.test(goal) ? document.querySelectorAll('[aria-label^="Remove "]').length <= Number(goal) : document.querySelector('[data-highlighted]')?.textContent?.trim() === goal), second));
      break;
    case 'lose': if (mode === 'server') circuit.lose(first as 'report' | 'answer'); break;
    case 'disconnect': if (mode === 'server') await circuit.drop(); break;
    default: throw new Error(`unknown step ${step}`);
  }
}

/** Runs one sequence on a page of its own and returns what it ends on. */
export async function runCell(context: BrowserContext, mode: RenderMode, root: Root, steps: string, [pace, delay, frame = 0]: Speed, log = false): Promise<End> {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 200)));
  page.on('console', (message) => (message.type() === 'error' ? errors.push(message.text().slice(0, 200)) : undefined));
  // A page's scripts, whose arrival starts what waits for them.
  let loading = 0;
  let loaded = Date.now();
  const isScript = (url: string): boolean => /\/js\/.*\.js$/.test(url);
  page.on('request', (request) => void (loading += isScript(request.url()) ? 1 : 0));
  for (const ends of ['requestfinished', 'requestfailed'] as const) {
    page.on(ends as 'requestfinished', (request) => {
      if (isScript(request.url())) {
        loading -= 1;
        loaded = Date.now();
      }
    });
  }
  try {
    const circuit = await connect(page);
    await open(page, mode, root);
    circuit.slow(mode === 'server' ? delay : 0, mode === 'server' ? frame : 0);
    // Nothing has moved on the page, no message has passed and no script has come for a round trip and more.
    const quiet = async (): Promise<void> => {
      const need = mode === 'server' ? 2 * delay + frame + 350 : 350;
      for (const limit = Date.now() + 15_000; Date.now() < limit; ) {
        const still = await page.evaluate(() => performance.now() - (window as unknown as { seen: { at: number } }).seen.at);
        const left = loading > 0 ? need : need - Math.min(still, Date.now() - loaded, mode === 'server' ? Date.now() - circuit.last() : still);
        if (left <= 0) {
          return;
        }
        await page.waitForTimeout(Math.max(30, left));
      }
    };
    if (root.focus !== 'none') {
      await page.getByTestId(root.focus ?? 'input').focus();
    }
    const notes: string[] = [];
    const list = steps.split(' ');
    for (const [index, step] of list.entries()) {
      try {
        await act(page, mode, step, circuit, quiet);
      } catch (error) {
        notes.push(String(error).slice(0, 100));
      }
      if (index < list.length - 1 && !/^@(wait|quiet)/.test(step)) {
        await page.waitForTimeout(pace);
      }
    }
    await quiet();
    // A key that waits can act long after the page looks still.
    await page.waitForTimeout(steps.includes('@disconnect') ? 9_000 : 700);
    await quiet();
    return { ...(await read(page, errors, log)), ...(notes.length > 0 ? { note: notes.join('; ') } : {}) };
  } finally {
    await page.close();
  }
}
