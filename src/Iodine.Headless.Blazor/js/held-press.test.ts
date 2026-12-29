// L3 for `held-press` through a Select's trigger, whose list holds the key that chooses: what waits is any press of the page. The presses on a
// Select's, a Menu's and a Combobox's own parts are in the files of those modules.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attach as attachButton } from './button';
import { HELD_PRESS_BOUND_MS } from './held-press';
import { attach, TRIGGER_PART } from './select';
import { createFakeTwin, type FakeConnection, type FakeLine } from './test-support/fake-twin';
import type { TwinHandle } from './twin';

/** Whether the list of the page's Select holds a key that chooses. */
const heldChoice = vi.hoisted(() => ({ value: false }));
vi.mock('./composite', async (importOriginal) => ({ ...(await importOriginal<typeof import('./composite')>()), listHoldsChoice: () => heldChoice.value }));

const handles: TwinHandle[] = [];
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => queueMicrotask(resolve)));

async function frames(count = 3): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await frame();
  }
}

afterEach(async () => {
  vi.useRealTimers();
  heldChoice.value = false;
  await frames();
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  await frames(2);
  Reflect.deleteProperty(document, 'elementFromPoint');
  document.body.replaceChildren();
});

const POINTS = { button: 20, other: 200 };
const POINTER = { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, clientY: 10 };

/** Shows elements on the page, each at its `left`, 50 wide; what lies at a point is the last one there. */
const lefts = new Map<Element, number>();
function show<T extends HTMLElement>(element: T, left: number): T {
  document.body.append(element);
  lefts.set(element, left);
  element.getBoundingClientRect = () => new DOMRect(lefts.get(element)!, 0, 50, 20);
  return element;
}

function setUp(): { trigger: HTMLButtonElement; button: HTMLButtonElement; text: HTMLElement; heard: string[]; line: FakeLine } {
  lefts.clear();
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number) => [...lefts].filter(([element, left]) => element.isConnected && x >= left && x <= left + 50).at(-1)?.[0] ?? null,
  });
  const trigger = show(document.createElement('button'), 100);
  trigger.setAttribute('aria-haspopup', 'listbox');
  const { twin, line } = createFakeTwin();
  handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), twin, []));
  const button = show(document.createElement('button'), 10);
  const text = show(document.createElement('p'), 180);
  const heard: string[] = [];
  for (const [name, element] of Object.entries({ trigger, button, text, page: document.body })) {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
      element.addEventListener(type, (event) => event.target === element && heard.push(`${name} ${type}`));
    }
  }
  return { trigger, button, text, heard, line };
}

