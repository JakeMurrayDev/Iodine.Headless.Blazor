// L3 tests of the `composite` module's list navigation (M5 track 1, issue 159; ADR 04 Amendments 2026-11-03 (1)-(3),
// chosen by the user; CMP §4.2.4, §4.6-§4.8, §4.11, §4.12, §5.4, §5.6): Base UI's useListNavigation.test.tsx titles,
// verbatim, on DOM built after its `App` (a button reference, a `role="menu"` floating element holding a list of three
// items), over the list harness, which plays C#'s part (the commit, the render after it, the attach from
// `OnAfterRender`). `waitFor` stands for Testing Library's: it polls across frames, which the stub below runs on a 0 ms
// timeout (FloatingFocusManager.test.tsx:62-73, the focus-manager tests' precedent). Port titles say "port:".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attach,
  clearListHighlight,
  endListPlacement,
  highlightListEdge,
  highlightListItem,
  expectListOpen,
  holdListKey,
  LEAVE_POINT,
  LIST_HIGHLIGHT_REPORT,
  listHoldsBehindChoice,
  listHoldsChoice,
  moveListHighlightFrom,
  noteFilterTriggerListens,
  NAVIGATE_POINT,
  relayKeyboardEvent,
  setListPlacement,
  skipListNavigation,
  type CompositeListHighlightReport,
  type CompositeListTwinHandle,
  type CompositeOptions,
} from './composite';
import { stopCompositeKeyAt } from './dom';
import { attach as attachButton } from './button';
import { recordEarlyInputs, recordEarlyPresses, takeEarlyInput } from './early-press';
import { attach as attachFocusManager, enqueueFocus, isFocusQueued, resetFocusManagerState } from './focus-manager';
import { attach as attachInteractions, claimSessionClose, COLLAPSED_REOPEN_KEY, type CollapsedReopen, getSession, hasMovedOn, noteInitialFocus, resetInteractionsForTest, setOwnKeyHold } from './interactions';
import { resetFrameScheduler } from './transitions';
import type { DotNetTwin, TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';
import { createPopupHarness, type PopupHarness } from './test-support/interactions-harness';
import { platform } from './platform';
import { createListHarness, type ListHarness, type ListHarnessOptions } from './test-support/list-harness';
import { createMenuTree, type MenuSpec, type MenuTree, type MenuTreeOptions } from './test-support/menu-tree-harness';

const harnesses: ListHarness[] = [];

beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
    return window.setTimeout(() => callback(performance.now()), 0) as unknown as number;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
    window.clearTimeout(id);
  });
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

// A copy a test can change: the module's own is frozen.
vi.mock('./platform', async (importOriginal) => {
  const { platform: original, ...rest } = await importOriginal<typeof import('./platform')>();
  return { ...rest, platform: { ...original, env: { ...original.env } } };
});

/** Base UI's `App`: the list's defaults, the options a test passes, three items "one", "two", "three". */
function app(options: ListHarnessOptions = {}): ListHarness {
  const harness = createListHarness(options);
  harnesses.push(harness);
  return harness;
}

/** `fireEvent.keyDown`: a bubbling, cancelable keydown on the target. */
function keyDown(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** Testing Library's `waitFor`: the assertion, retried across tasks until it passes. */
function waitFor(assertion: () => void): Promise<void> {
  return vi.waitFor(assertion, { timeout: 1000, interval: 5 });
}

/** Holds every animation frame until the returned function runs them, the frames they request included. */
function holdFrames(): () => void {
  let held: Array<FrameRequestCallback | null> = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => held.push(callback));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    held[id - 1] = null;
  });
  return () => {
    while (held.some((callback) => callback !== null)) {
      const callbacks = held;
      held = callbacks.map(() => null);
      callbacks.forEach((callback) => callback?.(performance.now()));
    }
  };
}

/** Resolves after the pending microtasks and timers. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function menu(harness: ListHarness): HTMLElement {
  const floating = harness.floating;
  if (!floating) {
    throw new Error('the menu is not mounted');
  }
  return floating;
}

describe('useListNavigation', () => {
  // CMP-DOM-04 (re-tagged [L2] → [L3]): the module's writes on the floating element include no `aria-orientation`.
  it('does not add role-dependent aria-orientation', async () => {
    const harness = app({ list: { orientation: 'horizontal' } });

    keyDown(harness.reference, 'ArrowRight');
    await waitFor(() => {
      expect(harness.item(0)).toBe(document.activeElement);
    });

    expect(menu(harness).hasAttribute('aria-orientation')).toBe(false);
  });

  it('opens on ArrowDown and focuses first item', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowDown');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  // MNU-FOC-03 (M2's repro on PR 183): a kept-mounted list's handle attaches before the open, and the relay of the open reaches it
  // before the batch that shows the popup (ADR 01's commit path). Base UI's effect runs after the commit, so its list is showing.
  it('port: a kept-mounted list still hidden when the open arrives focuses its first item once it shows', async () => {
    const harness = app({ keepMounted: true });
    const floating = menu(harness);
    floating.style.display = 'none';

    keyDown(harness.reference, 'ArrowDown');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).not.toBe(harness.item(0));

    floating.style.display = '';
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  // SEL-STA-07 (Select's finding; queued by the orchestrator 2026-11-10): useListNavigation.ts's close resets the index and
  // calls `onNavigate()`, which Base UI's Select ignores while closed, so its highlight stays on the item while the popup
  // animates out. A list with `retainHighlightWhileClosing` keeps it; one without clears it, as Menu's does.
  it('port: a list that retains its highlight while closing keeps it through the close, and one that does not clears it', async () => {
    const retained = app({ keepMounted: true, list: { retainHighlightWhileClosing: true } });
    keyDown(retained.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(retained.item(0));
    });
    keyDown(menu(retained), 'ArrowDown');
    expect(highlighted(retained.item(1))).toBe(true);
    retained.setOpen(false);
    await nextTask();
    expect(highlighted(retained.item(1))).toBe(true);

    const cleared = app({ keepMounted: true });
    keyDown(cleared.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(cleared.item(0));
    });
    cleared.setOpen(false);
    await nextTask();
    expect(highlighted(cleared.item(0))).toBe(false);
  });

  // The scenario suite's review, 2026-12-16: a Select's open can reach the module before its selected index and the batch that
  // shows the list. Base UI's effect reads the index the open was committed with.
  it('port: a selected index that arrives while a kept-mounted list waits to show keeps the highlight when it shows', async () => {
    const harness = app({ keepMounted: true });
    let visible = false;
    menu(harness).checkVisibility = () => visible;
    keyDown(harness.reference, 'ArrowDown');
    harness.update({ selectedIndex: 2 });
    visible = true;
    menu(harness).setAttribute('data-open', '');
    await settle();
    expect([harness.activeIndex, document.activeElement]).toEqual([2, harness.item(2)]);
  });

  // CMP-ALG-24's dated note: the wait ends with the batch that shows the list, read from the attributes of the list and its
  // ancestors (a closed Positioner's `hidden`), however many frames later, and not after a count of frames.
  it('port: a kept-mounted list hidden by an ancestor focuses its first item when it shows, however many frames later, and a close ends that wait', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const harness = app({ keepMounted: true, container });
    container.hidden = true;
    // A browser's `checkVisibility` reads the ancestors; jsdom has none.
    menu(harness).checkVisibility = () => !container.hidden;
    // Frames as microtasks, so any count of them passes before the list shows.
    let frame = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      queueMicrotask(() => callback(performance.now()));
      return ++frame;
    });

    keyDown(harness.reference, 'ArrowDown');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(document.activeElement).not.toBe(harness.item(0));

    container.hidden = false;
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    // A close ends the wait (the interim review of PR 183, F3): here the close and the later show change no attribute on the
    // observed chain, so only the close can stop it; after a reopen that finds the list showing, an attribute write must not
    // run the first open's search again.
    const second = app({ keepMounted: true });
    let visible = false;
    menu(second).checkVisibility = () => visible;
    keyDown(second.reference, 'ArrowDown');
    await new Promise((resolve) => setTimeout(resolve, 20));
    second.popup.setOpen(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    visible = true;
    keyDown(second.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(second.item(0));
    });
    keyDown(menu(second), 'ArrowDown');
    expect(document.activeElement).toBe(second.item(1));
    menu(second).setAttribute('data-probe', '');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(second.item(1));
  });

  // F1 of PR 183 (settled by the orchestrator 2026-11-04 as (b)): the focus manager's handle can attach after the list's
  // open focus moved focus in, which Base UI's layout effect never sees. While open, the list marks the item it moved focus
  // to and the element focus came from, in the session's data slot; the close clears it.
  it('port: the open focus marks the item it moved focus to and the element focus came from, until the close', async () => {
    const harness = app();
    const slot = () => getSession(harness.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(slot()).toEqual({ element: harness.item(0), origin: harness.reference });

    keyDown(harness.item(0), 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });
    expect(slot()).toEqual({ element: harness.item(1), origin: harness.reference });

    harness.setOpen(false);
    expect(slot()).toBeUndefined();
  });

  // The release-readiness work, 2026-12-17: between the highlight and the frame that focuses its item, the popup's focus
  // manager attached and queued the first focusable element instead; the page keeps one queued focus. Base UI's open ends
  // with the focus it queued last: the item of a list that mounts with the open, the initial focus of a popup whose list
  // was there before, and a custom target (DP 10-433 (a), chosen by the user 2026-11-30).
  const opens: [string, string[]][] = [
    ['mounts with the open', []],
    ['was mounted before', ['coverage']],
    ['mounts with the open of a popup with a target of its own', ['coverage']],
  ];
  for (const [list, tags] of opens) {
    it(`port: a focus manager that attaches before the open focus runs, where the list ${list}`, { tags }, async () => {
      const harness = app({ keepMounted: list === 'was mounted before' });
      harness.reference.focus();
      keyDown(harness.reference, 'ArrowDown');
      for (let turn = 0; turn < 20 && !highlighted(harness.item(0)); turn += 1) {
        await Promise.resolve();
      }
      expect(highlighted(harness.item(0))).toBe(true);
      expect(document.activeElement).toBe(harness.reference);

      const link = document.createElement('button');
      link.id = 'link';
      menu(harness).prepend(link);
      menu(harness).setAttribute('data-open', '');
      const custom = list.endsWith('its own') ? { initialFocusId: 'link' } : {};
      const manager = attachFocusManager(
        menu(harness),
        JSON.stringify({ treatPopupAsFloatingElement: true, modal: false, sessionToken: harness.popup.token, ...custom }),
        createFakeTwin().twin,
      );
      await new Promise((resolve) => setTimeout(resolve, 60));

      expect(document.activeElement).toBe(list === 'mounts with the open' ? harness.item(0) : link);
      expect(getSession(harness.popup.token)!.dataRef.current['iodine.composite.queuedFocus']).toBeUndefined();
      manager.dispose();
    });
  }

  // Issue 551 (the owner's decision of 2026-12-19: follow Base UI): on Server the open's render reaches the popup's focus
  // manager before the session hears the open, a round trip later, and the list's open focus came last and won. In Base UI
  // the list of a popup mounted before the open queues its focus in the open's commit, and the focus manager's initial
  // focus, queued in a microtask after it, takes its place: the element before the list, whether that focus still waits
  // for its frame or has landed, and whether the open highlights the selected item or the first.
  const laterOpens: [string, boolean, NonNullable<ListHarnessOptions['list']>][] = [
    ['waits for its frame', false, { selectedIndex: 1 }],
    ['has landed', true, { selectedIndex: 1 }],
    ['waits for its frame, the open highlighting the first item', false, { focusItemOnOpen: true }],
  ];
  for (const [state, landed, list] of laterOpens) {
    it(`port: the open focus of a list mounted before the open gives way to the popup's initial focus that ${state}`, async () => {
      const harness = app({ keepMounted: true, list });
      const run = holdFrames();
      const link = document.createElement('button');
      link.textContent = 'link';
      menu(harness).prepend(link);
      const focused: Element[] = [];
      document.addEventListener('focusin', (event) => focused.push(event.target as Element));
      const manager = attachFocusManager(
        menu(harness),
        JSON.stringify({ treatPopupAsFloatingElement: true, modal: false, sessionToken: harness.popup.token }),
        createFakeTwin().twin,
      );
      harness.reference.focus();

      // The open's render: the manager queues its initial focus.
      menu(harness).setAttribute('data-open', '');
      await settle();
      if (landed) {
        run();
        expect(document.activeElement).toBe(link);
      }
      // The session hears the open a round trip later.
      harness.setOpen(true);
      await settle();
      run();
      await settle();

      expect(highlighted(harness.item(list.selectedIndex ?? 0))).toBe(true);
      expect(document.activeElement).toBe(link);
      expect(focused.filter((element) => element !== harness.reference)).toEqual([link]);

      // The keys still move the focus into the items, at their boundary.
      keyDown(link, 'ArrowDown');
      run();
      await settle();
      expect(document.activeElement).toBe(harness.item(0));
      manager.dispose();
    });
  }

  it('port: a focus manager that attaches before the open focus runs, where the items came behind the list that mounted with the open', async () => {
    const harness = app({ items: [] });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await Promise.resolve();
    // The session hears the open a second time.
    harness.setOpen(true);
    harness.setItems(['one', 'two']);
    await vi.waitFor(() => expect(highlighted(harness.item(0))).toBe(true), { interval: 1 });
    expect(document.activeElement).toBe(harness.reference);

    const link = document.createElement('button');
    menu(harness).prepend(link);
    menu(harness).setAttribute('data-open', '');
    const manager = attachFocusManager(
      menu(harness),
      JSON.stringify({ treatPopupAsFloatingElement: true, modal: false, sessionToken: harness.popup.token }),
      createFakeTwin().twin,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(document.activeElement).toBe(harness.item(0));
    manager.dispose();
  });

  // The review of the fix above: its mark outlived a focus that never ran, and the next open took it for its own.
  it.each(['a close', 'a pointer that leaves the item', 'its frame'])('port: %s takes the mark of the waiting open focus away', { tags: ['coverage'] }, async (what) => {
    const harness = app();
    const data = getSession(harness.popup.token)!.dataRef.current;
    const run = holdFrames();
    keyDown(harness.reference, 'ArrowDown');
    await settle();
    const item = harness.item(0);
    expect(highlighted(item)).toBe(true);
    expect(document.activeElement).not.toBe(item);
    if (what === 'a close') {
      harness.setOpen(false);
    } else if (what === 'its frame') {
      run();
    } else {
      item.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
      item.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      expect(highlighted(item)).toBe(false);
    }
    expect(data['iodine.composite.queuedFocus']).toBeUndefined();
    run();
  });

  // Issue 433: a controlled consumer's close reaches the session as its next render's state, without an `openchange`
  // (the relay is the request it answered), and a kept-mounted list stays attached; the mark is the open's, so the list's
  // next update while closed clears it, and the next open marks the element its own focus came from.
  it('port: a close the session applies without an openchange clears the open-focus mark at the list’s next update', async () => {
    const harness = app({ keepMounted: true });
    const slot = () => getSession(harness.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(slot()).toEqual({ element: harness.item(0), origin: harness.reference });

    // The Root's render of the consumer's committed close, with the relay of the open it answered: the harness's commit
    // always relays a change, so a second session handle of the same token plays that render.
    const relay = { revision: harness.popup.revision, reason: 'none', eventKind: null, eventType: null, pointerType: null, triggerId: null };
    const session = { open: false, activeTriggerId: harness.popup.activeTriggerId, mounted: true };
    const render = attachInteractions(null, JSON.stringify({ sessionToken: harness.popup.token, relay, session }), createFakeTwin().twin);
    expect(getSession(harness.popup.token)?.open).toBe(false);
    expect(slot()).toBeDefined();
    harness.update({});
    render.dispose();
    expect(slot()).toBeUndefined();
  });

  // Issue 433: the mark names the mounted list's item, so the floating list's dispose clears it even while the session is
  // still open.
  it('port: the floating list’s dispose clears the open-focus mark', async () => {
    const harness = app();
    const slot = () => getSession(harness.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(slot()).toEqual({ element: harness.item(0), origin: harness.reference });

    attach(harness.floating!, '{"list":{}}', createFakeTwin().twin).dispose();
    expect(harness.popup.open).toBe(true);
    expect(slot()).toBeUndefined();
  });

  // Issue 433: the mark says the list's open focus moved focus in, so it is written when that focus lands; a focus queued
  // after it replaces it (the page keeps one pending focus) and leaves no mark.
  it('port: the open focus marks the item when its focus lands, and a focus that replaced it leaves no mark', async () => {
    const runFrames = holdFrames();

    const harness = app();
    const slot = () => getSession(harness.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await settle();
    expect(harness.floating).not.toBeNull();
    expect(document.activeElement).toBe(harness.reference);
    expect(slot()).toBeUndefined();
    runFrames();
    expect(document.activeElement).toBe(harness.item(0));
    expect(slot()).toEqual({ element: harness.item(0), origin: harness.reference });

    const replaced = app();
    const replacedSlot = () => getSession(replaced.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    const other = document.createElement('button');
    document.body.append(other);
    replaced.reference.focus();
    keyDown(replaced.reference, 'ArrowDown');
    await settle();
    expect(replaced.floating).not.toBeNull();
    enqueueFocus(other);
    runFrames();
    expect(document.activeElement).toBe(other);
    expect(replacedSlot()).toBeUndefined();
  });

  // PR 436's verifier: the mark says the focus moved in, so an item that takes no focus when the frame runs (it lost its
  // `tabindex`, or left the document) leaves no mark, and a late focus manager still takes the initial focus.
  it('port: an open focus that does not land leaves no mark', async () => {
    const runFrames = holdFrames();
    const harness = app();
    const slot = () => getSession(harness.popup.token)?.dataRef.current['iodine.composite.openFocus'];
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await settle();
    expect(harness.floating).not.toBeNull();
    harness.item(0).removeAttribute('tabindex');
    runFrames();
    expect(document.activeElement).toBe(harness.reference);
    expect(slot()).toBeUndefined();
  });

  it('opens on ArrowUp and focuses last item', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowUp');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  // useListNavigation.ts:378-387 (found by M5 track 9 on Select, Escape then ArrowDown on Server under latency; queued by
  // the orchestrator 2026-11-10): Base UI clears the opening key when `open` or `focusItemOnOpen` changes, not on each
  // render while closed. The close's unmount can land after the next opening key, before C# commits that open.
  it('port: a close whose unmount lands after the next opening key keeps the key for that open', async () => {
    let hold = false;
    const harness = app({ session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
    // The request's commit has not arrived yet, so C# has not answered it either.
    harness.popup.answering = false;
    harness.setOpen(true);
    await waitFor(() => {
      expect(harness.floating).not.toBeNull();
    });

    // The close commits; C#'s render that unmounts the list runs after the key's open request.
    harness.popup.setOpen(false);
    hold = true;
    keyDown(harness.reference, 'ArrowUp');
    expect(harness.openRequests.at(-1)?.open).toBe(true);
    expect(harness.floating).toBeNull();

    hold = false;
    harness.popup.setOpen(true, 'list-navigation', harness.openRequests.at(-1)?.triggerId ?? null);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  // A menu with a filter says whether the keyboard opened it, and takes that back once it has closed: the list that unmounts then has another
  // `focusItemOnOpen` than the one that opened.
  it('port: a close that takes the focus-on-open value back before its unmount keeps the next opening key', async () => {
    let hold = false;
    const harness = app({ list: { focusItemOnOpen: true }, session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
    harness.popup.answering = false;
    harness.setOpen(true);
    await waitFor(() => {
      expect(harness.floating).not.toBeNull();
    });

    harness.popup.setOpen(false);
    harness.update({ focusItemOnOpen: false });
    hold = true;
    keyDown(harness.reference, 'ArrowUp');
    expect(harness.openRequests.at(-1)?.open).toBe(true);
    await waitFor(() => {
      expect(harness.floating).toBeNull();
    });

    hold = false;
    harness.update({ focusItemOnOpen: true });
    harness.popup.setOpen(true, 'list-navigation', harness.openRequests.at(-1)?.triggerId ?? null);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  // The same effect's other dependency: a virtual click's focus-on-open value (CMP-STA-39) stays through a sync while the
  // list stays closed, here a close's unmount that lands after the click, before C# commits the click's open.
  it('port: a close whose unmount lands after a virtual click keeps the click\'s focus-on-open value for that open', async () => {
    let hold = false;
    const harness = app({ session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
    harness.popup.answering = false;
    harness.setOpen(true);
    await waitFor(() => {
      expect(harness.floating).not.toBeNull();
    });

    harness.popup.setOpen(false);
    hold = true;
    fireClick(harness.reference);
    expect(harness.popup.open).toBe(false);
    await waitFor(() => {
      expect(harness.floating).toBeNull();
    });

    hold = false;
    harness.popup.setOpen(true, 'trigger-press', harness.reference.id);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  // On Server the virtual click behind a Shift+Tab comes before the close it follows has committed.
  it('port: a close that commits behind a virtual click keeps the click\'s focus-on-open value for that open', async () => {
    let hold = false;
    const harness = app({ session: { onOpenChange: (_, details) => (hold ? details.cancel() : undefined) } });
    harness.popup.answering = false;
    harness.setOpen(true);
    await waitFor(() => {
      expect(harness.floating).not.toBeNull();
    });

    hold = true;
    harness.item(0).focus();
    keyDown(harness.item(0), 'Tab', { shiftKey: true });
    harness.reference.focus();
    fireClick(harness.reference);
    hold = false;
    harness.popup.setOpen(false, 'focus-out');
    await waitFor(() => {
      expect(harness.floating).toBeNull();
    });
    harness.popup.setOpen(true, 'trigger-press', harness.reference.id);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  // A menu with a filter: the value C# gave the open that Enter made comes back a round trip after the press that opens the menu again.
  it('port: on Server a list a mouse opens again highlights nothing, whatever the open before it said', async () => {
    const harness = app({ list: { focusItemOnOpen: true, virtual: true } });
    const highlighted = (): string | null => harness.reference.getAttribute('aria-activedescendant');
    fireClick(harness.reference);
    await waitFor(() => {
      expect(highlighted()).toBe(harness.item(0).id);
    });
    harness.popup.setOpen(false, 'focus-out');
    harness.reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', width: 1, height: 1, pressure: 0.5 }));
    harness.reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([harness.popup.open, highlighted()]).toEqual([true, null]);
  });

  it('navigates down on ArrowDown', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowDown');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });

    // Reached the end of the list.
    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  it('navigates up on ArrowUp', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowUp');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    // Reached the end of the list.
    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  it('skips disabled item on initial navigation', async () => {
    const harness = app({
      list: { loopFocus: true, disabledIndices: [] },
      itemAttributes: (index) => (index === 0 ? { 'aria-disabled': 'true' } : {}),
    });

    keyDown(harness.reference, 'ArrowDown');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  });

  it('skips items hidden with CSS in navigation', async () => {
    const harness = app({ list: { loopFocus: true, disabledIndices: [] }, itemAttributes: (index) => (index === 0 ? { style: 'display: none' } : {}) });

    keyDown(harness.reference, 'ArrowDown');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  it('skips visibility:hidden items in navigation', async () => {
    const harness = app({ list: { loopFocus: true, disabledIndices: [] }, itemAttributes: (index) => (index === 0 ? { style: 'visibility: hidden' } : {}) });

    keyDown(harness.reference, 'ArrowDown');
    expect(harness.floating).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    keyDown(menu(harness), 'ArrowUp');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
  });

  describe('prop: loopFocus', () => {
    it('ArrowDown looping', async () => {
      const harness = app({ list: { loopFocus: true } });

      keyDown(harness.reference, 'ArrowDown');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      keyDown(menu(harness), 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      // Reached the end of the list and loops.
      keyDown(menu(harness), 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
    });

    it('ArrowUp looping', async () => {
      const harness = app({ list: { loopFocus: true } });

      keyDown(harness.reference, 'ArrowUp');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      keyDown(menu(harness), 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      // Reached the end of the list and loops.
      keyDown(menu(harness), 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });
    });
  });
});

// The second block of useListNavigation.test.tsx. Base UI's `App` renders `aria-selected` from its `activeIndex`; the
// port's titles read the module's `data-highlighted`, which is that highlight's writer (ADR 04 Amendments 2026-11-03 (2)).
function highlighted(element: HTMLElement): boolean {
  return element.hasAttribute('data-highlighted');
}

/**
 * `fireEvent.click`: a bubbling click with `detail: 0` and no pointer type, as Testing Library dispatches it, which
 * `isVirtualClick` reads as a virtual click (so `focusItemOnOpen: 'auto'` highlights the first item, as in Base UI's run).
 */
function click(target: HTMLElement): void {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 0 }));
}

/** `fireEvent.mouseMove` with movement. */
function mouseMove(target: HTMLElement): void {
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, movementX: 10, movementY: 10 }));
}

/** `fireEvent.pointerLeave`: a `pointerleave`, which does not bubble. */
function pointerLeave(target: HTMLElement, init: PointerEventInit = {}): void {
  target.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, cancelable: false, composed: true, pointerType: 'mouse', ...init }));
}

describe('useListNavigation (second block)', () => {
  describe('prop: orientation', () => {
    it('navigates down on ArrowRight', async () => {
      const harness = app({ list: { orientation: 'horizontal' } });

      keyDown(harness.reference, 'ArrowRight');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      // Reached the end of the list.
      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });
    });

    it('navigates up on ArrowLeft', async () => {
      const harness = app({ list: { orientation: 'horizontal' } });

      keyDown(harness.reference, 'ArrowLeft');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      // Reached the end of the list.
      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
    });
  });

  // CMP-I18N-04: `rtl` from the direction provider swaps the horizontal arrows.
  describe('prop: rtl', () => {
    it('navigates down on ArrowLeft', async () => {
      const harness = app({ list: { rtl: true, orientation: 'horizontal' } });

      keyDown(harness.reference, 'ArrowLeft');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      // Reached the end of the list.
      keyDown(menu(harness), 'ArrowLeft');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });
    });

    it('navigates up on ArrowRight', async () => {
      const harness = app({ list: { rtl: true, orientation: 'horizontal' } });

      keyDown(harness.reference, 'ArrowRight');
      expect(harness.floating).not.toBeNull();
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });

      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });

      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      // Reached the end of the list.
      keyDown(menu(harness), 'ArrowRight');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
    });
  });

  describe('prop: focusItemOnOpen', () => {
    it('focuses the first item on click when true', async () => {
      const harness = app({ list: { focusItemOnOpen: true } });
      click(harness.reference);
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
    });

    it('does not focus the first item on click when false', async () => {
      const harness = app({ list: { focusItemOnOpen: false } });
      click(harness.reference);
      await waitFor(() => {
        expect(harness.floating).not.toBeNull();
        expect(document.activeElement).not.toBe(harness.item(0));
      });
      expect(highlighted(harness.item(0))).toBe(false);
      // The open left no highlight behind: the list's first ArrowDown starts at the first item, where a highlight on
      // item 0 would have moved it to item 1.
      keyDown(menu(harness), 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      expect(highlighted(harness.item(0))).toBe(true);
    });
  });

  describe('prop: selectedIndex', () => {
    it('scrolls the selected item into view on open', async () => {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.push(callback);
        return 0;
      });
      const scrollIntoView = vi.fn();
      const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = scrollIntoView;
      try {
        const harness = app({ list: { selectedIndex: 0 } });
        click(harness.reference);
        await Promise.resolve();
        await Promise.resolve();
        expect(frames.length).toBeGreaterThan(0);
        // Run the timer
        frames.splice(0).forEach((callback) => callback(0));
        expect(scrollIntoView).toHaveBeenCalled();
      } finally {
        HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      }
    });
  });

  // CMP-KEY-33, CMP-ARIA-01's escape clause.
  describe('allowEscape + virtual', () => {
    it('when true', async () => {
      const harness = app({ list: { allowEscape: true, virtual: true, loopFocus: true } });
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(0))).toBe(true);
      keyDown(harness.reference, 'ArrowUp');
      expect(highlighted(harness.item(0))).toBe(false);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(0))).toBe(true);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(1))).toBe(true);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(2))).toBe(true);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(2))).toBe(false);
    });

    it('when false', async () => {
      const harness = app({ list: { allowEscape: false, virtual: true, loopFocus: true } });
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(0))).toBe(true);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(1))).toBe(true);
    });

    it('true - onNavigate is called with `null` when escaped', async () => {
      const harness = app({ list: { allowEscape: true, virtual: true, loopFocus: true } });
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'ArrowUp');
      expect(harness.highlights).toHaveLength(2);
      expect(harness.highlights.some((report) => report.index === null)).toBe(true);
    });
  });

  describe('reference focus', () => {
    it('clears ordinary item focus when the open reference receives focus', async () => {
      const harness = app();
      const reference = harness.reference;

      keyDown(reference, 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });

      reference.focus();

      expect(highlighted(harness.item(0))).toBe(false);
    });
  });

  // CMP-KEY-19
  describe('prop: openOnArrowKeyDown', () => {
    it('opens on ArrowDown when true', async () => {
      const harness = app({ list: { openOnArrowKeyDown: true } });
      keyDown(harness.reference, 'ArrowDown');
      expect(harness.floating).not.toBeNull();
    });

    it('opens on ArrowUp when true', async () => {
      const harness = app({ list: { openOnArrowKeyDown: true } });
      keyDown(harness.reference, 'ArrowUp');
      expect(harness.floating).not.toBeNull();
    });

    // A closed list's arrow key leaves the default behavior and keeps no key for the next open: a click then opens with
    // the first item highlighted, not the last one an ArrowUp open takes.
    it('does not open on ArrowDown when false', async () => {
      const harness = app({ list: { openOnArrowKeyDown: false } });
      const event = keyDown(harness.reference, 'ArrowDown');
      expect(harness.floating).toBeNull();
      expect(event.defaultPrevented).toBe(false);
      click(harness.reference);
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      expect(highlighted(harness.item(0))).toBe(true);
    });

    it('does not open on ArrowUp when false', async () => {
      const harness = app({ list: { openOnArrowKeyDown: false } });
      const event = keyDown(harness.reference, 'ArrowUp');
      expect(harness.floating).toBeNull();
      expect(event.defaultPrevented).toBe(false);
      click(harness.reference);
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      expect(highlighted(harness.item(0))).toBe(true);
      expect(highlighted(harness.item(2))).toBe(false);
    });
  });

  describe('prop: disabledIndices', () => {
    it('indices are skipped in focus order', async () => {
      const harness = app({ list: { disabledIndices: [0] }, itemAttributes: (index) => (index === 0 ? { 'aria-disabled': 'true' } : {}) });
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });
      keyDown(menu(harness), 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(1));
      });
    });
  });

  // CMP-API-03, CMP-PTR-04..08.
  describe('prop: focusItemOnHover', () => {
    it('true - focuses item on hover and syncs the active index', async () => {
      const harness = app();
      click(harness.reference);
      await waitFor(() => {
        expect(harness.floating).not.toBeNull();
      });
      mouseMove(harness.item(1));
      expect(document.activeElement).toBe(harness.item(1));
      pointerLeave(harness.item(1));
      expect(document.activeElement).toBe(menu(harness));
      expect(harness.highlights.some((report) => report.index === 1)).toBe(true);
    });

    it('true - syncs an item on hover when activeIndex is null but selectedIndex matches', async () => {
      const harness = app({ list: { focusItemOnOpen: false, selectedIndex: 1 } });

      click(harness.reference);
      await waitFor(() => {
        expect(harness.floating).not.toBeNull();
      });
      mouseMove(harness.item(1));

      expect(document.activeElement).toBe(harness.item(1));
      expect(harness.highlights.some((report) => report.index === 1)).toBe(true);
    });

    it('false - does not focus item on hover and does not sync the active index', async () => {
      const harness = app({ list: { focusItemOnOpen: false, focusItemOnHover: false } });
      click(harness.reference);
      await waitFor(() => {
        expect(harness.floating).not.toBeNull();
      });
      mouseMove(harness.item(1));
      expect(document.activeElement).not.toBe(harness.item(1));
      expect(harness.highlights).toHaveLength(0);
      // The hover left the active index unset: ArrowDown starts at the first item, where a synced index 1 would have
      // moved it to item 2, and the move is the first report.
      keyDown(menu(harness), 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      expect(harness.highlights.map((report) => report.index)).toEqual([0]);
    });

    it('clears the active item when the pointer leaves a clipped container while still within the item bounds', async () => {
      const harness = app();

      click(harness.reference);
      await waitFor(() => {
        expect(harness.floating).not.toBeNull();
      });

      const floating = menu(harness);
      const item = harness.item(1);
      floating.style.overflow = 'auto';
      floating.style.maxHeight = '40px';

      mouseMove(item);

      await waitFor(() => {
        expect(document.activeElement).toBe(item);
      });

      pointerLeave(item, { clientX: 50, clientY: 60, relatedTarget: document.body });

      await waitFor(() => {
        expect(highlighted(item)).toBe(false);
      });
      expect(harness.highlights.at(-1)?.index).toBe(null);
    });
  });
});

