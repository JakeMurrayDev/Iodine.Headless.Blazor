// The `form` mechanism module: the browser half of the field and form infrastructure (docs/architecture/
// field-and-form-infrastructure.md). ADR 04 §1, the `form` row (Amendments 2026-10-18): validity reads and custom validity
// messages, disabled and form-owner eligibility, native label lookup, the default submitter, focus redirect; the module
// owns a control's native input, change, blur and keydown listeners and reports value and validity in one message per
// event (M2 plan, settled; ADR 16 rule 6). The scopes, the registry and the validation pipeline are C#.
import { findHiddenInput } from './button';
import { activeElement, closest, getTarget, ownerDocument, ownerWindow } from './dom';
import { decide } from './decide';
import { eventInfo, type EventInfo } from './event-info';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  type DotNetTwin,
  type TwinChannel,
  type TwinHandle,
  type TwinOptions,
  type TwinCaptures,
  type TwinReferences,
  keyedAttach,
} from './twin';

/** The options of an attached control; mirrors `FormControlOptions` in C#. */
export interface FormControlOptions {
  formId?: string | null;
  customValidity?: string | null;
  controlled?: boolean;
  value?: string | null;
  /**
   * The input revision of the last `input` report C# applied (ADR 04 Amendments 2026-11-18 decision 6, widened to this
   * module 2026-12-01): a controlled value is written only when it is not older than the module's last `input` report.
   */
  valueRevision?: number;
  /** Set on the update that answers an edit the consumer did not apply (FLD-API-15), which C# sends though its value has not changed. */
  rollback?: boolean;
  /**
   * Set on the refresh of a commit C# holds for a consumer's value (ADR 04 Amendments 2026-12-03): the value the commit
   * validates. Before the `sync` that answers the update, the module reports, as a `commit`, the state of each of this value
   * and `value` that the element does not show, read from a detached copy of the input.
   */
  commitValue?: string | null;
  defaultValue?: string | null;
  revision?: number;
  reportKeys?: boolean;
  disabled?: boolean;
  reportEvents?: boolean;
  /** Reports each `focus` of the element, without its value, while `reportEvents` is on. */
  reportFocus?: boolean;
  /** The attach of a moved handle: the element is the one the part was given, and shows C#'s value (issue 553). */
  moved?: boolean;
  /** Reports each `change` as `OnAutofill` and restores the committed value inside the dispatch (a list root's input). */
  reportAutofill?: boolean;
  focusTarget?: string | null;
  autoFocus?: boolean;
  enterSubmit?: boolean;
  labelFallback?: boolean;
}

/** The options of an attached field label; mirrors `FormLabelOptions` in C#. */
export interface FormLabelOptions {
  native?: boolean;
  controlId?: string | null;
  decides?: boolean;
  developmentChecks?: boolean;
}

/** The options of an attached form element; mirrors `FormSubmitOptions` in C#. */
export interface FormSubmitOptions {
  token?: string | null;
  focusRevision?: number;
  focus?: string[] | null;
}

/** The options of the module; mirrors `FormOptions` in C#. Exactly one role is set per attached element. */
export interface FormOptions extends TwinOptions {
  control?: FormControlOptions | null;
  label?: FormLabelOptions | null;
  submit?: FormSubmitOptions | null;
}

/** The state of one control enrolled on a form, read when the form submits; mirrors `FormControlState` in C#. */
export interface FormControlState {
  id: string;
  value: string | null;
  validity: NativeValidity;
}

/** One submission of a form; mirrors `FormSubmitRequest` in C#. */
export interface FormSubmitRequest {
  event: EventInfo;
  submitterId: string | null;
  controls: FormControlState[];
}

/** The state of every control enrolled on a form, answering the form handle's `read`; mirrors `FormControlStates` in C#. */
export interface FormControlStates {
  controls: FormControlState[];
}

/** A form element's handle: the twin handle with the read of its enrolled controls. */
export interface FormElementTwinHandle extends TwinHandle {
  /**
   * Reads every control enrolled on the form as a submission does (FRM-API-05, FFI-FRM-04; audit F2), for a validation no
   * submission started; a control without an id, which C# cannot find by the state's id, reports a `sync` to its own twin
   * first.
   * @returns The `FormControlStates` JSON.
   */
  read(): string;
}

/**
 * C#'s answer to a submission's request or commit; mirrors `FormSubmitAnswer` in C#. `proceed` answers a request that
 * validated on a runtime that is not in-process (Server): no callback has run, and the module commits when no control
 * changed since the read, or asks again.
 */
export interface FormSubmitAnswer {
  verdict: 'submit' | 'blocked' | 'handled' | 'proceed';
  focus?: string[] | null;
}

/** The native validity of an input with the field's own custom message read out; mirrors `NativeValidity` in C#. */
export interface NativeValidity {
  badInput: boolean;
  customError: boolean;
  patternMismatch: boolean;
  rangeOverflow: boolean;
  rangeUnderflow: boolean;
  stepMismatch: boolean;
  tooLong: boolean;
  tooShort: boolean;
  typeMismatch: boolean;
  valid: boolean;
  valueMissing: boolean;
  validationMessage: string;
  willValidate: boolean;
  eligible: boolean;
  ownMessageInstalled: boolean;
}

/** One report of a control; mirrors `FormControlReport` in C#. */
export interface FormControlReport {
  /** `commit`: the state of a value a waiting commit validates, which the element does not show (`commitValue`). */
  type: 'input' | 'blur' | 'keydown' | 'enter' | 'sync' | 'focus' | 'label' | 'commit';
  value: string | null;
  validity: NativeValidity | null;
  event: EventInfo | null;
  sameForm: boolean;
  /** For `sync`: the options revision it answers; for `input`: the module's input revision, which `valueRevision` echoes. */
  revision: number;
}

/** An element with the constraint validation API: an input, a textarea, a select, a button. */
type ValidatableElement = HTMLElement & {
  validity: ValidityState;
  validationMessage: string;
  willValidate: boolean;
  setCustomValidity(message: string): void;
  form?: HTMLFormElement | null;
};

const VALIDITY_KEYS = [
  'badInput',
  'customError',
  'patternMismatch',
  'rangeOverflow',
  'rangeUnderflow',
  'stepMismatch',
  'tooLong',
  'tooShort',
  'typeMismatch',
  'valid',
  'valueMissing',
] as const;

