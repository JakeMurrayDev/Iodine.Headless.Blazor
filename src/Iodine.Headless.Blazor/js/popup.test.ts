// L3 (ADR 06 §1): the `popup` module in jsdom against the fake twin (M4 track 5, issue 125). usePopupViewport.test.tsx's
// three titles verbatim (PSH-ALG-13, PSH-DOM-07); port titles for the Viewport's clone and its choreography, auto-resize
// with stubbed sizes (the Tabs `layout()` precedent), the internal backdrop's cut-out, the anchored lock's width test, the
// trigger-change report and the composite keys' stop (a mark for the composites around the popup since 2026-12-01). Each
// case builds the DOM C# renders and attaches as the twin would.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

// `positioning`'s reader stands in for an attached Positioner: the rendered physical side is the attribute the test sets.
const placementReads = vi.hoisted(() => ({ count: 0 }));
const named = vi.hoisted(() => ({ calls: [] as { token: string; element: Element }[] }));
// The session's one close in flight (`claimSessionClose`), claimed and released by the trigger guards' close.
const claims = vi.hoisted(() => ({ claimed: 0, released: 0 }));
// The reports handed to `awaitSessionAnswer`, which ends the claim of one the connection lost.
const watched = vi.hoisted(() => [] as { token: string; delivery: { received: boolean } }[]);
// The interactions session the Viewport reads its active trigger from (design point 13.13): one stub for every token.
const session = vi.hoisted(() => ({
  token: 'session',
  open: true,
  floatingElement: null as HTMLElement | null,
  domReferenceElement: null as Element | null,
  triggerElements: { elements: () => document.querySelectorAll('button') },
  references: 0,
  listeners: new Set<() => void>(),
  subscribePositionReference(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  },
  // The session's event bus: the open change a commit relays (`openchange`).
  handlers: new Map<string, Set<(data: unknown) => void>>(),
  events: {
    on(event: string, handler: (data: unknown) => void) {
      const all = session.handlers.get(event) ?? new Set();
      all.add(handler);
      session.handlers.set(event, all);
    },
    off(event: string, handler: (data: unknown) => void) {
      session.handlers.get(event)?.delete(handler);
    },
    emit(event: string, data?: unknown) {
      for (const handler of [...(session.handlers.get(event) ?? [])]) {
        handler(data);
      }
    },
  },
}));
const opens = vi.hoisted(() => new Set<(opened: typeof session) => void>());
vi.mock('./interactions', () => ({
  setNextTabStop: () => {},
  holdTabBackBehindLeave: () => {},
  onSessionOpened: (listener: (opened: typeof session) => void) => {
    opens.add(listener);
    return () => {
      opens.delete(listener);
    };
  },
  getSession: (token: string) => (token === session.token ? session : { token }),
  acquireSession: () => {
    session.references += 1;
    return session;
  },
  releaseSession: () => {
    session.references -= 1;
  },
  nameRelayTrigger: (target: { token: string }, element: Element) => named.calls.push({ token: target.token, element }),
  awaitSessionAnswer: (target: { token: string }, _channel: unknown, delivery: { received: boolean }) => watched.push({ token: target.token, delivery }),
  claimSessionClose: () => {
    claims.claimed += 1;
    return () => {
      claims.released += 1;
    };
  },
}));
vi.mock('./positioning', () => ({
  readPlacement: (element: Element) => {
    placementReads.count += 1;
    return element.hasAttribute('data-unattached') ? null : { physicalSide: element.getAttribute('data-physical-side') ?? 'bottom', isPositioned: true };
  },
}));

const {
  TRIGGER_CHANGE_REPORT,
  VIEWPORT_REPORT,
  attach,
  calculateRelativePosition,
  cutoutPolygon,
  getActivationDirection,
  getPopupAnchoringStyles,
  touchOpenLocksScroll,
} = await import('./popup');
import type { Offset, PopupGuardFocus, PopupOptions, PopupViewportReport } from './popup';
import { compositeKeyBoundaryOf } from './dom';
import { focusFromGuard } from './focus-manager';
import { resetScrollLockForTest, scrollLockCount } from './scroll-lock';
import { resetFrameScheduler } from './transitions';
import { registerShadowRoot, type TwinHandle } from './twin';

let frames: FrameRequestCallback[] = [];
const handles: TwinHandle[] = [];

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
});

