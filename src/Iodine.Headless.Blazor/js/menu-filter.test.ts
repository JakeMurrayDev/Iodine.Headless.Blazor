// L3 tests of the `menu-filter` module (M5 track 12, issue 197). The key table first: Base UI's
// menu/filter-root/useMenuFilterKeyDown.test.ts, both `it.each` tables with every row, against the module's pure
// getMenuFilterKeyAction (MNU-KEY-22, KEY-30 re-tagged to L3 with "(L4 for …)" for the rest).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { highlightListEdge } from './composite';
import { recordEarlyInputs } from './early-press';
import { resetFocusManagerState } from './focus-manager';
import { acquireSession, claimSessionClose, getSession, noteInitialFocus, resetInteractionsForTest } from './interactions';

import { attach, getMenuFilterKeyAction, type MenuFilterKey, type MenuFilterKeyAction, type MenuFilterOptions } from './menu-filter';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';
import { createPopupHarness, type PopupHarness } from './test-support/interactions-harness';
import { createListHarness, type ListHarness } from './test-support/list-harness';
import { resetFrameScheduler } from './transitions';
import type { TwinHandle } from './twin';

interface ValueChange {
  value: string;
  reason: string;
}

function key(value: string, init: Partial<MenuFilterKey> = {}): MenuFilterKey {
  return {
    key: value,
    which: 0,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...init,
  };
}

describe('getMenuFilterKeyAction', () => {
  it.each<[string, MenuFilterKey, boolean, boolean, MenuFilterKeyAction, boolean?]>([
    ['IME composition', key('Enter', { which: 229 }), true, true, 'ignore'],
    ['Tab', key('Tab'), true, false, 'ignore'],
    ['Shift+Tab', key('Tab', { shiftKey: true }), false, false, 'close'],
    ['Enter on a highlight', key('Enter'), true, false, 'activate'],
    ['Enter without a highlight', key('Enter'), false, true, 'navigate'],
    ['a character', key('a'), true, false, 'edit'],
    ['Space', key(' '), true, false, 'edit'],
    ['Shift+ArrowDown', key('ArrowDown', { shiftKey: true }), true, true, 'edit'],
    ['Ctrl+ArrowLeft', key('ArrowLeft', { ctrlKey: true }), true, true, 'edit'],
    ['Shift+Escape', key('Escape', { shiftKey: true }), true, true, 'navigate'],
    ['ArrowDown', key('ArrowDown'), false, true, 'navigate'],
    ['Home without a highlight', key('Home'), false, false, 'edit'],
    ['Home on a highlight in an empty input', key('Home'), true, false, 'navigate'],
    ['Home on a highlight in a non-empty input', key('Home'), true, true, 'edit'],
    ['ArrowRight on a submenu trigger', key('ArrowRight'), true, true, 'submenu', true],
    ['ArrowLeft on a submenu trigger', key('ArrowLeft'), true, false, 'submenu', true],
    ['ArrowRight on an item in a non-empty input', key('ArrowRight'), true, true, 'edit'],
    ['ArrowLeft on an item in an empty input', key('ArrowLeft'), true, false, 'navigate'],
    ['ArrowLeft in a non-empty input', key('ArrowLeft'), false, true, 'edit'],
    ['ArrowLeft in an empty input', key('ArrowLeft'), false, false, 'navigate'],
    ['Escape', key('Escape'), true, true, 'navigate'],
  ])('vertical: %s', (_, event, hasActiveItem, hasValue, expected, activeItemOpensSubmenu = false) => {
    expect(
      getMenuFilterKeyAction(event, {
        orientation: 'vertical',
        rtl: false,
        hasActiveItem,
        activeItemOpensSubmenu,
        hasValue,
      }),
    ).toBe(expected);
  });

  it.each<[string, MenuFilterKey, boolean, boolean, MenuFilterKeyAction, boolean?]>([
    ['ArrowDown without a highlight', key('ArrowDown'), false, true, 'enter-list'],
    ['ArrowUp without a highlight', key('ArrowUp'), false, false, 'enter-list'],
    ['ArrowDown on a submenu trigger', key('ArrowDown'), true, true, 'submenu', true],
    ['ArrowDown on an item in a non-empty input', key('ArrowDown'), true, true, 'edit'],
    ['ArrowRight in a non-empty input', key('ArrowRight'), false, true, 'edit'],
    ['ArrowRight in an empty input', key('ArrowRight'), false, false, 'navigate'],
    ['ArrowRight on a highlight', key('ArrowRight'), true, true, 'navigate'],
  ])('horizontal: %s', (_, event, hasActiveItem, hasValue, expected, activeItemOpensSubmenu = false) => {
    expect(
      getMenuFilterKeyAction(event, {
        orientation: 'horizontal',
        rtl: false,
        hasActiveItem,
        activeItemOpensSubmenu,
        hasValue,
      }),
    ).toBe(expected);
  });
});

// The Input handle (MNU-EVT-16, EVT-19, KEY-31, STA-22, DOM-21's value): an `input` element C# rendered, attached as the
// MenuInput's twin would, with the options C# sends.
describe('the Input handle', () => {
  const handles: TwinHandle[] = [];

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    document.body.replaceChildren();
  });

  function renderInput(options: Partial<MenuFilterOptions> = {}, fake: FakeTwin = createFakeTwin()) {
    const input = document.createElement('input');
    input.value = options.value ?? '';
    document.body.append(input);
    const json = (next: Partial<MenuFilterOptions>) => JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, valueRevision: 0, ...next });
    const handle = attach(input, json(options), fake.twin);
    handles.push(handle);
    return { input, fake, handle, update: (next: Partial<MenuFilterOptions>) => handle.update(json({ ...options, ...next })) };
  }

  function type(input: HTMLInputElement, value: string, init: InputEventInit = {}) {
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, ...init }));
  }

  it('port: reports a typed edit as input-change and an emptied input as input-clear', () => {
    const { input, fake } = renderInput();

    type(input, 'ap');
    type(input, '');

    expect(fake.reported<ValueChange>('OnValueChange').map(({ value, reason }) => [value, reason])).toEqual([
      ['ap', 'input-change'],
      ['', 'input-clear'],
    ]);
  });

  // FilterDropdownRoot.tsx:60-68: a keyboard open that moves an open menu to another trigger starts the highlight anew.
  it('port: gives up its own highlight to an item once the keyboard has opened the open menu again', () => {
    const { input, update } = renderInput();
    input.focus();
    input.setAttribute('aria-activedescendant', 'item-1');
    expect(input.hasAttribute('data-highlighted')).toBe(true);

    update({ keyboardOpen: true });

    expect(input.hasAttribute('data-highlighted')).toBe(false);
  });

  it('port: drops an edit made while the menu is closed', () => {
    const { input, fake, update } = renderInput();
    update({ open: false });

    type(input, 'ap');

    expect(fake.reported('OnValueChange')).toEqual([]);
    type(input, 'a');
    update({ open: true });
    type(input, 'ap');
    expect(fake.reported<ValueChange>('OnValueChange').map(({ value }) => value)).toEqual(['ap']);
  });

  it('port: reports nothing during an IME composition and the committed text at compositionend', () => {
    const { input, fake } = renderInput();

    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(input, 'に', { isComposing: true });
    type(input, '日本', { isComposing: true });
    expect(fake.reported('OnValueChange')).toEqual([]);
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));

    expect(fake.reported<ValueChange>('OnValueChange').map(({ value, reason }) => [value, reason])).toEqual([['日本', 'input-change']]);
  });

  // Firefox sends one more `input` with the same text after `compositionend`; React's onChange does not fire for it.
  it('port: an input event that leaves the text as it was reported reports nothing more', () => {
    const { input, fake } = renderInput();

    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    type(input, '日本', { isComposing: true });
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
    type(input, '日本');
    expect(fake.reported<ValueChange>('OnValueChange').map(({ value }) => value)).toEqual(['日本']);

    type(input, '日本語');
    expect(fake.reported<ValueChange>('OnValueChange').map(({ value }) => value)).toEqual(['日本', '日本語']);
  });

  it('port: writes a committed value when its revision moves and the text differs, and re-asserts one the consumer did not apply', () => {
    const { input, fake, update } = renderInput({ value: 'a', valueRevision: 1 });
    const inputAck = () => fake.reported<{ seq: number }>('OnValueChange').at(-1)!.seq;
    type(input, 'ab');

    update({ value: 'ab', valueRevision: 2, inputAck: inputAck() });
    expect(input.value).toBe('ab');

    type(input, 'abc');
    update({ value: 'ab', valueRevision: 2, inputAck: inputAck() });
    expect(input.value).toBe('abc');

    update({ value: 'ab', valueRevision: 3, inputAck: inputAck() });
    expect(input.value).toBe('ab');

    update({ value: '', valueRevision: 4, inputAck: inputAck() });
    expect(input.value).toBe('');
  });

  // MNU-STA-18: in Base UI the value of an edit is there with it, so an application's text never meets the next letter. On Server it
  // comes a round trip later. The value comes ahead of the edit's acknowledgement, which waits for the items.
  function answers(letters: string, late: number, app: (text: string) => { value: string; moves: boolean }) {
    const fake = createFakeTwin();
    const { input, update } = renderInput({ value: '' }, fake);
    const shown: string[] = [];
    let revision = 0;
    let answered = 0;
    let acknowledged: number | undefined;
    const answerNext = (): void => {
      const edit = fake.reported<{ value: string; seq: number }>('OnValueChange')[answered++]!;
      const { value, moves } = app(edit.value);
      revision += moves ? 1 : 0;
      update({ value, valueRevision: revision, ...(acknowledged !== undefined && { inputAck: acknowledged }) });
      acknowledged = edit.seq;
      update({ value, valueRevision: revision, inputAck: edit.seq });
      shown.push(input.value);
    };
    Array.from(letters).forEach((letter, index) => {
      type(input, input.value + letter);
      if (index >= late) {
        answerNext();
      }
    });
    while (answered < letters.length) {
      answerNext();
    }
    return shown;
  }

  it.each([
    ['of an application that writes capitals', (text: string) => ({ value: text.toUpperCase(), moves: true }), ['no', 'nor', 'NOR']],
    ['of a plain binding whose render the circuit held back', (text: string) => ({ value: text, moves: true }), ['no', 'nor', 'nor']],
  ])('port: on Server the older text %s is not written over the letters typed since', (_, app, shown) => {
    expect(answers('nor', 1, app)).toEqual(shown);
  });

  it('port: on Server the text an application writes for the last letter is written', { tags: ['coverage'] }, () => {
    expect(answers('nor', 0, (text) => ({ value: text.toUpperCase(), moves: true }))).toEqual(['N', 'NO', 'NOR']);
  });

  it('port: on Server the text of a menu that closes is written at once', { tags: ['coverage'] }, () => {
    const { input, update } = renderInput();
    type(input, 'n');
    update({ open: false, value: '', valueRevision: 1 });
    expect(input.value).toBe('');
  });

  // Issue 550's rule for a Combobox (ADR 21 Amendments 2026-12-23, "a Combobox sends its lost text again"): the input kept a text by which
  // nothing was filtered.
  describe('a text the connection took', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const texts = (fake: FakeTwin): [string, number][] => fake.reported<{ value: string; seq: number }>('OnValueChange').map(({ value, seq }) => [value, seq]);
    function lose() {
      const app = renderInput();
      app.fake.line.set('down');
      type(app.input, 'n');
      return { ...app, seq: texts(app.fake)[0]![1] };
    }
    const reconnect = async (fake: FakeTwin): Promise<void> => {
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(10_000);
    };

    it('port: is sent again with its number, and stays over a text C# wrote before it knew', async () => {
      const { input, fake, seq, update } = lose();
      update({ value: 'early', valueRevision: 1 });
      await reconnect(fake);

      expect([input.value, texts(fake)]).toEqual(['n', [['n', seq], ['n', seq]]]);
      update({ value: 'late', valueRevision: 2 });
      expect(input.value).toBe('n');
      update({ value: 'N', valueRevision: 3, inputAck: seq });
      expect(input.value).toBe('N');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(texts(fake)).toHaveLength(2);
    });

    it('port: is sent again when the connection took it a second time', async () => {
      const { fake, seq } = lose();
      fake.line.set('up');
      await vi.advanceTimersByTimeAsync(4_900);
      fake.line.set('down');
      await vi.advanceTimersByTimeAsync(3_000);
      await reconnect(fake);

      expect(texts(fake).every(([value, number]) => value === 'n' && number === seq)).toBe(true);
      expect(texts(fake).length).toBeGreaterThan(1);
    });

    it('port: is not sent again behind a newer one', { tags: ['coverage'] }, async () => {
      const { input, fake, seq } = lose();
      fake.line.set('up');
      type(input, 'no');
      await reconnect(fake);

      expect([input.value, texts(fake)]).toEqual(['no', [['n', seq], ['no', seq + 1]]]);
    });

    it.each<[string, (app: ReturnType<typeof lose>) => void]>([
      ['into a composition, whose end sends the text', ({ input }) => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))],
      ['once the menu has closed', ({ update }) => update({ open: false })],
    ])('port: is not sent again %s', { tags: ['coverage'] }, async (_, act) => {
      const app = lose();
      act(app);
      await reconnect(app.fake);

      expect(texts(app.fake)).toEqual([['n', app.seq]]);
    });

    // `KeepMounted`: the input and its handle outlive the close.
    it('port: leaves nothing waiting for it once the menu has closed: a value the application sets in the next opening is written', async () => {
      const { input, fake, update } = lose();
      update({ open: false, value: '', valueRevision: 1 });
      fake.line.set('up');
      expect(input.value).toBe('');

      update({ value: '', valueRevision: 1 });
      update({ value: 'preset', valueRevision: 2 });
      expect(input.value).toBe('preset');
    });

    it('port: is not sent again when C# took it and only its answer is missing, and a text C# writes later is written', async () => {
      const { input, fake, update } = renderInput();
      type(input, 'n');
      update({ value: 'early', valueRevision: 1 });
      await vi.advanceTimersByTimeAsync(60_000);

      expect([input.value, texts(fake).length]).toEqual(['n', 1]);
      update({ value: 'late', valueRevision: 2 });
      expect(input.value).toBe('late');
    });
  });

  it('port: shows the focus ring while focused, until keyboard navigation highlights an item', async () => {
    const { input, fake } = renderInput();

    input.focus();
    expect(input.hasAttribute('data-highlighted')).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input.setAttribute('aria-activedescendant', 'item-1');
    await Promise.resolve();
    expect(input.hasAttribute('data-highlighted')).toBe(false);

    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(input.hasAttribute('data-highlighted')).toBe(true);
    input.blur();
    expect(input.hasAttribute('data-highlighted')).toBe(false);
    expect(fake.reported<{ highlighted: boolean }>('OnHighlightedChange').map((r) => r.highlighted)).toEqual([true, false, true, false]);
  });

  it('port: attaching the same element twice returns the first handle', () => {
    const { input, handle, fake } = renderInput();

    expect(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), fake.twin)).toBe(handle);
  });
});