const down = (target: Element, init: PointerEventInit = {}): void => {
  target.dispatchEvent(new PointerEvent('pointerdown', { ...POINTER, clientX: POINTS.button, buttons: 1, ...init }));
  target.dispatchEvent(new MouseEvent('mousedown', { ...POINTER, clientX: POINTS.button, buttons: 1, detail: 1, ...init }));
};
/** The release, and the click the browser makes of the press: on `click`, or none. */
const up = (target: Element, click: Element | null, init: PointerEventInit = {}): void => {
  target.dispatchEvent(new PointerEvent('pointerup', { ...POINTER, clientX: POINTS.button, ...init }));
  target.dispatchEvent(new MouseEvent('mouseup', { ...POINTER, clientX: POINTS.button, detail: 1, ...init }));
  click?.dispatchEvent(new MouseEvent('click', { ...POINTER, clientX: POINTS.button, detail: 1, ...init }));
};
const events = (name: string, types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']): string[] => types.map((type) => `${name} ${type}`);

// ADR 04 Amendments 2026-12-29, "a held press the person takes back": it was made again where it began, with a click, wherever the pointer went up.
describe('held-press: a press that waits, and its release', () => {
  it('port: on Server a held press the person takes back by sliding off a button does not press it', async () => {
    const { button, text, heard } = setUp();
    heldChoice.value = true;
    down(button);
    up(text, document.body, { clientX: POINTS.other });
    expect(heard).toEqual([]);

    heldChoice.value = false;
    await frames();

    expect(heard).toEqual([...events('button', ['pointerdown', 'mousedown']), ...events('text', ['pointerup', 'mouseup']), 'page click']);
    expect(document.activeElement).toBe(button);
  });

  it('port: on Server a held press taken back on the trigger of a popup opens nothing, as the release closes it again', async () => {
    const { trigger, text, heard } = setUp();
    heldChoice.value = true;
    down(trigger, { clientX: 120 });
    up(text, document.body, { clientX: POINTS.other });
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(['trigger pointerdown', ...events('text', ['pointerup', 'mouseup']), 'page click']);
    expect(document.activeElement).toBe(trigger);
  });

  it('port: on Server a held press of which the browser made no click makes none (Ctrl and a click on a Mac)', async () => {
    const { button, heard } = setUp();
    heldChoice.value = true;
    down(button, { ctrlKey: true });
    up(button, null, { ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(events('button', ['pointerdown', 'mousedown', 'pointerup', 'mouseup']));
  });

  // The choice's render can come while the button is down: the browser then finds another element at the release, and makes its click on what
  // is around both, or none.
  it.each([
    ['no click', null],
    ['a click on what is around both', document.body],
  ])('port: on Server a held press whose control a render moved away before the release presses that control: the browser made %s', async (_, click) => {
    const { button, text, heard } = setUp();
    heldChoice.value = true;
    down(button);
    lefts.set(button, 300);
    lefts.set(text, 10);
    up(text, click, { clientX: POINTS.button + 2 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(events('button'));
  });

  it('port: on Server a held press released at another place of the same control presses it', async () => {
    const { button, heard } = setUp();
    heldChoice.value = true;
    down(button);
    up(button, button, { clientX: 55 });
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(events('button'));
  });

  // A panel of Tabs, a dialog and a scroll area's viewport have a `tabindex`: both rows lay in the same control.
  it.each([
    ['a panel with a tabindex', { tabIndex: 0 }],
    ['one without', {}],
  ])('port: on Server a held press the person slides off to another row of %s presses neither row', async (_, props) => {
    const { button } = setUp();
    const panel = show(Object.assign(document.createElement('div'), props), 300);
    const rows = [show(document.createElement('div'), 300), show(document.createElement('div'), 400)] as const;
    panel.append(...rows);
    lefts.delete(panel);
    const pressed: string[] = [];
    rows.forEach((row, index) => row.addEventListener('click', () => pressed.push(`row ${index}`)));
    panel.addEventListener('click', ({ target }) => target === panel && pressed.push('panel'));
    heldChoice.value = true;
    down(button);
    up(button, button);
    down(rows[0], { clientX: 320 });
    // The browser clicks what is around both.
    up(rows[1], panel, { clientX: 420 });

    heldChoice.value = false;
    await frames(6);

    expect(pressed).toEqual(['panel']);
  });

  // On a touch screen the browser recognises the tap of a pen first, as a finger's, and clicks some milliseconds after the release.
  it.each([
    ['in the task of its release', 0, 100],
    ['a moment later, before the answer', 40, 100],
    ['a moment later, after the answer', 40, 10],
  ])('port: on Server a held tap of a pen is one press, whose click the browser makes %s', async (_, clickAfter, answerAfter) => {
    const { button, heard } = setUp();
    const pen = { ...POINTER, clientX: POINTS.button, pointerType: 'pen', pointerId: 7 };
    const click = (): boolean => button.dispatchEvent(new PointerEvent('click', { ...pen, detail: 1 }));
    heldChoice.value = true;
    // The `pointerdown` is prevented: no mouse events follow.
    button.dispatchEvent(new PointerEvent('pointerdown', { ...pen, buttons: 1 }));
    button.dispatchEvent(new PointerEvent('pointerup', pen));
    if (clickAfter === 0) {
      click();
    } else {
      setTimeout(click, clickAfter);
    }
    setTimeout(() => (heldChoice.value = false), answerAfter);
    await new Promise((resolve) => setTimeout(resolve, Math.min(clickAfter + 5, answerAfter - 5)));
    expect(heard).toEqual([]);

    await vi.waitFor(() => expect(heard).toEqual(events('button')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).toEqual(events('button'));
  });

  it.each([
    ['none', Infinity, []],
    ['one later than the press waits for it', 800, ['button click']],
  ])('port: on Server a held tap of a pen of which the browser makes no click soon makes none itself: %s', async (_, clickAfter, late) => {
    const { button, heard } = setUp();
    const pen = { ...POINTER, clientX: POINTS.button, pointerType: 'pen', pointerId: 7 };
    heldChoice.value = true;
    button.dispatchEvent(new PointerEvent('pointerdown', { ...pen, buttons: 1 }));
    button.dispatchEvent(new PointerEvent('pointerup', pen));
    heldChoice.value = false;
    await new Promise((resolve) => setTimeout(resolve, 800));
    if (clickAfter !== Infinity) {
      button.dispatchEvent(new PointerEvent('click', { ...pen, detail: 1 }));
    }
    await frames();

    expect(heard).toEqual([...events('button', ['pointerdown', 'mousedown', 'pointerup', 'mouseup']), ...late]);
  });

  // Ctrl and a click on a Mac open the context menu, and the browser's own menu takes the `pointerup`.
  const contextMenu = (target: Element, init: MouseEventInit = {}): boolean => target.dispatchEvent(new MouseEvent('contextmenu', { ...POINTER, clientX: POINTS.other, ctrlKey: true, ...init }));
  it.each([['never hears'], ['hears after all']])('port: on Server a held press that opens the context menu ends with it, without a click, where the page %s its release', async (release) => {
    const { button, text, heard } = setUp();
    const notes = show(document.createElement('input'), 300);
    button.focus();
    heldChoice.value = true;
    down(button);
    up(button, button);
    down(text, { clientX: POINTS.other, ctrlKey: true });
    contextMenu(text);
    if (release === 'hears after all') {
      up(text, null, { clientX: POINTS.other, ctrlKey: true });
    }
    heldChoice.value = false;
    await frames(6);
    heard.length = 0;

    // The keys typed next, and the next press, are the page's own.
    notes.focus();
    expect(notes.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))).toBe(true);
    down(button);
    up(button, button);
    expect(heard).toEqual(events('button'));
  });

  it.each([
    ["the browser's own", false, null],
    ["the page's own, which the press would close again", true, 'button'],
  ])('port: on Server a held press that opens the context menu gives up the focus, but presses nothing where the menu is %s', async (_, prevented, focused) => {
    const { button, text, heard } = setUp();
    heldChoice.value = true;
    down(button);
    up(button, button);
    down(text, { clientX: POINTS.other, ctrlKey: true });
    text.addEventListener('contextmenu', (event) => prevented && event.preventDefault());
    contextMenu(text);
    heldChoice.value = false;
    await frames(6);

    expect(heard).toEqual([...events('button'), ...(prevented ? [] : events('text', ['pointerdown', 'mousedown', 'pointerup', 'mouseup']))]);
    expect(document.activeElement).toBe(focused === null ? document.body : button);
  });

  it('port: on Server the other button of the mouse ends no held press', async () => {
    const { button, heard } = setUp();
    heldChoice.value = true;
    down(button);
    contextMenu(button, { button: 2, ctrlKey: false, clientX: POINTS.button });
    up(button, button);
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(events('button'));
  });
});

describe('held-press: a key that waits, and its release', () => {
  const key = (target: Element, type: 'keydown' | 'keyup', name = ' ', repeat = false): KeyboardEvent => {
    const event = new KeyboardEvent(type, { key: name, code: name === ' ' ? 'Space' : name, repeat, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  };

  /** A Checkbox: a `span` its own module clicks on the keyup of a Space, and the hidden input. */
  function checkbox(): { box: HTMLElement; input: HTMLInputElement } {
    const field = document.createElement('div');
    const box = Object.assign(document.createElement('span'), { role: 'checkbox', tabIndex: 0 });
    const input = Object.assign(document.createElement('input'), { type: 'checkbox' });
    field.append(box, input);
    document.body.append(field);
    handles.push(attachButton(box, JSON.stringify({ disabled: false, native: false, composite: false, hiddenInput: true, suppressEnter: true }), createFakeTwin().twin));
    box.focus();
    return { box, input };
  }

  // ADR 04 Amendments 2026-12-29, "a held key released behind its run".
  it.each([['before'], ['after']])('port: on Server a held Space toggles a checkbox once, released %s it has run', async (released) => {
    setUp();
    const { box, input } = checkbox();
    const toggles: boolean[] = [];
    input.addEventListener('click', () => toggles.push(input.checked));
    heldChoice.value = true;
    key(box, 'keydown');
    if (released === 'before') {
      key(box, 'keyup');
    }
    heldChoice.value = false;
    await frames();
    if (released === 'after') {
      key(box, 'keyup');
    }

    expect(toggles).toEqual([true]);
    // The next Space is the page's own.
    key(box, 'keydown');
    key(box, 'keyup');
    expect(toggles).toEqual([true, false]);
  });

  it('port: on Server a Space behind a held press toggles a checkbox once, released after it has run', async () => {
    const { button } = setUp();
    const { box, input } = checkbox();
    button.addEventListener('click', () => box.focus());
    const toggles: boolean[] = [];
    input.addEventListener('click', () => toggles.push(input.checked));
    heldChoice.value = true;
    down(button);
    up(button, button);
    key(box, 'keydown');
    heldChoice.value = false;
    await frames();
    key(box, 'keyup');

    expect(toggles).toEqual([true]);
  });

  // ADR 04 Amendments 2026-12-29, "one held Space is one click": the keyboard repeats a key that is held down, and a button clicks on the keyup alone.
  it.each([[0], [1], [5]])('port: on Server a Space held down for %i repeats, behind a held press, clicks a button once', async (repeats) => {
    const { button, heard } = setUp();
    const other = show(document.createElement('button'), 300);
    other.addEventListener('click', () => heard.push('other click'));
    button.addEventListener('click', () => other.focus());
    heldChoice.value = true;
    down(button);
    up(button, button);
    key(button, 'keydown');
    for (let i = 0; i < repeats; i += 1) {
      key(button, 'keydown', ' ', true);
    }
    key(button, 'keyup');
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual([...events('button'), 'other click']);
    // The keyup of the next Space is the page's own.
    expect(key(other, 'keyup').defaultPrevented).toBe(false);
  });

  // An item of a list clicks on the keydown of a Space. A trigger's click has opened the menu by then and focused its first item.
  async function holdsSpaceOn(opener: HTMLElement, role: string, repeats: number): Promise<void> {
    const { button } = setUp();
    show(opener, 300);
    const item = show(Object.assign(document.createElement('div'), { role, tabIndex: -1 }), 400);
    handles.push(attachButton(item, JSON.stringify({ disabled: false, native: false, composite: true }), createFakeTwin().twin));
    let chosen = 0;
    item.addEventListener('click', () => (chosen += 1));
    opener.addEventListener('click', () => item.focus());
    button.addEventListener('click', () => opener.focus());
    heldChoice.value = true;
    down(button);
    up(button, button);
    key(button, 'keydown');
    for (let i = 0; i < repeats; i += 1) {
      key(button, 'keydown', ' ', true);
    }
    heldChoice.value = false;
    await frames();
    expect(document.activeElement).toBe(item);

    key(item, 'keydown', ' ', true);
    key(item, 'keydown', ' ', true);
    key(item, 'keyup');
    expect(chosen).toBe(0);

    // The next Space is the item's.
    key(item, 'keydown');
    key(item, 'keyup');
    expect(chosen).toBe(1);
  }

  it.each([
    ['as it runs', 0],
    ['after two repeats', 2],
  ])('port: on Server a Space still down %s, behind a held press, opens a menu and chooses nothing of it', (_, repeats) =>
    holdsSpaceOn(document.createElement('button'), 'menuitem', repeats));

  // ADR 04 Amendments 2026-12-30, "a Select's trigger that is no native button, behind a choice": its role is `combobox`, not `button`.
  it.each([
    ['as it runs', 0],
    ['after two repeats', 2],
  ])('port: on Server a Space still down %s, behind a held press, opens a list from a trigger that is no native button and chooses nothing of it', (_, repeats) => {
    const trigger = Object.assign(document.createElement('div'), { role: 'combobox', tabIndex: 0 });
    handles.push(attachButton(trigger, JSON.stringify({ disabled: false, native: false, composite: false }), createFakeTwin().twin));
    return holdsSpaceOn(trigger, 'option', repeats);
  });

  it('port: on Server a Space still down after it ran in a text goes on typing', async () => {
    const { button } = setUp();
    const notes = show(document.createElement('input'), 300);
    button.addEventListener('click', () => notes.focus());
    heldChoice.value = true;
    down(button);
    up(button, button);
    key(button, 'keydown');
    heldChoice.value = false;
    await frames();

    expect(notes.value).toBe(' ');
    expect(key(notes, 'keydown', ' ', true).defaultPrevented).toBe(false);
  });

  // ADR 04 Amendments 2026-12-30, "more than 64 keys a list or a press holds": the 65th dropped the ones before it.
  it('port: on Server a long text typed behind a held press comes whole, and an arrow held down stops at a limit', async () => {
    const { button } = setUp();
    const field = show(document.createElement('input'), 240);
    const typed = [...'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(2)];
    const type = (key: string, repeat = false): boolean => button.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, repeat, bubbles: true, cancelable: true, composed: true }));
    button.addEventListener('click', () => field.focus());
    let arrows = 0;
    field.addEventListener('keydown', (event) => void (arrows += event.key === 'ArrowUp' ? 1 : 0));
    heldChoice.value = true;
    down(button);
    up(button, button);
    const goesOn = [...typed.map((key) => type(key)), ...typed.map(() => type('ArrowUp', true)), type('!')];
    expect(goesOn.filter(Boolean)).toEqual([]);

    heldChoice.value = false;
    await frames(4);

    expect([field.value, arrows]).toEqual([`${typed.join('')}!`, 0]);
  });

  it('port: on Server a Space held down behind a held press types its spaces into a text, and other keys repeat', async () => {
    const { button } = setUp();
    const notes = show(document.createElement('input'), 300);
    button.addEventListener('click', () => notes.focus());
    heldChoice.value = true;
    down(button);
    up(button, button);
    for (const name of [' ', 'a']) {
      key(button, 'keydown', name);
      key(button, 'keydown', name, true);
      key(button, 'keyup', name);
    }
    heldChoice.value = false;
    await frames();

    expect(notes.value).toBe('  aa');
  });
});

// ADR 04 Amendments 2026-12-29, "what a held press cannot make again".
describe('held-press: what goes on at once, and what comes twice', () => {
  // Assistive technology and `label`s click without a press. The page did not get it at all.
  it('port: on Server a click without a press before it goes to the page at once behind a held press', async () => {
    const { button, heard } = setUp();
    const other = show(document.createElement('button'), 300);
    other.addEventListener('click', () => heard.push('other click'));
    heldChoice.value = true;
    down(button);
    up(button, button);

    other.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 0 }));
    expect(heard).toEqual(['other click']);
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(['other click', ...events('button')]);
  });

  // Firefox makes a press of assistive technology from mouse events alone; Chromium and WebKit begin it with a `pointerdown`.
  it('port: on Server a mouse press that no pointer event begins goes to the page at once behind a held press', async () => {
    const { button, heard } = setUp();
    const other = show(document.createElement('button'), 300);
    for (const type of ['mousedown', 'mouseup', 'click']) {
      other.addEventListener(type, () => heard.push(`other ${type}`));
    }
    heldChoice.value = true;
    down(button);
    up(button, button);
    await frames();

    for (const type of ['mousedown', 'mouseup', 'click']) {
      other.dispatchEvent(new MouseEvent(type, { ...POINTER, clientX: 320, detail: 1 }));
      other.focus();
    }
    expect(heard).toEqual(['other mousedown', 'other mouseup', 'other click']);
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(['other mousedown', 'other mouseup', 'other click', ...events('button')]);
    expect(document.activeElement).toBe(other);
  });

  // The browser focuses the control of an access key and clicks it.
  it.each([
    ['keeps the focus it brought', true],
    ['leaves the focus to the held press where it brought none', false],
  ])('port: on Server a click without a press behind a held press %s', async (_, brings) => {
    const { button } = setUp();
    const other = show(document.createElement('button'), 300);
    heldChoice.value = true;
    down(button);
    up(button, button);
    await frames();

    if (brings) {
      other.focus();
    }
    other.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 0 }));
    heldChoice.value = false;
    await frames();

    expect(document.activeElement).toBe(brings ? other : button);
  });

  it('port: on Server a double click behind a choice is one still, with the count of its clicks', async () => {
    const { button, heard } = setUp();
    const counts: number[] = [];
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
      button.addEventListener(type, (event) => counts.push((event as MouseEvent).detail));
    }
    heldChoice.value = true;
    down(button);
    up(button, button);
    down(button, { detail: 2 });
    up(button, button, { detail: 2 });
    button.dispatchEvent(new MouseEvent('dblclick', { ...POINTER, clientX: POINTS.button, detail: 2 }));
    expect(heard).toEqual([]);
    heldChoice.value = false;
    await frames(6);

    expect(heard).toEqual([...events('button'), ...events('button'), 'button dblclick']);
    expect(counts).toEqual([1, 1, 1, 2, 2, 2, 2]);
  });

  // The browser opens these itself, for the person's own events alone: made again the press opened nothing.
  it.each([
    ['select', () => document.createElement('select')],
    ['color', () => Object.assign(document.createElement('input'), { type: 'color' })],
  ])('port: on Server a press on a native %s goes to it at once behind a held press, which then leaves the focus alone', async (_, create) => {
    const { button, heard } = setUp();
    const control = show(create(), 300) as HTMLElement;
    control.tabIndex = 0;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      control.addEventListener(type, () => heard.push(`control ${type}`));
    }
    heldChoice.value = true;
    down(button);
    up(button, button);

    down(control, { clientX: 320 });
    control.focus();
    up(control, control, { clientX: 330 });
    expect(heard).toEqual(events('control'));
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual([...events('control'), ...events('button')]);
    expect(document.activeElement).toBe(control);
  });

  // The person can pick before C# has answered. The application's "Reset", pressed before, then undid the pick.
  describe('a value picked in a control that went ahead', () => {
    /** A held press on "Reset", and one that went ahead on a select, or a color, that Reset sets to its first value. */
    function pickBehindReset(kind: 'select' | 'color') {
      const page = setUp();
      const control = show(kind === 'select' ? document.createElement('select') : Object.assign(document.createElement('input'), { type: 'color' }), 300);
      if (kind === 'select') {
        control.innerHTML = '<option>a</option><option>b</option><option>c</option>';
      }
      const [first, picked] = kind === 'select' ? (['a', 'b'] as const) : (['#000000', '#ff0000'] as const);
      control.value = first;
      const told: string[] = [];
      page.button.addEventListener('click', () => {
        told.push('reset');
        control.value = first;
      });
      for (const type of ['input', 'change']) {
        control.addEventListener(type, () => told.push(`${type} ${control.value}`));
      }
      heldChoice.value = true;
      down(page.button);
      up(page.button, page.button);
      down(control, { clientX: 320 });
      control.focus();
      up(control, control, { clientX: 330 });
      const pick = (value: string = picked): void => {
        control.value = value;
        control.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        control.dispatchEvent(new Event('change', { bubbles: true }));
      };
      return { ...page, control, first, picked, told, pick };
    }

    it.each(['select', 'color'] as const)('port: on Server the value picked in a native %s comes behind the button pressed before it', async (kind) => {
      const { control, picked, told, pick } = pickBehindReset(kind);
      pick();
      expect(told).toEqual([]);
      expect(control.value).toBe(picked);

      heldChoice.value = false;
      await frames();

      expect(told).toEqual(['reset', `input ${picked}`, `change ${picked}`]);
      expect(control.value).toBe(picked);
    });

    it('port: on Server the last of several values picked is the one that stays, told once', async () => {
      const { control, told, pick } = pickBehindReset('select');
      pick();
      pick('c');
      heldChoice.value = false;
      await frames();

      expect(told).toEqual(['reset', 'input c', 'change c']);
      expect(control.value).toBe('c');
    });

    describe('with a second button pressed behind the first', () => {
      /** "Apply", held, and a control that went ahead of it; "Reset", which sets the control to its first value, is still to be pressed. */
      function behindApply(kind: 'select' | 'color' = 'select') {
        const page = setUp();
        const control = show(kind === 'select' ? document.createElement('select') : Object.assign(document.createElement('input'), { type: 'color' }), 300);
        if (kind === 'select') {
          control.innerHTML = '<option>a</option><option>b</option><option>c</option>';
        }
        const first = kind === 'select' ? 'a' : '#000000';
        control.value = first;
        const reset = show(document.createElement('button'), 400);
        const told: string[] = [];
        page.button.addEventListener('click', () => told.push('apply'));
        reset.addEventListener('click', () => {
          told.push('reset');
          control.value = first;
        });
        for (const type of ['input', 'change']) {
          control.addEventListener(type, () => told.push(`${type} ${control.value}`));
        }
        const tell = (value: string, types = ['input', 'change']): void => {
          control.value = value;
          types.forEach((type) => control.dispatchEvent(new Event(type, { bubbles: true, composed: true })));
        };
        const open = (): void => {
          down(control, { clientX: 320 });
          control.focus();
          up(control, control, { clientX: 320 });
        };
        heldChoice.value = true;
        down(page.button);
        up(page.button, page.button);
        return {
          control,
          told,
          open,
          tell,
          pressReset() {
            down(reset, { clientX: 420 });
            up(reset, reset, { clientX: 420 });
          },
          async answer(): Promise<string[]> {
            heldChoice.value = false;
            await vi.waitFor(() => expect(told).toContain('reset'));
            await frames();
            return told;
          },
        };
      }
      const b = ['input b', 'change b'];
      const c = ['input c', 'change c'];

      it.each([
        ['pressed', true],
        ['moved by a key', false],
      ])('port: on Server a value picked before it is told before it, and one picked behind it, in the select %s, stays', async (_, pressed) => {
        const { control, open, tell, pressReset, answer } = behindApply();
        open();
        tell('b');
        pressReset();
        if (pressed) {
          open();
        } else {
          expect(control.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))).toBe(true);
        }
        tell('c');

        expect(await answer()).toEqual(['apply', ...b, 'reset', ...c]);
        expect(control.value).toBe('c');
      });

      it('port: on Server a value picked behind both is told behind both', async () => {
        const { control, open, tell, pressReset, answer } = behindApply();
        pressReset();
        open();
        tell('c');

        expect(await answer()).toEqual(['apply', 'reset', ...c]);
        expect(control.value).toBe('c');
      });

      it.each([
        ['and nothing behind it', false],
        ['with the select opened again and left as it was', true],
      ])('port: on Server a value picked between them gives way to the second, %s', async (_, again) => {
        const { control, open, tell, pressReset, answer } = behindApply();
        open();
        tell('b');
        pressReset();
        if (again) {
          open();
        }

        expect(await answer()).toEqual(['apply', ...b, 'reset']);
        expect(control.value).toBe('a');
      });

      // The browser tells of the change as its picker closes, for the press elsewhere.
      it('port: on Server a color whose picker the second press closes gives way to that press', async () => {
        const { control, open, tell, pressReset, answer } = behindApply('color');
        open();
        tell('#ff0000', ['input']);
        pressReset();
        tell('#ff0000', ['change']);

        expect(await answer()).toEqual(['apply', 'input #ff0000', 'change #ff0000', 'reset']);
        expect(control.value).toBe('#000000');
      });
    });

    // A phone opens a picker for one that takes many too.
    it('port: on Server several values picked in a native select that takes many all stay', async () => {
      const { control, told, pick } = pickBehindReset('select');
      const select = control as HTMLSelectElement;
      select.multiple = true;
      const chosen = (): string[] => [...select.selectedOptions].map(({ value }) => value);
      select.options[2]!.selected = true;
      pick();
      [...select.options].forEach((option, i) => (option.selected = i > 0));
      select.dispatchEvent(new Event('change', { bubbles: true }));
      heldChoice.value = false;
      await frames();

      expect(told).toEqual(['reset', 'input b', 'change b']);
      expect(chosen()).toEqual(['b', 'c']);
    });

    it('port: on Server a value picked once the presses have been made is told at once', async () => {
      const { told, pick } = pickBehindReset('select');
      heldChoice.value = false;
      await frames();
      expect(told).toEqual(['reset']);

      pick();
      expect(told).toEqual(['reset', 'input b', 'change b']);
    });

    it('port: on Server a value picked before a hold ends with its bound is told, though the button is not pressed', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
      const { control, told, pick } = pickBehindReset('select');
      pick();
      await vi.advanceTimersByTimeAsync(HELD_PRESS_BOUND_MS + 1);

      expect(told).toEqual(['input b', 'change b']);
      expect(control.value).toBe('b');
    });

    it('port: on Server a picked value whose option has gone by then leaves the select as it is', async () => {
      const { control, told, pick } = pickBehindReset('select');
      pick();
      control.innerHTML = '<option>a</option>';
      heldChoice.value = false;
      await frames();

      expect(told).toEqual(['reset']);
      expect(control.value).toBe('a');
    });

    // Firefox moves an open select by the keys of the page, and a closed one takes them in every browser.
    it('port: on Server a key in a native select that went ahead is its own, and one elsewhere waits', () => {
      const { control, button } = pickBehindReset('select');
      const press = (target: Element, key: string): boolean => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

      expect([press(control, 'ArrowDown'), press(control, 'b'), press(button, 'b')]).toEqual([true, true, false]);
    });
  });

  // It takes its value from the press, which a button pressed before it can set.
  it('port: on Server a press on a native range behind a held press waits, and moves nothing', async () => {
    const { button } = setUp();
    const range = show(Object.assign(document.createElement('input'), { type: 'range' }), 300);
    heldChoice.value = true;
    down(button);
    up(button, button);

    range.dispatchEvent(new PointerEvent('pointerdown', { ...POINTER, clientX: 320 }));
    expect(range.dispatchEvent(new MouseEvent('mousedown', { ...POINTER, clientX: 320, detail: 1 }))).toBe(false);
    up(range, range, { clientX: 320 });
  });

  it.each([
    ['a key waits before it', (page: ReturnType<typeof setUp>) => page.button.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))],
    ['a press waits that opens a popup', (page: ReturnType<typeof setUp>) => (down(page.trigger, { clientX: 120 }), up(page.trigger, page.trigger, { clientX: 120 }))],
  ])('port: on Server a press on a native select waits where %s', async (_, first) => {
    const page = setUp();
    const select = show(document.createElement('select'), 300);
    const clicked = vi.fn();
    select.addEventListener('mousedown', clicked);
    heldChoice.value = true;
    down(page.button);
    up(page.button, page.button);
    first(page);

    down(select, { clientX: 320 });
    up(select, select, { clientX: 320 });
    expect(clicked).not.toHaveBeenCalled();
    heldChoice.value = false;
    await frames(8);

    expect(clicked).toHaveBeenCalledOnce();
  });
});

