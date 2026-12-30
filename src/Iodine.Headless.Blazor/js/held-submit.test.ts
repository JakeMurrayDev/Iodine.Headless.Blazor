// L3 for `held-submit` through the modules that use it: the fields of one form share one hold, as on a page. A field here
// is what C# renders and answers, for a NumberField and for an OtpField: the hidden input takes C#'s value with the answer.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { attach as attachButton, dispatchClickWithModifiers } from './button';
import { noteHeldKey, noteHeldKeyRun, platform } from './dom';
import { attach as attachFormModule, resetInputRevisionsForTest as resetFormRevisionsForTest } from './form';
import { BEHIND_SUBMIT_BOUND_MS, openReports } from './held-submit';
import { HELD_SUBMIT_BOUND_MS, attach as attachNumberField, resetInputRevisionsForTest as resetNumberFieldRevisionsForTest } from './number-field';
import { attach as attachOtpField } from './otp-field';
import { createFakeTwin } from './test-support/fake-twin';
import type { DotNetTwin, TwinHandle } from './twin';

// The page's flags are frozen.
vi.mock('./platform', async (importOriginal) => {
  const { platform: original, ...rest } = await importOriginal<typeof import('./platform')>();
  return { ...rest, platform: { ...original, env: { ...original.env } } };
});

const handles: TwinHandle[] = [];
const kinds = ['number', 'otp'] as const;
type Kind = (typeof kinds)[number];

/** A field in a form, and C#'s side of it. */
interface Field {
  element: HTMLElement;
  hidden: HTMLInputElement;
  handle: TwinHandle;
  /** Types the value's last character. A number field has no value for `-`. */
  type(value: string): void;
  /** The revisions of the edits sent to C#. */
  sent(): number[];
  /** The revisions of everything sent to C#, in the order it went. */
  told(): number[];
  /** C#'s answer to everything typed so far, or to what gave `value`; `write` is false while the hidden input has yet to take the value. */
  answer(options?: { write?: boolean; submitRevision?: number; submitValue?: string; value?: string }): void;
}

beforeEach(() => {
  document.body.innerHTML = '<form id="form"><button id="go" type="submit" name="action" value="save">Save</button></form><form id="other"><button id="go-other">Go</button></form>';
});

/** jsdom lets a form submit once more inside its own `submit` event; the browsers ignore that `requestSubmit`. */
beforeEach(() => {
  const submissions = new WeakMap<EventTarget, Event>();
  const onSubmit = (event: Event) => void submissions.set(event.target!, event);
  window.addEventListener('submit', onSubmit, true);
  handles.push({ update() {}, dispose: () => window.removeEventListener('submit', onSubmit, true) });
  const { requestSubmit } = HTMLFormElement.prototype;
  vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement, submitter) {
    if ((submissions.get(this)?.eventPhase ?? Event.NONE) === Event.NONE) {
      requestSubmit.call(this, submitter);
    }
  });
});

