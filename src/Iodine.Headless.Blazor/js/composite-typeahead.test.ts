// L3 tests of the `composite` module's typeahead (M5 track 1, issue 159; ADR 04 Amendments 2026-11-03 (1), chosen by the
// user: typeahead wholly in the module, its reset timer and the typing flag included; CMP §4.2.5, §4.9, §5.5):
// Base UI's useTypeahead.test.tsx titles, verbatim, with fake timers, over the list harness. Base UI's `onMatch` sets the
// consumer's `activeIndex`; the port's module is that consumer, so a match while open is the highlight it writes and
// reports with the keydown, and a match while closed is its `OnListMatch` report. The labels come from C# (`typeahead.
// labels`, the `listRef` of strings Base UI's tests pass) unless a title registers items. There is no `onTyping` report
// (the typing flag stays in the module); its two titles are restated through the flag's one effect, the Space an item
// does not activate while typing (design point 2 (c)).
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { attach as attachButton } from './button';
import { endListPlacement, listHoldsChoice, setListPlacement } from './composite';
import { resetFocusManagerState } from './focus-manager';
import { awaitsTypeahead, resetInteractionsForTest } from './interactions';
import { resetFrameScheduler } from './transitions';
import { createFakeTwin } from './test-support/fake-twin';
import { createListHarness, type ListHarness, type ListHarnessOptions } from './test-support/list-harness';

const harnesses: ListHarness[] = [];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  for (const harness of harnesses.splice(0)) {
    harness.dispose();
  }
  resetInteractionsForTest();
  resetFocusManagerState();
  resetFrameScheduler();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Base UI's `Combobox`: an open popup whose typeahead matches `list` (C#'s labels), with no items rendered. */
function combobox(list: string[] = ['one', 'two', 'three'], extra: ListHarnessOptions = {}): ListHarness {
  const harness = createListHarness({
    reference: 'input',
    floatingRole: 'listbox',
    items: [],
    list: { typeahead: { resetMs: 750, labels: list } },
    session: { open: true },
    ...extra,
  });
  harnesses.push(harness);
  return harness;
}

/** The indices each match reported, in order: the highlight while open. */
function matched(harness: ListHarness): Array<number | null> {
  return harness.highlights.map((report) => report.index);
}

/** userEvent's keyboard on the focused element: a keydown per character. */
function type(text: string): void {
  for (const key of text) {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }));
  }
}

describe('a typeahead-only reference (port, CMB-KEY-12)', () => {
  /** Base UI's `ComboboxTrigger`: a closed trigger that runs the list's typeahead and none of its navigation keys. */
  function trigger(extra: ListHarnessOptions = {}): ListHarness {
    const harness = createListHarness({
      reference: 'button',
      items: [],
      list: { typeahead: { resetMs: 750, labels: ['apple', 'banana', 'cherry'] } },
      referenceExtra: { typeaheadOnly: true },
      ...extra,
    });
    harnesses.push(harness);
    return harness;
  }

  it('port: a typeahead-only reference matches while closed and leaves its arrow keys alone', () => {
    const harness = trigger();
    harness.reference.focus();
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true });
    harness.reference.dispatchEvent(arrow);

    type('b');

    expect([arrow.defaultPrevented, harness.openRequests.length, harness.matches.map((match) => match.index)]).toEqual([false, 0, [1]]);
  });

  // ADR 04 Amendments 2026-12-24, "a letter behind the Escape that closes the popup around its input".
  it('port: a typeahead-only reference whose labels are still to come matches nothing, and says so to the keys behind a close', () => {
    // The list of a search that closes, still on the page.
    const harness = trigger({ items: ['banana'], keepMounted: true, list: { typeahead: { resetMs: 750, awaited: true } } });
    harness.reference.focus();
    expect(awaitsTypeahead(harness.reference)).toBe(true);

    type('b');
    expect(harness.matches).toEqual([]);

    harness.update({ typeahead: { resetMs: 750, labels: ['apple', 'banana'] } });
    expect(awaitsTypeahead(harness.reference)).toBe(false);
    type('b');
    expect(harness.matches.map((match) => match.index)).toEqual([1]);
  });

  it('port: a typeahead-only reference does not run the typeahead while the list is open', () => {
    const harness = trigger({ session: { open: true } });
    harness.reference.focus();

    type('b');

    expect([harness.matches.length, harness.highlights.length]).toEqual([0, 0]);
  });
});

describe('useTypeahead', () => {
  it('passes the matching keydown event to onMatch', async () => {
    const harness = combobox();

    harness.reference.focus();
    type('t');

    expect(harness.highlights).toHaveLength(1);
    expect(harness.highlights.at(-1)?.index).toBe(1);
    expect(harness.highlights.at(-1)?.event?.type).toBe('keydown');
    expect(harness.highlights.at(-1)?.event?.key).toBe('t');
  });

  it('rapidly focuses list items when they start with the same letter', async () => {
    const harness = combobox();

    harness.reference.focus();

    type('t');
    expect(matched(harness)).toContain(1);

    type('t');
    expect(matched(harness)).toContain(2);

    type('t');
    expect(matched(harness).at(-1)).toBe(1);
  });

  it('bails out of rapid focus of first letter if the list contains a string that starts with two of the same letter', async () => {
    const harness = combobox(['apple', 'aaron', 'apricot']);

    harness.reference.focus();

    type('a');
    expect(matched(harness)).toEqual([0]);

    // "aa" matches "aaron"'s rival "apple" no more; the highlight stays (Base UI calls onMatch(0) again).
    type('a');
    expect(matched(harness).at(-1)).not.toBe(2);
  });

  it.each([false, true])('starts from the current activeIndex and correctly loops (strict: %s)', async () => {
    const harness = combobox(['Toy Story 2', 'Toy Story 3', 'Toy Story 4']);

    harness.reference.focus();

    type('toy');
    expect(matched(harness)).toEqual([0]);

    type('toy');
    expect(matched(harness)).toEqual([0]);

    vi.advanceTimersByTime(750);

    type('toy');
    expect(matched(harness).at(-1)).toBe(1);

    vi.advanceTimersByTime(750);

    type('toy');
    expect(matched(harness).at(-1)).toBe(2);

    vi.advanceTimersByTime(750);

    type('toy');
    expect(matched(harness).at(-1)).toBe(0);
  });

  it('capslock characters continue to match', async () => {
    const harness = combobox();

    harness.reference.focus();

    type('T');
    expect(matched(harness)).toEqual([1]);
  });

  it('does not depend on locale-sensitive lowercasing', async () => {
    const toLocaleLowerCase = String.prototype.toLocaleLowerCase;
    const spy = vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function lowerWithTurkishLocale(this: string) {
      return toLocaleLowerCase.call(this, 'tr');
    });
    try {
      const harness = combobox(['Istanbul']);

      harness.reference.focus();

      type('i');
      expect(matched(harness)).toEqual([0]);
    } finally {
      spy.mockRestore();
    }
  });

  it('matches when focus is within reference', async () => {
    const harness = combobox(['one', 'two', 'three'], { reference: 'button' });
    const input = harness.reference.appendChild(document.createElement('input'));
    input.readOnly = true;

    input.focus();

    type('t');
    expect(matched(harness)).toEqual([1]);
  });

  it('matches when focus is within floating', async () => {
    const harness = combobox(['one', 'two', 'three'], {
      items: ['one', 'two', 'three'],
      itemAttributes: () => ({ role: 'option' }),
    });

    harness.reference.focus();

    type('t');
    const option = harness.item(harness.activeIndex!);
    expect(option.textContent).toBe('two');
    option.focus();
    expect(document.activeElement).toBe(option);

    type('h');
    expect(harness.item(harness.activeIndex!).textContent).toBe('three');
  });

  // The typing flag (ADR 04 Amendments 2026-11-03 (1); design point 2 (c)): set by a typed character, cleared by the
  // reset timer; while it is set the floating handle prevents an item's Space before the item's own listener runs.
  it('port: onTyping is called with typing activity (a typed character sets the typing flag, the reset clears it)', async () => {
    const harness = combobox(['one', 'two', 'three'], { items: ['one', 'two', 'three'] });
    const space = () => {
      const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, composed: true });
      harness.item(1).dispatchEvent(event);
      return event.defaultPrevented;
    };

    harness.reference.focus();
    // No Space before the first character: a leading Space stays in the buffer (CMP-EDGE-10, replicated).
    type('t');
    expect(space()).toBe(true);

    vi.advanceTimersByTime(750);
    expect(space()).toBe(false);
  });

  it('port: onTyping is called when the popup closes without moving focus (the close clears the typing flag)', async () => {
    const harness = combobox(['one', 'two', 'three'], { items: ['one', 'two', 'three'], keepMounted: true });
    const space = () => {
      const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, composed: true });
      harness.item(1).dispatchEvent(event);
      return event.defaultPrevented;
    };

    harness.reference.focus();
    type('t');
    expect(space()).toBe(true);

    harness.setOpen(false);
    expect(space()).toBe(false);

    vi.advanceTimersByTime(750);
    harness.setOpen(true);
    expect(space()).toBe(false);
  });

  it('skips hidden items when matching with elementsRef', async () => {
    const harness = combobox(['apple', 'apricot', 'banana'], {
      items: ['apple', 'apricot', 'banana'],
      itemAttributes: (index) => ({ role: 'option', ...(index === 0 ? { style: 'display: none' } : {}) }),
      list: { typeahead: { resetMs: 750, skip: 'element' } },
    });

    harness.reference.focus();

    type('a');
    expect(matched(harness)).toEqual([1]);
  });

  it('does not let hidden double-letter items block rapid cycling with elementsRef', async () => {
    const harness = combobox(['aaron', 'apple', 'avocado'], {
      items: ['aaron', 'apple', 'avocado'],
      itemAttributes: (index) => ({ role: 'option', ...(index === 0 ? { style: 'display: none' } : {}) }),
      list: { typeahead: { resetMs: 750, skip: 'element' } },
    });

    harness.reference.focus();

    type('a');
    expect(matched(harness).at(-1)).toBe(1);

    type('a');
    expect(matched(harness).at(-1)).toBe(2);
  });

  it('skips visibility:hidden items when matching with elementsRef', async () => {
    const harness = combobox(['apple', 'apricot', 'banana'], {
      items: ['apple', 'apricot', 'banana'],
      itemAttributes: () => ({ role: 'option' }),
      list: { typeahead: { resetMs: 750, skip: 'element' } },
    });

    harness.item(0).style.visibility = 'hidden';

    harness.reference.focus();

    type('a');
    expect(matched(harness)).toEqual([1]);
  });
});

