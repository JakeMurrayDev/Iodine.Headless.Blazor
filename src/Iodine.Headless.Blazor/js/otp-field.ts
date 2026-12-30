// The `otp-field` component module (ADR 04 §1; Amendments 2026-11-18, the scope cell, `edit` and variant (ii); Amendments
// 2026-11-19, design points 1–7 of M6 track 7, chosen by the user 2026-11-19; issue 278). One handle on the Root element
// (design point 6 (a)); the slots are found by the ids C# registered, in index order. Port of
// `otp-field/input/OTPFieldInput.tsx` (the per-slot handlers) and the DOM half of `root/OTPFieldRoot.tsx` (`focusInput`,
// `handleInputFocus`, `requestSubmit`). C# owns normalization and distribution: the module reports each edit once and
// writes the slot values C# answers.
import { decide } from './decide';
import { contains, getTarget, isKeyless, ownerWindow, platform as runtimePlatform, selectAll, trackComposition, writeTextValue } from './dom';
import type { CompositionTracker, Platform } from './dom';
import { eventInfo } from './event-info';
import type { EventInfo } from './event-info';
import { holdSubmits, isFieldKey, openReports, watchEventsBehind } from './held-submit';
import { createTwinChannel, disposeOnLost, parseOptions, resolveElement, keyedAttach } from './twin';
import type { DotNetTwin, TwinCaptures, TwinHandle, TwinOptions, TwinReferences } from './twin';

/** The decision point asked before an edit runs (fallback `run`); C#'s chain runs the request. */
export const EDIT_POINT = 'edit';
/** The decision point asked before a navigation key moves focus (fallback `run`). */
export const KEY_POINT = 'key';
/** The decision point asked before a slot's `mousedown` focuses it (fallback `run`). */
export const PRESS_POINT = 'press';
/** The decision point asked before a focus is reported (fallback `run`). */
export const FOCUS_POINT = 'focus';
/** The decision point asked before a blur is reported (fallback `run`). */
export const BLUR_POINT = 'blur';

/** A focus move C# asks for: focus and select a slot, once per revision. Mirrors `OtpFieldFocusRequest`. */
export interface OtpFieldFocusRequest {
  index: number;
  revision: number;
}

/** The options of the handle on a one-time code field's root. Mirrors `OtpFieldOptions` in C#. */
export interface OtpFieldOptions extends TwinOptions {
  /** The slots' ids, in index order. */
  slots: string[];
  /** The number of slots. */
  length: number;
  /** The committed, normalized value; slot i shows its code unit i. */
  value: string;
  /** The revision of the last edit report C# applied. */
  revision: number;
  /** An update that rolls back an optimistic act, applied even when older than the module's last act. */
  rollback?: boolean;
  /** The slot in the tab order. */
  activeIndex: number;
  /** A focus move to perform once. */
  focus?: OtpFieldFocusRequest;
  disabled?: boolean;
  readOnly?: boolean;
  rtl?: boolean;
  /** Whether a typed character the slot pattern accepts is written and advanced at once (variant (ii)). */
  optimistic?: boolean;
  /** The validation type's single-character pattern. */
  slotPattern?: string;
  /** Each increase submits the owning form once. */
  submitRevision: number;
  /** The completed code that submit posts; the value can be another by then. */
  submitValue?: string | null;
  /** The id of the form that owns the field. */
  form?: string;
  /** The decision points C# answers besides `edit`. */
  points?: string[];
  /** Whether the development warnings need the module's reports. */
  developmentChecks?: boolean;
}

/** The keys, besides characters, that change the code or move between its slots. */
const EDIT_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** The characters of a pasted text C# hears of on Server: Blazor closes the connection at a message over 32 KB. */
const LONGEST_PASTE = 4_000;

/** The kinds of edit the module reports. */
export type OtpFieldEditKind = 'input' | 'paste' | 'backspace' | 'delete' | 'clear';

/** A navigation key's move: one slot back or on, to the first slot, or to the end target. */
export type OtpFieldMove = 'previous' | 'next' | 'first' | 'end';

