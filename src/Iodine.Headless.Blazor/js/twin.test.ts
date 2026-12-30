// L3 (ADR 06 §1): the twin channel of `twin.ts` against the fake twin in its Server form and its `synchronous: true`
// (WebAssembly) form. Port titles: Base UI has no counterpart.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTwin } from './test-support/fake-twin';
import { attachTarget, createTwinChannel, decisionPolicies, disposeOnLost, keyedAttach, markRuntime, registerDocument, registerShadowRoot, resetRuntimeMarks, resolveElement, resolveReference, type DotNetTwin } from './twin';

/** Wraps a fake twin so the test can count the synchronous invocations the channel makes. */
function counting(twin: DotNetTwin): { twin: DotNetTwin; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    twin: {
      invokeMethod<T>(methodName: string, ...args: unknown[]): T {
        calls.push(methodName);
        return twin.invokeMethod<T>(methodName, ...args);
      },
      invokeMethodAsync: twin.invokeMethodAsync.bind(twin),
    },
  };
}

// ADR 04 Amendments 2026-10-27 (element-typed option values cross as interop arguments): `attach` and `update` receive
// the references Blazor revived after the options string, and an element-typed option is the index of its reference.
describe('resolveReference', () => {
  it('port: an option index resolves to the revived reference attach or update received, and nothing resolves to null', () => {
    const element = document.createElement('div');
    const shadowRoot = element.attachShadow({ mode: 'closed' });
    const references: readonly unknown[] = [element, shadowRoot];

    expect(resolveReference<HTMLElement>(references, 0)).toBe(element);
    expect(resolveReference<ShadowRoot>(references, 1)).toBe(shadowRoot);
    expect(resolveReference(references, null)).toBeNull();
    expect(resolveReference(references, undefined)).toBeNull();
    expect(resolveReference(references, 2)).toBeNull();
    expect(resolveReference(undefined, 0)).toBeNull();
    expect(resolveReference(null, 0)).toBeNull();
  });
});

describe('createTwinChannel', () => {
  it('port: synchronous is true where the twin answers synchronous invocations, probed once for the channel', () => {
    const { twin, calls } = counting(createFakeTwin({ synchronous: true }).twin);
    const channel = createTwinChannel(twin);

    expect(channel.synchronous).toBe(true);
    expect(channel.synchronous).toBe(true);
    expect(channel.decide('select', undefined, 'run')).toBe('run');
    expect(calls).toEqual(['Ping', 'Decide']);
  });

  it('port: synchronous is false where the dispatcher refuses synchronous invocations, and decide then returns the fallback', () => {
    const { twin, calls } = counting(createFakeTwin().twin);
    const channel = createTwinChannel(twin);

    expect(channel.synchronous).toBe(false);
    expect(channel.decide('select', undefined, 'stop')).toBe('stop');
    expect(channel.lastDecisionWasSynchronous).toBe(false);
    expect(calls).toEqual(['Ping']);
  });
});

