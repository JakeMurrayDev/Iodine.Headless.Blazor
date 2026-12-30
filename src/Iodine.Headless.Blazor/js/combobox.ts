// The `combobox` component module (ADR 04 §1's component row, written by M5 track 10 under Amendments 2026-11-03 (4); the
// `value` writer of (6); the `clear` and `remove` points of (3); contract docs/components/combobox.md). One handle per part
// element, composing `composite` (list navigation, the highlight's writes), `interactions` (presses, dismissal) and `dom`,
// with no copy of their logic and no page-global state:
// - The input's handle: composition (CMB-KEY-14; not on Android; `which === 229`), the `inputType` classification, typed
//   against autofill-like (ComboboxInput.tsx:239-247; KEY-17, STA-21), the scroll reset on a typed change (PTR-12; none when
//   virtualized), Home/End's caret and `scrollLeft` with Gecko's RTL swap (KEY-06), Enter's synthetic click on the
//   highlighted item, prevented and stopped, the keydown recorded (KEY-04, API-60, FRM-07), the closed Escape's `clear`
//   (KEY-05, EVT-09; fallback "stop when there is something to clear and the root is not inline"), Backspace into an empty
//   input toward the chips (KEY-08), the start dismiss button's press, and the `value` writer: every change this handle
//   reports is numbered, C# acknowledges with each committed value the last report it had processed, and a committed value
//   is written only once that acknowledgement is current and it differs from the live text, so a commit C# made before it
//   saw newer typing never overwrites it and a controlled value the consumer transformed or kept is re-asserted (the
//   Combobox audit's F4, the Autocomplete audit's F1, 2026-12-01; NumberField's rule, ADR 04 Amendments 2026-11-03 (7)).
//   A committed value is not written during a composition (ComboboxInput.tsx:178, `composingValue ?? inputValue`).
// - The popup's handle: the focus redirect to the input (ComboboxPopup.tsx:90-98) and the end dismiss button's press.
// - The list's handle: the items' pointerdown and mousedown defaults and the drag-select release (PTR-03..05).
// - The trigger's handle: the press's focus move and its one-shot mouseup (`cancel-open`, PTR-02, 03), and the keys typed
//   while the open it asked for is on its way, kept for the input inside the popup (the Combobox audit's F6). The input
//   group's and the chips' handles: the input press (PTR-08, handleInputPress.ts); the chips' also the chip keys
//   (KEY-07..10). The clear's: the press default; the chip removes': the press default and the `remove` point.
// Transcribed from Base UI v1.9.0: combobox/input/ComboboxInput.tsx:212-430, combobox/root/AriaCombobox.tsx:681-707,
// combobox/popup/ComboboxPopup.tsx:85-99, combobox/item/ComboboxItem.tsx:146-185, combobox/utils/parts.ts:46-58.
import { dropListKeys, expectListOpen, hearListMatch, highlightListEdge, holdListKey, isListKeyHeld, keepHeldKeys, listHighlightActs, listHoldsKeys, listShownHighlight, setCloseBehindOwnKeys, setPointerBehindOwnKeys } from './composite';
import { activeElement, closest, contains, forPerson, getTarget, isElement, isHTMLElement, isInConnectionDialog, isKeyless, isMouseWithinBounds, isScrollableY, ownerWindow, platform as runtimePlatform } from './dom';
import { hasEarlyInput, takeEarlyInput, takeEarlyTexts } from './early-press';
import { eventInfo } from './event-info';
import { dropAwaitedFocusOut, dropReferenceFocusOut, noteReferenceFocusOut, returnReferenceFocus } from './focus-manager';
import { addPressOwner, PRESSED_CONTROLS, spokenText } from './held-press';
import { holdSubmits } from './held-submit';
import {
  awaitsCloseAt,
  behindEscapeKindOf,
  holdBehindEscape,
  holdKeysBehindChoice,
  insertText,
  type InteractionSession,
  isBeforeList,
  isCloseAroundInFlight,
  isClosingAt,
  isExitingAt,
  isInteractiveElement,
  isOpenAt,
  isOpenForEscapeAt,
  keepBehindEscape,
  keptKeyOf,
  keptKindOf,
  type KeptKey,
  PASSING_KEYS,
  type PressGate,
  runKeyDefault,
  runKeptKeys,
  runKeptKeysAtFocus,
  sessionAround,
  sessionAt,
  setOwnKeyHold,
  setPressGate,
  watchPressRequest,
} from './interactions';
import type { Platform } from './platform';
import { getFiniteAnimations, holdExit } from './transitions';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  resolveReference,
  type DecisionPolicy,
  type Delivery,
  type DotNetTwin,
  type TwinCaptures,
  type TwinChannel,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  keyedAttach,
} from './twin';

// ---------------------------------------------------------------------------------------------------------------
// Constants and types
// ---------------------------------------------------------------------------------------------------------------

/** The decision point asked before the closed Escape clears. */
export const CLEAR_POINT = 'clear';

/** The decision point asked before a chip's removal. */
export const REMOVE_POINT = 'remove';

/** The decision point the input asks before its own keys while C# holds the consumer's `onKeyDown` (ADR 04 Amendments 2026-11-10). */
export const NAVIGATE_POINT = 'navigate';

/** The decision point the chips and the input group ask before a press while C# holds the consumer's `onMouseDown`. */
export const PRESS_POINT = 'press';

/** The part literals; mirror `ComboboxTwin`'s constants. */
export const INPUT_PART = 'input';
export const TRIGGER_PART = 'trigger';
export const CLEAR_PART = 'clear';
export const INPUT_GROUP_PART = 'input-group';
export const CHIPS_PART = 'chips';
export const CHIP_REMOVE_PART = 'chip-remove';
export const LIST_PART = 'list';
export const POPUP_PART = 'popup';
export const CHIP_PART = 'chip';

/** The options of a `combobox` handle; mirrors `ComboboxOptions` in C#. */
export interface ComboboxOptions extends TwinOptions {
  part?: string;
  insidePopup?: boolean;
  inline?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  multiple?: boolean;
  hasValue?: boolean;
  virtualized?: boolean;
  chipsId?: string | null;
  listId?: string | null;
  popupId?: string | null;
  value?: string | null;
  valueRevision?: number;
  inputAck?: number;
  keyAck?: number;
  selection?: string | null;
  autoHighlight?: 'input-change' | 'always' | null;
  emptied?: 'close' | null;
  /** For the input: what an Escape does on the open list while nothing matches the text (`passes` on to the popup around the input). */
  unmatched?: 'passes' | null;
  completion?: 'label' | null;
  highlighted?: number | null;
  open?: boolean;
  mounted?: boolean;
  rtl?: boolean;
  inputId?: string | null;
  touchOpened?: boolean;
  chipIds?: readonly string[] | null;
  dismissId?: string | null;
  submitRevision?: number | null;
  submitFormElement?: number | null;
  decidesKeyDown?: boolean;
  decidesPress?: boolean;
  focusOnAttach?: boolean;
}

/** The payload of a classified change of the input text; mirrors `ComboboxInputChange`. */
export interface ComboboxInputChange {
  text: string;
  typed: boolean;
  composing: boolean;
  /** The report's number; a composing report carries the last committed report's. */
  seq: number;
  /** Whether the report is a composition's end, which only writes the text (ComboboxInput.tsx:230-238). */
  compositionEnd?: boolean;
  /** For a text sent again: whether the person pressed something or cleared with Escape since it was typed. */
  acted?: boolean;
  /** For a text sent again: whether the person has left the input or pressed Escape since. */
  closed?: boolean;
  event: unknown;
}

const handleKey = Symbol('iodine.combobox.handle');

// The chips container's handle keeps its chips' ids, in order, on its element, where the input's handle reads them.
const chipIdsKey = Symbol('iodine.combobox.chipIds');
// On the input: ends the wait of the keys that have not run (`dropWaiting`), for the click on its Clear.
const waitEndKey = Symbol('iodine.combobox.waitEnd');

/** On the input: holds the press on another part that opens the popup behind the keys that wait, or tells that it need not wait. */
const pressGateKey = Symbol('iodine.combobox.pressGate');

/** Where an input keeps what another part calls when C# has yet to change the value for a key or a press on that part. */
const valueChangeKey = Symbol('iodine.combobox.valueChange');

/** Where an input keeps what holds the removal of a chip behind the keys that wait there. */
const removalGateKey = Symbol('iodine.combobox.removalGate');

/** Where an input keeps what tells whether keys wait there, or C# has still to change the value for one. */
const behindKey = Symbol('iodine.combobox.behind');

/** Marks the Trigger and a chip's remove button, whose presses wait for the input's keys in ways of their own. */
const ownWaitKey = Symbol('iodine.combobox.ownWait');

// The chips whose removal the handle reported.
const chipRemovalsKey = Symbol('iodine.combobox.chipRemovals');

/** A removal on its way: the report's delivery, and what the chip said then. */
interface ChipRemoval {
  readonly delivery: Delivery;
  readonly says: string | null;
}

/** The chip a removal by a key leaves the focus to: what it says, its place and the number of chips once they are gone, and its element. */
interface ChipHeir {
  says: string | null;
  readonly place: number;
  readonly left: number;
  focused: HTMLElement;
}

/** The handle of an input, which C# asks about the press of a click it has. */
export interface ComboboxInputTwinHandle extends TwinHandle {
  /**
   * Whether the item the click of a press went to is there and says what it said then; with C#'s renders until the question.
   * @param number The number of the press.
   * @returns `'yes'`, or `null`.
   */
  showsClicked(number: number): string | null;
}

interface ComboboxElement extends HTMLElement {
  [handleKey]?: TwinHandle;
  [chipIdsKey]?: readonly string[];
  [waitEndKey]?: () => void;
  [valueChangeKey]?: (change: 'reported' | 'click') => void;
  [pressGateKey]?: PressGate;
  [removalGateKey]?: (event: Event, note: (number: number) => void) => boolean;
  [behindKey]?: () => boolean;
  [ownWaitKey]?: boolean;
  [chipRemovalsKey]?: Map<string, ChipRemoval>;
}

// What waits at the input: a key, or a pasted text or a press on the input, the Trigger or a chip's remove button, which no key names.
// `removes` tells C# of that chip's removal; `points` marks the highlight the mouse moves; `kept` is an Enter's number (`keepEnter`).
interface WaitingKey extends KeptKey {
  readonly pasted?: string;
  readonly press?: () => void;
  readonly removes?: () => void;
  readonly points?: boolean;
  readonly kept?: number;
}


/** How far, in pixels, a click can be from the start of its press and still be on the same point, where the control has moved or a finger pressed it. */
const SAME_POINT = 10;

/** The control a press began on. */
interface PressedControl {
  readonly control: HTMLElement;
  readonly says: string;
  /** Says what a control stands for now. */
  saysOf(control: Element): string;
  /** Finds such a control under an event's target. */
  at(target: Element | null): HTMLElement | null;
  /** Gets the controls of its kind that are there now. */
  likes(): HTMLElement[];
  /**
   * Tells C# of the click the press ends with, ahead of it; absent where only the texts can tell whether the control still shows the same.
   * @param clicked The control the click is on.
   * @param again Whether the page clicks it, and not the browser.
   * @param changed Whether the pressed control's text is another one than at the press.
   */
  ends?(clicked: HTMLElement, again: boolean, changed: boolean): void;
}

// The presses on items C# has been told of, over all the inputs of the page: C# keeps the last one, also from the input before this one.
let itemPresses = 0;

/**
 * Gets the target of an event every input of the page hears.
 * @param event The event.
 * @returns The target.
 */
function targetOnPage(event: Event): Element | null {
  const target = event.target as Element | null;
  // `getTarget` has the browser list all the elements around the target, and the document sees another target only in front of a shadow root.
  return target?.shadowRoot ? (getTarget(event) as Element | null) : target;
}

// The reset button under a click, looked for once for all the inputs of the page.
const resets = new WeakMap<Event, HTMLButtonElement | HTMLInputElement | null>();

function resetAt(click: Event, target: Element | null): HTMLButtonElement | HTMLInputElement | null {
  let reset = resets.get(click);
  if (reset === undefined) {
    reset = closest(target, 'button[type="reset"], input[type="reset"]') as HTMLButtonElement | HTMLInputElement | null;
    resets.set(click, reset);
  }
  return reset;
}

/**
 * Ends a press on the control it began on, or on none, where another one is under the point by the mouse events that follow. The window
 * listens, since a render can replace the input too.
 * @param win The control's window.
 * @param press The press's `pointerdown`.
 * @param on The control.
 */
function endOnControl(win: Window, press: PointerEvent, on: PressedControl): void {
  const { id, textContent } = on.control;
  // Another one that says the same could not be told from the pressed one's new place.
  const isAlone = on.ends === undefined || !on.likes().some((other) => other !== on.control && other.textContent === textContent);
  const from = press.pointerType === 'mouse' ? on.control.getBoundingClientRect() : null;
  // Whether a mouse has slid off the control, which is where it was: no render put another one under it. A finger is never quite still.
  const hasSlidOff = ({ clientX: x, clientY: y }: MouseEvent): boolean => {
    const now = on.control.getBoundingClientRect();
    const stays = from !== null && (['left', 'top', 'right', 'bottom'] as const).every((side) => now[side] === from[side]);
    return stays && (x < now.left || x >= now.right || y < now.top || y >= now.bottom);
  };
  const onMouse = (event: MouseEvent): void => {
    // A click no pointer made is another one.
    if (event.detail === 0) {
      return;
    }
    if (event.type === 'click') {
      stop();
    }
    const stays = on.control.isConnected && (on.ends === undefined || on.control.id === id);
    const says = stays && on.saysOf(on.control) === on.says;
    let same = says ? [on.control] : on.likes().filter((other) => on.saysOf(other) === on.says);
    // The element shows a hint now, or another item, and no other one shows what it did: C# knows which.
    const stands = says || (stays && on.ends !== undefined && !(isAlone && same.length === 1));
    if (stands) {
      same = [on.control];
    }
    const under = on.at(getTarget(event) as Element | null);
    // A mouse that leaves a control before its release takes the press back.
    if ((stands && (under === on.control || hasSlidOff(event))) || Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) >= SAME_POINT) {
      if (event.type === 'click' && under !== null) {
        on.ends?.(under, false, on.saysOf(on.control) !== on.says);
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && same.length === 1) {
      on.ends?.(same[0]!, true, stands && !says);
      same[0]!.dispatchEvent(forPerson(new (win as Window & typeof globalThis).MouseEvent('click', { bubbles: true, cancelable: true, composed: true })));
    }
  };
  const types = ['mousedown', 'mouseup', 'click'] as const;
  const stop = (): void => {
    types.forEach((type) => win.removeEventListener(type, onMouse, true));
    win.removeEventListener('pointerdown', stop, true);
  };
  types.forEach((type) => win.addEventListener(type, onMouse, true));
  win.addEventListener('pointerdown', stop, true);
}

// What a shortcut does to the text: the caret's move by a unit of it, which with Shift extends the selection, or the unit's removal.
interface TextAct {
  readonly unit: 'character' | 'word' | 'line';
  readonly back: boolean;
  readonly deletes: boolean;
}

// macOS's Control shortcuts in every text field.
const MAC_CONTROL_ACTS: Readonly<Record<string, TextAct>> = {
  a: { unit: 'line', back: true, deletes: false },
  b: { unit: 'character', back: true, deletes: false },
  d: { unit: 'character', back: false, deletes: true },
  e: { unit: 'line', back: false, deletes: false },
  f: { unit: 'character', back: false, deletes: false },
  h: { unit: 'character', back: true, deletes: true },
  k: { unit: 'line', back: false, deletes: true },
};

// The events in which the browser moves the focus for the person: a Tab's keydown, a press, and the click on a label.
const MOVES = ['keydown', 'mousedown', 'click'] as const;

// What ends a press on an item. A menu of the system's, as Ctrl+click opens on a Mac, keeps the release for itself.
const PRESS_ENDS = ['pointerup', 'pointercancel', 'contextmenu'] as const;

const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta']);

const NO_KEY: KeptKey = { key: '', code: '', location: 0, repeat: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };

