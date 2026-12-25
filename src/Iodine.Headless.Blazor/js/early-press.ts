// The scenario suite, 2026-12-15 (early presses): the first press on a popup trigger that is on the page before its module.
// A part's listeners attach from C#'s OnAfterRender, which on Server runs a round trip after the page shows the part, and
// the first import of a module takes one more; a page with hundreds of triggers attaches them one after the other. A press
// in that time reached no listener and was lost. The JS initializer keeps the last press on a trigger that marks itself
// (`data-base-ui-click-trigger`), and the trigger's `interactions` handle takes it as it attaches. Any later input of the
// user's gives it up, as they have moved on; so does a focus that moves to another control before the trigger takes it,
// which the popup would take back; so does the trigger's own handling of the press, once it listens, and so does time. Kept on `globalThis` (`Symbol.for`), as the initializer is a bundle of its own.

/** The bound on a press's wait. A trigger that comes later than that opens nothing: the person has moved on. */
const EARLY_PRESS_LIMIT_MS = 5_000;

const pressKey = Symbol.for('iodine.earlyPress');
const recorderInstalled = Symbol.for('iodine.earlyPress.recorder');

interface EarlyPress {
  readonly element: Element;
  readonly event: MouseEvent;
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
  let limit: ReturnType<typeof setTimeout> | undefined;
  const forget = (): void => {
    clearTimeout(limit);
    host()[pressKey] = undefined;
  };
  doc.addEventListener('pointerdown', forget, { capture: true, passive: true });
  doc.addEventListener('keydown', forget, { capture: true, passive: true });
  doc.addEventListener(
    'focusin',
    (event) => {
      const press = host()[pressKey];
      const target = event.target as HTMLElement;
      // A taken press is still read by the list it opens (readEarlyPress), whose popup may have the focus by then. An element
      // outside the tab order is no control: Blazor's FocusOnNavigate focuses the new page's heading this way, on Server a
      // round trip after the page shows, so a press made right after a navigation comes before it.
      if (press && !press.taken && target.tabIndex >= 0 && !press.element.contains(target)) {
        forget();
      }
    },
    { capture: true, passive: true },
  );
  doc.addEventListener(
    'click',
    (event) => {
      forget();
      const trigger = (event.target as Element | null)?.closest?.('[data-base-ui-click-trigger]');
      if (trigger) {
        host()[pressKey] = { element: trigger, event };
        limit = setTimeout(forget, EARLY_PRESS_LIMIT_MS);
      }
    },
    { capture: true, passive: true },
  );
}

// ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": a text typed into an input whose handle has not attached is in the
// field, and nobody has told C# of it. The initializer notes the `input` events of each field, and the handle takes them as it attaches. A
// Combobox's are all kept: a text can open its list, or clear its value, that the last one alone would not.
const inputsKey = Symbol.for('iodine.earlyInputs');

/** The texts one field keeps at most; a field no handle ever takes them from stays small. */
const EARLY_TEXTS = 50;

/** A text a field had before its handle listened, with the event that brought it. */
export interface EarlyText {
  readonly text: string;
  readonly event: Event;
}

type InputHost = Record<symbol, WeakMap<EventTarget, EarlyText[]> | undefined>;

const earlyInputs = (): WeakMap<EventTarget, EarlyText[]> | undefined => (globalThis as unknown as InputHost)[inputsKey];

/** Notes the document's `input` events, each until a handle takes it; idempotent. */
export function recordEarlyInputs(doc: Document = document): void {
  const inputs = globalThis as unknown as InputHost;
  if (inputs[inputsKey] !== undefined) {
    return;
  }
  const noted = (inputs[inputsKey] = new WeakMap());
  doc.addEventListener(
    'input',
    (event) => {
      const field = (event.composedPath()[0] ?? event.target!) as HTMLInputElement;
      const texts = noted.get(field) ?? [];
      const text = field.value ?? '';
      const last = texts.at(-1);
      // The steps of a composition are no texts of their own, and Firefox repeats the last one behind its end.
      const continues = last !== undefined && (last.text === text || ((last.event as InputEvent).isComposing && (event as InputEvent).isComposing));
      if (field.getAttribute?.('role') !== 'combobox' || texts.length === EARLY_TEXTS || continues) {
        texts.pop();
      }
      texts.push({ text, event });
      noted.set(field, texts);
    },
    { capture: true, passive: true },
  );
}

/**
 * Whether a field's text changed without its handle.
 * @param element The field.
 * @returns Whether it did.
 */
export function hasEarlyInput(element: Element): boolean {
  return earlyInputs()?.has(element) === true;
}

/**
 * Takes the texts of a field its handle has not heard of.
 * @param element The field.
 * @returns The texts in their order, each with its `input` event, whose dispatch is over: a Combobox's all, another field's last one.
 */
export function takeEarlyTexts(element: Element): EarlyText[] {
  const texts = earlyInputs()?.get(element) ?? [];
  earlyInputs()?.delete(element);
  return texts;
}

/**
 * Takes the last change of a field's text its handle has not heard.
 * @param element The field.
 * @returns The `input` event, whose dispatch is over; `null` when there is none.
 */
export function takeEarlyInput(element: Element): Event | null {
  return takeEarlyTexts(element).at(-1)?.event ?? null;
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
  return press.event;
}

/**
 * Reads the user's last press on a trigger, taken or not: a list that opens from it learns from its event, once its own
 * handle attaches, whether the keyboard made it.
 * @param element The trigger.
 * @returns The press's click event; `null` when there is none.
 */
export function readEarlyPress(element: Element): MouseEvent | null {
  const press = host()[pressKey];
  return press?.element === element ? press.event : null;
}
