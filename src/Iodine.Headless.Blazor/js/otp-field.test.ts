// L3 (ADR 06 §1): the `otp-field` component module in jsdom against a fake twin, in its Server form and its
// `synchronous: true` (WebAssembly) form. Base UI's two module titles of OTP-STA-12 run verbatim; the rest are the port's
// titles for the paths ADR 04 Amendments 2026-11-18 and 2026-11-19 give the module (design points 1–7 (a), chosen by the
// user 2026-11-19): the keys, the same-character advance, the restore, paste, composition and the Android path, the
// `edit` handover and verdict, the optimistic advance of variant (ii) and the revision rule, focus and blur, the reset
// re-sync and the submit revision. The browser-only behaviour (real focus order, IME, clipboard) runs at L4.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDIT_POINT,
  KEY_POINT,
  attach,
  createAttach,
  type OtpFieldEditReport,
  type OtpFieldOptions,
} from './otp-field';
import { detectPlatform, type Platform } from './platform';
import type { TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';
import { errorsOfKeylessEvents } from './test-support/keyless-events';

const handles: TwinHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// The audit of 2026-12-01, F8: the platform is injected through `createAttach`, the `combobox` module's seam.
const android = detectPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile', platform: 'Linux armv8l', maxTouchPoints: 5 }, false);

const ids = (length: number) => Array.from({ length }, (_, i) => (i === 0 ? 'otp' : `otp-${i + 1}`));

function options(overrides: Partial<OtpFieldOptions> = {}): OtpFieldOptions {
  const length = overrides.length ?? 6;
  return {
    slots: ids(length),
    length,
    value: '',
    revision: 0,
    activeIndex: 0,
    submitRevision: 0,
    optimistic: true,
    slotPattern: '\\d{1}',
    ...overrides,
  };
}

/** Six slots, the length every title renders, typed so each index is a slot. */
type Slots = [HTMLInputElement, HTMLInputElement, HTMLInputElement, HTMLInputElement, HTMLInputElement, HTMLInputElement];

interface Field {
  root: HTMLDivElement;
  slots: Slots;
  hidden: HTMLInputElement;
  form: HTMLFormElement;
}

/** Renders what `OtpFieldRoot` renders: the group, its slots with their first values, the hidden input after it. */
function render(length: number, value: string): Field {
  const form = document.createElement('form');
  const root = document.createElement('div');
  root.setAttribute('role', 'group');
  const slots = ids(length).map((id, i) => {
    const slot = document.createElement('input');
    slot.id = id;
    slot.value = value[i] ?? '';
    root.append(slot);
    return slot;
  });
  const hidden = document.createElement('input');
  hidden.setAttribute('aria-hidden', 'true');
  hidden.value = value;
  form.append(root, hidden);
  document.body.append(form);
  return { root, slots: slots as Slots, hidden, form };
}

interface Attached extends Field {
  fake: FakeTwin;
  handle: TwinHandle;
  handovers: OtpFieldEditReport[];
  update(overrides: Partial<OtpFieldOptions>): void;
}

/**
 * Attaches the module. `onDecide` runs inside a synchronous `edit` decision, as C#'s chain does on WebAssembly when its
 * commit renders and the update reaches the module before the handler returns.
 */
function mount(
  overrides: Partial<OtpFieldOptions> = {},
  twin: { synchronous?: boolean; verdict?: 'run' | 'stop'; onDecide?: (point: string, attached: Attached) => void; platform?: Platform } = {},
): Attached {
  const opts = options(overrides);
  const field = render(opts.length, opts.value);
  const fake = createFakeTwin({ synchronous: twin.synchronous ?? false, verdict: twin.verdict ?? 'run' });
  const handovers: OtpFieldEditReport[] = [];
  const invoke = fake.twin.invokeMethod.bind(fake.twin);
  let current = opts;
  const attached = {} as Attached;
  fake.twin.invokeMethod = <T,>(method: string, ...args: unknown[]): T => {
    if (method === 'OnEditHandover' && twin.synchronous) {
      handovers.push(JSON.parse(args[0] as string) as OtpFieldEditReport);
      return undefined as T;
    }
    const result = invoke<T>(method, ...args);
    if (method === 'Decide') {
      twin.onDecide?.(args[0] as string, attached);
    }
    return result;
  };
  const handle = (twin.platform ? createAttach(twin.platform) : attach)(field.root, JSON.stringify(opts), fake.twin);
  handles.push(handle);
  Object.assign(attached, field, {
    fake,
    handle,
    handovers,
    update(next: Partial<OtpFieldOptions>) {
      current = { ...current, ...next };
      handle.update(JSON.stringify(current));
    },
  });
  return attached;
}

function key(target: HTMLElement, keyName: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function type(slot: HTMLInputElement, text: string): Event {
  slot.value = text;
  const event = new Event('input', { bubbles: true });
  slot.dispatchEvent(event);
  return event;
}

function paste(slot: HTMLInputElement, getData: () => string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData } });
  slot.dispatchEvent(event);
  return event;
}

const edits = (fake: FakeTwin) => fake.reported<OtpFieldEditReport>('OnEdit');

