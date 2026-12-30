// L3 for the `number-field` component module, 6a's minimal surface (issue 277; design point 2 (b) and 7 (a), settled by
// the orchestrator 2026-11-18; ADR 04 Amendments 2026-11-18): the visible input's `value` handover with the revision rule,
// and the focus and blur reports with their `defaultPrevented` checks and the `input-focus` / `input-blur` decision points
// (fallback run). 6b adds the gate, paste, wheel and scrub.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { attach, HELD_SUBMIT_BOUND_MS, resetInputRevisionsForTest, type NumberFieldInputOptions, type NumberFieldOptions } from './number-field';
import type { DotNetTwin, TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin, type FakeTwinOptions } from './test-support/fake-twin';
import { errorsOfKeylessEvents } from './test-support/keyless-events';

const handles: TwinHandle[] = [];

afterEach(() => {
  resetInputRevisionsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
});

function optionsJson(overrides: Partial<NumberFieldOptions> = {}): string {
  const options: NumberFieldOptions = { value: '', revision: 0, ...overrides };
  return JSON.stringify(options);
}

function mount(options: Partial<NumberFieldOptions> = {}, twin: FakeTwinOptions = {}, rendered = ''): { input: HTMLInputElement; hidden: HTMLInputElement; handle: TwinHandle; fake: FakeTwin } {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = rendered;
  const hidden = document.createElement('input');
  hidden.type = 'number';
  document.body.append(input, hidden);
  const fake = createFakeTwin(twin);
  // C# renders the text it sends: the handover keeps `rendered` unless the options say otherwise.
  const handle = attach(input, optionsJson({ value: rendered, ...options }), fake.twin, [hidden]);
  handles.push(handle);
  return { input, hidden, handle, fake };
}

// en-US with no format: the allowed set C# computes (NUM-KEY-07) and the locale's symbols (NUM-KEY-09), in the options'
// `input` part, which C# sends at attach and again only when it changes.
const GATE: NumberFieldInputOptions = { allowed: '.,．，٫٬-+', decimal: '.', currency: '', percent: '' };
const EN_US: Partial<NumberFieldOptions> = { input: GATE };

function gate(overrides: Partial<NumberFieldInputOptions>): Partial<NumberFieldOptions> {
  return { input: { ...GATE, ...overrides } };
}

function key(input: HTMLInputElement, init: KeyboardEventInit & { which?: number }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  if (init.which !== undefined) {
    Object.defineProperty(event, 'which', { value: init.which });
  }
  input.dispatchEvent(event);
  return event;
}

