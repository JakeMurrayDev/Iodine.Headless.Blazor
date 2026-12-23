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
import { expectListOpen, highlightListEdge, holdListKey, isListKeyHeld, keepHeldKeys, listHighlightActs, listHoldsKeys, listShownHighlight } from './composite';
import { activeElement, closest, contains, getTarget, isHTMLElement, isMouseWithinBounds, isScrollableY, platform as runtimePlatform } from './dom';
import { eventInfo } from './event-info';
import { dropReferenceFocusOut, noteReferenceFocusOut } from './focus-manager';
import {
  holdBehindEscape,
  isInteractiveElement,
  isOpenAt,
  isOpenForEscapeAt,
  keptKeyOf,
  keptKindOf,
  type KeptKey,
  PASSING_KEYS,
  runKeyDefault,
  runKeptKeys,
  setCloseWitness,
  submitImplicitly,
  watchPressRequest,
} from './interactions';
import type { Platform } from './platform';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  resolveReference,
  type DecisionPolicy,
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
  completion?: 'label' | null;
  highlighted?: number | null;
  open?: boolean;
  mounted?: boolean;
  rtl?: boolean;
  inputId?: string | null;
  touchOpened?: boolean;
  chipIds?: readonly string[] | null;
  index?: number;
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
  event: unknown;
}

const handleKey = Symbol('iodine.combobox.handle');

// The chips container's handle keeps its chips' ids, in order, on its element, where the input's handle reads them.
const chipIdsKey = Symbol('iodine.combobox.chipIds');

interface ComboboxElement extends HTMLElement {
  [handleKey]?: TwinHandle;
  [chipIdsKey]?: readonly string[];
}

