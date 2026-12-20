// L3 (ADR 06 §1): the `drawer` module's `swipe-area` role, M6 track 8b slice 4 (issue 279). The opening gesture
// (DRW-PTR-25…31), the open movement of DRW-ALG-04 on the Popup, Backdrop and Provider, the outside-press gate and its
// release guard (DRW-DIS-02). C# answers an open request by rendering the drawer open and sending the Popup and Backdrop in
// an update, which the tests do by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attach, resetRequestsForTest, drawerVisualState, type DrawerOptions } from './drawer';
import { attach as attachInteractions, getSession } from './interactions';
import type { TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

const handles: TwinHandle[] = [];
const elements: HTMLElement[] = [];
let tokenCount = 0;

afterEach(() => {
  resetRequestsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  for (const element of elements.splice(0)) {
    element.remove();
  }
});

function element(style?: string): HTMLElement {
  const created = document.createElement('div');
  if (style) {
    created.setAttribute('style', style);
  }
  document.body.append(created);
  elements.push(created);
  return created;
}

let stamp = 10_000;

function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', target: Element, clientX: number, clientY: number, gap = 16): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    pointerId: 1,
    pointerType: 'mouse',
    clientX,
    clientY,
  });
  stamp += gap;
  Object.defineProperty(event, 'timeStamp', { value: stamp });
  target.dispatchEvent(event);
  return event;
}

interface Area {
  area: HTMLElement;
  popup: HTMLElement;
  backdrop: HTMLElement;
  fake: FakeTwin;
  handle: TwinHandle;
  /** C#'s answer: the drawer renders open, and the update hands over the Popup and Backdrop. */
  opened(next?: Partial<DrawerOptions>): void;
  update(next: Partial<DrawerOptions>): void;
  requests(): Array<{ request: number; open: boolean; event: { type: string } }>;
}

/** A closed drawer's swipe area opening it `left` (a drawer dismissed to the right), with a 100 by 100 px popup. */
function swipeArea(options: Partial<DrawerOptions> = {}, popupStyle?: string): Area {
  const area = element();
  const backdrop = element('--drawer-swipe-progress: 0');
  const popup = element(popupStyle);
  popup.id = `drawer-popup-${++tokenCount}`;
  Object.defineProperty(popup, 'offsetWidth', { value: 100, configurable: true });
  Object.defineProperty(popup, 'offsetHeight', { value: 100, configurable: true });
  const fake = createFakeTwin();
  let merged: DrawerOptions = {
    role: 'swipe-area',
    open: false,
    mounted: false,
    nested: false,
    nestedOpenDrawerCount: 0,
    swipeDirection: 'left',
    answeredDismiss: 0,
    popupId: popup.id,
    ...options,
  };
  const handle = attach(area, JSON.stringify(merged), fake.twin, []);
  handles.push(handle);
  const send = (next: Partial<DrawerOptions>, references: HTMLElement[]) => {
    merged = { ...merged, ...next };
    handle.update(JSON.stringify(merged), references);
  };
  return {
    area,
    popup,
    backdrop,
    fake,
    handle,
    opened: (next = {}) => send({ open: true, mounted: true, popup: 0, backdrop: 1, ...next }, [popup, backdrop]),
    update: (next) => send(next, merged.popup == null ? [] : [popup, backdrop]),
    requests: () => fake.reported('OnOpenRequest'),
  };
}

const movementX = (popup: HTMLElement) => Number.parseFloat(popup.style.getPropertyValue('--drawer-swipe-movement-x'));

