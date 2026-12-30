// The `number-field` component module (ADR 04 §1 and Amendments 2026-11-18, the `number-field` scope: the input role and the
// scrub role). 6a ships the input role's minimal surface (issue 277, design point 2 (b), settled by the orchestrator
// 2026-11-18): the visible input's `value` handover (C# renders the first text, the module owns it from attach and writes
// C#'s answers, design point 7 (a): every input report carries a revision that `update` echoes, and an update older than
// the last report is not applied, ADR 04 Amendments 2026-11-18's revision rule widened to typing), and the focus and blur
// reports with Base UI's `defaultPrevented` checks (number-field/input/NumberFieldInput.tsx:131-150). A C# consumer's veto
// is the `input-focus` / `input-blur` decision point, fallback run (design point 1 (a), names chosen by the user
// 2026-11-18). 6b adds the input role's keydown gate, change, paste and wheel (NumberFieldInput.tsx:225-418, the wheel of
// NumberFieldRoot.tsx) over a C#-computed allowed set and locale symbols (decision 7 (a); C# re-validates and parses every
// text), the hidden input's focus redirect and autofill (design point 6), the `input-key`, `input-paste` and `input-change`
// decision points (fallback run), and then the scrub role.
// The scrub role (6b): one handle per ScrubArea (NUM-STR-05) and one per ScrubAreaCursor, told apart by the options' `part`
// (the ScrollArea precedent); the input role's options have none. The scrub area's pointerdown, pointer lock on the owning
// body, the window move accumulator, the release with its synthetic click and Gecko's 20 ms delay, and the touch scroll
// suppression port number-field/scrub-area/NumberFieldScrubArea.tsx:127-356; C# steps and commits from the reports. The
// cursor's `transform` is written in the style writer's `'component'` band (ADR 04 Amendments 2026-11-18, decision 5 as
// revised: Base UI writes it imperatively, NumberFieldScrubArea.tsx:76-81); its base declarations are C#'s, merged under
// the consumer's style and sent as the consumer string. A scrub step takes the input handle's next revision, so a text
// answer older than the step is not applied (decision 6 (a)). The consumer's `onpointerdown` veto is the `scrub-start`
// point, fallback start (design point 1 (a)).
// Requirements: docs/components/number-field.md (NUM-STA-05/06, NUM-EVT-06..08, NUM-EVT-13..16, NUM-FOC-01/02/04/05,
// NUM-KEY-01..12, NUM-PTR-07..19, NUM-FRM-05/07, NUM-EDGE-03/06/09/10/15, NUM-STR-05/06, NUM-DOM-13/14).
import { decide } from './decide';
import { activeElement, claimKey, getTarget, isKeyless, ownerDocument, ownerWindow, setCaret, styleWriter, writeTextValue } from './dom';
import { eventInfo, type EventInfo } from './event-info';
import { type Deliver, holdSubmits, isFieldKey, openReports, watchEventsBehind } from './held-submit';
import { platform } from './platform';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  type DotNetTwin,
  type TwinCaptures,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  keyedAttach,
} from './twin';

/** The options C# sends with `attach` and `update`. */
export interface NumberFieldOptions extends TwinOptions {
  /** The text the visible input shows, C#'s answer. */
  value: string;
  /** The revision of the last input report C# applied, which the module compares with its own. */
  revision: number;
  /** How often C# changed the text by itself; an update without it keeps the last one (NUM-EVT-15, note of 2026-12-16). */
  version?: number | null;
  /** The selection in the text of `version`; absent for a caret at its end. */
  caret?: [anchor: number, focus: number] | null;
  /** The input role's configuration; an update without it keeps the last one, so a step's text update stays small. */
  input?: NumberFieldInputOptions | null;
  /**
   * The hidden input's value, C#'s serialized number; an update without it keeps the last one. A submit held for C#'s
   * answer waits until the `form` module wrote it into the hidden input (audit finding F7).
   */
  hidden?: string | null;
  /** The attach of a moved handle: the element is the one the part was given, and shows `value` (issue 553). */
  moved?: boolean;
}

/** The input role's configuration, which C# sends at attach and again only when it changes. */
export interface NumberFieldInputOptions {
  /** The allowed non-numeric characters, C#'s NUM-KEY-07 set for the locale and format. */
  allowed?: string | null;
  /** The locale's decimal separator, currency symbol and percent sign, each typed at most once (NUM-KEY-09). */
  decimal?: string | null;
  currency?: string | null;
  percent?: string | null;
  /** Whether `min` is defined, so Home steps to it (NUM-KEY-02). */
  min?: boolean | null;
  /** Whether `max` is defined, so End steps to it (NUM-KEY-02). */
  max?: boolean | null;
  /** Whether the wheel steps the focused input: `allowWheelScrub` on an enabled, editable root (NUM-PTR-07, NUM-PTR-09). */
  wheel?: boolean | null;
  /** Whether the root is disabled or read-only, when the input role does nothing (NUM-KEY-11, NUM-EVT-16, NUM-FRM-05). */
  disabled?: boolean | null;
  readOnly?: boolean | null;
  /** Whether development warnings are on (NUM-EDGE-03). */
  developmentChecks?: boolean | null;
}

/** What each report in the input's line has. C# takes them in their order. */
export interface NumberFieldLineReport {
  revision: number;
  /** The revision of the report before it, where that one had no answer yet: C# leaves this one until it has had that one. */
  after?: number | undefined;
}

/** The payload of `OnKeyStep`: a step key and this report's revision; a dirty field steps from C#'s own text. */
export interface NumberFieldKeyStepReport extends NumberFieldLineReport {
  key: 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';
  event: EventInfo;
  /** How many keys Blazor has told C# of since. */
  behind?: number;
  /** Present on a report sent before that got no answer. */
  again?: true;
}

/** A move of the caret while the input did not show C#'s text yet. */
export interface NumberFieldMove {
  /** `-1` for one character back, `1` for one forward; absent for a move to a place. */
  step?: number;
  /** Present when a step extends the selection. */
  extend?: true;
  /** The characters after the selection's start, counted from the end of the text; `null` for the start of the text. */
  start?: number | null;
  /** The characters after the selection's end, counted in the same way. */
  end?: number | null;
}

/**
 * What the person did in the input (NUM-EVT-15, note of 2026-12-16): C# does it again in its own text when a step, a press
 * of a stepper or the app changed that text and the input did not show it yet.
 */
export interface NumberFieldEdit {
  /** The text inserted at the caret, or over the selection. */
  insert?: string;
  /** The characters removed before the caret; `null` for all of them. */
  erase?: number | null;
  /** The characters removed after the caret; `null` for all of them. */
  delete?: number | null;
  /** The input's selection before the edit. */
  start?: number;
  end?: number;
  /** The move of the caret, when it was no edit. */
  move?: NumberFieldMove;
  /** Present when the key gate left NUM-KEY-08/09's one of each symbol to C#, whose text the input does not show yet. */
  unjudged?: true;
}

/**
 * The payload of `OnInputChange`: the text the input shows after an allowed edit, the edit itself, the version of C#'s text
 * it was made in, and this report's revision; or, with `rejected`, the text an edit with a character the input does not
 * accept was reverted to (audit finding F13).
 */
export interface NumberFieldChangeReport extends NumberFieldLineReport {
  text: string;
  event: EventInfo;
  edit?: NumberFieldEdit;
  seen?: number;
  rejected?: boolean;
}

/** The payload of `OnInputPaste`: the display text with the paste spliced in, the paste, and this report's revision. */
export interface NumberFieldPasteReport extends NumberFieldLineReport {
  text: string;
  event: EventInfo;
  edit: NumberFieldEdit;
  seen: number;
}