describe('otp-field: keyboard navigation (OTP-STA-12, OTP-KEY-02..08)', () => {
  it('moves focus to the empty end slot with End', () => {
    const { slots } = mount({ value: '12' });
    slots[0].focus();
    key(slots[0], 'End');
    expect(document.activeElement).toBe(slots[2]);
  });

  it('keeps focus on the final slot with ArrowDown when the value is complete', () => {
    const { slots } = mount({ value: '123456' });
    slots[2].focus();
    key(slots[2], 'ArrowDown');
    expect(document.activeElement).toBe(slots[5]);
  });

  it('port: the arrows move one slot, Ctrl+ArrowRight goes to the end target and Home to the first slot, each stopped', () => {
    const { slots } = mount({ value: '1234' });
    slots[1].focus();
    const right = key(slots[1], 'ArrowRight');
    expect(document.activeElement).toBe(slots[2]);
    expect(right.defaultPrevented).toBe(true);
    key(slots[2], 'ArrowLeft');
    expect(document.activeElement).toBe(slots[1]);
    key(slots[1], 'ArrowRight', { ctrlKey: true });
    expect(document.activeElement).toBe(slots[4]);
    key(slots[4], 'Home');
    expect(document.activeElement).toBe(slots[0]);
  });

  it('port: under rtl ArrowLeft moves to the next slot and ArrowRight to the previous one (OTP-I18N-01)', () => {
    const { slots } = mount({ value: '1234', rtl: true });
    slots[1].focus();
    key(slots[1], 'ArrowLeft');
    expect(document.activeElement).toBe(slots[2]);
    key(slots[2], 'ArrowRight');
    expect(document.activeElement).toBe(slots[1]);
  });

  it('port: a fully selected slot retyped with its own character moves focus on, Ctrl held or not (OTP-KEY-09, §16 item 5)', () => {
    const { slots, fake } = mount({ value: 'aab', slotPattern: '[a-zA-Z]{1}' });
    slots[0].focus();
    const event = key(slots[0], 'a', { ctrlKey: true });
    expect(document.activeElement).toBe(slots[1]);
    expect(event.defaultPrevented).toBe(true);
    expect(edits(fake)).toEqual([]);
  });

  it('port: on WebAssembly a navigation key asks `key` when C# lists it, and a stop verdict leaves focus in place', () => {
    const { slots, fake } = mount({ value: '1234', points: [KEY_POINT] }, { synchronous: true, verdict: 'stop' });
    slots[1].focus();
    const event = key(slots[1], 'ArrowRight');
    expect(fake.decisions.map((d) => d.point)).toEqual([KEY_POINT]);
    expect(document.activeElement).toBe(slots[1]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('port: a disabled field ignores keys and presses', () => {
    const { slots } = mount({ value: '1234', disabled: true });
    slots[1].focus();
    const event = key(slots[1], 'ArrowRight');
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    slots[3].dispatchEvent(press);
    expect(document.activeElement).toBe(slots[1]);
    expect([event.defaultPrevented, press.defaultPrevented]).toEqual([false, false]);
  });
});

describe('otp-field: editing keys (OTP-KEY-10..12, OTP-KEY-14..16)', () => {
  it("port: the browser's autofill, whose keydown has no key, throws nothing", () => {
    const { slots, fake } = mount({ value: '12' });
    slots[0].select();

    expect([errorsOfKeylessEvents(slots[0]), fake.reports]).toEqual([[], []]);
  });

  it('port: Backspace, Delete and Ctrl+Backspace each report one edit of their kind and are stopped', () => {
    const { slots, fake } = mount({ value: '123' });
    slots[2].focus();
    const backspace = key(slots[2], 'Backspace');
    const del = key(slots[2], 'Delete');
    const clear = key(slots[2], 'Backspace', { ctrlKey: true });
    expect(edits(fake).map((e) => [e.index, e.kind, e.raw, e.revision])).toEqual([
      [2, 'backspace', '', 1],
      [2, 'delete', '', 2],
      [2, 'clear', '', 3],
    ]);
    expect([backspace, del, clear].map((e) => e.defaultPrevented)).toEqual([true, true, true]);
  });

  // The Tabs, ScrollArea and OtpField audit of 2026-12-01, F1 (decision 6 (a), variant (ii)): Backspace is the module's act
  // on a built-in field, as typing is, so a second press inside the round trip acts on what the first one left.
  it('port: on Server a Backspace on a built-in field deletes the character at once and moves focus, so two presses delete two (OTP-KEY-10)', () => {
    const { slots, fake } = mount({ value: '123' });
    slots[3].focus();
    const first = key(slots[3], 'Backspace');
    expect(slots.map((slot) => slot.value).join('|')).toBe('1|2||||');
    expect(document.activeElement).toBe(slots[2]);
    key(slots[2], 'Backspace');
    expect(slots.map((slot) => slot.value).join('|')).toBe('1|||||');
    expect(document.activeElement).toBe(slots[1]);
    expect(first.defaultPrevented).toBe(true);
    expect(edits(fake).map((e) => [e.index, e.kind, e.advanced, e.revision])).toEqual([
      [3, 'backspace', true, 1],
      [2, 'backspace', true, 2],
    ]);
  });

  // Coverage (ADR 11 Amendments 2026-11-19): pins what the module's local Backspace must not change, that a press with nothing to delete reports unadvanced and moves no focus.
  it('port: a Backspace that removes nothing is reported unadvanced and moves nothing (OTP-KEY-10)', { tags: ['coverage'] }, () => {
    const { slots, fake } = mount({ value: '' });
    slots[0].focus();
    key(slots[0], 'Backspace');
    expect(document.activeElement).toBe(slots[0]);
    expect(edits(fake).map((e) => [e.index, e.kind, e.advanced])).toEqual([[0, 'backspace', false]]);
  });

  // Coverage (ADR 11 Amendments 2026-11-19): pins that the module's local Backspace act stays off a field without the optimistic advance.
  it('port: a field without the optimistic advance reports Backspace unadvanced and changes nothing before the update', { tags: ['coverage'] }, () => {
    const { slots, fake } = mount({ value: '123', optimistic: false });
    slots[3].focus();
    key(slots[3], 'Backspace');
    expect(slots.map((slot) => slot.value).join('')).toBe('123');
    expect(document.activeElement).toBe(slots[3]);
    expect(edits(fake).map((e) => [e.index, e.kind, e.advanced])).toEqual([[3, 'backspace', false]]);
  });

  it('port: a read-only field moves focus with the arrows and reports no editing key', () => {
    const { slots, fake } = mount({ value: '123', readOnly: true });
    slots[1].focus();
    key(slots[1], 'Backspace');
    key(slots[1], 'ArrowRight');
    expect(document.activeElement).toBe(slots[2]);
    expect(edits(fake)).toEqual([]);
  });
});

describe('otp-field: typing and the revision rule (variant (ii), decision 6 (a); design points 3 and 4 (a))', () => {
  it('port: on Server a digit the slot pattern accepts is written, focus advances and the edit is reported advanced', () => {
    const { slots, fake } = mount({ value: '' });
    slots[0].focus();
    type(slots[0], '7');
    expect(document.activeElement).toBe(slots[1]);
    expect(slots[0].value).toBe('7');
    expect(edits(fake).map((e) => [e.index, e.kind, e.raw, e.advanced, e.revision])).toEqual([[0, 'input', '7', true, 1]]);
  });

  it('port: a character the slot pattern rejects is reported unadvanced and the update restores the empty slot (OTP-KEY-17)', () => {
    const attached = mount({ value: '' });
    const { slots, fake } = attached;
    slots[0].focus();
    type(slots[0], 'x');
    expect(document.activeElement).toBe(slots[0]);
    expect(edits(fake).map((e) => [e.raw, e.advanced])).toEqual([['x', false]]);
    attached.update({ value: '', revision: 1 });
    expect(slots[0].value).toBe('');
  });

  it('port: a focused slot the update restores stays selected (OTP-KEY-17, "keeps the filled slot selected when typing an invalid character")', () => {
    const attached = mount({ value: '1' });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], 'a');
    attached.update({ value: '1', revision: 1 });
    expect([slots[0].value, slots[0].selectionStart, slots[0].selectionEnd]).toEqual(['1', 0, 1]);
    expect(document.activeElement).toBe(slots[0]);
  });

  it('port: a field without the optimistic advance keeps focus until the update, whose focus request runs once per revision (OTP-FOC-10)', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '4');
    expect(document.activeElement).toBe(slots[0]);
    attached.update({ value: '4', revision: 1, focus: { index: 1, revision: 1 } });
    expect(document.activeElement).toBe(slots[1]);
    slots[0].focus();
    attached.update({ value: '4', revision: 1, focus: { index: 1, revision: 1 }, activeIndex: 1 });
    expect(document.activeElement).toBe(slots[0]);
  });

  it('port: an update older than the last act is ignored, so two quick digits do not snap back', () => {
    const attached = mount({ value: '' });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '1');
    type(slots[1], '2');
    attached.update({ value: '1', revision: 1 });
    expect([slots[0].value, slots[1].value]).toEqual(['1', '2']);
    expect(document.activeElement).toBe(slots[2]);
    attached.update({ value: '12', revision: 2 });
    expect([slots[0].value, slots[1].value]).toEqual(['1', '2']);
  });

  // Audit F1: an edit that changed nothing on the page (a stopped key or a prevented paste) does not hold back the answer to
  // an earlier one, so on a field without the optimistic advance the answers keep arriving while the presses continue.
  it('port: a key that made no act on the page does not hold back the update of an earlier edit', () => {
    const attached = mount({ value: '123456', optimistic: false });
    const { slots } = attached;
    slots[5].focus();
    key(slots[5], 'Backspace');
    key(slots[5], 'Backspace');
    attached.update({ value: '12345', revision: 1 });
    expect(slots.map((slot) => slot.value).join('')).toBe('12345');
  });

  // 2026-12-30: Blazor Server closed the connection at a longer message, and again each time the module sent it again.
  it('port: on Server C# hears of the first 4,000 characters of a pasted text (OTP-KEY-18)', () => {
    const { slots, fake } = mount({ value: '' });
    slots[0].focus();
    paste(slots[0], () => '12'.repeat(20_000));
    expect(edits(fake).map(({ kind, raw }) => [kind, raw])).toEqual([['paste', '12'.repeat(2_000)]]);
  });

  // Audit F3: a focus request answers one edit; a later edit the module reported makes it stale (C# answers that one).
  // Since 2026-12-16 that later edit follows the paste, so it goes to the slot the paste moves focus to.
  it('port: a focus request for an edit older than the last reported one is not performed (a paste, then a typed digit)', () => {
    const attached = mount({ value: '' });
    const { slots, fake } = attached;
    slots[0].focus();
    paste(slots[0], () => '123');
    type(slots[0], '9');
    expect(document.activeElement).toBe(slots[0]);
    expect(edits(fake).map((e) => [e.raw, e.advanced, e.follows])).toEqual([['123', false, undefined], ['9', false, true]]);
    attached.update({ value: '123', revision: 1, focus: { index: 3, revision: 1 } });
    expect(document.activeElement).toBe(slots[0]);
    attached.update({ value: '1239', revision: 2, focus: { index: 4, revision: 2 } });
    expect(slots.map((slot) => slot.value).join('')).toBe('1239');
    expect(document.activeElement).toBe(slots[4]);
  });

  // Coverage (ADR 11 Amendments 2026-11-19): pairs the red stale-request title: a request that answers the last reported edit must still be performed.
  it('port: a focus request for the last reported edit is performed', { tags: ['coverage'] }, () => {
    const attached = mount({ value: '' });
    const { slots } = attached;
    slots[0].focus();
    paste(slots[0], () => '123');
    attached.update({ value: '123', revision: 1, focus: { index: 3, revision: 1 } });
    expect(document.activeElement).toBe(slots[3]);
  });

  // Audit F7: Base UI focuses and selects the last slot after the commit (focusInput), so the next key replaces its text.
  it('port: a character typed into the last slot of a field without the optimistic advance stays selected after the report (OTP-KEY-15)', () => {
    const { slots, fake } = mount({ value: '12345', optimistic: false });
    slots[5].focus();
    type(slots[5], '6');
    expect([slots[5].selectionStart, slots[5].selectionEnd]).toEqual([0, 1]);
    expect(edits(fake).map((e) => [e.index, e.raw, e.advanced])).toEqual([[5, '6', false]]);
  });

  it('port: a rollback is applied even when older, returning focus to the cancelled slot (design point 4 (a))', () => {
    const attached = mount({ value: '' });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '1');
    type(slots[1], '2');
    attached.update({ value: '1', revision: 1, rollback: true, focus: { index: 0, revision: 1 } });
    expect(document.activeElement).toBe(slots[0]);
    expect([slots[0].value, slots[1].value]).toEqual(['1', '']);
  });

  it('port: on WebAssembly an edit is handed over before `edit` is asked, not reported, and the update inside the decision writes the slots', () => {
    const { slots, fake, handovers } = mount(
      { value: '' },
      {
        synchronous: true,
        onDecide: (point, attached) => {
          if (point === EDIT_POINT) {
            attached.update({ value: '12', revision: 1, focus: { index: 2, revision: 1 } });
          }
        },
      },
    );
    slots[0].focus();
    type(slots[0], '12');
    expect(handovers.map((e) => [e.index, e.kind, e.raw, e.advanced, e.revision])).toEqual([[0, 'input', '12', false, 1]]);
    expect(fake.decisions.map((d) => d.point)).toEqual([EDIT_POINT]);
    expect(edits(fake)).toEqual([]);
    expect([slots[0].value, slots[1].value]).toEqual(['1', '2']);
    expect(document.activeElement).toBe(slots[2]);
  });

  it('port: on WebAssembly a vetoed edit restores the slot and moves nothing (OTP-KEY-13)', () => {
    const { slots, fake } = mount({ value: '5' }, { synchronous: true, verdict: 'stop' });
    slots[0].focus();
    type(slots[0], '9');
    expect(slots[0].value).toBe('5');
    expect(document.activeElement).toBe(slots[0]);
    expect(edits(fake)).toEqual([]);
  });

  it('port: on WebAssembly a vetoed edit does not hold back the next update', () => {
    const attached = mount({ value: '5' }, { synchronous: true, verdict: 'stop' });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '9');
    attached.update({ value: '7', revision: 0 });
    expect(slots[0].value).toBe('7');
  });

  it('port: on WebAssembly a vetoed edit leaves nothing open, so the next navigation key moves focus at once', { tags: ['coverage'] }, () => {
    const { slots } = mount({ value: '12' }, { synchronous: true, verdict: 'stop' });
    slots[1].focus();
    type(slots[1], '9');
    key(slots[1], 'ArrowLeft');
    expect(document.activeElement).toBe(slots[0]);
  });

  it('port: on WebAssembly a vetoed Backspace is not prevented', () => {
    const { slots } = mount({ value: '5' }, { synchronous: true, verdict: 'stop' });
    slots[0].focus();
    expect(key(slots[0], 'Backspace').defaultPrevented).toBe(false);
  });
});