// FFI-FRM-09: the field's own message and the message it displaced, kept on the element so that the form half (track 2)
// reads the same base state as the control's handle.
const ownership = Symbol('iodine.form.ownership');
const liveHandle = Symbol('iodine.form.handle');
// FRM-EVT-01 (audit F6): set on a form element while its form handle is attached. The library's JS initializer (a bundle of
// its own, so the key is the global registry's) prevents a native submission of a `form[data-iodine-form]` without it.
const formAttached = Symbol.for('iodine.form.attached');

// The second round of the typing review (R2-1): `held-submit` holds a submit while a number field or a code field of the
// form waits for C#. The submission C# confirmed carries the values it validated, so it is marked, and goes ahead.
const submitConfirmedMark = Symbol.for('iodine.form.confirmed');
// FRM-DOM-02/03, design point F6 (settled by the orchestrator 2026-10-23; ADR 04 §3's one-way contract): the forms of the
// page by the token C# draws and never renders, each with the controls enrolled on it. The one module-level registry of
// the module (js/CONTEXT.md): a control and its form attach in either order, so a control enrols by token, and resolves its
// form at each use.
interface FormRecord {
  element: HTMLElement | null;
  controls: Set<EnrolledControl>;
}

const forms = new Map<string, FormRecord>();

function formRecord(token: string): FormRecord {
  let record = forms.get(token);
  if (!record) {
    record = { element: null, controls: new Set() };
    forms.set(token, record);
  }
  return record;
}

function releaseFormRecord(token: string, record: FormRecord): void {
  if (record.element === null && record.controls.size === 0 && forms.get(token) === record) {
    forms.delete(token);
  }
}

interface OwnershipRecord {
  owned: string | null;
  displaced: string;
}

type OwnedElement = ValidatableElement & { [ownership]?: OwnershipRecord };
type HandleHost = HTMLElement & { [liveHandle]?: TwinHandle };

interface EnrolledControl {
  element: HTMLElement;
  read(): FormControlState;
  /** Reports the control's current state to its own twin as a `sync`. */
  sync(): void;
  /** Whether the user is composing text into the control (IME), between `compositionstart` and `compositionend`. */
  composing(): boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for the form half and for the tests)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Returns the default button a browser uses for implicit form submission: the first submit button or input of
 * `form.elements`, including one associated through `form="…"` and a disabled one; `input type="image"` is never one.
 * @param form The form, or `null`.
 * @returns The default submitter, or `null`.
 */
export function getDefaultFormSubmitter(form: HTMLFormElement | null): HTMLButtonElement | HTMLInputElement | null {
  if (!form) {
    return null;
  }

  for (const candidate of Array.from(form.elements)) {
    const tagName = candidate.tagName;
    if (tagName === 'BUTTON' || tagName === 'INPUT') {
      const button = candidate as HTMLButtonElement | HTMLInputElement;
      if (button.type === 'submit') {
        return button;
      }
    }
  }

  return null;
}

// FFI-ALG-04.
/**
 * Whether an input takes part in the enclosing form's validation: not `:disabled`, and owned by that form or
 * by no form without a `form` attribute.
 * @param input The input.
 * @param formElement The enclosing form's element, or `null` outside a form.
 * @returns The eligibility.
 */
export function isEligibleInput(input: Element, formElement: HTMLFormElement | null): boolean {
  if (input.matches(':disabled')) {
    return false;
  }

  const owner = (input as ValidatableElement).form ?? null;
  if (!formElement || owner === formElement) {
    return true;
  }

  return owner === null && !input.hasAttribute('form');
}

// FFI-ALG-02, FFI-FRM-09.
/**
 * Reads an input's native validity with the field's own custom message read out: while the
 * message is still installed, the read sees the message it displaced, and the element is left as it was.
 * @param element The input.
 * @param formElement The enclosing form's element, or `null`.
 * @returns The validity; an element without the constraint validation API reports a barred, valid state.
 */
export function readNativeValidity(element: Element, formElement: HTMLFormElement | null): NativeValidity {
  const input = element as OwnedElement;
  const eligible = isEligibleInput(element, formElement);
  if (!('validity' in input) || input.validity == null) {
    return { ...emptyValidity(), willValidate: false, eligible, ownMessageInstalled: false };
  }

  const record = input[ownership];
  const installed = record?.owned != null && input.willValidate && input.validationMessage === record.owned;
  if (record?.owned != null && !installed && input.willValidate) {
    // Replaced or withdrawn by someone else: the field no longer owns a message here.
    record.owned = null;
    record.displaced = '';
  }

  if (installed) {
    input.setCustomValidity(record!.displaced);
  }

  const result = { ...emptyValidity(), eligible, ownMessageInstalled: installed } as NativeValidity;
  for (const key of VALIDITY_KEYS) {
    result[key] = input.validity[key];
  }
  result.validationMessage = input.validationMessage;
  result.willValidate = input.willValidate;

  if (installed) {
    input.setCustomValidity(record!.owned!);
  }

  return result;
}

// ADR 04 Amendments 2026-12-03 (the final review of the follow-up of the field and form audit's F11, item 4): the state of
// a value the element does not show, as Base UI's input had it when React wrote that value. A shallow copy keeps every
// attribute that drives constraint validation (type, required, pattern, the length and range limits); the value is assigned
// from script, as React assigns it, so the length limits read as they would; a custom message someone else set is carried
// over, and the field's own message is read out as `readNativeValidity` reads it. The copy is detached, so the element's
// eligibility and `willValidate` (a disabled fieldset) are the element's. The last review of the follow-up, item 4: a
// select's copy is deep, so it keeps the options its value selects; a custom element (a name with a hyphen, or a built-in
// customized with `is`) is not copied, since copying runs its constructor, which may throw (a failed upgrade); and item 1:
// a copy that cannot be made or read gives no state. Without a state C# reads the live one, as before this protocol.
/**
 * Reads the native validity an input would have with another value.
 * @param element The input.
 * @param value The value.
 * @param formElement The enclosing form's element, or `null`.
 * @returns The validity of a detached copy of the input holding the value; for an element without the constraint
 * validation API, its own validity; `null` for a custom element or a copy that could not be read.
 */