// ADR 04 Amendments 2026-12-29, "a held press inside a shadow root": a document answers with the host for a point in its shadow tree.
describe('held-press: a press inside a shadow root', () => {
  /** A host at the other place, with a control in its open shadow root. */
  function hostWith(html: string): { host: HTMLElement; inner: HTMLElement; root: ShadowRoot } {
    const host = show(document.createElement('div'), 300);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    const inner = root.firstElementChild as HTMLElement;
    inner.getBoundingClientRect = () => new DOMRect(lefts.get(host)!, 0, 50, 20);
    // The browser gives what lies around the root as well.
    root.elementsFromPoint = (x) => (x >= lefts.get(host)! && x <= lefts.get(host)! + 50 ? [host, inner.querySelector('span') ?? inner, inner, host, document.body] : [document.body]);
    return { host, inner, root };
  }

  it('port: on Server a held press on a control inside a shadow root presses it, and gives it the focus', async () => {
    const { host, inner, root } = (setUp(), hostWith('<button>Buy</button>'));
    const heard: string[] = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      inner.addEventListener(type, () => heard.push(`inner ${type}`));
    }
    heldChoice.value = true;
    down(inner, { clientX: 320 });
    up(inner, inner, { clientX: 320 });
    // The choice moves it.
    lefts.set(host, 400);
    heldChoice.value = false;
    await frames();

    expect(heard).toEqual(events('inner'));
    expect(root.activeElement).toBe(inner);
  });

  it('port: on Server a held press on a text inside a shadow root gives the focus to what is around its host', async () => {
    const { button } = setUp();
    const { host, inner } = hostWith('<p><span>Read this</span></p>');
    const panel = Object.assign(document.createElement('div'), { tabIndex: -1 });
    document.body.append(panel);
    panel.append(host);
    const clicked = vi.fn();
    panel.addEventListener('click', clicked);
    heldChoice.value = true;
    down(button);
    up(button, button);
    down(inner.firstElementChild!, { clientX: 320 });
    up(inner.firstElementChild!, inner.firstElementChild!, { clientX: 320 });
    heldChoice.value = false;
    await frames(6);

    expect(clicked).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(panel);
  });
});

