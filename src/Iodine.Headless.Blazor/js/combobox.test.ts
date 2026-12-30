// L3 (ADR 06 §1): the `combobox` component module in jsdom against a fake twin, in its Server form and its
// `synchronous: true` (WebAssembly) form where the paths differ. The platform is injected through `createAttach`, so the
// Gecko and Android titles of `ComboboxInput.gecko.test.tsx` and `ComboboxInput.android.test.tsx` run here (the brief's
// re-tag to L3 with `detectPlatform` injected). Positive titles only: each asserts the behaviour first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHIP_PART,
  CLEAR_POINT,
  NAVIGATE_POINT,
  PRESS_POINT,
  attach,
  caretFor,
  createAttach,
  isTypedInput,
  resolveCommittedValue,
  type ComboboxInputChange,
  type ComboboxInputTwinHandle,
  type ComboboxOptions,
  resetInputSeqsForTest,
} from './combobox';
import { listHighlightActs, listShownHighlight } from './composite';
import { FOCUS_OUT_CLOSE_REPORT, attach as attachFocusManager, resetFocusManagerState } from './focus-manager';
import { awaitsCloseAt, claimSessionClose, type CloseBehindKeptKeys, getSession, LIST_KEPT_KEYS_KEY, noteListTrigger, resetInteractionsForTest, submitImplicitly, takeReferenceFocusOut } from './interactions';
import { recordEarlyInputs } from './early-press';
import { isScriptsClick, platform } from './dom';
import { detectPlatform, type Platform } from './platform';
import type { TwinHandle } from './twin';
import { attach as attachTransitions, resetFrameScheduler } from './transitions';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';
import { createPopupHarness } from './test-support/interactions-harness';
import { errorsOfKeylessEvents } from './test-support/keyless-events';
import { createListHarness, type ListHarness, type ListHarnessOptions } from './test-support/list-harness';

// The page's own platform can be changed: jsdom, which has no event of the person's, tells no click of a script's.
vi.mock('./platform', async (importOriginal) => {
  const { platform: original, ...rest } = await importOriginal<typeof import('./platform')>();
  return { ...rest, platform: { ...original, env: { ...original.env } } };
});

const handles: TwinHandle[] = [];

afterEach(() => {
  resetInputSeqsForTest();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.replaceChildren();
});

const desktop = detectPlatform({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130', platform: 'MacIntel', maxTouchPoints: 0 }, false);
const gecko = detectPlatform({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0', platform: 'Linux x86_64', maxTouchPoints: 0 }, false);
const android = detectPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile', platform: 'Linux armv8l', maxTouchPoints: 5 }, false);

function options(overrides: Partial<ComboboxOptions> = {}): string {
  return JSON.stringify({ part: 'input', valueRevision: 0, ...overrides } satisfies ComboboxOptions);
}

function setupInput(value = '', overrides: Partial<ComboboxOptions> = {}, synchronous = false, platform = desktop): { input: HTMLInputElement; fake: FakeTwin; handle: TwinHandle } {
  const input = document.createElement('input');
  input.value = value;
  document.body.append(input);
  const fake = createFakeTwin({ synchronous });
  const handle = createAttach(platform)(input, options(overrides), fake.twin);
  handles.push(handle);
  return { input, fake, handle };
}

// The review of 2026-12-29: each input hears every key and press of the page.
describe.each([['WebAssembly', true], ['Server', false]] as const)('port: on a page with many inputs, on %s', (_, synchronous) => {
  it.each([
    ['a letter', (at: Element) => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))],
    ['an Escape', (at: Element) => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))],
    ['a press', (at: Element) => at.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'mouse' }))],
    ['a click', (at: Element) => at.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))],
  ])('%s elsewhere has none of them search the page', (__, act) => {
    const around = document.createElement('div');
    around.innerHTML = '<div><div><div><button type="button">Elsewhere</button></div></div></div>';
    document.body.append(around);
    const searches = (): number => {
      // The list of all the elements around the target, those that are asked for a selector, and the popups that are asked for the input.
      const spies = [vi.spyOn(Event.prototype, 'composedPath'), vi.spyOn(Element.prototype, 'matches'), vi.spyOn(Map.prototype, 'values')];
      act(around.querySelector('button')!);
      const count = spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
      spies.forEach((spy) => spy.mockRestore());
      return count;
    };
    const add = (count: number): void => Array.from({ length: count }).forEach(() => setupInput('', { listId: 'the-list' }, synchronous));
    add(2);
    const few = searches();
    add(10);

    expect(searches()).toBe(few);
  });

  // A script that closes the menus of a page sends its click there.
  it.each(['pointerdown', 'click'])('a %s sent to the document itself throws nothing', (type) => {
    const list = document.createElement('div');
    list.id = 'the-list';
    document.body.append(list);
    setupInput('', { listId: list.id, open: true, mounted: true }, synchronous);
    const errors: string[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.message);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    document.dispatchEvent(type === 'click' ? new MouseEvent(type, { bubbles: true, detail: 1 }) : new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'mouse' }));
    window.removeEventListener('error', onError);

    expect(errors).toEqual([]);
  });

  it('an input in a shadow root still hears its own keys', { tags: ['coverage'] }, () => {
    const { input } = setupInput('', { listId: 'the-list', autoHighlight: 'input-change' }, synchronous);
    const host = document.createElement('div');
    document.body.append(host);
    host.attachShadow({ mode: 'open' }).append(input);
    typeInto(input, 'l');

    // On Server the letter behind an Enter waits with it, for the first match of the text.
    const [, behind] = ['Enter', 'x'].map((key) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
      input.dispatchEvent(event);
      return event;
    });
    expect(behind!.defaultPrevented).toBe(!synchronous);
  });
});

// ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": C# never heard of the text, so the list stayed the whole one.
describe.each([['WebAssembly', true], ['Server', false]] as const)('port: a text typed before the input\'s handle attached, on %s', (_, synchronous) => {
  function lateInput(text: string): HTMLInputElement {
    const input = Object.assign(document.createElement('input'), { value: text });
    input.setAttribute('role', 'combobox');
    document.body.append(input);
    return input;
  }
  function attachLate(act: (input: HTMLInputElement) => void, overrides: Partial<ComboboxOptions> = { value: 'Bern' }): { input: HTMLInputElement; fake: FakeTwin; texts: () => unknown[] } {
    recordEarlyInputs();
    const input = lateInput('Bern');
    act(input);
    const fake = createFakeTwin({ synchronous });
    handles.push(createAttach(desktop)(input, options(overrides), fake.twin));
    return { input, fake, texts: () => changesOf(fake).map(({ text, typed, seq, closed }) => ({ text, typed, seq, closed })) };
  }
  const changesOf = (fake: FakeTwin): ComboboxInputChange[] => fake.reported<ComboboxInputChange>('OnInputChange');

  it('is told to C# once it has', async () => {
    const { input, fake, texts } = attachLate((field) => {
      field.focus();
      typeInto(field, 'l');
      typeInto(field, 'li');
    });
    expect(texts()).toEqual([]);
    await Promise.resolve();
    // Each of them, as in Base UI: a text can open the list, or clear the value, that the last one alone would not.
    expect(texts()).toEqual(['l', 'li'].map((text) => ({ text, typed: true, seq: expect.any(Number) as number, closed: undefined })));
    expect(changesOf(fake)[0]!.event).toMatchObject({ type: 'input' });

    typeInto(input, 'lis');
    expect(texts()).toHaveLength(3);
    handles.splice(0).forEach((handle) => handle.dispose());
    const again = createFakeTwin({ synchronous });
    handles.push(createAttach(desktop)(input, options({ value: 'Bern' }), again.twin));
    await Promise.resolve();
    expect(changesOf(again)).toEqual([]);
  });

  it('opens nothing where the person has left the field', async () => {
    const { texts } = attachLate((field) => {
      field.focus();
      typeInto(field, 'l');
      field.blur();
    });
    await Promise.resolve();
    expect(texts()).toEqual([{ text: 'l', typed: true, seq: expect.any(Number) as number, closed: true }]);
  });

  it('is told to C# too where the field shows C#\'s text again', async () => {
    const { input, texts } = attachLate((field) => {
      field.focus();
      typeInto(field, 'Bernl');
      typeInto(field, 'Bern');
    });
    await Promise.resolve();
    expect(texts().map((change) => (change as { text: string }).text)).toEqual(['Bernl', 'Bern']);
    expect(input.value).toBe('Bern');
  });

  it('is no change where it is the text C# rendered', async () => {
    const { texts } = attachLate((field) => {
      field.dispatchEvent(new Event('input', { bubbles: true }));
      typeInto(field, 'Bernl');
    });
    await Promise.resolve();
    expect(texts().map((change) => (change as { text: string }).text)).toEqual(['Bernl']);
  });

  it('stays where the application writes another behind the one before it', async () => {
    recordEarlyInputs();
    const input = lateInput('');
    input.focus();
    typeInto(input, 'l');
    typeInto(input, 'li');
    const fake = createFakeTwin({ synchronous });
    const handle = createAttach(desktop)(input, options({ value: '' }), fake.twin);
    handles.push(handle);
    const send = fake.twin.invokeMethodAsync.bind(fake.twin);
    vi.spyOn(fake.twin, 'invokeMethodAsync').mockImplementation(async (method, ...args) => {
      const sent = send(method, ...args);
      if (synchronous && method === 'OnInputChange' && fake.reported(method).length === 1) {
        handle.update(options({ value: 'L', valueRevision: 1, inputAck: 1e6 }));
      }
      return sent as never;
    });
    await Promise.resolve();
    expect([changesOf(fake).map(({ text }) => text), input.value]).toEqual([['l', 'li'], 'li']);
  });

  it('is the end of a composition, not each step of it', async () => {
    const { texts } = attachLate((field) => {
      field.focus();
      for (const text of ['Bern\u00b4', 'Bern\u00e9']) {
        field.value = text;
        field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true }));
      }
      // Firefox repeats the text behind the composition's end; the Backspace is a text of its own.
      typeInto(field, 'Bern\u00e9', 'insertCompositionText');
      typeInto(field, 'Bern', 'deleteContentBackward');
    });
    await Promise.resolve();
    expect(texts().map((change) => (change as { text: string }).text)).toEqual(['Bern\u00e9', 'Bern']);
  });

  it('is the browser\'s where it filled the field in', async () => {
    const { texts } = attachLate((field) => {
      field.value = 'Oslo';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await Promise.resolve();
    expect(texts()).toEqual([{ text: 'Oslo', typed: false, seq: expect.any(Number) as number, closed: undefined }]);
  });
});

function typeInto(input: HTMLInputElement, text: string, inputType = 'insertText'): void {
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
}

// The number of the last report that asks C# for an acknowledgement (`keyAck`).
function askedNumber(fake: FakeTwin): number {
  const names = ['OnClear', 'OnSelectionEvent', 'OnEnterClose', 'OnKeysWait'];
  return Math.max(0, ...names.flatMap((name) => fake.reported<{ number?: number }>(name).map((request) => request.number ?? 0)));
}

// C#'s update with the state it has, which acknowledges every report until now.
function answer(handle: TwinHandle, fake: FakeTwin, state: Partial<ComboboxOptions>): void {
  handle.update(options({ ...state, keyAck: askedNumber(fake) }));
}

// The same, again as long as a key that ran on it asks anew: C#'s state does not change with those keys.
function answerAll(handle: TwinHandle, fake: FakeTwin, state: Partial<ComboboxOptions>): void {
  let number: number;
  do {
    number = askedNumber(fake);
    answer(handle, fake, state);
  } while (askedNumber(fake) > number);
}

// A key as the browser runs it: its keydown, and the letter it types where nothing prevented that.
function typeKey(input: HTMLInputElement, key: string): boolean {
  const prevented = !input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }));
  if (!prevented) {
    typeInto(input, key === 'Backspace' ? input.value.slice(0, -1) : `${input.value}${key}`, key === 'Backspace' ? 'deleteContentBackward' : 'insertText');
  }
  return prevented;
}

// ADR 04 Amendments 2026-12-24, "a popup's exit waits for the text typed in it".
describe("the exit of the popup that holds the input, behind a text typed in it (port)", () => {
  const frames = async (count: number): Promise<void> => {
    for (let i = 0; i < count; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  };

  const exit = { mounted: true, status: null, enableIdleState: false, deferEndingState: false, keepMounted: true, hiddenUntilFound: false, hiddenWhenUnmounted: true, suppressEndingStyle: false, reportOpenComplete: false, revealOnBeforeMatch: false, unmountRequests: 0, externalExit: false, openSelector: null };

  // The input in an open popup, which `fades` out or not once it closes.
  function setup(synchronous: boolean, fades: boolean) {
    resetFrameScheduler();
    const popup = document.body.appendChild(document.createElement('div'));
    let ends = (): void => {};
    const fade = { effect: { getTiming: () => ({ duration: 1, iterations: 1 }) }, playState: fades ? 'running' : 'finished', finished: new Promise<void>((resolve) => { ends = resolve; }) };
    popup.getAnimations = () => (fade.playState === 'running' ? [fade as unknown as Animation] : []);
    const { input, handle, fake } = setupInput('l', { insidePopup: true, open: true, mounted: true }, synchronous);
    popup.append(input);
    input.focus();
    const popupHandle = attachTransitions(popup, JSON.stringify({ ...exit, open: true }), createFakeTwin({ synchronous }).twin);
    handles.push(popupHandle);
    const faded = (): void => {
      fade.playState = 'finished';
      ends();
    };
    return { popup, input, handle, fake, popupHandle, faded };
  }

  it.each([
    ['ends once C# has answered a text that opens nothing', false, false],
    ['never ends where that text opens the popup again', false, true],
    ['ends at once on WebAssembly, which has answered inside the text', true, false],
  ])('port: the exit %s', async (_, synchronous, reopens) => {
    const { popup, input, handle, popupHandle, faded } = setup(synchronous, true);
    popup.toggleAttribute('data-closed', true);
    handle.update(options({ insidePopup: true, open: false, mounted: true }));
    popupHandle.update(JSON.stringify({ ...exit, open: false }));
    await frames(2);
    typeInto(input, 'li');
    faded();
    await frames(8);
    expect(popup.hasAttribute('hidden')).toBe(synchronous);

    if (reopens) {
      popupHandle.update(JSON.stringify({ ...exit, open: true }));
    }
    handle.update(options({ insidePopup: true, open: reopens, mounted: true, inputAck: 1, value: 'li', valueRevision: 1 }));
    await frames(8);
    expect(popup.hasAttribute('hidden')).toBe(!reopens);
  });

  // The keys pressed before the page had the close: in Base UI they meet the input while the popup fades out, and else the trigger.
  it.each([true, false])('port: the exit waits for the keys that wait in the input since before the close, where the popup fades out: %s', async (fades) => {
    const { popup, input, handle, fake, popupHandle, faded } = setup(false, fades);
    typeInto(input, '', 'deleteContentBackward');
    const waits = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    input.dispatchEvent(waits);
    expect(waits.defaultPrevented).toBe(true);
    popup.toggleAttribute('data-closed', true);
    popupHandle.update(JSON.stringify({ ...exit, open: false }));
    await frames(2);
    faded();
    await frames(8);
    expect(popup.hasAttribute('hidden')).toBe(!fades);

    answerAll(handle, fake, { insidePopup: true, open: false, mounted: true, inputAck: 1, value: '', valueRevision: 1 });
    await frames(8);
    expect(popup.hasAttribute('hidden')).toBe(true);
  });
});

// Issue 543 (ADR 04 Amendments 2026-12-21 and 2026-12-23): on Server the popup's unmount gives the input another text (an
// Autocomplete's typed text in place of its completion, a multiple's typed text cleared, a single one's label) in this handle's
// update, a round trip or more after the Escape. The input holds the keys behind the Escape until that update.
describe('the keys behind an Escape on the open popup (port)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
  });

  // An open popup of C#'s whose input shows `value`, with `typed` typed into it.
  function setupOpen(typed: string, state: Partial<ComboboxOptions>): { input: HTMLInputElement; fake: FakeTwin; handle: TwinHandle; popup: ReturnType<typeof createPopupHarness>; floating: HTMLElement; press: (key: string) => KeyboardEvent } {
    const popup = createPopupHarness({ open: true, deferred: true });
    cleanups.push(() => popup.dispose());
    popup.attachSession({ session: { dismiss: {}, mounted: true } });
    const input = document.createElement('input');
    document.body.append(input);
    popup.attachTrigger(input);
    const floating = document.createElement('div');
    document.body.append(floating);
    popup.attachFloating(floating);
    const fake = createFakeTwin();
    const handle = createAttach(desktop)(input, options({ ...state, open: true, mounted: true, value: '' }), fake.twin);
    handles.push(handle);
    input.focus();
    typeInto(input, typed);
    handle.update(options({ ...state, open: true, mounted: true, inputAck: 1, valueRevision: 1 }));
    const press = (key: string): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
      input.dispatchEvent(event);
      return event;
    };
    return { input, fake, handle, popup, floating, press };
  }

  it.each([
    ['an Autocomplete whose highlight fills the input', 'b', { selection: 'none', value: 'banana' }, 'b', 'bx'],
    ['an Autocomplete that shows the typed text', 'b', { selection: 'none', value: 'b' }, 'b', 'bx'],
    ['an input of several values', 'l', { multiple: true, value: 'l' }, '', 'x'],
    ['an input of several values with no text', '', { multiple: true, value: '' }, '', 'x'],
    ['a single input', 'b', { hasValue: true, value: 'b' }, 'Bern', 'Bernx'],
  ] as const)('port: on Server a letter behind an Escape on %s waits for the update that shows the popup unmounted, and types onto its text', async (_, typed, state, after, text) => {
    vi.useFakeTimers();
    try {
      const { input, fake, handle, popup, floating, press } = setupOpen(typed, state);
      press('Escape');
      const letter = press('x');
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      // C# has answered the Escape with the close, and the popup is still mounted.
      answer(handle, fake, { ...state, open: false, mounted: true, inputAck: 1, valueRevision: 1 });
      await vi.advanceTimersByTimeAsync(50);
      const whileMounted = input.value;

      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      answer(handle, fake, { ...state, open: false, mounted: false, inputAck: 1, value: after, valueRevision: 2 });

      expect([letter.defaultPrevented, whileMounted, input.value]).toEqual([true, state.value, text]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Base UI gives an Autocomplete and a root of several values their text in the Escape's own commit, and a single input its
  // label once the exit animation has ended: a letter typed during that animation opens the popup again with the typed text.
  // Another key would meet the closing list and act on its highlight, so it waits for the popup to go (the review of 2026-12-20).
  it.each([
    ['a single input takes a letter', 'x', { hasValue: true, value: 'b' }, 'bx'],
    ['a single input keeps a Backspace waiting', 'Backspace', { hasValue: true, value: 'b' }, 'b'],
    ['an Autocomplete keeps a letter waiting', 'x', { selection: 'none', value: 'banana' }, 'banana'],
  ] as const)('port: on Server %s while the popup an Escape closed runs its exit animation', (_, key, state, text) => {
    const { input, fake, handle, popup, floating, press } = setupOpen('b', state);
    floating.getAnimations = () => [{ playState: 'running' } as Animation];
    press('Escape');
    press(key);
    popup.runRequests();
    answer(handle, fake, { ...state, open: false, mounted: true, inputAck: 1, valueRevision: 1 });

    expect(input.value).toBe(text);
  });

  // CMB-KEY-05: Base UI's Escape on a popup that is closing finds it mounted and clears nothing; once it has unmounted, the Escape
  // is the closed input's. The exit can be over before C#'s answer comes, so the page says which of the two it was.
  it.each([
    ['clears nothing while the popup runs its exit animation', true, 0],
    ['clears once the popup has gone without one', false, 1],
  ] as const)('port: on Server a second Escape right behind the one that closes the popup %s', async (_, animated, clears) => {
    vi.useFakeTimers();
    try {
      for (const state of [{ hasValue: true, value: 'Bern' }, { selection: 'none', hasValue: true, value: 'Bern' }, { multiple: true, hasValue: true, value: '' }] as const) {
        const { fake, handle, popup, floating, press } = setupOpen('', state);
        const list = document.createElement('div');
        list.id = 'escaped-list';
        floating.append(list);
        handle.update(options({ ...state, listId: list.id, open: true, mounted: true, inputAck: 1, valueRevision: 1 }));
        floating.getAnimations = () => (animated ? [{ playState: 'running' } as Animation] : []);
        ['Escape', 'Escape'].forEach((key) => press(key));
        // The page shows the close, and the exit ends, before C# has answered.
        popup.runRequests();
        await vi.advanceTimersByTimeAsync(50);
        floating.getAnimations = () => [];
        await vi.advanceTimersByTimeAsync(50);
        popup.updateSession({ session: { mounted: false } });
        floating.remove();
        answerAll(handle, fake, { ...state, open: false, mounted: false, inputAck: 1, valueRevision: 1 });

        expect([state, fake.reported('OnClear').length]).toEqual([state, clears]);
        resetInputSeqsForTest();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // The Escape's own hold (interactions) runs the keys behind it where the focus returns to: an input inside the popup leaves
  // the page with it.
  it('port: on Server an input inside the popup leaves the keys behind its Escape to the hold that Escape started', async () => {
    vi.useFakeTimers();
    try {
      const { input, popup, floating, press } = setupOpen('b', { insidePopup: true, value: 'b' });
      const trigger = document.createElement('button');
      document.body.append(trigger);
      const heard: string[] = [];
      trigger.addEventListener('keydown', (event) => heard.push(event.key));
      press('Escape');
      const arrow = press('ArrowDown');
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      popup.updateSession({ session: { mounted: false } });
      input.remove();
      floating.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect([arrow.defaultPrevented, heard]).toEqual([true, ['ArrowDown']]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the input', () => {
  // Issue 247 (design point 10c-4 (b) of M6 track 10, chosen by the user 2026-11-24): the input notes a focus-out while its
  // popup has rendered open, for the popup's focus manager to replay; an open that ends before any focus manager attached
  // (canceled, or closed again) drops the note, so a later open with focus elsewhere is not closed at once.
  it('port: a focus-out noted while the popup rendered open is replayed by its focus manager, and dropped when the open ends first', async () => {
    const openFocusManager = (referenceId: string) => {
      const popup = document.createElement('div');
      popup.setAttribute('data-open', '');
      document.body.append(popup);
      const fake = createFakeTwin();
      handles.push(attachFocusManager(popup, JSON.stringify({ treatPopupAsFloatingElement: true, domReferenceId: referenceId, modal: false }), fake.twin));
      return fake;
    };
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);

    const { input: kept } = setupInput();
    kept.id = 'kept-input';
    kept.setAttribute('aria-expanded', 'true');
    kept.focus();
    elsewhere.focus();
    const replayed = openFocusManager('kept-input');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(replayed.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

    // The review of the fixes, 2026-12-16: the open the typed text asked for is still on its way.
    const { input: typed } = setupInput();
    typed.id = 'typed-input';
    typed.focus();
    typeInto(typed, 'a');
    elsewhere.focus();
    const typedOpen = openFocusManager('typed-input');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(typedOpen.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

    const { input: canceled } = setupInput();
    canceled.id = 'canceled-input';
    canceled.setAttribute('aria-expanded', 'true');
    canceled.focus();
    elsewhere.focus();
    canceled.setAttribute('aria-expanded', 'false');
    await Promise.resolve();
    const later = openFocusManager('canceled-input');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(later.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
  });

  it('ComboboxChip: an input that attaches with focusOnAttach takes the focus, and one without it does not', () => {
    const { input: focused } = setupInput('', { focusOnAttach: true });
    expect(document.activeElement).toBe(focused);
    focused.blur();
    const { input: plain } = setupInput('');
    expect(document.activeElement).not.toBe(plain);
  });

  it('port: classifies an inputType other than insertReplacementText as typed, and a missing one as autofill-like', () => {
    expect(isTypedInput(new InputEvent('input', { inputType: 'insertText' }), false)).toBe(true);
    expect(isTypedInput(new InputEvent('input', { inputType: 'insertReplacementText' }), false)).toBe(false);
    expect(isTypedInput(new Event('input'), false)).toBe(false);
    expect(isTypedInput(new Event('input'), true)).toBe(true);
  });

  it('port: reports a typed change and an autofill-like change with their classification', () => {
    const { input, fake } = setupInput();
    typeInto(input, 'a');
    typeInto(input, 'apple', 'insertReplacementText');
    const changes = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(changes.map((change) => [change.text, change.typed, change.composing])).toEqual([
      ['a', true, false],
      ['apple', false, false],
    ]);
  });

  it('port: during a composition reports the text as composing, then commits it once at compositionend', () => {
    const { input, fake } = setupInput();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    typeInto(input, 'に', 'insertCompositionText');
    input.dispatchEvent(new CompositionEvent('compositionend'));
    typeInto(input, 'に', 'insertText');
    const changes = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(changes.map((change) => [change.text, change.composing])).toEqual([
      ['に', true],
      ['に', false],
    ]);
  });

  // React's onChange fires for an `input` whose text differs from the last `input`'s, and only onChange opens the popup.
  it('port: a text committed with no input during the composition reports the input that follows it as typed', () => {
    const { input, fake } = setupInput();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.value = 'a';
    input.dispatchEvent(new CompositionEvent('compositionend'));
    typeInto(input, 'a', 'insertCompositionText');
    const changes = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(changes.map((change) => [change.text, change.typed, change.composing, change.compositionEnd === true])).toEqual([
      ['a', true, false, true],
      ['a', true, false, false],
    ]);
  });

  it('port: a composition that ends on the text it began with reports no typed change for the input that follows it', { tags: ['coverage'] }, () => {
    const { input, fake } = setupInput('a');
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.dispatchEvent(new CompositionEvent('compositionend'));
    typeInto(input, 'a', 'insertCompositionText');
    const changes = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(changes.map((change) => [change.text, change.compositionEnd === true])).toEqual([['a', true]]);
  });

  // React's tracker follows every write to the input, so the text the composition ended on is forgotten with one.
  it('port: a text typed again after the consumer replaced the composed one is reported', () => {
    const { input, fake, handle } = setupInput();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    typeInto(input, 'ab', 'insertCompositionText');
    input.dispatchEvent(new CompositionEvent('compositionend'));
    handle.update(options({ value: '', valueRevision: 1, inputAck: 2 }));
    expect(input.value).toBe('');
    typeInto(input, 'ab', 'insertFromPaste');
    expect(fake.reported<ComboboxInputChange>('OnInputChange').map((change) => [change.text, change.composing, change.compositionEnd === true])).toEqual([
      ['ab', true, false],
      ['ab', false, true],
      ['ab', false, false],
    ]);
  });

  it('port: on Android a composition is not tracked, so each change is committed as typed input', () => {
    const { input, fake } = setupInput('', {}, false, android);
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    typeInto(input, 'he', 'insertCompositionText');
    const changes = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(changes.map((change) => [change.text, change.typed, change.composing])).toEqual([['he', true, false]]);
  });

  it('port: a committed value that echoes the reported typing is not written, so newer typing survives', () => {
    const { input, handle } = setupInput('');
    typeInto(input, 'a');
    typeInto(input, 'ab');
    handle.update(options({ value: 'a', valueRevision: 1, inputAck: 1 }));
    expect(input.value).toBe('ab');
    handle.update(options({ value: 'ab', valueRevision: 2, inputAck: 2 }));
    expect(input.value).toBe('ab');
  });

  // The second review of the lost answers, 2026-12-17: a server that is seconds behind answers an early letter long after the last
  // one. No wait, however long, makes that answer newer than what the person typed.
  it('port: a committed value older than the last text is not written however late it comes', { tags: ['coverage'] }, () => {
    vi.useFakeTimers();
    try {
      const { input, handle } = setupInput('');
      typeInto(input, 'a');
      typeInto(input, 'ab');
      vi.advanceTimersByTime(60_000);
      handle.update(options({ value: 'a', valueRevision: 1, inputAck: 1 }));
      expect(input.value).toBe('ab');
    } finally {
      vi.useRealTimers();
    }
  });

  it('port: a committed value that is no echo is written: a fill, a clear, and a controlled value the consumer did not apply', () => {
    const { input, handle } = setupInput('ban');
    handle.update(options({ value: 'banana', valueRevision: 1 }));
    expect(input.value).toBe('banana');
    handle.update(options({ value: '', valueRevision: 2 }));
    expect(input.value).toBe('');
    typeInto(input, 'x');
    handle.update(options({ value: '', valueRevision: 3, inputAck: 1 }));
    expect(input.value).toBe('');
  });

  // The reviews of the fixes, 2026-12-16: the text an Enter chose arrives after a select-all pressed behind it. The write dropped
  // the selection, so the next letter went to the end of the text and the second choice was lost. A selection from before the
  // Enter ends with its text, as in Base UI: kept, it let the next key wipe the choice.
  const textOfEnter = (keys: readonly string[]): [string, boolean] => {
    const { input, handle } = setupInput('Bern');
    handle.update(options({ open: true, value: 'Bern' }));
    input.focus();
    let keyAck = 0;
    for (const key of keys) {
      if (key === 'ack') {
        keyAck = 1;
        handle.update(options({ open: true, value: 'Bern', keyAck }));
        continue;
      }
      input.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: key === 'a', bubbles: true, cancelable: true }));
      if (key === 'a') {
        input.select();
      }
    }
    handle.update(options({ value: 'Bergen', valueRevision: 1, keyAck: 1 }));
    return [input.value, input.selectionStart === 0 && input.selectionEnd === 6];
  };

  it('port: the text an Enter chose stays selected after a select-all behind the Enter', () => {
    expect(textOfEnter(['Enter', 'a'])).toEqual(['Bergen', true]);
  });

  it.each([
    ['before the Enter', ['a', 'Enter']],
    ['behind an Enter C# has answered', ['Enter', 'ack', 'a']],
  ] as const)('port: the text an Enter chose is not selected after a select-all %s', { tags: ['coverage'] }, (_, keys) => {
    expect(textOfEnter(keys)).toEqual(['Bergen', false]);
  });

  // The Combobox audit's F4 and the Autocomplete audit's F1 (2026-12-01; NumberField's rule, ADR 04 Amendments 2026-11-03
  // (7)): every typed report is numbered, and C# acknowledges with each committed value the last report it had processed.
  // A value C# committed before it processed the newest report is stale against that typing (a transformed controlled text,
  // an inline completion), so it is not written; the answer to the newest report follows.
  it('port: the value writer writes a committed value only once C# has processed the newest typed report', () => {
    expect(resolveCommittedValue(3, 2, 'AB', 'abc')).toBeNull();
    expect(resolveCommittedValue(3, 3, 'ABC', 'abc')).toBe('ABC');
    expect(resolveCommittedValue(3, 3, 'abc', 'abc')).toBeNull();
    expect(resolveCommittedValue(0, 5, 'x', '')).toBe('x');
  });

  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): an input given another element by `Render` keeps its
  // C# half and gets a new handle. Numbered from one again, its texts passed for ones C# had acknowledged (`inputAck`), and an
  // answer to the old handle's text was written over the text typed since.
  it("port: a handle attached for a part's new element numbers its texts after the old handle's, and keeps the text typed since", () => {
    const old = setupInput('');
    typeInto(old.input, 'a');
    typeInto(old.input, 'ab');
    const last = old.fake.reported<ComboboxInputChange>('OnInputChange').at(-1)!.seq;
    handles.splice(handles.indexOf(old.handle), 1)[0]!.dispose();
    old.input.remove();

    const { input, fake, handle } = setupInput('ab', { value: 'ab', valueRevision: 2, inputAck: last });
    typeInto(input, 'abc');
    const [change] = fake.reported<ComboboxInputChange>('OnInputChange');
    expect(change!.seq).toBeGreaterThan(last);
    handle.update(options({ value: 'AB', valueRevision: 3, inputAck: last }));
    expect(input.value).toBe('abc');
    handle.update(options({ value: 'ABC', valueRevision: 4, inputAck: change!.seq }));
    expect(input.value).toBe('ABC');
  });

  it('port: a controlled text that transforms the typing ends on the transform of every keystroke, whatever the answers lag', () => {
    const { input, fake, handle } = setupInput('');
    typeInto(input, 'a');
    typeInto(input, 'ab');
    typeInto(input, 'abc');
    expect(fake.reported<ComboboxInputChange>('OnInputChange').map((change) => change.seq)).toEqual([1, 2, 3]);
    handle.update(options({ value: 'A', valueRevision: 1, inputAck: 1 }));
    expect(input.value).toBe('abc');
    handle.update(options({ value: 'AB', valueRevision: 2, inputAck: 2 }));
    expect(input.value).toBe('abc');
    typeInto(input, 'abcd');
    handle.update(options({ value: 'ABC', valueRevision: 3, inputAck: 3 }));
    expect(input.value).toBe('abcd');
    handle.update(options({ value: 'ABCD', valueRevision: 4, inputAck: 4 }));
    expect(input.value).toBe('ABCD');
  });

  it('port: an inline completion C# computed from an older report does not overwrite newer typing', () => {
    const { input, handle } = setupInput('');
    typeInto(input, 'b');
    typeInto(input, 'bx');
    handle.update(options({ value: 'b', valueRevision: 1, inputAck: 1 }));
    handle.update(options({ value: 'banana', valueRevision: 2, inputAck: 1 }));
    expect(input.value).toBe('bx');
    handle.update(options({ value: 'bx', valueRevision: 3, inputAck: 2 }));
    expect(input.value).toBe('bx');
  });

  // The Autocomplete audit's F5 (2026-12-01; ComboboxInput.tsx:178, `value: composingValue ?? inputValue`): during a
  // composition the input shows the composing text, whatever C# commits meanwhile; the composition's end reports the text,
  // which supersedes what came in during it.
  it('port: a committed value that arrives during a composition is not written, and the composition end supersedes it', () => {
    const { input, fake, handle } = setupInput('apple');
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    typeInto(input, 'appleあ', 'insertCompositionText');
    handle.update(options({ value: 'a', valueRevision: 1 }));
    expect(input.value).toBe('appleあ');
    input.dispatchEvent(new CompositionEvent('compositionend'));
    expect(input.value).toBe('appleあ');
    expect(fake.reported<ComboboxInputChange>('OnInputChange').at(-1)).toMatchObject({ text: 'appleあ', composing: false, compositionEnd: true, seq: 1 });
    handle.update(options({ value: 'appleあ', valueRevision: 2, inputAck: 1 }));
    expect(input.value).toBe('appleあ');
  });

  it('port: moves the caret to the start on Home and to the end on End', () => {
    const { input } = setupInput('hello world');
    input.setSelectionRange(5, 5);
    const home = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
    input.dispatchEvent(home);
    expect([input.selectionStart, home.defaultPrevented]).toEqual([0, true]);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(input.selectionStart).toBe(11);
  });

  it('uses Gecko RTL caret positions for Home and End', () => {
    expect(caretFor('Home', 5, true, true)).toBe(5);
    expect(caretFor('End', 5, true, true)).toBe(0);
    expect(caretFor('Home', 5, true, false)).toBe(0);
    const { input } = setupInput('שלום', { rtl: true }, false, gecko);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(input.selectionStart).toBe(4);
  });

  // The Autocomplete audit's F3 (2026-12-01): until an update shows the popup mounted, an Escape after a typed, non-blank
  // report is the open popup's (Base UI opened it in the change's handler): it is stopped and reported as such; once the
  // popup has mounted and closed again, the closed Escape is back. C# acknowledges the pending open's Escape once it ran it
  // (ADR 04 Amendments 2026-12-21).
  it('port: an Escape after a typed report, before the popup mounted, is reported as the pending open\'s and stopped', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    typeInto(input, 'ap');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([true]);
    expect(outside).toEqual([]);
    const keyAck = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;

    handle.update(options({ mounted: true, open: true }));
    handle.update(options({ mounted: false, open: false, keyAck }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([true, undefined]);
    expect(outside).toEqual(['bubbled']);
  });

  // The independent review of the Autocomplete audit's F3 (2026-12-01): the open a typed report asked for is no longer in
  // flight once C# has answered that report without opening the popup (its update acknowledges the report with `open` false),
  // or once the input lost the focus; the next Escape is then the closed popup's, whose propagation follows its own rule.
  // Coverage: the base never held an Escape past the answer, so this guards behavior it already has; the fix does not make it pass.
  it('port: once C# answered the typed report without opening the popup, the next Escape is the closed popup\'s', { tags: ['coverage'] }, () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    typeInto(input, 'zz');
    handle.update(options({ value: 'zz', valueRevision: 1, inputAck: 1, open: false, mounted: false }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([undefined]);
    expect(outside).toEqual(['bubbled']);

    answer(handle, fake, { value: '', valueRevision: 2, inputAck: 1, open: false, mounted: false });
    typeInto(input, 'zzz');
    input.dispatchEvent(new FocusEvent('focusout'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([undefined, undefined]);
  });

  it('port: while C# has answered the typed report with the open but the popup has not mounted, the Escape is the pending open\'s', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    typeInto(input, 'ap');
    handle.update(options({ value: 'ap', valueRevision: 1, inputAck: 1, open: true, mounted: false }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([true]);
  });

  // The update can come before the batch that shows the popup; an Escape between them cleared the value.
  it('port: while C# says the popup is mounted but the page does not show it yet, the Escape is the pending open\'s', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    typeInto(input, 'ap');
    handle.update(options({ value: 'ap', valueRevision: 1, inputAck: 1, open: true, mounted: true, listId: 'on-its-way' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)).toEqual([true]);
  });

  it('port: on Server the closed Escape stops the keydown when there is something to clear and reports the clear', () => {
    const { input, fake } = setupInput('apple', { hasValue: true, mounted: false });
    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported('OnClear')).toHaveLength(1);
    expect(outside).toEqual([]);
  });

  it('port: on Server the Escape behind the one that closed the popup clears once the update says the popup unmounted', () => {
    const list = document.createElement('div');
    list.id = 'gone-list';
    document.body.append(list);
    const { input, fake, handle } = setupInput('apple', { hasValue: true, mounted: true, listId: 'gone-list' });
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported('OnClear')).toHaveLength(0);
    list.remove();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    answer(handle, fake, { hasValue: true, open: false, mounted: true, listId: 'gone-list' });
    const whileMounted = fake.reported('OnClear').length;

    answer(handle, fake, { hasValue: true, open: false, mounted: false, listId: 'gone-list' });

    expect([whileMounted, fake.reported('OnClear').length]).toEqual([0, 1]);
  });

  it('port: on Server the closed Escape lets the keydown bubble when there is nothing to clear, or the root is inline', () => {
    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    for (const overrides of [{ hasValue: false }, { hasValue: true, inline: true }, { hasValue: true }]) {
      const { input, fake } = setupInput('', { mounted: false, ...overrides });
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      outside.push(String(fake.reported('OnClear').length));
    }
    expect(outside).toEqual(['bubbled', '1', 'bubbled', '1', '1']);
  });

  it('port: on WebAssembly the closed Escape asks the clear point and reports nothing, its verdict deciding the propagation', () => {
    const { input, fake } = setupInput('apple', { hasValue: true, mounted: false }, true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.decisions.map((decision) => decision.point)).toEqual([CLEAR_POINT]);
    expect(fake.reported('OnClear')).toHaveLength(0);

    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    for (const verdict of ['stop', 'run'] as const) {
      const element = document.createElement('input');
      document.body.append(element);
      handles.push(createAttach(desktop)(element, options({ hasValue: true, mounted: false }), createFakeTwin({ synchronous: true, verdict }).twin));
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      outside.push(verdict);
    }
    expect(outside).toEqual(['stop', 'bubbled', 'run']);
  });

  // ADR 04 Amendments 2026-11-10 (design point 6, chosen by the user): while C# holds a consumer onkeydown, every keydown asks
  // `navigate` first, so a PreventPartHandler() there skips the input's own keys, as Base UI's preventBaseUIHandler does.
  it('port: with a C# key handler the input asks navigate before its own keys, and a stop verdict skips them', () => {
    const allowed = createFakeTwin({ synchronous: true, verdict: 'run' });
    const element = document.createElement('input');
    element.value = 'apple';
    document.body.append(element);
    handles.push(createAttach(desktop)(element, options({ hasValue: true, mounted: false, decidesKeyDown: true }), allowed.twin));
    const plain = setupInput('apple', { hasValue: true, mounted: false }, true);

    const stopFake = createFakeTwin({ synchronous: true, verdict: 'stop' });
    const stopped = document.createElement('input');
    stopped.value = 'apple';
    document.body.append(stopped);
    handles.push(createAttach(desktop)(stopped, options({ hasValue: true, mounted: false, decidesKeyDown: true }), stopFake.twin));
    const home = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
    stopped.dispatchEvent(home);
    stopped.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    plain.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    expect([home.defaultPrevented, stopFake.decisions.map((decision) => decision.point)]).toEqual([false, [NAVIGATE_POINT, NAVIGATE_POINT]]);
    expect(allowed.decisions.map((decision) => decision.point)).toEqual([NAVIGATE_POINT, CLEAR_POINT]);
    expect(plain.fake.decisions.map((decision) => decision.point)).toEqual([CLEAR_POINT]);
  });

  it('port: on Server a key the input stopped is reported for the C# key handler, and an unstopped one is not', () => {
    const { input, fake } = setupInput('apple', { decidesKeyDown: true });
    const plain = setupInput('apple');
    for (const target of [input, plain.input]) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    }
    expect(fake.reported<{ key: string }>('OnKeyHandled').map((report) => report.key)).toEqual(['Home']);
    expect(plain.fake.reported('OnKeyHandled')).toHaveLength(0);
  });

  // The session's trigger half listens on the input too, and whichever attached first runs first; on WebAssembly its
  // close commits inside the keydown and the update arrives before this module's listener runs.
  it('port: on WebAssembly the Escape that closes the popup does not also clear when a listener before it commits the close', () => {
    const list = document.createElement('div');
    list.id = 'open-list';
    document.body.append(list);
    const input = document.createElement('input');
    input.value = 'apple';
    document.body.append(input);
    const fake = createFakeTwin({ synchronous: true });
    let handle: TwinHandle | null = null;
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && list.isConnected) {
        handle?.update(options({ hasValue: true, mounted: false, listId: 'open-list' }));
        list.remove();
      }
    });
    handle = createAttach(desktop)(input, options({ hasValue: true, mounted: true, open: true, listId: 'open-list' }), fake.twin);
    handles.push(handle);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    expect(fake.decisions.map((decision) => decision.point)).toEqual([CLEAR_POINT]);
  });

  it('port: Enter on an open list clicks the highlighted item, prevented and stopped, after recording the keydown', () => {
    const { input, fake } = setupInput('', { open: true });
    const item = document.createElement('div');
    item.id = 'item-1';
    const clicks: string[] = [];
    item.addEventListener('click', () => clicks.push('click'));
    document.body.append(item);
    input.setAttribute('aria-activedescendant', 'item-1');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect([clicks, enter.defaultPrevented, fake.reported('OnSelectionEvent').length]).toEqual([['click'], true, 2]);
  });

  it('port: the keydown attribution ends after the click, as parts.ts clears its ref', () => {
    const { input, fake } = setupInput('', { open: true });
    const item = document.createElement('div');
    item.id = 'item-1';
    document.body.append(item);
    input.setAttribute('aria-activedescendant', 'item-1');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const reports = fake.reported<{ event: unknown }>('OnSelectionEvent');
    expect(reports.map((report) => report.event === null)).toEqual([false, true]);
  });

  it('port: an Enter a composition owns (which 229) clicks nothing and reports nothing', () => {
    const { input, fake } = setupInput('', { open: true });
    const item = document.createElement('div');
    item.id = 'item-1';
    const clicks: string[] = [];
    item.addEventListener('click', () => clicks.push('click'));
    document.body.append(item);
    input.setAttribute('aria-activedescendant', 'item-1');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const composing = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(composing, 'which', { value: 229 });
    input.dispatchEvent(composing);
    expect([clicks, composing.defaultPrevented, fake.reported('OnSelectionEvent').length]).toEqual([['click'], false, 2]);
  });

  it('port: a read-only input stops an Enter on an open list with a highlight, so it neither clicks nor submits', () => {
    const { input } = setupInput('', { open: true, readOnly: true });
    const item = document.createElement('div');
    item.id = 'item-1';
    const clicks: string[] = [];
    item.addEventListener('click', () => clicks.push('click'));
    document.body.append(item);
    const outside: string[] = [];
    document.body.addEventListener('keydown', () => outside.push('bubbled'));
    input.setAttribute('aria-activedescendant', 'item-1');
    const highlighted = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(highlighted);
    input.removeAttribute('aria-activedescendant');
    const plain = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(plain);
    expect([highlighted.defaultPrevented, plain.defaultPrevented, outside, clicks]).toEqual([true, false, ['bubbled'], []]);
  });

  it('port: a key with a modifier returns before the keys the input handles', () => {
    const { input, fake } = setupInput('apple', { hasValue: true, mounted: false });
    for (const modifier of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey']) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, [modifier]: true }));
    }
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(fake.reported('OnClear')).toHaveLength(1);
  });

  it('port: Enter on an open list without a highlight is not prevented and reports the close', () => {
    const { input, fake } = setupInput('', { open: true });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect([enter.defaultPrevented, fake.reported('OnEnterClose').length]).toEqual([false, 1]);
  });

  it('port: a typed change resets the list scroll, unless the list is virtualized', () => {
    const popup = document.createElement('div');
    popup.id = 'popup';
    const scroller = document.createElement('div');
    const list = document.createElement('div');
    list.id = 'list';
    list.append(document.createElement('div'));
    scroller.append(list);
    popup.append(scroller);
    document.body.append(popup);
    Object.defineProperty(scroller, 'scrollHeight', { value: 400 });
    Object.defineProperty(scroller, 'clientHeight', { value: 100 });
    scroller.style.overflowY = 'auto';
    scroller.scrollTop = 50;
    const { input } = setupInput('', { listId: 'list', popupId: 'popup' });
    typeInto(input, 'a');
    expect(scroller.scrollTop).toBe(0);

    scroller.scrollTop = 50;
    const virtual = setupInput('', { listId: 'list', popupId: 'popup', virtualized: true });
    typeInto(virtual.input, 'a');
    expect(scroller.scrollTop).toBe(50);
  });

  // AriaCombobox.tsx:676-707 (CMB-PTR-12, PTR-13): Base UI resets the scroll inside the handler, before the highlight its
  // commit scrolls to. On WebAssembly the report runs C#, and with it a restored highlight's scroll, before it returns, so the
  // reset runs first (found by M2's L4 "scrolls to programmatic highlights after the filtered list changes", 2026-11-11).
  it('port: a typed change resets the list scroll before it reports the change', () => {
    const popup = document.createElement('div');
    popup.id = 'popup';
    const scroller = document.createElement('div');
    const list = document.createElement('div');
    list.id = 'list';
    list.append(document.createElement('div'));
    scroller.append(list);
    popup.append(scroller);
    document.body.append(popup);
    Object.defineProperty(scroller, 'scrollHeight', { value: 400 });
    Object.defineProperty(scroller, 'clientHeight', { value: 100 });
    scroller.style.overflowY = 'auto';
    scroller.scrollTop = 50;
    const { input, fake } = setupInput('', { listId: 'list', popupId: 'popup' });
    const atReport: number[] = [];
    const send = fake.twin.invokeMethodAsync.bind(fake.twin);
    fake.twin.invokeMethodAsync = <T>(method: string, ...args: unknown[]): Promise<T> => {
      if (method === 'OnInputChange') {
        atReport.push(scroller.scrollTop);
      }
      return send<T>(method, ...args);
    };

    typeInto(input, 'a');

    expect(atReport).toEqual([0]);
  });

  // AriaCombobox.tsx:945-948: the hidden validation input's form first, then the input's (review F14, settled by the
  // orchestrator 2026-11-10).
  it('port: a moved submit revision submits the hidden input\'s form, else the input\'s', () => {
    const submits: string[] = [];
    const forms = ['hidden-form', 'input-form'].map((name) => {
      const form = document.createElement('form');
      form.id = name;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submits.push(name);
      });
      document.body.append(form);
      return form;
    });
    const hidden = document.createElement('input');
    hidden.setAttribute('form', 'hidden-form');
    document.body.append(hidden);
    const input = document.createElement('input');
    forms[1]!.append(input);
    const handle = createAttach(desktop)(input, options(), createFakeTwin().twin);
    handles.push(handle);
    handle.update(options({ submitRevision: 1, submitFormElement: 0 }), [hidden]);
    handle.update(options({ submitRevision: 2 }));
    expect(submits).toEqual(['hidden-form', 'input-form']);
  });

  it('port: a moved submit revision submits the input\'s form once, after the selection rendered', () => {
    const form = document.createElement('form');
    const submits: string[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submits.push('submit');
    });
    const input = document.createElement('input');
    form.append(input);
    document.body.append(form);
    const handle = createAttach(desktop)(input, options(), createFakeTwin().twin);
    handles.push(handle);
    handle.update(options({ submitRevision: 1 }));
    handle.update(options({ submitRevision: 1, open: true }));
    handle.update(options({ submitRevision: 2 }));
    expect(submits).toEqual(['submit', 'submit']);
  });

  it('port: the start dismiss button before the input reports its press', () => {
    const { input, fake } = setupInput('', { dismissId: 'start-dismiss' });
    const dismiss = document.createElement('span');
    dismiss.id = 'start-dismiss';
    dismiss.setAttribute('role', 'button');
    dismiss.setAttribute('aria-label', 'Dismiss');
    input.before(dismiss);
    dismiss.click();
    expect(fake.reported('OnDismiss')).toHaveLength(1);
  });

  it('port: a consumer element labelled Dismiss before the input is not the internal dismiss button', () => {
    const { input, fake } = setupInput('', { dismissId: 'start-dismiss' });
    const internal = document.createElement('span');
    internal.id = 'start-dismiss';
    internal.setAttribute('aria-label', 'Dismiss');
    input.before(internal);
    internal.click();
    internal.remove();
    const consumer = document.createElement('span');
    consumer.setAttribute('aria-label', 'Dismiss');
    input.before(consumer);
    consumer.click();
    expect(fake.reported('OnDismiss')).toHaveLength(1);
  });
});

// The review of 2026-12-29: Chrome's autofill fires a `keydown` and a `keyup` that are plain events, without a `key`.
describe("the keys without a name of the browser's autofill (port)", () => {
  const part = (html: string, own: Partial<ComboboxOptions>, synchronous: boolean): { element: HTMLElement; fake: FakeTwin } => {
    document.body.insertAdjacentHTML('beforeend', html);
    const element = document.body.lastElementChild as HTMLElement;
    const fake = createFakeTwin({ synchronous });
    handles.push(createAttach(desktop)(element, options(own), fake.twin));
    return { element, fake };
  };

  describe.each([['WebAssembly', true], ['Server', false]] as const)('on %s', (_, synchronous) => {
    it('port: they throw nothing in an input, and none of its keys waits or runs', () => {
      const { input, fake } = setupInput('', { open: false }, synchronous);
      input.focus();
      const alone = errorsOfKeylessEvents(input);
      typeInto(input, 'l');
      const reports = fake.reports.length;

      expect([alone, errorsOfKeylessEvents(input), fake.reports.length - reports]).toEqual([[], [], 0]);
    });

    it('port: they throw nothing on a Trigger that keeps keys, nor on a chip', () => {
      const { element: trigger } = part('<button aria-expanded="false"></button>', { part: 'trigger', insidePopup: true }, synchronous);
      const chips = part('<div><span id="chip-a" tabindex="-1">Bern</span></div>', { part: 'chips', chipIds: ['chip-a'] }, synchronous);
      const before = errorsOfKeylessEvents(trigger);
      trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));

      expect([before, errorsOfKeylessEvents(trigger), errorsOfKeylessEvents(chips.element.firstElementChild!), chips.fake.reports]).toEqual([[], [], [], []]);
    });
  });

  it('port: on Server the keys that wait stay as they are behind them', () => {
    const several = { multiple: true, hasValue: true, chipsId: 'none', selection: 'none' } as const;
    const { input, fake, handle } = setupInput('', several);
    input.focus();
    ['Backspace', 'x', 'y'].forEach((key) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true })));
    const errors = errorsOfKeylessEvents(input);
    answerAll(handle, fake, several);

    expect([errors, input.value]).toEqual([[], 'xy']);
  });
});