/** The payload of `OnEdit` and `OnEditHandover`. Mirrors `OtpFieldEditReport`. */
export interface OtpFieldEditReport {
  index: number;
  kind: OtpFieldEditKind;
  raw: string;
  advanced: boolean;
  /** Whether an edit before this one was unanswered, so the key was not judged by the slot's character. */
  open?: boolean;
  /** Whether the edit belongs to the slot C# moves focus to for the edit before it, not to `index`. */
  follows?: boolean;
  /** The navigation keys pressed between that edit and this one, which start from that slot. */
  moves?: OtpFieldMove[];
  revision: number;
  event: EventInfo;
}

/** The payload of `OnFocus`. */
export interface OtpFieldFocusReport {
  index: number;
  event: EventInfo;
}

/** The payload of `OnBlur`. */
export interface OtpFieldBlurReport {
  index: number;
  outside: boolean;
  event: EventInfo;
}

/** The payload of `OnPasteUnreadable`. */
export interface OtpFieldPasteUnreadableReport {
  index: number;
}

/**
 * Creates the `attach` entry for a platform, so the L3 titles inject Android's flags (OTP-KEY-22, OTP-KEY-23: Android commits
 * every change during a composition). The `combobox` module's seam; the Tabs, ScrollArea and OtpField audit of 2026-12-01, F8.
 * @param platform The platform flags the handle reads.
 * @returns The `attach` function.
 */
export function createAttach(platform: Platform): typeof attach {
  return (elementOrId, optionsJson, twinReference, references, captures) =>
    attachWith(platform, elementOrId, optionsJson, twinReference, references, captures);
}