afterEach(() => {
  session.domReferenceElement = null;
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  resetFrameScheduler();
  resetScrollLockForTest();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function flushFrames(): void {
  const pending = frames;
  frames = [];
  for (const frame of pending) {
    frame(performance.now());
  }
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function withRect(element: HTMLElement, left: number, top: number, width: number, height: number): HTMLElement {
  element.getBoundingClientRect = () => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
  return element;
}

function withSize(element: HTMLElement, size: { width: number; height: number }): void {
  Object.defineProperty(element, 'offsetWidth', { configurable: true, get: () => size.width });
  Object.defineProperty(element, 'offsetHeight', { configurable: true, get: () => size.height });
}

function attachTo(element: HTMLElement, options: PopupOptions, twin: FakeTwin): TwinHandle {
  const handle = attach(element, JSON.stringify(options), twin.twin);
  handles.push(handle);
  return handle;
}

interface RenderedViewport {
  positioner: HTMLElement;
  popup: HTMLElement;
  viewport: HTMLElement;
  triggers: HTMLElement[];
  size: { width: number; height: number };
}

/** Renders what C# renders: two triggers, the positioner, the popup and the viewport over `[data-current]`. */
function renderViewport(): RenderedViewport {
  const triggers = [withRect(document.createElement('button'), 0, 0, 100, 50), withRect(document.createElement('button'), 200, 100, 100, 50)];
  triggers.forEach((trigger, index) => {
    trigger.id = `trigger-${index + 1}`;
    document.body.appendChild(trigger);
  });
  const positioner = document.createElement('div');
  positioner.setAttribute('data-open', '');
  positioner.setAttribute('data-side', 'bottom');
  const popup = document.createElement('div');
  popup.id = 'popup';
  popup.setAttribute('data-open', '');
  const viewport = document.createElement('div');
  viewport.appendChild(current('One'));
  popup.appendChild(viewport);
  positioner.appendChild(popup);
  document.body.appendChild(positioner);
  const size = { width: 120, height: 40 };
  withSize(popup, size);
  return { positioner, popup, viewport, triggers, size };
}

function current(text: string): HTMLElement {
  const container = document.createElement('div');
  container.setAttribute('data-current', '');
  const span = document.createElement('span');
  span.textContent = text;
  container.appendChild(span);
  return container;
}

/** Opens the popup on a trigger as C# renders it: `aria-expanded` and `aria-controls` on the active trigger only, and the session's reference. */
function activate(rendered: RenderedViewport, index: number): void {
  session.domReferenceElement = rendered.triggers[index] ?? null;
  activateAttributes(rendered, index);
}

/** C#'s batch for a new active trigger, before the session's reference follows (issue 176): the triggers' attributes only. */
function activateAttributes(rendered: RenderedViewport, index: number): void {
  rendered.triggers.forEach((trigger, i) => {
    if (i === index) {
      trigger.setAttribute('data-popup-open', '');
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', 'popup');
    } else {
      trigger.removeAttribute('data-popup-open');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
    }
  });
}

/** The session's reference moving on its own update, after C#'s batch (issue 176): it notifies its position listeners. */
function moveReference(element: Element | null): void {
  session.domReferenceElement = element;
  for (const listener of [...session.listeners]) {
    listener();
  }
}

/** C#'s keyed remount of `[data-current]`, applied in one batch with the triggers' attributes. */
function remount(rendered: RenderedViewport, text: string): HTMLElement {
  const next = current(text);
  rendered.viewport.querySelector('[data-current]')!.remove();
  rendered.viewport.appendChild(next);
  return next;
}

const openViewport = { sessionToken: 'session', viewport: { open: true, popupId: 'popup' } };

/** C#'s close or reopen of a kept popup, with the update that follows its batch. */
function setOpen(rendered: RenderedViewport, handle: TwinHandle, open: boolean): void {
  rendered.popup.toggleAttribute('data-open', open);
  handle.update(JSON.stringify({ ...openViewport, viewport: { ...openViewport.viewport, open } }));
}

describe('getActivationDirection', () => {
  it('returns undefined without an offset', () => {
    expect(getActivationDirection(null)).toBe(undefined);
  });

  it.each([
    { offset: { horizontal: 100, vertical: 100 }, expected: ['right', 'down'] },
    { offset: { horizontal: -100, vertical: -100 }, expected: ['left', 'up'] },
    { offset: { horizontal: 100, vertical: -100 }, expected: ['right', 'up'] },
    { offset: { horizontal: -100, vertical: 100 }, expected: ['left', 'down'] },
    { offset: { horizontal: 100, vertical: 0 }, expected: ['right'] },
    { offset: { horizontal: -100, vertical: 0 }, expected: ['left'] },
    { offset: { horizontal: 0, vertical: 100 }, expected: ['down'] },
    { offset: { horizontal: 0, vertical: -100 }, expected: ['up'] },
    { offset: { horizontal: 0, vertical: 0 }, expected: [] },
    { offset: { horizontal: 5, vertical: 5 }, expected: [] },
    { offset: { horizontal: -5, vertical: -5 }, expected: [] },
    { offset: { horizontal: 5.5, vertical: -5.5 }, expected: ['right', 'up'] },
    { offset: { horizontal: 6, vertical: 6 }, expected: ['right', 'down'] },
    { offset: { horizontal: -6, vertical: -6 }, expected: ['left', 'up'] },
  ] satisfies Array<{ offset: Offset; expected: string[] }>)('returns [$expected] for $offset.horizontal, $offset.vertical', ({ offset, expected }) => {
    expect(getActivationDirection(offset)?.split(' ').filter(Boolean)).toEqual(expected);
  });
});

describe('calculateRelativePosition', () => {
  function element([left, top, width, height]: readonly [number, number, number, number]): HTMLElement {
    return withRect(document.createElement('div'), left, top, width, height);
  }

  it.each([
    { name: 'measures from the previous trigger to the new one', from: [0, 0, 100, 50], to: [200, 100, 100, 50], expected: { horizontal: 200, vertical: 100 } },
    { name: 'is negative when the new trigger is up and to the left', from: [200, 100, 100, 50], to: [0, 0, 100, 50], expected: { horizontal: -200, vertical: -100 } },
    { name: 'compares centers, not corners, of differently sized triggers', from: [0, 0, 100, 50], to: [10, 0, 20, 10], expected: { horizontal: -30, vertical: -20 } },
    { name: 'is zero for triggers that share a center', from: [0, 0, 100, 100], to: [25, 25, 50, 50], expected: { horizontal: 0, vertical: 0 } },
  ] as const)('$name', ({ from, to, expected }) => {
    expect(calculateRelativePosition(element(from), element(to))).toEqual(expected);
  });
});

describe.each([false, true])('the viewport (synchronous: %s)', (synchronous) => {
  it('port: a move between triggers while open clones the removed content into [data-previous] and reports the direction', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);

    activate(rendered, 1);
    const next = remount(rendered, 'Two');
    await settle();

    const previous = rendered.viewport.firstElementChild as HTMLElement;
    expect(previous.hasAttribute('data-previous')).toBe(true);
    expect(previous.hasAttribute('inert')).toBe(true);
    expect(previous.style.position).toBe('absolute');
    expect(previous.textContent).toBe('One');
    expect(rendered.viewport.lastElementChild).toBe(next);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');
    expect(rendered.viewport.hasAttribute('data-transitioning')).toBe(true);
    expect(twin.reported<PopupViewportReport>(VIEWPORT_REPORT).at(-1)).toEqual({ activationDirection: 'right down', transitioning: true });
  });

  it('port: a Viewport whose triggers render no aria-controls still reports the activation direction', async () => {
    const rendered = renderViewport();
    session.domReferenceElement = rendered.triggers[0]!;
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);

    // Tooltip's and PreviewCard's triggers carry neither aria-expanded nor aria-controls (TIP-ARIA-02/05, PRV-ARIA-02).
    session.domReferenceElement = rendered.triggers[1]!;
    remount(rendered, 'Two');
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('One');
    expect(twin.reported<PopupViewportReport>(VIEWPORT_REPORT).at(-1)).toEqual({ activationDirection: 'right down', transitioning: true });
  });

  it('port: a move between triggers inside a shadow root clones the removed content', async () => {
    const rendered = renderViewport();
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.attachShadow({ mode: 'open' }).append(...rendered.triggers, rendered.positioner);
    activate(rendered, 0);
    attachTo(rendered.viewport, openViewport, createFakeTwin({ synchronous }));

    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('One');
  });

  it('port: an update that arrives before the mutation records (WebAssembly) still clones the removed content', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    const handle = attachTo(rendered.viewport, openViewport, twin);

    // WebAssembly applies the render batches and C#'s after-render update in one task, before the observer's microtask.
    activate(rendered, 1);
    remount(rendered, 'Two');
    handle.update(JSON.stringify({ sessionToken: 'session', viewport: { open: true, popupId: 'popup', contentVersion: 1 } }));
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('One');
  });

  it('port: the starting style moves to an ending style over a frame, and the previous content leaves once the current one settles', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);

    activate(rendered, 1);
    const next = remount(rendered, 'Two');
    await settle();
    const previous = rendered.viewport.querySelector('[data-previous]')!;
    expect(next.hasAttribute('data-starting-style')).toBe(true);
    expect(previous.hasAttribute('data-ending-style')).toBe(false);

    flushFrames();
    expect(next.hasAttribute('data-starting-style')).toBe(false);
    expect(previous.hasAttribute('data-ending-style')).toBe(true);

    // Animations are disabled, so the watcher settles at once.
    flushFrames();
    await settle();
    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);
    expect(rendered.viewport.hasAttribute('data-transitioning')).toBe(false);
    expect(twin.reported<PopupViewportReport>(VIEWPORT_REPORT).at(-1)).toEqual({ activationDirection: 'right down', transitioning: false });
  });

  // Issue 176: on Server under latency the remount's measurement resolved the inserted previous container only under its
  // `display: none`, so the ending style the next frame set started no exit transition.
  it('port: the frame that sets the ending style first resolves the shown previous container without it', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    attachTo(rendered.viewport, openViewport, createFakeTwin({ synchronous }));

    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]')!;
    const resolved: Array<{ ending: boolean; display: string }> = [];
    const getComputedStyle = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      if (element === previous) {
        resolved.push({ ending: previous.hasAttribute('data-ending-style'), display: previous.style.display });
      }
      return getComputedStyle(element, pseudo);
    });
    try {
      flushFrames();
    } finally {
      spy.mockRestore();
    }

    expect(previous.hasAttribute('data-ending-style')).toBe(true);
    expect(resolved).toEqual([{ ending: false, display: '' }]);
  });

  // Gap 19's residual (M4 track 6, settled by the orchestrator 2026-10-29, option (i')): on Server a hand-off that flips
  // the side brings the flip a message after the content batch, and on both modes it lands after the morph started. The
  // measurement's overrides (`display: none` on [data-previous], `transition: none` on [data-current]) would cut the morph
  // short, so the new side's anchoring applies at once and only the measurement, which a side change does not alter,
  // waits for the morph's cleanup.
  it('port: a side change during a morph re-anchors at once and re-measures at the morph\'s cleanup', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    attachTo(rendered.viewport, openViewport, createFakeTwin({ synchronous }));
    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]')!;
    let previousStyleWrites = 0;
    const observer = new MutationObserver((records) => {
      previousStyleWrites += records.length;
    });
    observer.observe(previous, { attributes: true, attributeFilter: ['style'] });
    placementReads.count = 0;

    rendered.positioner.setAttribute('data-physical-side', 'top');
    rendered.positioner.setAttribute('data-side', 'top');
    await settle();

    expect(rendered.popup.style.position).toBe('absolute');
    expect(rendered.popup.style.bottom).toBe('0px');
    expect(previousStyleWrites).toBe(0);
    expect(placementReads.count).toBe(1);

    flushFrames();
    flushFrames();
    await settle();
    observer.disconnect();

    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);
    expect(placementReads.count).toBe(2);
  });

  // Issue 142 (PR 419): on Server C#'s update carrying a lagging payload's content version can land after the frame that
  // started the remounted container's transition. Its measurement's overrides (`transition: none` on [data-current],
  // `display: none` on [data-previous]) would cancel the running morph, so, as gap 19's side change, it waits for the
  // morph's cleanup; the remount's own task measured the new content already.
  it('port: a content version update during a morph measures at the morph\'s cleanup, not over the running transitions (issue 142)', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const handle = attachTo(rendered.viewport, openViewport, createFakeTwin({ synchronous }));
    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    const late = remount(rendered, 'Two, ready');
    await settle();
    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]')!;
    let containerStyleWrites = 0;
    const observer = new MutationObserver((records) => {
      containerStyleWrites += records.length;
    });
    observer.observe(late, { attributes: true, attributeFilter: ['style'] });
    observer.observe(previous, { attributes: true, attributeFilter: ['style'] });
    placementReads.count = 0;

    handle.update(JSON.stringify({ ...openViewport, viewport: { ...openViewport.viewport, contentVersion: 1 } }));
    await settle();

    expect(containerStyleWrites).toBe(0);
    expect(placementReads.count).toBe(0);

    flushFrames();
    flushFrames();
    await settle();
    observer.disconnect();

    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);
    expect(placementReads.count).toBe(1);
  });

  // Audit F3 (2026-12-01): a morph the reference's move starts after the remount (issue 176) is measured at once, as a morph
  // the batch starts is: its previous container takes the popup's size from before the remount, and the popup resizes from
  // it. It waited for C#'s next update, which on Server under latency can land after the morph has finished, leaving the
  // previous container unsized (the viewport suite's "creates morphing containers during transitions" at 150 ms one way).
  // A content version update then follows issue 142's deferral for a measured morph.
  it('port: a morph the reference\'s move starts after the remount is measured at once from the size before the remount (issue 176)', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const handle = attachTo(rendered.viewport, openViewport, createFakeTwin({ synchronous }));
    activateAttributes(rendered, 1);
    rendered.size.width = 200;
    rendered.size.height = 60;
    remount(rendered, 'Two');
    await settle();
    moveReference(rendered.triggers[1]!);
    await settle();

    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]')!;
    expect(previous.style.getPropertyValue('--popup-width')).toBe('120px');
    expect(previous.style.getPropertyValue('--popup-height')).toBe('40px');
    expect(rendered.popup.style.getPropertyValue('--popup-width')).toBe('120px');
    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('200px');

    placementReads.count = 0;
    handle.update(JSON.stringify({ ...openViewport, viewport: { ...openViewport.viewport, contentVersion: 1 } }));
    await settle();
    expect(placementReads.count).toBe(0);
    expect(previous.style.getPropertyValue('--popup-width')).toBe('120px');
  });

  it('port: a remount without a move (a lagging payload) keeps the previous content first and restarts the choreography', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);
    activate(rendered, 1);
    remount(rendered, 'Two, stale');
    await settle();

    const late = remount(rendered, 'Two');
    await settle();

    const previous = rendered.viewport.firstElementChild!;
    expect(previous.hasAttribute('data-previous')).toBe(true);
    expect(previous.textContent).toBe('One');
    expect(rendered.viewport.lastElementChild).toBe(late);
    expect(late.hasAttribute('data-starting-style')).toBe(true);
  });

  // Issue 176 (PSH-STA-30, PSH-ANI-09/10): on Server the remount's batch can land while the session's reference is still
  // the old trigger, and the reference moves a message later; the morph starts then, once, from the old trigger, with the
  // content the remount replaced.
  it('port: a reference that moves after the remount starts the morph once, from the old trigger, with the replaced content', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);

    activateAttributes(rendered, 1);
    const next = remount(rendered, 'Two');
    await settle();
    moveReference(rendered.triggers[1]!);
    await settle();

    const previous = rendered.viewport.firstElementChild as HTMLElement;
    expect(previous.hasAttribute('data-previous')).toBe(true);
    expect(previous.textContent).toBe('One');
    expect(rendered.viewport.lastElementChild).toBe(next);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');
    expect(twin.reported<PopupViewportReport>(VIEWPORT_REPORT).at(-1)).toEqual({ activationDirection: 'right down', transitioning: true });

    // One move, one morph: the same reference notified again starts nothing more.
    const reports = twin.reported<PopupViewportReport>(VIEWPORT_REPORT).length;
    moveReference(rendered.triggers[1]!);
    await settle();
    expect(rendered.viewport.querySelectorAll('[data-previous]')).toHaveLength(1);
    expect(twin.reported<PopupViewportReport>(VIEWPORT_REPORT)).toHaveLength(reports);
  });

  // Issue 142: with the payload in the ownership write, a Server hand-off during a running morph is one batch (the
  // attributes and the remount) that lands before the session's reference follows. It is the hand-off of issue 176, not a
  // lagging payload, so the replaced content is kept and the reference's move restarts the morph from it.
  it('port: a hand-off remount during a morph, before the reference follows, morphs from the replaced content once the reference moves (issue 142)', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    attachTo(rendered.viewport, openViewport, twin);
    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('One');

    activateAttributes(rendered, 0);
    const next = remount(rendered, 'One again');
    await settle();
    moveReference(rendered.triggers[0]!);
    await settle();

    const previous = rendered.viewport.firstElementChild as HTMLElement;
    expect(previous.hasAttribute('data-previous')).toBe(true);
    expect(previous.textContent).toBe('Two');
    expect(rendered.viewport.querySelectorAll('[data-previous]')).toHaveLength(1);
    expect(rendered.viewport.lastElementChild).toBe(next);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('left up');
  });

  it('port: a reference that returns to the old trigger, moves while closed or moves after a same-trigger remount starts no morph, and a later move after a remount still does', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    const handle = attachTo(rendered.viewport, openViewport, twin);

    // A payload remount on the same trigger keeps nothing: a hand-off's early reference move after it morphs nothing.
    remount(rendered, 'One again');
    await settle();
    moveReference(rendered.triggers[1]!);
    moveReference(rendered.triggers[0]!);
    // A hand-off whose request C# canceled: the reference moves to the new trigger and falls back, with no remount.
    moveReference(rendered.triggers[1]!);
    moveReference(rendered.triggers[0]!);
    await settle();
    // A move while closed.
    setOpen(rendered, handle, false);
    moveReference(rendered.triggers[1]!);
    moveReference(rendered.triggers[0]!);
    setOpen(rendered, handle, true);
    await settle();
    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);

    activateAttributes(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    moveReference(rendered.triggers[1]!);
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('One again');
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');
  });

  // ADR 04 Amendments 2026-12-24, "a kept popup that opens again". On Server C#'s update with the open state comes a round trip after the batch
  // that opened the popup again, and the next trigger was active by then: the morph had no trigger to start from.
  it('port: a trigger change right behind a reopen of a kept popup morphs before the update that reports the reopen', async () => {
    const rendered = renderViewport();
    activate(rendered, 1);
    const twin = createFakeTwin({ synchronous });
    const handle = attachTo(rendered.viewport, openViewport, twin);
    rendered.triggers[1]!.removeAttribute('data-popup-open');
    setOpen(rendered, handle, false);
    await settle();

    // The reopen's batch; the session's reference has already moved on to the trigger after it.
    session.domReferenceElement = rendered.triggers[1]!;
    rendered.popup.setAttribute('data-open', '');
    activateAttributes(rendered, 0);
    remount(rendered, 'One');
    await settle();
    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);
    activateAttributes(rendered, 1);
    remount(rendered, 'Two');
    await settle();

    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]');
    expect([previous?.textContent, previous?.style.getPropertyValue('--popup-width')]).toEqual(['One', '120px']);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');

    // The updates that follow start nothing more.
    handle.update(JSON.stringify(openViewport));
    await settle();
    expect(rendered.viewport.querySelector('[data-previous]')).toBe(previous);
  });

  it('port: a reopen on another trigger starts no transition and becomes the trigger the next move starts from', async () => {
    const rendered = renderViewport();
    activate(rendered, 0);
    const twin = createFakeTwin({ synchronous });
    const handle = attachTo(rendered.viewport, openViewport, twin);

    setOpen(rendered, handle, false);
    activate(rendered, 1);
    rendered.triggers[1]!.setAttribute('aria-expanded', 'false');
    remount(rendered, 'Two');
    await settle();
    setOpen(rendered, handle, true);
    activate(rendered, 1);
    remount(rendered, 'Two again');
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')).toBe(null);
    expect(rendered.viewport.hasAttribute('data-activation-direction')).toBe(false);

    // The reopened trigger is the one the next move starts from: its content is cloned, the direction is from it.
    activate(rendered, 0);
    remount(rendered, 'One again');
    await settle();

    expect(rendered.viewport.querySelector('[data-previous]')?.textContent).toBe('Two again');
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('left up');
  });
});

