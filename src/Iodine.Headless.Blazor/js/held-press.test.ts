// L3 for `held-press` through a Select's trigger, whose list holds the key that chooses: what waits is any press of the page. The presses on a
// Select's, a Menu's and a Combobox's own parts are in the files of those modules.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attach as attachButton } from './button';
import { attach, TRIGGER_PART } from './select';
import { createFakeTwin } from './test-support/fake-twin';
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

function setUp(): { trigger: HTMLButtonElement; button: HTMLButtonElement; text: HTMLElement; heard: string[] } {
  lefts.clear();
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number) => [...lefts].filter(([element, left]) => element.isConnected && x >= left && x <= left + 50).at(-1)?.[0] ?? null,
  });
  const trigger = show(document.createElement('button'), 100);
  trigger.setAttribute('aria-haspopup', 'listbox');
  handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), createFakeTwin().twin, []));
  const button = show(document.createElement('button'), 10);
  const text = show(document.createElement('p'), 180);
  const heard: string[] = [];
  for (const [name, element] of Object.entries({ trigger, button, text, page: document.body })) {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
      element.addEventListener(type, (event) => event.target === element && heard.push(`${name} ${type}`));
    }
  }
  return { trigger, button, text, heard };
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