// The second review of the lost answers, 2026-12-17: a limit of five seconds took a slow server's answer for a lost one, and
// what the module then did chose or ran the wrong item.
describe('whenUnanswered and whenAnswering', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function watched(options: { synchronous?: boolean } = {}, running?: string) {
    const fake = createFakeTwin(options);
    const channel = createTwinChannel(fake.twin);
    const unanswered = vi.fn();
    const send = () => channel.whenUnanswered(channel.report('OnRequest', {}), unanswered, running);
    return { fake, channel, unanswered, send };
  }

  it('port: a message lost with the connection is unanswered once C# answers a later question', async () => {
    const { fake, unanswered, send } = watched();
    fake.line.set('down');
    send();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(unanswered).not.toHaveBeenCalled();

    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(unanswered).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect([unanswered.mock.calls.length, fake.questions.length]).toEqual([1, 5]);
  });

  // The third review, 2026-12-17: a page left offline asked every two seconds for as long as it stayed open.
  it('port: after a minute without an answer the questions come every ten seconds, and every two seconds again after one', async () => {
    const { fake, unanswered, send } = watched();
    send();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.questions).toHaveLength(1);
    fake.line.set('down');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.questions).toHaveLength(31);
    await vi.advanceTimersByTimeAsync(600_000);
    expect([fake.questions.length, unanswered.mock.calls.length]).toEqual([91, 0]);

    // The message was received, so it takes six answers: the first after ten seconds at most, the others two seconds apart.
    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(17_900);
    expect([fake.questions.length, unanswered.mock.calls.length]).toEqual([95, 0]);
    await vi.advanceTimersByTimeAsync(2_200);
    expect([fake.questions.length, unanswered.mock.calls.length]).toEqual([96, 1]);
  });

  it('port: a message a slow server has not taken yet is waited for, however long it takes', async () => {
    const { fake, unanswered, send } = watched();
    fake.line.set('slow');
    const stop = send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(unanswered).not.toHaveBeenCalled();

    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(0);
    expect(unanswered).not.toHaveBeenCalled();

    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([unanswered.mock.calls.length, fake.questions.length]).toEqual([0, 28]);
  });

  it('port: a watch that was stopped hears no answer to the question under way', async () => {
    const { fake, unanswered, send } = watched();
    fake.line.set('down');
    const stop = send();
    fake.line.set('slow');
    await vi.advanceTimersByTimeAsync(6_000);
    stop();

    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(60_000);

    expect([unanswered.mock.calls.length, fake.questions.length]).toEqual([0, 1]);
  });

  it('port: a message C# took whose answer is still missing after further questions is unanswered', async () => {
    const { unanswered, send } = watched();
    send();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(unanswered).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(unanswered).toHaveBeenCalledTimes(1);
  });

  it('port: a message C# still runs is waited for, and one that is neither running nor settled is unanswered', async () => {
    const { fake, unanswered, send } = watched({}, 'Running');
    fake.line.set('down');
    send();
    fake.line.set('up');
    fake.running = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(unanswered).not.toHaveBeenCalled();

    fake.running = false;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(unanswered).toHaveBeenCalledTimes(1);
    expect(new Set(fake.questions)).toEqual(new Set(['Running']));
  });

  it('port: a twin disposed meanwhile refuses the question, which answers it', async () => {
    const { fake, unanswered, send } = watched();
    fake.line.set('down');
    send();
    vi.spyOn(fake.twin, 'invokeMethodAsync').mockRejectedValue(new Error('There was an exception invoking \'Ping\'.'));

    await vi.advanceTimersByTimeAsync(5_000);

    expect(unanswered).toHaveBeenCalledTimes(1);
  });

  it('port: a wait that has gone wrong ends after five seconds, on a server that is seconds behind once it answers again', async () => {
    for (const { synchronous, state, until, questions } of [
      { synchronous: true, state: 'up', until: 5_000, questions: 0 },
      { synchronous: false, state: 'up', until: 5_000, questions: 4 },
      // The four asked while it was behind are answered at once, which counts as one answer: three round trips follow.
      { synchronous: false, state: 'slow', until: 12_000, questions: 7 },
    ] as const) {
      const { fake, channel } = watched({ synchronous });
      const ended = vi.fn();
      fake.line.set(state);
      channel.whenAnswering(ended);
      channel.whenAnswering(() => expect.unreachable())();
      await vi.advanceTimersByTimeAsync(until - 1);
      expect(ended).not.toHaveBeenCalled();

      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(1);
      expect([state, ended.mock.calls.length, vi.getTimerCount(), fake.questions.length]).toEqual([state, 1, 0, questions]);
    }
  });

  it('port: the questions a server that was behind answers all at once count as one round trip', async () => {
    const { fake, channel } = watched();
    const ended = vi.fn();
    fake.line.set('slow');
    channel.whenAnswering(ended);
    await vi.advanceTimersByTimeAsync(20_000);

    // It takes what came in so far, and is behind again.
    fake.line.set('up');
    fake.line.set('slow');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended).not.toHaveBeenCalled();

    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('port: WebAssembly, which loses nothing, is asked nothing', async () => {
    const { fake, unanswered, send } = watched({ synchronous: true });
    send();

    await vi.advanceTimersByTimeAsync(60_000);

    expect([unanswered.mock.calls.length, fake.questions.length, vi.getTimerCount()]).toEqual([0, 0, 0]);
  });
});

