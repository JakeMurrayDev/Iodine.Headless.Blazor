// The JavaScript half of the twin contract: what every module receives from `attach` and what it
// hands back. No module-level registries: everything a handle needs lives in the handle's closure. The page-global state,
// all on `globalThis`, is the map of shadow roots the `portal` module moved nodes into (`registerShadowRoot`), the runtimes
// that reported themselves (`markRuntime`) and the live handles a closed circuit disposes (`disposeCircuitHandles`).
import { eventInfo } from './event-info';

/** The twin's `DotNetObjectReference`, as Blazor's JS interop revives it. */
export interface DotNetTwin {
  invokeMethod<T>(methodName: string, ...args: unknown[]): T;
  invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T>;
}

// Mirrors `DecisionPolicy` in C# and its `ToLiteral()`, member by member.
/** The literal of every verdict, in the order of the C# members. */
export const decisionPolicies = ['run', 'stop', 'start', 'prevent-and-stop', 'prevent'] as const;

/**
 * The verdict of a decision point, and the fallback policies a module applies when C# cannot be asked synchronously:
 * `prevent-and-stop` calls `preventDefault()` and `stopPropagation()` on the event, `prevent` only `preventDefault()`.
 */
export type DecisionPolicy = (typeof decisionPolicies)[number];

// ADR 04 Amendments 2026-10-27 (element-typed option values cross as interop arguments): mirrors `TwinReferences` in C#.
/**
 * The references `attach(elementOrId, options, self, references)` and `update(options, references)` receive after the
 * options string: the elements and script-held objects (a closed shadow root, say) that the options' element-typed
 * values name by index, revived by Blazor. Absent when the twin sent none.
 */
export type TwinReferences = readonly unknown[] | null | undefined;

// ADR 04 Amendments 2026-10-28 (design point 9 of M4 track 8): mirrors the capture ids `TwinBase` sends.
/**
 * The capture ids C# sends after the references whenever an `ElementReference` crosses: the attached element's first
 * (`null` for an id or the token form), then one per reference in order (`null` for one that is not an element). Blazor
 * revives an `ElementReference` with a document query for `[_bl_<id>]`, which pierces no shadow root, so an element the
 * `portal` module moved into one arrives as `null` and is found again by its capture id. Absent when none crossed.
 */
export type TwinCaptures = readonly (string | null)[] | null | undefined;

/** What `attach` returns to C#: the per-element handle with `update(optionsJson, references, captures)` and `dispose()`. */
export interface TwinHandle {
  update(optionsJson: string, references?: TwinReferences, captures?: TwinCaptures): void;
  dispose(): void;
}

/** The fields every options record carries; mirrors `TwinOptions` in C#. */
export interface TwinOptions {
  style?: string | null;
}

