// L3 for the `select` component module (M5 track 9, issue 173; ADR 06 §1, test-support/fake-twin.ts). The scroll-arrow
// titles are select/scroll-arrow/SelectScrollArrow.test.tsx's, verbatim (SEL-STA-29, SEL-PTR-15..17); the module's
// handles are attached to a DOM built as the parts render it (a positioner around a popup, a list and items with
// `role="option"`, the arrows), with the geometry stubbed as Base UI's test stubs it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endListPlacement, hearListMatch, setListPlacement } from './composite';
import { styleWriter } from './dom';
import { attach as attachFocusManager } from './focus-manager';
import { claimSessionClose, getSession, LIST_KEPT_KEYS_KEY, madeAgain, noteDroppedClose } from './interactions';
import { attach, FIRST_PLACEMENT_WAIT_MS, getArrowVisibility, getTargetScrollTop, POSITIONER_PART, SCROLL_ARROW_PART, TRIGGER_PART } from './select';
import { setAligned } from './positioning';
import type { TwinHandle } from './twin';
import { createFakeTwin } from './test-support/fake-twin';
import { createPopupHarness } from './test-support/interactions-harness';

// The `positioning` handle of the positioner is not attached here: `setAligned` answers as a live handle would, running
// the aligned pass at once.
vi.mock('./positioning', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./positioning')>()),
  setAligned: vi.fn((_element: Element, aligned: boolean, onPositioned?: () => void) => {
    if (aligned) {
      onPositioned?.();
    }
    return true;
  }),
}));

// Issue 547's titles say whether the trigger's list holds a choice; every other title leaves the list to say it.
const heldChoice = vi.hoisted(() => ({ value: null as boolean | null }));
const shownHighlight = vi.hoisted(() => ({ value: null as 'opening' | null }));
// The placements over the trigger that ended: each lets the list highlight its first item.
const placed = vi.hoisted(() => ({ count: 0 }));
function countPlacements(): () => number {
  const before = placed.count;
  return () => placed.count - before;
}
vi.mock('./composite', async (importOriginal) => {
  const original = await importOriginal<typeof import('./composite')>();
  return {
    ...original,
    setListPlacement: vi.fn<typeof original.setListPlacement>((element, placement) => {
      if (placement !== null) {
        let highlightsFirst = placement.highlightsFirst;
        Object.defineProperty(placement, 'highlightsFirst', {
          get: () => highlightsFirst,
          set: (value: boolean) => {
            highlightsFirst = value;
            placed.count += value ? 1 : 0;
          },
        });
      }
      original.setListPlacement(element, placement);
    }),
    endListPlacement: vi.fn(original.endListPlacement),
    hearListMatch: vi.fn(original.hearListMatch),
    listHoldsChoice: (element: Element) => heldChoice.value ?? original.listHoldsChoice(element),
    listShownHighlight: (element: Element) => shownHighlight.value ?? original.listShownHighlight(element),
  };
});

const DEFAULT_ITEM_OFFSETS = [0, 40, 80, 120, 160, 200, 240, 280, 320, 360];

const handles: TwinHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  heldChoice.value = null;
  shownHighlight.value = null;
  // jsdom has neither, so a title that needs one brings its own.
  Reflect.deleteProperty(document, 'elementFromPoint');
  Reflect.deleteProperty(document, 'elementsFromPoint');
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function stubScroller(
  node: HTMLElement,
  geometry: { scrollHeight: number; clientHeight: number },
  readScrollTop: () => number,
  onScrollTopChange: (value: number) => void,
): void {
  Object.defineProperty(node, 'scrollTop', { configurable: true, get: readScrollTop, set: onScrollTopChange });
  Object.defineProperty(node, 'scrollHeight', { value: geometry.scrollHeight, configurable: true });
  Object.defineProperty(node, 'clientHeight', { value: geometry.clientHeight, configurable: true });
}

function stubItem(node: HTMLElement, offsetTop: number, offsetHeight: number): void {
  Object.defineProperty(node, 'offsetTop', { value: offsetTop, configurable: true });
  Object.defineProperty(node, 'offsetHeight', { value: offsetHeight, configurable: true });
}

function hoverArrow(arrow: HTMLElement, direction: 'up' | 'down'): void {
  arrow.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 0, movementY: direction === 'down' ? 1 : -1 } as MouseEventInit));
}

function mouseMove(arrow: HTMLElement, movementX: number, movementY: number): void {
  arrow.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX, movementY } as MouseEventInit));
}

function advanceTimers(ms: number): void {
  vi.advanceTimersByTime(ms);
}

interface Rendered {
  upArrow: HTMLElement;
  downArrow: HTMLElement;
  getScrollTop(): number;
  getScrollWrites(): number;
}

// The parts' DOM: an open, kept-mounted select placed against its trigger (`alignItemWithTrigger={false}`), the
// positioner's handle first, then each arrow's handle naming the positioner (the order the parts attach in).
function renderSelect(options: {
  withList: boolean;
  withItems?: boolean;
  initialScrollTop: number;
  scrollHeight?: number;
  clientHeight?: number;
  itemOffsets?: number[];
  itemHeight?: number;
}): Rendered {
  const { withList, withItems = true, initialScrollTop, scrollHeight = 400, clientHeight = 200, itemOffsets = DEFAULT_ITEM_OFFSETS, itemHeight = 40 } = options;
  let scrollTop = initialScrollTop;
  let scrollWrites = 0;

  const trigger = document.createElement('button');
  const positioner = document.createElement('div');
  const popup = document.createElement('div');
  const upArrow = document.createElement('div');
  const downArrow = document.createElement('div');
  const list = withList ? document.createElement('div') : null;
  const scroller = list ?? popup;
  stubScroller(scroller, { scrollHeight, clientHeight }, () => scrollTop, (value) => {
    scrollWrites += 1;
    scrollTop = value;
  });
  popup.append(upArrow);
  if (list) {
    popup.append(list);
  }
  if (withItems) {
    itemOffsets.forEach((offsetTop, index) => {
      const item = document.createElement('div');
      item.setAttribute('role', 'option');
      item.id = `item-${index}`;
      item.textContent = `Item ${index}`;
      stubItem(item, offsetTop, itemHeight);
      scroller.append(item);
    });
  }
  popup.append(downArrow);
  positioner.append(popup);
  document.body.append(trigger, positioner);
  // collapseArrows: the arrows' own height does not shift the visible edge.
  Object.defineProperty(downArrow, 'offsetHeight', { value: 0, configurable: true });
  Object.defineProperty(upArrow, 'offsetHeight', { value: 0, configurable: true });

  const references = list ? [trigger, popup, list] : [trigger, popup];
  handles.push(
    attach(
      positioner,
      JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1, list: list ? 2 : null }),
      createFakeTwin().twin,
      references,
    ),
  );
  handles.push(attach(upArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'up', positioner: 0 }), createFakeTwin().twin, [positioner]));
  handles.push(attach(downArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'down', positioner: 0 }), createFakeTwin().twin, [positioner]));
  return { upArrow, downArrow, getScrollTop: () => scrollTop, getScrollWrites: () => scrollWrites };
}

describe('<Select.ScrollArrow />', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it.each([
    {
      name: 'down arrow snaps hover scrolling to the true bottom when the remaining space is fractional',
      direction: 'down' as const,
      initialScrollTop: 19.5,
      scrollHeight: 100.5,
      clientHeight: 60,
      itemOffsets: [0, 40, 80],
      itemHeight: 20,
      expected: 40.5,
    },
    {
      name: 'down arrow keeps advancing when the next item bottom is fractionally within the visible bottom',
      direction: 'down' as const,
      initialScrollTop: 71.81818389892578,
      scrollHeight: 598,
      clientHeight: 440,
      itemOffsets: [32, 64, 96, 128, 160, 192, 224, 256, 336, 368, 400, 432, 448, 480, 512, 544],
      itemHeight: 32,
      expected: 104,
    },
    {
      name: 'down arrow scrolls to the bottom when trailing content extends past the last item',
      direction: 'down' as const,
      initialScrollTop: 390,
      scrollHeight: 600,
      clientHeight: 200,
      itemOffsets: DEFAULT_ITEM_OFFSETS,
      itemHeight: 40,
      expected: 400,
    },
    {
      name: 'up arrow keeps advancing when the previous item top is fractionally within the visible top',
      direction: 'up' as const,
      initialScrollTop: 72.18181610107422,
      scrollHeight: 598,
      clientHeight: 440,
      itemOffsets: [32, 71.5, 110, 142],
      itemHeight: 32,
      expected: 32,
    },
    {
      name: 'up arrow scrolls to the very top when no earlier item remains to land on',
      direction: 'up' as const,
      initialScrollTop: 100,
      scrollHeight: 600,
      clientHeight: 200,
      itemOffsets: [300, 340, 380],
      itemHeight: 40,
      expected: 0,
    },
  ])('$name', ({ direction, expected, ...geometry }) => {
    const { downArrow, upArrow, getScrollTop } = renderSelect({ withList: true, ...geometry });

    hoverArrow(direction === 'down' ? downArrow : upArrow, direction);
    advanceTimers(40);

    expect(getScrollTop()).toBe(expected);
  });

  it('does not start auto-scrolling for a mouse move that did not move the pointer', () => {
    const { downArrow, getScrollTop } = renderSelect({ withList: true, initialScrollTop: 0 });

    mouseMove(downArrow, 0, 0);
    advanceTimers(400);

    expect(getScrollTop()).toBe(0);
  });

  it('does not let continuous pointer movement postpone the scheduled scroll', () => {
    const { downArrow, getScrollTop } = renderSelect({ withList: true, initialScrollTop: 0 });

    mouseMove(downArrow, 0, 1);
    advanceTimers(30);
    mouseMove(downArrow, 1, 1);
    advanceTimers(15);

    expect(getScrollTop()).toBe(40);
  });

  it('stops auto-scrolling once the pointer leaves the arrow', () => {
    const { downArrow, getScrollTop } = renderSelect({ withList: true, initialScrollTop: 0 });

    hoverArrow(downArrow, 'down');
    advanceTimers(40);
    expect(getScrollTop()).toBe(40);

    downArrow.dispatchEvent(new MouseEvent('mouseleave'));
    advanceTimers(400);
    expect(getScrollTop()).toBe(40);
  });

  it('snaps a sub-pixel offset to the exact top edge and then stops scrolling', () => {
    const { upArrow, getScrollTop, getScrollWrites } = renderSelect({ withList: true, initialScrollTop: 0.4 });

    hoverArrow(upArrow, 'up');
    advanceTimers(40);
    expect(getScrollTop()).toBe(0);

    const writesAtEdge = getScrollWrites();
    advanceTimers(400);
    expect(getScrollTop()).toBe(0);
    expect(getScrollWrites()).toBe(writesAtEdge);
  });

  it('scrolls the popup itself when no Select.List is rendered', () => {
    const { downArrow, getScrollTop } = renderSelect({ withList: false, initialScrollTop: 0 });

    hoverArrow(downArrow, 'down');
    advanceTimers(40);

    expect(getScrollTop()).toBe(40);
  });

  it.each(['up' as const, 'down' as const])('reflects scrollability on the %s arrow when the popup has no registered items', (direction) => {
    const { downArrow, upArrow } = renderSelect({ withList: false, withItems: false, initialScrollTop: 100 });
    const arrow = direction === 'down' ? downArrow : upArrow;

    hoverArrow(arrow, direction);
    advanceTimers(40);

    expect(arrow.hasAttribute('data-visible')).toBe(true);
  });

  it('hides the arrow when an item-less popup is already scrolled to its edge', () => {
    const { downArrow } = renderSelect({ withList: false, withItems: false, initialScrollTop: 200 });

    hoverArrow(downArrow, 'down');
    advanceTimers(40);

    expect(downArrow.hasAttribute('data-visible')).toBe(false);
  });

  it('ignores pointer interaction when the arrow has no scrollable popup', () => {
    const positioner = document.createElement('div');
    const downArrow = document.createElement('div');
    positioner.append(downArrow);
    document.body.append(positioner);
    handles.push(attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true }), createFakeTwin().twin));
    handles.push(attach(downArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'down', positioner: 0 }), createFakeTwin().twin, [positioner]));

    hoverArrow(downArrow, 'down');

    expect(() => advanceTimers(400)).not.toThrow();
  });
});