describe('useListNavigation (typeable combobox reference)', () => {
  // CMP-KEY-28's typeable branch.
  it('Home or End key press is ignored for typeable combobox reference', async () => {
    const harness = app({ reference: 'input' });

    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');

    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    keyDown(harness.item(0), 'End');

    expect(document.activeElement).toBe(harness.item(0));

    keyDown(harness.item(0), 'ArrowDown');
    keyDown(harness.item(1), 'Home');

    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });
  });
});

// The highlight's writer (ADR 04 Amendments 2026-11-03 (2); CMP-STA-31, CMP-STA-34, CMP-STA-35; FOC-03..05's DOM
// clauses), port titles: the module writes each item's `tabindex` and `data-highlighted` in the task that moves the focus,
// and reports the highlight once per change.
describe('list highlight writer (port)', () => {
  it('port: writes the highlighted item\'s tabindex and data-highlighted in the task that moves the focus, and reports it once', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(harness.item(0).getAttribute('tabindex')).toBe('0');
    expect(harness.item(0).hasAttribute('data-highlighted')).toBe(true);

    keyDown(harness.item(0), 'ArrowDown');
    // Same task: the focus, the tabindex and the attribute moved together.
    expect(document.activeElement).toBe(harness.item(1));
    expect(harness.item(1).getAttribute('tabindex')).toBe('0');
    expect(harness.item(1).hasAttribute('data-highlighted')).toBe(true);
    expect(harness.item(0).getAttribute('tabindex')).toBe('-1');
    expect(harness.item(0).hasAttribute('data-highlighted')).toBe(false);

    expect(harness.highlights.map((report) => report.index)).toEqual([0, 1]);
    expect(harness.highlights[1]!.itemId).toBe(harness.item(1).id);
    expect(harness.highlights[1]!.event?.type).toBe('keydown');
    expect(harness.activeIndex).toBe(1);
  });

  // Design point 9 (a) of M5 track 6 (settled by the orchestrator 2026-11-04; ADR 04 Amendments 2026-11-04): the report
  // carries the highlighted item's label, its registered label else its text (Menu's onItemHighlighted, MNU-EVT-10).
  it('port: the highlight report carries the highlighted item\'s label, its registered label else its text', async () => {
    const harness = app({ items: ['one', 'two', 'three'], itemRegistration: (index) => (index === 1 ? { label: 'Second' } : {}) });

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    keyDown(harness.item(0), 'ArrowDown');

    expect(harness.highlights.map((report) => [report.index, report.label])).toEqual([
      [0, 'one'],
      [1, 'Second'],
    ]);
  });

  // ADR 04 Amendments 2026-11-26 (issue 312, chosen by the user 2026-11-26): SEL-FRM-18's third priority reads the
  // floating handle's labels (CMP-STA-06/07), each beside its item's id, in the order the module reports the ids.
  it('port: the floating handle reads its items\' ids and labels in rendered order, a registered label else the text', async () => {
    const harness = app({ items: ['one', 'two', 'three'], itemRegistration: (index) => (index === 1 ? { label: 'Second' } : {}) });

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    // The module hands back the live handle of an element it already attached.
    const floatingHandle = attach(menu(harness), JSON.stringify({ list: {} }), createFakeTwin().twin) as CompositeListTwinHandle;

    expect(JSON.parse(floatingHandle.labels())).toEqual({
      ids: [harness.item(0).id, harness.item(1).id, harness.item(2).id],
      labels: ['one', 'Second', 'three'],
    });
  });

  it('port: requests the open with the reason list-navigation and the trigger, and the leave close with focus-out', async () => {
    const harness = app();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(harness.openRequests[0]).toMatchObject({ open: true, reason: 'list-navigation', triggerId: harness.reference.id });

    const event = keyDown(harness.item(0), 'Tab', { shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(harness.openRequests[1]).toMatchObject({ open: false, reason: 'focus-out', triggerId: null });
    expect(harness.floating).toBeNull();
    expect(document.activeElement).toBe(harness.reference);
  });

  // Issue 297 (design point 10e-1 (a), chosen by the user 2026-11-25): useListNavigation.ts:771-792 reads the return
  // element and focuses it in the same keydown as the close; on WebAssembly C# runs the close, and unmounts the list,
  // inside `leave`.
  it('port: on WebAssembly a Shift+Tab close that runs inside leave still returns the focus to a trigger-role reference', async () => {
    // A menubar's trigger is the list's trigger, not its reference: the return element is the session's anchor, which the
    // close's unmount clears (PSH-STA-45).
    const harness = app({ synchronous: true, unmountClearsTrigger: true, referenceExtra: { reference: undefined, trigger: {} } });

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    keyDown(harness.item(0), 'Tab', { shiftKey: true });

    expect(harness.decisions.map((decision) => decision.point)).toContain(LEAVE_POINT);
    expect(harness.floating).toBeNull();
    expect(document.activeElement).toBe(harness.reference);
  });

  it('port: on WebAssembly a canceled Shift+Tab close leaves the focus where it was', async () => {
    const harness = app({
      synchronous: true,
      session: { onOpenChange: (open, details) => !open && details.reason === 'focus-out' && details.cancel() },
    });

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    keyDown(harness.item(0), 'Tab', { shiftKey: true });

    expect(harness.decisions.map((decision) => decision.point)).toContain(LEAVE_POINT);
    expect(harness.openRequests.filter((request) => !request.open)).toEqual([]);
    expect(harness.floating).not.toBeNull();
    expect(document.activeElement).toBe(harness.item(0));
  });

  // ADR 04 Amendments 2026-11-03 (3): `navigate` on the list handles, the consumer's onKeyDown veto (EVD-EVT-26).
  it('port: on WebAssembly a navigate veto leaves the key to the page, asked once before the first effect', async () => {
    const vetoed = app({ synchronous: true, navigateVerdict: (event) => (event.key === 'ArrowUp' ? 'stop' : 'run') });
    keyDown(vetoed.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(vetoed.item(0));
    });

    const event = keyDown(vetoed.item(0), 'ArrowUp');

    expect(vetoed.decisions.map((decision) => [decision.point, decision.event.key])).toEqual([
      [NAVIGATE_POINT, 'ArrowDown'],
      [NAVIGATE_POINT, 'ArrowUp'],
    ]);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(vetoed.item(0));
  });
});

// ADR 04 Amendments 2026-12-25, "the key that closed a list": in Base UI the close commits after the keydown, whose handler still finds
// the list open. On WebAssembly C# closes it inside the keydown, and the Enter counted as one that opens the list.
describe('the key that closed the list (port)', () => {
  it('port: on WebAssembly the next open by a press highlights nothing behind an Enter that chose', async () => {
    let closes = (): void => {};
    const harness = app({
      synchronous: true,
      reference: 'input',
      list: { virtual: true },
      beforeAttach: (reference) => reference.addEventListener('keydown', (event) => event.key === 'Enter' && closes()),
    });
    harness.setOpen(true, 'input-press');
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(harness.activeIndex).toBe(0);
    });

    closes = () => harness.setOpen(false, 'item-press');
    keyDown(harness.reference, 'Enter');
    harness.setOpen(true, 'input-press');
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(harness.activeIndex).toBeNull();
    // An Enter on the closed list still opens it at its first item.
    harness.setOpen(false, 'escape-key');
    closes = () => {};
    keyDown(harness.reference, 'Enter');
    harness.setOpen(true, 'list-navigation');
    await waitFor(() => {
      expect(harness.activeIndex).toBe(0);
    });
  });
});

// CMP-KEY-22's dated note of 2026-11-10 (found by TLB-STR-05; settled by the orchestrator 2026-11-10): Base UI's useButton
// returns from a disabled button's keydown before the trigger's merged handlers run, list navigation's and typeahead's
// among them (internals/use-button/useButton.ts:116-119; MenuTrigger.tsx:261 merges `getButtonProps` last). The gate reads
// useButton's `disabled` parameter, which reaches the DOM as the `disabled` attribute or, on a button focusable when
// disabled, as `aria-disabled="true"`; the port's reference and trigger handles read their element (`isElementDisabled`).
describe('a disabled list trigger (port)', () => {
  async function ignoresKeysUntilEnabled(attribute: 'disabled' | 'aria-disabled', value: string): Promise<void> {
    const harness = app({ synchronous: true, list: { typeahead: { resetMs: 750, labels: ['one', 'two', 'three'] } } });
    harness.reference.setAttribute(attribute, value);

    // The character first, while the list is closed, so an unguarded handle would report it as a match.
    const events = ['t', 'ArrowDown', 'ArrowUp'].map((key) => keyDown(harness.reference, key));

    expect({
      prevented: events.map((event) => event.defaultPrevented),
      decisions: harness.decisions.map((decision) => [decision.point, decision.event.key]),
      matches: harness.matches.map((match) => match.index),
      openRequests: harness.openRequests.map((request) => request.open),
      mounted: harness.floating !== null,
    }).toEqual({ prevented: [false, false, false], decisions: [], matches: [], openRequests: [], mounted: false });

    harness.reference.removeAttribute(attribute);
    keyDown(harness.reference, 'ArrowDown');

    expect(harness.decisions.map((decision) => [decision.point, decision.event.key])).toEqual([[NAVIGATE_POINT, 'ArrowDown']]);
    expect(harness.openRequests).toEqual([expect.objectContaining({ open: true, reason: 'list-navigation', triggerId: harness.reference.id })]);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
  }

  it('port: a disabled trigger\'s list handle ignores the arrow keys and typeahead, and opens on ArrowDown once enabled', async () => {
    await ignoresKeysUntilEnabled('disabled', '');
  });

  it('port: an aria-disabled trigger\'s list handle, focusable when disabled, ignores the arrow keys and typeahead, and opens on ArrowDown once enabled', async () => {
    await ignoresKeysUntilEnabled('aria-disabled', 'true');
  });
});

// Virtual focus (M5 track 1, Deliverable 5; ADR 04 Amendments 2026-11-03 (2); CMP-ARIA-01, CMP-ARIA-02, CMP-KEY-20,
// CMP-KEY-33, CMP-FOC-05). The module writes `aria-activedescendant` from the active item's own element id (a dated
// deviation from CMP-ARIA-01's `{id}-{index}` scheme), on the reference and, unless the reference is a typeable combobox,
// on the floating element, while the list is open with an active item and only under virtual focus; DOM focus stays on
// the reference.
describe('list virtual focus (port)', () => {
  function descendantOf(element: Element | null): string | null {
    return element?.getAttribute('aria-activedescendant') ?? null;
  }

  it('port: under virtual focus writes aria-activedescendant from the active item\'s own id on the reference and the floating element, and DOM focus stays on the reference', async () => {
    const harness = app({ list: { virtual: true } });
    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(highlighted(harness.item(0))).toBe(true);
    });
    expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    expect(descendantOf(menu(harness))).toBe(harness.item(0).id);
    expect(document.activeElement).toBe(harness.reference);

    keyDown(harness.reference, 'ArrowDown');
    expect(descendantOf(harness.reference)).toBe(harness.item(1).id);
    expect(descendantOf(menu(harness))).toBe(harness.item(1).id);
    expect(document.activeElement).toBe(harness.reference);
    expect(harness.item(1).getAttribute('tabindex')).toBe('-1');
  });

  // MNU-ARIA-06 (M5 track 12, the orchestrator's 2026-11-12 grant): a filterable menu's popup is a dialog, which carries no
  // aria-activedescendant (useMenuFilterPopup.ts:97-101); floatingActiveDescendant false leaves the floating element out.
  it('port: floatingActiveDescendant false writes aria-activedescendant on the reference only, and the default writes the floating element too', async () => {
    const off = app({ list: { virtual: true, floatingActiveDescendant: false } });
    off.reference.focus();
    keyDown(off.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(off.reference)).toBe(off.item(0).id);
    });
    expect(menu(off).hasAttribute('aria-activedescendant')).toBe(false);

    const byDefault = app({ list: { virtual: true } });
    byDefault.reference.focus();
    keyDown(byDefault.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(byDefault.reference)).toBe(byDefault.item(0).id);
    });
    expect(descendantOf(menu(byDefault))).toBe(byDefault.item(0).id);
  });

  it('port: under virtual focus with a typeable combobox reference writes aria-activedescendant on the reference only', async () => {
    const harness = app({ reference: 'input', list: { virtual: true } });
    harness.reference.focus();

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });
    expect(menu(harness).hasAttribute('aria-activedescendant')).toBe(false);
    expect(document.activeElement).toBe(harness.reference);
  });

  it('port: aria-activedescendant is removed on close and absent while open with no active item', async () => {
    const harness = app({ list: { virtual: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });

    harness.setOpen(false);
    expect(harness.reference.hasAttribute('aria-activedescendant')).toBe(false);

    // A pointer opening highlights nothing (CMP-STA-39).
    click(harness.reference);
    await waitFor(() => {
      expect(harness.floating).not.toBeNull();
    });
    expect(harness.reference.hasAttribute('aria-activedescendant')).toBe(false);
    expect(menu(harness).hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('port: aria-activedescendant is never written under DOM focus, and leaving virtual focus removes the one written', async () => {
    const harness = app({ list: { virtual: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(menu(harness))).toBe(harness.item(0).id);
    });

    harness.update({ virtual: false });
    expect(harness.reference.hasAttribute('aria-activedescendant')).toBe(false);
    expect(menu(harness).hasAttribute('aria-activedescendant')).toBe(false);

    // Under DOM focus a key on the open reference, which holds the focus, starts at the boundary (useListNavigation.ts:
    // 637-645: the reference contains the focused element and no item does).
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(harness.reference.hasAttribute('aria-activedescendant')).toBe(false);
    expect(menu(harness).hasAttribute('aria-activedescendant')).toBe(false);
  });

  // useListNavigation.test.tsx:319, on DOM built after its `Autocomplete`: an input reference without the combobox role,
  // `useDismiss` (the session's Escape), the consumer's `onChange` played as C# (a value clears the highlight by a request
  // and opens; an empty value closes), and `active-index` read from C#'s mirror of the highlight.
  it('resets indexRef to -1 upon close', async () => {
    const data = ['a', 'ab', 'abc', 'abcd'];
    const harness = app({ reference: 'input', items: data, list: { virtual: true, loopFocus: true } });
    const input = harness.reference as HTMLInputElement;
    input.removeAttribute('role');
    input.setAttribute('aria-autocomplete', 'list');
    harness.popup.updateSession({ session: { dismiss: {} } });
    let revision = 0;
    const onChange = (value: string) => {
      input.value = value;
      if (value) {
        harness.update({ highlight: { index: null, revision: (revision += 1) } });
        harness.setOpen(true);
      } else {
        harness.setOpen(false);
      }
    };
    const typeKey = (key: string, value: string) => {
      keyDown(input, key);
      onChange(value);
    };

    input.focus();
    typeKey('a', 'a');

    expect(harness.floating).not.toBeNull();
    expect(harness.activeIndex).toBe(null);

    keyDown(input, 'ArrowDown');
    keyDown(input, 'ArrowDown');
    keyDown(input, 'ArrowDown');

    expect(harness.activeIndex).toBe(2);

    keyDown(input, 'Escape');

    await waitFor(() => {
      expect(harness.activeIndex).toBe(null);
    });

    typeKey('Backspace', '');
    typeKey('a', 'a');

    expect(harness.floating).not.toBeNull();
    expect(harness.activeIndex).toBe(null);

    keyDown(input, 'ArrowDown');

    expect(harness.activeIndex).toBe(0);
  });
});

// The popup grid (M5 track 1, Deliverable 9; CMP-ALG-07, ALG-08, ALG-13, KEY-29, EDGE-16, EDGE-17):
// useListNavigation.test.tsx's grid titles, verbatim, on DOM built after `test/floating-ui-tests/Grid.tsx` (49 option
// buttons, 5 columns), `ComplexGrid.tsx` (37, 7 columns), the file's own `VirtualizedGridRows` (an input reference, 15
// rendered gridcells in `role="row"` rows of 5 out of a longer list) and `EmojiPicker.tsx` (an input inside the popup, 3
// columns). The fixtures wrap Base UI's navigator with their column count (`gridNavigationWithColumns.ts`); the port
// reads it from the list's `cols`, and a virtualized list's length (`listRef.current.length`) from `itemCount`.
// `fireEvent.click` dispatches `detail: 0`, which `isVirtualClick` reads as a virtual click (CMP-ALG-28), so a click
// opening highlights the first enabled item as Base UI's does; `data-active-index` is C#'s mirror of the highlight.
function fireClick(target: HTMLElement): void {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0 }));
}

/** `screen.getAllByRole('option')[index]` (or `gridcell`): the rendered item at an index. */
function option(harness: ListHarness, index: number): HTMLElement {
  return harness.item(index);
}

async function opened(harness: ListHarness): Promise<void> {
  await waitFor(() => {
    expect(harness.floating).not.toBeNull();
  });
}

/** Grid.tsx's `Main`: 49 option buttons in 5 columns, 12 of them disabled, opened by a click only. */
function gridFixture(props: { orientation?: 'horizontal' | 'both'; loopFocus?: boolean } = {}): ListHarness {
  const disabledIndices = [0, 1, 2, 3, 4, 5, 6, 7, 10, 15, 45, 48];
  return app({
    items: Array.from({ length: 49 }, (_, index) => `Item ${index}`),
    itemTag: 'button',
    flat: true,
    itemAttributes: (index) => ({ type: 'button', role: 'option', ...(disabledIndices.includes(index) ? { disabled: '' } : {}) }),
    list: {
      orientation: props.orientation ?? 'horizontal',
      loopFocus: props.loopFocus ?? false,
      openOnArrowKeyDown: false,
      disabledIndices,
      grid: true,
      cols: 5,
    },
  });
}

/** ComplexGrid.tsx's `Main`: 37 option buttons in 7 columns, 11 of them disabled. */
function complexGridFixture(props: { orientation?: 'horizontal' | 'both'; loopFocus?: boolean; rtl?: boolean } = {}): ListHarness {
  const disabledIndices = [0, 1, 2, 3, 4, 5, 6, 9, 14, 23, 35];
  return app({
    items: Array.from({ length: 37 }, (_, index) => `Item ${index}`),
    itemTag: 'button',
    flat: true,
    floatingRole: 'presentation',
    itemAttributes: (index) => ({ type: 'button', role: 'option', ...(disabledIndices.includes(index) ? { disabled: '' } : {}) }),
    list: {
      orientation: props.orientation ?? 'horizontal',
      loopFocus: props.loopFocus ?? false,
      rtl: props.rtl ?? false,
      openOnArrowKeyDown: false,
      disabledIndices,
      grid: true,
      cols: 7,
    },
  });
}

/**
 * useListNavigation.test.tsx's `VirtualizedGridRows`: open from the start, an input reference under virtual focus, the
 * first three rows of five gridcells rendered out of `totalItems`, the consumer's initial `activeIndex` as C#'s first
 * highlight request.
 */
function virtualizedGridRows(
  props: { totalItems?: number; initialActiveIndex?: number; loopFocus?: boolean; disabledIndices?: number[]; hiddenIndices?: number[] } = {},
): ListHarness {
  const { totalItems = 100, initialActiveIndex = 0, loopFocus = true, disabledIndices, hiddenIndices } = props;
  const COLUMNS = 5;
  const VISIBLE_ROWS = 3;
  const harness = app({
    reference: 'input',
    floatingRole: 'grid',
    items: Array.from({ length: Math.min(totalItems, COLUMNS * VISIBLE_ROWS) }, (_, index) => `${index}`),
    itemTag: 'button',
    rowSize: COLUMNS,
    itemAttributes: (index) => ({ type: 'button', role: 'gridcell', ...(hiddenIndices?.includes(index) ? { style: 'display: none' } : {}) }),
    session: { open: true },
    list: {
      virtual: true,
      loopFocus,
      orientation: 'horizontal',
      ...(disabledIndices ? { disabledIndices } : {}),
      grid: true,
      itemCount: totalItems,
      highlight: { index: initialActiveIndex, revision: 1 },
    },
  });
  harness.reference.removeAttribute('role');
  return harness;
}

/** Presses a key on the floating element `times` times, as consecutive `fireEvent.keyDown` calls. */
function pressOnMenu(harness: ListHarness, key: string, times = 1): void {
  for (let count = 0; count < times; count += 1) {
    keyDown(menu(harness), key);
  }
}

describe('useListNavigation (grid)', () => {
  describe('grid navigation', () => {
    it('ArrowDown focuses first item', async () => {
      const harness = gridFixture();

      fireClick(harness.reference);
      await opened(harness);
      keyDown(document, 'ArrowDown');
      await waitFor(() => {
        expect(option(harness, 8)).toBe(document.activeElement);
      });
    });

    it('focuses first non-disabled item in grid', async () => {
      const harness = gridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await waitFor(() => {
        expect(option(harness, 8)).toBe(document.activeElement);
      });
    });

    it('focuses next item using ArrowRight key, skipping disabled items', async () => {
      const harness = gridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 9)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 11)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight', 3);
      expect(option(harness, 14)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 16)).toBe(document.activeElement);
    });

    it('focuses previous item using ArrowLeft key, skipping disabled items', async () => {
      const harness = gridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      option(harness, 47).focus();

      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 46)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 44)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft', 3);
      expect(option(harness, 41)).toBe(document.activeElement);
    });

    it('skips row and remains on same column when pressing ArrowDown', async () => {
      const harness = gridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);
      pressOnMenu(harness, 'ArrowDown');
      expect(option(harness, 13)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowDown');
      expect(option(harness, 18)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowDown');
      expect(option(harness, 23)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowDown');
      expect(option(harness, 28)).toBe(document.activeElement);
    });

    it('skips row and remains on same column when pressing ArrowUp', async () => {
      const harness = gridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      option(harness, 47).focus();

      pressOnMenu(harness, 'ArrowUp');
      expect(option(harness, 42)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowUp');
      expect(option(harness, 37)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowUp');
      expect(option(harness, 32)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowUp');
      expect(option(harness, 27)).toBe(document.activeElement);
    });

    it('loops on the same column with ArrowDown', async () => {
      const harness = gridFixture({ loopFocus: true });
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      pressOnMenu(harness, 'ArrowDown', 8);

      expect(option(harness, 8)).toBe(document.activeElement);
    });

    it('loops on the same column with ArrowUp', async () => {
      const harness = gridFixture({ loopFocus: true });
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      option(harness, 43).focus();

      // Seven presses climb the column to its first enabled item (3 is disabled); the eighth loops to the last.
      pressOnMenu(harness, 'ArrowUp');
      expect(option(harness, 38)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowUp', 6);
      expect(option(harness, 8)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowUp');

      expect(option(harness, 43)).toBe(document.activeElement);
      expect(highlighted(option(harness, 43))).toBe(true);
    });

    it('does not leave row with "both" orientation while looping', async () => {
      const harness = gridFixture({ orientation: 'both', loopFocus: true });
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 9)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 8)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 9)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 8)).toBe(document.activeElement);

      pressOnMenu(harness, 'ArrowDown');
      expect(option(harness, 13)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 14)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 11)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 14)).toBe(document.activeElement);
    });

    it('looping works on last row', async () => {
      const harness = gridFixture({ orientation: 'both', loopFocus: true });
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await opened(harness);

      option(harness, 46).focus();

      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 47)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowRight');
      expect(option(harness, 46)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 47)).toBe(document.activeElement);
      pressOnMenu(harness, 'ArrowLeft');
      expect(option(harness, 46)).toBe(document.activeElement);
    });

    it('wraps ArrowUp to the last row in the full list for virtualized rows', async () => {
      const harness = virtualizedGridRows();

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowUp');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(95);
      });
    });

    it('clamps ArrowUp to the last item in a partial last row for virtualized rows', async () => {
      const harness = virtualizedGridRows({ totalItems: 98, initialActiveIndex: 4 });

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowUp');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(97);
      });
    });

    it('clamps ArrowDown into a partial last row for virtualized rows', async () => {
      const harness = virtualizedGridRows({ totalItems: 98, initialActiveIndex: 93 });

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowDown');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(97);
      });
    });

    it('does not wrap ArrowUp when loopFocus is false for virtualized rows', async () => {
      const harness = virtualizedGridRows({ totalItems: 98, initialActiveIndex: 4, loopFocus: false });

      harness.reference.focus();

      const event = keyDown(harness.reference, 'ArrowUp');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(4);
      });
      // The grid navigator consumed the key all the same (`stopEvent: true`).
      expect(event.defaultPrevented).toBe(true);
    });

    it('still clamps ArrowDown into a partial last row when loopFocus is false', async () => {
      const harness = virtualizedGridRows({ totalItems: 98, initialActiveIndex: 93, loopFocus: false });

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowDown');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(97);
      });
    });

    it('falls back left in a partial last row when the preferred candidate is disabled', async () => {
      const harness = virtualizedGridRows({ totalItems: 98, initialActiveIndex: 93, disabledIndices: [97] });

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowDown');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(96);
      });
    });

    it('falls back left when the preferred candidate is hidden', async () => {
      const harness = virtualizedGridRows({ initialActiveIndex: 9, hiddenIndices: [14] });

      harness.reference.focus();

      keyDown(harness.reference, 'ArrowDown');

      await waitFor(() => {
        expect(harness.activeIndex).toBe(13);
      });
    });
  });

  describe('grid navigation in a multi-column grid with disabled items', () => {
    it('focuses first non-disabled item in grid', async () => {
      const harness = complexGridFixture();
      keyDown(harness.reference, 'Enter');
      fireClick(harness.reference);
      await waitFor(() => {
        expect(option(harness, 7)).toBe(document.activeElement);
      });
    });

    describe.each([
      { rtl: false, arrowToStart: 'ArrowLeft', arrowToEnd: 'ArrowRight' },
      { rtl: true, arrowToStart: 'ArrowRight', arrowToEnd: 'ArrowLeft' },
    ])('with rtl $rtl', ({ rtl, arrowToStart, arrowToEnd }) => {
      it(`focuses next item using ${arrowToEnd} key, skipping disabled items`, async () => {
        const harness = complexGridFixture({ rtl });
        keyDown(harness.reference, 'Enter');
        fireClick(harness.reference);
        await opened(harness);
        pressOnMenu(harness, arrowToEnd);
        expect(option(harness, 8)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd);
        expect(option(harness, 10)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd, 3);
        expect(option(harness, 13)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd);
        expect(option(harness, 15)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd, 5);
        expect(option(harness, 20)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd, 3);
        expect(option(harness, 24)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd, 10);
        expect(option(harness, 34)).toBe(document.activeElement);
        pressOnMenu(harness, arrowToEnd);
        expect(option(harness, 36)).toBe(document.activeElement);
      });

      it(`focuses previous item using ${arrowToStart} key, skipping disabled items`, async () => {
        const harness = complexGridFixture({ rtl });
        keyDown(harness.reference, 'Enter');
        fireClick(harness.reference);
        await opened(harness);

        option(harness, 36).focus();

        // Each move is the list's: the module writes `data-highlighted` on the item it focuses and reports its index.
        pressOnMenu(harness, arrowToStart);
        await waitFor(() => {
          expect(option(harness, 34)).toBe(document.activeElement);
        });
        expect(highlighted(option(harness, 34))).toBe(true);
        expect(harness.activeIndex).toBe(34);
        pressOnMenu(harness, arrowToStart, 6);
        await waitFor(() => {
          expect(option(harness, 28)).toBe(document.activeElement);
        });
        expect(highlighted(option(harness, 28))).toBe(true);
        expect(harness.activeIndex).toBe(28);
        pressOnMenu(harness, arrowToStart, 7);
        await waitFor(() => {
          expect(option(harness, 20)).toBe(document.activeElement);
        });
        expect(highlighted(option(harness, 20))).toBe(true);
        expect(harness.activeIndex).toBe(20);
        pressOnMenu(harness, arrowToStart, 11);
        await waitFor(() => {
          expect(option(harness, 7)).toBe(document.activeElement);
        });
        expect(highlighted(option(harness, 7))).toBe(true);
        expect(harness.activeIndex).toBe(7);
      });

      it('looping works on last row', async () => {
        const harness = complexGridFixture({ rtl, orientation: 'both', loopFocus: true });
        keyDown(harness.reference, 'Enter');
        fireClick(harness.reference);
        await opened(harness);

        option(harness, 36).focus();
        expect(highlighted(option(harness, 36))).toBe(true);

        // The last row holds 35 (disabled) and 36: the loop stays on 36, and the grid navigator consumes the key.
        const event = keyDown(menu(harness), arrowToEnd);
        expect(option(harness, 36)).toBe(document.activeElement);
        expect(event.defaultPrevented).toBe(true);
        expect(highlighted(option(harness, 36))).toBe(true);
      });
    });
  });

  it('grid navigation with changing list items', async () => {
    const picker = emojiPicker();

    fireClick(picker.button);

    await flushMicrotasks();

    await waitFor(() => {
      expect(picker.input()).toBe(document.activeElement);
    });

    picker.type('appl');
    const initialActiveIndex = picker.activeIndex;
    picker.press('ArrowDown');

    await waitFor(() => {
      expect(picker.activeIndex).not.toBe(initialActiveIndex);
    });

    picker.press('ArrowDown');

    await waitFor(() => {
      expect(picker.activeIndex).not.toBe(initialActiveIndex);
    });

    expect(picker.activeIndex).not.toBeNull();
  });

  it('grid navigation with disabled list items', async () => {
    const picker = emojiPicker();

    fireClick(picker.button);

    await flushMicrotasks();

    await waitFor(() => {
      expect(picker.input()).toBe(document.activeElement);
    });

    picker.type('o');
    const initialActiveIndex = picker.activeIndex;
    picker.press('ArrowDown');

    expect(picker.option('orange').hasAttribute('data-highlighted')).toBe(false);
    await waitFor(() => {
      expect(picker.activeIndex).not.toBe(initialActiveIndex);
    });

    picker.press('ArrowDown');

    await waitFor(() => {
      expect(picker.activeIndex).not.toBe(initialActiveIndex);
    });

    expect(picker.activeIndex).not.toBeNull();

    picker.unmount();

    const next = emojiPicker();

    fireClick(next.button);

    await flushMicrotasks();

    await waitFor(() => {
      expect(next.input()).toBe(document.activeElement);
    });

    const nextInitialActiveIndex = next.activeIndex;
    next.press('ArrowDown');
    next.press('ArrowDown');
    next.press('ArrowRight');
    next.press('ArrowUp');

    await waitFor(() => {
      expect(next.activeIndex).not.toBe(nextInitialActiveIndex);
    });
    expect(next.option('cherry').hasAttribute('data-highlighted')).toBe(true);
  });
});

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

// Nested lists (M5 track 1, Deliverable 6; CMP-STA-41, KEY-23, KEY-27, DIS-01, EVT-07, FOC-08): useListNavigation.test.tsx's
// three `it.skipIf(!isJSDOM)` titles, verbatim, on DOM built after `test/floating-ui-tests/Menu.tsx` and
// `MenuOrientation.tsx` by the menu-tree harness: one session per menu linked by the parent's token, each popup portaled
// outside its parent popup's DOM. In Base UI a portaled child popup's keydown bubbles through the React tree to its parent
// popup's handlers; the port hands a keydown the child's floating handle did not stop to the parent list's floating
// handle. userEvent's `click` and `keyboard` are restated as their DOM events on the focused element, each followed by the
// task userEvent's zero delay awaits (the frame stub runs on it).
const trees: MenuTree[] = [];

afterEach(() => {
  for (const tree of trees.splice(0)) {
    tree.dispose();
  }
});