// The release-readiness work, 2026-12-16 (scenario findings 5 and 7): on Server an edit the module leaves to C# moves focus a
// round trip late, so what the person does meanwhile belongs to a slot only C# can name.
describe('otp-field: the keys inside the round trip of an edit left to C# (OTP-FOC-10)', () => {
  const shape = (fake: FakeTwin) => edits(fake).map((e) => [e.kind, e.raw, e.follows === true, e.moves?.join(' ') ?? '']);

  it('port: each edit before the answer follows the one before it, and the slot stays selected so its text is the new key alone', () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    for (const digit of '12') {
      type(slots[0], digit);
      expect([slots[0].selectionStart, slots[0].selectionEnd]).toEqual([0, 1]);
    }
    key(slots[0], 'Backspace');
    type(slots[0], '9');
    expect(shape(fake)).toEqual([
      ['input', '1', false, ''],
      ['input', '2', true, ''],
      ['backspace', '', true, ''],
      ['input', '9', true, ''],
    ]);
  });

  it('port: an edit after the answer names its own slot again', { tags: ['coverage'] }, () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots, fake } = attached;
    slots[0].focus();
    type(slots[0], '1');
    attached.update({ value: '1', revision: 1, focus: { index: 1, revision: 1 } });
    type(slots[1], '2');
    expect(edits(fake).map((e) => [e.index, e.follows])).toEqual([[0, undefined], [1, undefined]]);
  });

  it('port: an edit on a slot chosen before the answer says that one was open', () => {
    const { slots, fake } = mount({ value: '1234', optimistic: false });
    slots[0].focus();
    type(slots[0], '5');
    slots[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    type(slots[1], '2');
    expect(edits(fake).map((e) => [e.index, e.open, e.follows])).toEqual([[0, undefined, undefined], [1, true, undefined]]);
  });

  it("port: the slot's own character is reported as text while an edit is open, since the slot it goes to is not known", () => {
    const { slots, fake } = mount({ value: '12', optimistic: false });
    slots[0].focus();
    type(slots[0], '3');
    slots[0].select();
    const again = key(slots[0], '1');
    expect(again.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(slots[0]);
    expect(shape(fake)).toEqual([['input', '3', false, '']]);
  });

  it('port: a navigation key before the answer goes with the next edit', () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    type(slots[0], '1');
    type(slots[0], '2');
    const left = key(slots[0], 'ArrowLeft');
    expect(left.defaultPrevented).toBe(true);
    key(slots[0], 'Home');
    key(slots[0], 'ArrowRight');
    type(slots[0], '9');
    expect(shape(fake).at(-1)).toEqual(['input', '9', true, 'previous first next']);
  });

  it('port: a navigation key before the answer moves focus from the slot the answer focuses', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '1');
    type(slots[0], '2');
    key(slots[0], 'ArrowLeft');
    attached.update({ value: '1', revision: 1, focus: { index: 1, revision: 1 } });
    expect(document.activeElement).toBe(slots[0]);
    attached.update({ value: '12', revision: 2, focus: { index: 2, revision: 2 } });
    expect(document.activeElement).toBe(slots[1]);
  });

  it('port: a pressed slot is the slot of the next edit, and the answer leaves focus there', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots, fake } = attached;
    slots[0].focus();
    type(slots[0], '1');
    type(slots[0], '2');
    slots[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(slots[1]);
    attached.update({ value: '12', revision: 2, focus: { index: 2, revision: 2 } });
    expect(document.activeElement).toBe(slots[1]);
    type(slots[1], '9');
    expect(edits(fake).at(-1)).toMatchObject({ index: 1, raw: '9' });
    expect(edits(fake).at(-1)!.follows).toBeUndefined();
  });

  it('port: the answer sends focus back from a slot chosen past the value it brings', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '1');
    slots[3].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(slots[3]);
    attached.update({ value: '1', revision: 1, focus: { index: 1, revision: 1 } });
    expect(document.activeElement).toBe(slots[1]);
  });

  it('port: the navigation keys before the answer stop at the slot after its value', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots } = attached;
    slots[0].focus();
    type(slots[0], '1');
    key(slots[0], 'ArrowRight');
    key(slots[0], 'ArrowRight');
    key(slots[0], 'ArrowLeft');
    attached.update({ value: '1', revision: 1, focus: { index: 1, revision: 1 } });
    expect(document.activeElement).toBe(slots[0]);
  });

  it('port: a Backspace before the answer is left to C#, which has the value, on a field with the optimistic advance too', () => {
    const { slots, fake } = mount({ value: '12' });
    slots[0].focus();
    paste(slots[0], () => '789');
    key(slots[0], 'Backspace');
    expect(edits(fake).map((e) => [e.kind, e.advanced, e.follows])).toEqual([['paste', false, undefined], ['backspace', false, true]]);
    expect(document.activeElement).toBe(slots[0]);
  });

  it("port: the answer does not take focus back from a person who left the field", () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots, form } = attached;
    const next = document.createElement('input');
    form.append(next);
    slots[0].focus();
    type(slots[0], '1');
    next.focus();
    attached.update({ value: '1', revision: 1, focus: { index: 1, revision: 1 } });
    expect(document.activeElement).toBe(next);
  });

  it('port: a Backspace that finds nothing on a field with the optimistic advance leaves the next digit optimistic', { tags: ['coverage'] }, () => {
    const { slots, fake } = mount({ value: '' });
    slots[0].focus();
    key(slots[0], 'Backspace');
    type(slots[0], '1');
    expect(document.activeElement).toBe(slots[1]);
    expect(edits(fake).at(-1)).toMatchObject({ index: 0, raw: '1', advanced: true });
  });
});

