import { expect, type Locator, type Page } from '@playwright/test';
import type { RenderMode } from './test';

const textOf = (message: string | Buffer): string => (typeof message === 'string' ? message : message.toString('latin1'));

/** The one-way delay of a circuit, which a test may raise while the page runs (`delayCircuit`). */
export interface CircuitDelay {
  oneWayMs: number;
}

/**
 * Adds a one-way delay to the Blazor Server circuit's WebSocket in each direction (ADR 06 §2: CDP network emulation
 * does not delay it). Messages keep their order in each direction, also when the delay is raised later.
 */
export async function delayCircuit(page: Page, oneWayMs: number): Promise<CircuitDelay> {
  const delay: CircuitDelay = { oneWayMs };
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      setTimeout(() => server.send(message), delay.oneWayMs);
    });
    server.onMessage((message) => {
      setTimeout(() => socket.send(message), delay.oneWayMs);
    });
  });
  return delay;
}

/**
 * `delayCircuit` with an extra delay on the client's messages that contain `marker` (a circuit method's name, such as a
 * Combobox input's `OnInputChange`), so the server handles them that much later while the rest of the circuit (render
 * acknowledgements, interop results) flows. The marked messages keep their order among themselves, as do the others. Call
 * it before the page's first navigation.
 *
 * `frameMs`, when given, delivers the server's binary frames that reach the route within `frameMs` of the first of them as
 * one frame, which the page handles in one task: a busy server's writes, flushed together (CI's browser-server run of
 * 2026-12-01 received a query's render batches, the composite updates and the Input's acknowledgement in one frame). Without
 * it each frame the server sent reaches the page on its own, as on a quiet local server.
 */
export async function delayCircuitMessages(page: Page, oneWayMs: number, marker: string, extraMs: number, frameMs?: number): Promise<void> {
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const text = typeof message === 'string' ? message : message.toString('latin1');
      setTimeout(() => server.send(message), oneWayMs + (text.includes(marker) ? extraMs : 0));
    });
    let pending: Buffer[] = [];
    let flush: ReturnType<typeof setTimeout> | null = null;
    server.onMessage((message) => {
      if (frameMs === undefined || typeof message === 'string') {
        setTimeout(() => socket.send(message), oneWayMs);
        return;
      }
      // SignalR's binary frames are length-prefixed messages, so frames joined end to end are one valid frame.
      pending.push(message);
      flush ??= setTimeout(() => {
        const frame = Buffer.concat(pending);
        pending = [];
        flush = null;
        socket.send(frame);
      }, oneWayMs + frameMs);
    });
  });
}

/** A server that can be made busy (`busyCircuit`). */
export interface BusyCircuit {
  /** From now on the server works `ms` on every report that matches. */
  work(ms: number): void;
}

/**
 * A server that works for a while on each of the page's messages that contain `marker`, one after the other, as a busy server
 * does: what comes behind one waits its turn, so it falls further behind with every key. Call it before the page's first
 * navigation.
 */
export async function busyCircuit(page: Page, marker: string): Promise<BusyCircuit> {
  let each = 0;
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    let free = 0;
    socket.onMessage((message) => {
      free = Math.max(free, Date.now()) + (textOf(message).includes(marker) ? each : 0);
      setTimeout(() => server.send(message), free - Date.now());
    });
    server.onMessage((message) => socket.send(message));
  });
  return {
    work(ms) {
      each = ms;
    },
  };
}

/** A server that can be made to stall (`stallingCircuit`). */
export interface StallingCircuit {
  /** From now on the server takes nothing for `ms`, then everything that came in meanwhile, in its order. */
  stall(ms: number): void;
  /** Waits until `ms` after the last stall began. */
  at(ms: number): Promise<void>;
}

/**
 * A server that stops for a while, as one does that collects garbage or waits for a thread: the connection stays, nothing is
 * lost, and every message is only late. `oneWayMs` is the way to it and back, as `delayCircuit` adds it. Call it before the page's
 * first navigation.
 */