function menuTree(spec: MenuSpec, options: MenuTreeOptions = {}): MenuTree {
  const tree = createMenuTree(spec, options);
  trees.push(tree);
  return tree;
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** userEvent's `click`: the pointer and mouse sequence, the focus on mousedown, then the click. */
async function userClick(target: HTMLElement): Promise<void> {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse' }));
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
  target.focus();
  target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse' }));
  target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
  await nextTask();
  await nextTask();
}

/** userEvent's `keyboard('{Key}')`: a keydown on the focused element. */
async function keyboard(key: string): Promise<void> {
  keyDown(document.activeElement ?? document.body, key);
  await nextTask();
  await nextTask();
}

/** Menu.tsx's `Main`. */
function nestedMenu(): MenuSpec {
  return {
    label: 'Edit',
    items: [
      { label: 'Undo' },
      { label: 'Redo' },
      { label: 'Cut', disabled: true },
      {
        label: 'Copy as',
        keepMounted: true,
        items: [
          { label: 'Text' },
          { label: 'Video' },
          { label: 'Image', keepMounted: true, grid: true, orientation: 'horizontal', items: [{ label: '.png' }, { label: '.jpg' }, { label: '.svg' }, { label: '.gif' }] },
          { label: 'Audio' },
        ],
      },
      { label: 'Share', items: [{ label: 'Mail' }, { label: 'Instagram' }] },
    ],
  };
}

/** MenuOrientation.tsx's `HorizontalMenu`. */
function horizontalMenu(): MenuSpec {
  return {
    label: 'Edit',
    orientation: 'horizontal',
    items: [
      { label: 'Undo' },
      { label: 'Redo' },
      { label: 'Cut', disabled: true },
      {
        label: 'Copy as',
        keepMounted: true,
        items: [
          { label: 'Text' },
          { label: 'Video' },
          { label: 'Image', keepMounted: true, grid: true, items: [{ label: '.png' }, { label: '.jpg' }, { label: '.svg' }, { label: '.gif' }] },
          { label: 'Audio' },
        ],
      },
      { label: 'Share', items: [{ label: 'Mail' }, { label: 'Instagram' }] },
    ],
  };
}

describe('useListNavigation (nested)', () => {
  // CMP-FOC-08. The scenario suite, 2026-12-15: a menu in a dialog opened a second dialog; while the menu still animated out,
  // that dialog closed, and the menu's unmount put the focus on the outer dialog instead of leaving it to its trigger.
  it('port: a list that unmounts under the pointer focuses the popup around it, and no dialog, which Base UI keeps out of the popup tree', async () => {
    for (const dialog of [false, true]) {
      const outer = createPopupHarness({ open: true });
      outer.attachSession({ session: { dismiss: dialog ? { singleTouch: true } : {} } });
      const around = document.createElement('div');
      around.tabIndex = -1;
      document.body.append(around);
      outer.attachFloating(around);
      const harness = app({ container: around });
      harness.popup.updateSession({ session: { parentToken: outer.token } });
      click(harness.reference);
      await flushMicrotasks();
      mouseMove(harness.item(1));
      (document.activeElement as HTMLElement).blur();

      harness.setOpen(false);
      await flushMicrotasks();

      expect(harness.floating).toBeNull();
      expect([dialog, document.activeElement === around, document.activeElement === document.body]).toEqual([dialog, !dialog, dialog]);
      harness.dispose();
      outer.dispose();
      around.remove();
    }
  });

  // Issue 457 (MBR §16 Q4; fixed red first, chosen by the user 2026-11-30): useListNavigation.ts:570-582 closes on the close
  // key and focuses the return element in the same keydown, as the Shift+Tab path does (:771-792). A bar trigger's focus
  // open then reopens the menu in that task, which React batches into no change (issue 372), so the reopen is marked.
  it('port: the close key\'s list-navigation close is a close request of its task, so the trigger\'s focus reopen is a collapsed one', async () => {
    const harness = app({ list: { nested: true, parentOrientation: 'horizontal' } });
    harness.popup.attachTrigger(harness.reference, { trigger: { focus: {} } });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    keyDown(harness.item(0), 'ArrowLeft');

    expect(harness.popup.changes.map((change) => `${change.open}:${change.details.reason}`).slice(-2)).toEqual(['false:list-navigation', 'true:trigger-focus']);
    const session = getSession(harness.popup.token)!;
    const mark = session.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined;
    expect(mark?.reason).toBe('trigger-focus');
  });

  // In JSDOM it will not focus the first item, but will in the browser
  it('focus management in nested lists', async () => {
    const tree = menuTree(nestedMenu());
    await userClick(tree.byText('Edit'));
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowRight');

    expect(tree.byText('Text')).toBe(document.activeElement);
  });

  // In JSDOM it will not focus the first item, but will in the browser
  it('keyboard navigation in nested menus lists', async () => {
    const tree = menuTree(nestedMenu());

    await userClick(tree.byText('Edit'));
    await flushMicrotasks();
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowRight'); // opens first submenu
    await flushMicrotasks();

    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowRight'); // opens second submenu
    await flushMicrotasks();

    expect(tree.byText('.png')).toBe(document.activeElement);

    // it navigation with orientation = 'both'
    await keyboard('ArrowRight');
    expect(tree.byText('.jpg')).toBe(document.activeElement);

    await keyboard('ArrowDown');
    expect(tree.byText('.gif')).toBe(document.activeElement);

    await keyboard('ArrowLeft');
    expect(tree.byText('.svg')).toBe(document.activeElement);

    await keyboard('ArrowUp');
    expect(tree.byText('.png')).toBe(document.activeElement);

    // escape closes the submenu
    await keyboard('Escape');
    expect(tree.byText('Image')).toBe(document.activeElement);
  });

  // In JSDOM it will not focus the first item, but will in the browser
  it('keyboard navigation in nested menus with different orientation', async () => {
    const tree = menuTree(horizontalMenu());

    await userClick(tree.byText('Edit'));
    await flushMicrotasks();
    await keyboard('ArrowRight');
    await keyboard('ArrowRight');
    await keyboard('ArrowRight');
    await keyboard('ArrowDown'); // opens the Copy as submenu
    await flushMicrotasks();

    await keyboard('ArrowRight');
    await keyboard('ArrowDown'); // opens the Share submenu
    await flushMicrotasks();

    expect(tree.byText('Mail')).toBe(document.activeElement);

    await keyboard('ArrowLeft');
    expect(tree.byText('Copy as')).toBe(document.activeElement);
  });

  // MNU-KEY-20 with CMP-KEY-27 (the Dialog audit's F1 follow-up, 2026-12-01): inside a toolbar a menu's popup stops the
  // composite keys (MenuPopup.tsx:169-173), React's stop, which keeps them from the parent menu's handlers above it. The
  // port's popup marks them for the composites around it (`dom`'s stopCompositeKeyAt); here a capture listener on the
  // document marks a keydown inside the submenu's popup before its list handle runs, as the popup module's listener,
  // attached first, does. The submenu's own handling still runs (the close on ArrowLeft); no key goes on to the parent.
  it('port: a submenu whose popup marked the composite keys (a menu inside a toolbar) hands neither ArrowRight nor ArrowLeft to its parent menu', async () => {
    const tree = menuTree(horizontalMenu());
    const mark = (event: KeyboardEvent) => {
      const floating = tree.menu('Copy as').floating;
      if (floating && event.target instanceof Node && floating.contains(event.target)) {
        stopCompositeKeyAt(event, floating);
      }
    };
    document.addEventListener('keydown', mark, true);

    try {
      await userClick(tree.byText('Edit'));
      await flushMicrotasks();
      await keyboard('ArrowRight');
      await keyboard('ArrowRight');
      await keyboard('ArrowRight');
      await keyboard('ArrowDown'); // opens the Copy as submenu
      await flushMicrotasks();
      expect(tree.byText('Text')).toBe(document.activeElement);
      const parentIndex = tree.root.activeIndex;

      // Unmarked, the parent takes ArrowRight and moves to Share.
      await keyboard('ArrowRight');
      expect(tree.byText('Text')).toBe(document.activeElement);
      expect(tree.menu('Copy as').popup.open).toBe(true);
      expect(tree.root.activeIndex).toBe(parentIndex);

      // The submenu closes on its close key and returns focus to its trigger; unmarked, the parent then moves to Redo.
      await keyboard('ArrowLeft');
      expect(tree.menu('Copy as').popup.open).toBe(false);
      expect(tree.byText('Copy as')).toBe(document.activeElement);
      expect(tree.root.activeIndex).toBe(parentIndex);
    } finally {
      document.removeEventListener('keydown', mark, true);
    }
  });

  // CTX-KEY-07 not replicated (ADR 04 Amendments 2026-10-18): ContextMenu's root menu is nested under the context-menu
  // parent, and `keepOpenOnCrossOrientationKey` keeps it open on its cross-orientation close key (CMP-KEY-27).
  it('port: a nested list with keepOpenOnCrossOrientationKey stays open on its cross-orientation close key, which another nested list closes on', async () => {
    const tree = menuTree(nestedMenu());
    await userClick(tree.byText('Edit'));
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowRight');
    expect(tree.byText('Text')).toBe(document.activeElement);

    // Without the option the vertical submenu closes on ArrowLeft and returns the focus to its trigger.
    await keyboard('ArrowLeft');
    expect(tree.menu('Copy as').openRequests.at(-1)).toMatchObject({ open: false, reason: 'list-navigation', triggerId: null });
    expect(tree.menu('Copy as').popup.open).toBe(false);
    expect(tree.byText('Copy as')).toBe(document.activeElement);

    const kept = menuTree({ ...nestedMenu(), label: 'Edit 2', items: nestedMenu().items.map((item) => ('items' in item && item.label === 'Copy as' ? { ...item, label: 'Copy as 2', list: { keepOpenOnCrossOrientationKey: true } } : item)) });
    await userClick(kept.byText('Edit 2'));
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowDown');
    await keyboard('ArrowRight');
    const text = Array.from(kept.menu('Copy as 2').floating!.querySelectorAll<HTMLElement>('button')).find((element) => element.textContent === 'Text')!;
    expect(text).toBe(document.activeElement);

    const event = keyDown(text, 'ArrowLeft');
    expect(kept.menu('Copy as 2').openRequests.filter((request) => !request.open)).toEqual([]);
    expect(kept.menu('Copy as 2').popup.open).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });
});

// The keyboard relay (M5 track 1, Deliverable 7; CMP-KEY-14; ADR 04 Amendments 2026-11-03 (4); design point 3 (a), settled
// by the orchestrator 2026-11-04): a composite root publishes its key resolution under a symbol on its element;
// `relayKeyboardEvent(rootElement, event)` runs it for a keydown that did not bubble through the root and stops the event
// when handled; a list whose `relayElement` names the root in its references relays the keydowns its floating handle did
// not stop (MenuRoot.tsx:692-699). The host is a test-only menubar: a horizontal composite root of three buttons, whose
// "Edit" item is the trigger of a menu (Menubar's: nested under the bar's horizontal orientation) portaled outside it.
describe.each([false, true])('list keyboard relay (port, synchronous: %s)', (synchronous) => {
  interface Bar {
    root: HTMLElement;
    items: HTMLElement[];
    fake: FakeTwin;
    handle: TwinHandle;
  }

  const bars: Bar[] = [];
  const cleanups: Array<() => void> = [];
  let barIds = 0;

  afterEach(() => {
    for (const bar of bars.splice(0)) {
      bar.handle.dispose();
    }
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
  });

  /** Records whether each keydown reached the document, which a stopped event does not. */
  function documentKeys(): string[] {
    const keys: string[] = [];
    const listener = (event: KeyboardEvent) => keys.push(event.key);
    document.addEventListener('keydown', listener);
    cleanups.push(() => document.removeEventListener('keydown', listener));
    return keys;
  }

  function menubar(direction: 'ltr' | 'rtl' = 'ltr'): Bar {
    barIds += 1;
    const root = document.createElement('div');
    root.setAttribute('role', 'menubar');
    const items = ['File', 'Edit', 'View'].map((label, index) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.id = `menubar-${barIds}-item-${index}`;
      element.textContent = label;
      element.setAttribute('tabindex', '-1');
      return element;
    });
    root.append(...items);
    document.body.appendChild(root);
    const fake = createFakeTwin({ synchronous });
    const options: CompositeOptions = {
      orientation: 'horizontal',
      loopFocus: true,
      enableHomeAndEndKeys: true,
      stopEventPropagation: true,
      highlightItemOnHover: false,
      modifierKeys: [],
      direction,
      items: items.map((element) => ({ id: element.id, tabIndex: null })),
      selectOnNavigation: false,
      reportFocusLeave: false,
      reportHighlight: false,
      reportHandledKeys: true,
    };
    const bar: Bar = { root, items, fake, handle: attach(root, JSON.stringify(options), fake.twin) };
    bars.push(bar);
    return bar;
  }

  function barMenu(bar: Bar, relay = true): MenuTree {
    return menuTree(
      {
        label: 'Edit',
        items: [{ label: 'Undo' }, { label: 'Redo' }],
        list: { nested: true, parentOrientation: 'horizontal', ...(relay ? { relayElement: 0 } : {}) },
      },
      { synchronous, rootTrigger: bar.items[1]!, references: [bar.root] },
    );
  }

  async function openFromBar(bar: Bar, tree: MenuTree): Promise<HTMLElement> {
    bar.items[1]!.focus();
    keyDown(bar.items[1]!, 'ArrowDown');
    const undo = await vi.waitFor(() => {
      const found = tree.byText('Undo');
      expect(found).toBe(document.activeElement);
      return found;
    });
    return undo;
  }

  it('port: a keydown the list does not stop is relayed to the composite root its relayElement names, and a key it handles is not', async () => {
    const bar = menubar();
    const tree = barMenu(bar);
    const undo = await openFromBar(bar, tree);
    expect(bar.items[1]!.getAttribute('tabindex')).toBe('0');

    // The list handles ArrowDown: nothing reaches the bar.
    keyDown(undo, 'ArrowDown');
    expect(tree.byText('Redo')).toBe(document.activeElement);
    expect(bar.items[1]!.getAttribute('tabindex')).toBe('0');

    // ArrowRight is no key of the vertical list: the bar moves to the next item, and the event stops there.
    const reached = documentKeys();
    const event = keyDown(tree.byText('Redo'), 'ArrowRight');
    expect(event.defaultPrevented).toBe(true);
    expect(reached).toEqual([]);
    expect(bar.items[2]!.getAttribute('tabindex')).toBe('0');
    await flushMicrotasks();
    expect(document.activeElement).toBe(bar.items[2]);

    if (synchronous) {
      // WebAssembly: the bar's `navigate` point runs the bar's handlers for the relayed key (option (i)).
      expect(bar.fake.decisions.map((decision) => [decision.point, decision.event.key])).toEqual([[NAVIGATE_POINT, 'ArrowRight']]);
      expect(bar.fake.reported('OnKeyHandled')).toEqual([]);
    } else {
      // Server: the bar's handled-key report runs them.
      expect(bar.fake.reported<{ event: { key: string } }>('OnKeyHandled').map((report) => report.event.key)).toEqual(['ArrowRight']);
    }
  });

  it('port: a nested close key that is the bar\'s main key closes the menu and is relayed, moving the bar to the previous item', async () => {
    const bar = menubar();
    const tree = barMenu(bar);
    const undo = await openFromBar(bar, tree);

    const event = keyDown(undo, 'ArrowLeft');

    expect(tree.root.openRequests.at(-1)).toMatchObject({ open: false, reason: 'list-navigation' });
    expect(event.defaultPrevented).toBe(true);
    expect(bar.items[0]!.getAttribute('tabindex')).toBe('0');
    await flushMicrotasks();
    expect(document.activeElement).toBe(bar.items[0]);
  });

  // The reviews of the fixes, 2026-12-16: the keys after it ran on the menu the focus had left, or nowhere when the arrow closes
  // its own menu first, as the one towards the previous menu does.
  it.each([
    ['ArrowRight', 'ltr', 2],
    ['ArrowLeft', 'ltr', 0],
    ['ArrowLeft', 'rtl', 2],
    ['ArrowRight', 'rtl', 0],
  ] as const)('port: the keys held after an %s the menu relays to its %s bar go to the next menu\'s trigger', async (arrow, direction, to) => {
    const bar = menubar(direction);
    const list = { focusItemOnOpen: true, nested: true, parentOrientation: 'horizontal' as const, rtl: direction === 'rtl' };
    // The close the arrow asks for comes a round trip later, so the menu is still open as the trigger takes the focus.
    const session = { onOpenChange: (opens: boolean, details: { cancel(): void }) => (opens ? undefined : details.cancel()) };
    const edit = createListHarness({ synchronous, reference: bar.items[1]!, items: ['Undo', 'Redo'], list, floatingList: { relayElement: 0 }, references: [bar.root], session });
    const next = createListHarness({ synchronous, reference: bar.items[to]!, items: ['Zoom'], list, session: { onOpenChange: (_, details) => details.cancel() } });
    cleanups.push(() => edit.dispose(), () => next.dispose());
    bar.items[1]!.focus();
    edit.popup.setOpen(true, 'none');
    const heard: string[] = [];
    const listener = (event: KeyboardEvent) => heard.push(`${event.key} ${(event.target as HTMLElement).textContent}`);
    edit.showList().addEventListener('keydown', listener);
    for (const key of [arrow, 'ArrowDown', 'Enter']) {
      keyDown(bar.items[1]!, key);
    }
    bar.items[to]!.addEventListener('keydown', listener, true);

    edit.setOpen(true);
    const name = bar.items[to]!.textContent;
    await vi.waitFor(() => {
      expect(heard).toEqual([`${arrow} Undo`, `ArrowDown ${name}`, `Enter ${name}`]);
    });
    // The focus the open had queued for its first item does not follow it there.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(document.activeElement).toBe(bar.items[to]);
  });

  // The second review of the fixes, 2026-12-16: the list kept the arrow for an open that the Escape had taken back, and the keys
  // after it ran the old menu's command.
  it('port: an arrow after the Escape that takes an open back goes to the bar, while that open or its list still arrives', { tags: ['coverage'] }, async () => {
    const bar = menubar();
    const list = { focusItemOnOpen: true, nested: true, parentOrientation: 'horizontal' as const };
    const edit = createListHarness({ synchronous, reference: bar.items[1]!, items: ['Undo', 'Redo'], list, floatingList: { relayElement: 0 }, references: [bar.root], session: { deferred: true } });
    cleanups.push(() => edit.dispose());
    edit.popup.updateSession({ session: { dismiss: {} } });
    bar.items[1]!.focus();
    edit.popup.setOpen(true, 'none');
    edit.showList();
    keyDown(bar.items[1]!, 'Escape');
    keyDown(bar.items[1]!, 'ArrowRight');
    // C# runs the close before the list's handle attaches.
    edit.popup.runRequests();
    await flushMicrotasks();
    expect(document.activeElement).toBe(bar.items[2]);
  });

  // MNU-KEY-20 with MNU-KEY-21 (the Dialog audit's F1 follow-up, 2026-12-01): MenuRoot.tsx:692-699 relays a keydown only
  // when `!event.isPropagationStopped()`, and inside a toolbar the popup's own stop (MenuPopup.tsx:169-173) runs first. The
  // port's popup marks the key instead (`dom`'s stopCompositeKeyAt), here from a capture listener on the document, before
  // the list handle runs, as the popup module's listener, attached first, does: the marked key is not relayed.
  it('port: a keydown the menu\'s popup marked for the composites around it (a menu inside a toolbar) is not relayed to the bar', async () => {
    const bar = menubar();
    const tree = barMenu(bar);
    const mark = (event: KeyboardEvent) => {
      const floating = tree.root.floating;
      if (floating && event.target instanceof Node && floating.contains(event.target)) {
        stopCompositeKeyAt(event, floating);
      }
    };
    document.addEventListener('keydown', mark, true);
    cleanups.push(() => document.removeEventListener('keydown', mark, true));
    const undo = await openFromBar(bar, tree);

    // Unmarked, ArrowRight, no key of the vertical list, moves the bar to View (the first title of this block).
    const event = keyDown(undo, 'ArrowRight');
    await flushMicrotasks();

    expect(event.defaultPrevented).toBe(false);
    expect(bar.items[1]!.getAttribute('tabindex')).toBe('0');
    expect(bar.items[2]!.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(undo);
    expect(bar.fake.reported('OnKeyHandled')).toEqual([]);
  });

  it('port: without relayElement a keydown the list does not stop leaves the bar unchanged', async () => {
    const bar = menubar();
    const relayed = barMenu(bar);
    const undo = await openFromBar(bar, relayed);
    keyDown(undo, 'ArrowRight');
    expect(bar.items[2]!.getAttribute('tabindex')).toBe('0');
    relayed.dispose();
    trees.splice(trees.indexOf(relayed), 1);

    const other = menubar();
    const tree = barMenu(other, false);
    const otherUndo = await openFromBar(other, tree);
    const event = keyDown(otherUndo, 'ArrowRight');
    expect(event.defaultPrevented).toBe(false);
    expect(other.items[1]!.getAttribute('tabindex')).toBe('0');
    expect(other.items[2]!.getAttribute('tabindex')).toBe('-1');
  });
});

describe('relayKeyboardEvent (port)', () => {
  it('port: runs a composite root\'s key resolution for a keydown that did not bubble through it, stops it when handled, and returns false for an element that is no root', async () => {
    const root = document.createElement('div');
    const items = ['a', 'b', 'c'].map((label, index) => {
      const element = document.createElement('button');
      element.id = `relay-item-${index}`;
      element.textContent = label;
      return element;
    });
    root.append(...items);
    const outside = document.createElement('button');
    document.body.append(root, outside);
    const fake = createFakeTwin();
    const handle = attach(
      root,
      JSON.stringify({
        orientation: 'horizontal',
        loopFocus: true,
        enableHomeAndEndKeys: false,
        stopEventPropagation: false,
        highlightItemOnHover: false,
        modifierKeys: [],
        direction: 'ltr',
        items: items.map((element) => ({ id: element.id, tabIndex: null })),
        selectOnNavigation: false,
        reportFocusLeave: false,
        reportHighlight: true,
      } satisfies CompositeOptions),
      fake.twin,
    );
    const reached: string[] = [];
    const onDocumentKeyDown = (event: KeyboardEvent) => reached.push(event.key);
    document.addEventListener('keydown', onDocumentKeyDown);
    try {
      const results: boolean[] = [];
      outside.addEventListener('keydown', (event) => {
        results.push(relayKeyboardEvent(root, event));
        results.push(relayKeyboardEvent(outside, event));
      });

      // The root's own `stopEventPropagation` is off: the relay stops the handled event all the same.
      const event = keyDown(outside, 'ArrowRight');

      expect(results).toEqual([true, false]);
      expect(event.defaultPrevented).toBe(true);
      expect(reached).toEqual([]);
      expect(fake.reported('OnHighlightChange')).toEqual([{ index: 1 }]);
      await flushMicrotasks();
      expect(document.activeElement).toBe(items[1]);

      // A key the root does not act on is not handled, and nothing stops it.
      keyDown(outside, 'ArrowDown');
      expect(results.slice(2)).toEqual([false, false]);
      expect(reached).toEqual(['ArrowDown']);
    } finally {
      document.removeEventListener('keydown', onDocumentKeyDown);
      handle.dispose();
    }
  });
});

interface EmojiPicker {
  readonly button: HTMLElement;
  /** C#'s mirror of the highlight (`emoji-picker-active-index`). */
  readonly activeIndex: number | null;
  input(): HTMLInputElement;
  option(name: string): HTMLElement;
  /** userEvent's keyboard: a keydown per character on the input, and the input's change. */
  type(text: string): void;
  press(key: string): void;
  unmount(): void;
}

/**
 * EmojiPicker.tsx's `Main` as C# would render it: the button is the popup's trigger (a click opens, the session's
 * dismissal is on), and the list's reference is the search input inside the popup, so the reference handle attaches to
 * it with the floating handle when the popup renders; the focus manager's initial focus lands on the input. The input's
 * change clears the highlight by a request and filters the options.
 */
function emojiPicker(): EmojiPicker {
  const emojis = ['apple', 'orange', 'watermelon', 'strawberry', 'pear', 'banana', 'pineapple', 'cherry', 'peach'];
  let render: () => void = () => {};
  const popup = createPopupHarness({ onOpenChange: () => queueMicrotask(() => render()) });
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Choose emoji');
  document.body.appendChild(button);
  popup.attachSession({ session: { dismiss: {} } });
  popup.attachTrigger(button, { trigger: { click: {} } });
  popup.setReference(button);

  let search = '';
  let revision = 0;
  let activeIndex: number | null = null;
  let floating: HTMLElement | null = null;
  let input: HTMLInputElement | null = null;
  let listbox: HTMLElement | null = null;
  let floatingHandle: TwinHandle | null = null;
  let referenceHandle: TwinHandle | null = null;

  const twin: DotNetTwin = {
    invokeMethod<T>(): T {
      throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
    },
    invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
      if (methodName === LIST_HIGHLIGHT_REPORT) {
        const payload = JSON.parse(args[0] as string) as CompositeListHighlightReport | CompositeListHighlightReport[];
        activeIndex = (Array.isArray(payload) ? payload.at(-1)! : payload).index;
      }
      return Promise.resolve(undefined as T);
    },
  };

  const common = (): CompositeOptions =>
    ({
      orientation: 'both',
      loopFocus: true,
      enableHomeAndEndKeys: false,
      stopEventPropagation: true,
      highlightItemOnHover: false,
      modifierKeys: [],
      direction: 'ltr',
      items: [],
      selectOnNavigation: false,
      reportFocusLeave: false,
      reportHighlight: false,
      sessionToken: popup.token,
      list: {
        orientation: 'horizontal',
        loopFocus: true,
        focusItemOnOpen: false,
        virtual: true,
        allowEscape: true,
        grid: true,
        cols: 3,
        ...(revision > 0 ? { highlight: { index: null, revision } } : {}),
      },
    }) as CompositeOptions;

  const renderOptions = (): void => {
    const filtered = emojis.filter((name) => name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
    listbox!.replaceChildren(
      ...filtered.map((name) => {
        const element = document.createElement('button');
        element.id = `${popup.token}-${name}`;
        element.type = 'button';
        element.setAttribute('role', 'option');
        element.setAttribute('aria-label', name);
        element.setAttribute('tabindex', '-1');
        element.setAttribute('data-option', '');
        element.disabled = name === 'orange';
        element.textContent = name;
        return element;
      }),
    );
  };

  const floatingOptions = (): string =>
    JSON.stringify({
      ...common(),
      floating: {},
      items: Array.from(listbox!.querySelectorAll<HTMLElement>('[data-option]'), (element) => ({ id: element.id, tabIndex: null })),
    });
  const referenceOptions = (): string => JSON.stringify({ ...common(), reference: {} });

  // The input's onChange: `setActiveIndex(null)` and the new search, one render batch.
  const onChange = (): void => {
    revision += 1;
    search = input!.value;
    renderOptions();
    floatingHandle?.update(floatingOptions());
    referenceHandle?.update(referenceOptions());
  };

  render = () => {
    if (popup.open && !floating) {
      floating = document.createElement('div');
      floating.id = `${popup.token}-floating`;
      floating.setAttribute('role', 'menu');
      input = document.createElement('input');
      input.placeholder = 'Search emoji';
      input.addEventListener('input', onChange);
      listbox = document.createElement('div');
      listbox.setAttribute('role', 'listbox');
      floating.append(input, listbox);
      renderOptions();
      document.body.appendChild(floating);
      popup.attachFloating(floating);
      floatingHandle = attach(floating, floatingOptions(), twin);
      referenceHandle = attach(input, referenceOptions(), twin);
      input.focus();
    } else if (!popup.open && floating) {
      floatingHandle?.dispose();
      referenceHandle?.dispose();
      floatingHandle = null;
      referenceHandle = null;
      floating.remove();
      floating = null;
      search = '';
    }
  };

  const picker: EmojiPicker = {
    button,
    get activeIndex() {
      return activeIndex;
    },
    input() {
      if (!input) {
        throw new Error('the emoji picker is not open');
      }
      return input;
    },
    option(name) {
      const found = listbox?.querySelector<HTMLElement>(`[aria-label="${name}"]`);
      if (!found) {
        throw new Error(`no option ${name}`);
      }
      return found;
    },
    type(text) {
      for (const key of text) {
        keyDown(picker.input(), key);
        picker.input().value += key;
        picker.input().dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    press(key) {
      keyDown(document.activeElement ?? document.body, key);
    },
    unmount() {
      floatingHandle?.dispose();
      referenceHandle?.dispose();
      popup.dispose();
      floating?.remove();
      button.remove();
    },
  };
  pickers.push(picker);
  return picker;
}

const pickers: EmojiPicker[] = [];

afterEach(() => {
  for (const picker of pickers.splice(0)) {
    picker.unmount();
  }
});

/** The options a list handle in a role receives, with the module's roving fields at the twin's values. */
function listHandleOptions(token: string, list: CompositeOptions['list'], role: Partial<CompositeOptions>): string {
  return JSON.stringify({
    orientation: 'both',
    loopFocus: true,
    enableHomeAndEndKeys: false,
    stopEventPropagation: true,
    highlightItemOnHover: false,
    modifierKeys: [],
    direction: 'ltr',
    items: [],
    selectOnNavigation: false,
    reportFocusLeave: false,
    reportHighlight: false,
    sessionToken: token,
    list,
    ...role,
  } satisfies CompositeOptions);
}

// useListNavigation.test.tsx:1396 (CMP-STA-40), on DOM built after `test/floating-ui-tests/ListboxFocus.tsx`: an open
// popup with no reference handle (the button carries no reference props), a listbox whose floating handle holds four
// options, the consumer's initial `activeIndex` of 1 as C#'s first highlight request, and the button's click as C#'s
// `setSelectedIndex(1)`.
describe('useListNavigation (ListboxFocus)', () => {
  it('selectedIndex changing does not steal focus', async () => {
    const popup = createPopupHarness({ open: true });
    popup.attachSession();
    const reference = document.createElement('button');
    reference.type = 'button';
    reference.setAttribute('data-testid', 'reference');
    reference.textContent = 'Select';
    const floating = document.createElement('div');
    floating.id = `${popup.token}-listbox`;
    floating.setAttribute('role', 'listbox');
    const options = ['Apple', 'Blueberry', 'Watermelon', 'Banana'].map((label, index) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.id = `${popup.token}-option-${index}`;
      element.setAttribute('role', 'option');
      element.setAttribute('tabindex', '-1');
      element.textContent = label;
      return element;
    });
    floating.append(...options);
    document.body.append(reference, floating);
    popup.attachFloating(floating);
    let selectedIndex: number | null = null;
    const floatingOptions = (): string =>
      listHandleOptions(
        popup.token,
        { focusItemOnHover: false, typeahead: { resetMs: 750 }, highlight: { index: 1, revision: 1 }, ...(selectedIndex !== null ? { selectedIndex } : {}) },
        { floating: {}, items: options.map((element) => ({ id: element.id, tabIndex: null, label: element.textContent ?? '' })) },
      );
    const handle = attach(floating, floatingOptions(), createFakeTwin().twin);
    reference.addEventListener('click', () => {
      selectedIndex = 1;
      handle.update(floatingOptions());
    });
    options.forEach((element, index) =>
      element.addEventListener('click', () => {
        selectedIndex = index;
        handle.update(floatingOptions());
      }),
    );

    try {
      // TODO: This feels like a bug. It's the animation frame callback from `enqueueFocus` sometimes
      // kicking in after the click instead before, which causes flakeyness in this test as the wrong
      // element will be focused.
      await waitFor(() => {
        expect(document.activeElement?.getAttribute('role')).toBe('option');
      });

      await userClick(reference);

      await waitFor(() => {
        expect(reference).toBe(document.activeElement);
      });
      // The frames a focus would wait for have passed.
      await nextTask();
      await nextTask();
      expect(reference).toBe(document.activeElement);
    } finally {
      handle.dispose();
      popup.dispose();
    }
  });
});

// useListNavigation.webkit.test.tsx's two titles, verbatim, with `platform.engine.webkit` stubbed: the platform module is
// mocked and the module graph re-imported for the test, as the focus-manager tests stub it. Base UI's `App` again.
describe('useListNavigation (WebKit)', () => {
  async function webkitHarness(): Promise<{ harness: ListHarness; cleanup: () => Promise<void> }> {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit: true } } };
    });
    const isolated = await import('./test-support/list-harness');
    const interactions = await import('./interactions');
    const focusManager = await import('./focus-manager');
    const transitions = await import('./transitions');
    const harness = isolated.createListHarness();
    return {
      harness,
      cleanup: async () => {
        harness.dispose();
        interactions.resetInteractionsForTest();
        focusManager.resetFocusManagerState();
        transitions.resetFrameScheduler();
        vi.doUnmock('./platform');
        vi.resetModules();
      },
    };
  }

  /** `fireEvent.mouseMove` / `pointerMove`: no movement unless given, as WebKit's stationary events carry. */
  function stationary<T extends MouseEvent>(type: string, Constructor: new (type: string, init: PointerEventInit) => T, target: HTMLElement, init: PointerEventInit = {}): void {
    target.dispatchEvent(new Constructor(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  }

  it('ignores stationary mousemove events fired when the list scrolls beneath the pointer', async () => {
    const { harness, cleanup } = await webkitHarness();
    try {
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(harness.item(0)).toBe(document.activeElement);
      });

      // WebKit fires a `mousemove` event with zero movement deltas on the item
      // that moves under the stationary pointer during a keyboard-driven scroll.
      stationary('mousemove', MouseEvent, harness.item(1));
      expect(harness.item(0)).toBe(document.activeElement);
      expect(highlighted(harness.item(1))).toBe(false);

      // An actual pointer movement still moves the highlight.
      stationary('mousemove', MouseEvent, harness.item(1), { movementX: 10, movementY: 10 });
      await waitFor(() => {
        expect(harness.item(1)).toBe(document.activeElement);
      });
      expect(highlighted(harness.item(1))).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('keeps keyboard modality when a stationary pointermove fires on the floating element', async () => {
    const { harness, cleanup } = await webkitHarness();
    try {
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(harness.item(0)).toBe(document.activeElement);
      });

      // The stationary sequence bubbles a `pointermove` through the floating
      // element before the item receives the `mousemove`.
      stationary('pointermove', PointerEvent, harness.floating!, { pointerType: 'mouse' });
      stationary('mousemove', MouseEvent, harness.item(1));
      expect(harness.item(0)).toBe(document.activeElement);

      // Scrolling can also move the active item out from under the pointer. This
      // must not reset the keyboard highlight as though the pointer had left it.
      harness.item(0).dispatchEvent(
        new PointerEvent('pointerleave', { bubbles: false, cancelable: false, composed: true, pointerType: 'mouse', relatedTarget: harness.floating }),
      );
      expect(highlighted(harness.item(0))).toBe(true);
    } finally {
      await cleanup();
    }
  });
});

