// The fake twin every L3 module test attaches against (ADR 06 §1): it records the callbacks a module reports and the
// decisions it asks for, and behaves like Blazor Server (no synchronous invoke) or WebAssembly (synchronous invoke
// answering with a chosen verdict). Test-only: no module entry imports it, so esbuild never bundles it.
import type { DecisionPolicy, DotNetTwin } from '../twin';
import type { EventInfo } from '../event-info';

/**
 * A fake twin's connection: `up` delivers each message at once; `slow` keeps them, in order, until it is up again; `down`
 * loses them, as Blazor Server does when the connection drops.
 */
export type FakeConnection = 'up' | 'slow' | 'down';

/** Delivers messages as a connection does. */
export interface FakeLine {
  /** Sets the connection's state; `up` delivers what a slow one kept. */
  set(state: FakeConnection): void;
  /** Delivers the oldest message a slow connection keeps. */
  deliver(): void;
  /** Sends a message: `arrive` runs when it arrives, and its result settles the call. */
  send<T>(arrive: () => T): Promise<T>;
}

export function createFakeLine(): FakeLine {
  let state: FakeConnection = 'up';
  let kept: (() => void)[] = [];
  return {
    set(next) {
      state = next;
      if (next === 'up') {
        const arrived = kept;
        kept = [];
        arrived.forEach((deliver) => deliver());
      }
    },
    deliver: () => kept.shift()?.(),
    send(arrive) {
      if (state === 'up') {
        return Promise.resolve(arrive());
      }
      return new Promise((resolve) => {
        if (state === 'slow') {
          kept.push(() => resolve(arrive()));
        }
      });
    },
  };
}

/** One callback the module sent through `report`, with its payload parsed back from JSON. */
export interface FakeReport {
  method: string;
  payload: unknown;
}

/** One decision the module asked for on the synchronous path. */
export interface FakeDecision {
  point: string;
  event: EventInfo;
}

export interface FakeTwinOptions {
  /** `true` behaves like WebAssembly (synchronous invoke); `false`, the default, like Blazor Server. */
  synchronous?: boolean;
  /** The verdict the synchronous `Decide` returns; `run` by default. */
  verdict?: DecisionPolicy;
  /** The synchronous `void` methods the module hands state over through before a decision, recorded as `handovers`. */
  handovers?: readonly string[];
}

export interface FakeTwin {
  twin: DotNetTwin;
  /** The connection; every report is recorded as it is sent, whatever becomes of it. */
  line: FakeLine;
  /** The questions the module asked (`TwinChannel.whenUnanswered`), by method name. */
  questions: string[];
  /** Whether C# answers a question about a running message with `true`. */
  running: boolean;
  reports: FakeReport[];
  decisions: FakeDecision[];
  /** Every synchronous call to one of the options' `handovers`, with its payload parsed back from JSON. */
  handovers: FakeReport[];
  /** The payloads of every report sent to `method`, in order. */
  reported<T>(method: string): T[];
}

export function createFakeTwin(options: FakeTwinOptions = {}): FakeTwin {
  const reports: FakeReport[] = [];
  const decisions: FakeDecision[] = [];
  const handovers: FakeReport[] = [];
  const questions: string[] = [];
  const line = createFakeLine();
  const twin: DotNetTwin = {
    invokeMethod<T>(methodName: string, ...args: unknown[]): T {
      if (!options.synchronous) {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      }
      if (methodName === 'Ping') {
        return true as T;
      }
      if (methodName === 'Decide') {
        decisions.push({ point: args[0] as string, event: JSON.parse(args[1] as string) as EventInfo });
        return (options.verdict ?? 'run') as T;
      }
      if (options.handovers?.includes(methodName)) {
        handovers.push({ method: methodName, payload: JSON.parse(args[0] as string) });
        return undefined as T;
      }
      throw new Error(`Unexpected synchronous call to ${methodName}`);
    },
    invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
      if (args.length === 0) {
        questions.push(methodName);
        return line.send(() => (methodName === 'Ping' || fake.running) as T);
      }
      reports.push({ method: methodName, payload: JSON.parse(args[0] as string) });
      return line.send(() => undefined as T);
    },
  };
  const fake: FakeTwin = {
    twin,
    line,
    questions,
    running: false,
    reports,
    decisions,
    handovers,
    reported<T>(method: string): T[] {
      return reports.filter((r) => r.method === method).map((r) => r.payload as T);
    },
  };
  return fake;
}