/** The payload of `OnWheelStep`: `1` for up, `-1` for down, and this report's revision (audit finding F7). */
export interface NumberFieldWheelReport extends NumberFieldLineReport {
  direction: number;
  event: EventInfo;
}

/** The payload of `OnAutofill`: the hidden input's `valueAsNumber`, or `null` when it is not a number. */
export interface NumberFieldAutofillReport {
  value: number | null;
  event: EventInfo;
}

/** The payload of `OnInputFocus`. */
export interface NumberFieldFocusReport {
  event: EventInfo;
  /** How many times the input has got the focus since, as Blazor told C#. */
  behind?: number;
}

/** The payload of `OnInputBlur`: the revision of this report; C# commits its own text. */
export interface NumberFieldBlurReport extends NumberFieldLineReport {
  event: EventInfo;
  /** How many blurs Blazor has told C# of since. */
  behind?: number;
  /** Present on a report sent before that got no answer. */
  again?: true;
}

/** The payload of `OnStepperPress`, the question behind a stepper's reports: C# answers its revision and does nothing else. */
export type NumberFieldStepperReport = NumberFieldLineReport;

/** The options of a ScrubArea's or a ScrubAreaCursor's handle. */
export interface NumberFieldScrubOptions extends TwinOptions {
  /** Which part the handle belongs to. */
  part: 'scrub' | 'cursor';
  /** Whether the scrub area steps on vertical movement (upward increases); horizontal when absent. */
  vertical?: boolean | null;
  /** The pixels the pointer must move before the value steps; `2` when absent. */
  pixelSensitivity?: number | null;
  /** The distance from the scrub area's edges at which the virtual cursor wraps; the visual viewport when absent. */
  teleportDistance?: number | null;
  /** Whether the root is disabled or read-only, when the scrub area does nothing. */
  disabled?: boolean | null;
  readOnly?: boolean | null;
}

/** The payload of `OnScrubStart`: whether the pointer can have a virtual cursor (not touch, not WebKit). */
export interface NumberFieldScrubStartReport {
  cursor: boolean;
  event: EventInfo;
}

/** The payload of `OnScrubLock`: the pointer-lock request's outcome, reported when it differs from the last one. */
export interface NumberFieldScrubLockReport {
  denied: boolean;
}

/** The payload of `OnScrubStep`: the move's delta on the scrub axis (upward positive when vertical), and a revision. */
export interface NumberFieldScrubStepReport extends NumberFieldLineReport {
  delta: number;
  event: EventInfo;
}

/** The payload of `OnScrubEnd`: the release. */
export interface NumberFieldScrubEndReport {
  event: EventInfo;
}

/** The bounds the virtual cursor wraps within, as edge coordinates. */
export interface ViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The decision point a scrub area's pointerdown asks C# about before a scrub starts. */
export const SCRUB_START_POINT = 'scrub-start';

/** The decision point a focus of the visible input asks C# about. */
export const INPUT_FOCUS_POINT = 'input-focus';

/** The decision point a blur of the visible input asks C# about. */
export const INPUT_BLUR_POINT = 'input-blur';

/** The decision point a keydown asks C# about before it steps or blocks a character. */
export const INPUT_KEY_POINT = 'input-key';

/** The decision point a paste asks C# about before it prevents the browser's paste. */
export const INPUT_PASTE_POINT = 'input-paste';

/** The decision point an edit asks C# about before it is reported or reverted. */
export const INPUT_CHANGE_POINT = 'input-change';

// parse.ts:5-11 and 61-64 (NUM-KEY-06, NUM-KEY-08): the numeral systems and the sign variants, constant here (decision 7).
const NUMERAL_RE = /[0-9٠-٩۰-۹０-９零〇一二三四五六七八九]/;
const ANY_MINUS_RE = /[-−－‒–—﹣]/;
const ANY_PLUS_RE = /[+＋﹢]/;
const FORMAT_CONTROL_RE = /\p{Cf}/u;

// NumberFieldInput.tsx:35-43 (NUM-KEY-03).
const NAVIGATE_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Escape']);
/** The ones of them that change nothing in the text. */
const LEAVING_KEYS = new Set(['Tab', 'Enter', 'Escape']);
/** The keys that step the value or put it, or the caret, at an end. */
const STEP_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End']);

// What a key does to the caret with Ctrl, Meta or Alt, where the platform gives it a meaning.
const PLACING_KEYS = new Map([['ArrowLeft', 'Home'], ['ArrowRight', 'End'], ['a', 'all'], ['A', 'all']]);

// The `inputType`s of the keys that remove text from a collapsed caret, and of those that can take more than one character.
const DELETION_RE = /^delete(Content|Word|SoftLine|HardLine|EntireSoftLine)(Back|For)ward$/;
const LONG_DELETION_RE = /Word|Line/;

/** A text input's selection, as indexes into its text. */
interface Selection {
  start: number;
  end: number;
}

/**
 * Gets the selection ArrowLeft or ArrowRight leaves in a text input.
 * @param input The input.
 * @param step `-1` or `1`.
 * @param extend Whether Shift is held.
 * @returns The selection.
 */
function stepSelection(input: HTMLInputElement, step: number, extend: boolean): Selection {
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? 0;
  const backward = input.selectionDirection === 'backward' && start !== end;
  if (!extend && start !== end) {
    const side = step < 0 ? start : end;
    return { start: side, end: side };
  }
  const anchor = backward ? end : start;
  const focus = Math.min(input.value.length, Math.max(0, (backward ? start : end) + step));
  return extend ? { start: Math.min(anchor, focus), end: Math.max(anchor, focus) } : { start: focus, end: focus };
}

/**
 * Describes an edit the browser made as what the person did at the caret, which holds in another text too.
 * @param before The text before the edit.
 * @param next The text after it.
 * @param selection The selection the edit started from.
 * @param end The caret the edit left.
 * @param inputType The `inputType` of the event.
 * @returns The edit.
 */
function describeEdit(before: string, next: string, selection: Selection, end: number, inputType: string): NumberFieldEdit {
  if (inputType.startsWith('delete')) {
    // A cut or a drag takes the selection alone.
    const count = DELETION_RE.test(inputType) ? (LONG_DELETION_RE.test(inputType) ? null : 1) : 0;
    return { ...selection, ...(inputType.endsWith('Forward') ? { delete: count } : { erase: count }) };
  }
  // The inserted text ends at the caret. A composition or an undo can replace text before the place it started from.
  const most = Math.min(end, before.length - (next.length - end), selection.start);
  let start = 0;
  while (start < most && before[start] === next[start]) {
    start += 1;
  }
  return { ...selection, insert: next.slice(start, end), erase: selection.start - start };
}

// NUM-KEY-08: one sign of either kind. NUM-KEY-09: one of each symbol; group separators are not limited.
/**
 * Tells whether a typed sign or symbol would be the second one of the text.
 * @param key The typed character.
 * @param text The text it is typed into.
 * @param symbols The decimal separator, the currency symbol and the percent sign, where the format has them.
 * @param start The start of the selection the character replaces.
 * @param end The end of that selection.
 * @returns `true` when the text has the symbol and the selection does not replace it.
 */
function repeatsSymbol(key: string, text: string, symbols: readonly (string | null | undefined)[], start: number, end: number): boolean {
  const kept = (index: number) => !(start === 0 && end === text.length) && !(index !== -1 && index >= start && index < end);
  const sign = [ANY_MINUS_RE, ANY_PLUS_RE].find((kind) => kind.test(key));
  if (sign !== undefined) {
    return (ANY_MINUS_RE.test(text) || ANY_PLUS_RE.test(text)) && kept(text.search(sign));
  }
  return symbols.includes(key) && text.includes(key) && kept(text.indexOf(key));
}