describe('select module: the scroll arrows geometry (port titles)', () => {
  it('reports both arrows visible in the middle of a scroller and snaps within 1px of an edge (SEL-STA-29)', () => {
    const scroller = document.createElement('div');
    let scrollTop = 100;
    stubScroller(scroller, { scrollHeight: 400, clientHeight: 200 }, () => scrollTop, (value) => {
      scrollTop = value;
    });
    expect(getArrowVisibility(scroller)).toEqual({ up: true, down: true });
    scrollTop = 199.5;
    expect(getArrowVisibility(scroller)).toEqual({ up: true, down: false });
    scrollTop = 0.5;
    expect(getArrowVisibility(scroller)).toEqual({ up: false, down: true });
  });

  it('steps one item down past the last visible one, and to the maximum when none follows (SEL-PTR-17)', () => {
    const items = DEFAULT_ITEM_OFFSETS.map((offsetTop) => {
      const item = document.createElement('div');
      stubItem(item, offsetTop, 40);
      return item;
    });
    expect(getTargetScrollTop(items, false, 0, 200, 0, 200)).toBe(40);
    expect(getTargetScrollTop(items, true, 80, 200, 0, 200)).toBe(40);
    expect(getTargetScrollTop(items.slice(0, 1), false, 0, 200, 0, 200)).toBe(200);
  });
});