export function readDetachedValidity(element: Element, value: string, formElement: HTMLFormElement | null): NativeValidity | null {
  const live = readNativeValidity(element, formElement);
  if (!('validity' in element) || !('cloneNode' in element)) {
    return live;
  }

  if (element.localName.includes('-') || element.hasAttribute('is')) {
    return null;
  }

  try {
    const copy = (element as HTMLInputElement).cloneNode(element.localName === 'select') as HTMLInputElement;
    copy.value = value;
    if (live.customError) {
      copy.setCustomValidity(live.validationMessage);
    }

    const result = { ...emptyValidity(), eligible: live.eligible, ownMessageInstalled: live.ownMessageInstalled } as NativeValidity;
    for (const key of VALIDITY_KEYS) {
      result[key] = copy.validity[key];
    }
    result.validationMessage = copy.validationMessage;
    result.willValidate = live.willValidate;
    return result;
  } catch {
    return null;
  }
}

// FFI-FRM-08..10.
/**
 * Installs or withdraws the field's own custom message: the previous own message is withdrawn only while
 * it is still installed, restoring what it displaced; a new message records the custom message it displaces (never a
 * native one) and is not written to a barred input. `\r\n` and `\r` become `\n`.
 * @param element The input.
 * @param message The message, or `null` to withdraw the field's own message.
 */
export function applyOwnCustomValidity(element: Element, message: string | null | undefined): void {
  const input = element as OwnedElement;
  if (!('setCustomValidity' in input)) {
    return;
  }

  const record = (input[ownership] ??= { owned: null, displaced: '' });
  const normalized = message == null ? null : message.replace(/\r\n?/g, '\n');
  if (record.owned != null) {
    // Replacement transfers ownership; a barred control hides its message.
    if (!input.willValidate || input.validationMessage === record.owned) {
      input.setCustomValidity(record.displaced);
    }
    record.owned = null;
    record.displaced = '';
  }

  if (normalized != null && normalized !== '' && input.willValidate) {
    record.displaced = input.validity.customError ? input.validationMessage : '';
    input.setCustomValidity(normalized);
    record.owned = normalized;
  }
}

// FFI-ALG-08 (control lookup), FFI-PTR-04.
/**
 * Finds the control a label points at: from the label's root node outward through every
 * enclosing shadow root's host, then the document.
 * @param label The label element.
 * @param id The control id.
 * @returns The first element with that id, or `null`.
 */
export function getControlById(label: Element, id: string): Element | null {
  let root: Node = label.getRootNode();
  while (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    const element = root.getElementById(id);
    if (element) {
      return element;
    }
    root = root.host.getRootNode();
  }
  return ownerDocument(label).getElementById(id);
}

// FFI-ALG-08 `discover`, FFI-ARIA-06.
/**
 * Discovers the native label of a form-participation input: its parent label, a next
 * sibling label whose `for` is the input's id, or its first associated label; an id-less label gets `generatedLabelId`.
 * @param input The input.
 * @param generatedLabelId The id to give an id-less label (`${controlId}-label`), or `null`.
 * @returns The label's id, or `null` when no label is found or it has no id.
 */
export function discoverLabel(input: HTMLInputElement, generatedLabelId: string | null): string | null {
  let label: HTMLLabelElement | null = null;
  if (input.parentElement instanceof HTMLLabelElement) {
    label = input.parentElement;
  } else if (input.id && input.nextElementSibling instanceof HTMLLabelElement && input.nextElementSibling.htmlFor === input.id) {
    label = input.nextElementSibling;
  } else {
    label = input.labels?.[0] ?? null;
  }

  if (!label) {
    return null;
  }

  if (label.id === '' && generatedLabelId) {
    label.id = generatedLabelId;
  }

  return label.id || null;
}

function emptyValidity(): NativeValidity {
  return {
    badInput: false,
    customError: false,
    patternMismatch: false,
    rangeOverflow: false,
    rangeUnderflow: false,
    stepMismatch: false,
    tooLong: false,
    tooShort: false,
    typeMismatch: false,
    valid: true,
    valueMissing: false,
    validationMessage: '',
    willValidate: true,
    eligible: true,
    ownMessageInstalled: false,
  };
}

function valueOf(element: Element): string | null {
  return 'value' in element && typeof (element as HTMLInputElement).value === 'string' ? (element as HTMLInputElement).value : null;
}

// The rejection of an invocation whose circuit is gone (SignalR's and Blazor Server's messages), as opposed to a fault.
function isDisconnection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /not in the 'Connected' State|connection being closed|connection was stopped|Circuit has been shut down|disconnected/i.test(message);
}

// A checkbox or a radio: its `value` (and `defaultValue`, which reflects the same attribute) is what it submits, not its state.
function isCheckable(element: Element): boolean {
  return element.tagName === 'INPUT' && ((element as HTMLInputElement).type === 'checkbox' || (element as HTMLInputElement).type === 'radio');
}

// What a submission posts from a control: whether a checkbox or radio is checked, any other control's value.
interface HeldState {
  readonly value: string | null;
  readonly checked: boolean | null;
}

function heldState(element: Element): HeldState {
  return isCheckable(element) ? { value: null, checked: (element as HTMLInputElement).checked } : { value: valueOf(element), checked: null };
}

function sameState(a: HeldState | undefined, b: HeldState): boolean {
  return a !== undefined && a.value === b.value && a.checked === b.checked;
}

// Whether a control's state can be written back exactly (the re-review of the two phases, gaps C and D): a checkbox's or
// radio's checked state can, and a text control's value unless the user is composing into it (IME). A number input with
// bad input shows text its value ("") does not hold, a file input's value cannot be written, and a multiple select's
// value names one option of several.
function canWriteState(element: Element, composing: boolean): boolean {
  if (isCheckable(element)) {
    return true;
  }
  if (composing) {
    return false;
  }
  switch (element.tagName) {
    case 'INPUT':
      return (element as HTMLInputElement).type !== 'file' && (element as HTMLInputElement).validity?.badInput !== true;
    case 'SELECT':
      return !(element as HTMLSelectElement).multiple;
    case 'TEXTAREA':
      return true;
    default:
      return false;
  }
}