// The infrastructure audit (2026-12-01; the popup mechanisms' F2/F6 and Slider's F11): a module never awaits a report, so
// after the circuit is gone (Blazor rejects with "The circuit associated with this dispatcher is no longer available.") or
// the twin's reference was disposed, every report was an unhandled rejection, one per positioning pass or drag step.
describe('report after the twin is lost', () => {
  function losingTwin(message: string): { twin: DotNetTwin; calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      twin: {
        invokeMethod<T>(): T {
          throw new Error('synchronous calls are refused');
        },
        invokeMethodAsync<T>(): Promise<T> {
          calls += 1;
          return Promise.reject(new Error(message));
        },
      },
    };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each([
    { name: 'a circuit that is gone', message: 'The circuit associated with this dispatcher is no longer available.' },
    { name: 'a disposed twin reference', message: "There is no tracked object with id '7'. Perhaps the DotNetObjectReference instance was already disposed." },
  ])('port: a report rejected by $name is handled, and the channel goes quiet and tells its handle once', async ({ message }) => {
    const { twin, calls } = losingTwin(message);
    const channel = createTwinChannel(twin);
    const lost = vi.fn();
    channel.onLost(lost);

    channel.report('OnPlacement', { side: 'top' });
    await settle();
    channel.report('OnPlacement', { side: 'bottom' });
    await settle();

    expect(calls()).toBe(1);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(channel.decide('escape', undefined, 'prevent-and-stop')).toBe('prevent-and-stop');

    const late = vi.fn();
    channel.onLost(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  // The review of the audit's fixes, item 5: only Blazor's own phrases mark a channel lost. A failure of the twin's handler
  // whose text merely contains a similar phrase (a consumer's exception, with DetailedErrors or on WebAssembly) is reported
  // and leaves the channel live, or one exception would mute the module for good.
  it.each([
    { name: 'a phrase inside a consumer message', message: 'The order is no longer available.' },
    { name: 'a tracked-object phrase without Blazor\'s sentence', message: 'There is no tracked object for this order.' },
  ])('port: a report rejected with $name is reported and leaves the channel live', async ({ message }) => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const { twin, calls } = losingTwin(message);
    const channel = createTwinChannel(twin);
    const lost = vi.fn();
    channel.onLost(lost);

    channel.report('OnPlacement', { side: 'top' });
    await settle();
    channel.report('OnPlacement', { side: 'bottom' });
    await settle();

    expect(calls()).toBe(2);
    expect(lost).not.toHaveBeenCalled();
    expect(reported).toHaveBeenCalledTimes(2);
    expect((reported.mock.calls[0]![0] as Error).message).toBe(message);
  });

  it('port: the disposed-reference message as WebAssembly and DetailedErrors deliver it, with the exception type and stack, marks the channel lost', async () => {
    const { twin, calls } = losingTwin(
      "System.ArgumentException: There is no tracked object with id '12'. Perhaps the DotNetObjectReference instance was already disposed. (Parameter 'dotNetObjectId')\n   at Microsoft.JSInterop.Infrastructure.DotNetObjectReferenceManager.FindDotNetObject(Int64 dotNetObjectId)",
    );
    const channel = createTwinChannel(twin);
    const lost = vi.fn();
    channel.onLost(lost);

    channel.report('OnPlacement', { side: 'top' });
    await settle();
    channel.report('OnPlacement', { side: 'bottom' });
    await settle();

    expect(calls()).toBe(1);
    expect(lost).toHaveBeenCalledTimes(1);
  });
});

// The sweep of 2026-12-02: a module hands the handle it returns to C# to `disposeOnLost`, which disposes it when the channel
// learns its twin is gone. C#'s own dispose and the loss can both arrive (a report rejected because C# had already
// disposed the reference), so the handle is disposed once, and it stays the object the module returned.
describe('disposeOnLost', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function losing(): DotNetTwin {
    return {
      invokeMethod<T>(): T {
        throw new Error('no synchronous invoke');
      },
      invokeMethodAsync<T>(): Promise<T> {
        return Promise.reject(new Error('The circuit associated with this dispatcher is no longer available.'));
      },
    };
  }

  it('port: a channel that learns its twin is gone disposes the handle once, and the handle is the one passed in', async () => {
    const channel = createTwinChannel(losing());
    const disposals = vi.fn();
    const handle = { update() {}, dispose: disposals };

    expect(disposeOnLost(channel, handle)).toBe(handle);
    channel.report('OnPlacement', {});
    await settle();
    handle.dispose();

    expect(disposals).toHaveBeenCalledTimes(1);
  });

  it('port: a handle C# disposed first is not disposed again when the channel learns its twin is gone', async () => {
    const channel = createTwinChannel(losing());
    const disposals = vi.fn();
    const handle = disposeOnLost(channel, { update() {}, dispose: disposals });

    handle.dispose();
    channel.report('OnPlacement', {});
    await settle();

    expect(disposals).toHaveBeenCalledTimes(1);
  });

  // The third round of the typing review, R3-6: a field sends a lost report again every two seconds while the connection is down.
  it('port: a report that fails is an uncaught error once, not each time it is sent again', async () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const channel = createTwinChannel({
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(): Promise<T> {
        return Promise.reject(new Error("Cannot send data if the connection is not in the 'Connected' State."));
      },
    });

    channel.report('OnEdit', {});
    channel.report('OnEdit', {}, true);
    channel.report('OnEdit', {}, true);
    await settle();

    expect(reported).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  // 2026-12-30: a text of 40,000 characters closed the connection every five seconds, until the page was loaded again.
  for (const [message, value, times] of [
    ['a text of 31,000 characters', 'x'.repeat(31_000), 2],
    ['a text of 33,000 characters', 'x'.repeat(33_000), 1],
    ['12,000 accented characters', 'é'.repeat(12_000), 2],
    ['12,000 characters of three bytes', '日'.repeat(12_000), 1],
    ['9,000 line breaks', '\n'.repeat(9_000), 2],
    ['12,000 line breaks', '\n'.repeat(12_000), 1],
  ] as const) {
    // The base sends every one again.
    it(`port: a report Blazor Server closes the connection at goes once, and any other again: ${message}`, { tags: times === 2 ? ['coverage'] : [] }, () => {
      const { twin, reports } = createFakeTwin();
      const channel = createTwinChannel(twin);

      channel.report('OnEdit', { value });
      channel.report('OnEdit', { value }, true);

      expect(reports).toHaveLength(times);
    });
  }

  it('port: without a channel the handle is returned as it is', () => {
    const handle = { update() {}, dispose() {} };
    const dispose = handle.dispose;

    expect(disposeOnLost(undefined, handle)).toBe(handle);
    expect(handle.dispose).toBe(dispose);
  });
});

describe('decisionPolicies', () => {
  it('port: lists the literals of every C# DecisionPolicy member, prevent included', () => {
    expect(decisionPolicies).toEqual(['run', 'stop', 'start', 'prevent-and-stop', 'prevent']);
  });
});

describe('attachTarget', () => {
  it('port: the token form (null) has no element, while an id or an element resolves to the element', () => {
    const element = document.createElement('div');
    element.id = 'attached';
    document.body.append(element);

    expect(attachTarget(null)).toBeNull();
    expect(attachTarget('attached')).toBe(element);
    expect(attachTarget(element)).toBe(element);
    expect(() => attachTarget('missing')).toThrow('Iodine: ');
    element.remove();
  });
});

// ADR 04 Amendments 2026-10-28 (design point 9 of M4 track 8): Blazor revives an ElementReference with a document query
// for its capture attribute (`[_bl_<id>]`), which pierces no shadow root, so an element the portal moved into one arrives
// as null; the twin sends the capture ids beside the element and the references, and the lookup searches the shadow
// roots the portal registered.
describe('elements inside a shadow root', () => {
  it('port: an element revived as null resolves by its capture id in a registered shadow root, and the token form stays null', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'closed' });
    const element = document.createElement('div');
    element.setAttribute('_bl_7', '');
    root.append(element);
    const unregister = registerShadowRoot(root);

    expect(attachTarget(null, ['7'])).toBe(element);
    expect(attachTarget(null)).toBeNull();
    expect(resolveReference([null], 0, [null, '7'])).toBe(element);

    unregister();
    expect(() => attachTarget(null, ['7'])).toThrow('Iodine: ');
    expect(resolveReference([null], 0, [null, '7'])).toBeNull();
    host.remove();
  });

  it('port: an id that no document element carries resolves inside a registered shadow root', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'closed' });
    const element = document.createElement('div');
    element.id = 'inside';
    root.append(element);
    const unregister = registerShadowRoot(root);

    expect(resolveElement('inside')).toBe(element);

    unregister();
    host.remove();
  });
});