describe('the list and the press defaults', () => {
  function setupList(): { list: HTMLElement; item: HTMLElement; handle: TwinHandle } {
    const list = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    list.append(item);
    document.body.append(list);
    const handle = attach(list, options({ part: 'list' }), createFakeTwin().twin);
    handles.push(handle);
    return { list, item, handle };
  }

  it('port: prevents the default of a pointerdown and a mousedown on an item, so the input keeps the focus', () => {
    const { item } = setupList();
    const pointerDown = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true });
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    item.dispatchEvent(pointerDown);
    item.dispatchEvent(mouseDown);
    expect([pointerDown.defaultPrevented, mouseDown.defaultPrevented]).toEqual([true, true]);
  });

  it('port: a click inside a link of an item reports its href before the click and its end after, and an anchor without href reports nothing', async () => {
    const list = document.createElement('div');
    const fake = createFakeTwin();
    for (const [name, href] of [['one', '#section'], ['two', '/somewhere'], ['three', null]] as const) {
      const item = document.createElement('div');
      item.setAttribute('role', 'option');
      const anchor = document.createElement('a');
      anchor.textContent = name;
      if (href !== null) {
        anchor.setAttribute('href', href);
      }
      item.append(anchor);
      list.append(item);
    }
    document.body.append(list);
    handles.push(attach(list, options({ part: 'list', open: true }), fake.twin));
    const anchors = [...list.querySelectorAll('a')];
    for (const anchor of anchors) {
      anchor.addEventListener('click', (event) => event.preventDefault());
      anchor.click();
    }
    expect(fake.reported<{ href: string | null }>('OnItemLinkPress').map((report) => report.href)).toEqual(['#section', '/somewhere']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.reported<{ href: string | null }>('OnItemLinkPress').map((report) => report.href)).toEqual(['#section', '/somewhere', null, null]);
  });

  it('port: a mouseup on a highlighted item the press did not start on clicks it, and one that started there does not', () => {
    const { item } = setupList();
    const clicks: string[] = [];
    item.addEventListener('click', () => clicks.push('click'));
    item.setAttribute('data-highlighted', '');
    item.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    expect(clicks).toEqual(['click']);
    item.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true }));
    item.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    expect(clicks).toEqual(['click']);
  });

  it("ComboboxList: the list's own Enter clicks the highlighted item for the keydown, and leaves the keydown alone without a highlight or while read-only", () => {
    const list = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    list.append(item);
    document.body.append(list);
    const fake = createFakeTwin();
    const handle = attach(list, options({ part: 'list', open: true }), fake.twin);
    handles.push(handle);
    const clicks: string[] = [];
    item.addEventListener('click', () => clicks.push('click'));
    const unhighlighted = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    list.dispatchEvent(unhighlighted);
    item.setAttribute('data-highlighted', '');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    list.dispatchEvent(enter);
    handle.update(options({ part: 'list', open: true, readOnly: true }));
    const readOnly = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    list.dispatchEvent(readOnly);
    expect([clicks, unhighlighted.defaultPrevented, enter.defaultPrevented, readOnly.defaultPrevented, fake.reported('OnSelectionEvent').length]).toEqual([['click'], false, true, false, 2]);
  });

  // Audit F8 (2026-12-01; CMB-KEY-13): ComboboxList.tsx:83-99 clicks the item at the store's active index, whatever its role,
  // so in grid mode the list's own Enter clicks the highlighted gridcell.
  it("port: in grid mode the list's own Enter clicks the highlighted gridcell", () => {
    const list = document.createElement('div');
    list.setAttribute('role', 'grid');
    const row = document.createElement('div');
    row.setAttribute('role', 'row');
    const cell = document.createElement('div');
    cell.setAttribute('role', 'gridcell');
    row.append(cell);
    list.append(row);
    document.body.append(list);
    const fake = createFakeTwin();
    handles.push(attach(list, options({ part: 'list', open: true }), fake.twin));
    const clicks: string[] = [];
    cell.addEventListener('click', () => clicks.push('click'));
    cell.setAttribute('data-highlighted', '');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    list.dispatchEvent(enter);
    expect([clicks, enter.defaultPrevented, fake.reported('OnSelectionEvent').length]).toEqual([['click'], true, 2]);
  });

  it('port: a mousedown on an input group outside the input prevents its default, so the input keeps the focus', () => {
    const group = document.createElement('div');
    const input = document.createElement('input');
    input.id = 'the-input';
    const icon = document.createElement('span');
    group.append(input, icon);
    document.body.append(group);
    handles.push(attach(group, options({ part: 'input-group', inputId: 'the-input' }), createFakeTwin().twin));
    const onIcon = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    const onInput = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    icon.dispatchEvent(onIcon);
    input.dispatchEvent(onInput);
    expect([onIcon.defaultPrevented, onInput.defaultPrevented]).toEqual([true, false]);
  });
});

describe('the popup', () => {
  function setupPopup(overrides: Partial<ComboboxOptions> = {}): { popup: HTMLElement; item: HTMLElement; input: HTMLInputElement } {
    const input = document.createElement('input');
    input.id = 'the-input';
    const popup = document.createElement('div');
    popup.tabIndex = -1;
    const list = document.createElement('div');
    list.id = 'the-list';
    const item = document.createElement('div');
    item.tabIndex = -1;
    list.append(item);
    popup.append(list);
    document.body.append(input, popup);
    handles.push(attach(popup, options({ part: 'popup', inputId: 'the-input', listId: 'the-list', ...overrides }), createFakeTwin().twin));
    return { popup, item, input };
  }

  it('port: focus landing on the popup or inside the list returns to the input, except after a touch open', () => {
    const results: boolean[] = [];
    for (const touchOpened of [false, true]) {
      for (const target of ['popup', 'item'] as const) {
        const parts = setupPopup({ touchOpened });
        parts[target].focus();
        results.push(document.activeElement === parts.input);
        document.body.replaceChildren();
      }
    }
    expect(results).toEqual([true, true, false, false]);
  });
});

describe('the trigger', () => {
  function setupTrigger(overrides: Partial<ComboboxOptions> = {}): { trigger: HTMLButtonElement; input: HTMLInputElement; fake: FakeTwin } {
    const trigger = document.createElement('button');
    trigger.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20, x: 0, y: 0, toJSON: () => ({}) });
    const input = document.createElement('input');
    input.id = 'the-input';
    const outside = document.createElement('div');
    outside.id = 'outside';
    document.body.append(trigger, input, outside);
    const fake = createFakeTwin();
    handles.push(attach(trigger, options({ part: 'trigger', inputId: 'the-input', insidePopup: true, ...overrides }), fake.twin));
    return { trigger, input, fake };
  }

  // ComboboxTrigger.test.tsx (CMB-API-43; PR 193 delta review B1): a disabled non-native trigger dispatches a native ArrowDown
  // and asks for no open; the trigger's keys are the module's, so the title runs at L3 (re-tagged 2026-11-11).
  it('ignores native keydown events on a disabled non-native trigger', () => {
    const trigger = document.createElement('div');
    trigger.setAttribute('aria-disabled', 'true');
    document.body.append(trigger);
    const fake = createFakeTwin();
    handles.push(attach(trigger, options({ part: 'trigger', disabled: true }), fake.twin));

    const arrow = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    trigger.dispatchEvent(arrow);

    expect([fake.reported('OnOpenRequest').length, arrow.defaultPrevented]).toEqual([0, false]);
  });

  function release(target: Element, clientX: number, clientY: number): void {
    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX, clientY }));
  }

  it('closes the popup when mouseup occurs outside the trigger bounds', () => {
    const { trigger, fake } = setupTrigger();
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    expect(fake.reported('OnCancelOpen')).toHaveLength(1);
  });

  it('keeps the popup open when mouseup remains near the trigger bounds', () => {
    const { trigger, fake } = setupTrigger();
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 104, 24);
    expect(fake.reported('OnCancelOpen')).toHaveLength(1);
  });

  it('closes the popup when the release is more than 5px outside the trigger bounds', () => {
    const { trigger, fake } = setupTrigger();
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 106, 10);
    expect(fake.reported('OnCancelOpen')).toHaveLength(1);
  });

  it('ignores a pending mouseup after the trigger unmounts', () => {
    const { trigger, fake } = setupTrigger();
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    trigger.remove();
    release(document.getElementById('outside')!, 300, 300);
    expect(fake.reported('OnCancelOpen')).toHaveLength(1);
  });

  it('port: a press while open, or with the input outside the popup, waits for no release', () => {
    const closed = setupTrigger();
    closed.trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    const open = setupTrigger({ open: true });
    open.trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    const outside = setupTrigger({ insidePopup: false });
    outside.trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    release(document.getElementById('outside')!, 300, 300);
    expect([closed.fake.reported('OnCancelOpen').length, open.fake.reported('OnCancelOpen').length, outside.fake.reported('OnCancelOpen').length]).toEqual([1, 0, 0]);
  });

  it('port: a focus move from the trigger into the popup is not a blur; one elsewhere is reported', () => {
    const { trigger, fake } = setupTrigger({ popupId: 'the-popup' });
    const popup = document.createElement('div');
    popup.id = 'the-popup';
    const inside = document.createElement('button');
    popup.append(inside);
    document.body.append(popup);
    trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: inside }));
    trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.getElementById('outside') }));
    expect(fake.reported('OnBlur')).toHaveLength(1);
  });

  it('port: ArrowDown or ArrowUp on the trigger asks for the open, stops the key and focuses the input', () => {
    const { trigger, input, fake } = setupTrigger({ insidePopup: false });
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    trigger.dispatchEvent(down);
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect([down.defaultPrevented, document.activeElement, fake.reported('OnOpenRequest').length]).toEqual([true, input, 2]);
  });

  // useButton.ts:116-119 returns from a disabled trigger's onKeyDown first (ADR 04 Amendments 2026-11-10, a disabled list
  // trigger handles no keys; final review F3).
  it('port: a disabled trigger handles no ArrowDown or ArrowUp', () => {
    const { trigger, fake } = setupTrigger({ insidePopup: false, disabled: true });
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    trigger.dispatchEvent(down);
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect([down.defaultPrevented, fake.reported('OnOpenRequest').length]).toEqual([false, 0]);
  });

  it('port: a mouse press focuses the input, and keeps the focus there when the input is outside the popup', () => {
    const { trigger, input } = setupTrigger({ insidePopup: false });
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    trigger.dispatchEvent(press);
    expect([document.activeElement, press.defaultPrevented]).toEqual([input, true]);
  });

  it('port: a touch press leaves the focus alone', () => {
    const { trigger } = setupTrigger({ insidePopup: false });
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    trigger.dispatchEvent(press);
    expect([document.activeElement, press.defaultPrevented]).toEqual([document.body, false]);
  });
});