describe('select module: aligned placement (port titles)', () => {
  // DP1 (a) of M5 track 9 (settled by the orchestrator 2026-11-04): the `positioning` layer stands down to
  // `position: fixed` (positioning.test.ts); the aligned band holds only the placement the steps compute.
  it('writes only the placement in the aligned band, over the anchored layer, and clears it after (SEL-POS-07)', () => {
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    popup.style.border = '0px solid';
    positioner.append(popup);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 240, 180, 120);
    // The `positioning` layer as it stands while told aligned.
    const anchored = styleWriter(positioner).layer('positioning');
    anchored.set('position', 'fixed');

    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, trigger: 0, popup: 1 };
    const handle = attach(positioner, JSON.stringify(options), createFakeTwin().twin, [trigger, popup]);
    handles.push(handle);

    // A list that does not scroll is top-positioned: the remaining viewport below the trigger's top sets its top.
    expect(positioner.style.position).toBe('fixed');
    expect(positioner.style.transform).toBe('');
    expect(positioner.style.left).toBe('100px');
    expect(positioner.style.top).toBe('190px');
    expect(positioner.style.bottom).toBe('');

    handle.update(JSON.stringify({ ...options, open: false, mounted: false }), [trigger, popup]);
    expect(positioner.style.position).toBe('fixed');
    expect(positioner.style.left).toBe('');
    expect(positioner.style.top).toBe('');
    expect(positioner.style.bottom).toBe('');
  });

  // Interim review F3 (M5 track 9): Base UI's placement effect runs on `open`, the elements, the latch, the List,
  // `highlightItemOnHover`, the direction and `isPositioned` (select/popup/SelectPopup.tsx:407-419), not on the items or
  // their texts. Port deviation: a text the placement found missing that registers later re-places once (the port's texts
  // register after its first pass can run).
  // An item renders its id, which the order report C# joined names (`firstItemId`).
  function option(text: string): HTMLElement {
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    item.id = text.toLowerCase().replace(/\s+/g, '-');
    item.textContent = text;
    return item;
  }

  function alignedPlacement(items: string[] = [], overrides: Record<string, unknown> = {}, synchronous = false) {
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    popup.append(...items.map(option));
    positioner.append(popup);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 240, 180, 120);
    const fake = createFakeTwin({ synchronous });
    // C# has joined the order report of the rendered items, unless `overrides` says otherwise.
    const firstItemId = items.length > 0 ? option(items[0]!).id : null;
    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, highlightItemOnHover: true, trigger: 0, popup: 1, selectedTextId: 'text-a', firstItemId, ...overrides };
    // The trigger as C# renders it (SEL-DOM-04).
    trigger.toggleAttribute('data-placeholder', overrides['hasSelectedValue'] !== true);
    const placements = countPlacements();
    const handle = attach(positioner, JSON.stringify(options), fake.twin, [trigger, popup]);
    handles.push(handle);
    const update = (next: Record<string, unknown>) => handle.update(JSON.stringify({ ...options, ...next }), [trigger, popup]);
    return { positioner, popup, placements, update };
  }

  // The 1.0.0 readiness work, 2026-12-17: the `positioning` handle waits, hidden, where C# rendered the popup as placed over
  // its trigger (positioning.test.ts). Options of the closed popup can come after the render that opened it.
  it('port: tells the Positioner when an open is not placed over the trigger, and nothing while the popup is closed', () => {
    vi.mocked(setAligned).mockClear();
    const { positioner, update } = alignedPlacement([], { open: false, mounted: false });
    expect(vi.mocked(setAligned)).not.toHaveBeenCalled();
    update({ open: true, mounted: true, touchOpened: true });
    expect(vi.mocked(setAligned).mock.calls).toEqual([[positioner, false]]);
  });

  // SEL-POS-10 (ADR 04 Amendments 2026-12-24): what the list's held keys wait for.
  describe('port: the first highlight of the list', () => {
    const text = document.createElement('span');
    const aligned = (overrides: Record<string, unknown> = {}, synchronous = false) => {
      vi.mocked(setListPlacement).mockClear();
      vi.mocked(endListPlacement).mockClear();
      const placed = alignedPlacement(['Item 0', 'Item 1'], { highlightItemOnHover: true, selectedTextId: null, firstTextId: 'text-a', ...overrides }, synchronous);
      const placement = vi.mocked(setListPlacement).mock.calls[0]?.[1] ?? null;
      return { ...placed, state: () => [placement?.awaited(), placement?.highlightsFirst, vi.mocked(endListPlacement).mock.calls.length > 0] };
    };

    beforeEach(() => {
      text.id = 'text-a';
      document.body.append(text);
    });

    it.each([['Server', false], ['WebAssembly', true]])('waits for the placement over the trigger, which makes it, on %s', (_, synchronous) => {
      const { update, placements, state } = aligned({ firstItemId: null }, synchronous);
      expect([placements(), ...state()]).toEqual([0, true, false, false]);

      update({ firstItemId: 'item-0' });
      expect([placements(), ...state()]).toEqual([1, false, true, true]);
      update({ open: false, mounted: false });
      expect(state().slice(0, 2)).toEqual([false, false]);
    });

    it.each<[string, Record<string, unknown>]>([
      ['a touch opened', { touchOpened: true }],
      ['the application places beside its trigger', { alignItemWithTrigger: false }],
      ['highlights nothing on hover', { highlightItemOnHover: false }],
    ])('does not wait in a popup that %s', (_, overrides) => {
      const { state } = aligned(overrides);
      expect(state()).toEqual([false, false, true]);
    });

    it('does not wait once the placement fell back beside the trigger', () => {
      const { update, state } = aligned({ firstItemId: null });
      document.querySelector('button')!.getBoundingClientRect = () => new DOMRect(100, 10, 160, 40);
      update({ firstItemId: 'item-0' });
      expect(state()).toEqual([false, false, true]);
    });
  });

  // The 1.0.0 readiness work, 2026-12-17: on Server C#'s options of a reopen come a round trip after the render that shows it,
  // and the popup stood against its trigger until then.
  describe('port: a popup that stayed mounted and opens again', () => {
    const closed = { open: false, mounted: false };

    /** Opens, closes and shows the popup again as C#'s renders do, with C#'s options of the open still to come. */
    async function reopened(press?: () => void) {
      const placement = alignedPlacement(['Item 0', 'Item 1']);
      const { positioner, update } = placement;
      const trigger = document.querySelector('button')!;
      handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), createFakeTwin().twin, []));
      const render = async (open: boolean) => {
        positioner.toggleAttribute('data-open', open);
        positioner.hidden = !open;
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await render(true);
      await render(false);
      update(closed);
      expect([placement.placements(), positioner.style.left]).toEqual([1, '']);
      press?.();
      await render(true);
      return { ...placement, trigger, render };
    }

    it('is placed when the page shows it, and C#\'s options of the open then change nothing', async () => {
      const { positioner, placements, update } = await reopened();
      expect([placements(), positioner.style.left]).toEqual([2, '100px']);

      // Options of the closed popup can come after the render that opened it.
      update({ ...closed, itemsRevision: 1 });
      update({ itemsRevision: 1 });
      expect([placements(), positioner.style.left]).toEqual([2, '100px']);
    });

    it('is placed again when C#\'s options of the open name another text', async () => {
      const { placements, update } = await reopened();
      update({ selectedTextId: 'text-b' });
      expect(placements()).toBe(3);
      update({ selectedTextId: 'text-c' });
      expect(placements()).toBe(3);
    });

    // Issue 548: code that changes the value in the step that opens the popup. The render that shows it shows the new value
    // too, while the texts C# sent before it are the old value's: the popup stood over the old item's text until C#'s
    // options of the open came, and moved.
    it('is held hidden when the render that shows it changes the selection, and placed once by C#\'s options of the open', async () => {
      const placement = alignedPlacement(['Item 0', 'Item 1', 'Item 2'], { hasSelectedValue: true });
      const { positioner, popup, placements, update } = placement;
      const trigger = document.querySelector('button')!;
      const [first, second, third] = Array.from(popup.querySelectorAll<HTMLElement>('[role="option"]'));
      const texts = [first!, second!, third!].map((item, index) => {
        const text = document.createElement('span');
        text.id = `text-${'abc'[index]}`;
        item.append(text);
        return text;
      });
      const render = async (open: boolean, selected: HTMLElement | null) => {
        for (const item of [first!, second!, third!]) {
          item.setAttribute('aria-selected', String(item === selected));
        }
        trigger.toggleAttribute('data-placeholder', selected === null);
        positioner.toggleAttribute('data-open', open);
        positioner.hidden = !open;
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await render(true, first!);
      await render(false, first!);
      update(closed);
      expect(placements()).toBe(1);

      // The selection the options name: placed at once.
      await render(true, first!);
      expect([placements(), positioner.style.opacity]).toEqual([2, '']);
      await render(false, first!);
      update(closed);

      for (const [selected, textId] of [
        [second!, texts[1]!.id],
        [null, null],
        [third!, texts[2]!.id],
      ] as const) {
        const before = placements();
        await render(true, selected);
        expect([placements() - before, positioner.style.opacity]).toEqual([0, '0']);
        update({ selectedTextId: textId, hasSelectedValue: selected !== null });
        expect([placements() - before, positioner.style.opacity]).toEqual([1, '']);
        await render(false, selected);
        update({ ...closed, selectedTextId: textId, hasSelectedValue: selected !== null });
      }
    });

    it('is left against its trigger for C# to decide when a touch opened it, and not after a key', async () => {
      const touch = () => document.querySelector('button')!.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
      const byTouch = await reopened(touch);
      expect([byTouch.placements(), byTouch.positioner.style.left]).toEqual([1, '']);
      byTouch.update({ touchOpened: true });
      expect(byTouch.placements()).toBe(1);

      document.body.replaceChildren();
      const byKey = await reopened(() => {
        touch();
        document.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      });
      expect(byKey.placements()).toBe(2);
    });

    // The review of 2026-12-17: a popup whose exit had just ended was measured while still hidden, and stood with no height.
    it('is placed after the other observers of that render have shown the popup', async () => {
      const { popup, positioner, trigger, render, update } = await reopened();
      await render(false);
      update(closed);
      popup.hidden = true;
      const measured: unknown[] = [];
      trigger.getBoundingClientRect = () => {
        measured.push(popup.hidden);
        return new DOMRect(100, 200, 160, 40);
      };
      const transitions = new MutationObserver(() => {
        popup.hidden = false;
      });
      transitions.observe(positioner, { attributes: true });
      await render(true);
      transitions.disconnect();
      expect(measured.length).toBeGreaterThan(0);
      expect(measured).not.toContain(true);
    });

    it('is not taken for a touch open after a press on the trigger of the open popup', async () => {
      const { positioner, trigger, placements, render, update } = await reopened();
      trigger.setAttribute('aria-expanded', 'true');
      trigger.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
      trigger.setAttribute('aria-expanded', 'false');
      await render(false);
      update(closed);
      await render(true);
      expect([placements(), positioner.style.left]).toEqual([3, '100px']);
    });

    it('lets its placement go when the page hides it, ahead of C#\'s options of the close', { tags: ['coverage'] }, async () => {
      const { positioner, render } = await reopened();
      await render(false);
      expect(positioner.style.left).toBe('');
    });
  });

  it('keeps the placement when the item map changes while open, clearing only the heights (SEL-POS-13)', () => {
    const { positioner, placements, update } = alignedPlacement();
    expect(placements()).toBe(1);
    update({ itemsRevision: 1 });
    expect(placements()).toBe(1);
    expect(positioner.style.height).toBe('');
  });

  // Issue 252 (SEL-POS-13, SEL-POS-11): on Server the items' registration reaches the Positioner a round trip after the
  // placement, as an item-map change; Base UI's map changes at mount, before its first pass and the placement, so its clear
  // removes nothing there. A change that reports the items the placement measured keeps the heights; a replacement clears
  // them.
  it('port: keeps the heights when the item map change reports the items the placement measured, and clears them for a replacement', () => {
    const { positioner, popup, placements, update } = alignedPlacement(['Item 0', 'Item 1']);
    expect(placements()).toBe(1);
    const placed = positioner.style.height;
    expect(placed).not.toBe('');

    update({ itemsRevision: 1 });
    expect(positioner.style.height).toBe(placed);

    popup.replaceChildren(...['Item 2', 'Item 3'].map(option));
    update({ itemsRevision: 2 });
    expect(positioner.style.height).toBe('');
    expect(placements()).toBe(1);
  });

  it('places again on a reopen during the exit (SEL-POS-07)', () => {
    const { placements, update } = alignedPlacement();
    update({ open: false, ending: true });
    update({ open: true, ending: false });
    expect(placements()).toBe(2);
  });

  it('keeps the placement when the selected text changes while open, and places once when a missing first text registers (SEL-POS-07)', () => {
    const { placements, update } = alignedPlacement();
    update({ selectedTextId: 'text-b' });
    expect(placements()).toBe(1);
    update({ selectedTextId: 'text-b', firstTextId: 'text-first' });
    expect(placements()).toBe(2);
  });

  // SEL-POS-07's port note of 2026-12-12 (the review of PR 539): C# resolves the texts against the order report it last
  // joined, which reaches it about a round trip after the first positioning pass. A placement before it showed the popup
  // without the item text and moved it when the texts arrived. An open's first placement now waits, hidden, for the update
  // whose report names the options rendered now, and places once with the texts it brings.
  it('port: holds an open\'s first placement hidden until C# has joined the rendered items, then places once', () => {
    vi.useFakeTimers();
    const { positioner, placements, update } = alignedPlacement(['Item 0', 'Item 1'], { firstItemId: null, selectedTextId: null });
    expect(placements()).toBe(0);
    expect(positioner.style.opacity).toBe('0');
    expect(positioner.style.pointerEvents).toBe('none');
    expect(positioner.style.height).toBe('');

    // An earlier open's report: its first item is not rendered now.
    update({ firstItemId: 'item-9', selectedTextId: 'text-stale' });
    expect(placements()).toBe(0);
    expect(positioner.style.opacity).toBe('0');

    update({ firstItemId: 'item-0', firstTextId: 'text-first' });
    expect(placements()).toBe(1);
    expect(positioner.style.opacity).toBe('');
    expect(positioner.style.pointerEvents).toBe('');
    expect(positioner.style.height).not.toBe('');

    vi.advanceTimersByTime(FIRST_PLACEMENT_WAIT_MS);
    expect(placements()).toBe(1);
  });

  // The bound ends a wait that has gone wrong (an order report that never comes): the placement runs with the texts C# has,
  // and the next open waits again.
  it('port: places an open\'s first placement once the wait for the rendered items runs out, and holds the next open again', () => {
    vi.useFakeTimers();
    const { positioner, placements, update } = alignedPlacement(['Item 0', 'Item 1'], { firstItemId: null });
    vi.advanceTimersByTime(FIRST_PLACEMENT_WAIT_MS - 1);
    expect(placements()).toBe(0);
    expect(positioner.style.opacity).toBe('0');

    vi.advanceTimersByTime(1);
    expect(placements()).toBe(1);
    expect(positioner.style.opacity).toBe('');

    update({ open: false, mounted: false });
    update({});
    expect(placements()).toBe(1);
    expect(positioner.style.opacity).toBe('0');
    vi.advanceTimersByTime(FIRST_PLACEMENT_WAIT_MS);
    expect(placements()).toBe(2);
  });

  // Only an open's first placement waits: a later one moves a popup already shown, as the deviation above does. A
  // coverage port: the base never holds a placement, so the title guards the hold's scope.
  it('port: does not hold a placement within the open for items C# has not joined', { tags: ['coverage'] }, () => {
    const { positioner, popup, placements, update } = alignedPlacement(['Item 0', 'Item 1']);
    expect(placements()).toBe(1);

    popup.replaceChildren(...['Item 2', 'Item 3'].map(option));
    update({ itemsRevision: 1, firstTextId: 'text-first' });
    expect(placements()).toBe(2);
    expect(positioner.style.opacity).toBe('');
  });

  // Issue 252 (SEL-POS-09, M6 track 3): with the heights kept through the items' registration (the title above), a
  // re-placement within the open, here for a first text that registers late, measures from cleared heights, as Base UI's
  // re-run does after its map change cleared them.
  it('port: a re-placement within the open measures with the heights already cleared', () => {
    const { positioner, popup, placements, update } = alignedPlacement(['Item 0', 'Item 1']);
    expect(placements()).toBe(1);
    expect(positioner.style.height).not.toBe('');
    const measured: Array<{ positioner: string; popup: string }> = [];
    const rect = positioner.getBoundingClientRect;
    positioner.getBoundingClientRect = () => {
      measured.push({ positioner: positioner.style.height, popup: popup.style.height });
      return rect();
    };

    update({ selectedTextId: 'text-b', firstTextId: 'text-first' });

    expect(placements()).toBe(2);
    expect(measured[0]).toEqual({ positioner: '', popup: '' });
  });

  // Interim review F1 (b) (M5 track 9): the first attempt found no Popup, and the Positioner was already positioned, so
  // no pass calls back again (anchor tracking is off while aligned): the update that brings the Popup asks again.
  it('places once the Popup arrives after a first attempt that found none (SEL-POS-07)', () => {
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    positioner.append(popup);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 240, 180, 120);
    const fake = createFakeTwin();
    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, highlightItemOnHover: true, trigger: 0 };
    const placements = countPlacements();
    const handle = attach(positioner, JSON.stringify(options), fake.twin, [trigger]);
    handles.push(handle);
    expect(placements()).toBe(0);

    handle.update(JSON.stringify({ ...options, popup: 1 }), [trigger, popup]);
    expect(placements()).toBe(1);
    expect(positioner.style.top).toBe('190px');
  });

  // Interim review F2 (M5 track 9): Base UI derives the layout from the List on every render (SelectPopup.tsx:457-458,
  // SelectList.tsx:38-40), so a List that arrives after the placement started takes the functional styles from the Popup.
  it('moves the aligned layout to a List that arrives after the placement started (SEL-DOM-27, SEL-DOM-32)', () => {
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const list = document.createElement('div');
    positioner.append(popup);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 240, 180, 120);

    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, trigger: 0, popup: 1 };
    const handle = attach(positioner, JSON.stringify(options), createFakeTwin().twin, [trigger, popup]);
    handles.push(handle);
    expect(popup.style.overflowY).toBe('auto');

    popup.append(list);
    handle.update(JSON.stringify({ ...options, list: 2 }), [trigger, popup, list]);

    expect([list.style.position, list.style.maxHeight, list.style.overflowX, list.style.overflowY]).toEqual(['relative', '100%', 'hidden', 'auto']);
    expect(popup.style.height).toBe('100%');
    expect([popup.style.position, popup.style.maxHeight, popup.style.overflowX, popup.style.overflowY]).toEqual(['', '', '', '']);
  });

  // Interim review F4 (M5 track 9): the fallback holds until the unmount, as Base UI's state does
  // (select/positioner/SelectPositioner.tsx:70-82), so an update sent before C# latched it re-runs nothing.
  it('falls back once and holds it until the unmount, whatever an update still in flight says (SEL-POS-04)', () => {
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    positioner.append(popup);
    document.body.append(trigger, positioner);
    // Within 20 px of the viewport's top edge: the collision fallback.
    trigger.getBoundingClientRect = () => new DOMRect(100, 10, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 50, 180, 120);

    const fake = createFakeTwin();
    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, highlightItemOnHover: true, trigger: 0, popup: 1 };
    const placements = countPlacements();
    const handle = attach(positioner, JSON.stringify(options), fake.twin, [trigger, popup]);
    handles.push(handle);
    const fallbacks = () => fake.reports.filter((report) => report.method === 'OnAlignedChange').length;
    expect(fallbacks()).toBe(1);

    // An update C# sent before it latched the fallback.
    handle.update(JSON.stringify({ ...options, highlightItemOnHover: false }), [trigger, popup]);
    expect(fallbacks()).toBe(1);

    // The next session is aligned again.
    handle.update(JSON.stringify({ ...options, open: false, mounted: false }), [trigger, popup]);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    handle.update(JSON.stringify(options), [trigger, popup]);
    expect(fallbacks()).toBe(1);
    expect(placements()).toBe(1);
  });

  // SEL-POS-04 (SelectPopup.tsx's `isPinchZoomed`): WebKit alone reports rects of the pinched page.
  it.each([
    { webkit: true, scale: 2, fallbacks: 1 },
    { webkit: true, scale: 1, fallbacks: 0 },
    { webkit: false, scale: 2, fallbacks: 0 },
  ])('port: a pinch-zoomed page falls back on WebKit alone (webkit=$webkit, scale=$scale)', { tags: ['coverage'] }, async ({ webkit, scale, fallbacks }) => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit } } };
    });
    const module = await import('./select');
    vi.doUnmock('./platform');
    vi.stubGlobal('visualViewport', { scale });
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    positioner.append(popup);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(100, 200, 160, 40);
    positioner.getBoundingClientRect = () => new DOMRect(110, 240, 180, 120);

    const fake = createFakeTwin();
    const options = { part: POSITIONER_PART, open: true, mounted: true, alignItemWithTrigger: true, trigger: 0, popup: 1 };
    handles.push(module.attach(positioner, JSON.stringify(options), fake.twin, [trigger, popup]));

    expect(fake.reports.filter((report) => report.method === 'OnAlignedChange')).toHaveLength(fallbacks);
  });
});