// CMP-EVT-10 on a closed list (ADR 04 Amendments 2026-11-03 (1)): the match is the family's value request.
describe('typeahead on a closed list (port)', () => {
  it('port: a match while the list is closed is reported for the family\'s value request, and moves no highlight', async () => {
    const harness = combobox(['one', 'two', 'three'], { session: { open: false }, list: { typeahead: { resetMs: 750, labels: ['one', 'two', 'three'] }, selectedIndex: 0 } });

    harness.reference.focus();
    type('t');

    expect(harness.matches.map((match) => [match.index, match.event.key])).toEqual([[1, 't']]);
    expect(harness.highlights).toEqual([]);
  });

  // CMP-KEY-36 on a closed trigger: the typing flag's capture listener is the floating handle's, for the items, whose own
  // keydown listener would otherwise activate them first. A closed trigger's typed Space is consumed by the reference
  // handle's typeahead itself (useTypeahead.ts:132-136 on SelectTrigger's own keydown): a prevented Space keydown cancels
  // a native button's activation whatever the order of the trigger's keydown listeners.
  it('port: on a closed button trigger a Space while the buffer holds text is consumed by the reference handle and opens nothing', async () => {
    const harness = combobox(['one', 'two', 'three'], {
      reference: 'button',
      session: { open: false },
      list: { typeahead: { resetMs: 750, labels: ['one', 'two', 'three'] }, selectedIndex: 0 },
    });
    const reached: string[] = [];
    const listener = (event: KeyboardEvent) => reached.push(event.key);
    document.addEventListener('keydown', listener);
    try {
      harness.reference.focus();
      type('t');
      expect(harness.matches.map((match) => match.index)).toEqual([1]);
      // A closed list's character key is matched and not stopped.
      expect(reached).toEqual(['t']);
      reached.length = 0;

      const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, composed: true });
      harness.reference.dispatchEvent(space);

      expect(space.defaultPrevented).toBe(true);
      expect(reached).toEqual([]);
      expect(harness.openRequests).toEqual([]);
      expect(harness.floating).toBeNull();
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });
});

// Port titles for typeahead rows with `Test: none` (M5 track 1, issue 159), positive first.
describe('typeahead rows without a Base UI title (port)', () => {
  function keyDownOn(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  }

  /** The typing flag, read through its one effect: an item's Space prevented before the item's own listener runs. */
  function typing(harness: ListHarness): boolean {
    const item = harness.item(0);
    // The item's own listener stops the Space there, so the floating handle's typeahead never sees it.
    const stop = (event: Event) => event.stopPropagation();
    item.addEventListener('keydown', stop);
    try {
      return keyDownOn(item, ' ').defaultPrevented;
    } finally {
      item.removeEventListener('keydown', stop);
    }
  }

  // CMP-KEY-36, first clause: Space with text in the buffer is consumed and continues the session.
  it('port: Space while the buffer holds text is consumed and keeps the typing flag', async () => {
    const harness = combobox(['one', 'two', 'three'], { items: ['one', 'two', 'three'] });
    harness.reference.focus();

    type('t');
    expect(typing(harness)).toBe(true);

    const space = keyDownOn(harness.reference, ' ');
    expect(space.defaultPrevented).toBe(true);
    expect(typing(harness)).toBe(true);
  });

  // CMP-KEY-36, second clause: a key that is not Space ends the typing flag once the buffer matches no available label.
  it('port: a key that is not Space ends the typing flag once the buffer matches no label, and keeps it while it matches', async () => {
    const harness = combobox(['one', 'two', 'three'], { items: ['one', 'two', 'three'] });
    harness.reference.focus();

    type('t');
    keyDownOn(harness.reference, 'Shift');
    expect(typing(harness)).toBe(true);

    // C#'s labels change under the buffer.
    harness.update({ typeahead: { resetMs: 750, labels: ['one'] } });
    keyDownOn(harness.reference, 'Shift');
    expect(typing(harness)).toBe(false);
  });

  // CMP-EDGE-10, replicated as the source behaves (ADR 12 Amendments 2026-11-03 (5)): a leading Space is not consumed and
  // stays in the buffer, so the next Space is consumed and the next character does not match on its own.
  it('port: a typeahead session that starts with Space is not consumed and keeps the space in its buffer', async () => {
    const harness = combobox(['one', 'two', 'three'], { items: ['one', 'two', 'three'] });
    harness.reference.focus();

    const leading = keyDownOn(harness.reference, ' ');
    expect(leading.defaultPrevented).toBe(false);
    const second = keyDownOn(harness.reference, ' ');
    expect(second.defaultPrevented).toBe(true);

    // The buffer reads " o", which matches nothing, and the failed character clears it.
    type('o');
    expect(matched(harness)).toEqual([]);
    type('o');
    expect(matched(harness)).toEqual([0]);
  });
});

