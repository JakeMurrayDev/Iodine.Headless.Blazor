// A submit that came before C#'s answer (the field and form audit's F7, 2026-12-01; the release-readiness work 2026-12-16,
// the owner may overturn it), for the modules of the fields whose hidden input posts a value C# keeps: `number-field`,
// `otp-field` and, since 2026-12-24, `combobox`, `select`, `slider` and `button`. Base UI's hidden input takes each keystroke's value in the keystroke's own commit;
// here C#'s answer writes it, a round trip later on Server, so a submit that came first (Enter right after typing) posted and
// validated the value before.
//
// The fields of a document or shadow root share one hold (the second round of the typing review, R2-1): a submit waits while
// any field of its form is behind, and goes once. A hold of each field's own let the first field's answer send the form with
// the second field's old value. Which form a field is in is asked when it matters, so a field can join, leave or move. The
// build puts this file into one chunk, which the modules import.
import { getTarget, isElement, isInConnectionDialog, isScriptsClick, ownerWindow, wasHeldBy } from './dom';

/** Marks a form while the `form` module issues a submission C# has confirmed, with the values it confirmed. */
const submitConfirmed = Symbol.for('iodine.form.confirmed');

/** How long a report waits for an answer, to itself or to another, before it counts as lost with the connection. */
export const RESEND_AFTER_MS = 2000;

/** How long a report waits for an answer before it goes again ahead of the person's next act, which can come as soon as the connection is back. */
const RESEND_BEFORE_ACT_MS = 500;

/**
 * The reports of a field that C# has yet to answer. Blazor sends nothing again after a connection that dropped and came back,
 * and says nothing of it: the report, or the answer, is gone (R2-3 of that review). A report without an answer goes again
 * before the next one, and every `RESEND_AFTER_MS` until it has one (R3-2: the last digit of a code has no next one, and the
 * page showed the code without it for good); C# takes each revision once and answers it each time.
 */
export interface OpenReports {
  /**
   * Sends a report, behind the ones that were lost.
   * @param isAnnounced Whether Blazor has told C# of its event: those went again ahead of that, and one that did now would take the application's
   * word on it.
   */
  send(revision: number, deliver: Deliver, isAnnounced?: boolean): void;
  /**
   * Takes the reports C# answered off the list.
   * @returns `'late'` where one was sent again after `RESEND_AFTER_MS`, so what C# wrote besides its answer can be lost too; `'early'` where one
   * was ahead of the person's next act alone, and the answer can only have been slow; or `null`.
   */
  answer(revision: number): 'late' | 'early' | null;
  /** Ends the list with the field: nothing is sent again. */
  stop(): void;
}

/**
 * Sends one report.
 * @param again Whether it was sent before.
 * @param after The number of the report before it, where that one had no answer yet and this one goes for the first time.
 */
export type Deliver = (again: boolean, after?: number) => void;

/** How long what comes behind a held submit waits for it at most. */
export const BEHIND_SUBMIT_BOUND_MS = 5000;

/** The keys that change what other keys do. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);

/**
 * Tells whether a key pressed in a field is the field's own: its reports say what the key did.
 * @param event The key's event.
 * @param handles Tells whether the field takes a key pressed by itself.
 * @returns Whether it is.
 */
export function isFieldKey(event: Event, handles: (key: string) => boolean): boolean {
  const { key, ctrlKey, metaKey, altKey } = event as KeyboardEvent;
  if (event.type !== 'keydown' || typeof key !== 'string') {
    // The browser's autofill fires a `keydown` without a key.
    return false;
  }
  // Undo, copy, paste, cut and select all; AltGr, which types, sets Ctrl and Alt on Windows.
  return MODIFIER_KEYS.has(key) || (key.length === 1 && (ctrlKey || metaKey) && !altKey ? 'zycvxa'.includes(key.toLowerCase()) : handles(key));
}

/** Watches for the application's events behind a field's reports. */
export interface EventWatch {
  /** Says that the field sent a report, or has one to send. */
  reported(): void;
  /**
   * Has something run ahead of each of the application's events and of the field's own until C# has answered every report.
   * @param run What runs.
   */
  before(run: () => void): void;
  /** Says that C# answered every report. */
  answered(): void;
  /** Ends the watch with the field. */
  stop(): void;
}