/** The module's channel to its twin: decision points and callbacks, one message per state change. */
export interface TwinChannel {
  /**
   * Resolves a decision point. On WebAssembly the twin's C# chain runs synchronously inside the dispatch and its
   * verdict is returned; elsewhere the fallback policy is returned without a call. The mode is detected from the
   * runtime, per channel, by one probe (`Ping`) on the first decision: Blazor Server's dispatcher throws
   * synchronously on `invokeMethod`, WebAssembly's answers.
   */
  decide(point: string, event: Event | undefined, fallback: DecisionPolicy): DecisionPolicy;
  /**
   * Whether the twin answers synchronous invocations (WebAssembly), from the same probe `decide` uses. A module reads it
   * to hand state over through a synchronous `[JSInvokable]` method just before it asks a decision point.
   */
  readonly synchronous: boolean;
  /** Whether `decide` ran the C# chain on the last call (`true`) or returned the fallback (`false`). */
  readonly lastDecisionWasSynchronous: boolean;
  /**
   * Sends one callback payload to the twin's `[JSInvokable]` method; never awaited by the module. A delivery the runtime
   * rejects because the twin is gone (its circuit no longer available, its reference disposed) marks the channel lost:
   * later reports send nothing, `decide` returns the fallback, and the `onLost` callbacks run once. Only Blazor's own
   * sentences count. Any other rejection (a failure of the twin's handler) is reported as an uncaught error
   * (`reportError`) and leaves the channel live, unless the delivery is sent `again`: the first one reported it. One too long
   * for Blazor Server, which closes the connection at it, goes once.
   * @returns What is known of the payload's arrival, for `whenUnanswered`.
   */
  report(methodName: string, payload: unknown, again?: boolean): Delivery;
  /**
   * Calls `callback` once, when C#'s answer to a message can no longer come. `ASK_AFTER_MS` from now, and every `ASK_AGAIN_MS`
   * then (more rarely after a minute without an answer), the channel asks C# a question. The connection keeps its messages in order, so an answered question proves that a
   * message sent before it and not received was lost. A server that is only slow answers neither, and the wait goes on. A
   * message C# received, whose answer is still missing after `ANSWERED_QUESTIONS` further questions, had its answer lost.
   * WebAssembly loses nothing: there the callback never runs.
   * @param delivery The message.
   * @param callback Called at most once.
   * @param running The name of a method of the twin that tells whether C# still runs such a message, for a method whose call
   * settles only when it has run.
   * @returns Ends the watch; to be called when the answer came.
   */
  whenUnanswered(delivery: Delivery, callback: () => void, running?: string): () => void;
  /**
   * Calls `callback` once, when C# answers the questions asked `ASK_AFTER_MS` from now: the bound of a wait that has gone wrong,
   * such as the one for a list no render shows. A server that is seconds behind does not end it. The answer of one that has
   * just caught up comes ahead of what its renders still send, so `QUESTIONS_IN_A_ROW` are asked, each after the last answer.
   * @param callback Called at most once.
   * @param now Asks at once, for a wait that ends by itself within those round trips.
   * @returns Ends the wait.
   */
  whenAnswering(callback: () => void, now?: boolean): () => void;
  /**
   * Calls `callback` once, if C# never took a message: the connection lost it, or the answer that would have settled its call.
   * From `ASK_AFTER_MS` on, while the call has not settled, the channel asks C# a question every `ASK_AGAIN_MS`; an answer
   * proves the message lost, since the connection keeps its messages in order. A message C# took asks nothing, and one a slow
   * server holds is waited for. WebAssembly loses nothing: there the callback never runs. Issue 550: a module sends the edit
   * again, and C# takes each edit once.
   * @param delivery The message.
   * @param callback Called at most once.
   * @returns Ends the watch.
   */
  whenLost(delivery: Delivery, callback: () => void): () => void;
  /**
   * Registers a callback that runs once when the channel learns its twin is gone, so the module can dispose the orphaned
   * handle; it runs at once when the channel is already lost.
   */
  onLost(callback: () => void): void;
}

// The infrastructure audit (2026-12-01; the popup mechanisms' F2/F6, Slider's F11): Blazor rejects a call to a twin whose
// circuit is disposed with "The circuit associated with this dispatcher is no longer available." and a call through a
// disposed reference with "There is no tracked object with id ...". A connection that is only interrupted queues or holds
// the call instead, so it never marks a channel lost.
// Review item 5: only Blazor's own sentences match, whole. The first is thrown by the page (blazor.web.js's
// throwIfDispatchingWhenDisposed); the second is Microsoft.JSInterop's ArgumentException, whose text reaches the page with
// its type and stack on WebAssembly or with DetailedErrors. A consumer's exception that merely mentions either phrase
// never mutes the channel.
const circuitGone = 'The circuit associated with this dispatcher is no longer available.';
const referenceDisposed = /(^|: )There is no tracked object with id '\d+'\. Perhaps the DotNetObjectReference instance was already disposed\./;

function isLostTwin(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message === circuitGone || referenceDisposed.test(message);
}