/**
 * Describes what was typed into a text while nothing listened, without the characters the input does not accept.
 * @param before The text before.
 * @param next The text now.
 * @param accepts Whether the input accepts a character, typed into a text.
 * @returns The text to keep and the edit that leaves it.
 */
function describeTyped(before: string, next: string, accepts: (ch: string, into: string) => boolean): { text: string; edit: NumberFieldEdit } {
  let tail = 0;
  while (tail < Math.min(before.length, next.length) && before[before.length - 1 - tail] === next[next.length - 1 - tail]) {
    tail += 1;
  }
  const end = next.length - tail;
  const caret = before.length - tail;
  const edit = describeEdit(before, next, { start: caret, end: caret }, end, '');
  const head = next.slice(0, caret - (edit.erase ?? 0));
  let insert = '';
  for (const ch of edit.insert ?? '') {
    insert += accepts(ch, head + insert + next.slice(end)) ? ch : '';
  }
  return { text: head + insert + next.slice(end), edit: { ...edit, insert } };
}

// The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a part given another element by `Render` keeps its C#
// half and gets a new handle here. Numbered from one again, the new handle's reports passed for ones C# had seen, which it
// answers with its own text again, so the keystrokes typed after the change were reverted until their number passed the old
// handle's. The inputs of the page number their reports from one line, as the composite numbers its acts (`actSequence`), so
// a handle numbers after the one it replaces.
let inputRevisions = 0;

/** Restarts the page's line of input revisions. For tests. */
export function resetInputRevisionsForTest(): void {
  inputRevisions = 0;
}

// NUM-EDGE-03, UTL-EDGE-11/12: one warning per message for the page.
const warned = new Set<string>();

function warnOnce(message: string): void {
  if (warned.has(message)) {
    return;
  }
  warned.add(message);
  console.warn(message);
}

/**
 * How long a submit held for C#'s answer waits, after the answer, for the hidden input to take C#'s value before the module
 * writes it and the submit goes (audit finding F7, bounded by the review of 2026-12-01). The value arrives in the
 * answer's round trip, so the bound only ends a hold the value never ends.
 */
export const HELD_SUBMIT_BOUND_MS = 2000;

/** The longest text a paste or another edit makes on Server. No number has as many characters, and Blazor closes the connection at a message over 32 KB. */
const LONGEST_NUMBER = 1_000;

// The input handle's line of reports, on the input element, so a scrub step takes the next revision of it.
const inputReports = Symbol('iodine.numberField.inputReports');
type DeliverStep = (revision: number, ...how: Parameters<Deliver>) => void;
type RevisionedInput = HTMLInputElement & { [inputReports]?: (deliver: DeliverStep) => void };

