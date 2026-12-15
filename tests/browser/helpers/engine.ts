import type { BrowserContext, CDPSession, Locator, Page } from '@playwright/test';

// The gaps between Playwright's Firefox and WebKit and the browsers they stand for, filled so that a title written for
// Chromium drives the same library path there (the cross-browser projects, tests/browser/cross-browser.ts). Each fill
// replaces something only the automated build lacks; none changes what the library sees in a real Firefox or Safari.
// Chromium gets none of them.

/** Runs in the page, before any of its scripts. */
function fillGaps(): void {
  // Playwright's WebKit moves the mouse with events whose `movementX` and `movementY` are always 0. Safari reports the
  // distance, and the library drops a WebKit move of no distance on a list (Base UI's `isStationaryWebKitPointer`, a list
  // that scrolls under a resting pointer), so no hover would ever highlight an item. The distance is the difference of
  // the event's position in the viewport from the last one of its type, so a move under a resting pointer still reports 0
  // (not of its screen position: headless WebKit's `screenY` falls as the pointer goes down).
  if (CSS.supports('-webkit-backdrop-filter:none')) {
    const distances = new WeakMap<Event, { movementX: number; movementY: number }>();
    const last: Record<string, { x: number; y: number }> = {};
    for (const type of ['pointermove', 'mousemove']) {
      window.addEventListener(type, (event) => {
        if (event.isTrusted) {
          const { clientX: x, clientY: y } = event as MouseEvent;
          const from = last[type] ?? { x: 0, y: 0 };
          distances.set(event, { movementX: x - from.x, movementY: y - from.y });
          last[type] = { x, y };
        }
      }, { capture: true, passive: true });
    }
    for (const name of ['movementX', 'movementY'] as const) {
      const native = Object.getOwnPropertyDescriptor(MouseEvent.prototype, name)!;
      Object.defineProperty(MouseEvent.prototype, name, {
        ...native,
        get(this: MouseEvent): number {
          return distances.get(this)?.[name] ?? (native.get!.call(this) as number);
        },
      });
    }
  }

  // A title that dispatches its own paste puts the text in the event's `clipboardData`. Firefox's constructor gives the
  // event an empty one; a real paste there carries the text, as everywhere.
  const data = new DataTransfer();
  data.setData('text/plain', 'probe');
  if (new ClipboardEvent('paste', { clipboardData: data }).clipboardData?.getData('text/plain') !== 'probe') {
    const Native = window.ClipboardEvent;
    window.ClipboardEvent = class extends Native {
      constructor(type: string, init: ClipboardEventInit = {}) {
        super(type, init);
        Object.defineProperty(this, 'clipboardData', { configurable: true, value: init.clipboardData ?? null });
      }
    };
  }

  // A title that dispatches its own touches builds them with `new Touch()` and `new TouchEvent()`. Desktop Firefox has
  // neither (Firefox for Android has both) and Safari refuses the first (its own touches come from the system alone).
  // The stand-ins carry the same fields; the library reads an event's fields and never its constructor.
  try {
    new Touch({ identifier: 0, target: document });
  } catch {
    const page = window as unknown as Record<string, unknown>;
    page['Touch'] = class Touch {
      constructor(init: TouchInit) {
        Object.assign(this, { clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, radiusX: 0, radiusY: 0, rotationAngle: 0, force: 0 }, init);
      }
    };
    page['TouchEvent'] = class TouchEvent extends UIEvent {
      constructor(type: string, init: TouchEventInit = {}) {
        super(type, init);
        const fields = { touches: [], targetTouches: [], changedTouches: [], altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
        for (const [name, fallback] of Object.entries(fields)) {
          Object.defineProperty(this, name, { value: (init as Record<string, unknown>)[name] ?? fallback });
        }
      }
    };
  }

  // The fingers of `dispatchTouches` and the elements that capture them. The browser knows only its own pointers, and throws
  // for the capture of any other.
  const FIRST_POINTER = 1000;
  const down = new Map<number, unknown>();
  const captured = new Map<number, Element>();
  (window as unknown as Record<string, unknown>)['iodineTouch'] = { down, captured, FIRST_POINTER };
  const ours = (pointer: number) => down.has(pointer - FIRST_POINTER);
  const native = { set: Element.prototype.setPointerCapture, has: Element.prototype.hasPointerCapture, release: Element.prototype.releasePointerCapture };
  Element.prototype.setPointerCapture = function (pointer) {
    ours(pointer) ? captured.set(pointer, this) : native.set.call(this, pointer);
  };
  Element.prototype.hasPointerCapture = function (pointer) {
    return ours(pointer) ? captured.get(pointer) === this : native.has.call(this, pointer);
  };
  Element.prototype.releasePointerCapture = function (pointer) {
    ours(pointer) ? captured.delete(pointer) : native.release.call(this, pointer);
  };
}

type TouchEventName = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel';

/**
 * Runs in the page: one `Input.dispatchTouchEvent`, as Chromium turns it into events. Each finger sends its pointer event and
 * then the touch event, to the element it went down on, and a lift that never moved the compatibility mouse events and the
 * click, whose `mousedown` focuses what a finger would. The events are untrusted: they scroll and pan nothing.
 */
async function dispatchTouches({ type, points }: { type: TouchEventName; points: { x: number; y: number; id?: number }[] }): Promise<void> {
  interface Finger { id: number; x: number; y: number; from: { x: number; y: number }; target: Element; moved: boolean; prevented: boolean; noMouse: boolean }
  const TAP_SLOP = 15;
  const { down, captured, FIRST_POINTER } = (window as unknown as { iodineTouch: { down: Map<number, Finger>; captured: Map<number, Element>; FIRST_POINTER: number } }).iodineTouch;
  const hit = (x: number, y: number): Element => {
    let element = document.elementFromPoint(x, y) ?? document.documentElement;
    for (let inner = element.shadowRoot?.elementFromPoint(x, y); inner && inner !== element; inner = element.shadowRoot?.elementFromPoint(x, y)) {
      element = inner;
    }
    return element;
  };
  const shared = { bubbles: true, cancelable: true, composed: true, view: window };

  const pointer = (name: string, finger: Finger, pressed: boolean): boolean => {
    const pointerId = FIRST_POINTER + finger.id;
    const init = { ...shared, pointerId, pointerType: 'touch', isPrimary: finger.id === 0, clientX: finger.x, clientY: finger.y, screenX: finger.x, screenY: finger.y, width: 1, height: 1 };
    return (captured.get(pointerId) ?? hit(finger.x, finger.y)).dispatchEvent(
      new PointerEvent(name, { ...init, cancelable: name !== 'pointercancel', button: name === 'pointermove' ? -1 : 0, buttons: pressed ? 1 : 0, pressure: pressed ? 0.5 : 0 }),
    );
  };
  const touches = (name: string, changed: Finger[], remaining: Finger[]): void => {
    const touch = ({ id, x, y, target }: Finger) =>
      new Touch({ identifier: id, target, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY, screenX: x, screenY: y });
    for (const target of new Set(changed.map((finger) => finger.target))) {
      const on = (fingers: Finger[]) => fingers.filter((finger) => finger.target === target).map(touch);
      const event = new TouchEvent(name, { ...shared, cancelable: name !== 'touchcancel', touches: remaining.map(touch), targetTouches: on(remaining), changedTouches: on(changed) });
      if (!target.dispatchEvent(event)) {
        changed.forEach((finger) => (finger.prevented ||= finger.target === target));
      }
    }
  };

  // A press focuses the closest element that takes the focus from a mouse (in Safari a button, a link or a check box only with
  // a `tabindex`), without a visible focus, and takes it from the focused element where there is none.
  const always = '[tabindex], [contenteditable], select, textarea';
  const takesFocus = CSS.supports('-webkit-backdrop-filter:none')
    ? `${always}, input:not([type="button"], [type="checkbox"], [type="radio"], [type="range"], [type="reset"], [type="submit"])`
    : `${always}, a[href], button, input`;
  const focusPressed = (pressed: Element): void => {
    let element: Element | null = pressed;
    while (element && !element.matches(`:is(${takesFocus}):not(:disabled)`)) {
      element = element.parentElement ?? (element.getRootNode() as Partial<ShadowRoot>).host ?? null;
    }
    const focused = document.activeElement as HTMLElement | null;
    element ? (element as HTMLElement).focus({ preventScroll: true, focusVisible: false } as FocusOptions) : focused?.blur();
  };

  if (type === 'touchStart') {
    const started = points.map(({ x, y, id }, index) => ({ id: id ?? index, x, y })).filter(({ id }) => !down.has(id));
    const fingers = started.map((point) => ({ ...point, from: { x: point.x, y: point.y }, target: hit(point.x, point.y), moved: false, prevented: false, noMouse: false }));
    for (const finger of fingers) {
      down.set(finger.id, finger);
      captured.set(FIRST_POINTER + finger.id, finger.target);
      finger.noMouse = !pointer('pointerdown', finger, true);
    }
    touches('touchstart', fingers, [...down.values()]);
  } else if (type === 'touchMove') {
    const moved = points.flatMap(({ x, y, id }, index) => {
      const finger = down.get(id ?? index);
      if (!finger || (finger.x === x && finger.y === y)) {
        return [];
      }
      return [Object.assign(finger, { x, y, moved: finger.moved || Math.hypot(x - finger.from.x, y - finger.from.y) > TAP_SLOP })];
    });
    moved.forEach((finger) => pointer('pointermove', finger, true));
    touches('touchmove', moved, [...down.values()]);
  } else {
    // The named fingers lift, or all of them.
    const lifted = points.length > 0 ? points.flatMap(({ id }, index) => down.get(id ?? index) ?? []) : [...down.values()];
    const cancelled = type === 'touchCancel';
    for (const finger of lifted) {
      pointer(cancelled ? 'pointercancel' : 'pointerup', finger, false);
      captured.delete(FIRST_POINTER + finger.id);
      down.delete(finger.id);
    }
    touches(cancelled ? 'touchcancel' : 'touchend', lifted, [...down.values()]);
    const [finger] = lifted;
    if (!cancelled && lifted.length === 1 && down.size === 0 && finger && !finger.moved && !finger.prevented) {
      const target = hit(finger.x, finger.y);
      const init = { ...shared, clientX: finger.x, clientY: finger.y, button: 0, detail: 1 };
      if (!finger.noMouse) {
        target.dispatchEvent(new MouseEvent('mousemove', { ...init, detail: 0 }));
        if (target.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }))) {
          focusPressed(target);
        }
        target.dispatchEvent(new MouseEvent('mouseup', init));
      }
      target.dispatchEvent(new PointerEvent('click', { ...init, pointerId: FIRST_POINTER + finger.id, pointerType: 'touch', isPrimary: true }));
    }
  }
  // The protocol answers once the page has handled the touch, a frame later, so the `scroll` event of what a listener scrolled
  // comes before the next touch. An animation of no element ends with the frame whatever the titles' clock.
  const frame = new Animation(new KeyframeEffect(null, null, 1));
  frame.play();
  await frame.finished;
}

