// L3 (ADR 06 §1): the `interactions` mechanism module in jsdom, against the fake twin and the session harness
// (`test-support/interactions-harness.ts`), which plays C#'s part: it commits a reported request as an uncontrolled popup
// store would, answers `press` and `escape` in its WebAssembly form, and sends the relay in the session's `update`.
// Base UI's titles are kept verbatim (js/CONTEXT.md); each is jsdom-only upstream (`describe.skipIf(!isJSDOM)`). Titles
// that start with `port:` have no Base UI counterpart. Sources of the translated titles: floating-ui-react/utils/
// nodes.test.ts, utils/event.test.ts, hooks/useFloating.test.tsx (FLT-STR-03), and the hook tests named per block.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitSessionAnswer,
  claimSessionClose,
  acquireSession,
  armMenuRelease,
  attach,
  createEventEmitter,
  getNodeAncestors,
  getNodeChildren,
  getSession,
  LIST_KEPT_KEYS_KEY,
  madeAgain,
  holdBehindEscape,
  holdKeysBehindChoice,
  holdKeysBehindReturn,
  holdKeysFrom,
  keptTextOf,
  setOwnKeyHold,
  setOutsidePressGate,
  isTopmostOpenSession,
  nameRelayTrigger,
  releaseSession,
  clearSessionOpenEvent,
  COLLAPSED_REOPEN_KEY,
  noteCloseRequest,
  expectTypedOpen,
  noteDroppedClose,
  noteInitialFocus,
  noteInitialFocusArmed,
  runKeyBehindEscape,
  setNextTabStop,
  holdTabBackBehindLeave,
  isSessionCloseInFlight,
  OPEN_DECLINED_EVENT,
  awaitsCloseAt,
  dropAwaitedFocusOut,
  manageReferenceFocusOut,
  noteReferenceFocusOut,
  openingTriggerOf,
  requestListOpen,
  resetInteractionsForTest,
  runKeysAtFocus,
  subscribeCloseSettled,
  takeReferenceFocusOut,
  type CollapsedReopen,
  setPressGate,
  setTypeaheadWitness,
  setSessionPositionReference,
  setWaitsBehindChoice,
  type SessionNode,
  type SessionOpenChangeDetails,
} from './interactions';
import { recordEarlyPresses } from './early-press';
import { resetFrameScheduler } from './transitions';
import { createTwinChannel } from './twin';
import { createFakeTwin } from './test-support/fake-twin';
import { createPopupHarness, type HarnessChangeDetails, type PopupHarness } from './test-support/interactions-harness';

const harnesses: PopupHarness[] = [];

function harness(options: Parameters<typeof createPopupHarness>[0] = {}): PopupHarness {
  const created = createPopupHarness(options);
  harnesses.push(created);
  return created;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, id?: string): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (id) {
    created.id = id;
  }
  document.body.append(created);
  return created;
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  for (const created of harnesses.splice(0)) {
    created.dispose();
  }
  resetInteractionsForTest();
  resetFrameScheduler();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------------------------
// utils/nodes.test.ts (FLT-STR-06, FLT-ALG-20)
// ---------------------------------------------------------------------------------------------------------------

describe('nodes', () => {
  const contextOpen = { open: true };
  const contextClosed = { open: false };

  it('getNodeChildren returns an array of children, ignoring closed ones when onlyOpenChildren=true', () => {
    expect(
      getNodeChildren(
        [
          { id: '0', parentId: null, context: contextOpen },
          { id: '1', parentId: '0', context: contextOpen },
          { id: '2', parentId: '1', context: contextOpen },
          { id: '3', parentId: '1', context: contextOpen },
          { id: '4', parentId: '1', context: contextClosed },
        ],
        '0',
        true,
      ),
    ).toEqual([
      { id: '1', parentId: '0', context: contextOpen },
      { id: '2', parentId: '1', context: contextOpen },
      { id: '3', parentId: '1', context: contextOpen },
    ]);
  });

  it('getNodeChildren returns an array of children, including closed ones when onlyOpenChildren=false', () => {
    expect(
      getNodeChildren(
        [
          { id: '0', parentId: null, context: contextOpen },
          { id: '1', parentId: '0', context: contextOpen },
          { id: '2', parentId: '1', context: contextOpen },
          { id: '3', parentId: '1', context: contextOpen },
          { id: '4', parentId: '1', context: contextClosed },
        ],
        '0',
        false,
      ),
    ).toEqual([
      { id: '1', parentId: '0', context: contextOpen },
      { id: '2', parentId: '1', context: contextOpen },
      { id: '3', parentId: '1', context: contextOpen },
      { id: '4', parentId: '1', context: contextClosed },
    ]);
  });

  it('getNodeChildren handles deep parent structures correctly (onlyOpenChildren=true)', () => {
    const nodes: SessionNode[] = [
      { id: '0', parentId: null, context: contextOpen },
      { id: '1', parentId: '0', context: contextOpen },
      { id: '2', parentId: '1', context: contextClosed },
      { id: '3', parentId: '2', context: contextOpen },
      { id: '4', parentId: '2', context: contextClosed },
      { id: '5', parentId: '0', context: contextOpen },
      { id: '6', parentId: '5', context: contextOpen },
    ];

    expect(getNodeChildren(nodes, '0', true)).toEqual([
      { id: '1', parentId: '0', context: contextOpen },
      { id: '3', parentId: '2', context: contextOpen },
      { id: '5', parentId: '0', context: contextOpen },
      { id: '6', parentId: '5', context: contextOpen },
    ]);
  });

  it('getNodeChildren includes open descendants behind contextless intermediary nodes', () => {
    const nodes: SessionNode[] = [
      { id: '0', parentId: null, context: contextOpen },
      { id: '1', parentId: '0' },
      { id: '2', parentId: '1', context: contextOpen },
    ];

    expect(getNodeChildren(nodes, '0', true)).toEqual([{ id: '2', parentId: '1', context: contextOpen }]);
  });

  it('getNodeChildren handles deep parent structures correctly (onlyOpenChildren=false)', () => {
    const nodes: SessionNode[] = [
      { id: '0', parentId: null, context: contextOpen },
      { id: '1', parentId: '0', context: contextOpen },
      { id: '2', parentId: '1', context: contextClosed },
      { id: '3', parentId: '2', context: contextOpen },
      { id: '4', parentId: '2', context: contextClosed },
      { id: '5', parentId: '0', context: contextOpen },
      { id: '6', parentId: '5', context: contextOpen },
    ];

    expect(getNodeChildren(nodes, '0', false)).toEqual([
      { id: '1', parentId: '0', context: contextOpen },
      { id: '2', parentId: '1', context: contextClosed },
      { id: '3', parentId: '2', context: contextOpen },
      { id: '4', parentId: '2', context: contextClosed },
      { id: '5', parentId: '0', context: contextOpen },
      { id: '6', parentId: '5', context: contextOpen },
    ]);
  });

  it('getNodeAncestors returns an array of ancestors', () => {
    expect(
      getNodeAncestors(
        [
          { id: '0', parentId: null },
          { id: '1', parentId: '0' },
          { id: '2', parentId: '1' },
        ],
        '2',
      ),
    ).toEqual([
      { id: '1', parentId: '0' },
      { id: '0', parentId: null },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// utils/event.test.ts (FLT-ALG-26, FLT-A11Y-01). Upstream mocks the platform flags with jsdom off; the port re-imports the
// module over a mutable copy of `./platform` (the dom.test.ts precedent).
// ---------------------------------------------------------------------------------------------------------------

describe('isVirtualPointerEvent', () => {
  const flags = { android: false };

  async function load() {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return {
        ...actual,
        platform: {
          ...actual.platform,
          env: { ...actual.platform.env, jsdom: false },
          os: {
            ...actual.platform.os,
            get android() {
              return flags.android;
            },
          },
        },
      };
    });
    const module = await import('./interactions');
    vi.doUnmock('./platform');
    return module.isVirtualPointerEvent;
  }

  function pointerEvent(overrides: Partial<PointerEvent>): PointerEvent {
    return {
      type: 'pointerdown',
      width: 1,
      height: 1,
      pressure: 0,
      detail: 0,
      buttons: 0,
      pointerType: 'mouse',
      ...overrides,
    } as PointerEvent;
  }

  it('recognizes a pressureless 1x1 mouse pointerdown as a screen reader press', async () => {
    const isVirtualPointerEvent = await load();
    expect(isVirtualPointerEvent(pointerEvent({}))).toBe(true);
  });

  it('ignores a pressed mouse', async () => {
    const isVirtualPointerEvent = await load();
    expect(isVirtualPointerEvent(pointerEvent({ pressure: 0.5 }))).toBe(false);
    expect(isVirtualPointerEvent(pointerEvent({ pressure: 0, buttons: 1 }))).toBe(false);
  });

  it('recognizes a TalkBack press with a pressed button on Android', async () => {
    const isVirtualPointerEvent = await load();
    flags.android = true;
    try {
      expect(isVirtualPointerEvent(pointerEvent({ buttons: 1 }))).toBe(true);
      expect(isVirtualPointerEvent(pointerEvent({ buttons: 1, pressure: 0.5 }))).toBe(false);
    } finally {
      flags.android = false;
    }
  });

  it('ignores the same shape on other pointer types', async () => {
    const isVirtualPointerEvent = await load();
    expect(isVirtualPointerEvent(pointerEvent({ pointerType: 'touch' }))).toBe(false);
    expect(isVirtualPointerEvent(pointerEvent({ pointerType: 'pen' }))).toBe(false);
  });

  it('ignores the same shape on events other than pointerdown', async () => {
    const isVirtualPointerEvent = await load();
    expect(isVirtualPointerEvent(pointerEvent({ type: 'pointerup' }))).toBe(false);
    expect(isVirtualPointerEvent(pointerEvent({ type: 'pointermove' }))).toBe(false);
  });

  it('recognizes an iOS VoiceOver touch', async () => {
    const isVirtualPointerEvent = await load();
    expect(isVirtualPointerEvent(pointerEvent({ pointerType: 'touch', width: 0.333, height: 0.333 }))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The session (ADR 04 Amendments 2026-10-27, decision 3; FLT-STR-03..09, FLT-STA-02/03, FLT-EVT-02)
// ---------------------------------------------------------------------------------------------------------------

describe('the session', () => {
  it('port: the bus calls every listener of a name in registration order, a second registration is a no-op, and off removes one', () => {
    const events = createEventEmitter();
    const calls: string[] = [];
    const first = (data: unknown) => calls.push(`first:${String(data)}`);
    const second = (data: unknown) => calls.push(`second:${String(data)}`);
    events.on('openchange', first);
    events.on('openchange', second);
    events.on('openchange', first);
    events.on('other', second);

    events.emit('openchange', 1);
    events.off('openchange', first);
    events.emit('openchange', 2);

    expect(calls).toEqual(['first:1', 'second:1', 'second:2']);
  });

  it('uses the supplied root store while preserving DOM and position references', () => {
    const popup = harness();
    const referenceElement = element('button', 'reference');
    const floatingElement = element('div');
    popup.attachSession();
    popup.attachTrigger(referenceElement);
    popup.attachFloating(floatingElement);
    popup.setOpen(true, 'none', 'reference');

    const session = getSession(popup.token)!;
    const context = session.dataRef.current.floatingContext!;

    expect(session.node.context).toBe(context);
    expect(context.dataRef).toBe(session.dataRef);
    expect(context.events).toBe(session.events);
    expect(context.elements.floating).toBe(floatingElement);
    expect(context.elements.domReference).toBe(referenceElement);
    expect(session.domReferenceElement).toBe(referenceElement);
    expect(session.positionReference).toBeNull();
  });

  it('port: the first handle that names a token creates its session in any attach order, and the last dispose deletes it', () => {
    const popup = harness();
    const trigger = popup.attachTrigger(element('button', 'trigger'));
    const created = getSession(popup.token);
    expect(created?.triggerElements.getById('trigger')).toBe(document.getElementById('trigger'));

    const root = popup.attachSession();
    const floating = popup.attachFloating(element('div'));
    expect(getSession(popup.token)).toBe(created);

    trigger.dispose();
    root.dispose();
    expect(getSession(popup.token)).toBe(created);
    expect(created?.triggerElements.size).toBe(0);

    floating.dispose();
    floating.dispose();
    expect(getSession(popup.token)).toBeUndefined();
  });

  it('port: another module holds a session through acquireSession until it releases it, and the reset clears the map', () => {
    const held = acquireSession('positioned');
    const popup = harness({ token: 'positioned' });
    popup.attachSession().dispose();
    expect(getSession('positioned')).toBe(held);

    releaseSession(held);
    expect(getSession('positioned')).toBeUndefined();

    acquireSession('kept');
    resetInteractionsForTest();
    expect(getSession('kept')).toBeUndefined();
  });

  it('port: the token form attaches an elementless session from the options token and never resolves an element', () => {
    const fake = createFakeTwin();
    const handle = attach(null, JSON.stringify({ sessionToken: 'no-element', session: { open: true } }), fake.twin);

    expect(getSession('no-element')?.open).toBe(true);
    handle.dispose();
    expect(getSession('no-element')).toBeUndefined();
  });

  it('port: the session emits openchange once per relayed revision, after recording the open event, and none for an update that does not move it', () => {
    const popup = harness();
    popup.attachSession();
    popup.attachTrigger(element('button', 'trigger'));
    const session = getSession(popup.token)!;
    const seen: { details: SessionOpenChangeDetails; openEvent: Event | undefined; open: boolean }[] = [];
    session.events.on('openchange', (details: SessionOpenChangeDetails) => {
      seen.push({ details, openEvent: session.dataRef.current.openEvent, open: session.open });
    });

    popup.setOpen(true, 'trigger-press', 'trigger');
    popup.updateSession({});
    popup.setOpen(false, 'outside-press');

    expect(seen.map((entry) => [entry.details.open, entry.details.reason, entry.open])).toEqual([
      [true, 'trigger-press', false],
      [false, 'outside-press', true],
    ]);
    expect(seen[0]?.details.triggerElement).toBe(document.getElementById('trigger'));
    expect(seen[0]?.details.nested).toBe(false);
    expect(session.open).toBe(false);
    expect(session.dataRef.current.openEvent).toBeUndefined();
  });

  it('port: a named element is the trigger element of the next relayed focus-out close without a trigger, and of that close only', () => {
    const popup = harness();
    popup.attachSession();
    popup.attachTrigger(element('button', 'trigger'));
    const session = getSession(popup.token)!;
    const guard = element('span', 'guard');
    const seen: SessionOpenChangeDetails[] = [];
    session.events.on('openchange', (details: SessionOpenChangeDetails) => seen.push(details));
    popup.setOpen(true, 'trigger-press', 'trigger');

    nameRelayTrigger(session, guard);
    popup.setOpen(false, 'focus-out');
    popup.setOpen(true, 'trigger-press', 'trigger');
    popup.setOpen(false, 'focus-out');

    expect(seen.map((details) => [details.open, details.reason, details.triggerElement?.id])).toEqual([
      [true, 'trigger-press', 'trigger'],
      [false, 'focus-out', 'guard'],
      [true, 'trigger-press', 'trigger'],
      [false, 'focus-out', undefined],
    ]);
  });

  it('port: a canceled request moves no revision and emits nothing, and a committed one carries its own event', () => {
    let cancel = true;
    const popup = harness({
      onOpenChange: (_open, details) => {
        if (cancel) {
          details.cancel();
        }
      },
    });
    popup.attachSession();
    const session = getSession(popup.token)!;
    const reasons: (string | undefined)[] = [];
    const events: (Event | undefined)[] = [];
    session.events.on('openchange', (details: SessionOpenChangeDetails) => {
      reasons.push(details.reason);
      events.push(details.nativeEvent);
    });
    const fake = createFakeTwin();
    const request = attach(element('button', 'other'), JSON.stringify({ sessionToken: popup.token, trigger: {} }), fake.twin);

    popup.setOpen(true, 'trigger-press');
    expect(popup.revision).toBe(0);
    expect(reasons).toEqual([]);

    cancel = false;
    popup.setOpen(true, 'trigger-press', 'other');
    expect(popup.revision).toBe(1);
    expect(reasons).toEqual(['trigger-press']);
    expect(events[0]).toBeUndefined();
    request.dispose();
  });

  it('port: a nested session joins its parent through the cascaded token; the tree sees the open child and the topmost gate the later open', () => {
    const outer = harness();
    const inner = harness();
    outer.attachSession();
    outer.attachFloating(element('div'));
    inner.attachSession({ session: { parentToken: outer.token } });
    inner.attachFloating(element('div'));
    const outerSession = getSession(outer.token)!;
    const innerSession = getSession(inner.token)!;
    const nested: boolean[] = [];
    innerSession.events.on('openchange', (details: SessionOpenChangeDetails) => nested.push(details.nested));

    outer.setOpen(true);
    inner.setOpen(true);

    expect(innerSession.nested).toBe(true);
    expect(nested).toEqual([true]);
    expect(getNodeChildren(outerSession.tree.nodesRef.current, outer.token).map((node) => node.id)).toEqual([inner.token]);
    expect(getNodeAncestors(innerSession.tree.nodesRef.current, inner.token).map((node) => node.id)).toEqual([outer.token]);
    expect(innerSession.tree.events).toBe(outerSession.tree.events);
    expect(isTopmostOpenSession(innerSession)).toBe(true);
    expect(isTopmostOpenSession(outerSession)).toBe(false);

    inner.setOpen(false);
    expect(getNodeChildren(outerSession.tree.nodesRef.current, outer.token)).toEqual([]);
    expect(isTopmostOpenSession(outerSession)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// useFocus (useFocus.test.tsx; FLT-FOC-01..04, FLT-API-15, FLT-STA-02)
// ---------------------------------------------------------------------------------------------------------------

describe('useFocus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  function setup(delay?: number) {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: delay === undefined ? {} : { delay } } });
    popup.setReference(button);
    const floating = element('div');
    popup.attachFloating(floating);
    return { popup, button, floating };
  }

  it('does not reopen when focus is restored after leaving the tab', async () => {
    const { popup, button } = setup(100);

    button.focus();

    window.dispatchEvent(new Event('blur'));
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    await vi.advanceTimersByTimeAsync(200);

    expect(popup.open).toBe(false);

    // Port: the block lasts until the pointer leaves the reference; the next focus then opens after the delay.
    button.blur();
    button.dispatchEvent(new MouseEvent('mouseleave'));
    button.focus();
    await vi.advanceTimersByTimeAsync(100);
    expect(popup.open).toBe(true);
  });

  it('port: a focus opens with reason trigger-focus at once without a delay, and after the delay with one', async () => {
    const immediate = setup();
    immediate.button.focus();
    expect(immediate.popup.open).toBe(true);
    expect(immediate.popup.changes[0]?.details.reason).toBe('trigger-focus');
    expect(immediate.popup.changes[0]?.details.triggerId).toBe(immediate.button.id);
    immediate.button.blur();
    await vi.advanceTimersByTimeAsync(0);

    const delayed = setup(100);
    delayed.button.focus();
    expect(delayed.popup.open).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(delayed.popup.open).toBe(true);
  });

  // FLT-A11Y-06 (useFocus.ts:23,90-91,142-147). The flags are constants of the module, so it is imported again over a mock.
  it('port: on a Mac\'s WebKit a focus with no origin opens after a key and not after a press, but for a text field', { tags: ['coverage'] }, async () => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      const { platform } = actual;
      return { ...actual, platform: { ...platform, engine: { ...platform.engine, webkit: true }, os: { ...platform.os, mac: true } } };
    });
    const { createPopupHarness: createWebKitHarness } = await import('./test-support/interactions-harness');
    vi.doUnmock('./platform');

    const opensAfter = async (input: 'key' | 'press', tag: 'button' | 'input') => {
      const popup = createWebKitHarness();
      harnesses.push(popup);
      popup.attachSession();
      const reference = element(tag);
      popup.attachTrigger(reference, { trigger: { focus: {} } });
      popup.setReference(reference);
      document.body.dispatchEvent(input === 'key' ? new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }) : new Event('pointerdown', { bubbles: true }));
      reference.focus();
      const { open } = popup;
      reference.blur();
      await vi.advanceTimersByTimeAsync(0);
      return open;
    };

    expect(await opensAfter('key', 'button')).toBe(true);
    expect(await opensAfter('press', 'button')).toBe(false);
    expect(await opensAfter('press', 'input')).toBe(true);
  });

  // Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26): React batches a close and the reopen of the same
  // task into no change, so FloatingFocusManager's initial focus does not run again; the open of such a reopen is marked.
  it('port: a focus open requested in the task of its session\'s close request is marked a collapsed reopen; a later task\'s is not', async () => {
    const { popup, button } = setup();
    const session = getSession(popup.token)!;

    noteCloseRequest(session);
    button.focus();
    expect(popup.open).toBe(true);
    const mark = session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined;
    expect(mark?.event.type).toBe(session.dataRef.current.openEvent?.type);
    expect(mark?.event).toBe(session.dataRef.current.openEvent);

    // A later task: the blur's own close request ends with its task, and the next focus open replaces the mark with none.
    button.blur();
    await vi.advanceTimersByTimeAsync(10);
    popup.setOpen(false, 'none');
    await vi.advanceTimersByTimeAsync(10);
    button.focus();
    expect(popup.open).toBe(true);
    expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeUndefined();
  });

  // PR 400's verifier nits (issue 372): the mark names only the open it marked. A stand-in of the reopen's event (Server's
  // relay, once the close's commit ended the request's pairing) keeps it with the request's type and reason, and the mark
  // then holds the stand-in the session recorded as its open event.
  it('port: a relayed stand-in of the reopen keeps its collapsed-reopen mark with the request\'s reason, and the mark then names it', async () => {
    // The reopen's request is held (its commit has not arrived); C#'s commits then arrive in Server's order.
    const held: { commit: boolean } = { commit: false };
    const popup = harness(held);
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);
    const session = getSession(popup.token)!;

    noteCloseRequest(session);
    button.focus();
    const mark = session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen;
    expect(mark).toBeDefined();
    held.commit = true;
    popup.setOpen(false, 'focus-out');
    popup.setOpen(true, 'trigger-focus', button.id, mark.event.type);

    const openEvent = session.dataRef.current.openEvent;
    expect(openEvent).not.toBe(mark.event);
    expect((session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined)?.event).toBe(openEvent);
  });

  // PR 410's verifier: on Server, C# moves the session's answered counter when a request arrives, before its store runs,
  // and answers each request with its own update, so an update that moves the counter and no revision can land between
  // the close's commit and the reopen's. It answers a request that already committed or is still running, not a reopen C#
  // canceled, so the mark stays for the reopen's commit.
  it('port: an answered-only update between the close\'s commit and the reopen\'s keeps the collapsed-reopen mark for the reopen', async () => {
    const held: { commit: boolean } = { commit: false };
    const popup = harness(held);
    popup.answering = false;
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);
    const session = getSession(popup.token)!;

    noteCloseRequest(session);
    button.focus();
    const mark = session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen;
    expect(mark).toBeDefined();
    held.commit = true;
    popup.setOpen(false, 'focus-out');
    popup.updateSession({ session: { answered: 1 } });
    popup.setOpen(true, 'trigger-focus', button.id, mark.event.type);

    const openEvent = session.dataRef.current.openEvent;
    expect(openEvent).not.toBe(mark.event);
    expect((session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined)?.event).toBe(openEvent);
  });

  it('port: an open committed for another reason clears the collapsed-reopen mark it does not name', async () => {
    const held: { commit: boolean } = { commit: false };
    const popup = harness(held);
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);
    const session = getSession(popup.token)!;

    noteCloseRequest(session);
    button.focus();
    const mark = session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen;
    expect(mark).toBeDefined();
    held.commit = true;
    popup.setOpen(false, 'focus-out');
    popup.setOpen(true, 'imperative-action', null, mark.event.type);

    expect(popup.open).toBe(true);
    expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeUndefined();
  });

  // A close dropped because another close of the session is in flight is not this task's close request, so the open that
  // follows it in the task is no collapsed reopen.
  it('port: a close request that is dropped marks no collapsed reopen', async () => {
    const dropped = setup();
    const droppedSession = getSession(dropped.popup.token)!;
    dropped.button.focus();
    expect(dropped.popup.open).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(claimSessionClose(droppedSession)).not.toBeNull();
    dropped.button.blur();
    vi.advanceTimersToNextTimer();
    expect(dropped.popup.open).toBe(true);
    dropped.popup.setOpen(false, 'none');
    dropped.button.focus();
    expect(dropped.popup.open).toBe(true);
    expect(droppedSession.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeUndefined();
  });

  // Restored from 004a331a, adapted (audit 2026-12-01, composite F5): a reopen C# cancels commits no open, so its mark would
  // wait for a later open of the same type and reason and settle onto it, skipping that open's initial focus. C# names the
  // declined request in its answer (ADR 04 Amendments 2026-12-01), which an answered-only update does not (PR 410).
  it('port: a reopen C# cancels leaves no collapsed-reopen mark for a later open', async () => {
    let cancelOpen = false;
    const popup = harness({ onOpenChange: (open, details) => (open && cancelOpen ? details.cancel() : undefined) });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);
    const session = getSession(popup.token)!;

    noteCloseRequest(session);
    cancelOpen = true;
    button.focus();

    expect(popup.changes.at(-1)?.details.isCanceled).toBe(true);
    expect(popup.open).toBe(false);
    expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeUndefined();
  });

  // Issue 297 (design point 10e-1 (a), chosen by the user 2026-11-25): React applies a re-render's props after the event
  // handler that caused it, so a focus inside that handler still meets the old listener (useListNavigation.ts:771-792
  // focuses a bar trigger after its menu's close, while the trigger still has its bar-open `useFocus`). On WebAssembly
  // C# turns the option off inside the same handler: the listener stays until the end of the task.
  it('port: an update that turns the focus off inside a task keeps the listener until the task ends', async () => {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    const handle = popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);
    popup.attachFloating(element('div'));

    handle.update(JSON.stringify({ sessionToken: popup.token, trigger: {} }));
    button.focus();
    expect(popup.open).toBe(true);
    expect(popup.changes.at(-1)?.details.reason).toBe('trigger-focus');

    popup.setOpen(false, 'none');
    button.blur();
    await vi.advanceTimersByTimeAsync(0);
    button.dispatchEvent(new MouseEvent('mouseleave'));
    button.focus();
    expect(popup.open).toBe(false);
  });

  it('port: a press or Escape close relayed to the session blocks the next focus on that reference until the pointer leaves it', () => {
    const { popup, button } = setup();
    popup.setOpen(true, 'trigger-press', button.id);
    popup.setOpen(false, 'escape-key');

    button.focus();
    expect(popup.open).toBe(false);

    button.blur();
    button.dispatchEvent(new MouseEvent('mouseleave'));
    button.focus();
    expect(popup.open).toBe(true);
  });

  // M5 track 8 (issue 195), Menubar on a slow WebAssembly host: the popup's focus manager can move focus into it before the
  // positioner's floating handle attaches. Base UI's floating ref is set at commit; the session names the popup by its
  // floating id, so a blur into it keeps the popup open.
  it('port: a blur into the popup the session names by its floating id keeps it open before the floating handle attaches', async () => {
    const popup = harness();
    const content = element('div', 'named-popup');
    const inside = document.createElement('button');
    content.append(inside);
    popup.attachSession({ session: { floatingId: 'named-popup' } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    popup.setReference(button);

    button.focus();
    expect(popup.open).toBe(true);

    inside.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);
  });

  it('port: a blur closes after 0 ms unless focus moved into the floating element, onto an outside focus guard or onto another enabled trigger', async () => {
    const { popup, button, floating } = setup();
    const inside = document.createElement('button');
    floating.append(inside);
    const guard = element('span');
    guard.tabIndex = 0;
    guard.setAttribute('data-base-ui-focus-guard', '');
    guard.setAttribute('data-type', 'outside');
    const other = element('button');
    popup.attachTrigger(other);
    const outside = element('button');

    button.focus();
    expect(popup.open).toBe(true);

    inside.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    button.focus();
    guard.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    button.focus();
    other.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    button.focus();
    outside.focus();
    expect(popup.open).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(false);
    expect(popup.changes.at(-1)?.details.reason).toBe('trigger-focus');
  });

  it('port: a focus moving between two enabled triggers of an open popup opens at once despite the delay', () => {
    const { popup, button } = setup(100);
    const other = element('button');
    popup.attachTrigger(other, { trigger: { focus: { delay: 100 } } });
    popup.setOpen(true, 'trigger-hover', button.id);

    button.focus();
    other.focus();

    expect(popup.changes.at(-1)?.details.triggerId).toBe(other.id);
    expect(popup.activeTriggerId).toBe(other.id);
  });

  it('port: with nestedTooltipTriggers a focus inside an enabled nested tooltip trigger is left to it, and a focus on the trigger opens', () => {
    const popup = harness();
    popup.attachSession();
    const outer = element('div');
    outer.tabIndex = 0;
    outer.setAttribute('data-base-ui-tooltip-trigger', '');
    const inner = document.createElement('button');
    inner.setAttribute('data-base-ui-tooltip-trigger', '');
    outer.append(inner);
    popup.attachTrigger(outer, { trigger: { focus: {}, hover: { nestedTooltipTriggers: true } } });
    popup.setReference(outer);

    inner.focus();
    expect(popup.changes).toEqual([]);

    outer.focus();
    expect(popup.open).toBe(true);
  });

  it('port: a focus open of a delay group member while another member is open carries the instant phase', async () => {
    const token = 'focus-group';
    attach(null, JSON.stringify({ provider: { token, delayOpen: 600, delayClose: 0 } }), createFakeTwin().twin);
    const first = harness();
    first.attachSession();
    const firstTrigger = element('button');
    first.attachTrigger(firstTrigger, { trigger: { hover: { delayGroupToken: token } } });
    const second = harness();
    second.attachSession();
    const secondTrigger = element('button');
    second.attachTrigger(secondTrigger, { trigger: { focus: {}, hover: { delayGroupToken: token } } });

    first.setOpen(true, 'trigger-hover', firstTrigger.id, 'mouseenter');
    await Promise.resolve();
    secondTrigger.focus();

    expect(second.changes.at(-1)?.open).toBe(true);
    expect(second.changes.at(-1)?.details.instant).toBe(true);
  });
});

// #region click tests

// ---------------------------------------------------------------------------------------------------------------
// useClick (useClick.test.tsx; FLT-PTR-01..06, FLT-ALG-16, FLT-STA-01, FLT-STA-03, FLT-STA-04, FLT-API-06, FLT-EVT-04)
// and the decision point `press` (ADR 04 Amendments 2026-10-27). Every title runs in both modes: Server (the press is
// reported and committed by the harness as C# would, a round trip later) and WebAssembly (handed over, then `press`).
// ---------------------------------------------------------------------------------------------------------------

describe.each([false, true])('useClick (synchronous: %s)', (synchronous) => {
  let frames: FrameRequestCallback[] = [];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
  });

  function runFrames(): void {
    const pending = frames;
    frames = [];
    pending.forEach((callback) => callback(0));
  }

  function createMouseEvent(type: string, options: MouseEventInit = {}) {
    return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...options });
  }

  function createPointerEvent(type: string, pointerType: string) {
    const event = createMouseEvent(type) as PointerEvent;
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    return event;
  }

  function click(target: Element) {
    target.dispatchEvent(createMouseEvent('click'));
  }

  function pressMouse(target: Element) {
    target.dispatchEvent(createPointerEvent('pointerdown', 'mouse'));
    target.dispatchEvent(createMouseEvent('mousedown'));
    target.dispatchEvent(createMouseEvent('click'));
    runFrames();
  }

  function App(props: { initialOpen?: boolean; typeable?: boolean; click?: Record<string, unknown>; onTriggerClick?: () => boolean | void } = {}) {
    const popup = harness({ synchronous, open: props.initialOpen ?? false, onTriggerClick: props.onTriggerClick });
    popup.attachSession();
    const reference = props.typeable ? element('input') : element('button');
    popup.attachTrigger(reference, { trigger: { click: props.click ?? {} } });
    popup.setReference(reference);
    return { popup, reference };
  }

  it('opens and closes on repeated clicks', () => {
    const { popup, reference } = App();
    expect(popup.open).toBe(false);

    click(reference);
    expect(popup.open).toBe(true);

    click(reference);
    expect(popup.open).toBe(false);
  });

  it('keeps open on repeated clicks when toggle is false', () => {
    const { popup, reference } = App({ click: { toggle: false } });

    click(reference);
    click(reference);

    expect(popup.open).toBe(true);
  });

  it('opens from the mousedown event path', () => {
    const { popup, reference } = App({ click: { event: 'mousedown' } });

    pressMouse(reference);
    expect(popup.open).toBe(true);
  });

  it('closes from the mousedown event path', () => {
    const { popup, reference } = App({ click: { event: 'mousedown' }, initialOpen: true });

    pressMouse(reference);
    expect(popup.changes.at(-1)?.open).toBe(false);
    expect(popup.open).toBe(false);
  });

  it('ignores the click event after mousedown when event is mousedown-only', () => {
    const { popup, reference } = App({ click: { event: 'mousedown-only' } });

    pressMouse(reference);
    expect(popup.open).toBe(true);

    click(reference);
    expect(popup.open).toBe(true);
  });

  it('ignores mouse input when ignoreMouse is true', () => {
    const { popup, reference } = App({ click: { ignoreMouse: true } });

    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    click(reference);
    expect(popup.open).toBe(false);

    // Port: a touch press still toggles.
    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    click(reference);
    expect(popup.open).toBe(true);
  });

  it('delays touch opening when touchOpenDelay is set', async () => {
    vi.useFakeTimers();
    const { popup, reference } = App({ click: { touchOpenDelay: 100 } });

    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    click(reference);

    expect(popup.open).toBe(false);

    await vi.advanceTimersByTimeAsync(100);

    expect(popup.open).toBe(true);
  });

  it('delays touch opening from the deferred mousedown event path', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const { popup, reference } = App({ click: { event: 'mousedown', touchOpenDelay: 100 } });

    reference.dispatchEvent(createPointerEvent('pointerdown', 'touch'));
    reference.dispatchEvent(createMouseEvent('mousedown'));
    reference.dispatchEvent(createMouseEvent('click'));

    expect(popup.open).toBe(false);

    runFrames();

    expect(popup.open).toBe(false);

    await vi.advanceTimersByTimeAsync(100);

    expect(popup.open).toBe(true);
  });

  it('does not delay touch closing', () => {
    vi.useFakeTimers();
    const { popup, reference } = App({ initialOpen: true, click: { touchOpenDelay: 100 } });

    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    click(reference);

    expect(popup.changes.at(-1)?.open).toBe(false);
    expect(popup.open).toBe(false);
  });

  it('uses the configured reason', () => {
    const { popup, reference } = App({ click: { reason: 'input-press' }, typeable: true });

    click(reference);

    expect(popup.changes[0]?.open).toBe(true);
    expect(popup.changes[0]?.details.reason).toBe('input-press');
  });

  // PSH-ALG-20 (useMixedToggleClickHandler.ts:12-43; MenuTrigger.tsx:209-213), M5 track 2: a mousedown that matches the
  // action arms a one-shot suppression of the next click on the trigger, and the next document click disarms it.
  it('port: with the mixed toggle, the click after an arming mousedown asks nothing, and the document click disarms it', () => {
    const { popup, reference } = App({ click: { mouseDownAction: 'open' } });

    reference.dispatchEvent(createMouseEvent('mousedown'));
    click(reference);
    expect(popup.changes).toEqual([]);
    expect(popup.open).toBe(false);

    click(reference);
    expect(popup.open).toBe(true);

    reference.dispatchEvent(createMouseEvent('mousedown'));
    click(reference);
    expect(popup.open).toBe(false);
  });

  it('stickIfOpen true keeps a hover-opened popup open on first click', () => {
    const { popup, reference } = App({ click: { stickIfOpen: true } });

    // The hover open, committed by C# with its `mouseenter` (the hover region's request is proven in its own block).
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    click(reference);

    expect(popup.open).toBe(true);
    expect(getSession(popup.token)?.dataRef.current.openEvent?.type).toBe('click');
  });

  // Gap 16 (ADR 04 Amendments 2026-10-29): Base UI's useClick writes the open event in its click handler; the port records
  // the click-like open event on the press's request, before C# commits it, and rolls it back on a cancellation answer.
  function hoverOpened(options: { synchronous: boolean; commit?: boolean; onOpenChange?: (open: boolean, details: HarnessChangeDetails) => void }) {
    const popup = harness(options);
    popup.attachSession();
    const reference = element('button');
    popup.attachTrigger(reference, { trigger: { click: { stickIfOpen: true } } });
    popup.setReference(reference);
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    return { popup, reference, openEvent: () => getSession(popup.token)?.dataRef.current.openEvent?.type };
  }

  it('port: a press on a hover-opened popup records the click as the open event on its request, before the commit', () => {
    const options = { synchronous, commit: true };
    const { reference, openEvent } = hoverOpened(options);
    options.commit = false;

    click(reference);

    expect(openEvent()).toBe('click');
  });

  it('port: a press whose request C# cancels rolls the recorded open event back', () => {
    let duringRequest: string | undefined;
    const { popup, reference, openEvent } = hoverOpened({
      synchronous,
      onOpenChange: (_open, details) => {
        if (details.reason === 'trigger-press') {
          duringRequest = getSession(popup.token)?.dataRef.current.openEvent?.type;
          details.cancel();
        }
      },
    });

    click(reference);

    expect(duringRequest).toBe('click');
    expect(openEvent()).toBe('mouseenter');
  });

  // G4 (M5 track 5, settled by the orchestrator 2026-11-04): on Server a press can land after a hover open was requested
  // and before C# commits it. Base UI's click upgrades the hover open its store already holds, so the hover's commit,
  // relayed after the press, keeps the press's click as the open event; an answer that leaves the press pending still rolls
  // it back (gap 16). A press made while the session already held the open is never kept by a later commit: C# answers it
  // with no relay, and NavigationMenu's switch clears the open event as Base UI's trigger does (NAV-PTR-07).
  it('port: a hover commit relayed after a press keeps the press’s click until an answer leaves it pending, and never keeps a press on an open popup', () => {
    let cancel = false;
    const options = {
      synchronous,
      commit: false,
      onOpenChange: (_open: boolean, details: HarnessChangeDetails) => {
        if (cancel) {
          details.cancel();
        }
      },
    };
    const popup = harness(options);
    popup.attachSession();
    const reference = element('button');
    popup.attachTrigger(reference, { trigger: { click: { stickIfOpen: true } } });
    popup.setReference(reference);
    const openEvent = () => getSession(popup.token)?.dataRef.current.openEvent?.type;

    click(reference);
    expect(openEvent()).toBe('click');

    options.commit = true;
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');

    expect(popup.open).toBe(true);
    expect(openEvent()).toBe('click');

    // C# answers a request without a commit (a cancel), and the press is still pending.
    cancel = true;
    popup.setOpen(true, 'trigger-press', reference.id, 'click');
    expect(openEvent()).toBe('mouseenter');

    // NavigationMenu's quick click, then a hover switch: the press on the hover-open popup gets no relay, the switch clears
    // the open event, and the switch's commit does not bring the click back.
    const switching = { synchronous, commit: true };
    const menu = harness(switching);
    menu.attachSession();
    const first = element('button', 'first-trigger');
    const second = element('button', 'second-trigger');
    menu.attachTrigger(first, { trigger: { click: { stickIfOpen: true } } });
    menu.attachTrigger(second, { trigger: { click: { stickIfOpen: true } } });
    menu.setReference(first);
    menu.setOpen(true, 'trigger-hover', first.id, 'mouseenter');
    const menuOpenEvent = () => getSession(menu.token)?.dataRef.current.openEvent?.type;

    switching.commit = false;
    click(first);
    expect(menuOpenEvent()).toBe('click');
    clearSessionOpenEvent(menu.token);
    switching.commit = true;
    menu.setOpen(true, 'trigger-hover', second.id, 'mouseenter');

    expect(menuOpenEvent()).toBeUndefined();
  });

  describe('port: a press made before the trigger attaches', () => {
    function Early(props: { initialOpen?: boolean } = {}) {
      vi.useFakeTimers();
      recordEarlyPresses();
      const popup = harness({ synchronous, open: props.initialOpen ?? false });
      popup.attachSession();
      const reference = element('button');
      reference.setAttribute('data-base-ui-click-trigger', '');
      const attachTrigger = () => {
        popup.attachTrigger(reference, { trigger: { click: {} } });
        popup.setReference(reference);
        vi.advanceTimersByTime(0);
      };
      return { popup, reference, attachTrigger };
    }

    it('port: opens the popup as the trigger attaches, once', () => {
      const { popup, reference, attachTrigger } = Early();

      click(reference);
      expect(popup.open).toBe(false);
      attachTrigger();

      expect(popup.changes.map((change) => [change.open, change.details.reason])).toEqual([[true, 'trigger-press']]);
      vi.advanceTimersByTime(1_000);
      click(reference);
      expect(popup.open).toBe(false);
    });

    it('port: is given up for the later input of the user, and for a wait of more than five seconds', { tags: ['coverage'] }, () => {
      const pressed = Early();
      click(pressed.reference);
      pressed.reference.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      pressed.attachTrigger();
      expect(pressed.popup.changes).toEqual([]);

      const moved = Early();
      click(moved.reference);
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      moved.attachTrigger();
      expect(moved.popup.changes).toEqual([]);

      const waited = Early();
      click(waited.reference);
      vi.advanceTimersByTime(5_001);
      waited.attachTrigger();
      expect(waited.popup.changes).toEqual([]);
    });

    // The review of the scenario suite, 2026-12-16: the replay opened the popup and took the focus from where the page had put it.
    it('port: is given up when the focus moves elsewhere before the trigger attaches, not when it moves to the trigger', () => {
      const moved = Early();
      click(moved.reference);
      element('input').focus();
      moved.attachTrigger();
      expect(moved.popup.changes).toEqual([]);

      const pressed = Early();
      click(pressed.reference);
      pressed.reference.focus();
      pressed.attachTrigger();
      expect(pressed.popup.changes).toHaveLength(1);
    });

    // Blazor's FocusOnNavigate focuses the new page's heading a round trip after the render on Server, after the user's press.
    it("port: is kept when the focus moves to an element outside the tab order, as a navigation moves it to the page's heading", () => {
      const { popup, reference, attachTrigger } = Early();
      const heading = element('h1');
      heading.tabIndex = -1;
      click(reference);
      heading.focus();
      attachTrigger();
      expect([document.activeElement, popup.changes.length]).toEqual([heading, 1]);
    });

    it('port: is kept for five seconds at most, taken or not', { tags: ['coverage'] }, () => {
      const kept = () => (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('iodine.earlyPress')];
      const { reference, attachTrigger } = Early();
      click(reference);
      expect(kept()).toBeDefined();
      attachTrigger();
      vi.advanceTimersByTime(5_000);
      expect(kept()).toBeUndefined();
    });

    // Blazor dispatched the press long ago, so C# takes the verdict of the consumer's onclick from that dispatch.
    it('port: the replayed press says that its event is over', () => {
      const { popup, reference, attachTrigger } = Early();
      click(reference);
      attachTrigger();

      const presses = synchronous ? popup.pressings : popup.requests.filter((request) => request.method === 'OnPress').map((request) => request.payload);
      expect(presses).toEqual([expect.objectContaining({ open: true, deferred: true })]);
    });

    // The consumer's own handler for the press can open the popup in the task between the trigger's attach and the replay.
    it('port: asks for nothing when the popup opened after the trigger attached', { tags: ['coverage'] }, () => {
      const { popup, reference } = Early();
      click(reference);
      popup.attachTrigger(reference, { trigger: { click: {} } });
      popup.setReference(reference);
      popup.setOpen(true, 'none');
      const changes = popup.changes.length;
      vi.advanceTimersByTime(0);

      expect([popup.open, popup.changes.length]).toEqual([true, changes]);
    });

    it('port: leaves alone a popup that opened meanwhile, and a press its trigger already handled', { tags: ['coverage'] }, () => {
      const open = Early({ initialOpen: true });
      click(open.reference);
      open.attachTrigger();
      expect(open.popup.open).toBe(true);

      const handled = Early();
      handled.attachTrigger();
      click(handled.reference);
      click(handled.reference);
      expect(handled.popup.open).toBe(false);
      const changes = handled.popup.changes.length;
      handled.popup.dispose();
      handled.attachTrigger();
      expect(handled.popup.changes).toHaveLength(changes);
    });
  });

  it('stickIfOpen false closes a hover-opened popup on first click', () => {
    const { popup, reference } = App({ click: { stickIfOpen: false } });

    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    expect(popup.open).toBe(true);
    click(reference);

    expect(popup.open).toBe(false);
  });

  it('port: the press is handed over and asked through press inside the dispatch on WebAssembly, and reported with its interaction type on Server', () => {
    const { popup, reference } = App();

    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'pen' }));
    reference.dispatchEvent(createMouseEvent('click', { detail: 1 }));
    click(reference);

    if (synchronous) {
      expect(popup.pressings).toEqual([
        { open: true, reason: 'trigger-press', triggerId: reference.id, interactionType: 'pen', request: 1 },
        { open: false, reason: 'trigger-press', triggerId: reference.id, interactionType: 'keyboard', request: 2 },
      ]);
      expect(popup.decisions.map((decision) => decision.point)).toEqual(['press', 'press']);
      expect(popup.requests.filter((request) => request.method === 'OnPress')).toEqual([]);
    } else {
      const presses = popup.requests.filter((request) => request.method === 'OnPress').map((request) => request.payload);
      expect(presses.map(({ open, interactionType, triggerId, request }) => ({ open, interactionType, triggerId, request }))).toEqual([
        { open: true, interactionType: 'pen', triggerId: reference.id, request: 1 },
        { open: false, interactionType: 'keyboard', triggerId: reference.id, request: 2 },
      ]);
      expect((presses[0]?.event as { type: string }).type).toBe('click');
      expect(popup.pressings).toEqual([]);
    }
    expect(popup.open).toBe(false);
  });

  it('port: a consumer veto of the press holds on both modes', () => {
    let veto = true;
    const { popup, reference } = App({ onTriggerClick: () => (veto ? false : undefined) });

    click(reference);
    expect(popup.open).toBe(false);
    expect(popup.changes).toEqual([]);

    veto = false;
    click(reference);
    expect(popup.open).toBe(true);
  });

  // The consumer's declined onmousedown (M5 track 2): Blazor dispatches the mousedown before a frame- or touch-deferred
  // press fires, so the press says it was deferred and C# takes the consumer's verdict from that dispatch.
  // ADR 04 Amendments 2026-12-24, "a tap waits as a press does": the keys behind it met the closed popup a delay longer.
  it.each(['mousedown', 'click'] as const)('port: a tap that waited behind a choice opens at its %s, made again, without the touch delay', (event) => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const { popup, reference } = App({ click: { event, touchOpenDelay: 100 } });

    reference.dispatchEvent(createPointerEvent('pointerdown', 'touch'));
    reference.dispatchEvent(madeAgain(createMouseEvent('mousedown')));
    reference.dispatchEvent(madeAgain(createMouseEvent('click')));
    runFrames();

    expect(popup.open).toBe(true);
  });

  it('port: a press deferred to a frame or a touch delay is marked deferred, and a press inside its event is not', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const { popup, reference } = App({ click: { event: 'mousedown', touchOpenDelay: 100 } });
    const deferred = () =>
      (synchronous ? popup.pressings : popup.requests.filter((request) => request.method === 'OnPress').map((request) => request.payload)).map(
        (press) => (press as { deferred?: boolean }).deferred ?? false,
      );

    pressMouse(reference);
    expect(popup.open).toBe(true);
    click(reference);
    expect(popup.open).toBe(false);
    reference.dispatchEvent(createPointerEvent('pointerdown', 'touch'));
    reference.dispatchEvent(createMouseEvent('mousedown'));
    reference.dispatchEvent(createMouseEvent('click'));
    runFrames();
    await vi.advanceTimersByTimeAsync(100);
    expect(popup.open).toBe(true);

    expect(deferred()).toEqual([true, false, true]);
  });

  it('port: with patientClick a hover open sticks for 500 ms after its commit, then a press closes it', async () => {
    vi.useFakeTimers();
    const { popup, reference } = App({ click: { patientClick: true } });

    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    click(reference);
    expect(popup.open).toBe(true);

    popup.setOpen(false, 'trigger-hover', null, 'mouseleave');
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    await vi.advanceTimersByTimeAsync(500);
    click(reference);
    expect(popup.open).toBe(false);
  });

  // NavigationMenu's report (NAV-PTR-05; M5 track 2): the window is the session's, as Base UI keeps it on the Trigger
  // (stickIfOpenTimeout) and Popover's store does, so an uninstall of the click role within it (a role off while open)
  // leaves its timer running.
  it('port: the patient-click window outlives an uninstall of the click role, and a press after it closes the popup', async () => {
    vi.useFakeTimers();
    const popup = harness({ synchronous });
    popup.attachSession();
    const reference = element('button', 'patient-reference');
    const handle = popup.attachTrigger(reference, { trigger: { click: { patientClick: true } } });
    popup.setReference(reference);
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');

    handle.update(JSON.stringify({ sessionToken: popup.token, trigger: {} }));
    handle.update(JSON.stringify({ sessionToken: popup.token, trigger: { click: { patientClick: true } } }));
    await vi.advanceTimersByTimeAsync(500);
    click(reference);

    expect(popup.open).toBe(false);
  });

  // NAV-PTR-07 (M5 track 2): the session's recorded open event is this module's key, so a component module that switches
  // without a click (NavigationMenu's hover and key switches) clears it through an export.
  it('port: clearSessionOpenEvent forgets the open event a press recorded, and an unknown token is ignored', () => {
    const { popup, reference } = App({ click: { stickIfOpen: true } });
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
    click(reference);
    expect(getSession(popup.token)?.dataRef.current.openEvent?.type).toBe('click');

    clearSessionOpenEvent(popup.token);
    clearSessionOpenEvent('no-such-token');

    expect(getSession(popup.token)?.dataRef.current.openEvent).toBeUndefined();
  });

  // FloatingRootStore.ts:91-101 (`syncOpenEvent`): a close forgets the open event, whatever the application does with it.
  it('port: a close that a controlled Open does not follow forgets the open event, as a press outside must not count as the open\'s', () => {
    const popup = harness({ synchronous, keepOpen: true });
    popup.attachSession({ session: { dismiss: {} } });
    const reference = element('button', 'kept-reference');
    popup.attachTrigger(reference, { trigger: { click: {} } });
    popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');

    popup.setOpen(false, 'outside-press', null, 'mousedown');

    expect([popup.open, getSession(popup.token)?.dataRef.current.openEvent]).toEqual([true, undefined]);
  });

  it('port: a press on another registered trigger of an open popup keeps it open and moves the anchor', () => {
    const { popup, reference } = App();
    const other = element('button');
    popup.attachTrigger(other, { trigger: { click: {} } });

    click(reference);
    click(other);

    expect(popup.open).toBe(true);
    expect(popup.activeTriggerId).toBe(other.id);
  });
});
// #endregion click tests

// #region dismiss tests
// ---------------------------------------------------------------------------------------------------------------
// useDismiss (useDismiss.test.tsx; FLT-DIS-01..06, FLT-DIS-08..16, FLT-KEY-02/03, FLT-PTR-26..30, FLT-API-01/02/07,
// FLT-A11Y-02/05, FLT-ALG-17, FLT-STR-07, FLT-FOC-01, FLT-EVT-01) and the `escape` point (FLT-KEY-01, FLT-EVT-05; the
// port titles at the end). The translation:
// - An `App` renders a reference button, a floating element and the hooks: a harness plays the popup, the button is a
//   trigger handle made the anchor with `setReference` (the test shim's `refs.setReference`), and "not in the document"
//   reads `open` false, since the port keeps a closed popup's element. A consumer's `onClick`/`onPointerDown` that sets
//   state is a listener that calls `setOpen`, as the store write would.
// - `useClick` (the click region) is stood in by the `setOpen` its press would request.
// - `FloatingPortal` places the floating element in `document.body` (or the container given); a nested popup is a
//   harness whose `session.parentToken` is the enclosing token: the `FloatingTree`/`FloatingNode` relation, and the
//   React ancestry a portal keeps.
// - `FloatingFocusManager` (track 4) is stood in by what it leaves that dismissal reads: the `data-base-ui-inert` marker
//   on the elements outside the popup at open, and the element focused when an Escape is pressed.
// - Base UI's `outsidePress` function becomes the Dialog predicate set of the port (`primaryButtonOnly`, `singleTouch`,
//   `ownBackdropIds`, `topmost`); each title names the predicate that answers as the function did.
// - Titles an Escape closes on run in both modes (`inBothModes`), since the `escape` point is on their path.
// - An absence-only title ends with a `// Port:` step that needs the behaviour, so each title fails without it.
// - Left out: "dismisses with escape key", "calls preventDefault on escape key dismiss", "does not call preventDefault on
//   escape key if close is canceled" (FLT-KEY-01, FLT-EVT-05: L4, the worker's; the verdicts are proven here by port
//   titles); "dismisses when clicking outside a shared shadow root while focus is managed" (it runs with the focus manager
//   in `focus-manager.test.ts` "with the interactions session", M4 track 4, 2026-10-28). FLT-DIS-07 (the scrollbar press)
//   needs layout and has no title.
// ---------------------------------------------------------------------------------------------------------------
import { normalizeBubbles as normalizeDismissBubbles, type DismissOptions as DismissProps } from './interactions';

describe('useDismiss', () => {
  const sloppy = { mouse: 'sloppy', touch: 'sloppy' } as const;
  const intentional = { mouse: 'intentional', touch: 'intentional' } as const;
  // FLT-EVT-01: the App helper asserts the reason of every change (useDismiss.test.tsx:41-55). A mismatch is recorded
  // and failed after the test, since a throw inside the harness's commit would land in a DOM listener.
  const reasonErrors: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    expect(reasonErrors.splice(0)).toEqual([]);
  });

  function dispatch<E extends Event>(target: EventTarget, event: E): E {
    target.dispatchEvent(event);
    return event;
  }

  // `fireEvent`'s defaults: the events bubble, are cancelable and composed.
  const pointer = (target: EventTarget, type: string, init: PointerEventInit = {}) =>
    dispatch(target, new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  const mouse = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
    dispatch(target, new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  const keyDown = (target: EventTarget, init: KeyboardEventInit = {}) =>
    dispatch(target, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true, ...init }));
  // A popup as C# renders a modal one: its portal holds the internal backdrop, inert-marked from its render, and the floating element.
  const withInternalBackdrop = () => {
    const portal = element('div');
    portal.setAttribute('data-base-ui-portal', '');
    const backdrop = document.createElement('div');
    backdrop.id = 'backdrop';
    backdrop.setAttribute('data-base-ui-inert', '');
    const floating = document.createElement('div');
    portal.append(backdrop, floating);
    return floating;
  };
  const composition = (target: EventTarget, type: 'compositionstart' | 'compositionend') =>
    dispatch(target, new CompositionEvent(type, { bubbles: true, cancelable: true, composed: true }));

  interface TouchPoint {
    identifier: number;
    target: EventTarget;
    clientX: number;
    clientY: number;
  }

  // jsdom's TouchEvent takes no touch lists in its init, so they are defined on the event, as `fireEvent` does.
  const touch = (target: EventTarget, type: string, touches: TouchPoint[], changedTouches: TouchPoint[] = touches) => {
    const event = new TouchEvent(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, 'touches', { value: touches });
    Object.defineProperty(event, 'changedTouches', { value: changedTouches });
    return dispatch(target, event);
  };

  // user-event's primary mouse click: the pointer, mouse and click events of one press.
  const userClick = (target: EventTarget) => {
    pointer(target, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 });
    mouse(target, 'mousedown', { button: 0, buttons: 1, detail: 1 });
    pointer(target, 'pointerup', { pointerType: 'mouse', button: 0 });
    mouse(target, 'mouseup', { button: 0, detail: 1 });
    pointer(target, 'click', { pointerType: 'mouse', button: 0, detail: 1 });
  };

  // user-event's `{Escape}`: a keydown and a keyup on the focused element.
  const userEscape = () => {
    const target = document.activeElement ?? document.body;
    const event = keyDown(target);
    dispatch(target, new KeyboardEvent('keyup', { key: 'Escape', bubbles: true, cancelable: true, composed: true }));
    return event;
  };

  const allowPropagation = (details: { allowPropagation(): void }) => details.allowPropagation();
  const cancel = (details: { cancel(): void }) => details.cancel();
  const cancelAndAllowPropagation = (details: { cancel(): void; allowPropagation(): void }) => {
    details.cancel();
    details.allowPropagation();
  };

  // Runs a body on Blazor Server, then on WebAssembly, with a clean page in between.
  async function inBothModes(body: (synchronous: boolean) => void | Promise<void>): Promise<void> {
    for (const synchronous of [false, true]) {
      try {
        await body(synchronous);
      } catch (error) {
        if (error instanceof Error) {
          error.message = `[synchronous: ${synchronous}] ${error.message}`;
        }
        throw error;
      }
      for (const created of harnesses.splice(0)) {
        created.dispose();
      }
      resetInteractionsForTest();
      document.body.replaceChildren();
      vi.clearAllTimers();
    }
  }

  interface AppProps extends DismissProps {
    referencePress?: boolean;
    onClose?: () => void;
    synchronous?: boolean;
  }

  // useDismiss.test.tsx:34-71: an open popup, its reference button and a floating element with an input.
  function renderApp(props: AppProps = {}) {
    const { referencePress = false, onClose, synchronous = false, ...dismiss } = props;
    const popup = harness({
      open: true,
      synchronous,
      onOpenChange(open, details) {
        const expected = dismiss.outsidePress ? 'outside-press' : dismiss.escapeKey ? 'escape-key' : referencePress ? 'trigger-press' : null;
        if (expected !== null && details.reason !== expected) {
          reasonErrors.push(`expected the reason ${expected}, got ${details.reason}`);
        }
        if (!dismiss.outsidePress && dismiss.escapeKey && !open) {
          onClose?.();
        }
      },
    });
    popup.attachSession({ session: { dismiss } });
    const reference = element('button');
    popup.attachTrigger(reference, { trigger: { referencePress } });
    popup.setReference(reference);
    const floating = element('div');
    floating.setAttribute('role', 'tooltip');
    const input = document.createElement('input');
    floating.append(input);
    popup.attachFloating(floating);
    return { popup, reference, floating, input };
  }

  // PersistentDismiss: the hook stays mounted while closed; the open and close buttons set the state directly.
  function renderPersistentDismiss(synchronous: boolean, withInput = false) {
    const popup = harness({ open: true, synchronous });
    popup.attachSession({ session: { dismiss: {} } });
    const reference = element('button');
    popup.attachTrigger(reference);
    popup.setReference(reference);
    const openButton = element('button');
    openButton.textContent = 'open';
    openButton.addEventListener('click', () => popup.setOpen(true));
    const closeButton = element('button');
    closeButton.textContent = 'close';
    closeButton.addEventListener('click', () => popup.setOpen(false));
    const tooltip = element('div');
    tooltip.setAttribute('role', 'tooltip');
    const input = document.createElement('input');
    if (withInput) {
      tooltip.append(input);
    }
    popup.attachFloating(tooltip);
    return { popup, openButton, closeButton, input };
  }

  describe('default options', () => {
    it('registers outside press touch listeners as passive', () => {
      const addEventListenerSpy = vi.spyOn(document, 'addEventListener');

      renderApp();

      for (const eventName of ['touchstart', 'touchmove', 'touchend']) {
        expect(addEventListenerSpy).toHaveBeenCalledWith(eventName, expect.any(Function), { capture: true, passive: true });
      }
    });

    it('does not dismiss with escape key if IME is active', async () => {
      await inBothModes(async (synchronous) => {
        const onClose = vi.fn();
        const { input } = renderApp({ onClose, escapeKey: true, synchronous });

        input.focus();

        // "あ" is entered and Escape is pressed to cancel the IME composition.
        input.value = 'あ';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        composition(input, 'compositionstart');
        keyDown(input);
        composition(input, 'compositionend');

        // The compositionend timeout tick (Safari).
        await vi.advanceTimersByTimeAsync(0);

        expect(onClose).toHaveBeenCalledTimes(0);

        keyDown(input);

        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it('does not dismiss with escape key while a composition spans a reopen', async () => {
      await inBothModes(async (synchronous) => {
        const { popup, openButton, closeButton } = renderPersistentDismiss(synchronous);

        composition(document.body, 'compositionstart');
        mouse(closeButton, 'click');
        mouse(openButton, 'click');
        expect(popup.open).toBe(true);

        keyDown(document.body, { isComposing: true });
        await Promise.resolve();
        expect(popup.open).toBe(true);

        // Port: once that composition ends and settles, Escape closes.
        composition(document.body, 'compositionend');
        await vi.advanceTimersByTimeAsync(0);
        keyDown(document.body);
        expect(popup.open).toBe(false);
      });
    });

    it('does not dismiss with the escape key that ends a composition spanning a reopen', async () => {
      await inBothModes(async (synchronous) => {
        const { popup, openButton, closeButton } = renderPersistentDismiss(synchronous);

        composition(document.body, 'compositionstart');
        mouse(closeButton, 'click');
        mouse(openButton, 'click');

        // Safari fires `compositionend` before the `keydown` that ends the composition.
        composition(document.body, 'compositionend');
        keyDown(document.body);
        await Promise.resolve();
        expect(popup.open).toBe(true);

        // Port: the next Escape, once the composition settled, closes.
        await vi.advanceTimersByTimeAsync(0);
        keyDown(document.body);
        expect(popup.open).toBe(false);
      });
    });

    it('dismisses with escape key after closing during IME composition', async () => {
      await inBothModes((synchronous) => {
        const { popup, openButton, closeButton, input } = renderPersistentDismiss(synchronous, true);

        // The hook stays mounted while closed, so the composition that ends after closing must not keep blocking
        // Escape once it reopens.
        composition(input, 'compositionstart');
        mouse(closeButton, 'click');
        expect(popup.open).toBe(false);
        composition(document.body, 'compositionend');

        mouse(openButton, 'click');
        expect(popup.open).toBe(true);

        keyDown(document.body);
        expect(popup.open).toBe(false);
      });
    });

    it.each([6, 12])('does not dismiss a reopened popup when an old touch moves %s pixels and ends', (distance) => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const button = element('button');
      popup.attachTrigger(button);
      popup.setReference(button);
      button.addEventListener('click', () => popup.setOpen(!popup.open, 'trigger-press', button.id));
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      popup.attachFloating(tooltip);

      const point = { identifier: 1, target: document.body, clientX: 10, clientY: 10 };
      touch(document.body, 'touchstart', [point]);

      mouse(button, 'click');
      expect(popup.open).toBe(false);
      mouse(button, 'click');
      expect(popup.open).toBe(true);

      // The deferred touchend dismissal and the immediate touchmove dismissal both belong to the previous session.
      const movedTouch = { ...point, clientX: point.clientX + distance };
      touch(document.body, 'touchmove', [movedTouch]);
      touch(document.body, 'touchend', [], [movedTouch]);
      expect(popup.open).toBe(true);

      // A new gesture in this session still dismisses.
      touch(document.body, 'touchstart', [point]);
      touch(document.body, 'touchmove', [{ ...point, clientX: 22 }]);
      expect(popup.open).toBe(false);
    });

    it('dismisses with outside pointer press', () => {
      const { popup } = renderApp();
      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    // The final review of 2026-12-03 (ADR 04 Amendments 2026-12-03): a close the session drops because another close is in
    // flight (a trigger guard's, the focus manager's) runs in Base UI after that close was canceled, so here it is sent once
    // the claimed close settles canceled; one that committed discards it, as Base UI's second close finds the popup closed.
    it('port: an Escape dropped while another close of the session is in flight is sent once that close is canceled', () => {
      const { popup } = renderApp({ escapeKey: true });
      const release = claimSessionClose(getSession(popup.token)!)!;

      keyDown(document.body);
      expect(popup.open).toBe(true);
      expect(popup.changes).toHaveLength(0);

      // The other close's answer says it was canceled (the trigger guards' answer, the focus manager's).
      release(false);
      expect(popup.open).toBe(false);
      expect(popup.changes.map((change) => change.details.reason)).toEqual(['escape-key']);
    });

    // A dropped close whose replay sends nothing (its handle left, or its close was already requested) gives way to the
    // next one, and the listeners waiting on the drops (a held initial focus) hear the settle again.
    it('port: a dropped close whose replay sends nothing gives way to the next dropped close', () => {
      const { popup } = renderApp({ escapeKey: true });
      const session = getSession(popup.token)!;
      const release = claimSessionClose(session)!;
      const settled = vi.fn();
      subscribeCloseSettled(session, settled);
      const gone = vi.fn();
      noteDroppedClose(session, gone);

      keyDown(document.body);
      release(false);

      expect(gone).toHaveBeenCalledTimes(1);
      expect(popup.changes.map((change) => change.details.reason)).toEqual(['escape-key']);
      expect(settled).toHaveBeenCalledTimes(2);
    });

    it('port: a dropped close whose replay sends nothing lets the settle listeners run again', () => {
      const { popup } = renderApp({ escapeKey: true });
      const session = getSession(popup.token)!;
      const release = claimSessionClose(session)!;
      const settled = vi.fn();
      subscribeCloseSettled(session, settled);
      noteDroppedClose(session, () => {});

      release(false);

      expect(popup.open).toBe(true);
      expect(settled).toHaveBeenCalledTimes(2);
    });

    it('port: an Escape dropped while another close of the session is in flight is not sent once that close commits', { tags: ['coverage'] }, () => {
      // The App helper's reason check would reject the other close's reason, so the popup is built here.
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { escapeKey: true } } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(element('div'));
      claimSessionClose(getSession(popup.token)!);

      keyDown(document.body);
      popup.setOpen(false, 'focus-out');

      expect(popup.changes.map((change) => change.details.reason)).toEqual(['focus-out']);
    });

    // ADR 04 Amendments 2026-12-04 (gap 14's last case): this module's own closes (an outside press, an Escape, a trigger's or
    // the floating element's request) are answered with the store's result once C# ran them, so a close the session dropped
    // meanwhile is sent once that answer says canceled, as Base UI runs it after the cancel, and a committed answer discards
    // it. The deferred harness holds each request for its round trip and answers each channel as C# does: a session
    // request's update (the answered counter) reaches the page before its answer, a trigger's moves only `ran`, and the
    // floating element's request is answered by its invocation alone.
    describe('port: a close dropped while the module\'s own close is in flight', () => {
      const settle = async () => {
        for (let tick = 0; tick < 4; tick += 1) {
          await Promise.resolve();
        }
      };
      const press = (target: EventTarget) => pointer(target, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 });

      function render(cancel?: string, dismiss: DismissProps = {}) {
        const popup = harness({ open: true, deferred: true, channelAnswers: true, onOpenChange: (open, details) => (!open && details.reason === cancel ? details.cancel() : undefined) });
        popup.attachSession({ session: { dismiss } });
        const reference = element('button');
        popup.attachTrigger(reference, { trigger: { referencePress: true } });
        popup.setReference(reference);
        const floating = element('div');
        popup.attachFloating(floating, { floating: { hover: {} } });
        const outside = element('button');
        const closes = () => popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false).map((request) => request.payload.reason);
        const reasons = () => popup.changes.map((change) => change.details.reason);
        return { popup, reference, floating, outside, closes, reasons };
      }

      it('port: a close dropped while the session\'s outside-press close is in flight is sent once C# answers that close canceled', async () => {
        const { popup, reference, outside, closes, reasons } = render('outside-press');

        press(outside);
        press(reference);
        expect(closes()).toEqual(['outside-press']);

        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['outside-press', 'trigger-press']);

        popup.runRequests();
        await settle();
        expect(popup.open).toBe(false);
        expect(reasons()).toEqual(['outside-press', 'trigger-press']);
      });

      it('port: a press outside that left the focus in the popup is sent once C# answers the Escape before it canceled', { tags: ['coverage'] }, async () => {
        const { popup, floating, outside, closes } = render('escape-key');
        const field = document.createElement('input');
        floating.append(field);
        field.focus();

        keyDown(document.body);
        press(outside);
        expect(closes()).toEqual(['escape-key']);
        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['escape-key', 'outside-press']);
      });

      it('port: a close dropped while a trigger\'s close is in flight is sent once C# answers that close canceled', async () => {
        const { popup, reference, outside, closes, reasons } = render('trigger-press');

        press(reference);
        press(outside);
        expect(closes()).toEqual(['trigger-press']);

        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['trigger-press', 'outside-press']);

        popup.runRequests();
        await settle();
        expect(popup.open).toBe(false);
        expect(reasons()).toEqual(['trigger-press', 'outside-press']);
      });

      it('port: a close dropped while the floating element\'s close is in flight is sent once C# answers that close canceled', async () => {
        const popup = harness({ deferred: true, channelAnswers: true, onOpenChange: (open, details) => (!open && details.reason === 'trigger-hover' ? details.cancel() : undefined) });
        popup.attachSession({ session: { dismiss: {} } });
        const reference = element('button');
        popup.attachTrigger(reference, { trigger: { hover: {} } });
        popup.setReference(reference);
        const floating = element('div');
        popup.attachFloating(floating, { floating: { hover: {} } });
        const outside = element('button');
        popup.setOpen(true, 'trigger-hover', reference.id, 'mouseenter');
        const closes = () => popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false).map((request) => request.payload.reason);

        mouse(floating, 'mouseenter', { relatedTarget: reference });
        mouse(floating, 'mouseleave', { relatedTarget: outside });
        press(outside);
        expect(closes()).toEqual(['trigger-hover']);

        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['trigger-hover', 'outside-press']);

        popup.runRequests();
        await settle();
        expect(popup.open).toBe(false);
        expect(popup.changes.map((change) => `${change.open}:${change.details.reason}`)).toEqual(['true:trigger-hover', 'false:trigger-hover', 'false:outside-press']);
      });

      // useDismiss.ts:368-374, 586-612: in sloppy mode the press's compatibility `mousedown` closes again after a `pointerdown`
      // whose close was canceled, and an Escape closes after it; Base UI calls `onOpenChange` for each. The dismissal sends one
      // close until C# answers (its disarm, ADR 04 Amendments 2026-10-27), so it keeps the others as drops meanwhile.
      it('port: the dismissal\'s own press and Escape while its close is in flight are sent once C# answers that close canceled', async () => {
        const { popup, outside, closes, reasons } = render('outside-press', { escapeKey: true });

        press(outside);
        mouse(outside, 'mousedown', { button: 0, buttons: 1, detail: 1 });
        keyDown(document.body);
        expect(closes()).toEqual(['outside-press']);

        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['outside-press', 'outside-press']);

        popup.runRequests();
        await settle();
        expect(closes()).toEqual(['outside-press', 'outside-press', 'escape-key']);

        popup.runRequests();
        await settle();
        expect(popup.open).toBe(false);
        expect(reasons()).toEqual(['outside-press', 'outside-press', 'escape-key']);
      });

      // A controlled root whose page ignores the value: the store applies the close (its relay moves) and the popup stays open,
      // so Base UI's next close runs against an open store and calls `onOpenChange` again.
      it('port: a close dropped while the session\'s close is in flight is sent once C# answers that the close it applied left the popup open', async () => {
        const popup = harness({ open: true, deferred: true, channelAnswers: true, keepOpen: true });
        popup.attachSession({ session: { dismiss: {} } });
        const reference = element('button');
        popup.attachTrigger(reference, { trigger: { referencePress: true } });
        popup.setReference(reference);
        popup.attachFloating(element('div'));
        const outside = element('button');
        const closes = () => popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false).map((request) => request.payload.reason);

        press(outside);
        press(reference);
        popup.runRequests();
        await settle();

        expect(popup.open).toBe(true);
        expect(closes()).toEqual(['outside-press', 'trigger-press']);
      });

      it('port: a close dropped while the session\'s outside-press close is in flight is not sent once C# answers that close committed', { tags: ['coverage'] }, async () => {
        const { popup, reference, outside, closes, reasons } = render();

        press(outside);
        press(reference);
        popup.runRequests();
        await settle();

        expect(popup.open).toBe(false);
        expect(closes()).toEqual(['outside-press']);
        expect(reasons()).toEqual(['outside-press']);
      });

      // Under render back-pressure a Server render, and the session update in it, can come after the request's answer.
      it('port: an answer that says the session\'s close committed, ahead of its closing update, keeps the close in flight until the update', async () => {
        const { popup, reference, outside, closes, reasons } = render();

        press(outside);
        popup.holdingUpdates = true;
        popup.runRequests();
        await settle();
        press(reference);
        expect(closes()).toEqual(['outside-press']);

        popup.holdingUpdates = false;
        await settle();
        expect(popup.open).toBe(false);
        expect(closes()).toEqual(['outside-press']);
        expect(reasons()).toEqual(['outside-press']);
      });
    });

    // FLT-DIS-01, FLT-DIS-08 (issue 268; audit 2026-12-01, popup-floating F1, amended 2026-12-01): Base UI's dismissal is
    // armed in the open's commit, where its ref sets the floating element. The session learns the open before the popup's
    // floating handle attaches (a round trip or more later on Server), so it records the presses of that window and judges
    // them once the handle attaches, with the gates of a press made then: a press inside the popup leaves it open, and a
    // press elsewhere closes it with `outside-press`.
    // The inside half holds on the base too (it dropped every press of the window), so it is coverage.
    it('port: a press inside the popup before its floating element attaches leaves it open once the element attaches', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      const inside = document.createElement('button');
      floating.append(inside);

      userClick(inside);
      expect(popup.open).toBe(true);

      popup.attachFloating(floating);
      await Promise.resolve();
      expect(popup.open).toBe(true);
      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    it('port: a press outside the popup before its floating element attaches closes it with outside-press once the element attaches', async () => {
      const reasons: string[] = [];
      const popup = harness({ open: true, onOpenChange: (_open, details) => reasons.push(details.reason) });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');

      userClick(document.body);
      expect(popup.open).toBe(true);

      popup.attachFloating(floating);
      await Promise.resolve();
      expect(popup.open).toBe(false);
      expect(reasons).toEqual(['outside-press']);
    });

    // FLT-PTR-28: in intentional mode the click decides, and only after a primary press made while open; both are recorded.
    it('port: in intentional mode a click outside before the floating element attaches closes the popup once it attaches, and one whose press began inside does not', async () => {
      const outside = harness({ open: true });
      outside.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      userClick(document.body);
      outside.attachFloating(element('div'));
      await Promise.resolve();
      expect(outside.open).toBe(false);

      // A press that starts inside and ends outside: the click goes to their common ancestor (FLT-PTR-29).
      const dragged = harness({ open: true });
      dragged.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const floating = element('div');
      const inside = document.createElement('button');
      floating.append(inside);
      pointer(inside, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 });
      mouse(inside, 'mousedown', { button: 0, buttons: 1, detail: 1 });
      pointer(document.body, 'pointerup', { pointerType: 'mouse', button: 0 });
      mouse(document.body, 'mouseup', { button: 0, detail: 1 });
      pointer(document.body, 'click', { pointerType: 'mouse', button: 0, detail: 1 });
      dragged.attachFloating(floating);
      await Promise.resolve();
      expect(dragged.open).toBe(true);
    });

    // FLT-DIS-04: in a closed shadow root only the floating element's own handlers tell an inside press, and they were not
    // attached: a press the document saw on the host is not judged (the base dropped it too, so this is coverage).
    it('port: a press inside a popup in a closed shadow root before its floating element attaches leaves it open', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const host = element('div');
      const shadow = host.attachShadow({ mode: 'closed' });
      const floating = document.createElement('div');
      const inside = document.createElement('button');
      floating.append(inside);
      shadow.append(floating);

      userClick(inside);
      popup.attachFloating(floating);
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // The review of 2026-12-01 (F2): the replay runs in a microtask after the arm; a detach before it leaves the recorded
    // presses for the next arm instead of losing them.
    it('port: presses recorded before the floating element attaches survive a detach before their replay and are judged at the next attach', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      userClick(document.body);

      const first = popup.attachFloating(element('div'));
      first.dispose();
      await Promise.resolve();
      expect(popup.open).toBe(true);

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(false);
    });

    // The review of 2026-12-01: a touch drag is many `touchmove`s; the session keeps the farthest one of the gesture, so its
    // `touchstart` is never evicted and the drag past 10 px closes the popup as FLT-PTR-27's does.
    it('port: a long touch drag outside before the floating element attaches closes the popup once it attaches', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const start = { identifier: 1, target: document.body, clientX: 10, clientY: 10 };
      touch(document.body, 'touchstart', [start]);
      for (let step = 1; step <= 40; step++) {
        touch(document.body, 'touchmove', [{ ...start, clientX: 10 + step * 0.5 }]);
      }
      touch(document.body, 'touchend', [], [{ ...start, clientX: 30 }]);

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(false);
    });

    // The review of 2026-12-01: FLT-PTR-27's one-second window runs from the `touchstart`, not from its replay. A drag past
    // 5 px that ends after the window does not dismiss at its `touchend`, recorded or live. Coverage against the base, which
    // dropped the gesture; red against this branch's first replay, which restarted the window at the replay.
    it('port: a touch drag that ends after the one-second window, before the floating element attaches, does not close the popup once it attaches', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const now = performance.now();
      const start = { identifier: 1, target: document.body, clientX: 10, clientY: 10 };
      const moved = { ...start, clientX: 17 };
      const touchEvent = (type: string, touches: unknown[], changed: unknown[], timeStamp: number) => {
        const event = new TouchEvent(type, { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(event, 'touches', { value: touches });
        Object.defineProperty(event, 'changedTouches', { value: changed });
        Object.defineProperty(event, 'timeStamp', { value: timeStamp });
        document.body.dispatchEvent(event);
      };
      touchEvent('touchstart', [start], [start], now - 1300);
      touchEvent('touchmove', [moved], [moved], now - 1250);
      touchEvent('touchend', [], [moved], now - 100);

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // The review of 2026-12-01 (F3): a press whose target a handler removed before the attach is judged by the path it was
    // dispatched along; FLT-DIS-06's injected-element check, which reads the target's place in the document, does not apply.
    it('port: a press outside on an element removed before the floating element attaches closes the popup once it attaches', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const marker = element('div');
      marker.setAttribute('data-base-ui-inert', '');
      const outside = element('button');
      userClick(outside);
      outside.remove();

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(false);
    });

    // FLT-DIS-08: a press inside an open child popup's floating element is inside the parent's tree, judged at the parent's
    // attach as at any later press. Coverage: the base dropped the press.
    it('port: a press inside an open child popup before the parent\'s floating element attaches leaves the parent open', { tags: ['coverage'] }, async () => {
      const parent = harness({ open: true });
      parent.attachSession({ session: { dismiss: {} } });
      const child = harness({ open: true });
      child.attachSession({ session: { dismiss: {}, parentToken: parent.token } });
      const childFloating = element('div');
      const inside = document.createElement('button');
      childFloating.append(inside);
      child.attachFloating(childFloating);

      userClick(inside);
      parent.attachFloating(element('div'));
      await Promise.resolve();
      expect(parent.open).toBe(true);
      expect(child.open).toBe(true);
    });

    // FLT-DIS-05: a press on another trigger of the popup is not outside, before the attach as after it. Coverage: the base
    // dropped the press.
    it('port: a press on a trigger of the popup before its floating element attaches leaves it open', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const other = element('button');
      popup.attachTrigger(other);

      userClick(other);
      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // A press belongs to the open it was made in: a close before the attach drops it. Coverage: the base recorded nothing.
    it('port: a press recorded before the floating element attaches is dropped when the popup closes first', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      userClick(document.body);
      popup.setOpen(false, 'escape-key');
      popup.setOpen(true, 'trigger-press');

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // The owner's list of 2026-12-24 (ADR 04 Amendments 2026-12-24, "a press on the page behind the press that opens a popup"): the internal
    // backdrop carries the inert mark from its render, and `markOthers` marks the rest of the page behind the attach. The replay took the page
    // for an element injected after the popup, and a modal Menu or Select stayed open.
    it('port: a press on the page before the floating element of a popup with an internal backdrop attaches closes the popup once it attaches', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      userClick(element('button'));

      popup.attachFloating(withInternalBackdrop());
      await Promise.resolve();
      expect(popup.open).toBe(false);
    });

    it('port: a press on the internal backdrop before the floating element attaches, judged once the page around the popup is marked, closes the popup', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = withInternalBackdrop();
      userClick(document.getElementById('backdrop')!);
      element('div').setAttribute('data-base-ui-inert', '');

      popup.attachFloating(floating);
      await Promise.resolve();
      expect(popup.open).toBe(false);
    });

    // Another popup's marks still tell an element injected after it.
    it('port: a press on an element injected above an open popup, before the floating element of a nested one attaches, leaves the nested one open', { tags: ['coverage'] }, async () => {
      const page = element('div');
      page.setAttribute('data-base-ui-inert', '');
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      userClick(element('button'));

      popup.attachFloating(withInternalBackdrop());
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // Dialog's `outsidePress` function asks for a press on its own backdrop. In Base UI the backdrop covers the page from the opening press's
    // commit; on Server the press behind it met the page, and is judged by what lies there once the popup has come.
    it.each([
      ['the backdrop', () => document.getElementById('backdrop'), false],
      ['the popup', (floating: Element) => floating, true],
      ['the page', () => document.getElementById('page-button'), true],
    ])('port: ownBackdropIds: a press made before the floating element attaches is judged by what lies at its point then: %s', async (_, lying, open) => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { ownBackdropIds: ['backdrop'] } } });
      userClick(element('button', 'page-button'));

      const floating = withInternalBackdrop();
      const under = lying(floating);
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under });
      popup.attachFloating(floating);
      await Promise.resolve();
      Reflect.deleteProperty(document, 'elementFromPoint');
      expect(popup.open).toBe(open);
    });

    // `Enter Escape @trigger @text`: the Escape's close is the earlier open's, and took the press behind the next one with it.
    it('port: a press outside behind a press that opens the popup again survives the close before that press', async () => {
      const options = { commit: true, channelAnswers: true };
      const popup = harness(options);
      popup.attachSession({ session: { dismiss: {} } });
      const button = element('button');
      popup.attachTrigger(button, { trigger: { click: {} } });
      popup.setOpen(true, 'trigger-press', button.id);
      userClick(document.body);
      options.commit = false;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      userClick(button);
      const outside = element('button');
      userClick(outside);
      options.commit = true;
      popup.setOpen(false, 'escape-key');
      popup.setOpen(true, 'trigger-press', button.id);
      const before = popup.requests.length;
      popup.attachFloating(element('div'));
      await Promise.resolve();

      expect([popup.open, popup.requests.slice(before).map((request) => request.payload.reason)]).toEqual([false, ['outside-press']]);
    });

    // The press that opens the popup again ends what was recorded for the open before it.
    it('port: a press outside before the Escape that a press on the trigger follows does not close the popup that press opens', { tags: ['coverage'] }, async () => {
      const options = { commit: true, channelAnswers: true };
      const popup = harness(options);
      popup.attachSession({ session: { dismiss: {} } });
      const button = element('button');
      popup.attachTrigger(button, { trigger: { click: {} } });
      popup.setOpen(true, 'trigger-press', button.id);
      userClick(document.body);
      options.commit = false;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      userClick(button);
      options.commit = true;
      popup.setOpen(false, 'escape-key');
      popup.setOpen(true, 'trigger-press', button.id);
      popup.attachFloating(element('div'));
      await Promise.resolve();

      expect(popup.open).toBe(true);
    });

    // ADR 04 Amendments 2026-12-24, "a press on the trigger behind one on the page": the press on the page still waited for the popup, so the one
    // on the trigger closed it, and Base UI's opens it again.
    it.each([
      ['opens the popup again', {}, [[true, 'trigger-press'], [false, 'outside-press'], [true, 'trigger-press']]],
      ['closes a popup that presses on the page leave open', { outsidePress: false }, [[true, 'trigger-press'], [false, 'trigger-press']]],
    ])('port: on Server a press on the trigger behind one on the page, before the open has come, %s', async (_, dismiss, expected) => {
      const popup = harness({ channelAnswers: true });
      popup.attachSession({ session: { dismiss } });
      const button = element('button');
      popup.attachTrigger(button, { trigger: { click: {} } });
      popup.line.set('slow');
      userClick(button);
      userClick(element('button'));
      userClick(button);
      popup.line.set('up');
      popup.attachFloating(element('div'));

      await vi.waitFor(() => expect(popup.changes.map(({ open, details }) => [open, details.reason])).toEqual(expected));
    });

    // Combobox's exemptions (AriaCombobox.tsx:1396-1410; CMB-DIS-01), M5 track 2: a press inside the Trigger, the Clear, the
    // Chips or the InputGroup, named by id, is not outside.
    it('port: a press inside an element the exemption list names is not outside, and a press elsewhere is', () => {
      const { popup } = renderApp({ outsidePressExemptIds: ['combobox-clear'] } as AppProps);
      const clear = element('button', 'combobox-clear');
      const icon = document.createElement('span');
      clear.append(icon);

      userClick(icon);
      expect(popup.open).toBe(true);

      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    // ADR 04 Amendments 2026-12-25, "a recorded press on something that has gone": a chip goes with the press on its remove button.
    it('port: a press inside an element the exemption list names, recorded before the floating element attaches, is not outside when its target has gone since', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressExemptIds: ['combobox-chips'] } } });
      const chips = element('div', 'combobox-chips');
      const remove = document.createElement('button');
      chips.append(remove);
      const start = { identifier: 1, target: remove, clientX: 10, clientY: 10 };
      touch(remove, 'touchstart', [start]);
      touch(remove, 'touchend', [], [start]);
      userClick(remove);
      remove.remove();

      popup.attachFloating(element('div'));
      await Promise.resolve();
      expect(popup.open).toBe(true);
    });

    // ContextMenu's grace (MenuRoot.tsx:200-201, 322-333, 500-512; CTX-STA-08, CTX-DIS-01, CTX-DIS-02), M5 track 2: outside
    // presses are ignored until the grace after the open has passed, unless the open came from a `contextmenu`; the timer
    // is the module's and is cleared on close.
    it('port: with the outside-press grace, a press within the grace after an open is not outside, one after it is, and an open from a contextmenu has none', () => {
      vi.useFakeTimers();
      const popup = harness();
      popup.attachSession({ session: { dismiss: { outsidePressGrace: 500 } as never } });
      popup.attachFloating(element('div'));

      popup.setOpen(true, 'trigger-press', null, 'click');
      userClick(document.body);
      expect(popup.open).toBe(true);
      vi.advanceTimersByTime(500);
      userClick(document.body);
      expect(popup.open).toBe(false);

      popup.setOpen(true, 'trigger-press', null, 'contextmenu');
      userClick(document.body);
      expect(popup.open).toBe(false);
      vi.useRealTimers();
    });

    // NavigationMenu's cross-menu outside press (NavigationMenuList.tsx:54-65; NAV-PTR-17, NavigationMenuRoot.test.tsx "does
    // not close menu when clicking a different trigger with mouse"), a branch of FLT-DIS-09 as data (M5 track 2).
    it('port: a press inside an element the exempt selector matches is not outside, and a press elsewhere is', () => {
      const { popup } = renderApp({ outsidePressExemptSelector: '[data-menu-trigger]' });
      const otherTrigger = element('button');
      otherTrigger.setAttribute('data-menu-trigger', '');
      const icon = document.createElement('span');
      otherTrigger.append(icon);

      userClick(icon);
      expect(popup.open).toBe(true);

      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    it.each([false, true])('clears the inside marker when the interaction owner unmounts (strict: %s)', (strict) => {
      // Restated: the interaction owner is the session handle's dismissal half (the Root's `useDismiss`); the root store
      // (the session) outlives it because the floating handle holds the session. Strict Mode's mount, unmount and
      // remount is an attach, a dispose and an attach, and a second dispose is a no-op.
      const popup = harness({ open: true });
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      const button = document.createElement('button');
      button.type = 'button';
      tooltip.append(button);
      popup.attachFloating(tooltip);
      const mountInteraction = (outsidePress: boolean) =>
        popup.attachSession({ session: { dismiss: { outsidePress, outsidePressEvent: sloppy } } });

      let interaction = mountInteraction(false);
      if (strict) {
        interaction.dispose();
        interaction = mountInteraction(false);
      }

      mouse(button, 'click');
      interaction.dispose();
      if (strict) {
        interaction.dispose();
      }
      mountInteraction(true);
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });

      expect(popup.open).toBe(false);
    });

    it('dismisses with reference press', () => {
      const { popup, reference } = renderApp({ referencePress: true });
      pointer(reference, 'pointerdown');
      expect(popup.open).toBe(false);
    });

    it('dismisses with native click', () => {
      const { popup, reference } = renderApp({ referencePress: true });
      mouse(reference, 'click');
      expect(popup.open).toBe(false);
    });

    it('port: a close request from another handle of the session is dropped while one is in flight', async () => {
      // ADR 04 Amendments 2026-10-29 (gap 14 of M4 track 5): design point 13.9's rule widens from the handle to the session.
      // The trigger's reference press closes first; the session's outside press that follows is not sent while it is in flight.
      const popup = harness({ open: true, commit: false });
      popup.attachSession({ session: { dismiss: {} } });
      const reference = element('button');
      popup.attachTrigger(reference, { trigger: { referencePress: true } });
      popup.setReference(reference);
      popup.attachFloating(element('div'));
      const outside = element('button');
      const closes = () => popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false);

      pointer(reference, 'pointerdown');
      userClick(outside);

      expect(closes().map((request) => request.payload.reason)).toEqual(['trigger-press']);

      // Once the first request's invocation settled, a close from any handle is sent again.
      await Promise.resolve();
      await Promise.resolve();
      userClick(outside);

      expect(closes().map((request) => request.payload.reason)).toEqual(['trigger-press', 'outside-press']);
    });

    it('port: a handle sends no second close while its close is in flight, and sends again once C# answers it', async () => {
      // ADR 04 Amendments 2026-10-28 (design point 13.9 of M4 track 6): the reference press closes on `pointerdown` and
      // on `click`; on Server the second request would reach the store a round trip after the first. `commit: false`
      // holds the first in flight.
      const popup = harness({ open: true, commit: false });
      popup.attachSession({ session: { dismiss: {} } });
      const reference = element('button');
      popup.attachTrigger(reference, { trigger: { referencePress: true } });
      popup.setReference(reference);
      const closes = () => popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false);

      pointer(reference, 'pointerdown');
      mouse(reference, 'click');

      expect(closes()).toHaveLength(1);

      // C#'s answer to a request it did not commit (a canceled close) re-arms the handle.
      popup.updateSession({ session: { answered: 1 } });
      mouse(reference, 'click');
      mouse(reference, 'click');

      expect(closes()).toHaveLength(2);

      // So does the request's own invocation settling: a trigger's twin routes it to the store directly.
      await Promise.resolve();
      await Promise.resolve();
      mouse(reference, 'click');

      expect(closes()).toHaveLength(3);
    });

    it('outsidePress function guard', () => {
      // `outsidePress={() => false}`: `topmost` vetoes the press while a popup opened later is open.
      const { popup } = renderApp({ outsidePress: true, topmost: true });
      const later = harness();
      later.attachSession();
      later.setOpen(true);

      userClick(document.body);
      expect(popup.open).toBe(true);

      // Port: once the later popup closes, the guard passes and the press closes.
      later.setOpen(false);
      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    it('outsidePress ignored for third party elements', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const container = element('div');
      const reference = document.createElement('button');
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      container.append(reference, dialog);
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(dialog);
      const presentAtOpen = element('div');
      // The modal FloatingFocusManager marks what lies outside the floating element at open.
      reference.setAttribute('data-base-ui-inert', '');
      presentAtOpen.setAttribute('data-base-ui-inert', '');

      const thirdParty = document.createElement('div');
      thirdParty.setAttribute('data-testid', 'third-party');
      document.body.append(thirdParty);
      userClick(thirdParty);
      expect(popup.open).toBe(true);
      thirdParty.remove();

      // Port: a press on an element marked at open closes.
      userClick(presentAtOpen);
      expect(popup.open).toBe(false);
    });

    it('dismisses when clicking outside a shared shadow root', () => {
      const host = element('div');
      const shadowRoot = host.attachShadow({ mode: 'open' });
      const container = document.createElement('div');
      shadowRoot.appendChild(container);
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const reference = document.createElement('button');
      container.append(reference);
      popup.attachTrigger(reference);
      popup.setReference(reference);
      // FloatingPortal container={shadowRoot}.
      const portalNode = document.createElement('div');
      shadowRoot.append(portalNode);
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      portalNode.append(dialog);
      popup.attachFloating(dialog);

      userClick(document.body);

      expect(popup.open).toBe(false);
      host.remove();
    });

    it('outsidePress not ignored for nested floating elements', () => {
      function renderNested(modal: readonly [boolean, boolean] | null) {
        const popover = (id: string, container: HTMLElement) => {
          const popup = harness({ open: true });
          popup.attachSession({ session: { dismiss: {} } });
          const reference = document.createElement('button');
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.setAttribute('data-testid', id);
          container.append(reference, dialog);
          popup.attachTrigger(reference);
          popup.setReference(reference);
          popup.attachFloating(dialog);
          return { popup, reference, dialog };
        };
        // No FloatingTree: the second popover renders inside the first one's floating element, with no tree relation.
        const popover1 = popover('popover-1', element('div'));
        const popover2 = popover('popover-2', popover1.dialog);
        // A modal FloatingFocusManager marks what lies outside its floating element at open.
        if (modal ? modal[0] : true) {
          popover1.reference.setAttribute('data-base-ui-inert', '');
        }
        if (modal?.[1]) {
          popover1.reference.setAttribute('data-base-ui-inert', '');
          popover2.reference.setAttribute('data-base-ui-inert', '');
        }
        return { popover1, popover2 };
      }

      for (const modal of [[true, true], [true, false], [false, true], null] as const) {
        const { popover1, popover2 } = renderNested(modal);

        userClick(popover2.dialog);
        expect(popover1.popup.open).toBe(true);
        expect(popover2.popup.open).toBe(true);
        userClick(popover1.dialog);
        expect(popover2.popup.open).toBe(false);

        popover1.popup.dispose();
        popover2.popup.dispose();
        document.body.replaceChildren();
      }
    });
  });

  describe('options set to false', () => {
    it('does not dismiss with escape key', async () => {
      const { popup } = renderApp({ escapeKey: false });
      keyDown(document.body);
      expect(popup.open).toBe(true);
      await Promise.resolve();

      // Port: the dismissal is live: an outside press closes.
      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    it('does not dismiss with outside press', async () => {
      await inBothModes((synchronous) => {
        const { popup } = renderApp({ outsidePress: false, synchronous });
        userClick(document.body);
        expect(popup.open).toBe(true);

        // Port: the dismissal is live: Escape closes.
        keyDown(document.body);
        expect(popup.open).toBe(false);
      });
    });

    it('does not dismiss with reference pointer down', () => {
      const { popup, reference } = renderApp({ referencePress: false });
      userClick(reference);
      expect(popup.open).toBe(true);

      // Port: the dismissal is live: an outside press closes.
      userClick(document.body);
      expect(popup.open).toBe(false);
    });

    it('does not dismiss when clicking portaled children', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(element('div'));
      // FloatingPortal inside the floating element: its node lies in document.body, outside the floating element in the
      // DOM and inside it in the React tree; a session whose parent is the popup's stands in for that ancestry.
      const portal = harness();
      portal.attachSession({ session: { parentToken: popup.token } });
      const portalNode = element('div');
      portal.attachFloating(portalNode);
      const portaledButton = document.createElement('button');
      portaledButton.setAttribute('data-testid', 'portaled-button');
      portalNode.append(portaledButton);

      pointer(portaledButton, 'pointerdown');
      await Promise.resolve();

      expect(popup.open).toBe(true);

      // Port: a press outside both closes.
      pointer(document.body, 'pointerdown');
      expect(popup.open).toBe(false);
    });

    it('outsidePress function guard', () => {
      // `outsidePress={() => true}`: `primaryButtonOnly` passes this primary press.
      const { popup } = renderApp({ outsidePress: true, primaryButtonOnly: true });
      userClick(document.body);
      expect(popup.open).toBe(false);
    });
  });

  describe('prop: bubbles', () => {
    // Dialog with a FloatingNode inside one FloatingTree: the nested dialog is a harness whose parent token is the
    // enclosing one's, rendered (without a portal) inside the enclosing floating element.
    function renderDialog(
      testId: string,
      props: DismissProps,
      options: { parent?: PopupHarness; container?: HTMLElement; synchronous?: boolean } = {},
    ) {
      const popup = harness({ open: true, synchronous: options.synchronous ?? false });
      popup.attachSession({ session: { dismiss: props, parentToken: options.parent?.token ?? null } });
      const reference = document.createElement('button');
      const floating = document.createElement('div');
      floating.setAttribute('data-testid', testId);
      (options.container ?? document.body).append(reference, floating);
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(floating);
      return { popup, reference, floating };
    }

    function renderNestedDialogs(outerProps: DismissProps, innerProps: DismissProps, synchronous = false) {
      const outer = renderDialog('outer', outerProps, { synchronous });
      const inner = renderDialog('inner', innerProps, { parent: outer.popup, container: outer.floating, synchronous });
      const testButton = document.createElement('button');
      testButton.textContent = 'test button';
      inner.floating.append(testButton);
      return { outer, inner, testButton };
    }

    describe('normalizeProp', () => {
      it('undefined', () => {
        const { escapeKey: escapeKeyBubbles, outsidePress: outsidePressBubbles } = normalizeDismissBubbles();

        expect(escapeKeyBubbles).toBe(false);
        expect(outsidePressBubbles).toBe(true);
      });

      it('when false', () => {
        const { escapeKey: escapeKeyBubbles, outsidePress: outsidePressBubbles } = normalizeDismissBubbles(false);

        expect(escapeKeyBubbles).toBe(false);
        expect(outsidePressBubbles).toBe(false);
      });

      it('{}', () => {
        const { escapeKey: escapeKeyBubbles, outsidePress: outsidePressBubbles } = normalizeDismissBubbles({});

        expect(escapeKeyBubbles).toBe(false);
        expect(outsidePressBubbles).toBe(true);
      });

      it('{ escapeKey: false }', () => {
        const { escapeKey: escapeKeyBubbles, outsidePress: outsidePressBubbles } = normalizeDismissBubbles({ escapeKey: false });

        expect(escapeKeyBubbles).toBe(false);
        expect(outsidePressBubbles).toBe(true);
      });

      it('{ outsidePress: false }', () => {
        const { escapeKey: escapeKeyBubbles, outsidePress: outsidePressBubbles } = normalizeDismissBubbles({ outsidePress: false });

        expect(escapeKeyBubbles).toBe(false);
        expect(outsidePressBubbles).toBe(false);
      });
    });

    describe('prop: bubbles.outsidePress', () => {
      it('when true', () => {
        const { outer, inner } = renderNestedDialogs({}, {});

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(true);

        pointer(document.body, 'pointerdown');

        expect(outer.popup.open).toBe(false);
        expect(inner.popup.open).toBe(false);
      });

      it('when false', () => {
        const { outer, inner } = renderNestedDialogs({ bubblesOutsidePress: false }, { bubblesOutsidePress: false });

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(true);

        pointer(document.body, 'pointerdown');

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(false);

        pointer(document.body, 'pointerdown');

        expect(outer.popup.open).toBe(false);
        expect(inner.popup.open).toBe(false);
      });

      it('mixed', () => {
        const { outer, inner } = renderNestedDialogs({ bubblesOutsidePress: true }, { bubblesOutsidePress: false });

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(true);

        pointer(document.body, 'pointerdown');

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(false);

        pointer(document.body, 'pointerdown');

        expect(outer.popup.open).toBe(false);
        expect(inner.popup.open).toBe(false);
      });
    });

    describe('prop: bubbles.escapeKey', () => {
      it('without FloatingTree', async () => {
        await inBothModes((synchronous) => {
          // Two popups with no tree: the tooltip's reference lies inside the popover's floating element, and focus opens
          // the tooltip (useFocus on its trigger).
          const popover = harness({ open: true, synchronous });
          popover.attachSession({ session: { dismiss: {} } });
          const popoverReference = element('button');
          popover.attachTrigger(popoverReference);
          popover.setReference(popoverReference);
          const dialog = element('div');
          dialog.setAttribute('role', 'dialog');
          popover.attachFloating(dialog);
          const tooltip = harness({ synchronous });
          tooltip.attachSession({ session: { dismiss: {} } });
          const focusButton = document.createElement('button');
          focusButton.setAttribute('data-testid', 'focus-button');
          dialog.append(focusButton);
          tooltip.attachTrigger(focusButton, { trigger: { focus: {} } });
          tooltip.setReference(focusButton);
          const tooltipElement = element('div');
          tooltipElement.setAttribute('role', 'tooltip');
          tooltip.attachFloating(tooltipElement);

          focusButton.focus();
          expect(tooltip.open).toBe(true);

          userEscape();

          expect(tooltip.open).toBe(false);
          expect(popover.open).toBe(true);
        });
      });

      it('when true', async () => {
        await inBothModes((synchronous) => {
          const bubbles = { bubblesEscapeKey: true, bubblesOutsidePress: true };
          const { outer, inner, testButton } = renderNestedDialogs(bubbles, bubbles, synchronous);

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(true);

          // The focus manager's initial focus: the inner dialog's first tabbable element.
          testButton.focus();
          userEscape();

          expect(outer.popup.open).toBe(false);
          expect(inner.popup.open).toBe(false);
        });
      });

      it('when false', async () => {
        await inBothModes((synchronous) => {
          const { outer, inner, testButton } = renderNestedDialogs(
            { bubblesEscapeKey: false },
            { bubblesEscapeKey: false },
            synchronous,
          );

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(true);

          testButton.focus();
          userEscape();

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(false);

          // The focus manager returns focus to the inner dialog's reference, inside the outer dialog.
          inner.reference.focus();
          userEscape();

          expect(outer.popup.open).toBe(false);
          expect(inner.popup.open).toBe(false);
        });
      });

      it('mixed', async () => {
        await inBothModes((synchronous) => {
          const { outer, inner, testButton } = renderNestedDialogs(
            { bubblesEscapeKey: true },
            { bubblesEscapeKey: false },
            synchronous,
          );

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(true);

          testButton.focus();
          userEscape();

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(false);

          inner.reference.focus();
          userEscape();

          expect(outer.popup.open).toBe(false);
          expect(inner.popup.open).toBe(false);
        });
      });
    });
  });

  // FLT §10 Q14: 1.9.0 has no `capture` option; the titles are kept verbatim and run under the default `bubbles`.
  describe('prop: capture', () => {
    describe('normalizeProp', () => {
      it('undefined', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles();

        expect(escapeKeyCapture).toBe(false);
        expect(outsidePressCapture).toBe(true);
      });

      it('{}', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles({});

        expect(escapeKeyCapture).toBe(false);
        expect(outsidePressCapture).toBe(true);
      });

      it('when true', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles(true);

        expect(escapeKeyCapture).toBe(true);
        expect(outsidePressCapture).toBe(true);
      });

      it('when false', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles(false);

        expect(escapeKeyCapture).toBe(false);
        expect(outsidePressCapture).toBe(false);
      });

      it('{ escapeKey: true }', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles({ escapeKey: true });

        expect(escapeKeyCapture).toBe(true);
        expect(outsidePressCapture).toBe(true);
      });

      it('{ outsidePress: false }', () => {
        const { escapeKey: escapeKeyCapture, outsidePress: outsidePressCapture } = normalizeDismissBubbles({ outsidePress: false });

        expect(escapeKeyCapture).toBe(false);
        expect(outsidePressCapture).toBe(false);
      });
    });

    // Overlay, and NestedDialog with FloatingPortal: the floating elements lie in document.body; the references render
    // where the dialogs do (the outer one in the overlay, the inner one in the outer floating element).
    function renderOverlay(synchronous = false) {
      const overlay = element('div');
      overlay.addEventListener('pointerdown', (event) => event.stopPropagation());
      overlay.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
        }
      });
      const outside = document.createElement('span');
      outside.textContent = 'outside';
      overlay.append(outside);
      const portalDialog = (id: string, container: HTMLElement, parent?: PopupHarness) => {
        const popup = harness({ open: true, synchronous });
        popup.attachSession({ session: { dismiss: {}, parentToken: parent?.token ?? null } });
        const reference = document.createElement('button');
        container.append(reference);
        popup.attachTrigger(reference);
        popup.setReference(reference);
        const floating = element('div');
        floating.tabIndex = -1;
        const label = document.createElement('span');
        label.textContent = id;
        floating.append(label);
        popup.attachFloating(floating);
        return { popup, reference, floating, label };
      };
      const outer = portalDialog('outer', overlay);
      const inner = portalDialog('inner', outer.floating, outer.popup);
      return { outside, outer, inner };
    }

    describe('prop: capture.outsidePress', () => {
      it('when true', () => {
        const { outside, outer, inner } = renderOverlay();

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(true);

        userClick(outer.label);

        expect(outer.popup.open).toBe(true);
        expect(inner.popup.open).toBe(false);

        userClick(outside);

        expect(outer.popup.open).toBe(false);
        expect(inner.popup.open).toBe(false);
      });
    });

    describe('prop: capture.escapeKey', () => {
      it('when false', async () => {
        await inBothModes((synchronous) => {
          const { outer, inner } = renderOverlay(synchronous);

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(true);

          // The focus manager focuses the inner floating element, which has no tabbable content.
          inner.floating.focus();
          userEscape();

          expect(outer.popup.open).toBe(true);
          expect(inner.popup.open).toBe(false);

          // It returns focus to the inner dialog's reference, inside the outer floating element.
          inner.reference.focus();
          userEscape();

          expect(outer.popup.open).toBe(false);
          expect(inner.popup.open).toBe(false);
        });
      });
    });
  });

  describe('outsidePressEvent: intentional', () => {
    // AppWithPreventedPressStart: a scrubber inside the floating element prevents its pointerdown.
    function renderPreventedPressStart() {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      const scrubber = document.createElement('div');
      scrubber.setAttribute('data-testid', 'scrubber');
      scrubber.addEventListener('pointerdown', (event) => event.preventDefault());
      tooltip.append(scrubber);
      popup.attachFloating(tooltip);
      return { popup, scrubber };
    }

    it('dragging outside the floating element does not close', () => {
      const { popup, floating } = renderApp({ outsidePressEvent: intentional });
      mouse(floating, 'mousedown');
      mouse(document.body, 'mouseup');
      expect(popup.open).toBe(true);

      // Port: the drag suppresses exactly the next outside click; the one after it closes.
      mouse(document.body, 'click');
      expect(popup.open).toBe(true);
      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('dragging inside the floating element does not close', () => {
      const { popup, floating } = renderApp({ outsidePressEvent: intentional });
      mouse(document.body, 'mousedown');
      mouse(floating, 'mouseup');
      // The browser fires the gesture's click on the common ancestor of the mousedown and mouseup targets; the mouseup
      // inside the floating element marks the React tree so this click must not dismiss.
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // Port: a press observed while open, then its click, closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('dragging outside the floating element then clicking outside closes', () => {
      const { popup, floating } = renderApp({ outsidePressEvent: intentional });
      mouse(floating, 'mousedown');
      mouse(document.body, 'mouseup');
      // A click event will have fired before the proper outside click.
      mouse(document.body, 'click');
      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('dragging outside the floating element then clicking outside closes with mouse clicks', () => {
      const { popup, floating } = renderApp({ outsidePressEvent: intentional });
      pointer(floating, 'pointerdown', { pointerType: 'mouse' });
      mouse(floating, 'mousedown');
      mouse(document.body, 'mouseup');

      // Real mouse clicks carry `detail: 1`: this one passes the press-observed guard and is consumed by the one-shot
      // drag suppression.
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // The next press-backed mouse click closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('mouse click whose press started before open does not close', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // The trailing click of a press that began before open.
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A press observed while open still closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('compatibility events whose pointerdown opened the floating element do not count as a new press', () => {
      const popup = harness();
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const openButton = element('button');
      openButton.textContent = 'Open';
      openButton.addEventListener('pointerdown', () => popup.setOpen(true));
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      popup.attachFloating(tooltip);

      pointer(openButton, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(true);

      // The pointerdown happened before the floating element opened; its compatibility events arrive after opening
      // but belong to the same press.
      mouse(openButton, 'mousedown');
      mouse(document.body, 'mouseup');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A new pointer press that begins while open still dismisses.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('keyboard-generated outside click without a prior press closes', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // Keyboard activations produce `detail: 0` clicks with no press.
      mouse(document.body, 'click', { detail: 0 });
      expect(popup.open).toBe(false);
    });

    it('press-less outside click reporting a pointer type closes', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // Android assistive technology reports `pointerType: 'mouse'` with no press behind it.
      const click = new MouseEvent('click', { bubbles: true, detail: 0 });
      Object.defineProperty(click, 'pointerType', { value: 'mouse' });
      document.body.dispatchEvent(click);
      expect(popup.open).toBe(false);
    });

    it('press seen in a previous open session does not leak into a reopen', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      reference.addEventListener('click', () => popup.setOpen(true, 'trigger-press', reference.id));
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      popup.attachFloating(tooltip);

      // A genuine outside press closes and leaves a press on record.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);

      mouse(reference, 'click');
      expect(popup.open).toBe(true);

      // The reopened session must not inherit the previous session's press.
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A press observed in the new session still closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('press seen before a same-batch close and reopen does not leak into the new session', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(element('div'));

      // A press lands while the first session is open.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');

      // Only `openchange` observes the session boundary.
      popup.setOpen(false, 'none');
      popup.setOpen(true, 'none');
      expect(popup.open).toBe(true);

      // The gesture's trailing click belongs to the previous session.
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A press observed in the new session still closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('press survives a redundant open dispatch while already open', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      const reference = element('button');
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(element('div'));

      // A genuine outside press lands while open.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');

      // A redundant open dispatch mid-gesture does not end the session.
      popup.setOpen(true, 'none');
      expect(popup.open).toBe(true);

      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('press survives listener re-attachment while open', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');

      // Changing an option mid-gesture re-attaches the document listeners; the observed press survives.
      popup.updateSession({ session: { dismiss: { outsidePressEvent: intentional, escapeKey: false } } });

      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('pointerdown-only press while open allows the outside click to close', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // A pointerdown without a compatibility mousedown counts as an observed press on its own.
      pointer(document.body, 'pointerdown');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('non-primary-button press does not count as an outside press', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // A right-button press produces `contextmenu`, not `click`.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse', button: 2 });
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A primary-button press still closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('cancelled press does not count as an outside press', () => {
      const { popup } = renderApp({ outsidePressEvent: intentional });

      // A cancelled gesture produces no click.
      pointer(document.body, 'pointerdown', { pointerType: 'touch' });
      pointer(document.body, 'pointercancel');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);

      // A completed press still closes.
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(false);
    });

    it('inside click then programmatic outside click closes', () => {
      const { popup, input } = renderApp({ outsidePressEvent: intentional });

      mouse(input, 'mousedown');
      mouse(input, 'mouseup');
      mouse(input, 'click');
      expect(popup.open).toBe(true);

      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('inside click after drag does not cause immediate close on first outside click', () => {
      const { popup, floating, input } = renderApp({ outsidePressEvent: intentional });

      mouse(floating, 'mousedown');
      mouse(document.body, 'mouseup');

      // Inside clicks never dismiss, and do not consume the one-shot suppression of the drag that started inside.
      mouse(input, 'click');
      expect(popup.open).toBe(true);

      // The first true outside click after that drag is still ignored once.
      mouse(document.body, 'click');
      expect(popup.open).toBe(true);

      // The next outside click is a deliberate outside press and dismisses.
      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('drag ending on outsidePress-ignored target does not consume next outside click', () => {
      // `outsidePress={(event) => !event.target.closest('[data-testid="ignore"]')}`: with `ownBackdropIds`, a press on an
      // element that is neither an own backdrop nor an ancestor of the popup is ignored, one on the body is not.
      const { popup, floating } = renderApp({ outsidePressEvent: intentional, outsidePress: true, ownBackdropIds: ['backdrop'] });
      const ignored = document.createElement('div');
      ignored.setAttribute('data-testid', 'ignore');
      document.body.append(ignored);

      mouse(floating, 'mousedown');
      mouse(ignored, 'mouseup');

      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('press start prevented inside does not require double outside click', async () => {
      const { popup, scrubber } = renderPreventedPressStart();

      pointer(scrubber, 'pointerdown', { pointerType: 'mouse', button: 0 });
      mouse(scrubber, 'mousedown', { button: 0 });
      pointer(document.body, 'pointerup', { pointerType: 'mouse', button: 0 });
      mouse(document.body, 'mouseup', { button: 0 });

      // A tick with no immediate synthetic click: the next user click still dismisses.
      await vi.advanceTimersByTimeAsync(0);

      pointer(document.body, 'pointerdown', { pointerType: 'mouse', button: 0 });
      mouse(document.body, 'mousedown', { button: 0 });
      pointer(document.body, 'pointerup', { pointerType: 'mouse', button: 0 });
      mouse(document.body, 'mouseup', { button: 0 });
      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('press start prevented inside suppresses only immediate outside click', async () => {
      const { popup, scrubber } = renderPreventedPressStart();

      pointer(scrubber, 'pointerdown', { pointerType: 'mouse', button: 0 });
      mouse(scrubber, 'mousedown', { button: 0 });
      pointer(document.body, 'pointerup', { pointerType: 'mouse', button: 0 });
      mouse(document.body, 'mouseup', { button: 0 });

      mouse(document.body, 'click');
      expect(popup.open).toBe(true);

      await vi.advanceTimersByTimeAsync(0);

      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });

    it('pointercancel after prevented press start suppresses immediate outside click', async () => {
      const { popup, scrubber } = renderPreventedPressStart();

      pointer(scrubber, 'pointerdown', { pointerType: 'mouse', button: 0 });
      mouse(scrubber, 'mousedown', { button: 0 });
      pointer(document.body, 'pointercancel', { pointerType: 'mouse' });

      mouse(document.body, 'click');
      expect(popup.open).toBe(true);

      await vi.advanceTimersByTimeAsync(0);

      mouse(document.body, 'click');
      expect(popup.open).toBe(false);
    });
  });

  it('nested floating elements with different portal containers', async () => {
    // ButtonWithFloating: useClick is stood in by the toggle its click requests; FloatingPortal places the first
    // floating element in document.body and the second in the other container; the non-modal focus manager is not
    // part of the L3 title. The second popup renders inside the first one's floating element in the React tree.
    function buttonWithFloating(triggerText: string, container: HTMLElement, portalContainer: HTMLElement, parent?: PopupHarness) {
      const popup = harness();
      popup.attachSession({ session: { dismiss: {}, parentToken: parent?.token ?? null } });
      const trigger = document.createElement('button');
      trigger.textContent = triggerText;
      container.append(trigger);
      popup.attachTrigger(trigger);
      popup.setReference(trigger);
      trigger.addEventListener('click', () => popup.setOpen(!popup.open, 'trigger-press', trigger.id));
      const floating = document.createElement('div');
      portalContainer.append(floating);
      popup.attachFloating(floating);
      return { popup, trigger, floating };
    }

    const app = element('div');
    const otherContainer = document.createElement('div');
    const first = buttonWithFloating('open 1', app, document.body);
    const second = buttonWithFloating('open 2', first.floating, otherContainer, first.popup);
    const nested = document.createElement('button');
    nested.textContent = 'nested';
    second.floating.append(nested);
    app.append(otherContainer);

    userClick(first.trigger);
    expect(first.popup.open).toBe(true);

    userClick(second.trigger);
    await Promise.resolve();

    expect(first.popup.open).toBe(true);
    expect(second.popup.open).toBe(true);

    // Port: a press outside both closes both.
    pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
    expect(first.popup.open).toBe(false);
    expect(second.popup.open).toBe(false);
  });

  // -------------------------------------------------------------------------------------------------------------
  // Port titles: the `escape` point and its verdicts (FLT-KEY-01, FLT-EVT-05; ADR 04 Amendments 2026-10-27), one
  // close per keydown (FLT §10 Q11, POP §16 Q7), the disarm, Dialog's predicates, the forest's inside marks.
  // -------------------------------------------------------------------------------------------------------------

  describe('the escape point', () => {
    // Issue 251 (design point 2 (a) of M6 track 10, chosen by the user 2026-11-24): the stop half of the verdict marks the
    // keydown as taken, which an outer session that lets Escape bubble then skips; the keydown itself always reaches the
    // document.
    it('port: an accepted close is prevented and taken, prevented only with allowPropagation(), taken only when canceled, and neither when canceled with allowPropagation(); the keydown reaches the document; on Server every close takes the prevent-and-stop fallback and is reported', async () => {
      // [name, consumer, defaultPrevented, not taken: an outer session that lets Escape bubble closes too] on WebAssembly.
      const consumers: [string, (details: { cancel(): void; allowPropagation(): void }) => void, boolean, boolean][] = [
        ['accepted', () => {}, true, false],
        ['accepted with allowPropagation()', allowPropagation, true, true],
        ['canceled', cancel, false, false],
        ['canceled with allowPropagation()', cancelAndAllowPropagation, false, true],
      ];
      await inBothModes((synchronous) => {
        for (const [name, consumer, prevented, propagated] of consumers) {
          const outer = harness({ open: true, synchronous });
          outer.attachSession({ session: { dismiss: { bubblesEscapeKey: true } } });
          outer.attachFloating(element('div'));
          const popup = harness({ open: true, synchronous, onOpenChange: (_open, details) => consumer(details) });
          popup.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
          const floating = element('div');
          popup.attachFloating(floating);
          const reachedDocument = vi.fn();
          document.addEventListener('keydown', reachedDocument);

          const event = keyDown(floating);
          document.removeEventListener('keydown', reachedDocument);

          // An outer session that closes on a key the popup did not take prevents it too.
          const accepted = name.startsWith('accepted');
          expect([name, event.defaultPrevented, !outer.open, popup.open, reachedDocument.mock.calls.length]).toEqual(
            synchronous ? [name, prevented || propagated, propagated, !accepted, 1] : [name, true, false, !accepted, 1],
          );
          expect(popup.changes.map((change) => change.details.reason)).toEqual(['escape-key']);
          expect(popup.decisions.map((decision) => decision.point)).toEqual(synchronous ? ['escape'] : []);
          expect(popup.requests.map((request) => request.payload.reason)).toEqual(synchronous ? [] : ['escape-key']);
          popup.dispose();
          outer.dispose();
        }
      });
    });

    it('port: bubbles.escapeKey drops the stop half of the verdict, so the keydown reaches the document whatever the consumer decides', async () => {
      const consumers: [string, (details: { cancel(): void }) => void, boolean][] = [
        ['accepted', () => {}, true],
        ['canceled', cancel, false],
      ];
      await inBothModes((synchronous) => {
        for (const [name, consumer, prevented] of consumers) {
          const popup = harness({ open: true, synchronous, onOpenChange: (_open, details) => consumer(details) });
          popup.attachSession({ session: { dismiss: { bubblesEscapeKey: true } } });
          const floating = element('div');
          popup.attachFloating(floating);
          const reachedDocument = vi.fn();
          document.addEventListener('keydown', reachedDocument);

          const event = keyDown(floating);
          document.removeEventListener('keydown', reachedDocument);

          expect([name, event.defaultPrevented, reachedDocument.mock.calls.length]).toEqual([name, synchronous ? prevented : true, 1]);
          expect(popup.changes).toHaveLength(1);
          popup.dispose();
        }
      });
    });

    // Issue 251 (design point 2 (a) of M6 track 10, chosen by the user 2026-11-24, with design point 10c-2b (a′) of the same day): the
    // floating element's listener only claims Escape, so Blazor's delegated handler on the document reaches the popup's
    // parts; the close runs from the document listener and marks the keydown as taken, which an outer session's document
    // listener reads to skip the key, even after a synchronous close took the inner session out of the forest.
    it('port: an Escape in the inner popup closes it from the document, marked as taken: the document hears it and the outer session skips it', async () => {
      await inBothModes((synchronous) => {
        const outer = harness({ open: true, synchronous });
        outer.attachSession({ session: { dismiss: {} } });
        outer.attachFloating(element('div'));
        const inner = harness({ open: true, synchronous });
        inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
        const floating = element('div');
        inner.attachFloating(floating);
        const reachedDocument = vi.fn();
        document.addEventListener('keydown', reachedDocument);

        const event = keyDown(floating);
        document.removeEventListener('keydown', reachedDocument);

        expect(reachedDocument).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(true);
        expect(inner.open).toBe(false);
        expect(outer.open).toBe(true);
        expect(outer.decisions).toEqual([]);
        expect(outer.requests).toEqual([]);
        outer.dispose();
        inner.dispose();
      });
    });

    it('port: with nested sessions an Escape on the document is the innermost open popup\'s alone: the outer popup asks nothing, reports nothing and closes on the next Escape', async () => {
      await inBothModes((synchronous) => {
        const outer = harness({ open: true, synchronous });
        outer.attachSession({ session: { dismiss: {} } });
        outer.attachFloating(element('div'));
        const inner = harness({ open: true, synchronous });
        inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
        inner.attachFloating(element('div'));

        const event = keyDown(document.body);

        expect(event.defaultPrevented).toBe(true);
        expect(inner.open).toBe(false);
        expect(outer.open).toBe(true);
        expect(inner.decisions.map((decision) => decision.point)).toEqual(synchronous ? ['escape'] : []);
        expect(inner.requests.map((request) => request.payload.reason)).toEqual(synchronous ? [] : ['escape-key']);
        expect(outer.decisions).toEqual([]);
        expect(outer.requests).toEqual([]);
        expect(outer.changes).toEqual([]);

        keyDown(document.body);
        expect(outer.open).toBe(false);
      });
    });

    // Issue 156 (M5 track 2, brief deliverable 3): two nested popups open from the first render register their Escape
    // listeners in either order. Base UI's blocking-child check reads the children's open state from the render before the
    // keydown (useFloating.ts:90-118), so a child that closes inside the keydown still blocks its parent for that keydown.
    // On WebAssembly a child's close commits inside the keydown and its popup can leave the document there, taking its node
    // out of the forest before the parent's listener runs; the record keeps the tree of the keydown's start.
    it('port: nested sessions open from the first render, in either registration order: one Escape closes only the child, and the next closes the parent', async () => {
      await inBothModes((synchronous) => {
        for (const [order, leaves] of [['parent first', false], ['child first', false], ['parent first', true], ['child first', true]] as const) {
          const outer = harness({ open: true, synchronous });
          let innerFloating: { dispose(): void } | null = null;
          const inner = harness({
            open: true,
            synchronous,
            onOpenChange: (open) => {
              if (!open && leaves) {
                innerFloating?.dispose();
              }
            },
          });
          const attachOuter = () => {
            outer.attachSession({ session: { dismiss: {} } });
            outer.attachFloating(element('div'));
          };
          const attachInner = () => {
            inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
            innerFloating = inner.attachFloating(element('div'));
          };
          if (order === 'parent first') {
            attachOuter();
            attachInner();
          } else {
            attachInner();
            attachOuter();
          }

          keyDown(document.body);

          expect([order, leaves, inner.open, outer.open]).toEqual([order, leaves, false, true]);
          expect([order, leaves, outer.decisions.length, outer.requests.length]).toEqual([order, leaves, 0, 0]);

          keyDown(document.body);

          expect([order, leaves, outer.open]).toEqual([order, leaves, false]);
          inner.dispose();
          outer.dispose();
        }
      });
    });

    // DLG-KEY-04, FLT-KEY-02 (ADR 04 Amendments 2026-12-02): Base UI's first Escape closes the nested popup, and React
    // flushes that close before the next keydown, so a second Escape is the parent's. On Server the close's commit is a
    // round trip away (`commit: false`); a later keydown reads the child whose close is in flight as closed.
    it('port: on Server a second Escape while the nested popup\'s close is in flight is the parent\'s', () => {
      const outer = harness({ open: true });
      outer.attachSession({ session: { dismiss: {} } });
      outer.attachFloating(element('div'));
      const inner = harness({ open: true, commit: false });
      inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
      inner.attachFloating(element('div'));

      const first = keyDown(document.body);
      const second = keyDown(document.body);

      expect(inner.requests.map((request) => request.payload.reason)).toEqual(['escape-key']);
      expect(outer.requests.map((request) => request.payload.reason)).toEqual(['escape-key']);
      expect([first.defaultPrevented, second.defaultPrevented]).toEqual([true, true]);
      expect(outer.open).toBe(false);
    });

    // useDialogRoot.ts:28,84: a dialog's `escapeKey` is `isTopmost`, sent as `escapeKey: false` with `nestedEscapeGate`
    // while a nested dialog is open. The module keeps the parent's listener and lifts the gate once the nested popup is
    // closing, then while its committed close is newer than the gate C# last sent; a record C# sends again with the gate
    // keeps it (the next title).
    it('port: on Server a dialog\'s nested gate holds while the nested popup is open, and lifts for a second Escape while its close is in flight', () => {
      const gated = { escapeKey: false, nestedEscapeGate: true };
      const outer = harness({ open: true });
      outer.attachSession({ session: { dismiss: gated } });
      outer.attachFloating(element('div'));
      const innerOptions = { open: true, commit: false };
      const inner = harness(innerOptions);
      inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
      inner.attachFloating(element('div'));

      // The gate holds while the nested popup is open: the first Escape is the nested popup's alone.
      keyDown(document.body);
      expect(outer.requests).toEqual([]);
      expect(inner.requests.map((request) => request.payload.reason)).toEqual(['escape-key']);

      // Its close is in flight: the second Escape is the parent's.
      const second = keyDown(document.body);
      expect(second.defaultPrevented).toBe(true);
      expect(outer.requests.map((request) => request.payload.reason)).toEqual(['escape-key']);
    });

    it('port: a nested popup\'s committed close lifts its dialog\'s gate until C# sends the gate again', () => {
      for (const resent of [false, true]) {
        const gated = { escapeKey: false, nestedEscapeGate: true };
        const outer = harness({ open: true, commit: false });
        outer.attachSession({ session: { dismiss: gated } });
        outer.attachFloating(element('div'));
        const innerOptions = { open: true, commit: false };
        const inner = harness(innerOptions);
        inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
        inner.attachFloating(element('div'));

        keyDown(document.body);
        // C# commits the nested close; the dialog's update that lifts its gate has not arrived, or C# sent the gate again
        // (it still counts a nested dialog).
        innerOptions.commit = true;
        inner.setOpen(false, 'escape-key');
        expect(inner.open).toBe(false);
        if (resent) {
          outer.updateSession({ session: { dismiss: { ...gated } } });
        }

        const event = keyDown(document.body);

        expect([resent, event.defaultPrevented, outer.requests.map((request) => request.payload.reason)]).toEqual([resent, !resent, resent ? [] : ['escape-key']]);
        inner.dispose();
        outer.dispose();
      }
    });

    // ADR 04 Amendments 2026-11-11 (menu.others.spec.ts:205 on Server, PR 233's run 42954678792): a nested popup opened by
    // a press is open in Base UI from the press's commit, so an Escape right after closes it, not its parent. On Server C#'s
    // commit reaches the session a round trip after the popup renders; until C# answers the press, its requested open counts
    // as open for Escape dismissal. A press C# cancels is answered through the counter, and then it no longer counts.
    it('port: on Server an Escape while a nested popup\'s press-requested open awaits C# is that popup\'s, and once C# cancels the press it is the parent\'s', () => {
      // The press's commit has not arrived: the parent asks nothing, and the nested popup requests its own close.
      const outer = harness({ open: true });
      outer.attachSession({ session: { dismiss: {} } });
      const outerFloating = element('div');
      outer.attachFloating(outerFloating);
      const inner = harness({ commit: false });
      inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
      // The nested popup's trigger is an item of the parent's popup, as a DialogTrigger rendered as a menu item is. Its
      // floating element's handle, which makes it a node of the forest, attaches only after the commit's render.
      const trigger = element('button');
      outerFloating.append(trigger);
      inner.attachTrigger(trigger, { trigger: { click: {} } });

      userClick(trigger);
      expect(inner.open).toBe(false);
      const event = keyDown(outerFloating);

      expect(event.defaultPrevented).toBe(true);
      expect(outer.requests).toEqual([]);
      expect(outer.open).toBe(true);
      expect(inner.requests.map((request) => [request.method, request.payload.open, request.payload.reason])).toEqual([
        ['OnPress', true, 'trigger-press'],
        ['OnRequest', false, 'escape-key'],
      ]);
      inner.dispose();
      outer.dispose();

      // C# canceled the press and answered it: the nested popup is closed, and the Escape closes the parent.
      const parent = harness({ open: true });
      parent.attachSession({ session: { dismiss: {} } });
      const parentFloating = element('div');
      parent.attachFloating(parentFloating);
      const child = harness({ onOpenChange: (_open, details) => details.cancel() });
      child.attachSession({ session: { dismiss: {}, parentToken: parent.token } });
      const childTrigger = element('button');
      parentFloating.append(childTrigger);
      child.attachTrigger(childTrigger, { trigger: { click: {} } });

      userClick(childTrigger);
      expect(child.open).toBe(false);
      keyDown(parentFloating);

      expect(parent.open).toBe(false);
      expect(child.requests.map((request) => request.payload.reason)).toEqual(['trigger-press']);
      child.dispose();
      parent.dispose();
    });

    // The scenario suite, 2026-12-15: a Select in a dialog on Server, opened with ArrowDown, then Escape. The list showed
    // and its session had not heard of it, so the key closed the dialog with the form in it.
    it('port: on Server an Escape while the open a list asked for on an arrow key awaits C# is that popup\'s, and once C# answers that nothing opened it is the parent\'s', () => {
      for (const opens of [true, false]) {
        const outer = harness({ open: true });
        outer.attachSession({ session: { dismiss: {} } });
        const outerFloating = element('div');
        outer.attachFloating(outerFloating);
        const inner = harness({ commit: false });
        inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
        const channel = createTwinChannel(createFakeTwin().twin);

        requestListOpen(getSession(inner.token)!, element('button'), channel, () => channel.report('OnListOpen', {}));
        if (!opens) {
          inner.updateSession({ session: { answered: 1 } });
        }
        keyDown(outerFloating);

        expect([opens, outer.open, inner.requests.map((request) => request.payload.reason)]).toEqual([opens, opens, opens ? ['escape-key'] : []]);
        inner.dispose();
        outer.dispose();
      }
    });

    it('port: on WebAssembly C# answers a list\'s open inside the key, so a declined one leaves the next Escape to the parent', () => {
      const outer = harness({ open: true, synchronous: true });
      outer.attachSession({ session: { dismiss: {} } });
      const outerFloating = element('div');
      outer.attachFloating(outerFloating);
      const inner = harness({ synchronous: true });
      inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });

      const channel = createTwinChannel(createFakeTwin({ synchronous: true }).twin);

      requestListOpen(getSession(inner.token)!, element('button'), channel, () => channel.report('OnListOpen', {}));
      keyDown(outerFloating);

      expect([outer.open, inner.requests]).toEqual([false, []]);
      inner.dispose();
      outer.dispose();
    });

    // ADR 04 Amendments 2026-11-11 (menu.others.spec.ts:205 on Server): the dialog's session was open at the Escape, but
    // its node joins the forest with its floating element's handle, which attached later; the menu found no open child.
    it('port: an open nested popup whose floating element\'s handle has not attached yet blocks its parent\'s Escape, under the parent token its root sent', async () => {
      await inBothModes((synchronous) => {
        const outer = harness({ open: true, synchronous });
        outer.attachSession({ session: { dismiss: {} } });
        const outerFloating = element('div');
        outer.attachFloating(outerFloating);
        const inner = harness({ open: true, synchronous });
        inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });

        keyDown(outerFloating);

        expect(outer.open).toBe(true);
        expect(outer.requests).toEqual([]);
        expect(outer.decisions).toEqual([]);
        expect(inner.open).toBe(false);
        inner.dispose();
        outer.dispose();
      });
    });

    it('port: one close per keydown: a script-dispatched Escape that the floating element lets propagate reaches the session\'s document listener, which asks nothing more', async () => {
      const consumers: [string, (details: { cancel(): void; allowPropagation(): void }) => void][] = [
        ['accepted with allowPropagation()', allowPropagation],
        ['canceled with allowPropagation()', cancelAndAllowPropagation],
      ];
      await inBothModes((synchronous) => {
        for (const [name, consumer] of consumers) {
          // `commit: false` keeps the popup open through the dispatch, as a commit that has not arrived yet does.
          const popup = harness({ open: true, synchronous, commit: false, onOpenChange: (_open, details) => consumer(details) });
          popup.attachSession({ session: { dismiss: {} } });
          const floating = element('div');
          popup.attachFloating(floating);
          const reachedDocument = vi.fn();
          document.addEventListener('keydown', reachedDocument);

          keyDown(floating);
          document.removeEventListener('keydown', reachedDocument);

          // The keydown reaches the document in both modes (issue 251: the fallback marks it, it does not stop it).
          expect([name, reachedDocument.mock.calls.length, popup.changes.length]).toEqual([name, 1, 1]);
          popup.dispose();
        }
      });
    });

    it('port: a session that requested a close asks nothing for a second script-dispatched Escape until the relay brings the next open', async () => {
      await inBothModes((synchronous) => {
        const options = { open: true, synchronous, commit: false };
        const popup = harness(options);
        popup.attachSession({ session: { dismiss: {} } });
        const floating = element('div');
        popup.attachFloating(floating);

        keyDown(floating);
        const second = keyDown(floating);

        expect(popup.changes).toHaveLength(1);
        expect(second.defaultPrevented).toBe(false);

        options.commit = true;
        popup.setOpen(true);
        keyDown(floating);

        expect(popup.open).toBe(false);
        expect(popup.changes.map((change) => [change.open, change.details.reason])).toEqual([
          [false, 'escape-key'],
          [true, 'none'],
          [false, 'escape-key'],
        ]);
      });
    });

    it('port: a canceled Escape close leaves the session armed, by the verdict on WebAssembly and by C#\'s answer on Server, so the next Escape asks again', async () => {
      await inBothModes((synchronous) => {
        let cancelNext = true;
        const popup = harness({
          open: true,
          synchronous,
          onOpenChange: (_open, details) => {
            if (cancelNext) {
              details.cancel();
            }
          },
        });
        popup.attachSession({ session: { dismiss: {} } });
        const floating = element('div');
        popup.attachFloating(floating);

        keyDown(floating);
        expect(popup.open).toBe(true);

        cancelNext = false;
        keyDown(floating);

        expect(popup.open).toBe(false);
        expect(popup.changes).toHaveLength(2);
      });
    });

    // Issue 540 (ADR 04 Amendments 2026-12-20): Base UI's Escape closes the popup before the next keydown, which meets what the
    // close left: the trigger, or the closing list during its exit. On Server the close was a round trip away, and the keys
    // pressed behind the Escape chose in the popup still open.
    it('port: on Server the keys pressed behind an Escape wait for its close, then run in order where the focus is', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      floating.addEventListener('keydown', (event) => seen.push(`${event.key}@popup`));
      floating.focus();

      keyDown(floating);
      const held = [keyDown(floating, { key: 'ArrowDown' }), keyDown(floating, { key: 'Enter' })];
      expect([held.map((event) => event.defaultPrevented), seen]).toEqual([[true, true], ['Escape@popup']]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      expect([popup.open, seen]).toEqual([false, ['Escape@popup']]);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect(seen).toEqual(['Escape@popup', 'ArrowDown@trigger', 'Enter@trigger']);
    });

    // The 65th key dropped the 64 before it and met the closing popup itself. A key held down repeats by itself, so its repeats have a limit.
    it.each([
      ['pressed on the page', false],
      ['handed over by a list that held them', true],
    ])('port: on Server more than 64 keys behind an Escape all run, in order, and an arrow held down stops at a limit (%s)', async (_, byList) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(event.key));
      floating.addEventListener('keydown', (event) => seen.push(`${event.key}@popup`));
      floating.focus();
      keyDown(floating);
      seen.length = 0;
      const letters = [...'abcdefghij'.repeat(7)];
      const inits: KeyboardEventInit[] = [
        ...letters.map((key) => ({ key })),
        ...Array.from({ length: 200 }, (_, index) => ({ key: 'ArrowDown', repeat: index > 0 })),
        { key: 'End' },
      ];
      if (byList) {
        expect(holdBehindEscape(document, inits.map((init) => new KeyboardEvent('keydown', init)))).toBe(true);
      } else {
        expect(inits.filter((init) => !keyDown(floating, init).defaultPrevented)).toEqual([]);
      }

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect([seen.slice(0, 71), seen.at(-1), seen.length]).toEqual([[...letters, 'ArrowDown'], 'End', 72]);
    });

    // ADR 04 Amendments 2026-12-25, "a Tab in a popup that is about to close": from inside it the browser's Tab goes to its next control or
    // its guard, and the close brought the focus back to the trigger. From a field outside, a Combobox's input, it leads where Base UI's does.
    it.each([
      ['in the popup', 'floating', true],
      ['in a field outside it', 'field', false],
    ] as const)('port: on Server a Tab right behind an Escape, pressed %s', async (_, from, waits) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const field = element('input');
      popup.attachTrigger(field);
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const pressed = from === 'floating' ? floating : field;
      pressed.focus();

      keyDown(pressed);

      expect(keyDown(pressed, { key: 'Tab' }).defaultPrevented).toBe(waits);
    });

    // ADR 04 Amendments 2026-12-26, "a Tab behind a choice waits too": the browser's Tab went to the closing popup's guard, and the close brought
    // the focus back to the trigger. What came behind the Tab met the guard and was lost, or the trigger, and opened the popup again.
    it('port: on Server a Tab right behind a choice, pressed in the popup it closes, waits for the close', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      const item = document.createElement('div');
      item.tabIndex = -1;
      floating.append(item);
      popup.attachFloating(floating);
      item.focus();
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(event.key));
      let answered = false;
      holdKeysBehindChoice(getSession(popup.token)!, () => !answered);

      expect(['Tab', ' '].map((key) => keyDown(item, { key }).defaultPrevented)).toEqual([true, true]);

      answered = true;
      popup.setOpen(false);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toEqual(['Tab', ' ']);
    });

    // A key before the popup was there had the page find none, and that stayed noted: the next one ran in the popup, whose close was on its way.
    it.each(['with its Positioner', 'in the Positioner that was there'])('port: on Server a key behind a choice waits for the close of a popup that came late, %s', async (comes) => {
      const popup = harness({ channelAnswers: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      trigger.setAttribute('data-base-ui-click-trigger', '');
      popup.attachTrigger(trigger, { trigger: { click: {} } });
      const positioner = element('div');
      positioner.setAttribute('role', 'presentation');
      positioner.toggleAttribute('data-open', true);
      const item = document.createElement('button');
      const together = comes === 'with its Positioner';
      if (together) {
        positioner.remove();
      } else {
        popup.attachFloating(positioner);
      }
      const seen: string[] = [];
      for (const [name, target] of Object.entries({ trigger, item })) {
        target.addEventListener('keydown', ({ key }) => seen.push(`${key}@${name}`));
      }
      trigger.focus();
      trigger.click();
      await vi.advanceTimersByTimeAsync(20);
      expect(keyDown(trigger, { key: 'x' }).defaultPrevented).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(seen).toEqual(['x@trigger']);

      positioner.append(item);
      if (together) {
        document.body.append(positioner);
        popup.attachFloating(positioner);
      }
      const session = getSession(popup.token)!;
      noteInitialFocus(session, () => false, true);
      item.focus();
      // C# has answered the choice, and the page shows the close; the session hears of it later.
      holdKeysBehindChoice(session, () => false);
      positioner.removeAttribute('data-open');
      expect(keyDown(item, { key: 'Enter' }).defaultPrevented).toBe(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual(['x@trigger']);

      popup.setOpen(false, 'item-press');
      positioner.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual(['x@trigger', 'Enter@trigger']);
    });

    // ADR 04 Amendments 2026-12-26, "the keys behind a press outside a popup": a click leaves the focus on the page, and the close gives it back to
    // the trigger. A press that closes the popup itself (Menu, Select) comes before the browser moves the focus: Base UI's trigger has lost it again
    // by the next key, and an Enter does nothing. A Tab went to the popup's guard, and was gone with it.
    it.each([
      ['Tab', 'on the page', 'intentional', true],
      ['Enter', 'on the page', 'intentional', true],
      ['Tab', 'on the page', 'sloppy', true],
      ['Enter', 'on the page', 'sloppy', false],
      ['Enter', 'still in the popup', 'sloppy', true],
    ] as const)('port: on Server %s, with the focus %s behind a press outside (%s), waits for the close: %s', async (key, focus, pressType, waits) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: { mouse: pressType, touch: pressType } } } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      await vi.advanceTimersByTimeAsync(0);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      element('span').setAttribute('data-base-ui-focus-guard', '');
      const outside = element('div');
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        outside.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'mouse' }) : new MouseEvent(type, { bubbles: true, detail: 1 }));
      }

      expect(keyDown(focus === 'on the page' ? document.body : floating, { key }).defaultPrevented).toBe(waits);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toEqual(waits ? [`${key}@trigger`] : []);
    });

    // The press has given its own target the focus. From there a Tab met the guards the closing popup leaves beside its trigger, and what was
    // typed behind the Tab went the same way.
    it.each([
      ['with focus guards in the page', true],
      ['without any', false],
    ])('port: on Server a Tab and what is typed behind it wait on the field a press outside the popup gave the focus, %s', async (_, guards) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      popup.attachFloating(floating);
      if (guards) {
        element('span').setAttribute('data-base-ui-focus-guard', '');
      }
      const field = element('input');
      field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'mouse' }));
      field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 1 }));
      field.focus();
      const seen: string[] = [];
      field.addEventListener('keydown', ({ key }) => seen.push(key));

      expect(['Enter', 'a', 'Tab', 'b'].map((key) => keyDown(field, { key }).defaultPrevented)).toEqual([false, false, guards, guards]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toEqual(['Enter', 'a', 'Tab', 'b']);
    });

    // ADR 04 Amendments 2026-12-24, "a tap waits as a press does": a finger's `pointerdown` can begin a scroll, and dropped the keys.
    it.each([
      ['a press drops', 'mouse', ['pointerdown'], []],
      ['a finger that scrolls leaves', 'touch', ['pointerdown', 'pointercancel'], ['ArrowDown@trigger']],
      ['a tap drops', 'touch', ['pointerdown', 'pointerup', 'mousedown'], []],
      ['a tap whose pointerdown a listener prevented drops', 'touch', ['pointerdown', 'pointerup', 'click'], []],
    ])('port: on Server %s the keys behind an Escape', async (_, pointerType, events, expected) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      floating.focus();
      keyDown(floating);
      keyDown(floating, { key: 'ArrowDown' });
      for (const type of events) {
        floating.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType }) : new MouseEvent(type, { bubbles: true, detail: 1 }));
      }

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect(seen).toEqual(expected);
    });

    // The Combobox's titles of reopening during the close animation: in Base UI a letter typed into the input after the Escape
    // meets the closing popup and opens it again, its text kept. Held until the exit had ended, the text the close gives back
    // was written over it.
    it('port: on Server a letter typed into a field behind an Escape types at once, unless keys are held before it', () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      popup.attachFloating(floating);
      const field = element('input');
      field.focus();

      keyDown(field);
      const letter = keyDown(field, { key: 'a' });
      const arrow = keyDown(field, { key: 'ArrowDown' });
      const next = keyDown(field, { key: 'b' });

      expect([letter.defaultPrevented, arrow.defaultPrevented, next.defaultPrevented]).toEqual([false, true, true]);
    });

    // ADR 04 Amendments 2026-12-24, "a letter behind the Escape that closes the popup around its input": that input's text opens the
    // popup again, and only a popup that fades out is still there for it.
    it.each([
      ['waits for the close, then goes where the focus is', false, ['b@trigger', 'Enter@trigger']],
      ['goes to that input while the popup fades out, and the Enter behind it waits', true, ['b@input']],
    ])('port: on Server a letter behind the Escape that closes the popup around a Combobox\'s input %s', async (_, fades, expected) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      const floating = element('div');
      popup.attachFloating(floating);
      const input = floating.appendChild(document.createElement('input'));
      input.setAttribute('role', 'combobox');
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      input.addEventListener('keydown', (event) => seen.push(`${event.key}@input`));
      input.focus();

      keyDown(input);
      const held = [keyDown(input, { key: 'b' }), keyDown(input, { key: 'Enter' })];
      expect([held.map((event) => event.defaultPrevented), seen]).toEqual([[true, true], ['Escape@input']]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      if (fades) {
        floating.toggleAttribute('data-ending-style', true);
        floating.getAnimations = () => [{ playState: 'running' } as Animation];
      } else {
        popup.updateSession({ session: { mounted: false } });
        floating.remove();
        trigger.focus();
      }
      await vi.advanceTimersByTimeAsync(50);

      expect(seen).toEqual(['Escape@input', ...expected]);
    });

    // The trigger's typeahead gets the labels of the whole list in a message of its own behind the render that removes the popup.
    it('port: on Server the keys behind that Escape wait on until the trigger\'s typeahead has its labels', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      popup.attachTrigger(trigger);
      const floating = element('div');
      popup.attachFloating(floating);
      const input = floating.appendChild(document.createElement('input'));
      input.setAttribute('role', 'combobox');
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      let awaited = true;
      const release = setTypeaheadWitness(trigger, () => awaited);
      input.focus();
      keyDown(input);
      keyDown(input, { key: 'b' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);
      expect([keyDown(trigger, { key: 'Enter' }).defaultPrevented, seen]).toEqual([true, []]);

      awaited = false;
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toEqual(['b@trigger', 'Enter@trigger']);
      release();
    });

    it.each([
      ['waits too', false, ['b@trigger']],
      ['types at once while the popup fades out', true, ['b@input']],
    ])('port: on Server that letter, typed between C#\'s answer and the end of the popup, %s', async (_, fades, expected) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      const floating = element('div');
      popup.attachFloating(floating);
      const input = floating.appendChild(document.createElement('input'));
      input.setAttribute('role', 'combobox');
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      input.addEventListener('keydown', (event) => event.key !== 'Escape' && seen.push(`${event.key}@input`));
      input.focus();
      keyDown(input);
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      if (fades) {
        floating.toggleAttribute('data-ending-style', true);
        floating.getAnimations = () => [{ playState: 'running' } as Animation];
      }

      expect(keyDown(input, { key: 'b' }).defaultPrevented).toBe(!fades);
      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect(seen).toEqual(expected);
    });

    it('port: on WebAssembly the keys behind an Escape run at once, its close committed in it', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      popup.attachFloating(floating);

      keyDown(floating);
      const arrow = keyDown(floating, { key: 'ArrowDown' });

      expect([popup.open, arrow.defaultPrevented]).toEqual([false, false]);
    });

    // The application had not rendered the popup yet, and C# ends the exit of a popup by what the page tells of its element.
    it('port: on Server the keys behind an Escape go on once C# has closed a popup that was never on the page, though it counts as mounted', async () => {
      const popup = harness({ open: true, deferred: true, channelAnswers: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      popup.attachTrigger(trigger);
      trigger.focus();
      const seen: string[] = [];
      keyDown(trigger);
      trigger.addEventListener('keydown', ({ key }) => seen.push(key));
      keyDown(trigger, { key: 'ArrowDown' });
      expect(seen).toEqual([]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(100);

      expect([popup.open, [...seen], keyDown(trigger, { key: 'ArrowUp' }).defaultPrevented]).toEqual([false, ['ArrowDown'], false]);
    });

    it.each([
      ['on the page', 'popup'],
      ['on the page', 'portal'],
      ['in a shadow root', 'popup'],
      ['in a shadow root', 'portal'],
    ])('port: on Server the keys behind an Escape wait for the end of a popup %s of which the page has only the %s without its script', { tags: ['coverage'] }, async (where, part) => {
      const popup = harness({ deferred: true, channelAnswers: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true, floatingId: 'late' } });
      const host = element('div');
      const root = where === 'on the page' ? host : host.attachShadow({ mode: 'open' });
      const trigger = document.createElement('button');
      const late = document.createElement('div');
      late.setAttribute(part === 'popup' ? 'id' : 'data-base-ui-portal', part === 'popup' ? 'late' : '');
      root.append(trigger, late);
      trigger.id = 'trigger';
      popup.attachTrigger(trigger);
      popup.setOpen(true, 'none', 'trigger');
      trigger.focus();
      const seen: string[] = [];
      keyDown(trigger);
      trigger.addEventListener('keydown', ({ key }) => seen.push(key));
      keyDown(trigger, { key: 'ArrowDown' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(200);
      expect([popup.open, seen]).toEqual([false, []]);

      late.remove();
      popup.updateSession({ session: { mounted: false } });
      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual(['ArrowDown']);
    });

    it('port: on Server the keys behind an Escape go on once C# has closed a popup whose Positioner showed none, though it counts as mounted', async () => {
      const popup = harness({ open: true, deferred: true, channelAnswers: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      popup.attachTrigger(trigger);
      const positioner = element('div');
      positioner.setAttribute('role', 'presentation');
      popup.attachFloating(positioner);
      trigger.focus();
      const seen: string[] = [];
      keyDown(trigger);
      trigger.addEventListener('keydown', ({ key }) => seen.push(key));
      keyDown(trigger, { key: 'ArrowDown' });
      expect(seen).toEqual([]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(100);

      expect([popup.open, [...seen], keyDown(trigger, { key: 'ArrowUp' }).defaultPrevented]).toEqual([false, ['ArrowDown'], false]);
    });

    // The review of 2026-12-20, finding 1: a Combobox's positioner lets go of its floating handle in the close's commit, and C#
    // keeps the popup mounted through its exit animation. The keys ran at the commit and met the closing list: Berlin was
    // chosen where WebAssembly chooses Bergen.
    it('port: on Server the keys behind an Escape wait while C# keeps the closed popup mounted, its floating element let go', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      const floatingHandle = popup.attachFloating(floating);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      floating.focus();

      keyDown(floating);
      keyDown(floating, { key: 'ArrowDown' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floatingHandle.dispose();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(200);
      const whileMounted = [...seen];

      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      await vi.advanceTimersByTimeAsync(50);

      expect([whileMounted, seen]).toEqual([[], ['ArrowDown@trigger']]);
    });

    // ADR 04 Amendments 2026-12-25, "an Escape behind a text that matches nothing": the wait for the first popup to go knew nothing of the
    // second one, so the key ran in the dialog that was still closing.
    it('port: on Server a key behind two Escapes waits for both popups, also where the first one is closed already', async () => {
      const outer = harness({ open: true, deferred: true });
      outer.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const dialog = element('div');
      dialog.tabIndex = -1;
      outer.attachFloating(dialog);
      const inner = harness({ open: true, deferred: true });
      inner.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
      const list = element('div');
      inner.attachFloating(list);
      const seen: string[] = [];
      trigger.addEventListener('keydown', (event) => seen.push(`${event.key}@trigger`));
      dialog.addEventListener('keydown', (event) => seen.push(`${event.key}@dialog`));
      dialog.focus();

      keyDown(dialog);
      inner.runRequests();
      await vi.advanceTimersByTimeAsync(50);
      keyDown(dialog);
      keyDown(dialog, { key: 'Enter' });
      list.remove();
      await vi.advanceTimersByTimeAsync(50);
      const whileOpen = [...seen];
      outer.runRequests();
      await vi.advanceTimersByTimeAsync(50);
      const whileShown = [...seen];
      dialog.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect([whileOpen, whileShown, seen]).toEqual([['Escape@dialog', 'Escape@dialog'], ['Escape@dialog', 'Escape@dialog'], ['Escape@dialog', 'Escape@dialog', 'Enter@trigger']]);
    });

    // Finding 2: a popup whose end never shows (the render that removes it lost with the connection, or one the application
    // keeps shown) ends the wait at the channel's bound, seconds after the keys. Run then, they chose an item or ran a command.
    it('port: on Server the keys behind an Escape whose popup never ends are dropped at the bound, not run', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      floating.addEventListener('keydown', (event) => seen.push(`${event.key}@popup`));
      floating.focus();

      keyDown(floating);
      keyDown(floating, { key: 'ArrowDown' });
      keyDown(floating, { key: 'Enter' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(30_000);
      const later = keyDown(floating, { key: 'ArrowUp' });

      expect([seen, later.defaultPrevented]).toEqual([['Escape@popup', 'ArrowUp@popup'], false]);
    });

    // Finding 3: an application that removes the popup's Root as it closes releases the session before any close is answered,
    // and the hold waited on: every key on the page was held until a press, a Tab or the 64th key.
    it('port: on Server the keys behind an Escape run once the application removed the closing popup with its Root', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      document.body.addEventListener('keydown', (event) => seen.push(`${event.key}@${event.target === document.body ? 'body' : 'popup'}`));
      floating.focus();

      keyDown(floating);
      keyDown(floating, { key: 'End' });
      floating.remove();
      popup.dispose();
      await vi.advanceTimersByTimeAsync(50);
      const later = keyDown(document.body, { key: 'ArrowDown' });

      expect([seen, later.defaultPrevented]).toEqual([['Escape@popup', 'End@body', 'ArrowDown@body'], false]);
    });

    // No script can make the browser scroll for a key as the key does: it takes the key itself, and no listener of the closing popup hears it.
    it.each([
      ['PageDown', 'button', [], false, []],
      ['PageUp', 'button', [], false, []],
      ['PageDown', 'button', ['Enter'], true, ['Enter', 'PageDown']],
      ['PageDown', 'input', [], true, ['PageDown']],
      ['ArrowDown', 'button', [], true, ['ArrowDown']],
    ])('port: on Server %s behind an Escape, pressed in a %s of the popup behind %j, waits: %s', async (name, tag, before, waits, expected) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      const inside = document.createElement(tag);
      floating.append(inside);
      popup.attachFloating(floating);
      const seen: string[] = [];
      document.body.addEventListener('keydown', ({ key }) => seen.push(key));
      inside.focus();

      keyDown(inside);
      seen.length = 0;
      before.forEach((key) => keyDown(inside, { key }));
      expect([keyDown(inside, { key: name }).defaultPrevented, seen]).toEqual([waits, []]);

      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toEqual(expected);
    });

    // Shift+Tab out of a menu to its trigger, and on to the field before it: the first one's hold takes the keys on the trigger, the second one's a
    // Tab on the field back into the menu. The first one's took the field's text too, and a caret key or a press behind it dropped that.
    it('port: on Server the text behind two Shift+Tab out of a menu types at once in the field before it, and a Tab back waits', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const field = element('input');
      const trigger = element('button');
      popup.attachTrigger(trigger);
      popup.attachFloating(element('div'));
      const session = getSession(popup.token)!;
      claimSessionClose(session, 'focus-out');
      holdKeysBehindReturn(session, () => true, ({ key }) => key !== 'Tab');
      holdTabBackBehindLeave(session, field, false);
      const waits = (target: Element, ...keys: string[]) => keys.map((key) => keyDown(target, { key }).defaultPrevented);

      field.focus();
      expect([waits(field, 'a', 'b', 'Enter'), waits(field, 'Tab', 'c')]).toEqual([[false, false, false], [true, true]]);
    });

    it('port: on Server a key on the trigger behind a Shift+Tab out of a menu waits for its close', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      popup.attachTrigger(trigger);
      popup.attachFloating(element('div'));
      holdKeysBehindReturn(getSession(popup.token)!, () => true, ({ key }) => key !== 'Tab');
      trigger.focus();

      expect(keyDown(trigger, { key: 'Enter' }).defaultPrevented).toBe(true);
    });

    // A NavigationMenu, a Tooltip and a PreviewCard have no focus manager, so no focus of theirs is to come.
    it.each([
      ['an Escape', 'click'],
      ['a press outside', 'click'],
      ['an Escape', 'mouseenter'],
    ])('port: on Server the keys behind %s that the application refuses go on where the popup, opened by a %s, takes no focus', async (closes, opened) => {
      const popup = harness({ deferred: true, channelAnswers: true, onOpenChange: (open, details) => { if (!open) details.cancel(); } });
      popup.attachSession({ session: { dismiss: {}, keepsFocus: true } });
      const trigger = element('button');
      popup.attachTrigger(trigger);
      popup.setOpen(true, 'trigger-press', trigger.id, opened);
      const floating = element('div');
      floating.setAttribute('data-open', '');
      popup.attachFloating(floating);
      await vi.advanceTimersByTimeAsync(0);
      trigger.focus();
      const seen: string[] = [];
      if (closes === 'an Escape') {
        keyDown(trigger);
      } else {
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          document.body.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'mouse' }) : new MouseEvent(type, { bubbles: true, detail: 1 }));
        }
      }
      trigger.addEventListener('keydown', ({ key }) => seen.push(key));

      keyDown(trigger, { key: 'ArrowDown' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(100);
      const next = keyDown(trigger, { key: 'ArrowRight' });

      expect([popup.open, seen, next.defaultPrevented]).toEqual([true, ['ArrowDown', 'ArrowRight'], false]);
    });

    // Finding 4: the hold runs a key's keydown and keyup together; the key's own keyup, still to come, then reached the page and
    // acted a second time (a trigger that opens on Space's keyup opened and closed again).
    it('port: on Server the keyup of a key run behind an Escape before it was released is swallowed when it comes', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      const seen: string[] = [];
      trigger.addEventListener('keyup', (event) => seen.push(`${event.key === ' ' ? 'Space' : event.key} up@trigger`));
      floating.focus();

      keyDown(floating);
      keyDown(floating, { key: ' ', code: 'Space' });
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);
      const ownUp = dispatch(trigger, new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      const nextUp = dispatch(trigger, new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));

      expect([seen, ownUp.defaultPrevented, nextUp.defaultPrevented]).toEqual([['Space up@trigger', 'Space up@trigger'], true, false]);
    });

    // A key held until it repeats is one press: the browser clicks a button on the keyup of a Space, and a popup the key opened takes no repeats of it.
    it.each([
      ['Space', ' ', false],
      ['Space, let go before the popup has closed,', ' ', true],
      ['Enter', 'Enter', false],
    ])('port: on Server %s held down behind an Escape presses the trigger once, and nothing in the popup that opens again', async (_, held, released) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const trigger = element('button');
      trigger.setAttribute('data-base-ui-click-trigger', '');
      popup.attachTrigger(trigger, { trigger: { click: {} } });
      const dialog = element('div');
      dialog.innerHTML = '<button>Delete</button>';
      const inside = dialog.firstElementChild as HTMLButtonElement;
      const presses: string[] = [];
      trigger.addEventListener('click', () => presses.push('trigger'));
      inside.addEventListener('click', () => presses.push('Delete'));
      const first = popup.attachFloating(dialog);
      inside.focus();
      const init = { key: held, code: held === ' ' ? 'Space' : held };
      const keyUp = (): boolean => dispatch(document.activeElement!, new KeyboardEvent('keyup', { ...init, bubbles: true, cancelable: true })).defaultPrevented;

      keyDown(inside);
      for (const repeat of [false, true, true, true]) {
        keyDown(inside, { ...init, repeat });
      }
      if (released) {
        keyUp();
      }
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      first.dispose();
      dialog.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(100);
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      document.body.append(dialog);
      dialog.setAttribute('data-open', '');
      popup.attachFloating(dialog);
      inside.focus();
      await vi.advanceTimersByTimeAsync(100);

      expect([popup.open, presses]).toEqual([true, ['trigger']]);
      expect(released ? [keyUp()] : [keyUp(), keyUp()]).toEqual(released ? [false] : [true, false]);
    });

    it('port: on Server a Space held down behind an Escape types each repeat into the field that has the focus then', { tags: ['coverage'] }, async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      const field = element('input') as HTMLInputElement;
      const floating = element('div');
      floating.tabIndex = -1;
      popup.attachFloating(floating);
      floating.focus();

      keyDown(floating);
      for (const repeat of [false, true, true]) {
        keyDown(floating, { key: ' ', code: 'Space', repeat });
      }
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      floating.remove();
      field.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect(field.value).toBe('   ');
    });

    // ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the keys run back to back, and the Backspace edited the text the
    // closing popup had still to give back.
    it('port: on WebAssembly the keys that run again wait for the end of the popup one of them closed', async () => {
      const popup = harness({ open: true, synchronous: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const field = element('input') as HTMLInputElement;
      popup.attachTrigger(field);
      const floating = element('div');
      floating.setAttribute('data-open', '');
      popup.attachFloating(floating);
      field.focus();
      let waits = true;
      const first = (event: Event): void => {
        field.removeEventListener('keydown', first, true);
        holdKeysFrom(getSession(popup.token)!, event as KeyboardEvent, () => waits);
      };
      field.addEventListener('keydown', first, true);
      keyDown(field);
      keyDown(field, { key: 'Backspace' });
      const seen: string[] = [];
      field.addEventListener('keydown', (event) => seen.push(event.key), true);

      waits = false;
      await vi.advanceTimersByTimeAsync(100);
      expect([popup.open, seen]).toEqual([false, ['Escape']]);
      floating.remove();
      popup.updateSession({ session: { dismiss: {}, mounted: false } });
      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual(['Escape', 'Backspace']);
    });

    // ADR 04 Amendments 2026-12-23: a Combobox's input has one queue for every key that waits, the ones behind its own popup's
    // Escape included, as its text comes back in its own update, after the render that ends the popup.
    it.each([
      ['a field that holds them itself gets the keys behind the Escape of its own popup', true, true, false],
      ['a field that does not hold them now leaves them to the hold', false, true, true],
      ['the hold keeps the keys of a field whose own popup is not the one that closes', true, false, true],
    ] as const)('port: on Server %s', (_, holds, own, held) => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const field = element('input') as HTMLInputElement;
      popup.attachTrigger(own ? field : element('button'));
      popup.attachFloating(element('div'));
      const stop = setOwnKeyHold(field, () => holds);
      field.focus();

      keyDown(field);
      const backspace = keyDown(field, { key: 'Backspace' });
      stop();

      expect([popup.requests.length > 0, backspace.defaultPrevented]).toEqual([true, held]);
    });

    it('port: on Server a session that requested a close stays disarmed until C# answers, so a second Escape before the answer requests nothing', async () => {
      const popup = harness({ open: true, commit: false });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      popup.attachFloating(floating);

      keyDown(floating);
      keyDown(floating);
      expect(popup.requests.filter((request) => request.method === 'OnRequest')).toHaveLength(1);

      // C# answers (a cancel): the commit-path update moves the answered counter, and the next Escape asks again.
      popup.updateSession({ session: { answered: 1 } });
      keyDown(floating);
      expect(popup.requests.filter((request) => request.method === 'OnRequest')).toHaveLength(2);
    });

    it('port: a close and a reopen committed in one batch are replayed, the close with its reason, so a press seen before it does not leak into the reopened session', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: intentional } } });
      popup.attachFloating(element('div'));
      const session = getSession(popup.token)!;
      const seen: [boolean, string][] = [];
      session.events.on('openchange', (details: SessionOpenChangeDetails) => seen.push([details.open, details.reason]));

      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      popup.coalesce(() => {
        popup.setOpen(false, 'focus-out');
        popup.setOpen(true, 'trigger-hover', null, 'mouseenter');
      });

      expect(seen).toEqual([
        [false, 'focus-out'],
        [true, 'trigger-hover'],
      ]);
      expect(session.dataRef.current.openEvent?.type).toBe('mouseenter');
      mouse(document.body, 'click', { detail: 1 });
      expect(popup.open).toBe(true);
    });

    it('port: an Escape on an inactive trigger of an open popup, inside another open popup, closes that popup alone', async () => {
      // FLT §10 Q10, as the port observes it: the trigger's listener is on the focused element and runs first.
      await inBothModes((synchronous) => {
        const popover = harness({ open: true, synchronous });
        popover.attachSession({ session: { dismiss: {} } });
        const popoverPopup = element('div');
        popover.attachFloating(popoverPopup);
        const dialog = harness({ open: true, synchronous });
        dialog.attachSession({ session: { dismiss: {} } });
        const activeTrigger = element('button');
        dialog.attachTrigger(activeTrigger);
        dialog.setReference(activeTrigger);
        const inactiveTrigger = document.createElement('button');
        popoverPopup.append(inactiveTrigger);
        dialog.attachTrigger(inactiveTrigger);
        dialog.attachFloating(element('div'));

        inactiveTrigger.focus();
        userEscape();

        expect(dialog.open).toBe(false);
        expect(popover.open).toBe(true);
      });
    });

    it('port: with dismissal off nothing listens and the trigger and floating bags are empty; turning it on installs them', async () => {
      await inBothModes((synchronous) => {
        const popup = harness({ open: true, synchronous });
        popup.attachSession();
        const trigger = element('button');
        popup.attachTrigger(trigger, { trigger: { referencePress: true } });
        popup.setReference(trigger);
        const floating = element('div');
        popup.attachFloating(floating);

        keyDown(floating);
        keyDown(trigger);
        keyDown(document.body);
        userClick(document.body);
        pointer(trigger, 'pointerdown');

        expect(popup.open).toBe(true);
        expect(popup.changes).toEqual([]);
        expect(popup.decisions).toEqual([]);

        popup.updateSession({ session: { dismiss: {} } });
        keyDown(floating);

        expect(popup.open).toBe(false);
      });
    });
  });

  describe('the outside press', () => {
    it('port: an outside press that requested a close requests nothing for its compatibility mousedown, nor for another press, until the relay brings the next open', () => {
      const options = { open: true, commit: false };
      const popup = harness(options);
      popup.attachSession({ session: { dismiss: {} } });
      popup.attachFloating(element('div'));

      userClick(document.body);
      userClick(document.body);

      expect(popup.requests.map((request) => request.payload.reason)).toEqual(['outside-press']);

      options.commit = true;
      popup.setOpen(true);
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });

      expect(popup.open).toBe(false);
    });

    // DRW-DIS-02 (useDialogRoot.ts:43-45, `outsidePressEnabledRef`): the Drawer SwipeArea closes the gate synchronously
    // from its gesture start and reopens it from its guard (ADR 04 Amendments 2026-11-18, decision 21 (a)).
    it('port: a closed outside-press gate stops every outside press from dismissing, and an open one lets the next press dismiss', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      popup.attachFloating(element('div'));
      const session = getSession(popup.token)!;

      setOutsidePressGate(session, false);
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      mouse(document.body, 'mousedown');
      userClick(document.body);
      expect(popup.open).toBe(true);
      expect(popup.requests).toEqual([]);

      setOutsidePressGate(session, true);
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(false);
      expect(popup.requests.map((request) => request.payload.reason)).toEqual(['outside-press']);
    });

    it('port: primaryButtonOnly: a non-primary outside press does not dismiss and a primary one does', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { primaryButtonOnly: true } } });
      popup.attachFloating(element('div'));

      pointer(document.body, 'pointerdown', { pointerType: 'mouse', button: 2 });
      mouse(document.body, 'mousedown', { button: 2 });
      expect(popup.open).toBe(true);

      pointer(document.body, 'pointerdown', { pointerType: 'mouse', button: 0 });
      expect(popup.open).toBe(false);
    });

    it('port: singleTouch: a multi-touch outside press does not dismiss and a single-touch one does', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { singleTouch: true } } });
      popup.attachFloating(element('div'));
      const first = { identifier: 1, target: document.body, clientX: 10, clientY: 10 };
      const second = { identifier: 2, target: document.body, clientX: 40, clientY: 10 };

      // Two fingers moving 12 px: a single finger would dismiss on that touchmove.
      touch(document.body, 'touchstart', [first, second]);
      touch(document.body, 'touchmove', [{ ...first, clientX: 22 }, second]);
      expect(popup.open).toBe(true);

      // A finger lifted after a 6 px move while another stays down.
      touch(document.body, 'touchstart', [first]);
      touch(document.body, 'touchmove', [{ ...first, clientX: 16 }]);
      touch(document.body, 'touchend', [second], [{ ...first, clientX: 16 }]);
      expect(popup.open).toBe(true);

      // One finger: a 6 px move, then its touchend, dismisses.
      touch(document.body, 'touchstart', [first]);
      touch(document.body, 'touchmove', [{ ...first, clientX: 16 }]);
      touch(document.body, 'touchend', [], [{ ...first, clientX: 16 }]);
      expect(popup.open).toBe(false);
    });

    it('port: ownBackdropIds: a press on an own backdrop, or on an ancestor of the popup other than its portal node, dismisses; a press on another outside element does not', () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: { ownBackdropIds: ['backdrop'] } } });
      const backdrop = element('div', 'backdrop');
      const other = element('div');
      const portalNode = element('div');
      portalNode.setAttribute('data-base-ui-portal', '');
      const popupElement = document.createElement('div');
      portalNode.append(popupElement);
      popup.attachFloating(popupElement);

      pointer(other, 'pointerdown', { pointerType: 'mouse' });
      pointer(portalNode, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(true);

      pointer(backdrop, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(false);

      popup.setOpen(true);
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(false);
    });

    it('port: topmost: only the topmost open popup dismisses on an outside press', () => {
      const first = harness({ open: true });
      first.attachSession({ session: { dismiss: { topmost: true } } });
      first.attachFloating(element('div'));
      const second = harness();
      second.attachSession({ session: { dismiss: { topmost: true } } });
      second.attachFloating(element('div'));
      second.setOpen(true);

      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(second.open).toBe(false);
      expect(first.open).toBe(true);

      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(first.open).toBe(false);
    });

    it('port: a press inside a popup nested two levels down, each in its own portal and with no tree node, marks every enclosing popup inside', () => {
      const outer = harness({ open: true });
      outer.attachSession({ session: { dismiss: {} } });
      outer.attachFloating(element('div'));
      const middle = harness({ open: true });
      middle.attachSession({ session: { parentToken: outer.token } });
      middle.attachFloating(element('div'), { floating: { node: false } });
      const inner = harness({ open: true });
      inner.attachSession({ session: { parentToken: middle.token } });
      const innerFloating = element('div');
      inner.attachFloating(innerFloating, { floating: { node: false } });
      const button = document.createElement('button');
      innerFloating.append(button);

      pointer(button, 'pointerdown', { pointerType: 'mouse' });
      expect(outer.open).toBe(true);

      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(outer.open).toBe(false);
    });

    it('port: the session publishes its bubbles flags into the shared data while open and dismissal is on', () => {
      const popup = harness();
      popup.attachSession({ session: { dismiss: { bubblesEscapeKey: true, bubblesOutsidePress: false } } });
      const data = getSession(popup.token)!.dataRef.current;
      expect(data.__escapeKeyBubbles).toBeUndefined();

      popup.setOpen(true);

      expect(data.__escapeKeyBubbles).toBe(true);
      expect(data.__outsidePressBubbles).toBe(false);
    });
  });
});
// #endregion dismiss tests

// #region hover tests
// ---------------------------------------------------------------------------------------------------------------
// useHoverReferenceInteraction.test.tsx, useHoverFloatingInteraction.test.tsx and safePolygon.test.ts (FLT-PTR-11..25,
// FLT-API-03/04, FLT-STA-05/06, FLT-STR-08, FLT-DOM-19, FLT-EVT-02/03, FLT-EDGE-10/13, FLT-ALG-15/24). React's prop-bag
// handlers on the trigger and the hook's native listeners are both listeners on the trigger handle's element. A delegated
// wrapper is a trigger handle on the wrapper that takes the button's id as its trigger id, so the button's handle,
// attached after it, replaces it in the trigger map (Base UI never registers the wrapper). The floating element is
// rendered throughout and `harness.open` stands in for `getByRole('tooltip')`. A title whose Base UI assertions are all
// absences gains a port contrast that the behaviour must produce.
// ---------------------------------------------------------------------------------------------------------------

// The statically imported module instance, read once at collection (before any test resets the module registry).
const { safePolygon } = await import('./interactions');
type HoverTestOptions = import('./interactions').HoverOptions;
type HoverTestTree = import('./interactions').SessionTree;
type HoverTestCloseContext = import('./interactions').HandleCloseContext;

function hoverMouse(target: EventTarget, type: string, init: MouseEventInit = {}): MouseEvent {
  const bubbles = type !== 'mouseenter' && type !== 'mouseleave';
  const event = new MouseEvent(type, { bubbles, cancelable: bubbles, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function hoverPointer(target: EventTarget, type: string, pointerType: string): PointerEvent {
  const bubbles = type !== 'pointerenter' && type !== 'pointerleave';
  const event = new PointerEvent(type, { bubbles, cancelable: bubbles, composed: true, pointerType });
  target.dispatchEvent(event);
  return event;
}

function hoverRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON() {
      return this;
    },
  } as DOMRect;
}

function hoverSharedState(token: string): { handleCloseOptions?: { blockPointerEvents?: boolean } } | undefined {
  return getSession(token)?.dataRef.current.hoverInteractionState as { handleCloseOptions?: { blockPointerEvents?: boolean } } | undefined;
}

// A delegated wrapper around a button: the hover handle on the wrapper gives way to the button's own handle in the map.
function hoverWrapper(popup: PopupHarness, hover: HoverTestOptions) {
  const wrapper = element('div', `${popup.token}-wrapper`);
  const trigger = document.createElement('button');
  trigger.id = `${popup.token}-trigger`;
  wrapper.append(trigger);
  popup.attachTrigger(wrapper, { trigger: { triggerId: trigger.id, hover } });
  popup.attachTrigger(trigger);
  popup.setReference(trigger);
  popup.attachFloating(element('div'), { floating: { hover: null } });
  return { wrapper, trigger };
}

describe('useHoverReferenceInteraction', () => {
  afterEach(() => {
    document.body.style.removeProperty('pointer-events');
  });

  it('updates the handleClose options during render', () => {
    const popup = harness();
    popup.attachSession();
    const trigger = popup.attachTrigger(element('button'), { trigger: { hover: { safePolygon: true, blockPointerEvents: false } } });
    expect(hoverSharedState(popup.token)?.handleCloseOptions?.blockPointerEvents).toBe(false);

    trigger.update(JSON.stringify({ sessionToken: popup.token, trigger: { hover: { safePolygon: true, blockPointerEvents: true } } }));
    expect(hoverSharedState(popup.token)?.handleCloseOptions?.blockPointerEvents).toBe(true);
  });

  it('does not treat child target as inactive when handlers are on a wrapper', async () => {
    const popup = harness({ open: true });
    popup.attachSession();
    const { wrapper, trigger } = hoverWrapper(popup, { mouseOnly: true, restMs: 100, delayClose: 0, move: false });

    hoverPointer(wrapper, 'pointerenter', 'mouse');
    hoverMouse(wrapper, 'mouseenter');
    hoverMouse(trigger, 'mousemove', { movementX: 10, movementY: 0 });

    await Promise.resolve();

    // Moving over the active trigger should not emit a redundant openchange.
    expect(popup.changes).toHaveLength(0);
    expect(popup.open).toBe(true);

    // Port: the contrast, a move over another registered trigger inside the wrapper is over an inactive trigger.
    const other = document.createElement('button');
    wrapper.append(other);
    popup.attachTrigger(other);
    hoverMouse(other, 'mousemove', { movementX: 10, movementY: 0 });
    expect(popup.changes).toHaveLength(1);
    expect(popup.changes[0]?.details.reason).toBe('trigger-hover');
  });

  it('does not treat a synthetic child target as inactive when the native path differs', async () => {
    const popup = harness({ open: true });
    popup.attachSession();
    const wrapper = element('div', 'wrapper');
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    const child = document.createElement('span');
    trigger.append(child);
    wrapper.append(trigger);
    const otherTrigger = element('button', 'other-trigger');
    popup.attachTrigger(wrapper, { trigger: { triggerId: 'trigger', hover: { mouseOnly: true, restMs: 100, delayClose: 0, move: false } } });
    popup.attachTrigger(trigger);
    popup.attachTrigger(otherTrigger);
    popup.setReference(trigger);
    popup.attachFloating(element('div'), { floating: { hover: null } });

    hoverPointer(wrapper, 'pointerenter', 'mouse');
    // Entering the active trigger clears `blockMouseMove`, so a misclassified move would reopen. Port: the hook's
    // `mouseenter` listener is on the wrapper, the handle's element.
    hoverMouse(wrapper, 'mouseenter');

    const event = new MouseEvent('mousemove', { bubbles: true });
    Object.defineProperties(event, {
      // Deliberately skew the native path so `getTarget(nativeEvent)` resolves to another
      // registered trigger while the event's `target` remains `child`.
      composedPath: {
        configurable: true,
        value: () => [otherTrigger, wrapper],
      },
      movementX: {
        configurable: true,
        value: 10,
      },
      movementY: {
        configurable: true,
        value: 0,
      },
    });

    child.dispatchEvent(event);

    await Promise.resolve();

    expect(popup.changes).toHaveLength(0);
    expect(popup.open).toBe(true);

    // Port: the contrast, a move whose target is inside another registered trigger within the wrapper is inactive.
    wrapper.append(otherTrigger);
    hoverMouse(otherTrigger, 'mousemove', { movementX: 10, movementY: 0 });
    expect(popup.changes).toHaveLength(1);
  });

  it('treats disabled child trigger as inactive in wrapper fallback mode', async () => {
    const popup = harness({ open: true });
    popup.attachSession();
    const activeTrigger = element('button', 'active-trigger');
    const wrapper = element('div', 'inactive-wrapper');
    const disabledTrigger = document.createElement('button');
    disabledTrigger.id = 'disabled-trigger';
    disabledTrigger.setAttribute('data-trigger-disabled', '');
    wrapper.append(disabledTrigger);
    const hover: HoverTestOptions = { mouseOnly: true, restMs: 100, delayClose: 0, move: false };
    // Port: Base UI's hook listens on the active trigger and spreads its prop bag on the wrapper; each is a handle here.
    popup.attachTrigger(activeTrigger, { trigger: { hover } });
    popup.attachTrigger(wrapper, { trigger: { triggerId: 'disabled-trigger', hover } });
    popup.attachTrigger(disabledTrigger);
    popup.setReference(activeTrigger);
    popup.attachFloating(element('div'), { floating: { hover: null } });

    hoverPointer(activeTrigger, 'pointerenter', 'mouse');
    hoverMouse(activeTrigger, 'mouseenter');
    hoverPointer(wrapper, 'pointerenter', 'mouse');
    hoverMouse(disabledTrigger, 'mousemove', { movementX: 10, movementY: 0 });

    await Promise.resolve();

    expect(popup.changes).toHaveLength(1);
    expect(popup.open).toBe(true);
  });

  it('reopens immediately for same trigger in delegated wrapper mode during close transition', async () => {
    const popup = harness({ open: true });
    popup.attachSession();
    const { wrapper } = hoverWrapper(popup, { mouseOnly: true, move: false, delayOpen: 500, delayClose: 0 });
    await Promise.resolve();

    // Port: C# commits the hover close, then renders the closing transition (`transitionStatus === 'ending'`).
    popup.setOpen(false, 'trigger-hover');
    popup.updateSession({ session: { ending: true } });

    await Promise.resolve();
    expect(popup.open).toBe(false);

    hoverPointer(wrapper, 'pointerenter', 'mouse');
    hoverMouse(wrapper, 'mouseenter');

    await Promise.resolve();

    // Close from hover + immediate reopen without waiting open delay.
    expect(popup.changes).toHaveLength(2);
    expect(popup.changes[1]?.open).toBe(true);
    expect(popup.open).toBe(true);
  });

  it('reopens immediately when close transition state is provided externally', async () => {
    // Port: `isClosing` has no counterpart; the closing transition is C#'s `ending` either way, sent here before the
    // hover close is relayed.
    const popup = harness({ open: true });
    popup.attachSession();
    const { wrapper } = hoverWrapper(popup, { mouseOnly: true, move: false, delayOpen: 500, delayClose: 0 });
    await Promise.resolve();

    popup.updateSession({ session: { ending: true } });
    popup.setOpen(false, 'trigger-hover');

    await Promise.resolve();
    expect(popup.open).toBe(false);

    hoverPointer(wrapper, 'pointerenter', 'mouse');
    hoverMouse(wrapper, 'mouseenter');

    await Promise.resolve();

    expect(popup.changes).toHaveLength(2);
    expect(popup.changes[1]?.open).toBe(true);
    expect(popup.open).toBe(true);
  });

  // Design point 5 of M5 track 8 (settled by the orchestrator 2026-11-11; MBR-PTR-07's Server runs): on Server a trigger's
  // handle attaches a round trip after its element appears, so a pointer that entered it meanwhile reached no listener.
  // Base UI attaches its listeners in an effect React flushes before the next input, so it never misses the entry. The
  // module keeps one record per document of the last `mouseover`, and a hover handle that installs runs its live enter
  // path from a record whose target is inside its trigger. Every title pairs its guard with a replay that does happen.
  describe('port: an entry before the hover handle attaches', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    // A hover handle attached first, so the document's record is kept from the start of the title.
    function tracked() {
      const popup = harness();
      popup.attachSession();
      popup.attachTrigger(element('button'), { trigger: { hover: {} } });
      return popup;
    }

    function enter(target: HTMLElement, pointerType = 'mouse', relatedTarget: EventTarget | null = null) {
      hoverPointer(target, 'pointerover', pointerType);
      hoverMouse(target, 'mouseover', { relatedTarget });
    }

    function attachHovered(button: HTMLElement, hover: HoverTestOptions = {}) {
      const popup = harness();
      popup.attachSession();
      const handle = popup.attachTrigger(button, { trigger: { hover } });
      return { popup, handle };
    }

    it('port: a hover handle that attaches after the pointer entered its trigger runs the entry, its open delay counted from the attach', async () => {
      tracked();
      const button = element('button');
      enter(button);
      await vi.advanceTimersByTimeAsync(50);

      const { popup } = attachHovered(button, { mouseOnly: true, move: false, delayOpen: 100 });
      await vi.advanceTimersByTimeAsync(99);
      expect(popup.open).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(popup.open).toBe(true);
      expect(popup.changes.at(-1)?.details.reason).toBe('trigger-hover');
      // The live listener's event type, as FLT-STA-05 and the client-point open check read it.
      expect(popup.changes.at(-1)?.details.event?.type).toBe('mouseenter');
    });

    it('port: a recorded entry is cleared when the pointer leaves its target, out of the trigger or out of the window', async () => {
      tracked();
      const outside = element('div');
      const left = element('button');
      enter(left);
      hoverMouse(left, 'mouseout', { relatedTarget: outside });
      const leftWindow = element('button');
      enter(leftWindow);
      hoverMouse(leftWindow, 'mouseout', { relatedTarget: null });
      const moved = element('button');
      const child = document.createElement('span');
      moved.append(child);
      enter(moved);
      hoverMouse(moved, 'mouseout', { relatedTarget: child });

      const first = attachHovered(left);
      const second = attachHovered(leftWindow);
      const third = attachHovered(moved);
      await vi.advanceTimersByTimeAsync(0);

      expect(first.popup.open).toBe(false);
      expect(second.popup.open).toBe(false);
      // The control: a move within the trigger keeps the record.
      expect(third.popup.open).toBe(true);
    });

    it('port: a recorded touch entry meets the live pointer-type guard, so a mouse-only trigger stays closed and one that is not opens', async () => {
      tracked();
      const mouseOnly = element('button');
      enter(mouseOnly, 'touch');
      const closed = attachHovered(mouseOnly, { mouseOnly: true });
      const any = element('button');
      enter(any, 'touch');
      const opened = attachHovered(any, {});
      await vi.advanceTimersByTimeAsync(0);

      expect(closed.popup.open).toBe(false);
      expect(opened.popup.open).toBe(true);
    });

    it('port: a trigger inserted under a resting pointer with no mouseover since does not open, and one entered after its insertion does', async () => {
      tracked();
      const container = element('div');
      enter(container);
      const resting = document.createElement('button');
      container.append(resting);
      const notEntered = attachHovered(resting);
      const entered = document.createElement('button');
      container.append(entered);
      hoverMouse(container, 'mouseout', { relatedTarget: entered });
      enter(entered, 'mouse', container);
      const opened = attachHovered(entered);
      await vi.advanceTimersByTimeAsync(0);

      expect(notEntered.popup.open).toBe(false);
      expect(opened.popup.open).toBe(true);
    });

    it('port: only the attach runs a recorded entry, not a handle that reinstalls its listeners for an update', async () => {
      tracked();
      const updated = element('button');
      const { popup, handle } = attachHovered(updated, { move: true });
      enter(updated);
      handle.update(JSON.stringify({ sessionToken: popup.token, trigger: { hover: { move: false } } }));
      await vi.advanceTimersByTimeAsync(0);
      expect(popup.open).toBe(false);

      const fresh = element('button');
      hoverMouse(updated, 'mouseout', { relatedTarget: fresh });
      enter(fresh, 'mouse', updated);
      const control = attachHovered(fresh);
      await vi.advanceTimersByTimeAsync(0);
      expect(control.popup.open).toBe(true);
    });

    it('port: a recorded entry is consumed by the first handle that runs it', async () => {
      tracked();
      const button = element('button');
      enter(button);

      const first = attachHovered(button);
      const second = attachHovered(button);
      await vi.advanceTimersByTimeAsync(0);

      expect(first.popup.open).toBe(true);
      expect(second.popup.open).toBe(false);
    });

    // Issue 363: a menubar's sibling trigger gets its hover with an update a round trip after a bar menu opened (Base UI
    // commits both together); an entry recorded since that open runs then, and one from before it does not.
    function bar(barSessionLast = false) {
      const root = harness();
      if (!barSessionLast) {
        root.attachSession();
      }
      const menu = { rootId: 'root', release: true, keepArmedWhenClosed: true };
      const barMenu = (name: string) => {
        const popup = harness();
        popup.attachSession({ session: { parentToken: root.token } });
        const button = element('button', `${popup.token}-${name}`);
        const handle = popup.attachTrigger(button, { trigger: { menu } });
        const hoverOn = () => handle.update(JSON.stringify({ sessionToken: popup.token, trigger: { hover: { mouseOnly: true, move: false }, menu } }));
        return { popup, button, hoverOn };
      };
      const menus = { file: barMenu('file'), edit: barMenu('edit') };
      if (barSessionLast) {
        root.attachSession();
      }
      return menus;
    }

    it('port: a bar trigger whose hover an update turns on runs an entry recorded since a menu of the bar opened', async () => {
      tracked();
      const { file, edit } = bar();
      file.popup.setOpen(true, 'trigger-press', file.button.id);
      enter(edit.button);

      edit.hoverOn();
      await vi.advanceTimersByTimeAsync(0);

      expect(edit.popup.open).toBe(true);
      expect(edit.popup.changes.at(-1)?.details.reason).toBe('trigger-hover');
    });

    it('port: a bar trigger whose hover an update turns on runs an entry recorded since a sibling bar trigger was pressed, before that menu\'s open arrives', async () => {
      tracked();
      const { file, edit } = bar();
      // A bar trigger's press opens its menu through C# (`mouseDownAction`); the relay can reach the module after the
      // sibling's update.
      file.button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      enter(edit.button);

      edit.hoverOn();
      await vi.advanceTimersByTimeAsync(0);

      expect(edit.popup.open).toBe(true);
    });

    it('port: a bar trigger whose hover an update turns on runs an entry recorded since a menu of the bar opened, when the bar\'s session attached after its triggers', async () => {
      tracked();
      // On Server the bar's triggers attach before the bar's own session, so the bar is known as a menubar only later.
      const { file, edit } = bar(true);
      file.popup.setOpen(true, 'trigger-press', file.button.id);
      enter(edit.button);

      edit.hoverOn();
      await vi.advanceTimersByTimeAsync(0);

      expect(edit.popup.open).toBe(true);
      expect(edit.popup.changes.at(-1)?.details.reason).toBe('trigger-hover');
    });

    // ADR 04 Amendments 2026-12-24, "a press on another trigger of the bar behind a choice": the hover before the press opened Edit and
    // closed File, with the Enter that chooses in it still under way.
    it.each([
      ['closes the menu opens nothing', true, false],
      ['leaves the menu open opens the menu once it is answered', false, true],
    ] as const)('port: on Server an entry over another bar trigger behind a choice that %s', async (_, closes, opens) => {
      tracked();
      const { file, edit } = bar();
      file.popup.setOpen(true, 'trigger-press', file.button.id);
      edit.hoverOn();
      let choosing = true;
      setWaitsBehindChoice(() => choosing);
      try {
        enter(edit.button);
        hoverMouse(edit.button, 'mouseenter');
        await vi.advanceTimersByTimeAsync(100);
        expect(edit.popup.changes).toEqual([]);

        if (closes) {
          file.popup.setOpen(false, 'item-press');
        }
        choosing = false;
        await vi.advanceTimersByTimeAsync(100);
        expect(edit.popup.open).toBe(opens);
      } finally {
        setWaitsBehindChoice(() => false);
      }
    });

    // The guard holds on the base too (no replay at an update there), so it is coverage; its red is the replay without the
    // bound (ADR 11 Amendments 2026-11-19).
    it('port: a bar trigger whose hover an update turns on leaves an entry recorded before the bar\'s menu opened', { tags: ['coverage'] }, async () => {
      tracked();
      const { file, edit } = bar();
      enter(edit.button);
      file.popup.setOpen(true, 'trigger-press', file.button.id);

      edit.hoverOn();
      await vi.advanceTimersByTimeAsync(0);

      expect(edit.popup.open).toBe(false);
    });
  });

  describe('hover semantics', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    function render(hover: HoverTestOptions = {}) {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      popup.attachTrigger(button, { trigger: { hover } });
      popup.setReference(button);
      const tooltip = element('div');
      tooltip.setAttribute('role', 'tooltip');
      popup.attachFloating(tooltip, { floating: { hover: {} } });
      return { popup, button, tooltip };
    }

    it('opens on mouseenter', async () => {
      const { popup, button } = render();

      hoverMouse(button, 'mouseenter');

      expect(popup.open).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
    });

    it('closes on mouseleave', () => {
      const { popup, button } = render();

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      hoverMouse(button, 'mouseleave');

      expect(popup.open).toBe(false);
    });

    it('closes when the pointer moves onto the floating element without safePolygon', async () => {
      const { popup, button, tooltip } = render();

      hoverMouse(button, 'mouseenter');
      await vi.advanceTimersByTimeAsync(0);
      expect(popup.open).toBe(true);

      hoverMouse(button, 'mouseleave', { relatedTarget: tooltip });

      expect(popup.open).toBe(false);
    });

    describe('prop: delay', () => {
      it('symmetric number', async () => {
        const { popup, button } = render({ delayOpen: 1000, delayClose: 1000 });

        hoverMouse(button, 'mouseenter');

        await vi.advanceTimersByTimeAsync(999);

        expect(popup.open).toBe(false);

        await vi.advanceTimersByTimeAsync(1);

        expect(popup.open).toBe(true);
      });

      it('open', async () => {
        const { popup, button } = render({ delayOpen: 500 });

        hoverMouse(button, 'mouseenter');

        await vi.advanceTimersByTimeAsync(499);

        expect(popup.open).toBe(false);

        await vi.advanceTimersByTimeAsync(1);

        expect(popup.open).toBe(true);
      });

      it('close', async () => {
        const { popup, button } = render({ delayClose: 500 });

        hoverMouse(button, 'mouseenter');
        hoverMouse(button, 'mouseleave');

        await vi.advanceTimersByTimeAsync(499);

        expect(popup.open).toBe(true);

        await vi.advanceTimersByTimeAsync(1);

        expect(popup.open).toBe(false);
      });

      it('open with close 0', async () => {
        const { popup, button } = render({ delayOpen: 500 });

        hoverMouse(button, 'mouseenter');

        await vi.advanceTimersByTimeAsync(499);

        hoverMouse(button, 'mouseleave');

        await vi.advanceTimersByTimeAsync(1);

        expect(popup.open).toBe(false);

        // Port: the contrast, without the leave the open timer fires.
        hoverMouse(button, 'mouseenter');
        await vi.advanceTimersByTimeAsync(500);
        expect(popup.open).toBe(true);
      });

      it('port: a hover timer whose trigger left the document requests nothing', async () => {
        // ADR 04 Amendments 2026-10-28 (design point 13.4 (3) of M4 track 6; TIP-PTR-23): on Server Blazor removes the
        // trigger's element in its render batch and the handle's dispose is a later message, so a pending timer of
        // either kind can fire in between; C# would then find no registered trigger.
        const { popup, button } = render({ delayOpen: 100, restMs: 100 });
        hoverMouse(button, 'mouseenter');
        hoverMouse(button, 'mousemove', { movementX: 10, movementY: 10 });
        button.remove();

        await vi.advanceTimersByTimeAsync(100);

        expect(popup.requests.filter((request) => request.method === 'OnRequest')).toEqual([]);
        expect(popup.open).toBe(false);
      });

      it('restMs + nullish open delay should respect restMs', async () => {
        const { popup, button } = render({ restMs: 100, delayClose: 100 });

        hoverMouse(button, 'mouseenter');

        await vi.advanceTimersByTimeAsync(99);

        expect(popup.open).toBe(false);

        // Port: the contrast, a move starts the rest timer, which opens after `restMs`.
        hoverMouse(button, 'mousemove', { movementX: 10, movementY: 10 });
        await vi.advanceTimersByTimeAsync(100);
        expect(popup.open).toBe(true);
      });
    });

    it('restMs', async () => {
      const { popup, button } = render({ restMs: 100 });
      const move = { movementX: 10, movementY: 10 };

      hoverMouse(button, 'mousemove', move);

      await vi.advanceTimersByTimeAsync(99);

      hoverMouse(button, 'mousemove', move);

      await vi.advanceTimersByTimeAsync(1);

      expect(popup.open).toBe(false);

      hoverMouse(button, 'mousemove', move);

      await vi.advanceTimersByTimeAsync(100);

      expect(popup.open).toBe(true);
    });

    it('restMs does not reset timer for minor mouse movement', async () => {
      const { popup, button } = render({ restMs: 100 });
      const move = { movementX: 1, movementY: 0 };

      hoverMouse(button, 'mousemove', move);

      await vi.advanceTimersByTimeAsync(99);

      hoverMouse(button, 'mousemove', move);

      await vi.advanceTimersByTimeAsync(1);

      expect(popup.open).toBe(true);
    });

    it('reports the hover reason', async () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      popup.attachTrigger(button, { trigger: { hover: {} } });
      popup.setReference(button);
      popup.attachFloating(element('div'), { floating: { hover: null } });

      hoverMouse(button, 'mouseenter');
      await vi.advanceTimersByTimeAsync(0);
      hoverMouse(button, 'mouseleave');

      expect(popup.changes.map((change) => change.details.reason)).toEqual(['trigger-hover', 'trigger-hover']);
    });

    it('port: a trigger mouseleave while the popup is closed cancels the pending open and requests no close', async () => {
      const { popup, button } = render({ delayOpen: 500 });

      hoverMouse(button, 'mouseenter');
      await vi.advanceTimersByTimeAsync(499);
      hoverMouse(button, 'mouseleave');
      await vi.advanceTimersByTimeAsync(1);

      expect(popup.open).toBe(false);
      expect(popup.requests).toEqual([]);

      // The same leave once the popup is open requests the hover close.
      hoverMouse(button, 'mouseenter');
      await vi.advanceTimersByTimeAsync(500);
      hoverMouse(button, 'mouseleave');
      expect(popup.requests.map((request) => [request.payload.open, request.payload.reason])).toEqual([
        [true, 'trigger-hover'],
        [false, 'trigger-hover'],
      ]);
    });

    it('port: a hover close emits floating.closed on the tree with its mouse event after the close request', async () => {
      const { popup, button } = render({ delayClose: 100 });
      const seen: { event: unknown; requests: number; open: boolean }[] = [];
      getSession(popup.token)!.tree.events.on('floating.closed', (event: unknown) => {
        seen.push({ event, requests: popup.requests.length, open: popup.open });
      });

      hoverMouse(button, 'mouseenter');
      const leave = hoverMouse(button, 'mouseleave');
      expect(seen).toEqual([]);

      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual([{ event: leave, requests: 2, open: false }]);
    });

    it('port: with mouseOnly, a touch pointer recorded on the trigger blocks the hover open until a close resets it', () => {
      const { popup, button } = render({ mouseOnly: true });

      hoverPointer(button, 'pointerenter', 'touch');
      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(false);

      hoverPointer(button, 'pointerdown', 'mouse');
      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);

      // A touch pointer recorded while open is reset to `undefined` (mouse-like) when the popup closes.
      hoverPointer(button, 'pointerdown', 'touch');
      popup.setOpen(false);
      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
    });

    it('port: with guardStaleOpen, a mouseout leaving the trigger cancels the pending open, and one within its subtree does not', async () => {
      const { popup, button } = render({ delayOpen: 100, guardStaleOpen: true });
      const icon = document.createElement('span');
      button.append(icon);

      hoverMouse(button, 'mouseenter');
      hoverMouse(button, 'mouseout', { relatedTarget: icon });
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(true);

      popup.setOpen(false);
      hoverMouse(button, 'mouseenter');
      hoverMouse(button, 'mouseout', { relatedTarget: document.body });
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);
    });

    it('port: with move (the default), the first mousemove over the trigger opens it like a mouseenter; without move it does not', () => {
      const moving = render();
      hoverMouse(moving.button, 'mousemove');
      expect(moving.popup.open).toBe(true);
      expect(moving.popup.changes[0]?.details.event?.type).toBe('mousemove');

      const still = render({ move: false });
      hoverMouse(still.button, 'mousemove');
      expect(still.popup.open).toBe(false);
    });

    // Issue 269 (FLT-STA hover rows): a closed session drops the placement of its last positioning pass, so a reopened popup's
    // leave is judged against its own next placement, never the previous open's side.
    it('port: a closed session drops its placement until the reopened popup is positioned again', () => {
      const { popup, button, tooltip } = render({ safePolygon: true });
      button.getBoundingClientRect = () => hoverRect(0, 120, 100, 100);
      tooltip.getBoundingClientRect = () => hoverRect(0, 240, 100, 100);
      getSession(popup.token)!.setPlacement('bottom');
      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      hoverMouse(button, 'mouseleave', { clientX: 50, clientY: 120 });
      hoverMouse(document.body, 'mousemove', { clientX: 300, clientY: 50 });
      expect(popup.open).toBe(false);

      expect((getSession(popup.token) as unknown as { placement?: string }).placement).toBeUndefined();

      // Reopened above the trigger: once its positioning pass publishes `top`, a leave toward it keeps it open.
      tooltip.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      getSession(popup.token)!.setPlacement('top');
      hoverMouse(button, 'mouseleave', { clientX: 50, clientY: 120 });
      hoverMouse(document.body, 'mousemove', { clientX: 50, clientY: 110 });
      expect(popup.open).toBe(true);
    });

    it('port: with safePolygon, leaving the trigger toward the popup keeps it open and moving away closes it', () => {
      const { popup, button, tooltip } = render({ safePolygon: true });
      button.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
      tooltip.getBoundingClientRect = () => hoverRect(0, 120, 100, 100);
      getSession(popup.token)!.setPlacement('bottom');

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);

      hoverMouse(button, 'mouseleave', { clientX: 50, clientY: 100 });
      hoverMouse(document.body, 'mousemove', { clientX: 50, clientY: 110 });
      expect(popup.open).toBe(true);

      hoverMouse(document.body, 'mousemove', { clientX: 300, clientY: 50 });
      expect(popup.open).toBe(false);
      expect(popup.changes.at(-1)?.details.reason).toBe('trigger-hover');
    });

    it('port: a hover open with blockPointerEvents blocks pointer events outside the trigger and the floating element until the close', () => {
      const { popup, button, tooltip } = render({ safePolygon: true, blockPointerEvents: true });

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      expect([document.body.style.pointerEvents, button.style.pointerEvents, tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);

      popup.setOpen(false);
      expect([document.body.style.pointerEvents, button.style.pointerEvents, tooltip.style.pointerEvents]).toEqual(['', '', '']);
    });

    // G5 of PR 168 with the lock (MenuRoot.test.tsx's "reopens on hover after an impatient click closes via item press" on
    // WebAssembly): Base UI positions before paint, so its lock never makes the transparent, unpositioned popup at the origin
    // take a resting pointer. The `positioning` module holds the floating element at `opacity: 0` and `pointer-events: none`
    // until its first pass; the lock leaves that hold, makes the element `auto` once it is lifted, and still lifts a `none`
    // that is not the hold (another lock's scope).
    it('port: the lock keeps the positioning module\'s hold on a floating element, and makes it auto once the hold is lifted', async () => {
      const { popup, button, tooltip } = render({ safePolygon: true, blockPointerEvents: true });
      tooltip.style.pointerEvents = 'none';
      tooltip.style.opacity = '0';

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      await Promise.resolve();
      expect([document.body.style.pointerEvents, button.style.pointerEvents, tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'none']);

      tooltip.style.removeProperty('pointer-events');
      tooltip.style.removeProperty('opacity');
      await Promise.resolve();
      expect(tooltip.style.pointerEvents).toBe('auto');

      const other = render({ safePolygon: true, blockPointerEvents: true });
      other.tooltip.style.pointerEvents = 'none';
      hoverMouse(other.button, 'mouseenter');
      expect(other.tooltip.style.pointerEvents).toBe('auto');
    });

    // NavigationMenu's getScope (NavigationMenuTrigger.tsx:511-517) as data (M5 track 2): NAV-PTR-10, NavigationMenuRoot.test.tsx
    // "blocks pointer events on the list while traversing from a top-level trigger to the popup" and "scopes safePolygon
    // pointer events to the document for a custom list element".
    it('port: with the scope selector, the lock scopes to the trigger\'s nearest match, and to the document when there is none', () => {
      const listed = render({ safePolygon: true, blockPointerEvents: true, pointerEventsScopeSelector: 'ul' });
      const list = document.createElement('ul');
      const item = document.createElement('li');
      document.body.append(list);
      list.append(item);
      item.append(listed.button);

      hoverMouse(listed.button, 'mouseenter');

      expect([list.style.pointerEvents, document.body.style.pointerEvents, listed.button.style.pointerEvents]).toEqual(['none', '', 'auto']);
      listed.popup.setOpen(false);
      expect(list.style.pointerEvents).toBe('');

      const unlisted = render({ safePolygon: true, blockPointerEvents: true, pointerEventsScopeSelector: 'ul' });
      hoverMouse(unlisted.button, 'mouseenter');
      expect([document.body.style.pointerEvents, unlisted.button.style.pointerEvents]).toEqual(['none', 'auto']);
    });

    // NavigationMenu's own lock on `mouseenter` (NavigationMenuTrigger.tsx:594-615, 488-501, 651-675; M5 track 2): NAV-PTR-10,
    // NAV-PTR-11 and NAV-PTR-12, NavigationMenuRoot.test.tsx "blocks pointer events on sibling top-level triggers when opened
    // through real hover", "clears top-level safePolygon pointer events on trigger pointerdown", "reapplies top-level
    // safePolygon pointer events after returning from the popup and switching triggers"; NavigationMenuTrigger.test.tsx
    // "releases the pointer-events lock when the pointer sweeps across a trigger without the menu opening".
    it('port: entering a trigger locks pointer events while the floating element exists: at once while closed, after a microtask on a switch; a pointerdown and a closed leave release it', async () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, blockPointerEventsOnEnter: true, pointerEventsScopeSelector: 'ul', move: false, delayOpen: 1000 };
      const list = document.createElement('ul');
      document.body.append(list);
      const first = element('button', 'nav-first');
      const second = element('button', 'nav-second');
      list.append(first, second);
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      const floating = element('div');
      popup.attachFloating(floating, { floating: { hover: {} } });

      hoverMouse(first, 'mouseenter');
      expect([list.style.pointerEvents, first.style.pointerEvents, floating.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);

      hoverMouse(first, 'mouseleave');
      expect(list.style.pointerEvents).toBe('');

      hoverMouse(first, 'mouseenter');
      hoverPointer(first, 'pointerdown', 'mouse');
      expect(list.style.pointerEvents).toBe('');

      // A press-opened popup, so no hover hand-off moves the lock first: the switch's lock waits for the microtask.
      popup.setOpen(true, 'trigger-press', first.id, 'click');
      hoverMouse(second, 'mouseenter');
      expect(second.style.pointerEvents).toBe('');
      await Promise.resolve();
      expect([list.style.pointerEvents, second.style.pointerEvents, floating.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);
    });

    // ADR 04 Amendments 2026-11-04 (2) (NavigationMenu's design point 2, settled by the orchestrator 2026-11-04): with the
    // trigger's own lock configured, the session's lock over inactive triggers on `mousemove` (useHoverReferenceInteraction's
    // isOverInactive path, which Base UI's per-trigger stores never take for NavigationMenu) stays off, so the lock applies
    // once (NAV-PTR-10, NAV-PTR-12).
    it('port: with the trigger\'s own lock, a mousemove over an inactive trigger applies no second lock, and its mouseenter\'s lock moves it', async () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, blockPointerEventsOnEnter: true, pointerEventsScopeSelector: 'ul', move: false, delayOpen: 1000 };
      const list = document.createElement('ul');
      document.body.append(list);
      const first = element('button', 'own-lock-first');
      const second = element('button', 'own-lock-second');
      list.append(first, second);
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      const floating = element('div');
      popup.attachFloating(floating, { floating: { hover: {} } });
      popup.setOpen(true, 'trigger-press', first.id, 'click');

      hoverMouse(second, 'mousemove');
      expect(second.style.pointerEvents).toBe('');

      hoverMouse(second, 'mouseenter');
      await Promise.resolve();
      expect([list.style.pointerEvents, second.style.pointerEvents, floating.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);
    });

    // NAV-PTR-12: the polygon the first trigger's leave started still tracks the pointer when it comes back from the popup to
    // another trigger, and closes itself at the first move after the switch's commit. Base UI's hover state is the Trigger's,
    // so that close releases no lock but the first trigger's own.
    it('port: a move after a hover switch from the popup keeps the new trigger\'s lock when the polygon of the trigger left before closes', async () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, blockPointerEventsOnEnter: true, pointerEventsScopeSelector: 'ul', move: false };
      const list = document.createElement('ul');
      document.body.append(list);
      const first = element('button', 'polygon-first');
      const second = element('button', 'polygon-second');
      list.append(first, second);
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      const floating = element('div');
      popup.attachFloating(floating, { floating: { hover: {} } });
      getSession(popup.token)!.dataRef.current.floatingContext = { placement: 'bottom', elements: { domReference: first, floating } } as never;
      first.getBoundingClientRect = () => hoverRect(0, 0, 60, 20);
      second.getBoundingClientRect = () => hoverRect(70, 0, 60, 20);
      floating.getBoundingClientRect = () => hoverRect(0, 22, 120, 60);

      hoverMouse(first, 'mouseenter', { clientX: 10, clientY: 10 });
      expect(popup.open).toBe(true);
      hoverMouse(first, 'mouseleave', { clientX: 10, clientY: 21, relatedTarget: floating });
      hoverMouse(floating, 'mouseenter', { clientX: 10, clientY: 30, relatedTarget: first });
      hoverMouse(floating, 'mousemove', { clientX: 10, clientY: 30 });
      expect(list.style.pointerEvents).toBe('');

      hoverMouse(floating, 'mouseleave', { clientX: 80, clientY: 10, relatedTarget: second });
      hoverMouse(second, 'mouseenter', { clientX: 80, clientY: 10, relatedTarget: floating });
      await Promise.resolve();
      expect([list.style.pointerEvents, second.style.pointerEvents]).toEqual(['none', 'auto']);
      hoverMouse(second, 'mousemove', { clientX: 85, clientY: 12 });
      hoverMouse(second, 'mousemove', { clientX: 90, clientY: 12 });

      expect([list.style.pointerEvents, second.style.pointerEvents, floating.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);
    });

    // NavigationMenuTrigger.tsx:488-501 (the effect's cleanup; M5 track 2): NAV-EDGE-10, NavigationMenuTrigger.test.tsx
    // "releases the pointer-events lock on the list when the open trigger unmounts".
    it('port: the unmount of the trigger that applied the lock releases it, and another trigger\'s unmount does not', () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, blockPointerEventsOnEnter: true, pointerEventsScopeSelector: 'ul', move: false, delayOpen: 1000 };
      const list = document.createElement('ul');
      document.body.append(list);
      const first = element('button', 'unmount-first');
      const second = element('button', 'unmount-second');
      list.append(first, second);
      const firstHandle = popup.attachTrigger(first, { trigger: { hover } });
      const secondHandle = popup.attachTrigger(second, { trigger: { hover } });
      popup.attachFloating(element('div'), { floating: { hover: {} } });
      hoverMouse(first, 'mouseenter');
      expect(list.style.pointerEvents).toBe('none');

      secondHandle.dispose();
      expect(list.style.pointerEvents).toBe('none');

      firstHandle.dispose();
      expect(list.style.pointerEvents).toBe('');
    });

    // NavigationMenu's getHandleCloseContext (NavigationMenuTrigger.tsx:503-509, 812-845; M5 track 2): NAV-PTR-13,
    // NavigationMenuRoot.test.tsx "keeps an inline submenu open while traversing toward a viewport on the right".
    it('port: with an inline close context, leaving the trigger toward the named element keeps the popup open, placed on the dominant axis between the centers', () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      const viewport = element('div', 'inline-viewport');
      popup.attachTrigger(button, { trigger: { hover: { safePolygon: true, inlineCloseContext: { floatingId: 'inline-viewport' } } } });
      popup.setReference(button);
      button.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
      viewport.getBoundingClientRect = () => hoverRect(150, 0, 100, 100);

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);

      hoverMouse(button, 'mouseleave', { clientX: 100, clientY: 50 });
      hoverMouse(document.body, 'mousemove', { clientX: 120, clientY: 50 });
      expect(popup.open).toBe(true);

      hoverMouse(document.body, 'mousemove', { clientX: 50, clientY: 300 });
      expect(popup.open).toBe(false);
    });

    // G3 of PR 168 (ADR 04 Amendments 2026-11-04, settled by the orchestrator 2026-11-04): only Base UI's useFloating publishes
    // a floating context, so an unpositioned floating handle (NavigationMenu's inline Viewport, `node: false`) whose
    // published context has no placement does not replace the trigger's inline close context.
    it('port: with an unpositioned floating element attached, leaving toward the inline close context\'s element keeps the popup open, and leaving elsewhere closes it', () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      const viewport = element('div', 'inline-viewport-unpositioned');
      popup.attachTrigger(button, { trigger: { hover: { safePolygon: true, inlineCloseContext: { floatingId: 'inline-viewport-unpositioned' } } } });
      popup.attachFloating(viewport, { floating: { node: false, hover: null } });
      popup.setReference(button);
      button.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
      viewport.getBoundingClientRect = () => hoverRect(150, 0, 100, 100);

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);

      hoverMouse(button, 'mouseleave', { clientX: 100, clientY: 50 });
      hoverMouse(document.body, 'mousemove', { clientX: 120, clientY: 50 });
      expect(popup.open).toBe(true);

      hoverMouse(document.body, 'mousemove', { clientX: 50, clientY: 300 });
      expect(popup.open).toBe(false);
    });

    // G6 of PR 168 (settled by the orchestrator 2026-11-05): Base UI's useFloating context carries a placement from the start,
    // so a safe polygon never sees a context without one. On Server the leave can come before the Positioner's first pass
    // published one; that context is no handle-close context, and the leave takes Base UI's plain close.
    it('port: leaving the trigger before the floating element has a placement closes the popup', () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      const floating = element('div', 'floating-unplaced');
      popup.attachTrigger(button, { trigger: { hover: { safePolygon: true } } });
      popup.attachFloating(floating, { floating: { hover: {} } });
      popup.setReference(button);
      button.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
      floating.getBoundingClientRect = () => hoverRect(0, 150, 100, 100);

      hoverMouse(button, 'mouseenter');
      expect(popup.open).toBe(true);
      expect(getSession(popup.token)?.dataRef.current.floatingContext?.placement).toBeUndefined();

      hoverMouse(button, 'mouseleave', { clientX: 300, clientY: 50 });
      hoverMouse(document.body, 'mousemove', { clientX: 320, clientY: 50 });

      expect(popup.open).toBe(false);
    });

    // ADR 04 Amendments 2026-11-04 (design point 3, settled by the orchestrator 2026-11-04): Blazor rewrites an element's whole
    // `style` when its rendered value changes, so the lock re-asserts its value after the write while it holds.
    it('port: a style rewrite while the lock holds keeps the lock\'s pointer-events at the next microtask, and one after the release stays as written', async () => {
      const { popup, button, tooltip } = render({ safePolygon: true, blockPointerEvents: true });
      hoverMouse(button, 'mouseenter');

      button.setAttribute('style', 'color: red');
      document.body.setAttribute('style', 'margin: 0px');
      await Promise.resolve();

      expect([document.body.style.pointerEvents, button.style.pointerEvents, tooltip.style.pointerEvents, button.style.color]).toEqual(['none', 'auto', 'auto', 'red']);

      popup.setOpen(false);
      button.setAttribute('style', 'color: blue');
      await Promise.resolve();
      expect([button.style.pointerEvents, button.style.color]).toEqual(['', 'blue']);
      document.body.removeAttribute('style');
    });

    it('port: a trigger that attaches after the hover open was relayed gets the blockPointerEvents mutation once it is the anchor', () => {
      const popup = harness();
      popup.attachSession();
      const tooltip = element('div');
      popup.attachFloating(tooltip, { floating: { hover: {} } });
      // A detached trigger whose open C# committed before its handle attached (on Server, a round trip earlier).
      popup.setOpen(true, 'trigger-hover', 'late', 'mouseenter');
      expect(document.body.style.pointerEvents).toBe('');

      const button = element('button', 'late');
      popup.attachTrigger(button, { trigger: { hover: { safePolygon: true, blockPointerEvents: true } } });

      expect([document.body.style.pointerEvents, button.style.pointerEvents, tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);
    });

    it("port: a newer owner of the scope element takes the mutation over, and the older owner's clear leaves it intact", () => {
      const first = render({ safePolygon: true, blockPointerEvents: true });
      const second = render({ safePolygon: true, blockPointerEvents: true });

      hoverMouse(first.button, 'mouseenter');
      hoverMouse(second.button, 'mouseenter');
      expect([first.button.style.pointerEvents, first.tooltip.style.pointerEvents]).toEqual(['', '']);
      expect([document.body.style.pointerEvents, second.button.style.pointerEvents, second.tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);

      first.popup.setOpen(false);
      expect([document.body.style.pointerEvents, second.button.style.pointerEvents, second.tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);

      second.popup.setOpen(false);
      expect(document.body.style.pointerEvents).toBe('');
    });

    it('port: a mousemove over an inactive trigger of an open popup with blockPointerEvents moves the mutation to that trigger', () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, move: false };
      const first = element('button');
      const second = element('button');
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      const tooltip = element('div');
      popup.attachFloating(tooltip, { floating: { hover: {} } });

      // Not a hover open, so the floating element applies no mutation of its own.
      popup.setOpen(true, 'none', first.id);
      expect(document.body.style.pointerEvents).toBe('');

      hoverMouse(second, 'mousemove');
      expect([document.body.style.pointerEvents, second.style.pointerEvents, tooltip.style.pointerEvents, first.style.pointerEvents]).toEqual([
        'none',
        'auto',
        'auto',
        '',
      ]);
    });

    // G1 of PR 168 (settled by the orchestrator 2026-11-04): Base UI keeps a hover state per trigger, so the floating
    // element's effect cleanup clears only the lock its own run applied (useHoverFloatingInteraction.ts:111-154). A switch
    // whose commit carries no hover open event (NavigationMenu clears it, NAV-PTR-07) keeps the new trigger's lock.
    it('port: a hover switch keeps the lock the new trigger applied when the switch commit re-runs the floating effects', () => {
      const popup = harness();
      popup.attachSession();
      const hover: HoverTestOptions = { safePolygon: true, blockPointerEvents: true, move: false };
      const first = element('button');
      const second = element('button');
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      const tooltip = element('div');
      popup.attachFloating(tooltip, { floating: { hover: {} } });
      popup.setOpen(true, 'trigger-hover', first.id, 'mouseenter');
      expect([document.body.style.pointerEvents, first.style.pointerEvents]).toEqual(['none', 'auto']);

      hoverMouse(second, 'mousemove');
      clearSessionOpenEvent(popup.token);
      popup.setOpen(true, 'trigger-hover', second.id);

      expect([document.body.style.pointerEvents, second.style.pointerEvents, tooltip.style.pointerEvents]).toEqual(['none', 'auto', 'auto']);
    });

    it('port: a hand-off makes the new trigger the session reference at once, and a canceled one reverts when its request settles', async () => {
      // ADR 04 Amendments 2026-10-28 (design point 13.4 (1) of M4 track 6): ADR 01's hand-off row, where the module
      // re-anchors at once and C#'s active trigger follows. `commit: false` plays a commit that never comes (a cancel).
      const popup = harness({ open: true, commit: false });
      popup.attachSession();
      const hover: HoverTestOptions = { move: false };
      const first = element('button');
      const second = element('button');
      popup.attachTrigger(first, { trigger: { hover } });
      popup.attachTrigger(second, { trigger: { hover } });
      popup.setReference(first);
      const session = getSession(popup.token)!;
      const references: (Element | null)[] = [];
      session.subscribePositionReference(() => references.push(session.domReferenceElement));

      hoverMouse(second, 'mouseenter');

      expect(popup.requests.at(-1)?.payload).toMatchObject({ open: true, reason: 'trigger-hover', triggerId: second.id });
      expect(session.domReferenceElement).toBe(second);
      expect(references).toEqual([second]);

      await Promise.resolve();
      await Promise.resolve();

      expect(session.domReferenceElement).toBe(first);
      expect(references).toEqual([second, first]);
    });

    it('port: a pointerdown on an interactive element with aria-haspopup inside the floating element makes the open click-like, so leaving the trigger keeps it open', () => {
      const { popup, button, tooltip } = render();
      const menuTrigger = document.createElement('button');
      menuTrigger.setAttribute('aria-haspopup', 'menu');
      const text = document.createElement('p');
      tooltip.append(menuTrigger, text);

      hoverMouse(button, 'mouseenter');
      hoverPointer(menuTrigger, 'pointerdown', 'mouse');
      hoverMouse(button, 'mouseleave');
      expect(popup.open).toBe(true);

      hoverPointer(text, 'pointerdown', 'mouse');
      hoverMouse(button, 'mouseleave');
      expect(popup.open).toBe(false);
    });

    it('port: with nestedTooltipTriggers, a mouseover on a nested tooltip trigger cancels the pending open and vetoes hover opens until the pointer is back on the outer trigger', async () => {
      const { popup, outer, label, nested } = nestedTriggers({ restMs: 100 });

      hoverPointer(outer, 'pointerenter', 'mouse');
      hoverMouse(outer, 'mouseenter');
      hoverMouse(label, 'mousemove', { movementX: 10 });
      await vi.advanceTimersByTimeAsync(50);
      hoverMouse(nested, 'mouseover');
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);

      hoverMouse(nested, 'mousemove', { movementX: 10 });
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);

      hoverMouse(label, 'mouseover');
      await vi.advanceTimersByTimeAsync(99);
      expect(popup.open).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(popup.open).toBe(true);
      expect(popup.changes[0]?.details.triggerId).toBe(outer.id);
    });

    it('port: a mouseover on a nested tooltip trigger closes a popup last opened by hover, and leaves one opened otherwise', () => {
      const { popup, outer, label, nested } = nestedTriggers({});

      hoverMouse(outer, 'mouseenter');
      expect(popup.open).toBe(true);
      hoverMouse(nested, 'mouseover');
      expect(popup.open).toBe(false);
      expect(popup.changes.at(-1)?.details.reason).toBe('trigger-hover');

      // Back on the outer trigger with no open delay, it reopens at once.
      hoverMouse(label, 'mouseover');
      expect(popup.open).toBe(true);

      popup.setOpen(false);
      popup.setOpen(true, 'trigger-focus', outer.id);
      hoverMouse(nested, 'mouseover');
      expect(popup.open).toBe(true);
    });

    // TIP-PTR-19, TIP-PTR-20 (TooltipTrigger.tsx:186-200; audit 2026-12-01, popover-tooltip F3): the local reopen is
    // scheduled only while the tooltip is not open, and it is a no-op when the tooltip was opened by other means before it
    // fires, so the consumer hears no second open. No move is made, so only the local reopen could open.
    it('port: the local reopen is not scheduled for an open tooltip, and one opened from outside before it fires stays unannounced', { tags: ['coverage'] }, async () => {
      const { popup, outer, label, nested } = nestedTriggers({ restMs: 100 });
      hoverPointer(outer, 'pointerenter', 'mouse');
      hoverMouse(outer, 'mouseenter');

      // Scheduled, then the tooltip opens from outside (a controlled `open`) before the reopen is due.
      hoverMouse(nested, 'mouseover');
      hoverMouse(label, 'mouseover');
      popup.setOpen(true, 'none', outer.id);
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.requests).toEqual([]);

      // Not scheduled while open: closed from outside after the move back, nothing reopens it.
      hoverMouse(nested, 'mouseover');
      hoverMouse(label, 'mouseover');
      popup.setOpen(false, 'none');
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.requests).toEqual([]);
      expect(popup.open).toBe(false);
    });

    it('port: a mouseleave of the outer trigger cancels the scheduled reopen and clears the nested state', async () => {
      const { popup, outer, label, nested } = nestedTriggers({ restMs: 100 });

      hoverMouse(outer, 'mouseenter');
      hoverMouse(nested, 'mouseover');
      hoverMouse(label, 'mouseover');
      hoverMouse(outer, 'mouseleave');
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);

      // Leaving straight from the nested trigger lifts the veto: the next rest on the outer trigger opens it.
      hoverMouse(outer, 'mouseenter');
      hoverMouse(nested, 'mouseover');
      hoverMouse(outer, 'mouseleave');
      hoverMouse(outer, 'mouseenter');
      hoverMouse(label, 'mousemove', { movementX: 10 });
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(true);
    });

    it("port: with cancelPendingOpenOnPress, a pointerdown or click on a closed popup's trigger emits a trigger-press openchange on the bus alone, which cancels the pending hover open", async () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      popup.attachTrigger(button, { trigger: { cancelPendingOpenOnPress: true, hover: { delayOpen: 100 } } });
      popup.setReference(button);
      popup.attachFloating(element('div'), { floating: { hover: {} } });
      const seen: SessionOpenChangeDetails[] = [];
      getSession(popup.token)!.events.on('openchange', (details: SessionOpenChangeDetails) => seen.push(details));

      hoverMouse(button, 'mouseenter');
      const down = hoverPointer(button, 'pointerdown', 'mouse');
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);
      expect(seen).toEqual([{ open: false, reason: 'trigger-press', nativeEvent: down, nested: false, triggerElement: undefined }]);

      hoverMouse(button, 'mouseenter');
      const click = hoverMouse(button, 'click');
      await vi.advanceTimersByTimeAsync(100);
      expect(popup.open).toBe(false);
      expect(seen.at(-1)?.nativeEvent).toBe(click);
      expect(popup.requests).toEqual([]);

      // While open, a press emits nothing.
      popup.setOpen(true, 'trigger-hover', button.id);
      hoverPointer(button, 'pointerdown', 'mouse');
      expect(seen.map((details) => details.reason)).toEqual(['trigger-press', 'trigger-press', 'trigger-hover']);
    });

    it('port: a trigger of a delay group without a live provider opens after its own delays and requests no instant phase', async () => {
      const { popup, button } = render({ delayOpen: 100, delayClose: 50, delayGroupToken: 'no-provider' });

      hoverMouse(button, 'mouseenter');
      await vi.advanceTimersByTimeAsync(99);
      expect(popup.open).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(popup.open).toBe(true);
      expect(popup.requests[0]?.payload).not.toHaveProperty('instant');

      hoverMouse(button, 'mouseleave');
      await vi.advanceTimersByTimeAsync(49);
      expect(popup.open).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(popup.open).toBe(false);
    });

    // TooltipRoot.test.tsx:2405 (TIP-PTR-21; audit 2026-12-01, popover-tooltip F4). Base UI's `fireEvent.mouseEnter` also
    // fires a `mouseover`, which reaches the outer trigger from itself, not a nested one.
    it('falls back to the event target when the composed path is empty', { tags: ['coverage'] }, async () => {
      const { popup, outer, nested } = nestedTriggers({ restMs: 100 });

      // Start the outer open delay so only nested trigger detection keeps it closed.
      hoverPointer(outer, 'pointerdown', 'mouse');
      hoverPointer(outer, 'pointerenter', 'mouse');
      hoverMouse(outer, 'mouseenter');
      hoverMouse(outer, 'mouseover');
      hoverMouse(outer, 'mousemove');

      // `composedPath()` is empty once an event has finished dispatching.
      const mouseOverEvent = new MouseEvent('mouseover', { bubbles: true, composed: true });
      Object.defineProperty(mouseOverEvent, 'composedPath', { value: () => [] });
      nested.dispatchEvent(mouseOverEvent);

      await vi.advanceTimersByTimeAsync(100);

      expect(popup.open).toBe(false);
      expect(popup.requests).toEqual([]);
    });

    // Tooltip's nested triggers: an outer trigger (with the marker C# renders) holding a label and a nested trigger.
    function nestedTriggers(hover: HoverTestOptions) {
      const popup = harness();
      popup.attachSession();
      const outer = element('div');
      outer.setAttribute('data-base-ui-tooltip-trigger', '');
      const label = document.createElement('span');
      const nested = document.createElement('span');
      nested.setAttribute('data-base-ui-tooltip-trigger', '');
      outer.append(label, nested);
      popup.attachTrigger(outer, { trigger: { hover: { mouseOnly: true, move: false, nestedTooltipTriggers: true, ...hover } } });
      popup.setReference(outer);
      popup.attachFloating(element('div'), { floating: { hover: {} } });
      return { popup, outer, label, nested };
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The effective open state (ADR 04 Amendments 2026-12-01; audit 2026-12-01, popover-tooltip F1, F2 and composite F1). On
// Server a trigger's request reaches C# a round trip before the relay of its commit. Base UI's store holds a change from
// its `setOpen`, so the next input already meets it. Each title holds the request uncommitted (`held.commit`), makes the
// input inside that window, and checks the requests against Base UI's synchronous sequence.
// ---------------------------------------------------------------------------------------------------------------

describe('port: a trigger request in flight (Server)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const summary = (popup: PopupHarness) => popup.requests.map((request) => [request.method, request.payload.open, request.payload.reason]);

  // Tooltip's trigger (TooltipTrigger.tsx:146-164, 247-258): rest-only hover, nested triggers and the press cancel. A
  // closed tooltip has no active trigger, and its root mounts no dismissal (TooltipRoot.tsx:137).
  function tooltip(options: { commit: boolean; onOpenChange?: (open: boolean, details: HarnessChangeDetails) => void }) {
    const popup = harness(options);
    popup.attachSession();
    const outer = element('div');
    outer.setAttribute('data-base-ui-tooltip-trigger', '');
    const label = document.createElement('span');
    const nested = document.createElement('span');
    nested.setAttribute('data-base-ui-tooltip-trigger', '');
    outer.append(label, nested);
    popup.attachTrigger(outer, {
      trigger: { cancelPendingOpenOnPress: true, hover: { mouseOnly: true, move: false, restMs: 100, nestedTooltipTriggers: true } },
    });
    popup.attachFloating(element('div'), { floating: { hover: {} } });
    return { popup, outer, label, nested };
  }

  // The rest timer fires and the trigger requests the open.
  async function restUntilRequested(outer: HTMLElement, label: HTMLElement): Promise<void> {
    hoverPointer(outer, 'pointerenter', 'mouse');
    hoverMouse(outer, 'mouseenter');
    hoverMouse(label, 'mousemove', { movementX: 10 });
    await vi.advanceTimersByTimeAsync(100);
  }

  // TIP-PTR-10, TIP-PTR-11: Base UI's tooltip is open from the rest timer's `setOpen`, so the press closes it through the
  // root's reference press (useDismiss.ts:187-199) with `trigger-press`; no pending open is left to cancel.
  it('port: a press on the trigger while its hover open awaits the commit closes the tooltip with trigger-press', async () => {
    const held = { commit: false };
    const { popup, outer, label } = tooltip(held);
    await restUntilRequested(outer, label);
    expect(summary(popup)).toEqual([['OnRequest', true, 'trigger-hover']]);

    const down = hoverPointer(outer, 'pointerdown', 'mouse');
    hoverMouse(outer, 'click');

    expect(summary(popup)).toEqual([
      ['OnRequest', true, 'trigger-hover'],
      ['OnRequest', false, 'trigger-press'],
    ]);
    expect((popup.requests[1]?.payload.event as { type: string }).type).toBe(down.type);

    // C# runs them in order: the open commits, then the close.
    held.commit = true;
    popup.setOpen(true, 'trigger-hover', outer.id, 'mousemove');
    popup.setOpen(false, 'trigger-press', null, 'pointerdown');
    expect(popup.open).toBe(false);
  });

  // FLT-FOC-04 (useFocus.ts:185-233): Base UI's anchor is the trigger from the focus's `setOpen`, so a blur whose 0 ms end
  // finds the focus back on the trigger keeps the popup open.
  it('port: a focus that leaves the trigger and is back before the blur ends, while its open awaits the commit, requests no close', async () => {
    const held = { commit: false };
    const popup = harness(held);
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {} } });
    const other = element('button');

    button.focus();
    other.focus();
    button.focus();
    await vi.advanceTimersByTimeAsync(10);

    expect(document.activeElement).toBe(button);
    expect(summary(popup).filter(([, open]) => open === false)).toEqual([]);

    // Control: a focus that stays away closes it.
    other.focus();
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(popup).filter(([, open]) => open === false)).toEqual([['OnRequest', false, 'trigger-focus']]);
  });

  // FLT-PTR-16 (useHoverReferenceInteraction.ts:454-456): after Base UI's open a move over the open trigger returns early.
  it('port: a move over the trigger while its hover open awaits the commit requests no second open', async () => {
    const held = { commit: false };
    const { popup, outer, label } = tooltip(held);
    await restUntilRequested(outer, label);

    hoverMouse(label, 'mousemove', { movementX: 10 });
    held.commit = true;
    popup.setOpen(true, 'trigger-hover', outer.id, 'mousemove');
    await vi.advanceTimersByTimeAsync(100);

    expect(summary(popup)).toEqual([['OnRequest', true, 'trigger-hover']]);
  });

  // MBR-PTR-02, MNU-STA-05 (MenuTrigger.tsx:197-213): a bar trigger presses on `click` while it is the trigger of its open
  // menu and on `mousedown` otherwise, and C#'s option says which a round trip after the change. A tap sends its
  // compatibility `mousemove`, which focuses the trigger of an open bar, its `mousedown` and its `click` in one task.
  function barTrigger(options: { commit: boolean }, event: 'click' | 'mousedown', open = false) {
    const popup = harness(options);
    popup.attachSession();
    const trigger = element('button');
    popup.attachTrigger(trigger, { trigger: { focus: {}, click: { event, mouseDownAction: 'open', stickIfOpen: false } } });
    if (open) {
      popup.setReference(trigger);
      popup.setOpen(true, 'trigger-press', trigger.id, 'mousedown');
    }
    const tap = async () => {
      hoverPointer(trigger, 'pointerdown', 'touch');
      hoverMouse(trigger, 'mousedown');
      hoverMouse(trigger, 'click');
      await vi.advanceTimersByTimeAsync(50);
    };
    return { popup, trigger, tap };
  }

  it("port: a tap on a bar trigger while its menu's focus open awaits the commit asks for the close with the click, not the mousedown", async () => {
    const { popup, trigger, tap } = barTrigger({ commit: false }, 'mousedown');
    trigger.focus();
    expect(summary(popup)).toEqual([['OnRequest', true, 'trigger-focus']]);

    await tap();

    expect(summary(popup)).toEqual([
      ['OnRequest', true, 'trigger-focus'],
      ['OnPress', false, 'trigger-press'],
    ]);
    expect((popup.requests[1]?.payload.event as { type: string }).type).toBe('click');
  });

  it('port: a tap on a bar trigger while the close of its menu awaits the commit opens it again', async () => {
    const held = { commit: true };
    const { popup, trigger, tap } = barTrigger(held, 'click', true);
    held.commit = false;
    hoverMouse(trigger, 'click');
    expect(summary(popup)).toEqual([['OnPress', false, 'trigger-press']]);

    await tap();

    expect(summary(popup)).toEqual([
      ['OnPress', false, 'trigger-press'],
      ['OnPress', true, 'trigger-press'],
    ]);
  });

  // MBR-PTR-01 (MenuTrigger.tsx:209-213): the mousedown that moves a shared menu to a second bar trigger is an opening one for
  // that trigger, so the click after it is ignored.
  for (const commit of [true, false]) {
    it(`port: a press on a second bar trigger of the open menu moves the menu there and its click keeps it open, commit ${commit ? 'at once' : 'awaited'}`, { tags: ['coverage'] }, async () => {
      const held = { commit: true };
      const { popup } = barTrigger(held, 'click', true);
      const second = element('button');
      popup.attachTrigger(second, { trigger: { focus: {}, click: { event: 'mousedown', mouseDownAction: 'open', stickIfOpen: false } } });
      held.commit = commit;

      hoverPointer(second, 'pointerdown', 'mouse');
      hoverMouse(second, 'mousedown');
      await vi.advanceTimersByTimeAsync(50);
      hoverMouse(second, 'click');
      await vi.advanceTimersByTimeAsync(50);

      expect(summary(popup)).toEqual([['OnPress', true, 'trigger-press']]);
      expect(popup.requests[0]?.payload.triggerId).toBe(second.id);

      // The suppression is one click's: the next press on the trigger closes its menu.
      held.commit = true;
      popup.setReference(second);
      popup.setOpen(true, 'trigger-press', second.id, 'mousedown');
      hoverPointer(second, 'pointerdown', 'mouse');
      hoverMouse(second, 'mousedown');
      hoverMouse(second, 'click');
      await vi.advanceTimersByTimeAsync(50);
      expect(summary(popup).at(-1)).toEqual(['OnPress', false, 'trigger-press']);
    });
  }

  // TIP-PTR-18 (TooltipTrigger.tsx:177-184): the tooltip is open by hover, so a nested trigger closes it.
  it('port: a nested trigger entered while the hover open awaits the commit closes the tooltip with trigger-hover', async () => {
    const held = { commit: false };
    const { popup, outer, label, nested } = tooltip(held);
    await restUntilRequested(outer, label);

    hoverMouse(nested, 'mouseover');

    expect(summary(popup)).toEqual([
      ['OnRequest', true, 'trigger-hover'],
      ['OnRequest', false, 'trigger-hover'],
    ]);
  });

  // The in-flight state ends with C#'s answer: a hover open the consumer cancels leaves the tooltip closed, so the next rest
  // requests it again, as Base UI's canceled `setOpen` leaves its store closed.
  it('port: a hover open C# declines leaves the tooltip closed for the next rest, which requests it again', { tags: ['coverage'] }, async () => {
    const { popup, outer, label } = tooltip({ commit: true, onOpenChange: (open, details) => (open ? details.cancel() : undefined) });
    await restUntilRequested(outer, label);
    expect(popup.open).toBe(false);

    hoverMouse(label, 'mousemove', { movementX: 10 });
    await vi.advanceTimersByTimeAsync(100);

    expect(summary(popup)).toEqual([
      ['OnRequest', true, 'trigger-hover'],
      ['OnRequest', true, 'trigger-hover'],
    ]);
  });

  // FLT-ALG-16 (useClick.ts:94-122, 187-210): Base UI's second press reads the open state its first press set.
  it('port: a second press before the first press commits toggles the popup back, both ways', () => {
    const press = (target: Element) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    const presses = (popup: PopupHarness) => popup.requests.filter((request) => request.method === 'OnPress').map((request) => request.payload.open);

    const closed = { commit: false };
    const opening = harness(closed);
    opening.attachSession();
    const first = element('button');
    opening.attachTrigger(first, { trigger: { click: {} } });
    press(first);
    press(first);
    expect(presses(opening)).toEqual([true, false]);

    const open = { commit: true };
    const closing = harness(open);
    closing.attachSession();
    const second = element('button');
    closing.attachTrigger(second, { trigger: { click: {} } });
    press(second);
    expect(closing.open).toBe(true);
    open.commit = false;
    press(second);
    press(second);
    expect(presses(closing)).toEqual([true, false, true]);
  });

  // The review of 2026-12-01: a request C# runs without a relay and without a cancel (a NavigationMenu value it already
  // holds, a controlled root whose page ignores the value) must not stay in flight: C# answers every request it ran.
  const press = (target: Element) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  const presses = (popup: PopupHarness) => popup.requests.filter((request) => request.method === 'OnPress').map((request) => request.payload.open);

  it('port: a press C# runs and commits nothing, with no cancel, ends at its answer, so the next press reads the committed state', { tags: ['coverage'] }, () => {
    const popup = harness({ ignore: true });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });

    press(button);
    expect(popup.open).toBe(false);
    press(button);

    expect(presses(popup)).toEqual([true, true]);
  });

  // The owner's list of 2026-12-24, 1 e (ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger"): Enter, Escape
  // and a press on the trigger. The press read the popup as open while the Escape's close was on its way, and closed it once more.
  it.each([
    ['pressed on the open popup', true],
    ['pressed while its open was on its way', false],
  ])('port: a press on the trigger behind an Escape C# has not answered opens the popup again, and the next one closes it: an Escape %s', (_, committed) => {
    const options = { commit: committed };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    press(button);
    options.commit = false;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    if (!committed) {
      // C# commits the open, with the close still to run.
      options.commit = true;
      popup.setOpen(true, 'trigger-press', button.id, 'click');
      options.commit = false;
    }
    press(button);
    press(button);

    expect([summary(popup).filter(([method]) => method === 'OnRequest'), presses(popup)]).toEqual([[['OnRequest', false, 'escape-key']], [true, true, false]]);
  });

  // The second independent review of 2026-12-23: `l`, Escape, a press on a Combobox's Trigger, ArrowDown, Enter. The close's relay
  // ended the count of the press asked for after it, so the arrow and the Enter met a closed list and the form submitted.
  it('port: a press whose open C# has still to run stays the opening one when the close asked for before it commits', () => {
    const options = { commit: true, channelAnswers: true };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    const session = getSession(popup.token)!;
    popup.setOpen(true, 'input-change');
    options.commit = false;
    press(button);
    options.commit = true;
    const whileOpen = openingTriggerOf(session);
    popup.setOpen(false, 'escape-key');
    const behindClose = openingTriggerOf(session);
    popup.setOpen(true, 'trigger-press');

    expect([presses(popup).at(-1), whileOpen, behindClose, openingTriggerOf(session)]).toEqual([true, null, button, null]);
  });

  // The same with the dismissal's own close (2026-12-24): C# moves its answered counter for that close, which the page took for a
  // refusal of the press behind it. The arrow and the Enter behind the press then met a closed list, and an Escape closed nothing.
  it('port: C#\'s answer to an Escape leaves the press made behind it the opening one', async () => {
    const options = { commit: true, channelAnswers: true, deferred: true };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    const session = getSession(popup.token)!;
    popup.setOpen(true, 'trigger-press', button.id);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    options.commit = false;
    press(button);
    options.commit = true;
    popup.runRequests();
    await Promise.resolve();

    expect([popup.open, presses(popup).at(-1), openingTriggerOf(session)]).toEqual([false, true, button]);
  });

  // ADR 04 Amendments 2026-12-25, "a Tab in a popup that is about to close": the look for keys behind the press ended the hold in the next
  // frame, as the popup had not come yet. The Tab then met the guard beside the trigger, which leads into the popup, and the focus came back
  // to the trigger with the close.
  it.each([
    ['Shift+Tab waits', { key: 'Tab', shiftKey: true }, false, true],
    ['a Tab that would meet the guard beside the trigger waits', { key: 'Tab' }, true, true],
    ['a Tab that meets no guard goes on at once', { key: 'Tab' }, false, false],
  ])('port: on Server, behind an Escape that takes the press on the trigger back, %s', async (_, key, guarded, waits) => {
    const popup = harness({ commit: false, deferred: true });
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    button.setAttribute('data-base-ui-click-trigger', '');
    popup.attachTrigger(button, { trigger: { click: {} } });
    if (guarded) {
      element('span').setAttribute('data-base-ui-focus-guard', '');
    }
    button.focus();
    press(button);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(50);
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...key });
    button.dispatchEvent(event);

    expect([popup.requests.map(({ method }) => method), event.defaultPrevented]).toEqual([['OnPress', 'OnRequest'], waits]);
  });

  // ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger": Enter chooses, Enter opens the list again, Escape,
  // a press on the trigger, ArrowDown, Enter. The page still gets an update of the choice's close, which says nothing about the Escape's.
  it.each([
    ['with its close', false],
    ['ahead of its close', true],
  ])('port: an update of the closed popup from before the open leaves the press behind an Escape the opening one, also once C# answers that Escape %s', (_, ahead) => {
    const options = { commit: false, channelAnswers: true };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    const session = getSession(popup.token)!;
    press(button);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    press(button);
    popup.updateSession({ session: { ran: 1 } });
    const behindEach = [openingTriggerOf(session)];
    options.commit = true;
    if (ahead) {
      popup.updateSession({ session: { ran: 1, answered: 1 } });
      behindEach.push(openingTriggerOf(session));
    }
    popup.coalesce(() => {
      popup.setOpen(false, 'escape-key');
      popup.updateSession({ session: { ran: 1, answered: 1 } });
    });

    behindEach.push(openingTriggerOf(session));

    expect([presses(popup), behindEach]).toEqual([[true, true], behindEach.map(() => button)]);
  });

  // Enter, a press on the page, a press on the trigger of a Select, ArrowDown, Enter: the trigger's focus closes an aligned list (SEL-FOC-07) in
  // C#, ahead of the close the first press asked for.
  it('port: a close C# makes itself is not the one asked for before a press, whose answer leaves that press the opening one', () => {
    const options = { commit: true, channelAnswers: true };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    const session = getSession(popup.token)!;
    popup.setOpen(true, 'trigger-press', button.id);
    options.commit = false;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    press(button);
    options.commit = true;
    popup.setOpen(false, 'none');
    const behindOwn = openingTriggerOf(session);
    popup.coalesce(() => {
      popup.setOpen(false, 'escape-key');
      popup.updateSession({ session: { answered: 1 } });
    });

    expect([presses(popup).at(-1), behindOwn, openingTriggerOf(session)]).toEqual([true, button, button]);
  });

  // ADR 04 Amendments 2026-12-29, "the keys behind a second press on the trigger": the first press closes the popup, the second one opens it.
  function pressedTwice(): { popup: PopupHarness; session: NonNullable<ReturnType<typeof getSession>>; button: HTMLElement; closes: () => void } {
    const options = { commit: true, channelAnswers: true };
    const popup = harness(options);
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    popup.setOpen(true, 'trigger-press', button.id);
    options.commit = false;
    press(button);
    press(button);
    expect(presses(popup)).toEqual([false, true]);
    options.commit = true;
    const [first] = popup.requests.filter(({ method }) => method === 'OnPress');
    const closes = (): void => popup.coalesce(() => {
      popup.setOpen(false, 'trigger-press');
      popup.updateSession({ session: { ran: first!.payload.request as number } });
    });
    return { popup, session: getSession(popup.token)!, button, closes };
  }

  it('port: on Server the second of two presses on the trigger is the opening one, before and behind the close of the first', () => {
    const { session, button, closes } = pressedTwice();
    const before = openingTriggerOf(session);
    closes();
    expect([before, openingTriggerOf(session)]).toEqual([button, button]);
  });

  it('port: on Server the close of the first of two presses does not answer a close asked for behind the second', () => {
    const { session, closes } = pressedTwice();
    expect(claimSessionClose(session)).not.toBeNull();
    closes();
    expect(isSessionCloseInFlight(session)).toBe(true);
  });

  it('port: an Escape behind a press that opens the popup again is sent while the close before that press awaits C#', () => {
    const popup = harness({ commit: false });
    popup.attachSession({ session: { dismiss: {} } });
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    press(button);
    escape();
    // A second one closes nothing more.
    escape();
    press(button);
    escape();
    escape();

    expect(popup.requests.map(({ method, payload }) => [method, payload.open])).toEqual([
      ['OnPress', true],
      ['OnRequest', false],
      ['OnPress', true],
      ['OnRequest', false],
    ]);
  });

  // ADR 04 Amendments 2026-12-24, "what comes behind a close of a Combobox": the input holds the press, which then toggles the popup it
  // finds, and not the one the page showed as it was made.
  it.each([
    ['opens the popup that has closed since', true, false, true],
    ['closes the popup that has opened since', false, true, false],
  ])('port: a press on the trigger that waited at the input %s', (_, before, after, asks) => {
    const options = { commit: true };
    const popup = harness(options);
    popup.attachSession();
    const input = element('input');
    popup.attachTrigger(input);
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    if (before) {
      popup.setOpen(true, 'trigger-press', button.id);
    }
    const waiting: (() => void)[] = [];
    const stop = setPressGate(input, (press) => waiting.push(press) === 1);
    press(button);
    const early = presses(popup);
    if (after) {
      popup.setOpen(true, 'trigger-press', button.id, 'click');
    } else {
      popup.setOpen(false, 'focus-out');
    }
    waiting[0]!();
    const late = presses(popup);
    stop();
    press(button);

    expect([early, late, presses(popup).length]).toEqual([[], [asks], 2]);
  });

  it('port: a popup is about to close for the focus that left its input, also once it is back, until its focus manager takes the note', () => {
    const popup = harness();
    popup.attachSession();
    const input = element('input');
    popup.attachTrigger(input);
    const closes: boolean[] = [awaitsCloseAt(input)];
    noteReferenceFocusOut(input, new FocusEvent('focusout', { relatedTarget: element('button') }), { awaitsOpen: true, stands: true });
    closes.push(awaitsCloseAt(input));
    input.focus();
    closes.push(awaitsCloseAt(input));
    const note = takeReferenceFocusOut(input);
    closes.push(awaitsCloseAt(input));

    expect([closes, note?.returned]).toEqual([[false, true, true, false], true]);
  });

  // `l` ArrowDown Enter `x` Tab in an Autocomplete, 2026-12-23: the letter that waited for the Enter opens the popup once the focus has
  // left, and a late word of the close before it dropped the note that closes it, so the list stayed open.
  it('port: the note of a focus that left an input outlasts an earlier popup, while the open its text asked for is on its way', () => {
    const popup = harness();
    popup.attachSession();
    const input = element('input');
    popup.attachTrigger(input);
    // The focus manager of the popup that has just closed.
    manageReferenceFocusOut(input, 1);
    const noted = (awaitsOpen: boolean) => {
      noteReferenceFocusOut(input, new FocusEvent('focusout', { relatedTarget: element('button') }), { awaitsOpen });
      popup.updateSession({});
    };

    noted(false);
    const managed = takeReferenceFocusOut(input);
    noted(true);
    const awaited = takeReferenceFocusOut(input);
    noted(true);
    dropAwaitedFocusOut(input);
    const declined = takeReferenceFocusOut(input);
    manageReferenceFocusOut(input, -1);
    noted(false);

    expect([managed, awaited?.event.type, declined, takeReferenceFocusOut(input)]).toEqual([undefined, 'focusout', undefined, undefined]);
  });

  // The release-readiness work of 2026-12-17: a request that was lost with the connection gets no answer. Once C# answers a
  // question sent after it, the page goes by the committed state again, as after a canceled request. Until then the request may
  // still arrive: a server seconds behind opens the popup late, and the page must treat it as opening all the while.
  describe('a request lost with the connection, and one a slow server has not taken yet', () => {
    const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const pressed = () => {
      const popup = harness({ channelAnswers: true });
      popup.attachSession({ session: { dismiss: {} } });
      const button = element('button');
      popup.attachTrigger(button, { trigger: { click: {} } });
      const session = getSession(popup.token)!;
      const declined = vi.fn();
      session.events.on(OPEN_DECLINED_EVENT, declined);
      return { popup, button, session, declined };
    };

    it('port: a lost press counts as declined once C# answers a later question, so the next press opens the popup', async () => {
      const { popup, button, session, declined } = pressed();
      popup.line.set('down');
      press(button);
      await vi.advanceTimersByTimeAsync(14_000);
      expect([declined.mock.calls.length, openingTriggerOf(session)]).toEqual([0, button]);

      popup.line.set('up');
      await vi.advanceTimersByTimeAsync(5_000);
      expect([declined.mock.calls.length, openingTriggerOf(session), session.dataRef.current.openEvent]).toEqual([1, null, undefined]);

      press(button);
      expect([presses(popup), popup.open]).toEqual([[true, true], true]);
    });

    it('port: two lost presses on the trigger of an open popup leave no close ahead of the next open', async () => {
      const { popup, button, session } = pressed();
      popup.setOpen(true, 'trigger-press', button.id);
      popup.line.set('down');
      press(button);
      press(button);
      await vi.advanceTimersByTimeAsync(14_000);
      popup.line.set('up');
      await vi.advanceTimersByTimeAsync(5_000);

      // A Tab out of the popup, whose close another module claims, and a press that opens it again.
      claimSessionClose(session, 'focus-out');
      popup.setOpen(false, 'focus-out');
      press(button);

      expect([popup.open, isSessionCloseInFlight(session)]).toEqual([true, false]);
    });

    it('port: a press a slow server takes half a minute later is no lost one: an Escape meanwhile closes the popup it opens', async () => {
      const { popup, button, session, declined } = pressed();
      popup.line.set('slow');
      press(button);
      await vi.advanceTimersByTimeAsync(30_000);
      expect([declined.mock.calls.length, openingTriggerOf(session)]).toEqual([0, button]);

      escape();
      popup.line.set('up');
      await vi.advanceTimersByTimeAsync(0);

      expect([popup.changes.map((change) => change.open), popup.open, declined.mock.calls.length]).toEqual([[true, false], false, 0]);
    });

    it('port: a list\'s open lost with the connection is declined, and one a slow server has not taken yet is not', async () => {
      for (const state of ['down', 'slow'] as const) {
        const popup = harness({ commit: false });
        popup.attachSession();
        const input = element('input');
        popup.attachTrigger(input);
        const session = getSession(popup.token)!;
        const fake = createFakeTwin();
        const channel = createTwinChannel(fake.twin);
        fake.line.set(state);

        requestListOpen(session, input, channel, () => channel.report('OnListOpen', {}));
        await vi.advanceTimersByTimeAsync(14_000);
        expect(openingTriggerOf(session)).toBe(input);

        fake.line.set('up');
        await vi.advanceTimersByTimeAsync(1_000);
        expect([state, openingTriggerOf(session)]).toEqual([state, state === 'down' ? null : input]);
        popup.dispose();
      }
    });

    // The keys held for a typed text's open go on waiting for it: an arrow's own request before it was lost, the text was not.
    it('port: a lost open of a list does not decline the open a typed text has asked for since', async () => {
      const popup = harness({ commit: false });
      popup.attachSession();
      const input = element('input');
      popup.attachTrigger(input);
      const session = getSession(popup.token)!;
      const declined = vi.fn();
      session.events.on(OPEN_DECLINED_EVENT, declined);
      const fake = createFakeTwin();
      const channel = createTwinChannel(fake.twin);

      fake.line.set('down');
      requestListOpen(session, input, channel, () => channel.report('OnListOpen', {}));
      fake.line.set('up');
      expectTypedOpen(session, input);
      await vi.advanceTimersByTimeAsync(20_000);

      expect([declined.mock.calls.length, openingTriggerOf(session)]).toEqual([0, input]);
    });

    it('port: a close lost with the connection is asked for again by a later Escape, and a slow one is not asked for twice', async () => {
      for (const state of ['down', 'slow'] as const) {
        const popup = harness({ open: true });
        popup.attachSession({ session: { dismiss: {} } });
        popup.attachFloating(element('div'));
        popup.line.set(state);
        escape();
        await vi.advanceTimersByTimeAsync(14_000);
        escape();
        expect(popup.requests).toHaveLength(1);

        popup.line.set('up');
        await vi.advanceTimersByTimeAsync(1_000);
        escape();
        expect([state, popup.requests.length, popup.changes.length, popup.open]).toEqual([state, state === 'down' ? 2 : 1, 1, false]);
        popup.dispose();
      }
    });

    // The third review, 2026-12-17: the person pressed beside the popup, came back to it and worked on; it closed seconds later.
    for (const [what, to, reasons] of [
      ['is sent once the loss is known', null, ['escape-key', 'outside-press']],
      ['is not sent when the focus is back in the popup', 'popup', ['escape-key']],
      ['is not sent when the focus is back on a trigger, as on a Combobox\'s input', 'trigger', ['escape-key']],
      ['is not sent when the focus is in a popup inside it', 'inner', ['escape-key']],
    ] as const) {
      it(`port: a press outside dropped behind a close that was lost ${what}`, { tags: to ? ['coverage'] : [] }, async () => {
        const popup = harness({ open: true });
        popup.attachSession({ session: { dismiss: { outsidePress: true } } });
        const trigger = element('input');
        popup.attachTrigger(trigger);
        const floating = element('div');
        const field = document.createElement('input');
        floating.append(field);
        popup.attachFloating(floating);
        const outside = element('button');
        field.focus();
        popup.line.set('down');
        escape();
        outside.focus();
        outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', buttons: 1 }));
        const inner = harness({ open: true });
        inner.attachSession({ session: { parentToken: popup.token } });
        const innerFloating = element('div');
        const innerField = document.createElement('input');
        innerFloating.append(innerField);
        inner.attachFloating(innerFloating);
        if (to !== null) {
          ({ popup: field, trigger, inner: innerField })[to].focus();
        }
        popup.line.set('up');
        await vi.advanceTimersByTimeAsync(10_000);

        expect([popup.requests.map((request) => (request.payload as { reason: string }).reason), popup.open]).toEqual([reasons, to !== null]);
      });
    }

    it('port: an Escape dropped behind a close that was lost is sent once the loss is known, with the focus in the popup', async () => {
      const popup = harness({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const floating = element('div');
      const field = document.createElement('input');
      floating.append(field);
      popup.attachFloating(floating);
      field.focus();
      const session = getSession(popup.token)!;
      const fake = createFakeTwin();
      const channel = createTwinChannel(fake.twin);
      fake.line.set('down');
      claimSessionClose(session, 'focus-out');
      awaitSessionAnswer(session, channel, channel.report('OnFocusOutClose', {}));
      escape();
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(10_000);

      expect([popup.changes.map((change) => change.details.reason), popup.open]).toEqual([['escape-key'], false]);
    });

    it('port: a module\'s claim of a close ends once the close is known to be lost and tells the module, and not before', async () => {
      const popup = harness({ open: true });
      popup.attachSession();
      const session = getSession(popup.token)!;
      const lost = vi.fn();
      const fake = createFakeTwin();
      const channel = createTwinChannel(fake.twin);
      fake.line.set('down');

      expect(claimSessionClose(session, 'focus-out', lost)).not.toBeNull();
      awaitSessionAnswer(session, channel, channel.report('OnFocusOutClose', {}));
      await vi.advanceTimersByTimeAsync(14_000);
      expect([claimSessionClose(session), lost.mock.calls.length]).toEqual([null, 0]);

      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(lost).toHaveBeenCalledTimes(1);
      expect(claimSessionClose(session)).not.toBeNull();
    });

    it('port: a request C# answered is not declined later', { tags: ['coverage'] }, async () => {
      const popup = harness();
      popup.attachSession();
      const button = element('button');
      popup.attachTrigger(button, { trigger: { click: {} } });
      const session = getSession(popup.token)!;
      const declined = vi.fn();
      session.events.on('opendeclined', declined);

      press(button);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(popup.open).toBe(true);
      expect(session.dataRef.current.openEvent?.type).toBe('click');
      expect(declined).not.toHaveBeenCalled();
    });

    it('port: the wait for an answer ends with the answer, with the session, and never starts on WebAssembly', { tags: ['coverage'] }, () => {
      const answered = harness();
      answered.attachSession();
      const button = element('button');
      answered.attachTrigger(button, { trigger: { click: {} } });
      press(button);
      expect([answered.open, vi.getTimerCount()]).toEqual([true, 0]);

      const left = harness({ commit: false });
      const session = left.attachSession();
      const other = element('button');
      const trigger = left.attachTrigger(other, { trigger: { click: {} } });
      press(other);
      trigger.dispose();
      session.dispose();
      expect(vi.getTimerCount()).toBe(0);

      const synchronous = harness({ synchronous: true, commit: false });
      synchronous.attachSession();
      const wasm = element('button');
      synchronous.attachTrigger(wasm, { trigger: { click: {} } });
      press(wasm);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('port: the wait for a close ends when C# answers it', { tags: ['coverage'] }, () => {
      const popup = harness({ open: true });
      popup.attachSession();
      const settle = claimSessionClose(getSession(popup.token)!)!;

      settle(false);

      expect(vi.getTimerCount()).toBe(0);
    });

    it('port: an update that answers nothing does not put off the end of a lost press', async () => {
      const { popup, button, declined } = pressed();
      popup.line.set('down');
      press(button);
      popup.line.set('up');
      await vi.advanceTimersByTimeAsync(3_000);
      popup.updateSession({});
      await vi.advanceTimersByTimeAsync(2_000);

      expect(declined).toHaveBeenCalledTimes(1);
    });

    it('port: a popup whose move to another trigger was lost goes back to the trigger it is open for', async () => {
      const popup = harness({ open: true });
      popup.attachSession();
      const [first, second] = [element('button'), element('button')];
      const hover = { trigger: { hover: { mouseOnly: false, move: false, delay: 0 } } };
      popup.attachTrigger(first, hover);
      popup.attachTrigger(second, hover);
      popup.setReference(first);
      const session = getSession(popup.token)!;
      popup.line.set('down');

      second.dispatchEvent(new MouseEvent('mouseenter', { relatedTarget: first }));
      await vi.advanceTimersByTimeAsync(10);
      expect(session.domReferenceElement).toBe(second);
      popup.line.set('up');
      await vi.advanceTimersByTimeAsync(5_000);

      expect(session.domReferenceElement).toBe(first);
    });

    it('port: a close C# took whose answer was lost ends after further questions', async () => {
      const popup = harness({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: {} } });
      popup.attachFloating(element('div'));
      const session = getSession(popup.token)!;
      popup.line.set('down');
      escape();
      popup.line.set('up');
      // The answered counter moves before the store runs; the answer itself is lost.
      popup.updateSession({ session: { dismiss: {}, answered: 1 } });
      expect(isSessionCloseInFlight(session)).toBe(true);

      await vi.advanceTimersByTimeAsync(15_000);

      expect(isSessionCloseInFlight(session)).toBe(false);
    });
  });

  // NAV-PTR-05, NAV-PTR-07 (ADR 04 Amendments 2026-12-02): NavigationMenu's `toggle: isActiveItem` (`toggleActive`) is read
  // in the browser. Two triggers of one session, as a navigation menu's, with its click role.
  const toggleActiveClick = { toggleActive: true, patientClick: true };

  function navigationTriggers(options: Parameters<typeof harness>[0]) {
    const popup = harness(options);
    popup.attachSession();
    const hover: HoverTestOptions = { move: false };
    const first = element('button');
    const second = element('button');
    popup.attachTrigger(first, { trigger: { hover, click: toggleActiveClick } });
    popup.attachTrigger(second, { trigger: { hover, click: toggleActiveClick } });
    popup.setReference(first);
    return { popup, first, second };
  }

  // Base UI's hover switch makes the trigger active and resets the open event in its own task (NavigationMenuTrigger.tsx:
  // 537-541, 571-576), so a click on it right after toggles the menu closed (useClick.ts:112-123). Before C# answers the
  // switch, the trigger is the session's pending anchor; the trigger it left is not active any more.
  it('port: with toggleActive, a press on the trigger a hover switch C# has not answered names closes the popup, and one on the trigger it left switches back', { tags: ['coverage'] }, () => {
    const onSwitched = navigationTriggers({ open: true, commit: false });
    hoverMouse(onSwitched.second, 'mouseenter');
    clearSessionOpenEvent(onSwitched.popup.token);
    press(onSwitched.second);
    expect(presses(onSwitched.popup)).toEqual([false]);

    const onLeft = navigationTriggers({ open: true, commit: false });
    hoverMouse(onLeft.second, 'mouseenter');
    clearSessionOpenEvent(onLeft.popup.token);
    press(onLeft.first);
    expect(presses(onLeft.popup)).toEqual([true]);
  });

  // NavigationMenuTrigger.tsx:729-735: Base UI's click role reads `toggle` from the render before the click, after the
  // activation (the trigger's capture listener) has switched the menu to it inside the same dispatch, as WebAssembly's
  // synchronous activation does here. The role reads the trigger as it was when the click began: inactive, so the switched-
  // to item stays open, and a second click then toggles it closed.
  it('port: with toggleActive, a click whose own activation makes its trigger active inside the dispatch keeps the popup open, and the next click closes it', () => {
    const { popup, first, second } = navigationTriggers({ synchronous: true });
    popup.setOpen(true, 'trigger-press', first.id, 'click');
    second.addEventListener('click', () => popup.setOpen(true, 'trigger-press', second.id, 'click'), true);

    press(second);
    expect(popup.open).toBe(true);
    expect(popup.activeTriggerId).toBe(second.id);

    press(second);
    expect(popup.open).toBe(false);
  });

  // ComboboxTrigger.tsx:196-199 (CMB-PTR-02): the press makes the trigger the floating root's reference before useClick reads
  // it, so it closes a popup whose reference is another element (the input), which an ordinary trigger's press keeps open.
  it('port: with takesReference, a press closes an open popup whose reference is another element', () => {
    const pressWith = (click: { event: 'mousedown'; takesReference?: boolean }) => {
      const popup = harness({ open: true });
      popup.attachSession();
      const input = element('input');
      const button = element('button');
      popup.attachTrigger(input, { trigger: {} });
      popup.attachTrigger(button, { trigger: { click } });
      popup.setReference(input);
      hoverPointer(button, 'pointerdown', 'mouse');
      hoverMouse(button, 'mousedown');
      hoverMouse(button, 'click');
      vi.advanceTimersToNextFrame();
      return presses(popup);
    };

    expect(pressWith({ event: 'mousedown' })).toEqual([true]);
    expect(pressWith({ event: 'mousedown', takesReference: true })).toEqual([false]);
  });

  // The press takes the reference on its mousedown, so a click without one (a script's `click()`, a key on the trigger) meets
  // the input as the reference and leaves the popup open, as a click on any inactive trigger does (useClick.ts:100-105).
  it('port: with takesReference, a click without a mousedown keeps an open popup whose reference is another element', { tags: ['coverage'] }, () => {
    const popup = harness({ open: true });
    popup.attachSession();
    const input = element('input');
    const button = element('button');
    popup.attachTrigger(input, { trigger: {} });
    popup.attachTrigger(button, { trigger: { click: { event: 'mousedown', takesReference: true } } });
    popup.setReference(input);

    button.click();

    expect(presses(popup)).toEqual([true]);
    expect(popup.open).toBe(true);
  });

  // Base UI's open has rendered by the second press, and the reference is the input again (useFloatingRootContext.ts). On Server the open was on its
  // way still, named the trigger, and a second Enter, which clicks, closed the list. A mousedown takes the reference, and closes it.
  const pressTwiceOnTheWay = (again: (button: HTMLElement) => void): unknown[] => {
    const popup = harness();
    popup.attachSession();
    const input = element('input');
    const button = element('button');
    popup.attachTrigger(input, { trigger: {} });
    popup.attachTrigger(button, { trigger: { click: { event: 'mousedown', takesReference: true } } });
    popup.setReference(input);
    popup.line.set('slow');
    button.click();
    again(button);
    const asked = presses(popup);
    popup.line.set('up');
    expect(popup.open).toBe(asked.at(-1));
    return asked;
  };

  it('port: on Server a second click of a key on a trigger with takesReference leaves the popup open while its open is on the way', () => {
    expect(pressTwiceOnTheWay((button) => button.click())).toEqual([true, true]);
  });

  it('port: on Server a press of the mouse on a trigger with takesReference closes the popup whose open is on the way', { tags: ['coverage'] }, () => {
    const press = (button: HTMLElement): void => {
      hoverPointer(button, 'pointerdown', 'mouse');
      hoverMouse(button, 'mousedown');
      hoverMouse(button, 'click');
      vi.advanceTimersToNextFrame();
    };

    expect(pressTwiceOnTheWay(press)).toEqual([true, false]);
  });

  // Two answers that reach the session in one update: the earlier one, a canceled reopen's, must still remove its mark.
  it('port: answers that reach the session in one update end every request they answer, the collapsed reopen an earlier one marked included', () => {
    const popup = harness({ onOpenChange: (open, details) => (open ? details.cancel() : undefined) });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { focus: {}, click: {} } });
    popup.setReference(button);
    const session = getSession(popup.token)!;

    popup.coalesce(() => {
      noteCloseRequest(session);
      button.focus();
      expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeDefined();
      press(button);
    });

    expect(popup.requests.map((request) => request.payload.request)).toEqual([1, 2]);
    expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeUndefined();
    // Neither request is in flight: the next press opens.
    press(button);
    expect(presses(popup)).toEqual([true, true]);
  });

  // WebAssembly: a consumer callback that awaits commits after the decision returns, so the press stays in flight until C#
  // answers it.
  it('port: on WebAssembly a press whose commit comes after its decision stays in flight until C# answers it', () => {
    const popup = harness({ synchronous: true, commit: false });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });

    press(button);
    press(button);

    expect(popup.pressings.map((pressing) => pressing.open)).toEqual([true, false]);
  });

  it('port: a request whose invocation fails is no longer in flight', { tags: ['coverage'] }, async () => {
    const popup = harness({ reject: true });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });

    press(button);
    await vi.advanceTimersByTimeAsync(0);
    press(button);

    expect(presses(popup)).toEqual([true, true]);
  });

  it('port: a press whose invocation fails opens nothing: the next Escape is the outer popup\'s, and a Tab goes on at once', async () => {
    const outer = harness({ open: true });
    outer.attachSession({ session: { dismiss: {} } });
    const outerPopup = element('div');
    outerPopup.setAttribute('data-open', '');
    outer.attachFloating(outerPopup);
    const popup = harness({ reject: true });
    popup.attachSession({ session: { dismiss: {}, parentToken: outer.token } });
    const button = document.createElement('button');
    button.setAttribute('data-base-ui-click-trigger', '');
    outerPopup.append(button);
    popup.attachTrigger(button, { trigger: { click: {} } });
    button.focus();

    press(button);
    await vi.advanceTimersByTimeAsync(20);
    const keys = ['Tab', 'Escape'].map((key) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    keys.forEach((event) => button.dispatchEvent(event));
    await vi.advanceTimersByTimeAsync(0);

    expect([keys[0]!.defaultPrevented, popup.open, outer.open]).toEqual([false, false, false]);
  });
});

describe('useHoverFloatingInteraction', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  function render(closeDelay?: number) {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { hover: { delayClose: closeDelay ?? null } } });
    popup.setReference(button);
    const tooltip = element('div');
    tooltip.setAttribute('role', 'tooltip');
    popup.attachFloating(tooltip, { floating: { hover: { closeDelay: closeDelay ?? null } } });
    return { popup, button, tooltip };
  }

  it('closes after the close delay when the pointer leaves the floating element', async () => {
    const { popup, button, tooltip } = render(100);

    hoverMouse(button, 'mouseenter');
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    hoverMouse(button, 'mouseleave', { relatedTarget: tooltip });
    hoverMouse(tooltip, 'mouseenter');
    hoverMouse(tooltip, 'mouseleave');

    await vi.advanceTimersByTimeAsync(99);

    expect(popup.open).toBe(true);

    await vi.advanceTimersByTimeAsync(1);

    expect(popup.open).toBe(false);
  });

  // Design point 5 of M5 track 8, the floating side (session V's note of 2026-11-10): on Server the Popup's handle attaches
  // a round trip after the popup is shown, so the pointer can enter it with no listener there, and the close the trigger's
  // leave started is never cancelled. The floating handle reads the document's recorded entry at its install, without
  // consuming it, so a trigger inside the popup that attaches later still takes it.
  it('port: a floating handle that attaches after the pointer has entered the popup cancels the pending close', async () => {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { hover: { delayClose: 100 } } });
    popup.setReference(button);
    const tooltip = element('div');
    const inner = document.createElement('button');
    tooltip.append(inner);

    hoverMouse(button, 'mouseenter');
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    hoverMouse(button, 'mouseleave', { relatedTarget: inner });
    hoverPointer(inner, 'pointerover', 'mouse');
    hoverMouse(inner, 'mouseover', { relatedTarget: button });
    hoverMouse(tooltip, 'mouseenter', { relatedTarget: button });
    popup.attachFloating(tooltip, { floating: { hover: { closeDelay: 100 } } });

    await vi.advanceTimersByTimeAsync(100);
    expect(popup.open).toBe(true);

    // The record is still there for a trigger inside the popup.
    const nested = harness();
    nested.attachSession();
    nested.attachTrigger(inner, { trigger: { hover: {} } });
    await vi.advanceTimersByTimeAsync(0);
    expect(nested.open).toBe(true);
  });

  it('keeps the popup open when the floating element is entered before closeDelay elapses', async () => {
    const { popup, button, tooltip } = render(500);

    hoverMouse(button, 'mouseenter');
    await vi.advanceTimersByTimeAsync(0);
    expect(popup.open).toBe(true);

    hoverMouse(button, 'mouseleave', { relatedTarget: tooltip });

    await vi.advanceTimersByTimeAsync(499);

    hoverMouse(tooltip, 'mouseenter');

    await vi.advanceTimersByTimeAsync(500);

    expect(popup.open).toBe(true);

    hoverMouse(tooltip, 'mouseleave');

    await vi.advanceTimersByTimeAsync(499);

    expect(popup.open).toBe(true);

    await vi.advanceTimersByTimeAsync(1);

    expect(popup.open).toBe(false);
  });

  it('port: a mouseenter or mousemove open is a hover open that leaving the floating element closes, and a focus open is not', () => {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { hover: {}, focus: {} } });
    popup.setReference(button);
    const tooltip = element('div');
    popup.attachFloating(tooltip, { floating: { hover: {} } });

    hoverMouse(button, 'mouseenter');
    hoverMouse(tooltip, 'mouseleave');
    expect(popup.open).toBe(false);

    hoverMouse(button, 'mousemove');
    expect(popup.changes.at(-1)?.details.event?.type).toBe('mousemove');
    hoverMouse(tooltip, 'mouseleave');
    expect(popup.open).toBe(false);

    button.focus();
    expect(popup.changes.at(-1)?.details.reason).toBe('trigger-focus');
    hoverMouse(tooltip, 'mouseleave');
    expect(popup.open).toBe(true);
  });

  it('port: leaving the floating element onto an enabled trigger or into a descendant popup does not close it', () => {
    const { popup, button, tooltip } = render(0);
    const other = element('button');
    popup.attachTrigger(other);
    const child = harness();
    child.attachSession({ session: { parentToken: popup.token } });
    const childFloating = element('div');
    const inside = document.createElement('span');
    childFloating.append(inside);
    child.attachFloating(childFloating);

    hoverMouse(button, 'mouseenter');
    expect(popup.open).toBe(true);

    hoverMouse(tooltip, 'mouseleave', { relatedTarget: other });
    hoverMouse(tooltip, 'mouseleave', { relatedTarget: inside });
    expect(popup.open).toBe(true);

    hoverMouse(tooltip, 'mouseleave', { relatedTarget: document.body });
    expect(popup.open).toBe(false);
  });

  it('port: while a safe polygon is active, the floating element passes its leave to it, so leaving back into the trough keeps the popup open', () => {
    const popup = harness();
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { hover: { safePolygon: true } } });
    popup.setReference(button);
    const tooltip = element('div');
    popup.attachFloating(tooltip, { floating: { hover: {} } });
    button.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
    tooltip.getBoundingClientRect = () => hoverRect(0, 120, 100, 100);
    getSession(popup.token)!.setPlacement('bottom');

    hoverMouse(button, 'mouseenter');
    hoverMouse(button, 'mouseleave', { clientX: 50, clientY: 100, relatedTarget: tooltip });
    hoverMouse(tooltip, 'mouseenter');
    hoverMouse(tooltip, 'mouseleave', { clientX: 50, clientY: 110 });
    expect(popup.open).toBe(true);

    hoverMouse(tooltip, 'mouseleave', { clientX: 300, clientY: 170 });
    expect(popup.open).toBe(false);
  });

  // ADR 04 Amendments 2026-10-29, design point 11.6 of M4 track 7 (a fidelity correction): Base UI's hook runs in the
  // Popup, inside the Positioner's floating node, so `useFloatingParentNodeId()` is the popup's own node for a popup with
  // a node (Popover, PreviewCard, Menu); the popup that has an open child waits for it (useHoverFloatingInteraction.ts:
  // 161-245).
  it('port: leaving a popup that has an open child waits for floating.closed, then requests a hover close after 0 ms and emits it again', async () => {
    vi.useFakeTimers();
    const parent = harness({ open: true });
    parent.attachSession();
    const parentFloating = element('div');
    parent.attachFloating(parentFloating, { floating: { hover: {} } });
    const child = harness({ open: true });
    child.attachSession({ session: { parentToken: parent.token } });
    child.attachFloating(element('div'), { floating: { hover: {} } });
    const tree = getSession(parent.token)!.tree;
    const closed: unknown[] = [];
    tree.events.on('floating.closed', (event: unknown) => closed.push(event));

    hoverMouse(parentFloating, 'mouseleave');
    expect(parent.open).toBe(true);
    expect(parent.requests).toHaveLength(0);

    // The child closes by other means; its hover close then emits on the tree.
    child.setOpen(false);
    const other = new MouseEvent('mouseleave');
    tree.events.emit('floating.closed', other);
    expect(parent.requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(parent.requests.at(-1)?.payload).toMatchObject({ open: false, reason: 'trigger-hover' });
    expect(closed).toEqual([other, other]);
  });

  // The port's half of design point 11.6: Base UI's `setOpen(false)` is synchronous, so a child that emits `floating.closed`
  // is already closed; here its close waits for C#'s commit, so a node with a close in flight counts as closed.
  it('port: a child whose hover close awaits its commit counts as closed, so the parent that waits for it closes after 0 ms', async () => {
    vi.useFakeTimers();
    const parent = harness({ open: true });
    parent.attachSession();
    const parentFloating = element('div');
    parent.attachFloating(parentFloating, { floating: { hover: {} } });
    // Opened by a hover commit; from then on the harness records requests without committing them (C# not yet answered).
    const childOptions: { commit?: boolean } = {};
    const child = harness(childOptions);
    child.attachSession({ session: { parentToken: parent.token } });
    const childFloating = element('div');
    child.attachFloating(childFloating, { floating: { hover: {} } });
    child.setOpen(true, 'trigger-hover', null, 'mouseenter');
    childOptions.commit = false;

    hoverMouse(parentFloating, 'mouseleave');
    hoverMouse(childFloating, 'mouseleave');
    expect(child.requests.at(-1)?.payload).toMatchObject({ open: false, reason: 'trigger-hover' });
    expect(child.open).toBe(true);

    await vi.advanceTimersByTimeAsync(0);
    expect(parent.requests.at(-1)?.payload).toMatchObject({ open: false, reason: 'trigger-hover' });
  });
});

describe('safePolygon', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  function createMouseMoveEvent(clientX: number, clientY: number, target: EventTarget | null = null): MouseEvent {
    return {
      type: 'mousemove',
      clientX,
      clientY,
      relatedTarget: null,
      composedPath: () => [target],
    } as unknown as MouseEvent;
  }

  // Port: Base UI's FloatingTreeStore, shaped as the session tree.
  function createTree(nodes: SessionNode[] = []): HoverTestTree {
    return { nodesRef: { current: nodes }, events: createEventEmitter() };
  }

  function createHandleCloseContext({
    domReference,
    floating,
    onClose,
    tree,
    placement = 'right',
    x = 2,
    y = 0,
    nodeId = 'root',
  }: {
    domReference: Element;
    floating: HTMLElement;
    onClose: () => void;
    tree: HoverTestTree;
    placement?: 'top' | 'bottom' | 'left' | 'right';
    x?: number;
    y?: number;
    nodeId?: string;
  }): HoverTestCloseContext {
    return {
      x,
      y,
      placement,
      elements: { domReference, floating },
      nodeId,
      onClose,
      tree,
    };
  }

  function createPlacementScenario(placement: 'top' | 'bottom' | 'left' | 'right') {
    const referenceRect = hoverRect(0, 0, 100, 100);

    switch (placement) {
      case 'top':
        return {
          referenceRect,
          floatingRect: hoverRect(0, -120, 100, 100),
          leavePoint: [50, 0] as const,
          troughPoint: [50, -10] as const,
          outsidePoint: [50, 150] as const,
        };
      case 'bottom':
        return {
          referenceRect,
          floatingRect: hoverRect(0, 120, 100, 100),
          leavePoint: [50, 100] as const,
          troughPoint: [50, 110] as const,
          outsidePoint: [50, -50] as const,
        };
      case 'left':
        return {
          referenceRect,
          floatingRect: hoverRect(-120, 0, 100, 100),
          leavePoint: [0, 50] as const,
          troughPoint: [-10, 50] as const,
          outsidePoint: [150, 50] as const,
        };
      case 'right':
      default:
        return {
          referenceRect,
          floatingRect: hoverRect(120, 0, 100, 100),
          leavePoint: [100, 50] as const,
          troughPoint: [110, 50] as const,
          outsidePoint: [-50, 50] as const,
        };
    }
  }

  // Port: the tree of the first and third titles is the session forest, where an attached child session publishes its
  // context on its node.
  function sessionTree(childOpen: boolean) {
    const root = harness();
    root.attachSession();
    const child = harness();
    child.attachSession({ session: { parentToken: root.token } });
    child.attachFloating(element('div'));
    if (childOpen) {
      child.setOpen(true);
    }
    return { tree: getSession(root.token)!.tree, nodeId: root.token, child };
  }

  it('does not close when a nested child is open', async () => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    domReference.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
    floating.getBoundingClientRect = () => hoverRect(120, 0, 100, 100);

    const { tree, nodeId, child } = sessionTree(true);
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
      nodeId,
    });

    const handler = safePolygon()(context);
    handler(createMouseMoveEvent(3, -1));

    await vi.advanceTimersByTimeAsync(50);

    expect(onClose).toHaveBeenCalledTimes(0);

    // Port: the contrast, once the child closes the same move closes after the intent timeout.
    child.setOpen(false);
    handler(createMouseMoveEvent(3, -1));
    await vi.advanceTimersByTimeAsync(50);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when an open nested child is behind a contextless intermediary node', async () => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    domReference.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
    floating.getBoundingClientRect = () => hoverRect(120, 0, 100, 100);

    // Port: the session forest never holds a contextless node, so this tree is a literal one.
    const nodes: SessionNode[] = [
      { id: 'inline-root', parentId: 'root' },
      { id: 'child', parentId: 'inline-root', context: { open: true } },
    ];
    const tree = createTree(nodes);
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
    });

    const handler = safePolygon()(context);
    handler(createMouseMoveEvent(3, -1));

    await vi.advanceTimersByTimeAsync(50);

    expect(onClose).toHaveBeenCalledTimes(0);

    // Port: the contrast, once the child behind the intermediary closes the same move closes.
    nodes[1] = { id: 'child', parentId: 'inline-root', context: { open: false } };
    handler(createMouseMoveEvent(3, -1));
    await vi.advanceTimersByTimeAsync(50);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes after intent timeout when no nested child is open', async () => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    domReference.getBoundingClientRect = () => hoverRect(0, 0, 100, 100);
    floating.getBoundingClientRect = () => hoverRect(120, 0, 100, 100);

    const { tree, nodeId } = sessionTree(false);
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
      nodeId,
    });

    const handler = safePolygon()(context);
    handler(createMouseMoveEvent(3, -1));

    await vi.advanceTimersByTimeAsync(50);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['top', 'bottom', 'left', 'right'] as const)('keeps open while moving through the trough on %s placement', (placement) => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    const scenario = createPlacementScenario(placement);

    domReference.getBoundingClientRect = () => scenario.referenceRect;
    floating.getBoundingClientRect = () => scenario.floatingRect;

    const tree = createTree();
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
      placement,
      x: scenario.leavePoint[0],
      y: scenario.leavePoint[1],
    });

    const handler = safePolygon()(context);
    handler(createMouseMoveEvent(scenario.troughPoint[0], scenario.troughPoint[1]));

    expect(onClose).toHaveBeenCalledTimes(0);

    // Port: the contrast, the same handler closes on a move away from the corridor.
    handler(createMouseMoveEvent(scenario.outsidePoint[0], scenario.outsidePoint[1]));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['top', 'bottom', 'left', 'right'] as const)('closes when moving away from corridor on %s placement', (placement) => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    const scenario = createPlacementScenario(placement);

    domReference.getBoundingClientRect = () => scenario.referenceRect;
    floating.getBoundingClientRect = () => scenario.floatingRect;

    const tree = createTree();
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
      placement,
      x: scenario.leavePoint[0],
      y: scenario.leavePoint[1],
    });

    const handler = safePolygon()(context);
    handler(createMouseMoveEvent(scenario.outsidePoint[0], scenario.outsidePoint[1]));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets traversal state for a new handler invocation', () => {
    const domReference = document.createElement('button');
    const floating = document.createElement('div');
    const scenario = createPlacementScenario('right');

    domReference.getBoundingClientRect = () => scenario.referenceRect;
    floating.getBoundingClientRect = () => scenario.floatingRect;

    const tree = createTree();
    const onClose = vi.fn();
    const context = createHandleCloseContext({
      domReference,
      floating,
      onClose,
      tree,
      placement: 'right',
      x: scenario.leavePoint[0],
      y: scenario.leavePoint[1],
    });

    const handleClose = safePolygon();
    const firstHandler = handleClose(context);
    firstHandler(createMouseMoveEvent(130, 50, floating));

    const secondHandler = handleClose(context);
    secondHandler(createMouseMoveEvent(scenario.troughPoint[0], scenario.troughPoint[1]));

    expect(onClose).toHaveBeenCalledTimes(0);

    // Port: the contrast. Past the trough, inside the corridor, the landed first handler closes at once while a fresh
    // one only starts the intent timer.
    const freshHandler = handleClose(context);
    freshHandler(createMouseMoveEvent(125, 50));
    expect(onClose).toHaveBeenCalledTimes(0);
    firstHandler(createMouseMoveEvent(125, 50));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
// #endregion hover tests

// #region pointer tests (useClientPoint, the delay group, the hovered line)
// The pointer regions' exports; an import declaration is hoisted, so it stands in the block that uses it.
import { delayGroupInstantPhase, readDelayGroup, readHoveredLine, updateHoveredLine, type InteractionsOptions } from './interactions';
import type { TwinHandle } from './twin';

/**
 * Lets the pointer regions' deferred effects run: they re-read the session a microtask after the relay or the event
 * that changed their inputs, as React runs a hook's effects after its commit.
 */
async function flushPointerEffects(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// useClientPoint (useClientPoint.test.tsx; FLT-PTR-07..10, FLT-API-14, FLT-ALG-25, FLT-EDGE-09, FLT-STR-02, FLT-STR-11).
// Base UI reads `elements.reference.getBoundingClientRect()`, the root store's selected reference (FLT-STR-02); this
// module does no positioning, so the titles read the session's `positionReference`, else its DOM reference. Base UI's
// `fireEvent` runs React's effects before it returns; here the effects a relay or an event schedules run a microtask
// later, so a title flushes them where Base UI's `act` would.
// ---------------------------------------------------------------------------------------------------------------

describe('useClientPoint', () => {
  type Axis = 'x' | 'y' | 'both';

  interface ClientPointApp {
    readonly popup: PopupHarness;
    readonly reference: HTMLElement;
    readonly trigger: TwinHandle;
    floating: HTMLElement | null;
    /** The App's button: flips `open` with no event, so no open event is recorded (a C#-origin commit). */
    toggle(): Promise<void>;
    /** A re-render with `enabled` (Tooltip's `trackCursorAxis` turned off is `clientPoint: null`). */
    setEnabled(enabled: boolean): void;
  }

  // The App of useClientPoint.test.tsx: a reference carrying the hook's props (`getReferenceProps` and `getTriggerProps`
  // are the same listeners on the trigger handle here), and a floating element rendered while open.
  function app(options: { axis?: Axis; setReference?: boolean } = {}): ClientPointApp {
    const popup = harness();
    popup.attachSession();
    const reference = element('div', 'reference');
    const clientPoint = options.axis === undefined ? {} : { axis: options.axis };
    const trigger = popup.attachTrigger(reference, { trigger: { clientPoint } });
    if (options.setReference !== false) {
      popup.setReference(reference);
    }
    let floatingHandle: TwinHandle | null = null;
    const state: ClientPointApp = {
      popup,
      reference,
      trigger,
      floating: null,
      async toggle() {
        if (!popup.open) {
          popup.setOpen(true);
          state.floating = element('div', 'floating');
          floatingHandle = popup.attachFloating(state.floating);
        } else {
          popup.setOpen(false);
          floatingHandle?.dispose();
          state.floating?.remove();
          floatingHandle = null;
          state.floating = null;
        }
        await flushPointerEffects();
      },
      setEnabled(enabled) {
        trigger.update(JSON.stringify({ sessionToken: popup.token, trigger: { clientPoint: enabled ? clientPoint : null } }));
      },
    };
    return state;
  }

  function referenceRect(popup: PopupHarness) {
    const session = getSession(popup.token)!;
    return (session.positionReference ?? session.domReferenceElement)?.getBoundingClientRect();
  }

  function expectLocation(popup: PopupHarness, { x, y }: { x: number; y: number }) {
    const rect = referenceRect(popup);
    expect(rect?.x).toBe(x);
    expect(rect?.y).toBe(y);
    expect(rect?.width).toBe(0);
    expect(rect?.height).toBe(0);
  }

  function expectRect(popup: PopupHarness, { x, y, width, height }: { x: number; y: number; width: number; height: number }) {
    const rect = referenceRect(popup);
    expect(rect?.x).toBe(x);
    expect(rect?.y).toBe(y);
    expect(rect?.width).toBe(width);
    expect(rect?.height).toBe(height);
  }

  function mouseMove(target: EventTarget, clientX: number, clientY: number) {
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX, clientY }));
  }

  function rectOf(x: number, y: number, width: number, height: number): DOMRect {
    return { x, y, width, height, top: y, right: x + width, bottom: y + height, left: x, toJSON: () => {} };
  }

  // The test's `store.set('positionReference', …)`: the module's setter is internal, so the title writes the field.
  function writePositionReference(popup: PopupHarness, value: unknown) {
    (getSession(popup.token) as unknown as { positionReference: unknown }).positionReference = value;
  }

  it('updates position from trigger props', async () => {
    // Port: the test shim's element sync (FLT-STR-11's standalone root store, M5's) is the session's `setReference`.
    const { popup, reference } = app();

    await flushPointerEffects();

    mouseMove(reference, 400, 200);

    await flushPointerEffects();

    expectLocation(popup, { x: 400, y: 200 });
  });

  it('uses trigger element when dom reference is missing', async () => {
    // Port: no DOM reference is set at all, so the virtual reference can only come from the handler's element.
    const { popup, reference } = app({ axis: 'x', setReference: false });
    reference.getBoundingClientRect = () => rectOf(10, 50, 0, 0);
    expect(getSession(popup.token)!.domReferenceElement).toBeNull();

    await flushPointerEffects();

    mouseMove(reference, 200, 300);

    await flushPointerEffects();

    expectLocation(popup, { x: 200, y: 50 });
  });

  it('renders at mouse event coords', async () => {
    const { popup, reference, toggle } = app();

    await flushPointerEffects();

    mouseMove(reference, 500, 500);

    await flushPointerEffects();

    expectLocation(popup, { x: 500, y: 500 });

    mouseMove(reference, 1000, 1000);

    await flushPointerEffects();

    expectLocation(popup, { x: 1000, y: 1000 });

    // Window listener isn't registered unless the floating element is open.
    mouseMove(window, 700, 700);

    await flushPointerEffects();

    expectLocation(popup, { x: 1000, y: 1000 });

    await toggle();

    mouseMove(reference, 700, 700);
    await flushPointerEffects();

    expectLocation(popup, { x: 700, y: 700 });

    mouseMove(document.body, 0, 0);
    await flushPointerEffects();

    expectLocation(popup, { x: 0, y: 0 });
  });

  it('cleans up window listener when closing or disabling', async () => {
    const { popup, reference, toggle, setEnabled } = app();

    await toggle();

    mouseMove(reference, 500, 500);
    await flushPointerEffects();

    await toggle();

    mouseMove(document.body, 0, 0);
    await flushPointerEffects();

    expectLocation(popup, { x: 500, y: 500 });

    await toggle();

    mouseMove(document.body, 500, 500);
    await flushPointerEffects();

    expectLocation(popup, { x: 500, y: 500 });

    setEnabled(false);

    mouseMove(document.body, 0, 0);
    await flushPointerEffects();

    expectRect(popup, { x: 0, y: 0, width: 0, height: 0 });
  });

  it('clears virtual references on unmount without retaining a stale DOM reference', async () => {
    const popup = harness();
    popup.attachSession();
    const reference = element('button', 'reference');
    popup.attachFloating(element('div'));
    const virtualReference = {
      getBoundingClientRect: () => reference.getBoundingClientRect(),
    };

    writePositionReference(popup, virtualReference);

    const trigger = popup.attachTrigger(reference, { trigger: { clientPoint: {} } });
    popup.setReference(reference);

    trigger.update(JSON.stringify({ sessionToken: popup.token, trigger: { clientPoint: null } }));
    await flushPointerEffects();

    expect(getSession(popup.token)!.positionReference).toBe(reference);

    writePositionReference(popup, virtualReference);
    trigger.dispose();

    expect(getSession(popup.token)!.positionReference).toBe(null);
  });

  it('axis x', async () => {
    const { popup, reference, toggle } = app({ axis: 'x' });

    await toggle();

    mouseMove(reference, 500, 500);
    await flushPointerEffects();

    expectLocation(popup, { x: 500, y: 0 });
  });

  it('axis y', async () => {
    const { popup, reference, toggle } = app({ axis: 'y' });

    await toggle();

    mouseMove(reference, 500, 500);
    await flushPointerEffects();

    expectLocation(popup, { x: 0, y: 500 });
  });

  it.for([
    {
      axis: 'x',
      atCursor: { x: 500, y: 20, width: 0, height: 40 },
      afterReferenceMoves: { x: 550, y: 70, width: 0, height: 40 },
    },
    {
      axis: 'y',
      atCursor: { x: 10, y: 500, width: 30, height: 0 },
      afterReferenceMoves: { x: 60, y: 550, width: 30, height: 0 },
    },
  ] as const)('keeps the reference size on the untracked axis when tracking $axis', async ({ axis, atCursor, afterReferenceMoves }) => {
    const { popup, reference, toggle } = app({ axis });
    let referenceRectValue = { x: 10, y: 20, width: 30, height: 40 };

    reference.getBoundingClientRect = () => {
      const { x, y, width, height } = referenceRectValue;
      return rectOf(x, y, width, height);
    };

    mouseMove(reference, 500, 500);
    await flushPointerEffects();

    expectRect(popup, atCursor);

    // Opening re-reads the same virtual element as an auto-update. The open wasn't a hover,
    // so the cursor point keeps its offset from the reference instead of snapping back.
    referenceRectValue = { x: 60, y: 70, width: 30, height: 40 };

    await toggle();

    expectRect(popup, afterReferenceMoves);
  });

  it('removes window listener when cursor lands on floating element', async () => {
    const state = app();

    await state.toggle();

    mouseMove(state.reference, 500, 500);

    mouseMove(state.floating!, 500, 500);

    await flushPointerEffects();

    mouseMove(document.body, 0, 0);

    expectLocation(state.popup, { x: 500, y: 500 });
  });

  it('reattaches window listener after cursor returns from floating element to reference', async () => {
    const state = app();

    await state.toggle();

    mouseMove(state.reference, 500, 500);

    mouseMove(state.floating!, 500, 500);

    await flushPointerEffects();

    mouseMove(document.body, 0, 0);

    expectLocation(state.popup, { x: 500, y: 500 });

    mouseMove(state.reference, 600, 700);
    await flushPointerEffects();

    // Reapply deterministic coordinates after the effect attaches the window listener.
    // A real browser cursor can emit an unrelated move while the effect is flushing.
    mouseMove(state.reference, 600, 700);

    expectLocation(state.popup, { x: 600, y: 700 });

    mouseMove(document.body, 100, 200);

    await flushPointerEffects();
    expectLocation(state.popup, { x: 100, y: 200 });
  });

  // Port: the App's button calls `setOpen` with a focus event; here the trigger's own focus hook requests the open with
  // its `focusin`, which C# commits and the relay pairs with the request, so the session records it (FLT-STA-03).
  function focusApp() {
    const popup = harness();
    popup.attachSession();
    const reference = element('button', 'reference');
    popup.attachTrigger(reference, { trigger: { clientPoint: {}, focus: {} } });
    popup.setReference(reference);
    reference.getBoundingClientRect = () => rectOf(10, 20, 30, 40);
    return {
      popup,
      reference,
      async openWithFocusEvent() {
        reference.focus();
        popup.attachFloating(element('div', 'floating'));
        await flushPointerEffects();
        expect(popup.open).toBe(true);
        expect(getSession(popup.token)!.dataRef.current.openEvent?.type).toBe('focusin');
      },
    };
  }

  it('port: a floating element that attaches after the commit is relayed resets a virtual reference left by an earlier move to the DOM reference', async () => {
    const { popup, reference } = focusApp();
    mouseMove(reference, 500, 500);
    await flushPointerEffects();
    expectLocation(popup, { x: 500, y: 500 });

    // The focus open commits and is relayed; the Positioner attaches later (on Server, a round trip after the commit).
    reference.focus();
    await flushPointerEffects();
    popup.attachFloating(element('div', 'floating'));

    expectRect(popup, { x: 10, y: 20, width: 30, height: 40 });
  });

  it('restores the DOM reference when opened by a non-mouse event', async () => {
    const { popup, reference, openWithFocusEvent } = focusApp();

    mouseMove(reference, 500, 500);
    await flushPointerEffects();

    expectLocation(popup, { x: 500, y: 500 });

    await openWithFocusEvent();

    expectRect(popup, { x: 10, y: 20, width: 30, height: 40 });

    mouseMove(document.body, 100, 200);

    mouseMove(reference, 300, 400);
    await flushPointerEffects();

    expectRect(popup, { x: 10, y: 20, width: 30, height: 40 });
  });

  it('port: a move on the reference after a non-mouse open installs no virtual reference, even before the effect re-runs', async () => {
    const { popup, reference, openWithFocusEvent } = focusApp();
    await openWithFocusEvent();
    expect(getSession(popup.token)!.positionReference).toBe(reference);

    mouseMove(reference, 300, 400);

    expect(getSession(popup.token)!.positionReference).toBe(reference);
  });

  it('port: with a mouse the cursor is followed while the floating element stays attached after the close; with a touch only while open', async () => {
    const { popup, reference } = app();
    popup.setOpen(true);
    popup.attachFloating(element('div', 'floating'));
    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    await flushPointerEffects();

    // The floating element stays attached through its exit transition.
    popup.setOpen(false);
    await flushPointerEffects();
    mouseMove(document.body, 300, 300);
    expectLocation(popup, { x: 300, y: 300 });

    reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    await flushPointerEffects();
    mouseMove(document.body, 100, 100);
    expectLocation(popup, { x: 300, y: 300 });
  });

  it('port: disabling while open ignores cursor updates after re-enabling until the floating element unmounts', async () => {
    const state = app();
    await state.toggle();

    state.setEnabled(false);
    state.setEnabled(true);
    await flushPointerEffects();
    mouseMove(state.reference, 500, 500);
    expect(getSession(state.popup.token)!.positionReference).toBe(state.reference);

    await state.toggle();
    mouseMove(state.reference, 500, 500);
    expectLocation(state.popup, { x: 500, y: 500 });
  });

  it('port: a trigger that never enables cursor anchoring leaves the position reference alone, attached or disposed', async () => {
    const popup = harness();
    popup.attachSession();
    const virtualReference = { getBoundingClientRect: () => rectOf(1, 2, 0, 0) };
    const anchored = popup.attachTrigger(element('button'), { trigger: { clientPoint: {} } });
    writePositionReference(popup, virtualReference);
    anchored.dispose();
    expect(getSession(popup.token)!.positionReference).toBeNull();

    writePositionReference(popup, virtualReference);
    const reference = element('button');
    const plain = popup.attachTrigger(reference);
    popup.setOpen(true, 'none', reference.id);
    await flushPointerEffects();
    mouseMove(reference, 50, 60);
    plain.dispose();

    expect(getSession(popup.token)!.positionReference).toBe(virtualReference);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// FloatingDelayGroup (FloatingDelayGroup.test.tsx; FLT-API-16, FLT-ALG-23, FLT-EVT-07, FLT-ANI-01, FLT-EDGE-11/12).
// The Tooltip of the upstream file is a session with one trigger handle that names the provider token; the provider is
// an elementless `provider` handle. Its `useHover` with `delay: () => delayRef.current` is the hover region's, built in
// parallel: `mouseEnter` and `mouseLeave` below stand in for it (they read the group at the event as the hover region
// does, start the timer, and commit the open or close as C# would), until the hover region's merge replaces them with
// `mouseenter` and `mouseleave` events. The group's own half (its readings, the previous member's close, the instant
// phase an open carries) is the module's.
// ---------------------------------------------------------------------------------------------------------------

describe('FloatingDelayGroup', () => {
  const token = 'delay-group';

  beforeEach(() => {
    vi.useFakeTimers();
  });

  interface GroupTooltip {
    readonly popup: PopupHarness;
    readonly reference: HTMLElement;
    trigger: TwinHandle;
    timer: ReturnType<typeof setTimeout> | undefined;
    /** The instant phase each open carried, read when the open was requested. */
    readonly instants: boolean[];
  }

  function provider(delay: { open: number; close: number }, timeoutMs?: number): TwinHandle {
    return attach(
      null,
      JSON.stringify({ provider: { token, delayOpen: delay.open, delayClose: delay.close, timeout: timeoutMs ?? null } }),
      createFakeTwin().twin,
    );
  }

  function memberOptions(): Partial<InteractionsOptions> {
    return { trigger: { hover: { delayGroupToken: token } } };
  }

  function tooltip(label: string): GroupTooltip {
    const popup = harness();
    popup.attachSession();
    const reference = element('button', `reference-${label}`);
    const trigger = popup.attachTrigger(reference, memberOptions());
    return { popup, reference, trigger, timer: undefined, instants: [] };
  }

  const recordOf = (tip: GroupTooltip) => getSession(tip.popup.token) as Parameters<typeof delayGroupInstantPhase>[0];

  function mouseEnter(tip: GroupTooltip) {
    clearTimeout(tip.timer);
    const open = () => {
      tip.instants.push(delayGroupInstantPhase(recordOf(tip), token));
      tip.popup.setOpen(true, 'trigger-hover', tip.reference.id);
    };
    const delay = readDelayGroup(token)?.delayOpen ?? 0;
    if (delay) {
      tip.timer = setTimeout(open, delay);
    } else {
      open();
    }
  }

  function mouseLeave(tip: GroupTooltip) {
    clearTimeout(tip.timer);
    const close = () => tip.popup.setOpen(false, 'trigger-hover');
    const delay = readDelayGroup(token)?.delayClose ?? 0;
    if (delay) {
      tip.timer = setTimeout(close, delay);
    } else {
      close();
    }
  }

  async function advance(ms: number) {
    await vi.advanceTimersByTimeAsync(ms);
    await flushPointerEffects();
  }

  it('groups delays correctly', async () => {
    provider({ open: 1000, close: 200 });
    const one = tooltip('one');
    const two = tooltip('two');
    const three = tooltip('three');

    mouseEnter(one);

    await advance(1);

    expect(one.popup.open).toBe(false);

    await advance(999);

    expect(one.popup.open).toBe(true);

    mouseEnter(two);

    await advance(1);

    expect(one.popup.open).toBe(false);
    expect(two.popup.open).toBe(true);

    mouseEnter(three);

    await advance(1);

    expect(two.popup.open).toBe(false);
    expect(three.popup.open).toBe(true);

    mouseLeave(three);

    await advance(1);

    expect(three.popup.open).toBe(true);

    await advance(199);

    expect(three.popup.open).toBe(false);

    // Port (FLT-EVT-07, FLT-ANI-01): each previous member was closed through its Root's twin, reason `none`, no event,
    // with the instant phase; the opens that took over carried it, the first did not.
    for (const previous of [one, two]) {
      expect(previous.popup.requests.map((request) => request.payload)).toEqual([
        { open: false, reason: 'none', event: null, triggerId: null, instant: true },
      ]);
    }
    expect([...one.instants, ...two.instants, ...three.instants]).toEqual([false, true, true]);
  });

  it('timeoutMs', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');
    const three = tooltip('three');

    mouseEnter(one);

    await advance(1000);

    mouseLeave(one);

    expect(one.popup.open).toBe(true);

    await advance(499);

    expect(one.popup.open).toBe(false);

    mouseEnter(two);

    await advance(1);

    expect(two.popup.open).toBe(true);

    mouseEnter(three);

    await advance(1);

    expect(two.popup.open).toBe(false);
    expect(three.popup.open).toBe(true);

    mouseLeave(three);

    await advance(1);

    expect(three.popup.open).toBe(true);

    await advance(99);

    expect(three.popup.open).toBe(false);
  });

  it('resets the instant phase after Strict Mode replays the lifecycle effects', async () => {
    // Restated (ADR 06 Amendments 2026-10-18 rule 2): React's replay of the mount effects is each member's trigger handle
    // disposed twice and attached again to the same element before the hover. Base UI's `data-instant-phase` on the
    // second trigger is the instant phase its open carried; after its close, the trigger's own phase is C#'s (from the
    // hover region's close request), and the group's half is the phase every member's next open carries.
    provider({ open: 1000, close: 0 }, 50);
    const one = tooltip('one');
    const two = tooltip('two');
    for (const tip of [one, two]) {
      tip.trigger.dispose();
      tip.trigger.dispose();
      tip.trigger = tip.popup.attachTrigger(tip.reference, memberOptions());
    }

    mouseEnter(one);
    await advance(1000);

    mouseEnter(two);
    await advance(1);

    expect(two.instants).toEqual([true]);

    mouseLeave(two);
    await flushPointerEffects();
    expect(delayGroupInstantPhase(recordOf(one), token)).toBe(true);
    await advance(50);

    expect(delayGroupInstantPhase(recordOf(one), token)).toBe(false);
    expect(readDelayGroup(token)).toEqual({ delayOpen: 1000, delayClose: 0 });
  });

  it('keeps the active context when an inactive consumer unmounts', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');
    const three = tooltip('three');

    mouseEnter(one);

    await advance(1000);

    expect(one.popup.open).toBe(true);

    two.popup.dispose();
    expect(getSession(two.popup.token)).toBeUndefined();

    mouseEnter(three);

    await advance(1);

    expect(one.popup.open).toBe(false);
    expect(three.popup.open).toBe(true);
  });

  it('keeps the timeout active when the last closed consumer unmounts', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');

    mouseEnter(one);

    await advance(1000);

    mouseLeave(one);

    await advance(100);

    expect(one.popup.open).toBe(false);

    one.popup.dispose();
    expect(getSession(one.popup.token)).toBeUndefined();
    // Port: the group's half, the warm delay the next hover reads (FLT-EDGE-11).
    expect(readDelayGroup(token)).toEqual({ delayOpen: 0, delayClose: 100 });

    mouseEnter(two);

    await advance(1);

    expect(two.popup.open).toBe(true);
  });

  it('does not re-render unrelated consumers', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');
    const three = tooltip('three');

    mouseEnter(one);

    await advance(1000);

    mouseLeave(one);

    expect(one.popup.open).toBe(true);

    await advance(499);

    expect(one.popup.open).toBe(false);

    mouseEnter(two);

    await advance(1);

    expect(two.popup.open).toBe(true);
    // Port: the render counts are React's (FLT-ALG-23's note); a member's state lives in its controller and the group,
    // and nothing reaches the twin of a member the change does not concern.
    expect(three.popup.requests).toEqual([]);
  });

  it('port: a provider holds its group from its first attach to its last dispose, and a trigger without one reads none', () => {
    const first = provider({ open: 1000, close: 200 });
    const second = provider({ open: 1000, close: 200 });

    expect(readDelayGroup(token)).toEqual({ delayOpen: 1000, delayClose: 200 });
    expect(readDelayGroup('another-provider')).toBeNull();
    expect(readDelayGroup(null)).toBeNull();

    first.dispose();
    first.dispose();
    expect(readDelayGroup(token)).toEqual({ delayOpen: 1000, delayClose: 200 });

    second.dispose();
    expect(readDelayGroup(token)).toBeNull();
  });

  it('port: the group resets to the provider delay timeoutMs after its last member closed', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');

    mouseEnter(one);
    await advance(1000);
    mouseLeave(one);
    await advance(100);

    expect(readDelayGroup(token)).toEqual({ delayOpen: 0, delayClose: 100 });
    expect(delayGroupInstantPhase(recordOf(two), token)).toBe(true);
    expect(delayGroupInstantPhase(recordOf(one), token)).toBe(false);

    await advance(499);
    expect(readDelayGroup(token)?.delayOpen).toBe(0);

    await advance(1);
    expect(readDelayGroup(token)).toEqual({ delayOpen: 1000, delayClose: 100 });
    expect(delayGroupInstantPhase(recordOf(two), token)).toBe(false);
  });

  it('port: a provider delay change keeps the open delay at 0 while a member is current and adopts the new close delay; with none it replaces the delay', async () => {
    const handle = provider({ open: 1000, close: 100 });
    const one = tooltip('one');
    const update = (open: number, close: number) =>
      handle.update(JSON.stringify({ provider: { token, delayOpen: open, delayClose: close, timeout: null } }));

    update(800, 50);
    expect(readDelayGroup(token)).toEqual({ delayOpen: 800, delayClose: 50 });

    mouseEnter(one);
    await advance(800);
    expect(one.popup.open).toBe(true);

    update(600, 300);
    expect(readDelayGroup(token)).toEqual({ delayOpen: 0, delayClose: 300 });

    mouseLeave(one);
    await advance(300);
    expect(one.popup.open).toBe(false);
    expect(readDelayGroup(token)).toEqual({ delayOpen: 600, delayClose: 300 });
  });

  it('port: disposing the current member while its popup is open clears the group at once', async () => {
    provider({ open: 1000, close: 100 }, 500);
    const one = tooltip('one');
    const two = tooltip('two');

    mouseEnter(one);
    await advance(1000);
    expect(readDelayGroup(token)?.delayOpen).toBe(0);
    expect(delayGroupInstantPhase(recordOf(two), token)).toBe(true);

    one.trigger.dispose();

    expect(readDelayGroup(token)).toEqual({ delayOpen: 1000, delayClose: 100 });
    expect(delayGroupInstantPhase(recordOf(two), token)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The hovered line (utils/popups/inlineRect.test.ts, its first six titles; PSH-PTR-08, PSH-PTR-29). Upstream calls the
// trigger props' handlers with a fake event over a ref; here a PreviewCard trigger handle with `hoveredLine` receives
// the events, the record is the session's, read through `readHoveredLine`, and `updateHoveredLine` is
// `updateInlineRectCoords`. The open the record is recomputed before (`recordHoveredLineBeforeOpen`) is the hover
// region's, proven when it is merged.
// ---------------------------------------------------------------------------------------------------------------

describe('inlineRect', () => {
  type RectLike = { left: number; top: number; right: number; bottom: number; width: number; height: number };

  const twoLines: RectLike[] = [
    { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 },
    { left: 0, top: 20, right: 10, bottom: 30, width: 10, height: 10 },
  ];

  function popupWithSession(): PopupHarness {
    const popup = harness();
    popup.attachSession();
    return popup;
  }

  function createTrigger(popup: PopupHarness, rects: RectLike[] | (() => RectLike[]), hoveredLine = true): HTMLElement {
    const trigger = element('span');
    Object.defineProperty(trigger, 'getClientRects', {
      value: () => (typeof rects === 'function' ? rects() : rects),
    });
    popup.attachTrigger(trigger, { trigger: { hoveredLine } });
    return trigger;
  }

  function mouse(trigger: Element, type: 'mouseenter' | 'mousemove', clientX: number, clientY: number) {
    trigger.dispatchEvent(new MouseEvent(type, { bubbles: type === 'mousemove', clientX, clientY }));
  }

  const hoveredLine = (popup: PopupHarness) => readHoveredLine(getSession(popup.token)!);

  it('clears stored coords on focus', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);
    mouse(trigger, 'mousemove', 2, 3);
    expect(hoveredLine(popup)).toEqual({ x: 2, y: 3, lineIndex: 0, element: trigger });

    trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(hoveredLine(popup)).toBeUndefined();
  });

  it('stores undefined when the trigger does not wrap', () => {
    const popup = popupWithSession();
    let rects = twoLines;
    const trigger = createTrigger(popup, () => rects);
    mouse(trigger, 'mousemove', 1, 1);
    expect(hoveredLine(popup)).toEqual({ x: 1, y: 1, lineIndex: 0, element: trigger });

    rects = [{ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }];
    mouse(trigger, 'mousemove', 5, 5);

    expect(hoveredLine(popup)).toBeUndefined();
  });

  it('updates stored coords on mouse move while closed', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);

    mouse(trigger, 'mousemove', 5, 25);

    expect(hoveredLine(popup)).toEqual({ x: 5, y: 25, lineIndex: 1, element: trigger });
  });

  it('does not update stored coords on mouse move while open', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);
    mouse(trigger, 'mousemove', 1, 1);
    popup.setOpen(true, 'trigger-hover', trigger.id);

    mouse(trigger, 'mousemove', 5, 25);

    expect(hoveredLine(popup)).toEqual({ x: 1, y: 1, lineIndex: 0, element: trigger });
  });

  it('does not update stored coords on mouse enter while open', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);
    mouse(trigger, 'mouseenter', 1, 1);
    expect(hoveredLine(popup)).toEqual({ x: 1, y: 1, lineIndex: 0, element: trigger });
    popup.setOpen(true, 'trigger-hover', trigger.id);

    mouse(trigger, 'mouseenter', 5, 25);

    expect(hoveredLine(popup)).toEqual({ x: 1, y: 1, lineIndex: 0, element: trigger });
  });

  it('updates stored coords from a native mouse event while open', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);
    mouse(trigger, 'mousemove', 1, 1);
    popup.setOpen(true, 'trigger-hover', trigger.id);

    updateHoveredLine(getSession(popup.token)!, trigger, 5, 25);

    expect(hoveredLine(popup)).toEqual({ x: 5, y: 25, lineIndex: 1, element: trigger });
  });

  // ADR 04 Amendments 2026-10-29, design point 11.2 of M4 track 7 (PRV-STA-13 (d), PRV-ANI-04; PreviewCardStore.ts's unmount
  // reset): the root sends `mounted` from its commit path, and the session clears its record when it goes true → false.
  it('port: the session clears the hovered line when its mounted input goes from true to false', () => {
    const popup = popupWithSession();
    const trigger = createTrigger(popup, twoLines);
    popup.updateSession({ session: { mounted: true } });
    mouse(trigger, 'mousemove', 5, 25);
    expect(hoveredLine(popup)).toEqual({ x: 5, y: 25, lineIndex: 1, element: trigger });

    popup.updateSession({ session: { mounted: true } });
    expect(hoveredLine(popup)).toBeDefined();

    popup.updateSession({ session: { mounted: false } });
    expect(hoveredLine(popup)).toBeUndefined();
  });

  it('port: the record is the session\'s: a trigger records only with hoveredLine, and moves on a trigger the popup is not open by replace it', () => {
    const popup = popupWithSession();
    const first = createTrigger(popup, twoLines);
    const second = createTrigger(popup, twoLines);
    const plain = createTrigger(popup, twoLines, false);
    mouse(first, 'mousemove', 5, 5);
    expect(hoveredLine(popup)).toEqual({ x: 5, y: 5, lineIndex: 0, element: first });

    popup.setOpen(true, 'trigger-hover', first.id);
    mouse(second, 'mousemove', 5, 25);
    expect(hoveredLine(popup)).toEqual({ x: 5, y: 25, lineIndex: 1, element: second });

    mouse(plain, 'mousemove', 1, 1);
    expect(hoveredLine(popup)).toEqual({ x: 5, y: 25, lineIndex: 1, element: second });
  });
});
// #endregion pointer tests

// ContextMenu's anchor (ADR 04 Amendments 2026-11-03 (4); CTX-STA-04), M5 track 2: the `context-menu` module sets a session's
// position reference to a 0 × 0 rect at a point, or the origin rect before any gesture; the Positioner's explicit anchor
// keeps precedence (FLT-API-11) through `positioning`, which follows the session's reference.
describe('setSessionPositionReference', () => {
  it('port: the setter anchors a session to a 0 × 0 rect at a point, and null clears it; an unknown token is ignored', () => {
    const popup = harness();
    popup.attachSession();
    const session = getSession(popup.token)!;

    setSessionPositionReference(popup.token, { x: 10, y: 20, width: 0, height: 0 });

    const rect = session.positionReference?.getBoundingClientRect();
    expect([rect?.x, rect?.y, rect?.width, rect?.height, rect?.left, rect?.top, rect?.right, rect?.bottom]).toEqual([10, 20, 0, 0, 10, 20, 10, 20]);

    setSessionPositionReference(popup.token, null);
    expect(session.positionReference).toBeNull();
    setSessionPositionReference('no-such-token', { x: 1, y: 1, width: 0, height: 0 });
  });
});

// The platform flags (ADR 04 Amendments 2026-11-04, design point 4, settled by the orchestrator 2026-11-04; MNU-A11Y-01):
// C# reads the VoiceOver hint and macOS once per circuit or runtime, for the attributes it renders that depend on them.
// ADR 04 Amendments 2026-12-24, "the keys behind a popup's Close": in Base UI the popup is closed by the next key, which meets what the focus went back
// to. On Server it met the Close of the popup that was about to go.
describe("the keys behind a click in a popup, on Server", () => {
  const clicked = async (label: string) => {
    const popup = harness({ channelAnswers: true });
    popup.attachSession();
    const button = element('button');
    popup.attachTrigger(button, { trigger: { click: {} } });
    popup.setOpen(true, 'trigger-press', button.id);
    const floating = element('div');
    floating.setAttribute('data-open', '');
    floating.innerHTML = '<button _bl_7="">Close</button><button>Other</button><button id="own">Own</button>';
    popup.attachFloating(floating, { closeParts: '7 #own' });
    const pressed = Array.from(floating.children).find((child) => child.textContent === label) as HTMLElement;
    pressed.focus();
    popup.line.set('slow');
    pressed.click();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const heard: string[] = [];
    document.body.addEventListener('keydown', ({ key, target }) => heard.push(`${key} on ${(target as Element).textContent || 'the trigger'}`), { once: true });
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    pressed.dispatchEvent(key);
    return { popup, button, floating, heard, held: key.defaultPrevented };
  };

  it.each(['Close', 'Own'])('port: wait for the close behind a click on %s, and act where the focus has gone', async (label) => {
    const { popup, button, floating, heard, held } = await clicked(label);
    expect([held, heard]).toEqual([true, []]);

    popup.setOpen(false, 'close-press');
    popup.line.set('up');
    floating.remove();
    button.focus();
    await vi.waitFor(() => expect(heard).toEqual(['Enter on the trigger']));
  });

  it('port: go on in the popup behind a click on Close the application refuses', async () => {
    const { popup, heard } = await clicked('Close');
    popup.line.set('up');
    await vi.waitFor(() => expect(heard).toEqual(['Enter on Close']));
  });

  it('port: act at once behind a click on another button', async () => {
    const { heard, held } = await clicked('Other');
    expect([held, heard]).toEqual([false, ['Enter on Other']]);
  });

  // The application's answer to the click took the popup away, and the answer to the question behind it never comes.
  it.each([null, 'Enter'])('port: end once the popup a click on Close took away has let go of its handles, with %s pressed meanwhile', async (behind) => {
    vi.useFakeTimers();
    const popup = harness({ channelAnswers: true });
    popup.attachSession();
    popup.setOpen(true, 'none');
    const floating = element('div');
    floating.setAttribute('data-open', '');
    floating.innerHTML = '<button _bl_7="">Close</button>';
    popup.attachFloating(floating, { closeParts: '7' });
    const close = floating.firstElementChild as HTMLElement;
    const heard: string[] = [];
    document.body.addEventListener('keydown', ({ key, target }) => heard.push(`${key} on ${(target as Element).localName}`));
    const keyOn = (target: Element, key: string): boolean => !target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    close.focus();
    popup.line.set('down');
    close.click();
    await vi.advanceTimersByTimeAsync(30);
    popup.line.set('up');
    if (behind !== null) {
      expect(keyOn(close, behind)).toBe(true);
    }
    await vi.advanceTimersByTimeAsync(70);
    floating.remove();
    popup.dispose();
    await vi.advanceTimersByTimeAsync(100);

    expect(heard).toEqual(behind === null ? [] : ['Enter on body']);
    expect(keyOn(document.body, 'End')).toBe(false);
  });

  // The popup does not know what the application opened it with, a button of its own. The focus is back there a frame or two before the keys run.
  it.each(['taken away', 'closed'])('port: run before the next key on the button the application opened the popup with, which has the focus back once the popup is %s', async (how) => {
    vi.useFakeTimers();
    const opener = element('button');
    const popup = harness({ channelAnswers: true });
    popup.attachSession();
    popup.setOpen(true, 'none');
    const floating = element('div');
    floating.setAttribute('data-open', '');
    floating.innerHTML = '<button _bl_7="">Close</button>';
    popup.attachFloating(floating, { closeParts: '7' });
    const close = floating.firstElementChild as HTMLElement;
    const heard: string[] = [];
    opener.addEventListener('keydown', ({ key }) => heard.push(key));
    const keyOn = (target: Element, key: string): boolean => !target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    close.focus();
    popup.line.set('down');
    close.click();
    expect(keyOn(close, 'End')).toBe(true);
    popup.line.set('up');
    if (how === 'closed') {
      popup.setOpen(false, 'close-press');
      floating.removeAttribute('data-open');
      floating.setAttribute('data-ending-style', '');
      await vi.advanceTimersByTimeAsync(100);
      floating.hidden = true;
    } else {
      floating.remove();
      popup.dispose();
    }
    opener.focus();
    keyOn(opener, 'Home');
    await vi.advanceTimersByTimeAsync(200);

    expect(heard).toEqual(['End', 'Home']);
    expect(keyOn(opener, 'End')).toBe(false);
  });
});

// ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": on a Mac, Option+Tab moves the focus too, except in Firefox, and in Safari it is
// the key that reaches a button. It dropped the choice that waited before it.
// ADR 04 Amendments 2026-12-24, "a key that is run again on a checkbox is the checkbox's".
describe('a key that waited, run on a control that takes no text', () => {
  const inputOf = (type: string) => Object.assign(document.createElement('input'), { type });
  const keys = (...names: string[]) => names.map((name) => new KeyboardEvent('keydown', { key: name, code: name === ' ' ? 'Space' : name }));
  let edits: string[] = [];

  // Chromium's edit command writes into the field that had the caret last, which jsdom has no command for.
  beforeEach(() => {
    edits = [];
    Object.assign(document, {
      queryCommandSupported: () => true,
      execCommand: (command: string) => {
        edits.push(command);
        return true;
      },
    });
  });
  afterEach(() => {
    delete (document as Partial<Document>).execCommand;
    delete (document as Partial<Document>).queryCommandSupported;
    document.body.replaceChildren();
  });

  it.each(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image'])('port: on a %s a letter, Backspace, Delete and Home edit no field', async (type) => {
    const control = inputOf(type);
    document.body.append(control);
    control.focus();

    runKeysAtFocus(document, keys('a', 'Backspace', 'Delete', 'Home'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(edits).toEqual([]);
  });

  it.each([
    ['checkbox', ' ', 1],
    ['radio', ' ', 1],
    ['checkbox', 'Enter', 0],
    ['submit', ' ', 1],
    ['submit', 'Enter', 1],
  ])('port: a %s hears %o as from the keyboard: %i click', async (type, name, clicks) => {
    const control = inputOf(type);
    const heard = vi.fn((event: Event) => event.preventDefault());
    control.addEventListener('click', heard);
    document.body.append(control);
    control.focus();

    runKeysAtFocus(document, keys(name));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([heard.mock.calls.length, edits]).toEqual([clicks, []]);
  });

  const run = async (from: string, ...names: string[]): Promise<void> => {
    document.getElementById(from)!.focus();
    runKeysAtFocus(document, keys(...names));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it.each(['Enter', ' '])('port: %o opens a summary\'s details, once', async (name) => {
    document.body.innerHTML = '<details><summary id="more" tabindex="0">More</summary>x</details>';
    const clicked = vi.fn();
    document.getElementById('more')!.addEventListener('click', clicked);

    await run('more', name);

    expect([clicked.mock.calls.length, document.querySelector('details')!.open]).toEqual([1, true]);
  });

  it('port: Enter and Space do nothing on a summary that opens no details', { tags: ['coverage'] }, async () => {
    document.body.innerHTML = '<details><summary>More</summary><summary id="second" tabindex="0">x</summary></details>';
    const clicked = vi.fn();
    document.getElementById('second')!.addEventListener('click', clicked);

    await run('second', 'Enter', ' ');

    expect(clicked).not.toHaveBeenCalled();
  });

  // `setSelectionRange` throws in an input without a selection, and `setRangeText` too, where the browser has no edit command.
  it.each(['email', 'number', 'date'])('port: Home, End and an edit in a field of type %s keep the keys behind them', async (type) => {
    delete (document as Partial<Document>).execCommand;
    const field = inputOf(type);
    const heard: string[] = [];
    field.addEventListener('keydown', ({ key }) => heard.push(key));
    document.body.append(field);
    field.id = 'field';

    await run('field', 'Home', 'End', 'x', 'Backspace', 'ArrowLeft', 'Escape');

    expect(heard).toEqual(['Home', 'End', 'x', 'Backspace', 'ArrowLeft', 'Escape']);
  });

  it.each(['email', 'number'])('port: Home, End and the arrows move the caret of a field of type %s through the browser\'s selection', async (type) => {
    const modify = vi.fn();
    const spy = vi.spyOn(document, 'getSelection').mockReturnValue({ modify } as unknown as Selection);
    const field = inputOf(type);
    document.body.append(field);
    field.id = 'field';

    await run('field', 'Home', 'End', 'ArrowLeft', 'ArrowRight');
    spy.mockRestore();

    expect(modify.mock.calls).toEqual([
      ['move', 'backward', 'lineboundary'],
      ['move', 'forward', 'lineboundary'],
      ['move', 'left', 'character'],
      ['move', 'right', 'character'],
    ]);
  });

  // What Chromium does with these keys, measured on 2026-12-29: the focus, a click, then `input` and `change`.
  it.each([
    ['one', 'ArrowDown', 'three'],
    ['one', 'ArrowRight', 'three'],
    ['three', 'ArrowDown', 'one'],
    ['one', 'ArrowUp', 'three'],
    ['three', 'ArrowLeft', 'one'],
  ])('port: from the radio %s of a group %s chooses %s, past a disabled one, another group and another form', async (from, name, to) => {
    document.body.innerHTML = `<input type="radio" name="a" id="one"><input type="radio" name="a" id="two" disabled><input type="radio" name="b" id="other">
      <form><input type="radio" name="a" id="inForm"></form><input type="radio" name="a" id="three">`;
    const heard: string[] = [];
    for (const type of ['focus', 'click', 'input', 'change']) {
      document.getElementById(to)!.addEventListener(type, () => heard.push(type));
    }

    await run(from, name);

    expect([document.activeElement!.id, [...document.querySelectorAll('input:checked')].map(({ id }) => id), heard]).toEqual([to, [to], ['focus', 'click', 'input', 'change']]);
  });

  /** Runs a key in another engine's page: the platform is read as the module loads. */
  const runIn = async (flags: Partial<Record<'webkit' | 'gecko' | 'blink', boolean>>, id: string, name: string): Promise<void> => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { webkit: false, gecko: false, blink: false, ...flags } } };
    });
    const { runKeysAtFocus: runThere } = await import('./interactions');
    vi.doUnmock('./platform');
    document.getElementById(id)!.focus();
    runThere(document, [new KeyboardEvent('keydown', { key: name })]);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  // Measured with real keys on 2026-12-30.
  it.each([
    ['Chromium', { blink: true }, 'ArrowLeft', 'three'],
    ['Chromium', { blink: true }, 'ArrowRight', 'one'],
    ['Chromium', { blink: true }, 'ArrowDown', 'three'],
    ['Firefox', { gecko: true }, 'ArrowLeft', 'three'],
    ['Firefox', { gecko: true }, 'ArrowRight', 'one'],
    ['Safari', { webkit: true }, 'ArrowLeft', 'one'],
    ['Safari', { webkit: true }, 'ArrowRight', 'three'],
  ])('port: right to left in %s (%o), %s chooses the radio %s, from the second one of three', async (_, flags, name, to) => {
    document.body.innerHTML = '<div style="direction: rtl"><input type="radio" name="a" id="one"><input type="radio" name="a" id="two" checked><input type="radio" name="a" id="three"></div>';

    await runIn(flags, 'two', name);

    expect([document.activeElement!.id, document.querySelector('input:checked')!.id]).toEqual([to, to]);
  });

  // A slider with `step="any"` has no step of its own, except in Firefox, where it is 1. Measured with real keys on 2026-12-30.
  it.each([
    ['Chromium', { blink: true }, 'PageUp', 'ltr', '0.3'],
    ['Chromium', { blink: true }, 'PageDown', 'ltr', '0.1'],
    ['Chromium', { blink: true }, 'ArrowUp', 'ltr', '0.21'],
    ['Chromium', { blink: true }, 'ArrowLeft', 'ltr', '0.19'],
    ['Chromium', { blink: true }, 'ArrowRight', 'rtl', '0.19'],
    ['Firefox', { gecko: true }, 'PageUp', 'ltr', '1'],
    ['Firefox', { gecko: true }, 'PageDown', 'ltr', '0'],
    ['Firefox', { gecko: true }, 'ArrowUp', 'ltr', '1'],
    ['Firefox', { gecko: true }, 'ArrowRight', 'rtl', '0'],
    ['Safari', { webkit: true }, 'PageUp', 'ltr', '0.3'],
    ['Safari', { webkit: true }, 'ArrowDown', 'ltr', '0.19'],
    ['Safari', { webkit: true }, 'ArrowRight', 'rtl', '0.21'],
  ])('port: on a slider without a step in %s (%o), %s in a page %s takes 0.2 of 0 to 1 to %s', async (_, flags, name, direction, expected) => {
    document.body.innerHTML = `<input id="field" type="range" min="0" max="1" step="any" value="0.2" style="direction: ${direction}">`;

    await runIn(flags, 'field', name);

    expect((document.getElementById('field') as HTMLInputElement).value).toBe(expected);
  });

  // A fraction: Firefox goes to the next number it counts from `min`, or from the value in the markup. Measured with real keys on 2026-12-30.
  it.each([
    ['Chromium', { blink: true }, 'min="1"', '1.5', 'ArrowUp', '2.5'],
    ['Safari', { webkit: true }, 'min="1"', '1.5', 'ArrowUp', '2.5'],
    ['Firefox', { gecko: true }, 'min="1"', '1.5', 'ArrowUp', '2'],
    ['Chromium', { blink: true }, 'min="1"', '1.5', 'ArrowDown', '1'],
    ['Firefox', { gecko: true }, 'min="1"', '1.5', 'ArrowDown', '1'],
    ['Chromium', { blink: true }, '', '1.5', 'ArrowUp', '2.5'],
    ['Firefox', { gecko: true }, '', '1.5', 'ArrowUp', '2.5'],
    ['Firefox', { gecko: true }, 'min="0" max="1"', '0.2', 'ArrowUp', '1'],
    ['Chromium', { blink: true }, '', '1.1', 'ArrowDown', '0.1'],
    ['Firefox', { gecko: true }, '', '0.1', 'ArrowUp', '1.1'],
    ['Firefox', { gecko: true }, 'min="0"', '0.1', 'ArrowDown', '0'],
    ['Chromium', { blink: true }, 'max="5.5"', '8', 'ArrowDown', '5.5'],
    ['Firefox', { gecko: true }, 'max="5.5"', '8', 'ArrowDown', '5'],
    ['Safari', { webkit: true }, 'min="1"', '0.1', 'ArrowUp', '1'],
    // 2.01 - 0.01 and 4.1 - 0.1 are a little less than 2 and 4 in binary fractions.
    ['Chromium', { blink: true }, 'min="0.01" max="2.01"', '1.01', 'ArrowUp', '2.01'],
    ['Firefox', { gecko: true }, 'min="0.01" max="2.01"', '1.01', 'ArrowUp', '2.01'],
    ['Safari', { webkit: true }, 'min="0.1" max="4.1"', '3.1', 'ArrowUp', '4.1'],
    ['Firefox', { gecko: true }, 'min="0.01"', '2.01', 'ArrowUp', '3.01'],
    ['Firefox', { gecko: true }, 'min="0.01"', '2.01', 'ArrowDown', '1.01'],
  ])('port: a number without a step in %s (%o, %s) goes from %s, with %s, to %s', async (_, flags, attributes, value, name, expected) => {
    document.body.innerHTML = `<input id="field" type="number" step="any" ${attributes} value="${value}">`;

    await runIn(flags, 'field', name);

    expect((document.getElementById('field') as HTMLInputElement).value).toBe(expected);
  });

  it('port: an arrow leaves the only radio of a group as it is', { tags: ['coverage'] }, async () => {
    document.body.innerHTML = '<input type="radio" name="a" id="one"><input type="radio" name="b" id="two">';

    await run('one', 'ArrowDown', 'ArrowUp');

    expect([document.activeElement!.id, document.querySelector('input:checked')]).toEqual(['one', null]);
  });

  it.each([
    ['number', '', '1', 'ArrowUp', '2'],
    ['number', '', '1', 'ArrowDown', '0'],
    ['number', 'max="1"', '1', 'ArrowUp', null],
    ['number', 'readonly', '1', 'ArrowUp', null],
    // Every Blazor InputNumber has no step of its own. The three browsers agree on a whole number, and on an empty field.
    ['number', 'step="any"', '5', 'ArrowUp', '6'],
    ['number', 'step="any"', '5', 'ArrowDown', '4'],
    ['number', 'step="any"', '0', 'ArrowDown', '-1'],
    ['number', 'step="any"', '', 'ArrowUp', '1'],
    ['number', 'step="any"', '', 'ArrowDown', '-1'],
    ['number', 'step="any" max="5"', '5', 'ArrowUp', null],
    ['number', 'step="any" min="0"', '0', 'ArrowDown', null],
    ['number', 'step="any" min="3"', '', 'ArrowUp', '3'],
    ['number', 'step="any" max="2"', '5', 'ArrowDown', '2'],
    ['number', 'step="any" max="2"', '5', 'ArrowUp', null],
    ['number', 'step="any" readonly', '5', 'ArrowUp', null],
    ['range', '', '50', 'ArrowUp', '51'],
    ['range', '', '50', 'ArrowRight', '51'],
    ['range', 'step="7"', '49', 'ArrowLeft', '42'],
    ['range', '', '50', 'Home', '0'],
    ['range', '', '50', 'End', '100'],
    ['range', '', '100', 'End', null],
    ['range', '', '50', 'PageUp', '60'],
    ['range', 'max="5"', '2', 'PageDown', '1'],
    // The arrow is the month's there, which no script can tell the field.
    ['date', '', '2026-05-10', 'ArrowUp', null],
  ])('port: in a %s input (%s) at %s, %s gives %s', async (type, attributes, value, name, expected) => {
    document.body.innerHTML = `<input id="field" type="${type}" ${attributes} value="${value}">`;
    const field = document.getElementById('field') as HTMLInputElement;
    const heard: string[] = [];
    for (const event of ['input', 'change']) {
      field.addEventListener(event, () => heard.push(`${event} ${field.value}`));
    }

    await run('field', name);

    expect([field.value, heard]).toEqual(expected === null ? [value, []] : [expected, [`input ${expected}`, `change ${expected}`]]);
  });
});

// Measured on 2026-12-30: `execCommand` fires a `beforeinput` in WebKit 27.2, and none in Chromium 156 and Firefox 157.
describe('the edit of a key that waited', () => {
  const EDITS: Readonly<Record<string, string>> = { insertText: 'insertText', delete: 'deleteContentBackward', forwardDelete: 'deleteContentForward' };
  let ended = new AbortController();
  beforeEach(() => {
    ended = new AbortController();
  });
  afterEach(() => {
    ended.abort();
    delete (document as Partial<Document>).execCommand;
    delete (document as Partial<Document>).queryCommandSupported;
    document.body.replaceChildren();
  });

  async function fieldIn(engine: 'blink' | 'gecko' | 'webkit') {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit: false, blink: false, gecko: false, [engine]: true } } };
    });
    const { keptKeyOf, keptTextOf, runKeyBehindEscape } = await import('./interactions');
    vi.doUnmock('./platform');
    Object.assign(document, {
      queryCommandSupported: () => true,
      execCommand: (command: string, _: boolean, data: string | null = null) => {
        const field = document.activeElement as HTMLInputElement;
        const init = { inputType: EDITS[command]!, data, bubbles: true, cancelable: true };
        if (field.readOnly || (engine === 'webkit' && !field.dispatchEvent(new InputEvent('beforeinput', init)))) {
          return false;
        }
        const caret = field.selectionStart!;
        field.setRangeText(data ?? '', command === 'delete' ? caret - 1 : caret, command === 'forwardDelete' ? caret + 1 : caret, 'end');
        return field.dispatchEvent(new InputEvent('input', { ...init, cancelable: false }));
      },
    });
    const field = document.createElement('input');
    field.value = 'abc';
    document.body.append(field);
    field.focus();
    field.setSelectionRange(2, 2);
    const heard: string[] = [];
    for (const type of ['beforeinput', 'input']) {
      document.body.addEventListener(type, (event) => heard.push(`${type} ${(event as InputEvent).inputType} ${(event as InputEvent).data} ${field.value}`), { signal: ended.signal });
    }
    return {
      field,
      heard,
      run: (...names: string[]) => names.forEach((name) => runKeyBehindEscape(document, keptKeyOf(new KeyboardEvent('keydown', { key: name })))),
      insert: (text: string) => runKeyBehindEscape(document, keptTextOf(text).key),
    };
  }

  it.each(['blink', 'gecko', 'webkit'] as const)('port: a field hears of it as of typing, with one beforeinput ahead of it, in %s', async (engine) => {
    const { field, heard, run, insert } = await fieldIn(engine);

    run('x', 'Backspace', 'Delete');
    insert('yz');

    expect([field.value, heard]).toEqual([
      'abyz',
      [
        'beforeinput insertText x abc',
        'input insertText x abxc',
        'beforeinput deleteContentBackward null abxc',
        'input deleteContentBackward null abc',
        'beforeinput deleteContentForward null abc',
        'input deleteContentForward null ab',
        'beforeinput insertText yz ab',
        'input insertText yz abyz',
      ],
    ]);
  });

  it.each(['blink', 'gecko', 'webkit'] as const)('port: a listener that prevents the beforeinput stops it, in %s', async (engine) => {
    const { field, run, insert } = await fieldIn(engine);
    field.addEventListener('beforeinput', (event) => event.preventDefault());

    run('x', 'Backspace', 'Delete');
    insert('yz');

    expect(field.value).toBe('abc');
  });

  it('port: a read-only field hears of none', { tags: ['coverage'] }, async () => {
    const { field, heard, run, insert } = await fieldIn('blink');
    field.readOnly = true;

    run('x', 'Backspace');
    insert('yz');

    expect([field.value, heard]).toEqual(['abc', []]);
  });
});

describe('behindEscapeKindOf', () => {
  it.each([
    ['Safari on a Mac', { mac: true, webkit: true }, 'keep'],
    ['Chrome on a Mac', { mac: true, blink: true }, 'keep'],
    ['Firefox on a Mac', { mac: true, gecko: true }, 'leave'],
    ['Chrome on Windows', { windows: true, blink: true }, 'leave'],
  ] as const)('port: Option+Tab in %s: %o, %s', async (_, flags, kind) => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      const { platform } = actual;
      return { ...actual, platform: { ...platform, engine: { ...platform.engine, webkit: false, blink: false, gecko: false, ...flags }, os: { ...platform.os, mac: false, windows: false, ...flags } } };
    });
    const { behindEscapeKindOf } = await import('./interactions');
    vi.doUnmock('./platform');
    const kindOf = (init: KeyboardEventInit) => behindEscapeKindOf(new KeyboardEvent('keydown', { key: 'Tab', ...init }));
    expect([kindOf({ altKey: true }), kindOf({ altKey: true, shiftKey: true }), kindOf({}), kindOf({ altKey: true, ctrlKey: true })]).toEqual([kind, kind, 'keep', 'leave']);
  });

  it("port: the browser's autofill, whose keydown has no key, passes by the keys that wait", async () => {
    const { behindEscapeKindOf } = await import('./interactions');

    expect(behindEscapeKindOf(new Event('keydown') as KeyboardEvent)).toBe('pass');
  });
});

describe('readPlatformFlags', () => {
  it('port: the flags are the platform module\'s VoiceOver hint and macOS, as JSON', async () => {
    const { readPlatformFlags } = (await import('./interactions')) as unknown as { readPlatformFlags(): string };
    const { platform } = await import('./dom');

    expect(JSON.parse(readPlatformFlags())).toMatchObject({ voiceOver: platform.screenReader.voiceOver, mac: platform.os.mac });
  });

  // NUM-STA-19 (UTL-EDGE-04); issue 277 design point 4 (a), granted by the orchestrator 2026-11-18: NumberField's input picks
  // its iOS keyboard from the flag.
  it('port: the flags carry the platform module\'s iOS flag', async () => {
    const { readPlatformFlags } = (await import('./interactions')) as unknown as { readPlatformFlags(): string };
    const { platform } = await import('./dom');

    expect(JSON.parse(readPlatformFlags())).toEqual({ voiceOver: platform.screenReader.voiceOver, mac: platform.os.mac, ios: platform.os.ios });
  });
});

// Menu's additions (M5 track 6; ADR 04 Amendments 2026-11-04 (3)). The hover gates: each menu session keeps
// `hoverEnabled` and `allowMouseEnter` (MenuStore.ts:24, 42), which the popup's pointer move and click, a child menu's open
// and close, the active trigger's move and the unmount set (MenuRoot.tsx:230, 336-339, 640-690; MenuPositioner.tsx:134-140);
// a submenu trigger's hover and a menu popup's hover are off while `hoverEnabled` is (MenuSubmenuTrigger.tsx:177,
// MenuPopup.tsx:123-126), and a submenu trigger with a delay opens only once `allowMouseEnter` is on (MenuSubmenuTrigger.tsx:183).
describe('Menu', () => {
  // A parent menu, open, with its popup; a submenu whose trigger sits in it, hover-opened.
  function menuTree(options: { delayOpen?: number; submenuOpen?: boolean } = {}) {
    const parent = harness({ open: true });
    parent.attachSession();
    const parentPopup = element('div', `${parent.token}-popup`);
    parent.attachFloating(parentPopup, { floating: { hover: null, menu: {} } });
    const submenu = harness({ open: options.submenuOpen === true });
    submenu.attachSession({ session: { parentToken: parent.token } });
    const trigger = document.createElement('div');
    trigger.id = `${submenu.token}-trigger`;
    parentPopup.append(trigger);
    const hover: HoverTestOptions = { mouseOnly: true, move: true, delayClose: 0, requireHoverEnabled: true };
    if (options.delayOpen !== undefined) {
      Object.assign(hover, { delayOpen: options.delayOpen, restMs: options.delayOpen, requireParentMouseEnter: true });
    }
    submenu.attachTrigger(trigger, { trigger: { hover } });
    const popup = element('div', `${submenu.token}-popup`);
    submenu.attachFloating(popup, { floating: { hover: { closeDelay: 0, requireHoverEnabled: true }, menu: { disableHoverOnMove: true } } });
    return { parent, parentPopup, submenu, trigger, popup };
  }

  function hoverOpen(target: HTMLElement): void {
    hoverPointer(target, 'pointerenter', 'mouse');
    hoverMouse(target, 'mouseenter');
  }

  // The open changes a harness recorded after `mark`, as [open, reason].
  const changesSince = (popup: PopupHarness, mark: number) => popup.changes.slice(mark).map((change) => [change.open, change.details.reason]);

  describe('hover gates', () => {
    it('port: leaving a hover-opened submenu\'s trigger closes it, until a pointer move over its popup turns its hover off', () => {
      const closing = menuTree();
      closing.submenu.setOpen(true, 'trigger-hover', closing.trigger.id, 'mouseenter');
      const closingMark = closing.submenu.changes.length;
      hoverOpen(closing.trigger);
      hoverMouse(closing.trigger, 'mouseleave');
      expect(changesSince(closing.submenu, closingMark)).toEqual([[false, 'trigger-hover']]);

      const kept = menuTree();
      kept.submenu.setOpen(true, 'trigger-hover', kept.trigger.id, 'mouseenter');
      const keptMark = kept.submenu.changes.length;
      hoverOpen(kept.trigger);
      hoverMouse(kept.popup, 'mousemove');
      hoverMouse(kept.trigger, 'mouseleave');
      hoverMouse(kept.popup, 'mouseleave');
      expect(changesSince(kept.submenu, keptMark)).toEqual([]);
    });

    it('port: a click in a menu\'s popup turns its hover off, so leaving the popup does not close it', () => {
      const closing = menuTree();
      closing.submenu.setOpen(true, 'trigger-hover', closing.trigger.id, 'mouseenter');
      const closingMark = closing.submenu.changes.length;
      hoverMouse(closing.popup, 'mouseleave');
      expect(changesSince(closing.submenu, closingMark)).toEqual([[false, 'trigger-hover']]);

      const kept = menuTree();
      kept.submenu.setOpen(true, 'trigger-hover', kept.trigger.id, 'mouseenter');
      const keptMark = kept.submenu.changes.length;
      hoverMouse(kept.popup, 'click');
      hoverMouse(kept.popup, 'mouseleave');
      expect(changesSince(kept.submenu, keptMark)).toEqual([]);
    });

    it('port: a child menu opening turns its parent\'s hover off, and the parent\'s close turns it back on', () => {
      const tree = menuTree();
      tree.submenu.setOpen(true, 'trigger-hover', tree.trigger.id, 'mouseenter');
      const child = harness();
      child.attachSession({ session: { parentToken: tree.submenu.token } });
      child.attachFloating(element('div'), { floating: { hover: null, menu: {} } });

      child.setOpen(true, 'trigger-press');
      const openMark = tree.submenu.changes.length;
      hoverOpen(tree.trigger);
      hoverMouse(tree.trigger, 'mouseleave');
      expect(changesSince(tree.submenu, openMark)).toEqual([]);

      tree.submenu.setOpen(false, 'sibling-open');
      tree.submenu.setOpen(true, 'trigger-hover', tree.trigger.id, 'mouseenter');
      const reopenMark = tree.submenu.changes.length;
      hoverOpen(tree.trigger);
      hoverMouse(tree.trigger, 'mouseleave');
      expect(changesSince(tree.submenu, reopenMark)).toEqual([[false, 'trigger-hover']]);
    });

    it('port: a submenu trigger with a delay opens on hover only after a pointer move over its parent\'s popup', async () => {
      vi.useFakeTimers();
      const tree = menuTree({ delayOpen: 100 });

      hoverOpen(tree.trigger);
      await vi.advanceTimersByTimeAsync(150);
      expect(changesSince(tree.submenu, 0)).toEqual([]);

      hoverMouse(tree.trigger, 'mouseleave');
      hoverMouse(tree.parentPopup, 'mousemove');
      hoverOpen(tree.trigger);
      await vi.advanceTimersByTimeAsync(150);
      expect(changesSince(tree.submenu, 0)).toEqual([[true, 'trigger-hover']]);
    });

    it('port: a pointer move over the active trigger counts as a move over the menu, and the menu\'s unmount forgets it', async () => {
      vi.useFakeTimers();
      const tree = menuTree({ delayOpen: 100 });
      const rootTrigger = element('button', `${tree.parent.token}-trigger`);
      tree.parent.attachTrigger(rootTrigger, { trigger: { menu: { trackMouseEnter: true } } });
      tree.parent.setReference(rootTrigger);
      tree.parent.updateSession({ session: { mounted: true } });

      hoverMouse(rootTrigger, 'mousemove');
      hoverOpen(tree.trigger);
      await vi.advanceTimersByTimeAsync(150);
      expect(changesSince(tree.submenu, 0)).toEqual([[true, 'trigger-hover']]);

      tree.submenu.setOpen(false, 'trigger-hover');
      const mark = tree.submenu.changes.length;
      tree.parent.updateSession({ session: { mounted: false } });
      hoverMouse(tree.trigger, 'mouseleave');
      hoverOpen(tree.trigger);
      await vi.advanceTimersByTimeAsync(150);
      expect(changesSince(tree.submenu, mark)).toEqual([]);
    });
  });

  // The tree's `itemhover` (useMenuItemCommonProps.ts:89-101) and a submenu's sibling close (MenuPositioner.tsx:187-216):
  // a pointer move over an item of a menu tells the tree; an open submenu of that menu whose trigger is another item
  // closes with `sibling-open`, after its trigger's close delay, a timer further hovers do not restart, which hovering its
  // own trigger cancels.
  function itemTree(siblingCloseDelay: number) {
    const parent = harness({ open: true });
    parent.attachSession();
    const parentPositioner = element('div');
    const parentPopup = document.createElement('div');
    parentPopup.setAttribute('data-rootownerid', 'root');
    parentPositioner.append(parentPopup);
    const item = (id: string, container: HTMLElement) => {
      const created = document.createElement('div');
      created.id = id;
      created.setAttribute('role', 'menuitem');
      container.append(created);
      return created;
    };
    const ownTrigger = item(`${parent.token}-a`, parentPopup);
    const sibling = item(`${parent.token}-b`, parentPopup);
    parent.attachFloating(parentPositioner, { floating: { hover: null, menu: { itemHover: true } } });
    const submenu = harness({ open: true });
    submenu.attachSession({ session: { parentToken: parent.token } });
    submenu.attachTrigger(ownTrigger);
    submenu.setReference(ownTrigger);
    const positioner = element('div');
    const popup = document.createElement('div');
    popup.setAttribute('data-rootownerid', 'root');
    positioner.append(popup);
    const inner = item(`${submenu.token}-c`, popup);
    submenu.attachFloating(positioner, { floating: { hover: null, menu: { itemHover: true, siblingCloseDelay } } });
    return { parent, submenu, ownTrigger, sibling, inner };
  }

  describe('item hover', () => {
    it('port: a pointer move over another item of the parent menu closes its open submenu with sibling-open, and one over its own trigger does not', () => {
      const tree = itemTree(0);

      hoverMouse(tree.ownTrigger, 'mousemove');
      expect(changesSince(tree.submenu, 0)).toEqual([]);

      hoverMouse(tree.sibling, 'mousemove');
      expect(changesSince(tree.submenu, 0)).toEqual([[false, 'sibling-open']]);
      expect(changesSince(tree.parent, 0)).toEqual([]);
    });

    it('port: with a close delay the sibling close waits, further hovers do not restart it, and hovering the own trigger cancels it', async () => {
      vi.useFakeTimers();
      const restarted = itemTree(100);
      hoverMouse(restarted.sibling, 'mousemove');
      await vi.advanceTimersByTimeAsync(60);
      hoverMouse(restarted.sibling, 'mousemove');
      await vi.advanceTimersByTimeAsync(39);
      expect(changesSince(restarted.submenu, 0)).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(changesSince(restarted.submenu, 0)).toEqual([[false, 'sibling-open']]);

      const canceled = itemTree(100);
      hoverMouse(canceled.sibling, 'mousemove');
      await vi.advanceTimersByTimeAsync(50);
      hoverMouse(canceled.ownTrigger, 'mousemove');
      await vi.advanceTimersByTimeAsync(200);
      expect(changesSince(canceled.submenu, 0)).toEqual([]);
    });

    // Issue 296 (MNU-PTR-11): Base UI emits `itemhover` and moves the list's hover focus in one React dispatch, so the
    // focus-out close a hover focus queues finds the submenu already closed with `sibling-open`. Here the list's
    // `mousemove` is a listener of the popup inside the floating element, and the browser runs microtasks between
    // listeners: the tree must hear the hover before the list's listener moves focus.
    it('port: the tree hears an item hover before a listener of the item\'s popup, so the sibling close precedes the list\'s hover focus', () => {
      const tree = itemTree(0);
      const parentPopup = tree.sibling.parentElement as HTMLElement;
      const seenByList: unknown[][] = [];
      parentPopup.addEventListener('mousemove', () => {
        seenByList.push(...changesSince(tree.submenu, 0));
      });

      hoverMouse(tree.sibling, 'mousemove');

      expect(seenByList).toEqual([[false, 'sibling-open']]);
      expect(changesSince(tree.submenu, 0)).toEqual([[false, 'sibling-open']]);
    });

    it('port: an item hover inside the submenu itself, or while the submenu is closed, closes nothing; reopened, it closes again', () => {
      const tree = itemTree(0);

      hoverMouse(tree.inner, 'mousemove');
      expect(changesSince(tree.submenu, 0)).toEqual([]);

      tree.submenu.setOpen(false, 'escape-key');
      const closedMark = tree.submenu.changes.length;
      hoverMouse(tree.sibling, 'mousemove');
      expect(changesSince(tree.submenu, closedMark)).toEqual([]);

      tree.submenu.setOpen(true, 'trigger-press', tree.ownTrigger.id);
      const reopenedMark = tree.submenu.changes.length;
      hoverMouse(tree.sibling, 'mousemove');
      expect(changesSince(tree.submenu, reopenedMark)).toEqual([[false, 'sibling-open']]);
    });
  });

  // Release activation (MNU-PTR-02..04, MNU-DIS-07; MenuTrigger.tsx:121-171, 240-256; useMenuItemCommonProps.ts:107-145) in
  // the tree's slot (design point 2 (a)): a press on a closed menu's trigger arms the tree's release after 200 ms and
  // listens for the release once; a release over an item of the tree then clicks it (`detail: 1`, `pointerType: mouse`),
  // a release outside the trigger, its bounds and the tree cancels the open, and so does one after the trigger's hover
  // open. A context menu sets its rules through `armMenuRelease` (track 7).
  function releaseTree(extra: { keepArmedWhenClosed?: boolean } = {}) {
    const menu = harness();
    menu.attachSession();
    const trigger = element('button', `${menu.token}-trigger`);
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(hoverRect(0, 0, 50, 20));
    menu.attachTrigger(trigger, { trigger: { menu: { rootId: 'root', release: true, trackMouseEnter: true, ...extra } } });
    menu.setReference(trigger);
    const positioner = element('div');
    const popup = document.createElement('div');
    popup.setAttribute('data-rootownerid', 'root');
    positioner.append(popup);
    const item = (id: string, submenuTrigger = false) => {
      const created = document.createElement('div');
      created.id = `${menu.token}-${id}`;
      created.setAttribute('role', 'menuitem');
      if (submenuTrigger) {
        created.setAttribute('aria-haspopup', 'menu');
      }
      popup.append(created);
      return created;
    };
    const plain = item('plain');
    const submenuTrigger = item('submenu', true);
    menu.attachFloating(positioner, { floating: { hover: null, menu: { itemHover: true, release: true } } });
    const clicks: { id: string; detail: number; pointerType: string }[] = [];
    for (const target of [plain, submenuTrigger]) {
      target.addEventListener('click', (event) => clicks.push({ id: target.id, detail: event.detail, pointerType: (event as PointerEvent).pointerType }));
    }
    const outside = element('div', `${menu.token}-outside`);
    return { menu, trigger, plain, submenuTrigger, clicks, outside };
  }

  function mouse(target: EventTarget, type: string, init: MouseEventInit = {}): void {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  }

  describe('guard return', () => {
    // MenuSubmenuTrigger.tsx:108-125, 246-253: a positioner holding the guard before the popup, and the submenu's trigger.
    function guardedSubmenu(closeOnGuardReturn: boolean) {
      const menu = harness({ open: true });
      menu.attachSession();
      const trigger = element('button', `${menu.token}-trigger`);
      menu.attachTrigger(trigger, { trigger: { menu: { closeOnGuardReturn } } });
      menu.setReference(trigger);
      const positioner = element('div');
      const before = document.createElement('span');
      before.setAttribute('data-base-ui-focus-guard', '');
      before.setAttribute('data-type', 'inside');
      before.tabIndex = 0;
      const item = document.createElement('button');
      positioner.append(before, item);
      menu.attachFloating(positioner, { floating: { hover: null, menu: {} } });
      return { menu, trigger, before, item };
    }

    function moveFocus(from: Element, to: Element): void {
      from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: to }));
      to.dispatchEvent(new FocusEvent('focus', { composed: true, relatedTarget: from }));
    }

    it('port: focus returning to the submenu trigger through the guard before the popup closes it with focus-out, and direct focus does not', () => {
      const direct = guardedSubmenu(true);
      moveFocus(direct.item, direct.trigger);
      expect(changesSince(direct.menu, 0)).toEqual([]);

      const off = guardedSubmenu(false);
      moveFocus(off.before, off.trigger);
      expect(changesSince(off.menu, 0)).toEqual([]);

      const returned = guardedSubmenu(true);
      moveFocus(returned.before, returned.trigger);
      expect(changesSince(returned.menu, 0)).toEqual([[false, 'focus-out']]);
    });
  });

  describe('release activation', () => {
    // The interim review of PR 183 (F8): Base UI's `allowMouseUpTriggerRef` is per menu tree, shared with a submenu's parent,
    // a menubar or a context menu (MenuStore.ts:173-181), so two top-level menus inside one Popover do not share it.
    it('port: two top-level menus inside one popup keep their own release slots, and a submenu shares its menu\'s', () => {
      const parent = harness({ open: true });
      parent.attachSession();
      const menuTree = () => {
        const menu = harness({ open: true });
        menu.attachSession({ session: { parentToken: parent.token } });
        const positioner = element('div');
        const popup = document.createElement('div');
        popup.setAttribute('data-rootownerid', `${menu.token}-root`);
        positioner.append(popup);
        const item = document.createElement('div');
        item.id = `${menu.token}-item`;
        item.setAttribute('role', 'menuitem');
        popup.append(item);
        menu.attachFloating(positioner, { floating: { hover: null, menu: { itemHover: true, release: true } } });
        const clicks: string[] = [];
        item.addEventListener('click', () => clicks.push(item.id));
        return { menu, item, clicks };
      };
      const first = menuTree();
      const second = menuTree();
      const submenu = harness({ open: true });
      submenu.attachSession({ session: { parentToken: first.menu.token } });
      const subItem = document.createElement('div');
      subItem.setAttribute('role', 'menuitem');
      const subPopup = document.createElement('div');
      subPopup.append(subItem);
      const subPositioner = element('div');
      subPositioner.append(subPopup);
      submenu.attachFloating(subPositioner, { floating: { hover: null, menu: { itemHover: true, release: true } } });
      const subClicks: number[] = [];
      subItem.addEventListener('click', () => subClicks.push(1));

      armMenuRelease(first.menu.token, true);
      mouse(second.item, 'mouseup', { clientX: 10, clientY: 10 });
      expect(second.clicks).toEqual([]);

      mouse(subItem, 'mouseup', { clientX: 10, clientY: 10 });
      expect(subClicks).toEqual([1]);
    });

    it('port: a press on a closed menu\'s trigger arms the release after 200 ms, and a release over an item then clicks it once with detail 1', async () => {
      vi.useFakeTimers();
      const early = releaseTree();
      mouse(early.trigger, 'mousedown');
      early.menu.setOpen(true, 'trigger-press', early.trigger.id);
      await vi.advanceTimersByTimeAsync(150);
      mouse(early.plain, 'mouseup');
      expect(early.clicks).toEqual([]);

      const armed = releaseTree();
      mouse(armed.trigger, 'mousedown');
      armed.menu.setOpen(true, 'trigger-press', armed.trigger.id);
      await vi.advanceTimersByTimeAsync(200);
      mouse(armed.plain, 'mouseup', { clientX: 10, clientY: 40 });
      expect(armed.clicks).toEqual([{ id: armed.plain.id, detail: 1, pointerType: 'mouse' }]);
    });

    it('port: a release over a submenu trigger clicks nothing, the first release disarms the tree, and the next press arms it again', async () => {
      vi.useFakeTimers();
      const tree = releaseTree();
      mouse(tree.trigger, 'mousedown');
      tree.menu.setOpen(true, 'trigger-press', tree.trigger.id);
      await vi.advanceTimersByTimeAsync(200);

      mouse(tree.submenuTrigger, 'mouseup', { clientX: 10, clientY: 60 });
      mouse(tree.plain, 'mouseup', { clientX: 10, clientY: 40 });
      expect(tree.clicks).toEqual([]);

      tree.menu.setOpen(false, 'trigger-press', tree.trigger.id);
      mouse(tree.trigger, 'mousedown');
      tree.menu.setOpen(true, 'trigger-press', tree.trigger.id);
      await vi.advanceTimersByTimeAsync(200);
      mouse(tree.plain, 'mouseup', { clientX: 10, clientY: 40 });
      expect(tree.clicks.map((click) => click.id)).toEqual([tree.plain.id]);
    });

    // Design point 1 (a) of M5 track 8 (settled by the orchestrator 2026-11-11): MenuTrigger.tsx:120-124 disarms the tree
    // when the trigger's menu is not open only for a trigger with no parent, so a menubar's trigger keeps the arm (MBR §16 Q9).
    it('port: with keepArmedWhenClosed the end of the trigger\'s open leaves the tree armed, so a release after a reopen clicks the item', async () => {
      vi.useFakeTimers();
      for (const keepArmedWhenClosed of [false, true]) {
        const tree = releaseTree({ keepArmedWhenClosed });
        mouse(tree.trigger, 'mousedown');
        tree.menu.setOpen(true, 'trigger-press', tree.trigger.id);
        await vi.advanceTimersByTimeAsync(200);
        tree.menu.setOpen(false, 'trigger-press', tree.trigger.id);
        tree.menu.setOpen(true, 'trigger-focus', tree.trigger.id);

        mouse(tree.plain, 'mouseup', { clientX: 10, clientY: 40 });
        expect(tree.clicks.map((click) => click.id)).toEqual(keepArmedWhenClosed ? [tree.plain.id] : []);
      }
    });

    // MBR-STA-07 (MenuStore.ts:173-181, MenubarContext.ts:19-30): a menubar's menus share the bar's
    // `allowMouseUpTriggerRef`. A session a menubar trigger's menu names as its parent holds the slot (Deliverable 4 of
    // M5 track 8's brief), so a press on one bar trigger arms the release over another bar menu's item.
    it('port: the menus of a session their menubar triggers name as parent share its release slot', async () => {
      vi.useFakeTimers();
      const bar = harness();
      bar.attachSession();
      const barMenu = () => {
        const menu = harness();
        menu.attachSession({ session: { parentToken: bar.token } });
        const trigger = element('button', `${menu.token}-trigger`);
        vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(hoverRect(0, 0, 50, 20));
        menu.attachTrigger(trigger, { trigger: { menu: { rootId: 'bar', release: true, keepArmedWhenClosed: true } } });
        menu.setReference(trigger);
        const positioner = element('div');
        const popup = document.createElement('div');
        popup.setAttribute('data-rootownerid', 'bar');
        positioner.append(popup);
        const item = document.createElement('div');
        item.id = `${menu.token}-item`;
        item.setAttribute('role', 'menuitem');
        popup.append(item);
        menu.attachFloating(positioner, { floating: { hover: null, menu: { itemHover: true, release: true } } });
        const clicks: string[] = [];
        item.addEventListener('click', () => clicks.push(item.id));
        return { menu, trigger, item, clicks };
      };
      const file = barMenu();
      const edit = barMenu();
      mouse(file.trigger, 'mousedown');
      file.menu.setOpen(true, 'trigger-press', file.trigger.id);
      await vi.advanceTimersByTimeAsync(200);
      file.menu.setOpen(false, 'sibling-open', file.trigger.id);
      edit.menu.setOpen(true, 'trigger-hover', edit.trigger.id);

      mouse(edit.item, 'mouseup', { clientX: 10, clientY: 40 });
      expect(edit.clicks).toEqual([edit.item.id]);
    });

    it('port: a release outside the trigger, its bounds and the tree cancels the open with cancel-open; one within them does not', async () => {
      vi.useFakeTimers();
      const inside = releaseTree();
      const otherPopup = element('div');
      otherPopup.setAttribute('data-rootownerid', 'root');
      mouse(inside.trigger, 'mousedown');
      inside.menu.setOpen(true, 'trigger-press', inside.trigger.id);
      const mark = inside.menu.changes.length;
      mouse(otherPopup, 'mouseup', { clientX: 300, clientY: 300 });
      mouse(inside.trigger, 'mousedown');
      mouse(inside.outside, 'mouseup', { clientX: 25, clientY: 10 });
      expect(changesSince(inside.menu, mark)).toEqual([]);

      const outside = releaseTree();
      mouse(outside.trigger, 'mousedown');
      outside.menu.setOpen(true, 'trigger-press', outside.trigger.id);
      const outsideMark = outside.menu.changes.length;
      mouse(outside.outside, 'mouseup', { clientX: 300, clientY: 300 });
      expect(changesSince(outside.menu, outsideMark)).toEqual([[false, 'cancel-open']]);
      expect(outside.menu.changes.at(-1)?.details.event?.type).toBe('mouseup');
    });

    // 2026-12-24: the release of a press elsewhere took back the open of a list that still held an Enter, and the item with it.
    it('port: a release that cancels the open waits behind the keys the opening list holds', () => {
      const tree = releaseTree();
      const kept: (() => void)[] = [];
      getSession(tree.menu.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] = (_to: Element | null, close: () => void) => kept.push(close) > 0;
      mouse(tree.trigger, 'mousedown');
      tree.menu.setOpen(true, 'trigger-press', tree.trigger.id);
      const mark = tree.menu.changes.length;
      mouse(tree.outside, 'mouseup', { clientX: 300, clientY: 300 });
      expect([changesSince(tree.menu, mark), kept.length]).toEqual([[], 1]);
      kept[0]!();
      expect(changesSince(tree.menu, mark)).toEqual([[false, 'cancel-open']]);
    });

    it('port: after the trigger\'s hover open, a release outside the trigger, its bounds and the tree cancels the open', () => {
      const tree = releaseTree();
      tree.menu.setOpen(true, 'trigger-hover', tree.trigger.id, 'mouseenter');
      const mark = tree.menu.changes.length;

      mouse(tree.outside, 'mouseup', { clientX: 300, clientY: 300 });
      expect(changesSince(tree.menu, mark)).toEqual([[false, 'cancel-open']]);
    });

    // Issue 258 (CTX-EDGE-05, MNU-EDGE-15): a plain menu inside a context menu's Trigger is no part of the context menu's
    // tree while that menu is closed (its Positioner unmounted), so it keeps its own armed flag, as Base UI's own
    // `allowMouseUpTriggerRef` (MenuStore.ts:173-181, parent kind none); but it applies the context menu's rules and
    // consumes its gesture point, which useMenuItemCommonProps.ts:107-131 reads from the ContextMenu context.
    it('port: a plain menu inside a closed context menu applies the context menu\'s release rules with its own armed flag', () => {
      const contextMenu = harness();
      contextMenu.attachSession();
      armMenuRelease(contextMenu.token, false, { button: 2, skipButton: null, slop: 1, initialPoint: { x: 10, y: 40 } });
      const plain = harness({ open: true });
      plain.attachSession({ session: { parentToken: contextMenu.token } });
      const positioner = element('div');
      const popup = document.createElement('div');
      popup.setAttribute('data-rootownerid', `${plain.token}-root`);
      positioner.append(popup);
      const item = document.createElement('div');
      item.setAttribute('role', 'menuitem');
      popup.append(item);
      plain.attachFloating(positioner, { floating: { hover: null, menu: { itemHover: true, release: true } } });
      const clicks: number[] = [];
      item.addEventListener('click', (event) => clicks.push(event.button));
      armMenuRelease(plain.token, true);

      mouse(item, 'mouseup', { button: 2, clientX: 11, clientY: 41 });
      mouse(item, 'mouseup', { button: 0, clientX: 30, clientY: 40 });
      expect(clicks).toEqual([]);
      mouse(item, 'mouseup', { button: 2, clientX: 30, clientY: 40 });
      expect(clicks).toHaveLength(1);

      armMenuRelease(contextMenu.token, false, { button: 2, skipButton: 2, slop: 1, initialPoint: null });
      mouse(item, 'mouseup', { button: 2, clientX: 30, clientY: 40 });
      mouse(item, 'mouseup', { button: 0, clientX: 30, clientY: 40 });
      expect(clicks).toHaveLength(1);
    });

    it('port: a context menu\'s rules: the first release within the slop of the gesture\'s point, another button and the skipped button click nothing', () => {
      const tree = releaseTree();
      tree.menu.setOpen(true, 'trigger-press', tree.trigger.id);
      armMenuRelease(tree.menu.token, true, { button: 2, skipButton: null, slop: 1, initialPoint: { x: 10, y: 40 } });

      mouse(tree.plain, 'mouseup', { button: 2, clientX: 11, clientY: 41 });
      mouse(tree.plain, 'mouseup', { button: 0, clientX: 30, clientY: 40 });
      expect(tree.clicks).toEqual([]);
      mouse(tree.plain, 'mouseup', { button: 2, clientX: 11, clientY: 41 });
      expect(tree.clicks).toEqual([{ id: tree.plain.id, detail: 1, pointerType: 'mouse' }]);

      armMenuRelease(tree.menu.token, true, { button: 2, skipButton: 2, slop: 1, initialPoint: null });
      mouse(tree.plain, 'mouseup', { button: 2, clientX: 30, clientY: 40 });
      expect(tree.clicks).toHaveLength(1);
    });
  });
});

// Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27): a bar menu opened by a press shows, cut out of its
// backdrop, before its popup's focus manager takes the initial focus (a round trip later on Server). Base UI's popup has
// the focus from the open's commit, so a blur of the trigger in that window never closes the menu. The trigger's blur
// close is held until the focus manager's initial-focus arm, which re-judges it: dropped when focus is then in the popup
// or on a sibling trigger of the bar, replayed as an outside press when a press outside moved the focus, sent with
// `trigger-focus` otherwise, and dropped when the menu closed or reopened meanwhile.
describe('a bar trigger\'s blur before its menu\'s initial focus (issue 367)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const pointerDown = (target: EventTarget) =>
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse' }));

  function bar({ floating = true, open = true, dismiss = {}, focus = true, declineCloses = false }: { floating?: boolean; open?: boolean; dismiss?: Record<string, unknown>; focus?: boolean; declineCloses?: boolean } = {}) {
    const root = harness();
    root.attachSession();
    const menu = { rootId: 'root', release: true, keepArmedWhenClosed: true };
    const barMenu = (name: string) => {
      // A controlled root whose page declines every close.
      const popup = harness(declineCloses ? { onOpenChange: (next, details) => (next ? undefined : details.cancel()) } : {});
      popup.attachSession({ session: { parentToken: root.token, dismiss } });
      const button = element('button', `${popup.token}-${name}`);
      const handle = popup.attachTrigger(button, { trigger: { menu } });
      // C# turns the bar triggers' focus on with a bar menu's open (MBR-FOC-03).
      const focusOn = () => handle.update(JSON.stringify({ sessionToken: popup.token, trigger: { menu, focus: {} } }));
      const positioner = element('div', `${popup.token}-${name}-positioner`);
      const item = element('button', `${popup.token}-${name}-item`);
      positioner.append(item);
      const attachPositioner = () => popup.attachFloating(positioner, { floating: { menu: {} } });
      return { popup, button, trigger: handle, focusOn, positioner, item, attachPositioner, session: () => getSession(popup.token)! };
    };
    const file = barMenu('file');
    const edit = barMenu('edit');
    // A press opens File and focuses its trigger; the bar's triggers get their focus with the open.
    file.button.focus();
    if (open) {
      file.popup.setOpen(true, 'trigger-press', file.button.id, 'mousedown');
    }
    if (focus) {
      file.focusOn();
      edit.focusOn();
    }
    if (floating) {
      file.attachPositioner();
    }
    const backdrop = element('div', 'backdrop');
    const outside = element('button', 'outside');
    return { file, edit, backdrop, outside };
  }

  const closes = (popup: PopupHarness) => popup.changes.filter((change) => !change.open).map((change) => change.details.reason);

  it('port: a bar trigger\'s blur before its press-opened menu\'s initial focus arms is held, and sent with trigger-focus at the arm when focus is outside', async () => {
    const { file, outside } = bar();
    outside.focus();
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(true);
    expect(closes(file.popup)).toEqual([]);

    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['trigger-focus']);
  });

  // ADR 04 Amendments 2026-12-26, "the focus of a bar's trigger behind a close": Base UI's bar has no open menu then, and the focus on its
  // trigger opens none. On Server the menu that closes is open until C# answers.
  it.each(['file', 'edit'] as const)('port: on Server the focus on the %s trigger of a bar whose open menu is closing opens nothing', async (name) => {
    const menus = bar();
    noteInitialFocusArmed(menus.file.session());
    menus.outside.focus();
    await vi.advanceTimersByTimeAsync(0);
    menus.file.popup.setOpen(true, 'trigger-focus', menus.file.button.id, 'focusin');
    const asked = [menus.file.popup.requests.length, menus.edit.popup.requests.length];
    expect(claimSessionClose(menus.file.session())).not.toBeNull();
    await vi.advanceTimersByTimeAsync(20);

    menus[name].button.focus();
    await vi.advanceTimersByTimeAsync(20);
    expect([menus.file.popup.requests.length, menus.edit.popup.requests.length]).toEqual(asked);
  });

  it('port: on Server a Tab made again behind the key that closes a menu of a bar opens none on the next trigger', async () => {
    const { file, edit } = bar();
    setNextTabStop(() => edit.button);
    noteInitialFocusArmed(file.session());
    noteCloseRequest(file.session());
    expect(claimSessionClose(file.session())).not.toBeNull();
    runKeyBehindEscape(document, { key: 'Tab', code: 'Tab', location: 0, repeat: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false });
    await vi.advanceTimersByTimeAsync(20);
    setNextTabStop(() => null);
    expect([document.activeElement?.id, edit.popup.requests.length]).toEqual([edit.button.id, 0]);
  });

  // ADR 04 Amendments 2026-12-26, "a Tab back into a popup that is about to close".
  it.each([
    ['Shift+Tab', 'Tab', true],
    ['Tab', 'Shift+Tab', false],
  ])('port: on Server a %s right behind the %s that left a popup goes on once the popup has closed', async (_, __, backwards) => {
    const { file, edit, outside } = bar();
    setNextTabStop((from, back) => (from === outside && back === backwards ? file.button : null));
    outside.focus();
    expect(claimSessionClose(file.session())).not.toBeNull();
    holdTabBackBehindLeave(file.session(), outside, backwards);
    const key = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: backwards, bubbles: true, cancelable: true });
    outside.dispatchEvent(key);
    await vi.advanceTimersByTimeAsync(50);
    expect([key.defaultPrevented, document.activeElement]).toEqual([true, outside]);
    file.popup.setOpen(false, 'focus-out');
    file.positioner.remove();
    await vi.advanceTimersByTimeAsync(50);
    setNextTabStop(() => null);
    expect([document.activeElement?.id, edit.popup.requests.length]).toEqual([file.button.id, 0]);
  });

  it('port: the focus on a bar\'s trigger in the task of its menu\'s close opens the menu again', { tags: ['coverage'] }, async () => {
    const { file, edit } = bar();
    noteInitialFocusArmed(file.session());
    noteCloseRequest(file.session());
    expect(claimSessionClose(file.session())).not.toBeNull();
    edit.button.focus();
    await vi.advanceTimersByTimeAsync(20);
    expect(edit.popup.changes.map(({ open, details }) => [open, details.reason])).toEqual([[true, 'trigger-focus']]);
  });

  it('port: a held bar trigger blur is dropped at the arm when focus is then on a sibling trigger of the bar or in the popup', async () => {
    const sibling = bar();
    sibling.edit.button.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(sibling.file.popup.open).toBe(true);
    noteInitialFocusArmed(sibling.file.session());
    await vi.advanceTimersByTimeAsync(0);
    expect(sibling.file.popup.open).toBe(true);
    expect(closes(sibling.file.popup)).toEqual([]);

    for (const created of harnesses.splice(0)) {
      created.dispose();
    }
    resetInteractionsForTest();
    document.body.replaceChildren();

    const inside = bar();
    inside.outside.focus();
    await vi.advanceTimersByTimeAsync(0);
    inside.file.item.focus();
    noteInitialFocusArmed(inside.file.session());
    await vi.advanceTimersByTimeAsync(0);
    expect(inside.file.popup.open).toBe(true);
    expect(closes(inside.file.popup)).toEqual([]);
  });

  // ADR 04 Amendments 2026-12-31, "a press right behind the focus of a bar's menu": the blur is judged a task later, and on a busy page a press comes
  // before that task.
  it.each([
    ['a press takes', () => (document.activeElement as HTMLElement).blur()],
    ['another control takes', () => element('button', 'elsewhere').focus()],
  ])('port: a bar trigger\'s blur into its menu closes nothing when %s the focus from the menu in the same moment', async (_, leave) => {
    const { file } = bar();
    noteInitialFocusArmed(file.session());
    file.item.focus();
    leave();
    await vi.advanceTimersByTimeAsync(20);

    expect(closes(file.popup)).toEqual([]);
    expect(file.popup.open).toBe(true);
  });

  it('port: a held bar trigger blur that a press outside caused is replayed as an outside press once the floating handle attaches', async () => {
    const { file, backdrop } = bar({ floating: false });
    pointerDown(backdrop);
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);

    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);

    file.attachPositioner();
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['outside-press']);
  });

  // On Server the menu is inserted, cut out of its backdrop, before the session's relay brings the open: the window starts
  // at the bar trigger's press, which requests the open through C# (issue 363's `noteBarMenuOpenRequest`).
  it('port: a bar trigger\'s blur before its press-requested open arrives is held from the press, and its outside press replayed at the arm', async () => {
    const { file, backdrop } = bar({ floating: false, open: false });
    file.button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    pointerDown(backdrop);
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(closes(file.popup)).toEqual([]);

    file.popup.setOpen(true, 'trigger-press', file.button.id, 'mousedown');
    file.attachPositioner();
    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['outside-press']);
  });

  // The review of 2026-12-01 (F1): the press is recorded by the session before the floating attach and by the bar window;
  // it is judged once, so a page that declines the close sees one `outside-press` request, as Base UI's one press makes.
  // Coverage against the base, whose bar window was the only recorder; red against this branch's first replay (twice).
  it('port: a bar press both the session and the bar window recorded is judged once, so a declined close is requested once', { tags: ['coverage'] }, async () => {
    const { file, backdrop } = bar({ floating: false, declineCloses: true });
    pointerDown(backdrop);
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);

    file.attachPositioner();
    await vi.advanceTimersByTimeAsync(0);
    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(true);
    expect(closes(file.popup)).toEqual(['outside-press']);
  });

  // ADR 04 Amendments 2026-12-24, "the keys behind an arrow along a menu bar": the fix of issue 540 counted that open for an Escape alone, and
  // an Enter right behind the arrow closed the menu it opened.
  it('port: on Server the next menu of a bar opens for the keys behind the arrow that gave its trigger the focus', () => {
    const { edit } = bar();
    edit.popup.line.set('slow');
    edit.button.focus();
    expect([edit.popup.open, openingTriggerOf(edit.session())]).toEqual([false, edit.button]);
  });

  // PR 414's verifier: a window whose arm never comes must not outlive its trigger or its session. The session's own
  // recorder of the presses before the floating attach (audit 2026-12-01, popup-floating F1) is a capture `pointerdown`
  // listener too, and is told apart by its name.
  function windowListener(add: { mock: { calls: unknown[][] } }): unknown {
    return add.mock.calls
      .filter(([type, listener, options]) => type === 'pointerdown' && options === true && (listener as { name?: string }).name !== 'recordPressEvent')
      .at(-1)?.[1];
  }

  it('port: a bar trigger detached in the window ends it: its press listener is removed and its held close is never sent', async () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    try {
      const { file, outside } = bar({ floating: false });
      const listener = windowListener(add);
      expect(listener).toBeTypeOf('function');
      outside.focus();
      await vi.advanceTimersByTimeAsync(0);
      const session = file.session();

      file.trigger.dispose();
      expect(remove).toHaveBeenCalledWith('pointerdown', listener, true);
      noteInitialFocusArmed(session);
      await vi.advanceTimersByTimeAsync(0);

      expect(file.popup.open).toBe(true);
      expect(closes(file.popup)).toEqual([]);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('port: a bar menu session released in the window ends it: its press listener is removed and its held close is never sent', async () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    try {
      const { file, outside } = bar({ floating: false });
      const listener = windowListener(add);
      expect(listener).toBeTypeOf('function');
      outside.focus();
      await vi.advanceTimersByTimeAsync(0);
      const session = file.session();

      file.popup.dispose();
      expect(remove).toHaveBeenCalledWith('pointerdown', listener, true);
      noteInitialFocusArmed(session);
      await vi.advanceTimersByTimeAsync(0);

      expect(closes(file.popup)).toEqual([]);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  // PR 414's verifier, fix (2): a press whose open never came leaves its window open while the menu is closed; a press
  // recorded then is not the cause of a blur after a later press-open (a keyboard one, with no `mousedown`) adopts it.
  it('port: a press recorded while a press-started window waited for an open that never came is not replayed after a later press-open', async () => {
    const { file, backdrop, outside } = bar({ open: false });
    file.button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    pointerDown(backdrop);
    file.popup.setOpen(true, 'trigger-press', file.button.id, 'click');

    outside.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);
    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(closes(file.popup)).toEqual(['trigger-focus']);
  });

  // PR 414's verifier (optional items): a touch press is judged at its `touchend`, which no replay reaches; a replay with
  // the outside-press listener already installed runs at the arm; a session whose outside press is off sends the close.
  it('port: a touch press outside is not replayed: the held close is sent with trigger-focus at the arm', async () => {
    const { file, backdrop } = bar();
    backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'touch' }));
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);

    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(closes(file.popup)).toEqual(['trigger-focus']);
  });

  it('port: a held bar trigger blur that a press outside caused is replayed at the arm when the floating handle attached before it', () => {
    const { file, backdrop } = bar({ floating: false });
    pointerDown(backdrop);
    file.button.blur();
    vi.advanceTimersByTime(0);
    file.attachPositioner();
    expect(file.popup.open).toBe(true);

    noteInitialFocusArmed(file.session());

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['outside-press']);
  });

  it('port: a held bar trigger blur that a press outside caused is sent with trigger-focus when the session\'s outside press is off', async () => {
    const { file, backdrop } = bar({ dismiss: { outsidePress: false } });
    pointerDown(backdrop);
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);

    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(closes(file.popup)).toEqual(['trigger-focus']);
  });

  // PR 414's CI (run 46036554991, menubar.relaxations.spec.ts:61 at 50 ms): on Server the open's relay reached the
  // module before a backdrop press, but the trigger's focus option arrived after it, so the press's blur met no listener
  // and nothing was held; the outside-press listener was not installed either. The press the window recorded runs at the
  // arm all the same.
  it('port: a press outside recorded in the window, whose blur no focus listener saw, is replayed as an outside press at the arm', async () => {
    const { file, backdrop } = bar({ floating: false, focus: false });
    pointerDown(backdrop);
    file.button.blur();
    await vi.advanceTimersByTimeAsync(0);
    file.focusOn();
    file.attachPositioner();
    expect(file.popup.open).toBe(true);

    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['outside-press']);
  });

  it('port: a held bar trigger blur is dropped when the menu closes or reopens before the arm', async () => {
    const { file, outside } = bar();
    outside.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(file.popup.open).toBe(true);

    file.popup.setOpen(false, 'sibling-open');
    file.popup.setOpen(true, 'trigger-hover', file.button.id, 'mouseenter');
    noteInitialFocusArmed(file.session());
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(true);
    expect(closes(file.popup)).toEqual(['sibling-open']);
  });

  it('port: a bar trigger\'s blur after its menu\'s initial focus armed closes at once with trigger-focus', async () => {
    const { file, outside } = bar();
    noteInitialFocusArmed(file.session());
    file.button.focus();
    outside.focus();
    await vi.advanceTimersByTimeAsync(0);

    expect(file.popup.open).toBe(false);
    expect(closes(file.popup)).toEqual(['trigger-focus']);
  });
});

// A pasted text is the person's clipboard: no keyboard event carries it.
describe('a text that waited among kept keys', () => {
  afterEach(() => document.body.replaceChildren());

  it.each([
    ['a text field', 'input', 'text', 'secret'],
    ['a checkbox', 'input', 'checkbox', 'on'],
    ['a button', 'button', 'button', ''],
  ])('port: on %s that has the focus it is no key', (_, name, type, value) => {
    const control = document.createElement(name) as HTMLInputElement;
    control.type = type;
    document.body.append(control);
    control.focus();
    const heard: string[] = [];
    for (const event of ['keydown', 'keypress', 'keyup', 'click']) {
      control.addEventListener(event, () => heard.push(event));
    }

    runKeyBehindEscape(document, keptTextOf('secret').key);

    expect([control.value, heard]).toEqual([value, []]);
  });
});