// ADR 04 Amendments 2026-12-29, "a held press while the connection is away". The hold ended only once C# answered again: until then every click of
// the page was lost, on the buttons of Blazor's own dialog too.
describe('held-press: while the connection is away', () => {
  /** A press on the page's button that waits for a choice C# never answers. */
  function waiting(connection: FakeConnection = 'down'): ReturnType<typeof setUp> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const page = setUp();
    page.line.set(connection);
    heldChoice.value = true;
    down(page.button);
    up(page.button, page.button);
    return page;
  }

  it.each([
    ["the application's own", '<div id="components-reconnect-modal"><button>Retry</button></div>'],
    ['an element with a class for its state', '<dialog open id="lost" class="components-reconnect-failed"><button>Retry</button></dialog>'],
  ])('port: on Server the buttons of the dialog of a lost connection work at once behind a held press, by mouse, finger and key: %s', (_, html) => {
    const { button, heard } = waiting();
    document.body.insertAdjacentHTML('beforeend', html);
    const retry = document.body.lastElementChild!.querySelector('button')!;
    retry.addEventListener('click', ({ detail }) => heard.push(`retry ${detail}`));

    down(retry);
    up(retry, retry);
    // A finger's mouse events come once it has lifted.
    retry.dispatchEvent(new PointerEvent('pointerdown', { ...POINTER, pointerType: 'touch', pointerId: 2 }));
    retry.dispatchEvent(new PointerEvent('pointerup', { ...POINTER, pointerType: 'touch', pointerId: 2 }));
    retry.dispatchEvent(new MouseEvent('mousedown', { ...POINTER, detail: 1 }));
    retry.dispatchEvent(new MouseEvent('mouseup', { ...POINTER, detail: 1 }));
    retry.dispatchEvent(new MouseEvent('click', { ...POINTER, detail: 1 }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    // The page's own press is the last one before the key.
    down(button);
    up(button, button);
    retry.dispatchEvent(enter);
    retry.click();

    expect([heard, enter.defaultPrevented]).toEqual([['retry 1', 'retry 1', 'retry 0'], false]);
  });

  it.each<[string, FakeConnection]>([
    ['C# answers nothing', 'down'],
    ['C# answers, and the choice never ends', 'up'],
  ])('port: on Server a held press ends with its bound, and the presses after it wait no more for that choice: %s', async (_, connection) => {
    const { button, heard } = waiting(connection);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(HELD_PRESS_BOUND_MS - 1);
    down(button);
    up(button, button);
    await vi.advanceTimersByTimeAsync(1);
    // What waited presses nothing: the page it was made on has gone.
    expect(heard).toEqual([]);

    down(button);
    up(button, button);
    expect(heard).toEqual(events('button'));
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    button.focus();
    button.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);

    // The connection is back: the next choice is waited for again.
    heldChoice.value = false;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }));
    heldChoice.value = true;
    heard.length = 0;
    down(button);
    up(button, button);
    expect(heard).toEqual([]);
    heldChoice.value = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(heard).toEqual(events('button'));
  });
});