// Issue 176 (audit F3, 2026-12-01; PSH-ANI-05; ADR 04 Amendments 2026-12-01): C# attaches the Viewport's role at its first
// after-render, without waiting for the portal's move, and a role in the portal's hidden node measures once the popup is
// shown. A page's first Viewport is in the page before the module has loaded: the module attaches it when it loads, from
// the session its `data-iodine-viewport` names, and C#'s attach adopts that role. The module observes no document.
describe('the viewport attached before the portal\'s move', () => {
  const resizeObservers: { callback: ResizeObserverCallback; targets: Element[]; connected: boolean }[] = [];

  beforeEach(() => {
    resizeObservers.length = 0;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: { callback: ResizeObserverCallback; targets: Element[]; connected: boolean };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [], connected: true };
          resizeObservers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.targets.push(target);
        }
        unobserve() {}
        disconnect() {
          this.entry.connected = false;
        }
      },
    );
  });

  afterEach(() => {
    session.handlers.clear();
    vi.useRealTimers();
  });

  /** Runs the resize observations a layout would deliver once a hidden popup is shown. */
  function deliverResizes(): void {
    for (const observer of resizeObservers.filter((entry) => entry.connected)) {
      observer.callback([], observer as unknown as ResizeObserver);
    }
  }

  /** What C#'s opening batch inserts: the portal's node over the positioner, the popup and the marked viewport. */
  function renderInsertedViewport(hidden: boolean): RenderedViewport & { node: HTMLElement } {
    const triggers = [withRect(document.createElement('button'), 0, 0, 100, 50), withRect(document.createElement('button'), 200, 100, 100, 50)];
    for (const trigger of triggers) {
      document.body.appendChild(trigger);
    }
    const node = document.createElement('div');
    node.setAttribute('data-base-ui-portal', '');
    if (hidden) {
      node.style.display = 'none';
    }
    const positioner = document.createElement('div');
    positioner.setAttribute('data-open', '');
    positioner.setAttribute('data-side', 'bottom');
    const popup = document.createElement('div');
    popup.id = 'popup';
    popup.setAttribute('data-open', '');
    const viewport = document.createElement('div');
    viewport.setAttribute('data-iodine-viewport', 'session');
    viewport.appendChild(current('One'));
    popup.appendChild(viewport);
    positioner.appendChild(popup);
    node.appendChild(positioner);
    const size = { width: 120, height: 40 };
    withSize(popup, size);
    return { node, positioner, popup, viewport, triggers, size };
  }

  /** The module as a page loads it for its first popup, with the opening batch already applied. */
  async function loadModule(): Promise<typeof import('./popup')> {
    vi.resetModules();
    return import('./popup');
  }

  it('port: C#\'s attach inside the portal\'s hidden node measures once the portal\'s move shows the popup', () => {
    const rendered = renderInsertedViewport(true);
    activate(rendered, 0);
    document.body.appendChild(rendered.node);
    attachTo(rendered.viewport, openViewport, createFakeTwin());
    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('');

    const container = document.createElement('div');
    document.body.appendChild(container);
    container.appendChild(rendered.node);
    rendered.node.style.display = '';
    deliverResizes();

    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('120px');
    expect(rendered.positioner.style.getPropertyValue('--positioner-height')).toBe('40px');
  });

  it('port: a viewport in the page when the module loads morphs a trigger change rendered before C#\'s attach, which adopts it', async () => {
    const rendered = renderInsertedViewport(false);
    activate(rendered, 0);
    document.body.appendChild(rendered.node);
    const module = await loadModule();
    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('120px');

    activate(rendered, 1);
    const next = remount(rendered, 'Two');
    await settle();

    const previous = rendered.viewport.firstElementChild as HTMLElement;
    expect(previous.hasAttribute('data-previous')).toBe(true);
    expect(previous.textContent).toBe('One');
    expect(rendered.viewport.lastElementChild).toBe(next);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');

    const twin = createFakeTwin();
    handles.push(module.attach(rendered.viewport, JSON.stringify(openViewport), twin.twin));
    expect(rendered.viewport.querySelectorAll('[data-previous]')).toHaveLength(1);
    expect(twin.reported<PopupViewportReport>(module.VIEWPORT_REPORT)).toEqual([{ activationDirection: 'right down', transitioning: true }]);
  });

  // ADR 04 Amendments 2026-12-25, "a page's first popup finds its scripts loaded": the page fetched the module before the popup opened, so
  // its load finds no Viewport, and C#'s first attach still comes a round trip after the Viewport.
  it('port: a viewport that comes after the module morphs a trigger change rendered before C#\'s first attach, which adopts it', async () => {
    opens.clear();
    const module = await loadModule();
    const rendered = renderInsertedViewport(false);
    activate(rendered, 0);
    // On Server C#'s commit of the open comes ahead of its render.
    opens.forEach((opened) => opened(session));
    document.body.appendChild(rendered.node);
    flushFrames();
    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('120px');

    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();
    expect(rendered.viewport.firstElementChild!.hasAttribute('data-previous')).toBe(true);
    expect(rendered.viewport.getAttribute('data-activation-direction')).toBe('right down');

    const twin = createFakeTwin();
    handles.push(module.attach(rendered.viewport, JSON.stringify(openViewport), twin.twin));
    expect(twin.reported<PopupViewportReport>(module.VIEWPORT_REPORT)).toEqual([{ activationDirection: 'right down', transitioning: true }]);
    // C# has the module from here on, and its attaches come before any later change.
    expect(opens.size).toBe(0);
  });

  it('port: a module that comes before the page\'s first popup looks for a viewport for a bounded time', { tags: ['coverage'] }, async () => {
    opens.clear();
    await loadModule();
    opens.forEach((opened) => opened(session));
    let looks = 0;
    for (; frames.length > 0 && looks < 1_000; looks += 1) {
      flushFrames();
    }
    expect(looks).toBeLessThanOrEqual(60);
  });

  it.each(['has closed again', 'is there without one'])('port: a look for a viewport ends once the popup %s', async (end) => {
    opens.clear();
    await loadModule();
    opens.forEach((opened) => opened(session));
    flushFrames();
    expect(frames).toHaveLength(1);

    try {
      session.open = end !== 'has closed again';
      session.floatingElement = session.open ? document.createElement('div') : null;
      flushFrames();
      expect(frames).toHaveLength(0);
    } finally {
      session.open = true;
      session.floatingElement = null;
    }
  });

  it('port: a role the module attached at its load ends when C# attaches the element in another role, when the session closes, or after its bound', async () => {
    const references = session.references;

    // C#'s attach of the element names no viewport: the role the load attached is disposed.
    const first = renderInsertedViewport(false);
    activate(first, 0);
    document.body.appendChild(first.node);
    let module = await loadModule();
    expect(session.references).toBe(references + 1);
    handles.push(module.attach(first.viewport, JSON.stringify({ sessionToken: 'session', popup: {} }), createFakeTwin().twin));
    expect(session.references).toBe(references);
    expect(session.listeners.size).toBe(0);
    document.body.replaceChildren();

    // The session closes before C#'s attach.
    const second = renderInsertedViewport(false);
    activate(second, 0);
    document.body.appendChild(second.node);
    module = await loadModule();
    expect(session.references).toBe(references + 1);
    session.events.emit('openchange', { open: false, reason: 'outside-press' });
    expect(session.references).toBe(references);
    document.body.replaceChildren();

    // No attach comes at all: the role ends after its bound.
    vi.useFakeTimers();
    const third = renderInsertedViewport(false);
    activate(third, 0);
    document.body.appendChild(third.node);
    module = await loadModule();
    expect(session.references).toBe(references + 1);
    vi.advanceTimersByTime(module.INSERTED_VIEWPORT_BOUND_MS);
    expect(session.references).toBe(references);
    expect(session.listeners.size).toBe(0);
  });

  // A guard of the marker's limits: the base, which reads no marker, gives such an element no role either (ADR 11's coverage tag).
  it('port: a marked element outside a portal\'s popup, or naming a session whose trigger is not open, gets no role at the module\'s load', { tags: ['coverage'] }, async () => {
    const references = session.references;
    const outside = document.createElement('div');
    outside.setAttribute('data-iodine-viewport', 'session');
    outside.appendChild(current('Spoofed'));
    document.body.appendChild(outside);
    const closed = renderInsertedViewport(false);
    document.body.appendChild(closed.node);

    await loadModule();

    expect(session.references).toBe(references);
    expect(closed.positioner.style.getPropertyValue('--positioner-width')).toBe('');
  });
});

