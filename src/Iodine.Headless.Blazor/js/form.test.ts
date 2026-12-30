// L3 (ADR 06 §1): the `form` module in jsdom against a fake twin. `getDefaultFormSubmitter` keeps the five titles of
// Base UI's getDefaultFormSubmitter.test.ts (FFI-ALG-10, FFI-EDGE-04); the port's own titles cover the field half's
// reports, the ownership of custom validity and form-owner eligibility (field-and-form-infrastructure.md, FFI).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOwnCustomValidity,
  attach,
  discoverLabel,
  getControlById,
  getDefaultFormSubmitter,
  isEligibleInput,
  readNativeValidity,
  type FormControlOptions,
  type FormControlReport,
  type FormLabelOptions,
  resetInputRevisionsForTest,
} from './form';
import type { DotNetTwin, TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin, type FakeTwinOptions } from './test-support/fake-twin';

const handles: TwinHandle[] = [];

afterEach(() => {
  resetInputRevisionsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function controlJson(control: FormControlOptions = {}): string {
  return JSON.stringify({ control: { reportEvents: true, ...control } });
}

function labelJson(label: FormLabelOptions = {}): string {
  return JSON.stringify({ label: { native: true, ...label } });
}

function attachControl(element: HTMLElement, control: FormControlOptions = {}, twin: FakeTwinOptions = {}): { handle: TwinHandle; fake: FakeTwin } {
  const fake = createFakeTwin(twin);
  const handle = attach(element, controlJson(control), fake.twin);
  handles.push(handle);
  return { handle, fake };
}

function attachLabel(element: HTMLElement, label: FormLabelOptions = {}, twin: FakeTwinOptions = {}): { handle: TwinHandle; fake: FakeTwin } {
  const fake = createFakeTwin(twin);
  const handle = attach(element, labelJson(label), fake.twin);
  handles.push(handle);
  return { handle, fake };
}

/** Attaches the form module to a form element under a token, as Form does; controls name the token as their formId. */
function registerForm(form: HTMLFormElement, token: string, twin: DotNetTwin = createFakeTwin().twin): TwinHandle {
  const handle = attach(form, JSON.stringify({ submit: { token } }), twin);
  handles.push(handle);
  return handle;
}

function input(html = '<input id="control" />'): HTMLInputElement {
  document.body.innerHTML = html;
  return document.querySelector<HTMLInputElement>('#control')!;
}

function type(element: HTMLInputElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('getDefaultFormSubmitter', () => {
  function setup(html: string) {
    document.body.innerHTML = html;
    return document.querySelector<HTMLFormElement>('#test-form')!;
  }

  it('returns the first submit button associated with the form', () => {
    const form = setup(`
      <button id="external-before" form="test-form" type="submit">External before</button>
      <form id="test-form">
        <input type="checkbox" />
        <button id="internal" type="submit">Internal</button>
      </form>
    `);

    expect(getDefaultFormSubmitter(form)).toBe(document.querySelector('#external-before'));
  });

  it('returns a disabled submit button when it is first in form.elements', () => {
    const form = setup(`
      <form id="test-form">
        <button id="disabled" type="submit" disabled>Disabled</button>
        <button id="enabled" type="submit">Enabled</button>
      </form>
    `);

    expect(getDefaultFormSubmitter(form)).toBe(document.querySelector('#disabled'));
  });

  it('supports buttons with the default submit type', () => {
    const form = setup(`
      <form id="test-form">
        <button id="default">Default</button>
        <button id="explicit" type="submit">Explicit</button>
      </form>
    `);

    expect(getDefaultFormSubmitter(form)).toBe(document.querySelector('#default'));
  });

  it('supports input submitters from form.elements and ignores non-submit controls', () => {
    const form = setup(`
      <form id="test-form">
        <button id="button" type="button">Button</button>
        <input id="reset" type="reset" />
        <input id="submit" type="submit" />
      </form>
    `);

    expect(getDefaultFormSubmitter(form)).toBe(document.querySelector('#submit'));
  });

  it('returns null when there is no default submitter', () => {
    const form = setup(`
      <form id="test-form">
        <input type="checkbox" />
        <button type="button">Button</button>
      </form>
    `);

    expect(getDefaultFormSubmitter(form)).toBe(null);
  });
});

describe('isEligibleInput', () => {
  it('excludes a disabled input and one inside a disabled fieldset', () => {
    document.body.innerHTML = `
      <form id="form">
        <input id="disabled" disabled />
        <fieldset disabled><input id="fieldset" /></fieldset>
        <input id="enabled" />
      </form>
    `;
    const form = document.querySelector<HTMLFormElement>('#form');

    expect(isEligibleInput(document.querySelector('#disabled')!, form)).toBe(false);
    expect(isEligibleInput(document.querySelector('#fieldset')!, form)).toBe(false);
    expect(isEligibleInput(document.querySelector('#enabled')!, form)).toBe(true);
  });

  it('excludes an input owned by another form and keeps one owned by no form', () => {
    document.body.innerHTML = `
      <form id="form"></form>
      <form id="other"></form>
      <input id="foreign" form="other" />
      <input id="missing" form="nowhere" />
      <div><input id="loose" /></div>
    `;
    const form = document.querySelector<HTMLFormElement>('#form');

    expect(isEligibleInput(document.querySelector('#foreign')!, form)).toBe(false);
    expect(isEligibleInput(document.querySelector('#missing')!, form)).toBe(false);
    expect(isEligibleInput(document.querySelector('#loose')!, form)).toBe(true);
    expect(isEligibleInput(document.querySelector('#foreign')!, null)).toBe(true);
  });
});

describe('custom validity ownership', () => {
  it('installs its own message and reads the base state with that message read out', () => {
    const element = input('<input id="control" required />');

    applyOwnCustomValidity(element, 'custom error');
    expect(element.validationMessage).toBe('custom error');

    const validity = readNativeValidity(element, null);
    expect(validity.customError).toBe(false);
    expect(validity.valueMissing).toBe(true);
    expect(validity.ownMessageInstalled).toBe(true);
    expect(element.validationMessage).toBe('custom error');
  });

  it('normalizes carriage returns in its own message', () => {
    const element = input();

    applyOwnCustomValidity(element, 'first\r\nsecond\rthird');

    expect(element.validationMessage).toBe('first\nsecond\nthird');
  });

  it('restores a message its own one displaced', () => {
    const element = input();
    element.setCustomValidity('external error');

    applyOwnCustomValidity(element, 'custom error');
    expect(readNativeValidity(element, null).validationMessage).toBe('external error');

    applyOwnCustomValidity(element, null);
    expect(element.validationMessage).toBe('external error');
  });

  it('does not adopt a native message as the message it displaced', () => {
    const element = input('<input id="control" type="email" />');
    element.value = 'bad';

    applyOwnCustomValidity(element, 'custom error');
    expect(element.validationMessage).toBe('custom error');

    element.value = 'a@b.co';
    applyOwnCustomValidity(element, null);

    expect(element.validity.customError).toBe(false);
    expect(element.validationMessage).toBe('');
  });

  it('keeps a message set outside the field that replaced its own', () => {
    const element = input();
    applyOwnCustomValidity(element, 'custom error');

    element.setCustomValidity('external error');
    expect(readNativeValidity(element, null).ownMessageInstalled).toBe(false);
    applyOwnCustomValidity(element, null);

    expect(element.validationMessage).toBe('external error');
  });

  it('does not write its own message to a barred control', () => {
    const element = input('<input id="control" readonly />');

    applyOwnCustomValidity(element, 'custom error');

    expect(element.validity.customError).toBe(false);
    expect(readNativeValidity(element, null).willValidate).toBe(false);
  });
});

// M5 track 4, design point 4 (a)+(i), settled by the orchestrator 2026-11-04: a list root's form-participation input is the
// control role with `reportAutofill` and `reportEvents: false`. Its `value` is C#'s; an autofill's `change` is reported once
// with the text, `defaultPrevented` and the event, and the committed value is restored inside the dispatch.
describe('control with reportAutofill', () => {
  it('reports an autofilled text once, restores the committed value in the dispatch, and reports nothing else', () => {
    const element = input();
    const { fake } = attachControl(element, { reportEvents: false, reportAutofill: true, controlled: true, value: 'a' });
    expect(element.value).toBe('a');

    element.value = 'Banana';
    const change = new Event('change', { bubbles: true, cancelable: true });
    element.dispatchEvent(change);

    expect(fake.reported('OnAutofill')).toEqual([{ text: 'Banana', defaultPrevented: false, event: expect.objectContaining({ kind: 'Event', type: 'change' }) }]);
    expect(element.value).toBe('a');
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new FocusEvent('blur'));
    expect(fake.reported('OnControlReport')).toEqual([]);
  });

  it('reports a prevented change as prevented and writes the matched value the root commits through update', () => {
    const element = input();
    const { fake, handle } = attachControl(element, { reportEvents: false, reportAutofill: true, controlled: true, value: '' });

    element.addEventListener('change', (event) => event.preventDefault(), { capture: true });
    element.value = 'b';
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

    expect(fake.reported<{ defaultPrevented: boolean }>('OnAutofill')).toEqual([expect.objectContaining({ text: 'b', defaultPrevented: true })]);
    expect(element.value).toBe('');

    handle.update(controlJson({ reportEvents: false, reportAutofill: true, controlled: true, value: 'b', revision: 1 }));
    expect(element.value).toBe('b');
  });
});

describe('control', () => {
  // Review of the field and form audit, item 6: a checkbox's or radio's `value` (and `defaultValue`, which reflects the same
  // attribute) is the value it submits, not its state; the module's value writes never touch it.
  it.each(['checkbox', 'radio'])('writes no value or default value to a %s', (kind) => {
    const element = input(`<input id="control" type="${kind}" value="yes" />`);
    const { handle } = attachControl(element, { controlled: true, value: 'x' });
    handle.update(controlJson({ controlled: true, value: 'y', rollback: true }));
    handle.update(controlJson({ defaultValue: 'z' }));
    handle.update(controlJson({ defaultValue: 'w' }));

    expect(element.getAttribute('value')).toBe('yes');
    expect(element.value).toBe('yes');
  });

  it('reports the value and the validity once per change of the value', () => {
    const element = input('<input id="control" required />');
    const { fake } = attachControl(element);

    type(element, 'a');
    element.dispatchEvent(new Event('change', { bubbles: true }));

    const reports = fake.reported<FormControlReport>('OnControlReport');
    expect(reports).toHaveLength(1);
    const [first] = reports;
    expect(first).toMatchObject({ type: 'input', value: 'a', sameForm: false });
    expect(first?.validity).toMatchObject({ valid: true, valueMissing: false, eligible: true });
    expect(first?.event).toMatchObject({ kind: 'Event', type: 'input' });
  });

  it('reports a blur with the current validity', () => {
    const element = input('<input id="control" required />');
    const { fake } = attachControl(element);

    element.dispatchEvent(new FocusEvent('blur'));

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([
      expect.objectContaining({ type: 'blur', value: '', validity: expect.objectContaining({ valueMissing: true, valid: false }) }),
    ]);
  });

  it('reports keys other than Enter only while the consumer handles keydown', () => {
    const element = input();
    const { fake, handle } = attachControl(element);

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(fake.reported('OnControlReport')).toHaveLength(0);

    handle.update(controlJson({ reportKeys: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'keydown' })]);
  });

  it('reports the value Enter commits after the implicit submission, in the enclosing form only', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<form id="form"><input id="control" /></form>';
    registerForm(document.querySelector<HTMLFormElement>('#form')!, 'form-token');
    const element = document.querySelector<HTMLInputElement>('#control')!;
    const { fake } = attachControl(element, { formId: 'form-token' });

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    element.value = 'rewritten';
    vi.advanceTimersByTime(0);

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([
      expect.objectContaining({ type: 'keydown', sameForm: true }),
      expect.objectContaining({ type: 'enter', value: 'rewritten', sameForm: true }),
    ]);
  });

  it('reports Enter outside a form without a deferred commit', () => {
    vi.useFakeTimers();
    const element = input();
    const { fake } = attachControl(element);

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    vi.advanceTimersByTime(0);

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'keydown', sameForm: false })]);
  });

  it('does not defer a commit for a prevented Enter, and dispose drops a pending one', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<form id="form"><input id="control" /></form>';
    registerForm(document.querySelector<HTMLFormElement>('#form')!, 'form-token');
    const element = document.querySelector<HTMLInputElement>('#control')!;
    element.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    const { fake, handle } = attachControl(element, { formId: 'form-token' });

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    handle.dispose();
    vi.advanceTimersByTime(0);

    expect(fake.reported<FormControlReport>('OnControlReport').map((r) => r.type)).toEqual(['keydown', 'keydown']);
  });

  it('shows the consumer value and reverts an edit the consumer did not apply', () => {
    const element = input('<input id="control" value="kept" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: 'kept' });
    expect(element.value).toBe('kept');

    type(element, 'typed');
    // C#'s answer to an edit the consumer did not apply: the rollback (decision 6, Amendments 2026-12-01).
    handle.update(controlJson({ controlled: true, value: 'kept', valueRevision: 1, rollback: true }));

    expect(element.value).toBe('kept');
    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'input', value: 'typed' })]);
  });

  // ADR 04 Amendments 2026-11-18 decision 6, widened to the `form` module (Amendments 2026-12-01): every input report
  // carries the next input revision, which C# echoes as `valueRevision` with the consumer's value.
  // ADR 16 rule 6 (audit F12): a control nothing listens to reports nothing; it starts listening when an update asks, and
  // hands over a value typed meanwhile as the attach does.
  it('listens for events only while asked, and reports a value changed while it did not', () => {
    const element = input('<input id="control" value="" />');
    const { handle, fake } = attachControl(element, { reportEvents: false });

    type(element, 'a');
    expect(fake.reported('OnControlReport')).toHaveLength(0);

    handle.update(controlJson({ reportEvents: true }));
    type(element, 'ab');

    expect(fake.reported<FormControlReport>('OnControlReport').map((r) => [r.type, r.value])).toEqual([
      ['input', 'a'],
      ['input', 'ab'],
    ]);
  });

  it('stamps each input report with the next input revision', () => {
    const element = input('<input id="control" value="" />');
    const { fake } = attachControl(element, { controlled: true, value: '' });

    type(element, 'a');
    type(element, 'ab');

    expect(fake.reported<FormControlReport>('OnControlReport').map((r) => [r.type, r.value, r.revision])).toEqual([
      ['input', 'a', 1],
      ['input', 'ab', 2],
    ]);
  });

  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a part given another element by `Render` keeps its C#
  // half, which takes each input revision once, and gets a new handle; numbered from one again, its keystrokes were dropped.
  it("port: a handle attached for a part's new element numbers its input reports after the old handle's", () => {
    const old = input('<input id="control" value="" />');
    const first = attachControl(old, { controlled: true, value: '' });
    type(old, 'a');
    type(old, 'ab');
    const last = first.fake.reported<FormControlReport>('OnControlReport').at(-1)!.revision;
    first.handle.dispose();

    const element = input('<input id="control" value="ab" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: 'ab', valueRevision: last });
    type(element, 'abc');
    const [report] = fake.reported<FormControlReport>('OnControlReport').filter((r) => r.type === 'input');
    expect(report!.revision).toBeGreaterThan(last);

    // C#'s answer to an earlier keystroke is still not written over the new one.
    handle.update(controlJson({ controlled: true, value: 'ab', valueRevision: last }));
    expect(element.value).toBe('abc');
    handle.update(controlJson({ controlled: true, value: 'abc', valueRevision: report!.revision }));
    expect(element.value).toBe('abc');
  });

  it('does not write a controlled value older than the last input it reported', () => {
    const element = input('<input id="control" value="" />');
    const { handle } = attachControl(element, { controlled: true, value: '' });

    type(element, 'a');
    type(element, 'ab');
    handle.update(controlJson({ controlled: true, value: 'a', valueRevision: 1 }));
    expect(element.value).toBe('ab');

    handle.update(controlJson({ controlled: true, value: 'ab', valueRevision: 2 }));
    expect(element.value).toBe('ab');

    // A value the consumer sets with no input since (a programmatic change) is written.
    handle.update(controlJson({ controlled: true, value: 'reset', valueRevision: 2 }));
    expect(element.value).toBe('reset');
  });

  // The second review of the lost answers, 2026-12-17: a server that is seconds behind answers an early letter long after the last
  // one. No wait, however long, makes that answer newer than what the person typed.
  it('port: a controlled value older than the last input is not written however late it comes', () => {
    vi.useFakeTimers();
    const element = input('<input id="control" value="" />');
    const { handle } = attachControl(element, { controlled: true, value: '' });

    type(element, 'a');
    type(element, 'ab');
    vi.advanceTimersByTime(60_000);
    handle.update(controlJson({ controlled: true, value: 'a', valueRevision: 1 }));

    expect(element.value).toBe('ab');
  });

  // FFI-FRM-30 (audit F7): the default value follows every controlled value the module applies, as React's attribute sync
  // does, so a native reset leaves the consumer's value in place.
  it('keeps the default value equal to the controlled value it applies, so a native reset changes nothing', () => {
    document.body.innerHTML = '<form id="form"><input id="control" /></form>';
    const element = document.querySelector<HTMLInputElement>('#control')!;
    element.value = 'first';
    const { handle } = attachControl(element, { controlled: true, value: 'first' });
    expect(element.defaultValue).toBe('first');

    type(element, 'second');
    handle.update(controlJson({ controlled: true, value: 'second', valueRevision: 1 }));
    document.querySelector<HTMLFormElement>('#form')!.reset();

    expect(element.value).toBe('second');
  });

  // The review of the scenario suite, 2026-12-16: a consumer that stores the text in upper case answers every key with a value
  // other than the typed one, which took the keys typed within its round trip out of the input.
  it('port: an answer to an edit the consumer changed or refused waits for the keys typed since', () => {
    const element = input('<input id="control" value="" />');
    const { handle } = attachControl(element, { controlled: true, value: '' });

    type(element, 'a');
    type(element, 'ab');
    handle.update(controlJson({ controlled: true, value: 'A', valueRevision: 1, rollback: true }));
    expect(element.value).toBe('ab');
    type(element, 'abc');
    handle.update(controlJson({ controlled: true, value: 'AB', valueRevision: 2, rollback: true }));
    expect(element.value).toBe('abc');

    handle.update(controlJson({ controlled: true, value: 'ABC', valueRevision: 3, rollback: true }));
    expect(element.value).toBe('ABC');
  });

  // The review of the scenario suite, 2026-12-16: the answer comes a round trip after the key, under the next ones.
  it.each([
    ['in upper case', 'the fox', 4, 'THE FOX', 4],
    ['without the typed letter', '12a34', 3, '1234', 2],
    ['with characters put in before the caret', '1234567', 6, '123 456 7', 8],
    ['without the text before the caret', 'abc1', 1, '1', 0],
  ])('port: a value the consumer changed %s leaves the caret where the user has it', (_, typed, caret, value, expected) => {
    const element = input('<input id="control" value="" />');
    const { handle } = attachControl(element, { controlled: true, value: '' });
    element.focus();

    type(element, typed);
    element.setSelectionRange(caret, caret);
    handle.update(controlJson({ controlled: true, value, valueRevision: 1, rollback: true }));

    expect([element.value, element.selectionStart, element.selectionEnd]).toEqual([value, expected, expected]);
  });

  // The review of the fixes, 2026-12-16: select all, then typing before the answer arrived, appended to the old text.
  it.each<[string, string, [number, number, 'forward' | 'backward'], string, [number, number, string]]>([
    ['all of it', 'abcde', [0, 5, 'forward'], 'ABCDE', [0, 5, 'forward']],
    ['all of it, which the consumer lengthens', '1234567', [0, 7, 'forward'], '123 456 7', [0, 9, 'forward']],
    ['its end, backwards', 'abcde', [3, 5, 'backward'], 'ABCDE', [3, 5, 'backward']],
    ['its middle', 'abcde', [1, 3, 'forward'], 'ABCDE', [1, 3, 'forward']],
  ])('port: a value the consumer changed keeps the selection when the user selected %s', (_, typed, [start, end, direction], value, expected) => {
    const element = input('<input id="control" value="" />');
    const { handle } = attachControl(element, { controlled: true, value: '' });
    element.focus();

    type(element, typed);
    element.setSelectionRange(start, end, direction);
    handle.update(controlJson({ controlled: true, value, valueRevision: 1, rollback: true }));

    expect([element.value, element.selectionStart, element.selectionEnd, element.selectionDirection]).toEqual([value, ...expected]);
  });

  // The handover hands over the element's state: a value that differs at attach from the one C# rendered is the user's
  // edit, made before the module listened, and is reported rather than overwritten.
  it('reports an edit made before attach instead of overwriting it', () => {
    const controlled = input('<input id="control" value="kept" />');
    controlled.value = 'early';
    const first = attachControl(controlled, { controlled: true, value: 'kept' });

    expect(controlled.value).toBe('early');
    expect(first.fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'input', value: 'early', event: null })]);
    first.handle.dispose();

    const uncontrolled = input('<input id="control" value="start" />');
    uncontrolled.value = 'edited';
    const second = attachControl(uncontrolled, { defaultValue: 'start' });

    expect(uncontrolled.value).toBe('edited');
    expect(uncontrolled.defaultValue).toBe('start');
    expect(second.fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'input', value: 'edited' })]);
  });

  it('reports nothing at attach when the element shows the value C# rendered', () => {
    const element = input('<input id="control" value="kept" />');
    const { fake } = attachControl(element, { controlled: true, value: 'kept' });

    expect(fake.reported('OnControlReport')).toHaveLength(0);
  });

  it('sets the default value and follows a changed one only while the value is unedited', () => {
    const element = input('<input id="control" value="first" />');
    const { handle } = attachControl(element, { defaultValue: 'first' });
    expect(element.defaultValue).toBe('first');
    expect(element.value).toBe('first');

    handle.update(controlJson({ defaultValue: 'second' }));
    expect(element.value).toBe('second');

    type(element, 'edited');
    handle.update(controlJson({ defaultValue: 'third' }));
    expect(element.defaultValue).toBe('third');
    expect(element.value).toBe('edited');
  });

  it('keeps a value a script wrote when the default value changes', () => {
    const element = input('<input id="control" value="foo" />');
    const { handle } = attachControl(element, { defaultValue: 'foo' });

    element.value = 'scripted';
    handle.update(controlJson({ defaultValue: 'bar' }));

    expect(element.value).toBe('scripted');
  });

  it('installs and withdraws the custom validity the options carry', () => {
    const element = input();
    const { handle } = attachControl(element, { customValidity: 'custom error' });
    expect(element.validationMessage).toBe('custom error');

    handle.update(controlJson({ customValidity: null }));

    expect(element.validationMessage).toBe('');
  });

  // ADR 04 Amendments 2026-12-03 (the final review of the follow-up, item 4): C# commits a consumer's value the element may
  // no longer show; the refresh of that commit carries the value, and when the element shows neither it nor C#'s value
  // (the user typed since, so neither is written over the edit), the module reports each one's state, read from a
  // detached copy of the input with the value assigned from script, before the sync that answers the refresh.
  it('reports the states of a waiting commit\'s values from detached copies before the sync, when the element shows neither', () => {
    const element = input('<input id="control" required pattern="[a-z]*" value="" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });

    type(element, 'a');
    type(element, '');
    handle.update(controlJson({ controlled: true, value: 'aa', valueRevision: 1, revision: 1, commitValue: 'AA' }));

    expect(element.value).toBe('');
    const reports = fake.reported<FormControlReport>('OnControlReport').slice(2);
    expect(reports.map((r) => [r.type, r.value])).toEqual([
      ['commit', 'AA'],
      ['commit', 'aa'],
      ['sync', ''],
    ]);
    expect(reports[0]?.validity).toMatchObject({ valid: false, patternMismatch: true, valueMissing: false });
    expect(reports[1]?.validity).toMatchObject({ valid: true, patternMismatch: false, valueMissing: false });
    expect(reports[2]?.validity).toMatchObject({ valid: false, valueMissing: true });
    expect(reports[2]?.revision).toBe(1);
  });

  it('reports no state of its own for a waiting commit\'s value the element shows', { tags: ['coverage'] }, () => {
    const element = input('<input id="control" required pattern="[a-z]*" value="" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });

    type(element, 'a');
    handle.update(controlJson({ controlled: true, value: 'A', valueRevision: 1, rollback: true, revision: 1, commitValue: 'A' }));
    handle.update(controlJson({ controlled: true, value: 'A', valueRevision: 1, revision: 2 }));

    expect(element.value).toBe('A');
    const reports = fake.reported<FormControlReport>('OnControlReport').slice(1);
    expect(reports.map((r) => [r.type, r.value, r.revision])).toEqual([
      ['sync', 'A', 1],
      ['sync', 'A', 2],
    ]);
    expect(reports[0]?.validity).toMatchObject({ valid: false, patternMismatch: true });
  });

  it('carries a custom message someone else set to the detached copy, and not the field\'s own', () => {
    const element = input('<input id="control" value="" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });

    type(element, 'x');
    element.setCustomValidity('Taken');
    handle.update(controlJson({ controlled: true, value: 'y', valueRevision: 0, revision: 1, commitValue: 'y' }));
    element.setCustomValidity('');
    handle.update(controlJson({ controlled: true, value: 'z', valueRevision: 0, revision: 2, commitValue: 'z', customValidity: 'Own' }));

    const commits = fake.reported<FormControlReport>('OnControlReport').filter((r) => r.type === 'commit');
    expect(commits.map((r) => [r.value, r.validity?.customError, r.validity?.validationMessage])).toEqual([
      ['y', true, 'Taken'],
      ['z', false, ''],
    ]);
  });

  // The last review of ADR 05 Amendments 2026-12-03, item 1: a detached read that throws left the update without its sync,
  // so the commit waiting for it never ran. It reports no state for that value, which C# then reads from the live state,
  // and still answers with the sync.
  it('reports no state for a value whose detached copy cannot be read, and still answers with the sync', { tags: ['coverage'] }, () => {
    const element = input('<input id="control" required value="" />');
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });
    type(element, 'x');
    element.cloneNode = () => {
      throw new Error('the copy failed');
    };

    expect(() => handle.update(controlJson({ controlled: true, value: 'y', valueRevision: 0, revision: 1, commitValue: 'y' }))).not.toThrow();

    expect(fake.reported<FormControlReport>('OnControlReport').slice(1).map((r) => [r.type, r.value, r.revision])).toEqual([['sync', 'x', 1]]);
  });

  // The last review of ADR 05 Amendments 2026-12-03, item 4: a shallow copy of a select has no options, so every value read
  // as missing; a select's copy keeps its options.
  it('reads a select\'s value from a copy that keeps its options', () => {
    const element = input('<select id="control" required><option value="">none</option><option value="a">a</option><option value="b">b</option></select>') as unknown as HTMLSelectElement;
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });
    element.value = 'a';
    element.dispatchEvent(new Event('input', { bubbles: true }));

    handle.update(controlJson({ controlled: true, value: 'b', valueRevision: 0, revision: 1, commitValue: 'b' }));
    handle.update(controlJson({ controlled: true, value: '', valueRevision: 0, revision: 2, commitValue: '' }));

    expect(element.value).toBe('a');
    const commits = fake.reported<FormControlReport>('OnControlReport').filter((r) => r.type === 'commit');
    expect(commits.map((r) => [r.value, r.validity?.valid, r.validity?.valueMissing])).toEqual([
      ['b', true, false],
      ['', false, true],
    ]);
  });

  // The last review of ADR 05 Amendments 2026-12-03, item 4: copying a custom element runs its constructor, which may throw
  // (a failed upgrade). A custom element is not copied: no state of its own is reported, and C# reads the live state.
  it('does not copy a custom element, and reports no state of its own for it', { tags: ['coverage'] }, () => {
    let constructed = 0;
    class FormControlElement extends HTMLElement {
      value = '';
      readonly validity = { valid: true, valueMissing: false } as ValidityState;
      readonly validationMessage = '';
      readonly willValidate = true;

      constructor() {
        super();
        constructed += 1;
        if (constructed > 1) {
          throw new Error('a failed upgrade');
        }
      }
    }
    customElements.define('iodine-form-control-test', FormControlElement);
    document.body.innerHTML = '<iodine-form-control-test id="control"></iodine-form-control-test>';
    const element = document.querySelector<HTMLElement>('#control')!;
    const { handle, fake } = attachControl(element, { controlled: true, value: '', revision: 0 });
    (element as unknown as { value: string }).value = 'x';
    element.dispatchEvent(new Event('input', { bubbles: true }));

    handle.update(controlJson({ controlled: true, value: 'y', valueRevision: 0, revision: 1, commitValue: 'y' }));

    expect(constructed).toBe(1);
    expect(fake.reported<FormControlReport>('OnControlReport').filter((r) => r.type === 'commit')).toEqual([]);
    expect(fake.reported<FormControlReport>('OnControlReport').at(-1)).toMatchObject({ type: 'sync', value: 'x', revision: 1 });
  });

  it('answers a revision with a sync report', () => {
    const element = input();
    const { handle, fake } = attachControl(element, { revision: 0 });

    handle.update(controlJson({ revision: 0 }));
    handle.update(controlJson({ revision: 1 }));

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'sync', revision: 1 })]);
  });

  it('reports focus when the element is already focused at attach or when re-enabled', () => {
    const element = input();
    element.focus();
    const { handle, fake } = attachControl(element, { disabled: true });
    expect(fake.reported('OnControlReport')).toHaveLength(0);

    handle.update(controlJson({ disabled: false }));

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'focus' })]);
  });

  // Blazor replaces a prerendered element when the page becomes interactive, so the browser's autofocus is lost; the
  // module focuses an autofocus control at attach unless something else already has focus (React's own autoFocus).
  it('focuses an autofocus control at attach when nothing has focus', () => {
    const element = input();
    const { fake } = attachControl(element, { autoFocus: true });

    expect(document.activeElement).toBe(element);
    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'focus' })]);
  });

  // FLD-FOC-01, ADR 04 Amendments 2026-12-16: the value of a long text would close a Server circuit's connection.
  it('reports each focus without the value of the element, only when asked to', () => {
    document.body.innerHTML = '<input id="control" value="a long text" /><button id="other"></button>';
    const element = document.querySelector<HTMLInputElement>('#control')!;
    const other = document.querySelector<HTMLButtonElement>('#other')!;
    const { handle, fake } = attachControl(element, { defaultValue: 'a long text', reportFocus: true });
    const focusReports = () => fake.reported<FormControlReport>('OnControlReport').filter((report) => report.type === 'focus');

    element.focus();
    other.focus();
    element.focus();
    expect(focusReports()).toHaveLength(2);
    expect(focusReports()[0]).toMatchObject({ value: null, validity: null, event: { type: 'focus' } });

    handle.update(controlJson({ defaultValue: 'a long text', reportFocus: false }));
    other.focus();
    element.focus();
    expect(focusReports()).toHaveLength(2);
  });

  it('reports the focus of an autofocus control, or one focused before attach, once and without its value', () => {
    for (const focusFirst of [false, true]) {
      const element = input();
      element.value = 'a long text';
      if (focusFirst) element.focus();
      const { fake } = attachControl(element, { defaultValue: 'a long text', autoFocus: true, reportFocus: true });

      expect(document.activeElement).toBe(element);
      expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'focus', value: null })]);
    }
  });

  it('does not take focus from another element for an autofocus control', () => {
    document.body.innerHTML = '<button id="other">Other</button><input id="control" />';
    const other = document.querySelector<HTMLButtonElement>('#other')!;
    other.focus();
    const { fake } = attachControl(document.querySelector<HTMLInputElement>('#control')!, { autoFocus: true });

    expect(document.activeElement).toBe(other);
    expect(fake.reported('OnControlReport')).toHaveLength(0);
  });

  it('does not focus a disabled autofocus control, nor on a later update', () => {
    const element = input('<input id="control" disabled />');
    const { handle } = attachControl(element, { autoFocus: true, disabled: true });
    element.disabled = false;
    handle.update(controlJson({ autoFocus: true, disabled: false }));

    expect(document.activeElement).toBe(document.body);
  });

  it('hands focus to the focus target', () => {
    document.body.innerHTML = '<input id="control" /><button id="visible"></button>';
    const element = document.querySelector<HTMLInputElement>('#control')!;
    attachControl(element, { focusTarget: 'visible', reportEvents: false });

    element.focus();

    expect(document.activeElement).toBe(document.querySelector('#visible'));
  });

  it('returns the live handle for a repeated attach of the same element', () => {
    const element = input();
    const first = attachControl(element);
    const second = attach(element, controlJson(), createFakeTwin().twin);

    type(element, 'a');

    expect(first.fake.reported('OnControlReport')).toHaveLength(1);
    expect(second.update).toBe(first.handle.update);
  });

  it('stops reporting after dispose', () => {
    const element = input();
    const { handle, fake } = attachControl(element);

    handle.dispose();
    type(element, 'a');

    expect(fake.reported('OnControlReport')).toHaveLength(0);
  });
});