// The List handle's item texts (MNU-STA-15, STA-17; design point 2 (b′)): the List reports the rendered `textContent` of
// the items C# names, as useFilterDropdownItem.ts:100-140 reads it, so items without a label filter by what they render.
describe('the List handle', () => {
  const handles: TwinHandle[] = [];

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    document.body.replaceChildren();
  });

  interface Texts {
    ids: string[];
    texts: string[];
  }

  function renderList(items: Record<string, string>, textIds: string[], fake: FakeTwin = createFakeTwin()) {
    const list = document.createElement('div');
    for (const [id, text] of Object.entries(items)) {
      const item = document.createElement('div');
      item.id = id;
      item.innerHTML = `<span>${text}</span>`;
      list.append(item);
    }
    document.body.append(list);
    const json = (ids: string[]) => JSON.stringify({ part: 'list', menuKey: 'menu-1', textIds: ids });
    const handle = attach(list, json(textIds), fake.twin);
    handles.push(handle);
    return { list, fake, update: (ids: string[]) => handle.update(json(ids)) };
  }

  it('port: reports the rendered text of each requested item once', () => {
    const { fake, update } = renderList({ a: 'Rename', b: 'Copy' }, ['a', 'b']);

    update(['a', 'b']);

    expect(fake.reported<Texts>('OnTexts')).toEqual([{ ids: ['a', 'b'], texts: ['Rename', 'Copy'] }]);
  });

  it('port: reports an item whose rendered text changes, and only that item', async () => {
    const { list, fake } = renderList({ a: 'Rename', b: 'Copy' }, ['a', 'b']);

    list.querySelector('#b span')!.textContent = 'Duplicate';
    await Promise.resolve();

    expect(fake.reported<Texts>('OnTexts')[1]).toEqual({ ids: ['b'], texts: ['Duplicate'] });
  });

  // MNU-PTR-20 (useMenuItemCommonProps.ts:12-14, 84): under virtual focus an item's mousedown keeps focus on the input.
  it('port: prevents the mousedown default on an item, and leaves the list background alone', () => {
    const { list } = renderList({ a: 'Rename', b: 'Copy' }, []);
    list.querySelectorAll<HTMLElement>('[id]').forEach((element) => element.setAttribute('role', 'menuitem'));

    const onItem = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    list.querySelector('#a span')!.dispatchEvent(onItem);
    const onList = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    list.dispatchEvent(onList);

    expect(onItem.defaultPrevented).toBe(true);
    expect(onList.defaultPrevented).toBe(false);
  });

  it('port: reports a newly requested item on update and skips an id the list does not render', () => {
    const { list, fake, update } = renderList({ a: 'Rename' }, ['a']);
    const added = document.createElement('div');
    added.id = 'c';
    added.textContent = 'Pin';
    list.append(added);

    update(['a', 'c', 'gone']);

    expect(fake.reported<Texts>('OnTexts')).toEqual([
      { ids: ['a'], texts: ['Rename'] },
      { ids: ['c'], texts: ['Pin'] },
    ]);
  });
});