/**
 * Attaches the module to a one-time code field's root.
 * @param elementOrId The root element, or its id.
 * @param optionsJson The JSON of the options.
 * @param twinReference The root's twin.
 * @param references Unused.
 * @param captures The capture id of a root rendered by a substitute.
 * @returns The handle.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  return attachWith(runtimePlatform, elementOrId, optionsJson, twinReference, references, captures);
}

function attachWith(
  platform: Platform,
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  _references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const root = resolveElement(elementOrId, captures?.[0]);
  const twin = createTwinChannel(twinReference);
  const listenRoot = root.getRootNode() as Document | ShadowRoot;
  let options = parseOptions<OtpFieldOptions>(optionsJson);
  let disposed = false;

  // What the module shows: the committed value C# sent last, or the value an optimistic act wrote ahead of it.
  let value = options.value;
  // The revision rule (ADR 04 Amendments 2026-11-18, decision 6): every edit report carries the next revision, and an
  // update older than the last act is ignored unless it rolls back (design point 4 (a)). An act is an edit that changed the
  // page before C# answered: an optimistic write, or text the browser wrote into a slot. A stopped key or a prevented paste
  // is none, so the answers to earlier edits keep arriving while such presses continue (the Tabs, ScrollArea and OtpField
  // audit of 2026-12-01, F1). `lastEdit` is the last report C# will answer: a focus request first carried by an update older
  // than it answers an earlier edit, and the later edit decides focus instead (audit F3).
  let revision = options.revision;
  let lastAct = options.revision;
  let lastEdit = options.revision;
  let appliedFocus = options.focus?.revision ?? 0;
  let appliedSubmit = options.submitRevision;
  let focusedIndex = -1;
  let reportedFocus = false;
  // The edits the module leaves to C# (a controlled or custom-normalized field, a paste, Delete): Base UI moves focus inside
  // the event, so the next key reaches the next slot; on Server focus moves with the answer, a round trip later (settled by
  // the release-readiness work 2026-12-16, the owner may overturn it). Until then the next edit follows the open one, and C#
  // makes it at the slot that edit's focus goes to. `openEdit` is the revision of the last edit left to C#, 0 once answered;
  // `answered` the last revision C# echoed; `heldFocus` the element focused after the last edit: a person who moved focus
  // since chose the slot of the next edit, and the answer leaves focus there. `openMoves` are the navigation keys pressed
  // since the last edit: they start from a slot only the answer names, so they run after it, or go with the next edit.
  let openEdit = 0;
  let answered = options.revision;
  let heldFocus: Element | null = null;
  let openMoves: OtpFieldMove[] = [];
  let slotPattern = compilePattern(options.slotPattern);

  // OTP-KEY-21..23 (OTPFieldInput.tsx:73-76,189-199): one tracker per slot from `dom`; a slot composes only off Android.
  const trackers = new Map<HTMLInputElement, CompositionTracker>();

  const lookup = (id: string): HTMLInputElement | null => {
    const found = (listenRoot as Document).getElementById?.(id) ?? null;
    return found instanceof ownerWindow(root).HTMLInputElement ? found : null;
  };
  const slots = (): HTMLInputElement[] => options.slots.map(lookup).filter((slot): slot is HTMLInputElement => slot !== null);
  const indexOf = (target: EventTarget | null): number => {
    if (!(target instanceof ownerWindow(root).HTMLInputElement) || !contains(root, target)) {
      return -1;
    }
    return options.slots.indexOf(target.id);
  };
  const slotValue = (index: number) => value[index] ?? '';
  const lastIndex = () => Math.max(options.length - 1, 0);
  const asks = (point: string) => options.points?.includes(point) === true;
  // The slots whose `compositionend` the module has handled: their trackers still say composing until the event reaches
  // the slot (the capture listener runs first), but an update that arrives inside the commit's decision, or in the
  // microtasks after it, must rewrite them. A slot leaves the set on its next `compositionstart`.
  const ended = new Set<HTMLInputElement>();
  const composing = (slot: HTMLInputElement) => !ended.has(slot) && !platform.os.android && trackers.get(slot)?.composing() === true;

  const syncTrackers = () => {
    const current = new Set(slots());
    for (const [slot, tracker] of trackers) {
      if (!current.has(slot)) {
        tracker.dispose();
        trackers.delete(slot);
      }
    }
    for (const slot of current) {
      if (!trackers.has(slot)) {
        trackers.set(slot, trackComposition(slot));
      }
    }
  };

  // OTP-FOC-01, OTP-FOC-02, design point 5 (a): the roving tab stop, written with every focus move after attach.
  const writeTabStops = () => {
    const all = slots();
    const active = focusedIndex >= 0 ? Math.min(focusedIndex, lastIndex()) : Math.min(value.length, options.length - 1);
    all.forEach((slot, index) => {
      slot.tabIndex = index === active ? 0 : -1;
    });
  };

  // OTP-DOM-08, OTP-KEY-17: slot i shows the value's code unit i; an ignored or cancelled edit is restored here, the empty
  // slot included. A composing slot keeps the IME's text. A focused slot that is rewritten is selected again, as Base UI
  // selects the restored slot (OTPFieldInput.tsx:126-129).
  const writeSlots = () => {
    const focused = listenRoot.activeElement;
    slots().forEach((slot, index) => {
      if (!composing(slot) && writeTextValue(slot, slotValue(index)) && slot === focused) {
        selectAll(slot);
      }
    });
  };

  // OTPFieldRoot.tsx:164-169 `focusInput`: clamped to the rendered slots (§16 item 11), then focused and selected.
  const focusInput = (index: number) => {
    const all = slots();
    const target = all[Math.min(Math.max(index, 0), Math.max(all.length - 1, 0))];
    if (target) {
      target.focus();
      selectAll(target);
    }
    heldFocus = listenRoot.activeElement;
  };
  // A slot the person chose, by a key or a press; it may be the focused one.
  const chooseSlot = (index: number) => {
    focusInput(index);
    heldFocus = null;
    openMoves = [];
  };
  const move = (index: number, to: OtpFieldMove) => {
    const last = lastIndex();
    switch (to) {
      case 'previous':
        return Math.max(0, index - 1);
      case 'next':
        return Math.min(last, index + 1);
      case 'first':
        return 0;
      default:
        return Math.min(value.length, last);
    }
  };
  const focusHeld = () => heldFocus !== null && listenRoot.activeElement === heldFocus;

  // OTPFieldRoot.tsx:176-199 (OTP-EVT-13, design point 7 (a)): the `Form` id when it names a form, else the hidden input's
  // owner, else slot 0's; `requestSubmit()` only where the form has it.
  const hiddenInput = (): HTMLInputElement | null => {
    const sibling = root.nextElementSibling;
    return sibling instanceof ownerWindow(root).HTMLInputElement ? sibling : null;
  };
  const owningForm = (): HTMLFormElement | null => {
    let form = hiddenInput()?.form ?? slots()[0]?.form ?? null;
    if (options.form) {
      const named = (listenRoot as Document).getElementById?.(options.form) ?? null;
      if (named?.tagName === 'FORM') {
        form = named as HTMLFormElement;
      }
    }
    return form;
  };

  // Base UI submits inside the last digit's event, with the code in the hidden input and the slots, which the browser checks
  // when they are required. C#'s word comes later, when a key or the app can have changed the value: they hold the code while
  // the form is checked and builds what it posts, inside `requestSubmit`, then their text again, unless that submit wrote
  // another.
  const withCode = (code: string | null, submit: () => void) => {
    const hidden = hiddenInput();
    const put: [HTMLInputElement, string, string, number | null, number | null][] = [];
    if (code !== null && hidden !== null) {
      [hidden, ...slots()].forEach((input, index) => {
        const text = index === 0 ? code : (code[index - 1] ?? '');
        if (input.value !== text) {
          put.push([input, input.value, text, input.selectionStart, input.selectionEnd]);
          input.value = text;
        }
      });
    }
    try {
      submit();
    } finally {
      for (const [input, kept, text, start, end] of put) {
        if (input.value === text) {
          input.value = kept;
          if (input === listenRoot.activeElement) {
            input.setSelectionRange(start, end);
          }
        }
      }
    }
  };
  // C# writes the hidden input before it answers the edit, so a submit goes ahead with the answer.
  const isOwnEvent = (event: Event) => {
    const { type } = event;
    if (type === 'blur' || type === 'focusout') {
      // From slot to slot.
      return indexOf((event as FocusEvent).relatedTarget) >= 0;
    }
    return indexOf(getTarget(event)) >= 0 && (type === 'keydown' ? isFieldKey(event, (key) => key.length === 1 || EDIT_KEYS.has(key)) : type !== 'change');
  };
  const reports = openReports(twin.synchronous ? null : watchEventsBehind(root, isOwnEvent, () => twin.report('OnEventBehind', null)));
  // The last edit handed over, and the code C# answered it with: one made behind a held submit waits for it.
  let asked = lastEdit;
  let answeredCode = options.value;
  const submits = holdSubmits(root, {
    form: owningForm,
    behind: () => answered < asked,
    post: (submit) => withCode(asked < lastEdit ? answeredCode : null, submit),
  });
  const tell = (method: string, payload: object) => submits.after(() => !disposed && twin.report(method, payload));

  const apply = (next: OtpFieldOptions, initial: boolean) => {
    options = next;
    slotPattern = compilePattern(next.slotPattern);
    syncTrackers();
    // OTP-FOC-10 (OTPFieldRoot.tsx:207-215): the queued focus, judged once, by the first update that carries it. A request
    // stays in C#'s options until the next one, so it rides along on later updates; judged there, a request whose own update
    // was ignored as stale would move focus after the user's newer act (audit F3).
    const focus = next.focus && next.focus.revision > appliedFocus ? next.focus : null;
    if (focus) {
      appliedFocus = focus.revision;
    }
    // The answer to an edit moves focus only from where the edit left it; any other request (an autofill) always does.
    const placed = lastEdit <= answered || focusHeld();
    answered = Math.max(answered, next.revision);
    answeredCode = next.value;
    if (reports.answer(next.revision)) {
      // The `form` module's write of the hidden input went with the connection.
      const hidden = hiddenInput();
      if (hidden !== null) {
        hidden.value = next.value;
      }
    }
    const closes = openEdit !== 0 && next.revision >= openEdit;
    const moves = closes && placed ? openMoves : [];
    if (closes) {
      openEdit = 0;
      openMoves = [];
    }
    if (next.revision >= lastAct || next.rollback === true) {
      value = next.value;
      lastAct = Math.max(lastAct, next.revision);
      writeSlots();
      writeTabStops();
      if (focus && placed && (next.rollback === true || next.revision >= lastEdit)) {
        focusInput(focus.index);
      } else if (closes && !placed && focusedIndex > value.length) {
        // A slot chosen while an edit was open is judged against the value now (`handleInputFocus`).
        focusInput(value.length);
      }
      if (moves.length > 0) {
        focusInput(moves.reduce((index, to) => Math.min(value.length, move(index, to)), focusedIndex));
      }
    }
    if (!initial && next.submitRevision > appliedSubmit) {
      appliedSubmit = next.submitRevision;
      const code = next.submitValue ?? null;
      submits.submit((submit) => withCode(code, submit));
    }
    submits.settle();
  };

  // OTPFieldInput.tsx:134-141: after the commit Base UI focuses and selects the next slot, so a further key replaces its text.
  // While that commit is a round trip away the slot of the edit is selected instead: the next key replaces the text C# has.
  const selectOpenSlot = () => {
    const slot = listenRoot.activeElement;
    if (openEdit !== 0 && indexOf(slot) >= 0) {
      selectAll(slot as HTMLInputElement);
    }
  };

  // One message per edit (ADR 04 §3). On WebAssembly the edit is handed over, then `edit` runs C#'s chain inside the
  // dispatch, whose update may arrive before `decide` returns (design point 2 (a)); elsewhere the fallback runs and the
  // edit is reported, as one made before the module listened (no `event`) always is. Returns whether the edit ran.
  const edit = (index: number, kind: OtpFieldEditKind, raw: string, event: Event | undefined, advanced: boolean): boolean => {
    const previousAct = lastAct;
    const previousEdit = lastEdit;
    const previousOpen = openEdit;
    const open = event !== undefined && openEdit !== 0;
    const follows = open && focusHeld();
    const moves = openMoves;
    revision += 1;
    lastEdit = revision;
    openEdit = advanced ? 0 : revision;
    if (advanced || kind === 'input') {
      lastAct = revision;
    }
    heldFocus = listenRoot.activeElement;
    const report: OtpFieldEditReport = { index, kind, raw, advanced, revision, event: eventInfo(event) };
    if (open) {
      report.open = true;
    }
    if (follows) {
      report.follows = true;
      if (moves.length > 0) {
        report.moves = moves;
      }
    }
    openMoves = [];
    if (event && twin.synchronous) {
      twinReference.invokeMethod<void>('OnEditHandover', JSON.stringify(report));
      if (decide(twin, EDIT_POINT, event, 'run') === 'run') {
        selectOpenSlot();
        return true;
      }
      // A vetoed edit reaches no request, so C# never echoes its revision: the last act and edit are the ones before it.
      lastAct = previousAct;
      lastEdit = previousEdit;
      openEdit = previousOpen;
      openMoves = moves;
      return false;
    }
    if (event) {
      decide(twin, EDIT_POINT, event, 'run');
    }
    submits.after(() => {
      if (!disposed) {
        asked = report.revision;
        reports.send(report.revision, (again) => twin.report('OnEdit', report, again));
      }
    });
    selectOpenSlot();
    return true;
  };

  // OTPFieldInput.tsx:101-133 `commitValue`, minus normalization: C# normalizes, distributes and answers by update.
  const commitText = (slot: HTMLInputElement, index: number, raw: string, kind: 'input' | 'paste', event: Event) => {
    // Variant (ii) (decision 6 (a); design point 3 (a)): a single typed character the slot pattern accepts is written and
    // focus advances before C# answers. On WebAssembly C# answers inside the dispatch, so nothing runs ahead of it.
    const optimistic =
      kind === 'input' &&
      options.optimistic === true &&
      !twin.synchronous &&
      openEdit === 0 &&
      raw.length === 1 &&
      slotPattern?.test(raw) === true;
    if (optimistic) {
      value = value.slice(0, index) + raw + value.slice(index + 1);
    }
    const ran = edit(index, kind, raw, event, optimistic);
    if (!ran) {
      // A consumer vetoed the edit: the slot shows its committed character again (OTP-KEY-13, OTP-KEY-17).
      writeTextValue(slot, slotValue(index));
      return;
    }
    if (optimistic) {
      focusInput(Math.min(index + 1, lastIndex()));
    }
  };

  const onInput = (event: Event) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed) {
      return;
    }
    const slot = event.target as HTMLInputElement;
    if (event.defaultPrevented || options.disabled || options.readOnly) {
      writeTextValue(slot, slotValue(index));
      return;
    }
    // OTPFieldInput.tsx:212-215: the IME's text stays buffered in the slot until `compositionend`. Firefox sends the
    // composition's last `input` after it, which `compositionend` has handled; React's `onChange` does not fire for it.
    if (composing(slot) || (ended.has(slot) && (event as InputEvent).inputType === 'insertCompositionText')) {
      return;
    }
    commitText(slot, index, slot.value, 'input', event);
  };

  // A capture listener runs before the slot's own tracker sees `compositionend`, so `composing` still says it composed.
  const onCompositionEnd = (event: Event) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed) {
      return;
    }
    const slot = event.target as HTMLInputElement;
    if (!composing(slot)) {
      return;
    }
    ended.add(slot);
    // The slot's own `disabled` and `readOnly` are C#'s render, which reaches the page before the module's update does.
    if (options.disabled || options.readOnly || slot.disabled || slot.readOnly) {
      // OTPFieldInput.tsx:201-205: the buffer is dropped and the slot shows its committed character again.
      writeTextValue(slot, slotValue(index));
      return;
    }
    commitText(slot, index, slot.value, 'input', event);
  };

  const onCompositionStart = (event: Event) => {
    if (event.target instanceof ownerWindow(root).HTMLInputElement) {
      ended.delete(event.target);
    }
  };

  const onPaste = (event: Event) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed || event.defaultPrevented || options.disabled || options.readOnly) {
      return;
    }
    let raw = '';
    try {
      raw = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
    } catch {
      // OTP-KEY-20, OTP-EDGE-05: the paste is abandoned; the warning is C#'s.
      if (options.developmentChecks) {
        twin.report('OnPasteUnreadable', { index } satisfies OtpFieldPasteUnreadableReport);
      }
      return;
    }
    if (edit(index, 'paste', twin.synchronous ? raw : raw.slice(0, LONGEST_PASTE), event, false)) {
      event.preventDefault();
    }
  };

  // OTPFieldInput.tsx:231-262.
  const moveOf = (key: string, boundary: boolean): OtpFieldMove | null => {
    switch (key) {
      case options.rtl ? 'ArrowRight' : 'ArrowLeft':
        return boundary ? 'first' : 'previous';
      case options.rtl ? 'ArrowLeft' : 'ArrowRight':
        return boundary ? 'end' : 'next';
      case 'Home':
      case 'ArrowUp':
        return 'first';
      case 'End':
      case 'ArrowDown':
        return 'end';
      default:
        return null;
    }
  };

  // OTPFieldInput.tsx:219-304.
  const onKeyDown = (event: KeyboardEvent) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed || isKeyless(event)) {
      return;
    }
    const slot = event.target as HTMLInputElement;
    if (event.defaultPrevented || options.disabled || composing(slot)) {
      return;
    }
    const boundary = (event.ctrlKey || event.metaKey) && !event.altKey;
    const to = moveOf(event.key, boundary);
    if (to !== null) {
      if (asks(KEY_POINT) && decide(twin, KEY_POINT, event, 'run') !== 'run') {
        return;
      }
      stopEvent(event);
      if (openEdit !== 0 && focusHeld()) {
        openMoves.push(to);
      } else {
        chooseSlot(move(index, to));
      }
      return;
    }
    if (options.readOnly) {
      return;
    }

    const editKey = (kind: OtpFieldEditKind) => {
      if (edit(index, kind, '', event, false)) {
        stopEvent(event);
      }
    };

    if (event.key === 'Backspace' && boundary) {
      editKey('clear');
      return;
    }
    if (event.key === 'Delete') {
      editKey('delete');
      return;
    }
    // OTP-KEY-09, §16 item 5 (replicated, filed upstream): no modifier check.
    // While an edit is open the slot's character is not known here: the key is reported as text.
    const fullSelection = slot.selectionStart === 0 && slot.selectionEnd === slot.value.length;
    if (openEdit === 0 && event.key.length === 1 && fullSelection && slotValue(index) === event.key) {
      if (asks(KEY_POINT) && decide(twin, KEY_POINT, event, 'run') !== 'run') {
        return;
      }
      stopEvent(event);
      if (index < options.length - 1) {
        focusInput(index + 1);
      }
      return;
    }
    if (event.key === 'Backspace') {
      // OTPFieldInput.tsx:298-303: the previous slot's character when this slot is empty. Under variant (ii) the deletion and
      // the focus move are the module's own, before C# answers, as typing's are (decision 6 (a); audit F1): a press inside
      // the round trip acts on what the press before it left, and a canceled one is rolled back by the update.
      const target = Math.max(0, index - 1);
      const deleteIndex = slotValue(index) === '' ? target : index;
      const known = options.optimistic === true && !twin.synchronous && openEdit === 0;
      const optimistic = known && deleteIndex < value.length;
      if (optimistic) {
        value = value.slice(0, deleteIndex) + value.slice(deleteIndex + 1);
      }
      if (!edit(index, 'backspace', '', event, optimistic)) {
        return;
      }
      if (known) {
        // A press that finds nothing to delete leaves nothing open either.
        openEdit = 0;
      }
      stopEvent(event);
      if (optimistic) {
        writeSlots();
        focusInput(target);
      }
    }
  };

  // OTP-PTR-01, OTP-PTR-02 (OTPFieldInput.tsx:164-170).
  const onMouseDown = (event: Event) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed || event.defaultPrevented || options.disabled) {
      return;
    }
    if (asks(PRESS_POINT) && decide(twin, PRESS_POINT, event, 'run') !== 'run') {
      return;
    }
    event.preventDefault();
    chooseSlot(index);
  };

  // OTP-FOC-03..05, OTP-FOC-07, OTP-FOC-09 (OTPFieldInput.tsx:171-187; OTPFieldRoot.tsx:274-283): a slot past the value's
  // end sends focus to the end target; otherwise the slot is selected. Every slot focus is reported, so the field's focus
  // owner is the slot that last took focus (useSetFieldFocused, one per slot).
  const onFocusIn = (event: FocusEvent) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed || event.defaultPrevented || options.disabled) {
      return;
    }
    if (asks(FOCUS_POINT) && decide(twin, FOCUS_POINT, event, 'run') !== 'run') {
      return;
    }
    takeFocus(event.target as HTMLInputElement, index, event);
  };
  const takeFocus = (slot: HTMLInputElement, index: number, event: FocusEvent | undefined) => {
    reportedFocus = true;
    tell('OnFocus', { index, event: eventInfo(event) } satisfies OtpFieldFocusReport);
    if (index > value.length && openEdit === 0) {
      focusInput(Math.min(value.length, options.length - 1));
      return;
    }
    focusedIndex = index;
    writeTabStops();
    selectAll(slot);
  };

  // OTP-FOC-07, OTP-FRM-09, OTP-FRM-10 (OTPFieldRoot.tsx:286-300): reported once when focus leaves the root.
  const onFocusOut = (event: FocusEvent) => {
    const index = indexOf(event.target);
    if (index < 0 || disposed || event.defaultPrevented) {
      return;
    }
    if (asks(BLUR_POINT) && decide(twin, BLUR_POINT, event, 'run') !== 'run') {
      return;
    }
    const related = event.relatedTarget;
    if (related instanceof ownerWindow(root).Element && contains(root, related)) {
      return;
    }
    focusedIndex = -1;
    writeTabStops();
    if (reportedFocus) {
      reportedFocus = false;
      tell('OnBlur', { index, outside: true, event: eventInfo(event) } satisfies OtpFieldBlurReport);
    }
  };

  // OTP-FRM-14, §16 item 9: a native reset puts the slots and the hidden input back to their attributes; the module
  // re-writes them from the value one task later, after the reset algorithm ran (the `dom` module's precedent).
  const onReset = (event: Event) => {
    if (disposed || event.target !== owningForm()) {
      return;
    }
    ownerWindow(root).setTimeout(() => {
      if (disposed) {
        return;
      }
      writeSlots();
      const hidden = hiddenInput();
      if (hidden) {
        writeTextValue(hidden, value);
      }
    }, 0);
  };

  // Delegated from the root node so Blazor's own dispatch of a consumer's handler is never cut off by `stopEvent`.
  listenRoot.addEventListener('keydown', onKeyDown as EventListener);
  listenRoot.addEventListener('input', onInput);
  listenRoot.addEventListener('paste', onPaste);
  listenRoot.addEventListener('mousedown', onMouseDown);
  listenRoot.addEventListener('focusin', onFocusIn as EventListener);
  listenRoot.addEventListener('focusout', onFocusOut as EventListener);
  listenRoot.addEventListener('compositionstart', onCompositionStart, true);
  listenRoot.addEventListener('compositionend', onCompositionEnd, true);
  listenRoot.addEventListener('reset', onReset);

  // The handover at attach hands over what the person did meanwhile, as the `form` module's does (settled by the
  // release-readiness work 2026-12-16, the owner may overturn it): text typed into a slot before the module listened stays
  // and is reported as that slot's edit, without the character C# rendered, which a focused slot's selection would have
  // replaced; and the slot that has focus, or the leave of a person who typed and went on, is reported.
  const typedInto = (index: number) => {
    const shown = slotValue(index);
    const text = lookup(options.slots[index]!)?.value ?? shown;
    if (text === shown) {
      return null;
    }
    return text.startsWith(shown) ? text.slice(shown.length) : text.endsWith(shown) ? text.slice(0, -shown.length) : text;
  };
  const typed = options.disabled || options.readOnly ? [] : options.slots.map((_, index) => typedInto(index));
  const focused = indexOf(listenRoot.activeElement);
  typed.forEach((text, index) => {
    if (text !== null) {
      edit(index, 'input', text, undefined, false);
    }
  });
  if (focused < 0) {
    heldFocus = null;
  }
  apply(options, true);
  if (focused >= 0 && !options.disabled) {
    takeFocus(listenRoot.activeElement as HTMLInputElement, focused, undefined);
  } else if (openEdit !== 0) {
    twin.report('OnBlur', { index: 0, outside: true, event: eventInfo(undefined) } satisfies OtpFieldBlurReport);
  }

  return disposeOnLost(twin, {
    update(nextJson: string): void {
      if (!disposed) {
        apply(parseOptions<OtpFieldOptions>(nextJson), false);
      }
    },
    dispose(): void {
      disposed = true;
      listenRoot.removeEventListener('keydown', onKeyDown as EventListener);
      listenRoot.removeEventListener('input', onInput);
      listenRoot.removeEventListener('paste', onPaste);
      listenRoot.removeEventListener('mousedown', onMouseDown);
      listenRoot.removeEventListener('focusin', onFocusIn as EventListener);
      listenRoot.removeEventListener('focusout', onFocusOut as EventListener);
      listenRoot.removeEventListener('compositionstart', onCompositionStart, true);
      listenRoot.removeEventListener('compositionend', onCompositionEnd, true);
      listenRoot.removeEventListener('reset', onReset);
      for (const tracker of trackers.values()) {
        tracker.dispose();
      }
      trackers.clear();
      ended.clear();
      reports.stop();
      submits.dispose();
    },
  });
}

// The slot pattern is a single-character class (OTP-STA-05) such as `\d` or `[a-zA-Z]`, matched against one character.
function compilePattern(pattern: string | undefined): RegExp | null {
  return pattern ? new RegExp(`^(?:${pattern})$`) : null;
}

// `stopEvent` (floating-ui-react/utils/event.ts): the event's own preventDefault and stopPropagation.
function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