/**
 * Attaches the input role to the visible input of a number field, or the scrub role to a ScrubArea or ScrubAreaCursor
 * when the options name its `part`.
 * @param elementOrId The input, or its id when the part has no element reference.
 * @param optionsJson The `NumberFieldOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The hidden `<input type="number">` at index 0, whose focus moves to the visible input and whose
 * `change` is an autofill.
 * @param captures The capture ids C# sends beside the element, which find it inside a shadow root.
 * @returns The handle with `update(optionsJson)` and `dispose()`.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const parsed = parseOptions<NumberFieldOptions | NumberFieldScrubOptions>(optionsJson);
  if ('part' in parsed && parsed.part === 'scrub') {
    return attachScrubArea(resolveElement(elementOrId, captures?.[0]) as HTMLElement, parsed, twinReference, references);
  }
  if ('part' in parsed && parsed.part === 'cursor') {
    return attachCursor(resolveElement(elementOrId, captures?.[0]) as HTMLElement, parsed, references);
  }

  const input = resolveElement(elementOrId, captures?.[0]) as RevisionedInput;
  const twin = createTwinChannel(twinReference);
  let options = parsed as NumberFieldOptions;
  let gate: NumberFieldInputOptions = options.input ?? {};
  // The revision of the handle's last report, from the page's line (`inputRevisions`).
  let revision = 0;
  let disposed = false;
  // The text the last write or accepted edit left: what the input showed before the next edit.
  let text = options.value;
  const hidden = references?.[0] instanceof HTMLInputElement ? references[0] : null;
  const win = ownerWindow(input);

  const focused = () => activeElement(ownerDocument(input)) === input;
  const selectionOf = (): Selection => ({ start: input.selectionStart ?? input.value.length, end: input.selectionEnd ?? input.value.length });
  // The text C# holds and the text the input shows (settled by the release-readiness work 2026-12-16, the owner may overturn
  // it): `seen` is the version of C#'s text in the input, `latest` the newest C# sent with the selection that goes with it.
  let seen = options.version ?? 0;
  let latest: { version: number; caret: [number, number] | null } = { version: seen, caret: null };
  // Until the answer to `staleUntil`, or to a later report, is written (`shown`), a step, a paste or a blur has changed C#'s
  // text alone. What the person does meanwhile is reported as it happens, the moves of the caret too, and C# does it in its
  // own text.
  let shown = 0;
  let staleUntil = 0;
  const stale = () => shown < staleUntil;
  // The selection C# knows of. `moved` names a key that puts the caret at a place, which is read once it did.
  let known = selectionOf();
  let moved: string | null = null;
  /** Says that C#'s text can change with the next report made here, or with one the report at `at` comes after. */
  const expectText = (at: number) => {
    if (!stale()) {
      known = selectionOf();
      moved = null;
    }
    staleUntil = at;
  };
  const nextRevision = () => {
    expectText(inputRevisions + 1);
    revision = ++inputRevisions;
    return revision;
  };
  const onStepperPress = (event: Event) => {
    if (event.target === input && event.type === 'pointerdown' && stale() && input.value !== '') {
      // A click where the caret already is names that place too.
      moved = 'pointer';
    }
    if (isStepper(event.target)) {
      askBehindStepper(event);
    }
  };
  const isStepper = (target: EventTarget | null) => {
    const controls = target instanceof Element ? target.closest('[aria-controls]')?.getAttribute('aria-controls') : null;
    return input.id !== '' && controls?.split(/\s+/).includes(input.id) === true;
  };
  // The steps of a stepper are the `button` module's reports, which carry no revision: C# answers a question that goes behind them,
  // so a submit waits for the step as it does for one made with a key.
  const askBehindStepper = (event: Event) => {
    const asked: NumberFieldStepperReport = { revision: nextRevision() };
    defer(asked.revision, (...how) => tell('OnStepperPress', asked, ...how), true);
    if (event.type === 'pointerdown') {
      // A release anywhere ends the hold, which commits the value.
      win.addEventListener('pointerup', askBehindStepper, { capture: true, once: true });
    }
  };
  /** Gets where the person put the selection since C# last knew it, or `null`. */
  const unknownPlace = (): NumberFieldMove | null => {
    const { start, end } = selectionOf();
    if (moved === null && known.start === start && known.end === end) {
      return null;
    }
    const length = input.value.length;
    if (length === 0) {
      // No place tells the start from the end: the key does.
      return { start: moved === null || moved === 'End' ? 0 : null, end: moved === 'Home' ? null : 0 };
    }
    return { start: start === 0 ? null : length - start, end: end === 0 ? null : length - end };
  };
  const isOwnEvent = (event: Event) => {
    const target = getTarget(event);
    if (event.type === 'keydown') {
      return target === input && isFieldKey(event, (key) => accepts(key) || symbols().includes(key) || (NAVIGATE_KEYS.has(key) ? !LEAVING_KEYS.has(key) : STEP_KEYS.has(key)));
    }
    return event.type === 'input' ? target === input : (event.type === 'pointerdown' || event.type === 'click') && (target === input || isStepper(target));
  };
  // A step that waits for the end of its key's dispatch goes first.
  const watch = twin.synchronous
    ? null
    : watchEventsBehind(input, isOwnEvent, () => {
        flushStep();
        twin.report('OnEventBehind', null);
      });
  const reports = openReports(watch);
  // The last report handed over. One made behind a held submit waits for it, so the submit doesn't wait for that one's answer.
  let asked = 0;
  const hand = (at: number, deliver: Deliver) =>
    submits.after(() => {
      if (!disposed) {
        asked = at;
        reports.send(at, deliver);
      }
    });
  const reportStep = (deliver: DeliverStep) => {
    const step = nextRevision();
    hand(step, (...how) => deliver(step, ...how));
  };
  input[inputReports] = reportStep;
  const releaseMirror = hidden !== null ? mirrorValueAttribute(hidden) : null;
  // Audit finding F7: the latest revision C# answered, and the hidden input's value C# holds. A submit of the form waits until
  // C# has answered every report and the `form` module has written that value. The `form` module reports the hidden input's
  // validity to C# in the same update that writes the value, so the submit request reaches C# after it, as each report did;
  // the form, the browser's validation and every listener see the value Base UI's hidden input would hold.
  let answered = 0;
  let expectedHidden: string | null = null;
  // The review of the audit fixes (2026-12-01): the `form` module's write of C#'s value arrives with C#'s answer, in the same
  // round trip. `HELD_SUBMIT_BOUND_MS` after the answer a hidden input that never took it (a connection that dropped, no `form`
  // module write) takes it here, and the submit goes, so none is held for ever, also when the browser sanitises the value. The
  // timer runs while the value is awaited.
  let unwritten: ReturnType<typeof setTimeout> | undefined;
  const stopAwaiting = () => {
    clearTimeout(unwritten);
    unwritten = undefined;
  };
  const submits = holdSubmits(input, {
    form: () => hidden?.form ?? input.form,
    behind: () => answered < asked || (unwritten !== undefined && hidden!.value !== expectedHidden),
  });
  const onHiddenWritten = () => {
    if (unwritten !== undefined && hidden!.value === expectedHidden) {
      stopAwaiting();
      submits.settle();
    }
  };

  // The review of the audit fixes (2026-12-01; finding F9): on Server C# reads a C# consumer's keydown verdict from Blazor's
  // dispatch of the keydown, which must reach C# before the step report. Blazor's listener is on the document, before this
  // module's when the consumer's handler rendered before attach and after it otherwise, so on Server (no synchronous
  // decision) the step report is sent when the keydown's dispatch has ended, and before any later report of the field, so
  // the field's own reports keep their order. On WebAssembly the decision took the verdict, and the report goes at once.
  // The task is a message on a channel of the handle's own, not a timer: a page whose clock is paused (a test's fake clock)
  // still sends the report.
  // The question behind a stepper's report waits there too. A press focuses the input before its first step, and that focus report must
  // not take the question along.
  let deferred: { revision: number; deliver: Deliver; asks: boolean }[] = [];
  const flushStep = (questions = true) => {
    while (deferred.length > 0 && (questions || !deferred[0]!.asks)) {
      const { revision: at, deliver } = deferred.shift()!;
      reports.send(at, deliver, true);
    }
  };
  const stepChannel = typeof MessageChannel === 'function' ? new MessageChannel() : null;
  if (stepChannel !== null) {
    stepChannel.port1.onmessage = () => flushStep();
    // Node's ports (the L3 runner) keep the process alive unless unreferenced; a browser's have no such method.
    (stepChannel.port1 as MessagePort & { unref?: () => void }).unref?.();
  }
  const defer = (at: number, deliver: Deliver, asks: boolean) => {
    if (submits.holds()) {
      hand(at, deliver);
      return;
    }
    asked = at;
    deferred.push({ revision: at, deliver, asks });
    watch?.reported();
    if (stepChannel !== null) {
      stepChannel.port2.postMessage(null);
    } else {
      setTimeout(() => flushStep(), 0);
    }
  };
  // ADR 21 Amendments 2026-12-30, "a key the connection took is the application's too": Blazor's event of a key or a blur went with the report, and
  // C# asks the application itself about one that is sent again.
  const tell = (method: string, payload: object, again: boolean, after?: number) => twin.report(method, { ...payload, after, again: again || undefined }, again);
  // ADR 21 Amendments 2026-12-30, "the application's word on each key behind a submission": Blazor tells C# of each event at once, and the report
  // can wait, so C# counts back from the newest event it was told of. Asked for as the report goes.
  const told: Partial<Record<string, number>> = {};
  const countBehind = ({ type }: Event) => {
    const at = (told[type] ?? 0) + 1;
    told[type] = at;
    return () => told[type]! - at || undefined;
  };
  const send = <T extends object>(method: string, payload: T & { revision?: number }, isWhole = false, behind?: () => number | undefined) => {
    flushStep(payload.revision !== undefined);
    const deliver: Deliver = (again, after) => tell(method, behind === undefined ? payload : { ...payload, behind: behind() }, again, isWhole ? undefined : after);
    if (payload.revision === undefined) {
      submits.after(() => !disposed && deliver(false));
    } else {
      hand(payload.revision, deliver);
    }
  };
  // The `form` module writes the hidden input's value through the mirror below, which keeps the attribute equal to it.
  const hiddenWrites = hidden !== null && typeof MutationObserver === 'function' ? new MutationObserver(onHiddenWritten) : null;
  hiddenWrites?.observe(hidden!, { attributes: true, attributeFilter: ['value'] });

  // The handover at attach (ADR 04 Amendments 2026-10-18): C# rendered the first text; from now on the module writes it.
  // An answer older than the module's last report is not applied (design point 7 (a)).
  const write = (next: NumberFieldOptions) => {
    // Behind an early one the `form` module's write can still come, with its word on the validity, ahead of which no submission may go.
    const lost = reports.answer(next.revision) === 'late';
    if (typeof next.hidden === 'string') {
      expectedHidden = next.hidden;
      if (lost && hidden !== null) {
        // The `form` module's write went with the connection.
        hidden.value = expectedHidden;
      }
      stopAwaiting();
      if (hidden !== null && hidden.value !== expectedHidden) {
        const held = hidden.value;
        unwritten = setTimeout(() => {
          unwritten = undefined;
          // The write went with the connection (the third round of the typing review, R3-1). Another value is a later one of C#'s.
          if (hidden.value === held) {
            hidden.value = expectedHidden!;
          }
          submits.settle();
        }, HELD_SUBMIT_BOUND_MS);
      }
    }
    answered = Math.max(answered, next.revision);
    if (typeof next.version === 'number') {
      latest = { version: next.version, caret: next.caret ?? null };
    }
    if (next.revision >= revision) {
      const place = stale() ? unknownPlace() : null;
      shown = next.revision;
      writeTextValue(input, next.value);
      text = next.value;
      // React writes a text C# changed by itself with the caret at its end, behind a pasted text, or where the keys pressed
      // since left it; a selection the person made with the pointer meanwhile keeps its place.
      if (seen !== latest.version) {
        seen = latest.version;
        if (latest.caret !== null || focused()) {
          const at = (count: number | null | undefined) => (count == null ? 0 : Math.max(0, text.length - count));
          const [from, to] = place ? [at(place.start), at(place.end)] : (latest.caret ?? [text.length, text.length]);
          const [start, end] = [Math.min(from, to), Math.max(from, to)];
          if (input.selectionStart !== start || input.selectionEnd !== end) {
            input.setSelectionRange(start, end, to < from ? 'backward' : 'none');
          }
        }
      }
      known = selectionOf();
      moved = null;
    }
    // In a microtask, once the update that brought the answer has run to its end.
    queueMicrotask(submits.settle);
  };

  const inactive = () => gate.disabled === true || gate.readOnly === true;
  const allowedSet = () => gate.allowed ?? '';
  const symbols = () => [gate.decimal, gate.currency, gate.percent];
  const accepts = (ch: string) => NUMERAL_RE.test(ch) || ANY_MINUS_RE.test(ch) || allowedSet().includes(ch) || FORMAT_CONTROL_RE.test(ch);

  // NumberFieldInput.tsx:131-136: a focus whose default a consumer prevented is not the field's.
  const onFocus = (event: FocusEvent) => {
    const behind = countBehind(event);
    if (event.defaultPrevented || decide(twin, INPUT_FOCUS_POINT, event, 'run') !== 'run') {
      return;
    }
    send('OnInputFocus', { event: eventInfo(event) } satisfies NumberFieldFocusReport, false, behind);
  };

  // NumberFieldInput.tsx:137-150: C# commits its text and answers it formatted.
  const onBlur = (event: FocusEvent) => {
    const behind = countBehind(event);
    if (event.defaultPrevented || decide(twin, INPUT_BLUR_POINT, event, 'run') !== 'run') {
      return;
    }
    send('OnInputBlur', { revision: nextRevision(), event: eventInfo(event) } satisfies NumberFieldBlurReport, false, behind);
  };

  // The step and bound keys the gate below prevents and reports (NUM-KEY-01/02), whatever the decision point answers.
  const isSteppingKey = (event: KeyboardEvent) => {
    const isStepKey = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    if ((event as KeyboardEvent & { which?: number }).which === 229 || (event.altKey && !isStepKey) || event.ctrlKey || event.metaKey) {
      return false;
    }
    return isStepKey || (event.key === 'Home' && gate.min === true) || (event.key === 'End' && gate.max === true);
  };

  // Audit finding F8 (2026-12-01): Base UI's input stops its step keys before an ancestor's handler sees them
  // (NumberFieldInput.tsx:377-379). The gate runs on the root node, after the input's ancestors, so a composite around the
  // input (a vertical toolbar, whose navigation keys ArrowUp and ArrowDown are) moved the focus first. The input claims the
  // keys the gate will take in the target phase, and a composite leaves a claimed key that no listener on the input
  // prevented (TLB-KEY-13's disabled toolbar input does, so the toolbar navigates as Base UI's does).
  const onKeyDownClaim = (event: KeyboardEvent) => {
    // The step of the key before goes ahead of what Blazor's listener on the document tells C# of this one.
    flushStep();
    if (!event.defaultPrevented && !inactive() && isSteppingKey(event)) {
      claimKey(event);
    }
  };

  // NumberFieldInput.tsx:280-405 (NUM-KEY-01..11): the gate decides in the dispatch; C# steps. Listened for on the input's
  // root node in the bubble phase, where React's delegated handler runs: every listener on the input itself (the toolbar's
  // disabled input item, TLB-KEY-13; a consumer's script) has had its say on `defaultPrevented`, whatever the attach order.
  // What a key does while the input does not show C#'s text: the browser does it in the old text, where the caret can have
  // no character to pass or to remove, so C# is told of the key.
  const reportEdit = (edit: NumberFieldEdit, event: Event | undefined) => {
    revision = ++inputRevisions;
    // Where C# has the text the input showed, this one has every edit before it in it, also those that were lost.
    send('OnInputChange', { text, edit, seen, revision, event: eventInfo(event) } satisfies NumberFieldChangeReport, !stale());
  };
  const followSelection = (event: Event) => {
    const move = unknownPlace();
    known = selectionOf();
    moved = null;
    if (move !== null) {
      reportEdit({ move }, event);
    }
  };
  const followKey = (event: KeyboardEvent) => {
    followSelection(event);
    const { start, end } = known;
    const command = event.ctrlKey || event.metaKey || event.altKey;
    const back = event.key === 'ArrowLeft' || event.key === 'Backspace';
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !command) {
      const step = back ? -1 : 1;
      reportEdit({ move: { step, ...(event.shiftKey && { extend: true }) } }, event);
      // Where the browser is about to put the selection in the old text; another place is one the person chose since.
      known = stepSelection(input, step, event.shiftKey);
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && start === end && start === (back ? 0 : input.value.length)) {
      const count = command ? null : 1;
      reportEdit({ start, end, ...(back ? { erase: count } : { delete: count }) }, event);
    } else if (!isSteppingKey(event)) {
      moved = event.key === 'Home' || event.key === 'End' ? event.key : command ? (PLACING_KEYS.get(event.key) ?? null) : null;
    }
  };

  // Under an unanswered step the text to judge NUM-KEY-08/09 on is C#'s: the symbol goes in, and C# refuses a second one.
  let unjudged = false;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== input) {
      return;
    }
    const behind = countBehind(event);
    if (event.defaultPrevented || inactive() || isKeyless(event)) {
      return;
    }

    unjudged = false;
    if (stale()) {
      followKey(event);
    }
    const current = input.value;
    const allowed = allowedSet();
    let isAllowed = event.key.length === 1 && allowed.includes(event.key);
    const isSign = [ANY_MINUS_RE, ANY_PLUS_RE].some((sign) => sign.test(event.key) && Array.from(allowed).some((ch) => sign.test(ch)));
    if (isSign || (event.key !== '' && symbols().includes(event.key))) {
      unjudged = stale();
      isAllowed = unjudged || !repeatsSymbol(event.key, current, symbols(), input.selectionStart ?? -1, input.selectionEnd ?? -1);
    }

    const isStepKey = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    if (
      (event as KeyboardEvent & { which?: number }).which === 229 ||
      (event.altKey && !isStepKey) ||
      event.ctrlKey ||
      event.metaKey ||
      isAllowed ||
      NUMERAL_RE.test(event.key) ||
      NAVIGATE_KEYS.has(event.key)
    ) {
      return;
    }

    const isBound = (event.key === 'Home' && gate.min === true) || (event.key === 'End' && gate.max === true);
    if (event.key.length > 1 && !isStepKey && !isBound) {
      return;
    }

    if (decide(twin, INPUT_KEY_POINT, event, 'run') !== 'run') {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (isStepKey || isBound) {
      const step: NumberFieldKeyStepReport = {
        key: event.key as NumberFieldKeyStepReport['key'],
        revision: nextRevision(),
        event: eventInfo(event),
      };
      if (twin.synchronous) {
        send('OnKeyStep', step);
      } else {
        defer(step.revision, (...how) => tell('OnKeyStep', { ...step, behind: behind() }, ...how), false);
      }
    }
  };

  // The selection the browser's next edit starts from, which `describeEdit` needs.
  let editing: Selection | null = null;
  const onBeforeInput = (event: Event) => {
    if (stale()) {
      followSelection(event);
    }
    editing = selectionOf();
  };

  // NumberFieldInput.tsx:225-262 (NUM-EVT-15, NUM-EDGE-06): an allowed edit is reported; any other is reverted.
  const onInput = (event: Event) => {
    const selection = editing;
    const left = unjudged;
    editing = null;
    unjudged = false;
    // NumberFieldInput.tsx:233-236: a prevented change is ignored, and Base UI's controlled input keeps the text it rendered.
    if (event.defaultPrevented) {
      writeTextValue(input, text);
      return;
    }
    // The consumer's onChange runs before the built-in handler, and its preventBaseUIHandler() leaves the text React renders
    // (audit finding F11): a C# veto in the decision puts the text back too.
    if (decide(twin, INPUT_CHANGE_POINT, event, 'run') !== 'run') {
      writeTextValue(input, text);
      return;
    }
    const next = input.value;
    if (next.trim() !== '' && !Array.from(next).every(accepts)) {
      writeTextValue(input, text);
      // NumberFieldInput.tsx:237 marks the text as typed before the character check (audit finding F13): C# learns of the
      // reverted edit, so the next step parses the text shown instead of stepping from the numeric value.
      revision = ++inputRevisions;
      send('OnInputChange', { text, revision, rejected: true, event: eventInfo(event) } satisfies NumberFieldChangeReport);
      return;
    }
    if (!twin.synchronous && next.length > LONGEST_NUMBER) {
      writeTextValue(input, text);
      return;
    }
    // Without a `beforeinput` the text is a script's or the browser's autofill's: it is the whole new text, whatever C# holds.
    const edit = selection && describeEdit(text, next, selection, selectionOf().end, (event as InputEvent).inputType ?? '');
    // React's onChange does not fire for an `input` that leaves the text as it was, which Firefox sends after `compositionend`
    // with the text its last `input` had. Under an unanswered step a character typed over itself does change C#'s text.
    if (next === text && !(edit?.insert && stale())) {
      return;
    }
    if (edit && left) {
      edit.unjudged = true;
    }
    text = next;
    known = selectionOf();
    if (edit) {
      reportEdit(edit, event);
    } else {
      revision = ++inputRevisions;
      send('OnInputChange', { text, seen, revision, event: eventInfo(event) } satisfies NumberFieldChangeReport, true);
    }
  };

  // NumberFieldInput.tsx:406-445 (NUM-EVT-16, NUM-EDGE-03): the paste is spliced at the selection; C# parses it.
  const onPaste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || inactive()) {
      return;
    }
    let pasted: string;
    try {
      pasted = event.clipboardData?.getData('text/plain') ?? '';
    } catch {
      if (gate.developmentChecks === true) {
        warnOnce('Iodine: <NumberFieldInput> could not read clipboard text during paste handling. ');
      }
      return;
    }
    if (decide(twin, INPUT_PASTE_POINT, event, 'run') !== 'run') {
      return;
    }
    event.preventDefault();
    if (stale()) {
      followSelection(event);
    }
    const { start, end } = selectionOf();
    const spliced = text.slice(0, start) + pasted + text.slice(end);
    if (!twin.synchronous && spliced.length > LONGEST_NUMBER) {
      return;
    }
    // NUM-EVT-16: C#'s answer writes the spliced text and puts the caret just after the pasted one.
    send('OnInputPaste', { text: spliced, edit: { start, end, insert: pasted }, seen, revision: nextRevision(), event: eventInfo(event) } satisfies NumberFieldPasteReport);
  };

  // NumberFieldRoot.tsx's wheel (NUM-PTR-07..09): a non-passive listener while the options allow it.
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || activeElement(ownerDocument(input)) !== input) {
      return;
    }
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    if (horizontal && !event.shiftKey) {
      return;
    }
    const delta = event.shiftKey && horizontal ? event.deltaX : event.deltaY;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    // A revision like the input's own reports, so a submit right after the wheel waits for C#'s answer (audit finding F7).
    send('OnWheelStep', { direction: delta > 0 ? -1 : 1, revision: nextRevision(), event: eventInfo(event) } satisfies NumberFieldWheelReport);
  };
  let wheelAttached = false;
  const syncWheel = () => {
    const want = gate.wheel === true && !inactive();
    if (want && !wheelAttached) {
      input.addEventListener('wheel', onWheel, { passive: false });
    } else if (!want && wheelAttached) {
      input.removeEventListener('wheel', onWheel);
    }
    wheelAttached = want;
  };
  syncWheel();

  // NUM-FOC-01/02 (design point 6): the hidden input never keeps the focus; the caret goes to the end first.
  const onHiddenFocus = () => {
    setCaret(input, input.value.length);
    input.focus();
  };

  // NUM-FRM-05 (design point 6): a browser autofill of the hidden input; C# checks disabled and read-only.
  const onHiddenChange = (event: Event) => {
    if (event.defaultPrevented || hidden === null) {
      return;
    }
    // An autofill writes the value without the property setter: the attribute follows here.
    syncValueAttribute(hidden);
    const value = hidden.valueAsNumber;
    send('OnAutofill', { value: Number.isNaN(value) ? null : value, event: eventInfo(event) } satisfies NumberFieldAutofillReport);
  };

  const keyRoot = input.getRootNode() as Document | ShadowRoot;

  input.addEventListener('focus', onFocus);
  input.addEventListener('blur', onBlur);
  input.addEventListener('keydown', onKeyDownClaim);
  keyRoot.addEventListener('keydown', onKeyDown as EventListener);
  // On WebAssembly C# answers a press before the next key.
  if (!twin.synchronous) {
    keyRoot.addEventListener('pointerdown', onStepperPress, true);
    keyRoot.addEventListener('click', onStepperPress, true);
  }
  input.addEventListener('beforeinput', onBeforeInput);
  input.addEventListener('input', onInput);
  input.addEventListener('paste', onPaste);
  // A capture listener runs before the `form` module's own redirect on the same input (FFI-FOC-05), which would focus the
  // visible input without the caret; that one then finds the focus already moved (NumberFieldRoot.tsx:347-359, 501-504).
  hidden?.addEventListener('focus', onHiddenFocus, true);
  hidden?.addEventListener('change', onHiddenChange);

  // The handover at attach hands over what the person did meanwhile, as the `form` module's does (settled by the
  // release-readiness work 2026-12-16, the owner may overturn it): a text other than the one C# rendered was typed before
  // the module listened, so it is kept, without the characters the keydown gate would have stopped, and reported; a person
  // who already left the input left it with that text, which the blur commits.
  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): the element of a moved handle is the one the part was
  // given, which the renderer created with the text frozen at the first attach: nothing typed, so the module writes C#'s text.
  const shownBefore = inactive() || options.moved === true ? text : input.value;
  const typed = describeTyped(text, shownBefore, (ch, into) => accepts(ch) && !repeatsSymbol(ch, into, symbols(), -1, -1));
  if (typed.text !== text) {
    writeTextValue(input, typed.text);
    text = typed.text;
    reportEdit(typed.edit, undefined);
  }
  write(options);
  if (focused()) {
    send('OnInputFocus', { event: eventInfo(undefined) } satisfies NumberFieldFocusReport);
  } else if (revision > 0) {
    send('OnInputBlur', { revision: nextRevision(), event: eventInfo(undefined) } satisfies NumberFieldBlurReport);
  }

  return disposeOnLost(twin, {
    update(nextOptionsJson: string) {
      if (disposed) {
        return;
      }
      options = parseOptions<NumberFieldOptions>(nextOptionsJson);
      gate = options.input ?? gate;
      write(options);
      syncWheel();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      if (input[inputReports] === reportStep) {
        delete input[inputReports];
      }
      releaseMirror?.();
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('keydown', onKeyDownClaim);
      keyRoot.removeEventListener('keydown', onKeyDown as EventListener);
      keyRoot.removeEventListener('pointerdown', onStepperPress, true);
      keyRoot.removeEventListener('click', onStepperPress, true);
      input.removeEventListener('beforeinput', onBeforeInput);
      input.removeEventListener('input', onInput);
      input.removeEventListener('paste', onPaste);
      input.removeEventListener('wheel', onWheel);
      hidden?.removeEventListener('focus', onHiddenFocus, true);
      hidden?.removeEventListener('change', onHiddenChange);
      hiddenWrites?.disconnect();
      stopAwaiting();
      deferred = [];
      win.removeEventListener('pointerup', askBehindStepper, true);
      stepChannel?.port1.close();
      stepChannel?.port2.close();
      reports.stop();
      submits.dispose();
    },
  });
}

