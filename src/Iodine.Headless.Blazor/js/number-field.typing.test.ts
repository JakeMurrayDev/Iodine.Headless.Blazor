// L3 for the `number-field` component module under a late answer (the release-readiness work of 2026-12-16, scenario findings
// 5, 7 and 8; ADR 04's revision rule): what each edit did to the text, which C# makes again on its own text when a step came
// between (NUM-EVT-15); the caret under an unanswered step (NUM-KEY-01); and the text typed before the module attached
// (NUM-EVT-15). The same keys under a delayed circuit run at L4 (`number-field.latency.spec.ts`).
import { afterEach, describe, expect, it } from 'vitest';
import { attach, type NumberFieldChangeReport, type NumberFieldEdit, type NumberFieldInputOptions, type NumberFieldOptions } from './number-field';
import type { TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

const handles: TwinHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
});

const GATE: NumberFieldInputOptions = { allowed: '.,．，٫٬-+', decimal: '.', currency: '', percent: '' };

interface Mounted {
  input: HTMLInputElement;
  fake: FakeTwin;
  update(value: string, revision: number): void;
}

/** Attaches to an input that C# rendered with `rendered` and that shows `shown`. */
function mount(rendered: string, { shown = rendered, focus = true, gate = {}, synchronous = false }: { shown?: string; focus?: boolean; gate?: Partial<NumberFieldInputOptions>; synchronous?: boolean } = {}): Mounted {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = shown;
  document.body.append(input);
  if (focus) {
    input.focus();
  }
  const fake = createFakeTwin({ synchronous });
  const options: NumberFieldOptions = { value: rendered, revision: 0, input: { ...GATE, ...gate } };
  const handle = attach(input, JSON.stringify(options), fake.twin);
  handles.push(handle);
  return { input, fake, update: (value, revision) => handle.update(JSON.stringify({ value, revision })) };
}

/** Edits as a browser does: `beforeinput`, the change at the selection with the caret after it, `input`. */
function edit(input: HTMLInputElement, insert: string, inputType = 'insertText'): void {
  input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
  let start = input.selectionStart!;
  const end = input.selectionEnd!;
  if (insert === '' && start === end) {
    start = inputType === 'deleteWordBackward' ? 0 : start - 1;
  }
  input.value = input.value.slice(0, start) + insert + input.value.slice(end);
  input.setSelectionRange(start + insert.length, start + insert.length);
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
}

function key(input: HTMLInputElement, name: string): void {
  input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

const caret = (input: HTMLInputElement) => [input.selectionStart, input.selectionEnd];
const changes = (fake: FakeTwin) => fake.reported<NumberFieldChangeReport>('OnInputChange');

describe('number-field module: the edit in a report (NUM-EVT-15)', () => {
  it.each<[name: string, text: string, selection: [number, number], insert: string, type: string, edit: Omit<NumberFieldEdit, 'before'>]>([
    ['a digit at the end', '5', [1, 1], '3', 'insertText', { insert: '3', tail: 0, removed: 0 }],
    ['a digit in the middle', '15', [1, 1], '3', 'insertText', { insert: '3', tail: 1, removed: 0 }],
    ['a digit at the start', '5', [0, 0], '3', 'insertText', { insert: '3', tail: null, removed: 0 }],
    ['a digit into an empty field', '', [0, 0], '3', 'insertText', { insert: '3', tail: 0, removed: 0 }],
    ['a digit over one selected', '154', [1, 2], '8', 'insertText', { insert: '8', tail: 1, removed: 1 }],
    ['a digit over two selected, the first its equal', '155', [1, 3], '5', 'insertText', { insert: '5', tail: 0, removed: 2 }],
    ['a digit over the whole text', '53', [0, 2], '8', 'insertText', { insert: '8', tail: 0, removed: null }],
    ['Backspace', '53', [2, 2], '', 'deleteContentBackward', { insert: '', tail: 0, removed: 1 }],
    ['a deleted word', '53', [2, 2], '', 'deleteWordBackward', { insert: '', tail: 0, removed: null }],
  ])('port: %s is described from the end of the text', (_name, text, [start, end], insert, type, expected) => {
    const { input, fake } = mount(text);
    input.setSelectionRange(start, end);
    edit(input, insert, type);
    expect(changes(fake)).toMatchObject([{ text: input.value, edit: { before: text, ...expected } }]);
  });

  it('port: a text written whole, by a script or the autofill of the browser, is reported without an edit', { tags: ['coverage'] }, () => {
    const { input, fake } = mount('5');
    input.value = '8';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
    expect(changes(fake)).toMatchObject([{ text: '8', revision: 1 }]);
    expect(changes(fake)[0]).not.toHaveProperty('edit');
  });

  it("port: Firefox's input event after compositionend reports nothing more", () => {
    const { input, fake } = mount('1');
    for (const text of ['2', '3']) {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      edit(input, text, 'insertCompositionText');
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: text }));
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    }
    expect(changes(fake).map(({ text }) => text)).toEqual(['12', '123']);
  });

  it("port: the same event with a beforeinput of its own reports nothing more either", () => {
    const { input, fake } = mount('1');
    edit(input, '2', 'insertCompositionText');
    input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertCompositionText' }));
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '2' }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    expect(changes(fake).map(({ text }) => text)).toEqual(['12']);
  });

  it('port: a text committed in one step, with no input during the composition, is reported once', { tags: ['coverage'] }, () => {
    const { input, fake } = mount('1');
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    input.value = '12';
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '2' }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    expect(changes(fake).map(({ text }) => text)).toEqual(['12']);
  });

  it('port: a character typed over itself is an edit only while a step is unanswered', () => {
    const { input, fake, update } = mount('5');
    input.setSelectionRange(0, 1);
    edit(input, '5');
    expect(changes(fake)).toEqual([]);
    key(input, 'ArrowUp');
    input.setSelectionRange(0, 1);
    edit(input, '5');
    expect(changes(fake)).toMatchObject([{ text: '5', edit: { before: '5', insert: '5', tail: 0, removed: null } }]);
    update('5', 2);
    input.setSelectionRange(0, 1);
    edit(input, '5');
    expect(changes(fake)).toHaveLength(1);
  });

  it('port: a paste describes its splice', () => {
    const { input, fake } = mount('123');
    input.setSelectionRange(1, 2);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => '45' } });
    input.dispatchEvent(event);
    expect(fake.reported('OnInputPaste')).toMatchObject([{ text: '1453', edit: { before: '123', insert: '45', tail: 1, removed: 1 } }]);
  });
});

