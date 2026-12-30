// L3 for `watchEventsBehind` of `held-submit`, through the modules that use it (ADR 04 Amendments 2026-12-25, "the application's event behind
// edits that wait for a render"): what C# hears, in the order it was sent, when an event the application can handle follows an edit.
import { afterEach, describe, expect, it } from 'vitest';
import { attach as attachNumberField, resetInputRevisionsForTest } from './number-field';
import { attach as attachOtpField } from './otp-field';
import { attach as attachSlider } from './slider';
import { createFakeTwin } from './test-support/fake-twin';
import type { TwinHandle } from './twin';

const handles: TwinHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  resetInputRevisionsForTest();
  document.body.replaceChildren();
});

/** A field of the page with a button of the application's inside it, and one stepper where the field has them. */
interface Shown {
  input: HTMLInputElement;
  /** The method names of what the module sent since. */
  sent(): string[];
  edit(): void;
  /** C#'s answer to every edit. */
  answer(): void;
}

const kinds = {
  number(synchronous: boolean): Shown {
    document.body.innerHTML = '<div><input id="field" value="20"><input type="number" value="20" hidden><button id="stepper" aria-controls="field"></button><button id="app"></button></div>';
    const [input, hidden] = document.querySelectorAll('input');
    const fake = createFakeTwin({ synchronous });
    const options = { value: '20', revision: 0, hidden: '20', input: { allowed: '.,-', decimal: '.', currency: '', percent: '' } };
    const handle = attachNumberField(input!, JSON.stringify(options), fake.twin, [hidden!]);
    handles.push(handle);
    return {
      input: input!,
      sent: () => fake.reports.map(({ method }) => method),
      edit() {
        input!.value += '1';
        input!.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      },
      answer: () => handle.update(JSON.stringify({ ...options, revision: 99 })),
    };
  },
  otp(synchronous: boolean): Shown {
    document.body.innerHTML = '<div><input id="slot-0"><input id="slot-1"><button id="app"></button></div>';
    const input = document.querySelector('input')!;
    const fake = createFakeTwin({ synchronous, handovers: ['OnEditHandover'] });
    const options = { slots: ['slot-0', 'slot-1'], length: 2, value: '', revision: 0, activeIndex: 0, submitRevision: 0, slotPattern: '\\d{1}' };
    const handle = attachOtpField(document.querySelector('div')!, JSON.stringify(options), fake.twin);
    handles.push(handle);
    return {
      input,
      sent: () => fake.reports.map(({ method }) => method),
      edit() {
        input.value = '1';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      answer: () => handle.update(JSON.stringify({ ...options, revision: 99 })),
    };
  },
  slider(synchronous: boolean): Shown {
    document.body.innerHTML = '<div><div id="control"><span><input type="range" id="thumb" value="20"></span></div><button id="app"></button></div>';
    const input = document.querySelector('input')!;
    const control = document.getElementById('control')!;
    const fake = createFakeTwin({ synchronous });
    const options = {
      values: [20], range: false, min: 0, max: 100, step: 1, largeStep: 10, minStepsBetweenValues: 0, vertical: false, rtl: false, disabled: false, inset: false,
      collision: 'push', thumbs: [{ inputId: 'thumb', disabled: false }], controlRef: 0, indicators: [], revision: 0, rollback: false, keyHandlers: false, pressHandler: false,
    };
    const handle = attachSlider(document.querySelector('div')!, JSON.stringify(options), fake.twin, [control]);
    handles.push(handle);
    return {
      input,
      sent: () => fake.reports.map(({ method }) => method),
      edit: () => key(input, 'ArrowRight'),
      answer: () => handle.update(JSON.stringify({ ...options, revision: 99 }), [control]),
    };
  },
};
const EDITS = { number: 'OnInputChange', otp: 'OnEdit', slider: 'OnValueRequest' };

const key = (target: Element, name: string, init: KeyboardEventInit = {}) => void target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true, ...init }));
const press = (id: string) => {
  const target = document.getElementById(id)!;
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 2 }));
  target.click();
};

