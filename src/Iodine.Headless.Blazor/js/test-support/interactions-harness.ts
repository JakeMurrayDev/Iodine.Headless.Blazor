// The session harness of the `interactions` L3 tests (ADR 06 §1): it plays C#'s part for one popup. Each handle gets its
// own fake twin; a reported request is committed as an uncontrolled popup store would commit it (the consumer's
// `onOpenChange` first, a cancel honoured, then the store write, then the relay in the session handle's `update`), so
// Base UI's assertions read the committed state. In its WebAssembly form (`synchronous: true`) it answers `Ping`, the
// `press` hand-over and `Decide` for `press` and `escape` inside the dispatch, as the twin's deciders do. Test-only: no
// module entry imports it, so esbuild never bundles it.
import { attach, type InteractionsOptions, type OpenChangeRelay } from '../interactions';
import type { EventInfo } from '../event-info';
import type { DecisionPolicy, DotNetTwin, TwinHandle } from '../twin';
import { createFakeLine, type FakeLine } from './fake-twin';

/** The details C# hands the consumer's `OnOpenChange`, reduced to what the tests read and call. */
export interface HarnessChangeDetails {
  reason: string;
  event: EventInfo | null;
  triggerId: string | null;
  instant: boolean;
  isCanceled: boolean;
  isPropagationAllowed: boolean;
  cancel(): void;
  allowPropagation(): void;
}

/** One request a handle reported, as C# received it. */
export interface HarnessRequest {
  method: string;
  payload: Record<string, unknown>;
}

export interface HarnessOptions {
  /** The session token; a fresh one by default. */
  token?: string;
  /** `true` behaves like WebAssembly (synchronous invoke and the deciders); `false`, the default, like Blazor Server. */
  synchronous?: boolean;
  /** The initial open state. */
  open?: boolean;
  /** Whether a request is committed (an uncontrolled store); `false` records it only (a commit that has not arrived yet). */
  commit?: boolean;
  /**
   * Whether C# runs a request and commits nothing, cancel or not (a NavigationMenu value it already holds, a controlled root
   * whose page ignores the value): it answers the request's number all the same (ADR 04 Amendments 2026-12-01).
   */
  ignore?: boolean;
  /** Whether a request's invocation rejects (a call that cannot reach C#). */
  reject?: boolean;
  /**
   * Whether a close the consumer does not cancel leaves the popup open: a controlled root whose page ignores the value, whose
   * store applies the close (its relay moves) while the open state it renders stays.
   */
  keepOpen?: boolean;
  /**
   * Whether C# runs each reported `OnRequest` only when the test calls `runRequests()`: the round trip of Blazor Server,
   * held by the test. Without it the harness runs a request inside its invocation.
   */
  deferred?: boolean;
  /**
   * Whether C# answers each handle's requests as its behaviour does: a session request moves the answered counter, a
   * trigger's moves only `ran`, the floating element's sends nothing, and a commit C# started moves no counter. Without it
   * the harness moves the answered counter for every request it runs, the older model most titles were written against.
   */
  channelAnswers?: boolean;
  /** The consumer's `OnOpenChange`, which may cancel or allow propagation. */
  onOpenChange?: ((open: boolean, details: HarnessChangeDetails) => void) | undefined;
  /** The consumer's `onclick` on the trigger, run by the `press` decider; returning `false` vetoes (`PreventPartHandler()`). */
  onTriggerClick?: ((event: EventInfo) => boolean | void) | undefined;
}

