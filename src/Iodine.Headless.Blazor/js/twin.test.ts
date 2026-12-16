// L3 (ADR 06 §1): the twin channel of `twin.ts` against the fake twin in its Server form and its `synchronous: true`
// (WebAssembly) form. Port titles: Base UI has no counterpart.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeTwin } from './test-support/fake-twin';
import { attachTarget, createTwinChannel, decisionPolicies, disposeOnLost, markRuntime, registerDocument, registerShadowRoot, resetRuntimeMarks, resolveElement, resolveReference, type DotNetTwin } from './twin';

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