export async function stallingCircuit(page: Page, oneWayMs = 0): Promise<StallingCircuit> {
  const travel = (arrive: () => void): void => {
    if (oneWayMs === 0) {
      arrive();
    } else {
      setTimeout(arrive, oneWayMs);
    }
  };
  let began = 0;
  let until = 0;
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    let waiting: (string | Buffer)[] = [];
    const arrive = (message: string | Buffer): void => {
      if (waiting.length === 0 && Date.now() >= until) {
        server.send(message);
        return;
      }
      waiting.push(message);
      if (waiting.length === 1) {
        setTimeout(() => {
          const all = waiting;
          waiting = [];
          all.forEach((late) => server.send(late));
        }, until - Date.now());
      }
    };
    socket.onMessage((message) => travel(() => arrive(message)));
    server.onMessage((message) => travel(() => socket.send(message)));
  });
  return {
    stall(ms) {
      began = Date.now();
      until = began + ms;
    },
    async at(ms) {
      await page.waitForTimeout(Math.max(0, began + ms - Date.now()));
    },
  };
}

/** A hold on some of the page's reports to the Server circuit (`holdReports`). */
export interface ReportHold {
  /** The number of reports held so far. */
  held(): number;
  /** Sends the held reports in their order and holds no more. */
  release(): void;
}

/**
 * Holds the page's messages to the Server circuit that `matches` accepts, from the first one, until the title releases them;
 * every other message flows. The pre-release audit's popup F3 (ADR 04 Amendments 2026-12-03): a completion held so reaches C#
 * after the page's later presses, the order of a page whose presses left before its exit ended. Call it before the page's
 * first navigation; on WebAssembly there is no circuit and nothing is held.
 */
export async function holdReports(page: Page, matches: (text: string) => boolean): Promise<ReportHold> {
  let held: (string | Buffer)[] | null = [];
  let count = 0;
  let release = (): void => {
    held = null;
  };
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (held !== null && matches(textOf(message))) {
        held.push(message);
        count += 1;
        return;
      }
      server.send(message);
    });
    server.onMessage((message) => socket.send(message));
    release = () => {
      for (const message of held ?? []) {
        server.send(message);
      }
      held = null;
    };
  });
  return { held: () => count, release: () => release() };
}

/** The exit end the `transitions` and `collapsible` modules report (`OnTransitionComplete` with `open: false`). */
export const exitCompletion = (text: string): boolean => text.includes('OnTransitionComplete') && /open\\?":false/.test(text);

/** The SignalR messages of one binary WebSocket frame, each with its VarInt length prefix. */
export function splitMessages(frame: Buffer): Buffer[] {
  const messages: Buffer[] = [];
  let offset = 0;
  while (offset < frame.length) {
    let length = 0;
    let shift = 0;
    let cursor = offset;
    let byte: number;
    do {
      byte = frame[cursor++]!;
      length |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80 && cursor < frame.length);
    messages.push(frame.subarray(offset, cursor + length));
    offset = cursor + length;
  }
  return messages;
}


/** A count of the Server circuit's messages each way, with a hold on the page's render acknowledgements (`watchCircuit`). */
export interface CircuitWatch {
  /** The page's messages to the circuit that `matches` accepts, from the navigation on, held ones included. */
  sent(matches: (text: string) => boolean): number;
  /** The circuit's messages to the page that `matches` accepts, from the navigation on; each SignalR message of a frame counts once. */
  received(matches: (text: string) => boolean): number;
  /** Holds the page's render acknowledgements (`OnRenderCompleted`) from now on, so C#'s after-renders wait for `release()`. */
  holdAcknowledgements(): void;
  /** Sends the held acknowledgements in their order and holds no more; returns how many were held. */
  release(): number;
}

/**
 * Counts the Server circuit's messages each way and, once armed, holds the page's render acknowledgements: on Server a
 * part's after-render runs when the page acknowledges the batch, so the renders C# commits while they are held reach their
 * after-renders together, as on a busy circuit (the review of 2026-12-03, ADR 04 Amendments 2026-12-03). Call it before the
 * page's first navigation; on WebAssembly there is no circuit, nothing is counted and nothing is held.
 */
export async function watchCircuit(page: Page): Promise<CircuitWatch> {
  const up: string[] = [];
  const down: string[] = [];
  let holding = false;
  const held: (string | Buffer)[] = [];
  let send: ((message: string | Buffer) => void) | null = null;
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    send = (message) => server.send(message);
    socket.onMessage((message) => {
      const text = textOf(message);
      up.push(text);
      if (holding && text.includes('OnRenderCompleted')) {
        held.push(message);
        return;
      }
      server.send(message);
    });
    server.onMessage((frame) => {
      for (const message of typeof frame === 'string' ? [frame] : splitMessages(frame)) {
        down.push(textOf(message));
      }
      socket.send(frame);
    });
  });
  return {
    sent: (matches) => up.filter(matches).length,
    received: (matches) => down.filter(matches).length,
    holdAcknowledgements: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      const count = held.length;
      for (const message of held.splice(0)) {
        send?.(message);
      }
      return count;
    },
  };
}

