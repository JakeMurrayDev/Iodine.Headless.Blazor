// The scenario suite, 2026-12-15 (early presses): the first press on a popup trigger that is on the page before its module.
// A part's listeners attach from C#'s OnAfterRender, which on Server runs a round trip after the page shows the part, and
// the first import of a module takes one more; a page with hundreds of triggers attaches them one after the other. A press
// in that time reached no listener and was lost. The JS initializer keeps the last press on a trigger that marks itself
// (`data-base-ui-click-trigger`), and the trigger's `interactions` handle takes it as it attaches. Any later input of the
// user's gives it up, as they have moved on; so does the trigger's own handling of the press, once it listens, and so does
// time. Kept on `globalThis` (`Symbol.for`), as the initializer is a bundle of its own.

/** The bound on a press's wait, as on the keys a list holds (composite.ts, HELD_KEYS_LIMIT_MS). */
const EARLY_PRESS_LIMIT_MS = 5_000;

const pressKey = Symbol.for('iodine.earlyPress');
const recorderInstalled = Symbol.for('iodine.earlyPress.recorder');

interface EarlyPress {
  readonly element: Element;
  readonly event: MouseEvent;
  readonly at: number;
  /** Whether the trigger's `interactions` handle has it: it is replayed, or was handled as it happened. */
  taken?: boolean;
}

type PressHost = Record<symbol, EarlyPress | undefined>;

const host = (): PressHost => globalThis as unknown as PressHost;

/** Keeps the document's last press on a popup trigger until the trigger takes it or the user acts again; idempotent. */
export function recordEarlyPresses(doc: Document = document): void {
  const marked = doc as Document & { [recorderInstalled]?: boolean };
  if (marked[recorderInstalled]) {
    return;
  }
  marked[recorderInstalled] = true;
  const forget = (): void => {
    host()[pressKey] = undefined;
  };
  doc.addEventListener('pointerdown', forget, { capture: true, passive: true });
  doc.addEventListener('keydown', forget, { capture: true, passive: true });
  doc.addEventListener(
    'click',
    (event) => {
      const trigger = (event.target as Element | null)?.closest?.('[data-base-ui-click-trigger]');
      host()[pressKey] = trigger ? { element: trigger, event, at: performance.now() } : undefined;
    },
    { capture: true, passive: true },
  );
}

/**
 * Takes the press the user made on a trigger before anything listened to it.
 * @param element The trigger.
 * @returns The press's click event, whose dispatch is over; `null` when there is none.
 */
export function takeEarlyPress(element: Element): MouseEvent | null {
  const press = host()[pressKey];
  if (press?.element !== element || press.taken) {
    return null;
  }
  press.taken = true;
  return isCurrent(press) ? press.event : null;
}

/**
 * Reads the user's last press on a trigger, taken or not: a list that opens from it learns from its event, once its own
 * handle attaches, whether the keyboard made it.
 * @param element The trigger.
 * @returns The press's click event; `null` when there is none.
 */
export function readEarlyPress(element: Element): MouseEvent | null {
  const press = host()[pressKey];
  return press?.element === element && isCurrent(press) ? press.event : null;
}

function isCurrent(press: EarlyPress): boolean {
  return performance.now() - press.at <= EARLY_PRESS_LIMIT_MS;
}