function type(input: HTMLInputElement, text: string): Event {
  input.value = text;
  const event = new Event('input', { bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  return event;
}

function paste(input: HTMLInputElement, text: string | (() => string)): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  const getData = typeof text === 'string' ? () => text : text;
  Object.defineProperty(event, 'clipboardData', { value: { getData } });
  input.dispatchEvent(event);
  return event;
}

// Since 2026-12-01 (the review of the audit fixes) a step report on Server, which a fake twin is unless `synchronous`, goes
// in a task after the keydown's dispatch, or at once before the field's next report: a blur, a report of its own, is the
// barrier a test reads the step reports after.
function settle(input: HTMLInputElement): void {
  input.dispatchEvent(new FocusEvent('blur'));
}

function wheel(input: HTMLInputElement, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  input.dispatchEvent(event);
  return event;
}

describe('number-field module: the visible input', () => {
  it('port: the text is handed over at attach and follows each update', () => {
    const { input, handle } = mount({ value: '1,234' }, {}, '1,234');
    expect(input.value).toBe('1,234');

    handle.update(optionsJson({ value: '1,235' }));
    expect(input.value).toBe('1,235');
  });

  it('port: an update that echoes an older revision than the last blur report keeps the text', () => {
    const { input, handle, fake } = mount({ value: '5' }, {}, '5');

    input.value = '7';
    input.dispatchEvent(new FocusEvent('blur'));
    const [blur] = fake.reported<{ revision: number }>('OnInputBlur');
    expect(blur).toMatchObject({ revision: 1 });

    // A C# update that predates the blur (it echoes revision 0) does not overwrite the text the user left.
    handle.update(optionsJson({ value: '5', revision: 0 }));
    expect(input.value).toBe('7');

    // The update that answers the blur echoes its revision and is applied.
    handle.update(optionsJson({ value: '7.00', revision: 1 }));
    expect(input.value).toBe('7.00');
  });

  it('port: focus and blur are reported unless their default was prevented', () => {
    const { input, fake } = mount();

    input.dispatchEvent(new FocusEvent('focus'));
    input.dispatchEvent(new FocusEvent('blur'));
    expect(fake.reported('OnInputFocus')).toHaveLength(1);
    expect(fake.reported('OnInputBlur')).toHaveLength(1);

    const prevent = (event: Event) => event.preventDefault();
    input.addEventListener('focus', prevent, { capture: true });
    input.addEventListener('blur', prevent, { capture: true });
    input.dispatchEvent(new FocusEvent('focus', { cancelable: true }));
    input.dispatchEvent(new FocusEvent('blur', { cancelable: true }));
    expect(fake.reported('OnInputFocus')).toHaveLength(1);
    expect(fake.reported('OnInputBlur')).toHaveLength(1);
  });

  // NumberFieldInput.test.tsx "consumer-prevented defaults": the field is marked focused only by the module's focus
  // report, so a consumer listener that prevents the focus default keeps it unmarked.
  // 6a shipped the check, so the title is a coverage port (ADR 11 Amendments 2026-11-19).
  it('does not mark the field focused when the focus default is prevented', { tags: ['coverage'] }, () => {
    const input = document.createElement('input');
    input.type = 'text';
    document.body.appendChild(input);
    input.addEventListener('focus', (event) => event.preventDefault());
    const fake = createFakeTwin();
    handles.push(attach(input, optionsJson({ value: '1,234' }), fake.twin));

    input.dispatchEvent(new FocusEvent('focus', { cancelable: true }));

    expect(fake.reported('OnInputFocus')).toEqual([]);
  });

  it('port: a C# veto at input-focus and input-blur keeps the report back on WebAssembly', () => {
    const { input, fake } = mount({}, { synchronous: true, verdict: 'stop' });

    input.dispatchEvent(new FocusEvent('focus'));
    input.dispatchEvent(new FocusEvent('blur'));

    expect(fake.decisions.map((d) => d.point)).toEqual(['input-focus', 'input-blur']);
    expect(fake.reports).toEqual([]);

    const server = mount({}, { synchronous: false });
    server.input.dispatchEvent(new FocusEvent('focus'));
    expect(server.fake.reported('OnInputFocus')).toHaveLength(1);
  });

  it('port: dispose removes the listeners', () => {
    const { input, handle, fake } = mount();
    input.dispatchEvent(new FocusEvent('focus'));
    expect(fake.reported('OnInputFocus')).toHaveLength(1);

    handle.dispose();
    input.dispatchEvent(new FocusEvent('focus'));
    expect(fake.reported('OnInputFocus')).toHaveLength(1);
  });
});

// The input role (issue 277, 6b; ADR 04 Amendments 2026-11-18, the `number-field` scope; design points 1 (a) and 7 (a)):
// NumberFieldInput.tsx's keydown gate, change, paste and wheel handlers, the hidden input's focus redirect and autofill.
// The allowed set and the locale symbols are C#'s (decision 7 (a)); C# re-validates and parses every text it is sent.
describe('number-field module: the input role', () => {
  describe('the keydown gate', () => {
    it('port: blocks a character outside the numerals and the allowed set, and reports nothing (NUM-KEY-10)', () => {
      const { input, fake } = mount(EN_US, {}, '12');

      const event = key(input, { key: 'a' });

      expect(event.defaultPrevented).toBe(true);
      expect(fake.reports).toEqual([]);
    });

    it("port: the browser's autofill, whose keydown has no key, throws nothing (NUM-KEY-05)", () => {
      const { input, fake } = mount(EN_US, {}, '12');

      expect([errorsOfKeylessEvents(input), fake.reports]).toEqual([[], []]);
    });

    it('port: lets every supported numeral system and the allowed set through (NUM-KEY-06, NUM-KEY-07)', () => {
      const { input } = mount(EN_US);

      for (const ch of ['7', '٧', '۷', '７', '七', '〇', ',', '．', '٫']) {
        expect(key(input, { key: ch }).defaultPrevented).toBe(false);
      }
      // A character outside them is blocked (the red check's positive half).
      expect(key(input, { key: 'a' }).defaultPrevented).toBe(true);
    });

    it('port: does not intercept navigation keys, unknown multi-character keys, modifier shortcuts or IME composition (NUM-KEY-03..05)', () => {
      const { input, fake } = mount(EN_US, {}, '12');

      for (const k of ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Escape', 'PageUp', 'Insert', 'F5', 'Shift']) {
        expect(key(input, { key: k }).defaultPrevented).toBe(false);
      }
      expect(key(input, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(key(input, { key: 'a', metaKey: true }).defaultPrevented).toBe(false);
      expect(key(input, { key: 'a', altKey: true }).defaultPrevented).toBe(false);
      expect(key(input, { key: 'a', which: 229 }).defaultPrevented).toBe(false);
      settle(input);
      expect(fake.reports.map((r) => r.method)).toEqual(['OnInputBlur']);
      // A step key is intercepted and reported (the red check's positive half).
      expect(key(input, { key: 'ArrowUp' }).defaultPrevented).toBe(true);
      settle(input);
      expect(fake.reports.map((r) => r.method)).toEqual(['OnInputBlur', 'OnKeyStep', 'OnEventBehind', 'OnInputBlur']);
    });

    it('port: lets a sign through only when the text has none, all of it is selected, or the selection covers the sign (NUM-KEY-08)', () => {
      const { input } = mount(EN_US, {}, '-12');

      input.setSelectionRange(3, 3);
      expect(key(input, { key: '-' }).defaultPrevented).toBe(true);
      expect(key(input, { key: '+' }).defaultPrevented).toBe(true);

      input.setSelectionRange(0, 1);
      expect(key(input, { key: '-' }).defaultPrevented).toBe(false);

      input.setSelectionRange(0, 3);
      expect(key(input, { key: '+' }).defaultPrevented).toBe(false);

      input.value = '12';
      input.setSelectionRange(2, 2);
      expect(key(input, { key: '-' }).defaultPrevented).toBe(false);
    });

    it('port: lets the decimal separator through once unless the selection covers it (NUM-KEY-09)', () => {
      const { input } = mount(EN_US, {}, '1.5');

      input.setSelectionRange(3, 3);
      expect(key(input, { key: '.' }).defaultPrevented).toBe(true);

      input.setSelectionRange(1, 2);
      expect(key(input, { key: '.' }).defaultPrevented).toBe(false);
    });

    it('port: ArrowUp and ArrowDown, with Alt or Shift too, are prevented and reported as steps with the event (NUM-KEY-01)', () => {
      const { input, fake } = mount(EN_US, {}, '1.5');

      const up = key(input, { key: 'ArrowUp' });
      const down = key(input, { key: 'ArrowDown', altKey: true });
      settle(input);

      expect(up.defaultPrevented).toBe(true);
      expect(down.defaultPrevented).toBe(true);
      expect(fake.reported<{ key: string; revision: number }>('OnKeyStep')).toEqual([
        expect.objectContaining({ key: 'ArrowUp', revision: 1 }),
        expect.objectContaining({ key: 'ArrowDown', revision: 2 }),
      ]);
    });

    it('port: Home and End are steps only while the bound is defined (NUM-KEY-02)', () => {
      const { input, handle, fake } = mount(gate({ min: false, max: false }));

      expect(key(input, { key: 'Home' }).defaultPrevented).toBe(false);
      expect(key(input, { key: 'End' }).defaultPrevented).toBe(false);

      handle.update(optionsJson(gate({ min: true, max: true })));
      expect(key(input, { key: 'Home' }).defaultPrevented).toBe(true);
      expect(key(input, { key: 'End' }).defaultPrevented).toBe(true);
      settle(input);
      expect(fake.reported<{ key: string }>('OnKeyStep').map((r) => r.key)).toEqual(['Home', 'End']);
    });

    it('port: does nothing while disabled or read-only, or when a listener prevented the keydown (NUM-KEY-11, NUM-EVT-14)', () => {
      const disabled = mount(gate({ disabled: true }));
      const readOnly = mount(gate({ readOnly: true }));
      const prevented = mount(EN_US);
      prevented.input.addEventListener('keydown', (event) => event.preventDefault(), { capture: true });

      for (const { input, fake } of [disabled, readOnly]) {
        expect(key(input, { key: 'a' }).defaultPrevented).toBe(false);
        key(input, { key: 'ArrowUp' });
        settle(input);
        expect(fake.reports.map((r) => r.method)).toEqual(['OnInputBlur']);
      }
      key(prevented.input, { key: 'ArrowUp' });
      settle(prevented.input);
      expect(prevented.fake.reports.map((r) => r.method)).toEqual(['OnInputBlur']);
      // An enabled, editable field with no listener steps (the red check's positive half).
      const active = mount(EN_US);
      key(active.input, { key: 'ArrowUp' });
      settle(active.input);
      expect(active.fake.reports.map((r) => r.method)).toEqual(['OnKeyStep', 'OnEventBehind', 'OnInputBlur']);
    });

    it('port: a C# veto at input-key keeps the key from acting on WebAssembly (design point 1 (a))', () => {
      const { input, fake } = mount(EN_US, { synchronous: true, verdict: 'stop' });

      const event = key(input, { key: 'ArrowUp' });

      expect(fake.decisions.map((d) => d.point)).toEqual(['input-key']);
      expect(event.defaultPrevented).toBe(false);
      expect(fake.reports).toEqual([]);
    });
  });

  it('port: an update without the input part keeps the last gate (the text updates of a step stay small, ADR 16 rule 7)', () => {
    const { input, handle } = mount(EN_US, {}, '12');

    handle.update(optionsJson({ value: '13', revision: 0 }));

    expect(input.value).toBe('13');
    expect(key(input, { key: 'a' }).defaultPrevented).toBe(true);
    expect(key(input, { key: ',' }).defaultPrevented).toBe(false);
  });

  describe('the change', () => {
    it('port: an allowed text is reported with a revision (NUM-EVT-15)', () => {
      const { input, fake } = mount(EN_US);

      type(input, '1,2');

      expect(fake.reported<{ text: string; revision: number }>('OnInputChange')).toEqual([expect.objectContaining({ text: '1,2', revision: 1 })]);
    });

    // Amended 2026-12-01 (audit finding F13): Base UI marks the text as typed before the character check
    // (NumberFieldInput.tsx:237), so the reverted edit is reported as rejected, with the text it was reverted to; it was not
    // reported before.
    it('port: a text with a character outside the allowed set is reverted to the last accepted text and reported as rejected (NUM-EDGE-06, F13)', () => {
      const { input, fake } = mount(EN_US, {}, '12');

      type(input, '12a');

      expect(input.value).toBe('12');
      expect(fake.reported<{ text: string; revision: number; rejected?: boolean }>('OnInputChange')).toEqual([
        expect.objectContaining({ text: '12', revision: 1, rejected: true }),
      ]);
    });

    it('port: a change whose default a listener prevented is ignored (NUM-EVT-14)', () => {
      const { input, fake } = mount(EN_US);
      input.addEventListener('input', (event) => event.preventDefault(), { capture: true });

      type(input, '5');

      expect(fake.reports).toEqual([]);
      // Without the listener the same edit is reported (the red check's positive half).
      const other = mount(EN_US);
      type(other.input, '5');
      expect(other.fake.reports.map((r) => r.method)).toEqual(['OnInputChange']);
    });

    // Audit finding F11 (2026-12-01): React's controlled input puts its text back after a change the consumer vetoed.
    it('port: a change the decision vetoes puts the text back and is not reported (F11, NUM-EVT-14)', () => {
      const { input, fake } = mount(EN_US, { synchronous: true, verdict: 'stop' }, '5');

      type(input, '57');

      expect(fake.decisions.map((d) => d.point)).toEqual(['input-change']);
      expect(input.value).toBe('5');
      expect(fake.reports).toEqual([]);
    });
  });

  // Audit finding F8 (2026-12-01): the keys the gate takes are claimed in the target phase, so an ancestor composite leaves
  // them; a key a listener on the input prevented is not claimed, nor is one the gate lets through.
  describe('the claim of a step key', () => {
    it('port: claims the step keys and the bound keys the gate takes, before the ancestors see them (F8)', async () => {
      const { isKeyClaimed } = await import('./dom');
      const { input } = mount(gate({ min: true }));
      const seen: Record<string, boolean> = {};
      document.body.addEventListener('keydown', (event) => {
        seen[event.key] = isKeyClaimed(event);
      });

      for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'ArrowLeft', '5']) {
        key(input, { key: k });
      }

      expect(seen).toEqual({ ArrowUp: true, ArrowDown: true, Home: true, End: false, ArrowLeft: false, '5': false });
    });

    it('port: a step key a listener on the input prevented is not claimed (F8, TLB-KEY-13)', async () => {
      const { isKeyClaimed } = await import('./dom');
      const { input } = mount(EN_US);
      input.addEventListener('keydown', (event) => event.preventDefault());
      let claimed: boolean | undefined;
      document.body.addEventListener('keydown', (event) => {
        claimed = isKeyClaimed(event);
      });

      key(input, { key: 'ArrowDown' });

      expect(claimed).toBe(false);
    });
  });

  // Audit finding F7 (2026-12-01): a submit of the hidden input's form made before C# answered every report waits for the
  // answer, hidden from every listener, and is issued again with its submitter once it arrives.
  describe('a submit before C# answered', () => {
    function form(input: HTMLInputElement, hidden: HTMLInputElement) {
      const element = document.createElement('form');
      const button = document.createElement('button');
      button.type = 'submit';
      button.id = 'go';
      element.append(input, hidden, button);
      document.body.append(element);
      const submits: { value: string; submitter: string | null }[] = [];
      element.addEventListener('submit', (event) => {
        event.preventDefault();
        submits.push({ value: hidden.value, submitter: (event as SubmitEvent).submitter?.id ?? null });
      });
      return { element, button, submits };
    }

    // The `form` module writes the hidden input's value from its own update, in either order with this module's; the held
    // submit goes once both arrived, in a microtask after the write (the `form` module's validity report goes first).
    for (const order of ['the echo first', 'the hidden value first'] as const) {
      it(`port: waits for C#'s answer and the hidden input's value, ${order}, then submits again with the submitter (F7, NUM-FRM-01)`, async () => {
        const { input, hidden, handle } = mount({ ...EN_US, hidden: '' });
        const { button, submits } = form(input, hidden);

        type(input, '50');
        button.click();
        expect(submits).toEqual([]);

        if (order === 'the echo first') {
          handle.update(optionsJson({ value: '50', revision: 1, hidden: '50' }));
          await Promise.resolve();
          expect(submits).toEqual([]);
          hidden.value = '50';
        } else {
          hidden.value = '50';
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(submits).toEqual([]);
          handle.update(optionsJson({ value: '50', revision: 1, hidden: '50' }));
        }
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(submits).toEqual([{ value: '50', submitter: 'go' }]);
      });
    }

    it("port: the browser's check of the hidden input waits for C#'s value too (F7)", async () => {
      const { input, hidden, handle } = mount({ ...EN_US, hidden: '' });
      const { button, submits } = form(input, hidden);
      hidden.required = true;

      type(input, '5');
      button.click();
      hidden.value = '5';
      handle.update(optionsJson({ value: '5', revision: 1, hidden: '5' }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(submits).toEqual([{ value: '5', submitter: 'go' }]);
    });

    // Coverage (ADR 11 Amendments 2026-11-19): pairs the red held-submit titles: a submit after C# answered every report must still go through at once.
    it('port: a submit after C# answered every report goes through at once (F7)', { tags: ['coverage'] }, () => {
      const { input, hidden, handle } = mount(EN_US);
      const { button, submits } = form(input, hidden);
      type(input, '5');
      handle.update(optionsJson({ value: '5', revision: 1, hidden: '5' }));
      hidden.value = '5';

      button.click();

      expect(submits).toEqual([{ value: '5', submitter: 'go' }]);
    });

    // The owner's list of 2026-12-24, group 2: the steps of a stepper are the `button` module's reports, which carry no revision, so the
    // form sent the number from before the press.
    describe('behind a press on a stepper', () => {
      const pressed = (synchronous = false) => {
        const { input, hidden, handle, fake } = mount({ ...EN_US, hidden: '5' }, { synchronous }, '5');
        input.id = 'amount';
        hidden.value = '5';
        const { element, button, submits } = form(input, hidden);
        const stepper = document.createElement('button');
        stepper.type = 'button';
        stepper.setAttribute('aria-controls', input.id);
        // The `button` module's own report.
        const order: string[] = [];
        stepper.addEventListener('pointerdown', () => order.push(`tick behind ${fake.reported('OnStepperPress').length} questions`));
        element.append(stepper);
        return { input, hidden, handle, fake, button, submits, stepper, order };
      };

      it('port: waits for C#\'s answer to the question that follows the press', async () => {
        const { hidden, handle, fake, button, submits, stepper, order } = pressed();
        stepper.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
        button.click();
        expect(submits).toEqual([]);
        await vi.waitFor(() => expect(fake.reported('OnStepperPress')).toHaveLength(1));
        expect(order).toEqual(['tick behind 0 questions']);

        const { revision } = fake.reported<{ revision: number }>('OnStepperPress')[0]!;
        hidden.value = '6';
        handle.update(optionsJson({ value: '6', revision, hidden: '6' }));
        await vi.waitFor(() => expect(submits).toEqual([{ value: '6', submitter: 'go' }]));
      });

      it('port: waits for a step that a click makes, or a release beside the button ends', () => {
        const { fake, button, submits, stepper, input } = pressed();
        stepper.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
        stepper.click();
        // The field's next report goes behind them.
        settle(input);
        expect(fake.reports.map((report) => report.method)).toEqual(['OnStepperPress', 'OnStepperPress', 'OnStepperPress', 'OnEventBehind', 'OnInputBlur']);
        button.click();
        expect(submits).toEqual([]);
      });

      it('port: asks nothing on WebAssembly', () => {
        const { fake, button, submits, stepper } = pressed(true);
        stepper.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
        button.click();
        expect([submits.length, fake.reported('OnStepperPress')]).toEqual([1, []]);
      });
    });

    // Blazor tells C# of a key at once, and the report of its step waits behind the submission. C# kept the application's word on the last key alone,
    // so a step the application had prevented was made (2026-12-30).
    it('port: a step that waited behind a submission says how many keys came behind it (NUM-KEY-11)', async () => {
      const { input, hidden, handle, fake } = mount({ ...EN_US, hidden: '' });
      const { button, submits } = form(input, hidden);
      type(input, '5');
      button.click();
      for (const pressed of ['ArrowUp', '1', 'ArrowUp', 'ArrowDown']) {
        key(input, { key: pressed });
      }
      const sent = () => fake.reported<{ key: string; behind?: number }>('OnKeyStep').map((step) => [step.key, step.behind]);
      expect([submits, sent()]).toEqual([[], []]);

      hidden.value = '5';
      handle.update(optionsJson({ value: '5', revision: 1, hidden: '5' }));
      await vi.waitFor(() => expect(sent()).toEqual([['ArrowUp', 3], ['ArrowUp', 1], ['ArrowDown', undefined]]));
      expect(submits).toHaveLength(1);
    });

    // On a busy page the second key can come before the task that sends the first one's step. Blazor's listener is on the document.
    it('port: the step of a key goes ahead of Blazor\'s event of the next one (NUM-KEY-11)', () => {
      const order: string[] = [];
      let steps = () => 0;
      const blazor = () => order.push(`key behind ${steps()} steps`);
      document.addEventListener('keydown', blazor);
      try {
        const { input, fake } = mount(EN_US);
        steps = () => fake.reported('OnKeyStep').length;
        key(input, { key: 'ArrowUp' });
        key(input, { key: 'ArrowUp' });
        key(input, { key: '1' });
        expect(order).toEqual(['key behind 0 steps', 'key behind 1 steps', 'key behind 2 steps']);
      } finally {
        document.removeEventListener('keydown', blazor);
      }
    });

    it('port: a held submit goes ahead when the field is disposed (F7)', () => {
      const { input, hidden, handle } = mount(EN_US);
      const { button, submits } = form(input, hidden);
      type(input, '5');
      button.click();
      expect(submits).toEqual([]);

      handle.dispose();

      expect(submits).toHaveLength(1);
    });

    // The review of the audit fixes (2026-12-01): a hidden input that never takes C#'s value (a browser that sanitises it, a
    // `form` module that does not write it) must not hold the submit for ever; after 2 s from C#'s answer it goes with the
    // value the hidden input holds.
    it('port: a held submit goes 2 s after C#\'s answer with C#\'s value when the hidden input never took it (F7)', () => {
      vi.useFakeTimers();
      try {
        const { input, hidden, handle } = mount({ ...EN_US, hidden: '' });
        const { button, submits } = form(input, hidden);
        type(input, '50');
        button.click();
        handle.update(optionsJson({ value: '50', revision: 1, hidden: '50' }));

        vi.advanceTimersByTime(1999);
        expect(submits).toEqual([]);
        vi.advanceTimersByTime(1);

        expect(submits).toEqual([{ value: '50', submitter: 'go' }]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // The application's button behind an edit: C#'s answer to the edit and the value the application set can come in one packet.
  it('port: the hidden input keeps the value the application set back right behind an edit', async () => {
    vi.useFakeTimers();
    try {
      const { input, hidden, handle } = mount({ ...EN_US, hidden: '40' }, {}, '40');
      hidden.value = '40';
      type(input, '403');

      handle.update(optionsJson({ value: '403', revision: 1, hidden: '403' }));
      hidden.value = '403';
      hidden.value = '40';
      handle.update(optionsJson({ value: '40', revision: 1, hidden: '40' }));
      await vi.advanceTimersByTimeAsync(HELD_SUBMIT_BOUND_MS + 1);

      expect([input.value, hidden.value]).toEqual(['40', '40']);
    } finally {
      vi.useRealTimers();
    }
  });

  // The review of the audit fixes (2026-12-01; finding F9): on Server the step report must reach C# after Blazor's dispatch
  // of the same keydown, whose consumer verdict C# reads, whenever Blazor's document listener was added (a consumer handler
  // first rendered after the module attached puts it after the module's). The report goes after the dispatch's task, and
  // before any later report of the field, so the field's own order holds.
  describe('the step report on Server', () => {
    it('port: is sent after a document listener added after the module has run (F9, NUM-KEY-11)', async () => {
      const { input, fake } = mount(EN_US);
      const seen: number[] = [];
      const late = () => seen.push(fake.reported('OnKeyStep').length);
      document.addEventListener('keydown', late);
      try {
        key(input, { key: 'ArrowUp' });
      } finally {
        document.removeEventListener('keydown', late);
      }

      expect(seen).toEqual([0]);
      // The task after the dispatch sends it, with no report of the field to flush it.
      await vi.waitFor(() => expect(fake.reported('OnKeyStep')).toHaveLength(1));
    });

    // Coverage (ADR 11 Amendments 2026-11-19): pins the order the fix keeps: the step report goes before a later report of the field (review commit e99fbabe).
    it('port: is sent before a later report of the field (F9)', { tags: ['coverage'] }, () => {
      const { input, fake } = mount(EN_US);

      key(input, { key: 'ArrowUp' });
      input.dispatchEvent(new FocusEvent('blur'));

      expect(fake.reports.map((r) => r.method)).toEqual(['OnKeyStep', 'OnEventBehind', 'OnInputBlur']);
    });

    // Coverage (ADR 11 Amendments 2026-11-19): pins what the fix keeps: on WebAssembly the step report still goes in the dispatch (review commit e99fbabe).
    it('port: is sent in the dispatch on WebAssembly, where the decision took the verdict (F9)', { tags: ['coverage'] }, () => {
      const { input, fake } = mount(EN_US, { synchronous: true });

      key(input, { key: 'ArrowUp' });

      expect(fake.reported('OnKeyStep')).toHaveLength(1);
    });

    // Blazor sends nothing again, so C# asks the application itself about an event that went with the connection (2026-12-30).
    it('port: says so where it is sent again, and so does the report of a blur (NUM-KEY-11, NUM-EVT-14)', () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      try {
        const { input, fake } = mount(EN_US);
        key(input, { key: 'ArrowUp' });
        input.dispatchEvent(new FocusEvent('blur'));
        vi.advanceTimersByTime(2_000);

        const reports = fake.reports.filter(({ method }) => method !== 'OnEventBehind').map(({ method, payload }) => [method, (payload as { again?: boolean }).again]);
        expect(reports).toEqual([['OnKeyStep', undefined], ['OnInputBlur', undefined], ['OnKeyStep', true], ['OnInputBlur', true]]);
      } finally {
        vi.useRealTimers();
      }
    });

    // Blazor tells C# of the key first. A lost one that went again before the key's own report took the application's word on that key (2026-12-30).
    it('port: a lost one does not go again between a key and the report of its step (NUM-KEY-11)', () => {
      vi.stubGlobal('MessageChannel', undefined);
      vi.useFakeTimers();
      try {
        const { input, fake } = mount(EN_US);
        const sent = () => fake.reported<{ revision: number }>('OnKeyStep').map(({ revision }) => revision);
        key(input, { key: 'ArrowUp' });
        vi.advanceTimersByTime(490);
        key(input, { key: 'ArrowUp' });
        vi.setSystemTime(Date.now() + 20);
        vi.advanceTimersByTime(10);
        expect(sent()).toEqual([1, 2]);

        key(input, { key: 'ArrowUp' });
        vi.advanceTimersByTime(10);
        expect(sent()).toEqual([1, 2, 1, 2, 3]);
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });

    // C# takes each number once, so a step that came first passed for the lost ones ahead of it (2026-12-30).
    it('port: names the report before it while that one has no answer, and a digit does not where its text has every edit before it', () => {
      const { input, fake, handle } = mount(EN_US);
      const type = (text: string): void => {
        input.dispatchEvent(new Event('beforeinput', { bubbles: true }));
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const sent = (): unknown[] => {
        const all = fake.reports.filter(({ method }) => method !== 'OnEventBehind').map(({ method, payload }) => [method, (payload as { revision: number }).revision, (payload as { after?: number }).after]);
        fake.reports.length = 0;
        return all;
      };

      key(input, { key: 'ArrowUp' });
      key(input, { key: 'ArrowUp' });
      input.dispatchEvent(new FocusEvent('blur'));
      expect(sent()).toEqual([['OnKeyStep', 1, undefined], ['OnKeyStep', 2, 1], ['OnInputBlur', 3, 2]]);

      handle.update(JSON.stringify({ value: '2', revision: 3 }));
      type('21');
      type('213');
      key(input, { key: 'ArrowUp' });
      type('2134');
      expect(sent()).toEqual([['OnInputChange', 4, undefined], ['OnInputChange', 5, undefined], ['OnKeyStep', 6, 5], ['OnInputChange', 7, 6]]);
    });
  });

  // 2026-12-30: C# leaves a report that names one it has not had. Behind one the page did not send again it left every later one, and the field was
  // dead: no step was made and its form never went.
  describe('behind a report the connection took, with a C# that leaves what comes ahead of it', () => {
    /** A number of 5 in a form, C#'s side of it, and a scrub area with a twin of its own; `shown` is what the person made of it before the module listened. */
    function serve(shown = '5') {
      // A key's step waits for the end of its dispatch, here on the test's clock.
      vi.stubGlobal('MessageChannel', undefined);
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      });
      const line = { up: true, scrubs: true };
      const done: string[] = [];
      let received = 0;
      let value = 5;
      const answer = () => {
        const [text, revision] = [String(value), received];
        setTimeout(() => {
          hidden.value = text;
          handle.update(optionsJson({ value: text, revision, hidden: text }));
        }, 20);
      };
      const serverTwin = (isScrub: boolean): DotNetTwin => ({
        invokeMethod() {
          throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
        },
        invokeMethodAsync<T>(method: string, message = 'null') {
          if (isScrub && !line.scrubs) {
            return Promise.reject<T>(new Error("There is no tracked object with id '3'. Perhaps the DotNetObjectReference instance was already disposed."));
          }
          const { revision = 0, after = 0 } = (JSON.parse(message as string) ?? {}) as { revision?: number; after?: number };
          // A message over the limit goes with the connection.
          if (line.up && (message as string).length < 32_000 && revision > 0 && after <= received) {
            if (revision > received) {
              received = revision;
              value += method === 'OnKeyStep' ? 1 : 0;
              done.push(method);
            }
            answer();
          }
          return Promise.resolve(undefined as T);
        },
      });
      document.body.innerHTML = '<form><input value="5"><input type="number"></form><span></span>';
      const form = document.querySelector('form')!;
      const [input, hidden] = form.querySelectorAll('input') as unknown as [HTMLInputElement, HTMLInputElement];
      const area = document.querySelector('span')!;
      input.value = shown;
      const handle = attach(input, optionsJson({ ...EN_US, value: '5', hidden: '5' }), serverTwin(false), [hidden]);
      const scrub = attach(area, JSON.stringify({ part: 'scrub' }), serverTwin(true), [input]);
      handles.push(handle, scrub);
      const posts: string[] = [];
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        posts.push(hidden.value);
      });
      /** The application's own update, which answers no report. */
      const update = () => handle.update(optionsJson({ value: String(value), revision: received, hidden: String(value) }));
      return { line, done, posts, form, input, area, scrub, update };
    }

    const lost: [string, () => ReturnType<typeof serve>, string[], string][] = [
      [
        'while the application changes the value several times a second',
        () => {
          const page = serve();
          page.line.up = false;
          key(page.input, { key: 'ArrowUp' });
          vi.advanceTimersByTime(10);
          page.line.up = true;
          setInterval(page.update, 400);
          return page;
        },
        ['OnKeyStep', 'OnKeyStep'],
        '7',
      ],
      [
        'which was too long for a message',
        // The person has left the field too: the blur names the text.
        () => serve(`5${'1'.repeat(40_000)}`),
        ['OnInputBlur', 'OnKeyStep'],
        '6',
      ],
      [
        'which was the step of a scrub area that has gone',
        () => {
          const page = serve();
          page.line.up = false;
          page.area.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
          page.area.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, movementX: 4 }));
          page.line.up = true;
          page.line.scrubs = false;
          page.scrub.dispose();
          return page;
        },
        ['OnKeyStep'],
        '6',
      ],
    ];
    for (const [report, lose, done, value] of lost) {
      // The base makes the step behind the two that never go again, as it leaves no report.
      it(`port: a step is made and the form goes, ${report}`, { tags: report.startsWith('which') ? ['coverage'] : [] }, async () => {
        const page = lose();
        await vi.advanceTimersByTimeAsync(100);
        key(page.input, { key: 'ArrowUp' });
        await vi.advanceTimersByTimeAsync(3_000);
        page.form.requestSubmit();
        await vi.advanceTimersByTimeAsync(3_000);

        expect([page.done, page.input.value, page.posts]).toEqual([done, value, [value]]);
      });
    }
  });

  describe('paste', () => {
    it('port: prevents the paste, reports the text spliced at the selection, and restores the caret after C# echoes it (NUM-EVT-16)', () => {
      const { input, handle, fake } = mount(EN_US, {}, '123');
      input.setSelectionRange(1, 2);

      const event = paste(input, '45');

      expect(event.defaultPrevented).toBe(true);
      const [report] = fake.reported<{ text: string; revision: number }>('OnInputPaste');
      expect(report).toEqual(expect.objectContaining({ text: '1453', revision: 1 }));

      handle.update(optionsJson({ ...EN_US, value: '1453', revision: 1, version: 1, caret: [3, 3] }));
      expect(input.value).toBe('1453');
      expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3]);
    });

    // 2026-12-30: Blazor Server closed the connection at the message, and again each time the module sent it again.
    it('port: on Server a text longer than any number changes nothing, and C# does not hear of it (NUM-EVT-16)', () => {
      const { input, fake } = mount(EN_US, {}, '12');

      expect(paste(input, '9'.repeat(40_000)).defaultPrevented).toBe(true);
      expect([input.value, fake.reports]).toEqual(['12', []]);

      paste(input, '3');
      expect(fake.reported<{ text: string; revision: number }>('OnInputPaste')).toEqual([expect.objectContaining({ text: '123', revision: 1 })]);
    });

    // 2026-12-30: with the mouse the text went to C# all the same, the connection closed, and an Enter behind it sent nothing.
    it('port: on Server a text longer than any number dropped into the field changes nothing either (NUM-EVT-15)', () => {
      const { input, fake } = mount(EN_US, {}, '12');
      const drop = (text: string): void => {
        input.dispatchEvent(new Event('beforeinput', { bubbles: true }));
        type(input, text);
      };

      drop(`12${'9'.repeat(40_000)}`);
      expect([input.value, fake.reports]).toEqual(['12', []]);

      drop('123');
      expect(fake.reported<{ text: string; revision: number }>('OnInputChange')).toEqual([expect.objectContaining({ text: '123', revision: 1 })]);
    });

    it('port: a clipboard that throws warns once, with the development checks on, and lets the browser paste (NUM-EDGE-03)', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const { input, fake } = mount(gate({ developmentChecks: true }), {}, '1');
        const throwing = () => {
          throw new DOMException('denied', 'SecurityError');
        };

        const first = paste(input, throwing);
        paste(input, throwing);

        expect(first.defaultPrevented).toBe(false);
        expect(fake.reports).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toMatch(/^Iodine: <NumberFieldInput> could not read clipboard text during paste handling\. /);
      } finally {
        warn.mockRestore();
      }
    });

    it('port: does nothing while disabled or read-only', () => {
      const { input, fake } = mount(gate({ readOnly: true }), {}, '1');

      expect(paste(input, '2').defaultPrevented).toBe(false);
      expect(fake.reports).toEqual([]);
      // An editable field takes the same paste (the red check's positive half).
      const editable = mount(EN_US, {}, '1');
      expect(paste(editable.input, '2').defaultPrevented).toBe(true);
      expect(editable.fake.reports.map((r) => r.method)).toEqual(['OnInputPaste']);
    });
  });

  describe('the wheel', () => {
    it('port: steps the focused input against the vertical delta and prevents the scroll (NUM-PTR-07)', () => {
      const { input, fake } = mount(gate({ wheel: true }));
      input.focus();

      const down = wheel(input, { deltaY: 10 });
      const up = wheel(input, { deltaY: -10 });

      expect(down.defaultPrevented).toBe(true);
      expect(up.defaultPrevented).toBe(true);
      expect(fake.reported<{ direction: number }>('OnWheelStep').map((r) => r.direction)).toEqual([-1, 1]);
    });

    it('port: ignores the wheel with Ctrl, while unfocused, without a delta, or horizontal without Shift; Shift takes the larger horizontal delta (NUM-PTR-07, NUM-PTR-08)', () => {
      const { input, fake } = mount(gate({ wheel: true }));

      expect(wheel(input, { deltaY: 10 }).defaultPrevented).toBe(false);
      input.focus();
      expect(wheel(input, { deltaY: 10, ctrlKey: true }).defaultPrevented).toBe(false);
      expect(wheel(input, { deltaY: 0 }).defaultPrevented).toBe(false);
      expect(wheel(input, { deltaX: 10, deltaY: 1 }).defaultPrevented).toBe(false);
      expect(wheel(input, { deltaX: -10, deltaY: 1, shiftKey: true }).defaultPrevented).toBe(true);
      expect(fake.reported<{ direction: number }>('OnWheelStep').map((r) => r.direction)).toEqual([1]);
    });

    it('port: the listener is attached only while the options allow the wheel (NUM-PTR-09)', () => {
      const { input, handle, fake } = mount(EN_US);
      input.focus();

      expect(wheel(input, { deltaY: 10 }).defaultPrevented).toBe(false);
      handle.update(optionsJson(gate({ wheel: true })));
      expect(wheel(input, { deltaY: 10 }).defaultPrevented).toBe(true);
      handle.update(optionsJson(gate({ wheel: false })));
      expect(wheel(input, { deltaY: 10 }).defaultPrevented).toBe(false);
      expect(fake.reported('OnWheelStep')).toHaveLength(1);
    });
  });

  describe('the hidden input', () => {
    // Design point 12 (a), chosen by the user 2026-11-19: the hidden input's `value` attribute follows its value, as React
    // keeps it (react issue 12334; NumberFieldRoot.tsx:530-532), so a field without `min` measures its step from the value.
    it('port: two handles on one hidden input keep the mirror until the last is disposed (NUM-DOM-06)', () => {
      const first = document.createElement('input');
      const second = document.createElement('input');
      const hidden = document.createElement('input');
      hidden.type = 'number';
      document.body.append(first, second, hidden);
      const one = attach(first, optionsJson({ value: '1' }), createFakeTwin().twin, [hidden]);
      const two = attach(second, optionsJson({ value: '1' }), createFakeTwin().twin, [hidden]);
      handles.push(two);

      one.dispose();
      hidden.value = '3';
      expect(hidden.getAttribute('value')).toBe('3');

      two.dispose();
      hidden.value = '4';
      expect(hidden.getAttribute('value')).toBe('3');
    });

    it('port: the hidden input\'s value attribute follows every write of its value and an autofill (NUM-DOM-06)', () => {
      const { hidden, handle } = mount(EN_US, {}, '1');
      hidden.step = '1';

      hidden.value = '54.5';
      expect(hidden.getAttribute('value')).toBe('54.5');
      expect(hidden.validity.stepMismatch).toBe(false);

      hidden.value = '';
      expect(hidden.getAttribute('value')).toBe('');

      // An autofill writes the value without the property setter; the change listener mirrors it.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(hidden, '9');
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
      expect(hidden.getAttribute('value')).toBe('9');

      handle.dispose();
      hidden.value = '7';
      expect(hidden.getAttribute('value')).toBe('9');
    });

    it('port: focusing it moves the focus to the visible input with the caret at the end (NUM-FOC-01, NUM-FOC-02)', () => {
      const { input, hidden } = mount(EN_US, {}, '1,234');

      hidden.focus();

      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5]);
    });

    it('port: an autofill change is reported with valueAsNumber, or null when it is not a number (NUM-FRM-05)', () => {
      const { hidden, fake } = mount(EN_US);

      hidden.value = '42';
      hidden.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      hidden.value = '';
      hidden.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

      expect(fake.reported<{ value: number | null }>('OnAutofill').map((r) => r.value)).toEqual([42, null]);
    });
  });
});


// The toolbar's disabled input item (TLB-KEY-13) and any listener attached after the module prevent a keydown on the input
// itself; Base UI's handler runs at React's root, after them (NumberFieldInput.tsx:272-275), so the step key is not acted
// on whatever the attach order (the standing rules' attach order rule; toolbar.spec.ts pins it at L4).
describe('the keydown after the input\'s own listeners', () => {
  it('port: a listener attached after the module that prevents the keydown keeps it from stepping', () => {
    const { input, fake } = mount(EN_US, {}, '5');
    input.addEventListener('keydown', (event) => event.preventDefault());

    key(input, { key: 'ArrowUp' });
    settle(input);

    expect(fake.reports.filter((r) => r.method === 'OnKeyStep')).toEqual([]);
    // Without the listener's veto the key steps (the red check's positive half).
    const other = mount(EN_US, {}, '5');
    key(other.input, { key: 'ArrowUp' });
    settle(other.input);
    expect(other.fake.reports.filter((r) => r.method === 'OnKeyStep')).toHaveLength(1);
  });
});