describe('select module: attach order (port titles)', () => {
  // Interim review B2 (M5 track 9): a kept-mounted scroll arrow's handle can attach before the positioner's `select`
  // handle; the positioner adopts it when it attaches, so the arrow follows the list's scrolls from then on.
  it('links a scroll arrow that attached before its positioner, so a scroll updates its visibility (SEL-STA-29)', () => {
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const upArrow = document.createElement('div');
    let scrollTop = 0;
    stubScroller(popup, { scrollHeight: 400, clientHeight: 200 }, () => scrollTop, (value) => {
      scrollTop = value;
    });
    popup.append(upArrow);
    positioner.append(popup);
    document.body.append(trigger, positioner);

    handles.push(attach(upArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'up', positioner: 0 }), createFakeTwin().twin, [positioner]));
    handles.push(
      attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1 }), createFakeTwin().twin, [trigger, popup]),
    );

    scrollTop = 100;
    popup.dispatchEvent(new Event('scroll'));

    expect(upArrow.hasAttribute('data-visible')).toBe(true);
  });
});

describe('select module: the arrows on unmount (port titles)', () => {
  // SelectRoot.test.tsx "clears scroll arrow visibility when manually unmounted": the unmount resets both flags
  // (SelectRoot.tsx:206-214), and a kept arrow (the portal stays force-mounted) shows them while the popup is unmounted.
  it('clears the arrows on unmount and keeps them clear while unmounted (SEL-STA-29)', () => {
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const upArrow = document.createElement('div');
    const downArrow = document.createElement('div');
    let scrollTop = 0;
    stubScroller(popup, { scrollHeight: 400, clientHeight: 200 }, () => scrollTop, (value) => {
      scrollTop = value;
    });
    popup.append(upArrow, downArrow);
    positioner.append(popup);
    document.body.append(trigger, positioner);
    const options = { part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1 };
    const handle = attach(positioner, JSON.stringify(options), createFakeTwin().twin, [trigger, popup]);
    handles.push(handle);
    const up = attach(upArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'up', positioner: 0 }), createFakeTwin().twin, [positioner]);
    const down = attach(downArrow, JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'down', positioner: 0 }), createFakeTwin().twin, [positioner]);
    handles.push(up, down);
    scrollTop = 100;
    popup.dispatchEvent(new Event('scroll'));
    expect([upArrow.hasAttribute('data-visible'), downArrow.hasAttribute('data-visible')]).toEqual([true, true]);

    // The close keeps the popup mounted (`preventUnmountOnClose`), then the manual unmount.
    handle.update(JSON.stringify({ ...options, open: false }), [trigger, popup]);
    expect([upArrow.hasAttribute('data-visible'), downArrow.hasAttribute('data-visible')]).toEqual([true, true]);
    handle.update(JSON.stringify({ ...options, open: false, mounted: false }), [trigger, popup]);
    expect([upArrow.hasAttribute('data-visible'), downArrow.hasAttribute('data-visible')]).toEqual([false, false]);

    // The arrows' own re-render while unmounted writes nothing back.
    up.update(JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'up', positioner: 0 }), [positioner]);
    down.update(JSON.stringify({ part: SCROLL_ARROW_PART, direction: 'down', positioner: 0 }), [positioner]);
    expect([upArrow.hasAttribute('data-visible'), downArrow.hasAttribute('data-visible')]).toEqual([false, false]);
  });
});

describe('select module: the trigger (port titles)', () => {
  // Interim review F5 (M5 track 9): Base UI reads the positioner live on the release (SelectTrigger.tsx:186-191), so a
  // Positioner that mounted after the trigger's last update still holds the press: the open's batch mounts it, and the
  // trigger's after-render runs before the Positioner's.
  it('keeps a press open when it is released over a Positioner that mounted after the trigger last updated (SEL-PTR-04)', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const label = document.createElement('div');
    positioner.append(label);
    document.body.append(trigger, positioner);
    trigger.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), fake.twin, []));
    handles.push(attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true, trigger: 0 }), createFakeTwin().twin, [trigger]));

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    vi.advanceTimersByTime(0);
    label.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 300 }));

    expect(fake.reports.filter((report) => report.method === 'OnCancelOpen')).toEqual([]);
  });

  // The review of 0b50aeae, 2026-12-16: on Server a Tab right behind an Escape leaves from the popup while the Escape's close is
  // in flight. The trigger has no blur, the focus manager's close is dropped, and the field was never touched or validated.
  function blursBehindClose(reason: string, outcome: 'commits' | 'is canceled', focusOn: 'next' | 'trigger'): { blurs: number; replays: number } {
    const popup = createPopupHarness({ open: true });
    const trigger = document.createElement('button');
    const next = document.createElement('button');
    document.body.append(trigger, next);
    popup.attachSession();
    popup.attachTrigger(trigger);
    popup.setReference(trigger);
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: true }), fake.twin, []));
    const session = getSession(popup.token)!;
    const release = claimSessionClose(session, reason)!;

    const replayed = vi.fn();
    noteDroppedClose(session, replayed, true);
    (focusOn === 'next' ? next : trigger).focus();
    if (outcome === 'commits') {
      popup.setOpen(false, reason);
    } else {
      release(false);
    }

    return { blurs: fake.reports.filter((report) => report.method === 'OnTriggerBlur').length, replays: replayed.mock.calls.length };
  }

  it('port: the field hears of a focus that left the popup behind an Escape once that close commits', () => {
    expect(blursBehindClose('escape-key', 'commits', 'next')).toEqual({ blurs: 1, replays: 0 });
  });

  it('port: the field hears of no blur behind a close when the focus is back, the close is canceled or it tells the field itself', { tags: ['coverage'] }, () => {
    expect(blursBehindClose('escape-key', 'commits', 'trigger')).toEqual({ blurs: 0, replays: 0 });
    expect(blursBehindClose('escape-key', 'is canceled', 'next')).toEqual({ blurs: 0, replays: 1 });
    expect(blursBehindClose('outside-press', 'commits', 'next')).toEqual({ blurs: 0, replays: 0 });
  });

  // The review of 72d543a6, 2026-12-16: the focus manager also hears the trigger's own focus-out.
  async function blursOfTabBehindClose(from: 'popup' | 'trigger'): Promise<unknown[]> {
    const popup = createPopupHarness({ open: true });
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    const next = document.createElement('button');
    const floating = document.createElement('div');
    floating.setAttribute('data-open', '');
    floating.tabIndex = -1;
    document.body.append(trigger, next, floating);
    popup.attachSession();
    popup.attachTrigger(trigger);
    popup.setReference(trigger);
    popup.attachFloating(floating);
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: true, positioner: 0 }), fake.twin, [floating]));
    trigger.focus();
    handles.push(attachFocusManager(floating, JSON.stringify({ modal: false, sessionToken: popup.token, domReferenceId: 'trigger', treatPopupAsFloatingElement: true }), createFakeTwin().twin));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
    await settle();
    (from === 'popup' ? floating : trigger).focus();
    await settle();
    const before = fake.reports.length;

    claimSessionClose(getSession(popup.token)!, 'escape-key');
    next.focus();
    await settle();
    floating.removeAttribute('data-open');
    popup.setOpen(false, 'escape-key');
    await settle();

    return fake.reports.slice(before).filter((report) => report.method === 'OnTriggerBlur').map((report) => report.payload);
  }

  it('port: the field hears once of a Tab from the popup behind a close that is under way', async () => {
    expect(await blursOfTabBehindClose('popup')).toEqual([{ intoPopup: false }]);
  });

  it('port: the field hears once of a Tab from the trigger behind a close that is under way', { tags: ['coverage'] }, async () => {
    expect(await blursOfTabBehindClose('trigger')).toEqual([{ intoPopup: false }]);
  });
});

