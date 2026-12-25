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
import { ownerWindow } from './dom';

/** Marks a form while the `form` module issues a submission C# has confirmed, with the values it confirmed. */
const submitConfirmed = Symbol.for('iodine.form.confirmed');

/** How long a report waits for an answer, to itself or to another, before it counts as lost with the connection. */
export const RESEND_AFTER_MS = 2000;

/**
 * The reports of a field that C# has yet to answer. Blazor sends nothing again after a connection that dropped and came back,
 * and says nothing of it: the report, or the answer, is gone (R2-3 of that review). A report without an answer goes again
 * before the next one, and every `RESEND_AFTER_MS` until it has one (R3-2: the last digit of a code has no next one, and the
 * page showed the code without it for good); C# takes each revision once and answers it each time.
 */
export interface OpenReports {
  /** Sends a report, behind the ones that were lost. `deliver` learns whether it runs again. */
  send(revision: number, deliver: (again: boolean) => void): void;
  /**
   * Takes the reports C# answered off the list.
   * @returns Whether one was sent again, so what C# wrote besides its answer can be lost too.
   */
  answer(revision: number): boolean;
  /** Ends the list with the field: nothing is sent again. */
  stop(): void;
}

/**
 * Creates the list of a field's unanswered reports.
 * @returns The list.
 */
export function openReports(): OpenReports {
  let open: { revision: number; deliver(again: boolean): void }[] = [];
  let heardAt = 0;
  let resent = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const resend = () => {
    if (open.length > 0 && Date.now() - heardAt >= RESEND_AFTER_MS) {
      heardAt = Date.now();
      resent = true;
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
    send(revision, deliver) {
      resend();
      if (open.length === 0) {
        heardAt = Date.now();
      }
      open.push({ revision, deliver });
      timer ??= setInterval(resend, RESEND_AFTER_MS / 4);
      deliver(false);
    },
    answer(revision) {
      const lost = resent;
      open = open.filter((report) => report.revision > revision);
      resent &&= open.length > 0;
      heardAt = Date.now();
      if (open.length === 0) {
        rest();
      }
      return lost;
    },
    stop() {
      open = [];
      rest();
    },
  };
}

/** A field whose hidden input posts a value C# keeps. */
export interface PostingField {
  /** Gets the form that posts the field's value. */
  form(): HTMLFormElement | null;
  /** Tells whether C# has yet to answer a report of the field, or the hidden input has yet to take the value it answered. */
  behind(): boolean;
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
  /** Whether the person pressed a key, or pressed elsewhere, since. */
  left?: boolean;
}

/** The fields of one document or shadow root. */
interface FieldTree {
  fields: Set<PostingField>;
  settle(): void;
  submit(field: PostingField, post: (submit: () => void) => void): void;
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
  const { fields, settle, submit, stop } = tree;
  fields.add(field);
  return {
    settle,
    submit: (post) => submit(field, post),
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
  // still has (empty and required, or a code without its last digit). Enter presses the form's submit button, so every such
  // submission starts with a click: it runs unchecked, `submit` is held, and the one issued again is checked.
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
  const request = (form: HTMLFormElement, { submitter, left }: HeldSubmit) => {
    const button = submitter as HTMLButtonElement | null;
    const own = button?.isConnected === true && button.form === form ? button : null;
    // The browser focuses the control it refuses, which is where the keys go that a person types meanwhile (R2-4).
    if (left === true && !form.noValidate && own?.formNoValidate !== true && !form.checkValidity()) {
      return;
    }
    // A button posts its name and value unless it is disabled, as one can be by now that disables itself when pressed.
    const disabled = own?.disabled === true;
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
  const issue = (form: HTMLFormElement, submit: HeldSubmit) => {
    if (submit.post !== undefined) {
      submit.post(() => request(form, submit));
    } else {
      request(form, submit);
    }
  };

  const onLeave = () => {
    for (const submit of held.values()) {
      submit.left = true;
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
  const hold = (form: HTMLFormElement, submit: HeldSubmit) => {
    held.set(form, submit);
    win.cancelAnimationFrame(looking);
    look();
    root.addEventListener('keydown', onLeave, true);
    root.addEventListener('pointerdown', onLeave, true);
  };

  const settle = () => {
    for (const [form, submit] of [...held]) {
      if (!waits(form, submit.by)) {
        held.delete(form);
        check();
        if (form.isConnected) {
          issue(form, submit);
        }
      }
    }
    if (held.size === 0) {
      root.removeEventListener('keydown', onLeave, true);
      root.removeEventListener('pointerdown', onLeave, true);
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
    // An answer that came during the press leaves nothing to wait for, but the browser has checked nothing.
    if (!skippedCheck && !waits(form, null)) {
      // It goes, and the one held with it.
      held.delete(form);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    hold(form, { submitter: (event as SubmitEvent).submitter ?? null, by: null });
    settle();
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
    stop() {
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('submit', onSubmit, true);
      win.cancelAnimationFrame(looking);
      check();
    },
  };
}