describe('auto-resize', () => {
  it('port: the first measurement sizes the positioner, leaves the popup at auto, and restores every override', () => {
    const rendered = renderViewport();
    rendered.popup.style.transform = 'scale(0.9)';
    const twin = createFakeTwin();
    attachTo(rendered.viewport, openViewport, twin);

    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('120px');
    expect(rendered.positioner.style.getPropertyValue('--positioner-height')).toBe('40px');
    expect(rendered.popup.style.getPropertyValue('--popup-width')).toBe('auto');
    expect(rendered.popup.style.getPropertyValue('--popup-height')).toBe('auto');
    expect(rendered.popup.style.transform).toBe('scale(0.9)');
    expect(rendered.popup.style.getPropertyValue('scale')).toBe('');
    expect(rendered.popup.style.position).toBe('');
    expect(rendered.positioner.style.getPropertyValue('--available-width')).toBe('');
  });

  it('port: a content change animates from the previous size to the new one, then returns to auto', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const rendered = renderViewport();
    rendered.popup.getAnimations = () => [];
    activate(rendered, 0);
    const twin = createFakeTwin();
    attachTo(rendered.viewport, openViewport, twin);

    rendered.size.width = 200;
    rendered.size.height = 80;
    activate(rendered, 1);
    remount(rendered, 'Two');
    await settle();

    expect(rendered.popup.style.getPropertyValue('--popup-width')).toBe('120px');
    expect(rendered.positioner.style.getPropertyValue('--positioner-width')).toBe('200px');
    const previous = rendered.viewport.querySelector<HTMLElement>('[data-previous]')!;
    expect(previous.style.getPropertyValue('--popup-width')).toBe('120px');
    expect(previous.style.getPropertyValue('--popup-height')).toBe('40px');

    flushFrames();
    expect(rendered.popup.style.getPropertyValue('--popup-width')).toBe('200px');
    expect(rendered.popup.style.getPropertyValue('--popup-height')).toBe('80px');
    flushFrames();
    await settle();
    await settle();
    expect(rendered.popup.style.getPropertyValue('--popup-width')).toBe('auto');
    expect(rendered.popup.style.getPropertyValue('scale')).toBe('');
  });

  it.each([
    { side: 'top', expected: { position: 'absolute', bottom: '0px', left: '0px' } },
    { side: 'left', expected: { position: 'absolute', top: '0px', right: '0px' } },
    { side: 'right', expected: {} },
    { side: 'bottom', expected: {} },
  ] as const)('port: anchors the popup on the rendered physical $side side', ({ side, expected }) => {
    const rendered = renderViewport();
    rendered.positioner.setAttribute('data-physical-side', side);
    attachTo(rendered.viewport, openViewport, createFakeTwin());

    for (const property of ['position', 'top', 'bottom', 'left', 'right']) {
      expect(rendered.popup.style.getPropertyValue(property)).toBe((expected as Record<string, string>)[property] ?? '');
    }
  });

  it('port: the anchoring styles follow a flip of the side', async () => {
    const rendered = renderViewport();
    attachTo(rendered.viewport, openViewport, createFakeTwin());
    expect(rendered.popup.style.position).toBe('');

    rendered.positioner.setAttribute('data-physical-side', 'top');
    rendered.positioner.setAttribute('data-side', 'top');
    await settle();

    expect(rendered.popup.style.position).toBe('absolute');
    expect(rendered.popup.style.bottom).toBe('0px');
  });

  it('port: a positioner whose handle attaches after the viewport measured re-anchors the popup on its first write', async () => {
    const rendered = renderViewport();
    rendered.positioner.setAttribute('data-unattached', '');
    attachTo(rendered.viewport, openViewport, createFakeTwin());
    expect(rendered.popup.style.position).toBe('');

    rendered.positioner.removeAttribute('data-unattached');
    rendered.positioner.setAttribute('data-physical-side', 'left');
    rendered.positioner.style.setProperty('--anchor-width', '72px');
    await settle();

    expect(rendered.popup.style.position).toBe('absolute');
    expect(rendered.popup.style.right).toBe('0px');
  });

  it("port: the measurement's own writes on a positioner that reads nothing never re-measure it", async () => {
    const rendered = renderViewport();
    rendered.positioner.setAttribute('data-unattached', '');
    attachTo(rendered.viewport, openViewport, createFakeTwin());
    placementReads.count = 0;

    await settle();
    await settle();

    expect(placementReads.count).toBe(0);
  });

  it('port: the anchoring styles of a side, as Base UI derives them', () => {
    expect(getPopupAnchoringStyles('top')).toEqual({ position: 'absolute', bottom: '0', left: '0' });
    expect(getPopupAnchoringStyles('left')).toEqual({ position: 'absolute', top: '0', right: '0' });
    expect(getPopupAnchoringStyles('right')).toEqual({});
  });
});