describe('the input group and the chips', () => {
  function setupGroup(part: 'input-group' | 'chips', overrides: Partial<ComboboxOptions> = {}): { group: HTMLElement; input: HTMLInputElement; button: HTMLButtonElement; chips: HTMLElement; fake: FakeTwin } {
    const group = document.createElement('div');
    const input = document.createElement('input');
    input.id = 'the-input';
    const button = document.createElement('button');
    const chips = document.createElement('div');
    chips.id = 'the-chips';
    const chip = document.createElement('span');
    chips.append(chip);
    group.append(chips, input, button);
    document.body.append(group);
    const fake = createFakeTwin();
    handles.push(attach(group, options({ part, inputId: 'the-input', chipsId: 'the-chips', ...overrides }), fake.twin));
    return { group, input, button, chips, fake };
  }

  function press(target: Element): MouseEvent {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  // ADR 04 Amendments 2026-11-10: while C# holds a consumer onmousedown, the press asks `press` first, and a stop verdict
  // skips it (CMB-PTR-08's preventBaseUIHandler clause).
  it('port: with a C# mousedown handler the input group and the chips ask press first, and a stop verdict skips the press', () => {
    const results: unknown[] = [];
    for (const part of ['input-group', 'chips'] as const) {
      for (const [decides, verdict] of [[true, 'stop'], [true, 'run'], [false, 'stop']] as const) {
        const group = document.createElement('div');
        const input = document.createElement('input');
        input.id = 'the-input';
        group.append(input);
        document.body.append(group);
        const fake = createFakeTwin({ synchronous: true, verdict });
        handles.push(attach(group, options({ part, inputId: 'the-input', decidesPress: decides }), fake.twin));
        const event = press(group);
        results.push([part, decides, verdict, fake.decisions.map((decision) => decision.point), event.defaultPrevented, fake.reported('OnInputPress').length]);
        document.body.replaceChildren();
      }
    }
    expect(results).toEqual([
      ['input-group', true, 'stop', [PRESS_POINT], false, 0],
      ['input-group', true, 'run', [PRESS_POINT], true, 1],
      ['input-group', false, 'stop', [], true, 1],
      ['chips', true, 'stop', [PRESS_POINT], false, 0],
      ['chips', true, 'run', [PRESS_POINT], true, 1],
      ['chips', false, 'stop', [], true, 1],
    ]);
  });

  it('port: a press on the input group focuses the input and reports an input press', () => {
    const { group, input, fake } = setupGroup('input-group');
    const event = press(group);
    expect([event.defaultPrevented, document.activeElement, fake.reported('OnInputPress').length]).toEqual([true, input, 1]);
  });

  it('port: a press on an interactive element or inside the chips container of an input group is left alone', () => {
    const { group, button, chips, fake } = setupGroup('input-group');
    press(group);
    const onButton = press(button);
    const onChip = press(chips.firstElementChild!);
    expect([onButton.defaultPrevented, onChip.defaultPrevented, fake.reported('OnInputPress').length]).toEqual([false, false, 1]);
  });

  it('port: a press inside a shadow root under an interactive host of the input group is left alone', () => {
    const { group, fake } = setupGroup('input-group');
    press(group);
    const host = document.createElement('div');
    host.setAttribute('role', 'button');
    const inner = document.createElement('span');
    host.attachShadow({ mode: 'open' }).append(inner);
    group.append(host);
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
    inner.dispatchEvent(event);
    expect([event.defaultPrevented, fake.reported('OnInputPress').length]).toEqual([false, 1]);
  });

  it('port: a press on a disabled input group prevents its default and reports nothing', () => {
    const enabled = setupGroup('input-group');
    press(enabled.group);
    const disabled = setupGroup('input-group', { disabled: true });
    const event = press(disabled.group);
    expect([enabled.fake.reported('OnInputPress').length, event.defaultPrevented, disabled.fake.reported('OnInputPress').length]).toEqual([1, true, 0]);
  });

  it('port: a press on the chips container focuses the input and reports an input press', () => {
    const { chips, input, fake } = setupGroup('chips');
    const event = press(chips.firstElementChild!);
    expect([event.defaultPrevented, document.activeElement, fake.reported('OnInputPress').length]).toEqual([true, input, 1]);
  });
});

describe('the clear and chip remove buttons', () => {
  function setupButton(part: 'clear' | 'chip-remove', overrides: Partial<ComboboxOptions> = {}): { button: HTMLButtonElement; input: HTMLInputElement } {
    const button = document.createElement('button');
    const input = document.createElement('input');
    input.id = 'the-input';
    document.body.append(input, button);
    handles.push(attach(button, options({ part, inputId: 'the-input', ...overrides }), createFakeTwin().twin));
    return { button, input };
  }

  it('port: a mousedown on the clear button always prevents its default, disabled or without an input', () => {
    const results: boolean[] = [];
    for (const overrides of [{}, { disabled: true }, { inputId: null }]) {
      const { button } = setupButton('clear', overrides);
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      button.dispatchEvent(press);
      results.push(press.defaultPrevented);
      document.body.replaceChildren();
    }
    expect(results).toEqual([true, true, true]);
  });

  it('port: a click on the clear or a chip remove button moves the focus to the input, unless disabled or read-only', () => {
    const results: boolean[] = [];
    for (const part of ['clear', 'chip-remove'] as const) {
      for (const overrides of [{}, { disabled: true }, { readOnly: true }]) {
        const { button, input } = setupButton(part, overrides);
        button.focus();
        button.click();
        results.push(document.activeElement === input);
        document.body.replaceChildren();
      }
    }
    expect(results).toEqual([true, false, false, true, false, false]);
  });
});

describe('the chips keys', () => {
  type Three<T> = [T, T, T];

  function setupChips(overrides: Partial<ComboboxOptions> = {}, synchronous = false): { chips: HTMLElement; chip: Three<HTMLElement>; remove: Three<HTMLButtonElement>; input: HTMLInputElement; fake: FakeTwin; removeFakes: Three<FakeTwin> } {
    const chips = document.createElement('div');
    chips.id = 'the-chips';
    const chip: HTMLElement[] = [];
    const remove: HTMLButtonElement[] = [];
    const removeFakes: FakeTwin[] = [];
    for (const name of ['a', 'b', 'c']) {
      const element = document.createElement('div');
      element.id = 'chip-' + name;
      element.tabIndex = -1;
      const button = document.createElement('button');
      element.append(button);
      chips.append(element);
      chip.push(element);
      remove.push(button);
    }
    const input = document.createElement('input');
    input.id = 'the-input';
    document.body.append(chips, input);
    const fake = createFakeTwin();
    handles.push(attach(chips, options({ part: 'chips', inputId: 'the-input', chipIds: ['chip-a', 'chip-b', 'chip-c'], ...overrides }), fake.twin));
    remove.forEach((button) => {
      const removeFake = createFakeTwin({ synchronous });
      removeFakes.push(removeFake);
      handles.push(attach(button, options({ part: 'chip-remove', inputId: 'the-input', ...overrides }), removeFake.twin));
    });
    return { chips, chip: chip as Three<HTMLElement>, remove: remove as Three<HTMLButtonElement>, input, fake, removeFakes: removeFakes as Three<FakeTwin> };
  }

  function key(target: Element, name: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  // ComboboxChip.tsx:100-127 with mergeProps: the consumer's onKeyDown and onMouseDown run first, and preventBaseUIHandler()
  // skips the chip's own key handling and, through `baseUIHandlerPrevented`, the Chips' press (handleInputPress.ts:14-16). A
  // Chip with such a handler has its own handle, which asks `navigate` and `press` (settled by the orchestrator 2026-11-11,
  // option (a)); the chips container's listener runs after it in the bubble.
  function attachChipHandle(element: HTMLElement, synchronous: boolean, verdict: 'run' | 'stop'): FakeTwin {
    const chipFake = createFakeTwin({ synchronous, verdict });
    handles.push(attach(element, options({ part: CHIP_PART }), chipFake.twin));
    return chipFake;
  }

  it('port: a chip handle asks navigate for a key and press for a mousedown, and a stop verdict makes the chips skip their key and their press', () => {
    const { chip, input, fake } = setupChips();
    const chipFake = attachChipHandle(chip[1], true, 'stop');
    chip[1].focus();

    const enter = key(chip[1], 'Enter');
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    chip[1].dispatchEvent(press);

    expect([chipFake.decisions.map((decision) => decision.point), enter.defaultPrevented, press.defaultPrevented, document.activeElement === input, fake.reported('OnInputPress').length])
      .toEqual([[NAVIGATE_POINT, PRESS_POINT], false, false, false, 0]);
  });

  it('port: on Server a chip handle reports its key and its press, and the chips handle them', () => {
    const { chip, input } = setupChips();
    const chipFake = attachChipHandle(chip[1], false, 'run');
    chip[1].focus();

    const enter = key(chip[1], 'Enter');

    expect([chipFake.reported<{ type: string }>('OnChipEvent').map((event) => event.type), enter.defaultPrevented, document.activeElement === input]).toEqual([['keydown'], true, true]);
  });

  it('port: the arrow keys move the focus between the chips and out to the input, mirrored in RTL', () => {
    const { chip, input } = setupChips();
    chip[1].focus();
    key(chip[1], 'ArrowLeft');
    const afterPrevious = document.activeElement;
    key(chip[0], 'ArrowLeft');
    const afterFirst = document.activeElement;
    chip[1].focus();
    key(chip[1], 'ArrowRight');
    const afterNext = document.activeElement;
    key(chip[2], 'ArrowRight');
    expect([afterPrevious, afterFirst, afterNext, document.activeElement]).toEqual([chip[0], input, chip[2], input]);
  });

  it('port: in RTL, ArrowRight moves to the previous chip', () => {
    const { chip } = setupChips({ rtl: true });
    chip[1].focus();
    key(chip[1], 'ArrowRight');
    expect(document.activeElement).toBe(chip[0]);
  });

  it('port: Backspace or Delete on a chip reports its removal and moves the focus to the chip that takes its place', async () => {
    const { chip, fake } = setupChips();
    chip[1].focus();
    const backspace = key(chip[1], 'Backspace');
    const afterMiddle = document.activeElement;
    await fake.line.send(() => undefined);
    chip[2].focus();
    key(chip[2], 'Delete');
    expect([backspace.defaultPrevented, afterMiddle, document.activeElement]).toEqual([true, chip[2], chip[1]]);
    expect(fake.reported<{ chipId: string }>('OnRemove').map((report) => report.chipId)).toEqual(['chip-b', 'chip-c']);
  });

  // C#'s ids come round trips behind a removal (ADR 04 Amendments 2026-12-23): Base UI's next key meets the chips that are left.
  it('port: on Server a second Backspace or Delete on the chips passes over the chip whose removal is on its way', async () => {
    const { chip, fake } = setupChips();
    chip[2].focus();
    key(chip[2], 'Backspace');
    const afterLast = document.activeElement;
    key(chip[1], 'Backspace');
    const afterBoth = document.activeElement;
    const removed = fake.reported<{ chipId: string }>('OnRemove').map((report) => report.chipId);
    // An application that keeps the chips: once C# has answered they are chips as before.
    await fake.line.send(() => undefined);
    key(chip[0], 'ArrowRight');
    expect([afterLast, afterBoth, removed, document.activeElement]).toEqual([chip[1], chip[0], ['chip-c', 'chip-b'], chip[1]]);
  });

  // ADR 04 Amendments 2026-12-25, "chips without a key": Blazor writes the next values into the elements and takes the last one away.
  it("port: with chips without a @key the focus follows the value that takes a removed chip's place, and the next key is about it", async () => {
    const { chip, input, fake } = setupChips();
    const texts = ['Bern', 'Oslo', 'Lima'].map((name, index) => {
      const text = document.createTextNode(name);
      chip[index]!.append(text);
      return text;
    });
    chip[1].focus();
    key(chip[1], 'Delete');
    const atOnce = document.activeElement;
    texts[1]!.data = 'Lima';
    chip[2].remove();
    await Promise.resolve();
    const rendered = document.activeElement;
    // Before C#'s ids and its answer: the element shows a value whose removal nobody asked for.
    key(chip[1], 'Backspace');
    chip[1].remove();
    await Promise.resolve();

    expect([atOnce, rendered, document.activeElement]).toEqual([chip[2], chip[1], chip[0]]);
    expect(fake.reported<{ chipId: string; place: number }>('OnRemove').map(({ chipId, place }) => [chipId, place])).toEqual([['chip-b', 1], ['chip-b', 1]]);
    key(chip[0], 'Delete');
    expect(document.activeElement).toBe(input);
  });

  it('port: a focus the person has moved since a removal stays where it is when the page shows the removal', async () => {
    const { chip, input } = setupChips();
    chip[0].focus();
    key(chip[0], 'Delete');
    input.focus();
    chip[2].remove();
    await Promise.resolve();
    expect(document.activeElement).toBe(input);
  });

  // The review of 2026-12-29: the wait for the removal's render never ended where the application refused it.
  it.each([
    ['the application refused the removal', false],
    ['the removal is still on its way', true],
  ])('port: a chip takes no focus once the person has left the chips for the page: %s', async (_, renders) => {
    const { chip, fake, chips } = setupChips();
    chip[1].focus();
    key(chip[1], 'Delete');
    const atOnce = document.activeElement;
    if (!renders) {
      await fake.line.send(() => undefined);
      handles.at(-4)!.update(options({ part: 'chips', inputId: 'the-input', chipIds: ['chip-a', 'chip-b', 'chip-c'] }));
    }
    (atOnce as HTMLElement).blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    chip[2].remove();
    await Promise.resolve();

    expect([atOnce, chips.childElementCount, document.activeElement]).toEqual([chip[2], 2, document.body]);
  });

  // Chrome tells of the focus an element loses as it is taken away, while it is still in the page.
  it('port: a chip that Blazor takes away with the focus still hands it to the chip of the same value', { tags: ['coverage'] }, async () => {
    const { chip } = setupChips();
    ['Bern', 'Oslo', 'Lima'].forEach((name, index) => chip[index]!.append(name));
    chip[1].focus();
    key(chip[1], 'Delete');
    chip[1].lastChild!.textContent = 'Lima';
    chip[2].blur();
    chip[2].remove();
    await Promise.resolve();

    expect(document.activeElement).toBe(chip[1]);
  });

  it("port: a removal names its chip's place on the page, and none while the page shows a chip C# has not told it of", () => {
    const { chips, chip, remove, fake, removeFakes } = setupChips();
    chips.prepend(chip[2]);
    remove[0].click();
    const unknown = chip[0].cloneNode() as HTMLElement;
    unknown.id = 'chip-new';
    chips.prepend(unknown);
    remove[1].click();
    key(chip[2], 'Delete');

    const places = [...removeFakes, fake].flatMap((twin) => twin.reported<{ place?: number }>('OnRemove').map((report) => report.place));
    expect(places).toEqual([1, undefined, undefined]);
  });

  // The page shows an order the application gave the chips before C# has heard of it and sent it back.
  it("port: a chip key goes by the chips' order on the page, not by the last one C# sent", () => {
    const { chips, chip, input } = setupChips();
    chips.prepend(chip[2]!);

    chip[2]!.focus();
    key(chip[2], 'ArrowRight');
    expect(document.activeElement).toBe(chip[0]);
    key(chip[0], 'ArrowRight');
    key(chip[1], 'ArrowRight');

    expect(document.activeElement).toBe(input);
  });

  it('port: on Server the keys pass over a chip C# has named and the page does not show yet', () => {
    const { chips, chip } = setupChips({ chipIds: ['chip-a', 'chip-b', 'chip-c', 'chip-d'] });
    const input = document.getElementById('the-input') as HTMLInputElement;
    handles.push(createAttach(desktop)(input, options({ part: 'input', multiple: true, hasValue: true, chipsId: chips.id }), createFakeTwin().twin));
    input.focus();
    key(input, 'ArrowLeft');
    const last = document.activeElement;
    key(chip[2], 'ArrowRight');
    expect([last, document.activeElement]).toEqual([chip[2], input]);
  });

  it('port: Enter, Space and a printable key on a chip move the focus to the input; ArrowDown also asks for the open', () => {
    const { chip, input, fake } = setupChips();
    const focused: (Element | null)[] = [];
    for (const name of ['Enter', ' ', 'x', 'ArrowDown']) {
      chip[0].focus();
      key(chip[0], name);
      focused.push(document.activeElement);
    }
    expect(focused).toEqual([input, input, input, input]);
    expect(fake.reported('OnOpenRequest')).toHaveLength(1);
  });

  it('port: a disabled or read-only chips container ignores the chip keys', () => {
    const enabled = setupChips();
    enabled.chip[1].focus();
    key(enabled.chip[1], 'ArrowLeft');
    const moved = document.activeElement === enabled.chip[0];
    document.body.replaceChildren();
    const readOnly = setupChips({ readOnly: true });
    readOnly.chip[1].focus();
    key(readOnly.chip[1], 'ArrowLeft');
    expect([moved, document.activeElement === readOnly.chip[1], readOnly.fake.reported('OnRemove').length]).toEqual([true, true, 0]);
  });

  it('port: ArrowLeft at the start of the input moves the focus to the last chip', () => {
    const { chips, chip } = setupChips();
    const input = document.getElementById('the-input') as HTMLInputElement;
    handles.push(createAttach(desktop)(input, options({ part: 'input', multiple: true, hasValue: true, chipsId: chips.id }), createFakeTwin().twin));
    input.focus();
    const event = key(input, 'ArrowLeft');
    expect([event.defaultPrevented, document.activeElement]).toEqual([true, chip[2]]);
  });

  // The review of 2026-12-23: the chip whose removal the connection lost stayed passed over, so the next Delete was another chip's.
  it('port: a chip whose removal the connection lost takes the keys again', async () => {
    vi.useFakeTimers();
    try {
      const { chips, chip, fake } = setupChips();
      const input = document.getElementById('the-input') as HTMLInputElement;
      handles.push(createAttach(desktop)(input, options({ part: 'input', multiple: true, hasValue: true, chipsId: chips.id }), createFakeTwin().twin));
      chip[2].focus();
      fake.line.set('down');
      key(chip[2], 'Delete');
      const focused = [document.activeElement];
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(30_000);
      input.focus();
      key(input, 'ArrowLeft');
      focused.push(document.activeElement);

      expect(focused).toEqual([chip[1], chip[2]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('port: Backspace in an empty input reports the removal', () => {
    const { chips } = setupChips();
    const input = document.getElementById('the-input') as HTMLInputElement;
    const fake = createFakeTwin();
    handles.push(createAttach(desktop)(input, options({ part: 'input', multiple: true, hasValue: true, chipsId: chips.id }), fake.twin));
    key(input, 'Backspace');
    expect(fake.reported('OnRemove')).toHaveLength(1);
  });

  it('port: a chip remove button asks the remove point, reports on Server and stops the click by default', () => {
    const { remove, removeFakes } = setupChips();
    let bubbled = 0;
    document.body.addEventListener('click', () => bubbled++);
    remove[1].click();
    const enter = key(remove[2], 'Enter');
    expect(removeFakes.map((twin) => twin.reported('OnRemove').length)).toEqual([0, 1, 1]);
    expect([bubbled, enter.defaultPrevented]).toEqual([0, true]);
  });

  it('port: on WebAssembly the remove point runs in C# and its verdict decides the propagation', () => {
    const { remove, removeFakes } = setupChips({}, true);
    let bubbled = 0;
    document.body.addEventListener('click', () => bubbled++);
    remove[0].click();
    expect([removeFakes[0].decisions.length, removeFakes[0].reported('OnRemove').length, bubbled]).toEqual([1, 0, 1]);
  });
});

// The audit of 2026-12-01 (Combobox F3; ADR 01's row of a popup element the opening render creates): on Server the popup
// list's handle attaches after the render that shows the list, while Base UI's list mounts in the open's commit. An Enter
// pressed on the open input meanwhile waits with the keys the list holds, in their order, prevented so the form does not
// submit ahead of the selection: it clicks the item the held arrow highlights, and without a highlight it closes and submits
// the form the way the browser would have once the list attaches.
describe('an Enter before the popup list attaches (port)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
  });

  function setupList(closed: { session: NonNullable<ListHarnessOptions['session']> } | null = null, attaches = true): { harness: ListHarness; input: TwinHandle; form: HTMLFormElement; fake: FakeTwin; clicks: string[]; submits: () => number } {
    const form = document.createElement('form');
    const submit = document.createElement('button');
    submit.type = 'submit';
    form.append(submit);
    document.body.append(form);
    let submitted = 0;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitted += 1;
    });
    const harness = createListHarness({ reference: 'input', floatingRole: 'listbox', items: ['one', 'two'], list: { virtual: true, focusItemOnOpen: false }, container: form, attaches: () => attaches, ...closed });
    const fake = createFakeTwin();
    // The input names its list, as C# renders the List part's id; the open's render shows it before its handle attaches.
    const input = createAttach(desktop)(harness.reference, options(closed ? { open: false } : { open: true, listId: `${harness.popup.token}-floating` }), fake.twin);
    handles.push(input);
    cleanups.push(() => harness.dispose());
    const clicks: string[] = [];
    const recordClick = (event: MouseEvent): void => {
      clicks.push((event.target as Element).id);
    };
    document.addEventListener('click', recordClick);
    cleanups.push(() => document.removeEventListener('click', recordClick));
    return { harness, input, form, fake, clicks, submits: () => submitted };
  }

  function keyDown(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  }

  it('port: an Enter on the open input before the list attaches waits for the held arrow and clicks the item it highlights, so the form does not submit', () => {
    const { harness, fake, clicks, submits } = setupList();
    harness.reference.focus();
    // C# commits the open and renders the list; the list's handle attaches a round trip later.
    harness.popup.setOpen(true, 'none');
    harness.showList();
    keyDown(harness.reference, 'ArrowDown');
    const enter = keyDown(harness.reference, 'Enter');
    expect([enter.defaultPrevented, fake.reported('OnEnterClose').length, clicks]).toEqual([true, 0, []]);

    harness.setOpen(true);

    expect([clicks, fake.reported('OnSelectionEvent').length, fake.reported('OnEnterClose').length, submits()]).toEqual([[harness.item(0).id], 2, 0, 0]);
  });

  // The review of the scenario suite, 2026-12-16: the keys after the ArrowDown that opens the list come inside the request's
  // round trip, while C# and the session still say it is closed; the Enter was lost, or submitted the form.
  it.each([true, false])('port: an ArrowDown and an Enter pressed while the open awaits C# wait for its list (shown: %s)', async (shown) => {
    let hold = true;
    const { harness, input, fake, clicks, submits } = setupList({ session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
    // The request's commit has not arrived yet, so C# has not answered it either.
    harness.popup.answering = false;
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    const asked = harness.popup.changes.length;
    const held = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'Enter')];
    expect([held.map((event) => event.defaultPrevented), harness.popup.changes.length, submits(), clicks]).toEqual([[true, true], asked, 0, []]);

    hold = false;
    input.update(options({ open: true, listId: shown ? `${harness.popup.token}-floating` : null }));
    harness.setOpen(true, 'list-navigation');
    if (shown) {
      await vi.waitFor(() => expect(clicks).toEqual([harness.item(0).id]));
    }
    // A popup that shows no list is left open: it did not exist when the Enter was pressed.
    expect([fake.reported('OnEnterClose').length, submits(), clicks.length]).toEqual([0, 0, shown ? 1 : 0]);
  });

  it('port: an Enter on the open input before the list attaches, with nothing highlighted once it attaches, closes and submits the form then', () => {
    const { harness, fake, clicks, submits } = setupList();
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    harness.showList();
    const enter = keyDown(harness.reference, 'Enter');
    expect([enter.defaultPrevented, fake.reported('OnEnterClose').length, submits()]).toEqual([true, 0, 0]);

    harness.setOpen(true);

    expect([fake.reported('OnEnterClose').length, submits(), clicks.filter((id) => id.includes('item'))]).toEqual([1, 1, []]);
  });

  // The second review of the fixes, 2026-12-16: an application hides a list without items, as Base UI's form handbook does with
  // `data-empty:hidden`. No batch shows that one, so its keys were held for the whole bound, on WebAssembly too.
  it('port: an Enter on an open input whose list the application hides closes at once', { tags: ['coverage'] }, () => {
    const { harness, fake } = setupList();
    harness.reference.focus();
    harness.setOpen(true);
    harness.floating!.style.display = 'none';

    const enter = keyDown(harness.reference, 'Enter');

    expect([enter.defaultPrevented, fake.reported('OnEnterClose').length]).toEqual([false, 1]);
  });

  // The review of 2026-12-01: only a list the open rendered is waited for. A popup that renders no List part, or a list not
  // in the document, has no attach coming, so the Enter closes at once and the keydown stays the form's. A coverage title:
  // f4c9e647 held nothing, so it passes there; it is red against this branch's first hold, which waited for any list.
  it('port: an Enter on an open input whose popup renders no list closes at once and leaves the keydown to the form', { tags: ['coverage'] }, () => {
    const { harness, fake } = setupList();
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');

    const enter = keyDown(harness.reference, 'Enter');

    expect([enter.defaultPrevented, fake.reported('OnEnterClose').length]).toEqual([false, 1]);
  });

  // The review of 2026-12-01: an attach that never comes (a lost one) does not hold the Enter for ever. After the bound the
  // held keys run as they would have on the unattached list: the Enter closes and submits the form.
  it('port: a held Enter whose list never attaches closes and submits the form once the bound of five seconds has passed', async () => {
    vi.useFakeTimers();
    try {
      const { harness, fake, submits } = setupList(null, false);
      harness.reference.focus();
      harness.popup.setOpen(true, 'none');
      harness.showList();
      const enter = keyDown(harness.reference, 'Enter');
      await vi.advanceTimersByTimeAsync(4_999);
      expect([enter.defaultPrevented, fake.reported('OnEnterClose').length, submits()]).toEqual([true, 0, 0]);

      await vi.advanceTimersByTimeAsync(1);

      expect([fake.reported('OnEnterClose').length, submits()]).toEqual([1, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  // The review of 2026-12-01: the default button is the first submit button the form owns in tree order, an image input
  // included, which `form.elements` leaves out.
  it('port: implicit submission clicks the form\'s default button when it is an image input', () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    const image = document.createElement('input');
    image.type = 'image';
    const button = document.createElement('button');
    button.type = 'submit';
    form.append(input, image, button);
    document.body.append(form);
    const clicked: string[] = [];
    image.addEventListener('click', (event) => {
      event.preventDefault();
      clicked.push('image');
    });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      clicked.push('button');
    });

    submitImplicitly(input);

    expect(clicked).toEqual(['image']);
  });
});

// The review's finding 1 (ADR 04 Amendments 2026-12-21): Base UI's popup is mounted from the commit of the arrow key or press
// that opens it. On Server C# sends the input's own update, which says so, once the open's render is done: two round trips
// after the key. An Escape meanwhile is the open popup's in Base UI and closes it; it ran the closed Escape's clear (CMB-KEY-05),
// and the value went.
describe('an Escape on the popup C# opened again (port)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
  });

  // A closed input with a value, its last update from the close: unmounted, and no list to name.
  function setup(session: NonNullable<ListHarnessOptions['session']> = {}, keepMounted = false): { harness: ListHarness; input: HTMLInputElement; handle: TwinHandle; fake: FakeTwin } {
    const harness = createListHarness({ reference: 'input', floatingRole: 'listbox', items: ['apple', 'banana'], itemAttributes: () => ({ role: 'option' }), list: { virtual: true, focusItemOnOpen: false }, session, keepMounted });
    cleanups.push(() => harness.dispose());
    const input = harness.reference as HTMLInputElement;
    input.value = 'banana';
    input.setAttribute('aria-expanded', 'false');
    const fake = createFakeTwin();
    const handle = createAttach(desktop)(input, options({ open: false, mounted: false, hasValue: true }), fake.twin);
    handles.push(handle);
    input.focus();
    return { harness, input, handle, fake };
  }

  function keyDown(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  }

  it('port: on Server an Escape behind the arrow key whose open awaits C# clears nothing', () => {
    // The request's commit has not arrived yet, so C# has not answered it either.
    const { harness, input, fake } = setup({ onOpenChange: (open, details) => (open ? details.cancel() : undefined) });
    harness.popup.answering = false;
    keyDown(input, 'ArrowDown');

    keyDown(input, 'Escape');

    // The close is the open popup's; the input asks for no clear.
    expect([harness.popup.changes.map(({ open }) => open), fake.reported('OnClear').length]).toEqual([[true], 0]);
  });

  it('port: on Server an Escape while the page shows the popup C# opened, before the input\'s update says so, clears nothing', () => {
    const { harness, input, fake } = setup();
    // The open's render: the session's open, the list, the input's `aria-expanded`; not yet the input's update.
    harness.setOpen(true);
    input.setAttribute('aria-expanded', 'true');

    keyDown(input, 'Escape');

    expect(fake.reported('OnClear')).toHaveLength(0);
  });

  // The review of the issue 541, 544 and 545 fixes (2026-12-21): in Base UI a typed text opens the popup in its own commit, so an
  // Escape right after it closes that popup. On Server the popup an earlier text opened can still be on the page, closing after
  // an earlier Escape: the Escape went to it, the text's open came after it, and b, Escape, Backspace, l, Escape and Enter
  // chose Oslo where WebAssembly submits the form. It is the Escape before the typed open arrived (the Autocomplete audit's F3).
  it('port: on Server an Escape behind a typed text whose open awaits C#, while an earlier popup is still closing, is left to C#', () => {
    const { harness, input, handle, fake } = setup({}, true);
    const listId = `${harness.popup.token}-floating`;
    harness.setOpen(true);
    input.setAttribute('aria-expanded', 'true');
    handle.update(options({ open: true, mounted: true, hasValue: true, listId }));
    // The earlier Escape's close: the session is closed, the popup still on the page for its exit.
    harness.setOpen(false);
    input.setAttribute('aria-expanded', 'false');
    handle.update(options({ open: false, mounted: true, hasValue: true, listId }));
    const mounted = document.getElementById(listId) !== null;
    typeInto(input, 'l');

    keyDown(input, 'Escape');

    expect([mounted, fake.reported<{ pendingOpen?: boolean }>('OnClear').map((request) => request.pendingOpen)]).toEqual([true, [true]]);
  });

  // CMB-KEY-05 stays: once the page shows the popup closed, the Escape is the closed one's, before the input's update too.
  it('port: on Server an Escape once the page shows the popup closed again clears, the input\'s update still on its way', { tags: ['coverage'] }, () => {
    const { harness, input, handle, fake } = setup();
    harness.setOpen(true);
    input.setAttribute('aria-expanded', 'true');
    handle.update(options({ open: true, mounted: true, hasValue: true, listId: `${harness.popup.token}-floating` }));
    harness.setOpen(false);
    input.setAttribute('aria-expanded', 'false');

    keyDown(input, 'Escape');

    expect(fake.reported('OnClear')).toHaveLength(1);
  });

  // The comparison with WebAssembly, `l E E`: the first Escape takes back the open of the text, and the page shows that open before C# has
  // run it. The second one closed the popup once more, and cleared nothing.
  it('port: on Server a second Escape behind one before the typed open waits for its close, then clears', async () => {
    const { harness, input, handle, fake } = setup();
    const list = document.createElement('div');
    list.id = `${harness.popup.token}-floating`;
    document.body.append(list);
    cleanups.push(() => list.remove());
    typeInto(input, 'l');
    keyDown(input, 'Escape');
    const heard: string[] = [];
    input.addEventListener('keydown', (event) => heard.push(event.key));
    keyDown(input, 'Escape');
    harness.setOpen(true);
    input.setAttribute('aria-expanded', 'true');
    handle.update(options({ open: true, mounted: true, hasValue: true, listId: list.id }));
    await new Promise((resolve) => setTimeout(resolve, 40));
    const whileOpen = [...heard];

    const keyAck = fake.reported<{ number: number }>('OnClear')[0]!.number;
    harness.setOpen(false);
    input.setAttribute('aria-expanded', 'false');
    list.remove();
    answerAll(handle, fake, { open: false, mounted: false, hasValue: true, listId: list.id, value: 'Bern', valueRevision: 1, inputAck: 1, keyAck });

    await vi.waitFor(() => {
      expect([whileOpen, heard, fake.reported<{ pendingOpen?: boolean }>('OnClear').map((clear) => clear.pendingOpen === true)]).toEqual([[], ['Escape'], [true, false]]);
    });
  });

  // ADR 04 Amendments 2026-12-25, "an Escape behind a text that matches nothing": Base UI lets it through to the popup around, which only C#
  // knows. The Escape closed the list alone, and the next one cleared the value.
  it.each([
    ['in a popup, where nothing may match', true, 'passes', true, true, 'l'],
    ['in a popup, where nothing may match, on the list that shows', true, 'passes', false, true, 'l'],
    ['in a popup, where nothing matched the text before, now empty', true, 'passes', false, true, ''],
    ['in a popup, where an empty state would show', true, null, true, false, 'l'],
    ['on the page', false, 'passes', true, false, 'l'],
  ] as const)('port: on Server an Escape behind a text waits for what the text matches: %s', async (_, inPopup, unmatched, opens, waits, text) => {
    const { harness, input, handle, fake } = setup();
    if (inPopup) {
      const around = createPopupHarness({ open: true });
      cleanups.push(() => around.dispose());
      harness.popup.attachSession({ session: { parentToken: around.token } });
    }
    const list = document.createElement('div');
    list.id = `${harness.popup.token}-floating`;
    document.body.append(list);
    cleanups.push(() => list.remove());
    const show = (): void => {
      harness.setOpen(true);
      input.setAttribute('aria-expanded', 'true');
    };
    if (!opens) {
      show();
    }
    handle.update(options({ open: !opens, mounted: !opens, hasValue: true, listId: list.id, unmatched }));
    typeInto(input, text);
    const heard: string[] = [];
    input.addEventListener('keydown', (event) => heard.push(event.key));
    keyDown(input, 'Escape');
    show();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(heard).toEqual(waits ? [] : ['Escape']);

    answerAll(handle, fake, { open: true, mounted: true, hasValue: true, listId: list.id, unmatched, value: text, valueRevision: 1, inputAck: 1 });
    await vi.waitFor(() => {
      expect(heard).toEqual(['Escape']);
    });
    expect(fake.reported('OnClear').length).toBe(waits || !opens ? 0 : 1);
  });

  // In Base UI a key behind that Escape meets what the two closes leave: the Dialog's trigger, from which a Tab goes on.
  it.each([
    ['an Enter', 'Enter'],
    ['a Tab', 'Tab'],
  ])('port: on Server %s behind an Escape that waits for what the text matches waits with it, and runs once both popups are gone', async (_, key) => {
    vi.useFakeTimers();
    try {
      const around = createPopupHarness({ open: true, deferred: true });
      const popup = createPopupHarness({ open: true, deferred: true });
      cleanups.push(() => popup.dispose(), () => around.dispose());
      around.attachSession({ session: { dismiss: {}, mounted: true } });
      popup.attachSession({ session: { dismiss: { bubblesEscapeKey: true }, mounted: true, parentToken: around.token } });
      const trigger = document.createElement('button');
      const dialog = document.createElement('div');
      const input = document.createElement('input');
      const floating = document.createElement('div');
      dialog.append(input);
      document.body.append(trigger, dialog, floating);
      around.attachFloating(dialog);
      popup.attachTrigger(input);
      popup.attachFloating(floating);
      const state: Partial<ComboboxOptions> = { open: true, mounted: true, hasValue: true, unmatched: 'passes' };
      const fake = createFakeTwin();
      const handle = createAttach(desktop)(input, options(state), fake.twin);
      handles.push(handle);
      input.focus();
      const heard: string[] = [];
      input.addEventListener('keydown', (event) => heard.push(`${event.key}@input`));
      trigger.addEventListener('keydown', (event) => heard.push(`${event.key}@trigger`));
      typeInto(input, 'l');
      keyDown(input, 'Escape');
      const behind = keyDown(input, key);
      expect([behind.defaultPrevented, heard]).toEqual([true, []]);

      // C# has said what the text matches: nothing, so the Escape closes both.
      answerAll(handle, fake, { ...state, value: 'l', valueRevision: 1, inputAck: 1 });
      await vi.advanceTimersByTimeAsync(50);
      const beforeCloses = [...heard];
      popup.runRequests();
      around.runRequests();
      await vi.advanceTimersByTimeAsync(50);
      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      around.updateSession({ session: { mounted: false } });
      dialog.remove();
      trigger.focus();
      await vi.advanceTimersByTimeAsync(50);

      expect([beforeCloses, popup.open, around.open, heard]).toEqual([['Escape@input'], false, false, ['Escape@input', `${key}@trigger`]]);
    } finally {
      vi.useRealTimers();
    }
  });

  // The comparison with WebAssembly, `l D N E T`: the close of the choice was on the page and its popup's unmount not, so the Escape was
  // that popup's, and closed and cleared nothing.
  it('port: on Server an Escape behind a close that has come waits until the popup has gone, then clears', { tags: ['coverage'] }, async () => {
    const { harness, input, handle, fake } = setup();
    const list = document.createElement('div');
    list.id = `${harness.popup.token}-floating`;
    document.body.append(list);
    harness.setOpen(true);
    input.setAttribute('aria-expanded', 'true');
    handle.update(options({ open: true, mounted: true, hasValue: true, listId: list.id }));
    harness.setOpen(false);
    input.setAttribute('aria-expanded', 'false');

    keyDown(input, 'Escape');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.reported('OnClear')).toHaveLength(0);

    list.remove();
    handle.update(options({ open: false, mounted: false, hasValue: true, listId: list.id, keyAck: fake.reported<{ number: number }>('OnKeysWait').at(-1)!.number }));
    await vi.waitFor(() => {
      expect(fake.reported('OnClear')).toHaveLength(1);
    });
  });
});

// The Combobox audit's F6 (ADR 01's row "CMB-FOC-03, CMB-API-51, AUT-FOC-01", amended 2026-12-02): Base UI focuses the input
// inside the popup in the open's commit (FloatingFocusManager's initial focus), so the keys typed right after a Trigger press
// go into it. The port's input exists once C#'s open renders; meanwhile the trigger keeps those keys and replays them into
// the input once it takes the focus, as the keydowns and the text edits typing makes.
describe('keys typed before the popup input takes the focus (port)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  interface Opened {
    popup: HTMLElement;
    input: HTMLInputElement;
    inputFake: FakeTwin;
  }

  function setup(overrides: Partial<ComboboxOptions> = {}): { trigger: HTMLButtonElement; handle: TwinHandle; fake: FakeTwin; open: () => Opened; seen: string[] } {
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    trigger.setAttribute('aria-expanded', 'false');
    const outside = document.createElement('button');
    outside.id = 'outside';
    document.body.append(trigger, outside);
    // The trigger's `interactions` handle, which C# attaches first: its press requests the open; C# has not answered.
    const session = createPopupHarness({ commit: false });
    cleanups.push(() => session.dispose());
    session.attachSession();
    session.attachTrigger(trigger, { trigger: { click: { event: 'mousedown' } } });
    const fake = createFakeTwin();
    const handle = attach(trigger, options({ part: 'trigger', insidePopup: true, ...overrides }), fake.twin);
    handles.push(handle);
    // Every keydown that reaches the document, by its target: a kept key is stopped on the trigger.
    const seen: string[] = [];
    const onKey = (event: KeyboardEvent): void => {
      seen.push(`${(event.target as Element).id}:${event.key}`);
    };
    document.addEventListener('keydown', onKey);
    cleanups.push(() => document.removeEventListener('keydown', onKey));
    // C#'s open: the popup with its input renders, the trigger names it, and the input's handle attaches.
    const open = (): Opened => {
      const popup = document.createElement('div');
      popup.id = 'popup';
      popup.setAttribute('role', 'dialog');
      const input = document.createElement('input');
      input.id = 'input';
      popup.append(input);
      document.body.append(popup);
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', 'popup');
      const inputFake = createFakeTwin();
      handles.push(createAttach(desktop)(input, options({ insidePopup: true, open: true, mounted: true, popupId: 'popup' }), inputFake.twin));
      return { popup, input, inputFake };
    };
    return { trigger, handle, fake, open, seen };
  }

  function press(trigger: HTMLElement, pointerType = 'mouse'): void {
    trigger.focus();
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  }

  function key(target: Element, name: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true, ...init });
    target.dispatchEvent(event);
    target.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true, composed: true, ...init }));
    return event;
  }

  const texts = (fake: FakeTwin): Array<[string, boolean]> => fake.reported<ComboboxInputChange>('OnInputChange').map((change) => [change.text, change.typed]);

  it('port: keys typed on the trigger while its press asks for the open are kept, and typed into the popup input once it takes the focus', async () => {
    const { trigger, open, seen } = setup();
    press(trigger);
    const kept = ['a', 'p', 'p'].map((name) => key(trigger, name));
    expect([kept.map((event) => event.defaultPrevented), seen]).toEqual([[true, true, true], []]);

    const { input, inputFake } = open();
    input.focus();
    await Promise.resolve();

    expect([input.value, texts(inputFake), seen]).toEqual([
      'app',
      [
        ['a', true],
        ['ap', true],
        ['app', true],
      ],
      ['input:a', 'input:p', 'input:p'],
    ]);
  });

  it('port: the kept keys replay in order: Backspace and Delete edit the text, Home and ArrowDown reach the input, and a key its handler prevents types nothing', async () => {
    const { trigger, open, seen } = setup();
    press(trigger);
    for (const name of ['b', 'x', 'Backspace', 'q', 'a', 'Home', 'Delete', 'ArrowDown']) {
      key(trigger, name);
    }

    const { input, inputFake } = open();
    input.addEventListener('keydown', (event) => {
      if (event.key === 'q') {
        event.preventDefault();
      }
    });
    input.focus();
    await Promise.resolve();

    // The input's Home moves the caret to the start and stops (CMB-KEY-06), so the Delete after it removes the first letter.
    expect([input.value, texts(inputFake).map(([text]) => text), seen]).toEqual([
      'a',
      ['b', 'bx', 'b', 'ba', 'a'],
      ['input:b', 'input:x', 'input:Backspace', 'input:q', 'input:a', 'input:Delete', 'input:ArrowDown'],
    ]);
  });

  // The complete run of 2026-12-30: with the trigger's own handle attached first, it began to keep keys at the arrow that waits for the list's script,
  // and kept that same arrow when it came again: the popup opened after the bound's 5 s.
  it.each([
    ['the trigger\'s own handle', true],
    ['its `interactions` handle', false],
  ])('port: an arrow that waits for the list\'s script opens the popup once the script has come, and the letter behind it goes into the input (%s attached first)', async (_title, ownFirst) => {
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    trigger.setAttribute('aria-expanded', 'false');
    document.body.append(trigger);
    const session = createPopupHarness({ commit: false });
    cleanups.push(() => session.dispose());
    session.attachSession();
    const fake = createFakeTwin();
    const attachOwn = (): void => void handles.push(attach(trigger, options({ part: 'trigger', insidePopup: true }), fake.twin));
    if (ownFirst) {
      attachOwn();
    }
    session.attachTrigger(trigger, { trigger: { click: { event: 'mousedown' }, list: true, field: true } });
    if (!ownFirst) {
      attachOwn();
    }
    trigger.focus();
    expect([key(trigger, 'ArrowUp').defaultPrevented, key(trigger, 'a').defaultPrevented, fake.reported('OnOpenRequest')]).toEqual([true, true, []]);

    noteListTrigger(trigger, () => false);
    await vi.waitFor(() => {
      expect(fake.reported('OnOpenRequest')).toHaveLength(1);
    });
    const popup = document.createElement('div');
    popup.id = 'popup';
    const input = document.createElement('input');
    popup.append(input);
    document.body.append(popup);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', 'popup');
    input.focus();
    await vi.waitFor(() => {
      expect(input.value).toBe('a');
    });
  });

  // A root with no Input renders the popup alone, and its initial focus lands on the popup element (CMB-API-51's default
  // with no input): Base UI's keys go there, so an Escape typed in the window reaches the dismissal from the popup.
  it('port: with no input in the popup, the kept keys go to the popup element that takes the focus', async () => {
    const { trigger, seen } = setup();
    press(trigger);
    const kept = key(trigger, 'Escape');

    const popup = document.createElement('div');
    popup.id = 'popup';
    popup.tabIndex = -1;
    document.body.append(popup);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', 'popup');
    popup.focus();
    await Promise.resolve();

    expect([kept.defaultPrevented, seen]).toEqual([true, ['popup:Escape']]);
  });

  it('port: a modifier alone, an input method key and a shortcut pass through while the trigger keeps the keys around them', async () => {
    const { trigger, open } = setup();
    press(trigger);
    const passed = [key(trigger, 'Shift', { shiftKey: true }), key(trigger, 'Process', { isComposing: true }), key(trigger, 'c', { metaKey: true })];
    const kept = key(trigger, 'A', { shiftKey: true });

    const { input } = open();
    input.focus();
    await Promise.resolve();

    expect([passed.map((event) => event.defaultPrevented), kept.defaultPrevented, input.value]).toEqual([[false, false, false], true, 'A']);
  });

  // ADR 04 Amendments 2026-12-24, "a Tab or a press behind the keys a Combobox's trigger keeps": they acted at once and the keys were
  // dropped, a choice among them included.
  it('port: a Tab behind the kept keys comes behind them, and the keys after it go where it leads', async () => {
    const { trigger, open } = setup();
    press(trigger);
    const kept = ['l', 'Tab', 'x'].map((name) => key(trigger, name));
    expect(kept.map((event) => event.defaultPrevented)).toEqual([true, true, true]);

    const { input, popup } = open();
    const next = document.createElement('input');
    popup.after(next);
    input.focus();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([input.value, next.value, document.activeElement]).toEqual(['l', 'x', next]);
  });

  it.each(['page', 'trigger'] as const)('port: a press on the %s behind the kept keys comes behind them', async (where) => {
    const { trigger, open } = setup();
    const target = where === 'trigger' ? trigger : document.getElementById('outside')!;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    cleanups.push(() => {
      delete (document as Partial<Document>).elementFromPoint;
    });
    press(trigger);
    key(trigger, 'l');
    const heard: string[] = [];
    let input: HTMLInputElement | null = null;
    target.addEventListener('mousedown', () => heard.push(`mousedown behind "${input?.value}"`));

    const base: PointerEventInit = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
    for (const event of [new PointerEvent('pointerdown', base), new MouseEvent('mousedown', base), new PointerEvent('pointerup', base), new MouseEvent('mouseup', base), new MouseEvent('click', base)]) {
      target.dispatchEvent(event);
    }
    // C# opens the popup before the next frame, in which the harness would answer the trigger's press.
    expect(heard).toEqual([]);

    ({ input } = open());
    input.focus();
    await vi.waitFor(() => expect(heard).toEqual(['mousedown behind "l"']));
  });

  it('port: a focus move out of the popup, or a close after the open drops the kept keys', async () => {
    const results: Array<[boolean, string]> = [];
    for (const leave of ['focus', 'close'] as const) {
      const { trigger, handle, open } = setup();
      press(trigger);
      const kept = key(trigger, 'a');
      if (leave === 'focus') {
        document.getElementById('outside')!.focus();
      } else {
        // C#'s updates: the open, then a close (an outside press, say) before the input took the focus.
        handle.update(options({ part: 'trigger', insidePopup: true, open: true }));
        handle.update(options({ part: 'trigger', insidePopup: true, open: false }));
      }
      const { input } = open();
      input.focus();
      await Promise.resolve();
      results.push([kept.defaultPrevented, input.value]);
      document.body.replaceChildren();
    }

    expect(results).toEqual([
      [true, ''],
      [true, ''],
    ]);
  });

  it('port: a keyboard activation of the trigger and its ArrowDown ask for the open, so the keys after them are kept too', async () => {
    const results: string[] = [];
    for (const opener of ['click', 'arrow'] as const) {
      const { trigger, open } = setup();
      trigger.focus();
      if (opener === 'click') {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
      } else {
        key(trigger, 'ArrowDown');
      }
      key(trigger, 'o');
      key(trigger, 'k');
      const { input } = open();
      input.focus();
      await Promise.resolve();
      results.push(input.value);
      document.body.replaceChildren();
    }

    expect(results).toEqual(['ok', 'ok']);
  });

  // ADR 04 Amendments 2026-12-01 (the effective open state): C# answers every trigger request it ran, `Ran` in the session's
  // options. A press whose open C# ran without opening (the consumer canceled it) leaves the focus on the trigger, where Base
  // UI's keys go at once (its closed typeahead, CMB-KEY-12; ArrowDown's open): the kept keys run there at the answer.
  it('port: keys kept after a press whose open C# runs without opening run on the trigger at its answer', async () => {
    // useClick's mousedown path requests the open in the next frame (FLT-PTR-02), which the test runs by hand.
    let frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const popup = createPopupHarness({ commit: false });
    cleanups.push(() => {
      popup.dispose();
      resetInteractionsForTest();
      vi.unstubAllGlobals();
    });
    popup.attachSession();
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    trigger.setAttribute('aria-expanded', 'false');
    document.body.append(trigger);
    // C# attaches the trigger's `interactions` handle before its `combobox` handle.
    popup.attachTrigger(trigger, { trigger: { click: { event: 'mousedown' } } });
    const fake = createFakeTwin();
    handles.push(attach(trigger, options({ part: 'trigger', insidePopup: true }), fake.twin));
    const seen: string[] = [];
    const onKey = (event: KeyboardEvent): void => {
      seen.push(`${(event.target as Element).id}:${event.key}`);
    };
    document.addEventListener('keydown', onKey);
    cleanups.push(() => document.removeEventListener('keydown', onKey));

    press(trigger);
    const kept = key(trigger, 'b');
    const pending = frames;
    frames = [];
    pending.forEach((callback) => callback(0));
    const request = popup.requests.find((sent) => sent.method === 'OnPress')?.payload.request as number;
    expect([kept.defaultPrevented, seen, typeof request]).toEqual([true, [], 'number']);

    // C#'s answer: the request ran, and the popup stays closed.
    popup.updateSession({ session: { open: false, ran: request } });

    expect(seen).toEqual(['trigger:b']);
  });

  // The independent review of the follow-up: the watch is bound to the request the press made, not to the next number the
  // page draws. Here the press reopens while the close an earlier press asked for is still on its way (C# rendered the close,
  // so the trigger shows the popup closed, but has not answered it); C# answers both, and only the reopen's answer ends the
  // keeping.
  it('port: a press while a close is in flight keeps the keys and runs them on the trigger at the answer to its own request', () => {
    const popup = createPopupHarness({ commit: false });
    cleanups.push(() => popup.dispose());
    popup.attachSession();
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    trigger.setAttribute('aria-expanded', 'false');
    document.body.append(trigger);
    popup.attachTrigger(trigger, { trigger: { click: { event: 'mousedown' } } });
    const fake = createFakeTwin();
    handles.push(attach(trigger, options({ part: 'trigger', insidePopup: true }), fake.twin));
    const seen: string[] = [];
    const onKey = (event: KeyboardEvent): void => {
      seen.push(`${(event.target as Element).id}:${event.key}`);
    };
    document.addEventListener('keydown', onKey);
    cleanups.push(() => document.removeEventListener('keydown', onKey));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const runFrames = (): void => {
      for (const callback of frames.splice(0)) {
        callback(0);
      }
    };
    const requests = (): number[] => popup.requests.filter((sent) => sent.method === 'OnPress').map((sent) => sent.payload.request as number);

    // The open, committed and answered; the close a second press asks for, rendered and not answered.
    press(trigger);
    runFrames();
    popup.updateSession({ session: { open: true, ran: requests()[0]! } });
    trigger.setAttribute('aria-expanded', 'true');
    press(trigger);
    runFrames();
    trigger.setAttribute('aria-expanded', 'false');

    // The reopen inside the close's round trip.
    press(trigger);
    const kept = key(trigger, 'b');
    runFrames();
    const [, close, reopen] = requests();
    popup.updateSession({ session: { open: false, ran: close! } });
    const atClose = [...seen];
    popup.updateSession({ session: { open: false, ran: reopen! } });

    expect([kept.defaultPrevented, atClose, seen]).toEqual([true, [], ['trigger:b']]);
  });

  // A press the trigger's click handling makes no request for asks for no open: the keeping ends at once.
  it('port: a press the trigger\'s click handling makes no request for keeps no keys', { tags: ['coverage'] }, () => {
    const popup = createPopupHarness({ commit: false });
    cleanups.push(() => popup.dispose());
    popup.attachSession();
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-expanded', 'false');
    document.body.append(trigger);
    popup.attachTrigger(trigger, { trigger: { click: { event: 'mousedown', ignoreMouse: true } } });
    const fake = createFakeTwin();
    handles.push(attach(trigger, options({ part: 'trigger', insidePopup: true }), fake.twin));

    press(trigger);
    const typed = key(trigger, 'b');

    expect(typed.defaultPrevented).toBe(false);
  });

  it('port: the auto-repeat of the Enter that activated the trigger is swallowed, not kept', async () => {
    const { trigger, open, seen } = setup();
    trigger.focus();
    key(trigger, 'Enter');
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    const repeat = key(trigger, 'Enter', { repeat: true });
    key(trigger, 'a');

    const { input } = open();
    input.focus();
    await Promise.resolve();

    expect([repeat.defaultPrevented, input.value, seen]).toEqual([true, 'a', ['trigger:Enter', 'input:a']]);
  });

  // A text field the popup's initial focus lands on that no `combobox` handle owns (a consumer's): a dispatched Home or End
  // does not move its caret, so the replay does.
  it('port: a replayed Home or End moves the caret of the text field the keys go to', async () => {
    const { trigger, seen } = setup();
    press(trigger);
    for (const name of ['a', 'b', 'Home', 'c', 'End', 'd']) {
      key(trigger, name);
    }
    const popup = document.createElement('div');
    popup.id = 'popup';
    const field = document.createElement('input');
    field.id = 'field';
    popup.append(field);
    document.body.append(popup);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', 'popup');
    field.focus();
    await Promise.resolve();

    expect([field.value, seen.length]).toEqual(['cabd', 6]);
  });

  // The review of 2026-12-29: the 65th key dropped them all.
  it('port: more than 64 keys typed on the trigger are all typed into the popup input, and the repeats of an arrow held down stop at a limit', async () => {
    const { trigger, open, seen } = setup();
    press(trigger);
    const typed = 'abcdefghij'.repeat(8);
    [...typed].forEach((name) => key(trigger, name));
    for (let index = 0; index < 200; index += 1) {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: index > 0, bubbles: true, cancelable: true, composed: true }));
    }

    const { input } = open();
    input.focus();
    await Promise.resolve();

    expect([input.value, seen.filter((name) => name === 'input:ArrowDown').length]).toEqual([typed, 1]);
  });

  it('port: kept keys wait at most five seconds for the input; then they run on the trigger, as without the keeping', async () => {
    vi.useFakeTimers();
    const { trigger, seen } = setup();
    press(trigger);
    const kept = key(trigger, 'z');
    await vi.advanceTimersByTimeAsync(4_999);
    expect([kept.defaultPrevented, seen]).toEqual([true, []]);

    await vi.advanceTimersByTimeAsync(1);

    expect(seen).toEqual(['trigger:z']);
  });

  // Guards of what the keeping leaves alone (coverage: the base kept nothing at all).
  it('port: a touch press, a press with the input outside the popup and a press on the open trigger keep no keys', { tags: ['coverage'] }, () => {
    const prevented: boolean[] = [];
    const touch = setup();
    press(touch.trigger, 'touch');
    prevented.push(key(touch.trigger, 'a').defaultPrevented);
    document.body.replaceChildren();
    const outside = setup({ insidePopup: false });
    press(outside.trigger);
    prevented.push(key(outside.trigger, 'a').defaultPrevented);
    document.body.replaceChildren();
    const opened = setup({ open: true });
    opened.trigger.setAttribute('aria-expanded', 'true');
    press(opened.trigger);
    prevented.push(key(opened.trigger, 'a').defaultPrevented);

    expect(prevented).toEqual([false, false, false]);
  });
});