// The key router (MNU-KEY-22, KEY-30; useMenuFilterKeyDown.ts:103-170): the Input is the list's reference under virtual
// focus, and the module keeps `composite`'s list navigation out of the keys getMenuFilterKeyAction gives to the input.
describe('the key router', () => {
  const harnesses: ListHarness[] = [];
  const handles: TwinHandle[] = [];

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    harnesses.splice(0).forEach((harness) => harness.dispose());
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
    document.body.replaceChildren();
  });

  function keyDown(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  // An open filterable menu: the harness's input reference under virtual focus, with the menu-filter Input handle on it.
  async function openFilterMenu(itemAttributes?: (index: number, label: string) => Record<string, string>): Promise<{ harness: ListHarness; input: HTMLInputElement; fake: FakeTwin }> {
    const harness = createListHarness({ reference: 'input', list: { virtual: true }, ...(itemAttributes ? { itemAttributes } : {}) });
    harnesses.push(harness);
    const input = harness.reference as HTMLInputElement;
    const fake = createFakeTwin();
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, orientation: 'vertical' }), fake.twin));
    input.focus();
    keyDown(input, 'ArrowDown');
    await vi.waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id), { timeout: 1000, interval: 5 });
    return { harness, input, fake };
  }

  // KEY-22's "leaves modified editing keys to the input while an item is highlighted": a modified main-axis arrow is an
  // `edit` key (text selection), which `composite`'s reference handle would take as navigation.
  it.each(['ArrowDown', 'ArrowUp'])('port: Shift+%s in the input selects text instead of moving the highlight', async (key) => {
    const { harness, input } = await openFilterMenu();
    input.value = 'on';

    const event = keyDown(input, key, { shiftKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id);
  });

  // KEY-25 (useMenuFilterKeyDown.ts:173-176): Enter on a highlighted item clicks it, with the key's modifiers.
  it('port: Enter on a highlighted item clicks it', async () => {
    const { harness, input } = await openFilterMenu();
    const clicks: MouseEvent[] = [];
    harness.item(0).addEventListener('click', (event) => clicks.push(event));

    const event = keyDown(input, 'Enter', { ctrlKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.ctrlKey).toBe(true);
  });

  // KEY-29 (useMenuFilterKeyDown.ts:161-169): the cross-axis key on a highlighted submenu trigger is the trigger's own.
  it('port: the cross-axis key on a highlighted submenu trigger is dispatched on the trigger', async () => {
    const { harness, input } = await openFilterMenu((index) => (index === 0 ? { 'aria-haspopup': 'menu' } : {}));
    input.value = 'on';
    const keys: string[] = [];
    harness.item(0).addEventListener('keydown', (event) => keys.push(event.key));

    keyDown(input, 'ArrowRight');

    expect(keys).toEqual(['ArrowRight']);
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id);
  });

  // KEY-24 (useMenuFilterKeyDown.ts:155-167): in a horizontal menu with nothing highlighted, ArrowDown highlights the first
  // item and ArrowUp the last.
  it.each([
    ['ArrowDown', 0],
    ['ArrowUp', 2],
  ] as const)('port: %s in a horizontal menu with nothing highlighted enters the list at its edge', async (key, index) => {
    const harness = createListHarness({ reference: 'input', list: { virtual: true, orientation: 'horizontal' }, session: { open: true } });
    harnesses.push(harness);
    const input = harness.reference as HTMLInputElement;
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, orientation: 'horizontal' }), createFakeTwin().twin));
    input.focus();

    const event = keyDown(input, key);

    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(index).id), { timeout: 1000, interval: 5 });
  });

  // Design point 6 (a) (ADR 04 Amendments 2026-11-10's pattern): while C# holds the input's consumer onkeydown, the router
  // asks `navigate` first; a stop verdict skips the router's action and the list navigation.
  it('port: a stop verdict from the navigate point skips the router and the list navigation', async () => {
    const { harness, input } = await openFilterMenu();
    const decider = createFakeTwin({ synchronous: true, verdict: 'stop' });
    handles.splice(0).forEach((handle) => handle.dispose());
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, orientation: 'vertical', decidesKeyDown: true }), decider.twin));
    const clicks: Event[] = [];
    harness.item(0).addEventListener('click', (event) => clicks.push(event));

    const enter = keyDown(input, 'Enter');
    const down = keyDown(input, 'ArrowDown');

    expect(decider.decisions.map((decision) => decision.point)).toEqual(['navigate', 'navigate']);
    expect(clicks).toHaveLength(0);
    expect(enter.defaultPrevented).toBe(false);
    expect(down.defaultPrevented).toBe(false);
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id);
  });

  // KEY-28 with design point 6 (a): the trigger's relay asks `navigate` first; a stop verdict leaves the key on the trigger.
  it('port: a stop verdict from the navigate point leaves the key on the trigger', async () => {
    const { input } = await openFilterMenu();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const decider = createFakeTwin({ synchronous: true, verdict: 'stop' });
    handles.push(attach(trigger, JSON.stringify({ part: 'trigger', menuKey: 'menu-1', open: true, decidesKeyDown: true }), decider.twin));
    trigger.focus();

    keyDown(trigger, 'ArrowDown');

    expect(decider.decisions.map((decision) => decision.point)).toEqual(['navigate']);
    expect(document.activeElement).toBe(trigger);
    expect(input.getAttribute('aria-activedescendant')).not.toBe(null);
  });

  // The review of 2026-12-29: Chrome's autofill fires a `keydown` that is a plain event, without a `key`.
  it("port: a keydown without a key, as the browser's autofill sends it, throws nothing in the filter or on the trigger and moves nothing", async () => {
    const { input, fake } = await openFilterMenu();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    handles.push(attach(trigger, JSON.stringify({ part: 'trigger', menuKey: 'menu-1', open: true }), createFakeTwin().twin));
    const errors: string[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.message);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    const highlight = input.getAttribute('aria-activedescendant');
    const reports = fake.reports.length;
    for (const target of [input, trigger]) {
      target.focus();
      target.dispatchEvent(new Event('keydown', { bubbles: true, cancelable: true }));
    }
    window.removeEventListener('error', onError);

    expect([errors, document.activeElement === trigger, input.getAttribute('aria-activedescendant') === highlight, fake.reports.length - reports]).toEqual([[], true, true, 0]);
  });

  // KEY-26 (useMenuFilterKeyDown.ts:179-192): Shift+Tab in the input asks C# to close with focus-out.
  it('port: Shift+Tab in the input reports a focus-out close', async () => {
    const { input, fake } = await openFilterMenu();

    const event = keyDown(input, 'Tab', { shiftKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(fake.reported('OnFocusOut')).toHaveLength(1);
  });

  // MNU-ANI-09, its note of 2026-12-17. The Trigger relays its arrows to the Input only while the menu is open. Its session
  // hears of a close before the Trigger's own options do on Server; an arrow pressed there in between is the trigger's own
  // and opens the menu, where the Input would ignore it.
  function renderTrigger(options: Partial<MenuFilterOptions>, change: (harness: ListHarness) => void): { input: HTMLInputElement; trigger: HTMLButtonElement } {
    const harness = createListHarness({ reference: 'input', list: { virtual: true } });
    harnesses.push(harness);
    const input = harness.reference as HTMLInputElement;
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: harness.popup.token, open: true, orientation: 'vertical' }), createFakeTwin().twin));
    const trigger = document.createElement('button');
    document.body.append(trigger);
    handles.push(attach(trigger, JSON.stringify({ part: 'trigger', menuKey: harness.popup.token, ...options }), createFakeTwin().twin));
    change(harness);
    trigger.focus();
    return { input, trigger };
  }

  it('port: keeps ArrowDown on the trigger once the menu has closed, before the Trigger\'s own update says so', () => {
    const { trigger } = renderTrigger({ open: true }, (harness) => {
      harness.setOpen(true);
      harness.setOpen(false);
    });

    expect(keyDown(trigger, 'ArrowDown').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  // ADR 04 Amendments 2026-12-26, "a mouse press that opens a filtered menu again": the first of two presses has closed the menu in Base UI.
  it('port: on Server an arrow on the trigger of a menu that is about to close is the trigger\'s own', () => {
    const { trigger } = renderTrigger({ open: true }, (harness) => harness.setOpen(true));
    const { popup } = harnesses.at(-1)!;
    popup.attachTrigger(trigger, { trigger: { click: {} } });
    popup.line.set('slow');
    expect(claimSessionClose(getSession(popup.token)!, 'trigger-press')).not.toBeNull();

    expect(keyDown(trigger, 'ArrowDown').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  // MNU-KEY-28, its note of 2026-12-17: an inactive trigger has no render when the menu opens, and no new options.
  it('port: moves a key typed on a trigger to the Input when another trigger opened the menu', () => {
    const { input, trigger } = renderTrigger({ open: false }, (harness) => harness.setOpen(true));

    expect(keyDown(trigger, 'm').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it('port: moves a key typed on a trigger to the Input before C# has told the session of the open', { tags: ['coverage'] }, () => {
    acquireSession('menu-late');
    const input = document.createElement('input');
    const trigger = document.createElement('button');
    document.body.append(input, trigger);
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-late', open: true, orientation: 'vertical' }), createFakeTwin().twin));
    handles.push(attach(trigger, JSON.stringify({ part: 'trigger', menuKey: 'menu-late', open: true }), createFakeTwin().twin));
    trigger.focus();

    keyDown(trigger, 'm');

    expect(document.activeElement).toBe(input);
  });

  // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): an Input given another element by `Render` keeps its
  // C# half, which echoes the newest edit it ran (`inputAck`), and gets a new handle. Numbered from one again, its edits passed
  // for ones C# had run, so the keys pressed before their items rendered were not kept.
  it("port: a handle attached for a part's new element numbers its edits after the old handle's", () => {
    const harness = createListHarness({ reference: 'input', list: { virtual: true } });
    harnesses.push(harness);
    const old = harness.reference as HTMLInputElement;
    const oldFake = createFakeTwin();
    const oldHandle = attach(old, JSON.stringify({ part: 'input', menuKey: harness.popup.token, open: true, orientation: 'vertical' }), oldFake.twin);
    old.value = 'n';
    old.dispatchEvent(new InputEvent('input', { bubbles: true }));
    old.value = 'no';
    old.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const last = oldFake.reported<{ seq: number }>('OnValueChange').at(-1)!.seq;
    oldHandle.dispose();

    const input = document.createElement('input');
    old.replaceWith(input);
    const fake = createFakeTwin();
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: harness.popup.token, open: true, orientation: 'vertical', inputAck: last }), fake.twin));
    input.value = 'nor';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));

    expect(fake.reported<{ seq: number }>('OnValueChange')[0]!.seq).toBeGreaterThan(last);
  });

  // The session can be the late one: an app that opens the menu before the modules have loaded sends the Input an open
  // state that the session hears of a round trip later. The Input follows its own.
  it('port: reports an edit made before the session has heard of the open', { tags: ['coverage'] }, () => {
    const harness = createListHarness({ reference: 'input', list: { virtual: true } });
    harnesses.push(harness);
    const input = harness.reference as HTMLInputElement;
    const fake = createFakeTwin();
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: harness.popup.token, open: true, orientation: 'vertical' }), fake.twin));
    expect(harness.popup.open).toBe(false);

    input.value = 'n';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));

    expect(fake.reported<ValueChange>('OnValueChange').map(({ value }) => value)).toEqual(['n']);
  });

  // MNU-STA-18 (FilterDropdownRoot.tsx:98-184): Base UI filters in the input's change event, so a navigation key moves
  // through the items of the query typed before it. On Server the query's items render a round trip later (menu.filter.spec.ts
  // :1837 on CI, 2026-12-01): the key acts at once on the items shown (issue 271), and once C# echoes the edit's number
  // (`inputAck`) the key runs again from the query's reset if the query removed the item it highlighted.
  function typeQuery(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  }

  function updateInput(next: Partial<MenuFilterOptions>): void {
    handles.at(-1)!.update(JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, orientation: 'vertical', ...next }));
  }

  it('port: a navigation key pressed while the typed query is on its way runs again on the query\'s items when the query removed the item it highlighted', async () => {
    const { harness, input, fake } = await openFilterMenu();
    typeQuery(input, 'o');
    const [change] = fake.reported<{ seq: number }>('OnValueChange');

    const down = keyDown(input, 'ArrowDown');
    expect(down.defaultPrevented).toBe(true);
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(1).id);
    // The query's render removes the item the key highlighted, then C# echoes the edit.
    const removed = harness.item(1);
    removed.remove();
    updateInput({ inputAck: change?.seq ?? -1 });

    // Base UI: the query's reset, then ArrowDown on what the query left: its first item.
    await vi.waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id), { timeout: 1000, interval: 5 });
    expect(removed.id).not.toBe(harness.item(0).id);
  });

  // A guard of the immediate key (issue 271's decision): it is not run again when its item survived the query.
  it('port: keeps the highlight of a navigation key pressed while the typed query was on its way when the query left its item', { tags: ['coverage'] }, async () => {
    const { harness, input, fake } = await openFilterMenu();
    // The query resets a highlight, so the key that stands had none before it.
    highlightListEdge(input, null, undefined);
    typeQuery(input, 'o');
    const seq = fake.reported<{ seq?: number }>('OnValueChange')[0]?.seq ?? 1;

    keyDown(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id);
    const highlights = harness.highlights.length;
    updateInput({ inputAck: seq });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect([input.getAttribute('aria-activedescendant'), harness.highlights.length]).toEqual([harness.item(0).id, highlights]);
  });

  // MNU-STA-18 with STA-20: CI's browser-server run of 2026-12-01 (menu.filter.spec.ts:180) received the query's render, the
  // list's registration and the echo in one frame, handled in one task. The key runs again after the item change, as Base
  // UI's follows the commit that filtered the items, so the List's item-change rule must not judge its highlight by the
  // items the render replaced once the task's microtasks run.
  it('port: a navigation key run again in the task that removed its item keeps its highlight once the List\'s observer has run', async () => {
    const harness = createListHarness({
      reference: 'input',
      list: { virtual: true, itemsChangeHighlight: 'clear' },
      itemAttributes: () => ({ role: 'menuitem' }),
      session: { open: true },
    });
    harnesses.push(harness);
    const input = harness.reference as HTMLInputElement;
    const fake = createFakeTwin();
    handles.push(attach(harness.floating!, JSON.stringify({ part: 'list', menuKey: 'menu-1' }), createFakeTwin().twin));
    handles.push(attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true, orientation: 'vertical' }), fake.twin));
    input.focus();
    typeQuery(input, 'o');
    const [change] = fake.reported<{ seq: number }>('OnValueChange');
    keyDown(input, 'ArrowDown');
    await vi.waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(0).id), { timeout: 1000, interval: 5 });

    // One task: the query's render removes the highlighted item, the list's registration follows, then C# echoes the edit.
    harness.item(0).remove();
    harness.update({});
    updateInput({ inputAck: change?.seq ?? -1 });
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Base UI: the query's reset, then ArrowDown on what the query left: its first item, which was the second.
    expect(input.getAttribute('aria-activedescendant')).toBe(harness.item(1).id);
    expect(harness.item(1).hasAttribute('data-highlighted')).toBe(true);
  });

  // MNU-STA-18 (FilterDropdownRoot.tsx:98-184): Base UI filters in the input's change event, so a key that acts on the list meets the items
  // of the query typed before it. ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's filter": on Server the query's items
  // render a round trip later, and an Enter in between ran the item from before the letter.
  describe('the keys behind an edit C# has still to answer', () => {
    const frames = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    async function typing({ synchronous = false, submenu = -1, late = false } = {}) {
      const harness = createListHarness({
        reference: 'input',
        items: ['one', 'two', 'three', 'four'],
        list: { virtual: true, itemsChangeHighlight: 'clear' },
        itemAttributes: (index) => ({ role: 'menuitem', ...(index === submenu ? { 'aria-haspopup': 'menu' } : {}) }),
        referenceExtra: { reference: { field: true } },
        lateField: late,
        listTrigger: false,
        synchronous,
        session: { open: true },
      });
      harnesses.push(harness);
      recordEarlyInputs();
      const input = harness.reference as HTMLInputElement;
      const fake = createFakeTwin(synchronous ? { synchronous: true } : {});
      const optionsOf = (next: Partial<MenuFilterOptions> = {}): string => JSON.stringify({ part: 'input', menuKey: harness.popup.token, open: true, orientation: 'vertical', ...next });
      let handle: TwinHandle | null = null;
      harness.floating!.id ||= 'filtered-list';
      input.setAttribute('aria-controls', harness.floating!.id);
      const loadList = (): void => {
        handles.push(attach(harness.floating!, JSON.stringify({ part: 'list', menuKey: harness.popup.token }), createFakeTwin().twin));
      };
      const load = (next: Partial<MenuFilterOptions> = {}, list = true): void => {
        handle = attach(input, optionsOf(next), fake.twin);
        handles.push(handle);
        if (list) {
          loadList();
        }
      };
      if (!late) {
        load();
      }
      harness.floating!.setAttribute('data-open', '');
      input.focus();
      const clicked: string[] = [];
      harness.floating!.addEventListener('click', (event) => clicked.push((event.target as Element).textContent ?? ''));
      const highlighted = (): string | null => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.textContent ?? null;
      const seqs = (): number[] => fake.reported<{ seq: number }>('OnValueChange').map(({ seq }) => seq);
      return {
        harness,
        input,
        fake,
        load,
        loadList,
        clicked,
        highlighted,
        seqs,
        update: (next: Partial<MenuFilterOptions>) => handle!.update(optionsOf(next)),
        type(text: string): void {
          input.value += text;
          input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        },
        press: (...keys: string[]): boolean[] => keys.map((key) => keyDown(input, key).defaultPrevented),
        // The query's render: the items it removed are gone, its highlight is reset, and C# echoes the edit.
        async answer(...removed: number[]): Promise<void> {
          const items = removed.map((index) => harness.item(index));
          items.forEach((item) => item.remove());
          harness.update({});
          highlightListEdge(input, null, undefined);
          handle!.update(optionsOf({ inputAck: seqs().at(-1)! }));
          await frames();
        },
      };
    }

    it('port: on Server they act on the items of the edit, in order', async () => {
      const app = await typing();
      app.type('t');
      expect([app.press('ArrowDown', 'ArrowDown', 'Enter'), app.highlighted(), app.clicked]).toEqual([[true, true, true], 'two', []]);

      await app.answer(0, 3);
      expect([app.highlighted(), app.clicked]).toEqual(['three', ['three']]);
    });

    it('port: on Server an Enter does not run the item highlighted before the edit', async () => {
      const app = await typing();
      app.press('ArrowDown', 'ArrowDown');
      expect(app.highlighted()).toBe('two');
      app.type('t');
      app.press('Enter');
      expect(app.clicked).toEqual([]);

      await app.answer(0, 3);
      expect([app.highlighted(), app.clicked, app.input.value]).toEqual([null, [], 't']);
    });

    // As in a Combobox: the keys behind the lost text are dropped, and those pressed once it is sent again wait for its items.
    it('port: on Server the keys behind an edit the connection took are dropped, and the next ones wait for the items of the one sent again', async () => {
      const app = await typing();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      app.fake.line.set('down');
      app.type('t');
      app.press('ArrowDown', 'Enter');
      app.fake.line.set('up');
      await vi.advanceTimersByTimeAsync(20_000);
      vi.useRealTimers();
      expect([app.clicked, app.seqs()]).toEqual([[], [app.seqs()[0], app.seqs()[0]]]);
      app.press('ArrowDown', 'Enter');
      expect(app.clicked).toEqual([]);

      await app.answer(0, 3);
      expect([app.highlighted(), app.clicked]).toEqual(['two', ['two']]);
    });

    // ADR 04 Amendments 2026-12-25, "the keys in a menu's filter before its script": the list's script was there first. An Enter did nothing, and
    // C# never heard of the text.
    describe.each([['WebAssembly', true], ['Server', false]] as const)('before the filter\'s own script, on %s', (_, synchronous) => {
      it('port: the keys wait for it', async () => {
        const app = await typing({ synchronous, late: true });
        expect([app.press('ArrowDown', 'ArrowDown', 'Enter'), app.highlighted(), app.clicked]).toEqual([[true, true, true], null, []]);
        await frames();
        expect([app.highlighted(), app.clicked]).toEqual([null, []]);

        app.load();
        await vi.waitFor(() => {
          expect([app.highlighted(), app.clicked]).toEqual(['two', ['two']]);
        });
      });

      it('port: a text typed before it is reported as it comes, and the keys behind the text act on the items of that text', async () => {
        const app = await typing({ synchronous, late: true });
        app.type('t');
        expect(app.press('ArrowDown', 'Enter')).toEqual([true, true]);
        if (synchronous) {
          vi.spyOn(app.fake.twin, 'invokeMethodAsync').mockImplementation((method) => {
            if (method === 'OnValueChange') {
              [0, 3].map((index) => app.harness.item(index)).forEach((item) => item.remove());
              app.harness.update({});
            }
            return Promise.resolve(undefined as never);
          });
        }
        app.load();
        await frames();
        if (!synchronous) {
          expect([app.fake.reported<ValueChange>('OnValueChange').map(({ value }) => value), app.clicked]).toEqual([['t'], []]);
          await app.answer(0, 3);
        }
        await vi.waitFor(() => {
          expect([app.highlighted(), app.clicked, app.input.value]).toEqual(['two', ['two'], 't']);
        });
      });

      // C# compares the text with those of the items, which the list's own handle reports. In 6 of 150 runs on Server the text came first: C#
      // answered it with every item shown, and the arrow behind it moved over them.
      it.each([['before the input\'s handle', true], ['between the two handles', false]])('port: a text typed %s waits for the list\'s, which reports the items\' texts', async (_when, before) => {
        const app = await typing({ synchronous, late: true });
        if (before) {
          app.type('t');
        }
        app.load({}, false);
        await frames();
        if (!before) {
          app.type('t');
        }
        expect(app.press('ArrowDown', 'Enter')).toEqual([true, true]);
        await frames();
        expect([app.seqs(), app.highlighted(), app.clicked]).toEqual([[], null, []]);

        app.loadList();
        await frames();
        expect(app.fake.reported<ValueChange>('OnValueChange').map(({ value }) => value)).toEqual(['t']);
      });

      it('port: Home and the side arrows move the caret of a text at once', async () => {
        const app = await typing({ synchronous, late: true });
        app.type('t');
        expect([app.press('Home', 'ArrowRight', 'End', 'ArrowLeft'), app.highlighted()]).toEqual([[false, false, false, false], null]);
      });

      it('port: after five seconds without it the keys wait no more', async () => {
        const app = await typing({ synchronous, late: true });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
        try {
          app.press('ArrowDown', 'o');
          expect([app.highlighted(), app.input.value]).toEqual([null, '']);
          await vi.advanceTimersByTimeAsync(20_000);
          expect([app.highlighted(), app.input.value]).toEqual([null, 'o']);
          app.press('ArrowDown');
          expect(app.highlighted()).toBe('one');
        } finally {
          vi.useRealTimers();
        }
      });

      it('port: a text typed into a menu that has closed since is taken back', async () => {
        const app = await typing({ synchronous, late: true });
        app.type('t');
        app.load({ open: false });
        await frames();
        expect([app.fake.reported('OnValueChange'), app.input.value]).toEqual([[], '']);
      });
    });

    // `N D D l D N` in the comparison with WebAssembly: Oslo is highlighted, the letter leaves it first, and the arrow chooses it.
    it('port: on Server an arrow starts from the top of the items of the edit, not from the item highlighted before it', async () => {
      const app = await typing();
      app.press('ArrowDown');
      app.type('o');
      app.press('ArrowDown', 'Enter');
      expect(app.highlighted()).toBe('two');

      await app.answer(2);
      expect([app.highlighted(), app.clicked]).toEqual(['one', ['one']]);
    });

    // `N l D x B D N`: C# names an item that comes back ahead of the render that brings it, and the list looked for it again only at its next
    // update, so the arrow highlighted another item.
    it('port: on Server they find the items the render brought back, which the list has not looked for since', async () => {
      const app = await typing();
      const back = app.harness.item(0);
      back.remove();
      app.harness.updateBeforeItems({});
      app.type('o');
      app.press('ArrowDown', 'Enter');

      app.harness.floating!.prepend(back);
      app.update({ inputAck: app.seqs().at(-1)! });
      await frames();
      expect([app.highlighted(), app.clicked]).toEqual(['one', ['one']]);
    });

    it('port: on Server a letter behind one that waits comes after it, and the keys behind it wait for that letter', async () => {
      const app = await typing();
      app.type('t');
      expect([app.press('Enter', 'h', 'ArrowDown', 'Enter'), app.input.value]).toEqual([[true, true, true, true], 't']);

      await app.answer(0, 3);
      expect([app.input.value, app.seqs().length, app.clicked]).toEqual(['th', 2, []]);

      await app.answer(1);
      expect(app.clicked).toEqual(['three']);
    });

    it.each([
      ['opens the submenu of the item the edit left', 1, ['ArrowRight'], [3, 3]],
      ['moves the caret where the item has none', 2, [], [2, 2]],
    ] as const)('port: on Server an arrow across the list, behind one along it, %s', async (_, submenu, expected, caret) => {
      const app = await typing({ submenu });
      const heard: string[] = [];
      app.harness.item(1).addEventListener('keydown', ({ key }) => heard.push(key));
      app.type('two');
      app.input.setSelectionRange(3, 3);
      const keys = submenu === 1 ? ['ArrowDown', 'ArrowRight'] : ['ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowRight'];
      expect(app.press(...keys)).toEqual(keys.map(() => true));
      expect([heard, app.input.selectionStart]).toEqual([[], 3]);

      await app.answer(0, 2, 3);
      expect([heard, [app.input.selectionStart, app.input.selectionEnd]]).toEqual([expected, caret]);
    });

    // The edit has left no item highlighted, so the arrow can only be the caret's. The page still shows the highlight from before the edit.
    it('port: on Server ArrowLeft and ArrowRight right behind the edit move the caret at once', async () => {
      const app = await typing({ submenu: 0 });
      const heard: string[] = [];
      app.harness.item(0).addEventListener('keydown', ({ key }) => heard.push(key));
      app.press('ArrowDown');
      app.type('one');
      expect([app.highlighted(), app.press('ArrowRight', 'ArrowLeft'), heard]).toEqual(['one', [false, false], []]);
    });

    it('port: on Server they move the caret at once where no item opens a submenu', async () => {
      const app = await typing();
      app.type('one');
      expect(app.press('ArrowDown', 'ArrowRight', 'ArrowLeft')).toEqual([true, false, false]);
    });

    // ADR 04 Amendments 2026-12-26, "the keys behind a Shift+Tab out of a list": Base UI's menu is closed for them, and its trigger has the
    // focus. On Server the input had it until C# had closed the menu: an Enter clicked an item, and an arrow moved the highlight.
    it('port: on Server the keys behind a Shift+Tab wait for the trigger', async () => {
      const app = await typing();
      const trigger = document.createElement('button');
      const heard: string[] = [];
      trigger.addEventListener('keydown', ({ key }) => heard.push(key));
      document.body.append(trigger);
      app.press('ArrowDown');
      expect(app.highlighted()).toBe('one');
      app.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true, composed: true }));
      expect(app.press('ArrowDown', 'Enter')).toEqual([true, true]);
      expect([app.highlighted(), app.clicked, app.fake.reported('OnFocusOut').length]).toEqual(['one', [], 1]);

      trigger.focus();
      app.harness.popup.setOpen(false, 'focus-out');
      await frames();
      expect([heard, app.clicked]).toEqual([['ArrowDown', 'Enter'], []]);
      trigger.remove();
    });

    it('port: on Server they are dropped when the menu closes meanwhile', async () => {
      const app = await typing();
      app.type('t');
      app.press('ArrowDown', 'Enter');
      app.update({ open: false });
      app.update({ inputAck: app.seqs().at(-1)! });
      await frames();
      expect([app.highlighted(), app.clicked]).toEqual(['one', []]);
    });

    it('port: on Server they are dropped once the connection has lost the edit, and the next keys wait for nothing', async () => {
      const app = await typing();
      app.fake.line.set('down');
      app.type('t');
      app.fake.line.set('up');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
      try {
        app.press('ArrowDown', 'Enter');
        await vi.advanceTimersByTimeAsync(20_000);
        expect([app.highlighted(), app.clicked]).toEqual(['one', []]);
        app.press('Enter');
        expect(app.clicked).toEqual(['one']);
      } finally {
        vi.useRealTimers();
      }
    });

    // `KeepMounted`: the input and its handle outlive the close.
    it('port: on Server an Enter in the next opening waits for no edit the connection lost in this one', async () => {
      const app = await typing();
      app.fake.line.set('down');
      app.type('t');
      app.fake.line.set('up');
      app.update({ open: false });
      app.update({});
      app.press('ArrowDown');
      app.press('Enter');
      await frames();
      expect(app.clicked).toEqual(['one']);
    });

    // ADR 04 Amendments 2026-12-25, "a text behind a key that waits for the list".
    it('port: on Server the text behind them is written all the same', async () => {
      const app = await typing();
      app.fake.line.set('down');
      app.type('t');
      app.fake.line.set('up');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
      try {
        app.press('Enter', 'w', 'x', 'Backspace', 'o');
        expect(app.input.value).toBe('t');
        await vi.advanceTimersByTimeAsync(20_000);
        expect([app.input.value, app.clicked]).toEqual(['two', []]);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([['Escape', {}], ['Tab', {}], ['ArrowDown', { shiftKey: true }]])('port: on Server %s %o waits for nothing', { tags: ['coverage'] }, async (key, init) => {
      const app = await typing();
      app.type('t');
      let heard = 0;
      app.input.addEventListener('keydown', () => (heard += 1));
      keyDown(app.input, key, init);
      expect(heard).toBe(1);
    });

    it('port: on WebAssembly they wait for nothing', { tags: ['coverage'] }, async () => {
      const app = await typing({ synchronous: true });
      app.type('t');
      app.press('ArrowDown');
      expect(app.highlighted()).toBe('one');
    });

    // FilterDropdownClear.tsx:46-58 (MNU-EVT-17): Base UI's Clear empties the text and brings the items back in its click, so what follows it
    // meets both. The rule is the Combobox's (ADR 04 Amendments 2026-12-24, "the keys behind a press that changes the value wait for C#").
    describe('behind a press on the filter\'s Clear', () => {
      async function clearing({ synchronous = false } = {}) {
        const app = await typing({ synchronous });
        app.type('t');
        app.update({ value: 't', valueRevision: 0, inputAck: app.seqs().at(-1)! });
        const clear = document.createElement('button');
        clear.type = 'button';
        document.body.append(clear);
        handles.push(attach(clear, JSON.stringify({ part: 'clear', menuKey: app.harness.popup.token }), createFakeTwin().twin));
        return {
          ...app,
          clear,
          texts: (): string[] => app.fake.reported<ValueChange>('OnValueChange').map(({ value }) => value),
          asked: (): number[] => app.fake.reported<{ seq: number }>('OnKeysWait').map(({ seq }) => seq),
          async answered(next: Partial<MenuFilterOptions>): Promise<void> {
            app.update({ ...next, inputAck: app.fake.reported<{ seq: number }>('OnKeysWait').at(-1)?.seq ?? app.seqs().at(-1)! });
            await frames();
          },
        };
      }
      const emptied: Partial<MenuFilterOptions> = { value: '', valueRevision: 1 };

      it.each([
        ['a letter', ['d'], 'd', ['t', 'd']],
        ['a Backspace', ['Backspace'], '', ['t']],
        ['a letter behind Home', ['Home', 'd'], 'd', ['t', 'd']],
        ['a letter behind an arrow', ['ArrowLeft', 'd'], 'd', ['t', 'd']],
      ])('port: on Server %s meets the text it leaves', async (_, keys, text, texts) => {
        const app = await clearing();
        app.clear.click();
        expect([app.press(...keys), app.input.value]).toEqual([keys.map(() => true), 't']);

        await app.answered(emptied);
        expect([app.input.value, app.texts()]).toEqual([text, texts]);
      });

      it('port: on Server the arrows and an Enter meet the items it brings back', async () => {
        const app = await clearing();
        const back = app.harness.item(0);
        back.remove();
        app.harness.update({});
        app.clear.click();
        expect([app.press('ArrowDown', 'Enter'), app.clicked]).toEqual([[true, true], []]);

        app.harness.floating!.prepend(back);
        app.harness.update({});
        await app.answered(emptied);
        expect([app.highlighted(), app.clicked, app.input.value]).toEqual(['one', ['one'], '']);
      });

      // A canceled OnValueChange keeps the query and the highlight (FilterDropdownRoot.tsx:155-178).
      it('port: on Server they go on from the text and the item that are there where the application cancels it', async () => {
        const app = await clearing();
        app.press('ArrowDown', 'ArrowDown');
        expect(app.highlighted()).toBe('two');
        app.clear.click();
        expect([app.press('Enter', 'd'), app.clicked]).toEqual([[true, true], []]);

        await app.answered({ value: 't', valueRevision: 0 });
        expect([app.clicked, app.input.value]).toEqual([['two'], 'td']);
      });

      it.each(['insertFromPaste', 'insertFromDrop', 'insertText'])('port: on Server a text no key typed (%s) waits in its place among them', async (inputType) => {
        const app = await clearing();
        app.clear.click();
        app.press('a');
        const text = new InputEvent('beforeinput', { inputType, data: 'xy', bubbles: true, cancelable: true });
        app.input.dispatchEvent(text);
        app.press('b');
        expect([text.defaultPrevented, app.input.value]).toEqual([true, 't']);

        await app.answered(emptied);
        expect(app.input.value).toBe('axyb');
      });

      // A barcode scanner or a text expander types faster than any person.
      it.each([64, 65, 66, 80])('port: on Server %i letters come out in the order they were typed, a paste among them', async (count) => {
        const app = await clearing();
        app.clear.click();
        const letters = 'abcdefghijklmnopqrstuvwxyz'.repeat(4).slice(0, count);
        expect(app.press(...letters)).toEqual(Array(count).fill(true));
        app.input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: '<>', bubbles: true, cancelable: true }));
        expect([app.press('y', 'z'), app.input.value]).toEqual([[true, true], 't']);

        await app.answered(emptied);
        expect([app.input.value, app.texts().slice(0, 3)]).toEqual([`${letters}<>yz`, ['t', 'a', 'ab']]);
      });

      // As the browser writes a text no key typed: the `beforeinput`, and the edit where nothing prevents it.
      const write = ({ input }: { input: HTMLInputElement }, data: string): void => {
        const init = { inputType: 'insertFromPaste', data, bubbles: true };
        if (input.dispatchEvent(new InputEvent('beforeinput', { ...init, cancelable: true }))) {
          input.setRangeText(data, input.selectionStart!, input.selectionEnd!, 'end');
          input.dispatchEvent(new InputEvent('input', init));
        }
      };
      // A key the page cannot run again, a shortcut for example, ends the wait: the text that waited is written then.
      it.each<[string, KeyboardEventInit]>([
        ['a', { ctrlKey: true }],
        ['v', { ctrlKey: true }],
        ['Process', { keyCode: 229 }],
        ['ArrowLeft', { shiftKey: true }],
        ['F2', {}],
      ])('port: on Server a text no key typed goes on waiting for it behind %s %o', async (key, init) => {
        const app = await clearing();
        app.clear.click();
        write(app, 'xy');
        keyDown(app.input, key, init);
        await frames();
        write(app, 'z');
        expect(app.input.value).toBe('t');

        await app.answered(emptied);
        await vi.waitFor(() => expect([app.input.value, app.texts()]).toEqual(['xyz', ['t', 'xy', 'xyz']]));
      });

      // Korean composes each syllable for itself, and the key that begins the next one ends the wait.
      it.each(['during', 'after'] as const)('port: on Server a syllable joins the one before it where C#\'s answer comes %s it', async (when) => {
        const app = await clearing();
        const compose = (type: string, data = ''): void => void app.input.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
        const show = (text: string): void => {
          app.input.value = text;
          app.input.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', isComposing: true, bubbles: true }));
        };
        app.clear.click();
        compose('compositionstart');
        show('t한');
        compose('compositionend', '한');
        compose('compositionstart');
        show('t그');
        keyDown(app.input, 'Process', { keyCode: 229, isComposing: true });
        if (when === 'during') {
          await app.answered(emptied);
        }
        await frames();
        // The composition goes on in the text it began in.
        expect(app.input.value).toBe('t그');
        show('t글');
        compose('compositionend', '글');
        if (when === 'after') {
          await app.answered(emptied);
        }

        await vi.waitFor(() => expect([app.input.value, app.texts()]).toEqual(['한글', ['t', '한', '한글']]));
      });

      it.each(['Backspace', 'Delete', 'Home', 'ArrowLeft'])('port: on Server a %s that waits first stays out of the syllable begun behind it', async (key) => {
        const app = await clearing();
        const compose = (type: string, data = ''): void => void app.input.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
        const show = (text: string): void => {
          app.input.value = text;
          app.input.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', isComposing: true, bubbles: true }));
        };
        app.clear.click();
        expect(app.press(key)).toEqual([true]);
        await frames();
        keyDown(app.input, 'Process', { keyCode: 229 });
        compose('compositionstart');
        show('t그');
        await app.answered(emptied);
        keyDown(app.input, 'Process', { keyCode: 229, isComposing: true });
        await frames();
        expect([app.input.value, app.input.selectionStart]).toEqual(['t그', 2]);
        show('t글');
        compose('compositionend', '글');

        await vi.waitFor(() => expect([app.input.value, app.texts()]).toEqual(['글', ['t', '글']]));
      });

      // What waited runs in the frame behind the answer.
      it('port: on Server a text no key typed comes behind what still waits right after the answer', async () => {
        const app = await clearing();
        app.clear.click();
        app.press('a');
        const answered = app.answered(emptied);
        write(app, 'xy');
        await answered;
        await vi.waitFor(() => expect([app.input.value, app.texts()]).toEqual(['axy', ['t', 'a', 'axy']]));
      });

      it('port: on Server a text no key typed comes behind an Enter that waits for the items of a letter', async () => {
        const app = await clearing();
        app.type('o');
        app.press('ArrowDown', 'Enter');
        write(app, 'xy');
        expect(app.input.value).toBe('to');

        app.update({ value: 'to', inputAck: app.seqs().at(-1)! });
        await vi.waitFor(() => expect([app.clicked, app.texts()]).toEqual([['one'], ['t', 'to', 'toxy']]));
      });

      // A press waits behind the keys (`held-press`). A click without one, as a script or assistive technology makes it, does not.
      it.each([
        ['a letter', ['b'], []],
        ['a pasted text', [], ['xy']],
        ['an arrow and an Enter', ['ArrowDown', 'Enter'], []],
      ])('port: on Server a second click on it, without a press, takes %s along that waited', async (_, keys, pasted) => {
        const app = await clearing();
        app.clear.click();
        app.press(...keys);
        pasted.forEach((text) => write(app, text));
        app.clear.click();
        await app.answered(emptied);
        await frames();
        expect([app.input.value, app.texts(), app.clicked]).toEqual(['', ['t'], []]);

        expect(app.press('d')).toEqual([false]);
      });

      // A pasted text is the person's clipboard: no keyboard event carries it, and no one hears of a key that nobody pressed.
      describe('the keyboard events of a text no key typed', () => {
        const listen = (): string[] => {
          const heard: string[] = [];
          const hear = (event: Event): void => {
            const { type, key, code, isTrusted } = event as KeyboardEvent;
            heard.push(`${type} ${key} ${code} ${isTrusted}`);
          };
          for (const target of [window, document]) {
            for (const type of ['keydown', 'keypress', 'keyup']) {
              target.addEventListener(type, hear, true);
              stops.push(() => target.removeEventListener(type, hear, true));
            }
          }
          return heard;
        };
        const stops: (() => void)[] = [];
        afterEach(() => stops.splice(0).forEach((stop) => stop()));
        const paste = (inputType: string): void => {
          document.activeElement!.dispatchEvent(new InputEvent('beforeinput', { inputType, data: 'secret', bubbles: true, cancelable: true }));
        };

        it.each(['insertFromPaste', 'insertText'])('port: on Server the application hears of none where it waits (%s)', async (inputType) => {
          const app = await clearing();
          app.clear.click();
          const heard = listen();
          paste(inputType);
          await app.answered(emptied);

          expect([app.input.value, heard]).toEqual(['secret', []]);
        });

        it.each([['a Shift+Tab', 'Tab', true], ['an Escape', 'Escape', false]])('port: on Server nor does the control that has the focus where %s before it closes the menu', async (_, key, shiftKey) => {
          const app = await clearing();
          const trigger = document.createElement('button');
          document.body.append(trigger);
          app.clear.click();
          app.fake.line.set('slow');
          keyDown(app.input, key, { shiftKey });
          const heard = listen();
          paste('insertFromPaste');
          trigger.focus();
          app.update({ ...emptied, inputAck: app.asked().at(-1)!, open: false });
          app.harness.popup.setOpen(false, key === 'Tab' ? 'focus-out' : 'escape-key');
          app.fake.line.set('up');
          await frames();
          await frames();

          expect([app.input.value, heard]).toEqual(['', []]);
        });
      });

      it.each([['after it', false], ['during it', true]])('port: on Server a text an input method composes joins the text it leaves (C#\'s answer comes %s)', async (_, during) => {
        const app = await clearing();
        app.clear.click();
        app.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        app.input.value = 'tに';
        app.input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
        if (during) {
          await app.answered(emptied);
          expect(app.input.value).toBe('tに');
        }
        app.input.value = 't日本';
        app.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
        if (!during) {
          expect(app.input.value).toBe('t');
          await app.answered(emptied);
        }
        expect([app.input.value, app.texts()]).toEqual(['日本', ['t', '日本']]);
      });

      it('port: on Server C# is asked behind the click itself', async () => {
        const app = await clearing();
        let before = -1;
        document.addEventListener('click', () => (before = app.asked().length), { once: true });
        app.clear.click();
        expect([before, app.asked().length]).toEqual([0, 1]);
      });

      it('port: on Server the text behind it is written where the connection lost it, and the next keys wait for nothing', async () => {
        const app = await clearing();
        app.press('ArrowDown');
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
        try {
          app.fake.line.set('down');
          app.clear.click();
          app.fake.line.set('up');
          app.press('Enter', 'w');
          expect([app.input.value, app.clicked]).toEqual(['t', []]);
          await vi.advanceTimersByTimeAsync(20_000);
          expect([app.input.value, app.clicked]).toEqual(['tw', []]);
          expect(app.press('o')).toEqual([false]);
        } finally {
          vi.useRealTimers();
        }
      });

      describe('where the connection drops', () => {
        beforeEach(() => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'], shouldAdvanceTime: true });
        });
        afterEach(() => {
          vi.useRealTimers();
        });
        const settle = async (): Promise<void> => {
          await vi.advanceTimersByTimeAsync(30_000);
        };

        // C# has run the click and its text has come; the question, or the number that answers it, has not.
        it.each([
          ['the question', 'nothing', 'down', [], ''],
          ['the question', 'a letter', 'down', ['w'], 'w'],
          ['the answer', 'nothing', 'up', [], ''],
          ['the answer', 'a letter', 'up', ['w'], 'w'],
        ] as const)('port: on Server the text C# emptied is empty on the page where %s was lost, with %s typed behind the press', async (_, __, line, keys, text) => {
          const app = await clearing();
          app.fake.line.set(line);
          app.clear.click();
          app.press(...keys);
          app.update(emptied);
          app.fake.line.set('up');
          await settle();

          expect([app.input.value, app.texts()]).toEqual([text, ['t', ...keys]]);
        });

        async function letterLost(clear: 'lost' | 'answered') {
          const app = await clearing();
          app.fake.line.set('down');
          app.type('e');
          app.fake.line.set(clear === 'lost' ? 'down' : 'up');
          app.clear.click();
          app.fake.line.set('up');
          expect(app.texts()).toEqual(['t', 'te']);
          return app;
        }

        it('port: on Server a letter lost ahead of a lost press on it is sent again, once', async () => {
          const app = await letterLost('lost');
          await settle();
          app.update({ value: 'te', valueRevision: 0, inputAck: app.seqs().at(-1)! });
          await settle();

          expect([app.input.value, app.texts()]).toEqual(['te', ['t', 'te', 'te']]);
          // C# makes the edit once, by the number it had.
          expect(app.fake.reported<{ again?: number }>('OnValueChange').map(({ again }) => again)).toEqual([undefined, undefined, app.seqs()[1]]);
        });

        it('port: on Server a letter lost ahead of a press the application cancels is sent again, and the keys behind the press wait for its items', async () => {
          const app = await letterLost('answered');
          app.press('ArrowDown', 'Enter');
          await app.answered({ value: 't', valueRevision: 0 });
          expect([app.input.value, app.texts(), app.clicked]).toEqual(['te', ['t', 'te', 'te'], []]);

          app.update({ value: 'te', valueRevision: 0, inputAck: app.seqs().at(-1)! });
          await vi.advanceTimersByTimeAsync(200);
          expect([app.texts().length, app.clicked]).toEqual([3, ['one']]);
        });

        // Sent again, it would bring back the text the person cleared.
        it.each(['lost', 'answered'] as const)('port: on Server a letter lost ahead of a press that has emptied the text is never sent again (the answer to the press %s)', async (answer) => {
          const app = await letterLost(answer);
          app.update({ ...emptied, ...(answer === 'answered' ? { inputAck: app.asked().at(-1)! } : {}) });
          await settle();

          expect([app.input.value, app.texts()]).toEqual(['', ['t', 'te']]);
        });

        // The button is still there, as the render that takes it away has not come: C# holds an empty text, which the press leaves as it is.
        it('port: on Server a letter lost behind the edit that emptied the text goes with a press on it', async () => {
          const app = await clearing();
          app.input.value = '';
          app.input.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }));
          app.fake.line.set('down');
          app.type('e');
          app.fake.line.set('up');
          app.clear.click();
          app.press('w');
          await app.answered({ value: '', valueRevision: 0 });
          await settle();

          expect([app.input.value, app.texts()]).toEqual(['w', ['t', '', 'e', 'w']]);
        });

        it('port: on Server a letter C# has is not sent again behind a press the application cancels', async () => {
          const app = await clearing();
          app.type('e');
          app.clear.click();
          await app.answered({ value: 'te', valueRevision: 0 });
          await settle();

          expect([app.input.value, app.texts()]).toEqual(['te', ['t', 'te']]);
        });
      });

      it.each([['Escape', {}], ['Tab', {}], ['ArrowDown', { shiftKey: true }]])('port: on Server %s %o waits for nothing behind it', { tags: ['coverage'] }, async (key, init) => {
        const app = await clearing();
        app.clear.click();
        let heard = 0;
        app.input.addEventListener('keydown', () => (heard += 1));
        keyDown(app.input, key, init);
        expect(heard).toBe(1);
      });

      it('port: on WebAssembly nothing waits behind it', { tags: ['coverage'] }, async () => {
        const app = await clearing({ synchronous: true });
        app.clear.click();
        app.press('ArrowDown');
        expect([app.highlighted(), app.asked()]).toEqual(['one', []]);
      });
    });
  });
});