// Port titles for CMP rows with `Test: none` (M5 track 1, issue 159; the M2 "none (port L3)" precedent), positive first.
describe('list navigation rows without a Base UI title (port)', () => {
  // `:45`/`:63` (settled by the orchestrator 2026-11-11, option (a)): on Server the floating list attaches a round trip after
  // the open, so the keys pressed meanwhile are held and replayed once the list attaches. One title, so the red check runs
  // the guards against the base too: without the replay its first half fails. The bound: the keys in the order pressed (the
  // audit of 2026-12-01, which replaced 2026-11-11's newest key only: Base UI's list moves once per key), dropped by a close
  // or by a key the list cannot hold (PR 193 delta review F1).
  it('port: the navigation keys pressed on the open reference before the list attaches are replayed in order once it attaches; a key the list does not navigate with is not held, and a close or a key the list cannot hold drops the held keys', async () => {
    const harness = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    harness.reference.focus();
    // C# commits the open; its render, which mounts the list, comes later.
    harness.popup.setOpen(true, 'none');
    expect(harness.floating).toBeNull();

    // EDGE-09's toolbar arrow: ArrowLeft on a vertical list is not the list's, so it is neither stopped nor held.
    const left = keyDown(harness.reference, 'ArrowLeft');
    const kept = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'ArrowDown')];
    harness.setOpen(true);

    await waitFor(() => {
      expect(harness.activeIndex).toBe(1);
    });
    expect([kept.map((event) => event.defaultPrevented), left.defaultPrevented, harness.highlights.map((report) => report.index)]).toEqual([[true, true], false, [0, 1]]);

    const closed = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    closed.reference.focus();
    closed.popup.setOpen(true, 'none');
    keyDown(closed.reference, 'ArrowDown');
    closed.popup.setOpen(false, 'none');
    closed.popup.setOpen(true, 'none');
    closed.setOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(closed.highlights).toEqual([]);

    // A typed character after the arrow: Base UI's highlight would be cleared by the typing, so the arrow is not replayed.
    const typed = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    typed.reference.focus();
    typed.popup.setOpen(true, 'none');
    keyDown(typed.reference, 'ArrowDown');
    keyDown(typed.reference, 'e');
    typed.setOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(typed.highlights).toEqual([]);
  });

  // The audit of 2026-12-01 (Combobox F3): Combobox's Enter on its input is its own module's, which asks the list to hold it,
  // so it follows the arrow pressed before it as Base UI's Enter meets the highlight that arrow made.
  it('port: a key another module holds on the open reference keeps its place after the held keys and runs once the list attaches; nothing is held on a closed or attached list, and a close drops the held key', async () => {
    const enter = (): KeyboardEvent => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
    const harness = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    const seen: Array<string | null> = [];
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    keyDown(harness.reference, 'ArrowDown');
    const held = enter();
    const holds = holdListKey(harness.reference, held, () => seen.push(harness.reference.getAttribute('aria-activedescendant')));
    expect([holds, held.defaultPrevented, seen]).toEqual([true, true, []]);

    harness.setOpen(true);
    await waitFor(() => {
      expect(seen).toEqual([harness.item(0).id]);
    });
    const attached = enter();
    expect([holdListKey(harness.reference, attached, () => seen.push('attached')), attached.defaultPrevented]).toEqual([false, false]);

    const closed = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    closed.reference.focus();
    expect(holdListKey(closed.reference, enter(), () => seen.push('closed'))).toBe(false);
    closed.popup.setOpen(true, 'none');
    expect(holdListKey(closed.reference, enter(), () => seen.push('dropped'))).toBe(true);
    closed.popup.setOpen(false, 'none');
    closed.popup.setOpen(true, 'none');
    closed.setOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([harness.item(0).id]);
  });

  // The audit of 2026-12-01 (Composite F4; CMP-ALG-08's virtualized gaps, AriaCombobox.tsx:1076's `listRef.current.length`):
  // a virtualized list's padded elements are built once per registry rebuild, not on every read (several per key).
  it('port: a virtualized list builds its padded elements once per registry rebuild, not once per key', async () => {
    const itemCount = 10_000;
    const harness = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], session: { open: true }, list: { virtual: true, loopFocus: false, itemCount } });
    harness.reference.focus();
    const from = vi.spyOn(Array, 'from');
    const padded = (): number => from.mock.calls.filter(([source]) => (source as { length?: number }).length === itemCount).length;

    for (let press = 0; press < 3; press += 1) {
      keyDown(harness.reference, 'ArrowDown');
    }
    await waitFor(() => {
      expect(harness.activeIndex).toBe(2);
    });
    const afterKeys = padded();
    harness.setItems(['a', 'b', 'c', 'd']);
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(harness.activeIndex).toBe(3);
    });

    // At most one build for the keys on the attach's registry, and one for the rebuild that added "d".
    expect([afterKeys <= 1, padded() - afterKeys <= 1]).toEqual([true, true]);
  });

  // The review of 2026-12-01: a keydown an input method owns (`isComposing`, or `which` 229 while composing) navigates its
  // candidates; the list neither holds nor prevents it, as commonOnKeyDown leaves it (CMP-KEY-25).
  it('port: a key that belongs to a composition is never held on an unattached list', async () => {
    const harness = app({ reference: 'input', floatingRole: 'listbox', items: ['a', 'b', 'c'], list: { virtual: true, focusItemOnOpen: false } });
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');

    // A browser sends a composition's keydown with `isComposing` and `which` 229; some send `which` 229 alone.
    const composing = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true, isComposing: true });
    Object.defineProperty(composing, 'which', { value: 229 });
    harness.reference.dispatchEvent(composing);
    const candidate = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(candidate, 'which', { value: 229 });
    harness.reference.dispatchEvent(candidate);
    harness.setOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([composing.defaultPrevented, candidate.defaultPrevented, harness.highlights]).toEqual([false, false, []]);
  });

  it('port: in grid mode a typeable combobox input with no highlight keeps ArrowLeft and ArrowRight for its caret (CMB-KEY-13)', () => {
    const harness = app({
      reference: 'input',
      floatingRole: 'grid',
      items: ['a', 'b', 'c', 'd'],
      rowSize: 2,
      itemAttributes: () => ({ role: 'gridcell' }),
      session: { open: true },
      list: { virtual: true, orientation: 'horizontal', grid: true },
    });
    harness.reference.focus();

    const released = [keyDown(harness.reference, 'ArrowLeft'), keyDown(harness.reference, 'ArrowRight')];

    expect([released.map((event) => event.defaultPrevented), harness.highlights.length]).toEqual([[false, false], 0]);
  });

  // CMP-STR-06: the reference, trigger and floating roles act through their own handles, the item role through the
  // floating handle's delegated listeners; with `enabled: false` no role acts.
  it('port: the reference, trigger, floating and item roles act through their handles, and with enabled false none acts', async () => {
    const harness = app({ list: { virtual: false } });
    const trigger = document.createElement('button');
    trigger.id = `${harness.popup.token}-second-trigger`;
    document.body.appendChild(trigger);
    const fake = createFakeTwin();
    const triggerHandle = attach(trigger, listHandleOptions(harness.popup.token, {}, { trigger: {} }), fake.twin);
    try {
      // The trigger role: a second trigger requests the open for itself.
      keyDown(trigger, 'ArrowDown');
      expect(fake.reported('OnListOpenRequest')).toEqual([expect.objectContaining({ open: true, reason: 'list-navigation', triggerId: trigger.id })]);

      // The reference role opens; the floating role moves the highlight; the item role follows the pointer.
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      keyDown(menu(harness), 'ArrowDown');
      expect(document.activeElement).toBe(harness.item(1));
      mouseMove(harness.item(2));
      expect(document.activeElement).toBe(harness.item(2));
      expect(highlighted(harness.item(2))).toBe(true);

      harness.update({ enabled: false });
      triggerHandle.update(listHandleOptions(harness.popup.token, { enabled: false }, { trigger: {} }));

      expect([0, 1, 2].some((index) => highlighted(harness.item(index)))).toBe(false);
      const moved = keyDown(menu(harness), 'ArrowUp');
      mouseMove(harness.item(0));
      expect(moved.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(harness.item(2));
      expect(highlighted(harness.item(0))).toBe(false);
      keyDown(trigger, 'ArrowDown');
      expect(fake.reported('OnListOpenRequest')).toHaveLength(1);
      harness.setOpen(false);
      const requests = harness.openRequests.length;
      const opening = keyDown(harness.reference, 'ArrowDown');
      expect(opening.defaultPrevented).toBe(false);
      expect(harness.openRequests).toHaveLength(requests);
      expect(harness.floating).toBeNull();
    } finally {
      triggerHandle.dispose();
    }
  });

  // CMP-STA-32 (ADR 04 Amendments 2026-11-03 (2)): C#'s highlight requests by revision; the cursor follows a request.
  it('port: a C# highlight request moves the highlight and the cursor, so the next key steps from it', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    harness.update({ highlight: { index: 2, revision: 1 } });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
    expect(highlighted(harness.item(2))).toBe(true);
    expect(harness.highlights.at(-1)).toMatchObject({ index: 2, revision: 1, event: null });

    keyDown(menu(harness), 'ArrowUp');
    expect(document.activeElement).toBe(harness.item(1));
  });

  it('port: a C# highlight request whose revision was already applied is ignored, and a newer one applies', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    harness.update({ highlight: { index: 2, revision: 1 } });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
    keyDown(menu(harness), 'ArrowUp');
    expect(highlighted(harness.item(1))).toBe(true);

    // A later render resends the latest request with an unrelated change: the stale revision moves nothing.
    harness.update({ loopFocus: true });
    expect(highlighted(harness.item(1))).toBe(true);
    expect(document.activeElement).toBe(harness.item(1));

    harness.update({ highlight: { index: 0, revision: 2 } });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(harness.highlights.at(-1)).toMatchObject({ index: 0, revision: 2 });
  });

  // MNU-STA-19, CMP-STA-32 with decision 6's revision rule (ADR 04 Amendments 2026-11-18; issue 271): each user-origin
  // highlight the module reports is an act, numbered on the report; C# stamps a request with the last act it has seen, and a
  // request older than the module's last act loses to it, the module reporting its own highlight under the request's revision.
  it('port: a C# highlight request made before a newer user highlight loses to it, and one made after it applies', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    const seen = (harness.highlights.at(-1) as { act?: number }).act ?? 0;
    keyDown(menu(harness), 'ArrowDown');
    expect(highlighted(harness.item(1))).toBe(true);

    harness.update({ highlight: { index: null, revision: 1, act: seen } } as never);
    expect(highlighted(harness.item(1))).toBe(true);
    expect(document.activeElement).toBe(harness.item(1));
    expect(harness.highlights.at(-1)).toMatchObject({ index: 1, revision: 1, event: null });

    const latest = (harness.highlights.at(-1) as { act?: number }).act ?? 0;
    harness.update({ highlight: { index: 2, revision: 2, act: latest } } as never);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
    expect(harness.highlights.at(-1)).toMatchObject({ index: 2, revision: 2 });
  });

  // The scenario suite, 2026-12-15: a submenu trigger's blur has C# clear the parent menu's highlight, so on Server the clear
  // reached the module after the user was back on the trigger, and the next ArrowUp started from the end of the menu.
  it('port: a cleared highlight C# sent before the focus came back to the item loses to it', async () => {
    const harness = app({ itemRegistration: (index) => ({ submenuTrigger: index === 1 }) });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    keyDown(menu(harness), 'ArrowDown');
    const seen = (harness.highlights.at(-1) as { act?: number }).act ?? 0;
    const submenuItem = document.createElement('button');
    document.body.append(submenuItem);
    submenuItem.focus();
    harness.item(1).focus();

    harness.update({ highlight: { index: null, revision: 1, act: seen } } as never);

    expect(highlighted(harness.item(1))).toBe(true);
    // C# hears of the return, so a clear it sends from then on is the newer one.
    const latest = (harness.highlights.at(-1) as { act?: number }).act ?? 0;
    harness.update({ highlight: { index: null, revision: 2, act: latest } } as never);
    expect(highlighted(harness.item(1))).toBe(false);
    submenuItem.remove();
  });

  // The scenario suite, 2026-12-16: the page's first menu closes on its item while `focus-manager.js` is still on its way, so
  // only the list has seen where the focus came from. Base UI's manager records it in the commit that opens the menu.
  it('port: a dialog opened by an item of a menu whose focus manager never attached returns focus to the trigger', async () => {
    const harness = app();
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    harness.setOpen(false);
    await settle();
    expect(document.activeElement).toBe(document.body);

    const dialog = document.createElement('div');
    dialog.setAttribute('data-open', '');
    dialog.append(document.createElement('button'));
    document.body.append(dialog);
    const manager = attachFocusManager(dialog, JSON.stringify({ treatPopupAsFloatingElement: true, openInteractionType: null }), createFakeTwin().twin);
    await waitFor(() => {
      expect(document.activeElement).toBe(dialog.firstElementChild);
    });
    manager.dispose();
    await settle();

    expect(document.activeElement).toBe(harness.reference);
  });

  // The scenario suite, 2026-12-15: C# learns the items' order, and with it the selected item's index, from the list that just
  // showed, so on Server the index reaches the module a round trip later, behind the first keys typed into the list.
  it('port: a selected index C# sent before a newer user highlight moves nothing, and one sent after it moves the highlight', async () => {
    const harness = app({ items: ['UTC', 'Manila', 'Denver', 'Detroit'], list: { typeahead: { resetMs: 750 } } });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    keyDown(menu(harness), 'd');
    expect(document.activeElement).toBe(harness.item(2));

    harness.update({ selectedIndex: 0 });
    expect(document.activeElement).toBe(harness.item(2));
    expect(harness.highlights.at(-1)).toMatchObject({ index: 2 });
    // The word goes on where it was.
    keyDown(menu(harness), 'e');
    keyDown(menu(harness), 't');
    expect(document.activeElement).toBe(harness.item(3));

    const latest = (harness.highlights.at(-1) as { act?: number }).act ?? 0;
    harness.update({ selectedIndex: 1, selectedIndexAct: latest });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });
  });

  // The independent review of 2026-12-23: Blazor's dialog of a lost connection takes the focus and gives it back. Counted as an act
  // of the person, the return made the selected index C# sent afterwards older, so the keys that waited for it began at the first item.
  it('port: the focus that comes back to the item it left is no newer than the selected index C# sends', async () => {
    const harness = app({ items: ['Berlin', 'Bergen', 'Bern', 'Lima'], list: { typeahead: { resetMs: 750 } } });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    const reports = harness.highlights.length;
    const reconnecting = document.createElement('button');
    document.body.append(reconnecting);
    reconnecting.focus();
    harness.item(0).focus();
    const reported = harness.highlights.length - reports;

    harness.update({ selectedIndex: 2 });

    expect(reported).toBe(0);
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(2));
    });
    reconnecting.remove();
  });

  // The review of the scenario suite, 2026-12-16: a Select's list shows a round trip before its selected index on Server. A key
  // pressed meanwhile moved from the top of the list, and Enter then chose an item the user never saw highlighted.
  describe('the keys pressed in an open list whose first order the family has not applied', () => {
    const cities = ['Bergen', 'Berlin', 'Bern', 'Lima', 'Manila'];
    const closed = (): ListHarness =>
      app({ items: cities, reportItems: true, floatingRole: 'listbox', itemAttributes: () => ({ role: 'option' }), list: { mountsWhileClosed: true, typeahead: { resetMs: 750 } } });
    const select = async (): Promise<{ harness: ListHarness; chosen: number[] }> => {
      const harness = closed();
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      return { harness, chosen: choices(harness) };
    };
    const choices = (harness: ListHarness): number[] => {
      const chosen: number[] = [];
      cities.forEach((_, index) => {
        const item = harness.item(index);
        // The item's own `button` handle, which hears the key before the list does.
        item.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && event.target === item) {
            item.click();
          }
        });
        item.addEventListener('click', () => chosen.push(index));
      });
      return chosen;
    };
    const orders = (harness: ListHarness): number => harness.reports.filter((report) => report.method === 'OnItemsChange').length;
    const applySelected = (harness: ListHarness): void => {
      harness.update({ selectedIndex: 2 });
      harness.applyOrder();
    };

    it.each([
      ['ArrowDown and Enter', ['ArrowDown', 'Enter'], 3],
      ['Enter alone', ['Enter'], 2],
      ['ArrowUp twice and Enter', ['ArrowUp', 'ArrowUp', 'Enter'], 0],
      ['a typed character and Enter', ['m', 'Enter'], 4],
    ])('port: %s choose from the selected item, not from the top of the list', async (_, keys, expected) => {
      const { harness, chosen } = await select();
      const pressed = keys.map((key) => keyDown(document.activeElement!, key));
      expect([pressed.every((event) => event.defaultPrevented), chosen]).toEqual([true, []]);

      applySelected(harness);
      await waitFor(() => {
        expect(chosen).toEqual([expected]);
      });
      expect(document.activeElement).toBe(harness.item(expected));
    });

    it('port: run at once when the order is applied, and a close drops the ones that wait', async () => {
      const applied = await select();
      applySelected(applied.harness);
      await waitFor(() => {
        expect(document.activeElement).toBe(applied.harness.item(2));
      });
      keyDown(document.activeElement!, 'ArrowDown');
      expect(document.activeElement).toBe(applied.harness.item(3));
      applied.harness.dispose();

      const closed = await select();
      keyDown(document.activeElement!, 'ArrowDown');
      keyDown(document.activeElement!, 'Enter');
      closed.harness.popup.setOpen(false, 'none');
      closed.harness.popup.setOpen(true, 'none');
      applySelected(closed.harness);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(closed.chosen).toEqual([]);
    });

    // The independent review of 2026-12-23: a connection that dropped took the report of the items' order, and nothing sent it
    // again, so C# never named the selected item. The keys ran after five seconds, from the top of the list.
    it('port: choose from the selected item once the order the connection took is sent again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const harness = closed();
        harness.reference.focus();
        harness.popup.line.set('down');
        harness.setOpen(true, 'list-navigation');
        const chosen = choices(harness);
        await vi.advanceTimersByTimeAsync(100);
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(menu(harness), key));
        await vi.advanceTimersByTimeAsync(3_000);
        expect(orders(harness)).toBe(0);
        harness.popup.line.set('up');
        await vi.advanceTimersByTimeAsync(1_950);
        expect([orders(harness), chosen]).toEqual([1, []]);

        applySelected(harness);
        await vi.advanceTimersByTimeAsync(100);
        expect(chosen).toEqual([3]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: choose nothing when the order is never applied, and the list works once it is', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const harness = closed();
        harness.reference.focus();
        harness.setOpen(true, 'list-navigation');
        const chosen = choices(harness);
        await vi.advanceTimersByTimeAsync(100);
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(menu(harness), key));
        await vi.advanceTimersByTimeAsync(20_000);
        expect([orders(harness), chosen]).toEqual([1, []]);

        applySelected(harness);
        await vi.advanceTimersByTimeAsync(100);
        expect(chosen).toEqual([]);
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(document.activeElement!, key));
        expect(chosen).toEqual([3]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // The review of the scenario suite, 2026-12-16: on Server the first open of a menu takes several round trips, so a person's
  // next Enter still meets the trigger. It closed the menu again, where Base UI's goes to the item the open highlighted.
  it.each([
    ['Enter', ['Enter'], 0],
    ['ArrowDown and Enter', ['ArrowDown', 'Enter'], 1],
    ['ArrowDown and Space', ['ArrowDown', ' '], 1],
  ])('port: %s on the trigger of an open list that has not attached reach its item, not the trigger', async (_, keys, expected) => {
    const harness = app({ list: { focusItemOnOpen: true } });
    const pressed = vi.fn();
    harness.reference.addEventListener('keydown', (event) => pressed((event as KeyboardEvent).key));
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    const list = harness.showList();
    const chosen: string[] = [];
    list.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        chosen.push((event.target as HTMLElement).id);
      }
    });

    const events = keys.map((key) => keyDown(harness.reference, key));
    expect([events.every((event) => event.defaultPrevented), pressed.mock.calls.flat().includes(keys.at(-1)), chosen]).toEqual([true, false, []]);

    harness.setOpen(true);
    await waitFor(() => {
      expect(chosen).toEqual([harness.item(expected).id]);
    });
    // Attached, the trigger has its keys back.
    expect(keyDown(harness.reference, 'Enter').defaultPrevented).toBe(false);
  });

  // The browser's own Space click comes with the keyup; only the held Space's is prevented.
  it('port: a Space held on a native button trigger makes no click of its own when it is released', async () => {
    const harness = app({ list: { focusItemOnOpen: true } });
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    harness.showList();
    const release = (key: string): boolean => {
      const event = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true });
      harness.reference.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(harness.reference.tagName).toBe('BUTTON');
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, ' ');
    expect([release('ArrowDown'), release(' '), release(' ')]).toEqual([false, true, false]);
  });

  // The review of the fixes, 2026-12-16: a trigger that is no native button presses itself on the keyup its `button` handle hears.
  it('port: a Space held on a trigger that is no native button presses it no second time when it is released', () => {
    const trigger = document.createElement('div');
    trigger.tabIndex = 0;
    document.body.append(trigger);
    const harness = app({ reference: trigger, list: { focusItemOnOpen: true } });
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    harness.showList();
    keyDown(trigger, ' ');
    const release = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
    trigger.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
  });

  // The review of the scenario suite, 2026-12-16: the first keys after the one that opens the list come inside the request's
  // round trip, while the session is still closed. An arrow key asked for the open again and Enter took it back.
  describe('the keys pressed on a trigger whose open awaits C#', () => {
    const pending = (list: ListHarnessOptions['list'] = {}, container?: HTMLElement, reference?: HTMLElement, more: Partial<ListHarnessOptions> = {}): { harness: ListHarness; chosen: string[]; commit: (then?: () => void) => void } => {
      let hold = true;
      const harness = app({ list, ...(container ? { container } : {}), ...(reference ? { reference } : {}), ...more, session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
      // The request's commit has not arrived yet, so C# has not answered it either.
      harness.popup.answering = false;
      const chosen: string[] = [];
      const choose = (event: KeyboardEvent): void => {
        if (event.key === 'Enter' && event.target !== harness.reference) {
          chosen.push((event.target as HTMLElement).getAttribute('data-testid') ?? (event.target as HTMLElement).id);
          document.body.removeEventListener('keydown', choose);
        }
      };
      document.body.addEventListener('keydown', choose);
      harness.reference.focus();
      // With `then`, what C# does before the page hears of the open: one update carries both.
      const commit = (then?: () => void): void => {
        hold = false;
        harness.popup.coalesce(() => {
          harness.setOpen(true, 'trigger-press');
          then?.();
        });
        hold = then !== undefined;
      };
      return { harness, chosen, commit };
    };
    const open: Array<[string, (harness: ListHarness) => void]> = [
      ['a press', (harness) => fireClick(harness.reference)],
      ['an arrow key', (harness) => void keyDown(harness.reference, 'ArrowDown')],
    ];

    it.each(open)('port: after %s run on the list that opens, from its initial highlight', async (_, request) => {
      const { harness, chosen, commit } = pending();
      request(harness);
      const asked = harness.popup.changes.length;
      const keys = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'Enter')];
      expect([keys.map((event) => event.defaultPrevented), harness.popup.changes.length, chosen]).toEqual([[true, true], asked, []]);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    // ADR 04 Amendments 2026-12-30, "more than 64 keys a list holds": the 65th dropped the ones before it, and the Enter chose another item.
    // The repeats of a key held down come by themselves, and stop at the limit.
    it.each([
      ['71 arrows, pressed one by one, and the Enter behind them choose the item they lead to', false, 'item-2'],
      ['an arrow held down stops at 64, and the Enter behind it chooses the item that leads to', true, 'item-1'],
    ])('port: %s', async (_, repeat, item) => {
      const { harness, chosen, commit } = pending({ loopFocus: true });
      fireClick(harness.reference);
      const keys = Array.from({ length: 71 }, () => keyDown(harness.reference, 'ArrowDown', { repeat }));
      keys.push(keyDown(harness.reference, 'Enter'));
      expect(keys.every((event) => event.defaultPrevented)).toBe(true);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual([item]);
      });
    });

    // The owner's list of 2026-12-24, 1 e: a press on the trigger behind an Escape opens the list again. The commit of the earlier
    // open or of the Escape's close dropped the keys behind that press, so they chose nothing.
    it.each([
      ['has come', true],
      ['is on its way too', false],
    ])('port: after an Escape and a press behind it wait for the list of that press, where the open before the Escape %s', async (_, committed) => {
      let hold = true;
      const harness = app({ session: { deferred: true, channelAnswers: true, onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
      harness.popup.answering = false;
      const chosen: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target !== harness.reference) {
          chosen.push((event.target as HTMLElement).id);
        }
      });
      const commitOpen = (): void => {
        hold = false;
        harness.setOpen(true, 'trigger-press');
        hold = true;
      };
      harness.popup.updateSession({ session: { dismiss: {} } });
      harness.reference.focus();
      fireClick(harness.reference);
      if (committed) {
        commitOpen();
      }
      keyDown(harness.reference, 'Escape');
      harness.reference.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', width: 1, height: 1, pressure: 0.5 }));
      harness.reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      // A list a mouse opened highlights nothing: the first arrow goes to its first item.
      const keys = ['ArrowDown', 'ArrowDown', 'Enter'].map((key) => keyDown(harness.reference, key));
      if (!committed) {
        commitOpen();
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      harness.popup.runRequests();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect([keys.map((event) => event.defaultPrevented), harness.popup.open, chosen]).toEqual([[true, true, true], false, []]);

      commitOpen();
      await waitFor(() => {
        expect(chosen).toEqual([harness.item(1).id]);
      });
    });

    // ADR 04 Amendments 2026-12-24, "the keys behind a press that closes the popup": in Base UI the second press has closed the list, and the
    // arrow opens it again. On Server the arrow came between the open and the close, and was dropped with the list the close took away.
    it.each([
      ['before the open has come', 0],
      ['between the open and the close', 1],
    ])('port: on Server the keys behind a press and one that takes it back open the list again, %s', async (_, answers) => {
      let attaches = false;
      const harness = app({
        attaches: () => attaches,
        list: { loopFocus: true },
        session: { onOpenChange: (open) => void (open && harness.showList()), channelAnswers: true },
        beforeAttach: (element) => {
          element.setAttribute('aria-haspopup', 'menu');
          element.setAttribute('data-base-ui-click-trigger', '');
        },
      });
      const { reference } = harness;
      const { line, changes } = harness.popup;
      const heard: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          heard.push(event.target === reference ? 'Enter on the trigger' : `Enter on ${(event.target as Element).textContent}`);
        }
      });
      reference.focus();
      line.set('slow');
      fireClick(reference);
      fireClick(reference);
      if (answers > 0) {
        line.deliver();
        await settle();
      }
      keyDown(reference, 'ArrowDown');
      if (answers === 0) {
        line.deliver();
      }
      await settle();
      line.deliver();
      attaches = true;
      await settle();
      keyDown(document.activeElement as HTMLElement, 'Enter');

      line.set('up');
      await waitFor(() => expect([changes.map(({ open }) => open), heard]).toEqual([[true, false, true], ['Enter on one']]));
    });

    // SEL-POS-10: a placement over the trigger highlights the first item, and on Server C# heard of it a round trip later: the keys
    // behind the press started above the first item, and chose the one before WebAssembly's.
    it.each([
      ['behind the open', false, false],
      ['before the list attaches', true, false],
      ['before the page hears of the open, in a list kept mounted', true, true],
    ])('port: after a press start at the first item where the placement of the list highlights it, placed %s', async (_, early, kept) => {
      const positioner = document.createElement('div');
      document.body.append(positioner);
      const { harness, chosen, commit } = pending({ focusItemOnOpen: false }, positioner);
      const placement = { awaited: () => !placed, highlightsFirst: false };
      let placed = false;
      setListPlacement(positioner, placement);
      if (kept) {
        harness.forceMount();
        harness.applyOrder();
      }
      const place = (): void => {
        placed = true;
        placement.highlightsFirst = true;
        endListPlacement(harness.floating);
      };
      fireClick(harness.reference);
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'Enter');
      if (early) {
        place();
      }
      commit();
      if (!early) {
        await settle();
        await settle();
        expect(chosen).toEqual([]);
        place();
      }
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
      expect(placement.highlightsFirst).toBe(false);
    });

    // The complete run of 2026-12-30: the bound of a Select's placement ran out before the list's script had come. The list took the placement's
    // highlight as it attached, with no item registered yet, so none was highlighted, and the arrows chose the item before WebAssembly's.
    describe('behind a placement that did not wait for the list', () => {
      const placedFirst = (list: ListHarnessOptions['list'] = {}): ReturnType<typeof pending> & { placement: { awaited: () => boolean; highlightsFirst: boolean } } => {
        const positioner = document.createElement('div');
        document.body.append(positioner);
        const all = pending({ mountsWhileClosed: true, focusItemOnOpen: false, ...list }, positioner, undefined, { lateItems: true, reportItems: true, itemAttributes: () => ({ role: 'option' }) });
        const placement = { awaited: () => false, highlightsFirst: true };
        setListPlacement(positioner, placement);
        return { ...all, placement };
      };

      it('port: start at the first item once C# has registered the items', async () => {
        const { harness, chosen, commit } = placedFirst();
        fireClick(harness.reference);
        keyDown(harness.reference, 'ArrowDown');
        keyDown(harness.reference, 'Enter');
        commit();
        await settle();
        harness.update({});
        await settle();
        expect(chosen).toEqual([]);

        harness.applyOrder();
        await waitFor(() => {
          expect(chosen).toEqual(['item-1']);
        });
      });

      it('port: without a key the first item is highlighted once the list has its order', async () => {
        const { harness, commit, placement } = placedFirst();
        fireClick(harness.reference);
        commit();
        await settle();
        harness.update({});
        await settle();
        expect([harness.activeIndex, placement.highlightsFirst]).toEqual([null, true]);

        harness.applyOrder();
        await waitFor(() => {
          expect([harness.activeIndex, placement.highlightsFirst]).toEqual([0, false]);
        });
      });

      it('port: an item that turns out to be chosen keeps the place, and nothing is highlighted later', async () => {
        const { harness, commit, placement } = placedFirst();
        fireClick(harness.reference);
        commit();
        await settle();
        harness.update({ selectedIndex: 2 });
        harness.applyOrder();
        await settle();
        expect([harness.highlights.filter(({ index }) => index === 0), placement.highlightsFirst]).toEqual([[], false]);

        harness.update({ selectedIndex: undefined });
        await settle();
        expect(harness.highlights.filter(({ index }) => index === 0)).toEqual([]);
      });

      it('port: an item that comes to a list that was empty when it was placed is not highlighted', async () => {
        const { harness, commit, placement } = placedFirst();
        harness.setItems([]);
        fireClick(harness.reference);
        commit();
        await settle();
        expect(placement.highlightsFirst).toBe(false);

        harness.setItems(['one', 'two']);
        harness.applyOrder();
        await settle();
        expect(harness.activeIndex).toBeNull();
      });
    });

    it('port: after a press run on an open list that takes no placement, or already has a highlight', async () => {
      const positioner = document.createElement('div');
      document.body.append(positioner);
      const { harness, chosen, commit } = pending({ selectedIndex: 1 }, positioner);
      setListPlacement(positioner, { awaited: () => true, highlightsFirst: false });
      fireClick(harness.reference);
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'Enter');
      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-2']);
      });
    });

    // ADR 04 Amendments 2026-12-25, "a list's keys before its script": the Positioner of a Select hears the clicks on its items and places the
    // list. Before its script had come the first Enter chose nothing, or the item before.
    it.each([
      ['with an item chosen', { selectedIndex: 1 }, false, 'item-2'],
      ['with none chosen', { focusItemOnOpen: false }, true, 'item-1'],
    ] as const)('port: after a press on a Select wait for the script that places its list, %s', async (_, list, highlightsFirst, expected) => {
      const positioner = document.createElement('div');
      document.body.append(positioner);
      const { harness, chosen, commit } = pending({ mountsWhileClosed: true, ...list }, positioner);
      setListPlacement(positioner, null);
      fireClick(harness.reference);
      keyDown(harness.reference, 'ArrowDown');
      commit();
      await settle();
      await settle();
      keyDown(harness.reference, 'Enter');
      await settle();
      expect(chosen).toEqual([]);

      setListPlacement(positioner, { awaited: () => false, highlightsFirst });
      endListPlacement(harness.floating);
      await waitFor(() => {
        expect(chosen).toEqual([expected]);
      });
    });

    // The second review of the fixes, 2026-12-16: the trigger of a Select of several values has no typeahead until its list opens.
    // The letter was lost, and the Enter after it took the chosen item out of the value.
    it.each(open)('port: a letter pressed after %s waits for the open list\'s typeahead where the closed trigger has none', async (_, request) => {
      const { harness, chosen, commit } = pending();
      request(harness);
      const keys = [keyDown(harness.reference, 't'), keyDown(harness.reference, 'Enter')];
      expect(keys.map((event) => event.defaultPrevented)).toEqual([true, true]);

      harness.update({ typeahead: { resetMs: 750 } });
      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    // ADR 04 Amendments 2026-12-24, "what opens a closed list waits for the letters before it": a letter typed as the trigger has just taken the
    // focus waits for the items' labels. The Enter behind it dropped the letter, and the list opened on the item chosen before.
    describe('behind a letter the closed list holds', () => {
      const behindLetter = (): ReturnType<typeof pending> => {
        const all = pending({ mountsWhileClosed: true, typeahead: { resetMs: 750 } });
        keyDown(all.harness.reference, 't');
        return all;
      };

      it('port: on Server Enter opens the list once the letter has chosen, and the keys after it move on from that item', async () => {
        const { harness, chosen, commit } = behindLetter();
        const keys = ['Enter', 'ArrowDown', 'Enter'].map((key) => keyDown(harness.reference, key));
        expect([keys.map((event) => event.defaultPrevented), harness.matches, harness.popup.pressings.length + harness.popup.requests.length]).toEqual([[true, true, true], [], 0]);

        harness.forceMount();
        harness.applyOrder();
        expect(harness.matches.map((match) => match.index)).toEqual([1]);
        // C# has the item by the time it opens the list.
        harness.update({ selectedIndex: 1 });
        commit();

        await waitFor(() => {
          expect(chosen).toEqual(['item-2']);
        });
      });

      // The letter has opened the list, which holds the keys behind it once more. A Tab of that time dropped them, and the form had the letter's item.
      it.each([
        ['a Tab', []],
        ['a Tab behind another that waits', ['Tab']],
      ])('port: on Server %s, once the letter has run, leaves behind the item the Enter chooses', async (_, waiting) => {
        const { harness, chosen, commit } = behindLetter();
        const { reference } = harness;
        const fields = [document.createElement('input'), document.createElement('input')];
        document.body.append(...fields);
        ['Enter', 'ArrowDown', 'Enter', ...waiting].forEach((key) => keyDown(reference, key));
        harness.forceMount();
        harness.applyOrder();
        harness.update({ selectedIndex: 1 });
        keyDown(reference, 'Tab');
        // The first Tab goes ahead, as from any list that opens. The next one is the next control's.
        expect(document.activeElement).toBe(waiting.length === 0 ? fields[0] : reference);
        commit();
        await waitFor(() => {
          expect(chosen).toEqual(['item-2']);
        });
        fields.forEach((field) => field.remove());
      });

      it.each(['Enter', 'ArrowDown'])('port: on Server an Escape behind %s waits as well, and closes the list', async (key) => {
        const { harness, commit } = behindLetter();
        harness.popup.updateSession({ session: { dismiss: {} } });
        const keys = [keyDown(harness.reference, key), keyDown(harness.reference, 'Escape')];
        harness.forceMount();
        harness.applyOrder();
        commit();

        await waitFor(() => {
          expect([keys.map((event) => event.defaultPrevented), harness.popup.changes.at(-1)?.details.reason]).toEqual([[true, true], 'escape-key']);
        });
      });

      // A press on the trigger waits for that choice as for an Enter's, and one elsewhere behind a key that opens the list (`held-press`).
      it('port: on Server the letter is a choice under way until it has run, and an Enter behind it one of the keys behind a choice', () => {
        const { harness } = behindLetter();
        const letter = [listHoldsChoice(harness.reference), listHoldsBehindChoice(harness.reference)];
        keyDown(harness.reference, 'Enter');
        const enter = [listHoldsChoice(harness.reference), listHoldsBehindChoice(harness.reference)];
        harness.forceMount();
        harness.applyOrder();

        expect([letter, enter, listHoldsChoice(harness.reference)]).toEqual([[true, false], [true, true], false]);
      });

      // ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": the press met the list before the Tab had left it, and closed it.
      it.each(['Tab', 'Escape'])('port: on Server a press comes behind %s as well, which waits for the list the Enter has asked for', (key) => {
        const { harness } = behindLetter();
        keyDown(harness.reference, 'Enter');
        keyDown(harness.reference, key);
        harness.forceMount();
        harness.applyOrder();

        expect([harness.matches.length, listHoldsChoice(harness.reference), listHoldsBehindChoice(harness.reference)]).toEqual([1, true, true]);
      });
    });

    // Every open of a Select after its first: the popup shows and takes the focus a round trip before the session is open.
    it.each(open)('port: after %s run on a list kept mounted too, pressed on the popup that shows before its open arrives', async (_, request) => {
      const { harness, chosen, commit } = pending({ mountsWhileClosed: true });
      harness.forceMount();
      harness.applyOrder();
      request(harness);
      // C# says that it ran the request when it has, and the popup's open follows with its render.
      harness.popup.updateSession({ session: { ran: Number.MAX_SAFE_INTEGER } });
      menu(harness).focus();
      const keys = [keyDown(menu(harness), 'ArrowDown'), keyDown(menu(harness), 'Enter')];
      expect([keys.map((event) => event.defaultPrevented), chosen]).toEqual([[true, true], []]);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    // The review of the fixes, 2026-12-16: the keys after the one that opened the submenu ran on the parent menu's items.
    it.each([
      ['Enter', ['ArrowUp', 'Enter', 'ArrowDown', 'Enter'], 'deeper'],
      ['ArrowRight', ['ArrowUp', 'ArrowRight', 'ArrowDown', 'Enter'], 'deeper'],
      ['Enter, with a typed character after it,', ['ArrowUp', 'Enter', 'l', 'Enter'], 'last'],
    ])('port: a held %s that opens a submenu leaves the keys after it to the submenu', async (_, keys, expected) => {
      const typeahead = { resetMs: 750 };
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true, typeahead } });
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      let hold = true;
      const inner = app({
        items: ['deep', 'deeper', 'last'],
        reference: trigger,
        list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical', typeahead },
        session: { onOpenChange: (opens, details) => (hold && opens ? details.cancel() : undefined) },
      });
      inner.popup.answering = false;
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target !== outer.reference) {
          ran.push((event.target as HTMLElement).textContent ?? '');
        }
      });
      // The submenu trigger's own `button` handle.
      trigger.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          fireClick(trigger);
        }
      });

      for (const key of keys) {
        keyDown(outer.reference, key);
      }
      outer.setOpen(true);
      await settle();
      const first = keys[1] === 'Enter' ? ['more'] : [];
      expect(ran).toEqual(first);

      hold = false;
      inner.setOpen(true, 'trigger-press');
      await waitFor(() => {
        expect(ran).toEqual([...first, expected]);
      });
    });

    // C# attaches the handles of an open's parts one after another: the submenu's trigger comes after the list it is in.
    it.each(['Enter', 'ArrowRight'])('port: a held %s on a submenu trigger waits, with the keys after it, until the trigger listens', async (opener) => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: (index) => ({ submenuTrigger: index === 2 }) });
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.target !== outer.reference) {
          ran.push(`${event.key} ${(event.target as HTMLElement).textContent}`);
        }
      });
      for (const key of ['ArrowUp', opener, 'ArrowDown']) {
        keyDown(outer.reference, key);
      }
      outer.setOpen(true);
      await settle();
      // The list's own handle is here by now: this key comes after the held ones all the same.
      keyDown(trigger, 'Enter');
      await settle();
      expect(ran).toEqual([]);
      expect(outer.activeIndex).toBe(2);

      // The submenu trigger's own `button` handle, which attaches before the list's.
      trigger.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          fireClick(trigger);
        }
      });
      app({ items: ['deep', 'deeper', 'last'], reference: trigger, list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' } });
      await waitFor(() => {
        expect(ran.filter((key) => !key.endsWith('more'))).toEqual(['Enter deeper']);
      });
    });

    // ADR 04 Amendments 2026-12-25, "the key that opens a filterable submenu waits for its script": the trigger's own list handle opens nothing there.
    it.each([true, false])('port: an ArrowRight on a filterable submenu\'s trigger waits until the handle that opens it listens (WebAssembly: %s)', async (synchronous) => {
      const outer = app({ items: ['one', 'more'], synchronous, list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: (index) => ({ submenuTrigger: index === 1 }) });
      outer.reference.focus();
      outer.setOpen(true);
      await settle();
      keyDown(document.activeElement!, 'ArrowUp');
      const trigger = outer.item(1);
      await waitFor(() => {
        expect(document.activeElement).toBe(trigger);
      });
      app({ items: ['deep'], synchronous, reference: trigger, list: { nested: true, parentOrientation: 'vertical' }, referenceExtra: { reference: undefined, trigger: {} } });
      const ran: string[] = [];
      // The handle's own listener.
      trigger.addEventListener('keydown', (event) => {
        skipListNavigation(event);
        ran.push(event.key);
      }, true);

      keyDown(trigger, 'ArrowRight');
      await settle();
      expect(ran).toEqual([]);

      const stop = noteFilterTriggerListens(trigger, () => false);
      await waitFor(() => {
        expect(ran).toEqual(['ArrowRight']);
      });
      // The next one waits for nothing.
      keyDown(trigger, 'ArrowRight');
      expect(ran).toEqual(['ArrowRight', 'ArrowRight']);
      stop();
    });

    // ADR 04 Amendments 2026-12-25, "an arrow behind the key that closes a filterable submenu".
    it('port: an arrow on a filterable submenu\'s trigger is the parent menu\'s once a key has closed the submenu, before its session hears of it', async () => {
      const outer = app({ items: ['more', 'last'], list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: (index) => ({ submenuTrigger: index === 0 }) });
      outer.reference.focus();
      outer.setOpen(true);
      await settle();
      const trigger = outer.item(0);
      trigger.focus();
      const inner = app({
        items: ['deep', 'deeper'],
        reference: trigger,
        list: { virtual: true, openOnArrowKeyDown: false, triggerOrientation: 'vertical' },
        referenceExtra: { reference: undefined, trigger: {} },
        session: { open: true },
      });
      let closing = false;
      const stop = noteFilterTriggerListens(trigger, () => closing);
      keyDown(trigger, 'ArrowDown');
      expect([inner.activeIndex, outer.activeIndex]).toEqual([0, 0]);

      closing = true;
      keyDown(trigger, 'ArrowDown');
      expect([inner.activeIndex, outer.activeIndex]).toEqual([0, 1]);
      stop();
    });

    // The second review of the fixes, 2026-12-16: an application's own item with a submenu trigger's attributes, one that opens
    // a dialog, was taken for one that has not attached, so its keys were held and dropped.
    it.each([true, false])('port: an item that says it opens a popup of the application keeps its keys (WebAssembly: %s)', { tags: ['coverage'] }, async (synchronous) => {
      const harness = app({
        items: ['one', 'two', 'Settings'],
        synchronous,
        list: { focusItemOnOpen: true, loopFocus: true },
        itemAttributes: (index) => (index === 2 ? { role: 'menuitem', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } : {}) as Record<string, string>,
      });
      harness.reference.focus();
      harness.setOpen(true);
      await settle();
      keyDown(document.activeElement!, 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(2));
      });
      const heard: string[] = [];
      harness.item(2).addEventListener('keydown', (event) => heard.push(event.key));
      for (const key of ['Enter', ' ', 'ArrowUp']) {
        keyDown(harness.item(2), key);
      }
      expect([heard, harness.activeIndex]).toEqual([['Enter', ' ', 'ArrowUp'], 1]);
    });

    // A held Space can be held again on the submenu's trigger, after its keyup.
    it('port: a Space held twice leaves the next Space of another button alone', { tags: ['coverage'] }, async () => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true } });
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      const inner = app({
        items: ['deep', 'deeper'],
        reference: trigger,
        list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' },
        session: { onOpenChange: (opens, details) => (opens ? details.cancel() : undefined) },
      });
      inner.popup.answering = false;
      trigger.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          fireClick(trigger);
        }
      });
      const press = (element: Element, key: string): boolean => {
        keyDown(element, key);
        const release = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true });
        element.dispatchEvent(release);
        return release.defaultPrevented;
      };
      for (const key of ['ArrowUp', 'Enter', ' ']) {
        press(outer.reference, key);
      }
      outer.setOpen(true);
      await settle();
      const other = document.createElement('button');
      document.body.append(other);
      const prevented = press(other, ' ');
      other.remove();
      expect(prevented).toBe(false);
    });

    // Base UI's focus moves in the frame after the open too, and a key in that frame starts at the top of the list there.
    it.each(['trigger', 'popup'])('port: a key pressed on the %s in the frame before the open list takes the focus goes on from its highlight', async (on) => {
      const runFrames = holdFrames();
      const harness = app({ items: ['one', 'two', 'three', 'four'], list: { focusItemOnOpen: true, selectedIndex: 2 } });
      const pressed = on === 'trigger' ? harness.reference : harness.showList();
      pressed.tabIndex = -1;
      pressed.focus();
      harness.setOpen(true);
      await settle();
      expect([harness.activeIndex, document.activeElement]).toEqual([2, pressed]);
      keyDown(pressed, 'ArrowDown');
      runFrames();
      expect([harness.activeIndex, document.activeElement]).toEqual([3, harness.item(3)]);
    });

    it('port: a key pressed on the item that has the focus, in the frame before the highlighted one takes it, runs on the highlighted one', async () => {
      const harness = app({ items: ['one', 'two', 'three'], list: { focusItemOnOpen: true, loopFocus: true } });
      harness.reference.focus();
      harness.popup.setOpen(true, 'none');
      keyDown(harness.reference, 'ArrowUp');
      const runFrames = holdFrames();
      harness.setOpen(true);
      await settle();
      expect([harness.activeIndex, document.activeElement]).toEqual([2, harness.item(0)]);
      const ran: (string | null)[] = [];
      document.body.addEventListener('keydown', (event) => ran.push((event.target as Element).getAttribute('data-testid')));
      keyDown(harness.item(0), 'Enter');
      runFrames();
      expect(ran).toEqual(['item-2']);
    });

    it('port: the keys pressed while an open list is not shown yet wait for it, in order', async () => {
      const harness = app({ items: ['one', 'two', 'three', 'four'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      // As C# renders a closed Positioner; jsdom has no `checkVisibility` that reads the ancestors.
      menu(harness).hidden = true;
      menu(harness).setAttribute('data-closed', '');
      harness.item(3).checkVisibility = () => !menu(harness).hidden;
      harness.item(2).checkVisibility = () => !menu(harness).hidden;
      const ran: (string | null)[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          ran.push((event.target as Element).textContent);
        }
      });
      harness.reference.focus();
      harness.setOpen(true);
      keyDown(harness.reference, 'ArrowDown');
      await settle();
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'Enter');
      expect(ran).toEqual([]);
      menu(harness).hidden = false;
      menu(harness).removeAttribute('data-closed');
      await settle();
      expect(ran).toEqual(['four']);
    });

    // Enter, a press on the page, a press on the trigger, ArrowDown, Enter: C# answers the close and the open behind it together, ahead of
    // the batches of both, so the page still shows the menu of the first open.
    it.each([
      ['once the page has shown the close and the open', true, false],
      ['once the page has shown the open, where the closing has begun', true, true],
      ['at the end of the closing, where one batch held both', false, false],
    ])('port: the keys pressed behind a close and an open that arrive together run %s', async (_, batches, begun) => {
      const harness = app({ items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: false } });
      const show = (open: boolean, hidden = !open): void => {
        menu(harness).hidden = hidden;
        menu(harness).toggleAttribute('data-open', open);
        menu(harness).toggleAttribute('data-closed', !open);
      };
      show(true);
      harness.reference.focus();
      harness.setOpen(true);
      await settle();
      harness.reference.focus();
      harness.popup.updateSession({ session: { ending: true } });
      harness.popup.setOpen(false, 'outside-press');
      if (begun) {
        show(false, false);
      }
      harness.popup.setOpen(true, 'trigger-press');
      keyDown(harness.reference, 'ArrowDown');
      await settle();
      const early = document.activeElement;
      if (batches) {
        show(false);
        await settle();
      }
      if (batches) {
        // The attributes of the open come back ahead of the end of `hidden`.
        show(true, true);
        await settle();
      }
      const between = document.activeElement;
      if (batches) {
        show(true);
      } else {
        harness.popup.updateSession({ session: { ending: false } });
      }
      await settle();

      expect([early, between, document.activeElement]).toEqual([harness.reference, harness.reference, harness.item(0)]);
    });

    it('port: a list closed before the frame of its first focus takes none', async () => {
      const harness = app({ items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      harness.reference.focus();
      harness.setOpen(true);
      const queued = isFocusQueued();
      harness.setOpen(false);
      await settle();

      expect([queued, document.activeElement]).toEqual([true, harness.reference]);
    });

    // The browser moved the focus on from the trigger, and the list took it back a frame later.
    it.each([
      ['Shift+Tab', true],
      ['Tab', false],
    ])('port: on Server a %s in the frame before the first focus of a list leaves the list', async (_, shiftKey) => {
      const harness = app({ items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      const next = document.createElement('button');
      document.body.append(next);
      harness.reference.focus();
      harness.setOpen(true);
      expect(isFocusQueued()).toBe(true);
      expect(keyDown(harness.reference, 'Tab', { shiftKey }).defaultPrevented).toBe(true);
      expect(harness.openRequests.at(-1)).toMatchObject({ open: false, reason: 'focus-out' });
      await settle();
      expect(document.activeElement).toBe(shiftKey ? harness.reference : next);
      next.remove();
    });

    // ADR 04 Amendments 2026-12-25, "a list opened again as its closing ends": the `transitions` handle shows the popup in an observer of the open's batch.
    it('port: on WebAssembly a list opened again as its closing ends takes the focus once its popup is shown', async () => {
      const harness = app({ synchronous: true, items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      const list = menu(harness);
      // The mouse moves over the list that closes, so the next focus of an item comes at once.
      mouseMove(harness.item(2));
      list.hidden = true;
      // jsdom focuses what is not displayed too.
      const item = harness.item(1);
      item.focus = (options) => {
        if (!list.hidden) {
          HTMLElement.prototype.focus.call(item, options);
        }
      };
      harness.reference.focus();
      queueMicrotask(() => {
        list.hidden = false;
      });
      harness.setOpen(true);
      await settle();

      expect(document.activeElement).toBe(item);
    });

    it('port: a list opened again while it closes takes the focus once it shows', async () => {
      const harness = app({ items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      const list = menu(harness);
      list.toggleAttribute('data-open', true);
      harness.reference.focus();
      harness.setOpen(true);
      await settle();
      harness.reference.focus();
      harness.popup.updateSession({ session: { ending: true } });
      harness.popup.setOpen(false, 'none');
      list.toggleAttribute('data-open', false);
      list.toggleAttribute('data-closed', true);
      harness.popup.setOpen(true, 'trigger-press');
      const focused: (Element | null)[] = [];
      const look = async (): Promise<void> => {
        for (let i = 0; i < 4; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
        focused.push(document.activeElement);
      };
      await look();
      list.hidden = true;
      await look();
      list.toggleAttribute('data-closed', false);
      list.toggleAttribute('data-open', true);
      list.hidden = false;
      await look();

      expect(focused).toEqual([harness.reference, harness.reference, harness.item(1)]);
    });

    // Blazor disposes the Root ahead of the list, and an observer on the page lives as long as the page does.
    it.each([
      ['the list', false],
      ['the Root first', true],
    ])('port: a list opened again while it closes watches the page no longer once %s is disposed', async (_, rootFirst) => {
      const watching = new Set<MutationObserver>();
      const { observe, disconnect } = MutationObserver.prototype;
      vi.spyOn(MutationObserver.prototype, 'observe').mockImplementation(function (this: MutationObserver, target, options) {
        if (target === document.body) {
          watching.add(this);
        }
        observe.call(this, target, options);
      });
      vi.spyOn(MutationObserver.prototype, 'disconnect').mockImplementation(function (this: MutationObserver) {
        watching.delete(this);
        disconnect.call(this);
      });
      const harness = app({ items: ['one', 'two', 'three'], keepMounted: true, list: { focusItemOnOpen: true, selectedIndex: 1 } });
      menu(harness).toggleAttribute('data-open', true);
      harness.reference.focus();
      harness.setOpen(true);
      await settle();
      harness.reference.focus();
      harness.popup.updateSession({ session: { ending: true } });
      harness.popup.setOpen(false, 'none');
      harness.popup.setOpen(true, 'trigger-press');
      await settle();
      expect(watching.size).toBe(1);
      if (rootFirst) {
        harness.popup.dispose();
      }
      harness.dispose();
      expect(watching.size).toBe(0);
    });

    // `checkVisibility` is false for an element without a box of its own.
    it('port: a list styled `display: contents` counts as shown, so its keys run at once', { tags: ['coverage'] }, async () => {
      const harness = app({ items: ['one', 'two', 'three'], list: { focusItemOnOpen: true, selectedIndex: 0 } });
      harness.reference.focus();
      harness.setOpen(true);
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      menu(harness).style.display = 'contents';
      menu(harness).checkVisibility = () => false;
      keyDown(harness.item(0), 'ArrowDown');
      expect(harness.activeIndex).toBe(1);
    });

    it('port: the keys after one on a submenu trigger run nothing when the trigger never listens', async () => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: (index) => ({ submenuTrigger: index === 2 }) });
      outer.reference.focus();
      outer.setOpen(true);
      await settle();
      keyDown(document.activeElement!, 'ArrowUp');
      await waitFor(() => {
        expect(document.activeElement?.textContent).toBe('more');
      });
      const trigger = document.activeElement!;
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => ran.push(event.key));
      vi.useFakeTimers();
      try {
        for (const key of ['Enter', 'ArrowDown', 'Enter']) {
          keyDown(trigger, key);
        }
        vi.advanceTimersByTime(10_000);
      } finally {
        vi.useRealTimers();
      }
      expect(ran).toEqual([]);
      expect(outer.activeIndex).toBe(2);
    });

    // ADR 04 Amendments 2026-12-24, "the keys behind a choice". Base UI's submenu is closed when the next key comes; on Server C# closes it a
    // round trip later, and the arrow that opens it again met it open, so the letters and arrows behind it ran on the parent.
    it.each([
      ['pressed one by one', false],
      ['held for an opening menu', true],
    ] as const)('port: on Server the arrow that opens a submenu again, right behind the one that closed it, waits for the close, with the keys behind it: %s', async (_, kept) => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true } });
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      const inner = app({ items: ['deep', 'deeper'], reference: trigger, list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' } });
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target !== outer.reference) {
          ran.push((event.target as HTMLElement).textContent ?? '');
        }
      });
      // C# hears of the close later.
      inner.reference.ownerDocument.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft' && event.target !== outer.reference) {
          inner.popup.line.set('slow');
        }
      }, true);
      const keys = ['ArrowUp', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'Enter'];
      if (kept) {
        for (const key of keys) {
          keyDown(outer.reference, key);
        }
      }
      outer.setOpen(true);
      await settle();
      if (!kept) {
        for (const key of keys) {
          keyDown(document.activeElement!, key);
          if (ran.length === 0 && key === 'ArrowRight' && !inner.popup.open) {
            await waitFor(() => expect(document.activeElement?.textContent).toBe('deep'));
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect([ran, inner.popup.open]).toEqual([[], true]);

      inner.popup.line.set('up');
      await waitFor(() => {
        expect(ran).toEqual(['deeper']);
      });
    });

    // ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": the Tab closed the parent menu before the submenu had the Enter.
    it('port: on Server a Tab behind an Enter for a submenu that has still to open comes after it', async () => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true } });
      const next = document.createElement('button');
      document.body.append(next);
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      app({ items: ['deep', 'deeper'], reference: trigger, list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' } });
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target !== outer.reference) {
          ran.push((event.target as HTMLElement).textContent ?? '');
        }
      });
      const events = ['ArrowUp', 'ArrowRight', 'Enter', 'Tab'].map((key) => keyDown(outer.reference, key));
      expect([events.at(-1)!.defaultPrevented, document.activeElement]).toEqual([true, outer.reference]);

      outer.setOpen(true);
      await waitFor(() => expect(ran).toEqual(['deep']));
    });

    // The same amendment: a menu item's click is C#'s, so the page asks behind it, and what the person does next waits for the answer.
    describe('port: behind the click of an item that closes the menu', () => {
      const pointer = { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0 };

      // A press made again runs the keys behind it a frame later, and takes the next test's keys until then.
      afterEach(() => new Promise((resolve) => requestAnimationFrame(resolve)));

      function press(target: Element): void {
        target.dispatchEvent(new PointerEvent('pointerdown', pointer));
        target.dispatchEvent(new PointerEvent('pointerup', pointer));
        target.dispatchEvent(new MouseEvent('click', pointer));
      }

      async function opened(closesOnClick = true, synchronous = false) {
        const harness = app({ synchronous, list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: () => ({ closesOnClick }) });
        harness.reference.setAttribute('aria-haspopup', 'menu');
        harness.reference.focus();
        harness.setOpen(true);
        await waitFor(() => expect(document.activeElement).toBe(harness.item(0)));
        const heard: string[] = [];
        for (const type of ['keydown', 'click']) {
          harness.reference.addEventListener(type, (event) => heard.push(event instanceof KeyboardEvent ? event.key : type));
        }
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => harness.reference });
        const asked = () => harness.reports.filter(({ method }) => method === 'OnItemPress').length;
        harness.floating!.setAttribute('data-open', '');
        // C#'s answer comes behind the render that closes the menu, and ahead of the session's update.
        const answer = async (close = true) => {
          if (close) {
            harness.floating!.removeAttribute('data-open');
          }
          harness.popup.line.set('up');
          await settle();
          if (close) {
            harness.setOpen(false, 'item-press');
            harness.reference.focus();
          }
        };
        return { harness, heard, asked, answer };
      }

      it('on Server the page asks once behind the click, and a key waits for the answer, then runs on the trigger', async () => {
        const { harness, heard, asked, answer } = await opened();
        harness.popup.line.set('slow');
        harness.item(1).click();
        const key = keyDown(harness.item(1), 'ArrowDown');
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect([key.defaultPrevented, harness.activeIndex, heard]).toEqual([true, 0, []]);

        await answer();
        await waitFor(() => expect(heard).toEqual(['ArrowDown']));
        expect(asked()).toBe(1);
      });

      it('on Server the keys go on in a menu that stays open', async () => {
        const { harness, answer } = await opened();
        harness.popup.line.set('slow');
        harness.item(0).click();
        keyDown(harness.item(0), 'ArrowDown');
        await settle();
        await answer(false);
        await waitFor(() => expect(harness.activeIndex).toBe(1));
        // Nothing waits any more.
        keyDown(harness.item(1), 'ArrowDown');
        expect(harness.activeIndex).toBe(2);
      });

      it('on Server a press on the trigger waits for the answer, behind the keys before it', async () => {
        const { harness, heard, answer } = await opened();
        harness.popup.line.set('slow');
        harness.item(1).click();
        keyDown(harness.item(1), 'l');
        press(harness.reference);
        keyDown(harness.item(1), 'o');
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(heard).toEqual([]);

        await answer();
        // The press opens the menu again, which takes the key behind it.
        await waitFor(() => expect([heard, harness.popup.open, document.activeElement]).toEqual([['l', 'click'], true, harness.item(0)]));
      });

      // ADR 04 Amendments 2026-12-24, "a press on another trigger of the bar behind a choice": the press closed the menu the Enter waited in,
      // which chose nothing.
      it('on Server a press on another trigger of the menu bar, and the pointer over it, wait for the answer', async () => {
        const { harness, answer } = await opened();
        const [bar, edit] = [createPopupHarness(), createPopupHarness()];
        try {
          bar.attachSession();
          harness.popup.updateSession({ session: { parentToken: bar.token } });
          edit.attachSession({ session: { parentToken: bar.token } });
          const other = document.createElement('button');
          document.body.append(other);
          edit.attachTrigger(other, { trigger: { menu: { rootId: 'bar', release: true, keepArmedWhenClosed: true } } });
          Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => other });
          const items = [harness.reference, other].map(({ id }) => ({ id, tabIndex: null }));
          const handle = attach(document.body, JSON.stringify({ orientation: 'horizontal', loopFocus: true, highlightItemOnHover: true, modifierKeys: [], direction: 'ltr', items }), createFakeTwin().twin);
          const heard: string[] = [];
          for (const type of ['focus', 'click']) {
            other.addEventListener(type, () => heard.push(type));
          }
          harness.popup.line.set('slow');
          harness.item(1).click();
          other.dispatchEvent(new MouseEvent('mousemove', pointer));
          press(other);
          await new Promise((resolve) => setTimeout(resolve, 40));
          expect(heard).toEqual([]);

          await answer();
          await waitFor(() => expect(heard).toEqual(['focus', 'click']));
          handle.dispose();
        } finally {
          edit.dispose();
          bar.dispose();
        }
      });

      // The same for the press before the list's floating handle has attached: a menu bar's backdrop is cut out for the bar, not for one
      // trigger, and the press on it was lost to the page under it.
      it('on Server a press on the backdrop of a menu bar waits for the Enter the opening list holds', async () => {
        const bar = document.createElement('div');
        bar.id = 'bar';
        document.body.append(bar);
        const harness = app({ container: bar, list: { focusItemOnOpen: true }, beforeAttach: (element) => element.setAttribute('aria-haspopup', 'menu') });
        const backdrop = document.createElement('div');
        backdrop.setAttribute('role', 'presentation');
        backdrop.setAttribute('data-iodine-cutout', 'bar');
        document.body.append(backdrop);
        harness.reference.focus();
        Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [backdrop, document.body] });
        const heard: string[] = [];
        backdrop.addEventListener('pointerdown', () => heard.push('press'));
        harness.popup.line.set('slow');
        keyDown(harness.reference, 'ArrowDown');
        press(backdrop);
        expect(heard).toEqual(['press']);
        keyDown(harness.reference, 'Enter');
        press(backdrop);
        expect(heard).toEqual(['press']);

        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.body });
        document.body.addEventListener('click', () => heard.push('page click'), { once: true });
        harness.dispose();
        await waitFor(() => expect(heard).toEqual(['press', 'page click']));
      });

      // The list still opens when the press comes, and holds the Enter and the letter behind it: the press overtook the letter.
      // An arrow before the Enter can open a submenu, which gets the Enter, and the press closed the menus before it had opened.
      it.each([
        ['the one behind the Enter that chooses', ['ArrowDown', 'ArrowDown', 'Enter', 'l'], ['two click', 'l on the trigger', 'page click']],
        ['an Enter behind the arrow that opens a submenu', ['ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter'], ['two click', 'page click']],
      ] as const)('on Server a press on the page behind keys the opening list holds comes after %s', async (_, keys, ran) => {
        const harness = app({ list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: () => ({ closesOnClick: true, delegateButton: true }), beforeAttach: (element) => element.setAttribute('aria-haspopup', 'menu') });
        const { reference } = harness;
        const page = document.createElement('input');
        document.body.append(page);
        reference.focus();
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => page });
        const heard: string[] = [];
        page.addEventListener('click', () => heard.push('page click'));
        document.body.addEventListener('click', (event) => event.target !== page && heard.push(`${(event.target as Element).textContent} click`));
        reference.addEventListener('keydown', ({ key }) => key === 'l' && heard.push('l on the trigger'));
        harness.popup.line.set('slow');
        for (const key of keys) {
          keyDown(reference, key);
        }
        heard.length = 0;
        press(page);
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(heard).toEqual([]);

        // The keys and the click are the list's own from here on, which only a browser tells from a person's.
        const env = platform.env as { jsdom: boolean };
        env.jsdom = false;
        try {
          harness.popup.line.set('up');
          await waitFor(() => expect(heard).toEqual(['two click']));
          await settle();
          harness.setOpen(false, 'item-press');
          reference.focus();
          await waitFor(() => expect(heard).toEqual(ran));
        } finally {
          env.jsdom = true;
        }
      });

      // ADR 04 Amendments 2026-12-25, "the application's button behind a choice the list still holds".
      it("on Server a press on the application's button behind the Enter that chooses in an opening menu comes after it", async () => {
        const harness = app({ list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: () => ({ closesOnClick: true, delegateButton: true }), beforeAttach: (element) => element.setAttribute('aria-haspopup', 'menu') });
        const { reference } = harness;
        const button = document.createElement('button');
        button.textContent = 'button';
        document.body.append(button);
        reference.focus();
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => button });
        const heard: string[] = [];
        document.body.addEventListener('click', (event) => heard.push(`${(event.target as Element).textContent} click`));
        harness.popup.line.set('slow');
        for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) {
          keyDown(reference, key);
        }
        press(button);
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(heard).toEqual([]);

        // The keys and the click are the list's own from here on, which only a browser tells from a person's.
        const env = platform.env as { jsdom: boolean };
        env.jsdom = false;
        try {
          harness.popup.line.set('up');
          await waitFor(() => expect(heard).toEqual(['two click']));
          harness.setOpen(false, 'item-press');
          reference.focus();
          await waitFor(() => expect(heard).toEqual(['two click', 'button click']));
        } finally {
          env.jsdom = true;
        }
      });

      // ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's filter": the trigger of a menu with a filter opens a dialog, whose keys wait
      // for its field. A press on the page dropped them.
      it('on Server a press on the page behind keys for the filter of an opening menu comes after them', async () => {
        const harness = app({
          list: { virtual: true, loopFocus: true },
          beforeAttach: (element) => {
            element.setAttribute('aria-haspopup', 'dialog');
            element.setAttribute('data-base-ui-click-trigger', '');
          },
        });
        const { reference } = harness;
        harness.popup.attachTrigger(reference, { trigger: { click: {} } });
        const page = document.createElement('input');
        document.body.append(page);
        reference.focus();
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => page });
        const heard: string[] = [];
        page.addEventListener('click', () => heard.push('page click'));
        reference.addEventListener('keydown', ({ key }) => heard.push(`${key} on the trigger`));
        harness.popup.line.set('slow');
        reference.click();
        keyDown(reference, 'l');
        press(page);
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(heard).toEqual([]);

        // The application closes the menu again, so the keys are the trigger's.
        harness.popup.line.set('up');
        await settle();
        harness.setOpen(false);
        await waitFor(() => expect(heard).toEqual(['l on the trigger', 'page click']));
      });

      // ADR 04 Amendments 2026-12-25, "the keys behind the click that opens a menu, before its focus manager attaches".
      it.each([true, false])('the keys behind the click that opens a menu wait for its focus manager and run in it (synchronous: %s)', async (synchronous) => {
        const harness = app({ synchronous, list: { loopFocus: true } });
        const { reference } = harness;
        reference.focus();
        reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
        await settle();
        const end = keyDown(reference, 'End');
        const enter = keyDown(reference, 'Enter');
        const heard: string[] = [];
        menu(harness).addEventListener('keydown', ({ key, target }) => heard.push(`${key} on ${(target as Element).textContent}`));
        await settle();
        expect([end.defaultPrevented, enter.defaultPrevented, harness.activeIndex, heard]).toEqual([true, true, null, []]);

        noteInitialFocus(getSession(harness.popup.token)!, () => false, true);
        await settle();
        expect([harness.activeIndex, heard]).toEqual([2, ['End on onetwothree', 'Enter on three']]);
      });

      // The manager moves the focus in the frame after it attached. A bar's trigger lost an ArrowUp of that time.
      it.each([true, false])('a key on the trigger between its focus manager and the focus runs in the menu that a click opened (synchronous: %s)', async (synchronous) => {
        const harness = app({ synchronous, list: { loopFocus: true } });
        const { reference } = harness;
        reference.focus();
        reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
        await settle();
        noteInitialFocus(getSession(harness.popup.token)!, () => true, true);
        const heard: string[] = [];
        menu(harness).addEventListener('keydown', ({ key, target }) => heard.push(`${key} on ${(target as Element).textContent}`));

        const end = keyDown(reference, 'End');
        await settle();

        expect([end.defaultPrevented, harness.activeIndex, heard]).toEqual([true, 2, ['End on onetwothree']]);
      });

      // ADR 04 Amendments 2026-12-25, "the keys behind the arrow that opens a menu with a filter": they waited behind a press on the trigger only.
      it('on Server the keys behind the arrow that opens a menu with a filter wait for its field', async () => {
        const harness = app({
          list: { virtual: true, loopFocus: true },
          beforeAttach: (element) => {
            element.setAttribute('aria-haspopup', 'dialog');
            element.setAttribute('data-base-ui-click-trigger', '');
          },
        });
        const { reference } = harness;
        reference.focus();
        const heard: string[] = [];
        reference.addEventListener('keydown', ({ key }) => heard.push(key));
        harness.popup.line.set('slow');
        keyDown(reference, 'ArrowDown');
        const enter = keyDown(reference, 'Enter');
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect([enter.defaultPrevented, heard]).toEqual([true, ['ArrowDown']]);

        // The application closes the menu again, so the key is the trigger's.
        harness.popup.line.set('up');
        await settle();
        harness.setOpen(false);
        await waitFor(() => expect(heard).toEqual(['ArrowDown', 'Enter']));
      });

      // ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": the Tab went ahead, and the letter behind the choice after it, into the next field.
      it('on Server a Tab behind keys the opening list holds behind the Enter that chooses comes after them', async () => {
        const harness = app({ list: { focusItemOnOpen: true, loopFocus: true }, itemRegistration: () => ({ closesOnClick: true, delegateButton: true }), beforeAttach: (element) => element.setAttribute('aria-haspopup', 'menu') });
        const { reference } = harness;
        const field = document.createElement('input');
        document.body.append(field);
        reference.focus();
        const heard: string[] = [];
        document.body.addEventListener('click', (event) => heard.push(`${(event.target as Element).textContent} click`));
        for (const [element, name] of [[reference, 'trigger'], [field, 'field']] as const) {
          element.addEventListener('keydown', (event) => heard.push(`${(event as KeyboardEvent).key} on the ${name}`));
        }
        harness.popup.line.set('slow');
        for (const key of ['ArrowDown', 'ArrowDown', 'Enter', 'l', 'Tab', 'x']) {
          keyDown(document.activeElement as HTMLElement, key);
        }
        expect(document.activeElement).toBe(reference);
        heard.length = 0;

        harness.popup.line.set('up');
        await waitFor(() => expect(heard).toEqual(['two click']));
        await settle();
        harness.setOpen(false, 'item-press');
        reference.focus();
        await waitFor(() => expect(heard).toEqual(['two click', 'l on the trigger', 'Tab on the trigger', 'x on the field']));
        expect([document.activeElement, field.value]).toEqual([field, 'x']);
      });

      it.each([
        ['an item that leaves the menu open', false, false],
        ['any item on WebAssembly', true, true],
      ] as const)('nothing is asked behind %s, and a key acts at once', { tags: ['coverage'] }, async (_, closes, synchronous) => {
        const { harness, asked } = await opened(closes, synchronous);
        harness.item(0).click();
        keyDown(harness.item(0), 'ArrowDown');
        expect(harness.activeIndex).toBe(1);
        await settle();
        expect(asked()).toBe(0);
      });

      it('on Server the key and the press behind a click the connection lost are dropped', async () => {
        const { harness, heard } = await opened();
        vi.useFakeTimers();
        try {
          harness.popup.line.set('down');
          harness.item(1).click();
          keyDown(harness.item(1), 'ArrowDown');
          press(harness.reference);
          await vi.advanceTimersByTimeAsync(1000);
          harness.popup.line.set('up');
          // The page asks C# whether the question came.
          await vi.advanceTimersByTimeAsync(10_000);
          expect([heard, harness.activeIndex]).toEqual([[], 0]);
          keyDown(document.activeElement!, 'ArrowDown');
          expect(harness.activeIndex).toBe(2);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it('port: on Server a key behind the arrow that closed a submenu moves the parent menu at once', async () => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true } });
      outer.reference.focus();
      outer.setOpen(true);
      await settle();
      keyDown(document.activeElement!, 'ArrowUp');
      await waitFor(() => expect(document.activeElement?.textContent).toBe('more'));
      const inner = app({ items: ['deep'], reference: document.activeElement as HTMLElement, list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' } });
      keyDown(document.activeElement!, 'ArrowRight');
      await waitFor(() => expect(document.activeElement?.textContent).toBe('deep'));
      inner.popup.line.set('slow');
      keyDown(document.activeElement!, 'ArrowLeft');
      const next = keyDown(document.activeElement!, 'ArrowUp');
      expect([next.defaultPrevented, outer.activeIndex, inner.popup.open]).toEqual([true, 1, true]);
    });

    it('port: the keys held after the arrow that leaves a submenu run on the parent menu', async () => {
      const outer = app({ items: ['one', 'two', 'more'], list: { focusItemOnOpen: true, loopFocus: true } });
      outer.reference.focus();
      outer.popup.setOpen(true, 'none');
      const trigger = outer.showList().querySelectorAll<HTMLElement>('[data-list-item]')[2]!;
      // The open's answer comes later, and the close's not at all: the submenu is still open when the last keys run.
      let hold = true;
      const inner = app({
        items: ['deep', 'deeper'],
        reference: trigger,
        list: { focusItemOnOpen: true, nested: true, parentOrientation: 'vertical' },
        session: { onOpenChange: (opens, details) => (hold || !opens ? details.cancel() : undefined) },
      });
      inner.popup.answering = false;
      const ran: string[] = [];
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target !== outer.reference) {
          ran.push((event.target as HTMLElement).textContent ?? '');
        }
      });
      for (const key of ['ArrowUp', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'Enter']) {
        keyDown(outer.reference, key);
      }
      outer.setOpen(true);
      await settle();
      hold = false;
      inner.setOpen(true, 'list-navigation');
      await waitFor(() => {
        expect(ran).toEqual(['two']);
      });
    });

    // Base UI's Tab meets the open list: it closes it and moves on, and Shift+Tab closes it and stays on the trigger. The
    // popup's focus guard is on the page beside the trigger before anything listens to it.
    it.each(open)('port: after %s take the open back when they are Tab or Shift+Tab, and only Tab moves the focus on', async (_, request) => {
      for (const shiftKey of [false, true]) {
        const { harness, commit } = pending();
        const next = document.createElement('button');
        const guard = document.createElement('span');
        guard.tabIndex = 0;
        guard.setAttribute('data-base-ui-focus-guard', '');
        harness.reference.after(guard, next);
        request(harness);
        const before = harness.openRequests.length;
        keyDown(harness.reference, 'ArrowDown');
        const tab = keyDown(harness.reference, 'Tab', { shiftKey });
        expect([tab.defaultPrevented, harness.openRequests.slice(before).map(({ open: opens, reason }) => [opens, reason])]).toEqual([true, [[false, 'focus-out']]]);
        const kept = shiftKey ? harness.reference : next;
        expect(document.activeElement).toBe(kept);

        // C# ran the open before it heard of the Tab.
        commit();
        await settle();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        if (!shiftKey) {
          expect(document.activeElement).toBe(next);
        }
        next.remove();
        guard.remove();
      }
    });

    it.each(['C# canceled that close', 'that close committed', 'a text asked for another', 'an arrow key asked for another', 'a press asked for another'])('port: an Escape that takes an open back lets the keys of a later open wait again, once %s', async (when) => {
      let declines = (opens: boolean): boolean => opens || when === 'C# canceled that close';
      const harness = app({ session: { deferred: true, onOpenChange: (opens, details) => (declines(opens) ? details.cancel() : undefined) } });
      harness.popup.answering = false;
      harness.popup.updateSession({ session: { dismiss: {} } });
      const waits = (): boolean => holdListKey(harness.reference, new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }), () => {});
      keyDown(harness.reference, 'ArrowDown');
      // No key waits for this open: behind one, the Escape would wait too (issue 540).
      keyDown(harness.reference, 'Escape');
      expect(waits()).toBe(false);
      if (when === 'a text asked for another') {
        expectListOpen(harness.reference, true);
      } else if (when === 'an arrow key asked for another') {
        // The arrow waits behind the Escape until C# has answered its close (issue 540), and runs then where the focus is.
        harness.reference.focus();
        keyDown(harness.reference, 'ArrowDown');
        expect(waits()).toBe(false);
        declines = (opens: boolean): boolean => opens;
        harness.popup.runRequests();
        await settle();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        await settle();
      } else if (when === 'a press asked for another') {
        fireClick(harness.reference);
      } else {
        harness.popup.runRequests();
        await settle();
        declines = () => false;
        harness.popup.setOpen(true, 'none');
      }
      expect(waits()).toBe(true);
    });

    // ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger": the session did not hear of this close, so the press
    // found the list open and asked for one more close. The arrow behind it opened a list that knew no arrow before.
    it('port: on Server a press on the trigger behind a Tab that takes the open back asks for the open again', () => {
      const { harness } = pending();
      fireClick(harness.reference);
      harness.popup.line.set('slow');
      keyDown(harness.reference, 'Tab');
      fireClick(harness.reference);
      expect(harness.popup.requests.map(({ payload }) => payload['open'])).toEqual([true, true]);
      harness.popup.line.set('up');
    });

    // ADR 04 Amendments 2026-12-26, "the keys behind a Shift+Tab out of a list": Base UI's list closes inside the Shift+Tab, so the next key or
    // press meets its trigger with the list closed. On Server it found the list open: a press closed it once more, and an arrow was lost.
    /** A list the trigger opened, which a Shift+Tab leaves while C# is slow to hear of it. */
    const leftBehind = async (): Promise<ListHarness> => {
      const harness = app({ session: { channelAnswers: true } });
      harness.reference.focus();
      fireClick(harness.reference);
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      // The focus manager has moved the focus.
      noteInitialFocus(getSession(harness.popup.token)!, () => false, true);
      harness.popup.line.set('slow');
      keyDown(harness.item(0), 'Tab', { shiftKey: true });
      expect(document.activeElement).toBe(harness.reference);
      return harness;
    };
    it.each([
      ['Enter', 0],
      ['Space', 0],
      ['ArrowDown', 0],
      ['ArrowUp', 2],
    ])('port: on Server %s on the trigger behind a Shift+Tab out of the open list opens it again', async (key, highlighted) => {
      const harness = await leftBehind();
      expect(keyDown(harness.reference, key === 'Space' ? ' ' : key).defaultPrevented).toBe(true);
      harness.popup.line.set('up');
      await waitFor(() => {
        expect(harness.popup.changes.map(({ open }) => open)).toEqual([true, false, true]);
        expect(document.activeElement).toBe(harness.item(highlighted));
      });
      expect(harness.openRequests[0]).toMatchObject({ open: false, reason: 'focus-out' });
    });

    it.each([
      ['Enter', 0],
      ['Space', 0],
      ['ArrowDown', 0],
      ['ArrowUp', 2],
    ])('port: on Server %s behind a Shift+Tab that comes before the list opens it again', async (key, highlighted) => {
      const harness = app({ session: { channelAnswers: true } });
      harness.popup.line.set('slow');
      harness.reference.focus();
      fireClick(harness.reference);
      for (const [pressed, shiftKey] of [['Tab', true], [key === 'Space' ? ' ' : key, false]] as const) {
        expect(keyDown(harness.reference, pressed, { shiftKey }).defaultPrevented).toBe(true);
      }
      expect(document.activeElement).toBe(harness.reference);
      harness.popup.line.set('up');
      await waitFor(() => {
        expect(harness.popup.changes.map(({ open }) => open)).toEqual([true, false, true]);
        expect(document.activeElement).toBe(harness.item(highlighted));
      });
    });

    it('port: on Server a second Shift+Tab before the list has come goes on from the trigger', () => {
      const harness = app({ session: { channelAnswers: true } });
      harness.popup.line.set('slow');
      harness.reference.focus();
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab', { shiftKey: true });
      expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
      harness.popup.line.set('up');
    });

    it('port: on Server a mouse press on the trigger behind a Shift+Tab out of the open list opens it again', async () => {
      const harness = await leftBehind();
      harness.reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      harness.popup.line.set('up');
      await waitFor(() => {
        expect(harness.popup.changes.map(({ open }) => open)).toEqual([true, false, true]);
      });
    });

    it('port: on Server one more Shift+Tab behind the one out of the open list goes on at once', { tags: ['coverage'] }, async () => {
      const harness = await leftBehind();
      expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
      harness.popup.line.set('up');
    });

    // The browser's own Tab would put the focus on a guard that nothing listens to, and that goes with the list.
    it('port: on Server a second Shift+Tab waits where the guard beside the trigger has no listener yet', async () => {
      const harness = app({ session: { channelAnswers: true } });
      harness.popup.line.set('slow');
      const before = document.createElement('button');
      harness.reference.before(before);
      harness.reference.focus();
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab', { shiftKey: true });
      const guard = document.createElement('span');
      guard.setAttribute('data-base-ui-focus-guard', '');
      guard.tabIndex = 0;
      harness.reference.before(guard);
      expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
      guard.remove();
      harness.popup.line.set('up');
      await waitFor(() => {
        expect([document.activeElement, harness.popup.changes.map(({ open }) => open)]).toEqual([before, [true, false]]);
      });
      before.remove();
    });

    // ADR 04 Amendments 2026-12-26, "a Tab back into a popup that is about to close".
    it('port: on Server a Shift+Tab right behind the Tab that leaves a list before it has come goes to the trigger once the list has closed', async () => {
      const harness = app({ session: { channelAnswers: true } });
      const next = document.createElement('button');
      harness.reference.after(next);
      harness.popup.line.set('slow');
      harness.reference.focus();
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab');
      expect(document.activeElement).toBe(next);
      expect([keyDown(next, 'Tab', { shiftKey: true }).defaultPrevented, keyDown(next, 'ArrowUp').defaultPrevented]).toEqual([true, true]);
      harness.popup.line.set('up');
      await waitFor(() => {
        expect(harness.popup.changes.map(({ open }) => open)).toEqual([true, false, true]);
        expect(document.activeElement).toBe(harness.item(2));
      });
      next.remove();
    });

    // "The keys behind a Shift+Tab out of a list", in a menu bar: the focus that comes back to the trigger opens the menu again, and stays there.
    describe('in a menu bar', () => {
      const bars: PopupHarness[] = [];
      afterEach(() => {
        bars.splice(0).forEach((bar) => bar.dispose());
      });
      const inBar = (onOpened?: (harness: ListHarness) => void): ListHarness => {
        const bar = createPopupHarness();
        bars.push(bar);
        bar.attachSession();
        const harness = app({ session: { channelAnswers: true, onOpenChange: (open) => void (open && onOpened?.(harness)) } });
        harness.popup.updateSession({ session: { parentToken: bar.token } });
        harness.popup.attachTrigger(harness.reference, { trigger: { click: {}, list: true, menu: { rootId: 'bar', release: true, keepArmedWhenClosed: true }, focus: {} } });
        harness.reference.focus();
        return harness;
      };
      const opens = (harness: ListHarness): boolean[] => harness.popup.changes.map(({ open }) => open);
      const noFocusToCome = (): boolean => false;
      /** Waits, with a focus manager that has nothing left to focus, for the open changes and the focus. */
      const endsWith = (harness: ListHarness, changes: boolean[], focused: () => Element): Promise<void> =>
        waitFor(() => {
          noteInitialFocus(getSession(harness.popup.token)!, noFocusToCome, harness.popup.open);
          harness.floating?.toggleAttribute('data-open', harness.popup.open);
          expect([opens(harness), document.activeElement]).toEqual([changes, focused()]);
        });
      const leftInBar = async (): Promise<ListHarness> => {
        const harness = inBar();
        keyDown(harness.reference, 'ArrowDown');
        await waitFor(() => {
          expect(document.activeElement).toBe(harness.item(0));
        });
        noteInitialFocus(getSession(harness.popup.token)!, noFocusToCome, true);
        harness.popup.line.set('slow');
        keyDown(harness.item(0), 'Tab', { shiftKey: true });
        expect(document.activeElement).toBe(harness.reference);
        return harness;
      };

      it('port: on Server a Shift+Tab waits for a menu that is still opening', async () => {
        // C# answers the close later than the page makes the key again.
        const harness = inBar((opened) => opened.popup.line.set('slow'));
        harness.popup.line.set('slow');
        keyDown(harness.reference, 'ArrowDown');
        expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
        expect(opens(harness)).toEqual([]);
        harness.popup.line.set('up');
        await endsWith(harness, [true], () => harness.reference);
        harness.popup.line.set('up');
        await endsWith(harness, [true, false, true], () => harness.reference);
      });

      // A press highlights no item, so the menu's popup takes the focus, and only a moment after the list has come.
      it('port: on Server a Shift+Tab waits for a menu that a press opens, and leaves it from its popup', async () => {
        const harness = inBar((opened) => opened.popup.line.set('slow'));
        harness.popup.setOpen(true, 'trigger-press', harness.reference.id);
        expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
        await endsWith(harness, [true], () => harness.reference);
        harness.popup.line.set('up');
        await endsWith(harness, [true, false, true], () => harness.reference);
      });

      const leavesToTrigger = async (key: string): Promise<void> => {
        const harness = await leftInBar();
        keyDown(harness.reference, key);
        harness.popup.line.set('up');
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect([opens(harness), document.activeElement]).toEqual([[true, false, true], harness.reference]);
      };
      it('port: on Server the menu a Shift+Tab has opened again leaves ArrowUp to its trigger', () => leavesToTrigger('ArrowUp'));

      it.each(['Home', 'End'])('port: on Server the menu a Shift+Tab has opened again leaves %s to its trigger', { tags: ['coverage'] }, leavesToTrigger);

      it('port: on Server the menu a Shift+Tab has opened again takes an ArrowDown', async () => {
        const harness = await leftInBar();
        keyDown(harness.reference, 'ArrowDown');
        harness.popup.line.set('up');
        await endsWith(harness, [true, false, true], () => harness.item(0));
      });

      it('port: on Server a second Shift+Tab closes the menu the first one has opened again, and goes on from the trigger', async () => {
        const harness = await leftInBar();
        expect(keyDown(harness.reference, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
        harness.popup.line.set('up');
        await waitFor(() => {
          expect(opens(harness)).toEqual([true, false, true, false]);
        });
        expect(harness.popup.changes.at(-1)!.details.reason).toBe('focus-out');
      });
    });

    // Enter, a press on the page, a press on the trigger, ArrowDown: in Base UI the first press has closed the list before it takes the
    // focus. Here the list took it from the trigger, and gave it to nothing as it closed: the arrow was lost.
    it.each([
      ['closes', true],
      ['stays, as C# canceled that close', false],
    ])('port: on Server a list whose close is on its way as it opens takes no focus unless it %s', async (_, closes) => {
      const { harness, commit } = pending({ focusItemOnOpen: true });
      fireClick(harness.reference);
      harness.reference.focus();
      commit();
      // The press on the page waited for the popup.
      const answer = claimSessionClose(getSession(harness.popup.token)!, 'outside-press')!;
      for (let i = 0; i < 4; i += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
      const meanwhile = document.activeElement;
      if (closes) {
        harness.setOpen(false);
      }
      answer(closes);
      await settle();

      expect([meanwhile, document.activeElement]).toEqual([harness.reference, closes ? harness.reference : harness.item(0)]);
    });

    // A popup kept mounted is on the page beside its trigger, where the browser's Tab would go next.
    it('port: a Tab that takes the open back passes the controls of the popup itself', () => {
      const { harness } = pending({ mountsWhileClosed: true });
      harness.forceMount();
      harness.applyOrder();
      const next = document.createElement('button');
      harness.reference.after(menu(harness), next);
      menu(harness).append(document.createElement('button'));
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab');
      expect(document.activeElement).toBe(next);
      next.remove();
    });

    // A trigger the application took out of the tab order has no place in it: the Tab went to the page's first control.
    it('port: a Tab that takes the open back goes to the control behind a trigger that is in no tab order', () => {
      const { harness } = pending();
      const [before, next] = [document.createElement('button'), document.createElement('button')];
      harness.reference.before(before);
      harness.reference.after(next);
      harness.reference.tabIndex = -1;
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab');
      expect(document.activeElement).toBe(next);
      before.remove();
      next.remove();
    });

    // Shift+Tab on the popup that shows before its open brings the focus back to the trigger, which opens a bar's menu again.
    it('port: a Shift+Tab that takes the open back is a close request of its task, so the trigger\'s focus reopen is a collapsed one', () => {
      const { harness } = pending({ mountsWhileClosed: true });
      harness.forceMount();
      harness.applyOrder();
      harness.popup.attachTrigger(harness.reference, { trigger: { focus: {} } });
      keyDown(harness.reference, 'ArrowDown');
      menu(harness).focus();
      keyDown(menu(harness), 'Tab', { shiftKey: true });
      expect(document.activeElement).toBe(harness.reference);
      expect(getSession(harness.popup.token)!.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeDefined();
    });

    // The Tab keeps the focus from the open it took back, and from no other.
    it.each(['that open closed', 'the focus went on', 'the wait is over'])('port: an open list takes the focus again after a Tab took an earlier open back, once %s', async (when) => {
      const { harness, commit } = pending({ focusItemOnOpen: true });
      const next = document.createElement('button');
      const other = document.createElement('button');
      harness.reference.after(next, other);
      if (when === 'the wait is over') {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      }
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab');
      expect(document.activeElement).toBe(next);
      if (when === 'that open closed') {
        commit();
        await settle();
        harness.setOpen(false);
        await settle();
      } else if (when === 'the focus went on') {
        other.focus();
      } else {
        await vi.advanceTimersByTimeAsync(10_000);
        vi.useRealTimers();
      }
      try {
        commit();
        await waitFor(() => {
          expect(document.activeElement).toBe(harness.item(0));
        });
      } finally {
        next.remove();
        other.remove();
      }
    });

    // The second review of the lost answers, 2026-12-17: the five seconds ran from the Tab, and the list that opened after them
    // took the focus out of the field the user was in.
    it('port: an open a server seconds behind answers late takes no focus from where a Tab took it', async () => {
      const { harness, commit } = pending({ focusItemOnOpen: true });
      const next = document.createElement('button');
      harness.reference.after(next);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        harness.popup.line.set('slow');
        fireClick(harness.reference);
        keyDown(harness.reference, 'Tab');
        await vi.advanceTimersByTimeAsync(12_000);
        harness.popup.line.set('up');
        commit();
        await vi.advanceTimersByTimeAsync(1_000);
      } finally {
        vi.useRealTimers();
      }
      expect(document.activeElement).toBe(next);
      next.remove();
    });

    // The review of 18967aed, 2026-12-16: C#'s close reaches the list before the batch that closes the popup, and a focus manager
    // that attached in between gave the popup the focus of the next field.
    it.each(['the application hears of', 'a controlled parent applies'])('port: where the user went outlasts the close of that open, for its focus manager, and ends with the next open %s', async (how) => {
      const { harness, commit } = pending({ focusItemOnOpen: true });
      const next = document.createElement('button');
      harness.reference.after(next);
      fireClick(harness.reference);
      keyDown(harness.reference, 'Tab');
      const session = getSession(harness.popup.token)!;
      commit();
      await settle();
      harness.setOpen(false);
      expect([session.open, hasMovedOn(session)]).toEqual([false, true]);
      await settle();
      if (how === 'a controlled parent applies') {
        // Issue 433: a second session handle plays the render of a change that raises no `openchange`. The popup mounts again.
        const relay = { revision: harness.popup.revision, reason: 'none', eventKind: null, eventType: null, pointerType: null, triggerId: null };
        const state = { open: true, activeTriggerId: harness.popup.activeTriggerId, mounted: true };
        attachInteractions(null, JSON.stringify({ sessionToken: harness.popup.token, relay, session: state }), createFakeTwin().twin);
        harness.forceMount();
      } else {
        commit();
      }
      expect([session.open, hasMovedOn(session)]).toEqual([true, false]);
      next.remove();
    });

    // The second review of the fixes, 2026-12-16: an application can refuse one open and allow the next.
    it.each(open)('port: after %s act on the closed trigger once C# declined that open, and the rest wait for the one they ask for', async (_, request) => {
      for (const keys of [['ArrowDown', 'ArrowDown', 'Enter'], ['Enter', 'ArrowDown', 'Enter']]) {
        const { harness, chosen, commit } = pending({ selectedIndex: 0 });
        request(harness);
        for (const key of keys) {
          keyDown(harness.reference, key);
        }
        const asked = harness.popup.changes.length;
        harness.popup.updateSession({ session: { answered: 1, ran: Number.MAX_SAFE_INTEGER } });
        expect([keys, harness.popup.changes.slice(asked).map((change) => change.open), chosen]).toEqual([keys, [true], []]);

        commit();
        await waitFor(() => {
          expect([keys, chosen]).toEqual([keys, ['item-1']]);
        });
        harness.dispose();
      }
    });

    // The second review of 2026-12-29: C# has removed the trigger, and an arrow pressed on it before the page showed that is answered by nobody.
    // The menu counted as open for some 15 s, and an Escape meant for the dialog around it was lost. The menu's Root and its other trigger stay.
    it.each([
      ['menu', { openOnArrowKeyDown: true }],
      ['select', { openOnArrowKeyDown: true, selectedIndex: 0 }],
    ])('port: an arrow on a trigger of a %s that has gone leaves the next Escape to the popup around it, and the keys behind the arrow open nothing', async (_, list) => {
      const outer = createPopupHarness({ open: true });
      outer.attachSession({ session: { dismiss: {} } });
      const dialog = document.createElement('div');
      document.body.append(dialog);
      outer.attachFloating(dialog);
      const harness = app({ list, container: dialog, session: { onOpenChange: (open, details) => (open ? details.cancel() : undefined) } });
      harness.popup.answering = false;
      harness.popup.updateSession({ session: { dismiss: {}, parentToken: outer.token } });
      const gone = document.createElement('button');
      gone.id = 'gone';
      dialog.append(gone);
      const { twin, reported } = createFakeTwin();
      const press = harness.popup.attachTrigger(gone, { trigger: { click: {} } });
      const keys = attach(gone, JSON.stringify({ sessionToken: harness.popup.token, reference: {}, items: [], modifierKeys: [], list }), twin);
      gone.focus();
      keyDown(gone, 'ArrowDown');
      keyDown(gone, 'ArrowDown');
      const requests = reported('OnListOpenRequest').length;

      keys.dispose();
      press.dispose();
      gone.remove();
      harness.reference.focus();
      await settle();
      keyDown(harness.reference, 'Escape');
      await settle();

      expect([requests, reported('OnListOpenRequest').length, harness.popup.requests.map(({ payload }) => payload.reason), outer.open]).toEqual([1, 1, [], false]);
      outer.dispose();
    });

    // The browser makes the click of a Space from its keyup, which the hold prevents, and makes one however long the Space is held down.
    it.each(open)('port: after %s a Space asks the closed trigger for the open once C# declined that open, as an Enter does', async (_, request) => {
      const { harness, chosen, commit } = pending({ selectedIndex: 0 });
      request(harness);
      const keys = [keyDown(harness.reference, ' '), keyDown(harness.reference, ' ', { repeat: true }), keyDown(harness.reference, ' ', { repeat: true })];
      expect(keys.map((event) => event.defaultPrevented)).toEqual([true, true, true]);
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'Enter');
      const asked = harness.popup.changes.length;
      harness.popup.updateSession({ session: { answered: 1, ran: Number.MAX_SAFE_INTEGER } });
      expect([harness.popup.changes.slice(asked).map((change) => change.open), chosen]).toEqual([[true], []]);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    describe('on a trigger that is no native button, whose click comes as the Space comes up', () => {
      const otherTrigger = (): HTMLElement => {
        const trigger = document.createElement('div');
        trigger.tabIndex = 0;
        document.body.append(trigger);
        return trigger;
      };
      const release = (trigger: HTMLElement): void => void trigger.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true, composed: true }));

      it.each(open.flatMap(([title, request]) => ['before', 'behind'].map((when) => [title, when, request] as const)))(
        'port: after %s a Space that comes up %s its turn asks once for the open C# declined',
        async (_, when, request) => {
          const trigger = otherTrigger();
          const { harness, commit } = pending({ selectedIndex: 0 }, undefined, trigger);
          attachButton(trigger, JSON.stringify({ native: false, disabled: false, composite: false }), createFakeTwin().twin);
          request(harness);
          keyDown(trigger, ' ');
          if (when === 'before') {
            release(trigger);
          }
          const asked = harness.popup.changes.length;
          harness.popup.updateSession({ session: { answered: 1, ran: Number.MAX_SAFE_INTEGER } });
          if (when === 'behind') {
            release(trigger);
          }
          expect(harness.popup.changes.slice(asked).map((change) => change.open)).toEqual([true]);

          commit();
          await settle();
          // The request, and C#'s open.
          expect(harness.popup.changes.slice(asked).map((change) => change.open)).toEqual([true, true]);
        },
      );
    });

    // The independent review of 2026-12-23: a focus that came back from Blazor's dialog of a lost connection closed the Select C#
    // had just opened, and the page heard of both at once. The keys ran on the closed button: the first arrow opened the list
    // again, and the Enter chose an item one short of the person's.
    it.each(open)('port: after %s run on nothing once C# opened the list and closed it before the page heard of either', async (_, request) => {
      const { harness, chosen, commit } = pending();
      request(harness);
      ['ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => keyDown(harness.reference, key));
      const asked = harness.popup.changes.length;
      commit(() => {
        harness.setOpen(false, 'none');
        harness.popup.updateSession({ session: { ran: Number.MAX_SAFE_INTEGER } });
      });
      await settle();
      expect([harness.popup.changes.slice(asked).map((change) => change.open), chosen]).toEqual([[true, false], []]);

      // The next open takes its own keys.
      request(harness);
      keyDown(harness.reference, 'Enter');
      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-0']);
      });
    });

    // A controlled `Open` the application left closed is relayed too, as the open it refused.
    it.each(open)('port: after %s act on the closed trigger once the application left the list closed', { tags: ['coverage'] }, async (_, request) => {
      const { harness, chosen, commit } = pending({ selectedIndex: 0 });
      request(harness);
      ['ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => keyDown(harness.reference, key));
      const asked = harness.popup.changes.length;
      harness.setOpen(false, 'trigger-press');
      await settle();
      expect([harness.popup.changes.slice(asked).map((change) => change.open), chosen]).toEqual([[false, true], []]);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    // The release-readiness work of 2026-12-17: an open lost with the connection counts as declined once that is known. The keys
    // pressed meanwhile would open the list then and choose an item of it, seconds after the last one.
    it.each(open)('port: after %s run on nothing once that open was lost with the connection, and the next open takes its own keys', async (_, request) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { harness, chosen, commit } = pending();
      try {
        harness.popup.line.set('down');
        request(harness);
        keyDown(harness.reference, 'ArrowDown');
        await vi.advanceTimersByTimeAsync(4_000);
        keyDown(harness.reference, 'Enter');
        const asked = harness.popup.changes.length;
        harness.popup.line.set('up');
        await vi.advanceTimersByTimeAsync(1_000);
        expect(harness.popup.changes.length).toBe(asked);
      } finally {
        vi.useRealTimers();
      }

      request(harness);
      keyDown(harness.reference, 'Enter');
      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-0']);
      });
    });

    // The second review of the lost answers: a server that is seconds behind is no lost connection. The keys were dropped after
    // five seconds, while an Enter another module held still ran, on the list's first item.
    it.each(open)('port: after %s run on the list however long a slow server takes to open it', async (_, request) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { harness, chosen, commit } = pending();
      try {
        harness.popup.line.set('slow');
        request(harness);
        ['ArrowDown', 'Enter'].forEach((key) => keyDown(harness.reference, key));
        await vi.advanceTimersByTimeAsync(23_000);
        harness.popup.line.set('up');
        await vi.advanceTimersByTimeAsync(0);
        commit();
      } finally {
        vi.useRealTimers();
      }
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
    });

    // The bound on a list that never attaches starts again with the open: a server that took most of it to open the list still
    // needs the round trips of the attach.
    it('port: wait for the list to attach as long after a late open as after an early one', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        let hold = true;
        let attaches = false;
        const harness = app({ attaches: () => attaches, session: { onOpenChange: (opens, details) => (hold && opens ? details.cancel() : undefined) } });
        harness.popup.answering = false;
        harness.reference.focus();
        fireClick(harness.reference);
        keyDown(harness.reference, 'ArrowDown');
        await vi.advanceTimersByTimeAsync(4_000);
        hold = false;
        harness.setOpen(true, 'trigger-press');
        await vi.advanceTimersByTimeAsync(3_000);

        attaches = true;
        harness.forceMount();
        await vi.advanceTimersByTimeAsync(1_000);

        expect(harness.activeIndex).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // Issue 547: Select's module holds a press on its parts behind a choice the list holds, and asks the list whether it holds one.
    it.each(open)('port: after %s the list says it holds a choice from the Enter it holds until that Enter has run', async (_, request) => {
      const { harness, chosen, commit } = pending();
      request(harness);
      keyDown(harness.reference, 'ArrowDown');
      const before = listHoldsChoice(harness.reference);
      keyDown(harness.reference, 'Enter');
      expect([before, listHoldsChoice(harness.reference)]).toEqual([false, true]);

      commit();
      await waitFor(() => {
        expect(chosen).toEqual(['item-1']);
      });
      expect(listHoldsChoice(harness.reference)).toBe(false);
    });

    // Issue 540: in Base UI the keys meet the open list in order, the Escape after them too. It took the open back at once, so a
    // menu bar's Escape behind an arrow that switched menus closed the first menu, and the keys after it ran on the second.
    it.each(open)('port: after %s an Escape waits with them, and runs after them', { tags: ['coverage'] }, async (_, request) => {
      const { harness, chosen, commit } = pending();
      request(harness);
      const escapes: boolean[] = [];
      const onKeyDown = (event: KeyboardEvent): void => void (event.key === 'Escape' && escapes.push(event.isTrusted));
      document.addEventListener('keydown', onKeyDown);
      try {
        ['ArrowDown', 'Enter', 'Escape'].forEach((key) => keyDown(harness.reference, key));
        const asked = harness.openRequests.length;
        expect(escapes).toEqual([]);
        commit();
        await waitFor(() => {
          expect(chosen).toEqual(['item-1']);
        });
        expect(escapes).toHaveLength(1);
        expect(harness.openRequests.length).toBeGreaterThanOrEqual(asked);
      } finally {
        document.removeEventListener('keydown', onKeyDown);
      }
    });

    // The third review of the fixes, 2026-12-16: the Enter came before the Tab, so in Base UI its item had run by then. The
    // choice was lost whenever the connection was slower than the keys.
    // 2026-12-24: behind a second Tab the list took the focus back, and the Enter meant for the control there ran in the list.
    describe.each(['Tab', 'Shift+Tab', 'a press elsewhere', 'a Tab and one more'])('and %s leaves', (leaving) => {
      it.each(open)('port: after %s run the item their Enter chose, and the focus stays where the user took it', async (_, request) => {
        const { harness, chosen, commit } = pending({ focusItemOnOpen: true });
        const next = document.createElement('button');
        const other = document.createElement('button');
        harness.reference.after(next, other);
        request(harness);
        keyDown(harness.reference, 'ArrowDown');
        keyDown(harness.reference, 'Enter');
        // An arrow after the Enter chooses nothing any more.
        keyDown(harness.reference, 'ArrowDown');
        const asked = harness.openRequests.length;
        if (leaving === 'a press elsewhere') {
          next.focus();
        } else {
          expect(keyDown(harness.reference, 'Tab', { shiftKey: leaving === 'Shift+Tab' }).defaultPrevented).toBe(true);
        }
        // The close waits for the item: asked for now, it would end the list before the Enter ran.
        expect(harness.openRequests.length).toBe(asked);
        expect(document.activeElement).toBe(leaving === 'Shift+Tab' ? harness.reference : next);
        if (leaving === 'a Tab and one more') {
          // jsdom moves no focus for a Tab.
          other.focus();
        }
        const moved: Array<string | null> = [];
        const onFocusIn = (event: FocusEvent): void => void moved.push((event.target as HTMLElement).id || null);
        document.addEventListener('focusin', onFocusIn);
        try {
          commit();
          await waitFor(() => {
            expect(chosen).toEqual(['item-1']);
          });
          await settle();
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
          if (leaving !== 'Shift+Tab') {
            expect([document.activeElement, moved]).toEqual([leaving === 'a Tab and one more' ? other : next, []]);
          }
          expect(harness.openRequests.slice(asked).map(({ open: opens, reason }) => [opens, reason])).toEqual([[false, 'focus-out']]);
        } finally {
          document.removeEventListener('focusin', onFocusIn);
          next.remove();
          other.remove();
        }
      });
    });
  });

  // The same in a submenu, whose trigger is an item of the open parent menu: the focus on the next control would close that menu.
  it('port: a Tab after the Enter held for a submenu leaves the focus in its parent menu until the item has run', async () => {
    let hold = true;
    const harness = app({ list: { nested: true, focusItemOnOpen: true }, session: { onOpenChange: (open, details) => (hold && open ? details.cancel() : undefined) } });
    harness.popup.answering = false;
    const next = document.createElement('button');
    harness.reference.after(next);
    const chosen: string[] = [];
    const choose = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && event.target !== harness.reference) {
        chosen.push((event.target as HTMLElement).id);
      }
    };
    document.body.addEventListener('keydown', choose);
    try {
      harness.reference.focus();
      fireClick(harness.reference);
      ['ArrowDown', 'Enter'].forEach((key) => keyDown(harness.reference, key));
      expect([keyDown(harness.reference, 'Tab').defaultPrevented, document.activeElement]).toEqual([true, harness.reference]);
      hold = false;
      harness.setOpen(true, 'trigger-press');
      await waitFor(() => {
        expect(chosen).toHaveLength(1);
      });
    } finally {
      document.body.removeEventListener('keydown', choose);
      next.remove();
    }
  });

  // The browser's autofill fires such a keydown; React names its key "Unidentified", which no handler of Base UI acts on.
  describe.each([
    ['on Server', false],
    ['on WebAssembly', true],
  ])('a keydown without a key, %s', (_, synchronous) => {
    it.each<[string, ListHarnessOptions, boolean]>([
      ['the trigger of a closed list', {}, false],
      ['the trigger of a list that is still opening', { session: { commit: false } }, true],
      ['the trigger of an open list', {}, true],
      ['the input of an open list', { reference: 'input', list: { virtual: true } }, true],
    ])('port: does nothing and throws nothing on %s', async (_, options, opens) => {
      const harness = app({ synchronous, items: ['one', 'two'], ...options, list: { loopFocus: true, typeahead: { resetMs: 750 }, ...options.list } });
      const errors: string[] = [];
      const fail = (event: ErrorEvent): void => {
        errors.push(event.message);
        event.preventDefault();
      };
      window.addEventListener('error', fail);
      try {
        harness.reference.focus();
        if (opens) {
          fireClick(harness.reference);
          await settle();
        }
        const asked = harness.reports.length;
        for (const target of [harness.reference, ...(harness.floating === null ? [] : [harness.item(0), harness.floating])]) {
          const event = new Event('keydown', { bubbles: true, cancelable: true, composed: true });
          target.dispatchEvent(event);
          expect(event.defaultPrevented).toBe(false);
        }
        expect([errors, harness.reports.length]).toEqual([[], asked]);
      } finally {
        window.removeEventListener('error', fail);
      }
    });
  });

  // Behind a submenu's trigger comes the guard of its menu, which closes the menus. The Tab was prevented first, and nothing moved the focus on.
  it('port: a Tab in the frame before a submenu takes the focus is the browser\'s, on from the submenu\'s trigger', async () => {
    const tree = menuTree({ label: 'File', items: [{ label: 'Share', list: { focusItemOnOpen: true, parentOrientation: 'vertical' }, items: [{ label: 'Mail' }] }, { label: 'Print' }] });
    await userClick(tree.root.trigger!);
    const share = tree.byText('Share');
    share.focus();
    const runFrames = holdFrames();
    keyDown(share, 'ArrowRight');
    await settle();
    expect([tree.menu('Share').popup.open, document.activeElement]).toEqual([true, share]);
    const tab = keyDown(share, 'Tab');
    runFrames();
    expect([tab.defaultPrevented, document.activeElement]).toEqual([false, share]);
  });

  // A list opened by a pointer gets its highlight from C#, in the update that applies its order: the focus follows a frame
  // later, and an arrow key on a list without a focused item starts at the top.
  it('port: a key held for a list starts at the highlight C# sent with its order, before the focus reached it', async () => {
    const harness = app({ items: ['one', 'two', 'three', 'four'], reportItems: true, list: { mountsWhileClosed: true, focusItemOnOpen: false } });
    harness.setOpen(true);
    await settle();
    menu(harness).focus();
    expect(keyDown(menu(harness), 'ArrowDown').defaultPrevented).toBe(true);
    const runFrames = holdFrames();

    harness.update({ selectedIndex: 2, highlight: { index: 2, revision: 1 } });
    harness.applyOrder();
    expect(harness.activeIndex).toBe(3);
    runFrames();
    expect(document.activeElement).toBe(harness.item(3));
  });

  it('port: an input keeps the Enter pressed before its list attached', { tags: ['coverage'] }, () => {
    const harness = app({ reference: 'input', floatingRole: 'listbox', list: { virtual: true, focusItemOnOpen: false } });
    harness.reference.focus();
    harness.popup.setOpen(true, 'none');
    expect(keyDown(harness.reference, 'Enter').defaultPrevented).toBe(false);
  });

  // Issue 271 (PR 348's verification): a list attached again starts a new list state, while C# keeps the highest act it
  // received from the earlier one; a request stamped with that act, made before C# saw the new list's act, still loses to it.
  it('port: a C# highlight request stamped before a re-attached list\'s first user highlight loses to it', async () => {
    const first = app();
    keyDown(first.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(first.item(0));
    });
    keyDown(menu(first), 'ArrowDown');
    keyDown(menu(first), 'ArrowDown');
    const seen = (first.highlights.at(-1) as { act?: number }).act ?? 0;
    first.dispose();

    const second = app();
    keyDown(second.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(second.item(0));
    });
    keyDown(menu(second), 'ArrowDown');
    expect(highlighted(second.item(1))).toBe(true);
    second.update({ highlight: { index: 2, revision: 1, act: seen } } as never);

    expect(document.activeElement).toBe(second.item(1));
    expect(highlighted(second.item(1))).toBe(true);
    expect(second.highlights.at(-1)).toMatchObject({ index: 1, revision: 1, event: null });
  });

  // 2026-12-01 (`menu.filter.spec.ts`'s autoHighlight "always" title, 5 of 20 on WebAssembly): a C# highlight request the
  // reference applies before the floating handle attaches is reported naming no item; once the floating handle has
  // published its items, the highlight is reported again with its item, so OnItemHighlighted hears it.
  it('port: a highlight committed before the floating handle attached is reported with its item once the items are published', async () => {
    const harness = app({ session: { open: false } });
    harness.update({ highlight: { index: 0, revision: 1 } });
    expect(harness.highlights.at(-1)).toMatchObject({ index: 0, itemId: null });

    harness.setOpen(true);

    await waitFor(() => {
      expect(harness.highlights.at(-1)).toMatchObject({ index: 0, itemId: harness.item(0).id });
    });
  });

  // Issue 267: on Server an item the DOM no longer has stays registered until its handle's dispose arrives. A C# highlight
  // request in that window names an index of the items C# rendered, which no longer include it, so it highlights and focuses
  // the item at that index among the connected ones, never the detached element, and the report names the same item.
  it('port: a C# highlight request made after an item left the DOM highlights the rendered item at its index', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    const removed = harness.item(1);
    const third = harness.item(2);
    removed.remove();

    harness.update({ highlight: { index: 1, revision: 1 } });

    await waitFor(() => {
      expect(document.activeElement).toBe(third);
    });
    expect(highlighted(third)).toBe(true);
    expect(removed.hasAttribute('data-highlighted')).toBe(false);
    expect(harness.highlights.at(-1)).toMatchObject({ index: 1, itemId: third.id, revision: 1 });
  });

  // CMP-STA-32 with CMP-EDGE-15: a requested highlight out of bounds moves neither the focus nor the cursor; once the
  // items reach it, the next key resynchronizes the cursor to it before it steps.
  it('port: the next key resynchronizes the cursor to a C# highlight it could not follow while the highlight was out of bounds', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    harness.update({ highlight: { index: 4, revision: 1 } });
    await nextTask();
    expect(document.activeElement).toBe(harness.item(0));

    harness.setItems(['one', 'two', 'three', 'four', 'five']);
    expect(highlighted(harness.item(4))).toBe(true);

    keyDown(menu(harness), 'ArrowUp');
    expect(document.activeElement).toBe(harness.item(3));
  });

  // ADR 04 Amendments 2026-12-31, "a highlight that comes before its item": C# names an item of the render it is in, and the page hears of the
  // highlight before the list has registered that render's items. In Base UI both are one commit.
  it.each([
    ['scrolls to', 'on Server, a round trip', true, false],
    ['focuses', 'on Server, a round trip', false, false],
    ['scrolls to', 'on WebAssembly, a task', true, true],
    ['focuses', 'on WebAssembly, a task', false, true],
  ])('port: a list %s the item of a C# highlight request that comes %s before the items of its render', async (_, __, virtual, synchronous) => {
    const scrolled: Element[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    };
    try {
      const harness = app({ synchronous, items: ['cherry'], list: { virtual } });
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(highlighted(harness.item(0))).toBe(true);
      });
      harness.update({ highlight: { index: null, revision: 1 } });
      await nextTask();
      scrolled.length = 0;

      harness.popup.line.set('slow');
      harness.update({ highlight: { index: 1, revision: 2 } });
      await new Promise((resolve) => setTimeout(resolve, synchronous ? 0 : 300));
      harness.setItems(['apple', 'banana', 'cherry']);
      harness.popup.line.set('up');

      await waitFor(() => {
        expect(scrolled).toEqual([harness.item(1)]);
      });
      expect(highlighted(harness.item(1))).toBe(true);
      if (!virtual) {
        expect(document.activeElement).toBe(harness.item(1));
      }
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it.each([false, true])('port: a C# highlight request past the end moves nothing when an item comes there long after it (WebAssembly: %s)', async (synchronous) => {
    const harness = app({ synchronous });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    harness.update({ highlight: { index: 4, revision: 1 } });
    await new Promise((resolve) => setTimeout(resolve, 400));

    harness.setItems(['one', 'two', 'three', 'four', 'five']);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(highlighted(harness.item(4))).toBe(true);
    // The new items replace the focused one.
    expect(document.activeElement).toBe(document.body);
  });

  // MenuRoot.tsx:574-592 (MNU-EVT-11, EVT-13): an index can come to point at a different element while its value stays the
  // same, so the highlight is reported again when the registry settles, with no event (Base UI's `none`).
  it('port: a list change that points the highlighted index at another item reports the highlight again with no event', async () => {
    const harness = app({ items: ['One', 'Two'] });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    keyDown(menu(harness), 'ArrowDown');
    expect(document.activeElement).toBe(harness.item(1));
    const before = harness.highlights.length;

    harness.setItems(['Archive', 'One', 'Two']);
    await nextTask();

    expect(harness.highlights.length).toBeGreaterThan(before);
    expect(harness.highlights.at(-1)).toMatchObject({ event: null });
  });

  it('port: a C# highlight request out of bounds moves neither the focus nor the cursor, while one in bounds does', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    harness.update({ highlight: { index: 1, revision: 1 } });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(1));
    });

    harness.update({ highlight: { index: 7, revision: 2 } });
    await nextTask();
    expect(document.activeElement).toBe(harness.item(1));

    // The cursor stayed on 1: ArrowDown steps to 2, not from 7.
    keyDown(menu(harness), 'ArrowDown');
    expect(document.activeElement).toBe(harness.item(2));
  });

  // CMP-KEY-25: Chrome's IME composition repeats ArrowDown with the legacy key code 229.
  it('port: the floating handling ignores a keydown whose legacy key code is 229, and handles the same key without it', async () => {
    const harness = app();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });

    const composing = keyDown(harness.item(0), 'ArrowDown', { which: 229, keyCode: 229 } as KeyboardEventInit);
    expect(composing.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(harness.item(0));

    const plain = keyDown(harness.item(0), 'ArrowDown');
    expect(plain.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(harness.item(1));
  });

  // CMP-STA-39 through CMP-ALG-28 (`isVirtualClick`, imported from `interactions`): a click with `detail: 0` (a screen
  // reader's or the keyboard's) opens with the first item highlighted under `focusItemOnOpen: 'auto'`.
  it('port: a virtual click on the trigger opens with the first item highlighted, and a pointer click opens with none', async () => {
    const virtual = app();
    fireClick(virtual.reference);
    await waitFor(() => {
      expect(document.activeElement).toBe(virtual.item(0));
    });
    expect(highlighted(virtual.item(0))).toBe(true);
    virtual.dispose();
    harnesses.splice(harnesses.indexOf(virtual), 1);

    const pointer = app();
    // A pointer's click: `detail: 1`, which is not virtual.
    pointer.reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
    await opened(pointer);
    await nextTask();
    expect([0, 1, 2].some((index) => highlighted(pointer.item(index)))).toBe(false);
    expect(pointer.highlights).toEqual([]);
  });

  // The scenario suite, 2026-12-15: the trigger's `interactions` handle replays a press made before it listened (early-press.ts).
  it.each([
    ['the keyboard', 0, 0],
    ['a pointer', 1, null],
  ])('port: a press %s made before the trigger attached opens with the highlight that press gives', async (_, detail, index) => {
    recordEarlyPresses();
    const harness = app({
      beforeAttach(reference) {
        reference.setAttribute('data-base-ui-click-trigger', '');
        reference.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail }));
      },
    });
    await opened(harness);
    await nextTask();

    expect([0, 1, 2].filter((item) => highlighted(harness.item(item)))).toEqual(index === null ? [] : [index]);
  });

  // The focus manager's `data-tabindex` stash (CMP-DOM-01's M4 note, FLT-DOM-18): while an item carries it, the
  // highlight's tabindex goes into the stash, which the focus manager restores.
  it('port: the highlight\'s tabindex goes into an item\'s data-tabindex stash while it carries one, and into tabindex once it is gone', async () => {
    const harness = app({ itemAttributes: () => ({ 'data-tabindex': '-1' }) });
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(0));
    });
    expect(harness.item(0).getAttribute('data-tabindex')).toBe('0');
    expect(harness.item(0).getAttribute('tabindex')).toBe('-1');

    harness.item(1).removeAttribute('data-tabindex');
    keyDown(harness.item(0), 'ArrowDown');
    expect(harness.item(1).getAttribute('tabindex')).toBe('0');
    expect(harness.item(1).hasAttribute('data-tabindex')).toBe(false);
    expect(harness.item(0).getAttribute('data-tabindex')).toBe('-1');
  });

  // CMP-EDGE-17: the popup grid's origin is the first enabled item when the cursor lies past the last enabled one.
  it('port: the grid navigator moves from the first enabled item when the cursor lies past the last enabled one', async () => {
    const harness = app({
      items: ['0', '1', '2', '3', '4', '5'],
      itemTag: 'button',
      flat: true,
      itemAttributes: (index) => ({ type: 'button', role: 'option', ...(index === 5 ? { 'aria-disabled': 'true' } : {}) }),
      list: { orientation: 'horizontal', grid: true, cols: 3 },
    });
    click(harness.reference);
    await opened(harness);
    harness.update({ highlight: { index: 5, revision: 1 } });
    await waitFor(() => {
      expect(document.activeElement).toBe(harness.item(5));
    });

    keyDown(menu(harness), 'ArrowDown');
    expect(document.activeElement).toBe(harness.item(3));
  });

  // CMP-EDGE-03..05: Base UI's development warnings, with the `Iodine: ` prefix, where the options are set.
  it('port: warns where the options are set when allowEscape lacks loopFocus or virtual, and for a vertical grid', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    app({ list: { allowEscape: true } });
    expect(warn).toHaveBeenCalledWith('Iodine: `useListNavigation` looping must be enabled to allow escaping.');
    expect(warn).toHaveBeenCalledWith('Iodine: `useListNavigation` must be virtual to allow escaping.');

    warn.mockClear();
    app({ list: { grid: true } });
    expect(warn).toHaveBeenCalledWith('Iodine: In grid list navigation mode, the `orientation` should', 'be either "horizontal" or "both".');

    warn.mockClear();
    const quiet = app({ list: { allowEscape: true, loopFocus: true, virtual: true, grid: true, orientation: 'horizontal' } });
    expect(warn).not.toHaveBeenCalled();

    // An update that sets the options warns as a render with them would.
    quiet.update({ loopFocus: false });
    expect(warn).toHaveBeenCalledWith('Iodine: `useListNavigation` looping must be enabled to allow escaping.');
    warn.mockClear();
    quiet.update({ loopFocus: false, orientation: 'vertical' });
    expect(warn).toHaveBeenCalledWith('Iodine: In grid list navigation mode, the `orientation` should', 'be either "horizontal" or "both".');
  });
});