// ADR 04 Amendments 2026-11-26 (issue 316; design point 5 (a), chosen by the user 2026-11-26): Blazor's document query
// misses an element the portal moved into a same-origin iframe too, so the frame's document is registered as a shadow root
// is, and the element there is an HTML element of the frame's realm.
describe('elements inside a same-origin iframe', () => {
  it('port: an element revived as null resolves by its capture id, and an id by itself, in a registered frame document until it is released', () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const frameDocument = iframe.contentDocument!;
    const element = frameDocument.createElement('div');
    element.setAttribute('_bl_11', '');
    element.id = 'in-frame';
    frameDocument.body.append(element);
    const unregister = registerDocument(frameDocument);

    expect(attachTarget(null, ['11'])).toBe(element);
    expect(resolveElement('in-frame')).toBe(element);
    expect(resolveReference([null], 0, [null, '11'])).toBe(element);

    unregister();
    expect(() => attachTarget(null, ['11'])).toThrow('Iodine: ');
    expect(() => resolveElement('in-frame')).toThrow('Iodine: ');
    iframe.remove();
  });
});

// Issue 90 (design point 10-90a (a), refined as (a2), chosen by the user 2026-11-30): each runtime's parts report their
// runtime and its PartIdScope prefix to the one `twin` module the page shares; two runtimes with the same prefix (none
// included) draw the same ids and tokens, which the page is told once.
describe('runtime marks', () => {
  afterEach(() => {
    resetRuntimeMarks();
    vi.restoreAllMocks();
  });

  it('port: a Server and a WebAssembly runtime with no PartIdScope are warned about once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    markRuntime('server', null);
    markRuntime('webassembly', null);
    markRuntime('webassembly', null);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe(
      'Iodine: this page has parts from a Server and a WebAssembly runtime that both draw their ids as `base-ui-<n>`, so their ids and their popup sessions collide. Wrap every island of one runtime in `<PartIdScope Prefix="...">`.',
    );
  });

  it('port: runtimes with different prefixes, or one runtime marked twice, are not warned about', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    markRuntime('server', null);
    markRuntime('server', null);
    markRuntime('webassembly', 'w');

    expect(warn).not.toHaveBeenCalled();
  });

  it("port: a runtime whose PartIdScope arrives after its first mark is judged by its prefix", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    markRuntime('webassembly', null);
    markRuntime('webassembly', 'w');
    markRuntime('server', null);

    expect(warn).not.toHaveBeenCalled();
  });
});