// MNU-ARIA-15 (MenuStore.ts:107-111, useMenuItemCommonProps.ts:63-68, 82; design point 5 (c)): on WebKit only, while the
// input has focus, the item its aria-activedescendant names carries aria-selected="true", written by the Input handle.
// ADR 04 Amendments 2026-12-25, "the keys behind the one that opens a filterable submenu": the submenu's input takes the focus, in Base UI in
// the commit that opens it, so the keys are its. On Server they met the parent menu for a round trip.
describe('the keys behind the one that opens a filterable submenu', () => {
  const frames = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60));

  afterEach(() => {
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
    document.body.replaceChildren();
  });

  // The submenu's trigger and its session; the page shows the open before its session hears of it.
  function submenu(from: 'trigger' | 'filter') {
    const harness = createListHarness({ reference: 'input', list: { virtual: true } });
    const input = harness.reference as HTMLInputElement;
    const token = harness.popup.token;
    const parentFilter = document.createElement('input');
    const trigger = document.createElement('div');
    trigger.tabIndex = -1;
    document.body.append(parentFilter, trigger);
    const fake = createFakeTwin();
    const handle = attach(trigger, JSON.stringify({ part: 'submenu-trigger', menuKey: token, open: false, orientation: 'vertical', parentOrientation: 'vertical' }), fake.twin);
    const focused = from === 'trigger' ? trigger : parentFilter;
    focused.focus();
    const heard: string[] = [];
    focused.addEventListener('keydown', (event) => heard.push(event.key));
    const press = (target: Element, key: string): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, composed: true }));
    };
    fake.line.set('slow');
    press(trigger, 'ArrowRight');
    heard.length = 0;
    press(focused, 'o');
    press(focused, 'k');
    let toCome = true;
    return {
      heard,
      input,
      fake,
      show: () => trigger.setAttribute('data-popup-open', ''),
      open(): void {
        harness.setOpen(true);
        harness.floating!.setAttribute('data-open', '');
        noteInitialFocus(getSession(token)!, () => toCome, true);
      },
      focus(): void {
        input.focus();
        toCome = false;
      },
      end(): void {
        handle.dispose();
        harness.dispose();
      },
    };
  }

  it.each(['trigger', 'filter'] as const)('port: the keys behind the one that opens a filterable submenu wait for its input (focus on the %s)', async (from) => {
    const app = submenu(from);
    await frames();
    app.show();
    app.fake.line.set('up');
    await frames();
    app.open();
    await frames();
    expect([app.heard, app.input.value]).toEqual([[], '']);

    app.focus();
    await frames();
    expect([app.heard, app.input.value]).toEqual([[], 'ok']);
    app.end();
  });

  it('port: the keys behind an open the application declines go on in the parent', async () => {
    const app = submenu('trigger');
    await frames();
    expect(app.heard).toEqual([]);

    app.fake.line.set('up');
    await frames();
    expect([app.heard, app.input.value]).toEqual([['o', 'k'], '']);
    app.end();
  });
});

