// L3 for the `number-field` component module under a late answer (the release-readiness work of 2026-12-16, scenario findings
// 5, 7 and 8; ADR 04's revision rule): what each key did, which C# does again in its own text when a step came between
// (NUM-EVT-15); the moves of the caret under an unanswered step and the caret C#'s answer names (NUM-KEY-01); and the text
// typed before the module attached (NUM-EVT-15). The same keys under a delayed circuit run at L4 (`number-field.latency.spec.ts`).
import { afterEach, describe, expect, it } from 'vitest';
import { keptKeyOf, runKeyBehindEscape } from './interactions';
import { attach, resetInputRevisionsForTest, type NumberFieldChangeReport, type NumberFieldEdit, type NumberFieldInputOptions, type NumberFieldOptions } from './number-field';
import type { TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

const handles: TwinHandle[] = [];

afterEach(() => {
  resetInputRevisionsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
});

const GATE: NumberFieldInputOptions = { allowed: '.,．，٫٬-+', decimal: '.', currency: '', percent: '' };

interface Mounted {
  input: HTMLInputElement;
  fake: FakeTwin;
  update(value: string, revision: number, version?: number, caret?: [number, number]): void;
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
  return { input, fake, update: (value, revision, version, caret) => handle.update(JSON.stringify({ value, revision, version, caret })) };
}

/** Edits as a browser does: `beforeinput`, the change at the selection with the caret after it, `input`. */
function edit(input: HTMLInputElement, insert: string, inputType = 'insertText'): void {
  input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
  let start = input.selectionStart!;
  const end = input.selectionEnd!;
  let until = end;
  if (inputType === 'deleteContentForward' && start === end) {
    until += 1;
  } else if (insert === '' && start === end) {
    start = inputType === 'deleteWordBackward' ? 0 : start - 1;
  }
  input.value = input.value.slice(0, start) + insert + input.value.slice(until);
  input.setSelectionRange(start + insert.length, start + insert.length);
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
}

/** Presses a key; the caller does what the browser does with it. */
function key(input: HTMLInputElement, name: string, init: KeyboardEventInit = {}): boolean {
  return input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
}

const caret = (input: HTMLInputElement) => [input.selectionStart, input.selectionEnd];
const changes = (fake: FakeTwin) => fake.reported<NumberFieldChangeReport>('OnInputChange');
const edits = (fake: FakeTwin) => changes(fake).map((report) => report.edit);

// The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a NumberField input given another element by `Render`
// keeps its C# half, which answers a revision it has seen with its own text again, and gets a new handle. Numbered from one
// again, the keystrokes after the change were reverted until their number passed the old handle's.
describe("number-field module: a handle attached for a part's new element (port)", () => {
  it("port: numbers its reports after the old handle's, and shows the text C# answers them with", () => {
    const old = mount('12');
    old.input.setSelectionRange(2, 2);
    edit(old.input, '3');
    const last = changes(old.fake).at(-1)!.revision;
    old.update('123', last);
    handles.splice(handles.length - 1, 1)[0]!.dispose();
    old.input.remove();

    const input = document.createElement('input');
    input.type = 'text';
    input.value = '123';
    document.body.append(input);
    input.focus();
    const fake = createFakeTwin();
    const handle = attach(input, JSON.stringify({ value: '123', revision: last, input: GATE } satisfies NumberFieldOptions), fake.twin);
    handles.push(handle);
    input.setSelectionRange(3, 3);
    edit(input, '4');
    const [report] = changes(fake);
    expect(report!.revision).toBeGreaterThan(last);

    handle.update(JSON.stringify({ value: '1234', revision: report!.revision }));
    expect(input.value).toBe('1234');
  });
});

describe('number-field module: the edit in a report (NUM-EVT-15)', () => {
  // The keys behind an Escape or a choice are run by the page (`interactions`).
  it('port: a key that waited elsewhere is reported as what it does, on the text behind a step C# has not answered', () => {
    const { input, fake } = mount('5');
    input.setSelectionRange(1, 1);
    for (const name of ['ArrowUp', '3', 'Backspace']) {
      runKeyBehindEscape(document, keptKeyOf(new KeyboardEvent('keydown', { key: name })));
    }
    expect(edits(fake)).toEqual([
      { start: 1, end: 1, insert: '3', erase: 0 },
      { start: 2, end: 2, erase: 1 },
    ]);
  });

  it.each<[name: string, text: string, selection: [number, number], insert: string, type: string, edit: NumberFieldEdit]>([
    ['a digit', '15', [1, 1], '3', 'insertText', { insert: '3', erase: 0 }],
    ['a digit into an empty field', '', [0, 0], '3', 'insertText', { insert: '3', erase: 0 }],
    ['a digit over two selected, the first its equal', '155', [1, 3], '5', 'insertText', { insert: '5', erase: 0 }],
    ['a digit over the whole text', '53', [0, 2], '8', 'insertText', { insert: '8', erase: 0 }],
    ['Backspace', '53', [2, 2], '', 'deleteContentBackward', { erase: 1 }],
    ['Backspace over a selection', '53', [0, 2], '', 'deleteContentBackward', { erase: 1 }],
    ['Delete', '53', [0, 0], '', 'deleteContentForward', { delete: 1 }],
    ['a deleted word', '53', [2, 2], '', 'deleteWordBackward', { erase: null }],
    ['a cut', '53', [0, 1], '', 'deleteByCut', { erase: 0 }],
  ])('port: %s is reported as what the key does, with the selection it started from', (_name, text, [start, end], insert, type, expected) => {
    const { input, fake } = mount(text);
    input.setSelectionRange(start, end);
    edit(input, insert, type);
    expect(changes(fake)).toEqual([expect.objectContaining({ text: input.value, seen: 0, edit: { start, end, ...expected } })]);
  });

  it('port: a composition that replaces what it wrote says how much', () => {
    const { input, fake } = mount('5');
    for (const [before, after] of [['', '1'], ['1', '12'], ['12', '3']] as const) {
      input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertCompositionText' }));
      expect(input.value).toBe(`5${before}`);
      input.value = `5${after}`;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    }
    expect(edits(fake)).toMatchObject([{ insert: '1', erase: 0 }, { insert: '2', erase: 0 }, { insert: '3', erase: 2 }]);
  });

  it('port: a text written whole, by a script or the autofill of the browser, is reported without an edit', () => {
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

  it('port: a text committed in one step, with no input during the composition, is reported once', () => {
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
    expect(changes(fake)).toMatchObject([{ edit: { move: { start: null, end: 0 } } }, { text: '5', edit: { start: 0, end: 1, insert: '5' } }]);
    update('5', 3);
    input.setSelectionRange(0, 1);
    edit(input, '5');
    expect(changes(fake)).toHaveLength(2);
  });

  it('port: a paste describes its splice', () => {
    const { input, fake } = mount('123');
    input.setSelectionRange(1, 2);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => '45' } });
    input.dispatchEvent(event);
    expect(fake.reported('OnInputPaste')).toMatchObject([{ text: '1453', seen: 0, edit: { start: 1, end: 2, insert: '45' } }]);
  });
});