export interface PopupHarness {
  readonly token: string;
  readonly open: boolean;
  readonly revision: number;
  readonly activeTriggerId: string | null;
  /** The connection every handle's twin shares; a request is recorded as it is sent, whatever becomes of it. */
  readonly line: FakeLine;
  /** Every request any handle reported, in order. */
  readonly requests: HarnessRequest[];
  /** Every `OnOpenChange` call: the open value and the details. */
  readonly changes: { open: boolean; details: HarnessChangeDetails }[];
  /** Every `Decide` call: the point and the snapshot. */
  readonly decisions: { point: string; event: EventInfo }[];
  /** Every synchronous hand-over before `press`. */
  readonly pressings: Record<string, unknown>[];
  /** Attaches the session handle (the Root's token form). */
  attachSession(options?: Partial<InteractionsOptions>): TwinHandle;
  /** Attaches a trigger handle to an element; the element gets an id when it has none. */
  attachTrigger(element: HTMLElement, options?: Partial<InteractionsOptions>): TwinHandle;
  /** Attaches a floating handle to an element. */
  attachFloating(element: HTMLElement, options?: Partial<InteractionsOptions>): TwinHandle;
  /** Sends a new session `update`, merging `options` into the last one sent (a re-render of the Root). */
  updateSession(options: Partial<InteractionsOptions>): void;
  /**
   * Makes an attached trigger the popup's anchor without a commit (the test shim's `refs.setReference`, which Base UI's
   * hook tests rely on while the popup is closed); sends a session `update`.
   */
  setReference(element: HTMLElement): void;
  /**
   * Commits a change C# started (a controlled flip, a handle's `OpenAsync`), relayed like any commit; `eventType` relays
   * the type of the event C# saw (a hover open's `mouseenter`), which the session records as a stand-in open event.
   * `close.clearTrigger` plays a close whose render unmounts the popup, which clears the active trigger (PSH-STA-45).
   */
  setOpen(open: boolean, reason?: string, triggerId?: string | null, eventType?: string, close?: { clearTrigger?: boolean }): void;
  /**
   * Runs `changes` as one C# batch: the commits inside it send one session `update`, whose relay carries the last
   * change and, when a close preceded a final open, that close's revision and reason.
   */
  coalesce(changes: () => void): void;
  /** Whether the harness answers every request with the session's answered-requests counter (C#'s re-arm). */
  answering: boolean;
  /**
   * Runs the `OnRequest` calls a `deferred` harness holds, in order, as C# runs them: the consumer's `OnOpenChange`, the
   * commit and its session `update` (or the `update` that answers a canceled one), then the invocation, settled with the
   * store's result (ADR 04 Amendments 2026-12-04).
   */
  runRequests(): void;
  /**
   * Whether the session's `update`s wait: while `true` the harness keeps the last one, and setting it back to `false`
   * sends it. A Server render that back-pressure defers lets a request's answer reach the page before its commit.
   */
  holdingUpdates: boolean;
  /** Disposes every handle the harness attached. */
  dispose(): void;
}

let tokens = 0;

/**
 * Creates the harness of one popup.
 * @param options The mode, the initial state and the consumer's callbacks.
 * @returns The harness.
 */