// Writes a held state back without an event: no report leaves, as for any script's write. A file input is never written.
function writeState(element: Element, state: HeldState): void {
  if (element.tagName === 'INPUT' && (element as HTMLInputElement).type === 'file') {
    return;
  }
  if (state.checked !== null) {
    (element as HTMLInputElement).checked = state.checked;
  } else if (state.value !== null && valueOf(element) !== state.value) {
    (element as HTMLInputElement).value = state.value;
  }
}

// A text control's selection, kept across a write that puts its own value back; null where the type has none.
function selectionOf(element: Element): [number, number, 'forward' | 'backward' | 'none'] | null {
  const control = element as HTMLInputElement;
  try {
    return typeof control.selectionStart === 'number' && typeof control.selectionEnd === 'number'
      ? [control.selectionStart, control.selectionEnd, control.selectionDirection ?? 'none']
      : null;
  } catch {
    return null;
  }
}

// FRM-DOM-03: the form element registered under the token, or null when the form is not attached.
function formById(_element: Element, formId: string | null | undefined): HTMLFormElement | null {
  const form = formId ? (forms.get(formId)?.element ?? null) : null;
  return form instanceof HTMLFormElement ? form : null;
}

// CHK-KEY-03..07, FFI-KEY-02, FFI-ALG-10 (design point C2 of M2 track 5, settled by the orchestrator 2026-10-23). The Enter path of a
// checkbox's root. Base UI cancels the native default on the native event only, so that React ancestors still see
// `defaultPrevented === false`, and decides in a microtask after React's dispatch; the port has one event, and a
// microtask queued by a listener runs before the next listener of a user event. So the listener runs in the capture
// phase at the root (before the `button` module's Enter suppression and any bubbling listener), cancels the default at
// once, records a later `preventDefault()` by shadowing it on the event, and decides in a window listener added during
// the dispatch, which runs after every ancestor (a 0 ms task when an ancestor stopped the propagation). A JavaScript
// ancestor therefore sees `defaultPrevented === true`, a dated note on CHK-KEY-03.
function createEnterSubmission(element: HTMLElement, isEnabled: () => boolean): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || !isEnabled()) {
      return;
    }

    const preventedBefore = event.defaultPrevented;
    Event.prototype.preventDefault.call(event);
    let preventedLater = false;
    Object.defineProperty(event, 'preventDefault', {
      configurable: true,
      value: () => {
        preventedLater = true;
      },
    });

    const win = ownerWindow(element);
    let decided = false;
    const decide = (): void => {
      if (decided) {
        return;
      }
      decided = true;
      win.removeEventListener('keydown', onTail);
      win.clearTimeout(fallback);
      if (preventedBefore || preventedLater) {
        return;
      }
      win.queueMicrotask(() => {
        const submitter = getDefaultFormSubmitter(findHiddenInput(element)?.form ?? null);
        if (submitter && !submitter.disabled) {
          submitter.click();
        }
      });
    };
    const onTail = (tail: Event): void => {
      if (tail === event) {
        decide();
      }
    };
    win.addEventListener('keydown', onTail);
    const fallback = win.setTimeout(decide, 0);
  };

  element.addEventListener('keydown', onKeyDown, { capture: true });
  return () => element.removeEventListener('keydown', onKeyDown, { capture: true });
}

// CHK-ARIA-08, CHK-EDGE-13 (design point C4 of M2 track 5, settled by the orchestrator 2026-10-23): Base UI looks for the label after every
// commit of the box; a Blazor component whose parameters did not change does not render again when a label elsewhere
// mounts, so the module watches the document instead. One observer per document serves every input that looks for its
// label; its callbacks run once per mutation batch, after the renderer's or a script's change of a label or an id.
const labelWatchers = new WeakMap<Document, { observer: MutationObserver; callbacks: Set<() => void> }>();

function watchLabels(element: Element, callback: () => void): () => void {
  const doc = ownerDocument(element);
  let watcher = labelWatchers.get(doc);
  if (!watcher) {
    const callbacks = new Set<() => void>();
    const observer = new (ownerWindow(element).MutationObserver)(() => {
      for (const run of [...callbacks]) {
        run();
      }
    });
    observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['id', 'for'] });
    watcher = { observer, callbacks };
    labelWatchers.set(doc, watcher);
  }
  const current = watcher;
  current.callbacks.add(callback);
  return () => {
    current.callbacks.delete(callback);
    if (current.callbacks.size === 0) {
      current.observer.disconnect();
      labelWatchers.delete(doc);
    }
  };
}

function focusWithVisible(element: HTMLElement): void {
  // focusVisible: Chrome 144+, Safari and Firefox.
  element.focus({ focusVisible: true } as FocusOptions);
}

// ---------------------------------------------------------------------------------------------------------------
// attach
// ---------------------------------------------------------------------------------------------------------------

/**
 * Attaches the module to a control, a control's validation input or a field label.
 * @param elementOrId The element, or its id.
 * @param optionsJson The options.
 * @param twinReference The twin's object reference.
 * @param _references The references, which this module names none of.
 * @param captures The capture ids C# sends beside the element and the references, which find them inside a shadow root.
 * @returns The handle with `update` and `dispose`; a repeated attach of the same element returns the live handle.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  _references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const element = resolveElement(elementOrId, captures?.[0]) as HandleHost;
  const existing = element[liveHandle];
  if (existing) {
    return existing;
  }

  const channel = createTwinChannel(twinReference);
  const options = parseOptions<FormOptions>(optionsJson);
  const handle = options.submit
    ? attachForm(element, options.submit, twinReference)
    : options.label
      ? attachLabel(element, options.label, channel)
      : attachControl(element, options.control ?? {}, channel);
  element[liveHandle] = handle;
  const wrapper: TwinHandle & { read?: () => string } = {
    update: handle.update,
    dispose() {
      if (element[liveHandle] === handle) {
        delete element[liveHandle];
      }
      handle.dispose();
    },
  };
  if ('read' in handle) {
    wrapper.read = (handle as FormElementTwinHandle).read;
  }
  return disposeOnLost(channel, wrapper);
}

// The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a part given another element by `Render` keeps its C#
// half, which takes each input revision once, and gets a new handle here. Numbered from one again, the new handle's keystrokes
// were taken for ones C# had seen until their number passed the old handle's. Every control of the page numbers its input
// reports from one line, as the composite numbers its acts (`actSequence`), so a handle numbers after the one it replaces.
let inputRevisions = 0;

/** Restarts the page's line of input revisions. For tests. */
export function resetInputRevisionsForTest(): void {
  inputRevisions = 0;
}