// MNU-KEY-29 (MenuFilterSubmenuRoot.tsx:209-237): the close key asks the application, and a canceled close leaves the submenu open. The port
// has left it by then, so the key that opens it goes back in.
describe('the key back into a filterable submenu behind the one that closes it', () => {
  const frames = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60));
  const handles: TwinHandle[] = [];

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    resetInteractionsForTest();
    resetFocusManagerState();
    resetFrameScheduler();
    document.body.replaceChildren();
  });

  // A submenu in its open plain parent, with the focus in the submenu's input, or on the trigger of a closed one.
  function inside(synchronous = false, { open = true, rtl }: { open?: boolean; rtl?: boolean } = {}) {
    const parent = createPopupHarness({ open: true });
    const own = createPopupHarness({ open });
    const parentPopup = document.createElement('div');
    const trigger = document.createElement('div');
    trigger.tabIndex = -1;
    parentPopup.append(trigger);
    const popup = document.createElement('div');
    const input = document.createElement('input');
    popup.append(input);
    document.body.append(parentPopup, popup);
    for (const element of open ? [parentPopup, popup] : [parentPopup]) {
      element.setAttribute('data-open', '');
    }
    handles.push(parent.attachSession(), parent.attachFloating(parentPopup), own.attachSession({ session: { parentToken: parent.token } }), own.attachFloating(popup));
    const fake = createFakeTwin({ synchronous });
    const common = { menuKey: own.token, parentKey: parent.token, orientation: 'vertical', parentOrientation: 'vertical', open, rtl };
    const attachTrigger = (element: HTMLElement): TwinHandle => {
      const handle = attach(element, JSON.stringify({ part: 'submenu-trigger', ...common }), fake.twin);
      handles.push(handle);
      return handle;
    };
    const triggerHandle = attachTrigger(trigger);
    handles.push(attach(input, JSON.stringify({ part: 'input', ...common }), createFakeTwin({ synchronous }).twin));
    handles.push(attach(popup, JSON.stringify({ part: 'popup', submenu: true, ...common }), fake.twin));
    (open ? input : trigger).focus();
    return {
      own,
      input,
      trigger,
      triggerHandle,
      attachTrigger,
      closed: () => triggerHandle.update(JSON.stringify({ part: 'submenu-trigger', ...common, open: false })),
      fake,
      press: (...keys: string[]): void => keys.forEach((key) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, composed: true }))),
      reports: (): boolean[] => fake.reported<{ open: boolean }>('OnSubmenuKey').map(({ open }) => open),
      focused: (): string => (document.activeElement === input ? 'submenu' : document.activeElement === trigger ? 'trigger' : 'elsewhere'),
    };
  }

  it.each([['Server', false], ['WebAssembly', true]] as const)('port: it enters the submenu again where the application canceled the close, on %s', async (_, synchronous) => {
    const app = inside(synchronous);
    app.press('ArrowLeft');
    await frames();
    expect(app.focused()).toBe('trigger');

    app.press('ArrowRight');
    await frames();
    expect([app.focused(), app.reports()]).toEqual(['submenu', [false]]);
  });

  // MNU-I18N-01: Base UI's submenu reads its own direction (MenuFilterSubmenuRoot.tsx:157, 249); a plain parent has no filter to read it from.
  describe.each([['Server', false], ['WebAssembly', true]] as const)('right to left in a plain menu, on %s', (_, synchronous) => {
    it.each([
      ['ArrowLeft', [true]],
      ['ArrowRight', []],
    ])('port: %s on the trigger of a closed one asks for %j', (key, asked) => {
      const app = inside(synchronous, { open: false, rtl: true });
      app.press(key);
      expect(app.reports()).toEqual(asked);
    });

    // A hover opens the submenu and leaves the focus on the trigger.
    it('port: ArrowLeft on the trigger of an open one goes into it, and ArrowRight closes it', async () => {
      const app = inside(synchronous, { rtl: true });
      app.input.blur();
      app.trigger.focus();
      app.press('ArrowLeft');
      expect([app.focused(), app.reports()]).toEqual(['submenu', []]);

      app.input.blur();
      app.trigger.focus();
      app.press('ArrowRight');
      await frames();
      expect([app.focused(), app.reports()]).toEqual(['trigger', [false]]);
    });
  });

  it('port: on Server it waits for the answer to the close, with the keys behind it', async () => {
    const app = inside();
    app.fake.line.set('slow');
    app.press('ArrowLeft', 'ArrowRight', 'o');
    await frames();
    expect([app.focused(), app.reports(), app.input.value]).toEqual(['trigger', [false], '']);

    app.fake.line.set('up');
    await frames();
    expect([app.focused(), app.reports(), app.input.value]).toEqual(['submenu', [false], 'o']);
  });

  it('port: on Server it opens a submenu that has closed, and enters one that opened again before the trigger heard of either', async () => {
    const app = inside();
    app.fake.line.set('slow');
    app.press('ArrowLeft', 'ArrowRight');
    app.own.setOpen(false, 'list-navigation');
    app.fake.line.set('up');
    await frames();
    expect([app.focused(), app.reports()]).toEqual(['trigger', [false, true]]);

    // C# sends the trigger no options that are the ones it has. The popup's initial focus is not this test's.
    app.own.setOpen(true, 'list-navigation');
    noteInitialFocus(getSession(app.own.token)!, () => false, true);
    app.press('ArrowRight');
    await frames();
    expect([app.focused(), app.reports()]).toEqual(['submenu', [false, true]]);
  });

  // There C# closes the submenu inside the key.
  it('port: on WebAssembly it opens the submenu again in the same task', () => {
    const app = inside(true);
    const { invokeMethodAsync } = app.fake.twin;
    app.fake.twin.invokeMethodAsync = <T>(method: string, ...args: unknown[]): Promise<T> => {
      if (method === 'OnSubmenuKey' && !(JSON.parse(args[0] as string) as { open: boolean }).open) {
        app.own.setOpen(false, 'list-navigation');
        app.closed();
      }
      return invokeMethodAsync.call(app.fake.twin, method, ...args) as Promise<T>;
    };
    app.press('ArrowLeft', 'ArrowRight');
    expect(app.reports()).toEqual([false, true]);
  });

  it('port: on Server a trigger given another element waits for no close that went with the one before', async () => {
    const app = inside();
    app.fake.line.set('down');
    app.press('ArrowLeft');
    app.triggerHandle.dispose();
    const next = document.createElement('div');
    next.tabIndex = -1;
    app.trigger.replaceWith(next);
    app.attachTrigger(next);
    next.focus();
    app.press('ArrowRight');
    await frames();
    expect([app.focused(), app.reports()]).toEqual(['submenu', [false]]);
  });

  it('port: on Server it enters the submenu where the connection lost the close', async () => {
    const app = inside();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
    try {
      app.fake.line.set('down');
      app.press('ArrowLeft');
      app.fake.line.set('up');
      await vi.advanceTimersByTimeAsync(20_000);
      app.press('ArrowRight');
      expect([app.focused(), app.reports()]).toEqual(['submenu', [false]]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// useMenuFilterPopup.ts:127-141: the popup hears the focus that bubbles to it, from the popups nested in it alone.
describe('the Popup handle and the focus outside it', () => {
  const handles: TwinHandle[] = [];

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    resetInteractionsForTest();
    document.body.replaceChildren();
  });

  // A popup with a control in it; a menu's names its tree.
  function popupIn(around: PopupHarness | null, attributes: Record<string, string>) {
    const harness = createPopupHarness();
    handles.push(harness.attachSession({ session: { parentToken: around?.token ?? null } }));
    const popup = document.createElement('div');
    const control = document.createElement('input');
    for (const [name, value] of Object.entries(attributes)) {
      popup.setAttribute(name, value);
    }
    popup.append(control);
    document.body.append(popup);
    handles.push(harness.attachFloating(popup));
    return { harness, popup, control };
  }

  const MENU = { role: 'presentation', 'data-rootownerid': 'root' };

  function moveOver(where: 'parent' | 'elsewhere' | 'submenu' | 'dialog' | 'select'): 'popup' | 'other' {
    const parent = popupIn(null, MENU);
    const own = popupIn(parent.harness, MENU);
    const submenu = popupIn(own.harness, MENU);
    const others = { parent, submenu, elsewhere: popupIn(null, { role: 'dialog' }), dialog: popupIn(submenu.harness, { role: 'dialog' }), select: popupIn(own.harness, { role: 'listbox' }) };
    const menuKey = own.harness.token;
    handles.push(attach(own.popup, JSON.stringify({ part: 'popup', menuKey, open: true }), createFakeTwin().twin));
    handles.push(attach(own.control, JSON.stringify({ part: 'input', menuKey, open: true }), createFakeTwin().twin));
    others[where].control.focus();

    own.popup.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    return document.activeElement === own.control ? 'popup' : 'other';
  }

  it.each([
    ['takes the focus from its parent menu', 'parent', 'popup'],
    ['takes the focus from a dialog elsewhere on the page', 'elsewhere', 'popup'],
    ['leaves the focus in a select nested in it', 'select', 'other'],
  ] as const)('port: a mouse moving over the popup %s', (_, where, focus) => {
    expect(moveOver(where)).toBe(focus);
  });

  it.each([
    ['a menu nested in it', 'submenu'],
    ['a dialog nested in that menu', 'dialog'],
  ] as const)('port: a mouse moving over the popup leaves the focus in %s', { tags: ['coverage'] }, (_, where) => {
    expect(moveOver(where)).toBe('other');
  });
});

describe('the Input handle and aria-selected', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.doUnmock('./platform');
    vi.resetModules();
  });

  function renderItems(): { input: HTMLInputElement; first: HTMLElement; second: HTMLElement } {
    const input = document.createElement('input');
    const first = document.createElement('div');
    first.id = 'item-1';
    const second = document.createElement('div');
    second.id = 'item-2';
    document.body.append(input, first, second);
    return { input, first, second };
  }

  async function attachUnder(webkit: boolean): Promise<typeof import('./menu-filter')> {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit } } };
    });
    return import('./menu-filter');
  }

  it('port: marks the highlighted item aria-selected on WebKit while the input has focus', async () => {
    const module = await attachUnder(true);
    const { input, first, second } = renderItems();
    const handle = module.attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), createFakeTwin().twin);
    input.focus();

    input.setAttribute('aria-activedescendant', 'item-1');
    await Promise.resolve();
    expect(first.getAttribute('aria-selected')).toBe('true');

    input.setAttribute('aria-activedescendant', 'item-2');
    await Promise.resolve();
    expect(first.hasAttribute('aria-selected')).toBe(false);
    expect(second.getAttribute('aria-selected')).toBe('true');

    input.blur();
    expect(second.hasAttribute('aria-selected')).toBe(false);
    handle.dispose();
  });

  // MNU-A11Y-02 (MenuInput.tsx:32-55): the mount-time check of the active element. On WebAssembly the focus manager's
  // initial focus and composite's aria-activedescendant can both land before the Input's handle attaches.
  it('port: marks the highlighted item when the input was focused and named it before its handle attached', async () => {
    const module = await attachUnder(true);
    const { input, first } = renderItems();
    input.focus();
    input.setAttribute('aria-activedescendant', 'item-1');

    const handle = module.attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), createFakeTwin().twin);

    expect(first.getAttribute('aria-selected')).toBe('true');
    handle.dispose();
    expect(first.hasAttribute('aria-selected')).toBe(false);
  });

  it('does not set aria-selected on highlighted items outside WebKit', async () => {
    const module = await attachUnder(false);
    const { input, first } = renderItems();
    const handle = module.attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), createFakeTwin().twin);
    input.focus();

    input.setAttribute('aria-activedescendant', 'item-1');
    await Promise.resolve();

    expect(first.hasAttribute('aria-selected')).toBe(false);
    handle.dispose();
  });
});