describe('label', () => {
  function labelled(html: string): { label: HTMLElement; control: HTMLInputElement } {
    document.body.innerHTML = html;
    return { label: document.querySelector<HTMLElement>('#label')!, control: document.querySelector<HTMLInputElement>('#control')! };
  }

  it('focuses the control on click when it is not a native label', () => {
    const { label, control } = labelled('<div id="label">Label</div><input id="control" />');
    attachLabel(label, { native: false, controlId: 'control' });

    label.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    expect(document.activeElement).toBe(control);
  });

  it('prevents the default of a pointerdown on a non-native label', () => {
    const { label } = labelled('<div id="label">Label</div><input id="control" />');
    attachLabel(label, { native: false, controlId: 'control' });
    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });

    label.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('prevents text selection on a double click of a native label', () => {
    const { label } = labelled('<label id="label" for="control">Label</label><input id="control" />');
    attachLabel(label, { controlId: 'control' });
    const single = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 });
    const double = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 });

    label.dispatchEvent(single);
    label.dispatchEvent(double);

    expect(single.defaultPrevented).toBe(false);
    expect(double.defaultPrevented).toBe(true);
  });

  it('ignores a click on a control nested in the label', () => {
    const { label } = labelled('<div id="label"><button id="nested">Nested</button></div><input id="control" />');
    attachLabel(label, { native: false, controlId: 'control' });

    document.querySelector<HTMLButtonElement>('#nested')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    expect(document.activeElement).toBe(document.body);
  });

  it('asks the label decision point when the consumer has a pointer handler, and a veto skips the focus', () => {
    const { label } = labelled('<div id="label">Label</div><input id="control" />');
    const { fake } = attachLabel(label, { native: false, controlId: 'control', decides: true }, { synchronous: true, verdict: 'stop' });

    label.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    expect(fake.decisions.map((d) => d.point)).toEqual(['label']);
    expect(document.activeElement).toBe(document.body);
  });

  it('runs its own handling on the fallback where C# cannot decide inside the dispatch', () => {
    const { label, control } = labelled('<div id="label">Label</div><input id="control" />');
    const { fake } = attachLabel(label, { native: false, controlId: 'control', decides: true });

    label.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    expect(fake.decisions).toHaveLength(0);
    expect(document.activeElement).toBe(control);
  });

  it('reports a mismatch between the element and nativeLabel only with the development checks on', () => {
    const { label } = labelled('<div id="label">Label</div><input id="control" />');
    const quiet = attachLabel(label, { native: true, developmentChecks: false });
    expect(quiet.fake.reported('OnLabelMismatch')).toHaveLength(0);
    quiet.handle.dispose();

    const checked = attachLabel(label, { native: true, developmentChecks: true });

    expect(checked.fake.reported('OnLabelMismatch')).toEqual([{ expectedNative: true }]);
  });

  it('finds the control inside the label\'s shadow root before the document', () => {
    document.body.innerHTML = '<input id="control" /><div id="host"></div>';
    const shadow = document.querySelector('#host')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<div id="label">Label</div><input id="control" />';

    expect(getControlById(shadow.querySelector('#label')!, 'control')).toBe(shadow.querySelector('#control'));
  });

  it('discovers a parent label and gives an id-less one the generated id', () => {
    document.body.innerHTML = '<label><input id="control" /></label>';

    expect(discoverLabel(document.querySelector<HTMLInputElement>('#control')!, 'control-label')).toBe('control-label');
    expect(document.querySelector('label')!.id).toBe('control-label');
  });
});