describe('otp-field: what the person typed before the module attached (OTP-DOM-08)', () => {
  /** Attaches to slots whose text differs from the value C# rendered. */
  function attachOver(texts: Record<number, string>, overrides: Partial<OtpFieldOptions> = {}, focused = -1, twin: { synchronous?: boolean } = {}) {
    const opts = options(overrides);
    const field = render(opts.length, opts.value);
    for (const [index, text] of Object.entries(texts)) {
      field.slots[Number(index) as 0].value = text;
    }
    if (focused >= 0) {
      field.slots[focused as 0].focus();
    }
    const fake = createFakeTwin({ synchronous: twin.synchronous ?? false });
    const handle = attach(field.root, JSON.stringify(opts), fake.twin);
    handles.push(handle);
    return { ...field, fake, update: (next: Partial<OtpFieldOptions>) => handle.update(JSON.stringify({ ...opts, ...next })) };
  }

  it.each([false, true])('port: the text stays, is reported as the edit of its slot, and the answer distributes it (synchronous: %s)', (synchronous) => {
    const { slots, fake, update } = attachOver({ 0: '1234' }, {}, 0, { synchronous });
    expect(slots[0].value).toBe('1234');
    expect(fake.reported('OnFocus')).toMatchObject([{ index: 0 }]);
    expect(edits(fake)).toMatchObject([{ index: 0, kind: 'input', raw: '1234', advanced: false, revision: 1 }]);
    // C#'s update for the render before the report.
    update({ revision: 0 });
    expect(slots[0].value).toBe('1234');
    update({ value: '1234', revision: 1, focus: { index: 4, revision: 1 } });
    expect(slots.map((slot) => slot.value).join('')).toBe('1234');
    expect(document.activeElement).toBe(slots[4]);
  });

  it('port: a key typed after the attach and before the answer follows that edit', () => {
    const { slots, fake } = attachOver({ 0: '12' }, {}, 0);
    expect([slots[0].selectionStart, slots[0].selectionEnd]).toEqual([0, 2]);
    type(slots[0], '3');
    expect(edits(fake).map((e) => [e.raw, e.follows])).toEqual([['12', undefined], ['3', true]]);
  });

  it("port: a digit typed beside a slot's character replaces it, as the selection of a focused slot does", () => {
    const { fake } = attachOver({ 0: '19', 2: '73' }, { value: '123' });
    expect(edits(fake).map((e) => [e.index, e.raw])).toEqual([[0, '9'], [2, '7']]);
  });

  it('port: a person who already left the field is reported as gone, and keeps the focus where it is', () => {
    const next = document.createElement('input');
    document.body.append(next);
    next.focus();
    const { fake, update } = attachOver({ 0: '1234' });
    expect(fake.reported('OnFocus')).toEqual([]);
    expect(fake.reported('OnBlur')).toMatchObject([{ outside: true }]);
    update({ value: '1234', revision: 1, focus: { index: 4, revision: 1 } });
    expect(document.activeElement).toBe(next);
  });

  it('port: a focused slot without text is reported and selected, and one past the value sends focus to the end target', () => {
    const { slots, fake } = attachOver({}, { value: '12' }, 4);
    expect(document.activeElement).toBe(slots[2]);
    expect(fake.reported('OnFocus')).toMatchObject([{ index: 4 }, { index: 2 }]);
    expect(edits(fake)).toEqual([]);
  });

  it('port: a read-only field gets its value back', { tags: ['coverage'] }, () => {
    const { slots, fake } = attachOver({ 0: '9' }, { value: '12', readOnly: true });
    expect(slots[0].value).toBe('1');
    expect(edits(fake)).toEqual([]);
  });
});