// CMP-EDGE-12's list-navigation and grid clauses: the list inside an open shadow root. The handles resolve the items by
// id from the floating element's root node, the shadow root; `activeElement` and `contains` read the composed tree (the
// document's active element is the shadow host), so the "focus inside the popup" check holds there; and the grid's
// `[role="row"]` lookup runs on rows inside the shadow tree.
describe('list navigation inside a shadow root (port)', () => {
  function shadowContainer(): { shadow: ShadowRoot; container: HTMLElement } {
    const host = document.body.appendChild(document.createElement('div'));
    const shadow = host.attachShadow({ mode: 'open' });
    const container = shadow.appendChild(document.createElement('div'));
    return { shadow, container };
  }

  it('port: inside a shadow root the list resolves its items by id, opens on ArrowDown and moves the focus and the highlight', async () => {
    const { shadow, container } = shadowContainer();
    const harness = app({ container });
    expect(harness.reference.getRootNode()).toBe(shadow);

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(shadow.activeElement).toBe(harness.item(0));
    });
    expect(highlighted(harness.item(0))).toBe(true);
    expect(harness.item(0).getAttribute('tabindex')).toBe('0');

    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(shadow.activeElement).toBe(harness.item(1));
    });
    expect(highlighted(harness.item(1))).toBe(true);
    expect(highlighted(harness.item(0))).toBe(false);
    expect(harness.highlights.map((report) => [report.index, report.itemId])).toEqual([
      [0, harness.item(0).id],
      [1, harness.item(1).id],
    ]);
  });

  it('port: inside a shadow root the main key with the focus on the popup itself starts at the boundary item', async () => {
    const { shadow, container } = shadowContainer();
    const harness = app({ container });

    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(shadow.activeElement).toBe(harness.item(0));
    });
    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(shadow.activeElement).toBe(harness.item(1));
    });

    // The focus rests on the popup, not on an item: the composed check sees it inside the popup, so ArrowDown starts at
    // the first item rather than moving on from the highlighted second one.
    menu(harness).focus();
    expect(document.activeElement).toBe(shadow.host);
    expect(shadow.activeElement).toBe(menu(harness));
    keyDown(menu(harness), 'ArrowDown');
    await waitFor(() => {
      expect(shadow.activeElement).toBe(harness.item(0));
    });
    expect(highlighted(harness.item(0))).toBe(true);
    expect(harness.activeIndex).toBe(0);
  });

  it('port: inside a shadow root the grid moves vertically along its [role="row"] rows', async () => {
    const { shadow, container } = shadowContainer();
    // Nine gridcells in rows of three, while the list's `cols` says five: vertical moves follow the DOM rows.
    const harness = app({
      container,
      items: Array.from({ length: 9 }, (_, index) => `Cell ${index}`),
      itemTag: 'button',
      rowSize: 3,
      floatingRole: 'grid',
      itemAttributes: () => ({ type: 'button', role: 'gridcell' }),
      list: { grid: true, cols: 5, orientation: 'horizontal', loopFocus: false, openOnArrowKeyDown: false },
    });

    fireClick(harness.reference);
    await waitFor(() => {
      expect(shadow.activeElement).toBe(option(harness, 0));
    });

    pressOnMenu(harness, 'ArrowDown');
    expect(shadow.activeElement).toBe(option(harness, 3));
    expect(highlighted(option(harness, 3))).toBe(true);
    pressOnMenu(harness, 'ArrowDown');
    expect(shadow.activeElement).toBe(option(harness, 6));
    pressOnMenu(harness, 'ArrowRight');
    expect(shadow.activeElement).toBe(option(harness, 7));
    pressOnMenu(harness, 'ArrowUp');
    expect(shadow.activeElement).toBe(option(harness, 4));
    expect(harness.activeIndex).toBe(4);
  });

  it('port: the grid finds an item\'s [role="row"] through its assigned slot, inside the row host\'s shadow root', async () => {
    // Each row host keeps its three gridcells as children; its shadow root holds the `role="row"` element around a slot,
    // so a cell's row is an ancestor only in the composed tree.
    const harness = app({
      items: Array.from({ length: 9 }, (_, index) => `Cell ${index}`),
      itemTag: 'button',
      rowSize: 3,
      slottedRows: true,
      floatingRole: 'grid',
      itemAttributes: () => ({ type: 'button', role: 'gridcell' }),
      list: { grid: true, cols: 5, orientation: 'horizontal', loopFocus: false, openOnArrowKeyDown: false },
    });

    fireClick(harness.reference);
    await waitFor(() => {
      expect(document.activeElement).toBe(option(harness, 0));
    });
    expect(option(harness, 0).closest('[role="row"]')).toBeNull();
    expect(option(harness, 0).assignedSlot?.parentElement?.getAttribute('role')).toBe('row');

    pressOnMenu(harness, 'ArrowDown');
    expect(document.activeElement).toBe(option(harness, 3));
    pressOnMenu(harness, 'ArrowDown');
    expect(document.activeElement).toBe(option(harness, 6));
    pressOnMenu(harness, 'ArrowUp');
    expect(document.activeElement).toBe(option(harness, 3));
    expect(highlighted(option(harness, 3))).toBe(true);
    expect(harness.activeIndex).toBe(3);
  });
});