describe('drawer module: the swipe area (DrawerSwipeArea.test.tsx)', () => {
  // DRW-ALG-04, PTR-29, PTR-31 (DrawerSwipeArea.test.tsx:383-459): 250 px of a 100 px popup overshoots by √150; the start
  // point shows progress 0; the release clears everything.
  it('synchronizes overshoot styles across the popup, backdrop, and provider indent', () => {
    const indent = element('--drawer-swipe-progress: 0');
    const provider = `swipe-area-provider-${++tokenCount}`;
    handles.push(attach(indent, JSON.stringify({ role: 'indent', provider }), createFakeTwin().twin));
    const { area, popup, backdrop, opened, requests } = swipeArea({ provider, frontmostHeight: 100 });

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    expect(requests().map((request) => request.open)).toEqual([true]);
    opened();
    pointer('pointermove', area, -50, 0);
    expect(movementX(popup)).toBeCloseTo(-Math.sqrt(150));
    expect(popup.style.getPropertyValue('--drawer-swipe-movement-y')).toBe('0px');
    expect(popup.style.transition).toBe('none');
    expect(backdrop.hasAttribute('data-swiping')).toBe(true);
    expect(backdrop.style.getPropertyValue('--drawer-height')).toBe('100px');
    expect(indent.style.getPropertyValue('--drawer-swipe-progress')).toBe('1');
    expect(indent.style.getPropertyValue('--drawer-height')).toBe('100px');

    pointer('pointermove', area, 200, 0);
    expect(indent.style.getPropertyValue('--drawer-swipe-progress')).toBe('0');
    expect(indent.style.getPropertyValue('--drawer-height')).toBe('');

    pointer('pointermove', area, -50, 0);
    pointer('pointerup', area, -50, 0);
    expect(backdrop.hasAttribute('data-swiping')).toBe(false);
    expect(backdrop.style.getPropertyValue('--drawer-swipe-progress')).toBe('0');
    expect(indent.style.getPropertyValue('--drawer-swipe-progress')).toBe('0');
    expect(indent.style.getPropertyValue('--drawer-height')).toBe('');
    expect(popup.hasAttribute('data-swiping')).toBe(false);
    expect(popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
  });

  // DRW-ALG-04 (DrawerSwipeArea.test.tsx:461-502): the popup rests 60 px out, so 40 px of travel leaves 20 px.
  it('opens from the rendered transform distance in either horizontal direction', () => {
    const { area, popup, opened } = swipeArea({ swipeDirection: 'right' }, 'transform: matrix(1, 0, 0, 1, 60, 0)');

    pointer('pointerdown', area, 0, 10);
    pointer('pointermove', area, 10, 10);
    opened();
    pointer('pointermove', area, 40, 10);
    expect(movementX(popup)).toBeCloseTo(-20);
    pointer('pointerup', area, 40, 10);
  });

  // DRW-ALG-04, PTR-29 (DrawerSwipeArea.test.tsx:1371-1464, "keeps the swipe-area movement on the popup when re-grabbed
  // during close"): 80 px of a 200 px popup leaves 120 px, and the Viewport's open-time reset leaves the area's movement.
  it('port: keeps the swipe-area movement on the popup when re-grabbed during close', () => {
    const { area, popup, backdrop, opened } = swipeArea({ swipeDirection: 'up' });
    Object.defineProperty(popup, 'offsetHeight', { value: 200, configurable: true });
    const viewportElement = element();
    const viewportOptions = { role: 'viewport', open: false, mounted: true, nested: false, nestedOpenDrawerCount: 0, swipeDirection: 'down', answeredDismiss: 0, popup: 0, backdrop: 1 };
    const viewport = attach(viewportElement, JSON.stringify(viewportOptions), createFakeTwin().twin, [popup, backdrop]);
    handles.push(viewport);

    pointer('pointerdown', area, 10, 120);
    pointer('pointermove', area, 10, 40);
    opened();
    viewport.update(JSON.stringify({ ...viewportOptions, open: true }), [popup, backdrop]);
    expect(area.hasAttribute('data-swiping')).toBe(true);
    expect(popup.style.getPropertyValue('--drawer-swipe-movement-y')).toBe('120px');
    pointer('pointerup', area, 10, 40);
  });

  // DRW-PTR-28, PTR-30: one open request per gesture, with the start event; a release past half the popup commits it.
  it('port: requests one open per gesture from the start event and keeps it on a committing release', () => {
    const { area, opened, requests } = swipeArea();

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 199, 0);
    pointer('pointermove', area, 180, 0);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ open: true, event: { type: 'pointerdown' } });
    opened();
    pointer('pointermove', area, 120, 0);
    pointer('pointerup', area, 120, 0, 400);
    expect(requests()).toHaveLength(1);
  });

  // DRW-PTR-30: a release short of half the popup and slower than 0.1 px/ms closes the drawer this gesture opened.
  it('port: closes the drawer it opened when the release does not commit', () => {
    const { area, opened, requests } = swipeArea();

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 190, 0, 200);
    opened();
    pointer('pointermove', area, 180, 0, 200);
    pointer('pointerup', area, 180, 0, 400);
    expect(requests().map((request) => request.open)).toEqual([true, false]);
  });

  // DRW-PTR-30 on Blazor Server: a release that does not commit before C# answers the gesture's open closes the drawer once
  // the answer says it opened, and asks for nothing when the open was rejected.
  it('port: a release before the open is answered closes the drawer only once it opened', () => {
    const accepted = swipeArea();
    pointer('pointerdown', accepted.area, 200, 0);
    pointer('pointermove', accepted.area, 190, 0, 200);
    pointer('pointermove', accepted.area, 180, 0, 200);
    pointer('pointerup', accepted.area, 180, 0, 400);
    expect(accepted.requests().map((request) => request.open)).toEqual([true]);
    accepted.opened({ answeredOpen: 1 });
    expect(accepted.requests().map((request) => request.open)).toEqual([true, false]);

    const rejected = swipeArea();
    pointer('pointerdown', rejected.area, 200, 0);
    pointer('pointermove', rejected.area, 190, 0, 200);
    pointer('pointermove', rejected.area, 180, 0, 200);
    pointer('pointerup', rejected.area, 180, 0, 400);
    rejected.update({ open: false, answeredOpen: 1 });
    expect(rejected.requests().map((request) => request.open)).toEqual([true]);
  });

  // DRW-PTR-30 on Blazor Server (design point 10-2872 (a), chosen by the user 2026-11-30): a release before C#'s answer
  // has no popup to halve, so its commit rests on the 40 px fallback; it is judged against the popup the answer hands over
  // (100 px, so 50 px): 45 px closes the drawer once it opened, 60 px keeps it open.
  it('port: a release before the popup has a size is judged against the popup the answer renders', () => {
    const short = swipeArea();
    pointer('pointerdown', short.area, 200, 0);
    pointer('pointermove', short.area, 190, 0, 200);
    pointer('pointermove', short.area, 155, 0, 200);
    pointer('pointerup', short.area, 155, 0, 400);
    expect(short.requests().map((request) => request.open)).toEqual([true]);
    short.opened({ answeredOpen: 1 });
    expect(short.requests().map((request) => request.open)).toEqual([true, false]);

    const far = swipeArea();
    pointer('pointerdown', far.area, 200, 0);
    pointer('pointermove', far.area, 190, 0, 200);
    pointer('pointermove', far.area, 140, 0, 200);
    pointer('pointerup', far.area, 140, 0, 400);
    far.opened({ answeredOpen: 1 });
    expect(far.requests().map((request) => request.open)).toEqual([true]);
  });

  // DRW-PTR-30 on Blazor Server (2026-12-16): the answer can also arrive during the gesture, a moment before the popup has a
  // layout box (the portal's node is `display: none` until the `portal` module moves it). The release then waits for the box
  // as one before the answer does, rather than resting on the 40 px fallback.
  it('port: a release after the answer and before the popup has a box is judged against the popup once it has one', () => {
    const release = (clientX: number) => {
      const swiped = swipeArea();
      Object.defineProperty(swiped.popup, 'offsetWidth', { value: 0, configurable: true });
      pointer('pointerdown', swiped.area, 200, 0);
      pointer('pointermove', swiped.area, 190, 0, 200);
      pointer('pointermove', swiped.area, clientX, 0, 200);
      swiped.opened({ answeredOpen: 1 });
      pointer('pointerup', swiped.area, clientX, 0, 400);
      expect(swiped.requests().map((request) => request.open)).toEqual([true]);

      Object.defineProperty(swiped.popup, 'offsetWidth', { value: 100, configurable: true });
      swiped.update({ frontmostHeight: 1 });
      return swiped.requests().map((request) => request.open);
    };

    expect(release(155)).toEqual([true, false]);
    expect(release(140)).toEqual([true]);
  });

  // DRW-PTR-30 on Blazor Server, the side that does not commit on the fallback (the audit of 2026-12-01, F2): half of a
  // 60 px popup is 30 px, under the 40 px fallback, so a slow 35 px release before the popup has a size waits for the popup
  // the answer renders, and the drawer stays open, as Base UI's release against that popup opens it.
  it('port: a release under the fallback before the popup has a size is judged against the popup the answer renders', () => {
    const { area, popup, opened, requests } = swipeArea();
    Object.defineProperty(popup, 'offsetWidth', { value: 60, configurable: true });
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 190, 0, 200);
    pointer('pointermove', area, 165, 0, 200);
    pointer('pointerup', area, 165, 0, 400);
    expect(requests().map((request) => request.open)).toEqual([true]);

    opened({ answeredOpen: 1 });
    expect(requests().map((request) => request.open)).toEqual([true]);
  });

  // DRW-PTR-28, PTR-30 on Blazor Server (the audit of 2026-12-01, F10): a gesture that starts while the last one's open is
  // unanswered takes that open over, so the answer to it asks for no close in the middle of the new gesture; Base UI's
  // first release closes at once and the second gesture opens the drawer again.
  it('port: a new gesture before the last open is answered takes that open over and is not closed by its answer', () => {
    const { area, popup, opened, requests } = swipeArea();
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 190, 0, 200);
    pointer('pointermove', area, 180, 0, 200);
    pointer('pointerup', area, 180, 0, 400);
    expect(requests().map((request) => request.open)).toEqual([true]);

    pointer('pointerdown', area, 200, 0, 16);
    pointer('pointermove', area, 150, 0, 16);
    opened({ answeredOpen: 1 });
    pointer('pointermove', area, 130, 0, 16);
    expect(movementX(popup)).toBeCloseTo(30);
    pointer('pointerup', area, 130, 0, 16);
    expect(requests().map((request) => request.open)).toEqual([true]);
  });

  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a swipe area given another element by `Render` keeps
  // its C# half, which answers the newest open request it ran (`answeredOpen`), and gets a new handle. Numbered from one
  // again, its requests passed for ones C# had answered.
  it("port: a handle attached for a part's new element numbers its open requests after the old handle's", () => {
    const old = swipeArea();
    pointer('pointerdown', old.area, 200, 0);
    pointer('pointermove', old.area, 150, 0);
    pointer('pointerup', old.area, 150, 0);
    const last = old.requests().at(-1)!.request;
    handles.splice(0).forEach((handle) => handle.dispose());

    const { area, requests } = swipeArea({ answeredOpen: last });
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    expect(requests().map((request) => request.open)).toEqual([true]);
    expect(requests()[0]!.request).toBeGreaterThan(last);
  });

  // DRW-PTR-29, PTR-30 on Blazor Server (the audit of 2026-12-01, F7): a release that waits for the popup holds it at the
  // release's position once it renders open, as Base UI's popup follows the finger to the release. The judge then lets it
  // go to rest (open) or keeps it there until the close it asks for is answered.
  it('port: a release before the popup renders holds the popup at the release position until it is judged', async () => {
    const closing = swipeArea();
    pointer('pointerdown', closing.area, 200, 0);
    pointer('pointermove', closing.area, 190, 0, 200);
    pointer('pointermove', closing.area, 155, 0, 200);
    pointer('pointerup', closing.area, 155, 0, 400);
    closing.popup.setAttribute('data-open', '');
    await Promise.resolve();
    // 45 px of the 100 px popup: 55 px short of open.
    expect(movementX(closing.popup)).toBeCloseTo(55);
    expect(closing.popup.hasAttribute('data-swiping')).toBe(true);

    closing.opened({ answeredOpen: 1 });
    expect(closing.requests().map((request) => request.open)).toEqual([true, false]);
    expect(movementX(closing.popup)).toBeCloseTo(55);
    closing.update({ open: false, answeredOpen: 2 });
    expect(closing.popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');

    const staying = swipeArea();
    pointer('pointerdown', staying.area, 200, 0);
    pointer('pointermove', staying.area, 190, 0, 200);
    pointer('pointermove', staying.area, 140, 0, 200);
    pointer('pointerup', staying.area, 140, 0, 400);
    staying.popup.setAttribute('data-open', '');
    await Promise.resolve();
    expect(movementX(staying.popup)).toBeCloseTo(40);

    // C# answers the request's own number; the swipe areas of the page number theirs from one line.
    staying.opened({ answeredOpen: staying.requests()[0]!.request });
    expect(staying.requests().map((request) => request.open)).toEqual([true]);
    expect(staying.popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
    expect(staying.popup.hasAttribute('data-swiping')).toBe(false);
  });

  // DRW-PTR-30 (DrawerSwipeArea.tsx:180-209), the review of 2026-12-01: Base UI's release judges a popup without a size by
  // the 40 px fallback. A popup laid out with no width (a layout box, no size along the axis) has none to wait for: 20 px
  // closes, 45 px stays open, and neither leaves the popup held. A coverage title against main, which closed the 20 px
  // release unconditionally; red against this branch's F2 change, whose wait for a size never ended.
  it('port: a release judged against a popup laid out without a size keeps the fallback verdict', { tags: ['coverage'] }, () => {
    const laidOut = (popup: HTMLElement) => {
      Object.defineProperty(popup, 'offsetWidth', { value: 0, configurable: true });
      Object.defineProperty(popup, 'getClientRects', { value: () => [new DOMRect(0, 0, 0, 100)], configurable: true });
    };
    const short = swipeArea();
    laidOut(short.popup);
    pointer('pointerdown', short.area, 200, 0);
    pointer('pointermove', short.area, 190, 0, 200);
    pointer('pointermove', short.area, 180, 0, 200);
    pointer('pointerup', short.area, 180, 0, 400);
    short.opened({ answeredOpen: 1 });
    expect(short.requests().map((request) => request.open)).toEqual([true, false]);

    const far = swipeArea();
    laidOut(far.popup);
    pointer('pointerdown', far.area, 200, 0);
    pointer('pointermove', far.area, 190, 0, 200);
    pointer('pointermove', far.area, 155, 0, 200);
    pointer('pointerup', far.area, 155, 0, 400);
    far.opened({ answeredOpen: 1 });
    expect(far.requests().map((request) => request.open)).toEqual([true]);
    // The hold is over: the next update ends the area's interaction as for any open drawer.
    far.update({ frontmostHeight: 1 });
    expect(far.popup.hasAttribute('data-swiping')).toBe(false);
  });

  // The review of 2026-12-01: a judgment waiting for the popup's box exists only once C# answered that the drawer opened,
  // and an open drawer's area takes no gesture (DRW-PTR-26), so no new gesture can meet it.
  it("port: no gesture starts on the area while a release waits for the opened popup's box", { tags: ['coverage'] }, () => {
    const { area, popup, opened, requests } = swipeArea();
    Object.defineProperty(popup, 'offsetWidth', { value: 0, configurable: true });
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 190, 0, 200);
    pointer('pointermove', area, 180, 0, 200);
    pointer('pointerup', area, 180, 0, 400);
    // Answered open, the popup not handed over yet and without a layout box (jsdom lays nothing out): the judgment waits.
    opened({ answeredOpen: 1, popup: null, backdrop: null });
    const asked = requests().length;

    pointer('pointerdown', area, 200, 0, 16);
    pointer('pointermove', area, 150, 0, 16);
    expect(area.hasAttribute('data-swiping')).toBe(false);
    pointer('pointerup', area, 150, 0, 16);
    expect(requests()).toHaveLength(asked);
  });

  // DRW-PTR-28, EVT-01 (DrawerSwipeArea.test.tsx:539-575): a controlled owner that keeps the drawer closed sees no movement
  // and no close.
  it('port: applies no movement and requests no close when the open is rejected', () => {
    const { area, popup, backdrop, update, requests } = swipeArea();

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    update({ open: false, popup: 0, backdrop: 1 });
    pointer('pointermove', area, 100, 0);
    expect(popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
    expect(backdrop.hasAttribute('data-swiping')).toBe(false);
    pointer('pointerup', area, 180, 0, 400);
    expect(requests().map((request) => request.open)).toEqual([true]);
  });

  // DRW-PTR-26, PTR-27: a disabled area takes no gesture; a mouse press is default-prevented on an enabled one.
  it('port: a disabled area takes no gesture, and an enabled one prevents a mouse press', () => {
    const { area, update, requests } = swipeArea({ disabled: true });
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 100, 0);
    pointer('pointerup', area, 100, 0);
    expect(requests()).toEqual([]);

    update({ disabled: false });
    const press = pointer('pointerdown', area, 200, 0);
    expect(press.defaultPrevented).toBe(true);
    pointer('pointerup', area, 200, 0);
  });

  // DRW-PTR-31: the area turning disabled mid-gesture clears the movement and ends the gesture.
  it('port: clears the gesture when the area becomes disabled mid-swipe', () => {
    const { area, popup, backdrop, opened, update } = swipeArea();
    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    opened();
    pointer('pointermove', area, 120, 0);
    expect(backdrop.hasAttribute('data-swiping')).toBe(true);

    update({ disabled: true });
    expect(backdrop.hasAttribute('data-swiping')).toBe(false);
    expect(popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
    expect(area.hasAttribute('data-swiping')).toBe(false);
  });

  // DRW-DIS-02: the gate closes at the start; the release's own click keeps it closed; the next press opens it.
  it('port: closes the outside-press gate for the gesture and reopens it on the next press, not the release click', () => {
    const sessionToken = `swipe-area-session-${++tokenCount}`;
    handles.push(attachInteractions(null, JSON.stringify({ sessionToken, session: { open: false } }), createFakeTwin().twin));
    const session = getSession(sessionToken) as unknown as { outsidePressEnabled: boolean };
    const { area, opened } = swipeArea({ sessionToken });
    const floating = document.createElement('div');
    document.body.append(floating);
    handles.push(attachInteractions(floating, JSON.stringify({ sessionToken, floating: {} }), createFakeTwin().twin));

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    expect(session.outsidePressEnabled).toBe(false);
    opened();
    pointer('pointermove', area, 100, 0);
    pointer('pointerup', area, 100, 0);
    expect(session.outsidePressEnabled).toBe(false);

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(session.outsidePressEnabled).toBe(false);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(session.outsidePressEnabled).toBe(true);
  });

  // DRW-DIS-02 (DrawerSwipeArea.tsx:132-169; audit 2026-12-01, popup-floating F1, amended 2026-12-01): the release guard
  // reopens the gate on the first press after the release, in capture before the outside-press check. A press before the
  // popup's floating handle attaches is spent as Base UI spends it: the session records it and judges it once the handle
  // attaches (the issue 332 hold, which kept the gate closed until a press after the attach, is withdrawn).
  it('port: the release guard reopens the gate on the first press after the release, before the floating attach too', () => {
    const sessionToken = `swipe-area-session-${++tokenCount}`;
    handles.push(attachInteractions(null, JSON.stringify({ sessionToken, session: { open: false } }), createFakeTwin().twin));
    const session = getSession(sessionToken) as unknown as { outsidePressEnabled: boolean };
    const { area, opened } = swipeArea({ sessionToken });

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    opened();
    pointer('pointermove', area, 100, 0);
    pointer('pointerup', area, 100, 0);
    expect(session.outsidePressEnabled).toBe(false);

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(session.outsidePressEnabled).toBe(true);
  });

  // DRW-PTR-29's first paint: once the drawer renders open, the popup the options name by id takes the movement before an
  // update hands it over (Blazor Server's answer is a round trip away).
  it('port: moves the popup as soon as it renders open, before the update that hands it over', async () => {
    const { area, popup } = swipeArea();
    popup.remove();

    pointer('pointerdown', area, 200, 0);
    pointer('pointermove', area, 150, 0);
    popup.setAttribute('data-open', '');
    document.body.append(popup);
    await Promise.resolve();
    expect(movementX(popup)).toBeCloseTo(50);
    expect(popup.hasAttribute('data-swiping')).toBe(true);
    pointer('pointerup', area, 150, 0);
  });

  // The review of the lost answers, 2026-12-17: a swipe whose open was lost with the connection was taken over by every later
  // one, so none asked again. The take-over lasts until the open is known to be lost; from then on a swipe asks anew.
  describe('an open lost with the connection', () => {
    const start = (target: Area, to = 155): void => {
      pointer('pointerdown', target.area, 200, 0);
      pointer('pointermove', target.area, 190, 0, 200);
      pointer('pointermove', target.area, to, 0, 200);
    };
    const swipe = (target: Area, to = 155): void => {
      start(target, to);
      pointer('pointerup', target.area, to, 0, 400);
    };
    const opens = (target: Area) => target.requests().map((request) => request.open);
    /** An area whose first swipe was lost; C# answers the next question, five seconds after it. */
    const lostSwipe = (): Area => {
      const target = swipeArea();
      target.fake.line.set('down');
      swipe(target);
      target.fake.line.set('up');
      return target;
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('port: a swipe asks again once the open before it is known to be lost', async () => {
      const lost = lostSwipe();
      await vi.advanceTimersByTimeAsync(5_000);

      swipe(lost);

      expect(opens(lost)).toEqual([true, true]);
    });

    it('port: swipes that follow each other after a lost open do not put off the next request', async () => {
      const lost = lostSwipe();
      for (let count = 0; count < 3; count += 1) {
        await vi.advanceTimersByTimeAsync(2_000);
        swipe(lost);
      }

      expect(opens(lost)).toEqual([true, true]);
    });

    it('port: a swipe takes over the open a slow server has not taken yet, however long it takes, and its answer judges the release', { tags: ['coverage'] }, async () => {
      const slow = swipeArea();
      slow.fake.line.set('slow');
      swipe(slow);
      await vi.advanceTimersByTimeAsync(12_000);
      swipe(slow);
      expect(opens(slow)).toEqual([true]);

      slow.fake.line.set('up');
      await vi.advanceTimersByTimeAsync(0);
      slow.opened({ answeredOpen: 1 });

      // 45 px of the 100 px popup fall short of half of it.
      expect(opens(slow)).toEqual([true, false]);
    });

    it('port: a drawer opened after a lost swipe is not held at the release position of that swipe', async () => {
      const lost = lostSwipe();
      await vi.advanceTimersByTimeAsync(5_000);

      lost.popup.setAttribute('data-open', '');
      await Promise.resolve();
      lost.opened({ answeredOpen: 0 });

      expect(lost.popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
      expect(lost.popup.hasAttribute('data-swiping')).toBe(false);
      expect(opens(lost)).toEqual([true]);
    });

    it('port: the open after a lost one is asked for while the finger moves, as any other', async () => {
      const lost = lostSwipe();
      await vi.advanceTimersByTimeAsync(5_000);

      start(lost);

      expect(opens(lost)).toEqual([true, true]);
    });

    it('port: a swipe that took a lost open over and ends after that is known asks at its release', async () => {
      const lost = lostSwipe();
      await vi.advanceTimersByTimeAsync(4_900);
      start(lost);
      await vi.advanceTimersByTimeAsync(200);

      pointer('pointerup', lost.area, 155, 0, 400);

      expect(opens(lost)).toEqual([true, true]);
    });

    it('port: a drawer whose close by a short swipe was lost returns to its place', async () => {
      const lost = swipeArea();
      swipe(lost);
      lost.fake.line.set('down');
      lost.opened({ answeredOpen: 1 });
      expect(opens(lost)).toEqual([true, false]);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(lost.popup.style.getPropertyValue('--drawer-swipe-movement-x')).not.toBe('');

      lost.fake.line.set('up');
      await vi.advanceTimersByTimeAsync(3_000);

      expect(lost.popup.style.getPropertyValue('--drawer-swipe-movement-x')).toBe('');
    });

    it('port: an open C# answered, and an area that left, are asked about no more', { tags: ['coverage'] }, () => {
      const answered = swipeArea();
      swipe(answered, 100);
      answered.opened({ answeredOpen: 1 });
      const left = swipeArea();
      swipe(left);
      left.handle.dispose();

      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

export { drawerVisualState };