describe('number-field module: the caret under an unanswered step (NUM-KEY-01)', () => {
  it('port: goes to the end at once, so a digit typed before the answer is an edit at the end', () => {
    const { input, fake, update } = mount('15');
    input.setSelectionRange(1, 1);
    key(input, 'ArrowUp');
    expect(caret(input)).toEqual([2, 2]);
    edit(input, '3');
    expect(changes(fake)).toMatchObject([{ revision: 2, edit: { before: '15', insert: '3', tail: 0, removed: 0 } }]);
    // The step's own answer is older than the digit; the digit's carries both.
    update('16', 1);
    expect(input.value).toBe('153');
    update('163', 2);
    expect(input.value).toBe('163');
    expect(caret(input)).toEqual([3, 3]);
  });

  it('port: returns to where the step took it when the answer leaves the text as it is (a step at a bound)', { tags: ['coverage'] }, () => {
    const { input, update } = mount('15');
    input.setSelectionRange(0, 2);
    key(input, 'ArrowUp');
    update('15', 1);
    expect(caret(input)).toEqual([0, 2]);
  });

  it('port: a digit typed before the answer reports the text it leaves at that place, for a step that changes nothing', () => {
    const { input, fake } = mount('15');
    input.setSelectionRange(1, 1);
    key(input, 'ArrowUp');
    edit(input, '3');
    expect(changes(fake)).toMatchObject([{ text: '135', edit: { before: '15', insert: '3', tail: 0 } }]);
  });

  it('port: keeps its distance from the end when the person moved it before the answer', () => {
    const { input, update } = mount('9');
    key(input, 'ArrowUp');
    input.setSelectionRange(0, 0);
    update('10', 1);
    expect(input.value).toBe('10');
    expect(caret(input)).toEqual([0, 0]);

    key(input, 'ArrowUp');
    input.setSelectionRange(1, 1);
    update('1,011', 2);
    expect(caret(input)).toEqual([4, 4]);
  });

  it("port: an app's own change leaves the caret to the browser, as React's write does", { tags: ['coverage'] }, () => {
    const { input, update } = mount('15');
    input.setSelectionRange(1, 1);
    update('1,234', 0);
    expect(caret(input)).toEqual([5, 5]);
  });
});

describe('number-field module: what the person typed before the module attached (NUM-EVT-15)', () => {
  it.each([false, true])('port: the text stays and is reported, and the focused input too (synchronous: %s)', (synchronous) => {
    const { input, fake, update } = mount('5', { shown: '577', synchronous });
    expect(input.value).toBe('577');
    expect(changes(fake)).toMatchObject([{ text: '577', revision: 1, edit: { before: '5', insert: '77', tail: 0, removed: 0 } }]);
    expect(fake.reported('OnInputFocus')).toHaveLength(1);
    expect(fake.reported('OnInputBlur')).toEqual([]);
    // C#'s update for a render before the report.
    update('5', 0);
    expect(input.value).toBe('577');
  });

  it('port: the characters the keydown gate stops are left out', () => {
    const { input, fake } = mount('5', { shown: '57x7' });
    expect(input.value).toBe('577');
    expect(changes(fake)).toMatchObject([{ text: '577', edit: { before: '5', insert: '77' } }]);
  });

  it('port: a person who already left the input is reported as gone, after the text', () => {
    const { fake } = mount('5', { shown: '577', focus: false });
    expect(fake.reports.map((report) => report.method)).toEqual(['OnInputChange', 'OnInputBlur']);
    expect(fake.reported('OnInputBlur')).toMatchObject([{ revision: 2 }]);
  });

  it('port: a read-only field gets its text back, and an untouched one reports nothing', { tags: ['coverage'] }, () => {
    const { input, fake } = mount('5', { shown: '577', focus: false, gate: { readOnly: true } });
    expect(input.value).toBe('5');
    expect(fake.reports).toEqual([]);
    expect(mount('5', { focus: false }).fake.reports).toEqual([]);
  });
});