// The F6 follow-up (ADR 04 Amendments 2026-12-02; `menu-filter`'s acknowledged-edit rule of 2026-12-01): Base UI filters in
// the change's handler, so arrows typed after a query move through that query's items and Enter selects the one they reach.
// On Server the query's items render a round trip later: the arrows act at once on the items shown, and run again once C#
// acknowledges the query when it removed the item they highlighted; an Enter waits for the acknowledgement.
describe('arrows and Enter typed while a query is on its way (port)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
  });

  function setupList(
    items: string[],
    extra: Partial<ComboboxOptions> = {},
    synchronous = false,
  ): { harness: ListHarness; handle: TwinHandle; listId: string; clicks: string[]; fake: FakeTwin } {
    const harness = createListHarness({
      reference: 'input',
      floatingRole: 'listbox',
      items,
      itemAttributes: () => ({ role: 'option' }),
      list: { virtual: true, focusItemOnOpen: false },
    });
    cleanups.push(() => harness.dispose());
    const listId = `${harness.popup.token}-floating`;
    const fake = createFakeTwin({ synchronous });
    const handle = createAttach(desktop)(harness.reference, options({ open: true, mounted: true, listId, ...extra }), fake.twin);
    handles.push(handle);
    const clicks: string[] = [];
    const recordClick = (event: MouseEvent): void => {
      clicks.push((event.target as Element).textContent ?? '');
    };
    document.addEventListener('click', recordClick);
    cleanups.push(() => document.removeEventListener('click', recordClick));
    harness.reference.focus();
    harness.setOpen(true);
    return { harness, handle, listId, clicks, fake };
  }

  function keyDown(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  }

  it('port: arrows typed before C# acknowledges the query run again over its items, and the Enter after them selects the item they reach', () => {
    const { harness, handle, listId, clicks } = setupList(['apple', 'banana', 'pineapple']);
    const input = harness.reference as HTMLInputElement;

    typeInto(input, 'p');
    keyDown(input, 'ArrowDown');
    keyDown(input, 'ArrowDown');
    const enter = keyDown(input, 'Enter');
    // The arrows acted at once on the items shown (apple, banana); the Enter waits.
    expect([harness.item(1).textContent, harness.item(1).hasAttribute('data-highlighted'), enter.defaultPrevented, clicks]).toEqual(['banana', true, true, []]);

    // C# renders the query's items, then acknowledges the report.
    harness.setItems(['apple', 'pineapple']);
    handle.update(options({ open: true, mounted: true, listId, inputAck: 1, value: 'p', valueRevision: 1 }));

    expect(clicks).toEqual(['pineapple']);
  });

  // The independent review of the follow-up: the highlight's element surviving the query's render is no sign that the arrows
  // reached the same item. Base UI's typed change clears the highlight (ComboboxInput.tsx:311-316) and the arrows move from
  // there over the query's items.
  it('port: arrows typed before C# acknowledges a query that changed the items run again from no highlight, even when the highlighted element survives', () => {
    const { harness, handle, listId, clicks } = setupList(['apple', 'banana', 'cherry', 'date']);
    const input = harness.reference as HTMLInputElement;
    keyDown(input, 'ArrowDown');
    keyDown(input, 'ArrowDown');

    typeInto(input, 'a');
    keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    expect(harness.item(2).hasAttribute('data-highlighted')).toBe(true);

    // The query's items: the element of the third item stays and shows date.
    harness.setItems(['apple', 'banana', 'date']);
    handle.update(options({ open: true, mounted: true, listId, inputAck: 1, value: 'a', valueRevision: 1 }));

    expect(clicks).toEqual(['apple']);
  });

  // ADR 04 Amendments 2026-12-25, "an arrow over a list opened again before its input hears of it": the open's render shows the list, and
  // this handle's update comes a round trip later. The items the render added are not in the list yet, so the arrow meets the one left.
  it.each([true, false])('port: on Server an arrow over a list a letter opened again, before the input hears of the open, runs again over its items (input in the popup: %s)', (insidePopup) => {
    const { harness, handle, listId, clicks, fake } = setupList(['Oslo', 'Lisbon', 'Lille'], { open: false, insidePopup });
    const input = harness.reference as HTMLInputElement;
    typeInto(input, 'b');
    const lisbon = harness.item(1);
    harness.item(2).remove();
    harness.item(0).remove();
    keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    expect([lisbon.hasAttribute('data-highlighted'), clicks]).toEqual([true, []]);

    harness.setItems(['Bern', 'Lisbon', 'Bergen']);
    answer(handle, fake, { open: true, mounted: true, listId, insidePopup, inputAck: 1, value: 'b', valueRevision: 1 });
    expect(clicks).toEqual(['Bern']);
  });

  // The review of issues 541, 544 and 545 (2026-12-21): Base UI 1.9.0 completes a typed letter in its own commit under
  // autoHighlight (AriaCombobox.tsx:1104-1113, AutocompleteRoot.tsx:90-105), so a Backspace right after it shortens the
  // completion, and an arrow then moves on from the first match: b, Backspace, ArrowDown and Enter choose Bergen.
  it('port: on Server the keys typed behind a letter the root completes wait for the completion, and edit it', () => {
    const completes = { selection: 'none', autoHighlight: 'input-change', completion: 'label' } as const;
    const { harness, handle, listId, clicks, fake } = setupList(['Bern', 'Oslo', 'Bergen'], completes);
    const input = harness.reference as HTMLInputElement;
    const texts = (): string[] => fake.reported<ComboboxInputChange>('OnInputChange').map((change) => change.text);
    typeInto(input, 'b');
    const backspace = keyDown(input, 'Backspace');
    keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    expect([backspace.defaultPrevented, input.value, texts()]).toEqual([true, 'b', ['b']]);

    // C# renders the letter's items and highlights the first, then acknowledges the letter with its completion.
    harness.setItems(['Bern', 'Bergen']);
    harness.update({ highlight: { index: 0, revision: 1 } });
    answer(handle, fake, { ...completes, open: true, mounted: true, listId, inputAck: 1, value: 'Bern', valueRevision: 1 });
    expect([input.value, texts(), clicks]).toEqual(['Ber', ['b', 'Ber'], []]);

    // "Ber" keeps Bern first, which C# neither highlights again nor completes (the Autocomplete audit's F4).
    answerAll(handle, fake, { ...completes, open: true, mounted: true, listId, inputAck: 2, value: 'Ber', valueRevision: 2 });
    expect(clicks).toEqual(['Bergen']);
  });

  // ADR 04 Amendments 2026-12-26, "a letter behind an arrow is completed too": l, ArrowDown, Backspace, l gave "Liml" where Base UI gives
  // "Limal". The arrow's label was waited for, and the letter's own completion was not.
  it('port: on Server the keys typed behind a letter that follows an arrow of a root that completes wait for its completion', () => {
    const completes = { selection: 'none', autoHighlight: 'input-change', completion: 'label', highlighted: -1 } as const;
    const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo', 'Lima'], completes);
    const input = harness.reference as HTMLInputElement;
    keyDown(input, 'ArrowDown');
    answerAll(handle, fake, { ...completes, open: true, mounted: true, listId, highlighted: 0, value: 'Bern', valueRevision: 1 });
    typeInto(input, 'Berni');

    expect([keyDown(input, 'Backspace').defaultPrevented, input.value]).toEqual([true, 'Berni']);
  });

  // The review of the issue 541, 544 and 545 fixes (2026-12-21): in Base UI an arrow writes its item's label into the input of a
  // root whose highlight fills it (AutocompleteRoot.tsx:90-105) in the arrow's own commit, so a key right after it edits that
  // label. On Server the label is a round trip away: the keys typed meanwhile edited the text before it, and l, ArrowDown,
  // ArrowDown, Backspace, Enter chose Oslo where WebAssembly chooses Lisbon.
  it('port: on Server the keys typed behind an arrow of a root whose highlight fills the input wait for its label, and edit it', () => {
    const fills = { selection: 'none', highlighted: -1 } as const;
    const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo', 'Lisbon'], fills);
    const input = harness.reference as HTMLInputElement;
    const texts = (): string[] => fake.reported<ComboboxInputChange>('OnInputChange').map((change) => change.text);
    keyDown(input, 'ArrowDown');
    keyDown(input, 'ArrowDown');
    const backspace = keyDown(input, 'Backspace');
    expect([harness.activeIndex, backspace.defaultPrevented, input.value]).toEqual([1, true, '']);

    // C# answers the first arrow's highlight: the second arrow's is still to come.
    handle.update(options({ ...fills, open: true, mounted: true, listId, highlighted: 0, value: 'Bern', valueRevision: 1 }));
    expect([input.value, texts()]).toEqual(['Bern', []]);

    answer(handle, fake, { ...fills, open: true, mounted: true, listId, highlighted: 1, value: 'Oslo', valueRevision: 2 });
    expect([input.value, texts()]).toEqual(['Osl', ['Osl']]);
  });

  it('port: on WebAssembly the keys typed behind an arrow of a root whose highlight fills the input are not held, as the label is there', { tags: ['coverage'] }, () => {
    const fills = { selection: 'none', highlighted: -1 } as const;
    const { harness } = setupList(['Bern', 'Oslo', 'Lisbon'], fills, true);
    const input = harness.reference as HTMLInputElement;
    keyDown(input, 'ArrowDown');

    expect(keyDown(input, 'Backspace').defaultPrevented).toBe(false);
  });

  it('port: on WebAssembly the keys typed behind a letter the root completes are not held, as the completion is there', { tags: ['coverage'] }, () => {
    const completes = { selection: 'none', autoHighlight: 'input-change', completion: 'label' } as const;
    const { harness } = setupList(['Bern', 'Oslo', 'Bergen'], completes, true);
    const input = harness.reference as HTMLInputElement;
    typeInto(input, 'b');

    expect(keyDown(input, 'Backspace').defaultPrevented).toBe(false);
  });

  // The same review: an Escape among the keys held behind such a letter runs once the completion is there, and starts the hold
  // of the keys behind it (interactions). A letter behind an Escape types at once there, onto the completion, which the popup's
  // unmount takes back a round trip later on Server: l, Escape, l and Enter gave "Oslol" and submitted, where Base UI, whose
  // unmount follows the close within a frame without an exit animation, and WebAssembly type "ll" and choose Lille.
  it('port: on Server the keys held behind a completed letter and an Escape wait for the text the unmount gives back', async () => {
    vi.useFakeTimers();
    try {
      const popup = createPopupHarness({ open: true, deferred: true });
      cleanups.push(() => popup.dispose());
      popup.attachSession({ session: { dismiss: {}, mounted: true } });
      const input = document.createElement('input');
      document.body.append(input);
      popup.attachTrigger(input);
      const floating = document.createElement('div');
      document.body.append(floating);
      popup.attachFloating(floating);
      const completes = { selection: 'none', autoHighlight: 'input-change', completion: 'label' } as const;
      const fake = createFakeTwin();
      const handle = createAttach(desktop)(input, options({ ...completes, open: true, mounted: true }), fake.twin);
      handles.push(handle);
      input.focus();
      typeInto(input, 'l');
      ['Escape', 'l', 'Enter'].forEach((key) => keyDown(input, key));

      // C# acknowledges the letter with its completion: the Escape runs and asks for the close.
      answer(handle, fake, { ...completes, open: true, mounted: true, inputAck: 1, value: 'Oslo', valueRevision: 1 });
      const afterCompletion = input.value;

      // The close commits and the popup leaves the page. The input's update says it unmounted once it brings the typed text, and
      // C# answers the Escape before that.
      popup.runRequests();
      await vi.advanceTimersByTimeAsync(0);
      popup.updateSession({ session: { mounted: false } });
      floating.remove();
      answer(handle, fake, { ...completes, open: false, mounted: true, inputAck: 1, value: 'Oslo', valueRevision: 1 });
      await vi.advanceTimersByTimeAsync(50);
      const beforeText = input.value;
      answer(handle, fake, { ...completes, open: false, mounted: false, inputAck: 1, value: 'l', valueRevision: 2 });
      await vi.advanceTimersByTimeAsync(50);

      expect([afterCompletion, beforeText, input.value]).toEqual(['Oslo', 'Oslo', 'll']);
    } finally {
      vi.useRealTimers();
    }
  });

  // The same review: Base UI closes the popup in the commit of a text that empties the input (ComboboxInput.tsx:296-306), so an
  // arrow right after it opens the list again and Enter chooses what it highlights. On Server the keys met the list the text
  // had closed, which dropped the arrow when the close came, and the Enter then submitted the form.
  it('port: on Server the keys typed behind a text that empties the input and closes the list wait until the page shows the close', () => {
    const closes = { selection: 'none', autoHighlight: 'input-change', emptied: 'close' } as const;
    const { harness, handle, listId, fake } = setupList(['apple', 'banana', 'cherry'], closes);
    const input = harness.reference as HTMLInputElement;
    const heard: string[] = [];
    input.addEventListener('keydown', (event) => heard.push(event.key));
    typeInto(input, 'b');
    handle.update(options({ ...closes, open: true, mounted: true, listId, inputAck: 1, value: 'b', valueRevision: 1 }));
    typeInto(input, '');
    const arrow = keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    expect([arrow.defaultPrevented, heard]).toEqual([true, []]);

    // C# answers the text with the close, which the page's session shows a moment later.
    answer(handle, fake, { ...closes, open: false, mounted: true, listId, inputAck: 2, value: '', valueRevision: 2 });
    const beforeClose = [...heard];
    harness.setOpen(false);
    answer(handle, fake, { ...closes, open: false, mounted: false, listId, inputAck: 2, value: '', valueRevision: 2 });

    expect([beforeClose, heard.slice(0, 1), harness.openRequests.map((request) => request.open)]).toEqual([[], ['ArrowDown'], [true]]);
  });

  // ADR 04 Amendments 2026-12-23, "the keys that wait at a Combobox's input run one by one": Base UI runs each key in a commit of
  // its own, so the next one meets what it left. On Server the keys that waited ran back to back, and a key that could not wait
  // dropped the ones before it.
  describe('one by one', () => {
    const state = { open: true, mounted: true } as const;

    it('port: on Server a key behind one that waited waits until C# has answered that one', () => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo', 'Lisbon'], fills);
      const input = harness.reference as HTMLInputElement;
      ['ArrowDown', 'Backspace', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));

      // C# answers the arrow with its label: the Backspace edits it, and the keys behind it wait for the text's own answer.
      answer(handle, fake, { ...fills, ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 });
      const afterLabel = [input.value, harness.activeIndex, clicks.length];
      harness.setItems(['Bern', 'Bergen']);
      harness.update({ highlight: { index: null, revision: 1 } });
      answer(handle, fake, { ...fills, ...state, listId, highlighted: -1, inputAck: 1, value: 'Ber', valueRevision: 2 });
      const afterText = [harness.activeIndex, clicks.length];
      answer(handle, fake, { ...fills, ...state, listId, highlighted: 0, inputAck: 1, value: 'Bern', valueRevision: 3 });

      expect([afterLabel, afterText, clicks]).toEqual([['Ber', 0, 0], [0, 0], ['Bern']]);
    });

    it('port: on Server a letter behind an arrow whose label is awaited is not lost when a key that moves the caret or a select-all follows', () => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      for (const [follows, selection] of [
        [new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }), [4, 4]],
        [new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true }), [0, 5]],
      ] as const) {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], fills);
        const input = harness.reference as HTMLInputElement;
        ['ArrowDown', 'x'].forEach((key) => keyDown(input, key));
        input.dispatchEvent(follows);

        const answered = { ...fills, ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 } as const;
        answer(handle, fake, answered);
        answerAll(handle, fake, { ...answered, inputAck: 1 });

        expect([follows.key, input.value, input.selectionStart, input.selectionEnd]).toEqual([follows.key, 'Bernx', ...selection]);
        resetInputSeqsForTest();
      }
    });

    // A finger's press is its tap, whose `pointerdown` the item prevents, so that only its click comes (ADR 04 Amendments 2026-12-24, "a tap waits
    // as a press does").
    it.each([
      ['a press', 'mouse', []],
      ['a tap', 'touch', ['click']],
    ])('port: on Server %s on an item drops the keys that wait, so they do not edit the text it chooses', (_, pointerType, after) => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], fills);
      const input = harness.reference as HTMLInputElement;
      ['ArrowDown', 'i'].forEach((key) => keyDown(input, key));
      harness.item(1).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerType }));
      after.forEach((type) => harness.item(1).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })));

      // C# answers the arrow before the press on the item, which closes the popup.
      answerAll(handle, fake, { ...fills, ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 });
      const beforeChoice = input.value;
      harness.setOpen(false);
      answerAll(handle, fake, { ...fills, open: false, mounted: false, listId, highlighted: -1, value: 'Oslo', valueRevision: 2 });

      expect([beforeChoice, input.value, fake.reported('OnInputChange')]).toEqual(['Bern', 'Oslo', []]);
    });

    // The review of 2026-12-29: any press in the list dropped them, also one that chooses nothing.
    describe('a press in the list', () => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      const down = (target: Element, pointerType: string, init: PointerEventInit = {}): void => {
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerType, ...init }));
      };
      const up = async (target: Element, pointerType: string, click: Element | null, init: PointerEventInit = {}): Promise<void> => {
        target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, isPrimary: true, pointerType, ...init }));
        click?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: init.clientX ?? 0 }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      function waits(): { harness: ListHarness; list: HTMLElement; input: HTMLInputElement; settle: () => void } {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], fills);
        const input = harness.reference as HTMLInputElement;
        ['ArrowDown', 'i'].forEach((key) => keyDown(input, key));
        return { harness, input, list: document.getElementById(listId)!, settle: () => answerAll(handle, fake, { ...fills, ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 }) };
      }
      const inside = (item: HTMLElement, html: string): Element => {
        item.innerHTML = html;
        return item.firstElementChild!;
      };

      it.each([
        ['a group label', 'mouse', {}, (_: HTMLElement, list: HTMLElement) => list.appendChild(document.createElement('div'))],
        ['a group label', 'touch', {}, (_: HTMLElement, list: HTMLElement) => list.appendChild(document.createElement('div'))],
        ['its padding or its scrollbar', 'mouse', {}, (_: HTMLElement, list: HTMLElement) => list],
        ['a disabled item', 'mouse', {}, (item: HTMLElement) => {
          item.setAttribute('aria-disabled', 'true');
          return item;
        }],
        ['a link in an item', 'mouse', {}, (item: HTMLElement) => inside(item, '<a href="#oslo">Oslo</a>')],
        ['an item, with the second button', 'mouse', { button: 2 }, (item: HTMLElement) => item],
      ] as const)('port: on Server a press on %s leaves the keys that wait: it chooses nothing (%s)', async (_, pointerType, init, targetOf) => {
        const { harness, list, input, settle } = waits();
        const target = targetOf(harness.item(1), list);
        // Where the item is disabled the list stops its click; the second button makes none.
        target.addEventListener('click', (event) => event.stopPropagation());
        down(target, pointerType, init);
        await up(target, pointerType, 'button' in init ? null : target, init);
        settle();

        expect(input.value).toBe('Berni');
      });

      it('port: on Server a press on an item that the mouse leaves before its release leaves the keys that wait, which run once it is over', async () => {
        const { harness, input, settle } = waits();
        down(harness.item(1), 'mouse');
        settle();
        const pressed = input.value;
        await up(document.body, 'mouse', document.body, { clientX: 50 });
        settle();

        expect([pressed, input.value]).toEqual(['Bern', 'Berni']);
      });

      // Ctrl+click on a Mac: the system's menu takes the release.
      it('port: on Server the keys that wait run on where a press on an item opens the context menu, whose release the page never hears', async () => {
        const { harness, input, settle } = waits();
        down(harness.item(1), 'mouse', { ctrlKey: true });
        harness.item(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ctrlKey: true }));
        settle();

        await vi.waitFor(() => expect(input.value).toBe('Berni'));
      });

      it('port: on Server a press on an item drops the keys that wait with its click, also where C# answers them while the button is down', { tags: ['coverage'] }, async () => {
        const { harness, input, settle } = waits();
        down(harness.item(1), 'mouse');
        settle();
        await up(harness.item(1), 'mouse', harness.item(1));
        settle();

        expect(input.value).toBe('Bern');
      });
    });

    it('port: on Server a finger that scrolls the list leaves the keys that wait: it chooses nothing', () => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], fills);
      const input = harness.reference as HTMLInputElement;
      ['ArrowDown', 'i'].forEach((key) => keyDown(input, key));
      for (const type of ['pointerdown', 'pointercancel']) {
        harness.item(1).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'touch' }));
      }
      answerAll(handle, fake, { ...fills, ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 });

      expect(input.value).toBe('Berni');
    });

    it('port: on Server an arrow behind a text that emptied the input of an open list waits for C#, which knows where the highlight is', () => {
      const { harness, handle, listId, clicks, fake } = setupList(['Bern', 'Oslo', 'Elis'], { autoHighlight: 'input-change' });
      const input = harness.reference as HTMLInputElement;
      typeKey(input, 'l');
      answer(handle, fake, { ...state, listId, autoHighlight: 'input-change', inputAck: 1, value: 'l', valueRevision: 1 });
      typeKey(input, 'Backspace');
      const held = ['ArrowDown', 'Enter'].map((key) => keyDown(input, key).defaultPrevented);
      harness.update({ highlight: { index: 0, revision: 1 } });
      answer(handle, fake, { ...state, listId, autoHighlight: 'input-change', inputAck: 2, value: '', valueRevision: 2 });
      const reached = harness.activeIndex;
      answer(handle, fake, { ...state, listId, autoHighlight: 'input-change', inputAck: 2, value: '', valueRevision: 2 });

      expect([held, reached, clicks]).toEqual([[true, true], 1, ['Oslo']]);
    });

    it('port: on Server a key behind a chip\'s removal waits until C# has removed it', () => {
      const chips = document.createElement('div');
      chips.id = 'waiting-chips';
      chips.innerHTML = '<span role="listitem" id="chip-a"></span><span role="listitem" id="chip-b"></span>';
      document.body.append(chips);
      const { input, fake, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: chips.id });
      input.focus();
      keyDown(input, 'Backspace');
      const escape = keyDown(input, 'Escape');
      const waited = [fake.reported('OnRemove').length, fake.reported('OnClear').length];
      answer(handle, fake, { multiple: true, hasValue: false, chipsId: chips.id });

      expect([escape.defaultPrevented, waited, fake.reported('OnClear').length]).toEqual([true, [1, 0], 1]);
    });

    // In Base UI the key toward the chips moves the focus in its own commit, so the next one is the chip's.
    it('port: on Server the keys behind an ArrowLeft that waited are the chip\'s it moves to, until one is the input\'s again', () => {
      const chips = document.createElement('div');
      chips.id = 'waiting-chips';
      chips.innerHTML = '<span id="chip-a" tabindex="-1"></span><span id="chip-b" tabindex="-1"></span>';
      document.body.append(chips);
      const { input, fake, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: chips.id });
      input.id = 'waiting-input';
      chips.append(input);
      const chipsFake = createFakeTwin();
      handles.push(attach(chips, options({ part: 'chips', inputId: input.id, chipIds: ['chip-a', 'chip-b'] }), chipsFake.twin));
      input.focus();
      keyDown(input, 'Backspace');
      ['ArrowLeft', 'Backspace', 'x', 'y'].forEach((key) => keyDown(input, key));
      const waited = [document.activeElement === input, chipsFake.reported('OnRemove').length, input.value];
      answer(handle, fake, { multiple: true, hasValue: true, chipsId: chips.id });
      const typed = input.value;
      answer(handle, fake, { multiple: true, hasValue: true, chipsId: chips.id, open: false, mounted: false, inputAck: 1, value: 'x', valueRevision: 1 });

      expect([waited, typed, chipsFake.reported<{ chipId: string }>('OnRemove').map((report) => report.chipId), document.activeElement === input, input.value]).toEqual([[true, 0, ''], 'x', ['chip-b'], true, 'xy']);
    });

    // ADR 04 Amendments 2026-12-26, "a Tab behind an arrow to a chip": it left the input ahead of the arrow, and the chip stayed and went with the form.
    it.each([
      ['an ArrowLeft', ['ArrowLeft', 'Backspace'], ['chip-b'], true],
      ['a Backspace alone', ['Backspace'], [], false],
    ])('port: on Server a Tab behind %s that waits comes after it where it moves to a chip', async (_, keys, removed, waits) => {
      const chips = document.createElement('div');
      chips.id = 'left-chips';
      chips.innerHTML = '<span id="chip-a" tabindex="-1"></span><span id="chip-b" tabindex="-1"></span>';
      document.body.append(chips);
      cleanups.push(() => chips.remove());
      const { input, fake, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: chips.id });
      input.id = 'left-input';
      chips.append(input);
      const chipsFake = createFakeTwin();
      handles.push(attach(chips, options({ part: 'chips', inputId: input.id, chipIds: ['chip-a', 'chip-b'] }), chipsFake.twin));
      const heard: string[] = [];
      chips.addEventListener('keydown', (event) => event.key === 'Tab' && heard.push((event.target as Element).id));
      input.focus();
      keyDown(input, 'Backspace');
      keys.forEach((key) => keyDown(input, key));
      const tab = keyDown(input, 'Tab');
      answer(handle, fake, { multiple: true, hasValue: true, chipsId: chips.id });
      await Promise.resolve();

      expect([tab.defaultPrevented, chipsFake.reported<{ chipId: string }>('OnRemove').map((report) => report.chipId), heard]).toEqual([waits, removed, waits ? ['chip-a'] : ['left-input']]);
    });

    it('port: on Server the keys that wait for an item the input never names go on once C# was asked for it', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { highlighted: -1, selection: 'none' });
      const input = harness.reference as HTMLInputElement;
      ['ArrowDown', 'x'].forEach((key) => keyDown(input, key));
      const unnamed = { selection: 'none', ...state, listId, highlighted: 0, value: 'Bern', valueRevision: 1 } as const;
      input.removeAttribute('aria-activedescendant');
      answer(handle, fake, unnamed);
      const asked = input.value;
      input.removeAttribute('aria-activedescendant');
      answer(handle, fake, unnamed);

      expect([asked, input.value, clicks]).toEqual(['Bern', 'Bernx', []]);
    });

    it('port: on Server the keys C# never answers end their wait at the bound: their text is written, and none of them chooses or submits', async () => {
      vi.useFakeTimers();
      try {
        const { harness, handle, listId, clicks, fake } = setupList(['Bern', 'Oslo'], { selection: 'none', highlighted: -1 });
        const input = harness.reference as HTMLInputElement;
        ['ArrowDown', 'x', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        await vi.advanceTimersByTimeAsync(30_000);
        const written = input.value;
        answerAll(handle, fake, { selection: 'none', ...state, listId, highlighted: 0, inputAck: 1, value: 'x', valueRevision: 1 });

        expect([written, input.value, clicks, fake.reported('OnEnterClose')]).toEqual(['x', 'x', [], []]);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['the focus leaves', async (input: HTMLInputElement) => input.blur()],
      ['the wait ends at its bound', async () => vi.advanceTimersByTimeAsync(30_000)],
    ] as const)('port: on Server a letter behind an Escape is written onto the typed text, not onto the completion, when %s before C# gave it back', async (_, end) => {
      vi.useFakeTimers();
      try {
        const completes = { selection: 'none', autoHighlight: 'input-change', completion: 'label' } as const;
        const { harness, handle, listId, fake } = setupList(['Oslo', 'Lima'], completes);
        const input = harness.reference as HTMLInputElement;
        typeKey(input, 'l');
        answerAll(handle, fake, { ...completes, ...state, listId, inputAck: 1, value: 'Oslo', valueRevision: 1 });
        const completed = input.value;
        ['Escape', 'l'].forEach((key) => keyDown(input, key));
        const waits = input.value;
        await end(input);

        expect([completed, waits, input.value]).toEqual(['Oslo', 'Oslo', 'll']);
      } finally {
        vi.useRealTimers();
      }
    });

    // The review of 2026-12-23. A held key repeats 30 times a second, and each repeat waited for a round trip of its own: the chips
    // went on disappearing, and the highlight moving, for seconds after the key was let go.
    it('port: on Server a key held down waits once, and no longer once it is let go', () => {
      const chips = document.createElement('div');
      chips.id = 'waiting-chips';
      chips.innerHTML = '<span id="chip-a"></span>';
      document.body.append(chips);
      const many = { multiple: true, hasValue: true, chipsId: chips.id } as const;
      const { input, fake, handle } = setupInput('', many);
      input.focus();
      const hold = (times: number): void => {
        for (let i = 0; i < times; i += 1) {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', repeat: true, bubbles: true, cancelable: true, composed: true }));
        }
      };
      const removals = (): number => fake.reported('OnRemove').length;
      keyDown(input, 'Backspace');
      hold(10);
      const first = removals();
      answer(handle, fake, many);
      const second = removals();
      // Its answer finds no other repeat that waits, with the key still down.
      answerAll(handle, fake, many);
      const held = removals();
      hold(10);
      input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true, composed: true }));
      answerAll(handle, fake, many);

      expect([first, second, held, removals()]).toEqual([1, 2, 2, 3]);
    });

    it('port: on Server the letters of a key held down, and a key pressed again and again, all wait', { tags: ['coverage'] }, () => {
      const { input, fake, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: 'none', selection: 'none' });
      input.focus();
      keyDown(input, 'Backspace');
      for (const key of ['x', 'x', 'x']) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code: 'KeyX', repeat: true, bubbles: true, cancelable: true, composed: true }));
      }
      ['Backspace', 'Backspace'].forEach((key) => keyDown(input, key));
      input.dispatchEvent(new KeyboardEvent('keyup', { key: 'x', code: 'KeyX', bubbles: true }));
      for (let inputAck = 1; inputAck < 6; inputAck += 1) {
        answerAll(handle, fake, { multiple: true, hasValue: true, chipsId: 'none', selection: 'none', inputAck });
      }

      expect(input.value).toBe('x');
    });

    // The owner settled it on 2026-12-23: what ends the wait is what empties or removes the value, Clear, a chip's remove button and
    // the reset of the input's form. Any other click leaves the Enter before it its choice, which Base UI's has made by then.
    it.each([
      ['the reset button of its form', '<button type="reset">Reset</button>', true, []],
      ['a part of the reset button of its form', '<button type="reset"><span>Reset</span></button>', true, []],
      ['a reset input of its form', '<input type="reset">', true, []],
      ['the reset button of another form', '<button type="reset">Reset</button>', false, ['Bern']],
      ['another button of its form', '<button type="button">Plain</button>', true, ['Bern']],
      ['a checkbox', '<input type="checkbox">', true, ['Bern']],
      ['an option of another list', '<div role="option">Other</div>', false, ['Bern']],
    ] as const)('port: on Server a click on %s: the keys that wait choose %s', (_, html, own, expected) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      const form = document.createElement('form');
      input.replaceWith(form);
      form.append(input);
      input.focus();
      const other = document.createElement('form');
      document.body.append(other);
      (own ? form : other).insertAdjacentHTML('beforeend', html);
      const control = (own ? form : other).lastElementChild as HTMLElement;
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      (control.querySelector('span') ?? control).click();
      clicks.length = 0;
      answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

      expect([clicks, fake.reported('OnEnterClose')]).toEqual([expected, []]);
    });

    it('port: on Server a click on the clear button ends the keys that wait, so none of them chooses over it', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      input.id = 'the-input';
      const button = document.createElement('button');
      document.body.append(button);
      handles.push(createAttach(desktop)(button, options({ part: 'clear', inputId: 'the-input' }), createFakeTwin().twin));
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      button.click();
      clicks.length = 0;
      answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

      expect([clicks, fake.reported('OnEnterClose')]).toEqual([[], []]);
    });

    // ADR 04 Amendments 2026-12-24, "a press on a control waits for the keys before it at a Combobox's input": it ended the wait of the Enter
    // before it, whose choice was lost, or acted ahead of it.
    describe('a press on a control behind keys that wait', () => {
      // The keys behind a held press run in the next frame, and until then the window keeps those typed meanwhile, the next test's too.
      afterEach(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));

      const PRESS: PointerEventInit = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true };
      const press = (target: Element, now: () => Element = () => target): boolean => {
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: now });
        cleanups.push(() => {
          delete (document as Partial<Document>).elementFromPoint;
        });
        const down = new PointerEvent('pointerdown', PRESS);
        for (const event of [down, new MouseEvent('mousedown', PRESS), new PointerEvent('pointerup', PRESS), new MouseEvent('mouseup', PRESS), new MouseEvent('click', PRESS)]) {
          target.dispatchEvent(event);
        }
        return down.defaultPrevented;
      };
      // The items the Enter chose: in jsdom, which trusts no event, its click on the item is held as the person's.
      const chose = (fake: FakeTwin): boolean => fake.reported('OnSelectionEvent').length > 0;
      const control = (html: string): HTMLElement => {
        const form = document.createElement('form');
        form.innerHTML = html;
        document.body.append(form);
        return form.firstElementChild as HTMLElement;
      };

      it.each([
        ['the clear button', '<button type="button">pressed</button>', true],
        ['a reset button', '<button type="reset">pressed</button>', false],
        ['another button', '<button type="button">pressed</button>', false],
        ['a checkbox', '<input type="checkbox">', false],
        ['a tab', '<span role="tab">pressed</span>', false],
      ])('port: on Server a press on %s comes behind the choice of the Enter before it', async (_, html, clear) => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.id = 'the-input';
        const target = control(html);
        if (clear) {
          handles.push(createAttach(desktop)(target, options({ part: 'clear', inputId: 'the-input' }), createFakeTwin().twin));
        }
        const pressed: string[] = [];
        target.addEventListener('click', () => pressed.push(chose(fake) ? 'behind the choice' : 'ahead of it'));
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const waits = [press(target), chose(fake), [...pressed]];
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

        await vi.waitFor(() => expect([waits, pressed]).toEqual([[true, false, []], ['behind the choice']]));
      });

      // The comparison with WebAssembly of 2026-12-24 (ADR 04 Amendments 2026-12-24, "a tap waits as a press does"): a tap went ahead of the
      // Enter before it, or took its place. A finger's `pointerdown` can begin a scroll, so it goes out as it comes. The mouse events come
      // with the finger's lift, and only for a tap, and where a listener prevented the `pointerdown`, as an item's does, only the click comes.
      const FINGER: PointerEventInit = { ...PRESS, pointerType: 'touch', pointerId: 7 };
      const point = (now: () => Element): void => {
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: now });
        cleanups.push(() => {
          delete (document as Partial<Document>).elementFromPoint;
        });
      };
      const tap = (target: Element, now: () => Element = () => target): void => {
        point(now);
        const runs = target.dispatchEvent(new PointerEvent('pointerdown', FINGER));
        target.dispatchEvent(new PointerEvent('pointerup', FINGER));
        for (const type of runs ? ['mousedown', 'mouseup', 'click'] : ['click']) {
          target.dispatchEvent(new MouseEvent(type, { ...PRESS, detail: 1 }));
        }
      };

      it.each([
        ['', false, ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']],
        [' whose pointerdown a listener prevents', true, ['pointerdown', 'pointerup', 'click']],
      ])('port: on Server a tap on a button%s comes behind the choice of the Enter before it, with each of its events once', async (_, prevents, events) => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        const target = control('<button type="button">pressed</button>');
        const heard: string[] = [];
        for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
          target.addEventListener(type, () => heard.push(`${type}${chose(fake) ? ' behind the choice' : ''}`));
        }
        if (prevents) {
          target.addEventListener('pointerdown', (event) => event.preventDefault());
        }
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        tap(target);
        const before = [...heard];
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

        await vi.waitFor(() => expect(heard).toHaveLength(events.length));
        expect([before, heard]).toEqual([['pointerdown', 'pointerup'], events.map((type) => (type.startsWith('pointer') ? type : `${type} behind the choice`))]);
      });

      it('port: on Server a finger that comes down behind keys that wait and scrolls leaves them their choice, and makes no press', { tags: ['coverage'] }, async () => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        const target = control('<button type="button">pressed</button>');
        const pressed: string[] = [];
        target.addEventListener('click', () => pressed.push('click'));
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        point(() => target);
        target.dispatchEvent(new PointerEvent('pointerdown', FINGER));
        target.dispatchEvent(new PointerEvent('pointercancel', FINGER));
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        await new Promise((resolve) => setTimeout(resolve, 60));

        expect([chose(fake), pressed]).toEqual([true, []]);
      });

      // The keys behind a held press run in the frame after it (`held-press`), and so do those typed within that frame, which can be long on a
      // busy page. A press behind them went at once, ahead of them.
      it('port: on Server a press behind keys typed within the frame after a held press comes behind them', async () => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const first = control('<button type="button">first</button>');
        const second = control('<button type="button">second</button>');
        const log: string[] = [];
        const onKey = (event: KeyboardEvent): void => void (event.key === 'x' && log.push('x'));
        document.addEventListener('keydown', onKey);
        cleanups.push(() => document.removeEventListener('keydown', onKey));
        second.addEventListener('click', () => log.push('second'));
        first.addEventListener('click', () => {
          log.push('first');
          queueMicrotask(() => {
            keyDown(first, 'x');
            press(second);
          });
        });
        typeInto(harness.reference as HTMLInputElement, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(harness.reference, key));
        press(first);
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

        await vi.waitFor(() => expect(log).toHaveLength(3));
        expect(log).toEqual(['first', 'x', 'second']);
      });

      it.each([
        ['chooses the item the person pressed, where the list shows it by then', ['Bern', 'Oslo', 'Lima'], ['Lima']],
        ['presses nothing where the list no longer shows that item', ['Bern', 'Oslo', 'Elis'], []],
      ])('port: on Server a press on an item behind keys that wait %s', async (_, shown, expected) => {
        const { harness, handle, listId, fake, clicks } = setupList(['Oslo', 'Lima'], { multiple: true });
        const input = harness.reference as HTMLInputElement;
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const lima = harness.item(1);
        const waits = [press(lima, () => (expected.length > 0 ? harness.item(2) : lima)), chose(fake)];
        answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: 'l', valueRevision: 1 });
        // The choice empties the text, and the list shows all its items again, in elements of their own.
        harness.setItems(shown);
        answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: '', valueRevision: 2 });
        await new Promise((resolve) => setTimeout(resolve, 60));

        // The first is the Enter's, on the item it chose.
        expect([waits, chose(fake), clicks]).toEqual([[true, false], true, ['Oslo', ...expected]]);
      });

      // Without a `@key` Blazor writes the items into the elements it has, so the one the person pressed shows another item by then.
      it.each([
        ['nothing where its element shows another one', 1, []],
        ['it where its element shows another one and it has come under the pointer', 2, ['Lima']],
      ])('port: on Server a press on an item behind keys that wait chooses %s', async (_, met, expected) => {
        const { harness, handle, listId, fake } = setupList(['Oslo', 'Lima', 'Rome'], { multiple: true });
        const input = harness.reference as HTMLInputElement;
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const lima = harness.item(1);
        press(lima, () => harness.item(met));
        const chosen: (string | null)[] = [];
        answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: 'l', valueRevision: 1 });
        ['Bern', 'Oslo', 'Lima'].forEach((text, index) => {
          const item = harness.item(index);
          item.textContent = text;
          item.addEventListener('click', () => chosen.push(item.textContent));
        });
        answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: '', valueRevision: 2 });
        await new Promise((resolve) => setTimeout(resolve, 60));

        expect([lima.isConnected, chosen]).toEqual([true, expected]);
      });

      // Two items can say the same, two people with one name for example. The first of them took a press on the second.
      describe.each([['listbox', 'option', true], ['listbox that comes back', 'option', false], ['grid', 'gridcell', true]] as const)('in a %s', (name, itemRole, listStays) => {
        const listRole = name.split(' ')[0]!;
        it.each([
          ['chooses the same one of two items that say the same', ['Bern', 'Lima', 'Oslo', 'Lima'], 3, [3]],
          ['presses nothing where one more item says the same', ['Lima', 'Bern', 'Lima', 'Lima'], 0, []],
          ['presses nothing where one item fewer says the same', ['Bern', 'Oslo', 'Lima'], 2, []],
        ])('port: on Server a press on an item behind keys that wait %s', async (_, shown, met, expected) => {
          const { harness, handle, listId, fake } = setupList(['Lima', 'Lima'], { multiple: true });
          const input = harness.reference as HTMLInputElement;
          typeInto(input, 'l');
          ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
          // The list stays, or comes back as another element with its items.
          const floating = document.getElementById(listId)!;
          const mark = (): void => {
            const list = listStays ? floating : harness.item(0).parentElement!;
            floating.removeAttribute('role');
            list.setAttribute('role', listRole);
            list.querySelectorAll('[data-testid]').forEach((item) => item.setAttribute('role', itemRole));
          };
          mark();
          press(harness.item(1), () => harness.item(met));
          answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: 'l', valueRevision: 1 });
          const chosen: number[] = [];
          harness.setItems(shown);
          shown.forEach((text, index) => {
            harness.item(index).textContent = text;
            harness.item(index).addEventListener('click', () => chosen.push(index));
          });
          mark();
          answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: '', valueRevision: 2 });
          await new Promise((resolve) => setTimeout(resolve, 60));

          expect(chosen).toEqual(expected);
        });
      });

      // Clear goes with the value a text empties, and comes back with the next one: another element, the same button to the person.
      it.each([
        ['comes back as another element', 'Clear', ['Clear']],
        ['has another one in its place by then', 'Save', []],
      ])('port: on Server a press on a button that %s is made on the same button or on none', async (_, label, expected) => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        const target = control('<button type="button">Clear</button>');
        const later = document.createElement('button');
        later.type = 'button';
        later.textContent = label;
        const pressed: (string | null)[] = [];
        later.addEventListener('click', () => pressed.push(later.textContent));
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        press(target, () => later);
        target.replaceWith(later);
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        await new Promise((resolve) => setTimeout(resolve, 60));

        expect(pressed).toEqual(expected);
      });

      // The page cannot tell what an application's own button does, so C# says when it is done: the person's next key came after that.
      it('port: on Server the keys behind such a press wait for C# to have handled it', async () => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        const target = control('<button type="button">Empty</button>');
        // It leaves the focus where it is.
        target.addEventListener('mousedown', (event) => event.preventDefault());
        const clicks: number[] = [];
        target.addEventListener('click', () => clicks.push(fake.reported('OnKeysWait').length));
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        press(target);
        keyDown(input, 'x');
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        await vi.waitFor(() => expect(clicks).toHaveLength(1));
        const asked = fake.reported('OnKeysWait').length - clicks[0]!;
        await new Promise((resolve) => setTimeout(resolve, 60));
        const before = input.value;
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: '', valueRevision: 2 });

        await vi.waitFor(() => expect([asked, before, input.value]).toEqual([1, 'l', 'x']));
      });

      it('port: on Server a list that closes under the resting mouse changes no highlight among the keys that wait', () => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo', 'Lima']);
        const input = harness.reference as HTMLInputElement;
        const at = { clientX: 5, clientY: 5, screenX: 5, screenY: 5 };
        harness.item(0).dispatchEvent(new PointerEvent('pointermove', { ...PRESS, ...at }));
        typeInto(input, 'l');
        typeInto(input, '');
        ['ArrowDown', 'ArrowDown'].forEach((key) => keyDown(input, key));
        harness.item(0).dispatchEvent(new PointerEvent('pointerleave', { ...at, pointerType: 'mouse', relatedTarget: document.body }));
        keyDown(input, 'Enter');
        answerAll(handle, fake, { ...state, listId, inputAck: 2, value: '', valueRevision: 2 });

        expect(clicks).toEqual(['Oslo']);
      });

      // The mouse reaches an item before its press does, and the list highlights what it is over. In Base UI the keys before have run.
      it.each([
        ['an item it is over, as a press on it brings it there', ['ArrowDown', 'over', 'Enter'], ['Lima']],
        ['an item it is over, which the keys behind move on from', ['ArrowDown', 'over', 'ArrowDown', 'Enter'], ['Lisbon']],
        ['the item it came from, which the keys behind start without', ['ArrowDown', 'ArrowDown', 'out', 'ArrowDown', 'Enter'], ['Bern']],
        ['an item it left again', ['over', 'out', 'ArrowDown', 'ArrowDown', 'Enter'], ['Oslo']],
      ])('port: on Server the highlight of the mouse takes its turn among the keys that wait: %s', (_, acts, expected) => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo', 'Lima', 'Lisbon', 'Bergen']);
        const input = harness.reference as HTMLInputElement;
        typeInto(input, 'l');
        typeInto(input, '');
        for (const act of acts) {
          if (act === 'over') {
            harness.item(2).dispatchEvent(new PointerEvent('pointermove', PRESS));
            harness.item(2).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true, movementX: 1 }));
          } else if (act === 'out') {
            harness.item(0).dispatchEvent(new PointerEvent('pointermove', PRESS));
            harness.item(0).dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse', relatedTarget: document.body, screenX: 9 }));
          } else {
            keyDown(input, act);
          }
        }
        answerAll(handle, fake, { ...state, listId, inputAck: 2, value: '', valueRevision: 2 });

        expect(clicks).toEqual(expected);
      });

      it('port: on Server a press on a text field, a chip\'s remove button or the page waits for no key here', { tags: ['coverage'] }, () => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        const remove = control('<button type="button">Remove Bern</button>');
        handles.push(createAttach(desktop)(remove, options({ part: 'chip-remove' }), createFakeTwin().twin));
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));

        expect([control('<input>'), remove, document.body].map((target) => press(target))).toEqual([false, false, false]);
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
      });
    });

    // ADR 04 Amendments 2026-12-24, "the keys behind a press that changes the value wait for C#": C# answers with the text the press leaves
    // first, and once its renders are on the page after that.
    it('port: on Server a letter behind a press that changes the value waits for the text that press leaves, and an arrow for all it changes', () => {
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      input.id = 'the-input';
      const button = document.createElement('button');
      document.body.append(button);
      handles.push(createAttach(desktop)(button, options({ part: 'clear', inputId: 'the-input' }), createFakeTwin().twin));
      button.click();
      const { number, text } = fake.reported<{ number: number; text: number }>('OnKeysWait').at(-1)!;
      input.focus();
      const waited = [typeKey(input, 'l'), input.value];
      const cleared = { ...state, listId, value: 'Lima', valueRevision: 1 };
      handle.update(options({ ...cleared, keyAck: text }));
      const typed = input.value;
      const before = listShownHighlight(input);
      keyDown(input, 'ArrowDown');
      const held = listShownHighlight(input) === before;
      answerAll(handle, fake, { ...cleared, inputAck: 1 });

      expect([number - text, waited[1], typed, held, listShownHighlight(input) === before]).toEqual([1, '', 'Limal', true, false]);
    });

    // The popup's list can come a round trip behind the open: Blazor holds a render back while ten are unacknowledged. The Enter then
    // closed the popup and submitted at once, and the arrow before it opened the popup again.
    it('port: on Server an Enter on a popup whose list is still to come waits for the answer to the text before it', () => {
      const { harness, handle, fake } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'x');
      answer(handle, fake, { ...state, listId: null });
      const waits = keyDown(input, 'Enter').defaultPrevented;
      const early = fake.reported('OnEnterClose').length;
      answer(handle, fake, { ...state, listId: null, inputAck: 1, value: 'x', valueRevision: 1 });

      expect([waits, early, fake.reported('OnEnterClose').length]).toEqual([true, 0, 1]);
    });

    // ADR 04 Amendments 2026-12-24, "a chip's remove button waits for the keys before it": the press ended their wait.
    it.each([
      ['runs behind them', (answers: () => void) => answers(), ['Bern']],
      ['still goes out where the page takes the input away', (_: () => void, handle: TwinHandle) => handle.dispose(), []],
      ['still goes out where Clear ends their wait', (answers: () => void, _: TwinHandle, clear: HTMLButtonElement) => { clear.click(); answers(); }, []],
    ] as const)('port: on Server the removal of a chip whose button is pressed behind keys that wait %s', (_, act, chosen) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { multiple: true });
      const input = harness.reference as HTMLInputElement;
      input.id = 'the-input';
      const button = document.createElement('button');
      const clear = document.createElement('button');
      document.body.append(button, clear);
      const removeFake = createFakeTwin();
      handles.push(createAttach(desktop)(button, options({ part: 'chip-remove', inputId: 'the-input' }), removeFake.twin));
      handles.push(createAttach(desktop)(clear, options({ part: 'clear', inputId: 'the-input' }), createFakeTwin().twin));
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      button.click();
      // C# hears of the press at once, to note the value the page shows in the chip, and of the removal behind the Enter.
      const numbers = (twin: FakeTwin): (number | undefined)[] => twin.reported<{ number?: number }>('OnRemove').map((report) => report.number);
      const before = [numbers(removeFake), numbers(fake), [...clicks]];
      act(() => answerAll(handle, fake, { ...state, multiple: true, listId, inputAck: 1, value: 'l', valueRevision: 1 }), handle, clear);

      expect([before, numbers(removeFake), numbers(fake), clicks.filter(Boolean)]).toEqual([[[1], [], []], [1], [1], chosen]);
    });

    // ADR 04 Amendments 2026-12-24, "a kept Enter is as old as its keydown": C# hears of the Enter as it is pressed, so a value the application
    // sets while the Enter waits is the newer one.
    it.each([
      ['behind an arrow', ['ArrowDown', 'Enter'], ['OnEnterKept'], 1],
      ['behind the text alone', ['Enter'], ['OnEnterKept'], 1],
      ['that finds the list answered, which runs at once', [], [], undefined],
    ] as const)('port: on Server C# hears at the keydown of an Enter that is kept %s', (_, keys, atPress, kept) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { autoHighlight: 'always' });
      const input = harness.reference as HTMLInputElement;
      const reports = (): string[] => fake.reports.map((report) => report.method).filter((name) => name === 'OnEnterKept' || name === 'OnSelectionEvent');
      if (keys.length > 0) {
        typeInto(input, 'l');
      } else {
        keyDown(input, 'ArrowDown');
      }
      keys.forEach((key) => keyDown(input, key));
      const before = reports();
      if (keys.length > 0) {
        answerAll(handle, fake, { ...state, autoHighlight: 'always', listId, inputAck: 1, value: 'l', valueRevision: 1 });
      } else {
        keyDown(input, 'Enter');
      }

      expect([before, clicks.length, fake.reported<{ kept?: number }>('OnSelectionEvent')[0]?.kept]).toEqual([atPress, 1, kept]);
    });

    // A Tab, or a press on another control, takes the focus while the Enter waits: `l`, Backspace, ArrowDown, Enter, Tab.
    it.each([null, 'none'] as const)('port: on Server the keys up to an Enter still run once the focus has left, and the popup closes behind them (selection: %s)', (selection) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { selection });
      const input = harness.reference as HTMLInputElement;
      const next = document.createElement('input');
      document.body.append(next);
      typeInto(input, 'l');
      ['Backspace', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      const closeBehindKeptKeys = getSession(harness.popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] as CloseBehindKeptKeys;
      keyDown(input, 'Tab');
      next.focus();
      const chosenAtClose: string[][] = [];
      const waits = closeBehindKeptKeys(next, () => {
        chosenAtClose.push([...clicks]);
      });
      const before = [...clicks];
      answer(handle, fake, { selection, ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
      answerAll(handle, fake, { selection, ...state, listId, inputAck: 2, value: '', valueRevision: 2 });

      expect([waits, before, clicks, chosenAtClose, input.value, document.activeElement]).toEqual([true, [], ['Bern'], [['Bern']], '', next]);
    });

    it('port: on Server a press outside behind an Enter that waits closes the popup once that Enter has chosen', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { multiple: true });
      harness.popup.updateSession({ session: { dismiss: {} } });
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'l');
      ['Backspace', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      const closes = (): string[] => harness.popup.changes.filter(({ open }) => !open).map(({ details }) => `${details.reason} behind ${clicks.join() || 'nothing'}`);
      for (const type of ['pointerdown', 'mousedown']) {
        document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'mouse' }));
      }
      const before = closes();
      answer(handle, fake, { ...state, listId, multiple: true, inputAck: 1, value: 'l', valueRevision: 1 });
      answerAll(handle, fake, { ...state, listId, multiple: true, inputAck: 2, value: '', valueRevision: 2 });

      expect([before, clicks, closes()]).toEqual([[], ['Bern'], ['outside-press behind Bern']]);
    });

    it('port: on Server the keys behind the last Enter of a Combobox the focus has left write nothing, as its close ends their query', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'l');
      ['Backspace', 'ArrowDown', 'Enter', 'x'].forEach((key) => keyDown(input, key));
      keyDown(input, 'Tab');
      input.blur();
      answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
      answerAll(handle, fake, { ...state, listId, inputAck: 2, value: '', valueRevision: 2 });

      expect([clicks, input.value]).toEqual([['Bern'], '']);
    });

    it('port: on Server keys the focus came back to wait on, and the popup closes for no focus that left before', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'l');
      ['Backspace', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      const closeBehindKeptKeys = getSession(harness.popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] as CloseBehindKeptKeys;
      keyDown(input, 'Tab');
      input.blur();
      let closes = 0;
      closeBehindKeptKeys(null, () => {
        closes += 1;
      });
      input.focus();
      answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
      answerAll(handle, fake, { ...state, listId, inputAck: 2, value: '', valueRevision: 2 });

      expect([clicks, closes]).toEqual([['Bern'], 0]);
    });

    it('port: on Server a click beside every control leaves the keys that wait', { tags: ['coverage'] }, () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      document.body.click();
      clicks.length = 0;
      answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

      expect(clicks).toEqual(['Bern']);
    });

    it('port: on Server a paste behind keys that wait waits with them', () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true }));
      const paste = new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: 'Lima\nPeru', bubbles: true, cancelable: true });
      input.dispatchEvent(paste);
      const waits = [paste.defaultPrevented, input.value];
      answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
      const chosen = [...clicks];
      harness.setOpen(false);
      answerAll(handle, fake, { open: false, mounted: false, listId, inputAck: 1, value: 'Bern', valueRevision: 2 });

      expect([waits, chosen, input.value, fake.reported<ComboboxInputChange>('OnInputChange').at(-1)?.text]).toEqual([[true, 'l'], ['Bern'], 'Lima Peru', 'Lima Peru']);
    });

    it('port: a paste where no key waits is left to the browser', { tags: ['coverage'] }, () => {
      const { input } = setupInput('l');
      const paste = new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: 'Lima', bubbles: true, cancelable: true });
      input.dispatchEvent(paste);

      expect(paste.defaultPrevented).toBe(false);
    });

    // The comparison with WebAssembly, an application that moves the focus when a text is typed: `l`, ArrowDown, Enter chose an item, where in
    // Base UI the arrow and the Enter went to the other field.
    it.each([
      ['for the items of the text', []],
      ['behind an arrow', ['ArrowDown']],
      ['behind an edit', ['Backspace', 'ArrowDown']],
    ])('port: on Server an Enter that waits %s chooses nothing once the application has moved the focus', (_, before) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { autoHighlight: 'input-change' });
      const input = harness.reference as HTMLInputElement;
      const other = document.createElement('input');
      input.after(other);
      input.focus();
      typeInto(input, 'l');
      [...before, 'Enter'].forEach((key) => keyDown(input, key));
      other.focus();
      answer(handle, fake, { ...state, listId, autoHighlight: 'input-change', inputAck: 1, value: 'l', valueRevision: 1 });
      answerAll(handle, fake, { ...state, listId, autoHighlight: 'input-change', inputAck: 2, value: '', valueRevision: 2 });

      expect([clicks, fake.reported('OnEnterClose')]).toEqual([[], []]);
    });

    // ADR 04 Amendments 2026-12-24, "a press ends on the control it began on": C#'s render moved the next chip under the finger between its
    // touch and its click, and that chip was removed.
    describe('a press whose control moves away before its click', () => {
      type Ending = [string, (first: HTMLElement, pressed: HTMLElement, next: HTMLElement) => { under: HTMLElement; expected: string[] }];
      const MOVES_AWAY: Ending[] = [
        ['another one is under it by then', (first, _, next) => {
          first.remove();
          return { under: next, expected: ['Oslo'] };
        }],
        ['its element shows another one by then', (first, pressed, next) => {
          first.firstChild!.textContent = 'Oslo';
          pressed.firstChild!.textContent = 'Lima';
          next.remove();
          return { under: pressed, expected: ['Oslo'] };
        }],
        ['it has gone by then', (_, pressed, next) => {
          pressed.remove();
          return { under: next, expected: [] };
        }],
        ['it stays', (_, pressed) => ({ under: pressed, expected: ['Oslo'] })],
        // As the list shows, the page marks what is around it.
        ['it stays, hidden from a screen reader', (first, pressed, next) => {
          [first, pressed, next].forEach((chip) => chip.setAttribute('aria-hidden', 'true'));
          return { under: pressed, expected: ['Oslo'] };
        }],
      ];
      const start = (target: Element): void => {
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'touch' }));
      };
      // A touch sends all of its mouse events once the finger lifts.
      const end = (target: Element): void => {
        for (const type of ['mousedown', 'mouseup', 'click']) {
          target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
        }
      };

      // Chips without a `@key` before the input have Blazor replace the input when one of them goes.
      it.each([false, true].flatMap((replaced) => MOVES_AWAY.map(([name, act]) => [`${name}${replaced ? ', and the input is another one' : ''}`, act, replaced] as const)))('port: on Server a press on a chip\'s remove button removes that chip or none: %s', (name, act, replaced) => {
        const chips = document.createElement('div');
        chips.id = 'the-chips';
        const { input, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: 'the-chips', inputId: 'the-input' });
        input.id = 'the-input';
        const removed: string[] = [];
        const scripts: boolean[] = [];
        const [first, pressed, next] = ['Bern', 'Oslo', 'Lima'].map((name) => {
          const chip = document.createElement('div');
          chip.id = `chip-${name}`;
          chip.innerHTML = `<span>${name}</span><button type="button" aria-label="Remove">x</button>`;
          chips.append(chip);
          const button = chip.querySelector('button')!;
          const removeFake = createFakeTwin();
          handles.push(createAttach(desktop)(button, options({ part: 'chip-remove', inputId: 'the-input' }), removeFake.twin));
          button.addEventListener('click', (event) => {
            removed.push(chip.firstChild!.textContent!);
            // Where the page makes the click, it stands for the person's: one of a script's own goes ahead of a submission that waits.
            const env = platform.env as { jsdom: boolean };
            env.jsdom = false;
            scripts.push(event.detail === 0 && isScriptsClick(event));
            env.jsdom = true;
          });
          return chip;
        }) as HTMLElement[] as [HTMLElement, HTMLElement, HTMLElement];
        document.body.append(chips);
        cleanups.push(() => chips.remove());
        handles.push(createAttach(desktop)(chips, options({ part: 'chips', inputId: 'the-input', chipIds: ['chip-Bern', 'chip-Oslo', 'chip-Lima'] }), createFakeTwin().twin));
        const downs: EventTarget[] = [];
        chips.addEventListener('mousedown', (event) => downs.push(event.target!));
        const button = pressed.querySelector('button')!;
        start(button);
        const { under, expected } = act(first, pressed, next);
        if (replaced) {
          handle.dispose();
          input.remove();
        }
        end(under.querySelector('button')!);

        expect([removed, downs.length]).toEqual([expected, name.startsWith('it stays') ? 1 : 0]);
        expect(scripts).toEqual(expected.map(() => false));
      });

      // The review of 2026-12-29: an item that shows a hint while it is highlighted has another text by the click, and so has an element Blazor
      // uses again for another item. The page can't tell the two apart, so C# hears of the press ahead of its click and has the last word.
      describe('on an item whose text changes meanwhile', () => {
        const pressed = (texts = ['Bern', 'Oslo', 'Lima'], synchronous = false, prepare?: (items: HTMLElement[]) => void) => {
          const { harness, handle: input, listId, clicks, fake } = setupList(texts, {}, synchronous);
          const handle = input as ComboboxInputTwinHandle;
          const items = texts.map((_, index) => harness.item(index));
          prepare?.(items);
          // What C# hears, in order: the reports, without their number, and the clicks.
          const heard: unknown[] = [];
          const numbers = new Set<number>();
          let taken = 0;
          const take = (): void => {
            const reports = fake.reports.filter(({ method }) => method.startsWith('OnItemPress'));
            reports.slice(taken).forEach(({ method, payload }) => {
              const { number, ...rest } = payload as { number: number };
              numbers.add(number);
              heard.push([method, rest]);
            });
            taken = reports.length;
          };
          items.forEach((item, index) => item.addEventListener('click', () => {
            take();
            heard.push(`click ${index}`);
          }));
          const mouse = (type: string, target: Element, clientX = 0): boolean => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, clientX }));
          start(items[1]!);
          mouse('mousedown', items[1]!);
          take();
          const end = (target: Element, clientX?: number): void => ['mouseup', 'click'].forEach((type) => mouse(type, target, clientX));
          const answers = (keyAck: number): void => handle.update(options({ ...state, listId, keyAck }));
          return { items, clicks, fake, heard, numbers, end, handle, answers, began: ['OnItemPress', { id: items[1]!.id }] };
        };

        it.each([
          ['shows a hint', 'Oslo, Enter chooses it', 0],
          ['has a shorter text', 'Os', 0],
          ['shows another item', 'Oslo Nord', 0],
          ['shows another item, with a finger that moves on it', 'Oslo Nord', 30],
        ])('port: on Server the click on an item that %s by then goes to C#, which hears first that the text has changed', async (_, text, clientX) => {
          const { items, fake, heard, numbers, end, began } = pressed();
          await fake.line.send(() => undefined);
          items[1]!.textContent = text;
          end(items[1]!, clientX);

          expect([heard, numbers.size]).toEqual([[began, ['OnItemPressEnd', { id: null, changed: true }], 'click 1'], 1]);
        });

        it.each([
          ['ahead of C#\'s answer to the press names the press again, which can have been lost', false, [['OnItemPressEnd', { id: null, changed: false }]]],
          ['behind it needs no second message', true, []],
        ])('port: on Server a click %s', async (_, answered, expected) => {
          const { items, fake, heard, end, began } = pressed();
          if (answered) {
            await fake.line.send(() => undefined);
          }
          end(items[1]!);

          expect(heard).toEqual([began, ...expected, 'click 1']);
        });

        it('port: on Server C# hears of the click the page makes on the element that shows the item by then', () => {
          const { items, heard, end, began } = pressed();
          ['Oslo', 'Lima', 'Rome'].forEach((text, index) => (items[index]!.textContent = text));
          end(items[1]!);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: items[0]!.id, changed: false }], 'click 0']);
        });

        it('port: on Server an item that moved away and shows a hint gets its click', () => {
          const { items, heard, end, began } = pressed();
          items[1]!.textContent = 'Oslo, Enter chooses it';
          end(items[2]!);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: items[1]!.id, changed: true }], 'click 1']);
        });

        it('port: on Server an item that shows a hint gets its click, also where another one had the same text at the press', () => {
          const { items, heard, end, began } = pressed(['Oslo', 'Oslo', 'Lima']);
          items[1]!.textContent = 'Oslo, Enter chooses it';
          end(items[1]!);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: null, changed: true }], 'click 1']);
        });

        it('port: on Server an element that has another id by then gets no click of the browser\'s', () => {
          const { items, heard, end, began } = pressed();
          items[1]!.id = 'another';
          items[1]!.textContent = 'Lima';
          end(items[1]!);

          expect(heard).toEqual([began]);
        });

        it('port: on Server an element that has another id and the same text by then has not changed for C#, where the browser clicks it under a finger that moves on it', () => {
          const { items, heard, end, began } = pressed();
          items[1]!.id = 'another';
          end(items[1]!, 30);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: null, changed: false }], 'click 1']);
        });

        it.each([['has changed where its picture has', 'fr', true], ['has not changed with the same picture', 'de', false]])('port: on Server an item without a text %s', (_, flag, changed) => {
          const show = (item: Element, name: string): string => (item.innerHTML = `<img src="data:,${name}">`);
          const { items, heard, end, began } = pressed(undefined, false, (all) => all.forEach((item, index) => show(item, ['ch', 'de', 'pe'][index]!)));
          show(items[1]!, flag);
          end(items[1]!);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: null, changed }], 'click 1']);
        });

        // Razor keeps the white space between an indicator and the picture beside it.
        it.each([['has changed where its picture has', 'fr', true], ['has not changed with the same picture', 'de', false]])('port: on Server an item with a picture beside another element %s', (_, flag, changed) => {
          const show = (item: Element, name: string): string => (item.innerHTML = `<span aria-hidden="true"></span>\n    <img src="data:,${name}">`);
          const { items, heard, end, began } = pressed(undefined, false, (all) => all.forEach((item, index) => show(item, ['ch', 'de', 'pe'][index]!)));
          show(items[1]!, flag);
          end(items[1]!);

          expect(heard).toEqual([began, ['OnItemPressEnd', { id: null, changed }], 'click 1']);
        });

        it('port: on Server an item without an id, of which C# can be told nothing, gets no click once its text has changed', { tags: ['coverage'] }, () => {
          const { harness, clicks, fake } = setupList(['Bern', 'Oslo']);
          harness.item(1).removeAttribute('id');
          start(harness.item(1));
          harness.item(1).textContent = 'Lima';
          end(harness.item(1));

          expect([clicks, fake.reports.filter(({ method }) => method.startsWith('OnItemPress'))]).toEqual([[], []]);
        });

        // C# asks behind the render that was on its way as the click went out (ADR 04 Amendments 2026-12-30, "C# asks the page about a command").
        it.each([
          ['the same text', (item: HTMLElement) => item.setAttribute('data-highlighted', ''), 'yes'],
          ['another text', (item: HTMLElement) => (item.textContent = 'Lima'), null],
          ['the same text, but has left the page', (item: HTMLElement) => item.remove(), null],
          // What the documents advise for a hint in the highlighted command.
          ['the same text and a hint', (item: HTMLElement) => item.insertAdjacentHTML('beforeend', '<kbd>Enter</kbd>'), null],
          ['the same text and a hint with aria-hidden', (item: HTMLElement) => item.insertAdjacentHTML('beforeend', '<kbd aria-hidden="true">Enter</kbd>'), 'yes'],
        ])('port: on Server the page tells C# whether the item a click went to still shows what it did: %s', (_, render, answer) => {
          const { items, numbers, end, handle } = pressed();
          end(items[1]!);
          render(items[1]!);

          expect(handle.showsClicked([...numbers][0]!)).toBe(answer);
        });

        it('port: on Server the page answers for the element it has clicked itself, and for the item a finger moved on to', () => {
          const moved = pressed();
          ['Oslo', 'Lima', 'Rome'].forEach((text, index) => (moved.items[index]!.textContent = text));
          moved.end(moved.items[1]!);
          moved.items[1]!.textContent = 'Paris';
          const answers = [moved.handle.showsClicked([...moved.numbers][0]!)];
          const finger = pressed();
          finger.end(finger.items[2]!, 30);
          finger.items[1]!.textContent = 'Paris';
          answers.push(finger.handle.showsClicked([...finger.numbers][0]!));
          finger.items[2]!.textContent = 'Rome';
          answers.push(finger.handle.showsClicked([...finger.numbers][0]!));

          expect(answers).toEqual(['yes', 'yes', null]);
        });

        it('port: on Server the page answers for a click while C# has not answered it, also behind the next one, and for no other', () => {
          const { items, fake, end, handle, answers } = pressed();
          end(items[1]!);
          start(items[2]!);
          end(items[2]!);
          const [first, second] = fake.reports.filter(({ method }) => method === 'OnItemPress').map(({ payload }) => (payload as { number: number }).number);
          const ask = (): (string | null)[] => [first!, second!, second! + 1].map((number) => handle.showsClicked(number));
          const shown = ask();
          items[1]!.textContent = 'Rome';
          const waiting = ask();
          const keys = fake.reports.filter(({ method }) => method === 'OnKeysWait').map(({ payload }) => (payload as { number: number }).number);
          answers(keys[0]!);
          const between = ask();
          answers(keys.at(-1)!);

          expect([shown, waiting, between, ask()]).toEqual([['yes', 'yes', null], [null, 'yes', null], [null, 'yes', null], [null, null, null]]);
        });

        it('port: on WebAssembly a press on an item reports nothing more', { tags: ['coverage'] }, () => {
          const { items, heard, end } = pressed(undefined, true);
          items[1]!.textContent = 'Oslo, Enter chooses it';
          end(items[1]!);

          expect(heard).toEqual(['click 1']);
        });
      });

      // The review of 2026-12-29: a mouse is still where a finger is not, so one that has slid off by less than 10 pixels has left the control.
      describe('of a mouse', () => {
        const place = (element: Element, left: number, top: number, width: number, height: number): void => {
          element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
        };
        const at = (type: string, target: Element, x: number, y: number): void => {
          const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 1 };
          target.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...init, isPrimary: true, pointerType: 'mouse' }) : new MouseEvent(type, init));
        };
        // Three items, 20 pixels high each, and a press in the last lines of the second one. The list prevents its `pointerdown`, so a browser sends no
        // `mousedown`, `mousemove` and `mouseup` for it, and a release on another item has its click on the list.
        const list = (synchronous: boolean): { items: HTMLElement[]; parent: HTMLElement; clicks: () => string[] } => {
          const { harness, listId, clicks } = setupList(['Bern', 'Oslo', 'Lima'], {}, synchronous);
          const parent = document.getElementById(listId)!;
          handles.push(attach(parent, options({ part: 'list', open: true, listId }), createFakeTwin({ synchronous }).twin));
          const items = [0, 1, 2].map((index) => harness.item(index));
          items.forEach((item, index) => place(item, 0, 20 + 20 * index, 100, 20));
          at('pointerdown', items[1]!, 50, 58);
          return { items, parent, clicks: () => clicks.filter((text) => items.some((item) => item.textContent === text)) };
        };

        it.each([['WebAssembly', true], ['Server', false]] as const)('port: on %s one that slides on to the next item chooses nothing, where nothing moved on the page', (_, synchronous) => {
          const { items, parent, clicks } = list(synchronous);
          at('pointerup', items[2]!, 50, 63);
          at('click', parent, 50, 63);

          expect(clicks()).toEqual([]);
        });

        it.each([['WebAssembly', true], ['Server', false]] as const)('port: on %s one that slides off a chip\'s remove button takes its press back', (_, synchronous) => {
          const chips = document.createElement('div');
          chips.id = 'the-chips';
          chips.innerHTML = '<div id="chip-a"><span>Bern</span><button type="button">x</button></div>';
          document.body.append(chips);
          const { input } = setupInput('', { multiple: true, hasValue: true, chipsId: 'the-chips' }, synchronous);
          input.id = 'the-input';
          const [chip, button] = [chips.firstElementChild!, chips.querySelector('button')!];
          place(chip, 0, 0, 60, 20);
          place(button, 45, 2, 16, 16);
          const fake = createFakeTwin({ synchronous });
          handles.push(attach(button, options({ part: 'chip-remove', inputId: 'the-input' }), fake.twin));
          handles.push(attach(chips, options({ part: 'chips', inputId: 'the-input', chipIds: ['chip-a'] }), createFakeTwin({ synchronous }).twin));
          let clicks = 0;
          button.addEventListener('click', () => (clicks += 1), true);
          ['pointerdown', 'mousedown'].forEach((type) => at(type, button, 50, 10));
          ['pointerup', 'mouseup', 'click'].forEach((type) => at(type, chip, 42, 10));

          expect(clicks).toBe(0);
        });

        it('port: on Server one that slid a little while a render moved the items chooses the one it pressed', { tags: ['coverage'] }, () => {
          const { items, parent, clicks } = list(false);
          items[0]!.remove();
          items.slice(1).forEach((item, index) => place(item, 0, 20 + 20 * index, 100, 20));
          at('pointerup', items[2]!, 50, 55);
          at('click', parent, 50, 55);

          expect(clicks()).toEqual(['Oslo']);
        });

        it('port: on Server one that stayed on its item chooses it, where something of the page came over it', { tags: ['coverage'] }, () => {
          const { clicks } = list(false);
          const over = document.createElement('div');
          document.body.append(over);
          ['pointerup', 'mouseup', 'click'].forEach((type) => at(type, over, 50, 58));

          expect(clicks()).toEqual(['Oslo']);
        });
      });

      it.each(MOVES_AWAY)('port: on Server a press on an item chooses that item or none: %s', (_, act) => {
        const { harness, clicks } = setupList(['Bern', 'Oslo', 'Lima']);
        const [first, pressed, next] = [0, 1, 2].map((index) => harness.item(index)) as [HTMLElement, HTMLElement, HTMLElement];
        start(pressed);
        const { under, expected } = act(first, pressed, next);
        end(under);

        expect(clicks).toEqual(expected);
      });
    });

    // The comparison with WebAssembly, an input inside the popup: `l`, ArrowDown, Enter, Enter chose, and the second Enter was lost with the
    // popup. In Base UI the focus is back on the trigger by then, which opens the popup again.
    it('port: on Server the keys behind an Enter that waited in the popup and closed it run where its focus returns to', async () => {
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], { insidePopup: true });
      const input = harness.reference as HTMLInputElement;
      const trigger = document.createElement('button');
      document.body.append(trigger);
      cleanups.push(() => trigger.remove());
      const heard: string[] = [];
      trigger.addEventListener('keydown', (event) => heard.push(event.key));
      typeInto(input, 'l');
      ['ArrowDown', 'Enter', 'Enter', 'ArrowDown'].forEach((key) => keyDown(input, key));
      answer(handle, fake, { ...state, listId, insidePopup: true, inputAck: 1, value: 'l', valueRevision: 1 });
      // The close comes a round trip behind the Enter's click.
      await new Promise((resolve) => setTimeout(resolve, 20));
      harness.setOpen(false);
      trigger.focus();

      await vi.waitFor(() => expect(heard).toEqual(['Enter', 'ArrowDown']));
    });

    // ADR 04 Amendments 2026-12-26, "a Tab behind a second choice, with the input in the popup": it left the input ahead of the keys that open the
    // popup again on the trigger, which then ran nowhere, and a form had the first choice.
    it.each([
      ['closed the popup', false, 1, true],
      ['closed the popup, with nothing between', false, 0, false],
      ['left the popup open', true, 1, true],
    ])('port: on Server a Tab behind keys that wait for an Enter that %s', async (_, open, between, waits) => {
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], { insidePopup: true });
      const input = harness.reference as HTMLInputElement;
      const [trigger, next] = [document.createElement('button'), document.createElement('button')];
      document.body.append(trigger, next);
      cleanups.push(() => [trigger, next].forEach((button) => button.remove()));
      const heard: string[] = [];
      [trigger, next].forEach((element, index) => element.addEventListener('keydown', ({ key }) => heard.push(`${key} ${index + 1}`)));
      input.focus();
      typeInto(input, 'l');
      ['ArrowDown', 'Enter', ...['Enter', 'ArrowDown'].slice(0, 2 * between)].forEach((key) => keyDown(input, key));
      expect(keyDown(input, 'Tab').defaultPrevented).toBe(waits);
      if (!waits) {
        return;
      }
      keyDown(input, 'Enter');
      answer(handle, fake, { ...state, listId, insidePopup: true, inputAck: 1, value: 'l', valueRevision: 1 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (!open) {
        harness.setOpen(false);
        trigger.focus();
      }
      answerAll(handle, fake, { ...state, listId, insidePopup: true, open, inputAck: 1, value: 'l', valueRevision: 1 });

      await vi.waitFor(() => expect(heard).toEqual(open ? ['Enter 1'] : ['Enter 1', 'ArrowDown 1', 'Tab 1', 'Enter 2']));
    });

    // ADR 04 Amendments 2026-12-29, "an answer that comes with the close, with the input in the popup": a busy server's render and its answer to the
    // Enter come in one frame, ahead of the focus's way back, and the next key ran in the input of the closed popup.
    it('port: on Server the keys behind an Enter that closed the popup around the input wait for the focus to go back, also with C#\'s answer there', async () => {
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], { insidePopup: true });
      const input = harness.reference as HTMLInputElement;
      const trigger = document.createElement('button');
      document.body.append(trigger);
      cleanups.push(() => trigger.remove());
      const heard: string[] = [];
      trigger.addEventListener('keydown', ({ key }) => heard.push(`${key} trigger`));
      input.addEventListener('keydown', ({ key }) => heard.push(`${key} input`));
      input.focus();
      typeInto(input, 'l');
      ['ArrowDown', 'Enter', 'Enter', 'l', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      answer(handle, fake, { ...state, listId, insidePopup: true, inputAck: 1, value: 'l', valueRevision: 1 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      heard.length = 0;
      harness.setOpen(false);
      answerAll(handle, fake, { ...state, listId, insidePopup: true, open: false, inputAck: 1, value: 'l', valueRevision: 1 });
      const before = [...heard];
      trigger.focus();

      await vi.waitFor(() => expect([before, heard]).toEqual([[], ['Enter trigger', 'l trigger', 'ArrowDown trigger', 'Enter trigger']]));
    });

    it.each(['while it fades', 'after a short fade'])('port: on Server the keys behind an Enter that closed the popup around the input run in it where the popup fades out: %s', async (when) => {
      const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo'], { insidePopup: true });
      const input = harness.reference as HTMLInputElement;
      const popup = document.createElement('div');
      let ends = (): void => {};
      const fade = { effect: { getTiming: () => ({ duration: 1, iterations: 1 }) }, playState: 'running', finished: new Promise<void>((resolve) => { ends = resolve; }) };
      popup.getAnimations = () => (popup.hasAttribute('data-closed') && fade.playState === 'running' ? [fade as unknown as Animation] : []);
      input.replaceWith(popup);
      popup.append(input);
      const exit = { mounted: true, status: null, enableIdleState: false, deferEndingState: false, keepMounted: true, hiddenUntilFound: false, hiddenWhenUnmounted: true, suppressEndingStyle: false, reportOpenComplete: false, revealOnBeforeMatch: false, unmountRequests: 0, externalExit: false, openSelector: null };
      const transitions = attachTransitions(popup, JSON.stringify({ ...exit, open: true }), createFakeTwin().twin);
      cleanups.push(() => { transitions.dispose(); popup.remove(); });
      const heard: string[] = [];
      input.focus();
      typeInto(input, 'l');
      ['ArrowDown', 'Enter', 'ArrowDown'].forEach((key) => keyDown(input, key));
      answer(handle, fake, { ...state, listId, insidePopup: true, inputAck: 1, value: 'l', valueRevision: 1 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      input.addEventListener('keydown', ({ key }) => heard.push(key));
      harness.setOpen(false);
      popup.setAttribute('data-closed', '');
      transitions.update(JSON.stringify({ ...exit, open: false }));
      if (when === 'after a short fade') {
        await new Promise((resolve) => setTimeout(resolve, 40));
        fade.playState = 'finished';
        ends();
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      answerAll(handle, fake, { ...state, listId, insidePopup: true, open: false, inputAck: 1, value: 'l', valueRevision: 1 });

      expect(heard).toEqual(['ArrowDown']);
    });

    // An application can give the dialog an id of its own. Blazor marks an element of the application's with classes, and builds one otherwise.
    it.each([
      ['the usual id', (dialog: HTMLElement) => { dialog.id = 'components-reconnect-modal'; }],
      ['an id of the application\'s', (dialog: HTMLElement) => { dialog.id = 'lost'; dialog.className = 'my-dialog components-reconnect-show'; }],
      ['an id of the application\'s, built by Blazor', (dialog: HTMLElement) => {
        dialog.id = 'lost';
        dialog.tabIndex = -1;
        dialog.attachShadow({ mode: 'open' }).innerHTML = '<div class="components-reconnect-overlay"><button type="button">Retry</button></div>';
      }],
    ] as const)('port: on Server the dialog that tells of a lost connection, with %s, takes the focus from no Enter that waits', (_, mark) => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
      const input = harness.reference as HTMLInputElement;
      const dialog = document.createElement('div');
      dialog.innerHTML = '<button type="button">Retry</button>';
      mark(dialog);
      document.body.append(dialog);
      cleanups.push(() => dialog.remove());
      input.focus();
      typeInto(input, 'l');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      (dialog.shadowRoot === null ? dialog.querySelector('button')! : dialog).focus();
      input.focus();
      answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

      expect(clicks).toEqual(['Bern']);
    });

    // ADR 04 Amendments 2026-12-24, "a text no key types waits for the keys before it": an input method that began to compose dropped them, and
    // the text it wrote was in the input ahead of the choice.
    describe('a text no key types, behind keys that wait', () => {
      const compose = (input: HTMLInputElement, ...steps: string[]): { end: (data?: string) => void } => {
        const [from, to, before] = [input.selectionStart!, input.selectionEnd!, input.value];
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        const write = (data: string): void => {
          input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertCompositionText', data, isComposing: true }));
          input.value = before.slice(0, from) + data + before.slice(to);
          input.setSelectionRange(from + data.length, from + data.length);
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data, isComposing: true }));
        };
        steps.forEach(write);
        return { end: (data = steps.at(-1)!) => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data })) };
      };
      const texts = (fake: FakeTwin): string[] => fake.reported<ComboboxInputChange>('OnInputChange').map(({ text }) => text);

      it('port: on Server a composition behind an Enter that waits comes behind its choice', () => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const composition = compose(input, 'n', '\u306B');
        answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        const during = [[...clicks], input.value];
        harness.setOpen(false);
        answerAll(handle, fake, { open: false, mounted: false, listId, inputAck: 1, value: 'Bern', valueRevision: 2 });
        const composed = input.value;
        composition.end();
        answerAll(handle, fake, { open: false, mounted: false, listId, inputAck: 1, value: 'Bern', valueRevision: 2 });

        expect([during, composed, input.value, texts(fake)]).toEqual([[['Bern'], 'l\u306B'], 'l\u306B', 'Bern\u306B', ['l', 'Bern\u306B']]);
      });

      it.each([
        ['', []],
        [' whose browser reports the text once more', ['input']],
      ])('port: on Server a composition behind an Enter C# has not answered comes behind its choice%s', (_, repeats) => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const composition = compose(input, '\u00E9');
        composition.end();
        repeats.forEach((type) => input.dispatchEvent(new InputEvent(type, { bubbles: true, inputType: 'insertCompositionText', data: '\u00E9' })));
        const before = [input.value, texts(fake)];
        harness.setOpen(false);
        answerAll(handle, fake, { open: false, mounted: false, listId, value: 'Bern', valueRevision: 1 });

        expect([before, input.value, texts(fake)]).toEqual([['', []], 'Bern\u00E9', ['Bern\u00E9']]);
      });

      it('port: on Server the letters that wait before a composition are written before its text', () => {
        const { harness, handle, listId, fake } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        ['ArrowDown', 'Enter', 'x'].forEach((key) => keyDown(input, key));
        const composition = compose(input, '\u00E9');
        harness.setOpen(false);
        answerAll(handle, fake, { open: false, mounted: false, listId, value: 'Bern', valueRevision: 1 });
        const during = input.value;
        composition.end();
        answerAll(handle, fake, { open: false, mounted: false, listId, value: 'Bern', valueRevision: 1 });

        expect([during, input.value]).toEqual(['\u00E9', 'Bernx\u00E9']);
      });

      // A person composes for longer than the answer to a key ever takes: the bound of the wait passed, and the Enter was dropped.
      it.each([
        ['an Autocomplete', { selection: 'none', autoHighlight: 'input-change' }, ['Enter', 'x']],
        ['a Combobox', {}, ['ArrowDown', 'Enter', 'x']],
      ] satisfies [string, Partial<ComboboxOptions>, string[]][])('port: on Server the keys that wait for the end of a composition wait however long it takes: %s', async (_, extra, keys) => {
        vi.useFakeTimers();
        try {
          const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], extra);
          const input = harness.reference as HTMLInputElement;
          input.focus();
          typeInto(input, 'l');
          keys.forEach((key) => keyDown(input, key));
          const composition = compose(input, '\u00E9');
          const typed = { ...state, ...extra, listId, inputAck: 1, value: 'l', valueRevision: 1 };
          const chosen = { open: false, mounted: false, ...extra, listId, inputAck: 1, value: 'Bern', valueRevision: 2 };
          answer(handle, fake, typed);
          const answerAct = (): void => {
            harness.setOpen(clicks.length === 0);
            answerAll(handle, fake, clicks.length === 0 ? typed : chosen);
          };
          answerAct();
          await vi.advanceTimersByTimeAsync(20_000);
          composition.end();
          answerAct();
          answerAct();

          expect([clicks, input.value]).toEqual([['Bern'], 'Bernx\u00E9']);
        } finally {
          vi.useRealTimers();
        }
      });

      it('port: on Server a composition that is canceled leaves the keys that wait to go on', () => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        compose(input, 'n', '').end('');
        answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });

        expect([clicks, input.value, texts(fake)]).toEqual([['Bern'], 'l', ['l']]);
      });

      it('port: on Server a composition over other text than the selected one ends the keys that wait, and keeps its text', () => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        typeInto(input, 'le');
        ['ArrowDown', 'Enter', 'x'].forEach((key) => keyDown(input, key));
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'e' }));
        input.value = 'l\u00E9';
        input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '\u00E9' }));
        answerAll(handle, fake, { ...state, listId, inputAck: 1, value: 'le', valueRevision: 1 });

        expect([clicks, input.value, texts(fake)]).toEqual([[], 'l\u00E9', ['le', 'l\u00E9']]);
      });

      it.each(['insertText', 'insertFromDrop'])('port: on Server a text of an %s without a key waits with them', (inputType) => {
        const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo']);
        const input = harness.reference as HTMLInputElement;
        input.focus();
        typeInto(input, 'l');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        const event = new InputEvent('beforeinput', { inputType, data: '\u{1F600}', bubbles: true, cancelable: true });
        input.dispatchEvent(event);
        const waits = [event.defaultPrevented, input.value];
        answer(handle, fake, { ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        harness.setOpen(false);
        answerAll(handle, fake, { open: false, mounted: false, listId, inputAck: 1, value: 'Bern', valueRevision: 2 });

        expect([waits, clicks, input.value]).toEqual([[true, 'l'], ['Bern'], 'Bern\u{1F600}']);
      });
    });

    // ADR 04 Amendments 2026-12-24, "the shortcuts that edit the text wait for the keys before them": the browser ran them at once, on the text
    // from before the choice, and the changed text dropped the Enter.
    describe('the shortcuts that edit the text or move the caret', () => {
      const MAC = 'macOS';
      const OTHER = 'Windows';
      // The text with the caret, or the selection between two, after the keys behind an Enter that chooses `one two`.
      const ends = (system: string, shortcut: string, behind: string[] = []): [boolean, string, string[]] => {
        const commands: string[] = [];
        const doc = document as unknown as { execCommand?: unknown; queryCommandSupported?: unknown };
        doc.execCommand = (command: string) => commands.push(command);
        doc.queryCommandSupported = () => false;
        cleanups.push(() => {
          delete doc.execCommand;
          delete doc.queryCommandSupported;
        });
        const { input, fake, handle } = setupInput('l', { hasValue: true }, false, { ...desktop, os: { ...desktop.os, mac: system === MAC, windows: system !== MAC } });
        input.focus();
        // An Escape on the closed input, which C# has still to answer, as it has an Enter.
        keyDown(input, 'Escape');
        const pressed = [shortcut, ...behind].map((keys) => {
          const parts = keys.split('+');
          const event = new KeyboardEvent('keydown', { key: parts.pop()!, ctrlKey: parts.includes('Control'), metaKey: parts.includes('Meta'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift'), bubbles: true, cancelable: true });
          input.dispatchEvent(event);
          return event.defaultPrevented;
        });
        answerAll(handle, fake, { value: 'one two', valueRevision: 1 });
        const [from, to] = [input.selectionStart!, input.selectionEnd!];
        const [before, selected, after] = [input.value.slice(0, from), input.value.slice(from, to), input.value.slice(to)];
        return [pressed[0]!, selected === '' ? `${before}|${after}` : `${before}[${selected}]${after}`, commands];
      };

      it.each([
        [MAC, 'Alt+ArrowLeft', 'one |two'],
        [MAC, 'Shift+Alt+ArrowLeft', 'one [two]'],
        [MAC, 'Alt+Backspace', 'one |'],
        [MAC, 'Meta+ArrowLeft', '|one two'],
        [MAC, 'Shift+Meta+ArrowLeft', '[one two]'],
        [MAC, 'Meta+Backspace', '|'],
        [MAC, 'Meta+a', '[one two]'],
        [MAC, 'Control+a', '|one two'],
        [MAC, 'Control+h', 'one tw|'],
        [MAC, 'Control+b', 'one tw|o'],
        [OTHER, 'Control+ArrowLeft', 'one |two'],
        [OTHER, 'Shift+Control+ArrowLeft', 'one [two]'],
        [OTHER, 'Control+Backspace', 'one |'],
        [OTHER, 'Control+a', '[one two]'],
      ])('port: on Server, %s, %s behind an Enter edits the text of the choice: %s', (system, shortcut, text) => {
        expect(ends(system, shortcut)).toEqual([true, text, []]);
      });

      it.each([
        [MAC, 'Control+a', 'Alt+ArrowRight', 'one| two'],
        [MAC, 'Control+a', 'Alt+Delete', '| two'],
        [MAC, 'Control+a', 'Control+f', 'o|ne two'],
        [MAC, 'Control+a', 'Control+d', '|ne two'],
        [MAC, 'Control+a', 'Control+k', '|'],
        [MAC, 'Control+a', 'Control+e', 'one two|'],
        [MAC, 'Control+a', 'Meta+ArrowRight', 'one two|'],
        [OTHER, 'Control+z', 'Control+ArrowRight', 'one two|'],
      ])('port: on Server, %s, %s and then %s behind an Enter edit the text of the choice: %s', (system, first, second, text) => {
        expect(ends(system, first, [second])[1]).toBe(text);
      });

      it.each([
        [MAC, 'Meta+z', 'undo'],
        [MAC, 'Shift+Meta+z', 'redo'],
        [MAC, 'Meta+x', 'cut'],
        [MAC, 'Meta+c', 'copy'],
        [OTHER, 'Control+z', 'undo'],
        [OTHER, 'Control+y', 'redo'],
        [OTHER, 'Control+x', 'cut'],
      ])('port: on Server, %s, %s behind an Enter is the browser\'s %s on the text of the choice', (system, shortcut, command) => {
        expect(ends(system, shortcut)).toEqual([true, 'one two|', [command]]);
      });

      it.each([
        [MAC, 'Meta+b'],
        [MAC, 'Control+Alt+ArrowLeft'],
        [OTHER, 'Control+b'],
        [OTHER, 'Control+Alt+a'],
      ])('port: on Server, %s, %s behind an Enter stays the browser\'s', { tags: ['coverage'] }, (system, shortcut) => {
        expect(ends(system, shortcut)[0]).toBe(false);
      });
    });

    // The review of 2026-12-29: in an Autocomplete such a key wrote the letters at once, which drops the Enter before them.
    describe('behind an Enter and a letter that wait in an Autocomplete', () => {
      const highlights = { selection: 'none', autoHighlight: 'input-change' } as const;
      // `l`, Enter, `x` and then the key, as a browser runs them: what the Enter chose, and the text in the end.
      const ends = (key: string, init: KeyboardEventInit, types: string | null): [string[], string] => {
        const { harness, handle, listId, clicks, fake } = setupList(['Lima', 'Oslo'], highlights);
        const input = harness.reference as HTMLInputElement;
        typeInto(input, 'l');
        ['Enter', 'x'].forEach((name) => keyDown(input, name));
        const runs = input.dispatchEvent(new KeyboardEvent('keydown', { key, ...init, bubbles: true, cancelable: true, composed: true }));
        if (runs && types !== null && input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: types, bubbles: true, cancelable: true }))) {
          input.setRangeText(types, input.selectionStart!, input.selectionEnd!, 'end');
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: types }));
        }
        harness.update({ highlight: { index: 0, revision: 1 } });
        answer(handle, fake, { ...highlights, ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        const chosen = [...clicks];
        if (chosen.length > 0) {
          harness.setOpen(false);
          answerAll(handle, fake, { ...highlights, open: false, mounted: false, listId, inputAck: 1, value: 'Lima', valueRevision: 2 });
        }
        return [chosen, input.value];
      };

      it.each([
        ['a character typed with Option', '@', { altKey: true, code: 'KeyL' }, '@'],
        ['a character of a key without a name', 'Unidentified', {}, '@'],
      ])('port: on Server %s comes behind the choice', (_, key, init, types) => {
        expect(ends(key, init, types)).toEqual([['Lima'], 'Limax@']);
      });

      it.each(['F8', 'PageDown', 'NumLock', 'AudioVolumeUp'])('port: on Server %s, which does nothing to the text, leaves the Enter its choice', (key) => {
        expect(ends(key, {}, null)).toEqual([['Lima'], 'Limax']);
      });

      // A shortcut the page cannot run again meets the text at once, so what was typed before it has to be there.
      it.each([
        ['Control+q', 'q', { ctrlKey: true }],
        ['Meta+b', 'b', { metaKey: true }],
        ['Alt+ArrowUp', 'ArrowUp', { altKey: true }],
      ])('port: on Server %s, a shortcut of the browser\'s, still has the letters written before it', { tags: ['coverage'] }, (_, key, init) => {
        expect(ends(key, init, null)).toEqual([[], 'lx']);
      });
    });

    // The review of 2026-12-29: the 65th key and all behind it were prevented and never ran.
    describe('more than 64 keys behind an Enter that waits', () => {
      const highlights = { selection: 'none', autoHighlight: 'input-change' } as const;
      const ends = (act: (input: HTMLInputElement) => void): string => {
        const { harness, handle, listId, fake } = setupList(['Lima', 'Oslo'], highlights);
        const input = harness.reference as HTMLInputElement;
        typeInto(input, 'l');
        keyDown(input, 'Enter');
        act(input);
        harness.update({ highlight: { index: 0, revision: 1 } });
        answer(handle, fake, { ...highlights, ...state, listId, inputAck: 1, value: 'l', valueRevision: 1 });
        harness.setOpen(false);
        // C# answers the choice, and then the texts the keys behind it make.
        for (const inputAck of [1, 100, 100]) {
          answerAll(handle, fake, { ...highlights, open: false, mounted: false, listId, inputAck, value: 'Lima', valueRevision: 2 });
        }
        return input.value;
      };
      const letters = 'abcdefgh'.repeat(8);
      const type = (input: HTMLInputElement, text: string): void => [...text].forEach((letter) => keyDown(input, letter));

      it('port: on Server every letter typed is there in the end', () => {
        expect(ends((input) => type(input, `${letters}ijkl`))).toBe(`Lima${letters}ijkl`);
      });

      it('port: on Server every letter of a key held down is there in the end', () => {
        const held = (input: HTMLInputElement): void => {
          for (let index = 0; index < 80; index += 1) {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', repeat: index > 0, bubbles: true, cancelable: true, composed: true }));
          }
        };

        expect(ends(held)).toBe(`Lima${'x'.repeat(80)}`);
      });

      it('port: on Server a paste and a Backspace behind them are not lost', () => {
        const paste = (input: HTMLInputElement): void => {
          type(input, letters);
          input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: 'Rome', bubbles: true, cancelable: true }));
          keyDown(input, 'Backspace');
        };

        expect(ends(paste)).toBe(`Lima${letters}Rom`);
      });
    });

    it('port: on Server a press on a chip\'s remove button behind more than 64 keys that wait still removes the chip', () => {
      const several = { multiple: true, hasValue: true, chipsId: 'none', inputId: 'the-input' } as const;
      const { input, fake, handle } = setupInput('', several);
      input.id = 'the-input';
      const button = document.createElement('button');
      document.body.append(button);
      const removeFake = createFakeTwin();
      handles.push(createAttach(desktop)(button, options({ part: 'chip-remove', inputId: 'the-input' }), removeFake.twin));
      input.focus();
      keyDown(input, 'Backspace');
      [...'abcdefgh'.repeat(8)].forEach((letter) => keyDown(input, letter));
      button.click();
      for (let inputAck = 0; inputAck < 70; inputAck += 1) {
        answerAll(handle, fake, { ...several, inputAck });
      }

      expect([...fake.reported<{ number?: number }>('OnRemove'), ...removeFake.reported<{ number?: number }>('OnRemove')].filter(({ number }) => number !== undefined)).toHaveLength(2);
    });

    // Keys that carry no text come from the system by themselves while one is held, and so do the mouse's moves.
    it('port: on Server the repeats of an arrow held down among the moves of a mouse wait at most to a limit', { tags: ['coverage'] }, () => {
      const { harness, handle, listId, fake, clicks } = setupList(['Bern', 'Oslo'], { selection: 'none', highlighted: -1 });
      const input = harness.reference as HTMLInputElement;
      ['ArrowDown', 'x'].forEach((key) => keyDown(input, key));
      let ran = 0;
      harness.reference.addEventListener('keydown', () => (ran += 1));
      for (let index = 0; index < 200; index += 1) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', repeat: index > 0, bubbles: true, cancelable: true, composed: true }));
        harness.item(index % 2).dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
        harness.item(index % 2).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: index }));
      }
      for (let inputAck = 0; inputAck < 100; inputAck += 1) {
        answerAll(handle, fake, { selection: 'none', ...state, listId, highlighted: harness.activeIndex ?? -1, inputAck, value: input.value, valueRevision: inputAck });
      }

      expect([ran > 1, ran <= 70, clicks]).toEqual([true, true, []]);
    });

    it('port: on Server a caret key that waited passes a whole character', () => {
      const { input, fake, handle } = setupInput('', { multiple: true, hasValue: true, chipsId: 'none' });
      input.focus();
      keyDown(input, 'Backspace');
      ['a', '\u{1F600}', 'ArrowLeft'].forEach((key) => keyDown(input, key));
      for (let inputAck = 0; inputAck < 3; inputAck += 1) {
        answerAll(handle, fake, { multiple: true, hasValue: true, chipsId: 'none', inputAck });
      }

      expect([input.value, input.selectionStart]).toEqual(['a\u{1F600}', 1]);
    });

    it('port: on Server an Enter in a textarea that waited adds the new line the browser would have', () => {
      const area = document.createElement('textarea');
      const form = document.createElement('form');
      let submits = 0;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submits += 1;
      });
      form.append(area);
      document.body.append(form);
      const fake = createFakeTwin();
      const handle = createAttach(desktop)(area, options({ multiple: true, hasValue: true, chipsId: 'none' }), fake.twin);
      handles.push(handle);
      area.focus();
      keyDown(area, 'Backspace');
      ['x', 'Enter'].forEach((key) => keyDown(area, key));
      for (let inputAck = 0; inputAck < 3; inputAck += 1) {
        answerAll(handle, fake, { multiple: true, hasValue: true, chipsId: 'none', inputAck });
      }

      expect([area.value, submits]).toEqual(['x\n', 0]);
    });

    it('port: on WebAssembly no key waits', { tags: ['coverage'] }, () => {
      const { harness } = setupList(['Bern', 'Oslo'], { selection: 'none', highlighted: -1 }, true);
      const input = harness.reference as HTMLInputElement;
      const waits = ['ArrowDown', 'x', 'ArrowLeft', 'Backspace', 'ArrowUp'].map((key) => keyDown(input, key).defaultPrevented);

      expect(waits).toEqual([true, false, false, false, true]);
    });
  });

  // The second review of the lost answers, 2026-12-17: an Enter waited five seconds at most and then chose from the items of the
  // query before. A server that is seconds behind still answers the query.
  it('port: an Enter held for a query waits for its items however long a slow server takes', async () => {
    vi.useFakeTimers();
    try {
      const { harness, handle, listId, clicks, fake } = setupList(['apple', 'banana', 'pineapple']);
      const input = harness.reference as HTMLInputElement;
      fake.line.set('slow');
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'ArrowDown');
      const enter = keyDown(input, 'Enter');
      await vi.advanceTimersByTimeAsync(23_000);
      expect([enter.defaultPrevented, clicks, fake.reported('OnEnterClose')]).toEqual([true, [], []]);

      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(0);
      harness.setItems(['apple', 'pineapple']);
      handle.update(options({ open: true, mounted: true, listId, inputAck: 1, value: 'p', valueRevision: 1 }));

      expect(clicks).toEqual(['pineapple']);
    } finally {
      vi.useRealTimers();
    }
  });

  // WebKit's edit command fires a `beforeinput`; the page makes the others' (interactions `editText`). It would hold the text again.
  describe.each([['with', true], ['without', false]] as const)('port: a text behind an Enter whose items never come is written after five seconds, by a command %s a beforeinput', (_, fires) => {
    beforeEach(() => {
      vi.useFakeTimers();
      Object.assign(document, {
        queryCommandSupported: () => true,
        execCommand: (command: string, __: boolean, data: string) => {
          const field = document.activeElement as HTMLInputElement;
          const init = { inputType: command, data, bubbles: true };
          if (!fires || field.dispatchEvent(new InputEvent('beforeinput', { ...init, cancelable: true }))) {
            field.setRangeText(data, field.selectionStart!, field.selectionEnd!, 'end');
            field.dispatchEvent(new InputEvent('input', init));
          }
        },
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      delete (document as Partial<Document>).execCommand;
      delete (document as Partial<Document>).queryCommandSupported;
    });

    it.each(['typed', 'pasted'] as const)('%s', async (how) => {
      const { harness } = setupList(['apple', 'banana', 'pineapple']);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'p');
      keyDown(input, 'Enter');
      if (how === 'typed') {
        keyDown(input, 'x');
      } else {
        input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: 'x', bubbles: true, cancelable: true }));
      }
      await vi.advanceTimersByTimeAsync(4_900);
      expect(input.value).toBe('p');

      await vi.advanceTimersByTimeAsync(200);

      expect(input.value).toBe('px');
    });
  });

  it('port: an Enter held for a query that was lost with the connection chooses nothing, and the next one acts on the list shown', async () => {
    vi.useFakeTimers();
    try {
      const { harness, clicks, fake } = setupList(['apple', 'banana']);
      const input = harness.reference as HTMLInputElement;
      fake.line.set('down');
      typeInto(input, 'b');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(60_000);
      expect([clicks, fake.reported('OnEnterClose')]).toEqual([[], []]);

      keyDown(input, 'Enter');

      expect(clicks).toEqual(['apple']);
    } finally {
      vi.useRealTimers();
    }
  });

  // The third review of the lost answers, 2026-12-17: what waited behind that Enter ran by itself seconds later, and chose an item
  // or submitted the form; and the input kept the lost text when an item was chosen long after.
  it('port: the keys behind an Enter whose query was lost with the connection go with it, and the letters are still written', async () => {
    vi.useFakeTimers();
    try {
      const { harness, clicks, fake } = setupList(['apple', 'banana']);
      const input = harness.reference as HTMLInputElement;
      fake.line.set('down');
      typeInto(input, 'b');
      ['ArrowDown', 'Enter', 'ArrowDown', 'Enter', 'a', 'Home', 'n', 'End', 'x', 'y', 'Backspace', 'Enter'].forEach((key) => keyDown(input, key));
      expect(input.value).toBe('b');
      const highlighted = harness.activeIndex;
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(60_000);

      expect([clicks, fake.reported('OnEnterClose'), input.value, harness.activeIndex]).toEqual([[], [], 'nbax', highlighted]);
      expect((fake.reported('OnInputChange').at(-1) as { text: string }).text).toBe('nbax');
    } finally {
      vi.useRealTimers();
    }
  });

  // Issue 550, as the owner settled it on 2026-12-23 (ADR 21 Amendments, "a Combobox sends its lost text again"): the text is sent
  // again, as an Input's, and what C# committed meanwhile is not written over it. Written back, the answer to "l" made "l" of "li"
  // five to eight seconds later.
  describe('a text the connection took', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    type Sent = Pick<ComboboxInputChange, 'text' | 'seq' | 'acted' | 'closed'>;
    const texts = (fake: FakeTwin): Sent[] => fake.reported<ComboboxInputChange>('OnInputChange').map(({ text, seq, acted, closed }) => ({ text, seq, ...(acted && { acted }), ...(closed && { closed }) }));
    function lose(text = 'b') {
      const { harness, handle, listId, fake } = setupList(['apple', 'banana']);
      const input = harness.reference as HTMLInputElement;
      input.focus();
      fake.line.set('down');
      typeInto(input, text);
      return { harness, input, handle, listId, fake };
    }
    const reconnect = async (fake: FakeTwin): Promise<void> => {
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(10_000);
    };

    it('port: is sent again with its number, and stays over a value C# committed before it knew', async () => {
      const { input, handle, listId, fake } = lose();
      handle.update(options({ open: true, mounted: true, listId, value: 'early', valueRevision: 1 }));
      await reconnect(fake);

      expect([input.value, texts(fake)]).toEqual(['b', [{ text: 'b', seq: 1 }, { text: 'b', seq: 1 }]]);
      handle.update(options({ open: true, mounted: true, listId, value: 'late', valueRevision: 2 }));
      expect(input.value).toBe('b');
      handle.update(options({ open: true, mounted: true, listId, value: 'banana', valueRevision: 3, inputAck: 1 }));
      expect(input.value).toBe('banana');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(texts(fake)).toHaveLength(2);
    });

    it('port: is sent again when the connection took it a second time', async () => {
      const { fake } = lose();
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(4_900);
      fake.line.set('down');
      await vi.advanceTimersByTimeAsync(3_000);
      await reconnect(fake);

      expect(texts(fake).every(({ text, seq }) => text === 'b' && seq === 1)).toBe(true);
      expect(texts(fake).length).toBeGreaterThan(1);
    });

    it('port: is not sent again behind a newer one', async () => {
      const { input, fake } = lose();
      typeInto(input, 'ba');
      await reconnect(fake);

      expect([input.value, texts(fake)]).toEqual(['ba', [{ text: 'b', seq: 1 }, { text: 'ba', seq: 2 }, { text: 'ba', seq: 2 }]]);
    });

    it('port: is not sent again when C# took it and only its answer is missing', async () => {
      const { harness, fake } = setupList(['apple', 'banana']);
      typeInto(harness.reference as HTMLInputElement, 'b');
      await vi.advanceTimersByTimeAsync(60_000);

      expect(texts(fake)).toEqual([{ text: 'b', seq: 1 }]);
    });

    it('port: is not sent again into a composition, whose end sends the text', async () => {
      const { input, fake } = lose();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      await reconnect(fake);

      expect(texts(fake)).toEqual([{ text: 'b', seq: 1 }]);
    });

    it.each<[string, (input: HTMLInputElement, harness: ListHarness) => void, Partial<Sent>]>([
      ['pressed an item', (_, harness) => harness.item(1).click(), { acted: true }],
      ['left the input', (input) => input.blur(), { closed: true }],
      ['pressed Escape', (input) => keyDown(input, 'Escape'), { closed: true }],
      ['pressed Escape behind an Enter that waited', (input) => ['Enter', 'Escape'].forEach((key) => keyDown(input, key)), { closed: true }],
    ])('port: is sent again with the news that the person %s', async (_, act, news) => {
      const { input, harness, handle, fake } = lose();
      handle.update(options({ open: false }));
      act(input, harness);
      await reconnect(fake);

      expect(texts(fake).at(-1)).toEqual({ text: 'b', seq: 1, ...news });
    });

    it('port: names itself to the Escape behind it, and not to a second one', () => {
      const { input, fake, handle } = setupInput();
      typeInto(input, 'b');
      keyDown(input, 'Escape');
      handle.update(options({ keyAck: fake.reported<{ number?: number }>('OnClear')[0]!.number! }));
      keyDown(input, 'Escape');

      expect(fake.reported<{ text?: number }>('OnClear').map(({ text }) => text)).toEqual([1, undefined]);
    });

    // The Enter of a list the text has not opened submitted the form seconds later.
    it('port: makes the Enter pressed once it is sent again wait for its list', async () => {
      const { input, fake } = lose();
      await reconnect(fake);
      const enter = keyDown(input, 'Enter');

      expect([enter.defaultPrevented, fake.reported('OnEnterClose')]).toEqual([true, []]);
    });
  });

  // The consumer's onKeyDown runs once for a held Enter: on Server through `OnKeyHandled` (the stopped key never reaches
  // Blazor), on WebAssembly in the `navigate` point at the press; its replay asks nothing again.
  it('port: a held Enter reaches the consumer\'s keydown handler exactly once on each mode', () => {
    const results: [number, number][] = [];
    for (const synchronous of [false, true]) {
      const { harness, handle, listId, fake } = setupList(['apple', 'banana'], { decidesKeyDown: true }, synchronous);
      const input = harness.reference as HTMLInputElement;
      typeInto(input, 'a');
      keyDown(input, 'Enter');
      harness.setItems(['apple', 'banana']);
      handle.update(options({ open: true, mounted: true, listId, inputAck: 1, value: 'a', valueRevision: 1, decidesKeyDown: true }));
      const asked = fake.decisions.filter((decision) => decision.point === NAVIGATE_POINT && (decision.event as { key?: string }).key === 'Enter').length;
      results.push([fake.reported('OnKeyHandled').length, asked]);
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
    }

    expect(results).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  // The review of the fixes, 2026-12-16: an arrow typed after a query had two owners, the list's hold and the input's, and ran
  // twice; and the open that typing asks for was unknown to the list, so an arrow asked for it again.
  describe('whose list is still on its way', () => {
    function typed(extra: Partial<ComboboxOptions> = {}, attaches = (): boolean => true, platform = desktop, synchronous = false): { harness: ListHarness; handle: TwinHandle; fake: FakeTwin; input: HTMLInputElement; clicks: string[]; allowOpen: () => void; show: (ack: number) => void } {
      let hold = true;
      const harness = createListHarness({
        reference: 'input',
        floatingRole: 'listbox',
        items: ['apple', 'banana', 'pineapple'],
        itemAttributes: () => ({ role: 'option' }),
        list: { virtual: true, focusItemOnOpen: false },
        attaches,
        synchronous,
        session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) },
      });
      cleanups.push(() => harness.dispose());
      harness.popup.answering = synchronous;
      const fake = createFakeTwin({ synchronous });
      const handle = createAttach(platform)(harness.reference, options({ open: false, ...extra }), fake.twin);
      handles.push(handle);
      const clicks: string[] = [];
      const recordClick = (event: MouseEvent): void => {
        clicks.push((event.target as Element).textContent ?? '');
      };
      document.addEventListener('click', recordClick);
      cleanups.push(() => document.removeEventListener('click', recordClick));
      harness.reference.focus();
      const listId = `${harness.popup.token}-floating`;
      const allowOpen = (): void => {
        hold = false;
      };
      const show = (ack: number): void => {
        allowOpen();
        answer(handle, fake, { open: true, mounted: true, listId, inputAck: ack, ...extra });
      };
      return { harness, handle, fake, input: harness.reference as HTMLInputElement, clicks, allowOpen, show };
    }

    // The comparison with WebAssembly, a focus a script moves a while after `l`, ArrowDown, Enter: once C# has answered the text, that move
    // answers no key, so in Base UI the Enter had chosen by then.
    it.each([
      ['chooses once the focus moves after C# answered the text', true, ['apple']],
      ['chooses nothing once the focus moves before C# answered the text', false, []],
    ])('port: on Server an Enter the opening list holds %s, with no act of the person', async (_title, answered, expected) => {
      let attached = false;
      const { harness, handle, fake, input, clicks, show } = typed({}, () => attached);
      const other = document.createElement('input');
      document.body.append(other);
      input.focus();
      typeInto(input, 'p');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      harness.showList();
      harness.popup.setOpen(true, 'input-change');
      show(answered ? 1 : 0);
      const held = [...clicks];
      other.focus();
      attached = true;
      harness.setOpen(true);
      answerAll(handle, fake, { open: true, mounted: true, listId: `${harness.popup.token}-floating`, inputAck: 1 });
      await new Promise((resolve) => setTimeout(resolve, 40));

      expect([held, clicks]).toEqual([[], expected]);
      other.remove();
    });

    // The second check of the review's findings, 2026-12-23: a shortcut that edits the text, or an undo, is there before the Enter
    // that waits, which then met a text it was not typed for: it submitted the form, or chose from a list the person never saw.
    it.each([
      ['an Enter behind an arrow', {}, 'ArrowDown Enter', '', 'deleteWordBackward'],
      ['an Enter behind an arrow, and an undo', {}, 'ArrowDown Enter', '', 'historyUndo'],
      ['an Enter over the first match', { autoHighlight: 'input-change' }, 'Enter', '', 'deleteWordBackward'],
      ['an Enter over the first match of an Autocomplete', { selection: 'none', autoHighlight: 'input-change' }, 'Enter', '', 'deleteWordBackward'],
      ['an Enter behind an arrow, where the emptied list keeps its highlight', { autoHighlight: 'input-change' }, 'ArrowDown Enter', '', 'deleteWordBackward'],
      ['an Enter behind an arrow, and another text', { autoHighlight: 'input-change' }, 'ArrowDown Enter', 'b', 'insertReplacementText'],
    ] satisfies [string, Partial<ComboboxOptions>, string, string, string][])('port: a text no key typed drops the Enter that waits: %s', (_title, extra, keys, text, inputType) => {
      const { harness, handle, input, clicks, show, fake } = typed(extra);
      typeInto(input, 'p');
      keys.split(' ').forEach((key) => keyDown(input, key));
      typeInto(input, text, inputType);
      harness.showList();
      show(1);
      harness.setOpen(true);
      answerAll(handle, fake, { open: true, mounted: true, listId: `${harness.popup.token}-floating`, inputAck: 2, ...extra });

      expect([clicks, fake.reported('OnEnterClose')]).toEqual([[], []]);
    });

    it.each([
      ['Enter x', { key: 'i', metaKey: true }],
      ['Enter x', { key: 'b', metaKey: true }],
      ['ArrowDown Enter x y', { key: 'i', metaKey: true }],
    ] satisfies [string, KeyboardEventInit][])('port: the letters that wait behind %s are written before a shortcut, and that Enter is dropped', (keys, shortcut) => {
      const extra: Partial<ComboboxOptions> = { selection: 'none', autoHighlight: 'input-change' };
      const { harness, handle, input, clicks, show, fake } = typed(extra);
      typeInto(input, 'p');
      keys.split(' ').forEach((typedKey) => keyDown(input, typedKey));
      input.dispatchEvent(new KeyboardEvent('keydown', { ...shortcut, bubbles: true, cancelable: true, composed: true }));
      const text = input.value;
      harness.showList();
      show(1);
      harness.setOpen(true);
      answerAll(handle, fake, { open: true, mounted: true, listId: `${harness.popup.token}-floating`, inputAck: 3, ...extra });

      expect([text, clicks, fake.reported('OnEnterClose')]).toEqual([`p${keys.split('Enter ')[1]!.replace(' ', '')}`, [], []]);
    });

    // ADR 04 Amendments 2026-12-24, "the shortcuts that edit the text wait for the keys before them": these dropped that Enter too.
    it.each([
      ['Enter x', { key: 'Backspace', altKey: true }, ['apple']],
      ['Enter x', { key: 'ArrowLeft', metaKey: true }, ['apple']],
      ['ArrowDown Enter x y', { key: 'Backspace', altKey: true }, ['banana']],
    ] satisfies [string, KeyboardEventInit, string[]][])('port: a shortcut that edits the text behind %s comes behind the choice of that Enter', (keys, shortcut, chosen) => {
      const extra: Partial<ComboboxOptions> = { selection: 'none', autoHighlight: 'input-change' };
      const { harness, handle, input, clicks, show, fake } = typed(extra);
      typeInto(input, 'p');
      keys.split(' ').forEach((typedKey) => keyDown(input, typedKey));
      input.dispatchEvent(new KeyboardEvent('keydown', { ...shortcut, bubbles: true, cancelable: true, composed: true }));
      const text = input.value;
      harness.showList();
      show(1);
      harness.setOpen(true);
      answerAll(handle, fake, { open: true, mounted: true, listId: `${harness.popup.token}-floating`, inputAck: 3, ...extra });

      expect([text, clicks, fake.reported('OnEnterClose')]).toEqual(['p', chosen, []]);
    });

    it.each([
      ['another button', 'button', 0, ['apple']],
      ['the reset of its form', 'reset', 1, []],
    ] as const)('port: a click on %s the focus moved to: the Enter that waits chooses before the popup closes, or never', (_, type, closesAtOnce, expected) => {
      const { harness, input, clicks, show, fake } = typed();
      const form = document.createElement('form');
      const reset = document.createElement('button');
      reset.type = type;
      input.replaceWith(form);
      form.append(input, reset);
      input.focus();
      typeInto(input, 'p');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      const closeBehindKeptKeys = getSession(harness.popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] as CloseBehindKeptKeys;
      let closes = 0;
      const waits = closeBehindKeptKeys(reset, () => {
        closes += 1;
      });
      reset.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      reset.focus();
      const before = closes;
      reset.click();
      const atOnce = closes;
      clicks.length = 0;
      harness.showList();
      show(1);
      harness.setOpen(true);

      expect([waits, before, atOnce, closes, clicks, fake.reported('OnEnterClose')]).toEqual([true, 0, closesAtOnce, 1, expected, []]);
    });

    // The review of 2026-12-23: the list dropped the arrow it held for a key that does nothing to it, and the Enter behind the arrow,
    // which waits here for the query, met no highlight and submitted the form.
    it.each([
      ['Cmd+C', { key: 'c', metaKey: true }],
      ['Ctrl+B', { key: 'b', ctrlKey: true }],
      ['Alt+ArrowLeft', { key: 'ArrowLeft', altKey: true }],
      ['F8', { key: 'F8' }],
      ['PageDown', { key: 'PageDown' }],
    ])('port: %s behind the arrow and the Enter of a typed open leaves them their item', (_, init) => {
      const { harness, input, clicks, show, fake } = typed();
      typeInto(input, 'p');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      input.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true, composed: true }));
      harness.showList();
      show(1);
      harness.setOpen(true);

      expect([clicks, fake.reported('OnEnterClose')]).toEqual([['apple'], []]);
    });

    // ADR 04 Amendments 2026-12-25, "Home and End behind an arrow the list still holds": they move the caret and leave the highlight.
    it.each([
      ['ArrowDown Home Enter', 0, ['apple']],
      ['ArrowDown End Enter', 1, ['apple']],
      ['ArrowDown End ArrowDown Enter', 1, ['banana']],
    ])('port: %s behind the text that opens the list: the key between moves the caret alone', (keys, caret, chosen) => {
      const { harness, input, clicks, show, fake } = typed();
      typeInto(input, 'p');
      keys.split(' ').forEach((name) => keyDown(input, name));
      const at = input.selectionStart;
      harness.showList();
      show(1);
      harness.setOpen(true);

      expect([at, clicks, fake.reported('OnEnterClose')]).toEqual([caret, chosen, []]);
    });

    // The review of the issue 541, 544 and 545 fixes (2026-12-21): Base UI's open, which an arrow on the closed popup asks for,
    // highlights the first item in the arrow's commit, and writes its label into an input the highlight fills
    // (AutocompleteRoot.tsx:90-105). ArrowDown, Backspace, l, ArrowDown, Backspace, ArrowDown and Enter chose Bern on Server,
    // as the Backspace and the letter edited the empty text, where WebAssembly chooses Bergen.
    it('port: on Server the keys typed behind an arrow that opens the list of a root whose highlight fills the input wait for the open and its label', () => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      const { harness, handle, fake, input, show } = typed(fills);
      const listId = `${harness.popup.token}-floating`;
      keyDown(input, 'ArrowDown');
      const keys = [keyDown(input, 'Backspace'), keyDown(input, 'l')];
      expect([harness.openRequests.map((request) => request.open), keys.map((event) => event.defaultPrevented), input.value]).toEqual([[true], [true, true], '']);

      // The open comes and the list attaches with its first item highlighted; C# answers that highlight with its label.
      show(0);
      harness.update({ highlight: { index: 0, revision: 1 } });
      harness.setOpen(true);
      expect([input.getAttribute('aria-activedescendant') !== null, input.value]).toEqual([true, '']);
      const state = { ...fills, open: true, mounted: true, listId, highlighted: 0, value: 'apple', valueRevision: 1 } as const;
      answer(handle, fake, state);
      expect(input.value).toBe('appl');
      answer(handle, fake, { ...state, inputAck: 1 });

      expect(input.value).toBe('appll');
    });

    // ADR 04 Amendments 2026-12-25, "an arrow's label before the page's first list": the same on WebAssembly while the popup's scripts are on
    // their way, which its label waits for. ArrowDown, `n` and Enter chose Bern, where the label there gives "Bernn", which matches nothing.
    it.each([
      ['an arrow that opens the list', '', ['ArrowDown'], 0, 'appl'],
      ['arrows in the list a text opens', 'p', ['ArrowDown', 'ArrowDown'], 1, 'banan'],
    ] as const)('port: on WebAssembly the keys behind %s of a root whose highlight fills the input wait for a label its scripts hold back', async (_, text, arrows, reached, edited) => {
      const fills = { selection: 'none', highlighted: -1 } as const;
      let attached = false;
      const { harness, handle, fake, input, allowOpen } = typed(fills, () => attached, desktop, true);
      const listId = `${harness.popup.token}-floating`;
      allowOpen();
      if (text !== '') {
        typeInto(input, text);
        harness.setOpen(true, 'input-change');
      }
      arrows.forEach((key) => keyDown(input, key));
      const state = { ...fills, open: true, mounted: true, listId, inputAck: text.length } as const;
      handle.update(options(state));
      const keys = [keyDown(input, 'Backspace'), keyDown(input, 'x')];
      expect([harness.popup.open, keys.map((event) => event.defaultPrevented), input.value]).toEqual([true, [true, true], text]);

      attached = true;
      harness.setOpen(true);
      harness.update({ highlight: { index: harness.activeIndex ?? 0, revision: 1 } });
      const label = ['apple', 'banana'][reached]!;
      const filled = { ...state, highlighted: reached, value: label, valueRevision: 1 };
      handle.update(options(filled));
      await new Promise((resolve) => setTimeout(resolve, 40));
      const left = input.value;
      handle.update(options({ ...filled, inputAck: text.length + 1 }));
      await new Promise((resolve) => setTimeout(resolve, 40));

      expect([harness.activeIndex, left, input.value, fake.reported('OnKeysWait')]).toEqual([reached, edited, `${edited}x`, []]);
      // With the label there, the next key is the browser's.
      expect(keyDown(input, 'Backspace').defaultPrevented).toBe(false);
    });

    // An application can change `Mode` later, and with it whether keys wait on WebAssembly. A submission behind them went ahead of the choice.
    it('port: on WebAssembly a submission waits for the keys of an Autocomplete whose highlight fills the input only since it attached', async () => {
      let attached = false;
      const { harness, handle, input, clicks, allowOpen } = typed({ selection: 'none' }, () => attached, desktop, true);
      const form = Object.assign(document.createElement('form'), { id: 'the-form' });
      const save = Object.assign(document.createElement('button'), { type: 'submit' });
      form.append(save);
      document.body.append(form);
      input.setAttribute('form', form.id);
      const submits: string[][] = [];
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submits.push(clicks.filter(Boolean));
      });
      const fills = { selection: 'none', highlighted: -1 } as const;
      handle.update(options({ ...fills, open: false }));
      allowOpen();
      keyDown(input, 'ArrowDown');
      const state = { ...fills, open: true, mounted: true, listId: `${harness.popup.token}-floating` } as const;
      handle.update(options(state));
      keyDown(input, 'Backspace');
      keyDown(input, 'Enter');
      save.click();
      expect(submits).toEqual([]);

      attached = true;
      harness.setOpen(true);
      harness.update({ highlight: { index: 0, revision: 1 } });
      handle.update(options({ ...state, highlighted: 0, value: 'apple', valueRevision: 1 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      handle.update(options({ ...state, highlighted: 0, value: 'appl', valueRevision: 2, inputAck: 1 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(submits).toEqual([['apple']]);
    });

    // Issue 540 (decided by the owner 2026-12-20): Base UI's typed change clears the highlight (CMB-KEY-17), so an Enter typed
    // before the query's open with nothing to highlight closes the list. It waited two more round trips for the list's attach.
    it.each([
      ['nothing can highlight an item', {}, 1],
      ['the typed change highlights the first item', { autoHighlight: 'input-change' as const }, 0],
    ])('port: an Enter typed before the open of the query goes once C# answered the query, without the list\'s attach, when %s', (_, extra, closes) => {
      const { harness, input, fake, allowOpen, show } = typed(extra, () => false);
      typeInto(input, 'p');
      const enter = keyDown(input, 'Enter');
      expect([enter.defaultPrevented, fake.reported('OnEnterClose').length]).toEqual([true, 0]);

      allowOpen();
      harness.popup.setOpen(true, 'input-change');
      harness.showList();
      show(1);

      expect(fake.reported('OnEnterClose').length).toBe(closes);
    });

    it.each([
      ['before the query\'s answer', true],
      ['after the query\'s answer', false],
    ])('port: arrows and Enter typed before the open of the query run once each on its items, when the list attaches %s', (_, attachFirst) => {
      const { harness, input, clicks, show } = typed();
      typeInto(input, 'p');
      const keys = [keyDown(input, 'ArrowDown'), keyDown(input, 'ArrowDown'), keyDown(input, 'Enter')];
      expect([keys.map((event) => event.defaultPrevented), harness.openRequests, clicks]).toEqual([[true, true, true], [], []]);

      if (attachFirst) {
        show(0);
        harness.setOpen(true);
        expect(clicks).toEqual([]);
        harness.setItems(['apple', 'pineapple']);
        show(1);
      } else {
        // The open's render shows the query's items; the update and the attach follow it.
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        show(1);
        harness.setOpen(true);
      }
      expect(clicks).toEqual(['pineapple']);
    });

    for (const [when, attachFirst] of [
      ['before the query\'s answer', true],
      ['after the query\'s answer', false],
    ] as const) {
      it(`port: arrows typed on the shown list run once over the items of the query they followed, when the list attaches ${when}`, { tags: attachFirst ? ['coverage'] : [] }, () => {
        const { harness, input, clicks, show } = typed();
        typeInto(input, 'a');
        show(1);
        harness.popup.setOpen(true, 'none');
        harness.showList();
        typeInto(input, 'ap');
        keyDown(input, 'ArrowDown');
        if (attachFirst) {
          harness.setOpen(true);
          keyDown(input, 'Enter');
          harness.setItems(['apple', 'pineapple']);
          show(2);
        } else {
          show(2);
          keyDown(input, 'Enter');
          harness.setOpen(true);
        }
        expect(clicks).toEqual(['apple']);
      });
    }

    // The second review of the fixes, 2026-12-16: the arrow opens the closed list in Base UI, and the Enter takes an item of it.
    it.each([
      ['comes', true],
      ['is declined too', false],
    ])('port: an Enter typed before the open of a query that C# answers without opening submits the form, unless the arrows before it ask for the open again, which %s', (_, opens) => {
      const { harness, input, clicks, show } = typed();
      const form = document.createElement('form');
      const submitted = vi.fn((event: Event) => event.preventDefault());
      form.addEventListener('submit', submitted);
      input.replaceWith(form);
      form.append(input);
      input.focus();
      typeInto(input, 'p');
      keyDown(input, 'Enter');
      (handles.at(-1) as TwinHandle).update(options({ open: false, inputAck: 1 }));
      expect(submitted).toHaveBeenCalledTimes(1);

      typeInto(input, 'pi');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      (handles.at(-1) as TwinHandle).update(options({ open: false, inputAck: 2 }));
      expect([submitted.mock.calls.length, harness.openRequests.map((request) => request.open)]).toEqual([1, [true]]);
      if (opens) {
        show(2);
        harness.setOpen(true, 'list-navigation');
      } else {
        // Each arrow asks, and each answer declines.
        harness.popup.updateSession({ session: { answered: 1 } });
        harness.popup.updateSession({ session: { answered: 2 } });
      }
      expect([submitted.mock.calls.length, clicks]).toEqual(opens ? [1, ['apple']] : [2, []]);
    });

    // Base UI's typed change puts the highlight on the first item, and the arrow moves on from it.
    it.each([
      ['before the query\'s answer', true],
      ['after the query\'s answer', false],
    ])('port: an arrow typed after the query moves on from the first item under autoHighlight, when the list attaches %s', (_, attachFirst) => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      if (attachFirst) {
        show(0);
        harness.setOpen(true);
        harness.setItems(['apple', 'pineapple']);
        show(1);
      } else {
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        show(1);
        harness.setOpen(true);
      }
      expect(harness.activeIndex).toBe(1);

      typeInto(input, 'pi');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      harness.setItems(['pie', 'pineapple']);
      show(2);
      expect(clicks).toEqual(['pineapple']);
    });

    // The release-readiness work, 2026-12-17: C# highlights the first item a render after its answer, so the Enter that waited for
    // the answer found no highlight, closed the list and left the field empty, or it took the item highlighted for the query before.
    for (const [does, autoHighlight, text, before, chosen] of [
      ['takes the first item of its query under autoHighlight "input-change"', 'input-change', 'pi', null, ['pineapple']],
      ['takes the first item, and not the one highlighted before, under autoHighlight "input-change"', 'input-change', 'pi', 1, ['pineapple']],
      ['takes the first item under autoHighlight "always" when it cleared the query', 'always', '', null, ['pineapple']],
      ['closes the list under autoHighlight "input-change" when it cleared the query', 'input-change', '', null, []],
      ['closes the list without autoHighlight', null, 'pi', null, []],
    ] as const) {
      it(`port: an Enter typed right after a query of the open list ${does}`, { tags: chosen.length === 0 ? ['coverage'] : [] }, () => {
        const { harness, input, clicks, fake, show } = typed({ autoHighlight });
        typeInto(input, 'p');
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        show(1);
        harness.setOpen(true);
        if (before !== null) {
          harness.update({ highlight: { index: before, revision: 1 } });
          expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(before).id);
        }

        typeInto(input, text);
        keyDown(input, 'Enter');
        expect([clicks, fake.reported('OnEnterClose').length]).toEqual([[], 0]);
        harness.setItems(['pineapple', 'apple']);
        show(2);
        expect([clicks, fake.reported('OnEnterClose').length]).toEqual([chosen, chosen.length === 0 ? 1 : 0]);
      });
    }

    // The review of the fix above, 2026-12-17: it took the first item over the one the user had pointed at meanwhile, and after a
    // text no key typed, which highlights nothing under "input-change" (CMB-KEY-03).
    for (const [does, items, chosen] of [
      ['takes that item when the query keeps it', ['apple', 'banana', 'pineapple'], ['banana']],
      ['takes the first item when the query removes it', ['pineapple'], ['pineapple']],
    ] as const) {
      it(`port: an Enter typed after a query whose item the pointer highlighted since ${does}`, { tags: items.length === 3 ? ['coverage'] : [] }, () => {
        const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
        typeInto(input, 'a');
        harness.showList();
        show(1);
        harness.setOpen(true);

        typeInto(input, 'ap');
        harness.item(1).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, movementX: 10, movementY: 10 }));
        expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(1).id);
        keyDown(input, 'Enter');
        if (items.length < 3) {
          harness.setItems([...items]);
        }
        show(2);
        expect(clicks).toEqual(chosen);
      });
    }

    for (const [does, autoHighlight, chosen] of [
      ['closes the list under autoHighlight "input-change"', 'input-change', []],
      ['takes the first item under autoHighlight "always"', 'always', ['pineapple']],
    ] as const) {
      it(`port: an Enter right after a text no key typed in the open list ${does}`, { tags: chosen.length === 0 ? ['coverage'] : [] }, () => {
        const { harness, input, clicks, show } = typed({ autoHighlight });
        typeInto(input, 'p');
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        show(1);
        harness.setOpen(true);

        typeInto(input, 'pi', 'insertReplacementText');
        keyDown(input, 'Enter');
        harness.setItems(['pineapple', 'apple']);
        show(2);
        expect(clicks).toEqual(chosen);
      });
    }

    it('port: an arrow and an Enter typed after the query take the item after the first under autoHighlight', () => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      show(0);
      harness.setOpen(true);
      keyDown(input, 'Enter');
      harness.setItems(['apple', 'pineapple']);
      show(1);
      expect(clicks).toEqual(['pineapple']);
    });

    // The same review: a wrong letter, Backspace and the right letter. The close that the emptied input asked for arrived with the
    // right letter's open still to come, and the keys after the letter were lost with it.
    it.each([
      ['Enter', 'before', ['apple']],
      ['Enter', 'after', ['apple']],
      ['ArrowDown and Enter', 'before', ['pineapple']],
      ['ArrowDown and Enter', 'after', ['pineapple']],
    ])('port: %s typed %s the close of an emptied input meet the list of the letter typed since', (keys, when, chosen) => {
      const { harness, handle, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'b');
      harness.setItems(['banana']);
      harness.showList();
      show(1);
      harness.setOpen(true);
      typeInto(input, '');
      typeInto(input, 'p');
      const press = (): void => keys.split(' and ').forEach((key) => keyDown(input, key));
      if (when === 'before') {
        press();
      }
      harness.popup.answering = false;
      harness.setOpen(false);
      handle.update(options({ open: false, inputAck: 2, autoHighlight: 'input-change' }));
      if (when === 'after') {
        press();
      }
      expect(clicks).toEqual([]);

      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(3);
      harness.setOpen(true);
      expect(clicks).toEqual(chosen);
    });

    // The page can show the popup closed ahead of the input's update, which the wait for the list's items delays (the same day):
    // the Enter waits for that update, and is the closed input's then.
    it('port: an Enter behind an Escape is the form\'s once the input\'s update says the popup closed, which the page shows before', () => {
      const { harness, handle, fake, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      const form = document.createElement('form');
      let submits = 0;
      form.requestSubmit = () => void (submits += 1);
      input.before(form);
      form.append(input);
      input.focus();
      typeInto(input, 'p');
      harness.showList();
      input.setAttribute('aria-expanded', 'true');
      show(1);
      harness.setOpen(true);
      typeInto(input, 'pi');
      keyDown(input, 'Escape');
      input.setAttribute('aria-expanded', 'false');
      const held = [keyDown(input, 'Enter').defaultPrevented, submits];

      harness.setOpen(false);
      answer(handle, fake, { autoHighlight: 'input-change', open: false, mounted: false, inputAck: 2 });

      expect([held, submits, clicks]).toEqual([[true, 0], 1, []]);
    });

    it('port: an input whose update is on its way holds an Enter when the update came ahead of the page that shows the popup open', { tags: ['coverage'] }, () => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      harness.showList();
      input.setAttribute('aria-expanded', 'false');
      show(1);
      harness.setOpen(true);
      typeInto(input, 'pi');
      keyDown(input, 'Escape');
      input.setAttribute('aria-expanded', 'false');
      expect([keyDown(input, 'Enter').defaultPrevented, clicks]).toEqual([true, []]);
    });

    // Within the round trip between the page's close and the input's update, a letter typed since asks for an open of its own.
    it.each([
      ['a Backspace that emptied the input', 'before', 'Enter', ['apple']],
      ['a Backspace that emptied the input', 'after', 'ArrowDown and Enter', ['pineapple']],
      ['an Escape', 'before', 'Enter', ['apple']],
      ['an Escape', 'after', 'ArrowDown and Enter', ['pineapple']],
    ])('port: after %s, a letter typed %s the page shows the popup closed keeps %s for its own popup', (how, when, keys, chosen) => {
      const { harness, handle, fake, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'b');
      harness.setItems(['banana']);
      harness.showList();
      input.setAttribute('aria-expanded', 'true');
      show(1);
      harness.setOpen(true);
      let ack = 1;
      if (how === 'an Escape') {
        keyDown(input, 'Escape');
      } else {
        typeKey(input, 'Backspace');
        ack = 2;
      }
      if (when === 'before') {
        typeKey(input, 'p');
      }
      harness.popup.answering = false;
      harness.setOpen(false);
      input.setAttribute('aria-expanded', 'false');
      if (when === 'after') {
        typeKey(input, 'p');
      }
      const prevented = keys.split(' and ').map((key) => keyDown(input, key).defaultPrevented);
      answer(handle, fake, { open: false, inputAck: ack, autoHighlight: 'input-change' });
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      input.setAttribute('aria-expanded', 'true');
      show(ack + 1);
      harness.setOpen(true);
      if (how === 'an Escape') {
        // The keys waited behind the Escape, so C# has highlighted the letter's first item before they run.
        harness.update({ highlight: { index: 0, revision: 1 } });
      }
      show(ack + 1);
      show(ack + 1);
      expect([prevented.includes(false), clicks]).toEqual([false, chosen]);
    });

    it('port: the arrow typed behind a wrong letter, a Backspace and the right letter survives both the first popup and its close', () => {
      const { harness, handle, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'b');
      typeInto(input, '');
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      harness.setItems(['banana']);
      harness.showList();
      show(1);
      harness.setOpen(true);
      harness.popup.answering = false;
      harness.setOpen(false);
      handle.update(options({ open: false, inputAck: 2, autoHighlight: 'input-change' }));
      expect(clicks).toEqual([]);

      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(3);
      harness.setOpen(true);
      expect(clicks).toEqual(['pineapple']);
    });

    // Issue 541: under autoHighlight a text that empties the open list keeps its highlight (AriaCombobox.tsx:1123-1189), so the
    // keys around it move on from the place Base UI had then. The arrow an unattached list held for the query was dropped with the
    // Backspace, and an arrow typed after the Backspace ran again from no item once the items changed.
    it('port: an arrow the list holds for a query\'s open moves on from its first item over the items an emptied text leaves, under autoHighlight', () => {
      let attached = false;
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' }, () => attached);
      typeInto(input, 'p');
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(1);
      harness.popup.setOpen(true, 'input-change');
      keyDown(input, 'ArrowDown');
      typeKey(input, 'Backspace');
      keyDown(input, 'Enter');

      attached = true;
      harness.setOpen(true);
      show(1);
      expect(input.value).toBe('');
      harness.setItems(['apple', 'banana', 'pineapple']);
      show(2);
      expect(clicks).toEqual(['banana']);
    });

    it('port: an arrow typed after a text that emptied the open list keeps the place it reached, under autoHighlight', () => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(1);
      harness.setOpen(true);
      harness.update({ highlight: { index: 0, revision: 1 } });
      typeKey(input, 'Backspace');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');

      harness.setItems(['apple', 'banana', 'pineapple']);
      show(2);
      show(2);
      expect(clicks).toEqual(['banana']);
    });

    // Without autoHighlight every typed change clears the highlight (ComboboxInput.tsx:311-316): the arrow held before the
    // emptied text goes with it, and the Enter closes the list.
    it('port: an arrow the list holds for a query\'s open goes with an emptied text without autoHighlight', { tags: ['coverage'] }, () => {
      let attached = false;
      const { harness, input, clicks, fake, show } = typed({}, () => attached);
      typeInto(input, 'p');
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(1);
      harness.popup.setOpen(true, 'input-change');
      keyDown(input, 'ArrowDown');
      typeKey(input, 'Backspace');
      keyDown(input, 'Enter');

      attached = true;
      harness.setOpen(true);
      show(1);
      // C# clears the highlight with the text.
      harness.update({ highlight: { index: null, revision: 1 } });
      harness.setItems(['apple', 'banana', 'pineapple']);
      show(2);
      expect([clicks, fake.reported('OnEnterClose').length]).toEqual([[], 1]);
    });

    // A controlled `Open` that stays false answers the arrow's open with a close of a popup that never opened.
    it('port: an Enter behind the arrow whose open the application left closed is the form\'s', async () => {
      const { harness, input } = typed({ autoHighlight: 'input-change' });
      const form = document.createElement('form');
      let submits = 0;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submits += 1;
      });
      input.before(form);
      form.append(input, Object.assign(document.createElement('button'), { type: 'submit' }));
      input.focus();
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      harness.setOpen(false);
      await Promise.resolve();
      expect(submits).toBe(1);
    });

    // The second review of the lost answers, 2026-12-17: after five seconds the arrows were dropped and the Enter was not, so it
    // chose the first item of a list that opened late, or submitted the form.
    it('port: the arrows and Enter typed behind a letter choose their item however long a slow server takes to open its list', async () => {
      vi.useFakeTimers();
      try {
        const { harness, fake, input, clicks, show } = typed({ autoHighlight: 'input-change' });
        fake.line.set('slow');
        typeInto(input, 'p');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        await vi.advanceTimersByTimeAsync(23_000);

        fake.line.set('up');
        await vi.advanceTimersByTimeAsync(0);
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        input.setAttribute('aria-expanded', 'true');
        show(1);
        harness.setOpen(true);
        await vi.advanceTimersByTimeAsync(100);

        expect(clicks).toEqual(['pineapple']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: the arrows typed behind a letter wait for a list that attaches seconds after a late answer', async () => {
      vi.useFakeTimers();
      try {
        let attaches = false;
        const { harness, input, allowOpen, show } = typed({}, () => attaches);
        typeInto(input, 'p');
        keyDown(input, 'ArrowDown');
        keyDown(input, 'ArrowDown');
        await vi.advanceTimersByTimeAsync(10_000);
        allowOpen();
        harness.setOpen(true);
        await vi.advanceTimersByTimeAsync(4_500);
        show(1);
        await vi.advanceTimersByTimeAsync(2_000);

        attaches = true;
        harness.forceMount();
        await vi.advanceTimersByTimeAsync(1_000);

        expect(harness.activeIndex).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: the arrows and Enter typed behind a letter that was lost with the connection are dropped together, and the next Enter is the form\'s', async () => {
      vi.useFakeTimers();
      try {
        const { harness, fake, input, clicks } = typed({ autoHighlight: 'input-change' });
        const form = document.createElement('form');
        let submits = 0;
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          submits += 1;
        });
        input.before(form);
        form.append(input, Object.assign(document.createElement('button'), { type: 'submit' }));
        input.focus();
        fake.line.set('down');
        typeInto(input, 'p');
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        fake.line.set('up');
        await vi.advanceTimersByTimeAsync(60_000);
        expect([submits, clicks, harness.openRequests, input.value]).toEqual([0, [], [], 'p']);

        expect(keyDown(input, 'Enter').defaultPrevented).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    // The third review, 2026-12-17: the template's reconnect dialog takes the focus and gives it back, so an arrow key then asks
    // for the list by itself. A text that was lost leaves that list unfiltered, and the Enter chose from it.
    it.each([
      ['was lost with the connection chooses nothing', 'down', []],
      ['is answered later chooses from its items', 'slow', ['apple']],
    ] as const)('port: an Enter pressed behind an arrow that opened the list, after the focus left and came back, when the text %s', async (_, state, chosen) => {
      vi.useFakeTimers();
      try {
        const { harness, fake, input, clicks, show } = typed();
        const dialog = document.createElement('button');
        document.body.append(dialog);
        fake.line.set(state);
        typeInto(input, 'p');
        dialog.focus();
        input.focus();
        ['ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        expect(harness.openRequests).toHaveLength(1);

        harness.showList();
        input.setAttribute('aria-expanded', 'true');
        show(0);
        harness.setOpen(true);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(clicks).toEqual([]);

        fake.line.set('up');
        await vi.advanceTimersByTimeAsync(0);
        if (state === 'slow') {
          show(1);
        }
        await vi.advanceTimersByTimeAsync(60_000);
        expect(clicks).toEqual(chosen);
        keyDown(input, 'Enter');
        expect(clicks).toEqual(['apple', ...chosen]);
      } finally {
        vi.useRealTimers();
      }
    });

    // The owner's list of 2026-12-24, 1 b (ADR 04 Amendments 2026-12-24, "what comes behind a close of a Combobox"): `l`, a click on a
    // button, back to the field, ArrowDown, Enter chose from the list of the l, which Base UI had closed with the click.
    it.each([
      ['key', 'ArrowDown'],
      ['press on its group', 'press'],
    ] as const)('port: a %s behind a focus that left while the open was on its way, and came back, waits until that popup has gone', (_, act) => {
      const { harness, handle, fake, input, show } = typed();
      input.id = 'the-input';
      const button = document.createElement('button');
      const group = document.createElement('div');
      document.body.append(button, group);
      const groupTwin = createFakeTwin();
      handles.push(attach(group, options({ part: 'input-group', inputId: 'the-input' }), groupTwin.twin));
      const acted = (): number => harness.openRequests.length + groupTwin.reported('OnInputPress').length;
      typeInto(input, 'p');
      keyDown(input, 'Tab');
      button.focus();
      if (act === 'press') {
        group.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      } else {
        input.focus();
        keyDown(input, act);
      }
      const states = [acted()];
      harness.showList();
      harness.setOpen(true);
      show(1);
      states.push(acted());
      // The popup's focus manager takes the note, and C# runs the close it asks for.
      const note = takeReferenceFocusOut(input);
      harness.setOpen(false);
      const listId = `${harness.popup.token}-floating`;
      answer(handle, fake, { open: false, mounted: true, listId, inputAck: 1 });
      states.push(acted());
      answer(handle, fake, { open: false, mounted: false, listId, inputAck: 1, value: '', valueRevision: 1 });
      states.push(acted());

      expect([states, note?.returned, harness.activeIndex]).toEqual([[0, 0, 0, 1], true, null]);
    });

    // The same amendment: `ArrowDown` Tab left the list open behind the focus.
    it.each([
      ['opens the popup, for its focus manager to close it', true],
      ['declines the open, and is dropped then', false],
    ] as const)('port: a focus that leaves while the open an arrow key asked for is on its way is noted until C# %s', (_, opens) => {
      const { harness, handle, fake, input, show } = typed();
      const button = document.createElement('button');
      document.body.append(button);
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Tab');
      button.focus();
      // A late update of the input, from before the arrow, ends nothing.
      answer(handle, fake, { open: false });
      const pending = awaitsCloseAt(input);
      if (opens) {
        harness.showList();
        show(0);
        harness.setOpen(true, 'list-navigation');
      } else {
        harness.popup.updateSession({ session: { answered: 1 } });
      }

      expect([harness.openRequests.length, pending, takeReferenceFocusOut(input)?.stands]).toEqual([1, true, opens ? true : undefined]);
    });

    // The list on the page hears of the open before the input hears of C#'s answer, which came with it.
    it('port: an Enter held for a list an arrow opened keeps to the item the arrows reached when the text is answered with the open', () => {
      const { harness, input, clicks, allowOpen, show } = typed({ autoHighlight: 'input-change' });
      const dialog = document.createElement('button');
      document.body.append(dialog);
      typeInto(input, 'p');
      dialog.focus();
      input.focus();
      ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      input.setAttribute('aria-expanded', 'true');
      allowOpen();
      harness.setOpen(true);
      const reached = harness.activeIndex;
      show(1);

      expect([reached, clicks]).toEqual([1, ['pineapple']]);
    });

    for (const [does, enters, chosen] of [
      ['runs the arrow and the Enter that chose an item before it', true, ['pineapple']],
      ['drops an arrow with no Enter after it', false, []],
    ] as const) {
      it(`port: leaving the input before its typed open arrives ${does}`, { tags: enters ? [] : ['coverage'] }, () => {
        const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
        const next = document.createElement('button');
        document.body.append(next);
        typeInto(input, 'p');
        keyDown(input, 'ArrowDown');
        if (enters) {
          keyDown(input, 'Enter');
        }
        keyDown(input, 'Tab');
        next.focus();
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        show(1);
        harness.setOpen(true);
        expect([clicks, document.activeElement]).toEqual([chosen, next]);
        expect(harness.activeIndex).toBe(enters ? 1 : null);
      });
    }

    // The third review of the fixes, 2026-12-16: the same with the arrow pressed on the closed input, whose Enter the list
    // itself holds. Leaving dropped it.
    it('port: leaving the input before the open an arrow asked for runs the Enter that chose an item before it', async () => {
      const { harness, input, clicks, show } = typed();
      const next = document.createElement('button');
      document.body.append(next);
      ['ArrowDown', 'ArrowDown', 'Enter', 'Tab'].forEach((key) => keyDown(input, key));
      next.focus();
      harness.showList();
      show(0);
      harness.setOpen(true, 'list-navigation');
      await vi.waitFor(() => expect(clicks).toEqual(['apple']));
      expect(document.activeElement).toBe(next);
      next.remove();
    });

    // The Enter waits for C# to run the Escape (ADR 04 Amendments 2026-12-21), and runs on the closed input.
    it('port: an Escape typed before the query\'s open closes it, so the keys after it choose nothing', () => {
      const { harness, handle, fake, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Escape');
      const enter = keyDown(input, 'Enter');
      // C# ran the open before it heard of the Escape.
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(1);
      harness.setOpen(true);
      const held = [enter.defaultPrevented, clicks.length, harness.activeIndex];
      harness.setOpen(false);
      handle.update(options({ open: false, mounted: false, inputAck: 1, keyAck: fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0, autoHighlight: 'input-change' }));
      expect([held, clicks, harness.activeIndex]).toEqual([[true, 0, null], [], null]);
    });

    // The second review of the fixes, 2026-12-16: the Enter waited for C#'s answer to the query and the arrows for the open, each
    // in a queue of its own, so an arrow pressed after the Enter ran before it and the Enter chose the item it reached.
    describe.each([
      ['C# answers the query before the list attaches', true],
      ['the list attaches before C# answers the query', false],
    ])('and %s', (_, answerFirst) => {
      const arrive = ({ harness, show }: ReturnType<typeof typed>): void => {
        harness.setItems(['apple', 'pineapple']);
        harness.showList();
        if (answerFirst) {
          show(1);
          harness.setOpen(true);
        } else {
          show(0);
          harness.setOpen(true);
          show(1);
        }
      };

      it('port: the arrow and the Enter after an Enter wait until C# has run it, then open the list again', () => {
        const list = typed();
        const { harness, input, clicks, fake } = list;
        typeInto(input, 'p');
        const keys = [keyDown(input, 'Enter'), keyDown(input, 'ArrowDown'), keyDown(input, 'Enter')];
        arrive(list);
        expect([keys.map((event) => event.defaultPrevented), fake.reported('OnEnterClose').length, harness.activeIndex, clicks]).toEqual([[true, true, true], 1, null, []]);

        // C# closes the popup and acknowledges the Enter; its arrow asks for the open, and its Enter waits for that list.
        harness.popup.answering = false;
        harness.setOpen(false);
        const asked = harness.popup.changes.length;
        answer(list.handle, fake, { open: false, inputAck: 1 });
        expect([harness.popup.changes.slice(asked).map((change) => change.open), clicks, fake.reported('OnEnterClose').length]).toEqual([[true], [], 1]);
      });

      // The owner's list of 2026-12-19: Shift with Home or End selects the text from the caret, as typed. Held behind an
      // Enter and run again, it moved the caret and selected nothing.
      it.each([
        ['Shift+Home', ['Shift+Home'], [0, 2, 'backward']],
        ['Home, then Shift+End', ['Home', 'Shift+End'], [0, 2, 'forward']],
      ] as const)('port: %s behind an Enter selects the text as typed once the Enter has run', (_, keys, selection) => {
        const list = typed();
        const { harness, input, fake } = list;
        typeInto(input, 'p');
        typeInto(input, 'pa');
        keyDown(input, 'Enter');
        const held = keys.map((name) => {
          const [shift, key] = name.startsWith('Shift+') ? [true, name.slice(6)] : [false, name];
          const event = new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true, composed: true });
          input.dispatchEvent(event);
          return event.defaultPrevented;
        });
        arrive(list);
        expect([held, input.selectionStart, input.selectionEnd]).toEqual([keys.map(() => true), 2, 2]);

        harness.setOpen(false);
        answerAll(list.handle, fake, { open: false, inputAck: 2 });

        expect([input.value, input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual(['pa', ...selection]);
      });

      it('port: an Escape after an Enter that chooses an item waits for it', () => {
        const list = typed();
        const { input, clicks, fake } = list;
        typeInto(input, 'p');
        const keys = [keyDown(input, 'ArrowDown'), keyDown(input, 'Enter'), keyDown(input, 'Escape')];
        arrive(list);
        expect([keys.map((event) => event.defaultPrevented), clicks, fake.reported('OnClear').length]).toEqual([[true, true, true], ['apple'], 0]);

        list.harness.setOpen(false);
        answer(list.handle, fake, { open: false, hasValue: true, inputAck: 1 });
        expect([clicks, fake.reported('OnClear').length]).toEqual([['apple'], 1]);
      });

      it('port: a letter typed after an Enter waits for it, and the keys after the letter act on its query', () => {
        const list = typed();
        const { harness, input, clicks, fake } = list;
        typeInto(input, 'p');
        const keys = ['ArrowDown', 'Enter', 'm', 'ArrowDown', 'Enter'].map((key) => keyDown(input, key));
        arrive(list);
        expect([keys.map((event) => event.defaultPrevented), clicks, input.value, fake.reported('OnInputChange').length]).toEqual([[true, true, true, true, true], ['apple'], 'p', 1]);

        // C# chose the item, emptied the input of a root of several values and closed the popup.
        harness.setOpen(false);
        answer(list.handle, fake, { open: false, value: '', valueRevision: 1, inputAck: 1 });
        expect([clicks, input.value, fake.reported('OnInputChange').at(-1)]).toEqual([['apple'], 'm', expect.objectContaining({ text: 'm', typed: true })]);
        harness.setItems(['lemon', 'lime']);
        harness.showList();
        harness.setOpen(true);
        answerAll(list.handle, fake, { open: true, mounted: true, listId: `${harness.popup.token}-floating`, valueRevision: 1, inputAck: 2 });
        expect(clicks).toEqual(['apple', 'lemon']);
      });

      // The second independent review of 2026-12-23: two quick presses on the Trigger, then `l` ArrowDown Enter. The letter came
      // while the first press's popup still showed and its close was on the way; the arrow then met the closed list, and the Enter,
      // without a highlight, submitted the form. The same in rc.2.
      it('port: the keys after a letter typed while the popup is about to close wait for the open the letter asks for', () => {
        const list = typed();
        const { harness, input, clicks, handle, fake } = list;
        harness.showList();
        list.allowOpen();
        harness.setOpen(true);
        const listId = `${harness.popup.token}-floating`;
        answer(handle, fake, { open: true, mounted: true, listId });
        const session = getSession(harness.popup.token)!;
        const release = claimSessionClose(session, 'trigger-press');
        typeInto(input, 'm');
        harness.popup.setOpen(false, 'trigger-press');
        const keys = ['ArrowDown', 'Enter'].map((key) => keyDown(input, key).defaultPrevented);
        const ownOpens = harness.popup.changes.filter(({ details }) => details.reason === 'list-navigation').length;
        answer(handle, fake, { open: false, mounted: false, listId, inputAck: 0 });
        harness.setItems(['lemon', 'lime']);
        harness.showList();
        harness.setOpen(true);
        answerAll(handle, fake, { open: true, mounted: true, listId, inputAck: 1 });

        expect([release !== null, keys, ownOpens, clicks, fake.reported('OnEnterClose').length]).toEqual([true, [true, true], 0, ['lemon'], 0]);
      });

      it('port: an Enter in the list a press opens again behind an Escape chooses, also where no update told of the close', async () => {
        const list = typed();
        const { harness, input, clicks, handle, fake } = list;
        typeInto(input, 'p');
        keyDown(input, 'Escape');
        const listId = `${harness.popup.token}-floating`;
        // The page shows the letter's popup, its close and the press's popup; the input's one update tells of the last.
        for (const expanded of ['true', 'false', 'true']) {
          input.setAttribute('aria-expanded', expanded);
          await Promise.resolve();
        }
        arrive(list);
        harness.setOpen(true);
        answerAll(handle, fake, { open: true, mounted: true, listId, inputAck: 1 });
        clicks.length = 0;
        keyDown(input, 'ArrowDown');
        input.setAttribute('aria-activedescendant', harness.item(0).id);
        answerAll(handle, fake, { open: true, mounted: true, listId, inputAck: 1, highlighted: 0 });
        const enter = keyDown(input, 'Enter');

        expect([enter.defaultPrevented, clicks]).toEqual([true, ['apple']]);
      });

      // Issue 540 (decided by the owner 2026-12-20): an Escape behind a letter that waited for an Enter is the popup's that the
      // letter opens, as in Base UI. It waited for the input's own answer to the letter, a round trip after the open showed.
      it('port: an Escape behind a letter typed after an Enter closes the popup the letter opens as it shows, before the input\'s update', async () => {
        const list = typed();
        const { harness, input, fake } = list;
        harness.popup.updateSession({ session: { dismiss: {} } });
        typeInto(input, 'p');
        ['Enter', 'm', 'Escape'].forEach((key) => keyDown(input, key));
        arrive(list);
        harness.setOpen(false);
        answer(list.handle, fake, { open: false, listId: `${harness.popup.token}-floating`, value: '', valueRevision: 1, inputAck: 1 });
        expect([input.value, harness.floating]).toEqual(['m', null]);

        const asked = harness.popup.changes.length;
        harness.setItems(['lemon', 'lime']);
        harness.showList();
        harness.setOpen(true);
        input.setAttribute('aria-expanded', 'true');
        await Promise.resolve();

        const closes = harness.popup.changes.slice(asked).filter(({ open }) => !open).map(({ details }) => details.reason);
        expect([closes, fake.reported('OnClear').length]).toEqual([['escape-key'], 0]);
      });

      // The popup of the last choice was closing: its list took the arrow before C# had sent it the query's items and selection,
      // and the arrow moved on from the item chosen last.
      it('port: the keys after a letter typed while the last popup closes wait for the list of its query', async () => {
        const list = typed();
        const { harness, input, clicks, handle, fake } = list;
        typeInto(input, 'p');
        ['ArrowDown', 'Enter', 'm', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
        arrive(list);
        harness.update({ selectedIndex: 0 });
        harness.popup.setOpen(false);
        const listId = `${harness.popup.token}-floating`;
        // The popup's exit animation runs: the letter meets the closing popup and opens it again.
        harness.floating!.getAnimations = () => [{ playState: 'running' } as Animation];
        answer(handle, fake, { open: false, mounted: true, listId, value: '', valueRevision: 1, inputAck: 1 });
        expect([clicks, input.value]).toEqual([['apple'], 'm']);

        harness.popup.setOpen(true, 'none');
        await Promise.resolve();
        expect(harness.activeIndex).toBe(null);
        harness.setItems(['lemon', 'lime']);
        harness.update({ selectedIndex: undefined, selectedIndexAct: Number.MAX_SAFE_INTEGER });
        answerAll(handle, fake, { open: true, mounted: true, listId, valueRevision: 1, inputAck: 2 });
        expect(clicks).toEqual(['apple', 'lemon']);
      });

      type Move = (input: HTMLInputElement, next: HTMLElement, other: HTMLElement) => void | Promise<void>;
      const byTab: Move = (input, next) => {
        keyDown(input, 'Tab');
        next.focus();
      };

      async function leftEarly(selection: string | null, move: Move): Promise<{ input: HTMLInputElement; clicks: string[]; activeIndex: number | null }> {
        const list = typed({ selection });
        const { input } = list;
        const [next, other] = [document.createElement('input'), document.createElement('input')];
        document.body.append(next, other);
        input.focus();
        typeInto(input, 'p');
        keyDown(input, 'Enter');
        keyDown(input, 'x');
        keyDown(input, 'Enter');
        await move(input, next, other);
        arrive(list);
        list.harness.setOpen(false);
        answerAll(list.handle, list.fake, { selection, open: false, disabled: input.disabled, inputAck: 1 });
        return { input, clicks: list.clicks, activeIndex: list.harness.activeIndex };
      }

      it('port: left before C# has answered, an Autocomplete keeps the letter typed after an Enter', async () => {
        const { input, clicks, activeIndex } = await leftEarly('none', byTab);
        expect([input.value, clicks, activeIndex]).toEqual(['px', [], null]);
      });

      // Found on 2026-12-23, in the fix that keeps these keys: a page that answers a choice by moving the focus, or by disabling the
      // input, got a second choice in the field it had left, or its form submitted. In Base UI the keys behind the choice go to the new
      // place, or nowhere. The popup's close resets the text the person's move leaves.
      it.each<[string, string, Move]>([
        ['a Tab moves the focus', 'px', byTab],
        ['a press moves the focus', 'px', (_, next) => {
          next.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          next.focus();
        }],
        ['the window loses the focus', 'px', (input) => {
          input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        }],
        ['the application moves the focus', 'p', (_, next) => next.focus()],
        ['the application moves the focus behind a Tab', 'p', async (input, next, other) => {
          await byTab(input, next, other);
          await new Promise((resolve) => setTimeout(resolve, 5));
          other.focus();
        }],
      ])('port: on Server, when %s, the keys behind the Enter of a Combobox leave the text %s', async (_, expected, move) => {
        const { input, clicks, activeIndex } = await leftEarly(null, move);
        expect([input.value, clicks, activeIndex]).toEqual([expected, [], null]);
      });

      // A timer of no delay after a click let Chrome run other work before the next paint: on every page with a Combobox, a letter
      // right behind a press on a Select's button then came before the list the press opens, and chose on the closed button.
      it('port: on Server a Tab, a press or a click starts no timer while no key waits', () => {
        const { input } = typed();
        input.focus();
        const timers = vi.spyOn(globalThis, 'setTimeout');
        const started = (): number => {
          timers.mockClear();
          keyDown(document.body, 'Tab');
          document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          document.body.click();
          return timers.mock.calls.length;
        };
        const idle = started();
        typeInto(input, 'p');
        ['Enter', 'x', 'Enter'].forEach((key) => keyDown(input, key));
        const waiting = started();
        timers.mockRestore();

        expect([idle, waiting > 0]).toEqual([0, true]);
      });

      it.each([
        ['disabled', 0],
        ['left as it is', 1],
      ] as const)('port: on Server an Enter behind another, left by a Tab, meets an input the application has %s: %i submissions', (does, expected) => {
        const list = typed();
        const { input, handle, fake } = list;
        const form = document.createElement('form');
        form.innerHTML = '<button type="submit">Save</button>';
        input.replaceWith(form);
        form.prepend(input);
        let submits = 0;
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          submits += 1;
        });
        input.focus();
        typeInto(input, 'p');
        ['Enter', 'x', 'Enter'].forEach((key) => keyDown(input, key));
        void byTab(input, form.querySelector('button')!, form);
        arrive(list);
        list.harness.setOpen(false);
        // The first Enter's own, without a highlight.
        const before = submits;
        answerAll(handle, fake, { open: false, disabled: does === 'disabled', inputAck: 1 });
        answerAll(handle, fake, { open: false, disabled: does === 'disabled', inputAck: 2 });

        expect([before, submits - before]).toEqual([1, expected]);
      });

      // The third review of the fixes, 2026-12-16: the letters after an Enter wait, and an edit that cannot wait ran before them,
      // so `x`, ArrowLeft, `y` gave `xy` at the wrong place and a select-all left the letters out. The keys that move the caret and
      // the select-all wait with the letters since (ADR 04 Amendments 2026-12-23).
      it.each([
        ['ArrowLeft', {}, [2, 2], desktop],
        ['ArrowRight', {}, [3, 3], desktop],
        ['ArrowLeft', { shiftKey: true }, [2, 3], desktop],
        ['a', { ctrlKey: true }, [0, 3], gecko],
        ['a', { metaKey: true }, [0, 3], desktop],
      ] as const)('port: %s with %o behind an Enter and letters waits with them, and acts on their text', (key, modifiers, selection, platform) => {
        const list = typed({ selection: 'none' }, undefined, platform);
        const { input, handle, fake } = list;
        typeInto(input, 'p');
        ['Enter', 'x', 'y'].forEach((letter) => keyDown(input, letter));
        const event = new KeyboardEvent('keydown', { key, ...modifiers, bubbles: true, cancelable: true, composed: true });
        input.dispatchEvent(event);
        const held = [event.defaultPrevented, input.value];
        arrive(list);
        list.harness.setOpen(false);
        answer(handle, fake, { selection: 'none', open: false, inputAck: 1 });
        answerAll(handle, fake, { selection: 'none', open: false, inputAck: 3 });

        expect([held, input.value, input.selectionStart, input.selectionEnd]).toEqual([[true, 'p'], 'pxy', ...selection]);
      });

      it.each([
        ['a shortcut', (input: HTMLInputElement) => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))],
        ['an input method on Android', (input: HTMLInputElement) => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', keyCode: 229, which: 229, bubbles: true, cancelable: true } as KeyboardEventInit)), android],
        ['a paste by the pointer', (input: HTMLInputElement) => void input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', bubbles: true, cancelable: true }))],
      ] satisfies [string, (input: HTMLInputElement) => void, Platform?][])('port: the letters that wait behind an Enter are in an Autocomplete\'s text before %s edits it', (name, edit, platform = desktop) => {
        const { input } = typed({ selection: 'none' }, undefined, platform);
        typeInto(input, 'p');
        ['Enter', 'x', 'y'].forEach((key) => keyDown(input, key));
        expect([name, input.value]).toEqual([name, 'p']);
        edit(input);
        expect([name, input.value]).toEqual([name, 'pxy']);
      });

      it('port: a modifier alone keeps the letters behind an Enter waiting, and a Combobox keeps them from any edit', { tags: ['coverage'] }, () => {
        const list = typed({ selection: 'none' });
        typeInto(list.input, 'p');
        ['Enter', 'x', 'Shift'].forEach((key) => keyDown(list.input, key));
        expect(list.input.value).toBe('p');
        const single = typed();
        single.input.focus();
        typeInto(single.input, 'p');
        ['Enter', 'x', 'ArrowLeft'].forEach((key) => keyDown(single.input, key));
        expect(single.input.value).toBe('p');
      });

      it('port: a pasted text, or leaving the input, drops the arrow after an Enter', { tags: ['coverage'] }, () => {
        for (const ends of [(input: HTMLInputElement) => typeInto(input, 'pi'), (input: HTMLInputElement) => input.blur()]) {
          const list = typed();
          typeInto(list.input, 'p');
          keyDown(list.input, 'Enter');
          keyDown(list.input, 'ArrowDown');
          ends(list.input);
          arrive(list);
          list.handle.update(options({ open: true, mounted: true, listId: `${list.harness.popup.token}-floating`, inputAck: 2, keyAck: 1 }));
          expect([list.harness.activeIndex, list.clicks]).toEqual([null, []]);
        }
      });
    });

    // An arrow key opens the popup while the last one closes: its list is ready with the session's open, ahead of the input's
    // own update, and the Enter was dropped as if the popup showed no list.
    it('port: an Enter held for the open of a list still on the page chooses the item the arrows before it reached', async () => {
      const { harness, handle, input, clicks, allowOpen } = typed();
      const listId = `${harness.popup.token}-floating`;
      harness.forceMount();
      handle.update(options({ open: false, mounted: true, listId }));
      ['ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      expect(clicks).toEqual([]);

      allowOpen();
      harness.popup.setOpen(true, 'list-navigation');
      await Promise.resolve();
      expect(clicks).toEqual(['apple']);
    });

    // The same list, and the Enter pressed once the page shows the popup open: it was lost until the input's update came.
    it('port: an Enter on a popup the page shows open chooses the highlighted item before the input hears of the open', () => {
      const { harness, handle, input, clicks, allowOpen } = typed();
      harness.forceMount();
      handle.update(options({ open: false, mounted: true, listId: `${harness.popup.token}-floating` }));
      allowOpen();
      keyDown(input, 'ArrowDown');
      expect(harness.popup.open).toBe(true);
      input.setAttribute('aria-expanded', 'true');
      keyDown(input, 'ArrowDown');
      expect([keyDown(input, 'Enter').defaultPrevented, clicks]).toEqual([true, ['apple']]);
    });

    it('port: an Enter typed before the next query chooses none of that query\'s items', () => {
      const { harness, input, clicks, show } = typed();
      typeInto(input, 'b');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      typeInto(input, 'p');
      keyDown(input, 'ArrowDown');
      harness.setItems(['apple', 'pineapple']);
      harness.showList();
      show(2);
      harness.setOpen(true);
      expect([harness.activeIndex, clicks]).toEqual([0, []]);
    });

    it('port: an arrow typed before the query\'s next letter moves nothing over the new items', () => {
      const { harness, input, clicks, show } = typed();
      typeInto(input, 'a');
      harness.setOpen(true);
      show(0);
      keyDown(input, 'ArrowDown');
      typeInto(input, 'ap');
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');

      harness.setItems(['apple', 'pineapple']);
      show(2);
      expect(clicks).toEqual(['apple']);
    });

    // ADR 04 Amendments 2026-12-25, "an arrow behind a text that leaves the items as they are": a typed text clears the highlight, whatever
    // items it brings (ComboboxInput.tsx:311-315).
    it.each([
      ['an arrow', ['ArrowDown'], 'apple'],
      ['two arrows', ['ArrowDown', 'ArrowDown'], 'banana'],
    ])('port: %s behind a letter that leaves the items as they are start from none of them', (_title, arrows, expected) => {
      const { harness, input, clicks, show } = typed();
      typeInto(input, 'p');
      harness.showList();
      show(1);
      harness.setOpen(true);
      keyDown(input, 'ArrowDown');
      expect(harness.activeIndex).toBe(0);
      typeInto(input, 'pp');
      [...arrows, 'Enter'].forEach((key) => keyDown(input, key));
      show(2);
      expect(clicks).toEqual([expected]);
    });

    // ADR 04 Amendments 2026-12-26, "an arrow a later text has overtaken": C#'s first item for the letter lost to that arrow, and the next
    // arrow went on from there.
    it('port: with autoHighlight an arrow typed before such a letter does not run again behind it', () => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      harness.showList();
      show(0);
      harness.setOpen(true);
      harness.update({ highlight: { index: 0, revision: 1 } });
      keyDown(input, 'ArrowDown');
      const act = listHighlightActs(input);
      typeInto(input, 'pp');
      show(1);
      show(2);
      harness.update({ highlight: { index: 0, revision: 2, act } });

      expect(harness.activeIndex).toBe(0);
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      expect(clicks).toEqual(['banana']);
    });

    // ADR 04 Amendments 2026-12-25, "an arrow behind the pointer": the first item the text highlights came again after the
    // pointer's.
    it.each(['input-change', 'always'] as const)('port: with autoHighlight %s an arrow behind such a letter goes on from the item the pointer highlighted since', (autoHighlight) => {
      const { harness, input, clicks, show } = typed({ autoHighlight });
      typeInto(input, 'p');
      harness.showList();
      show(1);
      harness.setOpen(true);
      keyDown(input, 'ArrowDown');
      typeInto(input, 'pp');
      harness.item(1).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, movementX: 10, movementY: 10 }));
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      show(2);
      expect(clicks).toEqual(['pineapple']);
    });

    // The pointer's move can come between two arrows.
    it.each([null, 'input-change'] as const)('port: two arrows with the pointer between them go on from its item (autoHighlight: %s)', (autoHighlight) => {
      const { harness, input, clicks, show } = typed({ autoHighlight });
      typeInto(input, 'p');
      harness.showList();
      show(1);
      harness.setOpen(true);
      keyDown(input, 'ArrowDown');
      typeInto(input, 'pp');
      keyDown(input, 'ArrowDown');
      harness.item(1).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, movementX: 10, movementY: 10 }));
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      show(2);
      expect(clicks).toEqual(['pineapple']);
    });

    it('port: with autoHighlight arrows alone behind such a letter still start from the first item', { tags: ['coverage'] }, () => {
      const { harness, input, clicks, show } = typed({ autoHighlight: 'input-change' });
      typeInto(input, 'p');
      harness.showList();
      show(1);
      harness.setOpen(true);
      keyDown(input, 'ArrowDown');
      typeInto(input, 'pp');
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      show(2);
      expect(clicks).toEqual(['banana']);
    });

    it('port: an arrow behind such a letter goes on from the item the pointer highlighted since', { tags: ['coverage'] }, () => {
      const { harness, input, clicks, show } = typed();
      typeInto(input, 'p');
      harness.showList();
      show(1);
      harness.setOpen(true);
      keyDown(input, 'ArrowDown');
      expect(harness.activeIndex).toBe(0);
      typeInto(input, 'pp');
      harness.item(1).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, movementX: 10, movementY: 10 }));
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      show(2);
      expect(clicks).toEqual(['pineapple']);
    });
  });

  // The same order on a list that shows: the arrow moved over the list the Enter closes, and the next Enter chose its item.
  function arrowBehindEnter(synchronous: boolean): [string[], boolean, number | null] {
    const { harness, handle, listId, clicks } = setupList(['apple', 'banana'], {}, synchronous);
    const input = harness.reference;
    keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    const arrow = keyDown(input, 'ArrowDown');
    const atOnce: [string[], boolean, number | null] = [[...clicks], arrow.defaultPrevented, harness.activeIndex];

    // A root of several values keeps its popup open.
    handle.update(options({ open: true, mounted: true, multiple: true, listId, keyAck: 1 }));
    expect([harness.activeIndex, clicks]).toEqual([1, ['apple']]);
    return atOnce;
  }

  it('port: an arrow after an Enter on the open list waits on Server until C# answers it', () => {
    expect(arrowBehindEnter(false)).toEqual([['apple'], true, 0]);
  });

  it('port: an arrow after an Enter on the open list runs at once on WebAssembly', { tags: ['coverage'] }, () => {
    expect(arrowBehindEnter(true)).toEqual([['apple'], true, 1]);
  });

  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): an input given another element by `Render` keeps its
  // C# half, whose `keyAck` is the number of the last Enter that ran, and gets a new handle. Numbered from one again, its Enters
  // passed for ones C# had answered, and the keys behind them ran on the list they close.
  it("port: a handle attached for a part's new element numbers its Enters after the old handle's, so the keys behind one wait", () => {
    const old = setupList(['apple', 'banana']);
    keyDown(old.harness.reference, 'ArrowDown');
    keyDown(old.harness.reference, 'Enter');
    const answered = old.fake.reported<{ number?: number }>('OnSelectionEvent').at(-1)!.number!;
    handles.splice(handles.indexOf(old.handle), 1)[0]!.dispose();

    const { harness, handle, listId, clicks, fake } = setupList(['apple', 'banana'], { multiple: true, keyAck: answered });
    const input = harness.reference;
    keyDown(input, 'ArrowDown');
    keyDown(input, 'Enter');
    const number = fake.reported<{ number?: number }>('OnSelectionEvent').at(-1)!.number!;
    const arrow = keyDown(input, 'ArrowDown');
    expect([number > answered, clicks, arrow.defaultPrevented, harness.activeIndex]).toEqual([true, ['apple'], true, 0]);

    handle.update(options({ open: true, mounted: true, multiple: true, listId, keyAck: number }));
    expect(harness.activeIndex).toBe(1);
  });

  it('port: an Enter C# never answers holds the keys after it five seconds at most, and no typed letter is lost', async () => {
    vi.useFakeTimers();
    try {
      const { harness, clicks } = setupList(['apple', 'banana'], {}, false);
      const input = harness.reference as HTMLInputElement;
      keyDown(input, 'ArrowDown');
      keyDown(input, 'Enter');
      keyDown(input, 'x');
      await vi.advanceTimersByTimeAsync(4_900);
      expect([clicks, input.value]).toEqual([['apple'], '']);
      await vi.advanceTimersByTimeAsync(200);
      expect([clicks, input.value]).toEqual([['apple'], 'x']);
      // The next keys wait for nothing. Only the timers they start count: one of an earlier test's messages can ask C# again meanwhile.
      const timers = vi.getTimerCount();
      expect([keyDown(input, 'ArrowDown').defaultPrevented, harness.activeIndex, vi.getTimerCount() - timers]).toEqual([true, 1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  // The second review of the lost answers, 2026-12-17: past five seconds the keys behind the Enter ran on the list it closes, and
  // the second Enter chose an item of that list.
  it('port: the keys behind an Enter wait however long a slow server takes to answer it', async () => {
    vi.useFakeTimers();
    try {
      const { harness, handle, clicks, fake } = setupList(['apple', 'banana'], {}, false);
      const input = harness.reference as HTMLInputElement;
      fake.line.set('slow');
      ['ArrowDown', 'Enter', 'ArrowDown', 'Enter'].forEach((key) => keyDown(input, key));
      await vi.advanceTimersByTimeAsync(12_000);
      expect(clicks).toEqual(['apple']);

      fake.line.set('up');
      harness.setOpen(false);
      handle.update(options({ open: false, mounted: false, keyAck: 1 }));
      await vi.advanceTimersByTimeAsync(10_000);

      expect(clicks).toEqual(['apple']);
    } finally {
      vi.useRealTimers();
    }
  });

  // Issue 271's rule: a key never waits for the circuit when no report is on its way.
  it('port: an arrow and an Enter with no report on its way act at once', { tags: ['coverage'] }, () => {
    const { harness, clicks } = setupList(['apple', 'banana']);
    const input = harness.reference;

    keyDown(input, 'ArrowDown');
    const enter = keyDown(input, 'Enter');

    expect([enter.defaultPrevented, clicks]).toEqual([true, ['apple']]);
  });
});


// The keys behind the F3 Escape (ADR 04 Amendments 2026-12-21, "the keys behind an Escape before the typed open"): Base UI
// opened the popup in the typed change's handler, so the Escape closes it in its own commit, and the next keys meet the closed
// input with the text the close gave back. On Server the typed text stayed until C# had run the Escape, and a Backspace
// typed meanwhile emptied it, which cleared the value of a single Combobox (`null:input-clear`).
describe('the keys behind an Escape before the typed open (port)', () => {
  const press = (input: HTMLInputElement, key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event;
  };
  const texts = (fake: FakeTwin): string[] => fake.reported<ComboboxInputChange>('OnInputChange').map((change) => change.text);

  it('port: on Server the keys behind an Escape before the typed open wait for C# to run it and for the text its close gives back', () => {
    const { input, fake, handle } = setupInput('Bern', { hasValue: true, value: 'Bern', mounted: false });
    input.focus();
    typeInto(input, 'l');
    press(input, 'Escape');
    const number = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;
    const backspace = press(input, 'Backspace');
    // C# opens the popup for the text, then runs the Escape: the close, which it acknowledges with a render of its own ...
    handle.update(options({ hasValue: true, value: 'l', valueRevision: 1, inputAck: 1, open: true, mounted: true }));
    handle.update(options({ hasValue: true, value: 'l', valueRevision: 1, inputAck: 1, open: false, mounted: true, keyAck: number }));
    const duringExit = input.value;
    // ... and the unmount, which gives the input the text of its value back.
    handle.update(options({ hasValue: true, value: 'Bern', valueRevision: 2, inputAck: 1, open: false, mounted: false, keyAck: number }));

    expect([number > 0, backspace.defaultPrevented, duringExit, input.value, texts(fake)]).toEqual([true, true, 'l', 'Ber', ['l', 'Ber']]);
  });

  // The third review of the last fixes, 2026-12-24. The Escape's close was answered, and nothing said that the popup's unmount had still to
  // give the text back: an ArrowDown and an Enter pressed in that round trip met the closed input, and the Enter submitted the form.
  it('port: on Server a key pressed once C# has closed the popup of an Escape before the typed open waits for the unmount', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    input.focus();
    typeInto(input, 'l');
    press(input, 'Escape');
    const keyAck = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;
    handle.update(options({ value: '', inputAck: 0, open: true, mounted: true }));
    handle.update(options({ value: 'l', valueRevision: 1, inputAck: 1, open: false, mounted: true, keyAck }));
    const behind = [press(input, 'Enter'), press(input, 'x')].map((event) => event.defaultPrevented);
    const meanwhile = input.value;
    answerAll(handle, fake, { value: '', valueRevision: 2, inputAck: 1, open: false, mounted: false });

    expect([behind, meanwhile, input.value]).toEqual([[true, true], 'l', 'x']);
  });

  it.each([
    ['whose open the application refused', [{ open: false, mounted: false }]],
    ['whose popup has gone', [{ open: true, mounted: true }, { open: false, mounted: true }, { open: false, mounted: false }]],
    ['whose close the application refused', [{ open: true, mounted: true }]],
  ] satisfies [string, Partial<ComboboxOptions>[]][])('port: on Server a key pressed behind an Escape before the typed open, %s, waits for nothing', { tags: ['coverage'] }, (_title, states) => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    input.focus();
    typeInto(input, 'l');
    press(input, 'Escape');
    const keyAck = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;
    states.forEach((state) => handle.update(options({ value: 'l', valueRevision: 1, inputAck: 1, keyAck, ...state })));

    expect(press(input, 'x').defaultPrevented).toBe(false);
  });

  it('port: on Server an Enter behind an Escape before the typed open, whose close the application refused, chooses from the list that stays', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    const clicks: string[] = [];
    const list = document.createElement('div');
    list.innerHTML = '<div id="oslo" role="option">Oslo</div>';
    list.addEventListener('click', (event) => clicks.push((event.target as Element).textContent ?? ''));
    document.body.append(list);
    input.focus();
    typeInto(input, 'l');
    press(input, 'Escape');
    const keyAck = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;
    handle.update(options({ value: 'l', valueRevision: 1, inputAck: 1, open: true, mounted: true }));
    handle.update(options({ value: 'l', valueRevision: 1, inputAck: 1, open: true, mounted: true, keyAck }));
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', 'oslo');
    const enter = press(input, 'Enter');

    list.remove();
    expect([enter.defaultPrevented, clicks]).toEqual([true, ['Oslo']]);
  });

  it('port: on Server the keys behind an Escape before the typed open type onto the text C# cleared, when it did not open the popup', () => {
    const { input, fake, handle } = setupInput('', { mounted: false });
    input.focus();
    typeInto(input, 'b');
    press(input, 'Escape');
    const number = fake.reported<{ number?: number }>('OnClear')[0]?.number ?? 0;
    const x = press(input, 'x');
    handle.update(options({ value: '', valueRevision: 1, inputAck: 1, open: false, mounted: false, keyAck: number }));

    expect([x.defaultPrevented, input.value, texts(fake)]).toEqual([true, 'x', ['b', 'x']]);
  });

  it('port: on Server the keys behind an Escape before the typed open run once C# has run it, where the popup stays open', () => {
    const { input, fake, handle } = setupInput('Bern', { hasValue: true, value: 'Bern', mounted: false });
    const popup = createPopupHarness();
    popup.attachSession();
    popup.attachTrigger(input);
    input.focus();
    typeInto(input, 'l');
    press(input, 'Escape');
    const backspace = press(input, 'Backspace');
    popup.setOpen(true, 'input-change');
    answer(handle, fake, { hasValue: true, value: 'l', valueRevision: 1, inputAck: 1, open: true, mounted: true });

    popup.dispose();
    expect([backspace.defaultPrevented, input.value, texts(fake)]).toEqual([true, '', ['l', '']]);
  });
});