// The chips in the order the page shows. On Server C#'s ids are ahead of the page's chips or behind them.
function shownChipsOf(chips: ComboboxElement | null): readonly HTMLElement[] {
  return (chips?.[chipIdsKey] ?? [])
    .flatMap((id) => chips?.ownerDocument.getElementById(id) ?? [])
    .sort((left, right) => (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

// The ids of the chips that can take the focus: one whose removal C# has not taken yet is still there. Without a `@key` its element can
// show the next value by then (ADR 04 Amendments 2026-12-25, "chips without a key").
function chipIdsOf(chips: ComboboxElement | null): readonly string[] {
  return shownChipsOf(chips)
    .filter((chip) => {
      const removal = chips?.[chipRemovalsKey]?.get(chip.id);
      return removal === undefined || removal.delivery.received || removal.says !== chip.textContent;
    })
    .map((chip) => chip.id);
}

// The place of the chip an element is in, by which C# finds the value the page shows there; none while the page shows a chip that C# has
// not told it of, which can stand before it. Such a chip is known by the attributes each one has; the buttons among them share those.
function chipPlaceOf(element: Element): { place: number } | null {
  let chips: ComboboxElement | null = element.parentElement;
  while (chips !== null && chips[chipIdsKey] === undefined) {
    chips = chips.parentElement;
  }
  const shown = shownChipsOf(chips);
  const place = shown.findIndex((chip) => chip.contains(element));
  const known = new Set<Element>(shown);
  // What is inside a chip can look like one too.
  const isKnown = (other: Element): boolean => known.has(other) || shown.some((chip) => chip.contains(other));
  return chips === null || place === -1 || ![...chips.querySelectorAll('[id][tabindex="-1"]:not(button, input, textarea, [role="button"])')].every(isKnown) ? null : { place };
}

// combobox/utils/parts.ts:28-32: the key toward the previous chip, then the key toward the next one.
function chipNavigationKeys(rtl: boolean): readonly [string, string] {
  return rtl ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
}

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for the L3 titles)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Classifies an `input` event: typed when it carries an `inputType` other than `insertReplacementText`, or arrives during a
 * composition; otherwise autofill-like, which opens nothing (ComboboxInput.tsx:239-247).
 * @param event The `input` event.
 * @param composing Whether a composition is in progress.
 * @returns `true` for typed input.
 */
export function isTypedInput(event: Event, composing: boolean): boolean {
  if (composing || event.type === 'compositionend') {
    return true;
  }
  const inputType = (event as InputEvent).inputType;
  return inputType != null && inputType !== '' && inputType !== 'insertReplacementText';
}

/**
 * Where Home and End put the caret: Gecko swaps them in a right-to-left input (ComboboxInput.tsx:333-348).
 * @param key `Home` or `End`.
 * @param length The input text's length.
 * @param rtl Whether the input reads right to left.
 * @param gecko Whether the engine is Gecko.
 * @returns The caret offset.
 */
export function caretFor(key: 'Home' | 'End', length: number, rtl: boolean, gecko: boolean): number {
  if (key === 'Home') {
    return gecko && rtl ? length : 0;
  }
  return gecko && rtl ? 0 : length;
}

/**
 * The value writer's decision for a committed value: `null` while C# has not processed the newest report (its value is
 * stale against that typing, and the answer to that report follows), else the value to write when it differs from the live
 * text.
 * @param latest The number of the newest change the handle reported.
 * @param ack The number of the last report C# had processed when it committed the value.
 * @param committed The committed value from `update`.
 * @param live The input's live text.
 * @returns The text to write, or `null` for none.
 */
export function resolveCommittedValue(latest: number, ack: number, committed: string, live: string): string | null {
  if (ack < latest) {
    return null;
  }
  return committed === live ? null : committed;
}

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// Base UI's `baseUIHandlerPrevented` (handleInputPress.ts:14-16; mergeProps' preventBaseUIHandler()): the keydowns and
// mousedowns a chip's consumer handler vetoed in its own handle, which the Chips' key handling and press then skip.
const baseHandlerPrevented = new WeakSet<Event>();

// The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a part given another element by `Render` keeps its C#
// half and gets a new handle here. Numbered from one again, the new handle's texts passed for ones C# had acknowledged
// (`inputAck`) before it had seen them, and its Enters for ones C# had run (`keyAck`), so the keys behind them did not wait.
// Every input of the page numbers its texts and its Enters from a line of each, as the composite numbers its acts
// (`actSequence`), so a handle numbers after the one it replaces.
let inputSeqs = 0;
let enterNumbers = 0;

/** Restarts the page's lines of text and Enter numbers. For tests. */
export function resetInputSeqsForTest(): void {
  inputSeqs = 0;
  enterNumbers = 0;
}

function isStopVerdict(verdict: DecisionPolicy): boolean {
  return verdict === 'stop' || verdict === 'prevent-and-stop';
}

// ---------------------------------------------------------------------------------------------------------------
// The input's handle
// ---------------------------------------------------------------------------------------------------------------

function attachInput(element: HTMLInputElement, initial: ComboboxOptions, channel: TwinChannel, platform: Platform, initialReferences?: TwinReferences | null): ComboboxInputTwinHandle {
  let options = initial;
  let composing = false;
  let compositionText: string | null = null;
  // The text React's value tracker would hold during a composition: the one it began with, then each `input`'s.
  let trackedText = '';
  // ADR 04 Amendments 2026-12-24, "a text no key types waits for the keys before it": the text and the selection a composition behind keys
  // that wait began on, which its end gives back, and what writes the letters among those keys. `null` for any other composition.
  let composesBehind: { readonly text: string; readonly from: number; readonly to: number; write: (() => void) | null } | null = null;
  let lastRevision = initial.valueRevision ?? 0;
  let lastSubmit = initial.submitRevision ?? 0;
  let seq = 0;
  // The Autocomplete audit's F3 (2026-12-01): a typed, non-blank report asks C# for the open (ComboboxInput.tsx:248-258,
  // maybeOpenOnInput); until an update shows the popup mounted, an Escape is the open popup's in Base UI.
  let openPending = false;
  // The last text, when it was typed in the popup around the input after that popup had closed (`holdExit`).
  let exitTextSeq = 0;
  // The last Enter, when the popup around the input has faded out behind it.
  let fadedBehind: KeyboardEvent | null = null;
  // The report whose open is in flight (the independent review, 2026-12-01): an update that acknowledges it while the popup is
  // closed is C#'s answer without the open (C# sends the typed change's text once it has decided the open).
  let openingSeq = 0;
  // An Escape closed the open in flight: C# may still show the popup before it hears of it, and no Enter is that popup's.
  let escaped = false;
  const doc = element.ownerDocument;

  // The F6 follow-up (ADR 04 Amendments 2026-12-02; `menu-filter`'s acknowledged-edit rule of 2026-12-01): Base UI filters in
  // the change's handler, so an arrow typed after a query moves through that query's items and Enter selects the item the
  // arrows reached. Here the query's items render a round trip later on Server. An arrow still acts at once on the items
  // shown (issue 271: a user's key never waits for the circuit) and is kept with the number of the last report before it;
  // once C# acknowledges that report (`inputAck`, sent after the query's renders), the arrows' highlight stands only if the
  // items they moved over are still the list's and their highlight is there; otherwise the highlight is cleared, as the typed
  // change cleared it in Base UI (ComboboxInput.tsx:311-316), and the arrows run again in order over the query's items. An
  // Enter typed before the acknowledgement waits for it, prevented so the form does not submit ahead of the selection, and
  // runs after the arrows. Where the query was lost with the connection, both are dropped (`forgetText`).
  // An arrow the list itself holds, because its open is on its way or its handle has not attached, is kept here only once
  // the list has run it (the review of the fixes, 2026-12-16): kept from its press, it ran twice.
  let navigationKeys: { readonly key: KeptKey; readonly seq: number; readonly cleared: boolean; readonly pointed: boolean }[] = [];
  // Whether the pointer has moved to an item since the last text or the last kept arrow.
  let pointedSince = false;
  // Whether the last typed text found a highlight, which it clears (ComboboxInput.tsx:311-315). The page shows it until C# has answered.
  let clearsHighlight = false;
  // The list's items, by id, when the first kept arrow moved over them.
  let navigatedItems: string | null = null;
  // `pending`: the typed open was on its way; C# may answer without it, and the Enter is then the closed input's.
  let heldEnters: { readonly event: KeyboardEvent; readonly submits: boolean; readonly seq: number; readonly pending: boolean; readonly pointed: string | null }[] = [];
  // Ends the watch over the last text's report, which C# answers with `inputAck`; and the number of the last one it never will.
  let stopTextWatch: (() => void) | null = null;
  let forgottenSeq = 0;
  // Whether the person pressed something, or cleared with Escape, since the last text.
  let actedSinceText = false;
  const answeredSeq = (): number => Math.max(options.inputAck ?? 0, forgottenSeq);
  // The arrows run again here, which end at the input: its consumer's handlers and Blazor's had the originals.
  const replayedKeys = new WeakSet<Event>();

  // The keys that wait (ADR 04 Amendments 2026-12-23, "the keys that wait at a Combobox's input run one by one"). Base UI runs
  // each key in a commit of its own, and the next key meets the text, the list and the highlight that key left. On Server C#
  // answers an Enter, an Escape, a text or an arrow's open a round trip or more later, so a key that would meet what is still
  // to come waits here, before any listener of the page hears it. Every key behind a waiting one waits too, whatever it is:
  // the first runs once all that came before is on the page (`settled`), and each of the others once the one before it is.
  // Run back to back, as until then, they chose another item, submitted another text or edited the text of before. Where no
  // key waits, a letter behind letters and an arrow over a list that shows still act at once (issue 271).
  let waitingKeys: WaitingKey[] = [];
  // Ends the bound of that wait, which runs from the first key that waits and again from each numbered report; `null` while
  // nothing is awaited.
  let stopWaitBound: (() => void) | null = null;
  // The last Enter, until the next text, and its number (`numberReport`); 0 before C# has heard of one.
  let lastEnter: KeyboardEvent | null = null;
  let enterNumber = 0;
  // The number of the last report C# acknowledges by number (`keyAck`, sent after the renders the report caused): an Enter, an
  // Escape on the closed input, a chip's removal or the question of `askWhetherDone`; and the last one whose answer is no
  // longer waited for.
  let sentNumber = 0;
  // The last number of a key or a press, not of a mere question (`askWhetherDone`).
  let actNumber = 0;
  let forgottenNumber = 0;
  // Whether a key has acted on the input since that report, so its acknowledgement says nothing of what that key did.
  let actedSince = false;
  // The value the form posts is C#'s (ADR 04 Amendments 2026-12-24, "a submission waits for the value a Combobox posts"): the number
  // of the last report that changes it, and the last text that emptied the input, which clears a single selection.
  let valueNumber = 0;
  let clearedSeq = 0;
  // Set while an Enter clicks its item, which it reports itself.
  let choosing = false;
  // The root's hidden input, sent where the input's own form can be another one.
  let hidden = resolveReference<HTMLInputElement>(initialReferences, initial.submitFormElement);
  // Whether an Escape went to the open popup, whose close and text C# has still to bring.
  let escapeCloses = false;
  // Whether an arrow asked for the open of the closed popup, until the keys behind it have run.
  let arrowOpens = false;
  // The highlight the input does not name yet, for which C# has been asked once: an item without an `id` is never named.
  let askedHighlight: number | null = null;
  // Set while the keys that waited run.
  let running = false;
  // Set while a text whose wait has ended is written: it is not held again.
  let writing = false;
  // Set once the person is back at the input, until they leave again or that close is done: what waits here came behind the close for the press
  // or the focus that left. `enter`: but for an Enter from before, which closes the popup itself, so that close has nothing left to do.
  let cameBack: 'enter' | 'free' | null = null;
  // The element outside the input that the last press was on, until the focus moves.
  let pressedOutside: Element | null = null;
  // The focus-out that left while an Enter waited here. The keys up to that Enter still run, as in Base UI they ran before it.
  let left: FocusEvent | null = null;
  // Set in the event of a Tab or a press, in which the browser moves the focus for the person (`onPersonMoves`).
  let personMoves = false;
  // The person's last act, where it was one that can move the focus. A dialog that takes the focus by itself, as the one that tells of a
  // lost connection, ends nothing when it gives it back.
  let lastMove: 'tab' | 'press' | null = null;
  // Whether a Tab brought the focus here and nothing has acted on the text since, so all of it is selected.
  let tabbedIn = false;
  // The popup's close for that focus-out, or for the press outside before it, which comes behind them (`closeBehindEnter`).
  let closeBehind: (() => void) | null = null;
  // Whether the last text was typed (autofill and a spelling correction highlight nothing), and the user's highlights before it.
  let lastTyped = false;
  // The text of the last report: the person's, which an Autocomplete's unmount gives back in place of its completion.
  let reportedText = initial.value ?? element.value;
  // Whether Escape was pressed after the last text: the open that text asked for is not what an Enter waits for then.
  let escapedSinceText = false;
  // Whether the page showed the popup open by the last update that said so: an `aria-expanded` of `false` is a close from there.
  let shownExpanded = false;
  let actsAtText = 0;
  // Whether the session has opened the popup that is mounted.
  let shownOpen = false;
  // Whether the popup's list was shown as the last text was typed; one that closes is shown again by the open the text asks for.
  let listAtText = false;
  // The number of the last text that emptied the input and kept the list's highlight where it was (issue 541), or 0.
  let placeKeptAt = 0;
  // The review of issues 541, 544 and 545 (2026-12-21; settled by that fix, not by the owner, who may overturn it): in Base UI
  // a text's own commit decides what the next key meets. An Autocomplete's typed letter is completed there under autoHighlight
  // (AriaCombobox.tsx:1104-1113, AutocompleteRoot.tsx:90-105), so a Backspace shortens the completion; a text that empties
  // the input closes the popup there (ComboboxInput.tsx:296-306), so an arrow opens it again and Enter chooses what it
  // highlights. On Server both come a round trip or two later, and the keys typed between them met the letter alone, or the
  // list the text had closed, where Enter submitted the form. Those keys wait behind the text until C#'s acknowledgement brings
  // the completion (the store's CompletionPending), or until the page shows the close, and the unmount that follows it within a
  // frame in Base UI where no exit animation runs: the numbers of the last text that completes and of the last that closes, or 0.
  let completingSeq = 0;
  let closingSeq = 0;
  // The number of the last text that emptied the input under an open popup, or 0. Only C# knows where the highlight is then (the
  // place the list kept, or a selected item the emptied text shows again), and an arrow run before its answer ran twice (`l`,
  // Backspace, ArrowUp, Enter chose the last item; 2026-12-23): such an arrow waits for it.
  let emptiedSeq = 0;
  // The review of the issue 541, 544 and 545 fixes (2026-12-21; settled by that fix, not by the owner, who may overturn it): in
  // Base UI an arrow writes its item's label into the input of a root whose highlight fills it (AutocompleteRoot.tsx:90-105) in
  // the arrow's own commit, and the open an arrow on a closed popup asks for highlights its first item there too, so the keys
  // after the arrow edit that label. On Server the label comes once C# has heard of the highlight, a round trip or more after
  // the arrow, and after the open: the keys typed meanwhile edited the text before it, and Enter chose another item. On Server
  // the keys typed behind such an arrow wait until the list shows the open and C# has answered the highlight it shows
  // (`highlighted`, sent with the text). ADR 04 Amendments 2026-12-25, "an arrow's label before the page's first list": on
  // WebAssembly the label is there with the arrow, but for one whose list has still to attach, which the scripts of a page's first
  // popup can hold back. Whether an arrow's label is awaited:
  let fillAwaited = false;
  // Whether keys can wait here at all; elsewhere what a waiting key asks of the page is left out (`startQueue`).
  let queues = false;

  // `again`: the last text, whose report the connection took, with what the person did since (`resend`).
  const report = (text: string, typed: boolean, isComposing: boolean, event: Event, compositionEnd = false, again: Pick<ComboboxInputChange, 'acted' | 'closed'> | null = null): void => {
    if (!isComposing) {
      seq = again ? seq : ++inputSeqs;
      reportedText = text;
      // Issue 541: a text emptied while the open an earlier one asked for is on its way does not take that open back. In Base
      // UI the popup is open by then, and only a root that does not open on an input press closes it (ComboboxInput.tsx:
      // 296-306), whose keys then meet the closed input as before.
      const stays = text !== '' || options.insidePopup === true || options.emptied !== 'close';
      const closes = typed && !stays && !options.inline && !escaped && (options.open === true || openPending || isOpenAt(element));
      const keepsOpen = typed && openPending && !options.open && !escaped && !options.inline && stays;
      const pendingBefore = openPending;
      // Under autoHighlight the open list keeps its highlight for an emptied text (AriaCombobox.tsx:1123-1189).
      const keepsPlace = typed && text.trim() === '' && options.open === true && !escaped && stays && options.autoHighlight != null;
      openPending = (typed && text.trim() !== '' && !options.readOnly && !options.disabled && !again?.closed) || keepsOpen;
      placeKeptAt = keepsPlace || (keepsOpen && text.trim() === '' && options.autoHighlight != null) ? seq : 0;
      openingSeq = seq;
      // The page shows the close a moment before this handle's update says so.
      const exits = options.insidePopup === true && closest(element, '[data-open],[data-closed]')?.hasAttribute('data-closed') === true;
      exitTextSeq = exits ? seq : 0;
      completingSeq = typed && !channel.synchronous && options.completion === 'label' && !options.readOnly && text.trim() !== '' ? seq : 0;
      closingSeq = closes && !channel.synchronous ? seq : 0;
      emptiedSeq = typed && text.trim() === '' && !options.inline && !channel.synchronous && (options.open === true || pendingBefore || isOpenAt(element)) ? seq : 0;
      if (text === '' && options.selection !== 'none' && options.multiple !== true && options.insidePopup !== true) {
        clearedSeq = seq;
      }
      escaped = false;
      // A text no key typed (a shortcut's edit, an undo, an input method's) is there already, so the keys that wait have nothing to
      // act on: an Enter among them, here or in the list, would submit this text or choose from its list.
      if (!running) {
        dropKeys();
        dropEnter();
      }
      lastEnter = null;
      lastTyped = typed;
      escapedSinceText &&= again !== null;
      actedSinceText &&= again !== null;
      actsAtText = listHighlightActs(element);
      pointedSince = false;
      clearsHighlight = typed && element.getAttribute('aria-activedescendant') !== null;
      listAtText = isListRendered() && isOpenAt(element);
      if (!channel.synchronous) {
        // The keys held for that open stay for an emptied text under autoHighlight, whose highlight stays where they move it
        // (AriaCombobox.tsx:1123-1189); a text with a query highlights its first item again, and without autoHighlight every
        // typed change clears the highlight (ComboboxInput.tsx:311-316).
        expectListOpen(element, keepsPlace ? 'kept' : openPending && (!options.open || exits || isClosingAt(element)), options.autoHighlight != null, keepsOpen && text.trim() === '' && options.autoHighlight != null);
      }
    }
    const payload: ComboboxInputChange = { text, typed, composing: isComposing, seq, event: eventInfo(event), ...again };
    if (compositionEnd) {
      payload.compositionEnd = true;
    }
    const delivery = channel.report('OnInputChange', payload, again !== null);
    if (!isComposing) {
      stopTextWatch?.();
      stopTextWatch = channel.whenUnanswered(delivery, () => {
        forgetText();
        // Issue 550, settled by the owner on 2026-12-23 (ADR 21 Amendments): the text is sent again, as an Input's, with its number,
        // and C# makes it once. Not where a newer one was written just now or a composition's end will send it, nor where C# took it.
        // The popup it opened in Base UI was closed by the focus that left the input, or by Escape.
        if (!delivery.received && forgottenSeq === seq && !composing) {
          const closed = escapedSinceText || (activeElement(doc) !== element && !options.open);
          forgottenSeq = 0;
          report(text, typed, false, event, compositionEnd, { ...(actedSinceText && { acted: true }), ...(closed && { closed: true }) });
        }
      });
    }
  };

  // The last text was lost with the connection, so no list of its items comes for the keys typed behind it. They are dropped, those
  // behind its Enter too, as a choice or a submission seconds later would meet a page nobody sees; the next ones act on what
  // the page shows. Only the text typed behind that Enter is still written, with the caret's moves: it is the person's.
  const forgetText = (): void => {
    stopTextWatch = null;
    forgottenSeq = seq;
    openPending = false;
    heldEnters = [];
    const escaped = escapeCloses;
    forgetAwaited();
    expectListOpen(element, false);
    const keys = waitingKeys;
    dropKeys();
    // An Escape among them closed the list the text opened in Base UI.
    escapedSinceText ||= keys.some(({ key }) => key === 'Escape');
    writeKeys(keys, escaped);
    leaveBehindKeys();
  };

  // AriaCombobox.tsx:681-707: a typed change resets the list's scroll before paint, unless the list is virtualized.
  const resetListScroll = (): void => {
    if (options.virtualized || !options.listId) {
      return;
    }
    const list = doc.getElementById(options.listId);
    if (!list) {
      return;
    }
    const popup = options.popupId ? doc.getElementById(options.popupId) : null;
    let ancestor: Element | null = list.firstElementChild ?? list;
    while (ancestor && isHTMLElement(ancestor)) {
      if (popup ? !contains(popup, ancestor) : ancestor.getAttribute('role') === 'dialog') {
        break;
      }
      if (isScrollableY(ancestor)) {
        ancestor.scrollTop = 0;
        break;
      }
      ancestor = ancestor.parentElement;
    }
  };

  // Writes the text C# has sent.
  const writeValue = (): void => {
    const revision = options.valueRevision ?? 0;
    if (revision === lastRevision || options.value == null) {
      return;
    }
    lastRevision = revision;
    // During a composition the input keeps the composing text; its end reports the text, which supersedes this value.
    const next = composing ? null : resolveCommittedValue(seq, answeredSeq(), options.value, element.value);
    if (next === null) {
      return;
    }
    // The browser selects the whole text for a Tab, and in Base UI that text was here by then: the next key replaces it.
    const selects = tabbedIn && element.selectionStart === 0 && element.selectionEnd === element.value.length;
    element.value = next;
    if (selects) {
      element.select();
    }
    // React's tracker follows the write, so the text the composition ended on can be typed or pasted anew.
    compositionText = null;
  };

  const onCompositionStart = (): void => {
    // CMB-KEY-14: Android's keyboards report every word as composing, so composition is not tracked there.
    if (platform.os.android) {
      return;
    }
    if (holdsPress()) {
      const from = element.selectionStart ?? element.value.length;
      composesBehind = { text: element.value, from, to: element.selectionEnd ?? from, write: null };
    } else {
      dropWaiting();
    }
    composing = true;
    trackedText = element.value;
  };

  const onCompositionEnd = (event: Event): void => {
    if (!composing) {
      return;
    }
    composing = false;
    if (composesBehind !== null) {
      const { text, from, to, write } = composesBehind;
      composesBehind = null;
      const { data } = event as CompositionEvent;
      if (element.value === text.slice(0, from) + data + text.slice(to)) {
        element.value = text;
        element.setSelectionRange(from, to);
        writeValue();
        write?.();
        if (data !== '') {
          wait({ ...NO_KEY, pasted: data });
        }
        compositionText = element.value;
        if (waitingKeys.length > 0) {
          boundWait();
        }
        runWaitingKeys();
        return;
      }
      // An input method can compose over a word that is there already, whose place in the text to come nobody knows.
      dropWaiting();
    }
    // React's onChange follows for an `input` whose text its tracker has not seen, and only onChange opens the popup. A text
    // committed with no `input` during the composition (Firefox sends it after the end) is therefore still to come.
    compositionText = element.value === trackedText ? trackedText : null;
    resetListScroll();
    // ComboboxInput.tsx:230-238: the composition's end only writes the text (the Combobox audit's F7, 2026-12-01).
    report(element.value, true, false, event, true);
  };

  const takeText = (text: string, event: Event): void => {
    // An `input` after compositionend (Firefox's, and at times Chromium's) that repeats the text of one before it is no change.
    if (!composing && compositionText !== null && text === compositionText) {
      compositionText = null;
      return;
    }
    compositionText = null;
    trackedText = text;
    if (composesBehind !== null) {
      return;
    }
    const typed = isTypedInput(event, composing);
    // AriaCombobox.tsx:676-707 resets inside the handler, before the highlight its commit scrolls to; on WebAssembly the report
    // runs C#, and a restored highlight's scroll, before it returns, so the reset goes first (CMB-PTR-13).
    if (typed && !composing) {
      resetListScroll();
    }
    report(text, typed, composing, event);
  };
  const onInput = (event: Event): void => {
    takeEarlyInput(element);
    takeText(element.value, event);
  };

  // The number of a report C# acknowledges; none on WebAssembly, which has run it once the report returns.
  const numberReport = (asks = false): number | undefined => {
    if (channel.synchronous) {
      return undefined;
    }
    sentNumber = ++enterNumbers;
    if (!asks) {
      actNumber = sentNumber;
    }
    actedSince = false;
    boundWait();
    return sentNumber;
  };
  const numberEnter = (): number | undefined => {
    const number = numberReport();
    enterNumber = number ?? 0;
    return number;
  };

  const answeredNumber = (): number => Math.max(options.keyAck ?? 0, forgottenNumber);

  // Whether the value the form posts has still to change for a key, a text or a press C# has not answered.
  const valueAwaited = (): boolean => answeredNumber() < valueNumber || answeredSeq() < clearedSeq;

  const postingForm = (): HTMLFormElement | null => hidden?.form ?? element.form;

  // In Base UI the choice before a submission has been made, so on Server the form's submission waits for it: for the keys that
  // wait here, for an Enter the list holds, and for C#'s answer. The submission of a key that runs now is that key's.
  const isBehind = (): boolean => !running && (heldEnters.length > 0 || waitingKeys.length > 0 || valueAwaited() || (lastEnter !== null && isListKeyHeld(element, lastEnter)));
  let submits: ReturnType<typeof holdSubmits> | null = null;

  // A press on an item or on Clear, or a chip's removal, changes the value as well: C# is asked to say when it has, and the keys behind
  // the press wait for that. A letter waits only for the text the press leaves, which C# answers first, with the number before.
  // A press C# hears of from Blazor comes first; Blazor listens on the document.
  let pressNumber = 0;
  const valueChanges = (change: 'reported' | 'click'): void => {
    if (channel.synchronous) {
      return;
    }
    const text = ++enterNumbers;
    const number = (valueNumber = actNumber = ++enterNumbers);
    const ask = (): void => {
      if (number > sentNumber) {
        sentNumber = number;
        pressNumber = number;
      }
      actedSince = false;
      channel.report('OnKeysWait', { event: null, number, text });
    };
    if (change === 'click') {
      ownerWindow(element).addEventListener('click', ask, { once: true });
    } else {
      ask();
    }
    boundWait();
  };
  (element as ComboboxElement)[valueChangeKey] = valueChanges;
  // An Enter that is kept, here or in the list, is as old as its keydown: C# hears of it at once, so where the application has changed the
  // value by the time that Enter chooses, C# knows which came first (ADR 04 Amendments 2026-12-24, "a kept Enter is as old as its keydown").
  const keptEnters = new WeakMap<Event, number>();
  let keptEnter = 0;
  const tellKeptEnter = (): number => {
    keptEnter += 1;
    channel.report('OnEnterKept', { event: null, number: keptEnter });
    return keptEnter;
  };
  const keepEnter = (event: KeyboardEvent): void => {
    if (!channel.synchronous && !keptEnters.has(event)) {
      keptEnters.set(event, tellKeptEnter());
    }
  };

  // Whether C# has acknowledged every numbered report.
  const answered = (): boolean => answeredNumber() >= sentNumber;
  const answeredFor = (typesText: boolean): boolean => answered() || (typesText && sentNumber === pressNumber && answeredNumber() >= pressNumber - 1);

  // Asks C# to acknowledge all the page has reported until now, the highlights and texts that have no number too.
  const askWhetherDone = (): void => {
    const number = numberReport(true);
    if (number !== undefined) {
      channel.report('OnKeysWait', { event: null, number });
    }
  };

  // The popup an Escape closed before it showed (`escaped`) is closing: its unmount has still to give the text back, so the keys
  // behind that Escape wait for it, as behind one that met the open popup. No popup, no wait: C# refused the open.
  const endEarlyEscape = (): void => {
    escapeCloses ||= escaped && !channel.synchronous && options.mounted === true;
    escaped = false;
  };

  // Whether the last Enter has still to run, here or in the list, or C# to answer it.
  const awaitsEnter = (): boolean =>
    lastEnter !== null && (heldEnters.some((held) => held.event === lastEnter) || isListKeyHeld(element, lastEnter) || answeredNumber() < enterNumber);

  // Forgets all that keys wait for: its answer is lost, or has not come by the bound.
  const forgetAwaited = (): void => {
    lastEnter = null;
    forgottenNumber = Math.max(sentNumber, valueNumber);
    completingSeq = 0;
    closingSeq = 0;
    emptiedSeq = 0;
    fillAwaited = false;
    escapeCloses = false;
    arrowOpens = false;
  };

  // Drops the keys that wait. The removal of a chip among them names its chip, which no key can change, so it goes out all the same.
  const dropKeys = (): void => {
    const keys = waitingKeys;
    waitingKeys = [];
    keys.forEach((key) => key.removes?.());
  };

  // A wait that has gone wrong ends here: run seconds late, on a list the person no longer expects, the waiting keys would choose
  // an item or submit the form (as the keys behind an Escape, the review of 2026-12-20). Only the text they type is written.
  const boundWait = (): void => {
    stopWaitBound?.();
    stopWaitBound = channel.whenAnswering(() => {
      stopWaitBound = null;
      if (composesBehind !== null && !awaitsEnter() && waitingKeys.length > 0 && meetsText(waitingKeys[0]!)) {
        // They wait for the person, who composes for as long as they like; the composition's end binds the wait again.
        return;
      }
      const escaped = escapeCloses;
      forgetAwaited();
      const keys = waitingKeys;
      dropKeys();
      writeKeys(keys, escaped);
      leaveBehindKeys();
    });
  };

  // Whether the keys typed behind the last text wait for its completion or for the close it asked for.
  const textAwaitsAnswer = (): boolean =>
    (completingSeq !== 0 && completingSeq === seq && answeredSeq() < seq)
    || (closingSeq !== 0 && closingSeq === seq && (answeredSeq() < seq || (options.open !== true && (isOpenAt(element) || options.mounted === true))));

  // Whether the last arrow's label is still to come: the open it asked for or the list's attach is on its way, or C# has not
  // answered the highlight the list shows. A list the page shows closed has no label to wait for.
  const arrowAwaitsFill = (): boolean => {
    if (!fillAwaited) {
      return false;
    }
    const shown = listShownHighlight(element);
    fillAwaited = options.highlighted != null && shown !== undefined && (shown === 'opening' || ((shown !== null || isOpenAt(element)) && (shown ?? -1) !== options.highlighted));
    return fillAwaited;
  };

  // Whether the popup is closing for something that came before now (ADR 04 Amendments 2026-12-24, "what comes behind a close of a
  // Combobox"): the close is on its way, or it has come and the unmount, which gives the text back, has not. In Base UI the popup
  // has gone by the next key or press, unless an exit animation runs. A text typed since opens it again, and an Escape clears the
  // value as soon as the page has lost the popup.
  const isClosing = (event: KeyboardEvent | null): boolean =>
    !channel.synchronous &&
    options.inline !== true &&
    options.insidePopup !== true &&
    (awaitsCloseAt(element) || (shownOpen && !openPending && (event?.key === 'Escape' ? isMounted() : options.open === true || options.mounted === true) && !isOpenAt(element) && !isExitingAt(element)));

  // Whether the list has still to open, to attach or to run the keys it holds itself.
  const isListBusy = (): boolean => listShownHighlight(element) === 'opening' || listHoldsKeys(element);

  // Whether this handle's update says of the popup what the page shows, for a key that waits; the update comes a round trip after
  // the relay and the render. A closed popup has unmounted too, as another key would act on the closing list's highlight (the
  // review of 2026-12-20). A letter meets the popup during its exit animation, as in Base UI, and opens it again, unless an Escape
  // closed it and the text it gives back is still to come: Base UI gives an Autocomplete and a root of several values theirs in
  // the Escape's own commit, which here comes with the unmount, and a single Combobox its label after the animation.
  const isPopupSettled = (key: WaitingKey): boolean => {
    if (options.inline || options.insidePopup) {
      return true;
    }
    if ((options.open === true) !== isOpenAt(element) || awaitsCloseAt(element)) {
      return false;
    }
    return options.open === true || options.mounted !== true || ((key.press !== undefined || (typesText(key) && !(escapeCloses && (options.selection === 'none' || options.multiple === true)))) && isExitingAt(element));
  };

  // Whether all that the keys and texts until now asked for is on the page, so the next key meets what Base UI's would.
  const settled = (key: WaitingKey): boolean =>
    answeredFor(typesText(key)) && answeredSeq() >= seq && !openPending && heldEnters.length === 0 && !awaitsEnter() && !textAwaitsAnswer() && !arrowAwaitsFill() && !isListBusy() && isPopupSettled(key);

  const isPlain = (key: { ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean => !key.ctrlKey && !key.metaKey && !key.altKey;
  const isVerticalArrow = (key: string): boolean => key === 'ArrowDown' || key === 'ArrowUp';
  // ADR 04 Amendments 2026-12-24, "the shortcuts that edit the text wait for the keys before them": what a key other than a letter does to
  // the text, on the person's system, which the page can do in the browser's place. `null` is another key.
  const textActOf = (key: KeptKey): TextAct | 'selectAll' | 'undo' | 'redo' | 'cut' | 'copy' | null => {
    const { mac } = platform.os;
    const arrow = key.key === 'ArrowLeft' || key.key === 'ArrowRight';
    const back = arrow ? (key.key === 'ArrowLeft') !== (options.rtl === true) : key.key === 'Backspace';
    const deletes = key.key === 'Backspace' || key.key === 'Delete';
    const letter = key.key.toLowerCase();
    if (isPlain(key)) {
      return arrow ? { unit: 'character', back, deletes } : null;
    }
    if (mac ? key.altKey && !key.ctrlKey && !key.metaKey : key.ctrlKey && !key.altKey && !key.metaKey) {
      if (arrow || (deletes && !key.shiftKey)) {
        return { unit: 'word', back, deletes };
      }
    }
    if (key.altKey) {
      return null;
    }
    if (mac && key.ctrlKey) {
      const act = key.metaKey ? undefined : MAC_CONTROL_ACTS[letter];
      return act === undefined || (act.deletes && key.shiftKey) ? null : act;
    }
    if (letter === 'z' && (mac || !key.metaKey)) {
      return key.shiftKey ? 'redo' : 'undo';
    }
    if (mac && (arrow || (key.key === 'Backspace' && !key.shiftKey))) {
      return { unit: 'line', back, deletes };
    }
    if (key.shiftKey || (key.metaKey && !mac && letter !== 'a')) {
      return null;
    }
    return letter === 'a' ? 'selectAll' : letter === 'x' ? 'cut' : letter === 'c' ? 'copy' : letter === 'y' && !mac ? 'redo' : null;
  };
  // The keys that move the caret, select the text or edit it by more than a character, which run again as they are typed. In a grid Left and
  // Right move the highlight.
  const isCaretKey = (event: KeyboardEvent): boolean =>
    !event.isComposing &&
    event.which !== 229 &&
    !(event.key.startsWith('Arrow') && isPlain(event) && element.getAttribute('aria-haspopup') === 'grid') &&
    textActOf(event) !== null;
  const typesText = (key: Pick<WaitingKey, 'key' | 'ctrlKey' | 'metaKey' | 'pasted'>): boolean => key.pasted !== undefined || (Array.from(key.key).length === 1 && !key.ctrlKey && !key.metaKey);

  const ownSession = (): InteractionSession | null => sessionAt(element) ?? sessionAround(element);
  // ADR 04 Amendments 2026-12-25, "an Escape behind a text that matches nothing". Base UI lets that Escape through, which closes the popup around
  // as well (CMB-DIS-02). Whether anything matches is C#'s to say, with its answer to the text.
  const mayPass = (key: { key: string }): boolean =>
    key.key === 'Escape' && !channel.synchronous && options.unmatched === 'passes' && !escapedSinceText && answeredSeq() < seq && ownSession()?.nested === true;
  // The keys behind it are for what that popup's close leaves, and wait in its hold.
  const closesAround = (): boolean => {
    const own = channel.synchronous ? null : ownSession();
    return own !== null && isCloseAroundInFlight(own);
  };

  // Whether a key, or a pasted text or a press (`null`), would meet what is still to come, with no key waiting before it.
  const meetsUnsettled = (event: KeyboardEvent | null): boolean => {
    if (awaitsEnter()) {
      return true;
    }
    if (channel.synchronous) {
      return event?.key !== 'Enter' && !(event !== null && isVerticalArrow(event.key)) && arrowAwaitsFill();
    }
    if (!answeredFor(event !== null && typesText(event)) || escapeCloses || textAwaitsAnswer() || isClosing(event)) {
      return true;
    }
    if (event === null) {
      return arrowAwaitsFill();
    }
    if (isVerticalArrow(event.key)) {
      return emptiedSeq !== 0 && emptiedSeq === seq && answeredSeq() < seq;
    }
    if (event.key === 'Enter') {
      return false;
    }
    if (arrowAwaitsFill()) {
      return true;
    }
    if (event.key === 'Escape') {
      // The open a text asked for is on its way, and the text is empty again: whether there is a popup to close is C#'s to say.
      return (openPending && answeredSeq() < seq && element.value === '') || mayPass(event);
    }
    // An edit or a caret's move behind arrows whose place in the list is still to come.
    return (isCaretKey(event) || event.key === 'Backspace' || event.key === 'Delete') && (listHoldsKeys(element) || navigationKeys.length > 0 || (arrowOpens && isListBusy()));
  };

  // Whether a key that waits moves the focus itself, so a Tab goes on from there. ADR 04 Amendments 2026-12-26, "a Tab behind an arrow to a chip";
  // and "a Tab behind a second choice, with the input in the popup": the keys behind an Enter that closes it are the trigger's.
  const movesBeforeTab = (): boolean => {
    if (options.multiple) {
      const toChips = chipNavigationKeys(options.rtl ?? false)[0];
      return options.chipsId != null && waitingKeys.some(({ key }) => key === toChips);
    }
    const enter = awaitsEnter() ? -1 : waitingKeys.findIndex(({ key }) => key === 'Enter');
    return options.insidePopup === true && (awaitsEnter() || enter >= 0) && enter < waitingKeys.length - 1;
  };

  // Keeps a key that has to wait, before any listener of the page hears it: a text edit, or a key the input or its list acts on.
  const keepWaiting = (event: KeyboardEvent): boolean => {
    if (running || replayedKeys.has(event) || getTarget(event) !== element || !(waitingKeys.length > 0 || (meetsUnsettled(event) && !closesAround()))) {
      return false;
    }
    // A Tab behind an Escape that may close the popup around the input goes on from where that leaves the focus.
    const tabs = event.key === 'Tab' && (waitingKeys.some(mayPass) || movesBeforeTab() || waitingKeys.some(({ key }) => key === 'Tab')) && behindEscapeKindOf(event) === 'keep';
    const kind = isCaretKey(event) || tabs ? 'keep' : keptKindOf(event);
    if (kind !== 'keep' && !(event.key.startsWith('Arrow') && element.getAttribute('aria-haspopup') === 'grid')) {
      // Another shortcut or an input method's key acts on the text at once, so the letters before it have to be there. A modifier
      // alone does nothing yet, a Tab's focus-out writes them, and a paste waits itself (`onBeforeInput`).
      const pastes = event.key.toLowerCase() === 'v' && (event.ctrlKey || event.metaKey);
      // Nor does the key an input method takes: its text waits as well, but on Android (`onCompositionStart`).
      const composes = event.isComposing || event.which === 229;
      // A character typed with Option or by a key without a name waits itself (`onBeforeInput`), and a key like F8 does nothing to the text.
      const isShortcut = event.ctrlKey || event.metaKey || (event.altKey && Array.from(event.key).length > 1);
      if (kind === 'pass' && !pastes && (composes ? platform.os.android : isShortcut && !PASSING_KEYS.has(event.key))) {
        writeWaitingText();
      }
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    // A held key repeats faster than C# answers, and its repeats would go on long after it is let go, over what the person has not
    // seen yet. One of them waits at most, until the key is let go. A letter's repeats run together, so they end with it.
    const key = keptKeyOf(event);
    const last = waitingKeys.at(-1);
    if (!key.repeat || typesText(key) || !last?.repeat || last.code !== key.code) {
      wait(key.key === 'Enter' ? { ...key, kept: tellKeptEnter() } : key);
    }
    return true;
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    waitingKeys = waitingKeys.filter((key) => !key.repeat || typesText(key) || key.code !== event.code);
  };

  // The popup the input is in, noted while a key waits there: its session lets go of the popup's element as it closes.
  let popupAround: InteractionSession | null = null;
  const wait = (key: WaitingKey): void => {
    if (options.insidePopup) {
      popupAround = sessionAround(element) ?? sessionAt(element);
    }
    // What the person typed, pasted or pressed always joins. What comes by itself while a key is down or the mouse moves has a limit.
    if (waitingKeys.length < MAX_KEPT_KEYS || !(key.points === true || (key.repeat && !typesText(key)))) {
      waitingKeys.push(key);
    }
    if (options.selection === 'none' && changesValue(key)) {
      // The arrows the list still holds run before it, also once the focus has left.
      keepHeldKeys(element);
    }
    if (waitingKeys.length === 1 && (actedSince || answered())) {
      askWhetherDone();
    }
    if (stopWaitBound === null) {
      boundWait();
    }
    lookAgain();
  };

  // Whether a key waits here or in the list, or an Enter has still to be answered: what the mouse does then comes behind it.
  const holdsPress = (): boolean => !running && !options.disabled && (waitingKeys.length > 0 || heldEnters.length > 0 || awaitsEnter());

  // A press on the input or the Trigger behind keys that wait, or behind a close, toggles the popup they leave.
  const holdPress: PressGate = (press) => {
    if (running || options.disabled || options.inline || options.insidePopup || !(waitingKeys.length > 0 || meetsUnsettled(null))) {
      return false;
    }
    wait({ ...NO_KEY, press });
    return true;
  };

  // A press on a chip's remove button behind keys that wait: in Base UI they have run by then, so the removal comes behind them. They
  // can take that chip out themselves or move it, so C# notes now which value the page shows in it.
  let removalNumber = 0;
  const holdRemoval = (event: Event, note: (number: number) => void): boolean => {
    if (running || options.disabled || !(waitingKeys.length > 0 || heldEnters.length > 0 || (lastEnter !== null && isListKeyHeld(element, lastEnter)))) {
      return false;
    }
    const number = ++removalNumber;
    note(number);
    const removes = (): void => {
      channel.report('OnRemove', { event: eventInfo(event), number });
    };
    const press = (): void => {
      removes();
      valueChanges('reported');
    };
    wait({ ...NO_KEY, press, removes });
    return true;
  };

  // The mouse moves the highlight among the keys that wait, as in Base UI the ones before have run. Of its moves on end the last counts.
  const holdPointer = (highlight: () => void, moved: boolean): boolean => {
    if (!holdsPress()) {
      pointedSince ||= moved;
      return false;
    }
    const press = (): void => {
      pointedSince ||= moved;
      highlight();
    };
    const key: WaitingKey = { ...NO_KEY, press, points: true };
    if (waitingKeys.at(-1)?.points === true) {
      waitingKeys[waitingKeys.length - 1] = key;
    } else {
      wait(key);
    }
    return true;
  };

  // The list attaches, and an exit animation ends, without a word to this handle, so while keys wait it looks at each frame.
  let looking = 0;
  const lookAgain = (): void => {
    if (looking === 0 && waitingKeys.length > 0) {
      looking = ownerWindow(element).requestAnimationFrame(() => {
        looking = 0;
        runWaitingKeys();
        lookAgain();
      });
    }
  };

  // Ends the wait of every key that has not run, here and in the list.
  const dropWaiting = (): void => {
    writeWaitingText();
    dropKeys();
    heldEnters = [];
    navigationKeys = [];
    navigatedItems = null;
    fillAwaited = false;
    dropListKeys(element);
    if (activeElement(doc) !== element) {
      openPending = false;
      expectListOpen(element, false);
    }
    leaveBehindKeys();
  };
  (element as ComboboxElement)[waitEndKey] = () => {
    if (queues && !running) {
      dropWaiting();
    }
  };

  // Whether a key that waits can change the value, so it still runs once the focus has left: an Enter, an Escape on the closed input, and an
  // edit or a press that removes a chip or empties the text. The text of an Autocomplete is its value, and an edit of it edits the text
  // that the keys before leave: a completion, a choice.
  const changesValue = (key: WaitingKey): boolean => key.removes !== undefined || ['Enter', 'Escape', 'Backspace', 'Delete'].includes(key.key) || (options.selection === 'none' && typesText(key));

  // The focus leaves the popup, or a press lands outside it, while an Enter waits here: the popup closes once, when that Enter has
  // run, as in Base UI, where it ran first.
  const closeBehindEnter = (close: () => void): boolean => {
    if (!queues || running || cameBack === 'free' || !(heldEnters.length > 0 || waitingKeys.some(changesValue))) {
      return false;
    }
    if (cameBack === 'enter') {
      return true;
    }
    closeBehind ??= close;
    return true;
  };

  // Notes a focus that left for the popup's focus manager, or for that of the popup a text typed before it still opens.
  // The close stands when the focus comes back, as Base UI's had come by then.
  const noteLeft = (event: FocusEvent): void =>
    noteReferenceFocusOut(element, event, { awaitsOpen: element.getAttribute('aria-expanded') !== 'true', stands: lastMove !== null && left === null && options.insidePopup !== true, pressed: pressedOutside });

  // The keys that waited have run or are dropped, so the close behind them comes now. The focus manager of a popup that is still to
  // open takes the note of the focus that left.
  const leaveBehindKeys = (): void => {
    if (waitingKeys.length > 0 || heldEnters.length > 0) {
      return;
    }
    if (cameBack === 'enter' || !awaitsCloseAt(element)) {
      cameBack = null;
    }
    const event = left;
    const close = closeBehind;
    left = null;
    closeBehind = null;
    if (event !== null && (openPending || arrowOpens || element.getAttribute('aria-expanded') === 'true')) {
      noteLeft(event);
    } else if (event !== null) {
      dropReferenceFocusOut(element);
    }
    close?.();
  };

  // Writes the letters that wait as if none had waited, where the text is the value (Autocomplete). Elsewhere they are the next
  // query, which would undo the choice of the Enter before them.
  const writeWaitingText = (): void => {
    if (waitingKeys.length === 0 || options.selection !== 'none') {
      return;
    }
    const keys = waitingKeys;
    waitingKeys = [];
    dropEnter();
    writeKeys(keys, escapeCloses);
  };

  // Drops the Enter that waits, here or in the list: the text is no longer the one it was typed for. WebAssembly's has run.
  const dropEnter = (): void => {
    if (!channel.synchronous) {
      heldEnters = [];
      if (lastEnter !== null && isListKeyHeld(element, lastEnter)) {
        dropListKeys(element);
      }
    }
    lastEnter = null;
  };

  // Edits the text and moves the caret as the keys would have. An Escape among them gives an Autocomplete its typed text back in
  // place of a completion, and so does one before them whose close C# has still to bring (`escaped`); an Enter, an arrow up
  // or down and a press do nothing here. In a Combobox the focus has left they are a query its close ends, so nothing is written.
  const writeKeys = (keys: readonly WaitingKey[], escaped: boolean): void => {
    if (composesBehind !== null) {
      composesBehind.write = () => writeKeys(keys, escaped);
      return;
    }
    if (left !== null && options.selection !== 'none') {
      return;
    }
    let completed = escaped;
    writing = true;
    try {
      for (const key of keys) {
        if ((completed || key.key === 'Escape') && options.selection === 'none' && !options.inline) {
          element.value = reportedText;
        }
        completed = false;
        if (key.key !== 'Enter' && key.key !== 'Escape' && key.press === undefined) {
          runDefault(key);
        }
      }
    } finally {
      writing = false;
    }
  };

  // Runs the keys that waited behind one that moved the focus to a chip: they are the chips', until one moves it back to the input,
  // where a letter is typed and the rest wait again.
  const runAtChips = (keys: readonly WaitingKey[]): void => {
    for (const [index, key] of keys.entries()) {
      const target = activeElement(doc);
      if (target === null || target === element || !contains(options.chipsId ? doc.getElementById(options.chipsId) : null, target)) {
        return;
      }
      if (key.points === true) {
        runDefault(key);
        continue;
      }
      if (key.press !== undefined) {
        // A press that waits had moved the focus to the input, before the key that moved it to the chip.
        element.focus();
        runDefault(key);
        waitingKeys = keys.slice(index + 1);
        return;
      }
      if (key.key === 'Tab') {
        runKeptKeysAtFocus(doc, runElsewhere(keys.slice(index)));
        return;
      }
      target.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true, composed: true }));
      if (activeElement(doc) === element) {
        if (typesText(key) && key.key !== ' ') {
          runDefault(key);
        }
        waitingKeys = keys.slice(index + 1);
        return;
      }
    }
  };

  // The default action of a key that runs again. An untrusted keydown moves no caret and selects nothing.
  const runDefault = (key: WaitingKey): void => {
    const act = textActOf(key);
    if (key.press !== undefined) {
      key.press();
      actedSince = true;
    } else if (key.pasted !== undefined) {
      insertText(element, key.pasted);
    } else if (act === 'selectAll') {
      element.select();
    } else if (typeof act === 'string') {
      // The browser's own history, in which a text C# wrote is no step, and its clipboard.
      doc.execCommand?.(act);
    } else if (act !== null) {
      if (act.deletes && element.selectionStart === element.selectionEnd) {
        moveCaret(act, true);
      }
      if (!act.deletes) {
        moveCaret(act, key.shiftKey);
      } else if (element.selectionStart !== element.selectionEnd) {
        runKeyDefault(element, { ...NO_KEY, key: 'Backspace' });
      }
    } else {
      runKeyDefault(element, key);
    }
  };

  // The caret's move by a character, which can take several units of the text, by a word, or to the end of the line; with Shift the
  // selection grows from its anchor, the end the caret did not move last.
  const moveCaret = ({ unit, back }: TextAct, extend: boolean): void => {
    const from = element.selectionStart ?? 0;
    const to = element.selectionEnd ?? from;
    const step = (caret: number): number => {
      const text = back ? element.value.slice(0, caret) : element.value.slice(caret);
      if (unit === 'line') {
        const end = back ? text.lastIndexOf('\n') + 1 : text.indexOf('\n');
        return back ? end : caret + (end === -1 ? text.length : end);
      }
      const segments = Array.from(new Intl.Segmenter(undefined, { granularity: unit === 'word' ? 'word' : 'grapheme' }).segment(text));
      if (back) {
        segments.reverse();
      }
      let length = 0;
      let passed = false;
      for (const { segment, isWordLike } of segments) {
        // Windows goes on to the start of the next word, the others stop at the end of this one.
        if (passed && (unit === 'character' || isWordLike === true || back || !platform.os.windows)) {
          break;
        }
        length += segment.length;
        passed ||= unit === 'character' || isWordLike === true;
      }
      return back ? caret - length : caret + length;
    };
    if (extend) {
      const backward = element.selectionDirection === 'backward';
      const anchor = backward ? to : from;
      const caret = step(backward ? from : to);
      element.setSelectionRange(Math.min(anchor, caret), Math.max(anchor, caret), caret < anchor ? 'backward' : 'forward');
    } else {
      const caret = from === to || unit !== 'character' ? step(back ? from : to) : back ? from : to;
      element.setSelectionRange(caret, caret);
    }
  };

  // The keys that can run on another element: those before a press or a pasted text that waited here.
  const runElsewhere = (keys: WaitingKey[]): WaitingKey[] => {
    const own = keys.findIndex((key) => key.press !== undefined || key.pasted !== undefined);
    return own < 0 ? keys : keys.slice(0, own);
  };

  // Whether a key acts on the text or the caret, which are the input method's while it composes. The rest run meanwhile; not where the text is
  // the value, which an Enter posts, nor in a `textarea`, where it adds a line.
  const meetsText = (key: WaitingKey): boolean =>
    options.selection === 'none' || element.localName === 'textarea' || !(key.press !== undefined || isVerticalArrow(key.key) || key.key === 'Enter' || key.key === 'Escape');

  // The popup C# opened for the text typed last: its list is on the page, and was not as the text was typed.
  const openedForText = (): boolean => !listAtText && isListRendered() && element.getAttribute('aria-expanded') === 'true' && isOpenAt(element);

  // Whether the first waiting key can run now. Letters behind a letter run together, unless the text is completed. Issue 540: an
  // Escape behind a letter C# has not answered is the popup's that the letter opens, and closes it as it shows: C#'s render and
  // relay show that open a round trip before the input's own update (decided by the owner 2026-12-20). One behind the Escape that
  // closes the popup meets the popup during its exit animation, which it leaves alone; that can be over before C#'s answer.
  // One behind an Escape that took back the open of that text is the closed input's, once C# has run the one before.
  const canRun = (key: WaitingKey, last: WaitingKey | null): boolean =>
    !(composing && meetsText(key)) &&
    (settled(key) ||
      (key.key === 'Escape' && escapeCloses && isExitingAt(element)) ||
      (!awaitsEnter() &&
        !textAwaitsAnswer() &&
        ((last !== null && typesText(last) && typesText(key)) || (key.key === 'Escape' && !escapeCloses && !escapedSinceText && !mayPass(key) && answeredSeq() < seq && openedForText()))));

  // The popup around the input, once an Enter that waited here has closed it. ADR 04 Amendments 2026-12-29, "an answer that comes with the close,
  // with the input in the popup": the keys behind that Enter meet the input while the popup fades out. Without an animation the focus goes back
  // to the trigger, where in Base UI it was by the next key, and C#'s answer can be here before the page knows which of the two it is.
  const closedAround = (): InteractionSession | null =>
    popupAround !== null && !popupAround.open && lastEnter !== null && heldEnters.length === 0 && !isListKeyHeld(element, lastEnter) ? popupAround : null;
  // Whether the mouse is down on an item, whose click drops the keys that wait (`dropKeysBeforeItem`).
  let pressesItem = false;
  const awaitsReturn = (): boolean => {
    if (left !== null || closedAround() === null || fadedBehind === lastEnter) {
      return false;
    }
    const popup = closest(element, '[data-closed]');
    return typeof popup?.getAnimations !== 'function' || getFiniteAnimations(popup).length === 0;
  };

  // Runs the keys that wait as new keydowns, each once the one before it has settled.
  const runWaitingKeys = (): void => {
    if (options.disabled) {
      // The keys behind the one the application answered by disabling the input reach nothing in Base UI.
      waitingKeys = [];
    }
    if (running || waitingKeys.length === 0 || pressesItem || awaitsReturn() || !canRun(waitingKeys[0]!, null)) {
      return;
    }
    // The list has moved its highlight, and an Enter chooses the item the input names, which C# renders.
    const highlight = listShownHighlight(element);
    if (typeof highlight === 'number' && highlight !== askedHighlight && !element.hasAttribute('aria-activedescendant')) {
      askedHighlight = highlight;
      askWhetherDone();
      return;
    }
    askedHighlight = null;
    running = true;
    let last: WaitingKey | null = null;
    try {
      while (waitingKeys.length > 0 && (left !== null || activeElement(doc) === element || waitingKeys[0]!.press !== undefined) && canRun(waitingKeys[0]!, last)) {
        if (waitingKeys[0]!.key === 'Tab') {
          // The popup is still open, so the Tab leaves from here.
          const keys = runElsewhere(waitingKeys);
          dropKeys();
          runKeptKeysAtFocus(doc, keys);
          break;
        }
        const key = waitingKeys.shift()!;
        last = key;
        escapeCloses = false;
        arrowOpens = false;
        const event = new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true, composed: true });
        if (key.kept !== undefined) {
          keptEnters.set(event, key.kept);
        }
        if (key.pasted !== undefined || key.press !== undefined || element.dispatchEvent(event)) {
          runDefault(key);
        }
        if (left !== null) {
          // For the popup the key may open, whose focus manager has not heard the focus leave.
          noteLeft(left);
        }
        if (waitingKeys.length === 0) {
          break;
        }
        // An Escape that closed another popup (a dialog around the input, or the popup the input is in) leaves the rest to its own
        // hold, which runs them where the focus is then: behind a focus that has left, nowhere.
        if (left !== null && key.key === 'Escape' && !escapeCloses) {
          writeWaitingText();
          dropKeys();
        } else if (key.key === 'Escape' && (!escapeCloses || closesAround() || waitingKeys.some(({ key: name }) => name === 'Tab'))) {
          if (holdBehindEscape(doc, waitingKeys.map((kept) => new KeyboardEvent('keydown', { ...kept })))) {
            dropKeys();
          } else if (waitingKeys.some(({ key: name }) => name === 'Tab')) {
            runKeptKeysAtFocus(doc, waitingKeys);
            dropKeys();
          }
        } else if (!typesText(key) && actedSince) {
          askWhetherDone();
        }
      }
    } finally {
      running = false;
    }
    if (waitingKeys.length > 0) {
      if (actedSince || answered()) {
        askWhetherDone();
      }
      if (stopWaitBound === null) {
        boundWait();
      }
      lookAgain();
    }
    leaveBehindKeys();
  };

  const clickHighlighted = (event: KeyboardEvent): boolean => {
    const activeId = element.getAttribute('aria-activedescendant');
    const item = activeId ? doc.getElementById(activeId) : null;
    if (!item) {
      return false;
    }
    stopEvent(event);
    // parts.ts:46-58 (clickHighlightedItem): the selection is attributed to the keydown for the click only; the second report
    // ends the attribution, so a click that selected nothing leaves none for a later selection.
    channel.report('OnSelectionEvent', { event: eventInfo(event), kept: keptEnters.get(event) });
    choosing = true;
    try {
      item.click();
    } finally {
      choosing = false;
    }
    channel.report('OnSelectionEvent', { event: null, number: numberEnter() });
    valueNumber = sentNumber;
    return true;
  };

  // Base UI's `mounted`: on Server the update that carries a finished close can trail the next keydown, so a popup list no
  // longer in the document counts as unmounted (an inline list stays in the document and reads the options alone).
  const isMounted = (): boolean => {
    if (!options.mounted) {
      return false;
    }
    if (options.inline || !options.listId) {
      return true;
    }
    return doc.getElementById(options.listId) !== null;
  };

  // Base UI reads `mounted` from the render, so its value when the keydown began. The session's trigger half listens on
  // this input too, and on WebAssembly its Escape commits the close inside the keydown, before this handle's listener when
  // it attached first; the document's capture phase runs before both, so the value is recorded there.
  let keyDownAtStart: KeyboardEvent | null = null;
  let mountedAtStart = false;
  // The review's finding 1 (ADR 04 Amendments 2026-12-21): Base UI's popup mounts in the commit of the key or press that opens
  // it. On Server this handle's update says so once the open's render is done, two round trips after an arrow key or a press;
  // a popup the session has opened, or counts as opening, is mounted meanwhile, and its Escape is not the closed one's.
  const opensForEscape = (): boolean => !options.inline && isOpenForEscapeAt(element);
  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (isKeyless(event)) {
      return;
    }
    // Each input of a page hears every key, so one that goes elsewhere may cost it no search of the page.
    if (targetOnPage(event) !== element) {
      tabbedIn &&= MODIFIERS.has(event.key);
      return;
    }
    if (keepWaiting(event)) {
      return;
    }
    actedSince = true;
    tabbedIn &&= MODIFIERS.has(event.key);
    if (
      options.highlighted != null &&
      (!channel.synchronous || !isOpenAt(element) || listShownHighlight(element) === 'opening') &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      event.which !== 229
    ) {
      fillAwaited = true;
    }
    if (!channel.synchronous && !options.insidePopup) {
      if (event.key === 'Escape' && !options.inline && (isMounted() || opensForEscape())) {
        escapeCloses = true;
      } else if (isVerticalArrow(event.key) && !isOpenAt(element)) {
        arrowOpens = true;
      }
    }
    keyDownAtStart = event;
    // The review of the issue 541, 544 and 545 fixes (2026-12-21; settled by that fix, not by the owner, who may overturn it): an
    // Escape typed before C# answered a text that opens the popup meets, in Base UI, the popup that text's commit opened. On
    // Server the page can still show the popup an earlier text opened and an earlier Escape closes, and the Escape went to it,
    // which let the text's open come after it, and an Enter then chose that open's first item. While the session shows no
    // popup open, the popup still on the page is not the one Base UI's Escape meets: the Escape is the one before the typed
    // open arrived (the F3 report in `handleKey`), which C# decides once the text is handled.
    const closingForTypedOpen =
      event.key === 'Escape' && !channel.synchronous && openPending && answeredSeq() < seq && !options.inline && element.value !== '' && !opensForEscape();
    mountedAtStart = !closingForTypedOpen && (isMounted() || openedForText() || (event.key === 'Escape' && opensForEscape()));
  };

  const handleKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
      return;
    }
    if (options.disabled || options.readOnly) {
      // Browsing can highlight an item, and Enter there must not submit the form.
      if (options.readOnly && event.key === 'Enter' && options.open && element.hasAttribute('aria-activedescendant')) {
        stopEvent(event);
      }
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      stopEvent(event);
      const rtl = options.rtl ?? false;
      const cursor = caretFor(event.key, element.value.length, rtl, platform.engine.gecko);
      element.setSelectionRange(cursor, cursor);
      const scrollAmount = element.scrollWidth - element.clientWidth;
      element.scrollLeft = event.key === 'Home' ? 0 : rtl ? -scrollAmount : scrollAmount;
      return;
    }
    // The unanswered text whose popup this Escape closes in Base UI: where the connection took it, the Escape clears nothing in C#.
    const closes = event.key === 'Escape' && !escapedSinceText && !channel.synchronous && !options.inline && answeredSeq() < seq && lastTyped && reportedText.trim() !== '' ? { text: seq } : null;
    if (event.key === 'Escape') {
      actedSinceText ||= escapedSinceText;
      escapedSinceText = true;
    }
    if (event.key === 'Escape' && !(event === keyDownAtStart ? mountedAtStart : isMounted()) && openPending && !options.inline && element.value !== '') {
      // The Autocomplete audit's F3 (2026-12-01): on Server the typed open has not arrived; in Base UI it opened in the
      // change's handler, so this Escape closes the popup and keeps the text (CMB-DIS-02), and goes no further. C# closes the
      // popup when it is open by then, and runs the closed Escape's clear otherwise.
      event.stopPropagation();
      channel.report('OnClear', { pendingOpen: true, event: eventInfo(event), number: numberReport(), ...closes });
      // An Enter typed before the Escape chose its item first, so the list still runs the keys it holds.
      if (heldEnters.length === 0) {
        openPending = false;
        escaped = true;
        expectListOpen(element, false);
      }
      return;
    }
    if (event.key === 'Escape' && !(event === keyDownAtStart ? mountedAtStart : isMounted())) {
      // CMB-KEY-05, EVT-09: the closed Escape clears; the point's fallback stops the keydown when there is something to
      // clear and the root is not inline. On Server the clear runs from the report a round trip later.
      const fallback: DecisionPolicy = options.hasValue && !options.inline ? 'stop' : 'run';
      const verdict = channel.decide(CLEAR_POINT, event, fallback);
      if (!channel.lastDecisionWasSynchronous) {
        channel.report('OnClear', { event: eventInfo(event), number: numberReport(), ...closes });
        valueNumber = sentNumber;
      }
      if (isStopVerdict(verdict)) {
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'Backspace' && element.value === '' && options.multiple && options.hasValue && options.chipsId) {
      channel.report('OnRemove', { event: eventInfo(event) });
      askWhetherDone();
      valueNumber = sentNumber;
      return;
    }
    // CMB-KEY-07 (ComboboxInput.tsx:149-168): the key toward the previous chip at the input's start focuses the last chip.
    if (
      options.multiple &&
      options.hasValue &&
      options.chipsId &&
      event.key === chipNavigationKeys(options.rtl ?? false)[0] &&
      (element.selectionStart ?? 0) === 0
    ) {
      event.preventDefault();
      const last = chipIdsOf(doc.getElementById(options.chipsId)).at(-1);
      if (left !== null) {
        // The rest were the chip's, which takes the focus from nowhere.
        dropKeys();
      } else if (last !== undefined) {
        const behind = waitingKeys;
        doc.getElementById(last)?.focus();
        runAtChips(behind);
      }
    }
    // event.isComposing
    if (event.which === 229 || (event.key === 'Enter' && escaped)) {
      return;
    }
    // The page shows the popup closed ahead of this input's update, so the Enter is the closed input's, and the form's: unless a
    // text typed since has its own open on the way. (A closed <textarea> has no `aria-expanded`.)
    const shownClosed = shownExpanded && !options.inline && element.getAttribute('aria-expanded') !== 'true';
    if (event.key === 'Enter' && shownClosed && !(openPending && !escapedSinceText)) {
      return;
    }
    if (event.key === 'Enter') {
      lastEnter = event;
    }
    const pending = (!options.open || shownClosed) && !options.inline && openPending && !channel.synchronous;
    if (event.key === 'Enter' && answeredSeq() < seq && (pending || (options.open && (!options.inline || isListRendered())))) {
      // The F6 follow-up: the query's items have not rendered yet; the Enter waits for C#'s acknowledgement. So does one
      // pressed before the open the query asked for, which Base UI's Enter finds open. The popup's list can come behind the open:
      // Blazor holds a render back while ten are unacknowledged.
      const submits = !event.defaultPrevented;
      stopEvent(event);
      const pointed = listHighlightActs(element) !== actsAtText ? element.getAttribute('aria-activedescendant') : null;
      heldEnters.push({ event, submits, seq, pending, pointed });
      keepEnter(event);
      keepHeldKeys(element);
      return;
    }
    if (event.key === 'Enter' && !options.open && !options.inline) {
      // The review of the scenario suite, 2026-12-16: the open an arrow key or a press asked for awaits C#, and Base UI's Enter
      // meets the open list. A popup that then shows no list leaves it without effect. The page shows the popup open ahead of this
      // input's update, and the Enter is the open list's from there.
      if (holdEnterForOpen(event, !event.defaultPrevented) || element.getAttribute('aria-expanded') !== 'true') {
        return;
      }
    }
    if (event.key === 'Enter' && (options.open || !options.inline)) {
      // The audit of 2026-12-01 (Combobox F3; ADR 01's row of a popup element the opening render creates): Base UI's list
      // mounts in the open's commit, so its Enter meets the highlight the keys before it made. While the popup list's handle
      // has not attached (Server), the Enter waits with the keys the list holds, prevented so the form does not submit
      // ahead of the selection, and runs after them once the list attaches; a close drops it.
      // The review of 2026-12-01: only a list the open rendered is waited for; a popup with no List part, or a list not in
      // the document, has no attach coming, so the Enter closes at once and stays the form's.
      const submits = !event.defaultPrevented;
      if (!options.inline && isListRendered() && holdEnterInList(event, submits)) {
        return;
      }
      enterOnOpenList(event);
    }
  };

  // ComboboxInput.tsx:404-418; whether the Enter clicked the highlighted item.
  const enterOnOpenList = (event: KeyboardEvent): boolean => {
    if (clickHighlighted(event)) {
      return true;
    }
    if (!options.inline) {
      // Enter without a highlight closes with `none` and leaves the keydown to the form (FRM-07).
      channel.report('OnEnterClose', { event: eventInfo(event), number: numberEnter() });
    }
    return false;
  };

  // What the submission does is the Enter's own, as when a key runs that waited here.
  const runEnterDefault = (event: KeyboardEvent): void => {
    const nested = running;
    running = true;
    try {
      runKeyDefault(element, keptKeyOf(event));
    } finally {
      running = nested;
    }
  };

  // A held Enter once the list attached: with a highlight it clicks the item; without one it closes and, as it was
  // prevented while held, submits the form the way the browser's implicit submission would have.
  const replayEnter = (event: KeyboardEvent, submits: boolean): void => {
    if (!enterOnOpenList(event) && submits) {
      runEnterDefault(event);
    }
  };

  // The list holds an Enter until it can run it. The Enter comes before whatever takes the focus from the input next, a Tab
  // or a press elsewhere, so it still runs then.
  const holdEnter = (event: KeyboardEvent, replay: (open: boolean) => void): boolean => {
    const held = holdListKey(element, event, replay);
    if (held) {
      keepEnter(event);
      keepHeldKeys(element);
    }
    return held;
  };

  // Issue 540 (decided by the owner 2026-12-20): an Enter pressed before a typed text's open waits for the list to attach for
  // the highlight the keys before it, the pointer or the typed change's first item make there; Base UI clears the highlight
  // on every typed change (CMB-KEY-17). With none of those, the list opens with nothing highlighted, and the Enter closes it,
  // in Base UI as here; it goes now, two round trips ahead of the attach. Another open can highlight the selected item.
  const highlightMayCome = (pointed: string | null): boolean =>
    !lastTyped ||
    options.autoHighlight != null ||
    pointed !== null ||
    (element.getAttribute('aria-activedescendant') ?? '') !== '' ||
    navigationKeys.length > 0 ||
    listHoldsKeys(element);

  // Keeps an Enter with the keys of a list that has not attached.
  const holdEnterInList = (event: KeyboardEvent, submits: boolean): boolean =>
    holdEnter(event, () => {
      replayEnter(event, submits);
      runWaitingKeys();
    });

  // Keeps an Enter for an open that awaits C#. Where C# declines it, the Enter is the closed input's. The list hears of the open
  // ahead of this input when it is still on the page from the last one. A list that opens before C# has answered the text (an arrow
  // key asked for it after the focus had left and come back) can show the items of the text before, so the Enter waits on for
  // that answer, and goes with the text if the connection lost it.
  const holdEnterForOpen = (event: KeyboardEvent, submits: boolean): boolean => {
    const after = seq;
    return holdEnter(event, (open) => {
      if (!open && submits) {
        runEnterDefault(event);
      } else if (open && answeredSeq() < after) {
        heldEnters.push({ event, submits, seq: after, pending: false, pointed: element.getAttribute('aria-activedescendant') });
      } else if (open && isListRendered()) {
        replayEnter(event, submits);
      }
      runWaitingKeys();
    });
  };

  const isListRendered = (): boolean => options.listId != null && doc.getElementById(options.listId) !== null;

  // The popup's list is shown, or the list is inline: the items a query filters are on the page.
  const isListShown = (): boolean => (options.inline === true || options.open === true) && isListRendered();

  // The held Enters, in order, as their keydown would have run then: still waiting for an unattached list (holdListKey) when
  // one is shown. Their consumer handlers ran at the press (the `navigate` point, or `OnKeyHandled` for the stopped key).
  const runEnters = (enters: readonly (typeof heldEnters)[number][], ack: number | null = null): void => {
    for (const held of enters) {
      const { event, submits } = held;
      if (held.pending && !options.open) {
        // An arrow before it can have asked for the open again, after C# declined the typed one.
        if (!holdEnterForOpen(event, submits) && submits) {
          runEnterDefault(event);
        }
        continue;
      }
      if (ack !== null && held.seq < ack) {
        continue;
      }
      if (!options.inline && isListShown() && (!held.pending || highlightMayCome(held.pointed)) && holdEnterInList(event, submits)) {
        continue;
      }
      if (options.open) {
        replayEnter(event, submits);
      }
    }
  };

  // The Enters whose reports C# acknowledged. One a later text overtook chose an item of a query the list no longer shows:
  // it is dropped rather than run on an item of the later query.
  const runHeldEnters = (ack: number): void => {
    let count = 0;
    while (count < heldEnters.length && heldEnters[count]!.seq <= ack) {
      count += 1;
    }
    runEnters(heldEnters.splice(0, count), ack);
  };

  // The list's items as the arrows see them: the ids of its options and grid cells, in order.
  const listItems = (): string => {
    const list = options.listId ? doc.getElementById(options.listId) : null;
    if (list === null) {
      return '';
    }
    let ids = '';
    for (const item of list.querySelectorAll('[role="option"], [role="gridcell"]')) {
      ids += `${item.id}\n`;
    }
    return ids;
  };

  // C#'s acknowledgement reached the reports the kept arrows followed: their highlight stands if they moved over the items
  // the list shows now and it is still there; otherwise (the query changed the items, or C#'s clear of the typed change
  // removed the highlight) it is cleared, or put on the first item where the typed change does that by itself
  // (`autoHighlight`), and the arrows run again, in order. An Enter held for that text needs its first item
  // too: C#'s highlight comes a render later (2026-12-17).
  const reconcileKeys = (moved: boolean): void => {
    const ack = options.inputAck ?? 0;
    const shown = isListShown();
    let count = 0;
    while (count < navigationKeys.length && navigationKeys[count]!.seq <= ack) {
      count += 1;
    }
    // A close drops them, unless it answers an earlier text than the one whose open they wait for.
    const awaited = openPending && ack < openingSeq;
    // An arrow before a later text moved nothing the later items show: Base UI clears the highlight on every typed change.
    let keys = navigationKeys.splice(0, shown || awaited ? count : navigationKeys.length).filter((kept) => kept.seq === ack);
    const itemsBefore = navigatedItems;
    if (navigationKeys.length === 0) {
      navigatedItems = null;
    }
    const first = options.autoHighlight === 'always' || (options.autoHighlight != null && element.value.trim() !== '');
    const activeId = element.getAttribute('aria-activedescendant');
    // An item the pointer had highlighted when the Enter was pressed is the one it chooses, unless the items have changed since. So is
    // the one an arrow reached that the list held until now (`moved`).
    const enter = heldEnters.find((held) => held.seq === ack);
    // ADR 04 Amendments 2026-12-26, "an arrow a later text has overtaken": it does not run again, unless an Enter before that text chooses
    // its item. Run again now, it passed for an act behind the text, and C#'s highlight for the text lost to it.
    if (ack < seq && enter === undefined) {
      keys = [];
    }
    const pointed = enter?.pointed != null && enter.pointed === activeId && doc.getElementById(activeId) !== null;
    const chooses = first && (lastTyped || options.autoHighlight === 'always') && enter !== undefined && !pointed && !moved;
    if (shown && (keys.length > 0 || chooses)) {
      // Issue 541: the arrows after a text that kept the highlight's place moved on from it, as Base UI's do on the items the text
      // left; their place stands although the items changed under it.
      const kept = ack !== 0 && ack === placeKeptAt;
      // ADR 04 Amendments 2026-12-25, "an arrow behind the pointer": the arrows went on from the item the pointer highlighted since the text,
      // and neither the first item nor the cleared highlight comes after it.
      const startsAnew = (first || (!kept && keys[0]?.cleared === true)) && !keys.some((arrow) => arrow.pointed);
      if (startsAnew || !activeId || doc.getElementById(activeId) === null || (!kept && itemsBefore !== listItems())) {
        const acts = listHighlightActs(element);
        highlightListEdge(element, first ? 'first' : null, undefined);
        for (const { key } of keys) {
          const replay = new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true, composed: true });
          replayedKeys.add(replay);
          element.dispatchEvent(replay);
        }
        // No new acts of the person, for a text typed since.
        actsAtText += listHighlightActs(element) - acts;
      }
    }
    runHeldEnters(ack);
  };

  // ADR 04 Amendments 2026-11-10 (design point 6, chosen by the user): Base UI merges the consumer's onKeyDown before the
  // input's own handler, so its preventBaseUIHandler() skips the input's keys. While C# holds that handler, every keydown
  // asks `navigate` first: on WebAssembly C# runs it inside the dispatch, once per event for this handle and the composite
  // reference handle; on Server the point falls back to `run`, and a key this handle stopped, which Blazor never
  // dispatches, is reported so the handler still runs, a round trip late.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (replayedKeys.has(event)) {
      event.stopPropagation();
      return;
    }
    if ((options.decidesKeyDown && isStopVerdict(channel.decide(NAVIGATE_POINT, event, 'run'))) || isKeyless(event)) {
      return;
    }
    const stoppedBefore = event.cancelBubble;
    handleKey(event);
    if (options.decidesKeyDown && !channel.synchronous && !stoppedBefore && event.cancelBubble) {
      channel.report('OnKeyHandled', eventInfo(event));
    }
    // The F6 follow-up: an arrow over the items a report not yet acknowledged will change.
    if (
      (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      !options.disabled &&
      (options.inputAck ?? 0) < seq
    ) {
      const after = seq;
      const keep = (): void => keepArrow(event, after);
      if (!holdListKey(element, event, keep)) {
        keep();
      }
    }
  };

  // Keeps an arrow the list ran before C# acknowledged the report it follows.
  const keepArrow = (event: KeyboardEvent, after: number): void => {
    // ADR 04 Amendments 2026-12-25, "an arrow over a list opened again before its input hears of it": the session has the open from its render.
    if ((options.inputAck ?? 0) >= after || !(isListShown() || (isOpenAt(element) && isListRendered()))) {
      return;
    }
    if (navigationKeys.length >= MAX_KEPT_KEYS) {
      // As `composite`'s held keys: past the most, the kept arrows are dropped; they acted at once.
      navigationKeys = [];
      navigatedItems = null;
      return;
    }
    if (navigationKeys.length === 0) {
      navigatedItems = listItems();
    }
    // ADR 04 Amendments 2026-12-25, "an arrow behind a text that leaves the items as they are": the arrow the list has just
    // run went on from the highlight the text clears, unless the pointer had highlighted another item since.
    navigationKeys.push({ key: keptKeyOf(event), seq: after, cleared: clearsHighlight && listHighlightActs(element) - actsAtText <= 1, pointed: pointedSince });
    pointedSince = false;
  };

  // ADR 04 Amendments 2026-12-24, "a press ends on the control it began on". An item or a chip's remove button under a point can be another
  // one by the click, moved there by a render of C#'s, or the same element for another value where the application sets no `@key`.
  const movedByRenders = (target: Element | null): HTMLElement | null => {
    const list = options.listId ? doc.getElementById(options.listId) : null;
    const item = list === null ? null : itemOf(list, target);
    if (item !== null || !options.chipsId) {
      return item;
    }
    const button = closest(target, 'button, [role="button"]') as HTMLElement | null;
    return button !== null && chipOf(button) !== null ? button : null;
  };
  const chipOf = (button: Element): Element | null => {
    const chips = (button as ComboboxElement)[ownWaitKey] === true && options.chipsId ? doc.getElementById(options.chipsId) : null;
    return chips === null ? null : (chipIdsOf(chips).map((id) => doc.getElementById(id)).find((chip) => contains(chip, button)) ?? null);
  };
  const saysOf = (control: Element): string => {
    const chip = chipOf(control);
    // An item can be a picture, with white space beside it.
    return chip === null ? spokenText(control).trim() || control.innerHTML : spokenText(chip);
  };
  // ADR 04 Amendments 2026-12-30, "C# asks the page about a command": what the items said as clicks went to them that C# has still to answer.
  let itemClicks: { readonly number: number; readonly item: HTMLElement; readonly says: string }[] = [];
  // C# notes which item the page shows there as the button goes down, and refuses a click that would choose another one. Nothing waits for it.
  const reportPress = (id: string): NonNullable<PressedControl['ends']> => {
    itemPresses += 1;
    const number = itemPresses;
    const delivery = channel.report('OnItemPress', { id, number });
    return (item, again, changed) => {
      itemClicks.push({ number, item, says: saysOf(item) });
      // A press the connection lost chooses nothing. The click's own message goes with it, so C# hears first which press it ends.
      if (again || changed || !delivery.received) {
        channel.report('OnItemPressEnd', { id: again ? item.id : null, number, changed });
      }
    };
  };
  const notePressed = (event: PointerEvent, target: Element | null): void => {
    const control = channel.synchronous || event.button !== 0 || event.isPrimary === false ? null : movedByRenders(target);
    if (control !== null) {
      const around = (chipOf(control) === null ? options.listId : options.chipsId)!;
      const likes = (): HTMLElement[] => [...(doc.getElementById(around)?.querySelectorAll<HTMLElement>(control.localName) ?? [])].filter((other) => movedByRenders(other) === other);
      const on: PressedControl = { control, says: saysOf(control), saysOf, at: movedByRenders, likes };
      endOnControl(doc.defaultView!, event, chipOf(control) === null && control.id !== '' ? { ...on, ends: reportPress(control.id) } : on);
    }
  };

  const onDocumentClick = (event: MouseEvent): void => {
    const target = targetOnPage(event);
    if (tapsItem && !running) {
      tapsItem = false;
      dropKeysBeforeItem(target);
    }
    actedSinceText ||= target !== element;
    const list = choosing || !options.listId ? null : doc.getElementById(options.listId);
    if (list !== null && itemOf(list, target) !== null) {
      valueChanges('click');
    }
    // CMB-STR-07: the start dismiss button, found by the id C# rendered it with, while the popup is open and modal.
    if (options.dismissId && target?.id === options.dismissId) {
      channel.report('OnDismiss', eventInfo(event));
    }
    // The keys that wait would choose over the reset of the input's form, as over Clear and a chip's remove button, which end the
    // wait themselves (`waitEndKey`). Any other click leaves the Enter before it its choice, as Base UI's has run by then.
    const reset = resetAt(event, target);
    // An input in its popup is outside the root's form, which it can't tell then.
    if (reset?.form != null && (reset.form === element.form || options.insidePopup === true)) {
      (element as ComboboxElement)[waitEndKey]?.();
    }
  };

  // Issue 247 (design point 10c-4 (b) of M6 track 10, chosen by the user 2026-11-24; AUT-KEY-04, CMB-STA-21): a focus-out
  // while the popup has rendered open (the input's `aria-expanded`, which C# renders in the open's batch) is noted for its
  // focus manager, whose handle may not have attached yet (Server); the focus manager ignores the note while a live handle
  // manages this input.
  const onFocusOut = (event: FocusEvent): void => {
    // Only the person's own move comes behind the keys that wait. When the application moves the focus, or disables the input, it
    // answers a key or a text, and in Base UI the ones behind it went where the focus is then. Once C# has answered them all, such a move
    // answers none of them. A window that loses the focus keeps the input its active element, and Blazor's own dialog of a lost connection
    // answers nothing.
    const answers = answeredSeq() < seq || answeredNumber() < actNumber || escapeCloses;
    const person = !queues || personMoves || isInConnectionDialog(event.relatedTarget as Element | null);
    // The way back from a popup that an Enter closed comes behind C#'s answer where both are in one frame.
    const around = person || running || activeElement(doc) === element ? null : closedAround();
    const moves = person || (around === null && !element.disabled && (!answers || activeElement(doc) === element));
    // An Enter typed before the focus left chose its item first, as in Base UI, so the list still runs the keys it holds.
    const chooses = moves && (heldEnters.length > 0 || (lastEnter !== null && isListKeyHeld(element, lastEnter)));
    const waits = moves && !running && queues && (chooses || waitingKeys.some(changesValue));
    if (waits) {
      // Behind the last of them only a query or a highlight is left, which the popup's close would end.
      waitingKeys = waitingKeys.slice(0, waitingKeys.map(changesValue).lastIndexOf(true) + 1);
      if (waitingKeys.length > 0 || heldEnters.length > 0) {
        left ??= event;
      }
    } else {
      // C# opens the popup for a typed text although the focus has left meanwhile: the note closes it, as in Base UI.
      writeWaitingText();
      const keys = waitingKeys;
      dropKeys();
      if (around !== null) {
        holdKeysBehindChoice(around, () => false);
        keepBehindEscape(doc, runElsewhere(keys).map((key) => ({ key, up: true })));
      }
      if (!moves) {
        dropEnter();
      }
    }
    // The open a text, an arrow key or a press asked for.
    const opening = !channel.synchronous && options.inline !== true && (openPending || isOpenForEscapeAt(element));
    // An Escape can no longer reach this input before its next report (the independent review, 2026-12-01).
    if (!chooses && !waits) {
      openPending = false;
      expectListOpen(element, false);
    }
    if (opening || element.getAttribute('aria-expanded') === 'true') {
      noteLeft(event);
    }
    cameBack = null;
  };
  const onPersonMoves = (event: Event): void => {
    if (!running) {
      lastMove = event.type !== 'keydown' ? 'press' : (event as KeyboardEvent).key === 'Tab' ? 'tab' : null;
    }
    // Only while a key waits: a timer after a click lets the browser run other work before the next paint, on the whole page.
    const waits = waitingKeys.length > 0 || heldEnters.length > 0 || left !== null || (lastEnter !== null && isListKeyHeld(element, lastEnter));
    if (waits && !running && (event.type !== 'keydown' || (event as KeyboardEvent).key === 'Tab')) {
      personMoves = true;
      setTimeout(() => {
        personMoves = false;
      }, 0);
    }
  };
  // The person has left, and now the application moves the focus on: the keys that wait are not this input's any more.
  const onDocumentFocusIn = (event: FocusEvent): void => {
    if (left !== null && !personMoves && !running && targetOnPage(event) !== element) {
      dropKeys();
      leaveBehindKeys();
    }
  };
  // A press on an item while keys wait chooses that item; run behind the press, the keys would edit or replace the choice. The click is what
  // chooses: a finger can scroll the list instead, and a mouse can leave the item, so until the button is up again the keys only pause.
  let tapsItem = false;
  // Whether a click there chooses an item. One on a label, on the list's padding or scrollbar, on a disabled item or on an item's link does not.
  const choosesItem = (target: Element | null): boolean => {
    const list = options.listId ? doc.getElementById(options.listId) : null;
    const item = list === null ? null : itemOf(list, target);
    return item !== null && !options.readOnly && !item.hasAttribute('data-disabled') && item.getAttribute('aria-disabled') !== 'true' && !closest(target, 'a')?.getAttribute('href');
  };
  const dropKeysBeforeItem = (target: Element | null): void => {
    if (waitingKeys.length > 0 && !awaitsEnter() && choosesItem(target)) {
      dropKeys();
      fillAwaited = false;
    }
  };
  const onPressEnd = (): void => {
    stopPressEnd();
    // The click comes in the same task.
    setTimeout(() => {
      tapsItem = pressesItem = false;
      runWaitingKeys();
      lookAgain();
    }, 0);
  };
  const stopPressEnd = (): void => PRESS_ENDS.forEach((type) => doc.defaultView?.removeEventListener(type, onPressEnd, true));
  const onPointerDownCapture = (event: PointerEvent): void => {
    const pressed = targetOnPage(event);
    notePressed(event, pressed);
    if (pressed === element) {
      pressedOutside = null;
      tabbedIn = false;
    } else {
      pressedOutside = pressed;
      cameBack = null;
    }
    tapsItem = event.pointerType === 'touch';
    if (!tapsItem && event.button === 0 && waitingKeys.length > 0 && !awaitsEnter() && choosesItem(pressed)) {
      tapsItem = pressesItem = true;
      PRESS_ENDS.forEach((type) => doc.defaultView?.addEventListener(type, onPressEnd, true));
    }
  };
  const onFocusIn = (): void => {
    pressedOutside = null;
    tabbedIn = lastMove === 'tab' && element.localName !== 'textarea';
    if (left !== null) {
      left = null;
      closeBehind = null;
      cameBack = 'enter';
      dropReferenceFocusOut(element);
    } else {
      cameBack ??= 'free';
      returnReferenceFocus(element);
    }
  };
  // An open that ends (canceled, or closed again) before a focus manager attached drops its note.
  let observedExpanded = element.getAttribute('aria-expanded');
  const expandedObserver = new MutationObserver(() => {
    if (element.getAttribute('aria-expanded') !== 'true') {
      // The popup the Escape closed has gone, and the next one's Enter is its own, also where C# sends no update between the two.
      endEarlyEscape();
      dropReferenceFocusOut(element);
    }
    const expanded = element.getAttribute('aria-expanded');
    if (expanded !== observedExpanded) {
      observedExpanded = expanded;
      // The close of the popup before: the keys that still wait can have opened it again, and its own close comes behind them then.
      closeBehind = null;
    }
    runWaitingKeys();
  });
  expandedObserver.observe(element, { attributes: true, attributeFilter: ['aria-expanded'] });
  // The list shows another highlight, which C# may have answered already: the keys behind an arrow's label run then.
  const highlightObserver = new MutationObserver(() => runWaitingKeys());
  highlightObserver.observe(element, { attributes: true, attributeFilter: ['aria-activedescendant'] });
  // Issue 543: the popup's unmount gives the input another text in this handle's update, which can trail the render that removed
  // the popup, so this queue holds the keys behind an Escape too, with those that wait already. The keys of an input inside its
  // popup wait in the Escape's own hold, and run where the focus returns to.
  setCloseBehindOwnKeys(element, closeBehindEnter);
  const stopOwnKeyHold = setOwnKeyHold(element, () => options.insidePopup !== true);
  // The keys that wait meet the input of a popup that fades out, also those from before its close. A text typed there since opens it again.
  const stopExitHold = channel.synchronous
    ? null
    : holdExit(element, (animated) => {
        if (animated) {
          fadedBehind = lastEnter;
        }
        return options.insidePopup === true && ((animated && waitingKeys.length > 0) || (exitTextSeq !== 0 && exitTextSeq === seq && openPending));
      });
  let stopPressGate: (() => void) | null = null;
  (element as ComboboxElement)[pressGateKey] = holdPress;
  (element as ComboboxElement)[removalGateKey] = holdRemoval;
  (element as ComboboxElement)[behindKey] = isBehind;
  // ADR 04 Amendments 2026-12-24, "a press on a control waits for the keys before it at a Combobox's input": Clear and the form's reset
  // ended the wait of the Enter before them, whose choice was lost, and so did an item's press. Where no Enter waits, the item's is the last
  // word, and drops the letters and arrows before it (`dropKeysBeforeItem`).
  const enterWaits = (): boolean => heldEnters.length > 0 || awaitsEnter() || waitingKeys.some((key) => key.key === 'Enter');
  const isInList = (target: Element): boolean => options.listId != null && contains(doc.getElementById(options.listId), target);
  let removePressOwner: (() => void) | null = null;
  element.addEventListener('focusout', onFocusOut);
  element.addEventListener('focusin', onFocusIn);
  element.addEventListener('compositionstart', onCompositionStart);
  element.addEventListener('compositionend', onCompositionEnd);
  // A text no key types waits with the keys before it: a paste, a drop, and what an input method or the emoji picker writes at once.
  const onBeforeInput = (event: InputEvent): void => {
    // What is composed behind keys that wait joins them at its end (`onCompositionEnd`).
    if (running || writing || composesBehind !== null) {
      return;
    }
    const waits = event.inputType === 'insertFromPaste' ? waitingKeys.length > 0 || meetsUnsettled(null) : ['insertText', 'insertFromDrop'].includes(event.inputType) && !composing && holdsPress();
    if (waits && event.data !== null && event.cancelable) {
      event.preventDefault();
      // The browser puts a paste of several lines on the one line of an input.
      wait({ ...NO_KEY, pasted: element.localName === 'textarea' ? event.data : event.data.replace(/\r\n|[\r\n]/g, ' ') });
      return;
    }
    writeWaitingText();
  };
  element.addEventListener('beforeinput', onBeforeInput);
  element.addEventListener('input', onInput);
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('keyup', onKeyUp);
  doc.addEventListener('keydown', onKeyDownCapture, true);
  doc.addEventListener('pointerdown', onPointerDownCapture, true);
  doc.addEventListener('click', onDocumentClick, true);
  // What the keys that wait ask of the page. An application can change an Autocomplete's `Mode` later, and with it whether keys wait on
  // WebAssembly.
  const startQueue = (): void => {
    if (queues || (channel.synchronous && options.highlighted == null)) {
      return;
    }
    queues = true;
    submits = holdSubmits(element, { form: postingForm, behind: isBehind });
    setPointerBehindOwnKeys(element, holdPointer);
    stopPressGate = setPressGate(element, holdPress);
    removePressOwner = addPressOwner({
      element,
      choicePending: holdsPress,
      keysBehind: () => false,
      answered: () => true,
      opening: () => false,
      owns: () => false,
      awaits: (target) => {
        // An item in a row is a grid's cell. A cell of the application's own can begin a selection with its press.
        const inList = isInList(target);
        const control = closest(target, inList ? `${PRESSED_CONTROLS}, [role="gridcell"]` : PRESSED_CONTROLS) as ComboboxElement | null;
        return control !== null && (inList ? enterWaits() : control[ownWaitKey] !== true || options.insidePopup === true);
      },
      // What an application's own control does is C#'s to say. Clear and an item have asked already.
      pressed: () => {
        if (answered()) {
          valueChanges('reported');
        }
      },
      whenAnswering: (callback) => channel.whenAnswering(callback),
    });
    MOVES.forEach((type) => doc.addEventListener(type, onPersonMoves, true));
    doc.addEventListener('focusin', onDocumentFocusIn, true);
  };
  startQueue();
  // A chip's arrow key opened the popup and focused an input that had not mounted yet (ComboboxChip.tsx); it takes the focus
  // as it attaches.
  if (initial.focusOnAttach) {
    element.focus();
  }
  // ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the text typed before this handle, told to C# as Base UI would have
  // heard of it. The keys that wait for this handle wait for it too. Where the person has gone on, the popup a typed text opened in Base UI
  // has closed since.
  if (hasEarlyInput(element)) {
    queueMicrotask(() => {
      const { value: last, selectionStart: from, selectionEnd: to } = element;
      const texts = takeEarlyTexts(element);
      texts.forEach(({ text, event }, index) => {
        // On WebAssembly C# answers inside the report; the person has typed on by then.
        if (index === texts.length - 1 && element.value !== last) {
          element.value = last;
          element.setSelectionRange(from, to);
        }
        // React's value tracker: an event that leaves the text as it was is no change.
        if (text === reportedText) {
          return;
        }
        if (activeElement(doc) === element || !isTypedInput(event, false)) {
          takeText(text, event);
        } else {
          seq = ++inputSeqs;
          report(text, true, false, event, false, { closed: true });
        }
      });
    });
  }

  return {
    update(optionsJson: string, references?: TwinReferences) {
      const wasOpen = options.open;
      options = parseOptions<ComboboxOptions>(optionsJson);
      startQueue();
      shownExpanded = options.open === true && element.getAttribute('aria-expanded') === 'true';
      shownOpen = options.mounted === true && (shownOpen || isOpenAt(element));
      if ((options.inputAck ?? 0) >= seq) {
        stopTextWatch?.();
        stopTextWatch = null;
      }
      if (openPending && !options.open) {
        if ((options.inputAck ?? 0) >= openingSeq) {
          openPending = false;
          expectListOpen(element, 'declined');
        } else if (wasOpen) {
          // The close of an earlier text (a Backspace that emptied the input), with the next letter already typed: C# has that
          // letter's open still to decide, and the keys after the letter are its popup's (the review of 2026-12-17).
          expectListOpen(element, true, options.autoHighlight != null, true);
        }
      } else if (isMounted() && (options.inputAck ?? 0) >= openingSeq) {
        // Not before the page shows the popup: the update can come ahead of the batch that does. Nor before C# answered the
        // text: the popup shown can be an earlier text's, which the next one closed.
        openPending = false;
      }
      const acts = listHighlightActs(element);
      if (options.open && (options.inputAck ?? 0) >= seq) {
        expectListOpen(element, 'answered');
      }
      const moved = listHighlightActs(element) !== acts;
      if (options.open && answered()) {
        // The application refused the Escape's close, so an Enter is the open list's again.
        escaped = false;
      }
      if (!options.open && (options.inputAck ?? 0) >= openingSeq) {
        endEarlyEscape();
        if (left === null && !isOpenForEscapeAt(element)) {
          dropAwaitedFocusOut(element);
        }
      }
      // ComboboxItem.tsx:150-158, AriaCombobox.tsx:945-948: an item press of a root that submits on item click submits, once
      // its selection rendered (which this update follows), the hidden validation input's form, else the input's.
      const submit = options.submitRevision ?? 0;
      hidden = resolveReference<HTMLInputElement>(references, options.submitFormElement);
      if (submit !== lastSubmit) {
        lastSubmit = submit;
        const form = postingForm();
        if (submits !== null) {
          submits.submit((request) => request());
        } else if (form && typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        }
      }
      if (composesBehind === null) {
        writeValue();
      }
      if (waitingKeys.length === 0) {
        if (options.open !== true && options.mounted !== true) {
          escapeCloses = false;
        }
        if (!awaitsEnter() && answered() && !valueAwaited()) {
          stopWaitBound?.();
          stopWaitBound = null;
        }
      }
      if (answered()) {
        itemClicks = [];
      }
      if (navigationKeys.length > 0 || heldEnters.length > 0) {
        reconcileKeys(moved);
      }
      runWaitingKeys();
      leaveBehindKeys();
      submits?.settle();
    },
    showsClicked(number: number) {
      const click = itemClicks.find((each) => each.number === number);
      return click?.item.isConnected && saysOf(click.item) === click.says ? 'yes' : null;
    },
    dispose() {
      submits?.dispose();
      itemClicks = [];
      navigationKeys = [];
      navigatedItems = null;
      heldEnters = [];
      // Chips without a `@key` can take the input with them.
      dropKeys();
      stopPressEnd();
      ownerWindow(element).cancelAnimationFrame(looking);
      stopTextWatch?.();
      stopWaitBound?.();
      stopOwnKeyHold();
      stopExitHold?.();
      stopPressGate?.();
      removePressOwner?.();
      delete (element as ComboboxElement)[pressGateKey];
      delete (element as ComboboxElement)[removalGateKey];
      delete (element as ComboboxElement)[behindKey];
      setCloseBehindOwnKeys(element, null);
      setPointerBehindOwnKeys(element, null);
      left = null;
      closeBehind = null;
      delete (element as ComboboxElement)[waitEndKey];
      delete (element as ComboboxElement)[valueChangeKey];
      expandedObserver.disconnect();
      highlightObserver.disconnect();
      element.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('compositionstart', onCompositionStart);
      element.removeEventListener('compositionend', onCompositionEnd);
      element.removeEventListener('beforeinput', onBeforeInput);
      element.removeEventListener('input', onInput);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('keyup', onKeyUp);
      doc.removeEventListener('keydown', onKeyDownCapture, true);
      doc.removeEventListener('pointerdown', onPointerDownCapture, true);
      doc.removeEventListener('click', onDocumentClick, true);
      MOVES.forEach((type) => doc.removeEventListener(type, onPersonMoves, true));
      doc.removeEventListener('focusin', onDocumentFocusIn, true);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The popup's and the list's handles
// ---------------------------------------------------------------------------------------------------------------

function attachPopup(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  const doc = element.ownerDocument;

  // ComboboxPopup.tsx:90-98: focus landing on the list or the popup itself goes back to the input, except after a touch open.
  const onFocusIn = (event: FocusEvent): void => {
    if (options.touchOpened || !options.inputId) {
      return;
    }
    const target = getTarget(event) as Element | null;
    const list = options.listId ? doc.getElementById(options.listId) : null;
    if (target === element || (list !== null && contains(list, target))) {
      doc.getElementById(options.inputId)?.focus();
    }
  };

  // CMB-STR-07: the end dismiss button, found by the id C# rendered it with.
  const onDocumentClick = (event: MouseEvent): void => {
    const target = getTarget(event) as Element | null;
    if (options.dismissId && target?.id === options.dismissId) {
      channel.report('OnDismiss', eventInfo(event));
    }
  };

  element.addEventListener('focusin', onFocusIn);
  doc.addEventListener('click', onDocumentClick, true);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
    },
    dispose() {
      element.removeEventListener('focusin', onFocusIn);
      doc.removeEventListener('click', onDocumentClick, true);
    },
  };
}