// Whether an element of the page was seen with Blazor's record of its handlers.
let recordsRead = false;

/**
 * Tells whether the application handles a focus event. The report of a focus that leaves asks for a refused number again, so it waits for the
 * application's answer unless a handler comes right behind it. Blazor 10 and 11 keep an element's handlers in a property of it.
 * @param event The event.
 * @returns Whether it does; `true` where Blazor's record can't be read.
 */
function isFocusHandled(event: Event): boolean {
  const handlesIt = (element: Element) =>
    Object.keys(element).some((key) => {
      const handlers = key.startsWith('_blazorEvents_') ? (element as unknown as Record<string, { getHandler?(name: string): unknown }>)[key] : null;
      recordsRead ||= typeof handlers?.getHandler === 'function';
      return handlers != null && handlers.getHandler?.(event.type) != null;
    });
  const path = event.composedPath().filter((target) => target instanceof Element);
  if ((event.bubbles ? path : path.slice(0, 1)).some(handlesIt)) {
    return true;
  }
  if (!recordsRead) {
    [...document.querySelectorAll('*')].some((element) => handlesIt(element) || recordsRead);
  }
  return !recordsRead;
}

/**
 * Tells C# of an event the application can have a handler for, when it comes behind reports C# has yet to answer (ADR 04
 * Amendments 2026-12-25, "the application's event behind edits that wait for a render"). A busy circuit holds the consumer's render back, and an
 * edit waits for it; Blazor's own message of the event waits for nothing, so the handler of a press or of an Enter ran before edits
 * made ahead of it, which then replaced what it set.
 * @param element An element of the field.
 * @param own Tells whether an event is one of the field's own acts, behind which the reports go on waiting.
 * @param tell Tells C#, once per report at most. The window's capture phase comes before Blazor's listener on the document.
 * @returns The watch.
 */
export function watchEventsBehind(element: Element, own: (event: Event) => boolean, tell: () => void): EventWatch {
  const win = ownerWindow(element);
  // `focusout` comes behind `blur`, whose own report it follows, and the focus of the next control behind both.
  const focusTypes = ['blur', 'focusout', 'focus', 'focusin'];
  const types = ['pointerdown', 'click', 'keydown', 'input', 'change', ...focusTypes];
  let untold = false;
  let runBefore: (() => void) | null = null;
  let listens = false;
  const onEvent = (event: Event) => {
    if (own(event)) {
      // C# need not hear of it, but it brings C# more than a report of the field's line: a stepper's step, or the application's verdict on a key.
      runBefore?.();
      return;
    }
    if ((untold || runBefore !== null) && (!focusTypes.includes(event.type) || isFocusHandled(event))) {
      runBefore?.();
      if (untold) {
        // It can send reports of its own first.
        tell();
        untold = false;
      }
    }
  };
  const listen = (on: boolean) => {
    if (listens !== on) {
      listens = on;
      for (const type of types) {
        win[on ? 'addEventListener' : 'removeEventListener'](type, onEvent, true);
      }
    }
  };
  const answered = () => {
    untold = false;
    runBefore = null;
    listen(false);
  };
  return {
    reported() {
      untold = true;
      listen(true);
    },
    before(run) {
      runBefore = run;
    },
    answered,
    stop: answered,
  };
}

/**
 * Creates the list of a field's unanswered reports.
 * @param watch The watch for the application's events behind them, or `null` where every report is answered at once.
 * @returns The list.
 */