function chipIdsOf(doc: Document, chipsId: string | null | undefined): readonly string[] {
  const chips = chipsId ? (doc.getElementById(chipsId) as ComboboxElement | null) : null;
  return chips?.[chipIdsKey] ?? [];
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

function attachInput(element: HTMLInputElement, initial: ComboboxOptions, channel: TwinChannel, platform: Platform): TwinHandle {
  let options = initial;
  let composing = false;
  let compositionText: string | null = null;
  // The text React's value tracker would hold during a composition: the one it began with, then each `input`'s.
  let trackedText = '';
  let lastRevision = initial.valueRevision ?? 0;
  let lastSubmit = initial.submitRevision ?? 0;
  let seq = 0;
  // The Autocomplete audit's F3 (2026-12-01): a typed, non-blank report asks C# for the open (ComboboxInput.tsx:248-258,
  // maybeOpenOnInput); until an update shows the popup mounted, an Escape is the open popup's in Base UI.
  let openPending = false;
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
  let navigationKeys: { readonly key: KeptKey; readonly seq: number }[] = [];
  // The list's items, by id, when the first kept arrow moved over them.
  let navigatedItems: string | null = null;
  // `pending`: the typed open was on its way; C# may answer without it, and the Enter is then the closed input's.
  let heldEnters: { readonly event: KeyboardEvent; readonly submits: boolean; readonly seq: number; readonly pending: boolean; readonly pointed: string | null }[] = [];
  // Ends the watch over the last text's report, which C# answers with `inputAck`; and the number of the last one it never will.
  let stopTextWatch: (() => void) | null = null;
  let forgottenSeq = 0;
  // Issue 550: a value C# committed while a text of the person's was unanswered, held back as it might answer that text; written
  // once the text turns out lost, as the app's, unless the person typed since.
  let withheld: string | null = null;
  const answeredSeq = (): number => Math.max(options.inputAck ?? 0, forgottenSeq);
  // The arrows run again here, which end at the input: its consumer's handlers and Blazor's had the originals.
  const replayedKeys = new WeakSet<Event>();

  // The second review of the fixes, 2026-12-16: an Enter chooses an item or closes the popup in its own commit in Base UI, and
  // the next key meets the input as it left it. On Server the Enter waits here or in the list, then C# runs it a round trip
  // later; an arrow pressed meanwhile ran before it, or moved over the list the Enter closes, and a later Enter chose the item
  // it reached; a letter typed meanwhile was the next query, which dropped the choice. So the keys after an Enter wait here, in
  // order, until it has run and C# has acknowledged it (`keyAck`, sent after the renders it caused), or past the bound.
  let behindEnter: KeptKey[] = [];
  // Ends that bound, which runs from the Enter's press and again from its report; `null` while no Enter is awaited.
  let stopEnterWait: (() => void) | null = null;
  // The last Enter, until the next text.
  let lastEnter: KeyboardEvent | null = null;
  // Whether the person selected all of the text behind that Enter.
  let selectedBehindEnter = false;
  // The number of the last Enter C# heard of, from the page's line; 0 before the first.
  let sentEnters = 0;
  // The keys behind an Escape before the typed open (ADR 04 Amendments 2026-12-21): Base UI opened the popup in the typed
  // change's handler, so the Escape closes it in its own commit and the next keys meet the closed input with the text the
  // close gave back. On Server C# runs that Escape (F3 below), and a key pressed meanwhile met the typed text: a Backspace
  // emptied it, which cleared a single value, and a letter joined it. Those keys wait behind it as behind an Enter, until C#
  // has acknowledged it and the input's update shows the text the close gives back (`closedTextBack`). The Escape's number,
  // or 0.
  let escapeAwaited = 0;
  let releasing = false;
  // Whether the last text was typed (autofill and a spelling correction highlight nothing), and the user's highlights before it.
  let lastTyped = false;
  // The text of the last report: the person's, which an Autocomplete's unmount gives back in place of its completion.
  let reportedText = initial.value ?? element.value;
  // The text C# gave the input at its last update with the popup unmounted: the label a single Combobox's unmount writes back.
  let restingText: string | null = initial.mounted ? null : reportedText;
  // Whether Escape was pressed after the last text: the open that text asked for is not what an Enter waits for then.
  let escapedSinceText = false;
  // Whether the page showed the popup open by the last update that said so: an `aria-expanded` of `false` is a close from there.
  let shownExpanded = false;
  let actsAtText = 0;
  // Whether the popup's list was on the page as the last text was typed.
  let listAtText = false;
  // The number of the last text that emptied the input and kept the list's highlight where it was (issue 541), or 0.
  let placeKeptAt = 0;
  // The review of issues 541, 544 and 545 (2026-12-21; settled by that fix, not by the owner, who may overturn it): in Base UI
  // a text's own commit decides what the next key meets. An Autocomplete's typed letter is completed there under autoHighlight
  // (AriaCombobox.tsx:1104-1113, AutocompleteRoot.tsx:90-105), so a Backspace shortens the completion; a text that empties
  // the input closes the popup there (ComboboxInput.tsx:296-306), so an arrow opens it again and Enter chooses what it
  // highlights. On Server both come a round trip or two later, and the keys typed between them met the letter alone, or the
  // list the text had closed, where Enter submitted the form. Those keys wait behind the text, as behind an Enter, until C#'s
  // acknowledgement brings the completion (the store's CompletionPending), or until the page shows the close: the numbers of
  // the last text that completes and of the last that closes, or 0.
  let completingSeq = 0;
  let closingSeq = 0;
  // Whether the keys behind such a letter went to the hold of an Escape among them, which waits for the typed text back.
  let escapedOnCompletion = false;
  // Whether an arrow moved the highlight since the last Escape or emptied text: its completion, which Base UI writes in the
  // arrow's commit, is a round trip away here, and a letter typed meanwhile met the text before it. Such a letter's own
  // completion is not waited for, so the keys behind it are not run on a text Base UI would not show. (The arrow's own label
  // is waited for since, `fillAwaited` below; whether the letter's completion can be waited for again is left open.)
  let navigatedSinceText = false;
  // The review of the issue 541, 544 and 545 fixes (2026-12-21; settled by that fix, not by the owner, who may overturn it): in
  // Base UI an arrow writes its item's label into the input of a root whose highlight fills it (AutocompleteRoot.tsx:90-105) in
  // the arrow's own commit, and the open an arrow on a closed popup asks for highlights its first item there too, so the keys
  // after the arrow edit that label. On Server the label comes once C# has heard of the highlight, a round trip or more after
  // the arrow, and after the open: the keys typed meanwhile edited the text before it, and Enter chose another item. On Server
  // the keys typed behind such an arrow wait, as behind an Enter, until the list shows the open and C# has answered the
  // highlight it shows (`highlighted`, sent with the text). Whether an arrow's label is awaited:
  let fillAwaited = false;
  // The keys behind such an arrow the list holds for its open, which it gives back here in order.
  let fillKeysInList = 0;

  const report = (text: string, typed: boolean, isComposing: boolean, event: Event, compositionEnd = false): void => {
    if (!isComposing) {
      seq = ++inputSeqs;
      reportedText = text;
      withheld = null;
      // Issue 541: a text emptied while the open an earlier one asked for is on its way does not take that open back. In Base
      // UI the popup is open by then, and only a root that does not open on an input press closes it (ComboboxInput.tsx:
      // 296-306), whose keys then meet the closed input as before.
      const stays = text !== '' || options.insidePopup === true || options.emptied !== 'close';
      const closes = typed && !stays && !options.inline && !escaped && (options.open === true || openPending || isOpenAt(element));
      const keepsOpen = typed && openPending && !options.open && !escaped && !options.inline && stays;
      // Under autoHighlight the open list keeps its highlight for an emptied text (AriaCombobox.tsx:1123-1189).
      const keepsPlace = typed && text.trim() === '' && options.open === true && !escaped && stays && options.autoHighlight != null;
      openPending = (typed && text.trim() !== '' && !options.readOnly && !options.disabled) || keepsOpen;
      placeKeptAt = keepsPlace || (keepsOpen && text.trim() === '' && options.autoHighlight != null) ? seq : 0;
      openingSeq = seq;
      completingSeq = typed && !channel.synchronous && options.completion === 'label' && !options.readOnly && text.trim() !== '' && !navigatedSinceText ? seq : 0;
      navigatedSinceText &&= text.trim() !== '';
      closingSeq = closes && !channel.synchronous ? seq : 0;
      escapedOnCompletion = false;
      escaped = false;
      lastEnter = null;
      lastTyped = typed;
      escapedSinceText = false;
      actsAtText = listHighlightActs(element);
      listAtText = isListRendered();
      // A text no key typed (a paste, an input method's) is there already, so the keys before it have nothing to act on.
      if (!releasing) {
        behindEnter = [];
        escapeAwaited = 0;
      }
      if (!channel.synchronous) {
        // The keys held for that open stay for an emptied text under autoHighlight, whose highlight stays where they move it
        // (AriaCombobox.tsx:1123-1189); a text with a query highlights its first item again, and without autoHighlight every
        // typed change clears the highlight (ComboboxInput.tsx:311-316).
        expectListOpen(element, keepsPlace ? 'kept' : openPending && !options.open, options.autoHighlight != null, keepsOpen && text.trim() === '' && options.autoHighlight != null);
      }
    }
    const payload: ComboboxInputChange = { text, typed, composing: isComposing, seq, event: eventInfo(event) };
    if (compositionEnd) {
      payload.compositionEnd = true;
    }
    const delivery = channel.report('OnInputChange', payload);
    if (!isComposing) {
      stopTextWatch?.();
      stopTextWatch = channel.whenUnanswered(delivery, forgetText);
    }
  };

  // The last text was lost with the connection, so no list of its items comes. The keys typed for that list are dropped, those
  // behind its Enter too, as a choice or a submission seconds later would meet a page nobody sees; the next ones act on what
  // the page shows. Only the text typed behind that Enter is still written, with the caret's moves: it is the person's.
  const forgetText = (): void => {
    stopTextWatch = null;
    forgottenSeq = seq;
    openPending = false;
    fillAwaited = false;
    fillKeysInList = 0;
    escapeAwaited = 0;
    heldEnters = [];
    expectListOpen(element, false);
    const keys = behindEnter;
    behindEnter = [];
    if (withheld !== null && !composing && keys.length === 0) {
      element.value = withheld;
      compositionText = null;
    }
    withheld = null;
    writeKeys(keys);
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

  const onCompositionStart = (): void => {
    // CMB-KEY-14: Android's keyboards report every word as composing, so composition is not tracked there.
    if (platform.os.android) {
      return;
    }
    composing = true;
    trackedText = element.value;
  };

  const onCompositionEnd = (event: Event): void => {
    if (!composing) {
      return;
    }
    composing = false;
    // React's onChange follows for an `input` whose text its tracker has not seen, and only onChange opens the popup. A text
    // committed with no `input` during the composition (Firefox sends it after the end) is therefore still to come.
    compositionText = element.value === trackedText ? trackedText : null;
    resetListScroll();
    // ComboboxInput.tsx:230-238: the composition's end only writes the text (the Combobox audit's F7, 2026-12-01).
    report(element.value, true, false, event, true);
  };

  const onInput = (event: Event): void => {
    // An `input` after compositionend (Firefox's, and at times Chromium's) that repeats the text of one before it is no change.
    if (!composing && compositionText !== null && element.value === compositionText) {
      compositionText = null;
      return;
    }
    compositionText = null;
    trackedText = element.value;
    const typed = isTypedInput(event, composing);
    // AriaCombobox.tsx:676-707 resets inside the handler, before the highlight its commit scrolls to; on WebAssembly the report
    // runs C#, and a restored highlight's scroll, before it returns, so the reset goes first (CMB-PTR-13).
    if (typed && !composing) {
      resetListScroll();
    }
    report(element.value, typed, composing, event);
  };

  // The number of an Enter sent to C#, which acknowledges it; WebAssembly has run it once the report returns.
  const numberEnter = (): number | undefined => {
    if (channel.synchronous) {
      return undefined;
    }
    sentEnters = ++enterNumbers;
    boundEnterWait();
    return sentEnters;
  };

  // Whether the last Enter has still to run, here or in the list, or C# to answer it.
  const awaitsEnter = (): boolean =>
    lastEnter !== null &&
    (heldEnters.some((held) => held.event === lastEnter) || isListKeyHeld(element, lastEnter) || (options.keyAck ?? 0) < sentEnters);

  // Whether the Escape before the typed open still waits: for C#, then for the text its close gives back, unless C# kept the
  // popup open.
  const awaitsEscape = (): boolean => {
    if (escapeAwaited !== 0 && (options.keyAck ?? 0) >= escapeAwaited && (options.open || closedTextBack())) {
      escapeAwaited = 0;
    }
    return escapeAwaited !== 0;
  };

  const boundEnterWait = (): void => {
    stopEnterWait?.();
    stopEnterWait = channel.whenAnswering(() => {
      stopEnterWait = null;
      lastEnter = null;
      completingSeq = 0;
      closingSeq = 0;
      fillAwaited = false;
      fillKeysInList = 0;
      escapeAwaited = 0;
      releaseBehindEnter();
    });
  };

  // Whether the keys typed behind the last text wait for its completion or for the close it asked for.
  const textAwaitsAnswer = (): boolean =>
    (completingSeq !== 0 && completingSeq === seq && answeredSeq() < seq)
    || (closingSeq !== 0 && closingSeq === seq && (answeredSeq() < seq || (options.open !== true && isOpenAt(element))));

  // Whether the keys typed behind the last arrow wait for its label: the open it asked for or the list's attach is to come, or
  // C# has not answered the highlight the list shows. A list the page shows closed has no label to wait for. Another arrow
  // moves from the highlight and an Enter chooses it, whatever the text: they wait only behind keys that wait.
  const fillAwaitedBy = (key: string, waiting: number): boolean =>
    (waiting + fillKeysInList > 0 || (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Enter')) && arrowAwaitsFill();
  const arrowAwaitsFill = (): boolean => {
    if (!fillAwaited) {
      return false;
    }
    const shown = listShownHighlight(element);
    const awaits = options.highlighted != null && shown !== undefined && (shown === 'opening' || ((shown !== null || isOpenAt(element)) && (shown ?? -1) !== options.highlighted));
    fillAwaited = awaits;
    return awaits;
  };

  // The keys behind such an arrow while its open or the list's attach is to come: the list holds them in order, with the keys
  // it holds for that open, and gives them back here once it attached or C# declined the open.
  const holdForFill = (event: KeyboardEvent): boolean => {
    const held =
      behindEnter.length === 0 &&
      listShownHighlight(element) === 'opening' &&
      holdListKey(element, event, () => {
        fillKeysInList = Math.max(0, fillKeysInList - 1);
        behindEnter.push(keptKeyOf(event));
        if (stopEnterWait === null) {
          boundEnterWait();
        }
        releaseBehindEnter();
      });
    if (held) {
      fillKeysInList += 1;
    }
    return held;
  };

  // Holds a key behind the last Enter, before any listener of the page hears it: a text edit, or a key the input or its list
  // acts on. Left and Right move the caret of an input, but the highlight of a grid.
  const holdBehindEnter = (event: KeyboardEvent): boolean => {
    if (
      releasing ||
      replayedKeys.has(event) ||
      getTarget(event) !== element ||
      !(awaitsEnter() || awaitsEscape() || escapeAwaitsText(behindEnter) || textAwaitsAnswer() || fillAwaitedBy(event.key, behindEnter.length))
    ) {
      return false;
    }
    const kind = keptKindOf(event);
    if (kind !== 'keep' && !(event.key.startsWith('Arrow') && element.getAttribute('aria-haspopup') === 'grid')) {
      // A shortcut, an input method's key or an arrow that moves the caret acts on the text at once, so the letters before it
      // have to be there. A modifier alone does nothing yet, and a Tab's focus-out writes them.
      if (kind === 'pass' && (event.isComposing || event.which === 229 || !PASSING_KEYS.has(event.key))) {
        writeBehindEnter();
        selectedBehindEnter ||= lastEnter !== null && event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey);
      }
      return false;
    }
    if (fillAwaited && holdForFill(event)) {
      event.stopImmediatePropagation();
      return true;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (behindEnter.length < MAX_KEPT_KEYS) {
      behindEnter.push(keptKeyOf(event));
    }
    if (stopEnterWait === null) {
      boundEnterWait();
    }
    return true;
  };

  // Writes the letters that wait behind an Enter as if none had waited, where the text is the value (Autocomplete). Elsewhere
  // they are the next query, which would undo the choice the Enter makes.
  const writeBehindEnter = (): void => {
    if (releasing || behindEnter.length === 0 || options.selection !== 'none') {
      return;
    }
    const keys = behindEnter;
    behindEnter = [];
    lastEnter = null;
    writeKeys(keys);
  };

  // Edits the text and moves the caret as the keys would have; an arrow up or down and Escape do neither.
  const writeKeys = (keys: readonly KeptKey[]): void => keys.filter(({ key }) => key !== 'Enter').forEach((key) => runKeyDefault(element, key));

  // Issue 540: an Escape among those keys, behind a letter among them, is the open popup's in Base UI, where the letter opened
  // it; run at once, it took back an open that had not come, and the letter stayed as the next query. It waits for C# to answer
  // the letter, and the keys behind it wait with it. The open C#'s render and relay show, for a text typed while no list was
  // on the page, is that answer: the input's own update comes a round trip later (decided by the owner 2026-12-20).
  const escapeAwaitsText = (keys: readonly KeptKey[]): boolean => keys[0]?.key === 'Escape' && answeredSeq() < seq && !openedForText();

  // The popup C# opened for the text typed last: its list is on the page, and was not as the text was typed.
  const openedForText = (): boolean => !listAtText && isListRendered() && element.getAttribute('aria-expanded') === 'true' && isOpenAt(element);

  // Runs the keys behind the last Enter as new keydowns once C# answered it, up to the next Enter that has to wait.
  const releaseBehindEnter = (): void => {
    if (
      releasing ||
      behindEnter.length === 0 ||
      awaitsEnter() ||
      awaitsEscape() ||
      escapeAwaitsText(behindEnter) ||
      textAwaitsAnswer() ||
      fillAwaitedBy(behindEnter[0]!.key, 0)
    ) {
      return;
    }
    const keys = behindEnter;
    behindEnter = [];
    releasing = true;
    try {
      while (
        keys.length > 0 &&
        !awaitsEnter() &&
        !awaitsEscape() &&
        !escapeAwaitsText(keys) &&
        !textAwaitsAnswer() &&
        !fillAwaitedBy(keys[0]!.key, 0) &&
        activeElement(doc) === element
      ) {
        const key = keys.shift()!;
        if (element.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true, composed: true }))) {
          runKeyDefault(element, key);
        }
        // The review of issues 541, 544 and 545 (2026-12-21; settled by that fix, not by the owner, who may overturn it): an
        // Escape run here, behind a letter whose completion the input now shows, starts the hold of the keys behind it on
        // Server. A letter first behind it would type at once, onto the completion the unmount takes back a round trip later,
        // where Base UI's unmount follows the close within a frame without an exit animation: the rest wait for that text.
        if (key.key === 'Escape' && keys.length > 0 && unmountWritesText() && holdBehindEscape(doc, keys.map((kept) => new KeyboardEvent('keydown', { ...kept })))) {
          escapedOnCompletion = true;
          keys.length = 0;
        }
      }
    } finally {
      releasing = false;
    }
    if (keys.length > 0 && (awaitsEnter() || awaitsEscape() || escapeAwaitsText(keys) || textAwaitsAnswer() || fillAwaitedBy(keys[0]!.key, 0))) {
      behindEnter = keys;
      if (stopEnterWait === null) {
        boundEnterWait();
      }
    }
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
    channel.report('OnSelectionEvent', { event: eventInfo(event) });
    item.click();
    channel.report('OnSelectionEvent', { event: null, number: numberEnter() });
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
    if (holdBehindEnter(event)) {
      return;
    }
    if (getTarget(event) === element && options.completion === 'label') {
      navigatedSinceText = (navigatedSinceText || event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.key !== 'Escape';
    }
    if (
      getTarget(event) === element &&
      !channel.synchronous &&
      options.highlighted != null &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      event.which !== 229
    ) {
      fillAwaited = true;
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
    if (event.key === 'Escape') {
      escapedSinceText = true;
    }
    if (event.key === 'Escape' && !(event === keyDownAtStart ? mountedAtStart : isMounted()) && openPending && !options.inline && element.value !== '') {
      // The Autocomplete audit's F3 (2026-12-01): on Server the typed open has not arrived; in Base UI it opened in the
      // change's handler, so this Escape closes the popup and keeps the text (CMB-DIS-02), and goes no further. C# closes the
      // popup when it is open by then, and runs the closed Escape's clear otherwise.
      event.stopPropagation();
      const number = numberEnter();
      channel.report('OnClear', { index: -1, pendingOpen: true, event: eventInfo(event), number });
      escapeAwaited = number ?? 0;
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
        channel.report('OnClear', { index: -1, event: eventInfo(event) });
      }
      if (isStopVerdict(verdict)) {
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'Backspace' && element.value === '' && options.multiple && options.hasValue && options.chipsId) {
      const rendered = chipIdsOf(doc, options.chipsId).length;
      channel.report('OnRemove', { index: rendered, event: eventInfo(event) });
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
      const last = chipIdsOf(doc, options.chipsId).at(-1);
      if (last !== undefined) {
        doc.getElementById(last)?.focus();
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
      selectedBehindEnter = false;
    }
    const pending = (!options.open || shownClosed) && !options.inline && openPending && !channel.synchronous;
    if (event.key === 'Enter' && answeredSeq() < seq && (pending || (options.open && isListShown()))) {
      // The F6 follow-up: the query's items have not rendered yet; the Enter waits for C#'s acknowledgement. So does one
      // pressed before the open the query asked for, which Base UI's Enter finds open.
      const submits = !event.defaultPrevented;
      stopEvent(event);
      const pointed = listHighlightActs(element) !== actsAtText ? element.getAttribute('aria-activedescendant') : null;
      heldEnters.push({ event, submits, seq, pending, pointed });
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

  // A held Enter once the list attached: with a highlight it clicks the item; without one it closes and, as it was
  // prevented while held, submits the form the way the browser's implicit submission would have.
  const replayEnter = (event: KeyboardEvent, submits: boolean): void => {
    if (!enterOnOpenList(event) && submits) {
      submitImplicitly(element);
    }
  };

  // The list holds an Enter until it can run it. The Enter comes before whatever takes the focus from the input next, a Tab
  // or a press elsewhere, so it still runs then.
  const holdEnter = (event: KeyboardEvent, replay: (open: boolean) => void): boolean => {
    const held = holdListKey(element, event, replay);
    if (held) {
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
      releaseBehindEnter();
    });

  // Keeps an Enter for an open that awaits C#. Where C# declines it, the Enter is the closed input's. The list hears of the open
  // ahead of this input when it is still on the page from the last one. A list that opens before C# has answered the text (an arrow
  // key asked for it after the focus had left and come back) can show the items of the text before, so the Enter waits on for
  // that answer, and goes with the text if the connection lost it.
  const holdEnterForOpen = (event: KeyboardEvent, submits: boolean): boolean => {
    const after = seq;
    return holdEnter(event, (open) => {
      if (!open && submits) {
        submitImplicitly(element);
      } else if (open && answeredSeq() < after) {
        heldEnters.push({ event, submits, seq: after, pending: false, pointed: element.getAttribute('aria-activedescendant') });
      } else if (open && isListRendered()) {
        replayEnter(event, submits);
      }
      releaseBehindEnter();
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
          submitImplicitly(element);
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
    const keys = navigationKeys.splice(0, shown || awaited ? count : navigationKeys.length).filter((kept) => kept.seq === ack);
    const itemsBefore = navigatedItems;
    if (navigationKeys.length === 0) {
      navigatedItems = null;
    }
    const first = options.autoHighlight === 'always' || (options.autoHighlight != null && element.value.trim() !== '');
    const activeId = element.getAttribute('aria-activedescendant');
    // An item the pointer had highlighted when the Enter was pressed is the one it chooses, unless the items have changed since. So is
    // the one an arrow reached that the list held until now (`moved`).
    const enter = heldEnters.find((held) => held.seq === ack);
    const pointed = enter?.pointed != null && enter.pointed === activeId && doc.getElementById(activeId) !== null;
    const chooses = first && (lastTyped || options.autoHighlight === 'always') && enter !== undefined && !pointed && !moved;
    if (shown && (keys.length > 0 || chooses)) {
      // Issue 541: the arrows after a text that kept the highlight's place moved on from it, as Base UI's do on the items the text
      // left; their place stands although the items changed under it.
      const kept = ack !== 0 && ack === placeKeptAt;
      if (first || !activeId || doc.getElementById(activeId) === null || (!kept && itemsBefore !== listItems())) {
        highlightListEdge(element, first ? 'first' : null, undefined);
        for (const { key } of keys) {
          const replay = new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true, composed: true });
          replayedKeys.add(replay);
          element.dispatchEvent(replay);
        }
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
    if (options.decidesKeyDown && isStopVerdict(channel.decide(NAVIGATE_POINT, event, 'run'))) {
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
    if ((options.inputAck ?? 0) >= after || !isListShown()) {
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
    navigationKeys.push({ key: keptKeyOf(event), seq: after });
  };

  // CMB-STR-07: the start dismiss button, found by the id C# rendered it with, while the popup is open and modal.
  const onDocumentClick = (event: MouseEvent): void => {
    const target = getTarget(event) as Element | null;
    if (options.dismissId && target?.id === options.dismissId) {
      channel.report('OnDismiss', eventInfo(event));
    }
  };

  // Issue 247 (design point 10c-4 (b) of M6 track 10, chosen by the user 2026-11-24; AUT-KEY-04, CMB-STA-21): a focus-out
  // while the popup has rendered open (the input's `aria-expanded`, which C# renders in the open's batch) is noted for its
  // focus manager, whose handle may not have attached yet (Server); the focus manager ignores the note while a live handle
  // manages this input.
  const onFocusOut = (event: FocusEvent): void => {
    // An Enter typed before the focus left chose its item first, as in Base UI, so the list still runs the keys it holds.
    const chooses = heldEnters.length > 0 || (lastEnter !== null && isListKeyHeld(element, lastEnter));
    selectedBehindEnter = false;
    // C# opens the popup for a typed text although the focus has left meanwhile: the note closes it, as in Base UI.
    writeBehindEnter();
    behindEnter = [];
    const opening = openPending && !channel.synchronous;
    // An Escape can no longer reach this input before its next report (the independent review, 2026-12-01).
    if (!chooses) {
      openPending = false;
      expectListOpen(element, false);
    }
    if (opening || element.getAttribute('aria-expanded') === 'true') {
      noteReferenceFocusOut(element, event);
    }
  };
  const onFocusIn = (): void => {
    dropReferenceFocusOut(element);
  };
  // An open that ends (canceled, or closed again) before a focus manager attached drops its note.
  const expandedObserver = new MutationObserver(() => {
    if (element.getAttribute('aria-expanded') !== 'true') {
      dropReferenceFocusOut(element);
    }
    if (behindEnter.length > 0) {
      releaseBehindEnter();
    }
  });
  expandedObserver.observe(element, { attributes: true, attributeFilter: ['aria-expanded'] });
  // The list shows another highlight, which C# may have answered already: the keys behind an arrow's label run then.
  const highlightObserver = new MutationObserver(() => {
    if (fillAwaited && behindEnter.length > 0) {
      releaseBehindEnter();
    }
  });
  highlightObserver.observe(element, { attributes: true, attributeFilter: ['aria-activedescendant'] });
  // Issue 543: the popup's unmount gives the input another text (an Autocomplete's typed text in place of its completion, a
  // multiple's typed text cleared) in this handle's update, which can trail the render that removed the popup, and with an
  // exit animation comes a round trip after the page shows the end. The keys held behind an Escape wait for that update, only
  // where the unmount writes another text. A single Combobox's unmount writes its value's label (ADR 04 Amendments
  // 2026-12-21, the keys behind an Escape before the typed open): C# knows that label, and the input takes for it the text it
  // showed closed, so it waits where the text differs from that, as after a letter typed.
  const unmountWritesText = (): boolean => {
    if (options.selection === 'none') {
      return element.value !== reportedText;
    }
    return options.multiple === true ? element.value !== '' : element.value !== restingText;
  };
  // The keys this input held behind a completing letter and handed to the Escape's hold wait for the text itself: the update
  // that says the popup unmounted can come before the one that clears the completion (the review of issues 541, 544 and 545).
  const closedTextBack = (): boolean => {
    if (unmountWritesText()) {
      return !escapedOnCompletion && !options.mounted;
    }
    escapedOnCompletion = false;
    return true;
  };
  // Base UI writes a single Combobox's label once the exit animation ends: a letter typed right behind the Escape meets the
  // typed text, and opens the popup again with it (the titles that type during a close animation).
  const stopCloseWitness = setCloseWitness(element, closedTextBack, () => options.selection === 'none' || options.multiple === true);
  element.addEventListener('focusout', onFocusOut);
  element.addEventListener('focusin', onFocusIn);
  element.addEventListener('compositionstart', onCompositionStart);
  element.addEventListener('compositionend', onCompositionEnd);
  // A paste or a drop by the pointer, which no key announces.
  element.addEventListener('beforeinput', writeBehindEnter);
  element.addEventListener('input', onInput);
  element.addEventListener('keydown', onKeyDown);
  doc.addEventListener('keydown', onKeyDownCapture, true);
  doc.addEventListener('click', onDocumentClick, true);
  // A chip's arrow key opened the popup and focused an input that had not mounted yet (ComboboxChip.tsx); it takes the focus
  // as it attaches.
  if (initial.focusOnAttach) {
    element.focus();
  }

  return {
    update(optionsJson: string, references?: TwinReferences) {
      const wasOpen = options.open;
      options = parseOptions<ComboboxOptions>(optionsJson);
      shownExpanded = options.open === true && element.getAttribute('aria-expanded') === 'true';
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
      if (!options.open && (options.inputAck ?? 0) >= openingSeq) {
        escaped = false;
      }
      // ComboboxItem.tsx:150-158, AriaCombobox.tsx:945-948: an item press of a root that submits on item click submits, once
      // its selection rendered (which this update follows), the hidden validation input's form, else the input's.
      const submit = options.submitRevision ?? 0;
      if (submit !== lastSubmit) {
        lastSubmit = submit;
        const hidden = resolveReference<HTMLInputElement>(references, options.submitFormElement);
        const form = hidden?.form ?? element.form;
        if (form && typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        }
      }
      const revision = options.valueRevision ?? 0;
      if (revision !== lastRevision && options.value != null) {
        lastRevision = revision;
        // During a composition the input keeps the composing text; its end reports the text, which supersedes this value.
        const next = composing ? null : resolveCommittedValue(seq, answeredSeq(), options.value, element.value);
        withheld = !composing && answeredSeq() < seq ? options.value : null;
        if (next !== null) {
          // The text an Enter chose comes a round trip later. Selected behind that Enter, it stays selected, so typing replaces
          // it; a selection from before the Enter ends with it, as in Base UI.
          const selected = selectedBehindEnter && activeElement(doc) === element && element.selectionStart === 0 && element.selectionEnd === element.value.length;
          selectedBehindEnter = false;
          element.value = next;
          if (selected) {
            element.select();
          }
          // React's tracker follows the write, so the text the composition ended on can be typed or pasted anew.
          compositionText = null;
        }
      }
      if (!options.mounted) {
        restingText = options.value ?? element.value;
      }
      if (!awaitsEnter() && !awaitsEscape()) {
        selectedBehindEnter = false;
      }
      // The bound of the wait stays while keys wait behind an arrow for a label that may never come.
      if (!awaitsEnter() && !awaitsEscape() && !(fillAwaited && behindEnter.length > 0)) {
        stopEnterWait?.();
        stopEnterWait = null;
      }
      if (navigationKeys.length > 0 || heldEnters.length > 0) {
        reconcileKeys(moved);
      }
      releaseBehindEnter();
    },
    dispose() {
      navigationKeys = [];
      navigatedItems = null;
      heldEnters = [];
      behindEnter = [];
      stopTextWatch?.();
      stopEnterWait?.();
      stopCloseWitness();
      expandedObserver.disconnect();
      highlightObserver.disconnect();
      element.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('compositionstart', onCompositionStart);
      element.removeEventListener('compositionend', onCompositionEnd);
      element.removeEventListener('beforeinput', writeBehindEnter);
      element.removeEventListener('input', onInput);
      element.removeEventListener('keydown', onKeyDown);
      doc.removeEventListener('keydown', onKeyDownCapture, true);
      doc.removeEventListener('click', onDocumentClick, true);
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
  let node = target as Element | null;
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

/** The most keys the trigger keeps; one more drops them all, as `composite`'s held keys do. */
const MAX_KEPT_KEYS = 64;

// The trigger's handle (PTR-02, PTR-03; ComboboxTrigger.tsx:96-100,177-233): a press that is not a touch focuses the input
// and, with the input outside the popup, keeps the focus there. A press while closed with the input inside the popup waits
// for its release once: a release away from the trigger, the popup and the list, and more than 5px outside the trigger's
// bounds, cancels the open (`cancel-open`). A release after the trigger left the document is ignored.
function attachTrigger(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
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

  // The kept keys run on the trigger, as they would have without the keeping, while it still has the focus: at C#'s answer
  // to a press whose open it ran without committing (the consumer canceled it), as Base UI's keys reach the closed
  // trigger's typeahead (CMB-KEY-12) and its ArrowDown at once; or past the bound, as `composite`'s held keys run, when no
  // answer or focus came (an open ArrowDown asked for, a Popup whose initial focus leaves it on the trigger).
  const releaseOnTrigger = (): void => {
    const keys = stopKeeping();
    releasing = true;
    try {
      runKeptKeys(element, keys);
    } finally {
      releasing = false;
    }
  };

  const startKeeping = (press: Event | null): void => {
    stopKeeping();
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
        runKeptKeys(focused, keys);
      }
    });
  }

  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (releasing) {
      return;
    }
    if (!event.repeat) {
      lastKeyDown = event.key;
    }
    if (!keeping) {
      // ComboboxTrigger.tsx:247-256: the key asks for the open (onKeyDown below); the keys after it are the input's.
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && opensInputInside()) {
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
    const kind = keptKindOf(event);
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
    if (kept.length >= MAX_KEPT_KEYS) {
      stopKeeping();
      return;
    }
    kept.push(keptKeyOf(event));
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
    update(optionsJson: string) {
      options = parseOptions<ComboboxOptions>(optionsJson);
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
  const press = attachInputPress(element, initial, channel, false);
  const doc = element.ownerDocument;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (options.disabled || options.readOnly || baseHandlerPrevented.has(event)) {
      return;
    }
    const ids = options.chipIds ?? [];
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
      channel.report('OnRemove', { index, event: eventInfo(event) });
      next = index < ids.length - 1 ? ids[index + 1] : index > 0 ? ids[index - 1] : undefined;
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
      press.update(optionsJson);
    },
    dispose() {
      element.removeEventListener('keydown', onKeyDown);
      delete element[chipIdsKey];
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
// asks the `remove` point (fallback stop) with the chip's index. On Server the removal runs from the report; a stop verdict
// stops the click, or prevents and stops the key. The focus then moves to the input.
function attachChipRemove(element: HTMLElement, initial: ComboboxOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  const doc = element.ownerDocument;
  const onMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };
  const remove = (event: Event, isKey: boolean): void => {
    if (options.disabled || options.readOnly) {
      return;
    }
    const verdict = channel.decide(REMOVE_POINT, event, 'stop');
    if (!channel.lastDecisionWasSynchronous) {
      channel.report('OnRemove', { index: options.index ?? -1, event: eventInfo(event) });
    }
    if (isStopVerdict(verdict)) {
      if (isKey) {
        stopEvent(event);
      } else {
        event.stopPropagation();
      }
    }
    (options.inputId ? doc.getElementById(options.inputId) : null)?.focus();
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
    channel.report('OnInputPress', eventInfo(event));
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
  const input = (): HTMLElement | null => (options.inputId ? element.ownerDocument.getElementById(options.inputId) : null);
  // ComboboxClear.tsx:98-100: every press keeps the focus where it is.
  const onMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };
  const onClick = (): void => {
    if (options.disabled || options.readOnly) {
      return;
    }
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
  return (elementOrId, optionsJson, twinReference, _references, captures) => {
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
        handle = attachInput(element as HTMLInputElement, options, channel, platform);
        break;
      case POPUP_PART:
        handle = attachPopup(element, options, channel);
        break;
      case LIST_PART:
        handle = attachList(element, options, channel);
        break;
      case TRIGGER_PART:
        handle = attachTrigger(element, options, channel);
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
      update: handle.update,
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
 * @param _references The references, which this module names none of.
 * @param captures The capture ids C# sends beside the element, which find it inside a shadow root.
 * @returns The handle with `update(optionsJson)` and `dispose()`; the live handle when the element is already attached.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  _references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  return createAttach(runtimePlatform)(elementOrId, optionsJson, twinReference, _references, captures);
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