describe('the positioner', () => {
  function renderPositioner(): { positioner: HTMLElement; backdrop: HTMLElement; trigger: HTMLElement } {
    const trigger = withRect(document.createElement('button'), 10, 20, 30, 40);
    trigger.id = 'trigger';
    document.body.appendChild(trigger);
    const backdrop = document.createElement('div');
    backdrop.setAttribute('role', 'presentation');
    backdrop.setAttribute('data-base-ui-inert', '');
    backdrop.setAttribute('style', 'position: fixed; inset: 0');
    const positioner = document.createElement('div');
    document.body.append(backdrop, positioner);
    return { positioner, backdrop, trigger };
  }

  it('port: cuts the active trigger out of the internal backdrop, and follows each positioning pass', async () => {
    const { positioner, backdrop, trigger } = renderPositioner();
    attachTo(positioner, { positioner: { watchTriggerChange: true, cutout: true, activeTriggerId: 'trigger' } }, createFakeTwin());

    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 10, top: 20, right: 40, bottom: 60 }));
    expect(backdrop.style.position).toBe('fixed');

    withRect(trigger, 15, 25, 30, 40);
    positioner.style.setProperty('transform', 'translate(1px, 2px)');
    await settle();
    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 15, top: 25, right: 45, bottom: 65 }));
  });

  // PSH-ALG-21's element branch (InternalBackdrop.tsx:10-44; M5 track 2): under a Menubar the cut-out is the bar's element
  // (MBR-DOM-08, MBR-PTR-09), named by id, instead of the active trigger.
  it('port: with a cut-out element, the backdrop cuts that element out instead of the active trigger', () => {
    const { positioner, backdrop } = renderPositioner();
    const bar = withRect(document.createElement('div'), 0, 0, 300, 32);
    bar.id = 'menubar';
    document.body.appendChild(bar);
    attachTo(positioner, { positioner: { watchTriggerChange: true, cutout: true, cutoutElementId: 'menubar', activeTriggerId: 'trigger' } as never }, createFakeTwin());

    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 0, top: 0, right: 300, bottom: 32 }));
  });

  it('port: a trigger inside a shadow root is found by its id and cut out of the backdrop', () => {
    const { positioner, backdrop, trigger } = renderPositioner();
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.attachShadow({ mode: 'open' }).append(trigger, backdrop, positioner);
    attachTo(positioner, { positioner: { watchTriggerChange: true, cutout: true, activeTriggerId: 'trigger' } }, createFakeTwin());

    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 10, top: 20, right: 40, bottom: 60 }));
  });

  // Issue 242 (design point 4 (b) of M6 track 10, chosen by the user 2026-11-24; PSH-ALG-21, MBR-DOM-08): the backdrop names
  // its cut-out (`data-iodine-cutout`), and the module cuts it from one document-level MutationObserver, in the microtask
  // after the batch inserted it, before its positioner's handle attaches and so before any hit test.
  it('port: a backdrop inserted under a resting pointer is cut before the next hit test', async () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    attachTo(other, { positioner: {} }, createFakeTwin());
    const trigger = withRect(document.createElement('button'), 10, 20, 30, 40);
    trigger.id = 'edit-trigger';
    const backdrop = document.createElement('div');
    backdrop.setAttribute('role', 'presentation');
    backdrop.setAttribute('data-base-ui-inert', '');
    backdrop.setAttribute('data-iodine-cutout', 'edit-trigger');
    backdrop.setAttribute('style', 'position: fixed; inset: 0');
    const positioner = document.createElement('div');
    document.body.append(trigger, backdrop, positioner);

    await Promise.resolve();
    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 10, top: 20, right: 40, bottom: 60 }));
  });

  it('port: a backdrop inserted after attach is cut out in the same batch', async () => {
    const { positioner, backdrop, trigger } = renderPositioner();
    backdrop.remove();
    attachTo(positioner, { positioner: { watchTriggerChange: true, cutout: true, activeTriggerId: trigger.id } }, createFakeTwin());

    positioner.before(backdrop);
    await settle();

    expect(backdrop.style.clipPath).toBe(cutoutPolygon({ left: 10, top: 20, right: 40, bottom: 60 }));
  });

  // Issue 237 (MBR-EDGE-03 on Server): a closing menu's focus manager releases its outside marking, which removes the
  // backdrop's `data-base-ui-inert` until the reopened menu marks it again (Base UI's markOthers removes the marker it set,
  // whoever rendered it; markOthers.ts:160-170). A positioning pass in that window found no backdrop and dropped the cut-out,
  // and nothing cut it again when the marker came back. Base UI's backdrop renders its own clip-path, so it never loses it.
  it('port: the backdrop keeps its cut-out through a positioning pass while its inert marker is briefly removed', async () => {
    const { positioner, backdrop } = renderPositioner();
    const bar = withRect(document.createElement('div'), 0, 0, 300, 32);
    bar.id = 'menubar-237';
    document.body.appendChild(bar);
    attachTo(positioner, { positioner: { watchTriggerChange: true, cutout: true, cutoutElementId: 'menubar-237', activeTriggerId: 'trigger' } as never }, createFakeTwin());
    const cutout = cutoutPolygon({ left: 0, top: 0, right: 300, bottom: 32 });
    expect(backdrop.style.clipPath).toBe(cutout);

    backdrop.removeAttribute('data-base-ui-inert');
    positioner.style.setProperty('transform', 'translate(1px, 2px)');
    await settle();
    backdrop.setAttribute('data-base-ui-inert', '');
    await settle();

    expect(backdrop.style.clipPath).toBe(cutout);
  });

  it('port: the cut-out polygon is the backdrop with a hole at the trigger', () => {
    expect(cutoutPolygon({ left: 1, top: 2, right: 3, bottom: 4 })).toBe('polygon(0% 0%,100% 0%,100% 100%,0% 100%,0% 0%,1px 2px,1px 4px,3px 4px,3px 2px,1px 2px)');
  });

  it.each([
    { viewport: 400, popup: 380, expected: true },
    { viewport: 400, popup: 379, expected: false },
    { viewport: 0, popup: 0, expected: false },
    { viewport: 400, popup: 0, expected: false },
  ])('port: a touch-opened popup $popup px wide in a $viewport px viewport locks: $expected', ({ viewport, popup, expected }) => {
    expect(touchOpenLocksScroll(viewport, popup)).toBe(expected);
  });

  it('port: the anchored lock holds while enabled, and for a touch open only when the popup spans the viewport', () => {
    const { positioner, trigger } = renderPositioner();
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, get: () => 400 });
    const size = { width: 300, height: 10 };
    withSize(positioner, size);
    const handle = attachTo(positioner, { positioner: { watchTriggerChange: true, scrollLock: true, activeTriggerId: trigger.id } }, createFakeTwin());
    expect(scrollLockCount()).toBe(1);

    handle.update(JSON.stringify({ positioner: { watchTriggerChange: true, scrollLock: true, touchOpen: true, activeTriggerId: trigger.id } }));
    expect(scrollLockCount()).toBe(0);

    size.width = 390;
    handle.update(JSON.stringify({ positioner: { watchTriggerChange: true, scrollLock: true, touchOpen: true, activeTriggerId: trigger.id } }));
    expect(scrollLockCount()).toBe(1);

    handle.update(JSON.stringify({ positioner: { watchTriggerChange: false, activeTriggerId: trigger.id } }));
    expect(scrollLockCount()).toBe(0);
  });

  it('port: a move between triggers while open is reported once the positioner has settled, and a close drops it', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const { positioner } = renderPositioner();
    positioner.getAnimations = () => [];
    const twin = createFakeTwin();
    const handle = attachTo(positioner, { positioner: { watchTriggerChange: true, activeTriggerId: 'a' } }, twin);

    handle.update(JSON.stringify({ positioner: { watchTriggerChange: true, activeTriggerId: 'b' } }));
    expect(twin.reported(TRIGGER_CHANGE_REPORT)).toHaveLength(0);
    flushFrames();
    await settle();
    expect(twin.reported(TRIGGER_CHANGE_REPORT)).toHaveLength(1);

    handle.update(JSON.stringify({ positioner: { watchTriggerChange: true, activeTriggerId: 'a' } }));
    handle.update(JSON.stringify({ positioner: { watchTriggerChange: false, activeTriggerId: 'a' } }));
    flushFrames();
    await settle();
    expect(twin.reported(TRIGGER_CHANGE_REPORT)).toHaveLength(1);
  });
});