function itemOf(list: HTMLElement, target: EventTarget | null): HTMLElement | null {
  // A script can send an event to the document itself.
  let node = isElement(target) ? target : null;
  while (node && node !== list) {
    const role = node.getAttribute('role');
    if (role === 'option' || role === 'gridcell') {
      return node as HTMLElement;
    }
    node = node.parentElement;
  }
  return null;
}

function attachList(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let pointerDownItem: Element | null = null;

  // ComboboxItem.tsx:146-185: the item keeps the focus on the input (pointerdown and mousedown defaults); a mouseup on a
  // highlighted item that the press did not start on is a drag-select release, which clicks it.
  const onPointerDown = (event: PointerEvent): void => {
    const item = itemOf(element, getTarget(event));
    if (!item) {
      return;
    }
    if (event.isPrimary) {
      pointerDownItem = item;
    }
    event.preventDefault();
  };

  const onMouseDown = (event: MouseEvent): void => {
    if (itemOf(element, getTarget(event))) {
      event.preventDefault();
    }
  };

  const onMouseUp = (event: MouseEvent): void => {
    const item = itemOf(element, getTarget(event));
    if (!item) {
      return;
    }
    const startedOnItem = pointerDownItem === item;
    pointerDownItem = null;
    if (options.disabled || options.readOnly || event.button !== 0 || startedOnItem || !item.hasAttribute('data-highlighted')) {
      return;
    }
    if (item.hasAttribute('data-disabled')) {
      return;
    }
    item.click();
  };

  // CMB-PTR-05 (AriaCombobox.tsx:885-892): a press inside an `<a href>` is the link's. This listener runs before Blazor's
  // delegated one, so C# reads the press before the click's selection, and its end after the click was dispatched.
  const onClick = (event: MouseEvent): void => {
    const target = getTarget(event) as Element | null;
    if (!itemOf(element, target)) {
      return;
    }
    const href = closest<HTMLAnchorElement>(target, 'a')?.getAttribute('href');
    if (!href) {
      return;
    }
    channel.report('OnItemLinkPress', { href });
    setTimeout(() => channel.report('OnItemLinkPress', { href: null }), 0);
  };

  // ComboboxList.tsx:83-99: the list's own Enter clicks the highlighted item, attributed to the keydown as the input's is
  // (parts.ts:46-58); with no highlight the keydown is left to the form. The item is an option, or a gridcell in grid mode
  // (audit F8, 2026-12-01: Base UI clicks the active index whatever its role).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (options.disabled || options.readOnly || event.key !== 'Enter') {
      return;
    }
    const item = element.querySelector('[role="option"][data-highlighted], [role="gridcell"][data-highlighted]');
    if (!(item instanceof HTMLElement)) {
      return;
    }
    stopEvent(event);
    channel.report('OnSelectionEvent', { event: eventInfo(event) });
    item.click();
    channel.report('OnSelectionEvent', { event: null });
  };

  element.addEventListener('pointerdown', onPointerDown, true);
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('mouseup', onMouseUp);
  element.addEventListener('click', onClick);
  element.addEventListener('keydown', onKeyDown);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
      if (!options.open) {
        pointerDownItem = null;
      }
    },
    dispose() {
      element.removeEventListener('pointerdown', onPointerDown, true);
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('mouseup', onMouseUp);
      element.removeEventListener('click', onClick);
      element.removeEventListener('keydown', onKeyDown);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The keys a Trigger keeps for the input inside its popup (the Combobox audit's F6; ADR 01 Amendments 2026-12-02)
// ---------------------------------------------------------------------------------------------------------------

// Base UI's focus manager focuses the input inside the popup in the open's commit (ComboboxPopup.tsx:110-117, the default
// initial focus of a press that is not a touch), so the keys typed right after a Trigger press go into it. The port's input
// exists once C#'s open renders, and takes the focus when the popup's focus manager attaches, after the portal's move: a
// round trip or more after the press on Server, the open's render and attaches on WebAssembly. Meanwhile the trigger keeps
// the keys the input and its list act on, prevented and stopped (they are the input's, not the trigger's), and once the
// focus enters a text field inside the popup it replays them there, in order, as the keydowns and the text edits typing
// makes, so the input's own handling (its typed reports, their acknowledgement, the filter, the list's navigation and its
// held keys) runs as for typing.

/** The most keys that wait before the repeats of a key that carries no text no longer join them. */
const MAX_KEPT_KEYS = 64;

// The trigger's handle (PTR-02, PTR-03; ComboboxTrigger.tsx:96-100,177-233): a press that is not a touch focuses the input
// and, with the input outside the popup, keeps the focus there. A press while closed with the input inside the popup waits
// for its release once: a release away from the trigger, the popup and the list, and more than 5px outside the trigger's
// bounds, cancels the open (`cancel-open`). A release after the trigger left the document is ignored.
function attachTrigger(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel, initialReferences?: TwinReferences): TwinHandle {
  let options = initial;
  (element as ComboboxElement)[ownWaitKey] = true;
  let pointerType = '';
  let pendingRelease: ((event: MouseEvent) => void) | null = null;
  const doc = element.ownerDocument;
  const stopWaiting = (): void => {
    if (pendingRelease) {
      doc.removeEventListener('mouseup', pendingRelease);
      pendingRelease = null;
    }
  };

  // The keeping (the Combobox audit's F6): from a press, a keyboard activation or ArrowDown/ArrowUp that asks for the open
  // of a popup whose input is inside it (or of a root with no input registered), until the focus enters the popup or goes
  // anywhere else, Tab or another press (a toggle: Base UI's next press closes) ends it, the popup closes again, or the
  // bound passes.
  let keeping = false;
  let kept: KeptKey[] = [];
  let stopBound: (() => void) | null = null;
  // The codes of the kept keydowns whose keyup is still to come while the keeping lasts: it is the kept key's too (a Space
  // keyup clicks a button). Once the keeping ends a keyup goes where the focus is.
  const keptCodes = new Set<string>();
  // The bound's run of the kept keys on the trigger, which the keeping lets through.
  let releasing = false;
  // Whether an update showed the popup open while keeping: one that shows it closed again ends the keeping.
  let openSeen = false;
  // The press that started the keeping (its `mousedown`, or the `click` of a keyboard activation), and the watch of the
  // request it made, which C# answers once it ran it (`interactions`' `watchPressRequest`).
  let keptPress: Event | null = null;
  let stopWatching: (() => void) | null = null;
  // The key of the keyboard activation that started the keeping (Enter, Space): its auto-repeats are swallowed, not kept.
  let lastKeyDown: string | null = null;
  let activationKey: string | null = null;

  // The popup's open state at the start of the event: the trigger's `aria-expanded`, which C# renders in the open's batch,
  // before the options of its after-render update.
  const isClosedNow = (): boolean => {
    const expanded = element.getAttribute('aria-expanded');
    return expanded === null ? !options.open : expanded !== 'true';
  };
  const opensInputInside = (): boolean => options.insidePopup === true && !options.disabled && isClosedNow();
  const popupContains = (target: Element): boolean => {
    for (const id of [element.getAttribute('aria-controls'), options.popupId]) {
      const popup = id ? doc.getElementById(id) : null;
      if (popup !== null && contains(popup, target)) {
        return true;
      }
    }
    return false;
  };

  const stopKeeping = (): KeptKey[] => {
    const keys = kept;
    kept = [];
    keeping = false;
    openSeen = false;
    keptCodes.clear();
    stopBound?.();
    stopBound = null;
    stopWatching?.();
    stopWatching = null;
    if (keptPress !== null) {
      doc.removeEventListener(keptPress.type, onPressHandled);
      keptPress = null;
    }
    activationKey = null;
    doc.removeEventListener('focusin', onDocumentFocusIn, true);
    return keys;
  };

  // ADR 04 Amendments 2026-12-24, "a Tab or a press behind the keys a Combobox's trigger keeps": a Tab is kept with the keys before it, and
  // moves the focus from where they leave it; the keys behind it go where it leads.
  const isTab = (key: Pick<KeyboardEvent, 'key'>): boolean => key.key === 'Tab';
  const runKept = (target: HTMLElement, keys: readonly KeptKey[]): void => {
    const tab = keys.findIndex(isTab);
    runKeptKeys(target, tab < 0 ? keys : keys.slice(0, tab));
    if (tab >= 0) {
      runKeptKeysAtFocus(doc, keys.slice(tab));
    }
  };

  // A press behind kept keys waits until they have run, in the input too, whose choice closes the popup (`held-press`). The input the
  // last kept keys went to is asked only for a press that waits already.
  let ranIn: ComboboxElement | null = null;
  const removePressOwner = addPressOwner({
    element,
    choicePending: () => kept.length > 0,
    keysBehind: () => kept.length > 0,
    answered: () => true,
    opening: () => keeping || ranIn?.[behindKey]?.() === true,
    owns: (target) => contains(element, target),
    whenAnswering: (callback) => channel.whenAnswering(callback),
  });

  // ADR 04 Amendments 2026-12-24, "a submission waits for a letter that chooses on a closed ComboboxTrigger": in Base UI the hidden input has
  // the value once the letter's keydown is over (CMB-KEY-12). On Server C# answers the letter behind the renders its choice made.
  let hidden = resolveReference<HTMLInputElement>(initialReferences, initial.submitFormElement);
  let chosen: Delivery | null = null;
  let stopWatch = (): void => {};
  const submits = channel.synchronous ? null : holdSubmits(element, { form: () => hidden?.form ?? element.closest('form'), behind: () => chosen?.received === false });
  if (submits !== null) {
    hearListMatch(element, (report) => {
      chosen = report;
      stopWatch();
      stopWatch = channel.whenLost(report, () => {
        chosen = null;
      });
    });
  }

  // The kept keys run on the trigger, as they would have without the keeping, while it still has the focus: at C#'s answer
  // to a press whose open it ran without committing (the consumer canceled it), as Base UI's keys reach the closed
  // trigger's typeahead (CMB-KEY-12) and its ArrowDown at once; or past the bound, as `composite`'s held keys run, when no
  // answer or focus came (an open ArrowDown asked for, a Popup whose initial focus leaves it on the trigger).
  const releaseOnTrigger = (): void => {
    const keys = stopKeeping();
    releasing = true;
    try {
      runKept(element, keys);
    } finally {
      releasing = false;
    }
  };

  const startKeeping = (press: Event | null): void => {
    stopKeeping();
    ranIn = null;
    keeping = true;
    keptPress = press;
    stopBound = channel.whenAnswering(releaseOnTrigger);
    doc.addEventListener('focusin', onDocumentFocusIn, true);
    if (press !== null) {
      doc.addEventListener(press.type, onPressHandled);
    }
  };

  // The press's open goes to C# through the trigger's `interactions` handle, whose listeners on the trigger have run by the
  // time the press reaches the document, whatever order the handles attached in: the keeping watches the request the press
  // made (a frame after a mousedown, FLT-PTR-02), and a press that made none asked for no open, so the keeping ends at once.
  // A press stopped before the document leaves the keeping to its bound.
  function onPressHandled(event: Event): void {
    if (keptPress === null) {
      return;
    }
    doc.removeEventListener(keptPress.type, onPressHandled);
    if (!keeping || keptPress !== event) {
      keptPress = null;
      return;
    }
    keptPress = null;
    stopWatching = watchPressRequest(event, (open) => {
      stopWatching = null;
      if (!open) {
        releaseOnTrigger();
      }
    });
    if (stopWatching === null) {
      stopKeeping();
    }
  }

  // The focus enters the popup: the kept keys go where the popup's initial focus put it, as Base UI's keys would: the input
  // by default, the popup element when the root renders no input. The replay runs once the focus move's own work is done,
  // before any later key, on the element focused then, so it follows the popup's hand-over of a focus on itself or its list
  // to the input (CMB-FOC-04). A focus anywhere else drops the keys.
  function onDocumentFocusIn(event: FocusEvent): void {
    const target = getTarget(event) as Element | null;
    if (target === null || target === element) {
      return;
    }
    const keys = stopKeeping();
    if (keys.length === 0 || !popupContains(target)) {
      return;
    }
    queueMicrotask(() => {
      const focused = activeElement(doc);
      if (isHTMLElement(focused) && popupContains(focused)) {
        ranIn = focused;
        runKept(focused, keys);
      }
    });
  }

  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (releasing || isKeyless(event)) {
      return;
    }
    if (!event.repeat) {
      lastKeyDown = event.key;
    }
    if (!keeping) {
      // ComboboxTrigger.tsx:247-256: the key asks for the open (onKeyDown below); the keys after it are the input's. One that waits for the
      // list's script asks for it when it comes again.
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && opensInputInside() && !isBeforeList(element)) {
        startKeeping(null);
      }
      return;
    }
    // The held activation key's auto-repeat: Base UI's next keydowns of it reach the focused input only after the user
    // presses it again; the repeat neither acts on the trigger (a second toggle) nor joins the kept keys.
    if (event.repeat && event.key === activationKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const kind = isTab(event) ? behindEscapeKindOf(event) : keptKindOf(event);
    if (kind === 'leave') {
      stopKeeping();
      return;
    }
    if (kind === 'pass') {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    keptCodes.add(event.code || event.key);
    if (kept.length < MAX_KEPT_KEYS || !event.repeat || Array.from(event.key).length === 1) {
      kept.push(keptKeyOf(event));
    }
  };
  const onKeyUpCapture = (event: KeyboardEvent): void => {
    if (keptCodes.delete(event.code || event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  // The press that asks for the open, read before the press handlers of `interactions` run (they may commit the open inside
  // the event on WebAssembly). A press while keeping is the next press, which closes.
  const onMouseDownCapture = (event: MouseEvent): void => {
    if (keeping) {
      stopKeeping();
      return;
    }
    if (event.button === 0 && pointerType !== 'touch' && opensInputInside()) {
      startKeeping(event);
    }
  };
  // A keyboard activation (Enter, Space) or a script's click: useClick toggles on a click with no pointer (CMB-KEY-11).
  const onClickCapture = (event: MouseEvent): void => {
    if (event.detail !== 0) {
      return;
    }
    if (keeping) {
      stopKeeping();
      return;
    }
    if (opensInputInside()) {
      startKeeping(event);
      activationKey = lastKeyDown === 'Enter' || lastKeyDown === ' ' ? lastKeyDown : null;
    }
  };

  const trackPointer = (event: PointerEvent): void => {
    pointerType = event.pointerType;
  };
  const onMouseDown = (event: MouseEvent): void => {
    if (options.disabled) {
      return;
    }
    if (pointerType !== 'touch') {
      const input = options.inputId ? doc.getElementById(options.inputId) : null;
      input?.focus();
      if (!options.insidePopup) {
        event.preventDefault();
      }
    }
    if (options.open || !options.insidePopup) {
      return;
    }
    stopWaiting();
    const onRelease = (release: MouseEvent): void => {
      pendingRelease = null;
      if (!element.isConnected) {
        return;
      }
      const target = getTarget(release) as Element | null;
      const popup = options.popupId ? doc.getElementById(options.popupId) : null;
      const list = options.listId ? doc.getElementById(options.listId) : null;
      if (contains(element, target) || contains(popup, target) || contains(list, target) || isMouseWithinBounds(release, element)) {
        return;
      }
      stopKeeping();
      channel.report('OnCancelOpen', eventInfo(release));
    };
    pendingRelease = onRelease;
    doc.addEventListener('mouseup', onRelease, { once: true });
  };
  // ComboboxTrigger.tsx:186-189: a blur into the popup is not a blur; any other is reported for the field.
  const onFocusOut = (event: FocusEvent): void => {
    const related = event.relatedTarget as Element | null;
    const popup = options.popupId ? doc.getElementById(options.popupId) : null;
    const list = options.listId ? doc.getElementById(options.listId) : null;
    if (contains(popup, related) || contains(list, related)) {
      return;
    }
    channel.report('OnBlur', eventInfo(event));
  };
  // ComboboxTrigger.tsx:247-256: ArrowDown or ArrowUp stops the key, asks for the open with list-navigation and focuses the
  // input (the trigger holds no list-navigation props; the input is the list's reference in both layouts).
  // A disabled trigger handles no keys: useButton.ts:116-119 returns first (ADR 04 Amendments 2026-11-10).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (options.disabled || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return;
    }
    stopEvent(event);
    channel.report('OnOpenRequest', eventInfo(event));
    (options.inputId ? doc.getElementById(options.inputId) : null)?.focus();
  };
  // The keys pressed before this handle wait for it (`interactions`); from now on the keeping is its own.
  const stopOwnKeyHold = setOwnKeyHold(element, () => false);
  element.addEventListener('pointerdown', trackPointer);
  element.addEventListener('pointerenter', trackPointer);
  element.addEventListener('mousedown', onMouseDownCapture, true);
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('click', onClickCapture, true);
  element.addEventListener('focusout', onFocusOut);
  element.addEventListener('keydown', onKeyDownCapture, true);
  element.addEventListener('keyup', onKeyUpCapture, true);
  element.addEventListener('keydown', onKeyDown);
  return {
    update(optionsJson: string, references?: TwinReferences) {
      options = parseOptions<ComboboxOptions>(optionsJson);
      hidden = resolveReference<HTMLInputElement>(references, options.submitFormElement);
      // A popup that opened and closed again before its input took the focus leaves the keys nowhere to go.
      if (keeping && options.open) {
        openSeen = true;
      } else if (keeping && openSeen) {
        stopKeeping();
      }
    },
    dispose() {
      stopWaiting();
      stopKeeping();
      stopOwnKeyHold();
      removePressOwner();
      if (submits !== null) {
        hearListMatch(element, null);
        stopWatch();
        submits.dispose();
      }
      keptCodes.clear();
      element.removeEventListener('pointerdown', trackPointer);
      element.removeEventListener('pointerenter', trackPointer);
      element.removeEventListener('mousedown', onMouseDownCapture, true);
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('click', onClickCapture, true);
      element.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('keydown', onKeyDownCapture, true);
      element.removeEventListener('keyup', onKeyUpCapture, true);
      element.removeEventListener('keydown', onKeyDown);
    },
  };
}

// The chips container's handle (KEY-07..10; ComboboxChip.tsx:39-129): the input press of its element, and the keys of its
// chips, found by id among the ids C# sends in order. The key toward the previous or next chip moves the focus there, or
// to the input past either end; Backspace and Delete report the chip's removal and focus the chip that takes its place, or
// the input; Enter, Space, a printable key and ArrowDown/ArrowUp (which also asks for the open) move the focus to the input.
function attachChips(element: ComboboxElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  element[chipIdsKey] = options.chipIds ?? [];
  const removals = (element[chipRemovalsKey] = new Map<string, ChipRemoval>());
  const press = attachInputPress(element, initial, channel, false);
  const doc = element.ownerDocument;
  // ComboboxChip.tsx:62-80, 107-113: Base UI focuses the chip that has the removed one's place once the removal is rendered. Without a
  // `@key` Blazor gives that chip another element, at once or a round trip later, and takes the last element away. So the focus goes to the
  // chip that says the same, until the page shows only the chips that are `left` or the person has moved on.
  let heir: ChipHeir | null = null;
  const heirOf = ({ says, place }: ChipHeir): HTMLElement | null => {
    const shown = chipIdsOf(element).map((id) => doc.getElementById(id)!);
    const distance = (chip: HTMLElement): number => Math.abs(shown.indexOf(chip) - place);
    const same = shown.filter((chip) => chip.textContent === says).sort((left, right) => distance(left) - distance(right));
    return same[0] ?? shown[Math.min(place, shown.length - 1)] ?? null;
  };
  const renders = new MutationObserver(() => {
    if (heir === null) {
      return;
    }
    const current = heir;
    const { focused } = current;
    const shown = shownChipsOf(element);
    const isDone = shown.length <= current.left;
    if (isDone) {
      stopFollowing();
    }
    // The browser leaves the focus nowhere as its element goes.
    if (doc.activeElement !== focused && (focused.isConnected || doc.activeElement !== doc.body)) {
      stopFollowing();
      return;
    }
    if (focused.isConnected && (focused.textContent === current.says || (!isDone && !shown.some((chip) => chip.textContent === current.says)))) {
      current.says = focused.textContent;
      return;
    }
    const chip = heirOf(current);
    current.focused = chip ?? focused;
    (chip ?? (options.inputId ? doc.getElementById(options.inputId) : null))?.focus();
  });
  // The person has left the chip, and may never see its removal where the application refused it. An element Blazor takes away can tell of its
  // focus while it is still in the page, so the look is behind the render.
  const onFocusOut = (): void => queueMicrotask(() => {
    if (heir !== null && heir.focused.isConnected && doc.activeElement !== heir.focused) {
      stopFollowing();
    }
  });
  const stopFollowing = (): void => {
    heir = null;
    renders.disconnect();
    element.removeEventListener('focusout', onFocusOut);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (options.disabled || options.readOnly || baseHandlerPrevented.has(event) || isKeyless(event)) {
      return;
    }
    const ids = chipIdsOf(element);
    let node = getTarget(event) instanceof Element ? (getTarget(event) as Element) : null;
    while (node && node !== element && !ids.includes(node.id)) {
      node = node.parentElement;
    }
    if (!node || node === element) {
      return;
    }
    const index = ids.indexOf(node.id);
    const [previousKey, nextKey] = chipNavigationKeys(options.rtl ?? false);
    let next: string | undefined = ids[index];
    if (event.key === previousKey) {
      event.preventDefault();
      next = index > 0 ? ids[index - 1] : undefined;
    } else if (event.key === nextKey) {
      event.preventDefault();
      next = index < ids.length - 1 ? ids[index + 1] : undefined;
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      // getIndexAfterChipRemoval (parts.ts:37-40) in the old order: the next chip, else the previous one.
      stopEvent(event);
      const { id, textContent: says } = node;
      const hasNext = index < ids.length - 1;
      const neighborId = ids[hasNext ? index + 1 : index - 1];
      const neighbor = neighborId === undefined ? null : doc.getElementById(neighborId)!;
      const taking: ChipHeir | null = neighbor && { says: neighbor.textContent, place: hasNext ? index : index - 1, left: ids.length - 1, focused: neighbor };
      const removal = channel.report('OnRemove', { chipId: id, event: eventInfo(event), ...chipPlaceOf(node) });
      removals.set(id, { delivery: removal, says });
      ((options.inputId ? doc.getElementById(options.inputId) : null) as ComboboxElement | null)?.[valueChangeKey]?.('reported');
      // A chip whose removal the connection lost is still there and takes the keys again.
      channel.whenUnanswered(removal, () => {
        if (removals.get(id)?.delivery === removal) {
          removals.delete(id);
        }
      });
      stopFollowing();
      if (taking !== null && shownChipsOf(element).length > taking.left) {
        heir = taking;
        renders.observe(element, { childList: true, characterData: true, subtree: true });
        element.addEventListener('focusout', onFocusOut);
      }
      // On WebAssembly the page shows the removal by now.
      next = (taking && (heir === null ? heirOf(taking) : taking.focused))?.id;
    } else if (event.key === 'Enter' || event.key === ' ') {
      stopEvent(event);
      next = undefined;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      stopEvent(event);
      channel.report('OnOpenRequest', eventInfo(event));
      next = undefined;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      next = undefined;
    }
    if (next === undefined) {
      (options.inputId ? doc.getElementById(options.inputId) : null)?.focus();
    } else {
      doc.getElementById(next)?.focus();
    }
  };
  element.addEventListener('keydown', onKeyDown);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
      element[chipIdsKey] = options.chipIds ?? [];
      for (const [id, { delivery }] of removals) {
        if (delivery.received) {
          removals.delete(id);
        }
      }
      press.update(optionsJson);
    },
    dispose() {
      stopFollowing();
      element.removeEventListener('keydown', onKeyDown);
      delete element[chipIdsKey];
      delete element[chipRemovalsKey];
      press.dispose();
    },
  };
}

// A chip with a consumer onkeydown or onmousedown (KEY-10, PTR-08; ComboboxChip.tsx:100-127 with mergeProps; ADR 04 Amendments
// 2026-11-11): the consumer's handler runs first, in `navigate` for a keydown and `press` for a mousedown (fallback `run`),
// and a stop verdict marks the event, which the Chips' key handling and press skip. On Server the event is reported and the
// handler runs a round trip late. The listener is the chip element's, so it hears a descendant's keydown that was not stopped.
function attachChip(element: HTMLElement, channel: TwinChannel): TwinHandle {
  const decide = (point: string, event: Event): void => {
    const verdict = channel.decide(point, event, 'run');
    if (!channel.lastDecisionWasSynchronous) {
      channel.report('OnChipEvent', eventInfo(event));
    }
    if (isStopVerdict(verdict)) {
      baseHandlerPrevented.add(event);
    }
  };
  const onKeyDown = (event: KeyboardEvent): void => decide(NAVIGATE_POINT, event);
  const onMouseDown = (event: MouseEvent): void => decide(PRESS_POINT, event);
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('mousedown', onMouseDown);
  return {
    update() {},
    dispose() {
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('mousedown', onMouseDown);
    },
  };
}

// A chip remove button's handle (PTR-07; ComboboxChipRemove.tsx:75-121): the press default, and a click or Enter/Space that
// asks the `remove` point (fallback stop). On Server the removal runs from the report; a stop verdict
// stops the click, or prevents and stops the key. The focus then moves to the input.
function attachChipRemove(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  (element as ComboboxElement)[ownWaitKey] = true;
  const doc = element.ownerDocument;
  const onMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };
  const remove = (event: Event, isKey: boolean): void => {
    if (options.disabled || options.readOnly) {
      return;
    }
    const input: ComboboxElement | null = options.inputId ? doc.getElementById(options.inputId) : null;
    const verdict = channel.decide(REMOVE_POINT, event, 'stop');
    if (!channel.lastDecisionWasSynchronous) {
      const request = { event: eventInfo(event), ...chipPlaceOf(element) };
      if (input?.[removalGateKey]?.(event, (number) => channel.report('OnRemove', { ...request, number })) !== true) {
        channel.report('OnRemove', request);
        input?.[valueChangeKey]?.('reported');
      }
    }
    if (isStopVerdict(verdict)) {
      if (isKey) {
        stopEvent(event);
      } else {
        event.stopPropagation();
      }
    }
    input?.focus();
  };
  const onClick = (event: MouseEvent): void => remove(event, false);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      remove(event, true);
    }
  };
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('click', onClick);
  element.addEventListener('keydown', onKeyDown);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
    },
    dispose() {
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('click', onClick);
      element.removeEventListener('keydown', onKeyDown);
    },
  };
}