// skipListNavigation (M5 track 12, issue 197; granted by the orchestrator 2026-11-11): a module whose element is a list's
// reference and owns some keys itself (the menu-filter Input's `edit` keys, MNU-KEY-22) marks a keydown so the list's
// handles leave it alone: no navigation, no typeahead, no preventDefault.
describe('skipListNavigation (port)', () => {
  function descendantOf(element: Element | null): string | null {
    return element?.getAttribute('aria-activedescendant') ?? null;
  }

  it('port: a keydown marked by skipListNavigation is neither navigated nor prevented', async () => {
    const harness = app({ reference: 'input', list: { virtual: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });
    const mark = (event: Event): void => skipListNavigation(event as KeyboardEvent);
    harness.reference.addEventListener('keydown', mark, { capture: true });

    const marked = keyDown(harness.reference, 'ArrowDown');

    expect(marked.defaultPrevented).toBe(false);
    expect(descendantOf(harness.reference)).toBe(harness.item(0).id);

    harness.reference.removeEventListener('keydown', mark, { capture: true });
    const unmarked = keyDown(harness.reference, 'ArrowDown');
    expect(unmarked.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(1).id);
    });
  });

  it('port: a marked keydown on the closed reference does not open the list', () => {
    const harness = app({ reference: 'input', list: { virtual: true } });
    harness.reference.focus();
    harness.reference.addEventListener('keydown', (event) => skipListNavigation(event as KeyboardEvent), { capture: true });

    const event = keyDown(harness.reference, 'ArrowDown');

    expect(event.defaultPrevented).toBe(false);
    expect(harness.floating).toBe(null);
  });
});