/** A hold on the Server circuit's messages to the page (`holdCircuit`). */
export interface CircuitHold {
  /** Arms the gate: the next message `from` matches (after `armOn`'s, when given) opens it. */
  arm(): void;
  /**
   * Releases the gate now, as a server that answers at this point would, and waits as `released` does. A title that waits
   * for the server's answer before its next input calls it first. Before the gate has opened, the server is already
   * answering: the gate then holds nothing.
   */
  release(): Promise<void>;
  /**
   * Waits until the gate has released every message it held and the page has run the tasks they queued (a page task after
   * them). Fails when the gate never opened, or when nothing released it (`until`, `release()`) within `maxMs` of the gate.
   */
  released(): Promise<void>;
  /**
   * Waits until the gate has opened: a message to the page matched `from` after `arm()`, and the hold has begun. A title
   * whose next input must come after the server sent the held message (not merely after the page sent its report) waits
   * for it. Fails when the gate has not opened within `maxMs` of the call.
   */
  opened(): Promise<void>;
  /**
   * Lets the held messages `deliverable` matches through one at a time, in order, until `shown` holds in the page, and
   * keeps holding every other message where it is: the server's work a title lets land before its input, such as a render
   * Blazor sent in more than one batch, without releasing what the title holds the hold for, wherever the server put it
   * among those batches. `shown` is read before each message and after the page has run the task the message queued; with
   * no deliverable message held it waits for the next message, never on a timer. Fails when the gate never opened, or when
   * the hold ended (its `maxMs` ceiling, `until`) before `shown` held.
   */
  releaseUntil(shown: () => Promise<boolean>, deliverable: (text: string) => boolean): Promise<void>;
  /**
   * Waits until a held message matches `match`: the server has sent it and the hold keeps it from the page. A title whose
   * input must race that message waits for it, so the race is set up before the input, and fails loudly when it never comes.
   * Fails when the hold ended (its `maxMs` ceiling, `until`, `release()`) first.
   */
  holding(match: (text: string) => boolean): Promise<void>;
}

/**
 * Holds the Server circuit's messages to the page, in order, from the first one `from` matches after `arm()` until the page
 * sends a message `until` matches or the title calls `release()`: a server slower than the user's next input (issue 261).
 * A hold always ends one of those two ways; there is no release on a timer.
 * - `armOn`: the gate is armed only once, after `arm()`, the page has sent a message `armOn` matches (the input that starts
 *   the server's work).
 * - `holdMatch`: whether the matching message itself is held (the default) or sent, holding only the messages after it.
 * - `until`: the page's message that ends the hold, when the input the hold races reaches C#. A key a module stops before
 *   Blazor's event delegation sends nothing; the title then ends the hold with `release()` once it has pressed the key.
 * - `maxMs`: a ceiling, never a wait. When nothing ends the hold within it, the messages are let go so the page can finish,
 *   and `released()` (or `release()`) fails the title: a hold that ended on the ceiling proves nothing.
 *
 * An `until` match that comes before the gate opens means the input already beat the server, and the gate then holds
 * nothing. The server's frames are split into their messages, so a message the server flushed together with the one before
 * it is held as if it had been flushed alone. Messages to the server are not delayed. Call it before the page's first
 * navigation; on WebAssembly there is no circuit and the gate never opens, so a title calls `released()` on Server only.
 */