// number-field/utils/getViewportRect.ts (NUM-PTR-16, §16 item 13): the scrub area padded by half the teleport distance on
// every side, else the visual viewport, else the document element's client box.
/**
 * Calculates the bounds the virtual cursor wraps within.
 * @param teleportDistance The scrub area's teleport distance, or `undefined` for the viewport.
 * @param scrubArea The scrub area.
 * @returns The bounds as edge coordinates.
 */
export function getViewportRect(teleportDistance: number | undefined, scrubArea: HTMLElement): ViewportRect {
  const win = ownerWindow(scrubArea);

  if (teleportDistance != null) {
    const rect = scrubArea.getBoundingClientRect();
    return {
      left: rect.left - teleportDistance / 2,
      top: rect.top - teleportDistance / 2,
      right: rect.right + teleportDistance / 2,
      bottom: rect.bottom + teleportDistance / 2,
    };
  }

  const viewport = win.visualViewport;
  if (viewport) {
    return {
      left: viewport.offsetLeft,
      top: viewport.offsetTop,
      right: viewport.offsetLeft + viewport.width,
      bottom: viewport.offsetTop + viewport.height,
    };
  }

  return {
    left: 0,
    top: 0,
    right: win.document.documentElement.clientWidth,
    bottom: win.document.documentElement.clientHeight,
  };
}