// CHK-KEY-03..07, FFI-KEY-02, FFI-ALG-10; design point C2 of M2 track 5 (settled by the orchestrator 2026-10-23): the Enter path of a box's root.
describe('Enter submission', () => {
  function box(html = '<form id="f"><span id="root" tabindex="0"></span><input type="checkbox" /><button type="submit">Submit</button></form>') {
    document.body.innerHTML = html;
    const root = document.querySelector<HTMLElement>('#root')!;
    const submitter = document.querySelector<HTMLButtonElement>('button[type="submit"]');
    let clicks = 0;
    submitter?.addEventListener('click', (event) => {
      clicks += 1;
      event.preventDefault();
    });
    return { root, submitter, clicks: () => clicks };
  }

  function enter(target: HTMLElement): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  async function microtasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
  }

  it('cancels the native default at once and clicks the default submitter of the hidden input\'s form after the dispatch', async () => {
    const { root, clicks } = box();
    attachControl(root, { enterSubmit: true, reportEvents: false });

    const event = enter(root);

    expect(event.defaultPrevented).toBe(true);
    expect(clicks()).toBe(0);
    await microtasks();
    expect(clicks()).toBe(1);
  });

  it('does not submit when a listener after it prevents the keydown, as an ancestor does', async () => {
    const { root, clicks } = box();
    attachControl(root, { enterSubmit: true, reportEvents: false });
    const prevent = (event: Event) => event.preventDefault();
    document.body.addEventListener('keydown', prevent);

    enter(root);
    await microtasks();
    expect(clicks()).toBe(0);

    document.body.removeEventListener('keydown', prevent);
    enter(root);
    await microtasks();
    expect(clicks()).toBe(1);
  });

  it('does not submit when the keydown was prevented before it ran', async () => {
    const { root, clicks } = box();
    attachControl(root, { enterSubmit: true, reportEvents: false });
    document.addEventListener('keydown', (event) => event.preventDefault(), { capture: true, once: true });

    enter(root);
    await microtasks();
    expect(clicks()).toBe(0);

    enter(root);
    await microtasks();
    expect(clicks()).toBe(1);
  });

  it('decides after a 0 ms task when an ancestor stops the propagation', async () => {
    vi.useFakeTimers();
    const { root, clicks } = box();
    attachControl(root, { enterSubmit: true, reportEvents: false });
    root.parentElement!.addEventListener('keydown', (event) => event.stopPropagation());

    enter(root);
    await vi.runAllTimersAsync();

    expect(clicks()).toBe(1);
  });

  it('does nothing while disabled: no preventDefault and no submission', async () => {
    const { root, clicks } = box();
    const { handle } = attachControl(root, { enterSubmit: true, reportEvents: false, disabled: true });

    const event = enter(root);
    await microtasks();
    expect(event.defaultPrevented).toBe(false);
    expect(clicks()).toBe(0);

    handle.update(controlJson({ enterSubmit: true, reportEvents: false, disabled: false }));
    expect(enter(root).defaultPrevented).toBe(true);
  });

  it('does not submit without a submit button, or when the default submitter is disabled', async () => {
    const none = box('<form><span id="root" tabindex="0"></span><input type="checkbox" /></form>');
    attachControl(none.root, { enterSubmit: true, reportEvents: false });
    enter(none.root);
    await microtasks();
    expect(none.submitter).toBe(null);

    const disabled = box('<form><span id="root" tabindex="0"></span><input type="checkbox" /><button type="submit" disabled>Disabled</button><button type="submit" id="enabled">Enabled</button></form>');
    let enabledClicks = 0;
    document.querySelector('#enabled')!.addEventListener('click', (event) => {
      enabledClicks += 1;
      event.preventDefault();
    });
    attachControl(disabled.root, { enterSubmit: true, reportEvents: false });
    const event = enter(disabled.root);
    await microtasks();
    expect(enabledClicks).toBe(0);
    expect(event.defaultPrevented).toBe(true);
  });

  it('submits the form the hidden input belongs to through its form attribute, and a keydown from a descendant too', async () => {
    const { root, clicks } = box('<span id="root" tabindex="0"><a id="inner" href="#">x</a></span><input type="checkbox" form="external" /><form id="external"><button type="submit">Submit</button></form>');
    attachControl(root, { enterSubmit: true, reportEvents: false });

    enter(document.querySelector<HTMLElement>('#inner')!);
    await microtasks();

    expect(clicks()).toBe(1);
  });

  it('ignores other keys, and Enter when the option is off', async () => {
    const { root, clicks } = box();
    const { handle } = attachControl(root, { enterSubmit: false, reportEvents: false });

    expect(enter(root).defaultPrevented).toBe(false);
    root.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    handle.update(controlJson({ enterSubmit: true, reportEvents: false }));
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    await microtasks();
    expect(clicks()).toBe(0);

    enter(root);
    await microtasks();
    expect(clicks()).toBe(1);
  });
});