// FLD-EVT-01..07, FLD-FOC-01..04, FLD-KEY-01, FFI-ALG-16, FFI-STA-09, FFI-FOC-05, FFI-EDGE-06/07, FLD-API-15/16.
function attachControl(element: HTMLElement, initial: FormControlOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let tracked = valueOf(element);
  // The value the module or the renderer last put in the element: a default value follows it only while it is unchanged.
  let expected = tracked;
  let enterTimer: ReturnType<typeof setTimeout> | undefined;
  // ADR 04 Amendments 2026-11-18 decision 6 (widened to this module 2026-12-01): the revision of the handle's last `input`
  // report, from the page's line.
  let inputRevision = 0;
  const checkable = isCheckable(element);

  function payloadOf(type: FormControlReport['type'], event: Event | undefined, extra?: Partial<FormControlReport>): FormControlReport {
    return {
      type,
      value: valueOf(element),
      validity: readNativeValidity(element, formById(element, options.formId)),
      event: event ? eventInfo(event) : null,
      sameForm: false,
      revision: options.revision ?? 0,
      ...extra,
    } satisfies FormControlReport;
  }

  function report(type: FormControlReport['type'], event: Event | undefined, extra?: Partial<FormControlReport>): void {
    channel.report('OnControlReport', payloadOf(type, event, extra));
  }

  // Issue 550: the connection can take an edit's report, or the answer to its call, and Blazor sends neither again; the app kept
  // the value before it, and a value it set later was older than the edit, so it was not written either. The last edit is sent
  // again once C# answers a later question (`TwinChannel.whenLost`), with its revision, and C# makes each revision once. Each
  // report carries the whole value, so an earlier lost one is superseded.
  let stopInputWatch: (() => void) | null = null;
  function reportInput(event: Event | undefined): void {
    inputRevision = ++inputRevisions;
    const payload = payloadOf('input', event, { revision: inputRevision });
    stopInputWatch?.();
    const send = (again: boolean): void => {
      stopInputWatch = channel.whenLost(channel.report('OnControlReport', payload, again), () => send(true));
    };
    send(false);
  }

  function setValue(value: string): void {
    (element as HTMLInputElement).value = value;
    expected = value;
    tracked = value;
  }

  // A browser puts the caret at the end on every write of another value, and on Server a write answers the key of a round trip
  // ago: the next letter typed in the middle of the text went to its end. Each end of the selection keeps its distance from the
  // text's end, which is right for a text changed in place (upper case) and for characters taken out or put in before it
  // (digits only, a mask). A selection from the start stays one, so typing over the whole text replaces all of it.
  function setConsumerValue(value: string): void {
    const input = element as HTMLInputElement;
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = input;
    const length = input.value.length;
    const focused = activeElement(ownerDocument(element)) === element;
    setValue(value);
    // An email or a number input has no selection to read.
    if (focused && start !== null && end !== null && start < length) {
      const moved = (index: number): number => Math.max(0, value.length - (length - index));
      input.setSelectionRange(start === 0 && end > 0 ? 0 : moved(start), moved(end), direction ?? undefined);
    }
  }

  function apply(next: FormControlOptions, previous: FormControlOptions | null, keepLiveValue = false): void {
    if (checkable) {
      // The review of the field and form audit, item 6: nothing writes a checkable input's value (its submitted value).
    } else if (next.controlled) {
      // FLD-API-15: the element shows the consumer's value; an edit it did not apply is reverted (the rollback). Decision 6:
      // a value older than the module's last input report is C#'s answer to an earlier keystroke, so it is not written over
      // the keys typed since; their own reports bring the value C# settles on. A rollback is such an answer too (amended
      // 2026-12-16): a consumer that normalizes the text answers every key with one.
      const current = (next.valueRevision ?? 0) >= inputRevision;
      if (!keepLiveValue && current && next.value != null && valueOf(element) !== next.value) {
        setConsumerValue(next.value);
      }
      // FFI-FRM-30 (audit F7): React keeps a controlled input's `value` attribute equal to its value, so a native form reset
      // leaves it alone; Blazor sets only the property, so the module keeps the default value with every value it applies.
      if (!keepLiveValue && current && next.value != null && 'defaultValue' in element && (element as HTMLInputElement).defaultValue !== next.value) {
        (element as HTMLInputElement).defaultValue = next.value;
      }
    } else if ('defaultValue' in element && (previous === null || previous.defaultValue !== next.defaultValue)) {
      // FLD-API-16, FFI-EDGE-06/07: a default value is the element's default; the live value follows it only while
      // nothing (the user or a script) changed the value since the module or the renderer last set it.
      const input = element as HTMLInputElement;
      if (next.defaultValue != null || previous !== null) {
        input.defaultValue = next.defaultValue ?? '';
      }
      if (previous !== null && input.value === expected) {
        setValue(next.defaultValue ?? '');
      }
    }

    applyOwnCustomValidity(element, next.customValidity);
  }

  function onValue(event: Event): void {
    // React's value tracker: one report per actual change of the value, whatever event carried it.
    const current = valueOf(element);
    if (current === tracked) {
      return;
    }
    tracked = current;
    reportInput(event);
  }

  function onBlur(event: Event): void {
    report('blur', event);
  }

  // ADR 04 Amendments 2026-12-03: the states of the values a waiting commit validates that the element does not show, before
  // the sync that answers its refresh. Only the refresh of such a commit carries `commitValue`.
  function reportCommitStates(next: FormControlOptions): void {
    if (!next.controlled || next.commitValue == null || checkable) {
      return;
    }

    const shown = valueOf(element);
    const formElement = formById(element, next.formId);
    for (const value of next.value != null && next.value !== next.commitValue ? [next.commitValue, next.value] : [next.commitValue]) {
      const validity = value === shown ? null : readDetachedValidity(element, value, formElement);
      if (validity !== null) {
        report('commit', undefined, { value, validity });
      }
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    const enterOnInput = event.key === 'Enter' && element.tagName === 'INPUT';
    if (!enterOnInput && !options.reportKeys) {
      return;
    }

    const form = (element as HTMLInputElement).form ?? null;
    const sameForm = form !== null && form === formById(element, options.formId);
    report('keydown', event, { sameForm });
    if (enterOnInput && sameForm && !event.defaultPrevented) {
      // FFI-ALG-16: implicit submission runs after the keydown; the deferred commit reports the value it then has.
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => {
        enterTimer = undefined;
        report('enter', undefined, { sameForm });
      }, 0);
    }
  }

  // FLD-FOC-01 (ADR 04 Amendments 2026-12-16): the report has no value. A Blazor event handler on the element would send it
  // with every focus (`eventFieldInfo`), and a text over the hub's 32 KB message limit then closes the connection; the
  // reconnect dialog gives the focus back to the control as it closes, which closed the connection again, without end.
  // FFI-FOC-05: a form-participation input hands focus to its visible control.
  function onFocus(event: Event): void {
    if (reports && options.reportFocus) {
      report('focus', event, { value: null, validity: null });
    }
    if (!options.focusTarget) {
      return;
    }
    const target = ownerDocument(element).getElementById(options.focusTarget);
    if (target instanceof HTMLElement && target !== element) {
      target.focus();
    }
  }

  function reportFocusIfActive(): void {
    // FFI-STA-09, FLD-FOC-04: a control that already has focus when it mounts or becomes enabled acquires the flag.
    const root = element.getRootNode() as Document | ShadowRoot;
    const active = 'activeElement' in root ? root.activeElement : activeElement(ownerDocument(element));
    if (active === element) {
      report('focus', undefined, { value: null });
    }
  }

  // CHK-ARIA-07/08 (design point C4 of M2 track 5, settled by the orchestrator 2026-10-23): while the part asks for it, the native label of a
  // form-participation input is discovered on attach, after every update and after every change of the document's labels
  // and ids, and reported when it changed.
  let discoveredLabel: string | null | undefined;
  let stopWatchingLabels: (() => void) | null = null;
  function discover(): void {
    if (!options.labelFallback) {
      discoveredLabel = undefined;
      stopWatchingLabels?.();
      stopWatchingLabels = null;
      return;
    }
    stopWatchingLabels ??= watchLabels(element, discover);
    const labelId = discoverLabel(element as HTMLInputElement, element.id ? `${element.id}-label` : null);
    if (labelId !== discoveredLabel) {
      discoveredLabel = labelId;
      // The label's id travels as the report's value (one payload shape for every report).
      report('label', undefined, { value: labelId });
    }
  }

  // ADR 16 rule 6 (audit F12): the module listens for the control's events only while C# has something to do with them
  // (`reportEvents`, which an update may turn on or off). A control that starts listening after attach reports a value
  // changed while it did not, as the handover at attach does.
  let reports = false;
  function listen(on: boolean): void {
    if (on === reports) {
      return;
    }
    reports = on;
    if (on) {
      element.addEventListener('input', onValue);
      element.addEventListener('change', onValue);
      element.addEventListener('blur', onBlur);
      element.addEventListener('keydown', onKeyDown);
    } else {
      element.removeEventListener('input', onValue);
      element.removeEventListener('change', onValue);
      element.removeEventListener('blur', onBlur);
      element.removeEventListener('keydown', onKeyDown);
    }
  }

  // The handover at attach hands over the element's state: a live value that differs from the one C# rendered is the
  // user's edit, made before the module listened, so it is kept and reported rather than overwritten (settled by the
  // orchestrator 2026-10-22).
  const rendered = (options.controlled ? options.value : options.defaultValue) ?? '';
  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): the element of a moved handle is the one the part was
  // given, which the renderer created with the value frozen at the first attach: no edit, so the module shows C#'s value.
  const editedBeforeAttach = options.moved !== true && options.reportEvents !== false && tracked !== null && tracked !== rendered;
  if (editedBeforeAttach) {
    expected = rendered;
  }
  apply(options, null, editedBeforeAttach);

  // The re-review of the two phases, gap D: a submission does not write into a control the user is composing into.
  let composing = false;
  function onCompositionStart(): void {
    composing = true;
  }
  function onCompositionEnd(): void {
    composing = false;
  }

  // FFI-FRM-04, FFI-EDGE-07: the control's state is read when its form submits, in the submit task.
  const enrollment: EnrolledControl = {
    element,
    read: () => ({ id: element.id, value: valueOf(element), validity: readNativeValidity(element, formById(element, options.formId)) }),
    sync: () => report('sync', undefined),
    composing: () => composing,
  };
  let enrolledToken: string | null = null;
  function withdraw(): void {
    if (enrolledToken !== null) {
      const record = forms.get(enrolledToken);
      if (record) {
        record.controls.delete(enrollment);
        releaseFormRecord(enrolledToken, record);
      }
      enrolledToken = null;
    }
  }
  function enroll(): void {
    const token = options.formId || null;
    if (token === enrolledToken) {
      return;
    }
    withdraw();
    if (token !== null) {
      formRecord(token).controls.add(enrollment);
      enrolledToken = token;
    }
  }
  enroll();
  listen(options.reportEvents !== false);
  // M5 track 4, design point 4 (a)+(i) (settled by the orchestrator 2026-11-04): a list root's form-participation input owns
  // no value of its own. An autofill's `change` is reported once (ADR 16 rule 6) with the text, `defaultPrevented` and the
  // event, and the committed value is put back inside the dispatch; a value the root matches arrives through `update`.
  function onAutofill(event: Event): void {
    if (options.reportAutofill !== true) {
      return;
    }
    const text = valueOf(element) ?? '';
    channel.report('OnAutofill', { text, defaultPrevented: event.defaultPrevented, event: eventInfo(event) });
    if (options.controlled && !checkable) {
      setValue(options.value ?? '');
      if ('defaultValue' in element) {
        (element as HTMLInputElement).defaultValue = options.value ?? '';
      }
    }
  }
  element.addEventListener('change', onAutofill);
  element.addEventListener('compositionstart', onCompositionStart);
  element.addEventListener('compositionend', onCompositionEnd);
  const removeEnterSubmission = createEnterSubmission(element, () => options.enterSubmit === true && !options.disabled);
  if (options.autoFocus && !options.disabled) {
    // FLD-FOC-04: the renderer replaces a prerendered element when the page becomes interactive, which loses the focus
    // the browser's autofocus gave it; the module focuses the control once, at attach, unless something else has focus.
    const doc = ownerDocument(element);
    const active = activeElement(doc);
    if (active === null || active === doc.body) {
      element.focus();
    }
  }
  // After the autofocus, whose focus `reportFocusIfActive` reports below.
  element.addEventListener('focus', onFocus);
  if (editedBeforeAttach) {
    reportInput(undefined);
  }
  if (reports && !options.disabled) {
    reportFocusIfActive();
  }
  discover();

  return {
    update(optionsJson: string) {
      const previous = options;
      options = parseOptions<FormOptions>(optionsJson).control ?? {};
      enroll();
      apply(options, previous);
      if (!reports && options.reportEvents !== false) {
        listen(true);
        const current = valueOf(element);
        if (current !== tracked) {
          tracked = current;
          reportInput(undefined);
        }
      } else {
        listen(options.reportEvents !== false);
      }
      if ((options.revision ?? 0) > (previous.revision ?? 0)) {
        reportCommitStates(options);
        report('sync', undefined);
      }
      if (reports && previous.disabled && !options.disabled) {
        reportFocusIfActive();
      }
      discover();
    },
    dispose() {
      withdraw();
      stopInputWatch?.();
      clearTimeout(enterTimer);
      listen(false);
      element.removeEventListener('change', onAutofill);
      element.removeEventListener('focus', onFocus);
      element.removeEventListener('compositionstart', onCompositionStart);
      element.removeEventListener('compositionend', onCompositionEnd);
      removeEnterSubmission();
      stopWatchingLabels?.();
      stopWatchingLabels = null;
    },
  };
}