describe('number-field module: the caret under an unanswered step (NUM-KEY-01)', () => {
  it('port: an edit names the text it was made in, and a later answer puts the caret at the end of the text it brings', () => {
    const { input, fake, update } = mount('15');
    input.setSelectionRange(1, 1);
    key(input, 'ArrowUp');
    edit(input, '3');
    expect(changes(fake)).toMatchObject([{ text: '135', revision: 2, seen: 0, edit: { insert: '3' } }]);
    // The step's own answer is older than the digit; the digit's carries both.
    update('16', 1, 1);
    expect(input.value).toBe('135');
    edit(input, '4');
    expect(changes(fake)[1]).toMatchObject({ revision: 3, seen: 0 });
    update('1634', 3, 3);
    expect(input.value).toBe('1634');
    expect(caret(input)).toEqual([4, 4]);
    edit(input, '5');
    expect(changes(fake)[2]).toMatchObject({ revision: 4, seen: 3 });
  });

  it('port: stays where it is when the answer changed nothing (a step at a bound)', () => {
    const { input, fake, update } = mount('15');
    input.setSelectionRange(1, 1);
    key(input, 'ArrowUp');
    expect(caret(input)).toEqual([1, 1]);
    edit(input, '3');
    edit(input, '4');
    expect(changes(fake).map((report) => report.text)).toEqual(['135', '1345']);
    update('1345', 3);
    expect(caret(input)).toEqual([3, 3]);
  });

  it('port: goes to the end when the steps made inside the round trip end at the same text', () => {
    const { input, update } = mount('5');
    input.setSelectionRange(0, 1);
    key(input, 'ArrowUp');
    key(input, 'ArrowDown');
    update('6', 1, 1);
    expect(caret(input)).toEqual([0, 1]);
    update('5', 2, 2);
    expect(caret(input)).toEqual([1, 1]);
  });

  it('port: goes behind a pasted text, also when that is the text it replaced', () => {
    const { input, update } = mount('5');
    input.setSelectionRange(0, 1);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => '5' } });
    input.dispatchEvent(event);
    update('5', 1, 1);
    expect(caret(input)).toEqual([1, 1]);
  });

  it('port: the moves of the keys are reported, which the old text may have no place for', () => {
    const { input, fake, update } = mount('9');
    key(input, 'ArrowUp');
    key(input, 'ArrowLeft');
    input.setSelectionRange(0, 0);
    key(input, 'ArrowLeft');
    key(input, 'ArrowRight', { shiftKey: true });
    input.setSelectionRange(0, 1);
    key(input, 'Home');
    input.setSelectionRange(0, 0);
    edit(input, '3');
    expect(edits(fake)).toMatchObject([
      { move: { step: -1 } },
      { move: { step: -1 } },
      { move: { step: 1, extend: true } },
      { move: { start: null, end: null } },
      { insert: '3' },
    ]);
    update('310', 6, 5, [1, 1]);
    expect(caret(input)).toEqual([1, 1]);
    key(input, 'ArrowLeft');
    expect(changes(fake)).toHaveLength(5);
  });

  it('port: a place chosen with the pointer is counted from the end of the text, and all of it as all', () => {
    const { input, fake, update } = mount('1234');
    key(input, 'ArrowUp');
    input.setSelectionRange(2, 2);
    key(input, 'a', { ctrlKey: true });
    input.setSelectionRange(0, 4);
    edit(input, '7');
    expect(edits(fake)).toMatchObject([{ move: { start: 2, end: 2 } }, { move: { start: null, end: 0 } }, { insert: '7' }]);
    update('7', 4, 4);

    // One made after the last report, which the answer does not know.
    key(input, 'ArrowUp');
    input.setSelectionRange(0, 0);
    update('8', 5, 5);
    expect(caret(input)).toEqual([0, 0]);
  });

  // The second round of the review of the typing fixes (2026-12-16), its third P3 group.
  it('port: a click where the caret already is names that place', () => {
    const { input, fake } = mount('15');
    input.setSelectionRange(0, 0);
    key(input, 'ArrowUp');
    input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    edit(input, '7');
    expect(edits(fake)).toMatchObject([{ move: { start: null, end: null } }, { insert: '7' }]);
  });

  it('port: a text a script writes before the answer names the text the input showed', () => {
    const { input, fake } = mount('5');
    key(input, 'ArrowUp');
    input.value = '77';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    expect(changes(fake)).toMatchObject([{ text: '77', seen: 0 }]);
  });

  it.each([
    ['Home', { start: null, end: null }],
    ['End', { start: 0, end: 0 }],
  ])('port: %s in a text the page shows empty names the start or the end of the one C# has', (name, move) => {
    const { input, fake } = mount('');
    key(input, 'ArrowUp');
    key(input, name);
    edit(input, '7');
    expect(edits(fake)).toMatchObject([{ move }, { insert: '7' }]);
  });

  it('port: a paste before the answer goes where the person put the caret', () => {
    const { input, fake } = mount('15');
    key(input, 'ArrowUp');
    input.setSelectionRange(0, 0);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => '8' } });
    input.dispatchEvent(event);
    expect(fake.reports.slice(-2)).toMatchObject([
      { method: 'OnInputChange', payload: { edit: { move: { start: null, end: null } } } },
      { method: 'OnInputPaste', payload: { edit: { insert: '8' } } },
    ]);
  });

  it('port: the answer gives a selection the side its next Shift key moves', () => {
    const { input, update } = mount('15');
    key(input, 'ArrowUp');
    key(input, 'ArrowLeft', { shiftKey: true });
    input.setSelectionRange(1, 2, 'backward');
    update('16', 2, 1, [2, 1]);
    expect([...caret(input), input.selectionDirection]).toEqual([1, 2, 'backward']);
  });

  it('port: a key that finds nothing to remove in the old text is reported', () => {
    const { input, fake, update } = mount('9');
    key(input, 'Backspace');
    edit(input, '', 'deleteContentBackward');
    key(input, 'Backspace');
    expect(changes(fake)).toHaveLength(1);
    key(input, 'ArrowUp');
    key(input, 'Backspace');
    key(input, 'Delete');
    key(input, 'Backspace', { ctrlKey: true });
    expect(edits(fake).slice(1)).toEqual([
      { start: 0, end: 0, erase: 1 },
      { start: 0, end: 0, delete: 1 },
      { start: 0, end: 0, erase: null },
    ]);
    update('', 5, 2);
    key(input, 'Backspace');
    expect(changes(fake)).toHaveLength(4);
  });

  it("port: the app's own change puts the caret at the end, as the browser does", () => {
    const { input, update } = mount('15');
    input.setSelectionRange(1, 1);
    update('1,234', 0, 1);
    expect(caret(input)).toEqual([5, 5]);
  });

  it('port: an input without the focus keeps its selection to itself', () => {
    const { input, update } = mount('15', { focus: false });
    input.setSelectionRange(0, 1);
    update('15', 0, 1);
    expect(caret(input)).toEqual([0, 1]);
  });
});