// A failure of the twin's handler is the page's to see, as an uncaught error; the channel stays live.
function reportFailure(error: unknown): void {
  if (typeof globalThis.reportError === 'function') {
    globalThis.reportError(error);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}

// Blazor Server's dispatcher throws before the call leaves the page.
function answersSynchronously(twin: DotNetTwin): boolean {
  try {
    return twin.invokeMethod<boolean>('Ping') === true;
  } catch {
    return false;
  }
}

/** What is known of a message a module sent to its twin. */
export interface Delivery {
  /** Whether C# took the message: its call settled, with a result or an error. */
  received: boolean;
  /** Runs as C# has taken it, ahead of a later message of the same packet. */
  onReceived?: () => void;
}

/**
 * Notes when C# takes a message.
 * @param call The message's call, as `invokeMethodAsync` returned it: a promise derived from it settles after the call of a
 * later message that came in the same packet.
 * @returns The message's delivery.
 */
export function deliveryOf(call: Promise<unknown>): Delivery {
  const delivery: Delivery = { received: false };
  const receive = () => {
    delivery.received = true;
    delivery.onReceived?.();
  };
  call.then(receive, receive);
  return delivery;
}

/** How long a module waits for C#'s answer before it asks whether the message was lost, in milliseconds. */
const ASK_AFTER_MS = 5_000;

/** The time between two questions, in milliseconds: once the first is due, a part waits that long at most after a reconnect. */
const ASK_AGAIN_MS = 2_000;

/** The questions asked at that pace: a minute's. After a minute without an answer the next ones come less often. */
const QUICK_QUESTIONS = 30;

/** The time between two later questions, in milliseconds. */
const ASK_RARELY_MS = 10_000;

/** The questions, each asked after the last answer, that C# answers after it received a message before its answer counts as lost. */
const ANSWERED_QUESTIONS = 6;

/** The round trips that show a server is not behind (`TwinChannel.whenAnswering`): a render, its acknowledgement and an attach. */
const QUESTIONS_IN_A_ROW = 4;

/** What fits into one message to Blazor Server, in bytes: 32 KB, unless the application raises the limit, less what Blazor puts around it. */
const LONGEST_MESSAGE = 32_000;

// At a longer message the hub closes the connection, which is how that message was lost, and it would close it each time. A character takes three
// bytes at most.
function isTooLong(message: string): boolean {
  return message.length > LONGEST_MESSAGE / 3 && new TextEncoder().encode(JSON.stringify([message])).length > LONGEST_MESSAGE;
}

/**
 * Creates a module's channel to its twin.
 * @param twin The twin's `DotNetObjectReference` received with `attach`.
 * @returns The channel; its synchronous-invoke detection is cached for the channel's lifetime.
 */
export function createTwinChannel(twin: DotNetTwin): TwinChannel {
  let synchronous: boolean | undefined;
  let lastSynchronous = false;
  let lost = false;
  let lostCallbacks: (() => void)[] | null = null;

  function markLost(): void {
    if (lost) {
      return;
    }
    lost = true;
    const callbacks = lostCallbacks;
    lostCallbacks = null;
    for (const callback of callbacks ?? []) {
      callback();
    }
  }

  function supportsSynchronousInvoke(): boolean {
    return (synchronous ??= answersSynchronously(twin));
  }

  // Asks C# the same question again and again, as a question can be lost too, until the answer to one of them settles what
  // `ask`, called with each, waits to know; `'ask again'` asks the next at once. A server that catches up answers the questions
  // it has at once. A twin disposed meanwhile refuses the question, which answers it as well.
  function askRepeatedly(settled: () => void, question: string, ask: () => (answer?: unknown) => boolean | 'ask again', firstAfter = ASK_AFTER_MS): () => void {
    let ended = false;
    let unanswered = 0;
    const stop = (): void => {
      ended = true;
      clearTimeout(timer);
    };
    const next = (): void => {
      clearTimeout(timer);
      unanswered += 1;
      timer = setTimeout(next, unanswered < QUICK_QUESTIONS ? ASK_AGAIN_MS : ASK_RARELY_MS);
      const settles = ask();
      const hear = (answer?: unknown): void => {
        unanswered = 0;
        const outcome = ended ? false : settles(answer);
        if (outcome === true) {
          stop();
          settled();
        } else if (outcome === 'ask again') {
          next();
        } else if (!ended) {
          // C# answers again, so the next question is not a rare one.
          clearTimeout(timer);
          timer = setTimeout(next, ASK_AGAIN_MS);
        }
      };
      twin.invokeMethodAsync<unknown>(question).then(hear, () => hear());
    };
    let timer = setTimeout(next, firstAfter);
    return stop;
  }

  return {
    decide(point, event, fallback) {
      if (lost || !supportsSynchronousInvoke()) {
        lastSynchronous = false;
        return fallback;
      }
      lastSynchronous = true;
      return twin.invokeMethod<DecisionPolicy>('Decide', point, JSON.stringify(eventInfo(event)));
    },
    get synchronous() {
      return supportsSynchronousInvoke();
    },
    get lastDecisionWasSynchronous() {
      return lastSynchronous;
    },
    report(methodName, payload, again = false) {
      const message = JSON.stringify(payload);
      if (lost || (again && isTooLong(message))) {
        return { received: true };
      }
      const call = twin.invokeMethodAsync<void>(methodName, message);
      const delivery = deliveryOf(call);
      call.catch((error: unknown) => {
        if (isLostTwin(error)) {
          markLost();
        } else if (!again) {
          reportFailure(error);
        }
      });
      return delivery;
    },
    // Blazor sends nothing again after a connection that dropped and came back, and tells the page of neither the message nor
    // the answer that was lost with it. Time alone can't tell: a server seconds behind looks the same until it answers.
    whenUnanswered(delivery, callback, running) {
      if (lost || supportsSynchronousInvoke()) {
        return () => {};
      }
      let answeredSince = 0;
      return askRepeatedly(callback, running ?? 'Ping', () => {
        const receivedBefore = delivery.received;
        const asked = answeredSince;
        return (answer) => {
          if (running !== undefined && answer === true) {
            return false;
          }
          answeredSince += receivedBefore && asked === answeredSince ? 1 : 0;
          return !delivery.received || answeredSince >= ANSWERED_QUESTIONS;
        };
      });
    },
    whenAnswering(callback, now = false) {
      if (supportsSynchronousInvoke()) {
        const timer = setTimeout(callback, ASK_AFTER_MS);
        return () => clearTimeout(timer);
      }
      let answers = 0;
      return askRepeatedly(callback, 'Ping', () => {
        const asked = answers;
        return () => {
          if (asked !== answers) {
            return false;
          }
          answers += 1;
          return answers >= QUESTIONS_IN_A_ROW || 'ask again';
        };
      }, now ? 0 : ASK_AFTER_MS);
    },
    whenLost(delivery, callback) {
      if (lost || supportsSynchronousInvoke()) {
        return () => {};
      }
      let stopAsking: (() => void) | null = null;
      const timer = setTimeout(() => {
        if (!delivery.received) {
          stopAsking = askRepeatedly(() => !delivery.received && callback(), 'Ping', () => () => true, 0);
        }
      }, ASK_AFTER_MS);
      return () => {
        clearTimeout(timer);
        stopAsking?.();
      };
    },
    onLost(callback) {
      if (lost) {
        callback();
        return;
      }
      (lostCallbacks ??= []).push(callback);
    },
  };
}

// The sweep of 2026-12-02 (ADR 04 Amendments 2026-12-02): each module hands the handle it returns to C# here, so a lost
// circuit stops the handle's listeners, observers and timers. The loss can also follow C#'s own dispose (a report rejected
// because the reference was already disposed), so the handle's dispose runs once; the handle stays the object passed in,
// since modules compare it with the one they stored on the element.
/**
 * Disposes `handle` when `channel` learns its twin is gone, and makes its `dispose` run once.
 * @param channel The handle's channel, or `undefined` for a handle that has none (it is then returned as it is).
 * @param handle The handle the module returns to C#.
 * @returns `handle`.
 */
export function disposeOnLost<T extends { dispose(): void }>(channel: TwinChannel | null | undefined, handle: T): T {
  if (!channel) {
    return handle;
  }
  trackHandle(handle, () => channel.synchronous);
  channel.onLost(() => handle.dispose());
  return handle;
}

// The pause and resume of a circuit (ADR 04 Amendments 2026-12-01, "Page-global state across circuits"): a page can go on
// in a new circuit, by `Blazor.resumeCircuit()`, which the project template's reconnect dialog also calls once the server
// no longer holds the old one. C# then never disposes the old circuit's handles, so an open dialog stayed on the page with
// its scroll lock and its inert page, and the new circuit's tokens, which start again, met the old sessions. Blazor tells
// the page when a circuit closes, before the next one starts (`initializer.ts`), and every live handle of it is disposed
// then. Kept on `globalThis`, as the shadow roots are: the initializer is a bundle of its own.
const circuitHandlesKey = Symbol.for('iodine.circuitHandles');

/** A live handle: whether its twin answers synchronously (WebAssembly), and its disposal. */
interface LiveHandle {
  synchronous(): boolean;
  dispose(): void;
}

function liveHandles(): Set<LiveHandle> {
  const global = globalThis as unknown as Record<symbol, Set<LiveHandle> | undefined>;
  return (global[circuitHandlesKey] ??= new Set<LiveHandle>());
}

function trackHandle<T extends { dispose(): void }>(handle: T, synchronous: () => boolean): void {
  const dispose = handle.dispose;
  const entry: LiveHandle = { synchronous, dispose: () => handle.dispose() };
  let disposed = false;
  handle.dispose = function disposeOnce(this: T) {
    if (disposed) {
      return;
    }
    disposed = true;
    liveHandles().delete(entry);
    dispose.call(this);
  };
  liveHandles().add(entry);
}

/**
 * Disposes `handle` when its Server circuit closes, and makes its `dispose` run once: `disposeOnLost` for a handle that
 * reports nothing through a channel.
 * @param twin The twin's `DotNetObjectReference` received with `attach`.
 * @param handle The handle the module returns to C#.
 * @returns `handle`.
 */
export function disposeWithCircuit<T extends { dispose(): void }>(twin: DotNetTwin, handle: T): T {
  trackHandle(handle, () => answersSynchronously(twin));
  return handle;
}

// Issue 549 (decision record 21): Blazor sends no message again after a connection that dropped and came back. The server
// asks whether its calls arrived, and sends again an attach or an update whose answer never came, with `true` after the
// arguments of the first. The connection took the call, or only its answer: the page takes each once. An attach sent again for a
// handle the page made returns that handle; an update sent again with what the handle applied last does nothing, since the
// page may have acted since and the update is no newer than what it shows.
/** The arguments of `attach`: the element or its id, the options, the twin, and the references and capture ids if any. */
type AttachArguments = [elementOrId: unknown, optionsJson: string, twin: DotNetTwin, references?: readonly unknown[] | null, captures?: readonly (string | null)[] | null];

/** The arguments of the first call, from those of a call sent again: the absent ones were sent as `null`. */
function firstArguments(args: unknown[], count: number, required: number): unknown[] {
  const first = args.slice(0, count);
  while (first.length > required && first[first.length - 1] == null) {
    first.pop();
  }
  return first;
}

function sameReferences(next: unknown, applied: unknown): boolean {
  if (!Array.isArray(next) || !Array.isArray(applied)) {
    return next == null && applied == null;
  }
  return next.length === applied.length && next.every((reference, index) => reference === applied[index]);
}

/**
 * Makes a module's `attach` take a call the server sent again once (issue 549, decision record 21).
 * @param attach The module's attach.
 * @returns The `attach` the module exports.
 */
export function keyedAttach<F extends (...args: never[]) => unknown>(attach: F): F {
  // By twin (its reference's id; the object itself for a test's fake), then by element and options.
  const live = new Map<unknown, Map<string, object>>();
  // Where each handle is listed. A module that returns its live handle for an element it attached already returns the same
  // handle, or the one inside it, whose `update` is the same function: that function is wrapped once.
  const listings = new WeakMap<object, { twin: unknown; key: string }[]>();
  const keyedUpdates = new WeakMap<Function, Function>();
  const wrappers = new WeakSet<Function>();
  const run = attach as unknown as (...args: unknown[]) => unknown;
  return function keyed(this: unknown, ...args: unknown[]): unknown {
    const [elementOrId, optionsJson, twin, references, captures] = args as AttachArguments;
    const again = args.length > 5 && args[5] === true;
    const capture = captures?.[0];
    const target = typeof capture === 'string' ? `c${capture}` : typeof elementOrId === 'string' ? `i${elementOrId}` : elementOrId == null ? 't' : null;
    const id = (twin as { _id?: unknown } | null)?._id;
    const owner = typeof id === 'number' ? id : twin;
    const key = target === null ? null : `${target}\u0000${optionsJson}`;
    if (again && key !== null) {
      const handle = live.get(owner)?.get(key);
      if (handle) {
        return handle;
      }
    }
    const handle = run.apply(this, again ? firstArguments(args, 5, 3) : args) as { update?: Function; dispose?: Function } | null;
    if (handle === null || typeof handle !== 'object' || typeof handle.dispose !== 'function') {
      return handle;
    }
    const update = handle.update;
    if (typeof update === 'function' && !wrappers.has(update)) {
      let keyedUpdate = keyedUpdates.get(update);
      if (!keyedUpdate) {
        let applied: unknown = optionsJson;
        let appliedReferences: unknown = references;
        keyedUpdate = function (this: unknown, ...next: unknown[]): unknown {
          const sentAgain = next.length > 3 && next[3] === true;
          const sent = sentAgain ? firstArguments(next, 3, 1) : next;
          if (sentAgain && sent[0] === applied && sameReferences(sent[1], appliedReferences)) {
            return undefined;
          }
          applied = sent[0];
          appliedReferences = sent[1];
          return update.apply(this, sent);
        };
        keyedUpdates.set(update, keyedUpdate);
        wrappers.add(keyedUpdate);
      }
      handle.update = keyedUpdate;
    }
    let listed = listings.get(handle);
    if (!listed) {
      const entries: { twin: unknown; key: string }[] = [];
      listed = entries;
      listings.set(handle, entries);
      const dispose = handle.dispose;
      handle.dispose = function (this: unknown, ...disposeArgs: unknown[]): unknown {
        for (const entry of entries) {
          const handles = live.get(entry.twin);
          if (handles?.get(entry.key) === handle) {
            handles.delete(entry.key);
            if (handles.size === 0) {
              live.delete(entry.twin);
            }
          }
        }
        entries.length = 0;
        return dispose.apply(this, disposeArgs);
      };
    }
    if (key !== null) {
      let handles = live.get(owner);
      if (!handles) {
        handles = new Map();
        live.set(owner, handles);
      }
      handles.set(key, handle);
      listed.push({ twin: owner, key });
    }
    return handle;
  } as unknown as F;
}

/**
 * Disposes every live handle of the page's Server circuit, whose C# half is gone; a WebAssembly runtime's handles stay. A
 * handle whose disposal throws does not stop the others; its error is reported as an uncaught one.
 */
export function disposeCircuitHandles(): void {
  for (const entry of [...liveHandles()]) {
    if (entry.synchronous()) {
      continue;
    }
    try {
      entry.dispose();
    } catch (error) {
      reportFailure(error);
    }
  }
}

// ADR 04 Amendments 2026-10-28 (design point 9 of M4 track 8): the shadow roots the `portal` module moved nodes into,
// counted per registration and kept on `globalThis`, so every bundle of the library reads the one page-global map. ADR 04
// Amendments 2026-11-26 (issue 316; design point 5 (a), chosen by the user 2026-11-26): the documents of same-origin frames
// the module moved nodes into share it, since Blazor's document query misses those elements too.
const shadowRootsKey = Symbol.for('iodine.shadowRoots');

/** A root the lookups search beside the host document: a shadow root, or a same-origin frame's document. */
type RegisteredRoot = ShadowRoot | Document;

function shadowRoots(): Map<RegisteredRoot, number> {
  const global = globalThis as unknown as Record<symbol, Map<RegisteredRoot, number> | undefined>;
  return (global[shadowRootsKey] ??= new Map<RegisteredRoot, number>());
}

function registerRoot(root: RegisteredRoot): () => void {
  const roots = shadowRoots();
  roots.set(root, (roots.get(root) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const remaining = (roots.get(root) ?? 1) - 1;
    if (remaining > 0) {
      roots.set(root, remaining);
    } else {
      roots.delete(root);
    }
  };
}

/**
 * Registers a shadow root the `portal` module moved a node into, so the elements C# references inside it resolve.
 * @param root The shadow root.
 * @returns A function that releases this registration; the root is forgotten once every registration is released.
 */
export function registerShadowRoot(root: ShadowRoot): () => void {
  return registerRoot(root);
}

/**
 * Registers the document of a same-origin frame the `portal` module moved a node into, so the elements C# references
 * inside it resolve.
 * @param frameDocument The frame's document; the host document is never registered.
 * @returns A function that releases this registration; the document is forgotten once every registration is released.
 */
export function registerDocument(frameDocument: Document): () => void {
  return frameDocument === document ? () => {} : registerRoot(frameDocument);
}

function findInShadowRoots(find: (root: RegisteredRoot) => Element | null): Element | null {
  for (const root of shadowRoots().keys()) {
    const found = find(root);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

// An element of a same-origin frame is an HTMLElement of the frame's realm, not of this one.
function isRealmHTMLElement(element: unknown): element is HTMLElement {
  if (element instanceof HTMLElement) {
    return true;
  }
  const view = (element as Node | null)?.ownerDocument?.defaultView as (Window & typeof globalThis) | null | undefined;
  return view != null && element instanceof view.HTMLElement;
}

export function findCaptured(captureId: string | null | undefined): Element | null {
  return captureId ? findInShadowRoots((root) => root.querySelector(`[_bl_${captureId}]`)) : null;
}

// A substitute callback leaves the part without an ElementReference, so the generated id is passed instead.
/**
 * Resolves `attach`'s first argument: the element itself, or the id of the element in the document. An element Blazor
 * revived as `null` (inside a shadow root) is found by its capture id, and an id no document element carries is looked
 * up in the registered shadow roots.
 * @param elementOrId The element, its `id` attribute, or `null` when Blazor could not revive the reference.
 * @param captureId The element's capture id, when C# sent one.
 * @returns The HTML element.
 * @throws When no element has that id or capture id, or the reference is not an HTML element.
 */
export function resolveElement(elementOrId: Element | string | null, captureId?: string | null): HTMLElement {
  const element =
    typeof elementOrId === 'string'
      ? (document.getElementById(elementOrId) ?? findInShadowRoots((root) => root.getElementById(elementOrId)))
      : (elementOrId ?? findCaptured(captureId));
  if (!isRealmHTMLElement(element)) {
    throw new Error(`Iodine: no element for ${typeof elementOrId === 'string' ? `id '${elementOrId}'` : 'the reference'}`);
  }
  return element;
}

/** `attach`'s first argument: the element, its id, or `null` for the token form (a handle without an element). */
export type AttachTarget = Element | string | null;

/**
 * Resolves `attach`'s first argument, the token form included: `null` with no capture id attaches a handle that has no
 * element (a part that renders none, keyed by a token in its options), otherwise the element itself, the element its
 * capture id names inside a registered shadow root, or the id of the element in the document.
 * @param elementOrId The element, its `id` attribute, or `null`.
 * @param captures The capture ids `attach` received, whose first entry is the element's.
 * @returns The HTML element, or `null` for the token form.
 * @throws When an id or a capture id names no element or the reference is not an HTML element.
 */
export function attachTarget(elementOrId: AttachTarget, captures?: TwinCaptures): HTMLElement | null {
  const captureId = captures?.[0] ?? null;
  return elementOrId === null && captureId === null ? null : resolveElement(elementOrId, captureId);
}

/**
 * Resolves an element-typed option: the option holds the index of its reference in the array `attach` or `update`
 * received after the options string, in an `int?` field the module names (`containerRef` on the portal's options). A
 * reference Blazor revived as `null` is found by its capture id inside a registered shadow root.
 * @param references The references received with the options; `null` or `undefined` when the twin sent none.
 * @param index The option's value: the index, or `null` or `undefined` when the option is absent.
 * @param captures The capture ids received with the references, whose entry `index + 1` is this reference's.
 * @returns The revived reference (an element, or the object a script holds), or `null` when there is none at the index.
 */
export function resolveReference<T = unknown>(references: TwinReferences, index: number | null | undefined, captures?: TwinCaptures): T | null {
  if (index == null || index < 0) {
    return null;
  }
  const revived = references != null && index < references.length ? references[index] : undefined;
  if (revived != null) {
    return revived as T;
  }
  return (findCaptured(captures?.[index + 1]) as T | null) ?? null;
}

/**
 * Parses the options JSON received with `attach` or `update`.
 * @param optionsJson The JSON string the twin serialised.
 * @returns The options record.
 */
export function parseOptions<T extends TwinOptions>(optionsJson: string): T {
  return JSON.parse(optionsJson) as T;
}

/**
 * Applies the consumer's merged style string. From `attach` on, JavaScript owns `element.style` and composes it from
 * this string plus the module's own declarations, which the caller applies after this.
 * @param element The host element.
 * @param options The options received with `attach` or `update`.
 */
export function applyConsumerStyle(element: HTMLElement, options: TwinOptions): void {
  element.style.cssText = options.style ?? '';
}

// Issue 90 (design point 10-90a (a), refined as (a2), chosen by the user 2026-11-30): one `PartIdGenerator` serves one
// runtime, so a page with a Server island and a WebAssembly island draws `base-ui-<n>` in both, and their ids and the
// tokens that key the modules' page-wide maps collide. Each runtime reports itself and its `PartIdScope` prefix while
// development warnings are on (`RuntimePageMarker`); two runtimes with the same prefix, none included, are warned about
// once. Kept on `globalThis`, as the shadow roots are, so every bundle reads one record.
const runtimeMarksKey = Symbol.for('iodine.runtimeMarks');

/** The runtimes the page's parts reported, with their `PartIdScope` prefix (`null` for none), and whether it warned. */
interface RuntimeMarks {
  prefixes: Map<string, string | null>;
  warned: boolean;
}

function runtimeMarks(): RuntimeMarks {
  const global = globalThis as unknown as Record<symbol, RuntimeMarks | undefined>;
  return (global[runtimeMarksKey] ??= { prefixes: new Map<string, string | null>(), warned: false });
}

/**
 * Records a runtime's report and warns, once per page, when two runtimes draw their ids with the same prefix.
 * @param runtime The runtime, `server` or `webassembly`.
 * @param prefix The prefix its `PartIdScope` set, or `null` while none did.
 */
export function markRuntime(runtime: string, prefix: string | null): void {
  const marks = runtimeMarks();
  marks.prefixes.set(runtime, prefix ?? null);
  if (marks.warned) {
    return;
  }
  const seen = new Set<string | null>();
  for (const value of marks.prefixes.values()) {
    if (seen.has(value)) {
      marks.warned = true;
      const form = value === null ? 'base-ui-<n>' : `base-ui-${value}-<n>`;
      console.warn(
        `Iodine: this page has parts from a Server and a WebAssembly runtime that both draw their ids as \`${form}\`, so their ids and their popup sessions collide. Wrap every island of one runtime in \`<PartIdScope Prefix="...">\`.`,
      );
      return;
    }
    seen.add(value);
  }
}

/** Forgets the page's runtime reports and its warning (the L3 tests' reset). */
export function resetRuntimeMarks(): void {
  const marks = runtimeMarks();
  marks.prefixes.clear();
  marks.warned = false;
}