// Issue 549 (decision record 21): the server sends an attach or an update again when the connection took it or its answer, with
// one argument more. The page takes each once: an attach sent again for a handle it made returns that handle, and an update sent
// again with what the handle last applied changes nothing.
describe('keyedAttach', () => {
  interface Made {
    id: number;
    updates: unknown[][];
    disposed: boolean;
    update(...args: unknown[]): void;
    dispose(): void;
  }

  function module() {
    const made: Made[] = [];
    const calls: unknown[][] = [];
    const attach = keyedAttach((...args: unknown[]): Made => {
      calls.push(args);
      const handle: Made = {
        id: made.length,
        updates: [],
        disposed: false,
        update(...update: unknown[]) {
          handle.updates.push(update);
        },
        dispose() {
          handle.disposed = true;
        },
      };
      made.push(handle);
      return handle;
    });
    return { attach: attach as (...args: unknown[]) => Made, made, calls };
  }

  const twin = (id: number) => ({ _id: id }) as unknown as DotNetTwin;

  it('port: an attach sent again for a handle the page made returns that handle, and makes none', () => {
    const { attach, made, calls } = module();
    const first = attach(null, '{"token":"a"}', twin(1), [document.body], ['capture-1']);

    const again = attach(null, '{"token":"a"}', twin(1), [document.body], ['capture-1'], true);

    expect(again).toBe(first);
    expect(made).toHaveLength(1);
    expect(calls[0]).toEqual([null, '{"token":"a"}', twin(1), [document.body], ['capture-1']]);
  });

  it('port: an attach sent again that never arrived makes its handle, with the arguments of the first', () => {
    const { attach, made, calls } = module();

    attach('the-id', '{}', twin(1), null, null, true);
    attach(null, '{"token":"b"}', twin(2), [document.body], null, true);
    attach(null, '{"token":"c"}', twin(3), null, ['capture-3'], true);

    expect(made).toHaveLength(3);
    expect(calls).toEqual([
      ['the-id', '{}', twin(1)],
      [null, '{"token":"b"}', twin(2), [document.body]],
      [null, '{"token":"c"}', twin(3), null, ['capture-3']],
    ]);
  });

  it('port: a first attach always makes a handle; another twin, element or options is another handle', () => {
    const { attach, made } = module();
    attach('the-id', '{}', twin(1));
    attach('the-id', '{}', twin(1));

    expect(attach('the-id', '{}', twin(2), null, null, true)).toBe(made[2]);
    expect(attach('other-id', '{}', twin(1), null, null, true)).toBe(made[3]);
    expect(attach('the-id', '{"x":1}', twin(1), null, null, true)).toBe(made[4]);
    expect(attach('the-id', '{}', twin(1), null, null, true)).toBe(made[1]);
  });

  it('port: a disposed handle is made again by an attach sent again', () => {
    const { attach, made } = module();
    const first = attach('the-id', '{}', twin(1));
    first.dispose();

    const again = attach('the-id', '{}', twin(1), null, null, true);

    expect(again).not.toBe(first);
    expect(made).toHaveLength(2);
    expect(first.disposed).toBe(true);
  });

  it('port: an update sent again with what the handle applied last changes nothing; another one is applied', () => {
    const { attach, made } = module();
    const handle = attach('the-id', '{"a":1}', twin(1));
    handle.update('{"a":1}', undefined, undefined, true);
    expect(made[0]!.updates).toEqual([]);

    handle.update('{"a":2}');
    handle.update('{"a":2}', null, null, true);
    handle.update('{"a":3}', null, null, true);
    handle.update('{"a":3}', [document.body], null, true);

    expect(made[0]!.updates).toEqual([['{"a":2}'], ['{"a":3}'], ['{"a":3}', [document.body]]]);
  });
});