// FFI-PTR-01..04, FLD-PTR-01..04, FFI-EDGE-02. A consumer's C# pointer handler runs first inside the decision point
// `label` (fallback run) when the options say the consumer has one.
function attachLabel(element: HTMLElement, initial: FormLabelOptions, channel: TwinChannel): TwinHandle {
  let options = initial;

  function vetoed(event: Event): boolean {
    return options.decides === true && decide(channel, 'label', event, 'run') === 'stop';
  }

  function isNestedControl(event: Event): boolean {
    const target = getTarget(event) as Node | null;
    return closest(target, 'button,input,select,textarea') !== null;
  }

  // useLabel's handleInteraction: the double-click guard, then (non-native) the click-to-focus.
  function onMouseDown(event: MouseEvent): void {
    if (options.native === false || isNestedControl(event) || vetoed(event)) {
      return;
    }
    if (!event.defaultPrevented && event.detail > 1) {
      event.preventDefault();
    }
  }

  function onClick(event: MouseEvent): void {
    if (options.native !== false || isNestedControl(event) || vetoed(event)) {
      return;
    }
    if (!event.defaultPrevented && event.detail > 1) {
      event.preventDefault();
    }
    if (!options.controlId) {
      return;
    }
    const control = getControlById(element, options.controlId);
    if (control instanceof HTMLElement) {
      focusWithVisible(control);
    }
  }

  function onPointerDown(event: PointerEvent): void {
    if (options.native !== false || vetoed(event)) {
      return;
    }
    event.preventDefault();
  }

  function checkElement(): void {
    if (!options.developmentChecks) {
      return;
    }
    const isLabel = element.tagName === 'LABEL';
    const native = options.native !== false;
    if (native !== isLabel) {
      channel.report('OnLabelMismatch', { expectedNative: native });
    }
  }

  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('click', onClick);
  element.addEventListener('pointerdown', onPointerDown);
  checkElement();

  return {
    update(optionsJson: string) {
      const previous = options;
      options = parseOptions<FormOptions>(optionsJson).label ?? {};
      if ((previous.native !== false) !== (options.native !== false)) {
        checkElement();
      }
    },
    dispose() {
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('click', onClick);
      element.removeEventListener('pointerdown', onPointerDown);
    },
  };
}