describe('the popup', () => {
  // DLG-KEY-09, POP-KEY-12 (the Dialog audit's F1, 2026-12-01): React's stop at the popup hides the key from the handlers
  // above it only, so the module marks the keydown for the composites around the popup and lets it reach the document,
  // where Blazor's dispatcher and the modules of the parts inside the popup listen.
  it.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])('port: with the stop, %s keydown is marked at the popup for the composites around it, and neither stopped nor prevented', (key) => {
    const toolbar = document.createElement('div');
    const popup = document.createElement('div');
    const item = document.createElement('button');
    popup.appendChild(item);
    toolbar.appendChild(popup);
    document.body.appendChild(toolbar);
    const reached = vi.fn();
    document.addEventListener('keydown', reached);
    attachTo(popup, { popup: { stopCompositeKeys: true } }, createFakeTwin());

    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    item.dispatchEvent(event);
    document.removeEventListener('keydown', reached);

    expect(reached).toHaveBeenCalledTimes(1);
    expect(compositeKeyBoundaryOf(event)).toBe(popup);
    expect(event.defaultPrevented).toBe(false);
  });

  it('port: the stop follows its option on update and leaves every other key unmarked', () => {
    const toolbar = document.createElement('div');
    const popup = document.createElement('div');
    toolbar.appendChild(popup);
    document.body.appendChild(toolbar);
    const reached: KeyboardEvent[] = [];
    toolbar.addEventListener('keydown', (event) => reached.push(event));
    const handle = attachTo(popup, { popup: { stopCompositeKeys: false } }, createFakeTwin());

    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(compositeKeyBoundaryOf(reached[0]!)).toBeUndefined();

    handle.update(JSON.stringify({ popup: { stopCompositeKeys: true } }));
    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

    expect(reached.map((event) => event.key)).toEqual(['ArrowRight', 'ArrowRight', 'Tab']);
    expect(compositeKeyBoundaryOf(reached[1]!)).toBe(popup);
    expect(compositeKeyBoundaryOf(reached[2]!)).toBeUndefined();
  });

  it('port: a popup inside another keeps the inner popup as the mark', () => {
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    const item = document.createElement('button');
    inner.appendChild(item);
    outer.appendChild(inner);
    document.body.appendChild(outer);
    attachTo(outer, { popup: { stopCompositeKeys: true } }, createFakeTwin());
    attachTo(inner, { popup: { stopCompositeKeys: true } }, createFakeTwin());

    const event = new KeyboardEvent('keydown', { key: 'End', bubbles: true });
    item.dispatchEvent(event);

    expect(compositeKeyBoundaryOf(event)).toBe(inner);
  });
});