// The owner's list of 2026-12-24, 1 a (ADR 04 Amendments 2026-12-24, "a submission waits for the value a Combobox posts"): Base UI has
// chosen, cleared or removed by the time a form is submitted. On Server C# does it a round trip later, so Save right behind the Enter
// sent the text and the value from before, and C# heard of the submit before the choice.
describe('a submission behind what changes the value (port)', () => {
  interface FormSetup {
    form: HTMLFormElement;
    input: HTMLInputElement;
    save: HTMLButtonElement;
    fake: FakeTwin;
    handle: TwinHandle;
    /** The buttons the form was submitted with. */
    submits: (string | undefined)[];
  }

  function setupForm(value: string, overrides: Partial<ComboboxOptions> = {}, synchronous = false): FormSetup {
    const form = document.createElement('form');
    const input = Object.assign(document.createElement('input'), { value, id: 'the-input' });
    const list = document.createElement('div');
    list.id = 'the-list';
    list.innerHTML = '<div id="oslo" role="option">Oslo</div>';
    const save = Object.assign(document.createElement('button'), { type: 'submit', name: 'save' });
    form.append(input, save);
    document.body.append(form, list);
    const submits: (string | undefined)[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submits.push((event.submitter as HTMLButtonElement | null)?.name);
    });
    const fake = createFakeTwin({ synchronous });
    const handle = createAttach(desktop)(input, options(overrides), fake.twin);
    handles.push(handle);
    input.focus();
    return { form, input, save, fake, handle, submits };
  }

  const open = { open: true, mounted: true, listId: 'the-list' } as const;
  const key = (input: HTMLInputElement, name: string): boolean => input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true }));
  function part(name: 'clear' | 'chip-remove' | 'chips', element: HTMLElement, setup: FormSetup, overrides: Partial<ComboboxOptions> = {}): void {
    document.body.append(element);
    handles.push(attach(element, options({ part: name, inputId: 'the-input', ...overrides }), createFakeTwin().twin));
    expect(setup.input.isConnected).toBe(true);
  }

  const acts: [string, Partial<ComboboxOptions>, (setup: FormSetup) => void][] = [
    ['an Enter that chose an item', open, ({ input }) => {
      input.setAttribute('aria-activedescendant', 'oslo');
      key(input, 'Enter');
    }],
    ['an Escape that cleared the closed input', { hasValue: true }, ({ input }) => key(input, 'Escape')],
    ['a text that emptied the input', { hasValue: true }, ({ input }) => typeInto(input, '')],
    ['the letter after a text that emptied the input', { hasValue: true }, ({ input }) => ['', 'l'].forEach((text) => typeInto(input, text))],
    ['a Backspace that removes the last chip', { multiple: true, hasValue: true, chipsId: 'the-chips' }, ({ input }) => {
      input.value = '';
      key(input, 'Backspace');
    }],
    ['a press on an item', open, () => document.getElementById('oslo')!.click()],
    ['a press on Clear', { hasValue: true }, (setup) => {
      const clear = document.createElement('button');
      part('clear', clear, setup);
      clear.click();
    }],
    ['a press on a chip\'s remove button', { multiple: true, hasValue: true }, (setup) => {
      const remove = document.createElement('button');
      part('chip-remove', remove, setup);
      remove.click();
    }],
    ['a Delete on a chip', { multiple: true, hasValue: true }, (setup) => {
      const chips = document.createElement('div');
      chips.innerHTML = '<div id="chip" tabindex="-1"></div>';
      part('chips', chips, setup, { chipIds: ['chip'] });
      chips.firstElementChild!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    }],
  ];

  it.each(acts)('port: on Server a submission behind %s waits for C#, and goes once with its button', (_title, state, act) => {
    const setup = setupForm('Bern', state);
    act(setup);
    setup.save.click();
    const meanwhile = [...setup.submits];
    const texts = setup.fake.reported('OnInputChange').length;
    answer(setup.handle, setup.fake, { inputAck: texts });
    answer(setup.handle, setup.fake, { inputAck: texts });

    expect([meanwhile, setup.submits]).toEqual([[], ['save']]);
  });

  it.each(acts)('port: on WebAssembly a submission behind %s goes at once', { tags: ['coverage'] }, (_title, state, act) => {
    const setup = setupForm('Bern', state, true);
    act(setup);
    setup.save.click();

    expect(setup.submits).toEqual(['save']);
  });

  it('port: on Server a submission waits for the Enter that still waits itself', () => {
    const { input, save, fake, handle, submits } = setupForm('');
    const clicks: string[] = [];
    document.getElementById('oslo')!.addEventListener('click', () => clicks.push('Oslo'));
    handle.update(options(open));
    typeInto(input, 'l');
    input.setAttribute('aria-activedescendant', 'oslo');
    key(input, 'Enter');
    save.click();
    const before = [clicks.length, submits.length];
    answer(handle, fake, { ...open, inputAck: 1 });
    const chosen = [clicks.length, submits.length];
    answer(handle, fake, { inputAck: 1 });

    expect([before, chosen, clicks.length, submits]).toEqual([[0, 0], [1, 0], 1, ['save']]);
  });

  it.each([
    ['nothing', {}, () => {}],
    ['a typed text', {}, ({ input }) => typeInto(input, 'l')],
    ['an arrow', open, ({ input }) => key(input, 'ArrowDown')],
    ['an Escape on the open popup', open, ({ input }) => key(input, 'Escape')],
    ['an Enter that chose nothing', open, ({ input }) => key(input, 'Enter')],
    ['a text that emptied an Autocomplete, which posts it', { selection: 'none' }, ({ input }) => typeInto(input, '')],
    ['an answered choice', open, ({ input, handle, fake }) => {
      input.setAttribute('aria-activedescendant', 'oslo');
      key(input, 'Enter');
      answer(handle, fake, {});
    }],
  ] satisfies [string, Partial<ComboboxOptions>, (setup: FormSetup) => void][])('port: on Server a submission behind %s goes at once', { tags: ['coverage'] }, (_title, state, act) => {
    const setup = setupForm('', state);
    act(setup);
    setup.save.click();

    expect(setup.submits).toEqual(['save']);
  });

  it('port: on Server a submission of another form goes at once', { tags: ['coverage'] }, () => {
    const { input, form, save, submits } = setupForm('', open);
    const other = document.createElement('form');
    other.append(save);
    other.addEventListener('submit', (event) => {
      event.preventDefault();
      submits.push('other');
    });
    form.after(other);
    input.setAttribute('aria-activedescendant', 'oslo');
    key(input, 'Enter');
    save.click();

    expect(submits).toEqual(['other']);
  });

  it('port: on Server a submission waits where the input is inside the popup, outside the form of the hidden input', () => {
    const { form, save, submits } = setupForm('');
    const hidden = document.createElement('input');
    form.append(hidden);
    const input = document.createElement('input');
    document.body.append(input);
    const fake = createFakeTwin();
    const inside = { insidePopup: true, submitFormElement: 0, ...open } as const;
    const handle = createAttach(desktop)(input, options(inside), fake.twin, [hidden]);
    handles.push(handle);
    input.setAttribute('aria-activedescendant', 'oslo');
    key(input, 'Enter');
    save.click();
    const meanwhile = [...submits];
    handle.update(options({ ...inside, keyAck: askedNumber(fake) }), [hidden]);

    expect([meanwhile, submits]).toEqual([[], ['save']]);
  });

  it('port: on Server the submission an item press asks for goes with the selection, ahead of the Enter\'s answer', () => {
    const { input, handle, submits } = setupForm('', open);
    input.setAttribute('aria-activedescendant', 'oslo');
    key(input, 'Enter');
    handle.update(options({ submitRevision: 1 }));

    expect(submits).toEqual([undefined]);
  });

  it('port: on Server a submission goes at the bound when the connection took the choice before it', async () => {
    vi.useFakeTimers();
    try {
      const { input, save, fake, submits } = setupForm('', open);
      input.setAttribute('aria-activedescendant', 'oslo');
      fake.line.set('down');
      key(input, 'Enter');
      save.click();
      const meanwhile = [...submits];
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(30_000);

      expect([meanwhile, submits]).toEqual([[], ['save']]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// The comparison with WebAssembly of 2026-12-24 (ADR 04 Amendments 2026-12-24, "a submission waits for a letter that chooses on a closed
// ComboboxTrigger"): in Base UI the hidden input has the value of the letter's choice once its keydown is over.
describe('combobox trigger: a form submitted behind a letter that chooses on it (port titles)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    resetInteractionsForTest();
  });

  const letter = (target: Element, key: string): boolean => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }));

  function city({ outside = false } = {}) {
    const harness = createListHarness({
      reference: 'button',
      items: [],
      list: { typeahead: { resetMs: 750, labels: ['Bern', 'Oslo', 'Lima'] } },
      referenceExtra: { typeaheadOnly: true },
    });
    cleanups.push(() => harness.dispose());
    const trigger = harness.reference as HTMLButtonElement;
    trigger.type = 'button';
    const form = document.createElement('form');
    const hidden = document.createElement('input');
    const submit = document.createElement('button');
    form.append(hidden, submit);
    document.body.append(form);
    if (!outside) {
      form.append(trigger);
    }
    const sent: string[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      sent.push(hidden.value);
    });
    const handle = attach(trigger, options({ part: 'trigger', insidePopup: true, ...(outside && { submitFormElement: 0 }) }), createFakeTwin().twin, [hidden]);
    handles.push(handle);
    trigger.focus();
    return { harness, trigger, hidden, submit, sent, handle };
  }

  it.each([
    ['its own form', false],
    ['the form the root names', true],
  ])('port: on Server %s waits until C# has made the choice of the letter', async (_, outside) => {
    const { harness, trigger, hidden, submit, sent } = city({ outside });
    harness.popup.line.set('slow');
    letter(trigger, 'o');
    submit.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);

    hidden.value = 'Oslo';
    harness.popup.line.set('up');
    await vi.waitFor(() => expect([harness.matches.map(({ index }) => index), sent]).toEqual([[1], ['Oslo']]));
  });

  it('port: on Server the form waits no longer for a trigger that left', () => {
    const { harness, trigger, submit, sent, handle } = city();
    harness.popup.line.set('slow');
    letter(trigger, 'o');
    submit.click();
    const before = [...sent];
    handle.dispose();
    expect([before, sent]).toEqual([[], ['']]);
  });

  it('port: on Server a letter that chooses nothing holds no submission', () => {
    const { harness, trigger, submit, sent } = city();
    harness.popup.line.set('slow');
    letter(trigger, 'x');
    submit.click();
    expect([harness.matches, sent]).toEqual([[], ['']]);
  });
});