// FRM-EVT-01, FFI-ALG-05, FFI-FOC-01/02, FRM-FOC-01/02 (ADR 04 Amendments 2026-10-18, the form row; the submit half of
// M2 track 2). The native submit is always prevented and reported with the state of every enrolled control; C#'s answer
// re-issues it with requestSubmit(submitter) behind a one-shot pass flag, focuses the first invalid control, or does
// nothing (design point F1: the answer is the result of the OnSubmitRequest invocation). On a runtime that is not
// in-process (Server) a request that validated answers `proceed` with no callback run, and the module sends the commit
// (OnSubmitCommit) only when no control changed since the read, so OnSubmit runs once, with the values C# validated; a
// change sends the request again (the review of audit F5).
// ADR 19 decision 5 (amending ADR 04): each submission is numbered, and an answer to any but the latest is ignored. C# can
// await external validators before it answers, so a second submission can be sent while the first waits; the first's
// late answer would otherwise act on the second's read (`lastRead`) or focus stale controls.
function attachForm(element: HTMLElement, initial: FormSubmitOptions, twinReference: DotNetTwin): FormElementTwinHandle {
  let options = initial;
  let pass = false;
  const token = initial.token || null;
  const record = token !== null ? formRecord(token) : null;
  if (record) {
    record.element = element;
  }
  (element as HTMLElement & { [formAttached]?: boolean })[formAttached] = true;

  // FRM-EVT-01, FFI-EVT-01 (audit F5): what each enrolled control held when it was last read for C#, so a submission
  // posts only values C# validated.
  let lastRead = new Map<EnrolledControl, HeldState>();

  // ADR 19 decision 5: the number of the latest submission; its request, its commit and a repeated request share it.
  let latest = 0;

  // FFI-FRM-04: every enrolled control's state, in enrolment order. A read no submission started (audit F2) also has each
  // control without an id report a `sync`, since C# finds a state by its id; those reports go before the read's answer.
  function readControls(syncUnkeyed: boolean): FormControlState[] {
    const states: FormControlState[] = [];
    const read = new Map<EnrolledControl, HeldState>();
    for (const control of record?.controls ?? []) {
      const state = control.read();
      states.push(state);
      read.set(control, heldState(control.element));
      if (syncUnkeyed && state.id === '') {
        control.sync();
      }
    }
    lastRead = read;
    return states;
  }

  // Whether a control's value or checked state differs from the last read, or a control enrolled or left since.
  function changedSinceRead(): boolean {
    const controls = record?.controls ?? new Set<EnrolledControl>();
    if (controls.size !== lastRead.size) {
      return true;
    }
    for (const control of controls) {
      if (!sameState(lastRead.get(control), heldState(control.element))) {
        return true;
      }
    }
    return false;
  }

  function send(method: 'OnSubmitRequest' | 'OnSubmitCommit', info: EventInfo, submitter: HTMLElement | null, sequence: number): void {
    const payload: FormSubmitRequest = {
      event: info,
      submitterId: submitter?.id || null,
      controls: method === 'OnSubmitRequest' ? readControls(false) : [],
    };
    twinReference.invokeMethodAsync<string>(method, JSON.stringify(payload)).then(
      (answerJson) => {
        if (sequence !== latest) {
          // A later submission superseded this one.
          return;
        }
        act(JSON.parse(answerJson) as FormSubmitAnswer, submitter, info, sequence);
      },
      (error: unknown) => {
        // The circuit is gone: nothing to submit. Anything else is a fault the page should see (audit F8); C# routes the
        // consumer's own exceptions to the form's error boundary before they get here.
        if (!isDisconnection(error)) {
          console.error(error);
        }
      },
    );
  }

  function onSubmit(event: Event): void {
    if (pass) {
      // The re-issued submission: the browser submits it. The flag serves this one event.
      pass = false;
      return;
    }
    event.preventDefault();
    send('OnSubmitRequest', eventInfo(event), (event as SubmitEvent).submitter ?? null, ++latest);
  }

  function act(answer: FormSubmitAnswer, submitter: HTMLElement | null, info: EventInfo, sequence: number): void {
    if (answer.verdict === 'blocked') {
      focusFirstInvalid(element, record, answer.focus ?? []);
      return;
    }
    if (!(element instanceof HTMLFormElement) || !element.isConnected) {
      return;
    }
    if (answer.verdict === 'proceed') {
      // Audit F5 and its review: a control changed while C# validated (a round trip on Server); C# is asked again with the
      // controls as they are now, and no callback has run yet. Otherwise C# runs the callbacks once, on the commit.
      send(changedSinceRead() ? 'OnSubmitRequest' : 'OnSubmitCommit', info, submitter, sequence);
      return;
    }
    if (answer.verdict === 'submit') {
      const button = submitter && submitter.isConnected && (submitter as HTMLButtonElement).form === element ? (submitter as HTMLButtonElement) : undefined;
      submitConfirmed(element, button);
    }
  }

  // FRM-EVT-01, FFI-EVT-01 (the review of audit F5): the browser posts what the controls hold when the re-issued
  // submission builds its entry list, inside requestSubmit. A control that changed after the read C# confirmed (while
  // OnSubmit ran, or while its answer travelled) holds the confirmed state for that synchronous submission, and the user's
  // state, with a text control's selection, is put back after it; so the post carries the values OnSubmit received. A
  // control whose state cannot be written back exactly (canWriteState) is left as the user holds it and posted so.
  function submitConfirmed(form: HTMLFormElement, button: HTMLButtonElement | undefined): void {
    const changed: [Element, HeldState, ReturnType<typeof selectionOf>][] = [];
    for (const [control, confirmed] of lastRead) {
      const current = heldState(control.element);
      if (control.element.isConnected && !sameState(confirmed, current) && canWriteState(control.element, control.composing())) {
        changed.push([control.element, current, selectionOf(control.element)]);
        writeState(control.element, confirmed);
      }
    }
    pass = true;
    const marked = form as HTMLFormElement & { [submitConfirmedMark]?: boolean };
    marked[submitConfirmedMark] = true;
    try {
      form.requestSubmit(button);
    } finally {
      pass = false;
      delete marked[submitConfirmedMark];
      for (const [control, current, selection] of changed) {
        writeState(control, current);
        if (selection) {
          try {
            (control as HTMLInputElement).setSelectionRange(selection[0], selection[1], selection[2]);
          } catch {
            // A type without a selection.
          }
        }
      }
    }
  }

  element.addEventListener('submit', onSubmit);

  return {
    read() {
      return JSON.stringify({ controls: readControls(true) } satisfies FormControlStates);
    },
    update(optionsJson: string) {
      const previous = options;
      options = parseOptions<FormOptions>(optionsJson).submit ?? {};
      // FRM-FOC-02: after a passed submission, the next change of the error map focuses the first invalid control once.
      if ((options.focusRevision ?? 0) > (previous.focusRevision ?? 0)) {
        focusFirstInvalid(element, record, options.focus ?? []);
      }
    },
    dispose() {
      element.removeEventListener('submit', onSubmit);
      delete (element as HTMLElement & { [formAttached]?: boolean })[formAttached];
      if (record && token !== null && record.element === element) {
        record.element = null;
        releaseFormRecord(token, record);
      }
    },
  };
}

// FFI-FOC-01/02, FFI-ALG-05: the first control by document order; registration order where the trees are disconnected
// (separate shadow roots). An id without a usable control is skipped. An enrolled control is found inside a shadow root.
function focusFirstInvalid(form: HTMLElement, record: FormRecord | null, ids: readonly string[]): void {
  const controls = record?.controls;
  let first: HTMLElement | null = null;
  for (const id of ids) {
    let control: Element | null = null;
    if (controls) {
      for (const candidate of controls) {
        if (candidate.element.id === id && candidate.element.isConnected) {
          control = candidate.element;
          break;
        }
      }
    }
    control ??= getControlById(form, id);
    if (control instanceof HTMLElement && (!first || comesBeforeInSameTree(control, first))) {
      first = control;
    }
  }
  if (!first) {
    return;
  }
  first.focus();
  if (first.tagName === 'INPUT') {
    (first as HTMLInputElement).select();
  }
}

function comesBeforeInSameTree(element: Node, reference: Node): boolean {
  const position = element.compareDocumentPosition(reference);
  return (position & Node.DOCUMENT_POSITION_DISCONNECTED) === 0 && (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