// The input group's and the chips' press (PTR-08; combobox/utils/handleInputPress.ts): a press on the element, or on a
// descendant that is not interactive (nor, for the group, inside the chips container), keeps the focus off the element,
// focuses the input and reports the press, which opens the popup when the root opens on input click.
function attachInputPress(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel, ignoreChips: boolean): TwinHandle {
  let options = initial;
  const onMouseDown = (event: MouseEvent): void => {
    // ADR 04 Amendments 2026-11-10: the consumer's onMouseDown runs first, and its preventBaseUIHandler() skips the press
    // (handleInputPress.ts:9); on Server the point falls back to `run`.
    if (options.decidesPress && isStopVerdict(channel.decide(PRESS_POINT, event, 'run'))) {
      return;
    }
    // A nested chip's consumer onMouseDown vetoed the press in its own handle (handleInputPress.ts:14-16).
    if (baseHandlerPrevented.has(event)) {
      return;
    }
    const target = getTarget(event);
    const targetElement = target instanceof Element ? target : null;
    const doc = element.ownerDocument;
    if (targetElement !== element) {
      const chips = ignoreChips && options.chipsId ? doc.getElementById(options.chipsId) : null;
      if (contains(chips, targetElement) || isInteractiveElement(targetElement)) {
        return;
      }
    }
    event.preventDefault();
    if (options.disabled) {
      return;
    }
    const input = options.inputId ? doc.getElementById(options.inputId) : null;
    input?.focus();
    const press = (): void => {
      channel.report('OnInputPress', eventInfo(event));
    };
    if (channel.synchronous || (input as ComboboxElement | null)?.[pressGateKey]?.(press) !== true) {
      press();
    }
  };
  element.addEventListener('mousedown', onMouseDown);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
    },
    dispose() {
      element.removeEventListener('mousedown', onMouseDown);
    },
  };
}