// Design point 12 (a), chosen by the user 2026-11-19 (NUM-DOM-06): React keeps an input's `value` content attribute equal
// to its value (react issue 12334; Base UI relies on it, NumberFieldRoot.tsx:530-532), so a hidden number input without
// `min` measures its step from the value. Blazor and the `form` module write only the `value` property; an own accessor on
// the hidden input, as React's inputValueTracking installs one, mirrors every write into the attribute synchronously,
// before the `form` module reads the native validity.
const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;

function syncValueAttribute(element: HTMLInputElement): void {
  const value = valueProperty.get!.call(element) as string;
  if (element.getAttribute('value') !== value) {
    element.setAttribute('value', value);
  }
}

// Several handles may hold one hidden input (an input part replaced while the old one disposes): the accessor is installed
// by the first and removed by the last, counted on the element.
const mirrorCount = Symbol('iodine.numberField.valueMirror');
type MirroredInput = HTMLInputElement & { [mirrorCount]?: number };

function mirrorValueAttribute(element: MirroredInput): () => void {
  const installed = element[mirrorCount] ?? 0;
  if (installed === 0) {
    if (Object.getOwnPropertyDescriptor(element, 'value')) {
      return () => {};
    }
    Object.defineProperty(element, 'value', {
      configurable: true,
      enumerable: valueProperty.enumerable === true,
      get() {
        return valueProperty.get!.call(this);
      },
      set(next: string) {
        valueProperty.set!.call(this, next);
        syncValueAttribute(this as HTMLInputElement);
      },
    });
  }
  element[mirrorCount] = installed + 1;
  syncValueAttribute(element);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const remaining = (element[mirrorCount] ?? 1) - 1;
    if (remaining > 0) {
      element[mirrorCount] = remaining;
      return;
    }
    delete element[mirrorCount];
    delete (element as unknown as { value?: string }).value;
  };
}

