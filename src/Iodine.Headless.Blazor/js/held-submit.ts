// A submit that came before C#'s answer (the field and form audit's F7, 2026-12-01; the release-readiness work 2026-12-16,
// the owner may overturn it), for the modules of the fields whose hidden input posts a value C# keeps: `number-field` and
// `otp-field`. Base UI's hidden input takes each keystroke's value in the keystroke's own commit; here C#'s answer writes it,
// a round trip later on Server, so a submit that came first (Enter right after typing) posted and validated the value before.
import { ownerWindow } from './dom';

/** The submits a field holds until C# has answered its reports. */
export interface SubmitHold {
  /**
   * Tells whether a submit is held for nothing but its release.
   * @param answered The last revision C# answered.
   * @returns `true` when C# answered every report made before the held submit.
   */
  due(answered: number): boolean;
  /** Issues the held submit again, with its submitter. */
  release(): void;
  /** Stops holding submits, and lets a held one go: nothing will answer for the field. */
  dispose(): void;
}

/**
 * Holds the submits of a field's form made before C# answered every report of the field, hidden from every listener.
 * @param field An element of the field.
 * @param owner Gets the form that posts the field's value.
 * @param open Gets the revision of the last report C# has yet to answer, or 0.
 * @returns The hold.
 */
export function holdSubmits(field: Element, owner: () => HTMLFormElement | null, open: () => number): SubmitHold {
  // The window's capture phase runs before every other listener; a shadow root's, for a field inside one.
  const rootNode = field.getRootNode();
  const root: EventTarget = rootNode.nodeType === 11 ? rootNode : ownerWindow(field);
  let held: { form: HTMLFormElement; submitter: HTMLElement | null; revision: number } | null = null;

  // The browser checks the form's constraints before it fires `submit`, and would stop a press for the value the hidden
  // input still has (empty and required, or a code without its last digit). Enter presses the form's submit button, so every
  // such submission starts with a click: it runs unchecked, `submit` is held, and the one issued again is checked.
  let unchecked: HTMLFormElement | null = null;
  const check = () => {
    if (unchecked !== null) {
      unchecked.noValidate = false;
      unchecked = null;
    }
  };
  const onClick = () => {
    const form = open() === 0 ? null : owner();
    if (form !== null && !form.noValidate) {
      form.noValidate = true;
      unchecked = form;
      setTimeout(check, 0);
    }
  };

  const onSubmit = (event: Event) => {
    check();
    const revision = open();
    if (revision === 0 || event.defaultPrevented || event.target !== owner()) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    held = { form: event.target as HTMLFormElement, submitter: (event as SubmitEvent).submitter ?? null, revision };
  };

  const release = () => {
    const submit = held;
    held = null;
    check();
    if (submit === null || !submit.form.isConnected) {
      return;
    }
    const button = submit.submitter as HTMLButtonElement | null;
    try {
      submit.form.requestSubmit(button?.isConnected === true && button.form === submit.form ? button : undefined);
    } catch {
      submit.form.requestSubmit();
    }
  };

  root.addEventListener('click', onClick, true);
  root.addEventListener('submit', onSubmit, true);
  return {
    due: (answered) => held !== null && answered >= held.revision,
    release,
    dispose() {
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('submit', onSubmit, true);
      release();
    },
  };
}