describe('otp-field: paste and composition (OTP-KEY-18..23, OTP-EDGE-05)', () => {
  it('port: a paste reports the clipboard text as one edit and prevents the native paste', () => {
    const { slots, fake } = mount({ value: '' });
    slots[0].focus();
    const event = paste(slots[0], () => '12 34');
    expect(event.defaultPrevented).toBe(true);
    expect(edits(fake).map((e) => [e.index, e.kind, e.raw, e.advanced])).toEqual([[0, 'paste', '12 34', false]]);
  });

  it('port: an unreadable paste is abandoned and reported only while the development checks are on', () => {
    const { slots, fake } = mount({ value: '', developmentChecks: true });
    slots[0].focus();
    const event = paste(slots[0], () => {
      throw new Error('denied');
    });
    expect(event.defaultPrevented).toBe(false);
    expect(fake.reported('OnPasteUnreadable')).toEqual([{ index: 0 }]);
    expect(edits(fake)).toEqual([]);
  });

  it('port: text typed during a composition is buffered and committed once on compositionend', () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(slots[0], 'd');
    type(slots[0], 'dd');
    const backspace = key(slots[0], 'Backspace');
    expect(edits(fake)).toEqual([]);
    expect(backspace.defaultPrevented).toBe(false);
    slots[0].value = '3';
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(edits(fake).map((e) => [e.kind, e.raw])).toEqual([['input', '3']]);
  });

  it("port: Firefox's input event after compositionend commits nothing more", () => {
    const { slots, fake } = mount({ value: '123', optimistic: false });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    slots[0].value = '';
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    slots[0].dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    expect(edits(fake).map((e) => [e.kind, e.raw])).toEqual([['input', '']]);
    type(slots[0], '9');
    expect(edits(fake).map((e) => [e.kind, e.raw])).toEqual([['input', ''], ['input', '9']]);
  });

  it('port: a text committed in one step, with no input during the composition, is committed once', () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    slots[0].value = '4';
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    slots[0].dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    expect(edits(fake).map((e) => [e.kind, e.raw])).toEqual([['input', '4']]);
  });

  it("port: Firefox's input event after a composition that ended on a disabled slot commits nothing", () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    slots[0].value = '4';
    slots[0].disabled = true;
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    slots[0].dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }));
    expect(edits(fake)).toEqual([]);
  });

  it('port: on WebAssembly the update a committed composition gets inside the decision rewrites the composed slot', () => {
    const { slots } = mount(
      { value: '', optimistic: false, slotPattern: '[a-zA-Z0-9]{1}' },
      {
        synchronous: true,
        onDecide: (point, attached) => {
          if (point === EDIT_POINT) {
            attached.update({ value: 'ddd', revision: 1, focus: { index: 3, revision: 1 } });
          }
        },
      },
    );
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(slots[0], 'ddd');
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(slots.map((s) => s.value).join('')).toBe('ddd');
    expect(document.activeElement).toBe(slots[3]);
  });

  it('port: a composition that ends after the field became read-only commits nothing and restores the slot', () => {
    const attached = mount({ value: '', optimistic: false });
    const { slots, fake } = attached;
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(slots[0], 'abc');
    attached.update({ readOnly: true });
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(edits(fake)).toEqual([]);
    expect(slots[0].value).toBe('');
  });

  it('port: a composition that ends after C# rendered the slot disabled commits nothing, before the update arrives', () => {
    const { slots, fake } = mount({ value: '', optimistic: false });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(slots[0], 'abc');
    slots[0].disabled = true;
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(edits(fake)).toEqual([]);
    expect(slots[0].value).toBe('');
  });

  it('port: on Android every input during a composition is committed (OTP-KEY-22, OTP-KEY-23)', () => {
    const { slots, fake } = mount({ value: '', optimistic: false }, { platform: android });
    slots[0].focus();
    slots[0].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(slots[0], '1');
    slots[0].dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(edits(fake).map((e) => e.raw)).toEqual(['1']);
  });
});