// CHK-ARIA-07/08, CHK-DOM-22, CHK-EDGE-13, FFI-ALG-08, FFI-ARIA-06; design point C4 of M2 track 5 (settled by the orchestrator 2026-10-23): the
// native-label fallback of a box's hidden input, discovered on attach, on every update and after every change of the
// document's labels or ids, reported when it changes.
describe('label fallback', () => {
  function hidden(html: string): HTMLInputElement {
    document.body.innerHTML = html;
    return document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  }

  function labels(fake: FakeTwin): (string | null)[] {
    return fake.reported<FormControlReport>('OnControlReport').filter((report) => report.type === 'label').map((report) => report.value);
  }

  it('reports the sibling label of the input, giving an id-less label the fallback id', () => {
    const element = hidden('<label for="box">Label</label><span></span><input type="checkbox" id="box" />');
    const { fake } = attachControl(element, { reportEvents: false, labelFallback: true });

    expect(document.querySelector('label')!.id).toBe('box-label');
    expect(labels(fake)).toEqual(['box-label']);
  });

  it('discovers again when the input\'s id changes or a label mounts or unmounts, and reports only a change', async () => {
    const element = hidden('<label for="a">A</label><label for="b" id="label-b">B</label><input type="checkbox" id="a" /><div id="spot"></div>');
    const { fake, handle } = attachControl(element, { reportEvents: false, labelFallback: true });

    handle.update(controlJson({ reportEvents: false, labelFallback: true }));
    element.id = 'b';
    await Promise.resolve();
    document.querySelector('label[for="b"]')!.remove();
    await Promise.resolve();
    document.querySelector('#spot')!.innerHTML = '<label for="b" id="label-b2">B again</label>';
    await Promise.resolve();
    document.querySelector('#spot')!.append(document.createElement('span'));
    await Promise.resolve();

    expect(labels(fake)).toEqual(['a-label', 'label-b', null, 'label-b2']);
  });

  it('reports nothing while the fallback is off, discovers afresh when it is on again, and stops watching on dispose', async () => {
    const element = hidden('<label>Wrapping <input type="checkbox" id="box" /></label><div id="spot"></div>');
    const { fake, handle } = attachControl(element, { reportEvents: false, labelFallback: false });
    document.querySelector('#spot')!.innerHTML = '<label for="box" id="other">Other</label>';
    await Promise.resolve();
    expect(labels(fake)).toEqual([]);

    handle.update(controlJson({ reportEvents: false, labelFallback: true }));
    handle.update(controlJson({ reportEvents: false, labelFallback: false }));
    handle.update(controlJson({ reportEvents: false, labelFallback: true }));
    handle.dispose();
    element.parentElement!.replaceWith(element);
    await Promise.resolve();

    expect(labels(fake)).toEqual(['box-label', 'box-label']);
  });
});