// The audit of 2026-12-01 (Composite F2, Select F3; ADR 01's row of a popup element the opening render creates): Base UI's
// list mounts in the open's commit, and Select's trigger focus force-mounts its closed list on a 0 ms timer, so a typed
// character always meets the items. On Server the floating handle attaches a round trip or more after the render that shows
// the list; the reference holds the characters meanwhile, in order with the keys around them, and replays them once it
// attaches.
describe('typeahead before the list attaches (port)', () => {
  function menu(extra: ListHarnessOptions = {}): ListHarness {
    const harness = createListHarness({ reference: 'button', items: ['Apple', 'Banana', 'Cherry'], list: { typeahead: { resetMs: 500, skip: 'element' } }, ...extra });
    harnesses.push(harness);
    return harness;
  }

  function keyDown(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  it('port: a character typed on the open reference before the list attaches is held, stopped, and matches once it attaches, after the keys before it', () => {
    const harness = menu();
    harness.reference.focus();
    // C# commits the open; its render, which mounts the list, comes later.
    harness.popup.setOpen(true, 'none');
    const c = keyDown(harness.reference, 'c');
    expect([c.defaultPrevented, harness.highlights]).toEqual([true, []]);
    harness.setOpen(true);
    expect(matched(harness)).toEqual([2]);

    // An arrow, then a capital: both replay in order, and the Shift pressed alone between them drops neither.
    const ordered = menu();
    ordered.reference.focus();
    ordered.popup.setOpen(true, 'none');
    keyDown(ordered.reference, 'ArrowDown');
    keyDown(ordered.reference, 'Shift', { shiftKey: true });
    keyDown(ordered.reference, 'B', { shiftKey: true });
    ordered.setOpen(true);
    expect(matched(ordered)).toEqual([0, 1]);
  });

  it('port: held characters typed further apart than the reset time replay as separate searches', () => {
    const items = ['Apple', 'Cherry', 'Cranberry'];
    const quick = menu({ items });
    quick.reference.focus();
    quick.popup.setOpen(true, 'none');
    keyDown(quick.reference, 'c');
    keyDown(quick.reference, 'r');
    quick.setOpen(true);
    expect(matched(quick)).toEqual([1, 2]);

    const slow = menu({ items });
    slow.reference.focus();
    slow.popup.setOpen(true, 'none');
    keyDown(slow.reference, 'c');
    vi.advanceTimersByTime(600);
    keyDown(slow.reference, 'r');
    slow.setOpen(true);
    // "r" alone matches nothing, so Cherry stays highlighted.
    expect(matched(slow)).toEqual([1]);
  });

  it('port: the reset time runs from the press of a held character, not from its replay', async () => {
    const items = ['Berlin', 'Bern', 'Lima'];
    const list = { typeahead: { resetMs: 750, skip: 'attribute' as const }, mountsWhileClosed: true };
    const closed = menu({ items, list });
    closed.reference.focus();
    keyDown(closed.reference, 'b');
    await vi.advanceTimersByTimeAsync(600);
    closed.forceMount();
    await vi.advanceTimersByTimeAsync(300);
    // The search is over, so this Space is the trigger's own.
    expect(keyDown(closed.reference, ' ').defaultPrevented).toBe(false);

    const next = menu({ items, list });
    next.reference.focus();
    keyDown(next.reference, 'b');
    await vi.advanceTimersByTimeAsync(600);
    next.forceMount();
    await vi.advanceTimersByTimeAsync(300);
    keyDown(next.reference, 'l');
    expect(next.matches.map((match) => match.index)).toEqual([0, 2]);

    let attaches = false;
    const open = menu({ items, attaches: () => attaches });
    open.reference.focus();
    open.popup.setOpen(true, 'none');
    keyDown(open.reference, 'b');
    await vi.advanceTimersByTimeAsync(450);
    attaches = true;
    open.setOpen(true);
    expect(matched(open)).toEqual([0]);
    await vi.advanceTimersByTimeAsync(300);
    keyDown(document.activeElement!, 'l');
    expect(matched(open)).toEqual([0, 2]);
  });

  it('port: a key that is no character counts for the reset time too: a held Space later than that is the item\'s', async () => {
    let attaches = false;
    const harness = menu({ items: ['Berlin', 'Bern', 'Lima'], list: { typeahead: { resetMs: 750, skip: 'attribute' } }, attaches: () => attaches });
    const spaces: Array<string | null> = [];
    const listener = (event: KeyboardEvent): void => {
      if (event.key === ' ' && !event.defaultPrevented) {
        spaces.push((event.target as HTMLElement).textContent);
      }
    };
    document.body.addEventListener('keydown', listener);
    try {
      harness.reference.focus();
      harness.popup.setOpen(true, 'none');
      keyDown(harness.reference, 'b');
      await vi.advanceTimersByTimeAsync(400);
      keyDown(harness.reference, 'ArrowDown');
      await vi.advanceTimersByTimeAsync(400);
      keyDown(harness.reference, ' ');
      attaches = true;
      harness.setOpen(true);
      expect(spaces).toEqual(['Bern']);
    } finally {
      document.body.removeEventListener('keydown', listener);
    }
  });

  it('port: a character typed on a closed list that mounts while closed waits for its items and is matched once it attaches; an arrow after it opens the list after the match', () => {
    const select = { list: { typeahead: { resetMs: 750, skip: 'attribute' as const }, mountsWhileClosed: true } };
    const harness = menu(select);
    harness.reference.focus();
    // A closed list's character is left to the element, as useTypeahead leaves it.
    const c = keyDown(harness.reference, 'c');
    expect([c.defaultPrevented, harness.matches]).toEqual([false, []]);
    harness.forceMount();
    expect(harness.matches.map((match) => [match.index, match.event.key])).toEqual([[2, 'c']]);

    const opening = menu(select);
    opening.reference.focus();
    keyDown(opening.reference, 'b');
    const arrow = keyDown(opening.reference, 'ArrowDown');
    expect([arrow.defaultPrevented, opening.openRequests]).toEqual([true, []]);
    opening.forceMount();
    expect([opening.matches.map((match) => match.index), opening.openRequests.map((request) => request.open)]).toEqual([[1], [true]]);

    // A list that does not mount while closed holds nothing: its later open replays no character.
    const unmounted = menu();
    unmounted.reference.focus();
    keyDown(unmounted.reference, 'c');
    unmounted.setOpen(true);
    expect([unmounted.matches, unmounted.highlights]).toEqual([[], []]);
  });

  describe('a Space behind a letter a closed list holds', () => {
    /** The closed list, whose items come with `arrive`, and an open C# answers with `open`. */
    function closedSelect(): { harness: ListHarness; chosen: string[]; arrive: () => Promise<void>; open: () => Promise<void> } {
      let attaches = false;
      let answered = false;
      const harness = menu({
        items: ['Berlin', 'Bern', 'Lima'],
        list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true },
        attaches: () => attaches,
        session: { onOpenChange: (opens, details) => (opens && !answered ? details.cancel() : undefined) },
      });
      harness.popup.answering = false;
      const chosen: string[] = [];
      const choose = (event: KeyboardEvent): void => {
        if (event.key === 'Enter' && event.target !== harness.reference) {
          chosen.push((event.target as HTMLElement).textContent ?? '');
        }
      };
      document.body.addEventListener('keydown', choose);
      onTestFinished(() => document.body.removeEventListener('keydown', choose));
      harness.reference.focus();
      return {
        harness,
        chosen,
        arrive: async () => {
          attaches = true;
          harness.forceMount();
          await vi.advanceTimersByTimeAsync(50);
        },
        open: async () => {
          answered = true;
          harness.setOpen(true, 'trigger-press');
          await vi.advanceTimersByTimeAsync(50);
        },
      };
    }

    const asked = ({ popup }: ListHarness): boolean[] => popup.changes.map((change) => change.open);

    it('port: that matches nothing is the trigger\'s own: it opens the list, and the keys behind it run there', async () => {
      const { harness, chosen, arrive, open } = closedSelect();
      keyDown(harness.reference, 'z');
      const space = keyDown(harness.reference, ' ');
      const keyup = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true, composed: true });
      harness.reference.dispatchEvent(keyup);
      // Neither of them makes the browser's click: the replay does.
      expect([space.defaultPrevented, keyup.defaultPrevented]).toEqual([true, true]);
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'Enter');
      expect(asked(harness)).toEqual([]);

      await arrive();
      expect([asked(harness), harness.matches]).toEqual([[true], []]);

      await open();
      expect(chosen).toEqual(['Bern']);
    });

    it('port: opens the list where it comes later than the reset time, on the item the letter chose', async () => {
      const { harness, arrive } = closedSelect();
      keyDown(harness.reference, 'b');
      await vi.advanceTimersByTimeAsync(800);
      expect(keyDown(harness.reference, ' ').defaultPrevented).toBe(true);
      await arrive();

      expect([harness.matches.map((match) => match.index), asked(harness)]).toEqual([[0], [true]]);
    });

    it('port: goes on with its search where the letter matches, and opens nothing', async () => {
      const { harness, arrive } = closedSelect();
      keyDown(harness.reference, 'b');
      keyDown(harness.reference, ' ');
      await arrive();

      expect([harness.matches.map((match) => match.index), asked(harness)]).toEqual([[0], []]);
    });

    it('port: opens nothing where the focus left the trigger behind it, also once it is back', async () => {
      const outside = document.createElement('button');
      for (const comesBack of [false, true]) {
        const { harness, arrive } = closedSelect();
        document.body.append(outside);
        keyDown(harness.reference, 'z');
        keyDown(harness.reference, ' ');
        outside.focus();
        if (comesBack) {
          harness.reference.focus();
        }
        await arrive();

        expect([asked(harness), document.activeElement === outside]).toEqual([[], !comesBack]);
      }
    });

    it('port: opens a list that an Escape behind it closes', async () => {
      const { harness, arrive, open } = closedSelect();
      harness.popup.updateSession({ session: { dismiss: {} } });
      keyDown(harness.reference, 'z');
      keyDown(harness.reference, ' ');
      keyDown(harness.reference, 'Escape');
      await arrive();
      if (asked(harness).at(-1) === true) {
        await open();
      }

      expect(harness.popup.open).toBe(false);
    });
  });

  /** What a Select's keys end in: the items the letters and the Enters chose, whether the list is open, and on which item. */
  interface KeysEnd {
    matched: string[];
    chosen: string[];
    open: string | false;
  }

  const SELECT_ITEMS = ['Berlin', 'Lima', 'Lisbon', 'New York', 'Oslo'];

  /**
   * Presses keys on the trigger of a closed Select, one after another, each with its release. A number is a pause in ms.
   * @param keys The keys.
   * @param how On which render mode and trigger. With `late` the list comes only behind the keys, with `holdsLast` the last key comes up only once it has opened the list.
   * @returns What they end in.
   */
  async function press(keys: Array<string | number>, how: { synchronous: boolean; late: boolean; native?: boolean; holdsLast?: boolean }): Promise<KeysEnd> {
    const { synchronous, late, native = true, holdsLast = false } = how;
    // Only the steps below move the clock, however slow the computer is.
    vi.useFakeTimers({ shouldAdvanceTime: false });
    let attaches = !late;
    const chosen: string[] = [];
    const reference = document.createElement(native ? 'button' : 'div');
    reference.id = 'trigger';
    reference.tabIndex = 0;
    document.body.append(reference);
    const harness = menu({
      reference,
      synchronous,
      items: SELECT_ITEMS,
      list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true },
      attaches: () => attaches,
      session: {
        onOpenChange: (open) => {
          if (open) {
            select();
          }
          // As the render and the focus manager do.
          queueMicrotask(render);
          if (!open) {
            setTimeout(() => reference.focus(), 10);
          }
        },
      },
    });
    const render = (): void => {
      harness.floating?.toggleAttribute('data-open', harness.popup.open);
      harness.floating?.toggleAttribute('data-closed', !harness.popup.open);
      harness.floating?.toggleAttribute('hidden', !harness.popup.open);
    };
    const mount = (): void => {
      harness.forceMount();
      render();
    };
    // C# hears of a letter's choice before the open behind it, and answers between two keys.
    let selected = 0;
    const select = (): void => {
      if (harness.matches.length > selected) {
        selected = harness.matches.length;
        harness.update({ selectedIndex: harness.matches.at(-1)!.index });
      }
    };
    const openers = keys.filter((key) => key === 'Enter' || key === ' ').length;
    let release = (): void => {};
    const answer = async (): Promise<void> => {
      for (let message = 0; message < 10; message += 1) {
        await vi.advanceTimersByTimeAsync(2);
        if (holdsLast && harness.popup.open && harness.popup.changes.filter(({ open }) => open).length === openers) {
          // The trigger still has the focus.
          release();
          release = () => {};
        }
        harness.popup.line.deliver();
        select();
      }
    };
    if (!synchronous) {
      harness.popup.line.set('slow');
    }
    harness.popup.updateSession({ session: { dismiss: {} } });
    attachButton(reference, JSON.stringify({ native, disabled: false, composite: false }), createFakeTwin({ synchronous }).twin);
    const choose = (event: KeyboardEvent): void => {
      if ((event.key === 'Enter' || event.key === ' ') && (event.target as Element).closest('[data-list-item]') !== null) {
        chosen.push((event.target as HTMLElement).textContent!);
        harness.setOpen(false, 'item-press');
      }
    };
    document.addEventListener('keydown', choose);
    reference.focus();
    if (!late) {
      mount();
      await answer();
    }
    for (const key of keys) {
      if (typeof key === 'number') {
        await vi.advanceTimersByTimeAsync(key);
        continue;
      }
      const target = document.activeElement as HTMLElement;
      const down = keyDown(target, key);
      // The browser's own clicks.
      if (key === 'Enter' && target instanceof HTMLButtonElement && !down.defaultPrevented) {
        target.click();
      }
      release = () => {
        const up = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true, composed: true });
        const released = document.activeElement!;
        released.dispatchEvent(up);
        if (key === ' ' && target instanceof HTMLButtonElement && released === target && !down.defaultPrevented && !up.defaultPrevented) {
          target.click();
        }
      };
      if (!holdsLast || key !== keys.at(-1)) {
        release();
      }
      await answer();
    }
    if (late) {
      expect(harness.popup.open).toBe(keys[0] === 'Enter');
      attaches = true;
      mount();
    }
    // Each key behind the one that opens the list can wait for an answer.
    for (let turn = 0; turn < 20; turn += 1) {
      await answer();
    }
    document.removeEventListener('keydown', choose);
    const matched = harness.matches.map(({ index }) => SELECT_ITEMS[index]!);
    return { matched, chosen, open: harness.popup.open ? (SELECT_ITEMS[harness.activeIndex ?? -1] ?? '') : false };
  }

  const MODES = [
    ['Server', false],
    ['WebAssembly', true],
  ] as const;

  // There the open is done inside the event of the key that asks for it, and the keys behind it are the open list's.
  it.each([['Enter'], [' '], ['ArrowDown']])('port: on WebAssembly the keys behind the %j that opens a closed list for a letter run in the open list', async (opener) => {
    const keys = ['z', opener, 'ArrowDown', 'Enter'];
    const ends = [await press(keys, { synchronous: true, late: false }), await press(keys, { synchronous: true, late: true })];

    expect(ends.map(({ chosen }) => chosen)).toEqual([['Lima'], ['Lima']]);
  });

  describe.each(MODES)('the keys behind the one that opens a closed list, on %s', (_, synchronous) => {
    const both = async (keys: Array<string | number>, native = true): Promise<KeysEnd[]> => [
      await press(keys, { synchronous, late: false, native }),
      await press(keys, { synchronous, late: true, native }),
    ];

    it.each([
      [['l', 'Enter', 'End', 'Enter'], { matched: ['Lima'], chosen: ['Oslo'], open: false }],
      [['l', 'ArrowDown', 'Home', 'Enter'], { matched: ['Lima'], chosen: ['Berlin'], open: false }],
      // Nothing begins with the letter, so the Space opens the list.
      [['z', ' ', 'End', 'Enter'], { matched: [], chosen: ['Oslo'], open: false }],
    ])('port: %j ends as where the list is there: Home and End are the open list\'s', async (keys, end) => {
      expect(await both(keys)).toEqual([end, end]);
    });

    it.each([
      // Pressed before the key that opens it.
      [['l', 'End', 'Enter'], { matched: ['Lima'], chosen: [], open: 'Lima' }],
      // The Space goes on with the search, and the Enter opens the list.
      [['n', ' ', 'End', 'Enter'], { matched: ['New York'], chosen: [], open: 'New York' }],
      [['l', 'Enter', 'PageDown', 'Enter'], { matched: ['Lima'], chosen: ['Lima'], open: false }],
    ])('port: %j ends as where the list is there: on the closed trigger the key does nothing', async (keys, end) => {
      expect(await both(keys)).toEqual([end, end]);
    });

    it.each([
      [['b', 'Enter', 'Escape', 'Enter'], { matched: ['Berlin'], chosen: [], open: 'Berlin' }],
      [['b', 'Enter', 'Escape', 'l'], { matched: ['Berlin', 'Lima'], chosen: [], open: false }],
      [['b', 'Enter', 'Escape', 'ArrowDown', 'ArrowDown', 'Enter'], { matched: ['Berlin'], chosen: ['Lima'], open: false }],
    ])('port: %j ends as where the list is there: what follows the Escape waits for the end of the close', async (keys, end) => {
      expect(await both(keys)).toEqual([end, end]);
    });

    it.each([
      // Later than the reset time.
      [['b', 800, ' '], { matched: ['Berlin'], chosen: [], open: 'Berlin' }],
      [['l', ' '], { matched: ['Lima'], chosen: [], open: 'Lima' }],
      [['l', ' ', 'ArrowDown', 'Enter'], { matched: ['Lima'], chosen: ['Lisbon'], open: false }],
      [['z', ' ', 'ArrowDown', 'Enter'], { matched: [], chosen: ['Lima'], open: false }],
      // The Space belongs to the search in the list that opens.
      [['Enter', 'l', ' ', 'Enter'], { matched: [], chosen: ['Lima'], open: false }],
      // The second opens the list again, and the Space chooses in it.
      [['b', 'Enter', 'Escape', 'Enter', ' '], { matched: ['Berlin'], chosen: ['Berlin'], open: false }],
      [['b', 'Enter', 'Escape', ' ', 'ArrowDown', ' '], { matched: ['Berlin'], chosen: ['Lima'], open: false }],
    ])('port: %j ends as where the list is there, on a trigger that is no native button: each Space opens the list once', async (keys, end) => {
      expect(await both(keys, false)).toEqual([end, end]);
    });

    it.each([
      [['b', 800, ' '], true],
      [['b', 800, ' '], false],
      [['b', 'Enter', 'Escape', ' '], true],
      [['b', 'Enter', 'Escape', ' '], false],
    ])('port: %j, with the Space down until the list has opened, opens it once (native button: %s)', async (keys, native) => {
      expect(await press(keys, { synchronous, late: true, native, holdsLast: true })).toEqual({ matched: ['Berlin'], chosen: [], open: 'Berlin' });
    });
  });

  // ADR 04 Amendments 2026-12-30, "a press elsewhere while keys wait behind a close": the keys the list held run in order, and one of them closes it. Those
  // behind it wait for that close, and ran where the focus was by then, on what the person had pressed: an Enter sent its form.
  describe.each(MODES)('a press elsewhere while a list still holds keys, on %s', (_, synchronous) => {
    /** Presses the keys on a closed Select whose list opens for them, then an element elsewhere or the list's own, and types there, before the list is placed. */
    async function pressElsewhere(keys: string[], on: 'input' | 'button' | 'div' | 'trigger' | 'item', typed: string[] = [], cancels = false): Promise<{ heard: string[]; open: boolean[]; focus: string }> {
      vi.useFakeTimers({ shouldAdvanceTime: false });
      let attaches = false;
      const reference = document.createElement('button');
      reference.id = 'trigger';
      const form = document.createElement('form');
      const elsewhere = document.createElement(on === 'trigger' || on === 'item' ? 'div' : on);
      elsewhere.id = 'elsewhere';
      if (elsewhere instanceof HTMLButtonElement) {
        elsewhere.type = 'button';
      }
      form.append(elsewhere, document.createElement('button'));
      // With a container of its own the list waits for the test to place it.
      const container = document.createElement('div');
      container.append(reference);
      document.body.append(container, form);
      const heard: string[] = [];
      elsewhere.addEventListener('keydown', (event) => heard.push((event as KeyboardEvent).key));
      elsewhere.addEventListener('click', () => heard.push('click'));
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        heard.push('submit');
      });
      const harness = menu({
        reference,
        container,
        synchronous,
        items: SELECT_ITEMS,
        list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true },
        attaches: () => attaches,
        session: {
          onOpenChange: (open, details) => {
            if (cancels && details.reason === 'escape-key') {
              details.cancel();
              return;
            }
            queueMicrotask(render);
            if (!open) {
              setTimeout(() => {
                if (document.activeElement === document.body || harness.floating?.contains(document.activeElement) === true) {
                  reference.focus();
                }
              }, 10);
            }
          },
        },
      });
      const render = (): void => {
        harness.floating?.toggleAttribute('data-open', harness.popup.open);
        harness.floating?.toggleAttribute('data-closed', !harness.popup.open);
        harness.floating?.toggleAttribute('hidden', !harness.popup.open);
      };
      harness.popup.updateSession({ session: { dismiss: {} } });
      attachButton(reference, JSON.stringify({ native: true, disabled: false, composite: false }), createFakeTwin({ synchronous }).twin);
      reference.focus();
      for (const key of keys) {
        const down = keyDown(reference, key);
        if (key === 'Enter' && !down.defaultPrevented) {
          reference.click();
        }
        await vi.advanceTimersByTimeAsync(50);
      }
      // The list comes, and opens for the first of the keys; the rest wait for its placement.
      attaches = true;
      harness.forceMount();
      render();
      await vi.advanceTimersByTimeAsync(50);
      expect([harness.popup.open, listHoldsChoice(reference)]).toEqual([true, true]);

      const pressed = on === 'trigger' ? reference : on === 'item' ? harness.item(1) : elsewhere;
      const press = (type: string): boolean =>
        pressed.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 }));
      press('pointerdown');
      press('mousedown');
      if (on === 'div') {
        (document.activeElement as HTMLElement).blur();
      } else {
        pressed.focus();
      }
      ['pointerup', 'mouseup', 'click'].forEach(press);
      for (const key of typed) {
        keyDown(document.activeElement!, key);
      }
      setListPlacement(harness.floating!, { awaited: () => false, highlightsFirst: false });
      endListPlacement(harness.floating!);
      await vi.advanceTimersByTimeAsync(10_000);
      return { heard, open: harness.popup.changes.map(({ open }) => open), focus: document.activeElement === harness.item(0) ? 'first item' : document.activeElement!.id };
    }

    it.each([
      ['a text field in a form', 'input', 'elsewhere'],
      ['a button', 'button', 'elsewhere'],
      ['the page', 'div', 'trigger'],
    ] as const)('port: on %s: the keys behind an Escape among them do not run there, and the list ends closed', async (_name, on, focus) => {
      expect(await pressElsewhere(['b', 'Enter', 'Escape', 'Enter'], on)).toEqual({ heard: ['click'], open: [true, false], focus });
    });

    it('port: on a text field: what is typed there runs there, in order, and nothing of the keys before the press', async () => {
      expect(await pressElsewhere(['b', 'Enter', 'Escape', 'Enter'], 'input', ['x', 'y'])).toEqual({ heard: ['click', 'x', 'y'], open: [true, false], focus: 'elsewhere' });
    });

    it('port: on a text field: a Tab among the keys takes the focus from it no more', async () => {
      expect(await pressElsewhere(['b', 'Enter', 'Tab', 'Enter'], 'input')).toEqual({ heard: ['click'], open: [true, false], focus: 'elsewhere' });
    });

    it('port: on a text field: the list is asked to close again where the application refuses the close of the Escape', async () => {
      expect(await pressElsewhere(['b', 'Enter', 'Escape', 'Enter'], 'input', [], true)).toEqual({ heard: ['click'], open: [true, false, false], focus: 'elsewhere' });
    });

    it('port: not elsewhere but on an item: the Enter behind the Escape opens the list again', async () => {
      expect(await pressElsewhere(['b', 'Enter', 'Escape', 'Enter'], 'item')).toEqual({ heard: [], open: [true, false, true], focus: 'first item' });
    });

    it('port: not elsewhere but on the trigger: the press closes the list, and no key opens it again', async () => {
      expect(await pressElsewhere(['b', 'Enter', 'Escape', 'Enter'], 'trigger')).toEqual({ heard: [], open: [true, false], focus: 'trigger' });
    });
  });

  // A menu's popup goes from the page, and where its focus manager is not there yet the focus is back on the trigger some tasks later. A key
  // between the two would be the page's, and the next ones would go on in a menu it never opened.
  describe('on WebAssembly the keys a menu held, with one among them that closes it', () => {
    // What a finger makes before its mouse events, which `held-press` can keep, and as it scrolls.
    const TOUCH = ['pointerdown', 'touchstart', 'pointerup', 'touchend'];
    const FINGER = { touch: TOUCH, tap: [...TOUCH, 'mousedown', 'mouseup', 'click'], scroll: ['pointerdown', 'touchstart', 'touchmove', 'pointercancel', 'touchend'] };

    function fingerOn(target: Element, types: string[]): void {
      const touches = types.includes('touchmove') ? [{ clientX: 0, clientY: 40, target }] : [{ clientX: 0, clientY: 0, target }];
      const start = [{ clientX: 0, clientY: 0, target }];
      for (const type of types) {
        const init = { bubbles: true, cancelable: true, composed: true };
        const changedTouches = type === 'touchstart' ? start : touches;
        target.dispatchEvent(
          type.startsWith('touch')
            ? Object.assign(new Event(type, init), { touches: type === 'touchend' ? [] : changedTouches, changedTouches })
            : type.startsWith('mouse')
              ? new MouseEvent(type, { ...init, detail: 1 })
              : new PointerEvent(type, { ...init, pointerType: 'touch', detail: type === 'click' ? 1 : 0 }),
        );
      }
    }

    /**
     * Runs the keys on a menu whose popup comes late, and tells what each met. An Enter on an item chooses it; `answers` runs what C# makes of that. With
     * `leaves` a press on the page's text follows them, or what a finger does there.
     */
    async function run(
      keys: string[],
      returned: number | null,
      { latePopup = false, leaves = false as boolean | keyof typeof FINGER, answers = (close: () => void): void => close() } = {},
    ): Promise<{ met: string[]; open: boolean }> {
      vi.useFakeTimers({ shouldAdvanceTime: false });
      let attaches = false;
      const harness = menu({
        synchronous: true,
        attaches: () => attaches,
        latePopup,
        itemRegistration: () => ({ closesOnClick: true }),
        list: { focusItemOnOpen: true },
        session: {
          onOpenChange: (open) => {
            if (!open && returned !== null) {
              setTimeout(() => harness.reference.focus(), returned);
            }
          },
        },
      });
      harness.popup.updateSession({ session: { dismiss: {} } });
      harness.reference.focus();
      harness.popup.setOpen(true, 'trigger-press');
      for (const key of keys) {
        keyDown(harness.reference, key);
      }
      if (leaves) {
        const text = document.createElement('p');
        document.body.append(text);
        if (leaves === true) {
          ['pointerdown', 'mousedown'].forEach((type) => text.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 })));
          harness.reference.blur();
          ['pointerup', 'mouseup', 'click'].forEach((type) => text.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 })));
        } else {
          fingerOn(text, FINGER[leaves]);
          if (leaves === 'tap') {
            harness.reference.blur();
          }
        }
      }
      const met: string[] = [];
      const onKey = ({ key, target }: KeyboardEvent): void => {
        met.push(`${key} ${target === harness.reference ? 'trigger' : target === document.body ? 'page' : (target as Element).textContent!}`);
        harness.floating?.setAttribute('data-open', '');
        if (key === 'Enter' && harness.floating?.contains(target as Element) === true) {
          answers(() => {
            harness.setOpen(false, 'item-press');
            setTimeout(() => harness.reference.focus(), returned ?? 0);
          });
        }
      };
      document.addEventListener('keydown', onKey, true);
      attaches = true;
      harness.setOpen(true);
      if (leaves && latePopup && harness.floating !== null) {
        harness.popup.attachFloating(harness.floating);
      }
      await vi.advanceTimersByTimeAsync(1_000);
      document.removeEventListener('keydown', onKey, true);
      return { met, open: harness.popup.open };
    }

    it.each([
      ['has its handle', false],
      ['has still to get its handle', true],
    ])('port: the keys behind the Escape act on the trigger, once it has the focus again, where the popup %s', async (_, latePopup) => {
      // The first arrow opens the menu on its first item again. The second, which the opening menu holds, goes from there to the next item.
      expect(await run(['ArrowDown', 'Escape', 'ArrowDown', 'ArrowDown', 'Enter'], 20, { latePopup })).toEqual({
        met: ['ArrowDown Apple', 'Escape Banana', 'ArrowDown trigger', 'ArrowDown trigger', 'ArrowDown Apple', 'Enter Banana'],
        open: false,
      });
    });

    // The keys run in the call that attaches the list, and Blazor hears of an item's click once that call is over: the menu stays open until then.
    it.each([
      ['Enter', 'in the click', (close: () => void) => close(), ['Enter trigger', 'ArrowDown trigger']],
      ['ArrowDown', 'in the click', (close: () => void) => close(), ['ArrowDown trigger', 'ArrowDown trigger']],
      ['Enter', 'behind the keys', queueMicrotask, ['Enter trigger', 'ArrowDown trigger']],
      ['ArrowDown', 'behind the keys', queueMicrotask, ['ArrowDown trigger', 'ArrowDown trigger']],
    ])('port: the keys behind an Enter that chooses act on the trigger too, and an %s opens the menu again: C# answers %s', async (opener, _, answers, onTrigger) => {
      expect(await run(['ArrowDown', 'Enter', opener, 'ArrowDown', 'Enter'], 20, { answers })).toEqual({
        met: ['ArrowDown Apple', 'Enter Banana', ...onTrigger, 'ArrowDown Apple', 'Enter Banana'],
        open: false,
      });
    });

    it('port: the keys behind an Enter on an item that leaves the menu open go on in the menu', async () => {
      expect(await run(['ArrowDown', 'Enter', 'ArrowDown', 'Enter'], 20, { answers: () => {} })).toEqual({
        met: ['ArrowDown Apple', 'Enter Banana', 'ArrowDown Banana', 'Enter Cherry'],
        open: true,
      });
    });

    // The popup judges the press once it is there, and the list can run its keys before that.
    it.each([
      ['an Escape', 'popup', ['ArrowDown', 'Escape', 'Enter'], ['ArrowDown Apple', 'Escape Banana']],
      ['an Escape', 'list', ['ArrowDown', 'Escape', 'Enter'], ['ArrowDown Apple', 'Escape Banana']],
      ['an Enter that chooses', 'popup', ['ArrowDown', 'Enter', 'Enter'], ['ArrowDown Apple', 'Enter Banana']],
      ['an Enter that chooses', 'list', ['ArrowDown', 'Enter', 'Enter'], ['ArrowDown Apple', 'Enter Banana']],
    ])('port: the keys behind %s do not run where a press on the page came behind them, before the menu: its %s attaches first', async (_, first, keys, met) => {
      expect(await run(keys, 20, { leaves: true, latePopup: first === 'list' })).toEqual({ met, open: false });
    });

    // A tap can wait behind the keys (`held-press`), and the finger's own events have gone out by then. They are no press elsewhere yet.
    it.each(['popup', 'list'])('port: the keys behind an Enter that chooses run where a finger touched the page behind them, and its tap has still to come: its %s attaches first', async (first) => {
      expect(await run(['ArrowDown', 'Enter', 'Enter'], 20, { leaves: 'touch', latePopup: first === 'list' })).toEqual({
        met: ['ArrowDown Apple', 'Enter Banana', 'Enter trigger'],
        open: true,
      });
    });

    it.each([
      ['tap', 'popup'],
      ['tap', 'list'],
      ['scroll', 'popup'],
      ['scroll', 'list'],
    ] as const)('port: the keys behind an Enter that chooses do not run where a finger\'s %s on the page came behind them: its %s attaches first', async (leaves, first) => {
      expect(await run(['ArrowDown', 'Enter', 'Enter'], 20, { leaves, latePopup: first === 'list' })).toEqual({ met: ['ArrowDown Apple', 'Enter Banana'], open: false });
    });

    it.each(['popup', 'list'])('port: a press on the page before the menu closes it, where the application keeps it open behind an Enter: its %s attaches first', async (first) => {
      expect(await run(['ArrowDown', 'Enter', 'ArrowDown', 'Enter'], 20, { leaves: true, latePopup: first === 'list', answers: () => {} })).toEqual({
        met: ['ArrowDown Apple', 'Enter Banana'],
        open: false,
      });
    });

    it('port: where the focus never comes back, the keys behind the Escape are the page\'s and open nothing', async () => {
      expect(await run(['ArrowDown', 'Escape', 'ArrowDown', 'Enter'], null)).toEqual({ met: ['ArrowDown Apple', 'Escape Banana', 'ArrowDown page', 'Enter page'], open: false });
    });
  });

  // Blazor applies the list's order from a render, and what C# changes in that call renders behind it: the list opened without the letter's index.
  it('port: on WebAssembly the keys a closed list held run behind the render that brings its items', async () => {
    let rendering = false;
    const renders: Array<() => void> = [];
    let answered = 0;
    const harness = menu({
      synchronous: true,
      reportItems: true,
      items: ['Berlin', 'Oslo', 'Lima', 'Lisbon'],
      list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true, focusItemOnOpen: true },
      session: { onOpenChange: () => select() },
    });
    // C#'s answer to the letters so far: at once, or behind the render under way.
    const select = (): void => {
      for (; answered < harness.matches.length; answered += 1) {
        const { index } = harness.matches[answered]!;
        const render = (): void => harness.update({ selectedIndex: index });
        if (rendering) {
          renders.push(render);
        } else {
          render();
        }
      }
    };
    harness.reference.focus();
    harness.forceMount();
    ['l', 'Enter', 'ArrowDown'].forEach((key) => keyDown(harness.reference, key));
    rendering = true;
    harness.applyOrder();
    select();
    rendering = false;
    renders.splice(0).forEach((render) => render());
    await vi.advanceTimersByTimeAsync(50);
    expect([harness.popup.open, harness.activeIndex, document.activeElement]).toEqual([true, 3, harness.item(3)]);
  });

  // Whether the letter matches is known with the items: the Space is the item's where it doesn't, and its search's where it does.
  it.each([
    ['matches nothing', 'z', ['Berlin']],
    ['matches', 'l', []],
  ] as const)('port: a Tab behind a letter that %s and a Space leaves an opening list behind them', async (_, letter, expected) => {
    let hold = true;
    const harness = menu({
      items: ['Berlin', 'Bern', 'Lima'],
      list: { typeahead: { resetMs: 750, skip: 'attribute' }, focusItemOnOpen: true },
      session: { onOpenChange: (opens, details) => (hold && opens ? details.cancel() : undefined) },
    });
    harness.popup.answering = false;
    const next = document.createElement('button');
    document.body.append(next);
    const chosen: Array<string | null> = [];
    const choose = (event: KeyboardEvent): void => {
      if (event.key === ' ' && event.target !== harness.reference && !event.defaultPrevented) {
        chosen.push((event.target as HTMLElement).textContent);
      }
    };
    document.body.addEventListener('keydown', choose);
    onTestFinished(() => document.body.removeEventListener('keydown', choose));
    harness.reference.focus();
    harness.reference.click();
    keyDown(harness.reference, letter);
    keyDown(harness.reference, ' ');
    expect(listHoldsChoice(harness.reference)).toBe(true);
    keyDown(harness.reference, 'Tab');
    expect(document.activeElement).toBe(next);

    hold = false;
    harness.setOpen(true, 'trigger-press');
    await vi.advanceTimersByTimeAsync(50);
    expect([chosen, harness.popup.open, document.activeElement]).toEqual([expected, false, next]);
    expect(listHoldsChoice(harness.reference)).toBe(false);
  });

  // Base UI has chosen by the time the focus leaves (2026-12-24; the review of 2026-12-01 had the characters dropped with the focus, and
  // the choice with them). The arrow behind them opens nothing any more, and a letter typed when the focus is back is a new search.
  it('port: the characters a closed list holds still choose when focus has left the reference, an arrow behind them opens nothing', () => {
    const harness = menu({ items: ['Cherry', 'Cranberry', 'Rye'], list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    const outside = document.createElement('button');
    document.body.append(outside);
    harness.reference.focus();
    keyDown(harness.reference, 'c');
    keyDown(harness.reference, 'ArrowDown');
    outside.focus();
    harness.reference.focus();
    keyDown(harness.reference, 'r');
    outside.focus();
    expect(harness.matches).toEqual([]);

    harness.forceMount();

    expect([harness.matches.map((match) => match.index), harness.openRequests]).toEqual([[0, 2], []]);
  });

  it('port: an arrow a closed list holds alone is dropped when focus leaves the reference', () => {
    const harness = menu({ list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    const outside = document.createElement('button');
    document.body.append(outside);
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    keyDown(harness.reference, 'ArrowDown');
    outside.focus();
    harness.setOpen(true);

    expect([harness.matches, harness.highlights.length]).toEqual([[], 0]);
  });

  // The review of 2026-12-01: a list that mounts with no items has no order to wait for, so the held keys run at its attach.
  it('port: a closed list that mounts with no items runs its held keys at the attach, without waiting for an order', { tags: ['coverage'] }, () => {
    const harness = menu({ items: [], reportItems: true, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'c');
    keyDown(harness.reference, 'ArrowDown');

    harness.forceMount();

    expect(harness.openRequests.map((request) => request.open)).toEqual([true]);
  });

  // The review of 2026-12-01: an order report that is lost, or answered late, does not leave the closed typeahead dead: after
  // the bound the held keys run as they would without waiting.
  it('port: the keys a closed list holds for its order run once the bound of five seconds has passed', async () => {
    // This file's clock also runs by itself, 20 ms at a time: one such step during the first wait below took it past the bound.
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const harness = menu({ items: ['car', 'cat', 'dog'], reportItems: true, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'c');
    harness.forceMount();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(harness.matches).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);

    expect(harness.matches.map((match) => match.index)).toEqual([0]);
  });

  // The independent review of 2026-12-23: an order the connection took is sent again, so the letter waits for that one: run on
  // the list as it is, it counted from the top, not from the chosen item.
  it('port: the keys a closed list holds for its order wait for the one sent again once the connection took it', async () => {
    const harness = menu({ items: ['car', 'cat', 'dog'], reportItems: true, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'c');
    await vi.advanceTimersByTimeAsync(1_000);
    harness.popup.line.set('down');
    harness.forceMount();
    await vi.advanceTimersByTimeAsync(1_000);
    harness.popup.line.set('up');
    await vi.advanceTimersByTimeAsync(3_500);
    expect([harness.reports.filter((report) => report.method === 'OnItemsChange').length, harness.matches]).toEqual([0, []]);

    await vi.advanceTimersByTimeAsync(1_000);
    expect([harness.reports.filter((report) => report.method === 'OnItemsChange').length, harness.matches]).toEqual([1, []]);
    harness.update({ selectedIndex: 0 });
    harness.applyOrder();
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.matches.map((match) => match.index)).toEqual([1]);
  });

  // The second review of the lost answers, 2026-12-17: the order of a server that is seconds behind still comes.
  it('port: the keys a closed list holds for its order wait past the five seconds for a server that is seconds behind', async () => {
    const harness = menu({ items: ['car', 'cat', 'dog'], reportItems: true, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    harness.reference.focus();
    harness.popup.line.set('slow');
    keyDown(harness.reference, 'c');
    harness.forceMount();
    await vi.advanceTimersByTimeAsync(12_000);

    // A match reported meanwhile would arrive now.
    harness.popup.line.set('up');
    expect(harness.matches).toEqual([]);
    harness.applyOrder();
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.matches.map((match) => match.index)).toEqual([0]);
  });

  // SEL-STA-04: the search starts after the selected item, whose index the family computes from the floating handle's order
  // report a round trip after the attach; until the family applied it, the closed list still holds, the characters typed
  // after the attach included.
  it('port: a closed list whose family orders its items holds its characters until the family applied the first order, so the search starts after the selected item', () => {
    const harness = menu({ items: ['car', 'cat', 'dog'], reportItems: true, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'c');
    harness.forceMount();
    keyDown(harness.reference, 'a');
    expect(harness.matches).toEqual([]);

    // C#'s answer to the order report: the selected index, then the acknowledgement.
    harness.update({ selectedIndex: 0 });
    expect(harness.matches).toEqual([]);
    harness.applyOrder();

    expect(harness.matches.map((match) => [match.index, match.event.key])).toEqual([
      [1, 'c'],
      [1, 'a'],
    ]);
  });
});

// In Base UI the item a letter chose on a closed list is the selected one by the next key, and a new search starts behind it. On Server
// the selected index comes back a round trip later, so the page remembers the choice until C# has answered the letter.
describe('a new search on a closed list behind a choice C# has still to answer (port)', () => {
  const ITEMS = ['Berlin', 'Bern', 'Lima', 'Lisbon'];

  function select(extra: ListHarnessOptions = {}): ListHarness {
    const harness = createListHarness({ reference: 'button', items: ITEMS, list: { typeahead: { resetMs: 750, skip: 'attribute' }, mountsWhileClosed: true }, ...extra });
    harnesses.push(harness);
    harness.reference.focus();
    return harness;
  }

  /** The trigger of a Combobox, whose handle has the typeahead alone, over C#'s labels. */
  function comboboxTrigger(extra: ListHarnessOptions = {}): ListHarness {
    return select({ items: [], list: { typeahead: { resetMs: 750, labels: ITEMS } }, referenceExtra: { typeaheadOnly: true }, ...extra });
  }

  const matches = (harness: ListHarness): number[] => harness.matches.map((match) => match.index);

  /** C#'s answers: each letter in its turn, with what the application makes of the choice, then the end of the call. */
  async function answer(harness: ListHarness, selectedIndex?: (chosen: number) => number | undefined): Promise<void> {
    const before = harness.matches.length;
    harness.popup.line.deliver();
    if (selectedIndex !== undefined && harness.matches.length > before) {
      harness.update({ selectedIndex: selectedIndex(harness.matches.at(-1)!.index) });
    }
    await vi.advanceTimersByTimeAsync(0);
  }

  it.each([
    ['a letter that matched nothing', ['b', 'l', 'b']],
    ['the end of the search', ['b', 800, 'b']],
  ] as const)('port: on a Select it starts behind that choice, after %s', (_, steps) => {
    const harness = select();
    harness.forceMount();
    harness.popup.line.set('slow');
    steps.forEach((step) => (typeof step === 'number' ? vi.advanceTimersByTime(step) : type(step)));
    harness.popup.line.set('up');

    expect(matches(harness)).toEqual([0, 1]);
  });

  it('port: on the trigger of a Combobox it starts behind that choice', () => {
    const harness = comboboxTrigger();
    harness.popup.line.set('slow');
    type('blb');
    harness.popup.line.set('up');

    expect(matches(harness)).toEqual([0, 1]);
  });

  it('port: so do letters a closed list held until it attached', () => {
    const harness = select();
    type('blb');
    harness.forceMount();

    expect(matches(harness)).toEqual([0, 1]);
  });

  it.each([
    ['refused the choice', () => undefined, 0],
    ['chose another item instead', () => 3, 0],
    ['took the choice', (chosen: number) => chosen, 1],
  ] as const)('port: it starts from the item that is selected once C# has answered, where the application %s', async (_, application, expected) => {
    for (const harness of [select(), comboboxTrigger()]) {
      harness.reference.focus();
      harness.forceMount();
      harness.popup.line.set('slow');
      type('b');
      await answer(harness, application);
      type('lb');
      harness.popup.line.set('up');

      expect(matches(harness)).toEqual([0, expected]);
    }
  });

  it('port: an item the application selected before C# heard of the letter does not come before the choice, and one it selected after does', async () => {
    const harness = select();
    harness.forceMount();
    harness.popup.line.set('slow');
    type('b');
    // C# sent this one while the letter was on its way: the letter chooses behind it.
    harness.update({ selectedIndex: 3 });
    type('lb');
    await answer(harness, () => 0);
    await answer(harness, () => 1);
    harness.update({ selectedIndex: 3 });
    type('lb');
    harness.popup.line.set('up');

    expect(matches(harness)).toEqual([0, 1, 0]);
  });

  it('port: a choice the connection lost is no longer remembered once C# answers again', async () => {
    const harness = select();
    harness.forceMount();
    harness.popup.line.set('down');
    type('b');
    harness.popup.line.set('up');
    await vi.advanceTimersByTimeAsync(5_100);
    type('b');

    expect(matches(harness)).toEqual([0]);
  });

  it('port: on WebAssembly a choice the application refuses is never remembered', () => {
    const harness = select({ synchronous: true });
    harness.forceMount();
    type('blb');

    expect(matches(harness)).toEqual([0, 0]);
  });
});