describe('otp-field: pointer and focus (OTP-PTR-01, OTP-FOC-01..07)', () => {
  it('port: a mousedown is prevented and focuses its slot, and a slot past the value focuses the end target (OTP-FOC-03)', () => {
    const { slots } = mount({ value: '12' });
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    slots[1].dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(slots[1]);
    slots[5].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(slots[2]);
  });

  it('port: a focused slot is selected and becomes the only tab stop', () => {
    const { slots } = mount({ value: '1234' });
    slots[2].focus();
    expect([slots[2].selectionStart, slots[2].selectionEnd]).toEqual([0, 1]);
    expect(slots.map((s) => s.tabIndex)).toEqual([-1, -1, 0, -1, -1, -1]);
  });

  it('port: every slot focus is reported, so the focus owner follows it, and blur once when focus leaves the root', () => {
    const { slots, fake } = mount({ value: '1234' });
    const outside = document.createElement('button');
    document.body.append(outside);
    slots[0].focus();
    slots[1].focus();
    slots[2].focus();
    outside.focus();
    expect(fake.reports.map((r) => r.method)).toEqual(['OnFocus', 'OnFocus', 'OnFocus', 'OnBlur']);
    expect(fake.reported<{ index: number }>('OnFocus').map((r) => r.index)).toEqual([0, 1, 2]);
    expect(fake.reported<{ index: number; outside: boolean }>('OnBlur').map((r) => [r.index, r.outside])).toEqual([[2, true]]);
    expect(slots.map((s) => s.tabIndex)).toEqual([-1, -1, -1, -1, 0, -1]);
  });
});