export function openReports(watch: EventWatch | null): OpenReports {
  let open: { revision: number; deliver: Deliver }[] = [];
  let heardAt = 0;
  let resent: 'late' | 'early' | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  // C# does an edit again in the text it has by then. What the person does next comes behind the ones the connection may have taken: a button that
  // sets 40 gave 407 with a lost 7.
  const resend = (after = RESEND_AFTER_MS) => {
    if (open.length > 0 && Date.now() - heardAt >= after) {
      resent = resent === 'late' || Date.now() - heardAt >= RESEND_AFTER_MS ? 'late' : 'early';
      heardAt = Date.now();
      for (const report of open) {
        report.deliver(true);
      }
    }
  };
  const rest = () => {
    clearInterval(timer);
    timer = undefined;
  };
  return {
    send(revision, deliver, isAnnounced = false) {
      if (!isAnnounced) {
        resend(RESEND_BEFORE_ACT_MS);
      }
      if (open.length === 0) {
        heardAt = Date.now();
      }
      // Sent again in vain a moment ago, that one does not go ahead of this: C# leaves this one until it has had both, in their order. Sent again
      // it names none: all that still go have gone right ahead of it, and one that never goes again, whatever the reason, would hold it back for good.
      const after = open.at(-1)?.revision;
      open.push({ revision, deliver });
      watch?.reported();
      watch?.before(() => resend(RESEND_BEFORE_ACT_MS));
      timer ??= setInterval(() => resend(), RESEND_AFTER_MS / 4);
      deliver(false, after);
    },
    answer(revision) {
      const sentAgain = resent;
      const waiting = open.length;
      open = open.filter((report) => report.revision > revision);
      resent = open.length > 0 ? resent : null;
      if (open.length < waiting) {
        // An update of the application's own answers nothing, and one several times a second put the next copy off without end.
        heardAt = Date.now();
      }
      if (open.length === 0) {
        rest();
        watch?.answered();
      }
      return sentAgain;
    },
    stop() {
      open = [];
      rest();
      watch?.stop();
    },
  };
}

/** A field whose hidden input posts a value C# keeps. */
export interface PostingField {
  /** Gets the form that posts the field's value. */
  form(): HTMLFormElement | null;
  /** Tells whether C# has yet to answer a report of the field, or the hidden input has yet to take the value it answered. */
  behind(): boolean;
  /** Runs a held submit with the value C# answered in place, where the field shows an edit made behind the submit. */
  post?(submit: () => void): void;
}

/** A field's part in the hold of submits. */
export interface SubmitHold {
  /** Lets every held submit go that waits for no field any more: the field caught up. */
  settle(): void;
  /**
   * Submits the field's form for the field itself, once the form's other fields caught up.
   * @param post Runs the submit it is given, with the field's value to post in place.
   */
  submit(post: (submit: () => void) => void): void;
  /** Tells whether what the field does now comes behind a held submit, and waits for it. */
  holds(): boolean;
  /** Runs what the field tells C#: at once, or behind the held submits and what waits there already. */
  after(run: () => void): void;
  /** Lets a key the field handles itself wait behind the held submits, where it is pressed again. */
  later(event: KeyboardEvent): void;
  /** Takes the field out of the hold: nothing will answer for it. */
  dispose(): void;
}

/** A submit waiting for its form's fields. */
interface HeldSubmit {
  submitter: HTMLElement | null;
  /** The field that submits by itself, which does not wait for its own answers, or `null` for a submit of the person's. */
  by: PostingField | null;
  /** Runs the submit of that field. */
  post?: (submit: () => void) => void;
  /** Whether the person pressed a key, pressed elsewhere or went into a text since. */
  left?: boolean;
}

/** What waits behind a held submit: a report, a submission, or an event of the person's with its type. */
interface HeldStep {
  readonly type?: string;
  /** A submission, and its form. */
  readonly submission?: { readonly form: HTMLFormElement; readonly submit: HeldSubmit };
  run(): void;
}

/** A key that waits or has been made again, until its release: a control clicks for a Space that went down on it and up on it. */
interface HeldKey {
  readonly target: Element;
  prevented: boolean;
}

/** The fields of one document or shadow root. */
interface FieldTree {
  fields: Set<PostingField>;
  settle(): void;
  submit(field: PostingField, post: (submit: () => void) => void): void;
  holds(): boolean;
  after(run: () => void): void;
  later(event: KeyboardEvent): void;
  stop(): void;
}

const trees = new WeakMap<EventTarget, FieldTree>();