// Issue 550: an edit whose message the connection took is sent again; one C# took asks nothing.
describe('whenLost', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('port: a message lost with the connection is known lost once C# answers a later question', async () => {
    const fake = createFakeTwin();
    const channel = createTwinChannel(fake.twin);
    const lost = vi.fn();
    fake.line.set('down');
    channel.whenLost(channel.report('OnRequest', {}), lost);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(lost).not.toHaveBeenCalled();

    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(lost).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([lost.mock.calls.length, fake.questions.length]).toEqual([1, 3]);
  });

  it('port: a message C# took asks nothing, and one a slow server holds is waited for', async () => {
    const fake = createFakeTwin();
    const channel = createTwinChannel(fake.twin);
    const lost = vi.fn();
    channel.whenLost(channel.report('OnRequest', {}), lost);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([lost.mock.calls.length, fake.questions.length]).toEqual([0, 0]);

    fake.line.set('slow');
    channel.whenLost(channel.report('OnRequest', {}), lost);
    await vi.advanceTimersByTimeAsync(60_000);
    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lost).not.toHaveBeenCalled();
  });

  it('port: WebAssembly loses nothing', async () => {
    const fake = createFakeTwin({ synchronous: true });
    const channel = createTwinChannel(fake.twin);
    const lost = vi.fn();
    fake.line.set('down');
    channel.whenLost(channel.report('OnRequest', {}), lost);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([lost.mock.calls.length, fake.questions.length]).toEqual([0, 0]);
  });
});