// highlightListEdge (M5 track 12, issue 197; granted by the orchestrator 2026-11-12): the menu-filter Input's `enter-list`
// (useMenuFilterKeyDown.ts:155-167, MNU-KEY-24) highlights the list's first item on ArrowDown and its last on ArrowUp,
// with no disabled index, from a keydown the list's own handles skip.
describe('highlightListEdge (port)', () => {
  function descendantOf(element: Element | null): string | null {
    return element?.getAttribute('aria-activedescendant') ?? null;
  }

  it('port: highlightListEdge highlights the first or the last item of an open list from its reference', async () => {
    const harness = app({ reference: 'input', list: { virtual: true }, session: { open: true } });
    harness.reference.focus();

    expect(highlightListEdge(harness.reference, 'last', new KeyboardEvent('keydown', { key: 'ArrowUp' }))).toBe(true);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });

    expect(highlightListEdge(harness.reference, 'first', new KeyboardEvent('keydown', { key: 'ArrowDown' }))).toBe(true);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });
  });

  // FilterDropdownRoot.tsx:109-125 (MNU-STA-20): the filter's item-set change clears the highlight it no longer holds.
  it('port: highlightListEdge with no edge clears the highlight', async () => {
    const harness = app({ reference: 'input', list: { virtual: true }, session: { open: true } });
    harness.reference.focus();
    highlightListEdge(harness.reference, 'first', new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });

    expect(highlightListEdge(harness.reference, null, undefined)).toBe(true);

    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(null);
    });
  });

  // The Select audit's F1 (2026-12-01; ADR 04 Amendments 2026-12-01): the `select` module's scroll arrows clear the highlight
  // as Base UI's `store.set('activeIndex', null)` does (SelectScrollArrow.tsx:91, 99). The effect that follows keeps the
  // navigation cursor while an item is selected (useListNavigation.ts:427-438), so the next key moves on from the cleared
  // item, where highlightListEdge's clear (the filter's, which navigates to -1) starts over from the first.
  it('port: clearListHighlight clears and reports the highlight, keeping the cursor while an item is selected', async () => {
    const harness = app({ reference: 'input', list: { virtual: true, selectedIndex: 0 }, session: { open: true } });
    harness.reference.focus();
    highlightListItem(harness.reference, harness.item(1), new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(1).id);
    });

    expect(clearListHighlight(menu(harness), new MouseEvent('mousemove'))).toBe(true);

    expect(highlighted(harness.item(1))).toBe(false);
    await waitFor(() => {
      expect(harness.highlights.at(-1)?.index ?? null).toBe(null);
    });
    expect(clearListHighlight(menu(harness), undefined)).toBe(false);
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
  });

  // MNU-STA-20 (FilterDropdownRoot.tsx:109-125; the orchestrator's 2026-11-12 grant): a list with itemsChangeHighlight
  // does not let another item take the highlighted index when its items change; 'clear' clears, before any report.
  it('port: itemsChangeHighlight clears a highlight another item would take, without reporting that item', async () => {
    const harness = app({ reference: 'input', list: { virtual: true, itemsChangeHighlight: 'clear' }, session: { open: true } });
    harness.reference.focus();
    highlightListEdge(harness.reference, 'first', new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(1).id);
    });
    const before = harness.highlights.length;

    harness.setItems(['zero', 'one', 'two', 'three']);

    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(null);
    });
    expect(harness.highlights.slice(before).map((report) => report.index ?? null)).toEqual([null]);
  });

  // Issue 261 (DP5, settled by the orchestrator 2026-11-18): on Server C#'s registration of the rendered items lands a
  // round trip after the batch that rendered them. A highlight committed while the registry still holds removed elements
  // follows its element to the element's new index on the publication that catches up, the index Base UI's key would have
  // computed against its committed list (useListNavigation); a publication with no stale mark stays positional, as
  // AriaCombobox.tsx:1198-1222 keeps activeIndex when the items change under it.
  it('port: a highlight committed against a stale registry follows its element, and an item change under a current highlight stays positional', async () => {
    const harness = app({ reference: 'input', list: { virtual: true }, session: { open: true } });
    harness.reference.focus();
    const floating = menu(harness);

    // Positional: an item inserted before the highlighted one takes its index.
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, 'ArrowDown');
    const two = harness.item(1);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(two.id);
    });
    const inserted = harness.item(0).cloneNode(true) as HTMLElement;
    inserted.id = 'inserted';
    inserted.setAttribute('data-testid', 'item-inserted');
    floating.prepend(inserted);
    harness.update({});
    await waitFor(() => {
      expect(highlighted(harness.item(0))).toBe(true);
    });
    expect(highlighted(two)).toBe(false);

    // Stale: a batch removed the first two items before the registry learned it; the arrow highlights the survivor at its
    // old index, and the publication that catches up moves the index to the survivor's new one instead of writing the old
    // index onto no item.
    const stale = app({ reference: 'input', list: { virtual: true }, session: { open: true } });
    stale.reference.focus();
    const [one, twoStale, three] = [stale.item(0), stale.item(1), stale.item(2)];
    one.remove();
    twoStale.remove();
    keyDown(stale.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(stale.reference)).toBe(three.id);
    });

    stale.update({});
    await nextTask();

    expect(highlighted(three)).toBe(true);
    expect(descendantOf(stale.reference)).toBe(three.id);
  });

  // ADR 04 Amendments 2026-12-25, "a key over items C# has still to register": the batch shows new items a round trip before C#'s registration
  // of them. The items the list knew counted alone, so the arrow went to the first of those.
  describe('a key over items C# has still to register', () => {
    function rendersFirst(props: Parameters<typeof app>[0] = {}): { harness: ListHarness; added: HTMLElement } {
      const harness = app({ reference: 'input', items: ['two', 'three'], itemAttributes: () => ({ role: 'option' }), list: { virtual: true }, session: { open: true }, ...props });
      harness.reference.focus();
      const added = harness.item(0).cloneNode(true) as HTMLElement;
      added.id = 'added';
      added.setAttribute('data-testid', 'item-added');
      menu(harness).prepend(added);
      return { harness, added };
    }

    it('port: on Server an arrow waits for the registration, and counts from the new items', async () => {
      const { harness, added } = rendersFirst();
      const event = keyDown(harness.reference, 'ArrowDown');
      expect([event.defaultPrevented, descendantOf(harness.reference)]).toEqual([true, null]);

      harness.update({});
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(added.id);
      });
    });

    it('port: on WebAssembly an arrow acts at once', async () => {
      const { harness } = rendersFirst({ synchronous: true });
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
      });
    });

    // The batch that opens a submenu renders it inside its trigger's item, from where the portal script moves it.
    it('port: on Server the items of a submenu still inside the menu hold no key of the menu', () => {
      const harness = app({ reference: 'input', items: ['one', 'two'], itemAttributes: () => ({ role: 'menuitem' }), list: { virtual: true }, session: { open: true } });
      harness.reference.focus();
      const portal = document.createElement('div');
      portal.setAttribute('data-base-ui-portal', '');
      portal.innerHTML = '<div role="menu"><div role="menuitem" id="nested">nested</div></div>';
      menu(harness).append(portal);

      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(0))).toBe(true);
    });

    it('port: on Server an arrow over a virtualized window acts at once', async () => {
      const { harness } = rendersFirst({ itemRegistration: (index) => ({ index }) });
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
      });
    });

    // An option the application writes itself, which no part registers, ends the wait once C# has answered as often as a registration takes.
    it('port: on Server an option that is no part of the list holds one arrow for four answers, and none after it', async () => {
      const { harness } = rendersFirst();
      keyDown(harness.reference, 'ArrowDown');
      expect(descendantOf(harness.reference)).toBeNull();
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
      });

      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(1))).toBe(true);
    });

    // A row of the application's own, "Create new" for example, that comes anew with each text. C# registers its items by their ids.
    it.each([
      ['with no id', (row: HTMLElement) => row.removeAttribute('id'), 0],
      ['with the id it had before', (row: HTMLElement) => row.setAttribute('id', 'create-new'), 1],
    ] as const)('port: on Server a row of the application rendered anew, %s, holds no arrow again', async (_, mark, waits) => {
      const { harness, added } = rendersFirst();
      mark(added);
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(0))).toBe(waits === 0);
      await waitFor(() => {
        expect(highlighted(harness.item(0))).toBe(true);
      });

      added.replaceWith(added.cloneNode(true));
      keyDown(harness.reference, 'ArrowDown');
      expect(highlighted(harness.item(1))).toBe(true);
    });

    it('port: on Server an item C# registered after the wait for it had ended is waited for again', async () => {
      const { harness, added } = rendersFirst();
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
      });
      harness.update({});
      added.remove();
      harness.update({});
      menu(harness).append(added);
      const before = descendantOf(harness.reference);
      keyDown(harness.reference, 'ArrowDown');
      expect(descendantOf(harness.reference)).toBe(before);
    });
  });

  // ADR 04 Amendments 2026-12-25, "an Enter on a menu's item before the item's script": an item with a `button` handle of its own takes its Enter
  // from that handle, which was still to come, and the menu stayed open with nothing run.
  describe.each([['WebAssembly', true], ['Server', false]] as const)('an item whose own button handle is still to come, on %s', (_, synchronous) => {
    const buttonOptions = JSON.stringify({ native: false, disabled: false, focusableWhenDisabled: true, composite: true });
    const opened = async (own: boolean) => {
      const harness = app({ synchronous, list: { focusItemOnOpen: true }, itemAttributes: () => ({ role: 'menuitem' }), itemRegistration: () => (own ? { ownButton: true } : { delegateButton: true }) });
      keyDown(harness.reference, 'ArrowDown');
      await waitFor(() => {
        expect(document.activeElement).toBe(harness.item(0));
      });
      menu(harness).setAttribute('data-open', '');
      const clicks: string[] = [];
      menu(harness).addEventListener('click', (event) => clicks.push((event.target as HTMLElement).textContent!));
      return { harness, clicks };
    };

    it.each(['Enter', ' '])('port: "%s" waits for it, and the keys behind it with it', async (key) => {
      const { harness, clicks } = await opened(true);
      expect([keyDown(harness.item(0), key), keyDown(harness.item(0), 'ArrowDown')].map((event) => event.defaultPrevented)).toEqual([true, true]);
      await nextTask();
      expect([clicks, document.activeElement]).toEqual([[], harness.item(0)]);

      const button = attachButton(harness.item(0), buttonOptions, createFakeTwin({ synchronous }).twin);
      await waitFor(() => {
        expect([clicks, document.activeElement]).toEqual([['one'], harness.item(1)]);
      });
      button.dispose();
    });

    it('port: an Enter on an item the list acts for does not wait', async () => {
      const { harness, clicks } = await opened(false);
      keyDown(harness.item(0), 'Enter');
      expect(clicks).toEqual(['one']);
    });
  });

  // ADR 04 Amendments 2026-12-25, "a list's keys before its script": the trigger opened its popup and nothing heard the arrows, so an Enter chose
  // the first item, or submitted the form.
  describe.each([['WebAssembly', true], ['Server', false]] as const)('a list whose script comes after its trigger, on %s', (_, synchronous) => {
    it('port: the arrows wait for the script, and act in order', async () => {
      const harness = app({ synchronous, lateScript: true });
      harness.reference.focus();
      const keys = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'ArrowDown')];
      expect([keys.map((event) => event.defaultPrevented), harness.popup.open]).toEqual([[true, true], false]);

      harness.loadScript();
      await waitFor(() => {
        expect(highlighted(harness.item(1))).toBe(true);
      });
    });

    it('port: the keys behind the click that opens the list wait too', async () => {
      const harness = app({ synchronous, lateScript: true });
      harness.reference.focus();
      harness.reference.click();
      await waitFor(() => {
        expect(harness.popup.open).toBe(true);
      });
      menu(harness).setAttribute('data-open', '');
      noteInitialFocus(getSession(harness.popup.token)!, () => false, true);
      const keys = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'ArrowDown')];
      expect(keys.map((event) => event.defaultPrevented)).toEqual([true, true]);

      harness.loadScript();
      // The click was a key's, so the open highlights the first item.
      await waitFor(() => {
        expect(highlighted(harness.item(2))).toBe(true);
      });
    });

    it('port: a text typed into the input does not wait, and the arrow and the Enter behind it do', () => {
      const harness = app({ synchronous, lateScript: true, reference: 'input', list: { virtual: true } });
      harness.reference.focus();
      expect(['l', 'Backspace', 'Home', 'Escape', 'Tab', 'ArrowDown', 'Enter'].map((key) => keyDown(harness.reference, key).defaultPrevented)).toEqual([false, false, false, false, false, true, true]);
    });

    // ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the list's script was there first, and the keys ran on the
    // items from before the text.
    it.each([
      ['a text the page has not reported', 'l', ['ArrowDown', 'Enter'], [true, true]],
      ['a text the page has not reported', 'l', ['Escape', 'Tab'], [true, true]],
      ['nothing typed, the keys an empty field gives to its list or its chips', '', ['Backspace', 'a', 'ArrowDown'], [true, true, true]],
      ['nothing typed, an Escape', '', ['Escape'], [true]],
      ['a text, the keys that edit it and a Tab', 'l', ['Backspace', 'ArrowLeft', 'a', 'Tab'], [false, false, false, false]],
    ])('port: behind %s ("%s") %j wait for the input\'s own script', async (_title, text, keys, waits) => {
      recordEarlyInputs();
      const harness = app({ synchronous, lateField: true, reference: 'input', list: { virtual: true } });
      const input = harness.reference as HTMLInputElement;
      input.focus();
      if (text !== '') {
        input.value = text;
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      }
      const seen: string[] = [];
      expect(keys.map((key) => keyDown(input, key).defaultPrevented)).toEqual(waits);
      input.addEventListener('keydown', (event) => seen.push(event.key));

      setOwnKeyHold(input, () => false);
      input.addEventListener('input', () => takeEarlyInput(input));
      if (text !== '') {
        await nextTask();
        expect(seen).toEqual([]);
        takeEarlyInput(input);
      }
      if (waits[0] === true) {
        await waitFor(() => {
          expect(seen).toEqual(keys);
        });
      }
    });

    // The session of such a list is open for as long as the list shows, and no popup ever says so: the keys waited for one and were dropped.
    it.each([[true, false], [false, true], [true, true]])('port: the arrows in an input whose list shows without a popup run once its scripts have come (the list\'s late: %s, its own late: %s)', async (lateScript, lateField) => {
      const harness = app({ synchronous, lateScript, lateField, inline: true, reference: 'input', list: { virtual: true }, session: { open: true } });
      const input = harness.reference;
      input.focus();
      expect(['ArrowDown', 'ArrowDown'].map((key) => keyDown(input, key).defaultPrevented)).toEqual([true, true]);
      await nextTask();
      expect([0, 1, 2].filter((index) => highlighted(harness.item(index)))).toEqual([]);

      harness.loadScript();
      setOwnKeyHold(input, () => false);
      await waitFor(() => {
        expect([0, 1, 2].filter((index) => highlighted(harness.item(index)))).toEqual([1]);
      });
    });

    it('port: an arrow on a closed ComboboxTrigger waits for the trigger\'s own script', async () => {
      const harness = app({ synchronous, lateField: true });
      harness.reference.focus();
      expect([keyDown(harness.reference, 'ArrowDown').defaultPrevented, harness.popup.open]).toEqual([true, false]);

      const seen: string[] = [];
      harness.reference.addEventListener('keydown', (event) => seen.push(event.key));
      await nextTask();
      expect(seen).toEqual([]);
      setOwnKeyHold(harness.reference, () => false);
      await waitFor(() => {
        expect(seen).toEqual(['ArrowDown']);
      });
    });

    it('port: the keys behind a press on a ComboboxTrigger wait for the focus in the input, not for the script', async () => {
      const harness = app({ synchronous, lateField: true });
      harness.reference.focus();
      harness.reference.click();
      await waitFor(() => {
        expect(harness.popup.open).toBe(true);
      });
      const popup = menu(harness);
      popup.setAttribute('data-open', '');
      noteInitialFocus(getSession(harness.popup.token)!, () => true, true);
      const input = document.createElement('input');
      popup.append(input);
      const seen: string[] = [];
      input.addEventListener('keydown', (event) => seen.push(event.key));
      expect(['l', 'i'].map((key) => keyDown(harness.reference, key).defaultPrevented)).toEqual([true, true]);

      input.focus();
      await waitFor(() => {
        expect([seen, input.value]).toEqual([['l', 'i'], 'li']);
      });
      expect(keyDown(input, 's').defaultPrevented).toBe(false);
    });

    // ADR 04 Amendments 2026-12-25, "a text behind a key that waits for the list": the hold dropped every key behind the arrow with it.
    describe('port: a text behind an arrow', () => {
      const oslo = async (behind: (harness: ListHarness) => void | Promise<void>): Promise<ListHarness> => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          const harness = app({ synchronous, lateScript: true, reference: 'input', list: { virtual: true } });
          harness.reference.focus();
          ['ArrowDown', 'x', 'Backspace', 'o', 's', 'l', 'o', 'Enter'].forEach((key) => keyDown(harness.reference, key));
          expect(valueOf(harness)).toBe('');
          await behind(harness);
          await vi.advanceTimersByTimeAsync(100);
          return harness;
        } finally {
          vi.useRealTimers();
        }
      };
      const valueOf = (harness: ListHarness): string => (harness.reference as HTMLInputElement).value;

      it('is written when the script has not come in time, and the next keys wait for nothing', async () => {
        const submitted = vi.fn();
        const harness = await oslo(async ({ reference }) => {
          const form = document.createElement('form');
          reference.before(form);
          form.append(reference);
          reference.focus();
          form.addEventListener('submit', submitted);
          await vi.advanceTimersByTimeAsync(12_000);
        });
        expect([valueOf(harness), submitted.mock.calls.length]).toEqual(['oslo', 0]);
        expect(['ArrowDown', 'a'].map((key) => keyDown(harness.reference, key).defaultPrevented)).toEqual([false, false]);
      });

      it('is written before a press elsewhere', async () => {
        expect(valueOf(await oslo(() => void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))))).toBe('oslo');
      });

      it('is written before a shortcut, which goes on', async () => {
        let copied: KeyboardEvent | null = null;
        const harness = await oslo(({ reference }) => {
          copied = keyDown(reference, 'c', { ctrlKey: true });
        });
        expect([valueOf(harness), copied!.defaultPrevented]).toEqual(['oslo', false]);
      });
    });
  });

  // The last review of the field-refresh-order branch, item 5 (the coordinator's decision: no known divergence): Base UI
  // calls onItemHighlighted on every keyboard move, in the keydown (AriaCombobox.tsx:1433-1449 onNavigate -> setIndices ->
  // emitHighlight). Moves committed while the registry was stale were reported once it caught up, but only the last; each
  // is now reported, in order, with its own key and act, each following its element to the element's new index, in one
  // message.
  it('port: every move committed against a stale registry is reported in order, with its key, once the registry catches up', async () => {
    const harness = app({ reference: 'input', items: ['one', 'two', 'three', 'four', 'five'], list: { virtual: true }, session: { open: true } });
    harness.reference.focus();
    const [one, two, three, four, five] = [harness.item(0), harness.item(1), harness.item(2), harness.item(3), harness.item(4)];
    one.remove();
    two.remove();
    const before = harness.reports.length;
    const keys = [keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'ArrowDown'), keyDown(harness.reference, 'ArrowDown')];
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(five.id);
    });
    expect(harness.highlights.length).toBe(harness.reports.slice(0, before).filter((report) => report.method === LIST_HIGHLIGHT_REPORT).length);

    harness.update({});
    await nextTask();

    const reported = harness.reports.slice(before).filter((report) => report.method === LIST_HIGHLIGHT_REPORT);
    expect(reported).toHaveLength(1);
    const moves = harness.highlights.slice(-3);
    expect(moves.map((move) => [move.index, move.itemId, move.event?.type, move.event?.key])).toEqual([
      [0, three.id, 'keydown', 'ArrowDown'],
      [1, four.id, 'keydown', 'ArrowDown'],
      [2, five.id, 'keydown', 'ArrowDown'],
    ]);
    expect(moves.map((move) => move.act)).toEqual([...moves.map((move) => move.act)].sort((first, second) => first - second));
    expect(new Set(moves.map((move) => move.act)).size).toBe(keys.length);
  });

  // A virtualized list (issue 261's case on Server): the window moved, so an item left the document before the registry
  // learned it, and the keys move into slots the list has not registered. Base UI reports each move at its index, the
  // value at that index whether or not its item is rendered (isListIndexDisabled reads an unrendered slot as enabled).
  function windowedList(props: { escape?: boolean } = {}): ListHarness {
    const harness = app({
      reference: 'input',
      items: ['0', '1', '2'],
      // C# registers a virtualized item at its index in the whole list, which a window move does not change.
      itemRegistration: (_index, _label, element) => ({ index: Number(element.textContent) }),
      session: { open: true },
      list: { virtual: true, itemCount: 6, loopFocus: props.escape === true, allowEscape: props.escape === true, highlight: { index: 2, revision: 1 } },
    });
    harness.reference.focus();
    return harness;
  }

  function movesSince(harness: ListHarness, before: number): Array<[number | null, string | null, string | undefined]> {
    return reportsSince(harness, before).map((report) => [report.index, report.itemId, report.event?.key ?? undefined]);
  }

  function reportsSince(harness: ListHarness, before: number): CompositeListHighlightReport[] {
    return harness.reports
      .slice(before)
      .filter((report) => report.method === LIST_HIGHLIGHT_REPORT)
      .flatMap((report) => (Array.isArray(report.payload) ? report.payload : [report.payload])) as unknown as CompositeListHighlightReport[];
  }

  it('port: moves into slots a virtualized list has not registered, committed against a stale registry, are each reported at their index', async () => {
    const harness = windowedList();
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, 'ArrowDown');
    await nextTask();
    expect(movesSince(harness, before)).toEqual([]);

    harness.update({});
    await nextTask();

    expect(movesSince(harness, before)).toEqual([
      [3, null, 'ArrowDown'],
      [4, null, 'ArrowDown'],
    ]);
  });

  // The release-readiness work, 2026-12-17: C# renders the filtered list, updates the handle for another reason, and sends
  // the items' new indices only then. The first update drops the removed item and leaves the others at their old indices.
  describe('an update that reaches the list between its items and their indices', () => {
    function filteredList(): { harness: ListHarness; two: HTMLElement; before: number } {
      const harness = app({
        reference: 'input',
        items: ['one', 'two', 'three'],
        itemRegistration: (index) => ({ index }),
        session: { open: true },
        list: { virtual: true, itemCount: 3 },
      });
      harness.reference.focus();
      const two = harness.item(1);
      harness.item(0).remove();
      return { harness, two, before: harness.reports.length };
    }

    it.each(['before', 'behind'])('port: a key pressed %s it keeps its item highlighted, and is reported once at the new index', async (order) => {
      const { harness, two, before } = filteredList();
      if (order === 'before') {
        keyDown(harness.reference, 'ArrowDown');
      }
      harness.updateBeforeItems({ itemCount: 2 });
      await nextTask();
      if (order === 'behind') {
        keyDown(harness.reference, 'ArrowDown');
      }
      await nextTask();
      expect(descendantOf(harness.reference)).toBe(two.id);

      harness.update({});
      await nextTask();

      expect(descendantOf(harness.reference)).toBe(two.id);
      expect(highlighted(two)).toBe(true);
      expect(movesSince(harness, before)).toEqual([[0, two.id, 'ArrowDown']]);
    });

    it('port: the removed item is gone once the new indices come, so the next key is reported at once', { tags: ['coverage'] }, async () => {
      const { harness, two } = filteredList();
      harness.updateBeforeItems({ itemCount: 2 });
      harness.update({});
      await nextTask();
      const before = harness.reports.length;
      keyDown(harness.reference, 'ArrowDown');
      await nextTask();
      keyDown(harness.reference, 'ArrowDown');
      await nextTask();
      expect(movesSince(harness, before)).toEqual([[0, two.id, 'ArrowDown'], [1, harness.item(2).id, 'ArrowDown']]);
    });

    it('port: a key pressed behind it is reported at once where the items have no index of their own', { tags: ['coverage'] }, async () => {
      const harness = app({ reference: 'input', items: ['one', 'two', 'three'], session: { open: true }, list: { virtual: true } });
      harness.reference.focus();
      const two = harness.item(1);
      harness.item(0).remove();
      const before = harness.reports.length;
      harness.updateBeforeItems({});
      await nextTask();
      keyDown(harness.reference, 'ArrowDown');
      await nextTask();
      expect(movesSince(harness, before)).toEqual([[0, two.id, 'ArrowDown']]);
    });

    it('port: a key pressed behind it is reported also when the items keep their indices', { tags: ['coverage'] }, async () => {
      const harness = windowedList();
      await waitFor(() => {
        expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
      });
      harness.item(0).remove();
      const before = harness.reports.length;
      harness.updateBeforeItems({});
      await nextTask();
      keyDown(harness.reference, 'ArrowDown');
      await nextTask();

      harness.update({});
      await nextTask();

      expect(movesSince(harness, before)).toEqual([[3, null, 'ArrowDown']]);
    });
  });

  it('port: a highlight cleared behind moves waiting for the registry is reported after them', async () => {
    // Combobox's loopFocus: past the last item the highlight escapes to the input (allowEscape), which clears it.
    const harness = windowedList({ escape: true });
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    for (let count = 0; count < 4; count += 1) {
      keyDown(harness.reference, 'ArrowDown');
    }
    await nextTask();

    harness.update({});
    await nextTask();

    expect(movesSince(harness, before)).toEqual([
      [3, null, 'ArrowDown'],
      [4, null, 'ArrowDown'],
      [5, null, 'ArrowDown'],
      [null, null, 'ArrowDown'],
    ]);
  });

  it('port: a move back to the item reported before the registry went stale is reported after the moves away from it', async () => {
    const harness = windowedList();
    const two = harness.item(2);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(two.id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, 'ArrowUp');
    await nextTask();

    harness.update({});
    await nextTask();

    expect(movesSince(harness, before)).toEqual([
      [3, null, 'ArrowDown'],
      [2, two.id, 'ArrowUp'],
    ]);
  });

  // The review of the move queue (2026-12-03), item 1: Base UI reported the keys while the list was open; the module can no
  // longer report them before the close, and reported after it, C# would raise OnItemHighlighted on a closed list.
  it('port: a close drops the moves waiting for the registry, and the close reports its clear at once', { tags: ['coverage'] }, async () => {
    const harness = windowedList();
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, 'ArrowDown');
    await nextTask();

    harness.setOpen(false);
    await nextTask();
    expect(movesSince(harness, before)).toEqual([[null, null, undefined]]);

    harness.update({});
    await nextTask();
    expect(movesSince(harness, before)).toEqual([[null, null, undefined]]);
  });

  // Item 1: decision 6's revision rule. A move made before the module had C#'s request answers the older request; C#
  // rejects it, as it rejects every report made before the module had its request, and the module's act rule then reports
  // the highlight it keeps under the request's revision.
  it('port: a move made before a C# highlight request reports the revision it was made under', async () => {
    const harness = windowedList();
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    await nextTask();

    harness.update({ highlight: { index: null, revision: 2, act: 0 } });
    await nextTask();

    expect(reportsSince(harness, before).map((report) => [report.index, report.event?.key ?? undefined, report.revision])).toEqual([
      [3, 'ArrowDown', 1],
      [3, undefined, 2],
    ]);
  });

  // Item 1: one move per item of the list at most; more in one stale window went round the whole list.
  it('port: the moves waiting for the registry are at most one per item of the list, the oldest dropped', async () => {
    const harness = windowedList();
    const two = harness.item(2);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(two.id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    for (let count = 0; count < 4; count += 1) {
      keyDown(harness.reference, 'ArrowDown');
      keyDown(harness.reference, 'ArrowUp');
    }
    await nextTask();

    harness.update({});
    await nextTask();

    expect(movesSince(harness, before)).toEqual([
      [3, null, 'ArrowDown'],
      [2, two.id, 'ArrowUp'],
      [3, null, 'ArrowDown'],
      [2, two.id, 'ArrowUp'],
      [3, null, 'ArrowDown'],
      [2, two.id, 'ArrowUp'],
    ]);
  });

  // Item 4: a slot the list has rendered by the time its registry catches up names its item, so C#'s mirror does not see
  // the highlight leave every item meanwhile.
  it('port: a move into a slot the list renders before its registry catches up is reported with the slot\'s item', async () => {
    const harness = windowedList();
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });
    harness.item(0).remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    keyDown(harness.reference, 'ArrowDown');
    await nextTask();

    harness.setItems(['1', '2', '3']);
    await nextTask();

    const three = harness.item(2);
    expect(three.textContent).toBe('3');
    expect(movesSince(harness, before)).toEqual([
      [3, three.id, 'ArrowDown'],
      [4, null, 'ArrowDown'],
    ]);
  });

  // Item 5: Base UI's key never reached an item that had left its committed list; its item change then reports the item at
  // the index with no event (AriaCombobox.tsx:1198-1227).
  it('port: a move to an item that leaves the list before its registry catches up is dropped, and the item now at its index is reported with no event', async () => {
    const harness = app({ reference: 'input', items: ['one', 'two', 'three', 'four'], list: { virtual: true }, session: { open: true } });
    harness.reference.focus();
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });
    const [two, three, four] = [harness.item(1), harness.item(2), harness.item(3)];
    four.remove();
    const before = harness.reports.length;
    keyDown(harness.reference, 'ArrowDown');
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(two.id);
    });
    two.remove();

    harness.update({});
    await nextTask();

    expect(movesSince(harness, before)).toEqual([[1, three.id, undefined]]);
  });

  // MenuFilterSubmenuRoot.tsx:47-49 (the orchestrator's 2026-11-12 grant): leaving a filterable submenu highlights its
  // trigger in the parent list.
  it('port: highlightListItem highlights the given item of the list from its reference', async () => {
    const harness = app({ reference: 'input', list: { virtual: true }, session: { open: true } });
    harness.reference.focus();

    expect(highlightListItem(harness.reference, harness.item(2), new KeyboardEvent('keydown', { key: 'ArrowLeft' }))).toBe(true);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });

    expect(highlightListItem(harness.reference, document.createElement('li'), undefined)).toBe(false);
  });

  // moveHighlightFrom.ts (MenuFilterSubmenuRoot.tsx:157-167): a main-axis key moves the parent's highlight on from the
  // submenu's trigger with the list's own navigation, its disabled skipping and its loop included.
  it('port: moveListHighlightFrom moves on from the given item with the list navigation, skipping disabled items and looping', async () => {
    const harness = app({
      reference: 'input',
      list: { virtual: true, loopFocus: true },
      session: { open: true },
      itemAttributes: (index) => (index === 1 ? { 'aria-disabled': 'true' } : {}),
    });
    harness.reference.focus();

    expect(moveListHighlightFrom(harness.reference, harness.item(0), new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))).toBe(true);
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(2).id);
    });

    moveListHighlightFrom(harness.reference, harness.item(2), new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
    await waitFor(() => {
      expect(descendantOf(harness.reference)).toBe(harness.item(0).id);
    });
  });

  it('port: highlightListEdge does nothing on an element without a list handle', () => {
    const element = document.createElement('input');

    expect(highlightListEdge(element, 'first', new KeyboardEvent('keydown', { key: 'ArrowDown' }))).toBe(false);
  });
});