for (const kind of ['number', 'otp', 'slider'] as const) {
  describe(`held-submit: an event behind the reports of ${kind}`, () => {
    const acts: [string, (shown: Shown) => void][] = [
      ["a press on the application's button", () => press('app')],
      ["a key of the application's", ({ input }) => key(input, 'Enter')],
      ['a shortcut', ({ input }) => key(input, 's', { ctrlKey: true })],
      ['a key elsewhere', () => key(document.body, '4')],
      ['a control changed elsewhere', () => document.getElementById('app')!.dispatchEvent(new Event('change', { bubbles: true }))],
    ];
    for (const [name, act] of acts) {
      it(`port: C# hears of ${name} behind an edit, once`, () => {
        const shown = kinds[kind](false);

        shown.edit();
        act(shown);
        act(shown);
        shown.edit();
        act(shown);

        expect(shown.sent()).toEqual([EDITS[kind], 'OnEventBehind', EDITS[kind], 'OnEventBehind']);
      });
    }

    // The slider's two guards hold on the base too, whose slider tells C# of no event.
    const guard = { tags: kind === 'slider' ? ['coverage'] : [] };
    it("port: C# hears nothing of the field's own acts behind an edit", guard, () => {
      const shown = kinds[kind](false);

      shown.edit();
      for (const name of ['Shift', 'ArrowLeft', 'End']) {
        key(shown.input, name);
      }
      key(shown.input, 'c', { metaKey: true });
      if (kind === 'slider') {
        press('control');
      } else {
        key(shown.input, '4');
        key(shown.input, 'Backspace');
        press(shown.input.id);
      }

      expect(shown.sent()).not.toContain('OnEventBehind');
    });

    it('port: C# hears of no event behind an answered edit, nor on WebAssembly or behind a field that is gone', guard, () => {
      const answered = kinds[kind](false);
      answered.edit();
      answered.answer();
      press('app');
      expect(answered.sent()).not.toContain('OnEventBehind');

      const inPage = kinds[kind](true);
      inPage.edit();
      press('app');
      expect(inPage.sent()).not.toContain('OnEventBehind');

      const gone = kinds[kind](false);
      gone.edit();
      handles.at(-1)!.dispose();
      press('app');
      expect(gone.sent()).not.toContain('OnEventBehind');
    });
  });
}

describe('held-submit: an event behind the reports of one kind of field', () => {
  it("port: a number field's step still waiting for the end of its key goes before the event", () => {
    const shown = kinds.number(false);

    key(shown.input, 'ArrowUp');
    press('app');

    expect(shown.sent()).toEqual(['OnKeyStep', 'OnEventBehind']);
  });

  it("port: the focus that leaves a number field comes behind the field's own report of it", () => {
    const shown = kinds.number(false);

    shown.input.focus();
    shown.edit();
    shown.input.blur();

    expect(shown.sent()).toEqual(['OnInputFocus', 'OnInputChange', 'OnEventBehind', 'OnInputBlur', 'OnEventBehind']);
  });

  // The way Blazor 10 and 11 keep an element's handlers. The rows of the two pages in `number-field.latency.spec.ts` and
  // `field.own-event.spec.ts` fail when Blazor keeps them in another way.
  const handles = (element: Element, ...events: string[]) => {
    Object.assign(element, { _blazorEvents_1: { getHandler: (name: string) => (events.includes(name) ? {} : null) } });
  };

  it("port: a number field's report of the focus that leaves waits where the application handles no such event", () => {
    const shown = kinds.number(false);
    handles(shown.input.parentElement!, 'click', 'keydown');

    shown.input.focus();
    shown.edit();
    shown.input.blur();
    expect(shown.sent()).toEqual(['OnInputFocus', 'OnInputChange', 'OnInputBlur']);

    press('app');
    expect(shown.sent()).toEqual(['OnInputFocus', 'OnInputChange', 'OnInputBlur', 'OnEventBehind']);
  });

  for (const [name, event, element] of [
    ['the focus that leaves', 'focusout', () => document.querySelector('div')!],
    ['the focus of another control', 'focus', () => document.getElementById('app')!],
    ['the focus that enters another control', 'focusin', () => document.getElementById('app')!],
  ] as const) {
    it(`port: C# hears of ${name} where the application handles it`, () => {
      const shown = kinds.number(false);
      shown.input.focus();
      handles(element(), event);

      shown.edit();
      document.getElementById('app')!.focus();

      expect(shown.sent()).toEqual(['OnInputFocus', 'OnInputChange', 'OnInputBlur', 'OnEventBehind']);
    });
  }

  it("port: a press on a number field's own stepper lets its edits wait", () => {
    const shown = kinds.number(false);

    shown.edit();
    press('stepper');

    expect(shown.sent()).not.toContain('OnEventBehind');
  });

  it('port: the focus that moves from slot to slot lets the edits of a code wait', () => {
    const shown = kinds.otp(false);

    shown.input.focus();
    shown.edit();
    document.getElementById('slot-1')!.focus();

    expect(shown.sent()).not.toContain('OnEventBehind');
  });

  it("port: C# hears of an event behind a slider's gesture that ended", () => {
    const shown = kinds.slider(false);

    shown.edit();
    press('app');
    shown.input.focus();
    press('app');

    expect(shown.sent()).toEqual(['OnValueRequest', 'OnEventBehind', 'OnFocusChange', 'OnEventBehind']);
  });
});