describe('number-field module: a symbol typed under an unanswered step (NUM-KEY-08, NUM-KEY-09)', () => {
  /** Presses a key and, when the gate lets it through, makes its edit. */
  const type = (input: HTMLInputElement, name: string): boolean => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    if (!event.defaultPrevented) {
      edit(input, name);
    }
    return !event.defaultPrevented;
  };

  it('port: the symbol goes in and C# judges it, whatever the text shown has, until the stepped text is written', () => {
    const { input, fake, update } = mount('2.5');
    key(input, 'ArrowUp');
    expect(type(input, '.')).toBe(true);
    expect(type(input, '2')).toBe(true);
    // The step's own answer is older than the digit's report, so the text shown is still the old one.
    update('3', 1, 1);
    expect(type(input, '-')).toBe(true);
    expect(edits(fake)).toMatchObject([{ insert: '.', unjudged: true }, { insert: '2' }, { insert: '-', unjudged: true }]);
    expect(changes(fake)[1]!.edit).not.toHaveProperty('unjudged');

    update('3.2', 4);
    expect(type(input, '.')).toBe(false);
    expect(changes(fake)).toHaveLength(3);
  });

  it("port: a press of one of the field's steppers counts as a step, until a later report is answered", () => {
    const { input, fake, update } = mount('2.5');
    input.id = 'amount';
    const buttons = ['amount', 'other'].map((id) => {
      const button = document.createElement('button');
      button.setAttribute('aria-controls', id);
      button.append(document.createElement('span'));
      document.body.append(button);
      return button.firstElementChild!;
    });
    buttons[1]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(type(input, '.')).toBe(false);
    buttons[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(type(input, '.')).toBe(true);
    expect(changes(fake)).toMatchObject([{ revision: 2, edit: { insert: '.', unjudged: true } }]);
    update('3.', 2);
    expect(type(input, '.')).toBe(false);
  });

  it('port: typed text alone leaves the module to judge, answered or not', () => {
    const { input, fake } = mount('2');
    expect(type(input, '.')).toBe(true);
    expect(type(input, '5')).toBe(true);
    expect(type(input, '.')).toBe(false);
    expect(changes(fake)).toHaveLength(2);
    expect(changes(fake)[0]!.edit).not.toHaveProperty('unjudged');
  });

  it('port: a second symbol typed before the module attached is left out', () => {
    const { input, fake } = mount('2.5', { shown: '2.5.7-' });
    expect(input.value).toBe('2.57-');
    expect(changes(fake)).toMatchObject([{ text: '2.57-', edit: { insert: '7-', erase: 0 } }]);
  });
});