// The clear button's press default (PTR-07): a press there keeps the focus where it is, so the input stays focused; a click
// that is not disabled or read-only moves the focus to the input (ComboboxClear.tsx:111), after C#'s clear is dispatched.
function attachPressDefault(element: HTMLElement, initial: ComboboxOptions): TwinHandle {
  let options = initial;
  const input = (): ComboboxElement | null => (options.inputId ? element.ownerDocument.getElementById(options.inputId) : null);
  // ComboboxClear.tsx:98-100: every press keeps the focus where it is.
  const onMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };
  const onClick = (): void => {
    if (options.disabled || options.readOnly) {
      return;
    }
    // The keys that still wait at the input would choose over the clear.
    input()?.[waitEndKey]?.();
    input()?.[valueChangeKey]?.('click');
    input()?.focus();
  };
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('click', onClick);
  return {
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
    },
    dispose() {
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('click', onClick);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The twin-facing entry
// ---------------------------------------------------------------------------------------------------------------

/**
 * Creates the `attach` entry for a platform, so the L3 titles inject Gecko's and Android's flags.
 * @param platform The platform flags the handles read.
 * @returns The `attach` function.
 */
export function createAttach(platform: Platform): typeof attach {
  return (elementOrId, optionsJson, twinReference, references, captures) => {
    const element = resolveElement(elementOrId, captures?.[0]) as ComboboxElement;
    const existing = element[handleKey];
    if (existing) {
      return existing;
    }
    const options = parseOptions<ComboboxOptions>(optionsJson);
    const channel = createTwinChannel(twinReference);
    let handle: TwinHandle;
    switch (options.part ?? INPUT_PART) {
      case INPUT_PART:
        handle = attachInput(element as HTMLInputElement, options, channel, platform, references);
        break;
      case POPUP_PART:
        handle = attachPopup(element, options, channel);
        break;
      case LIST_PART:
        handle = attachList(element, options, channel);
        break;
      case TRIGGER_PART:
        handle = attachTrigger(element, options, channel, references);
        break;
      case INPUT_GROUP_PART:
        handle = attachInputPress(element, options, channel, true);
        break;
      case CHIPS_PART:
        handle = attachChips(element, options, channel);
        break;
      case CHIP_REMOVE_PART:
        handle = attachChipRemove(element, options, channel);
        break;
      case CHIP_PART:
        handle = attachChip(element, channel);
        break;
      default:
        handle = attachPressDefault(element, options);
        break;
    }
    const owned: TwinHandle = {
      ...handle,
      dispose() {
        handle.dispose();
        delete element[handleKey];
      },
    };
    element[handleKey] = owned;
    return disposeOnLost(channel, owned);
  };
}

/**
 * Attaches a combobox part's handle.
 * @param elementOrId The element, or its id when the part has no element reference.
 * @param optionsJson The `ComboboxOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The references: the root's hidden input, where the input's own form can be another one.
 * @param captures The capture ids C# sends beside the element, which find it inside a shadow root.
 * @returns The handle with `update(optionsJson)` and `dispose()`; the live handle when the element is already attached.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  return createAttach(runtimePlatform)(elementOrId, optionsJson, twinReference, references, captures);
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