/**
 * Holds the submits of a field's form made while a field of that form is behind, hidden from every listener.
 * @param element An element of the field.
 * @param field The field.
 * @returns The field's part in the hold.
 */
export function holdSubmits(element: Element, field: PostingField): SubmitHold {
  // The window's capture phase runs before every other listener; a shadow root's, for a field inside one.
  const rootNode = element.getRootNode();
  const root: EventTarget = rootNode.nodeType === 11 ? rootNode : ownerWindow(element);
  let tree = trees.get(root);
  if (tree === undefined) {
    tree = watch(root, ownerWindow(element));
    trees.set(root, tree);
  }
  const { fields, settle, submit, holds, after, later, stop } = tree;
  fields.add(field);
  return {
    settle,
    submit: (post) => submit(field, post),
    holds,
    after,
    later,
    dispose() {
      fields.delete(field);
      if (fields.size === 0) {
        stop();
        trees.delete(root);
      }
      settle();
    },
  };
}

// The controls whose value the browser changes itself with a press or a key: what a person does in one waits for nothing.
const TEXTS = 'input:not([type=button], [type=checkbox], [type=file], [type=image], [type=radio], [type=reset], [type=submit]), textarea, select, [contenteditable]:not([contenteditable=false])';
const CONTROLS = 'button, a[href], summary, input, [role], [tabindex]';
const SUBMITS = 'button:not([type=button], [type=reset]), input[type=submit], input[type=image]';
// A button without a type submits the form it is in, and is the application's own outside one.
const submitOf = (target: Element): Element | null => {
  const button = target.closest<HTMLButtonElement>(SUBMITS);
  return button?.form != null ? button : null;
};
// What a script chooses with a click: a list, for the Enter it got. An item in a row is a grid's cell.
const ITEMS = '[role=option], [role=gridcell], [role^=menuitem]';
const ACTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'pointercancel', 'click', 'keydown', 'keyup'];