describe('number-field module: what the person typed before the module attached (NUM-EVT-15)', () => {
  it.each([false, true])('port: the text stays and is reported, and the focused input too (synchronous: %s)', (synchronous) => {
    const { input, fake, update } = mount('5', { shown: '577', synchronous });
    expect(input.value).toBe('577');
    expect(changes(fake)).toMatchObject([{ text: '577', revision: 1, edit: { start: 1, end: 1, insert: '77', erase: 0 } }]);
    expect(fake.reported('OnInputFocus')).toHaveLength(1);
    expect(fake.reported('OnInputBlur')).toEqual([]);
    // C#'s update for a render before the report.
    update('5', 0);
    expect(input.value).toBe('577');
  });

  it('port: the characters the keydown gate stops are left out', () => {
    const { input, fake } = mount('5', { shown: '57x7' });
    expect(input.value).toBe('577');
    expect(changes(fake)).toMatchObject([{ text: '577', edit: { insert: '77' } }]);
  });

  it('port: a person who already left the input is reported as gone, after the text', () => {
    const { fake } = mount('5', { shown: '577', focus: false });
    expect(fake.reports.map((report) => report.method)).toEqual(['OnInputChange', 'OnInputBlur']);
    expect(fake.reported('OnInputBlur')).toMatchObject([{ revision: 2 }]);
  });

  it('port: a read-only field gets its text back, and an untouched one reports nothing', () => {
    const { input, fake } = mount('5', { shown: '577', focus: false, gate: { readOnly: true } });
    expect(input.value).toBe('5');
    expect(fake.reports).toEqual([]);
    expect(mount('5', { focus: false }).fake.reports).toEqual([]);
  });
});