export function createPopupHarness(options: HarnessOptions = {}): PopupHarness {
  tokens += 1;
  const token = options.token ?? `session-${tokens}`;
  const requests: HarnessRequest[] = [];
  const changes: { open: boolean; details: HarnessChangeDetails }[] = [];
  const decisions: { point: string; event: EventInfo }[] = [];
  const pressings: Record<string, unknown>[] = [];
  const handles: TwinHandle[] = [];
  const line = createFakeLine();
  let open = options.open ?? false;
  let revision = 0;
  let activeTriggerId: string | null = null;
  let relay: OpenChangeRelay = { revision: 0, reason: 'none', eventKind: null, eventType: null, pointerType: null, triggerId: null };
  let sessionHandle: TwinHandle | null = null;
  let sessionOptions: InteractionsOptions = {};
  let stash: Record<string, unknown> | null = null;
  let answered = 0;
  // ADR 04 Amendments 2026-12-01: the highest trigger request number C# ran, as its session sends it.
  let ran = 0;
  let answering = true;
  let batching = false;
  let batchClose: { revision: number; reason: string } | null = null;
  // A deferred harness's `OnRequest` calls, each run by `runRequests` (C#'s receipt, a round trip after the report).
  const deferredRequests: (() => void)[] = [];
  let holdingUpdates = false;
  let heldUpdate = false;

  const sendSession = () => {
    if (batching) {
      return;
    }
    sessionOptions = {
      ...sessionOptions,
      sessionToken: token,
      relay,
      session: { ...sessionOptions.session, open, activeTriggerId, ...(answered > 0 ? { answered } : {}), ...(ran > 0 ? { ran } : {}) },
    };
    if (holdingUpdates) {
      heldUpdate = true;
      return;
    }
    sessionHandle?.update(JSON.stringify(sessionOptions));
  };

  const details = (payload: Record<string, unknown>): HarnessChangeDetails => {
    const record: HarnessChangeDetails = {
      reason: payload.reason as string,
      event: (payload.event as EventInfo | null) ?? null,
      triggerId: (payload.triggerId as string | null) ?? null,
      instant: payload.instant === true,
      isCanceled: false,
      isPropagationAllowed: false,
      cancel() {
        record.isCanceled = true;
      },
      allowPropagation() {
        record.isPropagationAllowed = true;
      },
    };
    return record;
  };

  // ADR 04 Amendments 2026-12-01: C# answers each trigger request it ran by its number, a high-water mark. A commit C#
  // started (`setOpen`) answers no request; a held one stays unanswered.
  const runRequest = (payload: Record<string, unknown>) => {
    if (typeof payload.request === 'number') {
      ran = Math.max(ran, payload.request);
    }
  };

  // The popup store's open-change sequence (ADR 05 §2): the consumer first, a cancel honoured, then the write and the relay.
  const commit = (payload: Record<string, unknown>, channel: 'session' | 'trigger' | 'floating' | null = null): HarnessChangeDetails => {
    const next = payload.open === true;
    // InteractionsSessionBehavior moves its answered counter for a request it routes; a trigger's request answers by `ran`.
    const movesAnswered = options.channelAnswers !== true || channel === 'session';
    const sendsAnswer = options.channelAnswers !== true || channel !== 'floating';
    const change = details(payload);
    changes.push({ open: next, details: change });
    options.onOpenChange?.(next, change);
    if (options.ignore === true && options.commit !== false) {
      runRequest(payload);
      sendSession();
      return change;
    }
    if (change.isCanceled || options.commit === false) {
      // C# answers the request all the same (the commit-path `update` of the answered counter), unless a test plays
      // a commit that has not arrived yet.
      if (answering && options.commit !== false && sendsAnswer) {
        if (movesAnswered) {
          answered += 1;
        }
        runRequest(payload);
        sendSession();
      }
      return change;
    }
    if (answering && movesAnswered) {
      answered += 1;
    }
    runRequest(payload);
    const closes = open && !next;
    open = next || options.keepOpen === true;
    revision += 1;
    if (next && change.triggerId !== null) {
      activeTriggerId = change.triggerId;
    }
    // 2026-11-25, issue 297 (settled by the orchestrator 2026-11-25): PSH-STA-45 (popupStoreUtils.ts:586-595), the unmount
    // clears the active trigger in the lifecycle's write; a close played with `clearTrigger` is such an unmount.
    if (!next && payload.clearTrigger === true) {
      activeTriggerId = null;
    }
    if (batching && !next) {
      batchClose = { revision, reason: change.reason };
    }
    relay = {
      revision,
      reason: change.reason,
      eventKind: change.event?.kind ?? null,
      eventType: change.event?.type ?? null,
      pointerType: change.event?.pointerType ?? null,
      triggerId: change.triggerId,
      ...(closes ? { closes } : {}),
      ...(batching && next && batchClose !== null ? { coalescedCloseRevision: batchClose.revision, coalescedCloseReason: batchClose.reason } : {}),
    };
    sendSession();
    return change;
  };

  const verdictOf = (change: HarnessChangeDetails): DecisionPolicy => {
    if (change.isCanceled) {
      return change.isPropagationAllowed ? 'run' : 'stop';
    }
    return change.isPropagationAllowed ? 'prevent' : 'prevent-and-stop';
  };

  const twinFor = (channel: 'session' | 'trigger' | 'floating'): DotNetTwin => ({
    invokeMethod<T>(methodName: string, ...args: unknown[]): T {
      if (!options.synchronous) {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      }
      switch (methodName) {
        case 'Ping':
          return true as T;
        case 'OnPressing': {
          stash = JSON.parse(args[0] as string) as Record<string, unknown>;
          pressings.push(stash);
          return undefined as T;
        }
        case 'Decide': {
          const point = args[0] as string;
          const event = JSON.parse(args[1] as string) as EventInfo;
          decisions.push({ point, event });
          if (point === 'press') {
            const pressed = stash;
            stash = null;
            if (options.onTriggerClick?.(event) === false) {
              // C# answers a press the consumer vetoed (InteractionsTriggerBehavior.AnswerRunAsync).
              if (answering && pressed !== null) {
                answered += 1;
                runRequest(pressed);
                sendSession();
              }
              return 'stop' as T;
            }
            if (pressed !== null) {
              commit({ open: pressed.open, reason: (pressed.reason as string | undefined) ?? 'trigger-press', event, triggerId: pressed.triggerId, request: pressed.request });
            }
            return 'run' as T;
          }
          if (point === 'escape') {
            return verdictOf(commit({ open: false, reason: 'escape-key', event, triggerId: null })) as T;
          }
          return 'run' as T;
        }
        default:
          throw new Error(`Unexpected synchronous call to ${methodName}`);
      }
    },
    invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
      if (args.length === 0) {
        return line.send(() => true as T);
      }
      const payload = JSON.parse(args[0] as string) as Record<string, unknown>;
      requests.push({ method: methodName, payload });
      return line.send(() => arrive<T>(channel, methodName, payload) as T);
    },
  });

  // What C# does with a request that reached it: its answer, or the call that waits for one.
  const arrive = <T>(channel: 'session' | 'trigger' | 'floating', methodName: string, payload: Record<string, unknown>): T | Promise<T> => {
    if (options.reject === true) {
      return Promise.reject(new Error('The circuit is gone.'));
    }
    if (methodName === 'OnRequest') {
      // ADR 04 Amendments 2026-12-04: the invocation settles once C# ran the request, with the store's result (whether the
      // change was applied); a request the harness records without running (`commit: false`) settles with none.
      const run = () => {
        const change = commit(payload, channel);
        return (options.commit === false ? undefined : options.ignore !== true && !change.isCanceled) as T;
      };
      if (options.deferred === true) {
        return new Promise<T>((resolve) => {
          deferredRequests.push(() => resolve(run()));
        });
      }
      return run();
    } else if (methodName === 'OnPress') {
      if (options.onTriggerClick?.(payload.event as EventInfo) !== false) {
        commit({ ...payload, reason: (payload.reason as string | undefined) ?? 'trigger-press' });
      } else if (answering) {
        // C# answers a press the consumer vetoed (InteractionsTriggerBehavior.AnswerRunAsync).
        answered += 1;
        runRequest(payload);
        sendSession();
      }
    }
    return undefined as T;
  };

  const track = (handle: TwinHandle): TwinHandle => {
    handles.push(handle);
    return handle;
  };

  let ids = 0;
  const ensureId = (element: HTMLElement) => {
    if (!element.id) {
      ids += 1;
      element.id = `${token}-element-${ids}`;
    }
  };

  return {
    token,
    line,
    get open() {
      return open;
    },
    get revision() {
      return revision;
    },
    get activeTriggerId() {
      return activeTriggerId;
    },
    requests,
    changes,
    decisions,
    pressings,
    attachSession(extra = {}) {
      sessionOptions = {
        ...extra,
        sessionToken: token,
        relay,
        session: { ...extra.session, open, activeTriggerId },
      };
      sessionHandle = track(attach(null, JSON.stringify(sessionOptions), twinFor('session')));
      return sessionHandle;
    },
    attachTrigger(element, extra = {}) {
      ensureId(element);
      return track(attach(element, JSON.stringify({ trigger: {}, ...extra, sessionToken: token }), twinFor('trigger')));
    },
    attachFloating(element, extra = {}) {
      ensureId(element);
      return track(attach(element, JSON.stringify({ floating: {}, ...extra, sessionToken: token }), twinFor('floating')));
    },
    updateSession(extra) {
      sessionOptions = { ...sessionOptions, ...extra, session: { ...sessionOptions.session, ...extra.session } };
      sendSession();
    },
    setReference(element) {
      ensureId(element);
      activeTriggerId = element.id;
      sendSession();
    },
    setOpen(next, reason = 'none', triggerId = null, eventType, close) {
      const event = eventType === undefined ? null : { kind: 'MouseEvent', type: eventType, pointerType: 'mouse' };
      commit({ open: next, reason, event, triggerId, ...(close?.clearTrigger === true ? { clearTrigger: true } : {}) });
    },
    coalesce(run) {
      batching = true;
      batchClose = null;
      try {
        run();
      } finally {
        batching = false;
        batchClose = null;
      }
      sendSession();
    },
    get answering() {
      return answering;
    },
    set answering(value: boolean) {
      answering = value;
    },
    runRequests() {
      for (const run of deferredRequests.splice(0)) {
        run();
      }
    },
    get holdingUpdates() {
      return holdingUpdates;
    },
    set holdingUpdates(value: boolean) {
      holdingUpdates = value;
      if (!value && heldUpdate) {
        heldUpdate = false;
        sessionHandle?.update(JSON.stringify(sessionOptions));
      }
    },
    dispose() {
      for (const handle of handles.splice(0)) {
        handle.dispose();
      }
      sessionHandle = null;
    },
  };
}