/** What a scrub area shares with its cursor's handle, kept on the scrub area element. */
interface ScrubState {
  setCursor(cursor: HTMLElement | null): void;
}

const scrubState = Symbol('iodine.numberField.scrub');
const pendingCursor = Symbol('iodine.numberField.pendingCursor');
type ScrubElement = HTMLElement & { [scrubState]?: ScrubState; [pendingCursor]?: HTMLElement | null };

// NumberFieldScrubArea.tsx:76-81 (NUM-DOM-13): the cursor keeps the OS cursor's size under pinch-zoom.
function writeCursor(cursor: HTMLElement, x: number, y: number): void {
  const scale = ownerWindow(cursor).visualViewport?.scale ?? 1;
  styleWriter(cursor).layer('component').set('transform', `translate3d(${x}px,${y}px,0) scale(${1 / scale})`);
}

function attachScrubArea(area: ScrubElement, initial: NumberFieldScrubOptions, twinReference: DotNetTwin, references?: TwinReferences): TwinHandle {
  const twin = createTwinChannel(twinReference);
  // Issue 370: Base UI reads inputRef at the press and at the release, so the input is the one the last attach or update
  // sent: a scrub area rendered before its input attaches without one, and C# sends it once the input renders.
  const inputOf = (sent?: TwinReferences) => (sent?.[0] instanceof HTMLInputElement ? (sent[0] as RevisionedInput) : null);
  let input = inputOf(references);
  let options = initial;
  let disposed = false;
  // NumberFieldScrubArea.tsx:59-64: the scrub's refs.
  let pointerDown = false;
  let didMove = false;
  let pointerDownTarget: EventTarget | null = null;
  let nativeClickReceived = false;
  let lockDenied = false;
  let cumulativeDelta = 0;
  let coords = { x: 0, y: 0 };
  let press = { clientX: 0, clientY: 0 };
  let cursor: HTMLElement | null = null;
  let listening = false;
  let listeningWindow: Window = ownerWindow(area);
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;

  const inactive = () => options.disabled === true || options.readOnly === true;
  const win = () => ownerWindow(input ?? area);
  const exitLock = () => {
    try {
      ownerDocument(area).exitPointerLock();
    } catch {
      // Ignore errors.
    }
  };

  // NumberFieldScrubArea.tsx:126-145: the cursor starts centred on the press. On Server the cursor's handle attaches while
  // the portal is still moving it, hidden and unmeasured: it is placed at once, and centred again by its size once laid out.
  let layoutObserver: ResizeObserver | null = null;
  const placeCursor = () => {
    if (cursor === null) {
      return;
    }
    const placed = cursor;
    coords = { x: press.clientX - placed.offsetWidth / 2, y: press.clientY - placed.offsetHeight / 2 };
    writeCursor(placed, coords.x, coords.y);
    layoutObserver?.disconnect();
    layoutObserver = null;
    if (placed.getClientRects().length === 0 && typeof ResizeObserver === 'function') {
      layoutObserver = new ResizeObserver(() => {
        if (cursor !== placed || placed.getClientRects().length === 0) {
          return;
        }
        layoutObserver?.disconnect();
        layoutObserver = null;
        coords = { x: coords.x - placed.offsetWidth / 2, y: coords.y - placed.offsetHeight / 2 };
        writeCursor(placed, coords.x, coords.y);
      });
      layoutObserver.observe(placed);
    }
  };

  // NumberFieldScrubArea.tsx:83-123 (NUM-PTR-16): the virtual cursor follows the movement and wraps at the bounds.
  const moveCursor = (event: PointerEvent) => {
    if (cursor === null) {
      return;
    }
    const rect = getViewportRect(options.teleportDistance ?? undefined, area);
    const wrap = (coord: number, halfSize: number, low: number, high: number) => {
      if (coord + halfSize < low) {
        return high - halfSize;
      }
      if (coord + halfSize > high) {
        return low - halfSize;
      }
      return coord;
    };
    coords = {
      x: wrap(Math.round(coords.x + event.movementX), cursor.offsetWidth / 2, rect.left, rect.right),
      y: wrap(Math.round(coords.y + event.movementY), cursor.offsetHeight / 2, rect.top, rect.bottom),
    };
    writeCursor(cursor, coords.x, coords.y);
  };

  const state: ScrubState = {
    setCursor(next) {
      cursor = next;
      if (next === null) {
        layoutObserver?.disconnect();
        layoutObserver = null;
      }
      if (next !== null && pointerDown) {
        placeCursor();
      }
    },
  };
  area[scrubState] = state;
  if (area[pendingCursor]) {
    state.setCursor(area[pendingCursor]!);
    area[pendingCursor] = null;
  }

  // NumberFieldScrubArea.tsx:226-260 (NUM-PTR-11, NUM-PTR-12).
  const onMove = (event: PointerEvent) => {
    // The flag, not the listeners' presence, says whether a pointer is down (NUM-EDGE-15).
    if (!pointerDown) {
      return;
    }
    // Prevent text selection.
    event.preventDefault();
    moveCursor(event);
    const vertical = options.vertical === true;
    cumulativeDelta += vertical ? event.movementY : event.movementX;
    if (Math.abs(cumulativeDelta) >= (options.pixelSensitivity ?? 2)) {
      cumulativeDelta = 0;
      didMove = true;
      const delta = vertical ? -event.movementY : event.movementX;
      if (delta !== 0) {
        const info = eventInfo(event);
        const deliver: DeliverStep = (revision, again, after) => twin.report('OnScrubStep', { delta, revision, after, event: info } satisfies NumberFieldScrubStepReport, again);
        const line = input?.[inputReports] ?? ((step: DeliverStep) => step(0, false));
        line(deliver);
      }
    }
  };

  // NumberFieldScrubArea.tsx:165-224 (NUM-PTR-13, NUM-PTR-14).
  const onUp = (event: PointerEvent) => {
    const handler = () => {
      releaseTimer = undefined;
      exitLock();
      pointerDown = false;
      stopListening();
      twin.report('OnScrubEnd', { event: eventInfo(event) } satisfies NumberFieldScrubEndReport);

      // While the pointer is locked the browser targets its click at the lock element; without a lock the native click
      // arrives after pointerup in the same task, so wait one task and click only if it did not reach the scrub area.
      const target = pointerDownTarget;
      if (!didMove && target !== null && input !== null) {
        const MouseEventConstructor = ownerWindow(input).MouseEvent;
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
          clickTimer = undefined;
          if (nativeClickReceived) {
            return;
          }
          target.dispatchEvent(new MouseEventConstructor('click', { bubbles: true, cancelable: true }));
        }, 0);
      }
      didMove = false;
      pointerDownTarget = null;
    };

    if (releaseTimer !== undefined) {
      return;
    }
    if (platform.engine.gecko) {
      // Firefox needs a small delay here when soft-clicking, as the pointer lock will not release otherwise.
      releaseTimer = setTimeout(handler, 20);
    } else {
      handler();
    }
  };

  // NUM-PTR-18: the window listeners exist only while a scrub runs, in the capture phase.
  const startListening = () => {
    if (listening || inactive()) {
      return;
    }
    listening = true;
    cumulativeDelta = 0;
    // The window the listeners went on, so an update that changes the input mid-scrub removes them from that one.
    listeningWindow = win();
    listeningWindow.addEventListener('pointerup', onUp, true);
    listeningWindow.addEventListener('pointermove', onMove, true);
  };
  const stopListening = () => {
    if (!listening) {
      return;
    }
    listening = false;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    listeningWindow.removeEventListener('pointerup', onUp, true);
    listeningWindow.removeEventListener('pointermove', onMove, true);
  };

  const onClickCapture = () => {
    nativeClickReceived = true;
  };

  // NumberFieldScrubArea.tsx:304-349 (NUM-PTR-10, NUM-PTR-19, NUM-FOC-04).
  const onPointerDown = (event: PointerEvent) => {
    if (event.defaultPrevented || inactive() || event.button) {
      return;
    }
    const verdict = decide(twin, SCRUB_START_POINT, event, 'start');
    if (verdict === 'stop' || verdict === 'prevent-and-stop') {
      return;
    }

    const isTouch = event.pointerType === 'touch';
    if (event.pointerType === 'mouse') {
      event.preventDefault();
      // NumberFieldRoot.tsx:351-359 (focusInput).
      if (input !== null) {
        setCaret(input, input.value.length);
        input.focus();
      }
    }

    pointerDown = true;
    didMove = false;
    nativeClickReceived = false;
    clearTimeout(clickTimer);
    clickTimer = undefined;
    pointerDownTarget = event.target;
    press = { clientX: event.clientX, clientY: event.clientY };
    startListening();
    placeCursor();
    const lockable = !isTouch && !platform.engine.webkit;
    twin.report('OnScrubStart', { cursor: lockable, event: eventInfo(event) } satisfies NumberFieldScrubStartReport);

    // WebKit causes significant layout shift with the native message, so it never locks.
    if (lockable) {
      const settle = (denied: boolean) => {
        if (disposed || denied === lockDenied) {
          return;
        }
        lockDenied = denied;
        twin.report('OnScrubLock', { denied } satisfies NumberFieldScrubLockReport);
      };
      try {
        Promise.resolve(ownerDocument(area).body.requestPointerLock()).then(
          () => settle(false),
          () => settle(true),
        );
      } catch {
        settle(true);
      }
    }
  };

  // NumberFieldScrubArea.tsx:279-298 (NUM-PTR-15): one finger scrubs; pinch-zoom stays the browser's.
  const onTouchStart = (event: TouchEvent) => {
    if (!inactive() && event.touches.length === 1) {
      event.preventDefault();
    }
  };

  area.addEventListener('pointerdown', onPointerDown);
  area.addEventListener('click', onClickCapture, true);
  area.addEventListener('touchstart', onTouchStart, { passive: false });

  return disposeOnLost(twin, {
    update(nextOptionsJson: string, nextReferences?: TwinReferences) {
      if (disposed) {
        return;
      }
      options = parseOptions<NumberFieldScrubOptions>(nextOptionsJson);
      input = inputOf(nextReferences);
      // NumberFieldScrubArea.tsx:262-276: becoming disabled or read-only mid-scrub tears the listeners down.
      if (inactive()) {
        stopListening();
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      // NumberFieldScrubArea.tsx:262-276 (NUM-PTR-17): an unmount mid-scrub releases the lock; C# clears the state.
      if (pointerDown) {
        pointerDown = false;
        exitLock();
      }
      stopListening();
      clearTimeout(clickTimer);
      if (area[scrubState] === state) {
        delete area[scrubState];
      }
      area.removeEventListener('pointerdown', onPointerDown);
      area.removeEventListener('click', onClickCapture, true);
      area.removeEventListener('touchstart', onTouchStart);
    },
  });
}