afterEach(() => {
  resetNumberFieldRevisionsForTest();
  resetFormRevisionsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const formOf = (id: string) => document.getElementById(id) as HTMLFormElement;
const press = (id = 'go') => (document.getElementById(id) as HTMLButtonElement).click();
/** Lets the microtasks and the next task run. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function hiddenInput(type: string, name: string, required: boolean): HTMLInputElement {
  const hidden = document.createElement('input');
  hidden.type = type;
  hidden.name = name;
  hidden.required = required;
  return hidden;
}

function numberField(name: string, form: HTMLFormElement, required: boolean): Field {
  const element = document.createElement('div');
  const input = document.createElement('input');
  const hidden = hiddenInput('number', name, required);
  element.append(input, hidden);
  form.prepend(...form.querySelectorAll(':scope > div'), element);
  const fake = createFakeTwin();
  const handle = attachNumberField(input, JSON.stringify({ value: '', revision: 0, hidden: '', input: { allowed: '.,-', decimal: '.', currency: '', percent: '' } }), fake.twin, [hidden]);
  return {
    element,
    hidden,
    handle,
    sent: () => fake.reported<{ revision: number }>('OnInputChange').map((report) => report.revision),
    told: () => fake.reports.map(({ payload }) => (payload as { revision?: number } | null)?.revision).filter((revision) => revision !== undefined),
    type(value) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    },
    answer({ write = true, value: text = input.value } = {}) {
      const value = text === '-' ? '' : text;
      // C# echoes the revision of the last report it received; the fields of the page number theirs from one line.
      const revision = fake.reported<{ revision: number }>('OnInputChange').at(-1)?.revision ?? 0;
      if (write) {
        hidden.value = value;
      }
      handle.update(JSON.stringify({ value: text, revision, hidden: value }));
    },
  };
}

function otpField(name: string, form: HTMLFormElement, required: boolean): Field {
  const element = document.createElement('div');
  const root = document.createElement('div');
  const ids = Array.from({ length: 4 }, (_, i) => `${name}-${i}`);
  const slots = ids.map((id) => Object.assign(document.createElement('input'), { id, required }));
  root.append(...slots);
  const hidden = hiddenInput('text', name, required);
  hidden.pattern = '\\d{4}';
  element.append(root, hidden);
  form.prepend(...form.querySelectorAll(':scope > div'), element);
  let options = { slots: ids, length: 4, value: '', revision: 0, activeIndex: 0, submitRevision: 0, submitValue: null as string | null, optimistic: true, slotPattern: '\\d{1}' };
  const fake = createFakeTwin();
  const handle = attachOtpField(root, JSON.stringify(options), fake.twin);
  let typed = '';
  return {
    element,
    hidden,
    handle,
    sent: () => fake.reported<{ revision: number }>('OnEdit').map((report) => report.revision),
    told: () => fake.reports.map(({ payload }) => (payload as { revision?: number } | null)?.revision).filter((revision) => revision !== undefined),
    type(value) {
      const slot = slots[value.length - 1]!;
      typed = value;
      slot.focus();
      slot.value = value.at(-1)!;
      slot.dispatchEvent(new Event('input', { bubbles: true }));
    },
    answer({ write = true, submitRevision = options.submitRevision, submitValue = options.submitValue ?? undefined, value = typed } = {}) {
      if (write) {
        hidden.value = value;
      }
      options = { ...options, value, revision: fake.reported<{ revision: number }>('OnEdit').at(-1)?.revision ?? 0, submitRevision, submitValue: submitValue ?? null };
      handle.update(JSON.stringify(options));
    },
  };
}

/** Adds a field to a form. An OtpField already has its code but for the last digit. */
function add(kind: Kind, name: string, { form = formOf('form'), required = false } = {}): Field {
  const field = kind === 'number' ? numberField(name, form, required) : otpField(name, form, required);
  if (kind === 'otp') {
    for (const value of ['1', '12', '123']) {
      field.type(value);
      field.answer();
    }
  }
  handles.push(field.handle);
  return field;
}

const last = (kind: Kind) => (kind === 'number' ? '7' : '1234');

/** Records what each form would post, with the submitter's name and value, and stops the navigation jsdom lacks. */
function recordPosts(): string[] {
  const posts: string[] = [];
  const onSubmit = (event: Event) => {
    if (!event.defaultPrevented) {
      const form = event.target as HTMLFormElement;
      const data = new FormData(form, (event as SubmitEvent).submitter);
      posts.push([form.id, ...[...data].map(([name, value]) => `${name}=${String(value)}`)].join(' '));
    }
    event.preventDefault();
  };
  document.body.addEventListener('submit', onSubmit);
  handles.push({ update() {}, dispose: () => document.body.removeEventListener('submit', onSubmit) });
  return posts;
}

describe('held-submit: the fields of one form', () => {
  const pairs = [['number', 'number'], ['otp', 'number'], ['number', 'otp']] as const;
  for (const [first, second] of pairs) {
    for (const required of [true, false]) {
      for (const order of ['first', 'second'] as const) {
        it(`port: a submit waits for both fields, ${first} then ${second}${required ? ', required' : ''}, the ${order} answered first`, async () => {
          const fields = [add(first, 'a', { required }), add(second, 'b', { required })] as const;
          const posts = recordPosts();
          fields[0].type(last(first));
          fields[1].type(last(second));

          press();
          const [early, late] = order === 'first' ? fields : [fields[1], fields[0]];
          early.answer();
          await settled();
          expect(posts).toEqual([]);
          late.answer();
          await settled();

          expect(posts).toEqual([`form a=${last(first)} b=${last(second)} action=save`]);
        });
      }
    }
  }

  // The `form` module writes the hidden input in an update of its own, which can come after the answer.
  for (const other of kinds) {
    it(`port: a submit waits for a hidden input that has yet to take its value, also when C# answered the ${other} field last`, async () => {
      const [field, number] = [add(other, 'a'), add('number', 'b')];
      const posts = recordPosts();
      field.type(last(other));
      number.type('7');

      press();
      number.answer({ write: false });
      field.answer();
      await settled();
      expect(posts).toEqual([]);
      number.hidden.value = '7';
      await settled();

      expect(posts).toEqual([`form a=${last(other)} b=7 action=save`]);
    });
  }

  // ADR 04 Amendments 2026-12-25, "a kept submission waits for the answer, not for the script": the held one goes within a frame of the value.
  it('port: a submit that goes before the held one has takes it with it', async () => {
    const number = add('number', 'a');
    const posts = recordPosts();
    number.type('7');

    press();
    number.answer({ write: false });
    expect(posts).toEqual([]);
    number.hidden.value = '7';
    press();
    expect(posts).toEqual(['form a=7 action=save']);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(posts).toHaveLength(1);
  });

  it('port: a submit made after the answer waits for the hidden input too, and no longer than its bound', () => {
    vi.useFakeTimers();
    const number = add('number', 'a');
    const posts = recordPosts();
    number.type('7');
    number.answer({ write: false });

    press();
    vi.advanceTimersByTime(HELD_SUBMIT_BOUND_MS - 1);
    expect(posts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(posts).toEqual(['form a=7 action=save']);

    // The wait is over for a later submit as well.
    press();
    expect(posts).toHaveLength(2);
  });

  it('port: a form that is not checked stays so, and one that is gets its check back', async () => {
    const [form, other] = [formOf('form'), formOf('other')];
    form.noValidate = true;
    const fields = [add('number', 'a'), add('number', 'b', { form: other })];
    const posts = recordPosts();
    for (const field of fields) {
      field.type('7');
    }

    press();
    await settled();
    expect([form.noValidate, other.noValidate]).toEqual([true, false]);
    for (const field of fields) {
      field.answer();
    }
    await settled();

    expect(posts).toEqual(['form a=7 action=save']);
    expect([form.noValidate, other.noValidate]).toEqual([true, false]);
  });

  it('port: a submit whose last answer came during the press is checked by the browser', async () => {
    const number = add('number', 'a', { required: true });
    const posts = recordPosts();
    number.type('-');
    document.getElementById('go')!.addEventListener('click', () => number.answer());

    press();
    await settled();

    expect(posts).toEqual([]);
  });

  // The browser ignores a `requestSubmit` inside the form's own submission.
  it.each([
    ['the button', 'go'],
    ['a button that skips the check', 'unchecked'],
  ])('port: a submit of %s whose last answer came during the press goes', async (_, id) => {
    formOf('form').insertAdjacentHTML('beforeend', '<button id="unchecked" formnovalidate>Save anyway</button>');
    const number = add('number', 'a', { required: true });
    const posts = recordPosts();
    number.type(id === 'go' ? '7' : '-');
    document.getElementById(id)!.addEventListener('click', () => number.answer());

    press(id);
    await settled();

    expect(posts).toEqual([id === 'go' ? 'form a=7 action=save' : 'form a=']);
  });

  // What holds a press makes it again before the browser has run the timer that ends the check left out for the press itself.
  it('port: a press that something held and made again at once submits', async () => {
    const number = add('number', 'a');
    const posts = recordPosts();
    number.type('7');
    document.getElementById('go')!.addEventListener('click', (event) => event.preventDefault(), { once: true });
    press();
    number.answer();

    press();
    await settled();

    expect(posts).toEqual(['form a=7 action=save']);
  });

  it('port: a form submits while a field of another form on the page is unanswered', async () => {
    const number = add('number', 'a');
    add('number', 'b', { form: formOf('other') });
    const posts = recordPosts();
    number.type('7');

    press('go-other');
    await settled();

    expect(posts).toEqual(['other b=']);
  });

  it('port: two forms hold a submit each, and each goes with its own answer', async () => {
    const [number, otp] = [add('number', 'a'), add('otp', 'b', { form: formOf('other') })];
    const posts = recordPosts();
    number.type('7');
    otp.type('1234');

    press();
    press('go-other');
    await settled();
    expect(posts).toEqual([]);
    otp.answer();
    number.answer();
    await settled();

    expect(posts).toEqual(['other b=1234', 'form a=7 action=save']);
  });

  it('port: a field that joins the form while its submit is held is waited for', async () => {
    const [number, otp] = [add('number', 'a'), add('otp', 'b', { form: formOf('other') })];
    const posts = recordPosts();
    number.type('7');
    otp.type('1234');

    press();
    document.getElementById('go')!.before(otp.element);
    number.answer();
    await settled();
    expect(posts).toEqual([]);
    otp.answer();
    await settled();

    expect(posts).toEqual(['form a=7 b=1234 action=save']);
  });

  for (const how of ['moves to another form', 'is disposed'] as const) {
    it(`port: a field that ${how} while the submit is held is waited for no longer`, async () => {
      const [number, otp] = [add('number', 'a', { required: true }), add('otp', 'b')];
      const posts = recordPosts();
      number.type('7');
      otp.type('1234');

      press();
      if (how === 'is disposed') {
        otp.handle.dispose();
        otp.element.remove();
      } else {
        formOf('other').append(otp.element);
      }
      await settled();
      expect(posts).toEqual([]);
      number.answer();
      await settled();

      expect(posts).toEqual(['form a=7 action=save']);
    });
  }

  // A lost circuit disposes each handle in turn (`disposeOnLost`), and no answer comes.
  it('port: a held submit goes once the last field that holds it lost its connection', async () => {
    const [first, second] = [add('number', 'a'), add('number', 'b')];
    const posts = recordPosts();
    first.type('7');
    second.type('8');

    press();
    first.handle.dispose();
    await settled();
    expect(posts).toEqual([]);
    second.handle.dispose();
    await settled();

    expect(posts).toEqual(['form a= b= action=save']);
  });

  // The second round of the typing review, R2-3: a connection that drops takes a report or its answer with it, and the hold
  // waited for an answer that never came.
  it.each(['number', 'otp'] as const)('port: a submit held behind a report the connection lost goes once the report was sent again, %s', async (kind) => {
    vi.useFakeTimers();
    const field = add(kind, 'a', { required: true });
    const posts = recordPosts();
    const before = field.sent().length;
    field.type(kind === 'otp' ? '1234' : '7');
    press();
    vi.advanceTimersByTime(1999);
    expect(field.sent().length).toBe(before + 1);

    vi.advanceTimersByTime(1000);
    const [first, again] = field.sent().slice(before);
    expect(again).toBe(first);
    // The other half of a lost answer is the `form` module's write of the hidden input.
    field.answer({ write: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(posts).toEqual([kind === 'otp' ? 'form a=1234 action=save' : 'form a=7 action=save']);
  });

  // The third round, R3-2: nothing but a submit or the next edit sent a lost report again, so a code whose last digit the
  // connection took stayed on the page as it was, and AutoSubmit never came.
  it.each(kinds)('port: a report the connection lost is sent again by itself until it is answered, and not once the field has gone, %s', (kind) => {
    vi.useFakeTimers();
    const field = add(kind, 'a');
    const before = field.sent().length;
    const sent = () => field.sent().slice(before).map((revision) => revision - before);
    field.type('7');
    vi.advanceTimersByTime(1999);
    expect(sent()).toEqual([1]);

    vi.advanceTimersByTime(2500);
    expect(sent()).toEqual([1, 1, 1]);
    field.answer();
    vi.advanceTimersByTime(9000);
    expect(sent()).toEqual([1, 1, 1]);

    field.type('78');
    field.handle.dispose();
    vi.advanceTimersByTime(9000);
    expect(sent()).toEqual([1, 1, 1, 2]);
  });

  // C# does an edit again in the text it has by then. A button that sets the value, pressed once the connection was back, reached it ahead of the
  // lost digit: 40 became 407.
  describe('a report without an answer', () => {
    /** What C# would hear, from an edit on: the field's reports by number, and the events on the page's button as Blazor's listener takes them. */
    function loseOne(kind: Kind) {
      vi.useFakeTimers();
      const field = add(kind, 'a');
      const button = document.body.appendChild(document.createElement('button'));
      const before = field.sent().length;
      const heard: string[] = [];
      const note = (): void => void heard.push(...field.sent().slice(before + heard.filter((entry) => !entry.includes(' ')).length).map((revision) => `${revision - before}`));
      const onEvent = (event: Event): void => {
        note();
        heard.push(`the ${event.type}`);
      };
      const types = ['pointerdown', 'click'];
      const hears = [...types, 'keydown'];
      hears.forEach((type) => document.addEventListener(type, onEvent, true));
      handles.push({ update() {}, dispose: () => hears.forEach((type) => document.removeEventListener(type, onEvent, true)) });
      field.type(last(kind));
      return {
        field,
        press: () => types.forEach((type) => button.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, detail: 1 }))),
        heard: () => {
          note();
          return heard;
        },
      };
    }

    it.each(kinds.flatMap((kind) => [
      [kind, 'back soon', 600, ['1', '1']],
      // Sent again at two seconds, in vain.
      [kind, 'away for longer', 3000, ['1', '1', '1']],
    ] as const))("port: goes again ahead of the application's next event, once for a press: %s, the connection %s", (kind, _, later, sent) => {
      const { field, press: pressButton, heard } = loseOne(kind);
      vi.advanceTimersByTime(later);
      pressButton();
      expect(heard()).toEqual([...sent, 'the pointerdown', 'the click']);

      field.answer();
      vi.advanceTimersByTime(1000);
      pressButton();
      expect(heard()).toEqual([...sent, 'the pointerdown', 'the click', 'the pointerdown', 'the click']);
    });

    it('port: goes again ahead of the next edit', () => {
      const { field, heard } = loseOne('number');
      vi.advanceTimersByTime(600);
      field.type('78');
      expect(heard()).toEqual(['1', '1', '2']);
    });

    describe('ahead of what the person does in the field itself', () => {
      /** A number with a lost digit, and its stepper. */
      function loseDigit() {
        const { field, heard } = loseOne('number');
        const input = field.element.querySelector('input')!;
        input.id = 'edited';
        const stepper = document.body.appendChild(document.createElement('button'));
        stepper.setAttribute('aria-controls', input.id);
        const act = (target: Element, type: string) => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, pointerType: 'mouse' }));
        const key = (name: string) => void input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true }));
        return { field, input, heard, stepper, act, key };
      }

      // 2026-12-30: a stepper tells C# of its step itself, and the lost 7 was typed into the number behind it: 57 for 48.
      it('port: it goes again ahead of a press on a stepper, once', () => {
        const { heard, stepper, act } = loseDigit();
        vi.advanceTimersByTime(600);
        act(stepper, 'pointerdown');
        act(stepper, 'click');
        expect(heard()).toEqual(['1', '1', 'the pointerdown', 'the click']);
      });

      it('port: it goes again ahead of the click of a tap on a stepper that began too early', () => {
        const { heard, stepper, act } = loseDigit();
        vi.advanceTimersByTime(400);
        act(stepper, 'pointerdown');
        vi.advanceTimersByTime(200);
        act(stepper, 'click');
        expect(heard()).toEqual(['1', 'the pointerdown', '1', 'the click']);
      });

      // Blazor brings C# the application's verdict on a key with the keydown, for the report that comes behind it.
      it('port: it goes again ahead of the keydown of a step key', () => {
        const { heard, key } = loseDigit();
        vi.advanceTimersByTime(600);
        key('ArrowUp');
        expect(heard()).toEqual(['1', '1', 'the keydown']);
      });

      it('port: it goes again ahead of a step of the wheel', () => {
        const { field, input } = loseDigit();
        field.handle.update(JSON.stringify({ value: '7', revision: 0, hidden: '7', input: { allowed: '.,-', decimal: '.', currency: '', percent: '', wheel: true } }));
        input.focus();
        vi.advanceTimersByTime(600);
        input.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }));
        expect(field.told()).toEqual([1, 1, 2]);
      });

      it('port: it does not go again where C# answered it', { tags: ['coverage'] }, () => {
        const { field, heard, stepper, act, key } = loseDigit();
        field.answer();
        vi.advanceTimersByTime(600);
        act(stepper, 'pointerdown');
        key('ArrowUp');
        expect(heard()).toEqual(['1', 'the pointerdown', 'the keydown']);
      });
    });

    it.each(kinds)('port: does not where the answer can still be on its way, %s', { tags: ['coverage'] }, (kind) => {
      const { press: pressButton, heard } = loseOne(kind);
      vi.advanceTimersByTime(400);
      pressButton();
      expect(heard()).toEqual(['1', 'the pointerdown', 'the click']);
    });

    // With 400 ms each way every answer is late. The field then wrote the hidden input itself, and the submission went ahead of the `form` module's
    // word to C# on the input's validity.
    it("port: a submission behind a number that was only late waits for the `form` module's write", async () => {
      vi.useFakeTimers();
      const field = add('number', 'a', { required: true });
      const posts = recordPosts();
      field.type('7');
      vi.advanceTimersByTime(600);
      press();
      expect(field.sent()).toEqual([1, 1]);

      field.answer({ write: false });
      await vi.advanceTimersByTimeAsync(0);
      expect(posts).toEqual([]);
      field.hidden.value = '7';
      await vi.advanceTimersByTimeAsync(0);
      expect(posts).toEqual(['form a=7 action=save']);
    });

    // The base posts the typed number too.
    for (const kind of kinds) {
      it(`port: a submission behind one whose answer the connection took posts the value typed, ${kind}`, { tags: kind === 'number' ? ['coverage'] : [] }, async () => {
        vi.useFakeTimers();
        const field = add(kind, 'a', { required: true });
        const posts = recordPosts();
        field.type(last(kind));
        vi.advanceTimersByTime(600);
        press();
        field.answer({ write: false });
        await vi.advanceTimersByTimeAsync(HELD_SUBMIT_BOUND_MS);
        expect(posts).toEqual([`form a=${last(kind)} action=save`]);
      });
    }
  });

  // The third round, R3-1: the answer to the last digit went with the connection, and the `form` module's write with it. The
  // answer to the blur covers both reports, so nothing was sent again, and the form posted the number from before the digit.
  it('port: a value the hidden input never got is written when the wait for it ends', () => {
    vi.useFakeTimers();
    const number = add('number', 'a', { required: true });
    const posts = recordPosts();
    number.type('7');
    number.answer();
    number.type('78');
    number.answer({ write: false });

    press();
    vi.advanceTimersByTime(HELD_SUBMIT_BOUND_MS);

    expect(posts).toEqual(['form a=78 action=save']);
  });

  it('port: a value C# wrote to the hidden input meanwhile stays when that wait ends', () => {
    vi.useFakeTimers();
    const number = add('number', 'a', { required: true });
    const posts = recordPosts();
    number.type('7');
    number.answer({ write: false });
    // A step button's value, whose update names no hidden value.
    number.hidden.value = '8';

    press();
    vi.advanceTimersByTime(HELD_SUBMIT_BOUND_MS);

    expect(posts).toEqual(['form a=8 action=save']);
  });

  // 2026-12-30: C# leaves a report that names one it has not had. One that never goes again, for whatever reason, held back all behind it for good.
  it('port: a report names the one without an answer before it the first time it goes, and not again', () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const reports = openReports(null);
    const send = (revision: number) => reports.send(revision, (again, after) => void sent.push([revision, again ? 'again' : 'first', after ?? '-'].join(' ')));
    send(1);
    send(2);
    send(3);
    vi.advanceTimersByTime(2_000);
    send(4);
    reports.stop();

    expect(sent).toEqual(['1 first -', '2 first 1', '3 first 2', '1 again -', '2 again -', '3 again -', '4 first 3']);
  });

  it('port: a report that is answered is not sent again while a person types on', () => {
    vi.useFakeTimers();
    const field = add('number', 'a');
    recordPosts();
    press();
    for (const value of ['7', '78', '789', '7890']) {
      field.type(value);
      press();
      vi.advanceTimersByTime(900);
      field.answer();
    }
    vi.advanceTimersByTime(9000);

    expect(field.sent()).toEqual([1, 2, 3, 4]);
  });

  // R2-4: the browser checks a held submit when it goes, and focuses the control it refuses.
  describe('a held submit the browser refuses', () => {
    function refusable() {
      const field = add('otp', 'a', { required: true });
      field.type('1234');
      field.answer();
      field.type('123');
      const reported = vi.spyOn(formOf('form'), 'requestSubmit');
      return { field, reported };
    }

    function cut(field: Field) {
      const slot = field.element.querySelectorAll('input')[3]!;
      field.hidden.value = '123';
      slot.value = '';
      field.answer({ write: false });
    }

    it.each([
      ['typed on', () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true }))],
      ['pressed elsewhere', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
      ['put the focus into a text without either', () => document.querySelector<HTMLInputElement>('#form input')!.focus()],
    ])('port: leaves the focus to a person who %s', async (_, goOn) => {
      const posts = recordPosts();
      const { field, reported } = refusable();
      press();
      goOn();
      cut(field);
      await settled();

      expect(posts).toEqual([]);
      expect(reported).not.toHaveBeenCalled();
    });

    it('port: is refused with the browser\'s message for a person who waits', async () => {
      const posts = recordPosts();
      const { field, reported } = refusable();
      press();
      cut(field);
      await settled();

      expect(posts).toEqual([]);
      expect(reported).toHaveBeenCalledTimes(1);
    });

    it('port: goes unchecked when its button asks for no check, also for a person who typed on', async () => {
      const { field, reported } = refusable();
      const button = document.getElementById('go') as HTMLButtonElement;
      button.formNoValidate = true;
      press();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true }));
      cut(field);
      await settled();

      expect(reported).toHaveBeenCalledExactlyOnceWith(button);
    });

    it('port: goes all the same when it is valid and the person typed on', async () => {
      const field = add('number', 'a', { required: true });
      const posts = recordPosts();
      field.type('7');
      press();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      field.answer();
      await settled();

      expect(posts).toEqual(['form a=7 action=save']);
    });
  });

  // The review's third P3 group: by the time the submit goes, the button can be another than it was at the press.
  for (const { how, change, expected } of [
    { how: 'is disabled', change: (button: HTMLButtonElement) => (button.disabled = true), expected: 'form a=7 action=save' },
    { how: 'submits no more', change: (button: HTMLButtonElement) => (button.type = 'button'), expected: 'form a=7' },
    { how: 'left the form', change: (button: HTMLButtonElement) => button.remove(), expected: 'form a=7' },
  ]) {
    it(`port: a held submit whose button ${how} goes`, async () => {
      const field = add('number', 'a');
      const posts = recordPosts();
      const button = document.getElementById('go') as HTMLButtonElement;
      field.type('7');
      press();
      change(button);
      const disabled = button.disabled;
      field.answer();
      await settled();

      expect(posts).toEqual([expected]);
      expect(button.disabled).toBe(disabled);
    });
  }

  it('port: a submit the page prevented is not held, and goes nowhere', async () => {
    // A listener added before the field's own on the same target has its say first.
    window.addEventListener('submit', (event) => event.preventDefault(), { capture: true, once: true });
    const field = add('number', 'a');
    const posts = recordPosts();
    field.type('7');
    press();
    field.answer();
    await settled();

    expect(posts).toEqual([]);
  });

  it('port: a held submit of a form taken out of the page goes nowhere', async () => {
    const field = add('number', 'a');
    const posts = recordPosts();
    const form = formOf('form');
    const requested = vi.spyOn(form, 'requestSubmit');
    field.type('7');
    press();
    form.remove();
    field.answer();
    await settled();

    expect(posts).toEqual([]);
    expect(requested).not.toHaveBeenCalled();
  });

  it('port: AutoSubmit waits for the other field, and not for its own', async () => {
    const [number, otp] = [add('number', 'a', { required: true }), add('otp', 'b', { required: true })];
    const posts = recordPosts();
    number.type('7');
    otp.type('1234');

    otp.answer({ submitRevision: 1, submitValue: '1234' });
    otp.type('1235');
    otp.answer();
    await settled();
    expect(posts).toEqual([]);
    number.answer();
    await settled();

    expect(posts).toEqual(['form a=7 b=1234']);
  });
});

// ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits". In Base UI the form has been sent by then.
describe('held-submit: what comes behind a held submit', () => {
  /** Adds a control behind the form, and records each event of a press or a key that it gets. */
  function control<T extends HTMLElement>(element: T, heard: string[]): T {
    document.body.append(element);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'keydown', 'keyup']) {
      element.addEventListener(type, () => heard.push(type));
    }
    return element;
  }
  const button = (type = 'button') => Object.assign(document.createElement('button'), { type });
  const pointer = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
  const pressOn = (element: Element) => pointer.map((type) => element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true })));
  const keyOn = (element: Element, key: string) => ['keydown', 'keyup'].map((type) => element.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, composed: true })));

  it('port: an edit goes to C# once the submission has gone, and into the next one', async () => {
    const number = add('number', 'a');
    const posts = recordPosts();
    number.type('7');
    press();
    number.type('78');
    press();
    expect(number.sent()).toHaveLength(1);

    number.answer({ value: '7' });
    await settled();
    expect(posts).toEqual(['form a=7 action=save']);
    expect(number.sent()).toHaveLength(2);
    number.answer();
    await settled();

    expect(posts).toEqual(['form a=7 action=save', 'form a=78 action=save']);
  });

  // C# takes a report behind a later one for one it has had.
  it('port: what the field reports as the browser refuses the submission comes behind the edits that wait', async () => {
    const number = add('number', 'a');
    vi.spyOn(formOf('form'), 'requestSubmit').mockImplementationOnce(() => number.element.querySelector('input')!.dispatchEvent(new FocusEvent('blur')));
    number.type('7');
    press();
    number.type('78');
    const [first] = number.told();

    number.answer({ value: '7' });
    await settled();

    expect(number.told()).toEqual([first!, first! + 1, first! + 2]);
  });

  it('port: a code changed behind a submission goes as it was, also where the browser checks its slots', async () => {
    const otp = add('otp', 'a', { required: true });
    const posts = recordPosts();
    otp.type('1234');
    press();
    otp.type('123');
    const slot = otp.element.querySelectorAll('input')[3]!;
    slot.value = '';
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    const sent = otp.sent().length;

    otp.answer({ value: '1234' });
    await settled();

    expect(posts).toEqual(['form a=1234 action=save']);
    expect(otp.sent().length).toBeGreaterThan(sent);
  });

  it("port: a press on a control comes behind the submission, and is the control's own again", async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const [own, box] = [control(button(), heard), control(Object.assign(document.createElement('input'), { type: 'checkbox' }), heard)];
    number.type('7');
    press();

    pressOn(own);
    box.click();
    expect([heard, box.checked]).toEqual([[], false]);
    number.answer();
    await settled();

    expect([heard, box.checked]).toEqual([['form a=7 action=save', ...pointer, 'click'], true]);
    // Nothing waits any more.
    own.click();
    expect(heard.at(-1)).toBe('click');
    expect(heard).toHaveLength(8);
  });

  it('port: a submission behind such a press comes after it, and one with nothing before it goes with the held one', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    number.type('7');
    press();
    press();
    own.click();
    press();

    number.answer();
    await settled();

    expect(heard).toEqual(['form a=7 action=save', 'click', 'form a=7 action=save']);
  });

  // ADR 04 Amendments 2026-12-26, "the keys behind a press that waited for a submission": a list's trigger opens on the mousedown, and asks for it a
  // frame later, as Base UI's does. No person presses a key within that frame, but the line ran both in one task, and an arrow opened the list itself.
  it('port: a key behind such a press comes a frame after it, and so does one pressed in that frame', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    own.addEventListener('mousedown', () => requestAnimationFrame(() => heard.push('opens')));
    number.type('7');
    press();
    pressOn(own);
    keyOn(own, 'ArrowDown');

    number.answer();
    await vi.waitFor(() => expect(heard).toContain('click'), { interval: 1 });
    expect(keyOn(own, 'Home')).toEqual([false, true]);
    expect(heard).toEqual(['form a=7 action=save', ...pointer]);

    await vi.waitFor(() => expect(heard).toHaveLength(11));
    expect(heard).toEqual(['form a=7 action=save', ...pointer, 'opens', 'keydown', 'keyup', 'keydown', 'keyup']);
    // Nothing waits any more.
    expect(keyOn(own, 'End')).toEqual([true, true]);
    expect(heard).toHaveLength(13);
  });

  it('port: a press behind such a press comes a frame after it', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    own.addEventListener('mousedown', () => requestAnimationFrame(() => heard.push('opens')));
    number.type('7');
    press();
    pressOn(own);
    pressOn(own);

    number.answer();

    await vi.waitFor(() => expect(heard).toHaveLength(13));
    expect(heard).toEqual(['form a=7 action=save', ...pointer, 'opens', ...pointer, 'opens']);
  });

  it.each([
    ['Enter', ['keydown', 'click', 'keyup']],
    [' ', ['keydown', 'keyup', 'click']],
    ['ArrowDown', ['keydown', 'keyup']],
  ])('port: the key "%s" on a control comes behind the submission', async (key, events) => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const [own, part] = [control(button(), heard), control(Object.assign(document.createElement('span'), { role: 'checkbox', tabIndex: 0 }), heard)];
    number.type('7');
    press();

    expect(keyOn(own, key)[0]).toBe(false);
    keyOn(part, key);
    expect(heard).toEqual([]);
    number.answer();
    await settled();

    expect(heard).toEqual(['form a=7 action=save', ...events, 'keydown', 'keyup']);
  });

  it('port: a key whose handler prevents it presses nothing behind the submission either', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    own.addEventListener('keydown', (event) => event.preventDefault());
    number.type('7');
    press();

    keyOn(own, ' ');
    keyOn(own, 'Enter');
    number.answer();
    await settled();

    expect(heard).toEqual(['form a=7 action=save', 'keydown', 'keyup', 'keydown', 'keyup']);
  });

  it("port: a press on a text, the browser's own keys and an item another part chooses wait for nothing", () => {
    const number = add('number', 'a');
    const heard: string[] = [];
    const [text, area, range, own, item] = [
      control(document.createElement('input'), heard),
      control(document.createElement('textarea'), heard),
      control(Object.assign(document.createElement('input'), { type: 'range' }), heard),
      control(button(), heard),
      control(Object.assign(document.createElement('div'), { role: 'option' }), heard),
    ];
    number.type('7');
    press();

    pressOn(text);
    keyOn(area, 'Enter');
    keyOn(range, 'ArrowRight');
    keyOn(own, 'Tab');
    keyOn(own, 'Escape');
    own.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
    item.click();

    expect(heard).toEqual([...pointer, ...Array.from({ length: 4 }, () => ['keydown', 'keyup']).flat(), 'keydown', 'click']);
  });

  // An item in a `ComboboxRow` is a grid's cell. The form went with the value from before the choice.
  for (const role of ['option', 'gridcell', 'menuitemradio']) {
    it(`port: the item a held Enter chooses goes ahead of the submission that waits for it: role "${role}"`, { tags: role === 'gridcell' ? [] : ['coverage'] }, async () => {
      const number = add('number', 'a');
      const heard = recordPosts();
      const item = control(Object.assign(document.createElement('div'), { role }), heard);
      number.type('7');
      press();

      item.click();
      expect(heard).toEqual(['click']);
      number.answer();
      await settled();

      expect(heard).toEqual(['click', 'form a=7 action=save']);
    });
  }

  // A Select's list runs the keys it held once it shows, and a Tab and an Enter on the submit button have gone ahead of them.
  it('port: a key that a list held before the submission runs ahead of it, and one it held later does not', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const number = add('number', 'a');
    const heard = recordPosts();
    const item = control(Object.assign(document.createElement('div'), { role: 'option', tabIndex: 0 }), heard);
    const [before, behind] = ['Enter', 'Home'].map((key) => new KeyboardEvent('keydown', { key })) as [KeyboardEvent, KeyboardEvent];
    const run = (event: KeyboardEvent) => {
      const again = new KeyboardEvent('keydown', { key: event.key, bubbles: true, cancelable: true });
      noteHeldKeyRun(again, event);
      return item.dispatchEvent(again);
    };
    number.type('7');
    noteHeldKey(before);
    vi.advanceTimersByTime(1);
    press();
    vi.advanceTimersByTime(1);
    noteHeldKey(behind);

    expect([run(before), run(behind)]).toEqual([true, false]);
    expect(heard).toEqual(['keydown']);
    number.answer();
    await settled();

    expect(heard).toEqual(['keydown', 'form a=7 action=save', 'keydown']);
  });

  it('port: a press that began before the submission ends without waiting', () => {
    const number = add('number', 'a');
    const heard: string[] = [];
    const own = control(button(), heard);
    number.type('7');
    own.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    press();
    own.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));

    expect(heard).toEqual(['pointerdown', 'pointerup']);
  });

  it('port: a control that has gone gets nothing, and what waits goes no later than its bound', () => {
    vi.useFakeTimers();
    const number = add('number', 'a');
    const heard = recordPosts();
    const [own, gone] = [control(button(), heard), control(button(), heard)];
    number.type('7');
    press();
    gone.click();
    own.click();
    number.type('78');
    gone.remove();

    vi.advanceTimersByTime(BEHIND_SUBMIT_BOUND_MS - 1);
    // The report without an answer is sent again meanwhile.
    expect([heard, new Set(number.sent()).size]).toEqual([[], 1]);
    vi.advanceTimersByTime(1);
    expect([heard, new Set(number.sent()).size]).toEqual([['click'], 2]);
    own.click();
    expect(heard).toEqual(['click', 'click']);
  });

  // ADR 04 Amendments 2026-12-29, "a key released once the submission has gone": the browser clicks a button for a Space whose keydown it had itself.
  // Chromium and Firefox made no click then, as the keydown was held.
  describe('a key that is still down as the submission goes', () => {
    const key = (element: Element, type: 'keydown' | 'keyup', name = ' ', repeat = false): KeyboardEvent => {
      const event = new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true, composed: true });
      element.dispatchEvent(event);
      return event;
    };
    /** A Space that goes down on a button behind a submission, which then goes. */
    async function goneMeanwhile(): Promise<{ own: HTMLButtonElement; other: HTMLButtonElement; heard: string[]; down: KeyboardEvent }> {
      const number = add('number', 'a');
      const heard = recordPosts();
      const [own, other] = [control(button(), heard), control(button(), heard)];
      number.type('7');
      press();
      const down = key(own, 'keydown');
      number.answer();
      await settled();
      expect(heard).toEqual(['form a=7 action=save', 'keydown']);
      heard.length = 0;
      return { own, other, heard, down };
    }

    it('port: a Space clicks a button once, on its release', async () => {
      const { own, heard } = await goneMeanwhile();

      expect(key(own, 'keydown', ' ', true).defaultPrevented).toBe(true);
      expect(key(own, 'keyup').defaultPrevented).toBe(true);

      expect(heard).toEqual(['keydown', 'keyup', 'click']);
      // Nothing waits any more: the next press is the browser's own.
      expect([key(own, 'keydown'), key(own, 'keyup')].map(({ defaultPrevented }) => defaultPrevented)).toEqual([false, false]);
      expect(heard).toEqual(['keydown', 'keyup', 'click', 'keydown', 'keyup']);
    });

    it('port: a Space released on another control clicks none, as in the browser', { tags: ['coverage'] }, async () => {
      const { other, heard } = await goneMeanwhile();

      key(other, 'keyup');

      expect(heard).toEqual(['keyup']);
    });

    it("port: a Space whose release the page never heard leaves the next one to the browser", { tags: ['coverage'] }, async () => {
      const { own, other, heard } = await goneMeanwhile();

      expect([key(other, 'keydown'), key(other, 'keyup')].map(({ defaultPrevented }) => defaultPrevented)).toEqual([false, false]);
      expect([key(own, 'keydown'), key(own, 'keyup')].map(({ defaultPrevented }) => defaultPrevented)).toEqual([false, false]);

      expect(heard).toEqual(['keydown', 'keyup', 'keydown', 'keyup']);
    });

    /** The types of the listeners on the window, as they come and go. */
    function windowListeners(): () => string[] {
      const live = new Map<unknown, string[]>();
      const { addEventListener, removeEventListener } = window;
      vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: unknown, options?: unknown) => {
        live.set(listener, [...(live.get(listener) ?? []).filter((other) => other !== type), type]);
        addEventListener.call(window, type, listener as EventListener, options as boolean);
      });
      vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, listener: unknown, options?: unknown) => {
        live.set(listener, (live.get(listener) ?? []).filter((other) => other !== type));
        removeEventListener.call(window, type, listener as EventListener, options as boolean);
      });
      return () => [...live.values()].flat();
    }

    // Shift+A with Shift let go first says `A` and then `a`. A window that loses the focus hears no release at all.
    it.each([
      ['comes under another name', (own: Element) => own.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true, composed: true }))],
      ['never comes, as the window lost the focus', () => window.dispatchEvent(new FocusEvent('blur'))],
      ['never comes', () => {}],
    ])('port: a key whose release %s leaves no listener behind once the field has gone', { tags: ['coverage'] }, async (release, end) => {
      const number = add('number', 'a');
      const heard = recordPosts();
      const own = control(button(), heard);
      const listeners = windowListeners();
      number.type('7');
      press();
      own.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', code: 'KeyA', shiftKey: true, bubbles: true, cancelable: true, composed: true }));
      end(own);
      number.answer();
      await settled();
      await settled();
      if (release !== 'never comes') {
        expect(listeners()).toEqual([]);
      }

      number.handle.dispose();
      await settled();
      expect(listeners()).toEqual([]);
    });

    it('port: two keys that overlap keep their own prevented defaults', async () => {
      const number = add('number', 'a');
      const heard = recordPosts();
      const own = control(button(), heard);
      own.addEventListener('keydown', (event) => event.key === 'x' && event.preventDefault());
      number.type('7');
      press();
      key(own, 'keydown');
      key(own, 'keydown', 'x');
      key(own, 'keyup');
      key(own, 'keyup', 'x');
      number.answer();
      await settled();

      expect(heard).toEqual(['form a=7 action=save', 'keydown', 'keydown', 'keyup', 'click', 'keyup']);
    });
  });

  // WebKit clicks a button, a checkbox and a summary for a Space a script made as well: two clicks, and a checkbox ended as it began.
  it('port: a Space on a control the browser clicks itself clicks it once', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const box = control(Object.assign(document.createElement('input'), { type: 'checkbox' }), heard);
    box.addEventListener('keyup', () => box.click());
    number.type('7');
    press();
    keyOn(box, ' ');
    number.answer();
    await settled();

    expect([heard, box.checked]).toEqual([['form a=7 action=save', 'keydown', 'keyup', 'click'], true]);
  });

  // ADR 04 Amendments 2026-12-29, "a script's own click behind a submission": a page saves a file with a link it adds, clicks and removes.
  it('port: a click of the application\'s script waits for nothing, and one that stands for the person\'s press does', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    number.type('7');
    press();
    // jsdom has no event of the person's: only here is a script's told from it.
    const env = platform.env as { jsdom: boolean };
    env.jsdom = false;
    onTestFinished(() => {
      env.jsdom = true;
    });

    const link = control(Object.assign(document.createElement('a'), { href: '#file' }), heard);
    link.click();
    link.remove();
    expect(heard).toEqual(['click']);
    // A Checkbox passes the click on to its input.
    const [box, input] = [document.createElement('span'), Object.assign(document.createElement('input'), { type: 'checkbox' })];
    document.body.append(box, input);
    handles.push(attachButton(box, JSON.stringify({ disabled: false, native: false, composite: false, hiddenInput: true }), createFakeTwin().twin));
    box.click();
    expect(input.checked).toBe(true);
    dispatchClickWithModifiers(own, new KeyboardEvent('keydown'));
    expect(heard).toEqual(['click']);
    number.answer();
    await settled();

    expect(heard).toEqual(['click', 'form a=7 action=save', 'click']);
  });

  // Cypress, user-event in a browser and extensions that press for a person make every event of a press. Its click carries a count, as the
  // person's does, and `element.click()` has none.
  it('port: a press a script makes as a whole keeps its click behind it', { tags: ['coverage'] }, async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(button(), heard);
    number.type('7');
    press();
    const env = platform.env as { jsdom: boolean };
    env.jsdom = false;
    onTestFinished(() => {
      env.jsdom = true;
    });

    pointer.forEach((type) => own.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, detail: 1 })));
    expect(heard).toEqual([]);
    number.answer();
    await vi.waitFor(() => expect(heard).toEqual(['form a=7 action=save', ...pointer]));
  });

  // ADR 04 Amendments 2026-12-29, "another submit button behind a submission": only the second was sent.
  it('port: a press on another submit button of the form is a submission of its own, and a second press on it is not', async () => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const draft = Object.assign(button('submit'), { name: 'action', value: 'draft' });
    formOf('form').append(draft);
    number.type('7');
    press();
    press();
    draft.click();
    pressOn(draft);

    number.answer();
    await settled();

    expect(heard).toEqual(['form a=7 action=save', 'form a=7 action=draft']);
  });

  describe('two submissions of one form', () => {
    /** A form with a number that C# has yet to answer, and a second submit button, "Draft". */
    function twoButtons(): { number: Field; heard: string[]; draft: HTMLButtonElement } {
      const number = add('number', 'a');
      const heard = recordPosts();
      const draft = Object.assign(button('submit'), { name: 'action', value: 'draft' });
      formOf('form').append(draft);
      number.type('7');
      press();
      return { number, heard, draft };
    }

    it('port: a second submission the browser refuses leaves the focus alone where the person has gone on', { tags: ['coverage'] }, async () => {
      const { number, draft } = twoButtons();
      formOf('form').append(Object.assign(document.createElement('input'), { required: true, name: 'empty' }));
      // Each call is a check of the browser's, which focuses the control it refuses.
      const asked = vi.spyOn(formOf('form'), 'requestSubmit');
      const other = document.createElement('input');
      document.body.append(other);
      draft.click();
      other.focus();
      pressOn(other);

      number.answer();
      await settled();

      expect(asked).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(other);
    });

    it.each([
      ['pressed right behind the first', 0],
      ['pressed after the bound', BEHIND_SUBMIT_BOUND_MS + 500],
    ])('port: both go where C# answers after the bound, the second %s', async (_, at) => {
      vi.useFakeTimers();
      const { number, heard, draft } = twoButtons();
      await vi.advanceTimersByTimeAsync(at);
      draft.click();
      await vi.advanceTimersByTimeAsync(BEHIND_SUBMIT_BOUND_MS + 1_000);
      expect(heard).toEqual([]);

      number.answer();
      await vi.advanceTimersByTimeAsync(100);

      expect(heard).toEqual(['form a=7 action=save', 'form a=7 action=draft']);
    });

    it('port: what comes behind the second submission waits no longer than the bound for the first', async () => {
      vi.useFakeTimers();
      const { number, heard, draft } = twoButtons();
      const own = control(button(), heard);
      draft.click();
      pressOn(own);
      await vi.advanceTimersByTimeAsync(BEHIND_SUBMIT_BOUND_MS + 100);
      expect(heard).toEqual(pointer);

      number.answer();
      await vi.advanceTimersByTimeAsync(100);
      expect(heard).toEqual([...pointer, 'form a=7 action=save', 'form a=7 action=draft']);
    });

    it("port: a submission the application asks for behind a button's, without one, is one of its own, and so is a button's behind that", async () => {
      const { number, heard, draft } = twoButtons();
      formOf('form').requestSubmit();
      draft.click();
      number.answer();
      await settled();

      expect(heard).toEqual(['form a=7 action=save', 'form a=7', 'form a=7 action=draft']);
    });

    // 2026-12-30: with another button's press before it the draft waited as a press, and its submission found the application's already in the line.
    it("port: a button's submission pressed behind another button stays ahead of one the application asks for after it", { tags: ['coverage'] }, async () => {
      const { number, heard, draft } = twoButtons();
      pressOn(control(button(), heard));
      pressOn(draft);
      formOf('form').requestSubmit();
      number.answer();
      await vi.waitFor(() => expect(heard).toHaveLength(pointer.length + 3));

      expect(heard).toEqual(['form a=7 action=save', ...pointer, 'form a=7 action=draft', 'form a=7']);
    });

    it('port: and so it does where C# answers after the bound', async () => {
      vi.useFakeTimers();
      const { number, heard, draft } = twoButtons();
      pressOn(control(button(), heard));
      pressOn(draft);
      formOf('form').requestSubmit();
      await vi.advanceTimersByTimeAsync(BEHIND_SUBMIT_BOUND_MS + 1_000);
      expect(heard).toEqual(pointer);

      number.answer();
      await vi.advanceTimersByTimeAsync(100);
      expect(heard).toEqual([...pointer, 'form a=7 action=save', 'form a=7 action=draft', 'form a=7']);
    });

    // 2026-12-30: past the bound the line runs while the first still waits. The third passed for the first, and the form ended as a draft.
    it.each([
      ['pressed', pressOn],
      ['made with an Enter, which clicks the button', (save: HTMLElement) => save.click()],
    ])('port: a third submission with the button of the first stays the last one where C# answers after the bound, %s', async (_, submit) => {
      vi.useFakeTimers();
      const { number, heard, draft } = twoButtons();
      pressOn(draft);
      await vi.advanceTimersByTimeAsync(3_000);
      submit(document.getElementById('go')!);
      await vi.advanceTimersByTimeAsync(BEHIND_SUBMIT_BOUND_MS);
      expect(heard).toEqual([]);

      number.answer();
      await vi.advanceTimersByTimeAsync(100);
      expect(heard).toEqual(['form a=7 action=save', 'form a=7 action=draft', 'form a=7 action=save']);
    });

    it("port: a button's submission behind one the application asked for without a button is one of its own", async () => {
      const number = add('number', 'a');
      const heard = recordPosts();
      number.type('7');
      formOf('form').requestSubmit();
      formOf('form').requestSubmit();
      press();
      number.answer();
      await settled();

      expect(heard).toEqual(['form a=7', 'form a=7 action=save']);
    });
  });

  // Without a type a button submits, but only the form it is in.
  it.each([
    ['button without a type', () => document.createElement('button')],
    ['button of the type submit', () => button('submit')],
    ['input of the type image', () => Object.assign(document.createElement('input'), { type: 'image' })],
  ])('port: a press on a %s that is in no form comes behind the submission', async (_, create) => {
    const number = add('number', 'a');
    const heard = recordPosts();
    const own = control(create(), heard);
    number.type('7');
    press();

    pressOn(own);
    expect(heard).toEqual([]);
    number.answer();
    await settled();

    expect(heard).toEqual(['form a=7 action=save', ...pointer]);
  });

  // ADR 04 Amendments 2026-12-29, "an arrow key on a plain radio behind a submission": the browser moves the choice itself, for a key of the
  // person's alone, with a click on the next radio.
  it('port: an arrow key on a plain radio waits for nothing, and nor does the click the browser makes of it', async () => {
    const number = add('number', 'a');
    const heard: string[] = [];
    const [one, two] = ['one', 'two'].map((value) => control(Object.assign(document.createElement('input'), { type: 'radio', name: 'size', value }), heard)) as [HTMLInputElement, HTMLInputElement];
    number.type('7');
    press();

    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    one.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    two.click();
    two.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect([heard, two.checked]).toEqual([['keydown', 'click', 'keyup'], true]);

    // A press on one waits as before.
    await new Promise((resolve) => setTimeout(resolve, 0));
    one.click();
    keyOn(one, ' ');
    expect([heard.length, one.checked]).toEqual([3, false]);
  });

  // ADR 04 Amendments 2026-12-29, "a held press while the connection is away".
  it('port: the buttons of the dialog of a lost connection wait for no submission', () => {
    const number = add('number', 'a');
    const heard: string[] = [];
    const dialog = Object.assign(document.createElement('dialog'), { id: 'components-reconnect-modal', open: true });
    const retry = control(button(), heard);
    dialog.append(retry);
    document.body.append(dialog);
    number.type('7');
    press();

    pressOn(retry);
    keyOn(retry, 'Enter');

    expect(heard).toEqual([...pointer, 'keydown', 'keyup']);
  });

  it('port: an edit that waits for a submission goes nowhere once its field has gone', async () => {
    const [number, other] = [add('number', 'a'), add('number', 'b')];
    const posts = recordPosts();
    number.type('7');
    press();
    other.type('5');
    other.handle.dispose();

    number.answer();
    await settled();

    expect([posts, other.sent()]).toEqual([['form a=7 b= action=save'], []]);
  });
});