describe('the twin contract', () => {
  // ADR 04 Amendments 2026-10-28 (main a446b4f): Blazor revives the reference of a part inside a shadow root as `null`,
  // so the module resolves it by the capture id C# passes as `captures[0]`.
  it('port: a part inside a portal\'s shadow root attaches by its capture id', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    const release = registerShadowRoot(root);
    const toolbar = document.createElement('div');
    const popup = document.createElement('div');
    popup.setAttribute('_bl_popup-capture', '');
    toolbar.appendChild(popup);
    root.appendChild(toolbar);
    const reached = vi.fn();
    toolbar.addEventListener('keydown', reached);

    const handle = attach(null, JSON.stringify({ popup: { stopCompositeKeys: true } }), createFakeTwin().twin, null, ['popup-capture']);
    handles.push(handle);
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
    popup.dispatchEvent(event);

    expect(reached).toHaveBeenCalledTimes(1);
    expect(compositeKeyBoundaryOf(event)).toBe(popup);
    release();
  });
});

describe('the trigger guards', () => {
  /** What C# renders: an outside button, the pre-guard, the trigger, the focus target, an after button and the portaled positioner. */
  function renderGuards() {
    const before = Object.assign(document.createElement('button'), { id: 'before', textContent: 'Before' });
    const guard = (): HTMLElement => {
      const span = document.createElement('span');
      span.tabIndex = 0;
      span.setAttribute('data-base-ui-focus-guard', '');
      span.setAttribute('aria-hidden', 'true');
      return span;
    };
    const preGuard = guard();
    const trigger = Object.assign(document.createElement('button'), { id: 'trigger', textContent: 'Trigger' });
    const focusTarget = guard();
    const after = Object.assign(document.createElement('button'), { id: 'after', textContent: 'After' });
    const positioner = document.createElement('div');
    const contentGuard = guard();
    const popup = Object.assign(document.createElement('div'), { id: 'popup' });
    const inside = Object.assign(document.createElement('button'), { id: 'inside', textContent: 'Inside' });
    popup.appendChild(inside);
    positioner.append(contentGuard, popup);
    document.body.append(before, preGuard, trigger, focusTarget, after, positioner);
    return { before, preGuard, trigger, focusTarget, after, positioner, contentGuard, inside };
  }

  const triggerOptions: PopupOptions = { sessionToken: 'session', trigger: { guards: true, popupId: 'popup' } };

  /** A WebAssembly twin: it records the handover and the decision, and C# closes inside the decision. */
  function synchronousTwin(onDecide: () => void) {
    const calls: { method: string; args: unknown[] }[] = [];
    const twin = {
      invokeMethod<T>(method: string, ...args: unknown[]): T {
        calls.push({ method, args });
        if (method === 'Decide') {
          onDecide();
          return 'run' as T;
        }
        return true as T;
      },
      invokeMethodAsync<T>(method: string, ...args: unknown[]): Promise<T> {
        calls.push({ method, args });
        return Promise.resolve(undefined as T);
      },
    };
    return { twin, calls };
  }

  beforeEach(() => {
    named.calls.length = 0;
    claims.claimed = 0;
    claims.released = 0;
    watched.length = 0;
  });

  // The review of 2026-12-03 (ADR 04 Amendments 2026-12-03): Base UI's guard close commits in `flushSync`, before the
  // popup's initial focus runs; on Server the guard's close is a report, so it claims the session's close, which holds the
  // focus manager's initial focus until C# answers: the session's relay of a committed close, or the trigger's options
  // moving `answered` for one the consumer canceled.
  it('port: on Server, a guard\'s close claims the session\'s close until the trigger\'s options answer it', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    const handle = attachTo(rendered.trigger, triggerOptions, twin);

    rendered.preGuard.focus();

    expect(claims).toEqual({ claimed: 1, released: 0 });
    handle.update(JSON.stringify({ ...triggerOptions, trigger: { ...triggerOptions.trigger, answered: 1 } }));
    expect(claims).toEqual({ claimed: 1, released: 1 });
  });

  // The final review: two guard closes in flight hold the one claim until both are answered, and an answer that says the
  // close committed keeps it for the session's relay, which clears it with the committed state (the answer can reach the
  // page before the closing render under back-pressure).
  it('port: on Server, two guard closes in flight keep the session\'s close claimed until both are answered', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    const handle = attachTo(rendered.trigger, triggerOptions, twin);

    rendered.preGuard.focus();
    rendered.trigger.focus();
    rendered.preGuard.focus();
    expect(claims).toEqual({ claimed: 1, released: 0 });

    handle.update(JSON.stringify({ ...triggerOptions, trigger: { ...triggerOptions.trigger, answered: 1 } }));
    expect(claims).toEqual({ claimed: 1, released: 0 });
    handle.update(JSON.stringify({ ...triggerOptions, trigger: { ...triggerOptions.trigger, answered: 2 } }));
    expect(claims).toEqual({ claimed: 1, released: 1 });
  });

  it('port: on Server, a guard close answered as committed keeps the session\'s close claimed for its relay', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    const handle = attachTo(rendered.trigger, triggerOptions, twin);

    rendered.preGuard.focus();
    handle.update(JSON.stringify({ ...triggerOptions, trigger: { ...triggerOptions.trigger, answered: 1, answeredClose: true } }));

    expect(claims).toEqual({ claimed: 1, released: 0 });
  });

  // The guard of a popup that closed a moment ago, which C#'s next render takes off the page: C# finds the popup closed, and relays nothing.
  it('port: on Server, a guard close that found the popup closed already releases the session\'s close with its answer', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    const handle = attachTo(rendered.trigger, triggerOptions, twin);
    onTestFinished(() => {
      session.open = true;
    });
    session.open = false;

    rendered.preGuard.focus();
    expect(claims).toEqual({ claimed: 1, released: 0 });
    handle.update(JSON.stringify({ ...triggerOptions, trigger: { ...triggerOptions.trigger, answered: 1, answeredClose: true } }));

    expect(claims).toEqual({ claimed: 1, released: 1 });
  });

  it('port: on Server, focusing the pre-guard names it, focuses the tabbable before the trigger and reports the guard', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    attachTo(rendered.trigger, triggerOptions, twin);

    rendered.preGuard.focus();

    expect(document.activeElement).toBe(rendered.before);
    expect(named.calls).toEqual([{ token: 'session', element: rendered.preGuard }]);
    const report = twin.reported<PopupGuardFocus>('OnGuardFocus').at(-1);
    expect(report?.guard).toBe('before');
    expect(report?.event.type).toBe('focusin');
  });

  // Issue 552 (ADR 04 Amendments 2026-12-23): C# renders the guards with the open popup, before this module has loaded on a
  // page's first popup. A Tab in that time stands on a guard no listener has heard.
  it.each(['attach', 'update'] as const)('port: a guard that took the focus before its listeners came runs with the %s that brings them', async (call) => {
    const run = async (name: 'preGuard' | 'focusTarget') => {
      document.body.replaceChildren();
      const rendered = renderGuards();
      const twin = createFakeTwin();
      const handle = call === 'update' ? attachTo(rendered.trigger, { ...triggerOptions, trigger: { guards: false, popupId: 'popup' } }, twin) : null;
      rendered.trigger.focus();
      rendered[name].focus();
      expect(document.activeElement).toBe(rendered[name]);
      if (handle !== null) {
        handle.update(JSON.stringify(triggerOptions));
      } else {
        attachTo(rendered.trigger, triggerOptions, twin);
      }
      await Promise.resolve();
      return { rendered, reports: twin.reported<PopupGuardFocus>('OnGuardFocus').map((report) => report.guard) };
    };

    const before = await run('preGuard');
    expect(document.activeElement).toBe(before.rendered.before);
    expect(before.reports).toEqual(['before']);

    // From the trigger, the focus target leads into the popup, whose own guard decides.
    const after = await run('focusTarget');
    expect(document.activeElement).toBe(after.rendered.contentGuard);
    expect(after.reports).toEqual([]);
  });

  // The popup's own guard moves a Tab out of the popup onto the focus target, which then closes.
  it('port: a focus target that took the focus out of the popup before its listeners came closes the popup and moves on', async () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    rendered.inside.focus();
    rendered.contentGuard.focus();
    focusFromGuard(rendered.focusTarget, rendered.contentGuard);
    expect(document.activeElement).toBe(rendered.focusTarget);

    attachTo(rendered.trigger, triggerOptions, twin);
    await Promise.resolve();

    expect(document.activeElement).toBe(rendered.after);
    expect(twin.reported<PopupGuardFocus>('OnGuardFocus').map((report) => report.guard)).toEqual(['after']);
  });

  it('port: a focus target reached again from the trigger forgets the Tab out of the popup', async () => {
    const rendered = renderGuards();
    focusFromGuard(rendered.focusTarget, rendered.contentGuard);
    rendered.trigger.focus();
    rendered.focusTarget.focus();

    attachTo(rendered.trigger, triggerOptions, createFakeTwin());
    await Promise.resolve();

    expect(document.activeElement).toBe(rendered.contentGuard);
  });

  it('port: the session watches over a guard\'s close in case the connection loses it', async () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    attachTo(rendered.trigger, triggerOptions, twin);
    twin.line.set('down');

    rendered.preGuard.focus();
    await Promise.resolve();

    expect(watched).toEqual([{ token: 'session', delivery: { received: false } }]);
  });

  it('port: on WebAssembly, the guard is handed over, the close commits inside the decision, then the tabbable after the trigger takes focus', () => {
    const rendered = renderGuards();
    rendered.inside.focus();
    let decidedWhileFocused: Element | null = null;
    const { twin, calls } = synchronousTwin(() => {
      decidedWhileFocused = document.activeElement;
    });
    handles.push(attach(rendered.trigger, JSON.stringify(triggerOptions), twin));

    rendered.focusTarget.focus();

    const handover = calls.find((call) => call.method === 'OnGuardFocusing');
    expect(JSON.parse(handover!.args[0] as string)).toEqual({ guard: 'after' });
    expect(calls.some((call) => call.method === 'Decide' && call.args[0] === 'guard')).toBe(true);
    expect(decidedWhileFocused).toBe(rendered.focusTarget);
    expect(document.activeElement).toBe(rendered.after);
    expect(named.calls.map((call) => call.element)).toEqual([rendered.focusTarget]);
  });

  it('port: on Server, the focus target resolves its destination as after the close, past the trigger\'s and the portal\'s outside guards', () => {
    // No other tabbable element: the trigger's guards, then the portal's outside guards around its owner and the
    // placeholder the portal leaves, the portal node (moved to the end of the body) holding the positioner.
    const guard = (type?: string): HTMLElement => {
      const span = document.createElement('span');
      span.tabIndex = 0;
      span.setAttribute('data-base-ui-focus-guard', '');
      if (type) {
        span.setAttribute('data-type', type);
      }
      return span;
    };
    const preGuard = guard();
    const trigger = Object.assign(document.createElement('button'), { id: 'trigger', textContent: 'Trigger' });
    const focusTarget = guard();
    const outsideBefore = guard('outside');
    const owner = document.createElement('span');
    owner.setAttribute('aria-owns', 'portal-node');
    const outsideAfter = guard('outside');
    const portalNode = Object.assign(document.createElement('div'), { id: 'portal-node' });
    const positioner = document.createElement('div');
    const popup = Object.assign(document.createElement('div'), { id: 'popup', tabIndex: -1 });
    positioner.append(guard('inside'), popup, guard('inside'));
    portalNode.append(positioner);
    const placeholder = document.createElement('div');
    placeholder.style.display = 'contents';
    document.body.append(preGuard, trigger, focusTarget, outsideBefore, owner, placeholder, outsideAfter, portalNode);
    const twin = createFakeTwin();
    attachTo(trigger, triggerOptions, twin);
    popup.focus();

    focusTarget.focus();

    expect(document.activeElement).toBe(trigger);
    expect([preGuard, focusTarget, outsideBefore, outsideAfter].map((element) => element.getAttribute('tabindex'))).toEqual(['0', '0', '0', '0']);
    expect(twin.reported<PopupGuardFocus>('OnGuardFocus').at(-1)?.guard).toBe('after');
  });

  it('port: Tab onto the focus target from outside the popup moves into the popup content, closing nothing', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    attachTo(rendered.trigger, triggerOptions, twin);
    rendered.trigger.focus();

    rendered.focusTarget.focus();

    expect(document.activeElement).toBe(rendered.contentGuard);
    expect(twin.reported('OnGuardFocus')).toEqual([]);
    expect(named.calls).toEqual([]);
  });

  it('port: the guards follow the option on update: released while off, listened to again once on', () => {
    const rendered = renderGuards();
    const twin = createFakeTwin();
    const handle = attachTo(rendered.trigger, triggerOptions, twin);

    handle.update(JSON.stringify({ ...triggerOptions, trigger: { guards: false, popupId: 'popup' } }));
    rendered.preGuard.focus();
    expect(document.activeElement).toBe(rendered.preGuard);

    rendered.after.focus();
    handle.update(JSON.stringify(triggerOptions));
    rendered.preGuard.focus();

    expect(document.activeElement).toBe(rendered.before);
    expect(twin.reported('OnGuardFocus')).toHaveLength(1);
  });
});