export async function holdCircuit(
  page: Page,
  options: {
    from: (text: string) => boolean;
    until?: (text: string) => boolean;
    armOn?: (text: string) => boolean;
    holdMatch?: boolean;
    maxMs?: number;
  },
): Promise<CircuitHold> {
  const maxMs = options.maxMs ?? 5_000;
  let requested = false;
  let armed = false;
  let opened = false;
  let untilBeforeGate = false;
  let releasedEarly = false;
  let failure: Error | null = null;
  let release: (() => void) | null = null;
  let signalOpened: () => void = () => {};
  const openedSignal = new Promise<void>((resolve) => {
    signalOpened = resolve;
  });
  // The held messages, in order, while the gate is shut; `release` lets them and every later one through.
  let holding = false;
  const held: (string | Buffer)[] = [];
  let wake: (() => void) | null = null;
  let signalEnded: () => void = () => {};
  const ended = new Promise<void>((resolve) => {
    signalEnded = resolve;
  });
  let chain: Promise<void> = Promise.resolve();
  let deliver: (message: string | Buffer) => void = () => {};
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    deliver = (message) => {
      chain = chain.then(() => socket.send(message));
    };
    socket.onMessage((message) => {
      const text = textOf(message);
      if (requested && !armed && options.armOn?.(text)) {
        armed = true;
      }
      if (options.until?.(text)) {
        if (release !== null) {
          release();
        } else if (armed) {
          untilBeforeGate = true;
        }
      }
      server.send(message);
    });
    server.onMessage((frame) => {
      for (const message of typeof frame === 'string' ? [frame] : splitMessages(frame)) {
        let hold = holding;
        if (armed && options.from(textOf(message))) {
          requested = false;
          armed = false;
          opened = true;
          signalOpened();
          if (!untilBeforeGate && !releasedEarly) {
            holding = true;
            const timer = setTimeout(() => {
              failure = new Error(`holdCircuit: nothing ended the hold (\`until\`, \`release()\`) within ${maxMs} ms of the gate`);
              release?.();
            }, maxMs);
            release = () => {
              clearTimeout(timer);
              release = null;
              holding = false;
              for (const next of held.splice(0)) {
                deliver(next);
              }
              signalEnded();
              wake?.();
            };
            hold = options.holdMatch !== false;
          }
        }
        if (hold) {
          held.push(message);
          wake?.();
        } else {
          deliver(message);
        }
      }
    });
  });
  // A page task after the messages delivered so far: the page has run the tasks they queued.
  const pageTask = (): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
  const released = async (): Promise<void> => {
    if (!opened) {
      throw new Error('holdCircuit: the gate never opened (no message to the page matched `from` after `arm()`)');
    }
    if (holding) {
      await ended;
    }
    await chain;
    if (failure) {
      throw failure;
    }
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };
  return {
    arm: () => {
      requested = true;
      armed = options.armOn === undefined;
    },
    release: async () => {
      if (!opened) {
        releasedEarly = true;
        return;
      }
      release?.();
      await released();
    },
    released,
    releaseUntil: async (shown, deliverable) => {
      if (!opened) {
        throw new Error('holdCircuit: the gate never opened (no message to the page matched `from` after `arm()`)');
      }
      for (;;) {
        await chain;
        await pageTask();
        if (await shown()) {
          return;
        }
        if (!holding) {
          throw failure ?? new Error('holdCircuit: the hold ended before the page showed the state `releaseUntil` waits for');
        }
        const next = held.findIndex((message) => deliverable(textOf(message)));
        if (next === -1) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = null;
          continue;
        }
        deliver(held.splice(next, 1)[0]!);
      }
    },
    holding: async (match) => {
      for (;;) {
        if (held.some((message) => match(textOf(message)))) {
          return;
        }
        if (!holding) {
          throw failure ?? new Error('holdCircuit: the hold ended before it held the message `holding` waits for');
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
    },
    opened: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ceiling = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`holdCircuit: the gate did not open within ${maxMs} ms`)), maxMs);
      });
      try {
        await Promise.race([openedSignal, ceiling]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** A gate on the Server circuit's messages to the page (`gateCircuit`). */
export interface CircuitGate {
  /** Holds every message to the page from now on, in order, until a `release` delivers it. */
  hold(): void;
  /** Waits until `count` held messages match. Fails when they have not within `maxMs` of the call. */
  held(match: (text: string) => boolean, count?: number): Promise<void>;
  /**
   * Delivers the held messages before the `occurrence`-th one `before` matches, which stays held with every message after
   * it (the gate keeps holding); without `before`, delivers them all and stops holding. Then waits until the page has run
   * the tasks they queued (a page task after them).
   */
  release(before?: (text: string) => boolean, occurrence?: number): Promise<void>;
}

/**
 * A gate the title opens in steps: it holds the Server circuit's messages to the page from `hold()` and delivers them, in
 * order, a prefix at a time (`release(before)`), so the page acts between two messages the server sent back to back (the
 * final review of ADR 05 Amendments 2026-12-03: the user's edit between a rewrite reaching the input and the refresh sent
 * after it). Nothing is released on a timer. Call it before the page's first navigation.
 */
export async function gateCircuit(page: Page, maxMs = 5_000): Promise<CircuitGate> {
  let holding = false;
  const queue: { message: string | Buffer; text: string }[] = [];
  let deliver: (message: string | Buffer) => void = () => {};
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => server.send(message));
    deliver = (message) => socket.send(message);
    server.onMessage((frame) => {
      for (const message of typeof frame === 'string' ? [frame] : splitMessages(frame)) {
        if (holding) {
          queue.push({ message, text: textOf(message) });
        } else {
          socket.send(message);
        }
      }
    });
  });
  return {
    hold: () => {
      holding = true;
    },
    held: async (match, count = 1) => {
      const deadline = Date.now() + maxMs;
      while (queue.filter((entry) => match(entry.text)).length < count) {
        if (Date.now() > deadline) {
          throw new Error(`gateCircuit: no held message matched within ${maxMs} ms`);
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
    },
    release: async (before, occurrence = 1) => {
      let seen = 0;
      const stop = before === undefined ? -1 : queue.findIndex((entry) => before(entry.text) && ++seen === occurrence);
      for (const entry of queue.splice(0, stop < 0 ? queue.length : stop)) {
        deliver(entry.message);
      }
      if (before === undefined) {
        holding = false;
      }
      await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    },
  };
}

/**
 * For a hold on the highlight a menu filter's query asks for: lets the render batches through until `hidden`, an item the
 * query filters out, has left the page. The server may send that highlight before the batch that removes the item, and the
 * hold would then keep the removal too. Does nothing on WebAssembly, which has no circuit.
 */
export async function letFilteredListLand(mode: RenderMode, hold: CircuitHold, hidden: Locator): Promise<void> {
  if (mode !== 'server') {
    return;
  }
  await hold.opened();
  await hold.releaseUntil(async () => (await hidden.count()) === 0, (text) => text.includes('JS.RenderBatch'));
}

/** A connection of the page to the Server circuit that a test can drop (`droppingCircuit`). */
export interface DroppingCircuit {
  /** From now on loses what the page sends (`report`) or what the server does (`answer`), until the connection is back. */
  lose(what: 'report' | 'answer'): void;
  /** Closes the connection and waits for the circuit's next one, as a person does who sees the dialog. */
  drop(): Promise<void>;
  /** Closes the connection and keeps it closed: none of Blazor's attempts gets through until `mend()`. */
  cut(): Promise<void>;
  /** Lets Blazor's next attempt through. */
  mend(): Promise<void>;
}

/** The request every attempt to connect begins with, whatever carries the messages then. */
const NEGOTIATION = /_blazor\/negotiate/;

/**
 * `delayCircuit` with a connection that can be dropped. A drop takes the messages under way with it; Blazor sends the render
 * batches again, and neither the page's reports nor the server's JavaScript calls. Call it before the page's first navigation.
 */
export async function droppingCircuit(page: Page, delay: number): Promise<DroppingCircuit> {
  let sockets = 0;
  let lost: 'report' | 'answer' | null = null;
  let close = (): void => {};
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    const own = ++sockets;
    const passes = (what: 'report' | 'answer') => own === sockets && lost !== what;
    if (own > 1) {
      lost = null;
    }
    close = () => {
      void socket.close({ code: 1006 }).catch(() => socket.close());
      void server.close();
    };
    // What is lost is lost when it is sent, whenever it would have arrived.
    socket.onMessage((message) => {
      if (passes('report')) {
        setTimeout(() => server.send(message), delay);
      }
    });
    server.onMessage((message) => {
      if (passes('answer')) {
        setTimeout(() => socket.send(message), delay);
      }
    });
  });
  return {
    lose(what) {
      lost = what;
    },
    async drop() {
      const before = sockets;
      close();
      await expect.poll(() => sockets, { timeout: 15_000 }).toBeGreaterThan(before);
      await expect(page.locator('#components-reconnect-modal')).toBeHidden({ timeout: 15_000 });
    },
    async cut() {
      await page.route(NEGOTIATION, (route) => route.abort());
      close();
    },
    async mend() {
      await page.unroute(NEGOTIATION);
    },
  };
}