// The submit half: the module prevents every native submit, reports it with the state of every control enrolled on the
// form, and acts on C#'s answer (re-issue through the pass flag, focus the first invalid control, or nothing).
describe('form submission', () => {
  interface SubmitRequest {
    event: { type: string; defaultPrevented: boolean };
    submitterId: string | null;
    controls: { id: string; value: string | null; validity: { valueMissing: boolean; valid: boolean } }[];
  }

  interface SubmitAnswer {
    verdict: 'submit' | 'blocked' | 'handled' | 'proceed';
    focus?: string[];
  }

  /**
   * A twin whose OnSubmitRequest and OnSubmitCommit record their calls and answer with the next queued answer; an answer
   * given as a promise resolves when the title resolves it.
   */
  function createPhasedTwin(answers: (SubmitAnswer | Promise<SubmitAnswer>)[]): {
    twin: DotNetTwin;
    calls: { method: string; request: SubmitRequest }[];
    settled: () => Promise<void>;
  } {
    const calls: { method: string; request: SubmitRequest }[] = [];
    const twin: DotNetTwin = {
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
        if (methodName !== 'OnSubmitRequest' && methodName !== 'OnSubmitCommit') {
          return Promise.resolve(undefined as T);
        }
        calls.push({ method: methodName, request: JSON.parse(args[0] as string) as SubmitRequest });
        return Promise.resolve(answers.shift() ?? { verdict: 'handled' }).then((answer) => JSON.stringify(answer) as T);
      },
    };
    return {
      twin,
      calls,
      async settled() {
        for (let i = 0; i < 10; i++) {
          await Promise.resolve();
        }
      },
    };
  }

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  /** A twin whose OnSubmitRequest records the request and answers with the next queued answer. */
  function createSubmitTwin(answers: SubmitAnswer[]): { twin: DotNetTwin; requests: SubmitRequest[]; settled: () => Promise<void> } {
    const requests: SubmitRequest[] = [];
    const pending: Promise<unknown>[] = [];
    const twin: DotNetTwin = {
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
        if (methodName !== 'OnSubmitRequest') {
          return Promise.resolve(undefined as T);
        }
        requests.push(JSON.parse(args[0] as string) as SubmitRequest);
        const answer = Promise.resolve(JSON.stringify(answers.shift() ?? { verdict: 'handled' }) as T);
        pending.push(answer);
        return answer;
      },
    };
    return {
      twin,
      requests,
      async settled() {
        await Promise.all(pending);
        await Promise.resolve();
      },
    };
  }

  /** Records every submit event that reaches the end of the form's listeners, then stops the navigation jsdom lacks. */
  function recordSubmits(form: HTMLFormElement): { defaultPrevented: boolean; submitter: string | null }[] {
    const seen: { defaultPrevented: boolean; submitter: string | null }[] = [];
    form.addEventListener('submit', (event) => {
      seen.push({ defaultPrevented: event.defaultPrevented, submitter: (event as SubmitEvent).submitter?.id ?? null });
      event.preventDefault();
    });
    return seen;
  }

  function attachForm(form: HTMLFormElement, twin: DotNetTwin, token = 'form-token'): TwinHandle {
    return registerForm(form, token, twin);
  }

  it('always prevents the native submit and reports it', async () => {
    document.body.innerHTML = '<form id="form"><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'handled' }]);
    attachForm(form, twin);
    const seen = recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(seen).toEqual([{ defaultPrevented: true, submitter: 'send' }]);
    expect(requests).toEqual([expect.objectContaining({ event: expect.objectContaining({ type: 'submit', defaultPrevented: true }), submitterId: 'send' })]);
  });

  it('re-issues the submission once with the same submitter through the pass flag', async () => {
    document.body.innerHTML = '<form id="form"><button id="first" type="submit">First</button><button id="second" type="submit">Second</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'submit' }]);
    attachForm(form, twin);
    const seen = recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#second')!.click();
    await settled();

    expect(requests).toHaveLength(1);
    expect(seen).toEqual([
      { defaultPrevented: true, submitter: 'second' },
      { defaultPrevented: false, submitter: 'second' },
    ]);
  });

  // FRM-EVT-01, FRM-EVT-02 (the review of audit F5): on Server C# answers the request `proceed` with no callback run; the
  // module commits when no control changed since the read, and re-issues the submission on the commit's answer.
  it('commits a submission whose controls are unchanged since the read, and re-issues it on the answer', async () => {
    document.body.innerHTML = '<form id="form"><input id="email" value="a@b.co" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    attachControl(document.querySelector<HTMLInputElement>('#email')!, { formId: 'form-token' });
    const { twin, calls, settled } = createPhasedTwin([{ verdict: 'proceed' }, { verdict: 'submit' }]);
    attachForm(form, twin);
    const seen = recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(calls.map((call) => call.method)).toEqual(['OnSubmitRequest', 'OnSubmitCommit']);
    expect(calls[1]!.request).toEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'submit' }), submitterId: 'send' }));
    expect(seen).toEqual([
      { defaultPrevented: true, submitter: 'send' },
      { defaultPrevented: false, submitter: 'send' },
    ]);
  });

  // FRM-EVT-01, FFI-EVT-01 (audit F5, and its review): a control that changed while C# validated is read again in a new
  // request rather than committed, so OnSubmit runs once, after a request whose read nothing changed since.
  it('asks C# again instead of committing when a control changed while C# validated', async () => {
    document.body.innerHTML = '<form id="form"><input id="email" value="a@b.co" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const email = document.querySelector<HTMLInputElement>('#email')!;
    attachControl(email, { formId: 'form-token' });
    const { twin, calls, settled } = createPhasedTwin([{ verdict: 'proceed' }, { verdict: 'proceed' }, { verdict: 'submit' }]);
    attachForm(form, twin);
    const seen = recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    type(email, 'a@b.co!');
    await settled();

    expect(calls.map((call) => call.method)).toEqual(['OnSubmitRequest', 'OnSubmitRequest', 'OnSubmitCommit']);
    expect(calls.slice(0, 2).map((call) => call.request.controls[0]!.value)).toEqual(['a@b.co', 'a@b.co!']);
    expect(seen).toEqual([
      { defaultPrevented: true, submitter: 'send' },
      { defaultPrevented: false, submitter: 'send' },
    ]);
  });

  // ADR 19 decision 5: C# can await external validators before it answers, so a second submission can be sent while the
  // first waits. The first's late answer is ignored: it neither re-issues the submission nor focuses anything, and the
  // second submission's answer acts.
  it('@verifies ADR-19/4 ignores the answer of a submission a later one superseded', async () => {
    document.body.innerHTML =
      '<form id="form"><input id="email" name="email" value="a@b.co" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const email = document.querySelector<HTMLInputElement>('#email')!;
    attachControl(email, { formId: 'form-token' });
    const first = deferred<SubmitAnswer>();
    const second = deferred<SubmitAnswer>();
    const { twin, calls, settled } = createPhasedTwin([first.promise, second.promise]);
    attachForm(form, twin);
    const posted: [string, string][][] = [];
    form.addEventListener('submit', (event) => {
      if (!event.defaultPrevented) {
        posted.push([...new FormData(form).entries()].map(([key, value]) => [key, String(value)] as [string, string]));
      }
      event.preventDefault();
    });

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    type(email, 'c@d.co');
    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    first.resolve({ verdict: 'submit' });
    await settled();
    expect(posted).toEqual([]);

    second.resolve({ verdict: 'submit' });
    await settled();

    expect(calls.map((call) => call.request.controls[0]!.value)).toEqual(['a@b.co', 'c@d.co']);
    expect(posted).toEqual([[['email', 'c@d.co']]]);
  });

  it('@verifies ADR-19/4 commits a superseded submission only for the latest one', async () => {
    document.body.innerHTML = '<form id="form"><input id="email" value="a@b.co" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    attachControl(document.querySelector<HTMLInputElement>('#email')!, { formId: 'form-token' });
    const first = deferred<SubmitAnswer>();
    const { twin, calls, settled } = createPhasedTwin([first.promise, { verdict: 'proceed' }, { verdict: 'handled' }]);
    attachForm(form, twin);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    first.resolve({ verdict: 'proceed' });
    await settled();

    expect(calls.map((call) => call.method)).toEqual(['OnSubmitRequest', 'OnSubmitRequest', 'OnSubmitCommit']);
  });

  // FRM-EVT-01, FFI-EVT-01 (the review of audit F5): a control changed after the read C# confirmed, while OnSubmit ran
  // (the commit on Server, the request on WebAssembly), is posted as C# confirmed it, and holds the user's state again after.
  it.each([
    ['the commit', [{ verdict: 'proceed' }] as SubmitAnswer[]],
    ['a request answered submit', [] as SubmitAnswer[]],
  ])('posts the state C# confirmed when a control changed while %s ran', async (_, before) => {
    document.body.innerHTML =
      '<form id="form"><input id="email" name="email" value="a@b.co" /><input id="terms" name="terms" type="checkbox" value="yes" />' +
      '<button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const email = document.querySelector<HTMLInputElement>('#email')!;
    const terms = document.querySelector<HTMLInputElement>('#terms')!;
    attachControl(email, { formId: 'form-token' });
    attachControl(terms, { formId: 'form-token' });
    const last = deferred<SubmitAnswer>();
    const { twin, calls, settled } = createPhasedTwin([...before, last.promise]);
    attachForm(form, twin);
    const posted: [string, string][][] = [];
    form.addEventListener('submit', (event) => {
      if (!event.defaultPrevented) {
        posted.push([...new FormData(form).entries()].map(([key, value]) => [key, String(value)] as [string, string]));
      }
      event.preventDefault();
    });

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    expect(calls).toHaveLength(before.length + 1);
    type(email, 'a@b.co!');
    terms.checked = true;
    last.resolve({ verdict: 'submit' });
    await settled();

    expect(posted).toEqual([[['email', 'a@b.co']]]);
    expect(email.value).toBe('a@b.co!');
    expect(terms.checked).toBe(true);
  });

  // Gaps C and D of the re-review of the two phases: the module puts back only a state it can write exactly. A number
  // input with bad input shows text its value ("") does not hold, a control composing text (IME) is mid-edit, and a file
  // input's value cannot be written; such a control is posted as the browser holds it, and nothing is written into it.
  it.each([
    ['a number input with bad input', 'number', '5', (field: HTMLInputElement, show: (value: string) => void) => {
      Object.defineProperty(field, 'validity', { configurable: true, value: { ...field.validity, badInput: true, valid: false } });
      show('');
    }],
    ['a control composing text', 'text', 'a', (field: HTMLInputElement, show: (value: string) => void) => {
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      show('ab');
    }],
    ['a file input', 'file', '', (_: HTMLInputElement, show: (value: string) => void) => {
      show('C:\\fakepath\\a.txt');
    }],
  ] as const)('writes nothing into %s that changed while OnSubmit ran', async (_, type, initial, change) => {
    document.body.innerHTML = `<form id="form"><input id="field" name="field" type="${type}" /><button id="send" type="submit">Send</button></form>`;
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const field = document.querySelector<HTMLInputElement>('#field')!;
    // The value the browser shows, and every write the module makes, through the element's own `value`.
    let shown: string = initial;
    const writes: string[] = [];
    Object.defineProperty(field, 'value', {
      configurable: true,
      get: () => shown,
      set: (value: string) => {
        writes.push(value);
        shown = value;
      },
    });
    attachControl(field, { formId: 'form-token' });
    const last = deferred<SubmitAnswer>();
    const { twin, calls, settled } = createPhasedTwin([{ verdict: 'proceed' }, last.promise]);
    attachForm(form, twin);
    const seen = recordSubmits(form);
    writes.length = 0;

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();
    expect(calls.map((call) => call.method)).toEqual(['OnSubmitRequest', 'OnSubmitCommit']);
    change(field, (value) => {
      shown = value;
    });
    const changed = shown;
    last.resolve({ verdict: 'submit' });
    await settled();

    expect(seen.filter((record) => !record.defaultPrevented)).toHaveLength(1);
    expect(writes).toEqual([]);
    expect(shown).toBe(changed);
  });

  // Audit F8: a rejected request is logged unless the circuit is gone.
  it('logs a rejected submission request, unless the circuit is gone', async () => {
    document.body.innerHTML = '<form id="form"><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const errors: Error[] = [new Error('boom'), new Error("Cannot send data if the connection is not in the 'Connected' State.")];
    const twin: DotNetTwin = {
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(): Promise<T> {
        return Promise.reject(errors.shift()!);
      },
    };
    attachForm(form, twin);
    recordSubmits(form);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      document.querySelector<HTMLButtonElement>('#send')!.click();
      document.querySelector<HTMLButtonElement>('#send')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(logged.mock.calls).toEqual([[expect.objectContaining({ message: 'boom' })]]);
    } finally {
      logged.mockRestore();
    }
  });

  // ADR 19 decision 5: the second submission supersedes the first, whose answer is ignored; the second's answer re-issues
  // the submission once.
  it('intercepts a second submit started during the pass', async () => {
    document.body.innerHTML = '<form id="form"><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'submit' }, { verdict: 'submit' }]);
    attachForm(form, twin);
    let nested = false;
    form.addEventListener('submit', () => {
      if (!nested && requests.length === 1) {
        nested = true;
        form.requestSubmit();
      }
    });
    const seen = recordSubmits(form);

    form.requestSubmit();
    await settled();
    await settled();

    expect(requests).toHaveLength(2);
    expect(seen.filter((s) => !s.defaultPrevented)).toHaveLength(1);
  });

  it('reads every control enrolled on the form into the report', async () => {
    document.body.innerHTML = '<form id="form" novalidate><input id="email" required /><button id="send" type="submit">Send</button></form><input id="portaled" />';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const email = document.querySelector<HTMLInputElement>('#email')!;
    const portaled = document.querySelector<HTMLInputElement>('#portaled')!;
    attachControl(email, { formId: 'form-token' });
    attachControl(portaled, { formId: 'form-token' });
    portaled.value = 'written by a script';
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'handled' }]);
    attachForm(form, twin);
    recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(requests[0]!.controls).toEqual([
      expect.objectContaining({ id: 'email', value: '', validity: expect.objectContaining({ valueMissing: true, valid: false }) }),
      expect.objectContaining({ id: 'portaled', value: 'written by a script' }),
    ]);
  });

  // FRM-API-05, FFI-FRM-04 (audit F2): a validation no submission started reads the controls through the form handle; a
  // control without an id reports a `sync` to its own twin before the read answers.
  it('reads every enrolled control through the form handle, and has a control without an id report a sync', () => {
    document.body.innerHTML = '<form id="form" novalidate><input id="email" required /><input name="hidden" required /></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const email = document.querySelector<HTMLInputElement>('#email')!;
    const hidden = document.querySelector<HTMLInputElement>('input[name=hidden]')!;
    const keyed = attachControl(email, { formId: 'form-token' });
    const unkeyed = attachControl(hidden, { formId: 'form-token', reportEvents: false });
    const handle = attachForm(form, createSubmitTwin([]).twin) as TwinHandle & { read(): string };

    const states = JSON.parse(handle.read()) as { controls: SubmitRequest['controls'] };

    expect(states.controls).toEqual([
      expect.objectContaining({ id: 'email', value: '', validity: expect.objectContaining({ valueMissing: true }) }),
      expect.objectContaining({ id: '', value: '', validity: expect.objectContaining({ valueMissing: true }) }),
    ]);
    expect(keyed.fake.reported('OnControlReport')).toHaveLength(0);
    expect(unkeyed.fake.reported<FormControlReport>('OnControlReport')).toEqual([
      expect.objectContaining({ type: 'sync', validity: expect.objectContaining({ valueMissing: true }) }),
    ]);
  });

  // Design point F6 (settled by the orchestrator 2026-10-23): the form is found through the token C# draws and never
  // renders, registered by the form's own attach; whichever of the form and the control attaches first.
  it('compares the form owner with the form registered under the token, whichever attaches first', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<form id="form"><input id="control" /></form>';
    const element = document.querySelector<HTMLInputElement>('#control')!;
    const { fake } = attachControl(element, { formId: 'late-token' });
    registerForm(document.querySelector<HTMLFormElement>('#form')!, 'late-token');

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([expect.objectContaining({ type: 'keydown', sameForm: true })]);
    expect(document.querySelector('#form')!.attributes).toHaveLength(1);
  });

  it('forgets the form when its handle is disposed', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<form id="form"><input id="control" /></form>';
    const form = registerForm(document.querySelector<HTMLFormElement>('#form')!, 'gone-token');
    const element = document.querySelector<HTMLInputElement>('#control')!;
    const { fake } = attachControl(element, { formId: 'gone-token' });
    const enter = () => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    // The token names the form while its handle lives, and nothing once it is disposed.
    enter();
    form.dispose();
    enter();

    expect(fake.reported<FormControlReport>('OnControlReport')).toEqual([
      expect.objectContaining({ type: 'keydown', sameForm: true }),
      expect.objectContaining({ type: 'keydown', sameForm: false }),
    ]);
  });

  it('reads a control enrolled before its form attached', async () => {
    document.body.innerHTML = '<form id="form" novalidate><input id="early" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    attachControl(document.querySelector<HTMLInputElement>('#early')!, { formId: 'early-token' });
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'handled' }]);
    attachForm(form, twin, 'early-token');
    recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(requests[0]!.controls.map((control) => control.id)).toEqual(['early']);
  });

  it('focuses the first invalid control by document order and selects an input\'s text', async () => {
    document.body.innerHTML = '<form id="form"><input id="first" value="one" /><input id="second" value="two" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const select = vi.spyOn(HTMLInputElement.prototype, 'select');
    const { twin, settled } = createSubmitTwin([{ verdict: 'blocked', focus: ['second', 'first'] }]);
    attachForm(form, twin);
    recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(document.activeElement).toBe(document.querySelector('#first'));
    expect(select).toHaveBeenCalledTimes(1);
    select.mockRestore();
  });

  it('keeps registration order for controls in disconnected trees', async () => {
    document.body.innerHTML = '<form id="form"><div id="host"></div><input id="light" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const shadow = document.querySelector('#host')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<input id="shadowed" />';
    attachControl(shadow.querySelector<HTMLInputElement>('#shadowed')!, { formId: 'form-token' });
    attachControl(document.querySelector<HTMLInputElement>('#light')!, { formId: 'form-token' });
    const { twin, settled } = createSubmitTwin([{ verdict: 'blocked', focus: ['shadowed', 'light'] }]);
    attachForm(form, twin);
    recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(shadow.activeElement).toBe(shadow.querySelector('#shadowed'));
  });

  it('calls select() only on an input', async () => {
    document.body.innerHTML = '<form id="form"><textarea id="notes">text</textarea><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const select = vi.spyOn(HTMLTextAreaElement.prototype, 'select');
    const { twin, settled } = createSubmitTwin([{ verdict: 'blocked', focus: ['notes'] }]);
    attachForm(form, twin);
    recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(document.activeElement).toBe(document.querySelector('#notes'));
    expect(select).not.toHaveBeenCalled();
    select.mockRestore();
  });

  it('does nothing more when C# answers that it handled the submission', async () => {
    document.body.innerHTML = '<form id="form"><input id="field" /><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin, settled } = createSubmitTwin([{ verdict: 'handled' }]);
    attachForm(form, twin);
    const seen = recordSubmits(form);

    document.querySelector<HTMLButtonElement>('#send')!.click();
    await settled();

    expect(seen).toEqual([{ defaultPrevented: true, submitter: 'send' }]);
    expect(document.activeElement).toBe(document.body);
  });

  it('focuses the first invalid control when an update asks for it after a passed submission', () => {
    document.body.innerHTML = '<form id="form"><input id="first" /><input id="second" /></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin } = createSubmitTwin([]);
    const handle = attachForm(form, twin);

    handle.update(JSON.stringify({ submit: { focusRevision: 0, focus: ['second'] } }));
    expect(document.activeElement).toBe(document.body);

    handle.update(JSON.stringify({ submit: { focusRevision: 1, focus: ['second'] } }));
    expect(document.activeElement).toBe(document.querySelector('#second'));
  });

  it('stops intercepting after dispose', async () => {
    document.body.innerHTML = '<form id="form"><button id="send" type="submit">Send</button></form>';
    const form = document.querySelector<HTMLFormElement>('#form')!;
    const { twin, requests, settled } = createSubmitTwin([{ verdict: 'handled' }]);
    const handle = attachForm(form, twin);
    const seen = recordSubmits(form);
    const send = document.querySelector<HTMLButtonElement>('#send')!;

    // Intercepted and reported while the handle lives; the browser's own submission once it is disposed.
    send.click();
    await settled();
    handle.dispose();
    send.click();

    expect(requests).toHaveLength(1);
    expect(seen).toEqual([
      { defaultPrevented: true, submitter: 'send' },
      { defaultPrevented: false, submitter: 'send' },
    ]);
  });
});