describe('select module: press and release (port titles)', () => {
  // Interim review F10 (M5 track 9): the brief's port titles for the release gates, the drag and the trigger's slip.
  function pointer(type: string, init: { pointerType: string; buttons?: number; movementY?: number }): MouseEvent {
    const event = new MouseEvent(type, { bubbles: true, buttons: init.buttons ?? 0 });
    Object.defineProperty(event, 'pointerType', { value: init.pointerType });
    Object.defineProperty(event, 'movementY', { value: init.movementY ?? 0 });
    return event;
  }

  function openPositioner() {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const item = (label: string, selected: boolean): HTMLElement => {
      const element = document.createElement('div');
      element.setAttribute('role', 'option');
      element.setAttribute('aria-selected', String(selected));
      element.id = `item-${label}`;
      popup.append(element);
      return element;
    };
    const items: [HTMLElement, HTMLElement, HTMLElement] = [item('one', true), item('two', false), item('three', false)];
    positioner.append(popup);
    document.body.append(trigger, positioner);
    const fake = createFakeTwin();
    const options = { part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1 };
    const handle = attach(positioner, JSON.stringify(options), fake.twin, [trigger, popup]);
    handles.push(handle);
    const activations = () => fake.reports.filter((report) => report.method === 'OnActivate').length;
    return { trigger, items, handle, options, activations, references: [trigger, popup] };
  }

  it('keeps a release on an item from selecting until 400 ms after the open, and resets on the close (SEL-PTR-05, SEL-PTR-07)', () => {
    const { items, handle, options, activations, references } = openPositioner();
    vi.advanceTimersByTime(399);
    items[1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(0);

    vi.advanceTimersByTime(1);
    items[1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(1);

    handle.update(JSON.stringify({ ...options, open: false }), references);
    handle.update(JSON.stringify(options), references);
    items[2].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(1);
  });

  it('lets a release on an unselected item select early once the held pointer moved 8 px over items, but not the selected one (SEL-PTR-06)', () => {
    const { items, activations } = openPositioner();
    items[1].dispatchEvent(pointer('pointermove', { pointerType: 'mouse', buttons: 1, movementY: 4 }));
    items[1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(0);

    items[1].dispatchEvent(pointer('pointermove', { pointerType: 'mouse', buttons: 1, movementY: 4 }));
    items[0].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(0);
    items[2].dispatchEvent(pointer('pointermove', { pointerType: 'mouse', buttons: 1, movementY: 8 }));
    items[2].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(1);
  });

  it('ignores a release on an item the press started on, or that a touch reached (SEL-PTR-09, SEL-PTR-22)', () => {
    const { items, activations } = openPositioner();
    vi.advanceTimersByTime(400);
    items[1].dispatchEvent(pointer('pointerdown', { pointerType: 'mouse', buttons: 1 }));
    items[1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    items[2].dispatchEvent(pointer('pointerover', { pointerType: 'touch' }));
    items[2].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(activations()).toBe(0);
  });

  it('keeps a press open when it is released within 5 px of the trigger, and cancels it beyond (SEL-PTR-04)', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.getBoundingClientRect = () => new DOMRect(100, 100, 100, 40);
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), fake.twin, []));
    const cancels = () => fake.reports.filter((report) => report.method === 'OnCancelOpen').length;

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    vi.advanceTimersByTime(0);
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 204, clientY: 120 }));
    expect(cancels()).toBe(0);

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    vi.advanceTimersByTime(0);
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 206, clientY: 120 }));
    expect(cancels()).toBe(1);
  });

  // 2026-12-24: the release of a press on the form's button took back the open of a list that still held an Enter, and the choice with it.
  it('port: a release that cancels the open waits behind the keys the opening list holds', () => {
    vi.useFakeTimers();
    const popup = createPopupHarness();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.getBoundingClientRect = () => new DOMRect(100, 100, 100, 40);
    popup.attachSession();
    popup.attachTrigger(trigger);
    const kept: (() => void)[] = [];
    getSession(popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] = (_to: Element | null, close: () => void) => kept.push(close) > 0;
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), fake.twin, []));
    const cancels = () => fake.reported('OnCancelOpen').length;

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    vi.advanceTimersByTime(0);
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 120 }));
    expect([cancels(), kept.length]).toEqual([0, 1]);
    kept[0]!();
    expect(cancels()).toBe(1);
  });

  // ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": a held press is made again with its release in one task, so the
  // listener for that release heard the next one on the page instead, and asked to take the open back.
  it('port: on Server a press made again, released already, waits for no release', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), fake.twin, []));
    trigger.dispatchEvent(madeAgain(new MouseEvent('mousedown', { bubbles: true })));
    trigger.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    vi.advanceTimersByTime(0);
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 120 }));
    expect(fake.reported('OnCancelOpen')).toEqual([]);
  });
});

// The owner's list of 2026-12-24, group 2 (ADR 04 Amendments 2026-12-24, "a submission waits for the value a Select posts"): in Base UI
// the hidden input has the value once the choice is made. On Server C# makes it a round trip later, and the form sent the one from before.
describe('select module: a form submitted behind a choice (port titles)', () => {
  function city({ synchronous = false, outside = false } = {}) {
    const form = document.createElement('form');
    const trigger = document.createElement('button');
    trigger.type = 'button';
    const hidden = document.createElement('input');
    const submit = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    item.id = 'item-lima';
    popup.append(item);
    positioner.append(popup);
    form.append(hidden, submit);
    document.body.append(form, positioner);
    (outside ? document.body : form).append(trigger);
    const sent: string[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      sent.push(hidden.value);
    });
    const fake = createFakeTwin({ synchronous, handovers: ['OnActivating'] });
    const options = { part: TRIGGER_PART, open: true, ...(outside ? { value: 0 } : {}) };
    const handle = attach(trigger, JSON.stringify(options), fake.twin, [hidden]);
    handles.push(handle, attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1 }), fake.twin, [trigger, popup]));
    const answer = (activationAck: number) => handle.update(JSON.stringify({ ...options, open: false, activationAck }), [hidden]);
    return { trigger, hidden, submit, item, fake, sent, handle, answer, asked: () => fake.reported<{ number: number }>('OnValueAwait').map(({ number }) => number) };
  }

  it.each([['its own form', false], ['the form the root names', true]])('port: on Server %s waits for the answer to the question behind the choice', async (_, outside) => {
    const { hidden, submit, item, fake, sent, answer, asked } = city({ outside });
    item.click();
    expect(fake.reports.map((report) => report.method)).toEqual(['OnActivate', 'OnValueAwait']);
    submit.click();
    answer(asked()[0]! - 1);
    expect(sent).toEqual([]);

    hidden.value = 'Lima';
    answer(asked()[0]!);
    await vi.waitFor(() => expect(sent).toEqual(['Lima']));
  });

  it('port: on Server the form waits for a letter that chose on the closed trigger too', async () => {
    vi.mocked(hearListMatch).mockClear();
    const { trigger, hidden, submit, sent, answer, asked } = city();
    const [element, heard] = vi.mocked(hearListMatch).mock.calls[0]!;
    expect(element).toBe(trigger);
    heard!({ received: false });
    submit.click();
    expect(sent).toEqual([]);
    hidden.value = 'Oslo';
    answer(asked()[0]!);
    await vi.waitFor(() => expect(sent).toEqual(['Oslo']));
  });

  it('port: on Server the form waits no longer for a choice the connection took, nor for a Select that left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const lost = city();
    lost.item.click();
    lost.submit.click();
    await vi.advanceTimersByTimeAsync(30_000);
    const left = city();
    left.item.click();
    left.submit.click();
    expect([lost.sent, left.sent]).toEqual([[''], []]);
    left.handle.dispose();
    await vi.advanceTimersByTimeAsync(100);
    expect(left.sent).toEqual(['']);
  });

  it('port: on WebAssembly nothing is asked and nothing waits', { tags: ['coverage'] }, () => {
    const { submit, item, sent, asked } = city({ synchronous: true });
    item.click();
    submit.click();
    expect([asked(), sent]).toEqual([[], ['']]);
  });
});