// MNU-PTR-19 (MenuFilterPopup.tsx): a screen reader's press on the trigger opens the menu with its input focused. The
// popup's handle sees the press; under a slow WebAssembly start the input's handle can attach a frame later.
describe('a screen reader press on the trigger', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.doUnmock('./platform');
    vi.resetModules();
  });

  async function attachOutsideJsdom(): Promise<typeof import('./menu-filter')> {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, env: { ...actual.platform.env, jsdom: false } } };
    });
    return import('./menu-filter');
  }

  function virtualPress(target: HTMLElement): void {
    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, detail: 0 });
    for (const [name, value] of Object.entries({ pointerType: 'touch', width: 0.333, height: 0.333, pressure: 0, isPrimary: true })) {
      Object.defineProperty(event, name, { value });
    }
    target.dispatchEvent(event);
  }

  const frames = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

  it('port: focuses the input when its handle and the popup handle attach together', async () => {
    const module = await attachOutsideJsdom();
    const trigger = document.createElement('button');
    const popup = document.createElement('div');
    const input = document.createElement('input');
    popup.append(input);
    document.body.append(trigger, popup);
    const handles = [module.attach(trigger, JSON.stringify({ part: 'trigger', menuKey: 'menu-1', open: false }), createFakeTwin().twin)];
    virtualPress(trigger);

    handles.push(module.attach(popup, JSON.stringify({ part: 'popup', menuKey: 'menu-1', open: true }), createFakeTwin().twin));
    handles.push(module.attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), createFakeTwin().twin));
    await frames();

    expect(document.activeElement).toBe(input);
    handles.forEach((handle) => handle.dispose());
  });

  it('port: focuses an input whose handle attaches after the popup handle saw the press', async () => {
    const module = await attachOutsideJsdom();
    const trigger = document.createElement('button');
    const popup = document.createElement('div');
    const input = document.createElement('input');
    popup.append(input);
    document.body.append(trigger, popup);
    const handles = [module.attach(trigger, JSON.stringify({ part: 'trigger', menuKey: 'menu-1', open: false }), createFakeTwin().twin)];
    virtualPress(trigger);

    handles.push(module.attach(popup, JSON.stringify({ part: 'popup', menuKey: 'menu-1', open: true }), createFakeTwin().twin));
    await frames();
    handles.push(module.attach(input, JSON.stringify({ part: 'input', menuKey: 'menu-1', open: true }), createFakeTwin().twin));
    await frames();

    expect(document.activeElement).toBe(input);
    handles.forEach((handle) => handle.dispose());
  });
});