// Issue 550: an edit whose report the connection took, or the answer to its call, is sent again with its revision once C#
// answers a later question; C# takes each revision once. A report C# took is not sent again.
describe('an edit the connection took', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('port: is sent again, with its value and revision, once C# answers a later question', async () => {
    const element = input();
    const { fake } = attachControl(element, { controlled: true, value: '' });
    type(element, 'a');
    fake.line.set('down');
    type(element, 'ab');
    await vi.advanceTimersByTimeAsync(8_000);
    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(2_500);

    const inputs = fake.reported<{ type: string; value: string; revision: number }>('OnControlReport').filter((report) => report.type === 'input');
    expect(inputs.map(({ value, revision }) => [value, revision])).toEqual([
      ['a', 1],
      ['ab', 2],
      ['ab', 2],
    ]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.reported('OnControlReport')).toHaveLength(3);
  });

  // 2026-12-30: the connection was closed by the text itself, and again each time.
  it('port: is sent once when it is longer than a message to Blazor Server can be', async () => {
    const element = input();
    const { fake } = attachControl(element, { controlled: true, value: '' });
    fake.line.set('down');
    type(element, 'x'.repeat(40_000));
    await vi.advanceTimersByTimeAsync(1_000);
    fake.line.set('up');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.reported('OnControlReport')).toHaveLength(1);

    type(element, 'short');
    expect(fake.reported<{ value: string }>('OnControlReport').map(({ value }) => value.length)).toEqual([40_000, 5]);
  });

  it('port: is sent once when C# took it', async () => {
    const element = input();
    const { fake } = attachControl(element, { controlled: true, value: '' });
    type(element, 'a');
    await vi.advanceTimersByTimeAsync(60_000);

    expect([fake.reported('OnControlReport').length, fake.questions.length]).toEqual([1, 0]);
  });
});