// The library's Form asks C# before a submission goes ahead, and issues the confirmed one again itself.
describe('held-submit: in a Form', () => {
  /** Attaches the `form` module to the form; each call C# gets waits for `answer`. */
  function attachForm() {
    const calls: string[] = [];
    const waiting: ((answer: string) => void)[] = [];
    const twin: DotNetTwin = {
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(method: string): Promise<T> {
        if (!method.startsWith('OnSubmit')) {
          return Promise.resolve(undefined as T);
        }
        calls.push(method);
        return new Promise<T>((resolve) => waiting.push((answer) => resolve(answer as T)));
      },
    };
    const form = formOf('form');
    form.noValidate = true;
    handles.push(attachFormModule(form, JSON.stringify({ submit: { token: 'held-submit' } }), twin));
    return {
      calls,
      async answer(verdict: 'proceed' | 'submit' | 'blocked') {
        waiting.shift()!(JSON.stringify({ verdict }));
        await settled();
      },
    };
  }

  it('port: the submission C# confirmed goes out once, whatever was typed since', async () => {
    const { calls, answer } = attachForm();
    const [number, otp] = [add('number', 'a'), add('otp', 'b')];
    const posts = recordPosts();
    number.type('7');
    otp.type('1234');

    press();
    number.answer();
    otp.answer();
    await settled();
    expect(calls).toEqual(['OnSubmitRequest']);
    await answer('proceed');
    number.type('78');
    await answer('submit');
    expect(posts).toEqual(['form a=7 b=1234 action=save']);
    number.answer();
    await settled();

    expect(calls).toEqual(['OnSubmitRequest', 'OnSubmitCommit']);
    expect(posts).toHaveLength(1);
  });

  it('port: a submission made while the confirmed one is on its way waits for its own answers', async () => {
    const { calls, answer } = attachForm();
    const number = add('number', 'a');
    const posts = recordPosts();
    number.type('7');
    press();
    number.answer();
    await settled();

    number.type('78');
    press();
    await answer('proceed');
    await answer('submit');
    expect(posts).toEqual(['form a=7 action=save']);
    number.answer();
    await settled();
    expect(calls).toEqual(['OnSubmitRequest', 'OnSubmitCommit', 'OnSubmitRequest']);
    await answer('proceed');
    await answer('submit');

    expect(posts).toEqual(['form a=7 action=save', 'form a=78 action=save']);
  });

  it('port: a submit started by the confirmed one is held for what was typed since', async () => {
    const { calls, answer } = attachForm();
    const number = add('number', 'a');
    const posts = recordPosts();
    const form = formOf('form');
    let again = true;
    form.addEventListener('submit', (event) => {
      if (!event.defaultPrevented && again) {
        again = false;
        // The browser ignores one inside this event.
        setTimeout(() => form.requestSubmit(), 0);
      }
    });
    number.type('7');
    press();
    number.answer();
    await settled();
    number.type('78');
    await answer('submit');
    await settled();

    expect(calls).toEqual(['OnSubmitRequest']);
    number.answer();
    await settled();
    expect(calls).toEqual(['OnSubmitRequest', 'OnSubmitRequest']);
    expect(posts).toEqual(['form a=7 action=save']);
  });
});