/**
 * The part of a DevTools session a touch title needs, for the engines without the protocol: its touches, dispatched in the
 * page. Any other command fails by name, so a title that needs one is excluded for it (`devtools`).
 */
function touchSession(page: Page): Pick<CDPSession, 'send' | 'detach'> {
  const send = async (method: string, params?: { type: TouchEventName; touchPoints: { x: number; y: number; id?: number }[] }): Promise<void> => {
    if (method === 'Input.dispatchTouchEvent') {
      await page.evaluate(dispatchTouches, { type: params!.type, points: params!.touchPoints });
    } else if (method !== 'Emulation.setTouchEmulationEnabled') {
      throw new Error(`${method}: only Chromium has the DevTools protocol`);
    }
  };
  return { send: send as unknown as CDPSession['send'], detach: async () => {} };
}

/** Fills the engine's gaps on every page the context opens from now on. */
export async function fillEngineGaps(context: BrowserContext): Promise<void> {
  context.newCDPSession = async (page) => touchSession(page as Page) as CDPSession;
  await context.addInitScript(fillGaps);
}

const patched = new WeakSet<object>();

/**
 * Makes a title's Tab reach every control in WebKit on macOS. There, as in Safari with its default settings, Tab stops at
 * text fields and lists only, and Option+Tab at every control; the macOS setting Keyboard navigation (and Safari's "Press
 * Tab to highlight each item on a webpage") lets Tab do it. Playwright can turn on neither, so the titles' Tab becomes
 * Option+Tab, the key a Safari user presses to reach a button. The page sees `altKey` true.
 */
export function tabThroughControls(page: Page): void {
  const withOption = (key: string): string => (/^(Shift\+)?Tab$/.test(key) ? `Alt+${key}` : key);
  for (const owner of [page.keyboard, Object.getPrototypeOf(page.locator('html')) as Pick<Locator, 'press'>]) {
    if (!patched.has(owner)) {
      patched.add(owner);
      const press = owner.press as (key: string, options?: { delay?: number }) => Promise<void>;
      owner.press = function (this: unknown, key: string, options?: { delay?: number }) {
        return press.call(this, withOption(key), options);
      };
    }
  }
}