// Issue 547 (select.md's port note of 2026-12-20 under SEL-KEY-08): in Base UI an Enter's choice commits inside its keydown, and
// a press right behind meets the closed list: the trigger opens it again, the page under the backdrop takes the focus, and the
// letters typed next go there. On Server the press waits for C#'s acknowledgement of the choice, with the keys behind it.
describe('select module: a press behind a choice made by a key (port titles)', () => {
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => queueMicrotask(resolve)));

  // The keys behind a press made again run a frame after it, and the module keeps them for the window: a title that ends sooner
  // would leave its frame to the next one.
  afterEach(async () => {
    vi.useRealTimers();
    await frame();
    await frame();
  });

  async function render(
    synchronous = false,
    { loseActivation = false, slow = false, byMouse = false, multiple = false, beforeChoice }: { loseActivation?: boolean; slow?: boolean; byMouse?: boolean; multiple?: boolean; beforeChoice?: (trigger: HTMLElement, popup: HTMLElement) => void } = {},
  ) {
    const trigger = document.createElement('button');
    const notes = document.createElement('input');
    const backdrop = document.createElement('div');
    backdrop.setAttribute('role', 'presentation');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    item.id = 'item-lima';
    item.tabIndex = -1;
    popup.append(item);
    if (multiple) {
      popup.setAttribute('aria-multiselectable', 'true');
    }
    positioner.append(popup);
    document.body.append(trigger, notes, backdrop, positioner);
    const fake = createFakeTwin({ synchronous, handovers: ['OnActivating'] });
    const options = { part: POSITIONER_PART, open: true, mounted: true, trigger: 0, popup: 1 };
    const references = [trigger, popup];
    const handle = attach(positioner, JSON.stringify(options), fake.twin, references);
    handles.push(handle);
    // What lies under the press once the popup has closed.
    let under: Element = trigger;
    const pointsAsked: number[] = [];
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => (pointsAsked.push(x), under) });
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [backdrop, under, document.body] });
    const heard: string[] = [];
    const named = new Map<Element, string>([[trigger, 'trigger'], [notes, 'notes'], [backdrop, 'backdrop'], [item, 'item']]);
    for (const [element, name] of named) {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'keydown']) {
        element.addEventListener(type, (event) => heard.push(`${name} ${type}${event instanceof KeyboardEvent ? ` ${event.key}` : ''}`));
      }
    }
    beforeChoice?.(trigger, popup);
    // The list's Enter on the highlighted item: a click no press made.
    item.focus();
    if (loseActivation || slow) {
      fake.line.set(slow ? 'slow' : 'down');
    }
    if (byMouse) {
      press(item);
    } else {
      item.click();
    }
    if (!slow) {
      fake.line.set('up');
    }
    // C#'s answer to the activation's report, which comes a round trip before the acknowledgement, unless the line lost it.
    await Promise.resolve();
    heard.length = 0;
    return {
      trigger,
      notes,
      backdrop,
      item,
      fake,
      heard,
      pointsAsked,
      putUnder: (element: Element) => {
        under = element;
      },
      acknowledge: (number: number, open = false) => handle.update(JSON.stringify({ ...options, open, activationAck: number }), references),
      leave: () => {
        handle.dispose();
        positioner.remove();
      },
    };
  }

  function press(target: Element, clientX = 20): void {
    const pointer = { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, clientX, clientY: 10 };
    target.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
    target.dispatchEvent(new MouseEvent('mousedown', { ...pointer, buttons: 1, detail: 1 }));
    target.dispatchEvent(new PointerEvent('pointerup', pointer));
    target.dispatchEvent(new MouseEvent('mouseup', { ...pointer, detail: 1 }));
    target.dispatchEvent(new MouseEvent('click', { ...pointer, detail: 1 }));
  }

  function type(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    target.dispatchEvent(new KeyboardEvent('keyup', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true }));
    return event;
  }

  it('port: on Server a press on the trigger right behind an Enter that chose waits for C#, then opens the list again with the letters after it', async () => {
    const { trigger, item, fake, heard, acknowledge } = await render();
    const [activation] = fake.reported<{ itemId: string; number: number }>('OnActivate');
    press(trigger);
    const letters = ['p', 'a'].map((key) => type(item, key));
    expect([heard, letters.map((event) => event.defaultPrevented)]).toEqual([[], [true, true]]);

    acknowledge(activation!.number);
    await frame();
    await frame();
    await Promise.resolve();
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click', 'trigger keydown p', 'trigger keydown a']);
    expect(document.activeElement).toBe(trigger);
  });

  // ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": both presses ran at once, and the keys after them.
  it('port: on Server a second press behind the choice comes after the keys before it, and waits for the list they open', async () => {
    const { trigger, notes, item, fake, heard, acknowledge } = await render();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => (x === 20 ? trigger : notes) });
    press(trigger);
    type(item, 'p');
    press(notes, 30);
    type(item, 'a');
    // The list the first press opens.
    shownHighlight.value = 'opening';
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    for (let i = 0; i < 4; i += 1) {
      await frame();
    }
    const events = (name: string): string[] => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((type) => `${name} ${type}`);
    expect(heard).toEqual([...events('trigger'), 'trigger keydown p']);

    shownHighlight.value = null;
    for (let i = 0; i < 3; i += 1) {
      await frame();
    }
    expect([heard.slice(6), notes.value]).toEqual([[...events('notes'), 'notes keydown a'], 'a']);
  });

  // The keys before a press can close a list again: Enter, Escape, or a Tab. In Base UI the press then meets what lay under the list, and
  // here the list the page still showed took it.
  it('port: on Server a press behind keys waits for the popup they close, until the page shows it closed', async () => {
    const { trigger, notes, item, fake, heard, acknowledge } = await render();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => (x === 20 ? trigger : notes) });
    const popup = createPopupHarness();
    const floating = document.createElement('div');
    floating.setAttribute('data-open', '');
    document.body.append(floating);
    popup.attachSession();
    popup.attachFloating(floating);
    popup.setOpen(true);
    const frames = async (): Promise<number> => {
      for (let i = 0; i < 4; i += 1) {
        await frame();
      }
      return heard.filter((event) => event.startsWith('notes')).length;
    };
    press(trigger);
    type(item, 'p');
    press(notes, 30);
    const answered = claimSessionClose(getSession(popup.token)!)!;
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    const whileAsked = await frames();
    popup.setOpen(false);
    popup.updateSession({ session: { ending: true } });
    answered(true);
    const whileShown = await frames();
    // A Tab leaves the popup through its focus guard, which passes the focus on some milliseconds later.
    const guard = document.createElement('span');
    guard.tabIndex = 0;
    guard.setAttribute('data-base-ui-focus-guard', '');
    document.body.append(guard);
    guard.focus();
    floating.removeAttribute('data-open');
    const whileOnGuard = await frames();
    guard.blur();

    expect([whileAsked, whileShown, whileOnGuard, await frames()]).toEqual([0, 0, 0, 5]);
    popup.dispose();
  });

  // Enter and Tab: the list shows for a round trip after the Tab that closed it, over its trigger. C# ignored the item, and the keys behind
  // the press opened the list the press was to open.
  it.each([
    ['meets what lies under it once it has closed', true, 'trigger'],
    ['chooses there when C# canceled the close', false, 'item'],
  ])('port: on Server a press on an item of a list whose close is on its way %s', async (_, closes, meets) => {
    const { item, fake, heard, acknowledge, putUnder } = await render();
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number, true);
    const popup = createPopupHarness();
    const floating = item.parentElement!;
    floating.setAttribute('data-open', '');
    popup.attachSession();
    popup.attachFloating(floating);
    popup.setOpen(true);
    const answered = claimSessionClose(getSession(popup.token)!)!;
    press(item);
    const atOnce = [...heard];
    if (closes) {
      popup.setOpen(false);
      floating.removeAttribute('data-open');
    } else {
      putUnder(item);
    }
    answered(closes);
    for (let i = 0; i < 4; i += 1) {
      await frame();
    }

    expect([atOnce, heard]).toEqual([[], ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((type) => `${meets} ${type}`)]);
    popup.dispose();
  });

  // On Server a list shows a round trip before its session hears of the open. Nothing closes it.
  it('port: on Server a press on an item of a list that shows before its session has heard of the open goes at once', { tags: ['coverage'] }, async () => {
    const { item, fake, heard, acknowledge } = await render();
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number, true);
    const popup = createPopupHarness();
    const floating = item.parentElement!;
    floating.setAttribute('data-open', '');
    popup.attachSession();
    popup.attachFloating(floating);

    press(item);

    expect(heard).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((type) => `item ${type}`));
    popup.dispose();
  });

  // The dialog Blazor shows while the connection is away takes the focus, and the list asks for its close. The person closed nothing, and still
  // sees the list once the dialog has gone.
  it('port: on Server a press on an item of a list that closes because the dialog of the lost connection took the focus goes at once', { tags: ['coverage'] }, async () => {
    const { item, fake, heard, acknowledge } = await render();
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number, true);
    const popup = createPopupHarness();
    const floating = item.parentElement!;
    floating.setAttribute('data-open', '');
    popup.attachSession();
    popup.attachFloating(floating);
    popup.setOpen(true);
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.id = 'components-reconnect-modal';
    dialog.open = true;
    dialog.tabIndex = -1;
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    claimSessionClose(getSession(popup.token)!);
    dialog.remove();

    press(item);

    expect(heard).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((type) => `item ${type}`));
    popup.dispose();
  });

  it('port: on Server a key pressed after the held press was made again, before the keys behind it ran, goes after them', async () => {
    const { trigger, item, fake, heard, acknowledge } = await render();
    press(trigger);
    type(item, 'p');
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    const late = type(trigger, 'a');
    expect([late.defaultPrevented, heard.slice(5)]).toEqual([true, []]);
    // The press is made again by the next frame at the latest, and the keys behind it run in the frame after it.
    await frame();
    await frame();
    await Promise.resolve();
    expect(heard.slice(5)).toEqual(['trigger keydown p', 'trigger keydown a']);
  });

  // The review of the grouped messages' fix, 2026-12-23: the press opens the list a frame after it was made again, and a letter
  // that came within that frame, with no key held before it, met the closed trigger, whose typeahead chose another item.
  it('port: on Server a letter pressed right after the held press was made again, with no key behind the press, waits for the list the press opens', async () => {
    const { trigger, fake, heard, acknowledge } = await render();
    press(trigger);
    let letters: KeyboardEvent[] = [];
    let heardAtOnce: string[] = [];
    trigger.addEventListener('click', () => queueMicrotask(() => {
      letters = ['p', 'a'].map((key) => type(trigger, key));
      heardAtOnce = heard.slice(5);
    }));
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await vi.waitFor(() => expect(letters).toHaveLength(2));
    expect([letters.map((event) => event.defaultPrevented), heardAtOnce]).toEqual([[true, true], []]);

    await frame();
    await Promise.resolve();
    expect(heard.slice(5)).toEqual(['trigger keydown p', 'trigger keydown a']);
    // The keys after them are the page's again.
    expect([type(trigger, 'r').defaultPrevented, heard.at(-1)]).toEqual([false, 'trigger keydown r']);
  });

  // The form comparison of 2026-12-24, `Escape`, a press on the trigger, one on the page: the second came before the first had asked for the
  // list, which then stayed open.
  it('port: on Server a press right after the held press was made again, with no key between them, waits for what the first one opens', async () => {
    const { trigger, notes, fake, heard, putUnder, acknowledge } = await render();
    press(trigger);
    let heardAtOnce: string[] | null = null;
    trigger.addEventListener('click', () => queueMicrotask(() => {
      putUnder(notes);
      press(notes);
      heardAtOnce = heard.slice(5);
    }));
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await vi.waitFor(() => expect(heardAtOnce).not.toBeNull());
    expect(heardAtOnce).toEqual([]);

    await frame();
    await frame();
    await Promise.resolve();
    expect(heard.slice(5)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => `notes ${name}`));
    // The next one is the page's again.
    press(notes);
    expect(heard).toHaveLength(15);
  });

  it('port: on Server a press on the backdrop right behind an Enter that chose waits for C#, then gives the page under it the focus and the letters', async () => {
    const { backdrop, notes, item, fake, heard, putUnder, acknowledge } = await render();
    const [activation] = fake.reported<{ number: number }>('OnActivate');
    press(backdrop);
    type(item, 'p');
    type(item, 'a');
    acknowledge(activation!.number - 1);
    expect(heard).toEqual([]);

    putUnder(notes);
    acknowledge(activation!.number);
    // The press is made again by the next frame at the latest, and the keys behind it run in the frame after it.
    await frame();
    await frame();
    await Promise.resolve();
    expect([document.activeElement, notes.value, heard.filter((line) => !line.startsWith('notes'))]).toEqual([notes, 'pa', []]);
  });

  // The form comparison of 2026-12-24: the press met the backdrop of the list, which Base UI had closed by then, and was lost.
  it('port: on Server a press on the backdrop right behind an item chosen with the mouse waits for C# too', async () => {
    const { backdrop, notes, fake, heard, putUnder, acknowledge } = await render(false, { byMouse: true });
    press(backdrop);
    expect(heard).toEqual([]);

    putUnder(notes);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await frame();
    await Promise.resolve();
    expect([document.activeElement, heard]).toEqual([notes, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => `notes ${name}`)]);
  });

  it('port: on Server a press right behind an item chosen with the mouse in a list of several values goes on at once: the list stays', { tags: ['coverage'] }, async () => {
    const { item, heard } = await render(false, { byMouse: true, multiple: true });
    press(item);
    expect(heard).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => `item ${name}`));
  });

  // The chosen value's label can move what lies beside the trigger, while the person pressed where they saw it.
  it('port: on Server a press held on the backdrop follows the element under it to where the choice moved it', async () => {
    const { backdrop, notes, fake, heard, pointsAsked, putUnder, acknowledge } = await render();
    putUnder(notes);
    let left = 10;
    notes.getBoundingClientRect = () => new DOMRect(left, 0, 50, 20);
    press(backdrop);
    left = 40;
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await frame();
    await Promise.resolve();
    expect([pointsAsked, heard.at(-1)]).toEqual([[50], 'notes click']);
  });

  // ADR 04 Amendments 2026-12-24, "a held press goes to what it was aimed at". In Firefox the button beside the trigger moved away from the
  // point, and the point at the middle of an empty trigger lay beside the list that opened over the wider one.
  it('port: on Server a held press follows the control it was on to where the choice moved it, at the same place in it', async () => {
    const { trigger, notes, fake, heard, pointsAsked, putUnder, acknowledge } = await render();
    let bounds = new DOMRect(10, 0, 20, 20);
    trigger.getBoundingClientRect = () => bounds;
    press(trigger);
    bounds = new DOMRect(40, 0, 100, 20);
    putUnder(trigger);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await frame();
    expect([pointsAsked, heard.at(-1), document.activeElement === notes]).toEqual([[90], 'trigger click', false]);
  });

  it.each([
    ['the page', 'text'],
    ['an item of the list', 'item'],
  ] as const)('port: on Server a held press on %s presses no button that lies at its point by then', async (_, aimed) => {
    const { item, trigger, backdrop, notes, fake, heard, putUnder, acknowledge } = await render();
    const text = document.createElement('p');
    const other = document.createElement('button');
    other.addEventListener('pointerdown', () => heard.push('other pointerdown'));
    other.addEventListener('click', () => heard.push('other click'));
    document.body.append(text, other);
    trigger.focus();
    if (aimed === 'text') {
      putUnder(text);
      press(backdrop);
    } else {
      press(item);
    }
    type(trigger, 'x');
    putUnder(other);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await frame();
    await Promise.resolve();
    expect([heard, document.activeElement, notes.value]).toEqual([[], document.body, '']);
    text.remove();
    other.remove();
  });

  // Until 2026-12-24 the Tab dropped the press and the letter.
  it('port: on Server a Tab behind the held press comes after it and the letters before it', async () => {
    const { trigger, notes, item, fake, heard, acknowledge, putUnder } = await render();
    putUnder(trigger);
    press(trigger);
    type(item, 'p');
    const tab = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true });
    item.dispatchEvent(tab);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    await frame();
    await frame();
    await Promise.resolve();
    expect([tab.defaultPrevented, heard.slice(4), document.activeElement]).toEqual([true, ['trigger click', 'trigger keydown p', 'trigger keydown Tab'], notes]);
  });

  it('port: on Server a press on the trigger waits while its list holds the Enter that chooses, before any activation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const trigger = document.createElement('button');
    document.body.append(trigger);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => trigger });
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), createFakeTwin().twin, []));
    const heard: string[] = [];
    trigger.addEventListener('mousedown', () => heard.push('mousedown'));
    heldChoice.value = true;
    press(trigger);
    expect(heard).toEqual([]);

    heldChoice.value = false;
    vi.useRealTimers();
    await frame();
    expect(heard).toEqual(['mousedown']);
  });

  // ADR 04 Amendments 2026-12-25, "the application's button behind a choice the list still holds": its value came first, and the older choice over it.
  it.each([true, false])("on Server a press on the application's button comes behind the choice its list still holds, and a form's submission behind the button (Positioner attached: %s)", async (attached) => {
    const form = document.createElement('form');
    const [trigger, button, notes, positioner] = ['button', 'button', 'input', 'div'].map((name) => document.createElement(name)) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    form.append(trigger, button, notes);
    document.body.append(form, positioner);
    let under = button;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under });
    const fake = createFakeTwin();
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), fake.twin, []));
    if (attached) {
      handles.push(attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: true, mounted: true, trigger: 0 }), createFakeTwin().twin, [trigger]));
    }
    const heard: string[] = [];
    button.addEventListener('click', () => heard.push('button'));
    notes.addEventListener('click', () => heard.push('notes'));
    heldChoice.value = true;
    press(button);
    await frame();
    expect(heard).toEqual([]);

    heldChoice.value = false;
    await frame();
    await frame();
    expect([heard, fake.reported('OnValueAwait').length]).toEqual([['button'], 1]);

    // A text field has its caret from the press.
    heldChoice.value = true;
    under = notes;
    press(notes);
    expect(heard).toEqual(['button', 'notes']);
    heldChoice.value = false;
  });

  // ADR 04 Amendments 2026-12-30, "a Select's trigger that is no native button, behind a choice": its role is `combobox`, as an input's can be.
  /** Presses an element of the page behind a choice the list holds, and tells whether it heard the press before the choice has run; it does behind it. */
  async function pressBehindChoice(markup: string, pressed: string): Promise<boolean> {
    const trigger = document.createElement('button');
    const page = document.createElement('div');
    page.innerHTML = markup;
    document.body.append(trigger, page);
    const target = page.querySelector<HTMLElement>(pressed)!;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), createFakeTwin().twin, []));
    const heard = vi.fn();
    target.addEventListener('mousedown', heard);
    heldChoice.value = true;
    press(target);
    await frame();
    const before = heard.mock.calls.length === 1;
    heldChoice.value = false;
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    return before;
  }

  it("port: on Server a press on a Select's trigger that is no native button waits for the choice a list still holds", async () => {
    expect(await pressBehindChoice('<div role="combobox" tabindex="0"></div>', 'div')).toBe(false);
  });

  it.each([
    ["a Combobox's input", '<input role="combobox">', 'input'],
    ['an input in an element with the role', '<div role="combobox"><input></div>', 'input'],
    ["an application's own editor", '<div role="combobox" tabindex="0" contenteditable="true"></div>', 'div'],
  ])('port: on Server a press on %s waits for no choice a list still holds', { tags: ['coverage'] }, async (_, markup, pressed) => {
    expect(await pressBehindChoice(markup, pressed)).toBe(true);
  });

  it.each([
    ['Enter', false, ['button keydown Enter', 'button click', 'button keydown p']],
    [' ', false, ['button keydown  ', 'button click', 'button keydown p']],
    ['Enter', true, []],
  ] as const)('on Server "%s" on the application\'s button comes behind the choice the list still holds, with the keys after it (focus moved by the application: %s)', async (key, moved, comes) => {
    const [trigger, button, other] = ['button', 'button', 'input'].map((name) => document.createElement(name)) as [HTMLElement, HTMLElement, HTMLElement];
    document.body.append(trigger, button, other);
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: false }), createFakeTwin().twin, []));
    const heard: string[] = [];
    button.addEventListener('keydown', (event) => heard.push(`button keydown ${event.key}`));
    button.addEventListener('click', () => heard.push('button click'));
    button.focus();
    heldChoice.value = true;
    const events = [type(button, key), type(button, 'p')];
    await frame();
    expect([events.map(({ defaultPrevented }) => defaultPrevented), heard]).toEqual([[true, true], []]);

    if (moved) {
      other.focus();
    }
    heldChoice.value = false;
    await frame();
    await frame();
    expect(heard).toEqual(comes);
  });

  // The review of the fix, 2026-12-21 (F1): the wait ended at the channel's bound and made the press again, on the list C#
  // had not closed, where it chose the item under it.
  it('port: on Server a press held behind a choice C# never acknowledges is dropped with the keys behind it once the wait has gone wrong', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { trigger, item, heard, putUnder } = await render();
      putUnder(item);
      press(trigger);
      const ups: string[] = [];
      const onKeyUp = (event: KeyboardEvent): void => void ups.push(event.key);
      window.addEventListener('keyup', onKeyUp);
      try {
        item.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true, cancelable: true }));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(heard).toEqual([]);

        // The keyup of the key held then is the page's no more; the next key is.
        item.dispatchEvent(new KeyboardEvent('keyup', { key: 'p', code: 'KeyP', bubbles: true, cancelable: true }));
        const next = type(item, 'a');
        expect([ups, next.defaultPrevented, heard]).toEqual([['a'], false, ['item keydown a']]);
      } finally {
        window.removeEventListener('keyup', onKeyUp);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // The review of the fix, 2026-12-21 (F2): nothing told the Positioner that an activation the connection took would never be
  // acknowledged, and every later press waited for the bound.
  it('port: on Server once an activation is known lost with the connection, the press held behind it is dropped and the next one goes on at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { trigger, item, heard, putUnder } = await render(false, { loseActivation: true });
      putUnder(item);
      press(trigger);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(heard).toEqual([]);

      press(trigger);
      expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click']);
    } finally {
      vi.useRealTimers();
    }
  });

  // A flake of 2026-12-21: with C#'s answer to the activation lost with the connection, its acknowledgement came only after
  // the reconnect, in the Positioner's update that shows the close, before the update that tells the trigger the list closed.
  // The press made again then read the list open and closed it, and the letters behind it chose on the closed trigger.
  it('port: on Server a press held behind a choice whose answer the connection lost is dropped with the keys behind it when the acknowledgement comes after the reconnect', async () => {
    const { trigger, item, fake, heard, acknowledge } = await render(false, { loseActivation: true });
    press(trigger);
    const letters = ['p', 'a'].map((key) => type(item, key));
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    // Whether the answer came is known a task after the acknowledgement, which a frame can come before.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await frame();
    await Promise.resolve();
    expect([letters.map((event) => event.defaultPrevented), heard]).toEqual([[true, true], []]);

    const next = type(trigger, 'n');
    expect([next.defaultPrevented, heard]).toEqual([false, ['trigger keydown n']]);
  });

  // The complete run of 2026-12-23, on a busy machine: C# sends the Positioner's next update right behind its answer when an
  // earlier render's is still on its way, and both come in one packet, whose messages the page handles in one task. The answer
  // is known a microtask later, so the acknowledgement seemed to come without it, and the press was dropped.
  it('port: on Server a press held behind a choice whose answer and acknowledgement come in one packet is made again, with the letters after it', async () => {
    const { trigger, item, fake, heard, acknowledge } = await render(false, { slow: true });
    press(trigger);
    const letters = ['p', 'a'].map((key) => type(item, key));
    fake.line.set('up');
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    for (let i = 0; i < 4; i += 1) {
      await frame();
    }
    expect(letters.map((event) => event.defaultPrevented)).toEqual([true, true]);
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click', 'trigger keydown p', 'trigger keydown a']);
  });

  // The same run: that update acknowledges the choice and shows the list closed a round trip before the one that tells the
  // popup's session, which the trigger reads. The press made again in between asked for a close, and the letters behind it chose
  // on the closed trigger ("Lima Paris Paris").
  it('port: on Server a press held behind a choice waits until the popup\'s session knows of the close too, then opens the list again', async () => {
    const popup = createPopupHarness({ open: true });
    const { trigger, item, fake, heard, acknowledge } = await render();
    popup.attachSession();
    popup.attachTrigger(trigger, { trigger: { click: {} } });
    popup.setReference(trigger);
    press(trigger);
    const letters = ['p', 'a'].map((key) => type(item, key));
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    for (let i = 0; i < 3; i += 1) {
      await frame();
    }
    expect([letters.map((event) => event.defaultPrevented), heard, popup.requests]).toEqual([[true, true], [], []]);

    popup.setOpen(false, 'item-press');
    for (let i = 0; i < 4; i += 1) {
      await frame();
    }
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click', 'trigger keydown p', 'trigger keydown a']);
    expect(popup.requests.filter(({ payload }) => 'open' in payload).map(({ payload }) => payload.open)).toEqual([true]);
    popup.dispose();
  });

  // ADR 04 Amendments 2026-12-24, "the keys behind a choice". Base UI's list is closed when the next key comes, and its trigger has the
  // focus: the key opens the list again, or chooses on the closed trigger. On Server it met the closing list and was lost.
  describe('with keys behind the choice', () => {
    async function chosen(options: Parameters<typeof render>[1] = {}) {
      const popup = createPopupHarness({ open: true });
      let shown: HTMLElement | null = null;
      const parts = await render(false, {
        ...options,
        beforeChoice: (trigger, floating) => {
          shown = floating;
          floating.setAttribute('data-open', '');
          popup.attachSession();
          popup.attachTrigger(trigger, { trigger: {} });
          popup.setReference(trigger);
          popup.attachFloating(floating);
        },
      });
      // C#'s render closes the list and acknowledges the choice; the session's update comes behind it, and the focus goes back.
      const answer = (close = true): void => {
        if (close) {
          shown!.removeAttribute('data-open');
          shown!.hidden = true;
        }
        parts.acknowledge(parts.fake.reported<{ number: number }>('OnActivate')[0]!.number, !close);
        if (close) {
          popup.setOpen(false, 'item-press');
          parts.trigger.focus();
        }
      };
      return { ...parts, popup, answer };
    }

    async function frames(count = 6): Promise<void> {
      for (let i = 0; i < count; i += 1) {
        await frame();
      }
      await Promise.resolve();
    }

    it('port: on Server the keys right behind an Enter that chose wait for C#, then run on the trigger', async () => {
      const { item, heard, popup, answer } = await chosen();
      const keys = ['l', 'i'].map((key) => type(item, key));
      await frames(3);
      expect([keys.map((event) => event.defaultPrevented), heard]).toEqual([[true, true], []]);

      answer();
      await frames();
      expect(heard).toEqual(['trigger keydown l', 'trigger keydown i']);
      // The keys after them are the page's again.
      expect(type(item, 'r').defaultPrevented).toBe(false);
      popup.dispose();
    });

    it('port: on Server the keys behind a choice whose close the application refused go on in the list', { tags: ['coverage'] }, async () => {
      const { item, heard, popup, answer } = await chosen();
      type(item, 'l');
      answer(false);
      await frames();
      expect(heard).toEqual(['item keydown l']);
      popup.dispose();
    });

    it('port: on Server a press on the page behind the keys waits with them and comes after them', async () => {
      const { item, notes, heard, popup, putUnder, answer } = await chosen();
      type(item, 'l');
      putUnder(notes);
      press(notes);
      type(item, 'o');
      await frames(3);
      expect(heard).toEqual([]);

      answer();
      await frames();
      expect([heard[0], heard.slice(1, 6), notes.value, document.activeElement]).toEqual(['trigger keydown l', ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => `notes ${name}`), 'o', notes]);
      popup.dispose();
    });

    // ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait". It dropped them: the letter chose nothing.
    it('port: on Server a Tab behind the keys comes after them, and the keys after it go to the next field', async () => {
      const { item, notes, heard, popup, answer } = await chosen();
      const events = ['l', 'Tab', 'x'].map((key) => type(item, key));
      await frames(3);
      expect([events.map((event) => event.defaultPrevented), heard]).toEqual([[true, true, true], []]);

      answer();
      await frames();
      expect([heard, document.activeElement, notes.value]).toEqual([['trigger keydown l', 'trigger keydown Tab', 'notes keydown x'], notes, 'x']);
      popup.dispose();
    });

    it('port: on Server a Tab behind the keys selects the text of the field it reaches, as the browser does, and Shift+Tab goes back', async () => {
      const { trigger, item, notes, popup, answer } = await chosen();
      const before = document.createElement('input');
      trigger.before(before);
      notes.value = 'old';
      type(item, 'l');
      type(item, 'Tab');
      type(item, 'n');
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
      answer();
      await frames();
      expect([notes.value, document.activeElement]).toEqual(['n', before]);
      before.remove();
      popup.dispose();
    });

    // The guard of a modal popup sends the focus on a frame later (`focus-manager`): the next key ran on the guard.
    it('port: on Server the keys behind a Tab that reaches a focus guard wait until the guard has sent the focus on', async () => {
      const { trigger, item, notes, heard, popup, answer } = await chosen();
      const guard = document.createElement('span');
      guard.tabIndex = 0;
      guard.setAttribute('data-base-ui-focus-guard', '');
      guard.addEventListener('focusin', () => requestAnimationFrame(() => requestAnimationFrame(() => notes.focus())));
      trigger.after(guard);
      ['l', 'Tab', 'x'].forEach((key) => type(item, key));
      answer();
      await vi.waitFor(() => expect(document.activeElement).toBe(guard), { interval: 1 });
      type(guard, 'y');
      await frames();
      expect([heard, notes.value]).toEqual([['trigger keydown l', 'trigger keydown Tab', 'notes keydown x', 'notes keydown y'], 'xy']);
      guard.remove();
      popup.dispose();
    });

    // C# removes the closed popup a round trip later. The guard sent the focus from the page's last control back to the trigger.
    it('port: on Server a Tab behind the keys passes the focus guards of a closed popup', async () => {
      const { trigger, item, notes, popup, answer } = await chosen();
      const portal = document.createElement('div');
      portal.setAttribute('data-base-ui-portal', '');
      const guard = document.createElement('span');
      guard.tabIndex = 0;
      guard.setAttribute('data-base-ui-focus-guard', '');
      guard.addEventListener('focusin', () => trigger.focus());
      portal.append(guard);
      document.body.append(portal);
      ['l', 'Tab', 'Tab'].forEach((key) => type(item, key));
      answer();
      await frames();
      expect(document.activeElement).toBe(notes);
      portal.remove();
      popup.dispose();
    });

    // The browser's own goes back from the closing list to the trigger, and the key behind it opened the list again.
    it('port: on Server a Shift+Tab right behind a choice goes back from the trigger', async () => {
      const { trigger, item, heard, popup, answer } = await chosen();
      const before = document.createElement('input');
      trigger.before(before);
      const back = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
      item.dispatchEvent(back);
      type(item, 'x');
      answer();
      await frames();
      expect([back.defaultPrevented, heard, document.activeElement, before.value]).toEqual([true, ['trigger keydown Tab'], before, 'x']);
      before.remove();
      popup.dispose();
    });

    // ADR 04 Amendments 2026-12-26, "a Tab behind a choice waits too": it went at once, to the guard of the closing list, and what came behind it
    // met that guard or the trigger.
    it('port: on Server a Tab right behind a choice waits for the close, and leaves the trigger', async () => {
      const { item, notes, popup, answer } = await chosen();
      expect(['Tab', 'x'].map((key) => type(item, key).defaultPrevented)).toEqual([true, true]);
      answer();
      await frames();
      expect([document.activeElement, notes.value]).toEqual([notes, 'x']);
      popup.dispose();
    });

    it('port: on Server a press held behind an answered choice goes on when the closed list goes with its positioner', { tags: ['coverage'] }, async () => {
      const { trigger, heard, popup, leave, answer } = await chosen();
      press(trigger);
      answer();
      leave();
      await frames();
      expect(heard).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => `trigger ${name}`));
      popup.dispose();
    });

    it('port: on Server the keys behind a choice in a list of several values go on at once: the list stays', { tags: ['coverage'] }, async () => {
      const { item, heard, popup } = await chosen({ multiple: true });
      expect([type(item, 'l').defaultPrevented, heard]).toEqual([false, ['item keydown l']]);
      popup.dispose();
    });

    it('port: on Server the keys behind a choice the connection lost are dropped', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { item, heard, popup } = await chosen({ loseActivation: true });
      type(item, 'l');
      await vi.advanceTimersByTimeAsync(6_000);
      vi.useRealTimers();
      await frames();
      expect(heard).toEqual([]);
      expect(type(item, 'o').defaultPrevented).toBe(false);
      popup.dispose();
    });
  });

  // The same run, the close and the acknowledgement in one packet: the closed popup lets a press through once `positioning`'s
  // observer has seen the close, a microtask after the packet. The press made again inside it chose the item over the trigger.
  it('port: on Server a press held behind a choice is made again after the page has seen the close that came in the same packet', { tags: ['coverage'] }, async () => {
    const { trigger, item, fake, heard, putUnder, acknowledge } = await render();
    putUnder(item);
    press(trigger);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    queueMicrotask(() => putUnder(trigger));
    for (let i = 0; i < 3; i += 1) {
      await frame();
    }
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click']);
  });

  // The review of the fix, 2026-12-21 (F4): every open on Server shows the list a round trip before the Positioner's update
  // says it is open, and the press on it waited then too, with no choice made by a key.
  // Found by reading, 2026-12-24: the listeners went with the last Select, so the release was not heard, the hold never ended, and every
  // later press of the page ran one press late.
  it('port: on Server a press held as the last Select leaves the page holds no later press', { tags: ['coverage'] }, async () => {
    const first = await render();
    first.trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 1 }));
    first.leave();
    first.trigger.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0 }));
    await frame();

    const { trigger, fake, heard, acknowledge } = await render();
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]?.number ?? 1);
    await frame();
    await frame();
    press(trigger);
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click']);
  });

  it('port: on Server a held press whose release the page never hears is over with the next press of the same pointer', async () => {
    const { trigger, fake, heard, acknowledge } = await render();
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 1 }));
    press(trigger);
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    // Well within the hold's own bound of five seconds.
    await vi.waitFor(() => expect(heard).toContain('trigger click'));
    for (let i = 0; i < 5; i += 1) {
      await frame();
    }
    const whole = ['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click'];
    expect(heard).toEqual(whole);
    // Nothing waits any longer for the release that never came.
    const elsewhere = document.createElement('p');
    elsewhere.addEventListener('pointerdown', () => heard.push('elsewhere pointerdown'));
    document.body.append(elsewhere);
    press(elsewhere);
    expect(heard).toEqual([...whole, 'elsewhere pointerdown']);
  });

  it('port: on Server a press on a list that shows open before its update goes on at once, with no choice made by a key', { tags: ['coverage'] }, () => {
    const trigger = document.createElement('button');
    const positioner = document.createElement('div');
    const popup = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('role', 'option');
    item.id = 'item-paris';
    popup.append(item);
    positioner.append(popup);
    document.body.append(trigger, positioner);
    handles.push(attach(positioner, JSON.stringify({ part: POSITIONER_PART, open: false, mounted: true, trigger: 0, popup: 1 }), createFakeTwin().twin, [trigger, popup]));
    positioner.setAttribute('data-open', '');
    const heard: string[] = [];
    item.addEventListener('pointerdown', () => heard.push('item pointerdown'));
    press(item);
    expect(heard).toEqual(['item pointerdown']);
  });

  it('port: on Server a press on the list as it opens again after an acknowledged choice goes on at once', { tags: ['coverage'] }, async () => {
    const { item, fake, heard, acknowledge } = await render();
    acknowledge(fake.reported<{ number: number }>('OnActivate')[0]!.number);
    // The next open's render, a round trip before its update.
    item.closest('div:not([role])')!.parentElement!.setAttribute('data-open', '');
    press(item);
    expect(heard.slice(0, 1)).toEqual(['item pointerdown']);
  });

  // The review of the fix, 2026-12-21 (F3): on a list's first open the popup and its backdrop show before the Positioner's handle
  // attaches; only the Positioner owned the backdrop, so a press there closed the list without the Enter it held.
  it('port: on Server a press on the backdrop or the popup of a list whose Positioner has not attached waits while the list holds the Enter that chooses', async () => {
    const trigger = document.createElement('button');
    trigger.id = 'select-547';
    const backdrop = document.createElement('div');
    backdrop.setAttribute('role', 'presentation');
    backdrop.setAttribute('data-iodine-cutout', trigger.id);
    const positioner = document.createElement('div');
    const option = document.createElement('div');
    positioner.append(option);
    const notes = document.createElement('input');
    document.body.append(trigger, notes, backdrop, positioner);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => notes });
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [backdrop, notes, document.body] });
    handles.push(attach(trigger, JSON.stringify({ part: TRIGGER_PART, open: true }), createFakeTwin().twin, []));
    const heard: string[] = [];
    for (const [element, name] of [[backdrop, 'backdrop'], [option, 'option'], [notes, 'notes']] as const) {
      element.addEventListener('mousedown', () => heard.push(name));
    }
    heldChoice.value = true;
    press(backdrop);
    press(option);
    expect(heard).toEqual([]);

    heldChoice.value = false;
    await frame();
    await frame();
    expect([heard, document.activeElement]).toEqual([['notes', 'notes'], notes]);
  });

  it('port: on WebAssembly a press right behind an Enter that chose goes on at once, the choice committed inside the key', { tags: ['coverage'] }, async () => {
    const { trigger, heard } = await render(true);
    press(trigger);
    expect(heard).toEqual(['trigger pointerdown', 'trigger mousedown', 'trigger pointerup', 'trigger mouseup', 'trigger click']);
  });
});
