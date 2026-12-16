// A submit that came before C#'s answer (the field and form audit's F7, 2026-12-01; the release-readiness work 2026-12-16,
// the owner may overturn it), for the modules of the fields whose hidden input posts a value C# keeps: `number-field` and
// `otp-field`. Base UI's hidden input takes each keystroke's value in the keystroke's own commit; here C#'s answer writes it,
// a round trip later on Server, so a submit that came first (Enter right after typing) posted and validated the value before.
//
// The fields of a document or shadow root share one hold (the second round of the typing review, R2-1): a submit waits while
// any field of its form is behind, and goes once. A hold of each field's own let the first field's answer send the form with
// the second field's old value. Which form a field is in is asked when it matters, so a field can join, leave or move. The
// build puts this file into one chunk, which both modules import.
import { ownerWindow } from './dom';

/** Marks a form while the `form` module issues a submission C# has confirmed, with the values it confirmed. */
const submitConfirmed = Symbol.for('iodine.form.confirmed');

/** How long a report waits for an answer, to itself or to another, before it counts as lost with the connection. */
export const RESEND_AFTER_MS = 2000;

/**
 * The reports of a field that C# has yet to answer. Blazor sends nothing again after a connection that dropped and came back,
 * and says nothing of it: the report, or the answer, is gone (R2-3 of that review). A report without an answer goes again
 * before the next one, and while a submit waits; C# takes each revision once and answers it each time.
 */
export interface OpenReports {
  /** Sends a report, behind the ones that were lost. */
  send(revision: number, deliver: () => void): void;
  /**
   * Takes the reports C# answered off the list.
   * @returns Whether one was sent again, so what C# wrote besides its answer can be lost too.
   */
  answer(revision: number): boolean;
  /** Sends the reports again that got no answer for `RESEND_AFTER_MS`. */
  resend(): void;
}

/**
 * Creates the list of a field's unanswered reports.
 * @returns The list.
 */
export function openReports(): OpenReports {
  let open: { revision: number; deliver(): void }[] = [];
  let heardAt = 0;
  let resent = false;
  const resend = () => {
    if (open.length > 0 && Date.now() - heardAt >= RESEND_AFTER_MS) {
      heardAt = Date.now();
      resent = true;
      for (const report of open) {
        report.deliver();
      }
    }
  };
  return {
    send(revision, deliver) {
      resend();
      if (open.length === 0) {
        heardAt = Date.now();
      }
      open.push({ revision, deliver });
      deliver();
    },
    answer(revision) {
      const lost = resent;
      open = open.filter((report) => report.revision > revision);
      resent &&= open.length > 0;
      heardAt = Date.now();
      return lost;
    },
    resend,
  };
}

/** A field whose hidden input posts a value C# keeps. */
export interface PostingField {
  /** Gets the form that posts the field's value. */
  form(): HTMLFormElement | null;
  /** Tells whether C# has yet to answer a report of the field, or the hidden input has yet to take the value it answered. */
  behind(): boolean;
  /** Sends the field's lost reports again. */
  resend(): void;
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
    tree = watch(root);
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

function watch(root: EventTarget): FieldTree {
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
  const resend = () => {
    for (const field of fields) {
      if (field.behind()) {
        field.resend();
      }
    }
  };
  let resending: ReturnType<typeof setInterval> | undefined;
  const hold = (form: HTMLFormElement, submit: HeldSubmit) => {
    held.set(form, submit);
    if (resending === undefined) {
      resending = setInterval(resend, RESEND_AFTER_MS / 4);
      root.addEventListener('keydown', onLeave, true);
      root.addEventListener('pointerdown', onLeave, true);
    }
    resend();
  };
  const rest = () => {
    clearInterval(resending);
    resending = undefined;
    root.removeEventListener('keydown', onLeave, true);
    root.removeEventListener('pointerdown', onLeave, true);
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
    if (held.size === 0 && resending !== undefined) {
      rest();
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
    // An answer that came during the press leaves nothing to wait for, but the browser has checked nothing.
    if (event.defaultPrevented || (!skippedCheck && !waits(form, null))) {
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
      check();
    },
  };
}