// The cursor's handle (NUM-STR-06, NUM-DOM-13/14): C# renders it while the scrub area's conditions hold and the portal
// moves it to the body; this handle takes its style over and hands the element to its scrub area, which writes the
// transform. A cursor whose scrub area has not attached yet waits on the scrub area element.
function attachCursor(cursor: HTMLElement, initial: NumberFieldScrubOptions, references?: TwinReferences): TwinHandle {
  const area = references?.[0] instanceof HTMLElement ? (references[0] as ScrubElement) : null;
  let disposed = false;
  const writer = styleWriter(cursor);
  // The handover (ADR 04 Amendments 2026-10-18): from attach the element's whole style is the writer's.
  cursor.style.cssText = '';
  writer.setConsumer(initial.style ?? null);

  if (area !== null) {
    if (area[scrubState]) {
      area[scrubState]!.setCursor(cursor);
    } else {
      area[pendingCursor] = cursor;
    }
  }

  return {
    update(nextOptionsJson: string) {
      if (!disposed) {
        writer.setConsumer(parseOptions<NumberFieldScrubOptions>(nextOptionsJson).style ?? null);
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      writer.layer('component').clear();
      if (area !== null) {
        if (area[pendingCursor] === cursor) {
          area[pendingCursor] = null;
        }
        area[scrubState]?.setCursor(null);
      }
    },
  };
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