function watch(root: EventTarget, win: Window): FieldTree {
  const fields = new Set<PostingField>();
  const held = new Map<HTMLFormElement, HeldSubmit>();
  const waits = (form: HTMLFormElement, by: PostingField | null) => {
    for (const field of fields) {
      if (field !== by && field.behind() && field.form() === form) {
        return true;
      }
    }
    return false;
  };

  // The browser checks the form's constraints before it fires `submit`, and would stop a press for the value a hidden input
  // still has (empty and required, or a code without its last digit). Enter presses the form's submit button, so a person's
  // submission starts with a click: it runs unchecked, `submit` is held, and the one issued again is checked. A script's
  // `requestSubmit()` has no click, and the browser stops it there.
  const unchecked = new Set<HTMLFormElement>();
  const check = () => {
    for (const form of unchecked) {
      form.noValidate = false;
    }
    unchecked.clear();
  };
  const onClick = () => {
    for (const field of fields) {
      const form = field.behind() ? field.form() : null;
      if (form !== null && !form.noValidate) {
        form.noValidate = true;
        unchecked.add(form);
      }
    }
    if (unchecked.size > 0) {
      setTimeout(check, 0);
    }
  };

  // The form whose submission is issued here: its `submit` event goes on, and that one alone.
  let issuing: HTMLFormElement | null = null;
  const request = (form: HTMLFormElement, { submitter, by, left }: HeldSubmit) => {
    const button = submitter as HTMLButtonElement | null;
    const own = button?.isConnected === true && button.form === form ? button : null;
    // A button posts its name and value unless it is disabled, as one can be by now that disables itself when pressed.
    const disabled = own?.disabled === true;
    let submit = () => {
      // The browser focuses the control it refuses, which is where the keys go that a person types meanwhile (R2-4).
      if (left === true && !form.noValidate && own?.formNoValidate !== true && !form.checkValidity()) {
        return;
      }
      issuing = form;
      try {
        if (disabled) {
          own.disabled = false;
        }
        form.requestSubmit(own);
      } catch {
        // The submitter is no submit button any more.
        form.requestSubmit();
      } finally {
        issuing = null;
        if (disabled) {
          own.disabled = true;
        }
      }
    };
    for (const field of fields) {
      if (field !== by && field.post !== undefined && field.form() === form) {
        const inner = submit;
        submit = () => field.post!(inner);
      }
    }
    submit();
  };
  const issue = (form: HTMLFormElement, submit: HeldSubmit) => {
    if (submit.post !== undefined) {
      submit.post(() => request(form, submit));
    } else {
      request(form, submit);
    }
  };

  const onLeave = (event: Event) => {
    const target = getTarget(event);
    // A focus alone counts where the keys would go: dictation and other tools put it into a text without a press.
    if (event.type !== 'focusin' || (isElement(target) && target.closest(TEXTS) !== null)) {
      for (const submit of [...held.values(), ...line.flatMap(({ submission }) => submission?.submit ?? [])]) {
        submit.left = true;
      }
    }
  };
  // A Combobox waits for keys its list holds as well, and the list says nothing when it has run or dropped them: while a submit is
  // held, the fields are asked at each frame.
  let looking = 0;
  const look = () => {
    looking = win.requestAnimationFrame(() => {
      settle();
      if (held.size > 0) {
        look();
      }
    });
  };

  // ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits": in Base UI the form has been sent by then. An edit, or a
  // press on a control, that C# heard of first went with the submission, and the application learned of it before the submission. The
  // reports of the fields, the presses outside texts and the keys on controls wait in one line, and run once the held submits have gone: an event
  // is made again on what it was aimed at. The next submit is one of them.
  const line: HeldStep[] = [];
  let running = false;
  // Where the step that runs was in the line: a submission it makes comes ahead of what was done behind it.
  let place = 0;
  // ADR 04 Amendments 2026-12-26, "the keys behind a press that waited for a submission": a popup's trigger asks for its popup a frame after the
  // mousedown, as Base UI's does. A person's next key or press comes later than that.
  let frameOfPress = 0;
  let stopped = false;
  const waitsForFrame = (type: string | undefined) => frameOfPress !== 0 && (type === 'keydown' || type === 'pointerdown');
  let bound: ReturnType<typeof setTimeout> | undefined;
  let overdue = false;
  let pressing = false;
  // When the first of the submissions that wait was made.
  let submittedAt = 0;
  const keys = new Map<string, HeldKey>();
  // ADR 04 Amendments 2026-12-29, "an arrow key on a plain radio behind a submission": the browser moves the choice itself, for a key of the
  // person's alone, with a click on the next radio in the same task.
  let moving = false;
  const holds = () => held.size > 0 && !overdue;
  // Also what comes in that frame waits, behind what waits already.
  const isLineWaiting = () => holds() || (frameOfPress !== 0 && line.length > 0 && !running);
  // Whether held submits are being issued. The browser moves the focus to a control it refuses, and the report of that comes behind the line.
  let settling = false;
  const after = (run: () => void) => {
    if (isLineWaiting() || (settling && line.length > 0)) {
      line.push({ run });
    } else {
      run();
    }
  };
  // Past the bound the rest of the line runs, but a submission still comes behind the one of its form that waits.
  const nextStep = () => line.findIndex(({ submission }) => submission === undefined || !held.has(submission.form));
  const runLine = () => {
    if (running) {
      return;
    }
    running = true;
    try {
      for (let at = nextStep(); at !== -1 && !holds() && !waitsForFrame(line[at]!.type); at = nextStep()) {
        const [step] = line.splice(at, 1) as [HeldStep];
        place = at;
        step.run();
        if (step.type === 'mousedown' && frameOfPress === 0 && !stopped) {
          frameOfPress = win.requestAnimationFrame(() => {
            frameOfPress = 0;
            runLine();
          });
        }
      }
    } finally {
      running = false;
    }
    if (line.length === 0 && held.size === 0 && frameOfPress === 0 && keys.size === 0) {
      listen(false);
    }
  };
  // Each event is copied as it comes: the browser empties one that has ended of its target.
  const makeAgain = (event: Event, target: Element): boolean => target.isConnected && target.dispatchEvent(new (event.constructor as typeof Event)(event.type, event));
  // The browser presses a button or a link itself, for a key of the person's alone. WebKit does for any Space, on its release.
  const pressAgain = (event: KeyboardEvent, target: Element, held: HeldKey) => {
    const isDown = event.type === 'keydown';
    let clicked = false;
    const hearClick = () => (clicked = !isDown);
    target.addEventListener('click', hearClick, true);
    const ran = makeAgain(event, target);
    target.removeEventListener('click', hearClick, true);
    held.prevented = isDown ? !ran : held.prevented || !ran;
    const presses = isDown ? event.key === 'Enter' && !target.matches('input:not([type=button], [type=submit], [type=reset], [type=image])') : event.key === ' ' && held.target === target && !target.matches('a');
    if (presses && !clicked && !held.prevented && target.matches('button, a[href], summary, input')) {
      (target as HTMLElement).click();
    }
  };
  const waitsForSubmit = (event: Event, target: Element): boolean => {
    const { type } = event;
    if (type === 'keydown') {
      const { key, ctrlKey, metaKey, altKey, isComposing } = event as KeyboardEvent;
      if (key.startsWith('Arrow') && target.matches('input[type=radio]')) {
        moving = true;
        setTimeout(() => (moving = false), 0);
        return false;
      }
      const isOwn = ctrlKey || metaKey || altKey || isComposing || key === 'Tab' || key === 'Escape' || MODIFIER_KEYS.has(key) || !target.matches(CONTROLS);
      return !isOwn;
    }
    if (type === 'pointerdown' || type === 'mousedown') {
      pressing = !((event as MouseEvent).button > 0);
      return pressing;
    }
    if (type === 'click') {
      // ADR 04 Amendments 2026-12-29, "a script's own click behind a submission": the page can remove what it clicked at once. One on a submit
      // button is a submission, which has its place. A held list's item is clicked for its own Enter; and a second press on the submit button,
      // with nothing in between, is the first's.
      return !moving && (!isScriptsClick(event) || submitOf(target) !== null) && (pressing || target.closest(ITEMS) === null);
    }
    return pressing;
  };
  // A press on a submit button makes its submission at once, which finds its place itself. A second one with nothing in between is the first's.
  const submitsAgain = (submitter: Element | null) => submitter !== null && line.at(-1)?.submission?.submit.submitter === submitter;
  const submitsNow = (target: Element) => submitOf(target) !== null && (line.length === 0 || submitsAgain(submitOf(target)));
  const onAct = (event: Event) => {
    const target = getTarget(event);
    if (wasHeldBy(event, submittedAt)) {
      // A list runs a key it held while it opened: the person pressed it before the submission, which waits for what it chooses.
      return;
    }
    if (running) {
      return;
    }
    // ADR 04 Amendments 2026-12-29, "a key released once the submission has gone": the browser never had its keydown, so its repeats and its release
    // are made again too. A keydown that is no repeat means that the page never heard the release.
    const { type } = event;
    const { key, code, repeat } = event as KeyboardEvent;
    // The place on the keyboard: a letter goes up under another name where Shift was let go before it.
    const place = code || key;
    let held = type.startsWith('key') ? keys.get(place) : undefined;
    if (held !== undefined && !repeat) {
      keys.delete(place);
      held = type === 'keyup' ? held : undefined;
    }
    const isElsewhere = !isElement(target) || isInConnectionDialog(target) || target.closest(TEXTS) !== null;
    if (isElsewhere || (held === undefined && (!(isLineWaiting() || waitsForFrame(type)) || submitsNow(target) || type === 'keyup' || !waitsForSubmit(event, target)))) {
      return;
    }
    event.stopImmediatePropagation();
    if (type === 'click' || type === 'keydown' || key === ' ') {
      event.preventDefault();
    }
    if (type === 'keydown') {
      held ??= { target, prevented: false };
      keys.set(place, held);
    }
    const step = held;
    line.push({ type, run: () => void (step !== undefined ? pressAgain(event as KeyboardEvent, target, step) : makeAgain(event, target)) });
    if (!isLineWaiting()) {
      runLine();
    }
  };
  // A window without the focus hears no release.
  const onBlur = () => {
    keys.clear();
    runLine();
  };
  const listen = (on: boolean) => {
    const change = on ? 'addEventListener' : 'removeEventListener';
    win[change]('blur', onBlur);
    for (const type of ['keydown', 'pointerdown', 'focusin']) {
      root[change](type, onLeave, true);
    }
    for (const type of ACTS) {
      root[change](type, onAct, true);
    }
  };
  const hold = (form: HTMLFormElement, submit: HeldSubmit) => {
    if (held.size === 0) {
      listen(true);
      submittedAt = performance.now();
      pressing = false;
      overdue = false;
      clearTimeout(bound);
      bound = setTimeout(() => {
        overdue = true;
        runLine();
      }, BEHIND_SUBMIT_BOUND_MS);
    }
    held.set(form, submit);
    win.cancelAnimationFrame(looking);
    look();
  };

  const settle = () => {
    if (settling) {
      // A field that goes, or catches up, inside a submission: the next frame looks again.
      return;
    }
    settling = true;
    try {
      for (const [form, submit] of [...held]) {
        if (!waits(form, submit.by)) {
          held.delete(form);
          check();
          if (form.isConnected) {
            issue(form, submit);
          }
        }
      }
    } finally {
      settling = false;
    }
    if (held.size === 0) {
      clearTimeout(bound);
      runLine();
    }
  };

  const onSubmit = (event: Event) => {
    const form = event.target as HTMLFormElement & { [submitConfirmed]?: boolean };
    const skippedCheck = unchecked.has(form);
    check();
    if (form === issuing || form[submitConfirmed] === true) {
      // What was typed since belongs to the next submission. The mark serves this one event.
      issuing = null;
      delete form[submitConfirmed];
      return;
    }
    if (event.defaultPrevented) {
      return;
    }
    const submit: HeldSubmit = { submitter: (event as SubmitEvent).submitter ?? null, by: null };
    // ADR 04 Amendments 2026-12-29, "another submit button behind a submission": the application hears of both, in their order. Of the line, a
    // press that is made again there comes behind what is ahead of it alone: past the bound, a submission that still waits.
    const first = held.get(form);
    const ahead = running ? line.slice(0, place) : line;
    const isAnother = (first !== undefined && first.submitter !== submit.submitter) || ahead.some(({ submission }) => submission?.form === form);
    if (isAnother || (isLineWaiting() && line.length > 0)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (submitsAgain(submit.submitter)) {
        return;
      }
      line.splice(running ? place++ : line.length, 0, {
        submission: { form, submit },
        run: () => {
          hold(form, submit);
          settle();
        },
      });
      return;
    }
    if (!waits(form, null)) {
      // It goes, and the one held with it.
      held.delete(form);
      // An answer that came during the press leaves nothing to wait for, but the browser has checked nothing. It ignores a `requestSubmit` inside
      // the form's submission, so the check is made here (ADR 04 Amendments 2026-12-29, "a submission asked for inside itself").
      if (skippedCheck && (submit.submitter as HTMLButtonElement | null)?.formNoValidate !== true && !form.reportValidity()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    hold(form, submit);
  };

  root.addEventListener('click', onClick, true);
  root.addEventListener('submit', onSubmit, true);
  return {
    fields,
    settle,
    submit(field, post) {
      const form = field.form();
      if (form === null || typeof form.requestSubmit !== 'function') {
        return;
      }
      const submit: HeldSubmit = { submitter: null, by: field, post };
      if (!waits(form, field)) {
        issue(form, submit);
      } else if (!held.has(form)) {
        hold(form, submit);
      }
    },
    holds,
    after,
    later(event) {
      const target = getTarget(event) as Element;
      event.preventDefault();
      event.stopImmediatePropagation();
      line.push({ type: event.type, run: () => void makeAgain(event, target) });
    },
    stop() {
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('submit', onSubmit, true);
      win.cancelAnimationFrame(looking);
      win.cancelAnimationFrame(frameOfPress);
      frameOfPress = 0;
      stopped = true;
      keys.clear();
      check();
    },
  };
}