describe('otp-field: form (OTP-FRM-14, OTP-EVT-13)', () => {
  it('port: a form reset writes the slots and the hidden input back from the value (§16 item 9)', async () => {
    const { slots, hidden, form } = mount({ value: '123' });
    form.reset();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(slots.slice(0, 3).map((s) => s.value)).toEqual(['1', '2', '3']);
    expect(hidden.value).toBe('123');
  });

  it('port: each increase of the submit revision submits the owning form once, and attach submits nothing', () => {
    const attached = mount({ value: '123456', submitRevision: 1 });
    const submit = vi.spyOn(attached.form, 'requestSubmit').mockImplementation(() => {});
    attached.update({ submitRevision: 1, revision: 0 });
    expect(submit).not.toHaveBeenCalled();
    attached.update({ submitRevision: 2 });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('port: the `form` id names the submitted form when it is a form', () => {
    const attached = mount({ value: '123456', form: 'other' });
    const other = document.createElement('form');
    other.id = 'other';
    document.body.append(other);
    const own = vi.spyOn(attached.form, 'requestSubmit').mockImplementation(() => {});
    const named = vi.spyOn(other, 'requestSubmit').mockImplementation(() => {});
    attached.update({ submitRevision: 1 });
    expect([own.mock.calls.length, named.mock.calls.length]).toEqual([0, 1]);
  });

  // The release-readiness work of 2026-12-16 (the review of its typing fixes, T8): the hidden input, which posts the code,
  // takes it with C#'s answer.
  describe('a submit before C# answered', () => {
    function submittable(overrides: Partial<OtpFieldOptions> = {}) {
      const attached = mount(overrides);
      const button = document.createElement('button');
      button.type = 'submit';
      button.id = 'go';
      attached.form.append(button);
      // A required field's slots are checked too, each for its own character (OTPFieldRoot.tsx:342-345).
      attached.hidden.pattern = '\\d{6}';
      for (const input of [attached.hidden, ...attached.slots]) {
        input.required = true;
      }
      const submits: (string | undefined)[] = [];
      attached.form.addEventListener('submit', (event) => {
        event.preventDefault();
        submits.push(`${attached.hidden.value} ${(event as SubmitEvent).submitter?.id ?? 'alone'}`);
      });
      /** C#'s answer: the hidden input first, then the edit's. */
      const answer = (value: string, revision: number, next: Partial<OtpFieldOptions> = {}) => {
        attached.hidden.value = value;
        attached.update({ value, revision, ...next });
      };
      return { ...attached, button, submits, answer };
    }

    it('port: waits for the answer to the last digit, then submits again with the submitter', async () => {
      const { slots, form, button, submits, answer } = submittable({ value: '1234' });
      slots[4].focus();
      type(slots[4], '5');
      type(slots[5], '6');
      button.click();
      expect(submits).toEqual([]);
      answer('12345', 1);
      expect(submits).toEqual([]);
      answer('123456', 2);
      expect(submits).toEqual(['123456 go']);

      // The browser's own check of the form is back.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(form.noValidate).toBe(false);
      answer('123', 2);
      button.click();
      expect(submits).toHaveLength(1);
    });

    it('port: the submit issued again is checked by the browser, so an incomplete code is not sent', { tags: ['coverage'] }, () => {
      const { slots, button, submits, answer } = submittable({ value: '1234' });
      slots[4].focus();
      type(slots[4], '5');
      button.click();
      answer('12345', 1);
      expect(submits).toEqual([]);
    });

    it('port: AutoSubmit submits the code it was asked for, whatever was typed since', () => {
      const { slots, hidden, submits, update } = submittable({ value: '12345' });
      slots[5].focus();
      type(slots[5], '6');
      type(slots[5], '7');
      // The `form` module's write of the value the later digit made.
      hidden.value = '123457';
      update({ value: '123456', revision: 1, submitRevision: 1, submitValue: '123456' });
      expect(submits).toEqual(['123456 alone']);
      expect(hidden.value).toBe('123457');
    });

    // The second round of the review (R2-2): by then the hidden input can hold what a later key, or the app at the completion,
    // made of the code. Base UI submits inside the last digit's event.
    it.each([
      ['a later key has cut it', '12345', 2],
      ['a later key has changed it', '123457', 2],
      ['the app has cleared the field', '', 1],
    ])('port: AutoSubmit posts the code that completed when %s', (_, value, revision) => {
      const { slots, hidden, submits, answer } = submittable({ value: '12345' });
      slots[5].focus();
      type(slots[5], '6');

      answer(value, revision, { submitRevision: 1, submitValue: '123456' });

      expect(submits).toEqual(['123456 alone']);
      expect(hidden.value).toBe(value);
      expect(slots.map((slot) => slot.value).join('')).toBe(value);
    });

    it('port: AutoSubmit leaves the selection of the slot the person is in', () => {
      const { slots, submits, answer } = submittable({ value: '12345' });
      slots[5].focus();
      type(slots[5], '6');
      answer('12345', 2);
      slots[4].focus();
      slots[4].setSelectionRange(1, 1);

      answer('1234', 2, { submitRevision: 1, submitValue: '123456' });

      expect(submits).toEqual(['123456 alone']);
      expect([document.activeElement, slots[4].value]).toEqual([slots[4], '']);
    });

    // A connection that drops takes the report, or its answer, with it (the second round, R2-3).
    it('port: an edit behind one the connection lost goes after it, in the order they were made', () => {
      vi.useFakeTimers();
      const { slots, fake } = submittable({ value: '1234' });
      slots[4].focus();
      type(slots[4], '5');
      vi.advanceTimersByTime(2400);
      type(slots[5], '6');

      expect(fake.reported<OtpFieldEditReport>('OnEdit').map(({ revision, raw }) => [revision, raw])).toEqual([[1, '5'], [1, '5'], [2, '6']]);
    });

    it('port: the answer to an edit sent again brings the hidden input its value', () => {
      vi.useFakeTimers();
      const { slots, hidden, button, submits, update } = submittable({ value: '12345' });
      hidden.value = '12345';
      slots[5].focus();
      type(slots[5], '6');
      button.click();
      vi.advanceTimersByTime(2000);

      update({ value: '123456', revision: 1 });

      expect(submits).toEqual(['123456 go']);
    });

    it('port: a value written while AutoSubmit submits stays', () => {
      const { form, hidden, submits, answer } = submittable({ value: '12345' });
      form.addEventListener('submit', () => (hidden.value = ''));

      answer('123457', 1, { submitRevision: 1, submitValue: '123456' });

      expect(submits).toEqual(['123456 alone']);
      expect(hidden.value).toBe('');
    });

    it('port: a press that submits nothing leaves the browser its check', { tags: ['coverage'] }, async () => {
      const { slots, form } = submittable({ value: '12345' });
      slots[5].focus();
      type(slots[5], '6');
      document.body.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(form.noValidate).toBe(false);
    });

    it('port: a held submit goes ahead when the field is disposed', () => {
      const { slots, hidden, button, submits, handle } = submittable({ value: '12345' });
      slots[5].focus();
      type(slots[5], '6');
      button.click();
      hidden.value = '123456';
      handle.dispose();
      expect(submits).toEqual(['123456 go']);
    });
  });
});
