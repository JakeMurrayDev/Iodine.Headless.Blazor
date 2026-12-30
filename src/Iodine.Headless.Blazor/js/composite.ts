// The `composite` mechanism module (ADR 04 §1 composite row; contract docs/architecture/composite-and-list-navigation.md,
// CMP): the roving group. M2 ships what RadioGroup reaches (ADR 12 Amendments 2026-10-22 item 3): the index helpers
// (CMP-ALG-01..06, 15, 16, 19), the item registry with move detection (CMP-ALG-17, CMP-STA-01..18), the root's key
// resolution without the grid branch (CMP-ALG-14), the publication adjustments (CMP-ALG-18, CMP-STA-22..30), the
// pointer and focus handling of the items (CMP-PTR-01/02, CMP-KEY-17), and RadioGroup's options (the pending-navigation
// flag, the focus-driven selection and the leaving blur; ADR 04 Amendments 2026-10-20, RDG-STA-06, RAD-FOC-05,
// RDG-FOC-04/05). M3 track 1 (ADR 04 Amendments 2026-10-26, chosen by the user) adds the items' `disabled` and
// `focusableWhenDisabled` flags with the indices derived from them (CMP-STA-08, CMP-STA-29, CMP-KEY-08) and the items
// report, `onMapChange` as ids in index order (CMP-EVT-03), and a registration-only mode for a root-less list that keeps
// the registry and the report and nothing else (CMP-STR-03), and TabsList's highlight that follows the item marked active
// (CMP-STA-22, CMP-EDGE-09). Not built: grid, `onLoop`, the keyed registry (CMP §10 Q1), the keyboard relay
// (CMP-KEY-14), a consumer-owned highlight beyond the follow, list navigation and typeahead (M5), labels and `guess` (M5).
// Transcribed from Base UI v1.9.0: internals/composite/{composite,constants}.ts, root/useCompositeRoot.ts,
// root/CompositeRoot.tsx, item/useCompositeItem.ts, list/CompositeList.tsx, list/useCompositeListItem.ts;
// floating-ui-react/utils/composite.ts; radio-group/RadioGroup.tsx:205-245 and radio/root/RadioRoot.tsx:156-166.
// From `attach` the module is the only writer of every item's `tabindex` (ADR 04 Amendments 2026-10-22): C# renders
// "-1" (CMP-STA-15, the handover at attach) and the module writes "0" or "-1" in the task that moves the highlight
// (CMP-DOM-01), except on an item whose registration carries the consumer's `tabindex` (RAD-DOM-16) or none at all, a
// navigation menu link (NAV-DOM-21; M5 track 1).
// Decision points (ADR 04 §3, fallback run for both; names chosen by the user 2026-10-22, ADR 04 Amendments 2026-10-22):
// `navigate`, the consumer's onKeyDown veto against key handling (EVD-EVT-26, CMP-EVT-12, RDG-API-12), and `select`,
// the focus-driven selection (ADR 04 Amendments 2026-10-20).
import { dispatchClickWithModifiers, findHiddenInput, hasButtonHandle, isButtonElement, isElementDisabled, isValidLinkElement, markActivated, wasActivated } from './button';
import { decide } from './decide';
import { activeElement, closest, compositeKeyBoundaryOf, contains, getTarget, isElement, isElementVisible, isHiddenByStyles, isHTMLElement, isIdleRepeat, isKeyClaimed, isKeyless, noteHeldKey, noteHeldKeyRun, ownerDocument, ownerWindow, platform, wasHeldBy } from './dom';
import { eventInfo, type EventInfo } from './event-info';
import { readEarlyPress } from './early-press';
import { addPressOwner, dropHeldPress, isBehindBackdropOf, PRESSED_CONTROLS } from './held-press';
import { addPreviouslyFocusedElement, awaitsTriggerHandle, enqueueFocus, isFocusQueued, tabbable } from './focus-manager';
import {
  CLICK_TRIGGER_ATTRIBUTE,
  acquireSession,
  awaitsFocusManager,
  awaitsInitialFocus,
  awaitsJudgement,
  expectTypedOpen,
  getSession,
  isDialogSession,
  hasMovedOn,
  holdBehindClose,
  hoverBehindBarChoice,
  holdBehindEscape,
  awaitsFieldHandle,
  barMenuFocus,
  endCloseTask,
  endListOpen,
  holdKeysBehindChoice,
  holdKeysBehindReturn,
  holdTabBackBehindLeave,
  holdKeysFrom,
  isHeldKeyRun,
  isInPopupTree,
  isOpenTakenBack,
  isSessionCloseInFlight,
  isSessionEnding,
  isTypeableElement,
  popupsAround,
  isVirtualClick,
  isVirtualPointerEvent,
  LIST_KEPT_KEYS_KEY,
  LIST_MOVED_ON_KEY,
  LIST_OPEN_FOCUS_KEY,
  LIST_QUEUED_FOCUS_KEY,
  moveByTab,
  noteCloseRequest,
  noteListFloating,
  FOCUS_MANAGED_EVENT,
  onSessionChange,
  OPEN_DECLINED_EVENT,
  openingEventOf,
  openingTriggerOf,
  POPUP_INITIAL_FOCUS_KEY,
  releaseSession,
  requestListClose,
  requestListOpen,
  runAheadOfHeldKeys,
  runBeforeKeys,
  runKeysAtFocus,
  setEscapeKeyHolder,
  setTypeaheadWitness,
  subscribeCloseSettled,
  type CloseBehindKeptKeys,
  type InteractionSession,
  type ListMovedOn,
  type ListOpenFocus,
  type PopupInitialFocus,
  type SessionData,
  type SessionOpenChangeDetails,
  noteListTrigger,
} from './interactions';
import { createFrameSlot, type FrameSlot } from './transitions';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  resolveReference,
  type DotNetTwin,
  type TwinChannel,
  type Delivery,
  type TwinHandle,
  type TwinOptions,
  type TwinCaptures,
  type TwinReferences,
  keyedAttach,
} from './twin';

// ---------------------------------------------------------------------------------------------------------------
// Constants (CMP §6.11)
// ---------------------------------------------------------------------------------------------------------------

/** The attribute a component puts on the item that takes the initial tab stop, such as the checked radio. */
export const ACTIVE_COMPOSITE_ITEM = 'data-composite-item-active';

/** The name of the decision point asked before the module handles a navigation key. */
export const NAVIGATE_POINT = 'navigate';

/** The name of the decision point asked before the module selects a focused item by clicking its input. */
export const SELECT_POINT = 'select';

// ADR 04 Amendments 2026-11-03 (3), chosen by the user: the Shift+Tab close of a list (CMP-KEY-24, CMP-EVT-08).
/** The name of the decision point asked before the module returns the focus after a list's Shift+Tab close. */
export const LEAVE_POINT = 'leave';

const ARROW_UP = 'ArrowUp';
const ARROW_DOWN = 'ArrowDown';
const ARROW_LEFT = 'ArrowLeft';
const ARROW_RIGHT = 'ArrowRight';
const HOME = 'Home';
const END = 'End';

/** The keys the root handles: the four arrows, and Home and End when enabled. */
export const COMPOSITE_KEYS: ReadonlySet<string> = new Set([ARROW_UP, ARROW_DOWN, ARROW_LEFT, ARROW_RIGHT, HOME, END]);

/** The modifier keys that block navigation unless allowed. */
export const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta'] as const;

/** One of the modifier keys that block navigation unless allowed. */
export type ModifierKey = (typeof MODIFIER_KEYS)[number];

/** The arrow keys that move the highlight. */
export type Orientation = 'horizontal' | 'vertical' | 'both';

/** The reading direction, which swaps the horizontal arrow keys. */
export type TextDirection = 'ltr' | 'rtl';

/** The indices navigation skips: an array, or a predicate over the index. */
export type DisabledIndices = ReadonlyArray<number> | ((index: number) => boolean);

const NO_MODIFIERS = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

// ---------------------------------------------------------------------------------------------------------------
// Index helpers (CMP §5.1, ALG-01..06; floating-ui-react/utils/composite.ts)
// ---------------------------------------------------------------------------------------------------------------

// CMP-ALG-01
/**
 * Determines whether an index lies outside a list.
 * @param list The elements array.
 * @param index The index.
 * @returns `true` below zero or at the length and beyond.
 */
export function isIndexOutOfListBounds(list: ReadonlyArray<HTMLElement | null | undefined>, index: number): boolean {
  return index < 0 || index >= list.length;
}

// CMP-ALG-03: `isHiddenByStyles` and `isElementVisible` live in `dom` (design point 6 (a) of M5 track 1, settled by the
// orchestrator 2026-11-04: `focus-manager` imports them from there, so this module imports `focus-manager` without a
// cycle, ADR 04 §1); re-exported for this module's callers.
export { isElementVisible, isHiddenByStyles };

// CMP-ALG-02, CMP-ARIA-03
/**
 * Determines whether navigation skips the item at an index.
 * @param list The elements array.
 * @param index The index.
 * @param disabledIndices The indices to skip. When absent, the item's `disabled` attribute and `aria-disabled="true"`
 * disable it; when present, only the listed indices do. A hidden or natively disabled item is skipped either way.
 * @returns `true` when navigation skips the item.
 */
export function isListIndexDisabled(
  list: ReadonlyArray<HTMLElement | null | undefined>,
  index: number,
  disabledIndices?: DisabledIndices | null,
): boolean {
  const isExplicitlyDisabled =
    typeof disabledIndices === 'function' ? disabledIndices(index) : (disabledIndices?.includes(index) ?? false);

  if (isExplicitlyDisabled) {
    return true;
  }

  const element = list[index];
  if (!element) {
    return false;
  }

  if (!isElementVisible(element)) {
    return true;
  }

  // A natively disabled element can never receive focus, so it is always skipped, even when `disabledIndices` marks
  // it as enabled. Only `aria-disabled` items can be focusable while disabled.
  if (element.matches(':disabled')) {
    return true;
  }

  return !disabledIndices && (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true');
}

// CMP-ALG-04
/**
 * Steps through a list from an index until it reaches an item navigation does not skip.
 * @param list The elements array.
 * @param options `startingIndex` (-1 by default), `decrement` (`false`), `disabledIndices`, and `amount` (1), the
 * size of each step.
 * @returns The index reached, which is out of bounds when no such item exists in that direction.
 */
export function findNonDisabledListIndex(
  list: ReadonlyArray<HTMLElement | null | undefined>,
  {
    startingIndex = -1,
    decrement = false,
    disabledIndices,
    amount = 1,
  }: {
    startingIndex?: number | undefined;
    decrement?: boolean | undefined;
    disabledIndices?: DisabledIndices | null | undefined;
    amount?: number | undefined;
  } = {},
): number {
  let index = startingIndex;
  do {
    index += decrement ? -amount : amount;
  } while (index >= 0 && index <= list.length - 1 && isListIndexDisabled(list, index, disabledIndices));

  return index;
}

// CMP-ALG-05
/**
 * Finds the first item navigation does not skip.
 * @param list The elements array.
 * @param disabledIndices The indices to skip.
 * @returns The index, or the length when every item is skipped (0 for an empty list).
 */
export function getMinListIndex(list: ReadonlyArray<HTMLElement | null | undefined>, disabledIndices?: DisabledIndices | null): number {
  return findNonDisabledListIndex(list, { disabledIndices });
}

// CMP-ALG-05
/**
 * Finds the last item navigation does not skip.
 * @param list The elements array.
 * @param disabledIndices The indices to skip.
 * @returns The index, or -1 when every item is skipped or the list is empty.
 */
export function getMaxListIndex(list: ReadonlyArray<HTMLElement | null | undefined>, disabledIndices?: DisabledIndices | null): number {
  return findNonDisabledListIndex(list, {
    decrement: true,
    startingIndex: list.length,
    disabledIndices,
  });
}

/** The options of one step through a list. */
export interface ListStepOptions {
  /** Whether the step moves toward the start of the list. */
  decrement: boolean;
  /** Whether stepping past either end wraps to the other end. */
  loopFocus: boolean;
  /** Whether stepping past either end leaves the list instead of wrapping. */
  allowEscape: boolean;
  /** The indices to skip. */
  disabledIndices?: DisabledIndices | undefined;
  /** The first navigable index. */
  minIndex: number;
  /** The last navigable index. */
  maxIndex: number;
}

// CMP-ALG-06 (implemented early: its first consumer is list navigation, M5; the CMP-ALG-01/04/05 titles call it)
/**
 * Computes the index one arrow step moves the highlight to.
 * @param list The elements array.
 * @param currentIndex The index the step starts from; -1 or the length is outside the list.
 * @param options The step's options.
 * @returns The index, or -1 when the step leaves the list, and whether it wrapped from one end to the other.
 */
export function getNextListIndex(
  list: ReadonlyArray<HTMLElement | null | undefined>,
  currentIndex: number,
  options: ListStepOptions,
): { index: number; wrapped: boolean } {
  const { decrement, loopFocus, allowEscape, disabledIndices, minIndex, maxIndex } = options;
  const step = () => findNonDisabledListIndex(list, { startingIndex: currentIndex, decrement, disabledIndices });

  let index: number;
  let wrapped = false;

  if (!loopFocus) {
    index = decrement ? Math.max(minIndex, step()) : Math.min(maxIndex, step());
  } else if (decrement ? currentIndex <= minIndex : currentIndex >= maxIndex) {
    // Escaping is only possible from inside the list: from outside it, a step enters at the far end.
    const outside = decrement ? -1 : list.length;
    if (allowEscape && currentIndex !== outside) {
      index = -1;
    } else {
      index = decrement ? maxIndex : minIndex;
      wrapped = true;
    }
  } else {
    index = step();
  }

  return { index: isIndexOutOfListBounds(list, index) ? -1 : index, wrapped };
}

// CMP-ALG-07 (M5 track 1, the popup grid; floating-ui-react/utils/composite.ts:11-13)
/**
 * Determines whether an index lies in another grid row than a row number.
 * @param index The index.
 * @param cols The number of columns.
 * @param prevRow The row number.
 * @returns `true` when `floor(index / cols)` differs from `prevRow`.
 */
export function isDifferentGridRow(index: number, cols: number, prevRow: number): boolean {
  return Math.floor(index / cols) !== prevRow;
}

/** The options of one grid step (`getGridNavigatedIndex`). */
export interface GridNavigationOptions {
  /** The keydown. */
  event: KeyboardEvent;
  /** The arrow keys the grid moves on horizontally: only `both` moves within a row. */
  orientation: Orientation;
  /** Whether a step past either end wraps. */
  loopFocus: boolean;
  /** Called when a step wraps, with the destination it may replace; absent for the popup grid. */
  onLoop?: ((event: KeyboardEvent, prevIndex: number, nextIndex: number) => number) | undefined;
  /** Whether the reading direction is right to left. */
  rtl: boolean;
  /** The number of columns. */
  cols: number;
  /** The indices to skip. */
  disabledIndices: DisabledIndices | undefined;
  /** The first navigable index. */
  minIndex: number;
  /** The last navigable index. */
  maxIndex: number;
  /** The index the step starts from; -1 for none. */
  prevIndex: number;
  /** Whether a key the grid handles is prevented and stopped. */
  stopEvent?: boolean | undefined;
}

// CMP-ALG-08 (M5 track 1, the popup grid; floating-ui-react/utils/composite.ts:111-432): vertical moves follow
// `[role="row"]` rows when the DOM has rows of another width than `cols`, and inferred rows of that width across a
// virtualized list's gaps; horizontal moves stay within the row for `both`.
/**
 * Computes the index an arrow key moves a grid's highlight to.
 * @param list The elements array; a virtualized list leaves the unrendered indices empty.
 * @param options The step's options.
 * @returns The index, `prevIndex` when the key does not move it.
 */
export function getGridNavigatedIndex(list: ReadonlyArray<HTMLElement | null | undefined>, options: GridNavigationOptions): number {
  const { event, orientation, loopFocus, onLoop, rtl, cols, disabledIndices, minIndex, maxIndex, prevIndex, stopEvent: stop = false } = options;
  let nextIndex = prevIndex;

  let verticalDirection: 'up' | 'down' | undefined;
  if (event.key === ARROW_UP) {
    verticalDirection = 'up';
  } else if (event.key === ARROW_DOWN) {
    verticalDirection = 'down';
  }

  if (verticalDirection) {
    // Detect row structure only when handling vertical navigation. This keeps the non-vertical key paths free from row
    // inference work.
    const rows: number[][] = [];
    const rowIndexMap: number[] = [];
    let hasRoleRow = false;
    let visibleItemCount = 0;
    {
      let currentRowEl: Element | null = null;
      let currentRowIndex = -1;

      list.forEach((el, idx) => {
        if (el == null) {
          return;
        }

        visibleItemCount += 1;

        const rowEl = closest(el, '[role="row"]');
        if (rowEl) {
          hasRoleRow = true;
        }

        if (rowEl !== currentRowEl || currentRowIndex === -1) {
          currentRowEl = rowEl;
          currentRowIndex += 1;
          rows[currentRowIndex] = [];
        }
        rows[currentRowIndex]!.push(idx);
        rowIndexMap[idx] = currentRowIndex;
      });
    }

    let hasDomRows = false;
    let inferredDomCols = 0;

    if (hasRoleRow) {
      for (const row of rows) {
        const rowLength = row.length;

        if (rowLength > inferredDomCols) {
          inferredDomCols = rowLength;
        }

        if (rowLength !== cols) {
          hasDomRows = true;
        }
      }
    }

    const hasVirtualizedGaps = hasDomRows && visibleItemCount < list.length;
    const verticalCols = inferredDomCols || cols;

    const navigateVertically = (direction: 'up' | 'down'): number | undefined => {
      if (!hasDomRows || prevIndex === -1) {
        return undefined;
      }

      const currentRow = rowIndexMap[prevIndex];
      if (currentRow == null) {
        return undefined;
      }

      const colInRow = rows[currentRow]!.indexOf(prevIndex);
      const step = direction === 'up' ? -1 : 1;

      for (let nextRow = currentRow + step, i = 0; i < rows.length; i += 1, nextRow += step) {
        if (nextRow < 0 || nextRow >= rows.length) {
          if (!loopFocus || hasVirtualizedGaps) {
            return undefined;
          }
          nextRow = nextRow < 0 ? rows.length - 1 : 0;
          if (onLoop) {
            const clampedCol = Math.min(colInRow, rows[nextRow]!.length - 1);
            const targetItemIndex = rows[nextRow]![clampedCol] ?? rows[nextRow]![0]!;
            const returnedItemIndex = onLoop(event, prevIndex, targetItemIndex);
            nextRow = rowIndexMap[returnedItemIndex] ?? nextRow;
          }
        }

        const targetRow = rows[nextRow]!;
        for (let col = Math.min(colInRow, targetRow.length - 1); col >= 0; col -= 1) {
          const candidate = targetRow[col]!;
          if (!isListIndexDisabled(list, candidate, disabledIndices)) {
            return candidate;
          }
        }
      }

      return undefined;
    };

    const navigateVerticallyWithInferredRows = (direction: 'up' | 'down'): number | undefined => {
      if (!hasVirtualizedGaps || prevIndex === -1) {
        return undefined;
      }

      const colInRow = prevIndex % verticalCols;
      const rowStep = direction === 'up' ? -verticalCols : verticalCols;
      const lastRowStart = maxIndex - (maxIndex % verticalCols);
      const rowCount = Math.floor(maxIndex / verticalCols) + 1;

      for (let rowStart = prevIndex - colInRow + rowStep, i = 0; i < rowCount; i += 1, rowStart += rowStep) {
        if (rowStart < 0 || rowStart > maxIndex) {
          if (!loopFocus) {
            return undefined;
          }
          rowStart = rowStart < 0 ? lastRowStart : 0;
        }

        const rowEnd = Math.min(rowStart + verticalCols - 1, maxIndex);
        for (let candidate = Math.min(rowStart + colInRow, rowEnd); candidate >= rowStart; candidate -= 1) {
          if (!isListIndexDisabled(list, candidate, disabledIndices)) {
            return candidate;
          }
        }
      }

      return undefined;
    };

    if (stop) {
      stopEvent(event);
    }

    const verticalCandidate = navigateVertically(verticalDirection) ?? navigateVerticallyWithInferredRows(verticalDirection);

    if (verticalCandidate !== undefined) {
      nextIndex = verticalCandidate;
    } else if (prevIndex === -1) {
      // CMP-EDGE-16
      nextIndex = verticalDirection === 'up' ? maxIndex : minIndex;
    } else {
      nextIndex = findNonDisabledListIndex(list, {
        startingIndex: prevIndex,
        amount: verticalCols,
        decrement: verticalDirection === 'up',
        disabledIndices,
      });

      if (loopFocus) {
        if (verticalDirection === 'up' && (prevIndex - verticalCols < minIndex || nextIndex < 0)) {
          const col = prevIndex % verticalCols;
          const maxCol = maxIndex % verticalCols;
          const offset = maxIndex - (maxCol - col);

          if (maxCol === col) {
            nextIndex = maxIndex;
          } else {
            nextIndex = maxCol > col ? offset : offset - verticalCols;
          }
          if (onLoop) {
            nextIndex = onLoop(event, prevIndex, nextIndex);
          }
        }

        if (verticalDirection === 'down' && prevIndex + verticalCols > maxIndex) {
          nextIndex = findNonDisabledListIndex(list, {
            startingIndex: (prevIndex % verticalCols) - verticalCols,
            amount: verticalCols,
            disabledIndices,
          });
          if (onLoop) {
            nextIndex = onLoop(event, prevIndex, nextIndex);
          }
        }
      }
    }

    if (isIndexOutOfListBounds(list, nextIndex)) {
      nextIndex = prevIndex;
    }
  }

  // Remains on the same row/column (CMP-ALG-07).
  if (orientation === 'both') {
    const prevRow = Math.floor(prevIndex / cols);

    if (event.key === (rtl ? ARROW_LEFT : ARROW_RIGHT)) {
      if (stop) {
        stopEvent(event);
      }

      if (prevIndex % cols !== cols - 1) {
        nextIndex = findNonDisabledListIndex(list, {
          startingIndex: prevIndex,
          disabledIndices,
        });

        if (loopFocus && isDifferentGridRow(nextIndex, cols, prevRow)) {
          nextIndex = findNonDisabledListIndex(list, {
            startingIndex: prevIndex - (prevIndex % cols) - 1,
            disabledIndices,
          });
          if (onLoop) {
            nextIndex = onLoop(event, prevIndex, nextIndex);
          }
        }
      } else if (loopFocus) {
        nextIndex = findNonDisabledListIndex(list, {
          startingIndex: prevIndex - (prevIndex % cols) - 1,
          disabledIndices,
        });
        if (onLoop) {
          nextIndex = onLoop(event, prevIndex, nextIndex);
        }
      }

      if (isDifferentGridRow(nextIndex, cols, prevRow)) {
        nextIndex = prevIndex;
      }
    }

    if (event.key === (rtl ? ARROW_RIGHT : ARROW_LEFT)) {
      if (stop) {
        stopEvent(event);
      }

      if (prevIndex % cols !== 0) {
        nextIndex = findNonDisabledListIndex(list, {
          startingIndex: prevIndex,
          decrement: true,
          disabledIndices,
        });

        if (loopFocus && isDifferentGridRow(nextIndex, cols, prevRow)) {
          nextIndex = findNonDisabledListIndex(list, {
            startingIndex: prevIndex + (cols - (prevIndex % cols)),
            decrement: true,
            disabledIndices,
          });
          if (onLoop) {
            nextIndex = onLoop(event, prevIndex, nextIndex);
          }
        }
      } else if (loopFocus) {
        nextIndex = findNonDisabledListIndex(list, {
          startingIndex: prevIndex + (cols - (prevIndex % cols)),
          decrement: true,
          disabledIndices,
        });
        if (onLoop) {
          nextIndex = onLoop(event, prevIndex, nextIndex);
        }
      }

      if (isDifferentGridRow(nextIndex, cols, prevRow)) {
        nextIndex = prevIndex;
      }
    }

    const lastRow = Math.floor(maxIndex / cols) === prevRow;

    if (isIndexOutOfListBounds(list, nextIndex)) {
      if (loopFocus && lastRow) {
        nextIndex =
          event.key === (rtl ? ARROW_RIGHT : ARROW_LEFT)
            ? maxIndex
            : findNonDisabledListIndex(list, {
                startingIndex: prevIndex - (prevIndex % cols) - 1,
                disabledIndices,
              });
        if (onLoop) {
          nextIndex = onLoop(event, prevIndex, nextIndex);
        }
      } else {
        nextIndex = prevIndex;
      }
    }
  }

  return nextIndex;
}

// CMP-ALG-16
/**
 * Determines whether a key event holds a modifier that blocks navigation.
 * @param event The key event.
 * @param allowedModifiers The modifiers that do not block navigation.
 * @returns `true` when Shift, Control, Alt or Meta is held and not allowed.
 */
export function isModifierKeySet(event: KeyboardEvent, allowedModifiers: ReadonlyArray<string>): boolean {
  for (const key of MODIFIER_KEYS) {
    if (allowedModifiers.includes(key)) {
      continue;
    }
    if (event.getModifierState(key)) {
      return true;
    }
  }
  return false;
}

// CMP-ALG-15
/**
 * Finds the item that takes the tab stop when the highlighted item is gone: the first enabled item carrying the
 * active marker, else the first enabled item.
 * @param elements The elements array.
 * @param disabledIndices The indices to skip.
 * @returns The index, or 0 when no item can hold the tab stop, so the index stays in range.
 */
export function getFallbackIndex(elements: ReadonlyArray<HTMLElement | null | undefined>, disabledIndices?: DisabledIndices | null): number {
  let fallbackIndex = -1;

  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];

    if (!element || isListIndexDisabled(elements, index, disabledIndices)) {
      continue;
    }

    if (element.hasAttribute(ACTIVE_COMPOSITE_ITEM)) {
      return index;
    }

    if (fallbackIndex === -1) {
      fallbackIndex = index;
    }
  }

  return Math.max(fallbackIndex, 0);
}

/**
 * Determines whether an event target is a text field whose caret the arrow keys move.
 * @param element The event target.
 * @returns `true` for an `input` that exposes a selection range and for a `textarea`.
 */
export function isNativeInput(element: EventTarget | null): element is HTMLInputElement | HTMLTextAreaElement {
  if (!isHTMLElement(element)) {
    return false;
  }
  if (element.tagName === 'INPUT' && (element as HTMLInputElement).selectionStart != null) {
    return true;
  }
  return element.tagName === 'TEXTAREA';
}

// CMP-ALG-19, CMP-I18N-06
/**
 * Scrolls a container so that an item inside it is fully visible along the root's orientation, checking the start
 * edge first under right-to-left.
 * @param scrollContainer The scrolling container, or `null`.
 * @param element The item, or `null`.
 * @param direction The reading direction.
 * @param orientation The axes the container scrolls along.
 */
export function scrollIntoViewIfNeeded(
  scrollContainer: HTMLElement | null,
  element: HTMLElement | null,
  direction: TextDirection,
  orientation: Orientation,
): void {
  if (!scrollContainer || !element || !element.scrollTo) {
    return;
  }

  let targetX = scrollContainer.scrollLeft;
  let targetY = scrollContainer.scrollTop;

  const isOverflowingX = scrollContainer.clientWidth < scrollContainer.scrollWidth;
  const isOverflowingY = scrollContainer.clientHeight < scrollContainer.scrollHeight;

  if (isOverflowingX && orientation !== 'vertical') {
    const elementOffsetLeft = getOffset(scrollContainer, element, 'left');
    const containerStyles = getScrollStyles(scrollContainer);
    const elementStyles = getScrollStyles(element);
    const overflowsRight =
      elementOffsetLeft + element.offsetWidth + elementStyles.scrollMarginRight >
      scrollContainer.scrollLeft + scrollContainer.clientWidth - containerStyles.scrollPaddingRight;
    const overflowsLeft =
      elementOffsetLeft - elementStyles.scrollMarginLeft < scrollContainer.scrollLeft + containerStyles.scrollPaddingLeft;
    const alignRight =
      elementOffsetLeft + element.offsetWidth + elementStyles.scrollMarginRight - scrollContainer.clientWidth + containerStyles.scrollPaddingRight;
    const alignLeft = elementOffsetLeft - elementStyles.scrollMarginLeft - containerStyles.scrollPaddingLeft;

    if (direction === 'ltr') {
      if (overflowsRight) {
        targetX = alignRight;
      } else if (overflowsLeft) {
        targetX = alignLeft;
      }
    }

    if (direction === 'rtl') {
      if (overflowsLeft) {
        targetX = alignLeft;
      } else if (overflowsRight) {
        targetX = alignRight;
      }
    }
  }

  if (isOverflowingY && orientation !== 'horizontal') {
    const elementOffsetTop = getOffset(scrollContainer, element, 'top');
    const containerStyles = getScrollStyles(scrollContainer);
    const elementStyles = getScrollStyles(element);

    if (elementOffsetTop - elementStyles.scrollMarginTop < scrollContainer.scrollTop + containerStyles.scrollPaddingTop) {
      targetY = elementOffsetTop - elementStyles.scrollMarginTop - containerStyles.scrollPaddingTop;
    } else if (
      elementOffsetTop + element.offsetHeight + elementStyles.scrollMarginBottom >
      scrollContainer.scrollTop + scrollContainer.clientHeight - containerStyles.scrollPaddingBottom
    ) {
      targetY =
        elementOffsetTop + element.offsetHeight + elementStyles.scrollMarginBottom - scrollContainer.clientHeight + containerStyles.scrollPaddingBottom;
    }
  }

  scrollContainer.scrollTo({
    left: targetX,
    top: targetY,
    behavior: 'auto',
  });
}

function getOffset(ancestor: HTMLElement, element: HTMLElement, side: 'left' | 'top'): number {
  const propName = side === 'left' ? 'offsetLeft' : 'offsetTop';

  let result = 0;
  let current = element;

  while (current.offsetParent) {
    result += current[propName];
    if (current.offsetParent === ancestor) {
      break;
    }
    current = current.offsetParent as HTMLElement;
  }

  return result;
}

function getScrollStyles(element: HTMLElement) {
  const styles = getComputedStyle(element);
  return {
    scrollMarginTop: parseFloat(styles.scrollMarginTop) || 0,
    scrollMarginRight: parseFloat(styles.scrollMarginRight) || 0,
    scrollMarginBottom: parseFloat(styles.scrollMarginBottom) || 0,
    scrollMarginLeft: parseFloat(styles.scrollMarginLeft) || 0,
    scrollPaddingTop: parseFloat(styles.scrollPaddingTop) || 0,
    scrollPaddingRight: parseFloat(styles.scrollPaddingRight) || 0,
    scrollPaddingBottom: parseFloat(styles.scrollPaddingBottom) || 0,
    scrollPaddingLeft: parseFloat(styles.scrollPaddingLeft) || 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The item registry (CMP-ALG-17; CompositeList.tsx). Registry in JavaScript: ADR 01 decision 2.
// ---------------------------------------------------------------------------------------------------------------

/** What an item registers with: an explicit index, metadata and its label's source, all optional. */
export interface CompositeRegistration {
  /** The index the item occupies; automatic, in document order, when absent. A negative index is ignored. */
  index?: number | null | undefined;
  /** The value published with the item's index; compared by identity. */
  metadata?: object | null | undefined;
  /** The item's label; `null` for no label, which never falls back; absent to read `textElement`'s or the item's text. */
  label?: string | null | undefined;
  /** The element whose text is the label when `label` is absent. */
  textElement?: Element | null | undefined;
}

/** What the registry publishes for one item: its metadata with its index. */
export type CompositeMetadata = { index: number } & Record<string, unknown>;

/** The item registry of one root: elements by index, in document order, with move detection. */
export interface CompositeRegistry {
  /** The registered, connected elements at their indexes; explicit indexes may leave empty slots. */
  readonly elements: Array<HTMLElement | null>;
  // CMP-STA-06, CMP-STA-07.
  /** The items' labels, aligned with `elements`, resolved on every rebuild. */
  readonly labels: Array<string | null>;
  /** The number of rebuilds that rewrote `elements` and `labels`, so a value derived from them can be kept until the next. */
  readonly revision: number;
  /**
   * Registers an element, replacing its earlier registration.
   * @param element The item's element.
   * @param registration The explicit index and metadata.
   */
  register(element: Element, registration?: CompositeRegistration): void;
  /**
   * Removes an element's registration.
   * @param element The item's element.
   */
  unregister(element: Element): void;
  /** Rebuilds the item list once if a registration changed since the last rebuild, publishing it when it differs. */
  flush(): void;
  /** Rebuilds the item list now, dropping elements the DOM no longer has, and publishes it when it differs. */
  refresh(): void;
  /**
   * Returns an element's index from the last rebuild.
   * @param element The item's element.
   * @returns The index, or -1 for an element the last rebuild did not index.
   */
  indexOf(element: Element): number;
  /**
   * Adds a listener for the item map, which is published after a rebuild that changed it.
   * @param listener Receives the map from element to metadata with index, ordered by index.
   * @returns A function that removes the listener.
   */
  subscribe(listener: (map: Map<Element, CompositeMetadata>) => void): () => void;
  /** Stops move detection, empties the elements array and forgets every registration. Idempotent. */
  dispose(): void;
}

interface NormalizedRegistration {
  index: number | null;
  metadata: object | null;
  label: string | null | undefined;
  textElement: Element | null;
}

interface RegistryItem {
  index: number;
  element: HTMLElement;
  registration: NormalizedRegistration;
}

function sortByDocumentPosition(a: Element, b: Element): number {
  // Adjacent siblings are the common case for lists that are already in order, and `compareDocumentPosition` scans
  // siblings from the parent's first child, so sorting a long flat list would otherwise be quadratic.
  if (a.nextElementSibling === b) {
    return -1;
  }
  if (b.nextElementSibling === a) {
    return 1;
  }
  // `DOCUMENT_POSITION_CONTAINED_BY` is always reported alongside `FOLLOWING`, and `CONTAINS` alongside `PRECEDING`,
  // so testing `FOLLOWING` alone orders siblings and nested items alike.
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

// CMP-STA-01..04: explicit indexes reserve their slots, automatic items fill the rest in document order, disconnected
// elements and negative indexes are left out.
function snapshot(map: Map<Element, NormalizedRegistration>): [RegistryItem[], HTMLElement[]] {
  const reservedIndices = new Set<number>();
  const items: RegistryItem[] = [];
  const automaticItems: RegistryItem[] = [];

  map.forEach((registration, node) => {
    if (!node.isConnected) {
      return;
    }

    const index = registration.index;
    const item = { index: index ?? -1, element: node as HTMLElement, registration };

    if (index === null) {
      automaticItems.push(item);
    } else if (index >= 0) {
      reservedIndices.add(index);
      items.push(item);
    }
  });

  let nextAutomaticIndex = 0;
  automaticItems.sort((a, b) => sortByDocumentPosition(a.element, b.element));

  for (const item of automaticItems) {
    while (reservedIndices.has(nextAutomaticIndex)) {
      nextAutomaticIndex += 1;
    }

    item.index = nextAutomaticIndex;
    items.push(item);
    nextAutomaticIndex += 1;
  }

  if (reservedIndices.size > 0) {
    items.sort((a, b) => a.index - b.index);
  }

  return [items, automaticItems.map((item) => item.element)];
}

function getCommonAncestor(firstNode: Element, lastNode: Element): Element | null {
  let ancestor = firstNode.parentElement;

  // The `parentElement` walk cannot cross shadow boundaries, so the native `contains` is sufficient here.
  while (ancestor && !ancestor.contains(lastNode)) {
    ancestor = ancestor.parentElement;
  }

  return ancestor;
}

function hasMovedNode(entries: MutationRecord[]): boolean {
  for (const entry of entries) {
    for (let i = 0; i < entry.removedNodes.length; i += 1) {
      if (entry.removedNodes[i]?.isConnected) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Creates the item registry of one root: elements registered by reference, rebuilt into index order on `flush`, and
 * rebuilt on its own when a registered element moves in the document.
 * @returns The registry.
 */
export function createCompositeRegistry(): CompositeRegistry {
  const map = new Map<Element, NormalizedRegistration>();
  const elements: Array<HTMLElement | null> = [];
  const labels: Array<string | null> = [];
  const listeners = new Set<(map: Map<Element, CompositeMetadata>) => void>();
  let dirty = true;
  let disposed = false;
  let previousItems: readonly RegistryItem[] | null = null;
  let latest = new Map<Element, CompositeMetadata>();
  let mutationObserver: MutationObserver | null = null;
  let revision = 0;

  // CMP-STA-05: the elements and labels arrays are rewritten in place. CMP-STA-06/07 (M5 track 1): each label is
  // resolved again on every rebuild, the explicit label first (an explicit `null` never falls back), then the text
  // element's text, then the item element's.
  const syncRefs = (items: readonly RegistryItem[]): Map<Element, CompositeMetadata> => {
    const nextMap = new Map<Element, CompositeMetadata>();
    revision += 1;
    elements.length = 0;
    labels.length = 0;
    for (const item of items) {
      const { registration } = item;
      nextMap.set(item.element, { ...((registration.metadata ?? {}) as Record<string, unknown>), index: item.index });
      elements[item.index] = item.element;
      labels[item.index] =
        registration.label !== undefined ? registration.label : (registration.textElement?.textContent ?? item.element.textContent);
    }
    return nextMap;
  };

  // CMP-STA-11/12: observe the lowest common ancestor of each pair of adjacent automatic items, re-installed after every
  // rebuild; without MutationObserver the registry still works (CMP-EDGE-13), and items with no common ancestor, such
  // as one across a shadow boundary, are not observed (CMP-STA-13).
  const observe = (sortedNodes: HTMLElement[]): void => {
    mutationObserver?.disconnect();
    mutationObserver = null;

    // A single item can't reorder.
    if (typeof MutationObserver !== 'function' || sortedNodes.length < 2) {
      return;
    }

    const observer = new MutationObserver((entries) => {
      // Only verify the order after a move: a node removed and re-added within one batch. Additions and removals
      // alone can't change the relative order of the remaining items.
      if (!hasMovedNode(entries)) {
        return;
      }

      let previousConnectedNode: Element | null = null;
      for (const node of sortedNodes) {
        if (!node.isConnected) {
          continue;
        }
        if (previousConnectedNode && sortByDocumentPosition(previousConnectedNode, node) > 0) {
          observer.disconnect();
          dirty = true;
          rebuild();
          return;
        }
        previousConnectedNode = node;
      }
    });

    mutationObserver = observer;

    const roots = new Set<Element>();
    for (let i = 1; i < sortedNodes.length; i += 1) {
      const root = getCommonAncestor(sortedNodes[i - 1]!, sortedNodes[i]!);
      if (root) {
        roots.add(root);
      }
    }

    roots.forEach((root) => observer.observe(root, { childList: true }));
  };

  // CMP-STA-09: publish only when the length, an index, an element, an explicit index or a metadata identity changed.
  const rebuild = (): void => {
    if (disposed) {
      return;
    }
    const [items, automaticNodes] = snapshot(map);
    const nextMap = syncRefs(items);

    const previous = previousItems;
    const changed =
      !previous ||
      previous.length !== items.length ||
      items.some((item, index) => {
        const previousItem = previous[index]!;
        return (
          item.index !== previousItem.index ||
          item.element !== previousItem.element ||
          item.registration.index !== previousItem.registration.index ||
          item.registration.metadata !== previousItem.registration.metadata
        );
      });

    observe(automaticNodes);
    previousItems = items;
    latest = nextMap;
    dirty = false;

    if (!changed) {
      return;
    }

    for (const listener of [...listeners]) {
      listener(nextMap);
    }
  };

  return {
    elements,
    labels,
    get revision() {
      return revision;
    },
    register(element, registration = {}) {
      if (disposed) {
        return;
      }
      map.set(element, {
        index: registration.index ?? null,
        metadata: registration.metadata ?? null,
        label: registration.label,
        textElement: registration.textElement ?? null,
      });
      dirty = true;
    },
    unregister(element) {
      if (disposed) {
        return;
      }
      map.delete(element);
      dirty = true;
    },
    flush() {
      if (dirty) {
        rebuild();
      }
    },
    refresh() {
      rebuild();
    },
    indexOf(element) {
      return latest.get(element)?.index ?? -1;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // CMP-STA-14
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      mutationObserver?.disconnect();
      mutationObserver = null;
      revision += 1;
      elements.length = 0;
      labels.length = 0;
      map.clear();
      listeners.clear();
      latest = new Map();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The order report (CMP-EVT-03 as ids, M3 track 1's E2; design point 5 (b) of M5 track 1, chosen by the user
// 2026-11-04: chunked, so no JavaScript → C# message reaches Server's default 32 KB receive limit)
// ---------------------------------------------------------------------------------------------------------------

/**
 * The largest order report payload sent whole, in characters of JSON: a longer one goes in parts. Escaping doubles a
 * quote and a non-ASCII id takes up to three bytes per character, so a part stays below 25 KB on the wire.
 */
export const ORDER_REPORT_CHUNK_CHARS = 8192;

// Characters a part's envelope adds beyond its ids (`{"ids":[`, `],"publication":N,"part":N,"parts":N}`), with room.
const ORDER_REPORT_ENVELOPE_CHARS = 96;

/** A handle's order reports. */
interface OrderReports {
  /** Reports the ids in index order; the last report is made again when the connection took it. */
  send(ids: string[]): void;
  /** Whether C# has not taken the last report yet. */
  underWay(): boolean;
  /** Ends the watch over the last report. */
  stop(): void;
}

// ADR 04 Amendments 2026-12-23: an order lost with a dropped connection left C# without the items' places for as long as they
// did not change: a Select's list never learned which item is chosen, and held every key pressed in it for five seconds. The
// order is the whole sequence, so C# takes it twice without harm.
/**
 * Creates the sender of a handle's order reports.
 * @param channel The twin channel.
 * @returns The sender.
 */
function createOrderReports(channel: TwinChannel): OrderReports {
  let publication = 0;
  let deliveries: Delivery[] = [];
  let watches: Array<() => void> = [];
  const stop = (): void => {
    watches.forEach((end) => end());
    watches = [];
  };
  const send = (ids: string[], again = false): void => {
    stop();
    publication += 1;
    deliveries = reportItemOrder(channel, ids, publication, again);
    watches = deliveries.map((delivery) => channel.whenLost(delivery, () => send(ids, true)));
  };
  return { send: (ids) => send(ids), underWay: () => deliveries.some((delivery) => !delivery.received), stop };
}

/**
 * Sends one publication's order: whole when its payload fits `ORDER_REPORT_CHUNK_CHARS`, else in parts, each with the
 * publication's number, its position and the number of parts, which C# joins in order before acting on the order.
 * @param channel The twin channel.
 * @param ids The ids in index order.
 * @param publication The publication's number, which grows with each report of the handle.
 * @param again Whether the order was sent before.
 * @returns The messages' deliveries.
 */
function reportItemOrder(channel: TwinChannel, ids: string[], publication: number, again: boolean): Delivery[] {
  if (JSON.stringify({ ids }).length <= ORDER_REPORT_CHUNK_CHARS) {
    return [channel.report('OnItemsChange', { ids }, again)];
  }
  const parts: string[][] = [];
  let part: string[] = [];
  let length = ORDER_REPORT_ENVELOPE_CHARS;
  for (const id of ids) {
    const added = JSON.stringify(id).length + 1;
    if (part.length > 0 && length + added > ORDER_REPORT_CHUNK_CHARS) {
      parts.push(part);
      part = [];
      length = ORDER_REPORT_ENVELOPE_CHARS;
    }
    part.push(id);
    length += added;
  }
  parts.push(part);
  return parts.map((chunk, index) => channel.report('OnItemsChange', { ids: chunk, publication, part: index, parts: parts.length }, again));
}

// ---------------------------------------------------------------------------------------------------------------
// The root (attach): CompositeTwin's handle
// ---------------------------------------------------------------------------------------------------------------

/**
 * One item as C# registers it: the id of its element, the consumer's `tabindex`, which the module never overrides, and
 * the item's flags, from which the module derives the indices navigation skips when the root asks it to.
 */
export interface CompositeItemRegistration {
  /** The id of the item's element, resolved from the root's root node. */
  id: string;
  /** The consumer's `tabindex`, or `null` when the module writes the roving value. */
  tabIndex?: string | null | undefined;
  /** Whether the item is disabled; absent for `false`. */
  disabled?: boolean | undefined;
  /** Whether the item stays navigable and can hold the tab stop while disabled; absent for `false`. */
  focusableWhenDisabled?: boolean | undefined;
  // CMP-STA-06.
  /**
   * The item's explicit label; the empty string for an item with no label that must not fall back to its text; absent to
   * read the text of `textId`'s element or of the item's element.
   */
  label?: string | undefined;
  /** The id of the element whose text is the label when there is no explicit label; absent for the item's element. */
  textId?: string | undefined;
  // CMP-STA-04, CMP-STA-17.
  /** The item's explicit index; absent for an automatic index in document order. */
  index?: number | undefined;
  /** Whether the item renders no `tabindex` and the module writes none; absent for `false`. */
  omitTabIndex?: boolean | undefined;
  /** Whether this composite root delegates button activation and disabled-press suppression for the item; absent for `false`. */
  delegateButton?: boolean | undefined;
  /** Whether the item attaches a `button` handle of its own, which acts on its Enter and Space; absent for `false`. */
  ownButton?: boolean | undefined;
  /** Whether a delegated button item is declared a native `<button>`; absent for `false`. */
  buttonNative?: boolean | undefined;
  /** Whether the item opens a submenu, with a list handle of its own that attaches after this list's; absent for `false`. */
  submenuTrigger?: boolean | undefined;
  /** Whether a click on the item closes the popup the list is in, which C# does; absent for `false`. */
  closesOnClick?: boolean | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// The list handle's options (ADR 04 Amendments 2026-11-03 (1), chosen by the user; CMP §6.8, §6.9; M5 track 1's names,
// design points of 2026-11-04). Each is absent when it has Base UI's default (useListNavigation.ts:244-267,
// useTypeahead.ts:73-83).
// ---------------------------------------------------------------------------------------------------------------

/** A highlight C# asks the list for: an index, or `null` to clear, applied once per revision. */
export interface CompositeHighlightRequest {
  /** The index to highlight; absent or `null` to clear the highlight. */
  index?: number | null | undefined;
  /** The request's number, which grows with each request. */
  revision: number;
  /**
   * The last act (`CompositeListHighlightReport.act`) C# had received when it made the request; absent for a request that
   * does not take part in the revision rule. A request older than the module's last act loses to it.
   */
  act?: number | undefined;
}

/** The typeahead of a list. */
export interface CompositeTypeaheadOptions {
  /** The time in milliseconds after the last key at which a new search starts. */
  resetMs: number;
  /**
   * The items a search skips: `element` for a hidden or natively disabled element (Menu), `attribute` for
   * `isElementDisabled` (Select); absent for none.
   */
  skip?: 'element' | 'attribute' | undefined;
  /** The labels by index, sent by C# (Combobox's `items`); absent for the registered items' labels. */
  labels?: ReadonlyArray<string | null> | undefined;
  /** Whether the closed list's labels are still to come from C#; absent for `false`. */
  awaited?: boolean | undefined;
}

/** The list navigation options every handle of one list carries. */
export interface CompositeListOptions {
  /** `false` to turn the handle's navigation off; absent for `true`. */
  enabled?: boolean | undefined;
  /** Whether a step past either end wraps; absent for `false`. */
  loopFocus?: boolean | undefined;
  /** The arrow keys that move the highlight; absent for `vertical`. */
  orientation?: Orientation | undefined;
  /** The arrow keys that open the list from its trigger; absent for `orientation`. */
  triggerOrientation?: Orientation | undefined;
  /** Whether the reading direction is right to left; absent for `false`. */
  rtl?: boolean | undefined;
  /** Whether the highlight moves without moving the focus; absent for `false`. */
  virtual?: boolean | undefined;
  /**
   * What an item change does to a highlight that another item would take (MNU-STA-20, a filterable menu's list): `first`
   * highlights the first item, `clear` clears it, and `auto` does `first` while the list's reference input holds a
   * non-empty trimmed query, else `clear` (autoHighlight `true`, decided from the query the input holds now); absent, the
   * index is kept.
   */
  itemsChangeHighlight?: 'first' | 'clear' | 'auto' | undefined;
  /**
   * Whether the floating element carries `aria-activedescendant` under virtual focus; `true` by default. A filterable
   * menu's popup is a dialog, which carries none (MNU-ARIA-06; the orchestrator's 2026-11-12 grant).
   */
  floatingActiveDescendant?: boolean | undefined;
  /** Whether the list is nested in another list; absent for `false`. */
  nested?: boolean | undefined;
  /** The parent list's orientation; absent to read what the parent popup's list published. */
  parentOrientation?: Orientation | undefined;
  /** Whether an item is highlighted on open; absent for `'auto'` (a keyboard open only). */
  focusItemOnOpen?: boolean | undefined;
  // SEL-STA-07.
  /**
   * Whether the highlight survives the close's reset, as Base UI's Select ignores that `onNavigate()` while closed;
   * absent for `false`.
   */
  retainHighlightWhileClosing?: boolean | undefined;
  /** Whether a step past either end clears the highlight under virtual focus; absent for `false`. */
  allowEscape?: boolean | undefined;
  /** `false` to keep the closed list closed on an arrow key; absent for `true`. */
  openOnArrowKeyDown?: boolean | undefined;
  /** `false` to ignore the pointer moving over an item; absent for `true`. */
  focusItemOnHover?: boolean | undefined;
  /** `false` to keep the highlight when the pointer leaves an item; absent for `true`. */
  resetOnPointerLeave?: boolean | undefined;
  /** The indices navigation skips; empty for none; absent to read the items' disabled state from the DOM. */
  disabledIndices?: number[] | undefined;
  /** Whether the skipped indices are derived from the items' flags; absent for `false`. */
  deriveDisabledIndices?: boolean | undefined;
  /** The selected item's index; absent when none is selected. */
  selectedIndex?: number | undefined;
  /**
   * The highest act C# had received when it last changed `selectedIndex`; absent for none. A change older than the module's
   * last act moves no highlight of the open list (decision 6's revision rule, as a highlight request's `act`).
   */
  selectedIndexAct?: number | undefined;
  /** Whether the items are a grid; absent for `false`. */
  grid?: boolean | undefined;
  // CMP-ALG-13.
  /**
   * The grid's number of columns; absent for 2, the navigator Combobox passes unwrapped; C#'s `Cols`.
   */
  cols?: number | undefined;
  /**
   * The list's length when the rendered items are a window of it (an externally virtualized list, Base UI's
   * `listRef.current.length`); absent for the registered items' extent; C#'s `ItemCount`.
   */
  itemCount?: number | undefined;
  /** Whether a nested list that is its menu's root stays open on the nested close key; absent for `false`. */
  keepOpenOnCrossOrientationKey?: boolean | undefined;
  /** The references index of the element that takes the focus when a nested list closes; absent for the reference. */
  nestedReturnFocusElement?: number | undefined;
  /** The references index of the composite root that unstopped keydowns are relayed to; absent for none. */
  relayElement?: number | undefined;
  /** The latest highlight C# asked for; absent before any. */
  highlight?: CompositeHighlightRequest | undefined;
  /** The typeahead; absent for none. */
  typeahead?: CompositeTypeaheadOptions | undefined;
  // The audit of 2026-12-01 (Select F3; SEL-STA-09, SEL-FOC-11): Select's trigger focus force-mounts the closed list.
  /**
   * Whether the list's floating element mounts while the list is closed, as Select's trigger focus force-mounts it; absent
   * for `false`. Until it attaches, the typeahead keys pressed on the closed reference wait for its items.
   */
  mountsWhileClosed?: boolean | undefined;
}

/** The reference role: the active trigger, or the input under virtual focus, which carries `aria-activedescendant`. */
export interface CompositeReferenceOptions {
  /** Whether the element is the field of a menu's filter, whose own handle (`menu-filter`) decides what its keys do; absent for `false`. */
  field?: boolean | undefined;
}

/** The trigger role: a trigger that opens the list but is not its reference. */
export type CompositeTriggerOptions = Record<string, never>;

/** The floating role: the list's element; its items are the handle's `items`, reported in order with `reportItems`. */
export type CompositeFloatingOptions = Record<string, never>;

/** The report of a list's highlight, once per change. */
export interface CompositeListHighlightReport {
  /** The highlighted index, or `null`. */
  index: number | null;
  /** The highlighted item's element id, or `null`. */
  itemId: string | null;
  /** The event that moved the highlight, or `null`. */
  event: EventInfo | null;
  /** The revision of the last C# highlight request applied; 0 before any. */
  revision: number;
  /**
   * The number of the list's last user-origin highlight (one committed by an event) in the module-wide act sequence; 0
   * before any: decision 6's acts (MNU-STA-19, CMP-STA-32; issue 271).
   */
  act: number;
  // Design point 9 (a) of M5 track 6 (settled by the orchestrator 2026-11-04): Menu's onItemHighlighted label.
  /** The highlighted item's label, its registered label else its text; absent when no item is highlighted or it has none. */
  label?: string;
}

/** The request to open or close a list's popup. */
export interface CompositeListOpenRequestReport {
  /** Whether the popup is to open. */
  open: boolean;
  /** `list-navigation` or `focus-out`. */
  reason: 'list-navigation' | 'focus-out';
  /** The keydown. */
  event: EventInfo;
  /** The trigger's element id for an open, or `null`. */
  triggerId: string | null;
}

/** The report of a typeahead match while the list is closed. */
export interface CompositeListMatchReport {
  /** The matching index. */
  index: number;
  /** The keydown. */
  event: EventInfo;
}

// Mirrors `CompositeOptions` in C#.
/** The options of the `composite` module, sent on `attach` and on every `update`. */
export interface CompositeOptions extends TwinOptions {
  /** The arrow keys that move the highlight. */
  orientation: Orientation;
  /** Whether a step past either end wraps to the other end. */
  loopFocus: boolean;
  /** Whether Home and End move the highlight to the first and last item. */
  enableHomeAndEndKeys: boolean;
  /** Whether a handled key's propagation is stopped. */
  stopEventPropagation: boolean;
  /** Whether moving the pointer over an item focuses it. */
  highlightItemOnHover: boolean;
  /** The modifiers that do not block navigation. */
  modifierKeys: ReadonlyArray<string>;
  /** The indices navigation skips; absent or `null` to read the items' disabled state from the DOM. */
  disabledIndices?: number[] | null | undefined;
  /**
   * Whether the indices navigation skips are derived from the items' flags, those that are disabled and not focusable
   * when disabled, in place of `disabledIndices`.
   */
  deriveDisabledIndices?: boolean | undefined;
  /** The reading direction. */
  direction: TextDirection;
  /**
   * The items, by element id. Absent from an `update` whose registrations did not change (the audit of 2026-12-01,
   * Composite F3): the module keeps the last ones.
   */
  items: CompositeItemRegistration[];
  /** Whether an item an arrow key focuses is selected by clicking the input that follows it. */
  selectOnNavigation: boolean;
  /** Whether the module reports focus leaving the root. */
  reportFocusLeave: boolean;
  /** Whether the module reports each change of the highlighted index. */
  reportHighlight: boolean;
  /** Whether the module reports a key it handled and stopped without asking C# inside the dispatch. */
  reportHandledKeys?: boolean | undefined;
  /** Whether the module reports the items' ids in index order on each publication that changed them. */
  reportItems?: boolean | undefined;
  /**
   * Whether the family applied the floating list handle's first order report, so the selected index it sent follows the
   * items; sent on the floating handle of a list that mounts while closed; absent for `false`.
   */
  orderApplied?: boolean | undefined;
  /**
   * Whether the root is a list without a roving group: read once at `attach`. The module keeps the registry and reports
   * the order, and installs no listener, writes no `tabindex` and keeps no highlight.
   */
  registrationOnly?: boolean | undefined;
  /**
   * CMB-KEY-12 (`combobox/trigger/ComboboxTrigger.tsx:109-122`; composite grant, option (a) settled 2026-11-11): a list
   * reference that runs only the list's typeahead, and only while the list is closed, as Combobox's trigger runs the list's
   * `useTypeahead` beside the input that navigates it. Its navigation keys are left to the element.
   */
  typeaheadOnly?: boolean | undefined;
  /**
   * Whether the highlight follows the item marked active when focus is outside the root and the item is not
   * `aria-disabled="true"`, except once after a keydown on that item; the re-validation against the disabled indices does
   * not run.
   */
  followActiveItem?: boolean | undefined;
  /** The token of the popup session a list handle joins; absent for a roving group. */
  sessionToken?: string | undefined;
  /** The list navigation options of a list handle; absent for a roving group. */
  list?: CompositeListOptions | undefined;
  /** The reference role; absent for another role. */
  reference?: CompositeReferenceOptions | undefined;
  /** The trigger role; absent for another role. */
  trigger?: CompositeTriggerOptions | undefined;
  /** The floating role; absent for another role. */
  floating?: CompositeFloatingOptions | undefined;
}

// A symbol on the element, not a module registry: a repeated attach of the same element returns the live handle.
const attachedHandle = Symbol('iodine.composite.handle');

// CMP-KEY-14 (M5 track 1, Deliverable 7; design point 3 (a), settled by the orchestrator 2026-11-04): a roving root
// publishes its key resolution on its element, Base UI's `relayKeyboardEvent` (useCompositeRoot.ts:338), so no module
// registry is needed (ADR 04 §3).
const keyboardRelay = Symbol('iodine.composite.relay');

// MNU-KEY-24 (M5 track 12, issue 197; granted by the orchestrator 2026-11-12): a list handle publishes its edge highlight on
// its element, as a root publishes its relay, for the menu-filter Input's `enter-list` (useMenuFilterKeyDown.ts:155-167).
const listEdgeHighlight = Symbol('iodine.composite.list-edge');
const listItemsResolve = Symbol('iodine.composite.list-items-resolve');
const listActCount = Symbol('iodine.composite.list-acts');

// The orchestrator's 2026-11-12 grant, for MenuFilterSubmenuRoot's navigation: a list handle publishes, on its element,
// a highlight of a given item and a move on from a given item through its own navigation.
const listItemHighlight = Symbol('iodine.composite.list-item');
const listMoveFrom = Symbol('iodine.composite.list-move-from');

// The audit of 2026-12-01 (Combobox F3): a reference list handle publishes, on its element, the hold of a key another
// module's handle on the same element acts on, so that key keeps its place among the keys the list holds.
const listKeyHold = Symbol('iodine.composite.list-key-hold');
const typedListOpen = Symbol('iodine.composite.typed-list-open');
const heldKeysKeep = Symbol('iodine.composite.held-keys-keep');
const heldKeysDrop = Symbol('iodine.composite.held-keys-drop');
const listPlacement = Symbol('iodine.composite.list-placement');
const listPlacementEnd = Symbol('iodine.composite.list-placement-end');
const heldKeyQuery = Symbol('iodine.composite.held-key-query');
const ownKeysClose = Symbol('iodine.composite.own-keys-close');
const ownKeysPointer = Symbol('iodine.composite.own-keys-pointer');
// Issue 547: a reference list handle tells, on its element, whether it holds an Enter or a Space that runs an item.
const heldChoiceQuery = Symbol('iodine.composite.held-choice-query');
const heldBehindChoiceQuery = Symbol('iodine.composite.held-behind-choice-query');
// The review of the issue 541, 544 and 545 fixes (2026-12-21): a reference list handle tells, on its element, what its list
// shows highlighted, for an input whose text follows the highlight (Autocomplete's Mode Both or Inline).
const shownHighlightQuery = Symbol('iodine.composite.shown-highlight-query');
const listMatchHeard = Symbol('iodine.composite.list-match-heard');
const submenuArrival = Symbol('iodine.composite.submenu-arrival');
// ADR 04 Amendments 2026-12-25, "the key that opens a filterable submenu waits for its script": the trigger of a filterable submenu has the
// trigger role here, and the `menu-filter` handle that opens the submenu attaches after it, a page's first one once the script has loaded.
const opensByFilter = Symbol('iodine.composite.opens-by-filter');
const filterListens = Symbol('iodine.composite.filter-listens');

// The Select audit's F1 (2026-12-01; ADR 04 Amendments 2026-12-01): a list handle publishes, on its element, the clear of
// its highlight that leaves the navigation cursor where it is, Base UI's `store.set('activeIndex', null)` (the `select`
// module's scroll arrows, SelectScrollArrow.tsx:91, 99).
const listHighlightClear = Symbol('iodine.composite.list-clear');

interface AttachedElement extends HTMLElement {
  [attachedHandle]?: TwinHandle;
  [keyboardRelay]?: (event: KeyboardEvent) => boolean;
  [listEdgeHighlight]?: (edge: 'first' | 'last' | null, event: Event | undefined) => boolean;
  [listItemsResolve]?: () => void;
  [listActCount]?: () => number;
  [listItemHighlight]?: (item: Element, event: Event | undefined) => boolean;
  [listMoveFrom]?: (item: Element, event: KeyboardEvent) => boolean;
  [listKeyHold]?: (event: KeyboardEvent, replay: (open: boolean) => void) => boolean;
  [typedListOpen]?: (expected: boolean | 'answered' | 'declined' | 'kept', highlightsFirst: boolean, again: boolean) => void;
  [heldKeysKeep]?: () => void;
  [heldKeysDrop]?: () => void;
  [listPlacement]?: ListPlacement;
  [listPlacementEnd]?: () => void;
  [heldKeyQuery]?: (event: KeyboardEvent | null) => boolean;
  [ownKeysClose]?: (close: () => void) => boolean;
  [ownKeysPointer]?: (highlight: () => void, moved: boolean) => boolean;
  [heldChoiceQuery]?: () => boolean;
  [heldBehindChoiceQuery]?: () => boolean;
  [shownHighlightQuery]?: () => number | null | 'opening';
  [listMatchHeard]?: (report: Delivery) => void;
  [submenuArrival]?: () => void;
  [opensByFilter]?: true;
  [filterListens]?: () => boolean;
  [listHighlightClear]?: (event: Event | undefined) => boolean;
}

/**
 * Runs a composite root's key resolution for a keydown that did not bubble through the root element, such as one from a
 * menu popup portaled outside a menubar, and stops the event when the root handles it.
 * @param rootElement The root's element; an element with no attached root handles nothing.
 * @param event The keydown.
 * @returns `true` when the root moved its highlight for the key.
 */
export function relayKeyboardEvent(rootElement: Element | null | undefined, event: KeyboardEvent): boolean {
  const relay = (rootElement as AttachedElement | null | undefined)?.[keyboardRelay];
  if (!relay) {
    return false;
  }
  const handled = relay(event);
  if (handled) {
    event.stopPropagation();
  }
  return handled;
}

/** What the follow last saw of one item: the dependencies of its evaluation. */
interface FollowState {
  active: boolean;
  index: number;
  disabled: boolean;
}

// The audit of 2026-12-01 (Composite F3): C# sends the registrations only when they changed, so an `update` without them
// keeps the last ones. Every `update` resolved them again before, which also picked up an element the DOM replaced or an id
// that resolved late; the registrations are resolved again on such an update only when that could have happened.
/**
 * Reads an `update`'s options, keeping the previous registrations when it carries none.
 * @returns The options and whether they carry registrations.
 */
function parseUpdate(json: string, previous: CompositeOptions): { options: CompositeOptions; itemsSent: boolean } {
  const options = parseOptions<CompositeOptions>(json);
  const itemsSent = (options as Partial<CompositeOptions>).items !== undefined;
  if (!itemsSent) {
    options.items = previous.items;
  }
  return { options, itemsSent };
}

/** Whether the attached items need resolving again: an id resolved no element, or an element left the document. */
function itemsNeedResolving(registrations: ReadonlyArray<CompositeItemRegistration>, items: ReadonlyMap<string, AttachedItem>): boolean {
  if (items.size !== registrations.length) {
    return true;
  }
  for (const attached of items.values()) {
    if (!attached.element.isConnected) {
      return true;
    }
  }
  return false;
}

interface AttachedItem {
  id: string;
  element: HTMLElement;
  tabIndex: string | null;
  disabled: boolean;
  focusableWhenDisabled: boolean;
  omitTabIndex: boolean;
  delegateButton: boolean;
  ownButton: boolean;
  buttonNative: boolean;
  submenuTrigger: boolean;
  closesOnClick: boolean;
  label: string | null | undefined;
  textId: string | null;
  index: number | null;
}

function correctDelegatedDisabled(attached: AttachedItem): void {
  if (!attached.delegateButton || !isButtonElement(attached.element)) {
    return;
  }
  const partRendersDisabled = attached.buttonNative && !attached.focusableWhenDisabled;
  if (attached.disabled && !partRendersDisabled && attached.element.disabled) {
    attached.element.disabled = false;
  }
}

function handleDelegatedButtonKeyDown(event: KeyboardEvent, attached: AttachedItem): void {
  const { element, disabled, focusableWhenDisabled, buttonNative } = attached;
  if (disabled && focusableWhenDisabled && event.key !== 'Tab') {
    event.preventDefault();
  }
  if (disabled || wasActivated(event) || event.target !== element) {
    return;
  }
  const isButton = isButtonElement(element);
  const isLink = !buttonNative && isValidLinkElement(element);
  const isEnter = event.key === 'Enter';
  const isSpace = event.key === ' ';
  const role = element.getAttribute('role');
  const isTextNavigationRole = role?.startsWith('menuitem') || role === 'option' || role === 'gridcell';
  if (isSpace) {
    if (event.defaultPrevented && isTextNavigationRole) {
      return;
    }
    event.preventDefault();
    if (!buttonNative || isButton) {
      markActivated(event);
      dispatchClickWithModifiers(element, event);
    }
    return;
  }
  if (buttonNative || !isEnter || isLink || event.defaultPrevented) {
    return;
  }
  event.preventDefault();
  markActivated(event);
  dispatchClickWithModifiers(element, event);
}

function handleDelegatedButtonKeyUp(event: KeyboardEvent, attached: AttachedItem): void {
  if (attached.disabled) {
    return;
  }
  if (event.target === attached.element && attached.buttonNative && isButtonElement(attached.element) && event.key === ' ') {
    event.preventDefault();
  }
}

function findDelegatedItem(event: Event, root: Element, itemsByElement: ReadonlyMap<Element, AttachedItem>): AttachedItem | undefined {
  for (const node of event.composedPath()) {
    if (node === root) {
      break;
    }
    if (isElement(node)) {
      const attached = itemsByElement.get(node);
      if (attached?.delegateButton) {
        return attached;
      }
    }
  }
  return undefined;
}

// The registry's part of an item registration: a change re-registers the item (CMP-STA-07, CMP-STA-17).
function sameRegistryFields(a: AttachedItem | undefined, b: AttachedItem): boolean {
  return a !== undefined && a.element === b.element && a.label === b.label && a.textId === b.textId && a.index === b.index;
}

// CMP-STA-06 at the C# boundary (M5 track 1): C# sends an explicit "no label" as the empty string.
function registeredLabel(label: string | undefined): string | null | undefined {
  return label === '' ? null : label;
}

function sameIndices(a: ReadonlyArray<number> | null | undefined, b: ReadonlyArray<number> | null | undefined): boolean {
  if (a == null || b == null) {
    return a == null && b == null;
  }
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Attaches a roving group to a root element, or, when the options carry `list`, a list handle in its role. From here on
 * the module resolves the items C# registers, keeps their order, owns their `tabindex` (except where the consumer set
 * one or the item takes none), handles the navigation keys, follows focus and, when asked, the pointer, and reports
 * highlight changes, focus leaving the root and the items' order. With `registrationOnly` it only resolves the items,
 * keeps their order and reports it. A list handle joins its popup's interactions session; see `attachList`.
 * @param elementOrId The root element, or its id when the part has no element reference.
 * @param optionsJson The `CompositeOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The references: a list handle's return-focus element and relay root, by the indices its options name.
 * @param captures The capture ids C# sends beside the element and the references, which find them inside a shadow root.
 * @returns The handle with `update(optionsJson)` and `dispose()`; the live handle when the element is already attached.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const options = parseOptions<CompositeOptions>(optionsJson);
  if (options.list) {
    return attachList(elementOrId, options, twinReference, references, captures);
  }
  return attachGroup(elementOrId, options, twinReference, captures);
}

function attachGroup(
  elementOrId: Element | string | null,
  initialOptions: CompositeOptions,
  twinReference: DotNetTwin,
  captures?: TwinCaptures,
): TwinHandle {
  const root = resolveElement(elementOrId, captures?.[0]) as AttachedElement;
  const existing = root[attachedHandle];
  if (existing) {
    return existing;
  }

  const twin = createTwinChannel(twinReference);
  let options = initialOptions;
  // CMP-STR-03 (M3 track 1, E1): a root-less list, such as TabsRoot's panels and AccordionRoot's items.
  const registrationOnly = options.registrationOnly === true;
  let disposed = false;
  const registry = createCompositeRegistry();
  let items = new Map<string, AttachedItem>();
  // Elements whose `tabindex` belongs to the consumer, or that take none (NAV-DOM-21).
  let consumerTabIndexes = new Set<Element>();
  // The registered items by element, for their flags.
  let itemsByElement = new Map<Element, AttachedItem>();
  // CMP-STA-08, TLB-STA-02 (M3 track 1, E3): the indices derived from the items' flags, in the registry's order.
  let derivedDisabledIndices: number[] = [];
  // CMP-EVT-03 (M3 track 1, E2): the id sequence last reported, so a publication that keeps it reports nothing.
  let reportedIds: string[] | null = null;
  const orderReports = createOrderReports(twin);
  // CMP-STA-22's consumer-owned clause as TabsList uses it (M3 track 1, E5): what each item's last evaluation saw, the
  // highlight it saw, the items a keydown reached since their last evaluation (TabsTab.tsx's `isNavigatingRef`), and the
  // observer of the marker.
  let followStates = new Map<Element, FollowState>();
  let followedHighlight: number | null = null;
  const navigating = new Set<Element>();
  let markerObserver: MutationObserver | null = null;
  let following = false;
  let followAgain = false;
  // CMP-STA-22: the root owns the highlight, initially 0, which is also the value C# mirrors before any report.
  let highlightedIndex = 0;
  let highlightedElement: HTMLElement | null = null;
  let defaultIndexSet = false;
  let reportedHighlight = 0;
  // RDG-STA-06: never state; set by an arrow key, consumed by the focus-driven selection, cleared by the leaving blur.
  let pendingNavigation = false;

  const resolveItem = (id: string): HTMLElement | null => {
    const scope = root.getRootNode();
    const found =
      'getElementById' in scope && typeof (scope as Document | ShadowRoot).getElementById === 'function'
        ? (scope as Document | ShadowRoot).getElementById(id)
        : null;
    const element = found ?? ownerDocument(root).getElementById(id);
    return isHTMLElement(element) ? element : null;
  };

  // ToolbarRoot.tsx:32-46: the items that are disabled and not focusable when disabled, by index.
  const deriveDisabledIndices = (): number[] => {
    const derived: number[] = [];
    registry.elements.forEach((element, index) => {
      const attached = element ? itemsByElement.get(element) : undefined;
      if (attached?.disabled && !attached.focusableWhenDisabled) {
        derived.push(index);
      }
    });
    return derived;
  };

  // The indices navigation skips under a set of options: derived from the flags, or the root's own.
  const disabledIndicesOf = (current: CompositeOptions): ReadonlyArray<number> | null | undefined =>
    current.deriveDisabledIndices ? derivedDisabledIndices : current.disabledIndices;

  // CMP-DOM-01: "0" on the highlighted index, "-1" elsewhere, never over a consumer's value (RAD-DOM-16). While an item
  // carries a non-modal portal's `data-tabindex` stash (FLT-DOM-18), the value goes into the stash, which restores it
  // (ADR 04 Amendments 2026-10-27, the composite's precedence; the focus-manager track's design point 4).
  const writeTabIndexes = (): void => {
    registry.elements.forEach((element, index) => {
      if (!element || consumerTabIndexes.has(element)) {
        return;
      }
      const value = index === highlightedIndex ? '0' : '-1';
      const attribute = element.hasAttribute('data-tabindex') ? 'data-tabindex' : 'tabindex';
      if (element.getAttribute(attribute) !== value) {
        element.setAttribute(attribute, value);
      }
    });
  };

  // CMP-EVT-01 as a report: once per change, only when asked (ADR 16 rule 6).
  const reportHighlightChange = (): void => {
    if (!options.reportHighlight || highlightedIndex === reportedHighlight) {
      return;
    }
    reportedHighlight = highlightedIndex;
    twin.report('OnHighlightChange', { index: highlightedIndex });
  };

  // CMP-STA-29 (M3, implemented early): a root-owned highlight on an index that `disabledIndices` disables moves to the
  // first enabled index, after the first publication.
  const revalidateHighlight = (): void => {
    const disabledIndices = disabledIndicesOf(options);
    // CMP-EDGE-09: a highlight that follows the active item is the consumer's, so it is not re-validated.
    if (disabledIndices == null || !defaultIndexSet || options.followActiveItem) {
      return;
    }
    const elements = registry.elements;
    if (isListIndexDisabled(elements, highlightedIndex, disabledIndices)) {
      const firstEnabledIndex = findNonDisabledListIndex(elements, { disabledIndices });
      if (!isIndexOutOfListBounds(elements, firstEnabledIndex)) {
        setHighlightedIndex(firstEnabledIndex, false);
      }
    }
  };

  // TabsTab.tsx:83-109, run for each item whose dependencies changed since its last run: the marker, its index, the
  // highlight, its `aria-disabled`. A keydown on the item since then only clears that mark. Otherwise a marked item whose
  // index differs from the highlight takes it, without scrolling, when focus is outside the root (across shadow roots)
  // and it is not `aria-disabled="true"`, read from the applied batch: a disabled Tab renders it and never DOM
  // `disabled` (TAB-DOM-10; design point 5, option (a), settled by the orchestrator 2026-10-26). A highlight change made
  // here runs the items again, as Base UI's effects run again on the new highlighted index.
  function evaluateFollow(): void {
    if (!options.followActiveItem || registrationOnly || !defaultIndexSet) {
      return;
    }
    if (following) {
      followAgain = true;
      return;
    }
    following = true;
    try {
      do {
        followAgain = false;
        followPass();
      } while (followAgain);
    } finally {
      following = false;
    }
  }

  function followPass(): void {
    const highlightChanged = followedHighlight !== highlightedIndex;
    followedHighlight = highlightedIndex;
    const next = new Map<Element, FollowState>();
    registry.elements.forEach((element, index) => {
      if (!element) {
        return;
      }
      const state: FollowState = {
        active: element.hasAttribute(ACTIVE_COMPOSITE_ITEM),
        index,
        disabled: element.getAttribute('aria-disabled') === 'true',
      };
      next.set(element, state);
      const previous = followStates.get(element);
      if (!highlightChanged && previous && previous.active === state.active && previous.index === index && previous.disabled === state.disabled) {
        return;
      }
      if (navigating.delete(element)) {
        return;
      }
      if (!state.active || index === highlightedIndex) {
        return;
      }
      const focused = activeElement(ownerDocument(root));
      if (focused && contains(root, focused)) {
        return;
      }
      if (!state.disabled) {
        setHighlightedIndex(index, false);
      }
    });
    followStates = next;
  }

  // Design point 4, option (a), settled by the orchestrator 2026-10-26: a change of the marker, or of an item's
  // `aria-disabled`, in the applied batch, pre-paint on both modes.
  const syncMarkerObserver = (): void => {
    const wanted = options.followActiveItem === true && !registrationOnly && typeof MutationObserver === 'function';
    if (wanted && !markerObserver) {
      markerObserver = new MutationObserver(() => evaluateFollow());
      markerObserver.observe(root, { subtree: true, attributes: true, attributeFilter: [ACTIVE_COMPOSITE_ITEM, 'aria-disabled'] });
    } else if (!wanted && markerObserver) {
      markerObserver.disconnect();
      markerObserver = null;
    }
  };

  // Base UI's onHighlightedIndexChange(index, shouldScrollIntoView): the tab stop moves in the same task (CMP-DOM-01).
  function setHighlightedIndex(index: number, scroll: boolean): void {
    const elements = registry.elements;
    highlightedElement = elements[index] ?? null;
    const changed = index !== highlightedIndex;
    highlightedIndex = index;
    writeTabIndexes();
    if (scroll) {
      // CMP-STA-30
      scrollIntoViewIfNeeded(root, elements[index] ?? null, options.direction, options.orientation);
    }
    reportHighlightChange();
    if (changed) {
      revalidateHighlight();
      evaluateFollow();
    }
  }

  // CMP-EVT-03 as a report (M3 track 1, E2): the ids in index order, on each publication that changed them, only when
  // asked (ADR 16 rule 6). Subscribed first, so it runs before the root's adjustment of the same publication, as
  // CompositeRoot.tsx:88-91 calls `onMapChange` before its own handler.
  registry.subscribe(() => {
    if (!options.reportItems && !registrationOnly) {
      return;
    }
    const ids: string[] = [];
    for (const element of registry.elements) {
      const attached = element ? itemsByElement.get(element) : undefined;
      if (attached) {
        ids.push(attached.id);
      }
    }
    if (reportedIds && ids.length === reportedIds.length && ids.every((id, index) => id === reportedIds![index])) {
      return;
    }
    reportedIds = ids;
    orderReports.send(ids);
  });

  // The root's listener on each publication; a registration-only list has no highlight to adjust.
  registry.subscribe((map) => {
    if (registrationOnly) {
      return;
    }

    // E3: derived in the same pass as the publication, before the adjustments read it (TLB §14).
    if (options.deriveDisabledIndices) {
      derivedDisabledIndices = deriveDisabledIndices();
    }

    if (map.size === 0) {
      return;
    }

    adjustHighlight(map);

    // CMP-STA-29: Base UI's derived array is new after every publication, so its re-validation effect runs again.
    if (options.deriveDisabledIndices) {
      revalidateHighlight();
    }

    // E5: a publication changes the items' indexes, and may register a marked item.
    evaluateFollow();
  });

  // CMP-ALG-18, CMP-STA-23..28.
  function adjustHighlight(map: Map<Element, CompositeMetadata>): void {
    const elements = registry.elements;
    const disabledIndices = disabledIndicesOf(options);

    if (defaultIndexSet) {
      // Items added or removed around the highlighted one shift its index, so the tab stop follows the element.
      const nextIndex = highlightedElement ? elements.indexOf(highlightedElement) : -1;

      if (nextIndex === -1) {
        // A replacement at the same index can keep the tab stop. Otherwise move it to an eligible item so a missing,
        // hidden, or disabled replacement does not take the composite out of the tab order.
        const replacement = elements[highlightedIndex];
        if (!replacement || isListIndexDisabled(elements, highlightedIndex, disabledIndices)) {
          setHighlightedIndex(getFallbackIndex(elements, disabledIndices), false);
        } else {
          highlightedElement = replacement;
        }
      } else if (nextIndex !== highlightedIndex) {
        setHighlightedIndex(nextIndex, false);
      }
      writeTabIndexes();
      return;
    }

    defaultIndexSet = true;

    const sortedElements = Array.from(map.keys()) as HTMLElement[];
    const activeItem = sortedElements.find((element) => element.hasAttribute(ACTIVE_COMPOSITE_ITEM)) ?? null;
    // The map value carries the item's own index, which is not its position among the keys once explicit and
    // automatic indexes leave gaps (CMP §10 Q4: the disabled check below indexes positions, as transcribed).
    const activeIndex = activeItem ? (map.get(activeItem)?.index ?? -1) : -1;

    if (activeIndex !== -1) {
      setHighlightedIndex(activeIndex, false);
    } else if (isListIndexDisabled(sortedElements, highlightedIndex, disabledIndices)) {
      // The default highlighted item is disabled, so it does not hold the tab stop; if every item is disabled the
      // index is kept.
      const firstEnabledIndex = findNonDisabledListIndex(sortedElements, { disabledIndices });
      if (!isIndexOutOfListBounds(sortedElements, firstEnabledIndex)) {
        setHighlightedIndex(firstEnabledIndex, false);
      }
    }

    // CMP-STA-25
    scrollIntoViewIfNeeded(root, activeItem, options.direction, options.orientation);
    writeTabIndexes();
  }

  // Resolves the registered ids; registers new and replaced elements and unregisters removed ones. Returns whether the
  // registry changed, so one `update` rebuilds once (CMP-STA-10).
  const syncItems = (registrations: ReadonlyArray<CompositeItemRegistration>): boolean => {
    const next = new Map<string, AttachedItem>();
    for (const registration of registrations) {
      const element = resolveItem(registration.id);
      if (element) {
        next.set(registration.id, {
          id: registration.id,
          element,
          tabIndex: registration.tabIndex ?? null,
          disabled: registration.disabled ?? false,
          focusableWhenDisabled: registration.focusableWhenDisabled ?? false,
          omitTabIndex: registration.omitTabIndex ?? false,
          delegateButton: registration.delegateButton ?? false,
          ownButton: registration.ownButton ?? false,
          buttonNative: registration.buttonNative ?? false,
          submenuTrigger: registration.submenuTrigger ?? false,
          closesOnClick: registration.closesOnClick ?? false,
          label: registeredLabel(registration.label),
          textId: registration.textId ?? null,
          index: registration.index ?? null,
        });
      }
    }

    const nextElements = new Set<Element>();
    next.forEach((attached) => nextElements.add(attached.element));

    let changed = false;
    items.forEach((previous, id) => {
      if (next.get(id)?.element !== previous.element && !nextElements.has(previous.element)) {
        registry.unregister(previous.element);
        changed = true;
      }
    });
    next.forEach((attached, id) => {
      if (!sameRegistryFields(items.get(id), attached)) {
        // CMP-STA-04, CMP-STA-06, CMP-STA-17 (M5 track 1): the explicit index and the label's source from C#.
        registry.register(attached.element, {
          index: attached.index,
          label: attached.label,
          textElement: attached.textId === null ? null : resolveItem(attached.textId),
        });
        changed = true;
      }
    });

    items = next;
    consumerTabIndexes = new Set();
    itemsByElement = new Map();
    next.forEach((attached) => {
      itemsByElement.set(attached.element, attached);
      correctDelegatedDisabled(attached);
      // NAV-DOM-21 (M5 track 1, Deliverable 10): an item registered without a tabindex keeps its native focusability.
      if (attached.tabIndex != null || attached.omitTabIndex) {
        consumerTabIndexes.add(attached.element);
      }
    });
    return changed;
  };

  // The item an event concerns: the outermost registered element on its composed path inside the root, as React's
  // focus handlers of nested items would leave it.
  const itemOf = (event: Event): HTMLElement | null => {
    let found: HTMLElement | null = null;
    for (const node of event.composedPath()) {
      if (node === root) {
        break;
      }
      if (isHTMLElement(node) && registry.indexOf(node) !== -1) {
        found = node;
      }
    }
    return found;
  };

  // RDG-STA-06, RDG-KEY-03: before the root's own handling, whatever the modifiers and whether or not it acts.
  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (options.selectOnNavigation && typeof event.key === 'string' && event.key.startsWith('Arrow')) {
      pendingNavigation = true;
    }
    // E5: TabsTab.tsx's capture-phase `isNavigatingRef`, set by any keydown that reaches the item.
    if (options.followActiveItem) {
      const item = itemOf(event);
      if (item) {
        navigating.add(item);
      }
    }
  };

  // CMP-ALG-14 without the grid branch (no consumer, CMP §10 Q1). Returns whether it acted, for the relay (CMP-KEY-14).
  const onKeyDown = (event: KeyboardEvent): boolean => {
    const current = options;
    const isHomeOrEnd = event.key === HOME || event.key === END;
    if (!COMPOSITE_KEYS.has(event.key) || (!current.enableHomeAndEndKeys && isHomeOrEnd)) {
      return false;
    }

    // DLG-KEY-09, POP-KEY-12, MNU-KEY-20, SEL-KEY-14 (the Dialog audit's F1, 2026-12-01): a popup stopped the key for the
    // composite handlers around it, as React's stop at the popup hides it from the roots above; a mark from the root's own
    // element is not a stop above it.
    const boundary = compositeKeyBoundaryOf(event);
    if (boundary !== undefined && boundary !== root) {
      return false;
    }

    // A key a control inside the root claimed for itself, which Base UI's control stops before this handler (a number
    // field's step keys, NumberFieldInput.tsx:377-379; dom.ts `claimKey`), unless a listener on the control prevented it.
    if (isKeyClaimed(event)) {
      return false;
    }

    if (isModifierKeySet(event, current.modifierKeys)) {
      return false;
    }

    // CMP-EDGE-08
    if (!root.isConnected) {
      return false;
    }

    const isRtl = current.direction === 'rtl';
    const { orientation } = current;
    const disabledIndices = disabledIndicesOf(current);

    const horizontalForwardKey = isRtl ? ARROW_LEFT : ARROW_RIGHT;
    const horizontalBackwardKey = isRtl ? ARROW_RIGHT : ARROW_LEFT;
    const forwardKey = orientation === 'vertical' ? ARROW_DOWN : horizontalForwardKey;
    const backwardKey = orientation === 'vertical' ? ARROW_UP : horizontalBackwardKey;

    // CMP-KEY-04 (M3, implemented early), CMP-EDGE-12: the original target from the composed path.
    const target = getTarget(event);
    if (target != null && isNativeInput(target) && !isElementDisabled(target)) {
      const selectionStart = target.selectionStart;
      const selectionEnd = target.selectionEnd;
      const textContent = target.value;
      // Native text behavior: Shift held to select, or a selection exists.
      if (selectionStart == null || event.shiftKey || selectionStart !== selectionEnd) {
        return false;
      }
      // Moving forward and not at the last caret position.
      if (event.key !== backwardKey && selectionStart < textContent.length) {
        return false;
      }
      // Moving backward and not at the first caret position.
      if (event.key !== forwardKey && selectionStart > 0) {
        return false;
      }
    }

    const elements = registry.elements;
    let nextIndex = highlightedIndex;
    const minIndex = getMinListIndex(elements, disabledIndices);
    const maxIndex = getMaxListIndex(elements, disabledIndices);

    const isForwardKey =
      (orientation !== 'vertical' && event.key === horizontalForwardKey) || (orientation !== 'horizontal' && event.key === ARROW_DOWN);
    const isBackwardKey =
      (orientation !== 'vertical' && event.key === horizontalBackwardKey) || (orientation !== 'horizontal' && event.key === ARROW_UP);

    // CMP-KEY-05 (M3, implemented early)
    if (current.enableHomeAndEndKeys) {
      if (event.key === HOME) {
        nextIndex = minIndex;
      } else if (event.key === END) {
        nextIndex = maxIndex;
      }
    }

    // CMP-KEY-06..09 without the loop hook (CMP §10 Q1).
    if (nextIndex === highlightedIndex && (isForwardKey || isBackwardKey)) {
      if (current.loopFocus && nextIndex === maxIndex && isForwardKey) {
        nextIndex = minIndex;
      } else if (current.loopFocus && nextIndex === minIndex && isBackwardKey) {
        nextIndex = maxIndex;
      } else {
        nextIndex = findNonDisabledListIndex(elements, {
          startingIndex: nextIndex,
          decrement: isBackwardKey,
          disabledIndices,
        });
      }
    }

    // CMP-KEY-10/11, CMP-EDGE-18: nothing is prevented or stopped unless the index changes.
    if (nextIndex === highlightedIndex || isIndexOutOfListBounds(elements, nextIndex)) {
      return false;
    }

    // The consumer's veto, asked only where the module is about to act (EVD-EVT-26; Server: run).
    if (decide(twin, NAVIGATE_POINT, event, 'run') !== 'run') {
      return false;
    }

    if (current.stopEventPropagation) {
      event.stopPropagation();
    }

    if (isHomeOrEnd || isForwardKey || isBackwardKey) {
      event.preventDefault();
    }
    setHighlightedIndex(nextIndex, true);

    // CMP-FOC-02: wait for a focus manager's return focus, which runs synchronously, to complete.
    // A key moved it, so the focus is a visible one. Firefox gives a script's focus the visibility of the last focus a user
    // made, so after a mouse press it was not `:focus-visible`: no focus ring, and a menubar whose menu the mouse opened did
    // not open the next menu on an arrow key (`useFocus` opens on a visible focus alone). Chromium and WebKit go by the key.
    queueMicrotask(() => {
      registry.elements[nextIndex]?.focus({ focusVisible: true } as FocusOptions);
    });

    // Option (i) of ADR 04's note of 2026-10-22, chosen by the user 2026-10-23: a key stopped here never reaches Blazor's dispatcher,
    // so where no C# chain ran inside the dispatch (Server), C# runs the consumer's handlers from this report.
    if (current.stopEventPropagation && current.reportHandledKeys && !twin.lastDecisionWasSynchronous) {
      twin.report('OnKeyHandled', { event: eventInfo(event) });
    }
    return true;
  };

  const onFocusIn = (event: FocusEvent): void => {
    const current = options;
    const item = itemOf(event);

    // CMP-PTR-02: focus from any source moves the highlight to the item, without scrolling.
    if (item) {
      setHighlightedIndex(registry.indexOf(item), false);
    }

    // CMP-KEY-17 (M3, implemented early): a focused native text input selects its value.
    const target = getTarget(event);
    if (target != null && isNativeInput(target)) {
      target.setSelectionRange(0, target.value.length);
    }

    // RAD-FOC-05: the focus-driven selection. A disabled or read-only input returns before the flag is cleared, as
    // RadioRoot.tsx:156-166 does; a focus event cannot be canceled, so the defaultPrevented check is kept for fidelity
    // only (RAD §16 Q6).
    if (!current.selectOnNavigation || !pendingNavigation || !item || event.defaultPrevented) {
      return;
    }

    // The item's hidden input, found as the `button` module's bridge finds it (RAD-EDGE-09: under a render callback it may
    // follow an element that contains the item).
    const input = findHiddenInput(item);
    if (input) {
      const { disabled, readOnly } = input;
      if (disabled || readOnly) {
        return;
      }
      if (decide(twin, SELECT_POINT, event, 'run') !== 'run') {
        return;
      }
      dispatchClickWithModifiers(input, NO_MODIFIERS);
    }

    pendingNavigation = false;
  };

  // RDG-FOC-04/05: focus leaving the root (a related target outside it, across shadow boundaries, or none).
  const onFocusOut = (event: FocusEvent): void => {
    const relatedTarget = event.relatedTarget;
    if (contains(root, isElement(relatedTarget) ? relatedTarget : null)) {
      return;
    }

    pendingNavigation = false;
    if (options.reportFocusLeave) {
      twin.report('OnFocusLeave', { event: eventInfo(event) });
    }
  };

  // CMP-PTR-01, CMP-API-03 (M5, implemented early).
  let stopHoverWait: (() => void) | null = null;
  const onMouseMove = (event: MouseEvent): void => {
    if (!options.highlightItemOnHover) {
      return;
    }
    const item = itemOf(event);
    if (!item) {
      return;
    }
    const disabled = item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true';
    if (registry.indexOf(item) !== highlightedIndex && !disabled) {
      stopHoverWait?.();
      stopHoverWait = twin.synchronous
        ? null
        : hoverBehindBarChoice(item, () => {
            if (options.highlightItemOnHover) {
              item.focus();
            }
          });
      if (stopHoverWait === null) {
        item.focus();
      }
    }
  };

  const onDelegatedKeyDown = (event: KeyboardEvent): void => {
    const delegated = findDelegatedItem(event, root, itemsByElement);
    if (delegated) {
      handleDelegatedButtonKeyDown(event, delegated);
    }
    void onKeyDown(event);
  };

  const onDelegatedKeyUp = (event: KeyboardEvent): void => {
    const delegated = findDelegatedItem(event, root, itemsByElement);
    if (delegated) {
      handleDelegatedButtonKeyUp(event, delegated);
    }
  };

  const onDelegatedDisabledPress = (event: Event): void => {
    const delegated = findDelegatedItem(event, root, itemsByElement);
    if (delegated?.disabled) {
      event.preventDefault();
    }
  };

  const listeners: [string, EventListener, boolean][] = [
    ['keydown', onKeyDownCapture as EventListener, true],
    ['keydown', onDelegatedKeyDown as EventListener, false],
    ['keyup', onDelegatedKeyUp as EventListener, false],
    ['click', onDelegatedDisabledPress, true],
    ['pointerdown', onDelegatedDisabledPress, true],
    ['focusin', onFocusIn as EventListener, false],
    ['focusout', onFocusOut as EventListener, false],
    ['mousemove', onMouseMove as EventListener, false],
  ];

  if (!registrationOnly) {
    for (const [type, listener, capture] of listeners) {
      root.addEventListener(type, listener, capture);
    }
    // CMP-KEY-14: the relay runs the same key resolution, with the options of the latest `update` and the root's twin, so
    // a relayed key asks the root's `navigate` point and sends the root's handled-key report (option (i)).
    root[keyboardRelay] = onKeyDown;
  }

  // The first publication (CMP-STA-23..25, ALG-18).
  syncItems(options.items);
  registry.flush();
  if (!registrationOnly) {
    writeTabIndexes();
  }
  syncMarkerObserver();

  const handle: TwinHandle = {
    update(nextOptionsJson: string) {
      if (disposed) {
        return;
      }
      const previousDisabledIndices = disabledIndicesOf(options);
      const next = parseUpdate(nextOptionsJson, options);
      options = next.options;
      if ((next.itemsSent || itemsNeedResolving(options.items, items)) && syncItems(options.items)) {
        registry.flush();
      }
      if (registrationOnly) {
        return;
      }
      // E3: a flag change re-derives without a publication.
      if (options.deriveDisabledIndices) {
        derivedDisabledIndices = deriveDisabledIndices();
      }
      writeTabIndexes();
      if (!sameIndices(previousDisabledIndices, disabledIndicesOf(options))) {
        revalidateHighlight();
      }
      // E5: an update may turn the option on or off, and may register a marked item.
      syncMarkerObserver();
      evaluateFollow();
      reportHighlightChange();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      delete root[attachedHandle];
      if (root[keyboardRelay] === onKeyDown) {
        delete root[keyboardRelay];
      }
      for (const [type, listener, capture] of listeners) {
        root.removeEventListener(type, listener, capture);
      }
      markerObserver?.disconnect();
      markerObserver = null;
      stopHoverWait?.();
      orderReports.stop();
      registry.dispose();
      items = new Map();
    },
  };
  root[attachedHandle] = handle;
  return disposeOnLost(twin, handle);
}

// ---------------------------------------------------------------------------------------------------------------
// List navigation (M5 track 1, issue 159; ADR 04 Amendments 2026-11-03 (1)-(3), chosen by the user; CMP §4.2.4,
// §4.2.5, §4.6-§4.9, §5.4-§5.6; useListNavigation.ts and useTypeahead.ts). One handle per element role (design point
// 1): the reference (the active trigger, or the input under virtual focus), each other trigger, and the floating
// element, which owns the registry and the items' listeners by delegation; items attach nothing. The refs Base UI's
// hooks keep in one closure are the list state, kept in the popup session's `dataRef` under a key this module owns, so
// every handle of one list shares them whatever their attach order. The module writes the highlight (the items'
// `tabindex` and `data-highlighted`, and under virtual focus `aria-activedescendant`) in the task that moves the focus,
// and reports it once per change; C# mirrors it and asks for its own highlights by revision (CMP-STA-32).
// ---------------------------------------------------------------------------------------------------------------

/** The `dataRef` key that holds a list's shared state (the `interactions` session data a module owns by its key). */
const LIST_STATE = 'iodine.composite.list';

const TAB = 'Tab';

// The keys of a menu's filter that go to its list.
const FIELD_LIST_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'PageUp', 'Enter']);
const ESCAPE = 'Escape';

/** The report of a list's highlight. */
export const LIST_HIGHLIGHT_REPORT = 'OnListHighlight';

/** The report of a list's open or close request. */
export const LIST_OPEN_REQUEST_REPORT = 'OnListOpenRequest';

/** The report of a typeahead match while the list is closed. */
export const LIST_MATCH_REPORT = 'OnListMatch';

function doSwitch(orientation: Orientation | undefined, vertical: boolean, horizontal: boolean): boolean {
  switch (orientation) {
    case 'vertical':
      return vertical;
    case 'horizontal':
      return horizontal;
    default:
      return vertical || horizontal;
  }
}

// M5 track 12, issue 197 (granted by the orchestrator 2026-11-11): the keydowns another module owns on a list's reference
// (the menu-filter Input's edit keys, MNU-KEY-22; useMenuFilterKeyDown.ts:117-125 keeps them from the list navigation).
const skippedListKeys = new WeakSet<KeyboardEvent>();

/**
 * Marks a keydown that the list's handles leave alone: no list navigation, no typeahead, no `preventDefault`.
 * Call it before the handles' listeners run, from a capture listener on the reference.
 * @param event The keydown.
 */
export function skipListNavigation(event: KeyboardEvent): void {
  skippedListKeys.add(event);
}

/**
 * Highlights the first or the last item of the list whose handle is attached to the element, or clears the highlight. No
 * item counts as disabled.
 * @param element An element with an attached list handle, such as the list's reference.
 * @param edge Which end of the list, or `null` to clear the highlight.
 * @param event The event that asked: a keydown is a keyboard highlight; none is a programmatic one.
 * @returns `true` when an item was highlighted, or a highlight was cleared.
 */
export function highlightListEdge(element: Element | null | undefined, edge: 'first' | 'last' | null, event: Event | undefined): boolean {
  const highlight = (element as AttachedElement | null | undefined)?.[listEdgeHighlight];
  return highlight ? highlight(edge, event) : false;
}

// ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's filter": C# registers an item that comes back ahead of the render that
// brings its element, and sends no update behind the render before the page has acknowledged it.
/**
 * Looks for the elements of the items C# registered before it rendered them, in the list whose handle is attached to the element. An
 * update of the list does the same.
 * @param element An element with an attached list handle, such as the list's reference.
 */
export function resolveListItems(element: Element): void {
  (element as AttachedElement)[listItemsResolve]?.();
}

/**
 * Counts the highlights the user made, by a key or the pointer, in the list whose handle is attached to the element.
 * @param element An element with an attached list handle, such as the list's reference.
 * @returns The count, which only grows while the list lasts; 0 without a handle.
 */
export function listHighlightActs(element: Element | null | undefined): number {
  return (element as AttachedElement | null | undefined)?.[listActCount]?.() ?? 0;
}

/**
 * Highlights a given item of the list whose handle is attached to the element.
 * @param element An element with an attached list handle, such as the list's reference.
 * @param item The item to highlight.
 * @param event The event that asked: a keydown is a keyboard highlight; none is a programmatic one.
 * @returns `true` when the item belongs to the list and was highlighted.
 */
export function highlightListItem(element: Element | null | undefined, item: Element, event: Event | undefined): boolean {
  const highlight = (element as AttachedElement | null | undefined)?.[listItemHighlight];
  return highlight ? highlight(item, event) : false;
}

/**
 * Moves the highlight of the list whose handle is attached to the element on from a given item, by the keydown's key,
 * through the list's own navigation (its orientation, loop, escape and disabled items).
 * @param element An element with an attached list handle, such as the list's reference.
 * @param item The item to move on from.
 * @param event The keydown.
 * @returns `true` when the item belongs to the list.
 */
export function moveListHighlightFrom(element: Element | null | undefined, item: Element, event: KeyboardEvent): boolean {
  const move = (element as AttachedElement | null | undefined)?.[listMoveFrom];
  return move ? move(item, event) : false;
}

// The audit of 2026-12-01 (Combobox F3; ADR 01's row of a popup element the opening render creates): Base UI's list mounts
// in the open's commit, so a key another part acts on, Combobox's Enter, always meets the highlight the keys before it made.
/**
 * Holds a keydown another module acts on, on the reference of an open list whose floating handle has not attached yet:
 * the key is prevented and stopped, keeps its place among the keys the list holds, and `replay` runs once the list
 * attaches, after the keys before it, while the same open lasts. A close drops it.
 * @param element The element with an attached reference list handle, such as Combobox's input.
 * @param event The keydown.
 * @param replay The module's handling of the key, run at the replay with whether the list opened: C# can decline the open.
 * @returns `true` when the key was held; `false` when the list is closed, attached, or has no reference handle here.
 */
export function holdListKey(element: Element | null | undefined, event: KeyboardEvent, replay: (open: boolean) => void): boolean {
  const hold = (element as AttachedElement | null | undefined)?.[listKeyHold];
  return hold ? hold(event, replay) : false;
}

/**
 * Tells whether the list still holds a keydown handed to it (`holdListKey`): it has neither run it nor dropped it.
 * @param element The element with an attached reference list handle.
 * @param event The keydown.
 * @returns Whether the list holds it.
 */
export function isListKeyHeld(element: Element, event: KeyboardEvent): boolean {
  return (element as AttachedElement)[heldKeyQuery]?.(event) === true;
}

/**
 * Tells whether the list holds any key for an open or an attach that has not come.
 * @param element The element with an attached reference list handle.
 * @returns Whether it holds one.
 */
export function listHoldsKeys(element: Element): boolean {
  return (element as AttachedElement)[heldKeyQuery]?.(null) === true;
}

/**
 * Tells whether the list holds an Enter or a Space that runs an item once the list is there, or a character that chooses on the closed
 * list: a choice the person has made and the page does not show yet (issue 547). A Tab or an Escape that leaves the opening list counts too.
 * @param element The element with an attached reference list handle, such as Select's trigger.
 * @returns Whether it holds one.
 */
export function listHoldsChoice(element: Element): boolean {
  return (element as AttachedElement)[heldChoiceQuery]?.() === true;
}

/**
 * Tells whether the list holds keys around such a choice that are another list's: those behind it, which are the trigger's once the
 * choice has closed the list, the ones that open a closed list behind its character, or the choice itself behind an arrow that can open a submenu.
 * @param element The element with an attached reference list handle.
 * @returns Whether it holds some.
 */
export function listHoldsBehindChoice(element: Element): boolean {
  return (element as AttachedElement)[heldBehindChoiceQuery]?.() === true;
}

/**
 * Hears of each letter that chose an item on the closed list of a reference, behind the report of it: a form's submission waits for
 * that choice.
 * @param element The reference's element.
 * @param callback Runs behind the report, with its delivery, which C# answers behind the renders the choice made; or `null` to stop.
 */
export function hearListMatch(element: Element, callback: ((report: Delivery) => void) | null): void {
  if (callback === null) {
    delete (element as AttachedElement)[listMatchHeard];
  } else {
    (element as AttachedElement)[listMatchHeard] = callback;
  }
}

/**
 * Tells what the list of a reference shows highlighted: `'opening'` while an open the reference asked for awaits C#, or the
 * list's attach, or keys wait for either (`holdListKey` holds a key then); otherwise the highlighted index, or `null` for none
 * or a closed list.
 * @param element The element with an attached reference list handle, such as Autocomplete's input.
 * @returns What it shows; `undefined` without such a handle.
 */
export function listShownHighlight(element: Element): number | null | 'opening' | undefined {
  return (element as AttachedElement)[shownHighlightQuery]?.();
}

/**
 * Tells the list of an input that its typed text is about to open the popup, so the list holds the keys that follow; or that
 * no such open comes. The keys held before are dropped, as a typed change clears the highlight they moved, unless C#
 * declined the open they wait for: then they act on the closed input. A list still there from the last open has that one's
 * items and selected item, so the keys wait until C# has answered the text too.
 * @param element The input with an attached reference list handle.
 * @param expected Whether the open is on its way, or C#'s answer to the text: `'answered'` with it, `'declined'` without;
 * `'kept'` for a text that empties the open list and keeps its highlight, so the keys held stay and wait for its items too.
 * @param highlightsFirst Whether the list then opens with its first item highlighted, which the held keys move on from.
 * @param again Whether the list may have heard of this open already: the keys it holds for it stay.
 */
export function expectListOpen(element: Element, expected: boolean | 'answered' | 'declined' | 'kept', highlightsFirst = false, again = false): void {
  (element as AttachedElement)[typedListOpen]?.(expected, highlightsFirst, again);
}

/**
 * Tells the list of an input that an Enter, or an edit of an Autocomplete's text, waits behind the keys it holds, so the keys run
 * although the focus leaves the input.
 * @param element The input with an attached reference list handle.
 */
export function keepHeldKeys(element: Element): void {
  (element as AttachedElement)[heldKeysKeep]?.();
}

/**
 * Drops the keys the list of an input holds, and an Enter that waits behind them. A close that waits for that Enter, as the focus has
 * left the input, comes at once.
 * @param element The input with an attached reference list handle.
 */
export function dropListKeys(element: Element): void {
  (element as AttachedElement)[heldKeysDrop]?.();
}

/**
 * Lets an input put a close of its list's popup behind the keys that wait at the input itself, for the Enter among them that was
 * pressed before the focus left.
 * @param element The input with a reference list handle.
 * @param wait Takes the close and tells whether it waits; `null` ends it.
 */
export function setCloseBehindOwnKeys(element: Element, wait: ((close: () => void) => boolean) | null): void {
  if (wait === null) {
    delete (element as AttachedElement)[ownKeysClose];
  } else {
    (element as AttachedElement)[ownKeysClose] = wait;
  }
}

/**
 * Lets an input put the highlight the pointer moves in its list behind the keys that wait at the input itself.
 * @param element The input with a reference list handle.
 * @param wait Takes what moves the highlight, and whether the pointer moved or only the items did under it, and tells whether it waits;
 * `null` ends it.
 */
export function setPointerBehindOwnKeys(element: Element, wait: ((highlight: () => void, moved: boolean) => boolean) | null): void {
  if (wait === null) {
    delete (element as AttachedElement)[ownKeysPointer];
  } else {
    (element as AttachedElement)[ownKeysPointer] = wait;
  }
}

/** The first placement of an open, which can highlight the list's first item (SEL-POS-10). */
export interface ListPlacement {
  /** Whether the placement is still to come: the list then holds its keys while no item is highlighted or selected. */
  readonly awaited: () => boolean;
  /** Whether the placement made the first item the highlighted one, and the list has not taken that yet. */
  highlightsFirst: boolean;
}

/**
 * Lets the first placement of an open decide where the keys of the list inside the element start.
 * @param element An element around the list, its Positioner.
 * @param placement The placement; `null` ends it.
 */
export function setListPlacement(element: Element, placement: ListPlacement | null): void {
  if (placement === null) {
    delete (element as AttachedElement)[listPlacement];
  } else {
    (element as AttachedElement)[listPlacement] = placement;
  }
}

/**
 * Tells the list whose floating handle is attached to the element that its open is placed, or won't be: it takes the highlight of the
 * placement and runs the keys it held for it.
 * @param element The list's floating element.
 */
export function endListPlacement(element: Element | null): void {
  (element as AttachedElement | null)?.[listPlacementEnd]?.();
}

/**
 * Clears the highlight of the list whose handle is attached to the element, as the consumer setting the active index to
 * `null` does: the highlight is written and reported, and the navigation cursor follows only the effect's own reset (the
 * cursor stays while an item is selected). Nothing is reported when no item is highlighted.
 * @param element An element with an attached list handle, such as the list's floating element.
 * @param event The event that asked: one is a user's act; none is a programmatic clear.
 * @returns `true` when a highlight was cleared.
 */
export function clearListHighlight(element: Element | null | undefined, event: Event | undefined): boolean {
  const clear = (element as AttachedElement | null | undefined)?.[listHighlightClear];
  return clear ? clear(event) : false;
}

// CMP-ALG-20 (useListNavigation.ts:59-100), exported for Menu's filter keydown (fact sheet A contradiction 8).
/**
 * Determines whether a key moves along a list's orientation.
 * @param key The key.
 * @param orientation The orientation; absent for both axes.
 * @returns `true` for the arrow keys of the orientation's axis.
 */
export function isMainOrientationKey(key: string, orientation: Orientation | undefined): boolean {
  const vertical = key === ARROW_UP || key === ARROW_DOWN;
  const horizontal = key === ARROW_LEFT || key === ARROW_RIGHT;
  return doSwitch(orientation, vertical, horizontal);
}

/**
 * Determines whether a key moves towards a list's end, or is Enter, Space or the empty key.
 * @param key The key.
 * @param orientation The orientation; absent for both axes.
 * @param rtl Whether the reading direction is right to left.
 * @returns `true` for ArrowDown, the forward horizontal arrow, Enter, Space and `''`.
 */
export function isMainOrientationToEndKey(key: string, orientation: Orientation | undefined, rtl: boolean): boolean {
  const vertical = key === ARROW_DOWN;
  const horizontal = rtl ? key === ARROW_LEFT : key === ARROW_RIGHT;
  return doSwitch(orientation, vertical, horizontal) || key === 'Enter' || key === ' ' || key === '';
}

/**
 * Determines whether a key opens a nested list across its parent's orientation.
 * @param key The key.
 * @param orientation The parent's orientation; absent for both axes.
 * @param rtl Whether the reading direction is right to left.
 * @returns `true` for the forward horizontal arrow under a vertical parent, ArrowDown under a horizontal one.
 */
export function isCrossOrientationOpenKey(key: string, orientation: Orientation | undefined, rtl: boolean): boolean {
  const vertical = rtl ? key === ARROW_LEFT : key === ARROW_RIGHT;
  const horizontal = key === ARROW_DOWN;
  return doSwitch(orientation, vertical, horizontal);
}

/**
 * Determines whether a key closes a nested list across its own orientation.
 * @param key The key.
 * @param orientation The nested list's orientation; absent for both axes.
 * @param rtl Whether the reading direction is right to left.
 * @param grid Whether the list is a grid.
 * @returns `true` for the backward horizontal arrow in a vertical list, ArrowUp in a horizontal one, and Escape in a
 * list of both axes or a horizontal grid.
 */
export function isCrossOrientationCloseKey(key: string, orientation: Orientation | undefined, rtl: boolean, grid: boolean): boolean {
  const vertical = rtl ? key === ARROW_RIGHT : key === ARROW_LEFT;
  const horizontal = key === ARROW_UP;
  if (orientation === 'both' || (orientation === 'horizontal' && grid)) {
    return key === ESCAPE;
  }
  return doSwitch(orientation, vertical, horizontal);
}

// The event's own preventDefault and stopPropagation (floating-ui-react/utils/event.ts `stopEvent`).
function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// useListNavigation.ts:36-38: WebKit fires zero-delta moves when the list scrolls under a still pointer (CMP-ALG-29).
function isStationaryWebKitPointer(event: MouseEvent): boolean {
  return platform.engine.webkit && event.movementX === 0 && event.movementY === 0;
}

// floating-ui-react/utils/element.ts `isTypeableCombobox`.
function isTypeableCombobox(element: Element | null | undefined): boolean {
  return element != null && element.getAttribute('role') === 'combobox' && isTypeableElement(element);
}

function setAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) {
    if (element.hasAttribute(name)) {
      element.removeAttribute(name);
    }
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

function resolveById(scopeElement: Element, id: string): HTMLElement | null {
  const scope = scopeElement.getRootNode();
  const found =
    'getElementById' in scope && typeof (scope as Document | ShadowRoot).getElementById === 'function'
      ? (scope as Document | ShadowRoot).getElementById(id)
      : null;
  const element = found ?? ownerDocument(scopeElement).getElementById(id);
  return isHTMLElement(element) ? element : null;
}

/** The items of a popup's list. C# registers them by their ids, so a row without one is the application's own. */
const LIST_ITEMS = '[role="option"][id], [role="gridcell"][id], [role^="menuitem"][id]';

/** The floating handle's half of a list: its element, its registry and its items. */
interface ListFloating {
  readonly element: HTMLElement;
  readonly registry: CompositeRegistry;
  readonly channel: TwinChannel;
  /** Whether the module writes the element's `tabindex` (not a consumer's, not an item registered without one). */
  ownsTabIndex(element: Element): boolean;
  /** The registered id of an item element. */
  idOf(element: Element | null | undefined): string | null;
  /** The indices derived from the items' flags, in the registry's order. */
  derivedDisabledIndices(): number[];
  // CMP-KEY-27.
  /** Runs the floating handle's keydown handling for a keydown a portaled child list handed up. */
  keyDown(event: KeyboardEvent): void;
  /** Whether the list mounts while closed and its family has not applied the handle's first order report yet. */
  awaitsOrder(): boolean;
  /** Whether C# has not taken the last order report yet, on its way or lost with the connection. */
  orderUnderWay(): boolean;
  /** Whether the page shows items C# has still to register. */
  awaitsItems(): boolean;
  /** Counts the items `awaitsItems` waits for as none of the list's: C# has had the time to register its own. */
  passItems(): void;
  /** Whether the list hands the key to the composite around it, a bar's arrow along the bar. */
  relays(event: KeyboardEvent): boolean;
  /** Whether C# registered the item as the trigger of a submenu. */
  opensSubmenu(item: Element): boolean;
  /** Whether a click on an item closes the popup (`CompositeItemRegistration.closesOnClick`), unless the item is disabled. */
  closesOnClick(item: Element): boolean;
  /** Finds the elements of registered items the document has only now (`resolveListItems`). */
  resolveItems(): void;
}

/** A reference or trigger handle's half of a list. */
interface ListReference {
  readonly element: HTMLElement;
  /** Whether the handle is the reference, which carries `aria-activedescendant` under virtual focus. */
  readonly isReference: boolean;
}

/** The typeahead's refs (useTypeahead.ts:57-60) and the typing flag Base UI reports through `onTyping`. */
interface TypeaheadState {
  text: string;
  prevIndex: number | null;
  matchIndex: number | null;
  /** The item the last letter chose on the closed list, while C# has still to answer it; `null` for none. */
  chosen: { readonly index: number; readonly answer: Delivery } | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** When the character that started the timer was pressed. */
  pressedAt: number;
  typing: boolean;
}

/** The refs of one list, shared by its handles. */
interface ListState {
  /** `indexRef`, the cursor; -1 for none. */
  index: number;
  /** Base UI's `activeIndex`: the highlight the module wrote and last reported. */
  activeIndex: number | null;
  /** `keyRef`, the navigation key recorded on the trigger. */
  key: string | null;
  /** The keydown that began on the open list, which can have closed it by the time the trigger's handler runs. */
  keyOnOpenList: KeyboardEvent | null;
  pointerModality: boolean;
  /** Where the pointer moved last in the list. */
  pointerAt: Pick<MouseEvent, 'screenX' | 'screenY'> | null;
  forceSyncFocus: boolean;
  forceScrollIntoView: boolean;
  /** `focusItemOnOpenRef`. */
  focusItemOnOpen: boolean | 'auto';
  /** The open state an `openchange` carries while it is emitted, before the session applies it; `null` otherwise. */
  emittingOpen: boolean | null;
  previousOpen: boolean;
  previousMounted: boolean;
  /** The `focusItemOnOpen` option of the last sync, one of the dependencies of `keyRef`'s reset. */
  previousFocusItemOnOpen: boolean | 'auto';
  cancelQueuedFocus: (() => void) | null;
  /** Whether the highlighted item's focus waits for its frame; one that another queued focus replaced stays set (`isFocusQueued`). */
  focusWaits: boolean;
  /** Whether the list mounted with the open that shows it, and not before. */
  mountedByOpen: boolean;
  /** While the open's own focus is to come, the acts counted at the open; `null` once it came or the open's sync ended (issue 551). */
  openFocusActs: number | null;
  readonly focusFrame: FrameSlot;
  readonly waitFrame: FrameSlot;
  /** The highlight whose item the list has not registered yet, and what ends the wait for it (`awaitItem`). */
  awaitedIndex: number | null;
  stopAwaitingItem: (() => void) | null;
  // CMP-ALG-24's dated note.
  /** Stops the wait for a hidden list to show; `null` while none runs. */
  stopWaitForShow: (() => void) | null;
  /** Stops the wait for the batches of a close and of the open behind it (`watchReopen`); `null` while none runs. */
  stopReopenWatch: (() => void) | null;
  /** The list's own focus, while it waits for the same batches. */
  focusBehindReopen: (() => void) | null;
  floating: ListFloating | null;
  references: Set<ListReference>;
  /** Every live handle of the list, the most recent last. */
  handles: Set<ListHandle>;
  /** The revision of the last C# highlight request applied. */
  appliedRevision: number;
  /**
   * The number of the list's last user-origin highlight in the module-wide act sequence, 0 before any: decision 6's acts
   * (MNU-STA-19, CMP-STA-32; issue 271).
   */
  acts: number;
  /** Whether the focus went outside the list since its last highlight, into a submenu for one. */
  focusLeft: boolean;
  /** The keys a reference held while the list's floating handle had not attached, in the order they were pressed. */
  heldKeys: HeldKey[];
  /** The open state the held keys were pressed under: a change of it drops them. */
  heldOpen: boolean;
  /** Ends the bound on the held keys' wait (`boundHeldKeys`), running while any key is held; `null` otherwise. */
  heldBound: (() => void) | null;
  /** Ends the bound on the mark of where the user took the focus (`noteMovedOn`); `null` without one. */
  movedOnBound: (() => void) | null;
  /** How many of the held keys the last Enter, or Space on an item, ends: it runs an item, so leaving the list keeps them. */
  heldForEnter: number;
  /** Whether the keys held for a typed open start at the first item, which the list highlights by itself. */
  heldFromFirst: boolean;
  /** Whether the held keys wait for C#'s answer to the typed text their list opens for. */
  heldForText: boolean;
  /** The submenu trigger the held keys wait for, as its own list handle has not attached; `null` while they wait for none. */
  heldForTrigger: AttachedElement | null;
  /** The initial sync of the open that waits for the list (a frame, or the batch that shows it); `null` while none waits. */
  initialSync: object | null;
  /** A virtualized list's elements padded to its item count, with the registry rebuild they were built from. */
  paddedElements: { readonly registry: CompositeRegistry; readonly revision: number; readonly elements: Array<HTMLElement | null> } | null;
  /** The highlight last reported, so a report goes out once per change; `undefined` before any. */
  reportedIndex: number | null | undefined;
  /** The item element of the highlight last reported, as an index can come to point at another element. */
  reportedElement: Element | null;
  /** The elements that carry the `aria-activedescendant` the module wrote under virtual focus. */
  readonly descendantTargets: Set<Element>;
  readonly typeahead: TypeaheadState;
  readonly onOpenChange: (details: SessionOpenChangeDetails) => void;
  readonly onOpenDeclined: (lost?: boolean) => void;
  /** Runs the keys that waited for the popup's focus manager. */
  readonly onFocusManaged: () => void;
  /** The element the highlight was last written on, for an item change's comparison (itemsChangeHighlight). */
  highlightedItem: HTMLElement | null;
  /**
   * Whether the highlight was committed while the registry still held removed elements: C#'s registration of the rendered
   * items lands after the batch that rendered them, so its index is the previous registry's (issue 261). Its report waits
   * for the publication that catches up.
   */
  staleHighlight: boolean;
  /**
   * The highlights committed while the registry was stale, in order, each reported once the registry has caught up (ADR 04
   * Amendments 2026-12-03): Base UI calls onItemHighlighted on every keyboard move.
   */
  staleMoves: StaleMove[];
}

/** A highlight committed while the registry was stale (`ListState.staleMoves`). */
interface StaleMove {
  /** The index, the previous registry's. */
  readonly index: number | null;
  /** The element at the index then, which the index follows to its new one; `null` for a slot the list has not registered. */
  readonly element: HTMLElement | null;
  /** The event that committed it. */
  readonly event: Event | undefined;
  /** Its number in the act sequence (decision 6). */
  readonly act: number;
  /**
   * The revision of the C# request applied when it was committed: a request C# made after it is newer, and C# rejects the
   * move (decision 6's revision rule), as it rejects any report the module made before it had the request.
   */
  readonly revision: number;
}

// ADR 01's row of a popup element the opening render creates (issue 174; the ordered queue of the audit of 2026-12-01).
/** A key a reference held for the list's floating handle, replayed once it attaches. */
interface HeldKey {
  readonly handle: ListHandle;
  readonly event: KeyboardEvent;
  /** The handle's own handling of the key at the replay; `null` when the handle handled it as it was pressed. */
  run: ((event: KeyboardEvent) => void) | null;
  /** Another module's handling of the key on the same element, run after the handle's (Combobox's Enter). */
  readonly followers: Array<(open: boolean) => void>;
  /** Whether the key is a typeahead character, so a Space after it continues its search. */
  readonly typeahead: boolean;
  /** Closes the list behind this key: the focus left it. */
  closes?: () => void;
  /** Whether the focus left the closed list behind this character, so the next one starts a search of its own. */
  endsSearch?: boolean;
  /** Whether the focus left the closed list with this Space held, which then opens nothing any more. */
  opensNothing?: boolean;
}

/** One list handle as the shared logic sees it: its element, its channel and its current options. */
interface ListHandle {
  readonly element: HTMLElement;
  readonly channel: TwinChannel;
  readonly session: InteractionSession;
  options(): CompositeOptions;
  list(): CompositeListOptions;
  returnFocusElement(): HTMLElement | null;
}

type ListData = { [LIST_STATE]?: ListState };

// CMP §8: read at event time.
/** Base UI's `open`: the session's committed state, or the one its `openchange` is emitting, read at event time. */
function isOpen(state: ListState, session: InteractionSession): boolean {
  return state.emittingOpen ?? session.open;
}

function listStateOf(session: InteractionSession): ListState | undefined {
  return (session.dataRef.current as ListData)[LIST_STATE];
}

/** The list options of any live handle: every handle of one list carries the same options. */
function currentHandle(state: ListState): ListHandle | null {
  let last: ListHandle | null = null;
  for (const handle of state.handles) {
    last = handle;
  }
  return last;
}

function enabledOf(list: CompositeListOptions): boolean {
  return list.enabled !== false;
}

function orientationOf(list: CompositeListOptions): Orientation {
  return list.orientation ?? 'vertical';
}

function selectedIndexOf(list: CompositeListOptions): number | null {
  return list.selectedIndex ?? null;
}

function focusItemOnOpenOf(list: CompositeListOptions): boolean | 'auto' {
  return list.focusItemOnOpen ?? 'auto';
}

function elementsOf(state: ListState): Array<HTMLElement | null> {
  const registry = state.floating?.registry;
  const elements = registry?.elements ?? [];
  // A virtualized list's unrendered indices are empty slots of its full length (CMP-ALG-08's virtualized gaps). The audit of
  // 2026-12-01 (Composite F4): the padded array is built once per registry rebuild and item count, where every call built
  // one of the list's full length (several per key).
  const itemCount = currentHandle(state)?.list().itemCount;
  if (registry == null || itemCount == null || itemCount <= elements.length) {
    return elements;
  }
  const padded = state.paddedElements;
  if (padded !== null && padded.registry === registry && padded.revision === registry.revision && padded.elements.length === itemCount) {
    return padded.elements;
  }
  const next = Array.from({ length: itemCount }, (_, index) => elements[index] ?? null);
  state.paddedElements = { registry, revision: registry.revision, elements: next };
  return next;
}

// CMP-ALG-13 (M5 track 1; floating-ui-react/hooks/gridNavigation.ts:17-47): the popup grid's navigator, uniform 1x1
// cells, `cols` 2 unless the caller binds another count.
/**
 * Computes the index a grid key moves a popup list's highlight to.
 * @param event The keydown; a key the grid handles is prevented and stopped.
 * @param prevIndex The cursor.
 * @param list The elements array.
 * @param orientation The list's orientation.
 * @param loopFocus Whether a step past either end wraps.
 * @param rtl Whether the reading direction is right to left.
 * @param disabledIndices The indices to skip.
 * @param minIndex The first navigable index.
 * @param maxIndex The last navigable index.
 * @param cols The number of columns; 2 by default.
 * @returns The index, or `undefined` for none (an out-of-bounds result).
 */
export function gridNavigation(
  event: KeyboardEvent,
  prevIndex: number,
  list: ReadonlyArray<HTMLElement | null | undefined>,
  orientation: Orientation,
  loopFocus: boolean,
  rtl: boolean,
  disabledIndices: DisabledIndices | undefined,
  minIndex: number,
  maxIndex: number,
  cols = 2,
): number | undefined {
  const nextIndex = getGridNavigatedIndex(list, {
    event,
    orientation,
    loopFocus,
    rtl,
    cols,
    disabledIndices,
    minIndex,
    maxIndex,
    // CMP-EDGE-17: an out-of-range previous index falls back to the first enabled item.
    prevIndex: prevIndex > maxIndex ? minIndex : prevIndex,
    stopEvent: true,
  });

  // `getGridNavigatedIndex` can return an out-of-bounds sentinel (e.g. `-1` when there is no previous item to move from);
  // surface that as `undefined` so the caller treats it as "no navigation" rather than highlighting index `-1`.
  return isIndexOutOfListBounds(list, nextIndex) ? undefined : nextIndex;
}

function disabledIndicesOfList(state: ListState, list: CompositeListOptions): ReadonlyArray<number> | undefined {
  if (list.deriveDisabledIndices) {
    return state.floating?.derivedDisabledIndices() ?? [];
  }
  return list.disabledIndices;
}

/** The reference: the reference handle's element, else the session's reference element. */
function referenceElementOf(state: ListState, session: InteractionSession): Element | null {
  for (const reference of state.references) {
    if (reference.isReference) {
      return reference.element;
    }
  }
  return session.domReferenceElement;
}

// The floating half of the list in the parent popup's session, when that popup has one.
function parentListFloatingOf(session: InteractionSession): ListFloating | null {
  const parentId = session.node.parentId;
  const parent = parentId ? getSession(parentId) : undefined;
  return parent ? (listStateOf(parent)?.floating ?? null) : null;
}

// CMP-STA-41: the parent popup's published orientation, when the options do not name it.
function parentOrientationOf(handle: ListHandle): Orientation | undefined {
  const list = handle.list();
  if (list.parentOrientation) {
    return list.parentOrientation;
  }
  const parentId = handle.session.node.parentId;
  const parent = parentId ? getSession(parentId) : undefined;
  return parent?.dataRef.current.orientation as Orientation | undefined;
}

// The writer of the highlight (ADR 04 Amendments 2026-11-03 (2)): each item's `data-highlighted`, and its `tabindex`
// (`0` on the highlighted item of an open list under DOM focus, `-1` elsewhere; into a non-modal portal's `data-tabindex`
// stash while it carries one), and under virtual focus `aria-activedescendant` from the active item's own id on the
// reference and, unless the reference is a typeable combobox, on the floating element (CMP-ARIA-01, CMP-ARIA-02).
function writeHighlight(state: ListState, handle: ListHandle): void {
  const list = handle.list();
  const virtual = list.virtual === true;
  const enabled = enabledOf(list);
  const floating = state.floating;
  if (floating) {
    state.highlightedItem = enabled && state.activeIndex !== null ? (floating.registry.elements[state.activeIndex] ?? null) : null;
    floating.registry.elements.forEach((element, index) => {
      if (!element) {
        return;
      }
      const highlighted = enabled && index === state.activeIndex;
      setAttribute(element, 'data-highlighted', highlighted ? '' : null);
      if (!floating.ownsTabIndex(element)) {
        return;
      }
      const value = !virtual && isOpen(state, handle.session) && highlighted ? '0' : '-1';
      setAttribute(element, element.hasAttribute('data-tabindex') ? 'data-tabindex' : 'tabindex', value);
    });
  }
  // CMP-ARIA-01, CMP-ARIA-02: the attribute exists only under virtual focus. React drops the prop when it no longer
  // applies, so the module removes what it wrote from an element it no longer targets (DOM focus, another reference, an
  // unmounted floating element), and never touches the attribute of an element it did not write.
  const targets = new Map<Element, string | null>();
  if (virtual) {
    const active = state.activeIndex != null ? elementsOf(state)[state.activeIndex] : null;
    const descendant = enabled && isOpen(state, handle.session) && active?.id ? active.id : null;
    const reference = referenceElementOf(state, handle.session);
    if (reference) {
      targets.set(reference, descendant);
    }
    if (floating && list.floatingActiveDescendant !== false) {
      targets.set(floating.element, isTypeableCombobox(reference) ? null : descendant);
    }
  }
  for (const element of state.descendantTargets) {
    if (!targets.has(element)) {
      setAttribute(element, 'aria-activedescendant', null);
      state.descendantTargets.delete(element);
    }
  }
  targets.forEach((value, element) => {
    setAttribute(element, 'aria-activedescendant', value);
    if (value === null) {
      state.descendantTargets.delete(element);
    } else {
      state.descendantTargets.add(element);
    }
  });
}

// CMP-EVT-04 as a report: once per change of the highlight, with the C# revision applied. MenuRoot.tsx:574-592: a change
// is of the index or of the element at it, which a registry publication can move while the index stays (MNU-EVT-11); an
// item removed in this commit stays registered until the publication that calls back here.
function reportHighlight(state: ListState, handle: ListHandle, event: Event | undefined): void {
  // ADR 16: the common path (no move waiting) builds the one payload it sends, as before the queue.
  const report = highlightReport(state, event);
  if (report !== null) {
    (state.floating?.channel ?? handle.channel).report(LIST_HIGHLIGHT_REPORT, report);
  }
}

// The report of the current highlight, or `null` when it was reported already or its element has left the document.
function highlightReport(state: ListState, event: Event | undefined): CompositeListHighlightReport | null {
  const element = state.activeIndex != null ? (elementsOf(state)[state.activeIndex] ?? null) : null;
  if ((state.activeIndex === state.reportedIndex && element === state.reportedElement) || element?.isConnected === false) {
    return null;
  }
  state.reportedIndex = state.activeIndex;
  state.reportedElement = element;
  return moveReport(state, state.activeIndex, element, event, state.acts, state.appliedRevision);
}

function moveReport(
  state: ListState,
  index: number | null,
  element: HTMLElement | null,
  event: Event | undefined,
  act: number,
  revision: number,
): CompositeListHighlightReport {
  // Design point 9 (a) of M5 track 6 (settled by the orchestrator 2026-11-04): the registry's label, resolved on every
  // rebuild (CMP-STA-06/07), sent only for a highlighted item that has one.
  const label = index != null ? state.floating?.registry.labels[index] : null;
  return {
    index,
    itemId: state.floating?.idOf(element) ?? null,
    event: event ? eventInfo(event) : null,
    revision,
    act,
    ...(label != null ? { label } : {}),
  };
}

// ADR 04 Amendments 2026-12-03: one message whatever the number of moves; several go as their array, in order, which C#
// raises one by one (CompositeTwin.OnListHighlight). `moves` is the caller's own array, so the current highlight joins it.
function sendHighlights(state: ListState, handle: ListHandle, moves: CompositeListHighlightReport[], current: CompositeListHighlightReport | null): void {
  if (current !== null) {
    moves.push(current);
  }
  if (moves.length > 0) {
    (state.floating?.channel ?? handle.channel).report(LIST_HIGHLIGHT_REPORT, moves.length === 1 ? moves[0] : moves);
  }
}

// The review of the move queue (2026-12-03, item 1): the moves belong to the open list they were made in. A close, the
// list's unmount or a new floating list drops them: Base UI reported them while the list was open, and reported after,
// C# would raise OnItemHighlighted on a closed list.
function dropStaleMoves(state: ListState): void {
  if (state.staleMoves.length > 0) {
    state.staleMoves.length = 0;
  }
}

// The reports of moves committed while the registry was stale: each follows its element to the element's new index (the
// index Base UI's key would have computed against its committed list), or keeps its index for a slot the list has not
// registered (a virtualized list's logical index); a move to an element the registry no longer holds is dropped, as Base
// UI's key never reached it. The last one sent becomes the reported highlight the current one is compared with.
// The review of 2026-12-03: the registry's own index (a map read), not a scan per move; a slot that has rendered since
// (item 4) names its item, so C#'s mirror does not see the highlight leave every item meanwhile; a move whose element
// left the list (item 5) is dropped, its own report included when it is the last, and the current highlight is then
// reported with no event, as Base UI's item change reports the item now at the index (AriaCombobox.tsx:1198-1227).
function staleMoveReports(state: ListState, registry: CompositeRegistry, moves: readonly StaleMove[]): CompositeListHighlightReport[] {
  const reports: CompositeListHighlightReport[] = [];
  for (const move of moves) {
    let element = move.element;
    let index: number | null;
    if (element === null) {
      index = move.index;
      const rendered = index === null ? null : (elementsOf(state)[index] ?? null);
      element = rendered?.isConnected === true ? rendered : null;
    } else {
      index = registry.indexOf(element);
      if (index === -1) {
        continue;
      }
    }
    reports.push(moveReport(state, index, element, move.event, move.act, move.revision));
    state.reportedIndex = index;
    state.reportedElement = element;
  }
  return reports;
}

// F1 of PR 183 (settled by the orchestrator 2026-11-04 as (b)): while open, the item the focus moves to and the element
// focus came from, for a focus manager whose handle attaches after this focus moved focus in (FLT-FOC-20's dated note).
// Issue 433: the item is focused here, in its frame, and marked only when the focus landed on it, so a focus that
// replaced this one (the page keeps one pending) or an item that took no focus leaves no mark.
function focusAndMark(state: ListState, handle: ListHandle, item: HTMLElement): void {
  const doc = ownerDocument(item);
  const data = handle.session.dataRef.current;
  const previous = data[LIST_OPEN_FOCUS_KEY] as ListOpenFocus | undefined;
  let origin = previous?.origin ?? null;
  if (previous === undefined) {
    const active = activeElement(doc);
    const floating = state.floating?.element ?? handle.session.floatingElement;
    origin = active === null || active === doc.body || contains(floating, active) ? null : active;
  }
  item.focus({ preventScroll: true });
  if (isOpen(state, handle.session) && activeElement(doc) === item) {
    const mark: ListOpenFocus = { element: item, origin };
    data[LIST_OPEN_FOCUS_KEY] = mark;
    // The popup's focus manager records the origin as it attaches, but the page's first popup can close before its module
    // has loaded. A dialog its item opened then still finds the trigger to return the focus to.
    if (previous === undefined) {
      addPreviouslyFocusedElement(origin);
    }
  }
}

// Issue 433: the mark belongs to one open of the mounted list. A close a controlled consumer commits reaches the session as
// its render's state without an `openchange`, so the close's sync is not the only place the mark is cleared.
function clearOpenFocus(session: InteractionSession): void {
  delete session.dataRef.current[LIST_OPEN_FOCUS_KEY];
  delete session.dataRef.current[LIST_QUEUED_FOCUS_KEY];
}

// Where the user took the focus while the list's open awaited C#: neither the list nor its focus manager takes it from there.
// The mark outlasts a server that is seconds behind, and the attaches that follow the open once it answers again.
function noteMovedOn(state: ListState, handle: ListHandle, to: Element, follows = false): void {
  const data = handle.session.dataRef.current;
  const mark: ListMovedOn = { to, follows };
  data[LIST_MOVED_ON_KEY] = mark;
  state.movedOnBound?.();
  state.movedOnBound = handle.channel.whenAnswering(() => {
    state.movedOnBound = handle.channel.whenAnswering(() => {
      state.movedOnBound = null;
      if (data[LIST_MOVED_ON_KEY] === mark) {
        delete data[LIST_MOVED_ON_KEY];
      }
    });
  });
}

// Issue 551 (the owner's decision of 2026-12-19: follow Base UI): the open's item focus of a list mounted before the open is
// queued in Base UI's commit, before the popup's initial focus, which takes its place. Where that focus was queued first (the
// session hears the open after its render, on Server), the list's gives way to it: to a target the popup named, or to an
// element other than the items. Asked once per open, by its first item focus; a key pressed since the open is the user's.
function yieldsToInitialFocus(state: ListState, data: SessionData): boolean {
  const opening = state.openFocusActs !== null && state.openFocusActs === state.acts;
  state.openFocusActs = null;
  const initial = data[POPUP_INITIAL_FOCUS_KEY] as PopupInitialFocus | undefined;
  return opening && !state.mountedByOpen && initial !== undefined && (initial.custom || !elementsOf(state).includes(initial.element as HTMLElement));
}

// ADR 04 Amendments 2026-12-24, "a list that is about to close takes no focus": Base UI has closed the list by then. On Server its open can
// come with the close on its way: the focus that would enter it waits for C#'s answer, as the popup's initial focus does
// (`focus-manager`), and moves only if the list stays and nothing has moved it meanwhile. So does the focus of a list opened again
// before the page has shown the end of its closing (`watchReopen`).
function awaitsStay(state: ListState, handle: ListHandle, item: HTMLElement): boolean {
  const { session } = handle;
  const doc = ownerDocument(item);
  const from = activeElement(doc);
  if (contains(state.floating?.element ?? null, from)) {
    return false;
  }
  // C#'s close came before the frame.
  if (!isOpen(state, session)) {
    return true;
  }
  const land = (): void => {
    if (item.isConnected && isOpen(state, session) && activeElement(doc) === from && !hasMovedOn(session)) {
      focusAndMark(state, handle, item);
    }
  };
  if (isSessionCloseInFlight(session)) {
    const stop = subscribeCloseSettled(session, () => {
      if (!isSessionCloseInFlight(session)) {
        stop();
        land();
      }
    });
    return true;
  }
  if (state.stopReopenWatch !== null) {
    state.focusBehindReopen = land;
    return true;
  }
  // ADR 04 Amendments 2026-12-25, "a list opened again as its closing ends": the popup is still `hidden`, and its `transitions` handle
  // shows it in an observer of the open's batch. On WebAssembly the session hears the open in the same task, before that observer.
  if (closest(item, '[hidden]') !== null) {
    queueMicrotask(land);
    return true;
  }
  return false;
}

// useListNavigation.ts:330-371 `focusItem`: the queued focus of CMP-ALG-23/ALG-31 and the scroll of CMP-STA-34.
function focusItem(state: ListState, handle: ListHandle): void {
  state.focusFrame.cancel();
  const virtual = handle.list().virtual === true;
  const data = handle.session.dataRef.current;
  const replaced = state.index >= 0 && yieldsToInitialFocus(state, data);
  const runFocus = (item: HTMLElement): void => {
    if (!virtual && !replaced) {
      // Issue 433: the gate focuses the item itself, so it can mark only a focus that landed; `enqueueFocus` then focuses
      // nothing more.
      const shouldFocus = (): boolean => {
        state.focusWaits = false;
        delete data[LIST_QUEUED_FOCUS_KEY];
        if (!hasMovedOn(handle.session) && !awaitsStay(state, handle, item)) {
          focusAndMark(state, handle, item);
        }
        return false;
      };
      state.focusWaits = true;
      if (state.mountedByOpen) {
        data[LIST_QUEUED_FOCUS_KEY] = true;
      }
      state.cancelQueuedFocus = enqueueFocus(item, { sync: state.forceSyncFocus, preventScroll: true, shouldFocus });
    }
  };
  const initialItem = elementsOf(state)[state.index];
  const forceScrollIntoView = state.forceScrollIntoView;
  if (initialItem) {
    runFocus(initialItem);
  }
  const run = (): void => {
    const waitedItem = elementsOf(state)[state.index] || initialItem;
    if (!waitedItem) {
      return;
    }
    if (!initialItem) {
      runFocus(waitedItem);
    }
    if (forceScrollIntoView || !state.pointerModality) {
      waitedItem.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };
  if (state.forceSyncFocus) {
    run();
  } else {
    state.focusFrame.request(run);
  }
}

// The consumer's `activeIndex` update and the effect that follows it (useListNavigation.ts:405-477): the module is
// Base UI's consumer, so a change of the highlight is written, reported and synchronized with the focus in one task.
// Decision 6's acts are numbered from one sequence for the whole module (PR 348's verification, 2026-11-24): a list attached
// again starts a new list state, while C# keeps the highest act it received, so a new state's acts must still come after
// every earlier one for an older request to lose to them.
let actSequence = 0;

function commitHighlight(state: ListState, handle: ListHandle, next: number | null, event: Event | undefined): void {
  if (next === state.activeIndex) {
    return;
  }
  state.activeIndex = next;
  state.focusLeft = false;
  // Decision 6's revision rule (ADR 04 Amendments 2026-11-18; MNU-STA-19, issue 271): a highlight an event commits is an act,
  // counted here, where it takes effect, since its report can wait for the registry (below); every report carries the
  // count, and C# stamps the highest it received on its next highlight request.
  if (event !== undefined) {
    actSequence += 1;
    state.acts = actSequence;
  }
  // A move made while earlier ones wait for the registry waits behind them, a cleared highlight too, so the reports keep
  // the keys' order (ADR 04 Amendments 2026-12-03).
  const removed = state.floating !== null && hasRemovedElements(state.floating.registry.elements);
  state.staleHighlight = removed && (next !== null || state.staleMoves.length > 0);
  writeHighlight(state, handle);
  if (state.staleHighlight) {
    // The index is the previous registry's: C# would read it against the rendered items (an index past their end is
    // cleared there, AriaCombobox.tsx:1209-1212), so the report goes out once the registry has caught up. Every move made
    // meanwhile is kept, in order, and reported then (ADR 04 Amendments 2026-12-03).
    const elements = elementsOf(state);
    // The review of 2026-12-03, item 1: at most one move per item of the list; more in one stale window means the keys went
    // round the whole list, and the oldest is dropped, which bounds the queue and its one message.
    if (state.staleMoves.length >= Math.max(1, elements.length)) {
      state.staleMoves.shift();
    }
    state.staleMoves.push({ index: next, element: next === null ? null : (elements[next] ?? null), event, act: state.acts, revision: state.appliedRevision });
  } else if (state.staleMoves.length === 0 || state.floating === null) {
    dropStaleMoves(state);
    reportHighlight(state, handle, event);
  } else {
    // Moves still queued when the registry no longer holds a removed element without having published (the elements
    // came back) go out first, in order.
    const queued = staleMoveReports(state, state.floating.registry, state.staleMoves);
    state.staleMoves.length = 0;
    sendHighlights(state, handle, queued, highlightReport(state, event));
  }
  syncActiveIndex(state, handle, next);
}

// Whether a registry still holds an element the DOM no longer has: on Server, between the batch that removed it and the
// registration update that follows a round trip later.
function hasRemovedElements(elements: ReadonlyArray<HTMLElement | null | undefined>): boolean {
  return elements.some((element) => element != null && !element.isConnected);
}

// `onNavigate`: the cursor proposed as the highlight.
function navigateTo(state: ListState, handle: ListHandle, event?: Event): void {
  commitHighlight(state, handle, state.index === -1 ? null : state.index, event);
}

// CMP-ALG-24's dated note (M5 track 6, MNU-FOC-03): a kept-mounted list's handle is attached before the open, and the
// relay reaches it before the batch that shows the popup (ADR 01's commit path), where Base UI's effect runs after the
// commit. While the session stays open, the wait ends with the batch that shows the list: C# renders the attributes that
// hide it on the list or an ancestor (a closed Positioner's `hidden`), so an attribute change there is where visibility
// can change. The observer runs in the microtask after the batch, before paint; a close or a later wait stops it.
function waitForShow(state: ListState, handle: ListHandle, element: Element, shown: () => boolean, then: () => void): void {
  state.stopWaitForShow?.();
  const observer = new MutationObserver(() => {
    if (!isOpen(state, handle.session) || state.floating?.element !== element) {
      stop();
    } else if (shown()) {
      stop();
      then();
    }
  });
  const stop = () => {
    observer.disconnect();
    if (state.stopWaitForShow === stop) {
      state.stopWaitForShow = null;
    }
  };
  for (let node: Node | null = element; node !== null; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
    if (node instanceof Element) {
      observer.observe(node, { attributes: true });
    }
  }
  state.stopWaitForShow = stop;
}

// useListNavigation.ts:407-477 for one value of `activeIndex`: the item focus while open, and the initial sync.
function syncActiveIndex(state: ListState, handle: ListHandle, activeIndex: number | null): void {
  const list = handle.list();
  endAwaitingItem(state);
  if (!enabledOf(list)) {
    return;
  }
  if (!isOpen(state, handle.session)) {
    state.forceSyncFocus = false;
    return;
  }
  if (!state.floating) {
    return;
  }
  const elements = elementsOf(state);
  if (activeIndex == null) {
    state.forceSyncFocus = false;
    if (selectedIndexOf(list) != null) {
      return;
    }
    // Reset while the floating element was open (the list changed).
    if (state.previousMounted) {
      state.index = -1;
      focusItem(state, handle);
    }
    // CMP-STA-37, CMP-ALG-24: the initial sync, after the list has a first element.
    const focusOnOpen = state.focusItemOnOpen;
    if ((!state.previousOpen || !state.previousMounted) && focusOnOpen && (state.key != null || (focusOnOpen === true && state.key == null))) {
      let runs = 0;
      // The keys held for the list replay after this sync, as Base UI's keys follow the open's commit; while it waits for
      // the list, the replay waits with it.
      const sync = {};
      let waited = state.initialSync !== null;
      state.initialSync = sync;
      const done = (): void => {
        if (state.initialSync === sync) {
          state.initialSync = null;
          // A sync that waited for nothing is followed by its caller's replay. A key that ran inside it, the arrow that leaves for
          // the trigger, had the open's first highlight and its queued focus made again.
          if (waited) {
            replayHeldKeys(state, handle.session);
          }
        }
      };
      const waitForListPopulated = (): void => {
        if (state.initialSync !== sync) {
          return;
        }
        if (elementsOf(state)[0] == null) {
          // Before paint if possible, then one frame; no more than that (CMP-FOC-09: give up silently).
          if (runs < 2) {
            if (runs) {
              state.waitFrame.request(waitForListPopulated);
            } else {
              queueMicrotask(waitForListPopulated);
            }
          } else {
            done();
          }
          runs += 1;
          return;
        }
        // The search below skips invisible items, so a hidden list waits for the batch that shows it (waitForShow). A selected
        // index that arrived during a wait has the highlight, as it has when it is there from the start.
        if (!isOpen(state, handle.session) || selectedIndexOf(handle.list()) != null) {
          done();
          return;
        }
        const list = state.floating?.element;
        if (list && !isElementVisible(list)) {
          waitForShow(state, handle, list, () => isElementVisible(list), waitForListPopulated);
          return;
        }
        const current = handle.list();
        const rtl = current.rtl === true;
        // `disabledIndices` is deliberately left out, so DOM-disabled items are skipped on open (mui/base-ui#2604).
        state.index =
          state.key == null || isMainOrientationToEndKey(state.key, current.triggerOrientation ?? orientationOf(current), rtl) || current.nested
            ? getMinListIndex(elementsOf(state))
            : getMaxListIndex(elementsOf(state));
        state.key = null;
        navigateTo(state, handle);
        done();
      };
      waitForListPopulated();
      waited = true;
    }
  } else if (!isIndexOutOfListBounds(elements, activeIndex)) {
    state.index = activeIndex;
    focusItem(state, handle);
    state.forceScrollIntoView = false;
  } else {
    awaitItem(state, handle, activeIndex);
  }
}

/** How long the items of the render a highlight came with take to register on WebAssembly, at most. */
const ITEM_WAIT_MS = 200;

// ADR 04 Amendments 2026-12-31, "a highlight that comes before its item": Base UI's highlight and the items of its render are one commit. Here
// the highlight can reach the list before those items have registered, on Server a round trip before. An index past the end of the items that
// C# rendered stays unfollowed, whatever is added later.
function awaitItem(state: ListState, handle: ListHandle, index: number): void {
  state.awaitedIndex = index;
  const end = (): void => endAwaitingItem(state);
  if (handle.channel.synchronous) {
    const timer = setTimeout(end, ITEM_WAIT_MS);
    state.stopAwaitingItem = () => clearTimeout(timer);
  } else {
    state.stopAwaitingItem = handle.channel.whenAnswering(end, true);
  }
}

function endAwaitingItem(state: ListState): void {
  state.stopAwaitingItem?.();
  state.stopAwaitingItem = null;
  state.awaitedIndex = null;
}

// The effects that follow an open change or the floating element's mount or unmount (useListNavigation.ts:374-547).
function syncOpenAndMount(state: ListState, handle: ListHandle): void {
  const list = handle.list();
  const open = isOpen(state, handle.session);
  const mounted = state.floating !== null;
  const renderedActiveIndex = state.activeIndex;
  // The review of 2026-12-03, item 1: a close or an unmount drops the moves waiting for the registry, before its reset.
  if (!open || !mounted) {
    dropStaleMoves(state);
  }
  // :374-376, CMP-STA-41
  handle.session.dataRef.current.orientation = orientationOf(list);
  // :378-387, CMP-STA-38: Base UI's effect runs when `open` or `focusItemOnOpen` changes, so a sync while the list stays
  // closed (a close's unmount that lands after the next opening key) keeps the key and the trigger's focus-on-open value.
  // The value a menu's earlier open had can go with that unmount: the key belongs to the open that awaits C#. So does what a virtual click
  // that asked for it says of the first item, when the close commits behind it.
  const focusItemOnOpen = focusItemOnOpenOf(list);
  if (open !== state.previousOpen || focusItemOnOpen !== state.previousFocusItemOnOpen) {
    if (!open && (open !== state.previousOpen || openingTriggerOf(handle.session) === null)) {
      state.key = null;
    }
    if (!open || focusItemOnOpen !== 'auto') {
      state.focusItemOnOpen = open ? focusItemOnOpen && !isFocusOnOpenOver(handle, focusItemOnOpen) : focusItemOnOpenBehindClick(handle.session, list);
    }
  }
  state.previousFocusItemOnOpen = focusItemOnOpen;
  const movedOn = handle.session.dataRef.current[LIST_MOVED_ON_KEY] as ListMovedOn | undefined;
  if (movedOn && open !== state.previousOpen) {
    if (!open) {
      // The popup is on the page until the close's batch, and its focus manager reads the mark until then.
      movedOn.closed = true;
    } else if (movedOn.closed) {
      delete handle.session.dataRef.current[LIST_MOVED_ON_KEY];
    }
  }
  if (!open) {
    clearOpenFocus(handle.session);
    // A close ends a wait to show (CMP-ALG-24's dated note), so the open it belonged to runs no search later.
    state.stopWaitForShow?.();
    state.stopReopenWatch?.();
  }
  // A close or an unmount ends the initial sync that waited for the list, and the held keys' wait for it.
  if (!open || !mounted) {
    state.initialSync = null;
  }
  // Base UI's open focuses what it queued last: the item of a list that mounts with the open, the popup's initial focus
  // over a list that was there before (FLT-FOC-06's notes of 2026-11-30 and 2026-12-17).
  state.mountedByOpen = open && (!state.previousMounted || (state.previousOpen && state.mountedByOpen));
  if (open && !state.previousOpen) {
    state.openFocusActs = state.acts;
    watchReopen(state, handle);
  }
  if (enabledOf(list)) {
    // :389-403, CMP-STA-33
    const selectedIndex = selectedIndexOf(list);
    if (open && mounted) {
      state.index = selectedIndex ?? -1;
      if (state.focusItemOnOpen && selectedIndex != null) {
        state.forceScrollIntoView = true;
        navigateTo(state, handle);
      }
    } else if (state.previousMounted) {
      state.index = -1;
      if (list.retainHighlightWhileClosing !== true) {
        navigateTo(state, handle);
      }
    }
    // :407-477 with the highlight of the render that opened or mounted the list.
    syncActiveIndex(state, handle, renderedActiveIndex);
  }
  // :481-503, CMP-FOC-08: a nested child whose floating element unmounted focuses its parent's, so the arrow keys work
  // after the pointer leaves the child.
  if (enabledOf(list) && !mounted && list.virtual !== true && state.previousMounted) {
    const parentId = handle.session.node.parentId;
    const around = parentId ? getSession(parentId) : undefined;
    // Base UI's Dialog joins no popup tree, so a list in a dialog has no parent there (the scenario suite, 2026-12-15).
    const parent = around && !isDialogSession(around) ? around.floatingElement : null;
    const nodes = handle.session.tree.nodesRef.current;
    const focused = activeElement(ownerDocument(handle.session.domReferenceElement ?? parent ?? null));
    const treeContainsFocus = nodes.some((node) => node.context?.elements?.floating != null && contains(node.context.elements.floating, focused));
    if (parent && !treeContainsFocus && state.pointerModality) {
      parent.focus({ preventScroll: true });
    }
  }
  // :505-508
  state.previousOpen = open;
  state.previousMounted = mounted;
  // An initial sync that waits for the list brings the open's focus later; otherwise the open's sync has brought it.
  if (state.initialSync === null) {
    state.openFocusActs = null;
  }
  writeHighlight(state, handle);
  typeaheadOnOpenOrSelectedChange(state, handle);
}

// ADR 04 Amendments 2026-12-25, "a list's keys before its script": the click that opened the popup came before `checkVirtualMouse` could hear it.
function focusItemOnOpenBehindClick(session: InteractionSession, list: CompositeListOptions): boolean | 'auto' {
  const opener = openingEventOf(session);
  const given = focusItemOnOpenOf(list);
  return given === 'auto' && opener?.type === 'click' && isVirtualClick(opener as MouseEvent) ? list.virtual !== true : given;
}

// ADR 04 Amendments 2026-12-26, "a mouse press that opens a filtered menu again": such a menu, the one list under virtual focus that gives the
// value, says that the keyboard opened it. On Server it takes that back a round trip after the close, and the press behind the close has opened
// it by then.
function isFocusOnOpenOver(handle: ListHandle, given: boolean | 'auto'): boolean {
  const opener = given === true && handle.list().virtual === true && !handle.channel.synchronous ? openingEventOf(handle.session) : undefined;
  return (opener?.type === 'click' || opener?.type === 'mousedown') && !isVirtualClick(opener as MouseEvent);
}

function createListState(session: InteractionSession, list: CompositeListOptions): ListState {
  const state: ListState = {
    index: selectedIndexOf(list) ?? -1,
    activeIndex: null,
    highlightedItem: null,
    staleHighlight: false,
    staleMoves: [],
    key: null,
    keyOnOpenList: null,
    pointerModality: true,
    pointerAt: null,
    forceSyncFocus: false,
    forceScrollIntoView: false,
    focusItemOnOpen: focusItemOnOpenBehindClick(session, list),
    emittingOpen: null,
    previousOpen: session.open,
    previousMounted: false,
    previousFocusItemOnOpen: focusItemOnOpenOf(list),
    cancelQueuedFocus: null,
    focusWaits: false,
    mountedByOpen: false,
    openFocusActs: null,
    focusFrame: createFrameSlot(),
    waitFrame: createFrameSlot(),
    awaitedIndex: null,
    stopAwaitingItem: null,
    stopWaitForShow: null,
    stopReopenWatch: null,
    focusBehindReopen: null,
    floating: null,
    references: new Set(),
    handles: new Set(),
    appliedRevision: 0,
    acts: 0,
    focusLeft: false,
    heldKeys: [],
    heldOpen: session.open,
    heldBound: null,
    movedOnBound: null,
    heldForEnter: 0,
    heldFromFirst: false,
    heldForText: false,
    heldForTrigger: null,
    initialSync: null,
    paddedElements: null,
    reportedIndex: null,
    reportedElement: null,
    descendantTargets: new Set(),
    typeahead: { text: '', prevIndex: selectedIndexOf(list) ?? -1, matchIndex: null, chosen: null, timer: null, pressedAt: 0, typing: false },
    // FLT-STA-02: the session emits before it applies the state, so the effects read the emitted value.
    onOpenChange: (details) => {
      // The held keys belong to the open state they were pressed under. A close that comes while C# has a typed text still to
      // answer is an earlier text's, and the keys are for the open that text asks for (the review of 2026-12-17). So are those
      // behind a press that opens the list again, whose earlier close commits now (ADR 04 Amendments 2026-12-24).
      const earlier = !details.open && (state.heldForText || ((session.open || details.closes === true) && openingTriggerOf(session) !== null));
      if (details.open !== state.heldOpen && !earlier) {
        if (!details.open && !session.open && details.closes !== true) {
          // A controlled `Open` the application left closed: no popup closed, the open was refused, as by a cancel. A popup C#
          // opened and closed again before the page heard of either did close, and its keys go with it.
          queueMicrotask(() => state.onOpenDeclined());
        } else {
          dropHeldKeys(state);
        }
      }
      const handle = currentHandle(state);
      if (!handle) {
        return;
      }
      state.emittingOpen = details.open;
      try {
        syncOpenAndMount(state, handle);
      } finally {
        state.emittingOpen = null;
      }
      // The keys pressed while the open awaited C#: a list that was mounted all along is ready with the session's update.
      if (details.open && (state.heldKeys.length > 0 || placementOf(state, handle) !== null)) {
        if (state.heldKeys.length > 0) {
          boundHeldKeys(state, handle);
        }
        queueMicrotask(() => {
          takePlacement(state, handle);
          replayHeldKeys(state, handle.session);
        });
      }
    },
    // The second review of the fixes, 2026-12-16: an application can refuse one open and allow the next. The keys pressed for
    // the refused one act on the closed trigger or input, as they do in Base UI.
    // Not for an open lost with the connection: seconds later they would open the list and choose an item unseen.
    onOpenDeclined: (lost = false) => {
      if (state.heldOpen) {
        const held = state.heldKeys;
        dropHeldKeys(state);
        state.heldOpen = false;
        if (!lost) {
          runKeys(state, session, held, false);
        }
      }
    },
    onFocusManaged: () => queueMicrotask(() => replayHeldKeys(state, session)),
  };
  session.events.on('openchange', state.onOpenChange);
  session.events.on(FOCUS_MANAGED_EVENT, state.onFocusManaged);
  session.events.on(OPEN_DECLINED_EVENT, state.onOpenDeclined);
  (session.dataRef.current as ListData)[LIST_STATE] = state;
  session.dataRef.current[LIST_KEPT_KEYS_KEY] = ((to, close) => closeBehindKeptKeys(state, to, close)) satisfies CloseBehindKeptKeys;
  return state;
}

function releaseListState(state: ListState, session: InteractionSession): void {
  if (state.handles.size > 0) {
    return;
  }
  session.events.off('openchange', state.onOpenChange);
  session.events.off(FOCUS_MANAGED_EVENT, state.onFocusManaged);
  session.events.off(OPEN_DECLINED_EVENT, state.onOpenDeclined);
  state.focusFrame.cancel();
  state.waitFrame.cancel();
  endAwaitingItem(state);
  state.movedOnBound?.();
  dropHeldKeys(state);
  dropStaleMoves(state);
  if (state.typeahead.timer !== null) {
    clearTimeout(state.typeahead.timer);
  }
  state.descendantTargets.clear();
  if ((session.dataRef.current as ListData)[LIST_STATE] === state) {
    delete (session.dataRef.current as ListData)[LIST_STATE];
    delete session.dataRef.current[LIST_KEPT_KEYS_KEY];
  }
}

// A C# highlight request (ADR 04 Amendments 2026-11-03 (2)): applied once per revision, as a consumer's `activeIndex`.
function applyHighlightRequest(state: ListState, handle: ListHandle): void {
  const request = handle.list().highlight;
  if (!request || request.revision <= state.appliedRevision) {
    return;
  }
  state.appliedRevision = request.revision;
  // Issue 267: C# names an index of the items it rendered. An item whose element has left the DOM stays registered until its
  // handle's dispose arrives (Server), so the registry is rebuilt without it first, and the index reaches the rendered item.
  const registry = state.floating?.registry;
  if (registry && hasRemovedElements(registry.elements)) {
    registry.refresh();
  }
  const next = request.index ?? null;
  // Decision 6's revision rule (ADR 04 Amendments 2026-11-18, the class of issue 271; MNU-STA-19): a request C# made before
  // it received the module's last act is older than that act, and loses to it, as Base UI's synchronous reset comes before
  // the key. The module reports its own highlight under the request's revision, so C#'s mirror takes it.
  if (request.act !== undefined && request.act < state.acts) {
    state.reportedIndex = undefined;
    reportHighlight(state, handle, undefined);
    return;
  }
  if (next === state.activeIndex) {
    // The revision moved: report it, so C# knows its request was applied.
    state.reportedIndex = undefined;
    reportHighlight(state, handle, undefined);
    return;
  }
  commitHighlight(state, handle, next, undefined);
}

// ---------------------------------------------------------------------------------------------------------------
// Typeahead (CMP §4.2.5, §4.9, §5.5; useTypeahead.ts), wholly in the module: the buffer, the reset timer, the
// matching and the typing flag, which the floating handle's capture listener reads to prevent Space (design point 2).
// ---------------------------------------------------------------------------------------------------------------

function setTyping(state: ListState, typing: boolean): void {
  state.typeahead.typing = typing;
}

// useTypeahead.ts:183-188 and :206-221: the end of a search, by its reset timer or by focus leaving.
function endTypeaheadSearch(state: ListState): void {
  const t = state.typeahead;
  if (t.timer !== null) {
    clearTimeout(t.timer);
    t.timer = null;
  }
  t.text = '';
  t.prevIndex = t.matchIndex;
  setTyping(state, false);
}

// useTypeahead.ts:223-235, CMP-STA-44: a reset on open, and on a close that has no selected index.
function typeaheadOnOpenOrSelectedChange(state: ListState, handle: ListHandle): void {
  const typeahead = handle.list().typeahead;
  const t = state.typeahead;
  if (!typeahead) {
    return;
  }
  if (!isOpen(state, handle.session) && selectedIndexOf(handle.list()) !== null) {
    return;
  }
  if (t.timer !== null) {
    clearTimeout(t.timer);
    t.timer = null;
  }
  t.matchIndex = null;
  if (t.text !== '') {
    t.text = '';
    setTyping(state, false);
  }
}

// useTypeahead.ts:84-222 (CMP-ALG-25, ALG-26; KEY-35..43; EVT-10, EVT-11).
function typeaheadKeyDown(state: ListState, handle: ListHandle, event: KeyboardEvent): void {
  const list = handle.list();
  const options = list.typeahead;
  if (!options || (options.awaited === true && options.labels == null)) {
    return;
  }
  const t = state.typeahead;
  const elements = state.floating?.registry.elements;
  const listContent: ReadonlyArray<string | null> = options.labels ?? state.floating?.registry.labels ?? [];

  const isItemAvailable = (index: number): boolean => {
    if (options.skip === 'element') {
      const element = elements?.[index];
      return !((element && !isElementVisible(element)) || element?.matches(':disabled'));
    }
    if (options.skip === 'attribute') {
      return !isElementDisabled(elements?.[index] ?? null);
    }
    return true;
  };

  const getMatchingIndex = (content: ReadonlyArray<string | null>, text: string, startIndex = 0): number => {
    if (content.length === 0) {
      return -1;
    }
    const normalizedStartIndex = ((startIndex % content.length) + content.length) % content.length;
    const lowerString = text.toLowerCase();
    for (let offset = 0; offset < content.length; offset += 1) {
      const index = (normalizedStartIndex + offset) % content.length;
      const label = content[index];
      if (!label?.toLowerCase().startsWith(lowerString) || !isItemAvailable(index)) {
        continue;
      }
      return index;
    }
    return -1;
  };

  if (t.text.length > 0 && event.key === ' ') {
    // Space continues the typing session.
    stopEvent(event);
    setTyping(state, true);
  }

  if (t.text.length > 0 && t.text[0] !== ' ') {
    if (getMatchingIndex(listContent, t.text) === -1 && event.key !== ' ') {
      setTyping(state, false);
    }
  }

  if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }

  if (isOpen(state, handle.session) && event.key !== ' ') {
    stopEvent(event);
    setTyping(state, true);
  }

  const selectedIndex = t.chosen?.answer.received === false ? t.chosen.index : selectedIndexOf(list);
  const isNewSession = t.text === '';
  if (isNewSession) {
    t.prevIndex = selectedIndex ?? state.activeIndex ?? -1;
  }

  // Rapid succession of one first letter cycles through its items, unless a label repeats its first letter.
  const allowRapidSuccessionOfFirstLetter = listContent.every((text, index) =>
    text && isItemAvailable(index) ? text[0]?.toLowerCase() !== text[1]?.toLowerCase() : true,
  );
  if (allowRapidSuccessionOfFirstLetter && t.text === event.key) {
    t.text = '';
    t.prevIndex = t.matchIndex;
  }

  t.text += event.key;
  if (t.timer !== null) {
    clearTimeout(t.timer);
  }
  // A character the list held has used up some of its time.
  t.pressedAt = pressedAtOf(event);
  const now = performance.now();
  const heldMs = wasHeldBy(event, now) ? now - t.pressedAt : 0;
  t.timer = setTimeout(() => {
    t.timer = null;
    endTypeaheadSearch(state);
  }, Math.max(0, options.resetMs - heldMs));

  const prevIndex = isNewSession ? (selectedIndex ?? state.activeIndex ?? -1) : t.prevIndex;
  const startIndex = (prevIndex ?? 0) + 1;
  const index = getMatchingIndex(listContent, t.text, startIndex);

  if (index !== -1) {
    onTypeaheadMatch(state, handle, index, event);
    t.matchIndex = index;
  } else if (event.key !== ' ') {
    t.text = '';
    setTyping(state, false);
  }
}

// `onMatch` (CMP-EVT-10): while open the match is a keyboard highlight (MenuRoot.tsx:562-566, SelectRoot.tsx:401-403);
// on a closed list it is the family's value request (SelectRoot.tsx:404-407, ComboboxTrigger.tsx:116-121).
function onTypeaheadMatch(state: ListState, handle: ListHandle, index: number, event: KeyboardEvent): void {
  if (isOpen(state, handle.session)) {
    if (index !== state.activeIndex) {
      commitHighlight(state, handle, index, event);
    }
    return;
  }
  const payload: CompositeListMatchReport = { index, event: eventInfo(event) };
  const report = handle.channel.report(LIST_MATCH_REPORT, payload);
  (handle.element as AttachedElement)[listMatchHeard]?.(report);
  rememberChoice(state, handle, index, report);
}

// ADR 04 Amendments 2026-12-29, "a new search behind a choice on a closed list": in Base UI the letter's item is the selected one by the
// next key. On Server its index is a round trip away, and comes ahead of C#'s answer to the letter: until then the next search starts behind
// the letter's item, and from then on from C#'s, as an application can refuse the choice or make another.
function rememberChoice(state: ListState, handle: ListHandle, index: number, answer: Delivery): void {
  if (handle.channel.synchronous) {
    return;
  }
  const chosen = { index, answer };
  state.typeahead.chosen = chosen;
  handle.channel.whenLost(answer, () => {
    if (state.typeahead.chosen === chosen) {
      state.typeahead.chosen = null;
    }
  });
}

// useTypeahead.ts:205-221: focus leaving the reference and the floating element ends the session.
function typeaheadFocusOut(state: ListState, handle: ListHandle, event: FocusEvent): void {
  const next = isElement(event.relatedTarget) ? event.relatedTarget : null;
  const reference = referenceElementOf(state, handle.session);
  const floating = state.floating?.element ?? handle.session.floatingElement;
  if (contains(reference, next) || contains(floating, next)) {
    return;
  }
  // The popup is on the page before its list's handle says which element it is: until then it is in a portal of its own.
  const elsewhere = next !== null && (floating !== null || next.closest(`[${PORTAL}]`) === (reference?.closest(`[${PORTAL}]`) ?? null));
  // In Base UI a closed list's characters have chosen by the time the focus leaves (ADR 04 Amendments 2026-12-24, "a submission waits
  // for the value a Select posts"). An open list's keys end with its close, and, as Enter is one of
  // them (the scenario suite's review, 2026-12-16), with a focus that goes elsewhere: before the open's answer no popup can have
  // taken it, and later a focus that goes nowhere is the page around a modal popup turning inert.
  if (!state.heldOpen && handle.list().virtual !== true) {
    keepHeldCharacters(state);
  } else if (!state.heldOpen || openingTriggerOf(handle.session) !== null || elsewhere) {
    if (handle.list().virtual === true || next === null) {
      // An input's popup closes by its focus manager, which hears of every focus that leaves the input.
      leaveHeldKeys(state);
    } else if (!closeBehindKeptKeys(state, next, () => requestFocusOutClose(handle, event))) {
      dropHeldKeys(state);
    }
  }
  if (handle.list().typeahead) {
    endTypeaheadSearch(state);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The list handle's key handling (useListNavigation.ts:550-912)
// ---------------------------------------------------------------------------------------------------------------

// EVD-EVT-26.
/** One keydown as a handle handles it: the consumer's veto, asked once before the first effect. */
interface KeyDispatch {
  readonly event: KeyboardEvent;
  vetoed: boolean | null;
  stopped: boolean;
}

function proceed(dispatch: KeyDispatch, handle: ListHandle): boolean {
  if (dispatch.vetoed === null) {
    dispatch.vetoed = decide(handle.channel, NAVIGATE_POINT, dispatch.event, 'run') !== 'run';
  }
  return !dispatch.vetoed;
}

function stopDispatch(dispatch: KeyDispatch): void {
  dispatch.stopped = true;
  stopEvent(dispatch.event);
}

function requestFocusOutClose(handle: ListHandle, event: KeyboardEvent | FocusEvent): Delivery {
  noteCloseRequest(handle.session);
  return requestListClose(handle.session, handle.channel, 'focus-out', () => requestOpen(handle, false, 'focus-out', event, null)!);
}

// ADR 04 Amendments 2026-12-26, "the keys behind a Shift+Tab out of a list": the list is open until C# answers, and the next key met it so on
// the trigger. One more Tab goes on from there at once, as the browser's own, unless it meets a focus guard that nothing listens to yet.
function holdKeysBehindShiftTab(state: ListState, handle: ListHandle, close: Delivery): void {
  if (!handle.channel.synchronous) {
    const trigger = referenceElementOf(state, handle.session) ?? openingTriggerOf(handle.session);
    const awaitsGuard = (backwards: boolean): boolean => awaitsTriggerHandle((backwards ? trigger?.previousElementSibling : trigger?.nextElementSibling) ?? null, trigger);
    const hold = holdKeysBehindReturn(handle.session, () => !close.received, ({ key, shiftKey }) => key !== TAB || awaitsGuard(shiftKey));
    handle.channel.whenLost(close, hold.drop);
  }
}

function requestOpen(handle: ListHandle, open: boolean, reason: 'list-navigation' | 'focus-out', event: KeyboardEvent | FocusEvent, trigger: Element | null): Delivery | null {
  const payload: CompositeListOpenRequestReport = {
    open,
    reason,
    event: eventInfo(event),
    triggerId: trigger?.id || null,
  };
  const send = () => handle.channel.report(LIST_OPEN_REQUEST_REPORT, payload);
  if (open && trigger !== null) {
    requestListOpen(handle.session, trigger, handle.channel, send);
    return null;
  }
  return send();
}

// `commonOnKeyDown` (useListNavigation.ts:550-683).
function commonKeyDown(state: ListState, handle: ListHandle, dispatch: KeyDispatch, currentTarget: Element): void {
  const event = dispatch.event;
  const list = handle.list();
  state.pointerModality = false;
  state.forceSyncFocus = true;

  // CMP-KEY-25: Chrome fires ArrowDown twice while composing.
  if ((event as KeyboardEvent & { which?: number }).which === 229) {
    return;
  }

  // An animating-out floating element ignores navigation.
  if (!isOpen(state, handle.session) && currentTarget === state.floating?.element) {
    return;
  }

  const orientation = orientationOf(list);
  const rtl = list.rtl === true;
  const isGrid = list.grid === true;

  // CMB-KEY-13 (AriaCombobox.tsx:1456-1469, granted by the orchestrator 2026-11-11): in grid mode a typeable combobox input
  // with no highlight is still editing its query, so ArrowLeft and ArrowRight keep the caret; the list navigation skips them.
  if (
    isGrid &&
    state.activeIndex == null &&
    (event.key === ARROW_LEFT || event.key === ARROW_RIGHT) &&
    currentTarget === referenceElementOf(state, handle.session) &&
    isTypeableCombobox(currentTarget)
  ) {
    return;
  }

  // CMP-KEY-27, CMP-DIS-01, CMP-EVT-07: the nested close across the list's orientation.
  if (list.nested && !list.keepOpenOnCrossOrientationKey && isCrossOrientationCloseKey(event.key, orientation, rtl, isGrid)) {
    if (!proceed(dispatch, handle)) {
      return;
    }
    // The parent navigates with the key when it is its main key; otherwise the key stops here.
    if (!isMainOrientationKey(event.key, parentOrientationOf(handle))) {
      stopDispatch(dispatch);
    }
    // Issue 457 (MBR §16 Q4): the return element's focus can reopen a bar menu in this task, a reopen React's batching
    // collapses, so the session hears of the close request first, as on the Shift+Tab path (issue 372).
    noteCloseRequest(handle.session);
    const close = requestOpen(handle, false, 'list-navigation', event, null)!;
    const returnElement = handle.returnFocusElement() ?? referenceElementOf(state, handle.session);
    if (isHTMLElement(returnElement)) {
      returnElement.focus();
    }
    if (!handle.channel.synchronous) {
      // On Server the submenu is open until C# answers: the key that opens it again met it so, and was lost.
      const parentOrientation = parentOrientationOf(handle);
      const reopens = ({ key }: KeyboardEvent): boolean => key === 'Enter' || key === ' ' || isCrossOrientationOpenKey(key, parentOrientation, rtl);
      const hold = holdKeysBehindReturn(handle.session, () => !close.received, reopens);
      handle.channel.whenLost(close, hold.drop);
    }
    return;
  }

  const elements = elementsOf(state);
  // CMP-STA-32: the cursor follows a highlight C# set since the last key.
  if (state.activeIndex != null && state.activeIndex !== state.index && !isIndexOutOfListBounds(elements, state.activeIndex)) {
    state.index = state.activeIndex;
  }

  const currentIndex = state.index;
  const disabledIndices = disabledIndicesOfList(state, list);
  const minIndex = getMinListIndex(elements, disabledIndices);
  const maxIndex = getMaxListIndex(elements, disabledIndices);

  // CMP-KEY-28's Home and End, except on a typeable combobox reference.
  if (!isTypeableCombobox(referenceElementOf(state, handle.session))) {
    if (event.key === HOME || event.key === END) {
      if (!proceed(dispatch, handle)) {
        return;
      }
      stopDispatch(dispatch);
      state.index = event.key === HOME ? minIndex : maxIndex;
      navigateTo(state, handle, event);
    }
  }

  // CMP-KEY-29, CMP-ALG-13: grid navigation runs before the main-key rule. The navigator consumes the vertical arrows,
  // and the horizontal ones for `both`, so the veto is asked before it runs for those keys.
  if (isGrid) {
    const consumed =
      event.key === ARROW_UP || event.key === ARROW_DOWN || (orientation === 'both' && (event.key === ARROW_LEFT || event.key === ARROW_RIGHT));
    if (consumed && !proceed(dispatch, handle)) {
      return;
    }
    const index = gridNavigation(event, state.index, elements, orientation, list.loopFocus === true, rtl, disabledIndices, minIndex, maxIndex, list.cols ?? 2);
    if (consumed) {
      dispatch.stopped = true;
    }

    // The grid navigator returns the unchanged index for keys it does not handle, and reporting that as a navigation
    // would re-emit the current highlight on every keydown.
    if (index != null && index !== state.index) {
      state.index = index;
      navigateTo(state, handle, event);
    }

    if (orientation === 'both') {
      return;
    }
  }

  if (isMainOrientationKey(event.key, orientation)) {
    if (!proceed(dispatch, handle)) {
      return;
    }
    stopDispatch(dispatch);

    // No item focused while focus is inside the popup: start at the boundary (CMP-KEY-31).
    const focused = activeElement(ownerDocument(currentTarget));
    if (
      isOpen(state, handle.session) &&
      list.virtual !== true &&
      contains(currentTarget, focused) &&
      !elements.some((item) => item != null && contains(item, focused))
    ) {
      state.index = isMainOrientationToEndKey(event.key, orientation, rtl) ? minIndex : maxIndex;
      const before = state.activeIndex;
      navigateTo(state, handle, event);
      // The boundary item may already be the highlight, so no change would move the focus.
      if (before === state.index) {
        focusItem(state, handle);
      }
      return;
    }

    const { index, wrapped } = getNextListIndex(elements, currentIndex, {
      decrement: !isMainOrientationToEndKey(event.key, orientation, rtl),
      loopFocus: list.loopFocus === true,
      allowEscape: list.allowEscape === true,
      disabledIndices,
      minIndex,
      maxIndex,
    });
    if (wrapped) {
      // Give time for virtualizers to update the list.
      state.forceSyncFocus = false;
    }
    state.index = index;
    navigateTo(state, handle, event);
  }
}

// The trigger's keydown (useListNavigation.ts:836-912), on the reference and on every trigger.
function triggerKeyDown(state: ListState, handle: ListHandle, dispatch: KeyDispatch): void {
  const event = dispatch.event;
  const list = handle.list();
  const currentTarget: AttachedElement = handle.element;
  // ADR 04 Amendments 2026-12-25, "an arrow behind the key that closes a filterable submenu": the arrow is the parent menu's.
  const currentOpen = isOpen(state, handle.session) && currentTarget[filterListens]?.() !== true;
  state.pointerModality = false;

  const orientation = orientationOf(list);
  const triggerOrientation = list.triggerOrientation ?? orientation;
  const rtl = list.rtl === true;
  const parentOrientation = parentOrientationOf(handle);
  const isArrowKey = event.key.startsWith('Arrow');
  const isParentCrossOpenKey = isCrossOrientationOpenKey(event.key, parentOrientation, rtl);
  const isMainKey = isMainOrientationKey(event.key, currentOpen ? orientation : triggerOrientation);
  const isNavigationKey = (list.nested ? isParentCrossOpenKey : isMainKey) || event.key === 'Enter' || event.key.trim() === '';

  if (list.virtual && currentOpen && (!list.nested || isTypeableElement(currentTarget))) {
    commonKeyDown(state, handle, dispatch, currentTarget);
    return;
  }

  // CMP-KEY-19: a list that does not open on an arrow key keeps its highlight unset while closed.
  if (!currentOpen && list.openOnArrowKeyDown === false && isArrowKey) {
    return;
  }

  // CMP-KEY-21: the key the open's initial highlight reads. ADR 04 Amendments 2026-12-25, "the key that closed a list": an Enter that chose
  // on WebAssembly has closed the list by now, and opens none.
  const closedTheList = !currentOpen && state.keyOnOpenList === event;
  if (isNavigationKey && !closedTheList) {
    const isParentMainKey = isMainOrientationKey(event.key, parentOrientation);
    state.key = list.nested && isParentMainKey ? null : event.key;
  }

  if (list.nested) {
    if (isParentCrossOpenKey) {
      if (!proceed(dispatch, handle)) {
        return;
      }
      stopDispatch(dispatch);
      if (currentOpen) {
        state.index = getMinListIndex(elementsOf(state), disabledIndicesOfList(state, list));
        navigateTo(state, handle, event);
        if (list.virtual) {
          state.floating?.element.focus();
        }
      } else {
        // CMP-EVT-06
        requestOpen(handle, true, 'list-navigation', event, currentTarget);
      }
    }
    return;
  }

  if (isMainKey) {
    if (!proceed(dispatch, handle)) {
      return;
    }
    const selectedIndex = selectedIndexOf(list);
    if (selectedIndex != null) {
      state.index = selectedIndex;
    }
    stopDispatch(dispatch);
    if (!currentOpen && list.openOnArrowKeyDown !== false) {
      // CMP-EVT-06
      requestOpen(handle, true, 'list-navigation', event, currentTarget);
    } else {
      commonKeyDown(state, handle, dispatch, currentTarget);
    }
    if (currentOpen) {
      navigateTo(state, handle, event);
    }
  }
}

// The unmodified keys the open list navigates with: its main-orientation arrows (every arrow in a grid), and Home and End
// unless the reference is a typeable combobox (CMP-KEY-28). Another key, such as a toolbar's arrow around a vertical
// list's input, is left to the element.
function isKeptNavigationKey(event: KeyboardEvent, list: CompositeListOptions, reference: Element): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (event.key === HOME || event.key === END) {
    return !isTypeableCombobox(reference);
  }
  const isArrow = event.key === ARROW_UP || event.key === ARROW_DOWN || event.key === ARROW_LEFT || event.key === ARROW_RIGHT;
  return isArrow && (list.grid === true || isMainOrientationKey(event.key, orientationOf(list)));
}

// ---------------------------------------------------------------------------------------------------------------
// The keys held for an unattached list (`:45`/`:63`, settled by the orchestrator 2026-11-11, option (a); the ordered queue
// of the audit of 2026-12-01; ADR 01's row of a popup element the opening render creates). Base UI's list mounts in the
// open's commit, so every key meets a mounted list; on Server the floating handle attaches a round trip or more after
// the render that shows the list, and Select's force-mount on the trigger's focus registers its closed list as late.
// A reference holds the keys the list acts on meanwhile, in order, and replays them once the list attaches, after the
// open's initial highlight, while the same open state lasts.
// ---------------------------------------------------------------------------------------------------------------

/** The most keys a list holds before the repeats of a key that types nothing no longer join them. */
const MAX_HELD_KEYS = 64;

// The marker of the focus guards a portal renders beside the trigger.
const FOCUS_GUARD = 'data-base-ui-focus-guard';
const PORTAL = 'data-base-ui-portal';

// Keys pressed alone to modify the next one: they neither join the held keys nor drop them (Shift before a capital).
const MODIFIER_ONLY_KEYS: ReadonlySet<string> = new Set([...MODIFIER_KEYS, 'AltGraph', 'CapsLock', 'Dead']);

// useTypeahead.ts:148-150: a printable character without Control, Meta or Alt.
function isTypeaheadCharacter(event: KeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/**
 * The open state under which the list's handles hold its keys, or `null` while they hold none: an open this trigger asked
 * for awaits C# (any part's, for a virtual list, whose input keeps the focus, and for the popup, which shows and takes the
 * focus before the open arrives when it was kept mounted); the list is open and its floating handle has not attached, or,
 * for a list that mounts while closed (Select), its family has not applied the first order, whose selected index the keys
 * start from; or such a list is closed in the same state and its typeahead reads the registered items' labels. Nothing is
 * held for an open that Escape took back: the next key is the closed trigger's.
 */
function holdingOpenOf(state: ListState, handle: ListHandle): boolean | null {
  if (isOpenTakenBack(handle.session)) {
    return null;
  }
  const opening = openingTriggerOf(handle.session);
  if (opening !== null && (opening === handle.element || handle.element === state.floating?.element || handle.list().virtual === true)) {
    return true;
  }
  if (state.heldForTrigger !== null) {
    return state.heldOpen;
  }
  const waits = state.floating === null || state.floating.awaitsOrder() || (state.heldForText && state.heldKeys.length > 0);
  if (isOpen(state, handle.session)) {
    return waits || awaitsPositioner(state, handle) || state.floating!.awaitsItems() || awaitsPopupFocus(state, handle) || state.stopReopenWatch !== null || isLeftClosed(state.floating!.element) || placementOf(state, handle)?.awaited() === true ? true : null;
  }
  const list = handle.list();
  if (list.mountsWhileClosed !== true || list.typeahead == null || list.typeahead.labels != null) {
    return null;
  }
  return waits ? false : null;
}

// ADR 04 Amendments 2026-12-25, "the keys behind the click that opens a menu, before its focus manager attaches": Base UI's popup has the
// focus from the open's commit. Until then the trigger has it, which acts on some of the popup's keys and not on others, and a bar on
// Home and End. A highlighted item takes the focus itself, and a submenu's trigger keeps it.
const awaitsPopupFocus = (state: ListState, handle: ListHandle): boolean =>
  state.activeIndex === null && handle.element !== state.floating?.element && handle.list().virtual !== true && awaitsFocusManager(handle.session, handle.list().nested === true);

// The trigger of a bar's menu that opened again in place keeps the focus, and of its keys only an ArrowDown and a character reach the list.
const isTriggersKey = (state: ListState, handle: ListHandle, event: KeyboardEvent): boolean =>
  state.heldKeys.length === 0 && event.key !== 'ArrowDown' && event.target === handle.element && handle.element !== state.floating?.element && barMenuFocus(handle.session) === 'trigger';

// What the list makes of a key while it holds them: a navigation key of the open list (stopped, as its navigation stops
// it), a typeahead character (stopped while open, as useTypeahead.ts:156-160 stops it, and left to the element while
// closed), a Space that continues a held search (stopped, :143-146), and, once a closed list holds a key, the arrow that
// opens it, so the open follows the search, with the Home and End behind it; `null` for a key the list does not act on.
function heldKindOf(state: ListState, handle: ListHandle, event: KeyboardEvent, open: boolean): { readonly typeahead: boolean; readonly prevent: boolean } | null {
  const list = handle.list();
  const navigates = enabledOf(list);
  // A typed character is the input's own on a typeable reference (Combobox's input), never the typeahead's.
  // A list that opens has a typeahead where its closed trigger has none (a Select of several values).
  if ((open || list.typeahead != null) && !isTypeableElement(handle.element) && isTypeaheadCharacter(event)) {
    if (event.key !== ' ') {
      return { typeahead: true, prevent: open };
    }
    return continuesHeldSearch(state, handle, event) ? { typeahead: true, prevent: true } : null;
  }
  if (!navigates || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (open && isTriggersKey(state, handle, event)) {
    return null;
  }
  if (open) {
    // A list that takes the focus hears every arrow on its highlighted item, which may open a submenu or leave for the next
    // menu of a bar; an input keeps the arrows that move its caret.
    const kept = isKeptNavigationKey(event, list, handle.element) || (list.virtual !== true && event.key.startsWith('Arrow'));
    return kept ? { typeahead: false, prevent: true } : null;
  }
  const opens = state.heldKeys.length > 0 && !list.nested && list.openOnArrowKeyDown !== false && isMainOrientationKey(event.key, list.triggerOrientation ?? orientationOf(list));
  // On the closed trigger Home and End do nothing; behind the key that opens the list they are the list's.
  const movesInList = isEdgeKey(event) && canOpenBehindCharacters(state);
  return opens || movesInList ? { typeahead: false, prevent: true } : null;
}

// Whether a Space comes behind a held character, within the reset time of its search.
function continuesHeldSearch(state: ListState, handle: ListHandle, event: KeyboardEvent): boolean {
  const last = state.heldKeys.at(-1);
  if (event.key !== ' ' || last?.typeahead !== true) {
    return false;
  }
  const resetMs = handle.list().typeahead?.resetMs;
  return resetMs == null || pressedAtOf(event) - pressedAtOf(last.event) < resetMs;
}

// Whether a closed list holds keys. The first is always a character, which chooses once the list has its items.
const holdsClosed = (state: ListState): boolean => !state.heldOpen && state.heldKeys.length > 0;

const isEdgeKey = ({ key }: KeyboardEvent): boolean => key === HOME || key === END;

// Whether one of them, behind the characters, opens it.
const opensBehindCharacters = (state: ListState): boolean => holdsClosed(state) && state.heldKeys.some(({ event, typeahead }) => !typeahead && !isEdgeKey(event));

// Whether one of them can. A Space opens it where the letters before it match nothing: only the items tell.
const canOpenBehindCharacters = (state: ListState): boolean => opensBehindCharacters(state) || (holdsClosed(state) && state.heldKeys.some(({ event }) => event.key === ' '));

// Whether a key a closed list held is a Space whose search has ended by its turn, as its letters matched nothing: it is the trigger's own
// then, and opens the list. Only the items tell. On another element than a native button each Space opens it, as in Base UI (runKeys).
const opensAsTrigger = (state: ListState, { handle, event, typeahead, opensNothing }: HeldKey): boolean =>
  typeahead && event.key === ' ' && !state.heldOpen && state.typeahead.text === '' && opensNothing !== true && isButtonElement(handle.element);

// ADR 04 Amendments 2026-12-24, "what opens a closed list waits for the letters before it": in Base UI the letters have chosen, and the list
// opens on that item. The keys that follow act on the open list, and an Escape or a Tab leaves it.
function holdBehindCharacters(state: ListState, handle: ListHandle, event: KeyboardEvent, activates: boolean): boolean {
  if (!holdsClosed(state) || event.target !== handle.element || holdingOpenOf(state, handle) !== false) {
    return false;
  }
  // A Space behind a character continues its search, and a Tab or an Escape there leaves the closed list as it is. An Escape behind such a
  // Space waits all the same: it closes the list where the Space opens it.
  const opens = activates && !continuesHeldSearch(state, handle, event);
  const leaves = event.key === 'Escape' ? canOpenBehindCharacters(state) : event.key === TAB && opensBehindCharacters(state);
  if (!opens && !leaves) {
    return false;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === ' ') {
    preventSpaceClick(handle.element, event);
  }
  const run = (held: KeyboardEvent): void => {
    if (state.heldOpen && state.floating !== null) {
      replayOnHighlight(state, held);
    } else {
      replayOn(handle.element, state, held);
    }
  };
  pushHeldKey(state, { handle, event, run, followers: [], typeahead: false });
  return true;
}

// Whether a key the open list cannot hold drops the keys it holds, as their replay would follow it: one that closes the list
// or leaves it, and on an input a typed character, which changes the items the keys would move over, and an arrow that is not the list's,
// which can leave the input for a chip. Enter is the input's own, and waits there for the query. Another key, such as PageDown, does nothing
// to a list in Base UI either: nor do Home and End in an input, which move the caret alone (ComboboxInput.tsx:335-349), nor a shortcut, and
// what that does to the text the text itself tells (the review of 2026-12-23: the Enter behind the dropped keys met no highlight and submitted
// the form).
// Issue 541: a deletion is left to the text it makes, which the input tells of (expectListOpen): one that empties the input
// keeps the highlight under autoHighlight, so the keys before it keep their place.
function dropsHeldKeys(event: KeyboardEvent, list: CompositeListOptions): boolean {
  if (list.virtual === true) {
    const changes = event.key === 'Escape' || event.key === TAB || Array.from(event.key).length === 1 || event.key.startsWith('Arrow');
    return changes && !event.ctrlKey && !event.metaKey && !event.altKey && !isComposingKey(event);
  }
  return event.key === TAB || event.key === 'Escape';
}

// Issue 540: in Base UI the keys pressed after the one that opens a list meet the open list in order, so an Escape behind them
// closes what they left, such as the next menu of a bar an arrow switched to. Behind the keys an open list holds, an Escape
// waits with them, wherever it is pressed: the popup's dismissal asks first (setEscapeKeyHolder), as it hears the trigger's
// keydown before the list does. It is stopped until it runs, as a new keydown where the focus is then; the keys behind it
// wait for its close (holdBehindEscape). With no key held, it takes the open back at once, as before.
function holdEscapeBehindKeys(state: ListState, event: KeyboardEvent): boolean {
  return event.key === 'Escape' && holdBehindKeys(state, event);
}

// Holds an Escape or a Tab behind the keys an open list holds.
function holdBehindKeys(state: ListState, event: KeyboardEvent): boolean {
  const last = state.heldKeys.at(-1);
  return last !== undefined && holdForList(state, last.handle, event);
}

// Holds an Escape or a Tab for the open list.
function holdForList(state: ListState, handle: ListHandle, event: KeyboardEvent): boolean {
  if (
    !state.heldOpen ||
    isComposingKey(event) ||
    replayedKeys.get(event)?.list === state ||
    handle.list().virtual === true ||
    state.heldKeys.some((held) => held.event === event)
  ) {
    return false;
  }
  if (event.key === TAB) {
    event.preventDefault();
  }
  event.stopImmediatePropagation();
  const run = (held: KeyboardEvent): void => {
    if (state.floating === null) {
      replayOn(handle.element, state, held);
    } else {
      // The focus that comes back from a bar's menu opens it again: a menu that a press opened gives its popup the focus a moment later.
      if (held.key === TAB && state.activeIndex === null && barMenuFocus(handle.session) === 'popup') {
        enqueueFocus(state.floating.element, { sync: true, preventScroll: true });
      }
      replayOnHighlight(state, held);
    }
  };
  pushHeldKey(state, { handle, event, run, followers: [], typeahead: false });
  return true;
}

// Drops the held keys and their bound.
function dropHeldKeys(state: ListState): void {
  state.heldKeys = [];
  state.heldForEnter = 0;
  state.heldBound?.();
  state.heldBound = null;
  if (state.heldForTrigger !== null) {
    delete state.heldForTrigger[submenuArrival];
    state.heldForTrigger = null;
  }
}

// Drops the keys a closed list holds as the focus leaves it, but not the characters before the key that opens it: those choose.
function keepHeldCharacters(state: ListState): void {
  const opens = state.heldKeys.findIndex((key) => !key.typeahead);
  if (opens !== -1) {
    state.heldKeys.length = opens;
  }
  for (const key of state.heldKeys) {
    key.opensNothing = true;
  }
  const last = state.heldKeys.at(-1);
  if (last === undefined) {
    dropHeldKeys(state);
  } else {
    last.endsSearch = true;
  }
}

// Drops the held keys as the focus leaves the list, but not those an Enter closed.
function leaveHeldKeys(state: ListState): void {
  if (state.heldForEnter === 0) {
    dropHeldKeys(state);
  } else {
    state.heldKeys.length = Math.min(state.heldKeys.length, state.heldForEnter);
  }
}

// The focus left a list that still has to run an Enter pressed before: in Base UI the item ran first, and then the list closed.
// The list closes behind that key, once, whoever asks, and takes no focus from where the person is.
function closeBehindKeptKeys(state: ListState, to: Element | null, close: () => void): boolean {
  // The keys that wait at the input come behind the list's own, and can hand it an Enter to hold.
  const behindOwn = (): void => {
    if (!closeBehindKeptKeys(state, null, close)) {
      close();
    }
  };
  const waiting = Array.from(state.handles).find((handle) => (handle.element as AttachedElement)[ownKeysClose]?.(behindOwn) === true);
  if (waiting !== undefined) {
    if (to !== null) {
      noteMovedOn(state, waiting, to, true);
    }
    return true;
  }
  if (state.heldForEnter === 0) {
    return false;
  }
  leaveHeldKeys(state);
  const last = state.heldKeys.at(-1)!;
  if (last.closes === undefined) {
    last.closes = close;
    last.followers.push(() => close());
  }
  if (to !== null) {
    noteMovedOn(state, last.handle, to, true);
  }
  return true;
}

// C# attaches the handles of an open's parts one after another, the list's before those of the submenu triggers in it. A key
// that opens the submenu reached nothing there, and the next ones ran on the parent menu. C# names the triggers: an item of
// the application can carry their attributes too.
// The submenu trigger a key is about to open, when it does not listen yet.
function silentSubmenuTrigger(state: ListState, event: KeyboardEvent): AttachedElement | null {
  const item: AttachedElement | null | undefined = elementsOf(state)[state.activeIndex ?? -1];
  const opens = event.key === 'Enter' || event.key === ' ' || event.key.startsWith('Arrow');
  return opens && item && !listensAsSubmenuTrigger(item) && state.floating?.opensSubmenu(item) ? item : null;
}

const listensAsSubmenuTrigger = (trigger: AttachedElement): boolean => trigger[listKeyHold] !== undefined && (trigger[opensByFilter] !== true || trigger[filterListens] !== undefined);

/**
 * Tells the parent menu's list that the handle which opens a filterable submenu from its trigger listens, so the keys held for it go on.
 * @param trigger The submenu's trigger.
 * @param closing Whether a key has closed the submenu, which its session hears of later on Server.
 * @returns Takes it back.
 */
export function noteFilterTriggerListens(trigger: HTMLElement, closing: () => boolean): () => void {
  const element: AttachedElement = trigger;
  element[filterListens] = closing;
  if (listensAsSubmenuTrigger(element)) {
    element[submenuArrival]?.();
  }
  return () => {
    delete element[filterListens];
  };
}

// Holds the list's keys until that trigger listens, then goes on with them.
function holdForTrigger(state: ListState, session: InteractionSession, trigger: AttachedElement): void {
  state.heldForTrigger = trigger;
  trigger[submenuArrival] = () => {
    const held = state.heldKeys;
    dropHeldKeys(state);
    if (state.heldOpen === isOpen(state, session)) {
      runKeys(state, session, held, false);
    }
  };
}

// Holds one more key; the first starts the bound on the wait.
// What the person presses always joins. The repeats of a key held down come by themselves, and past the limit they are left out (`false`).
function pushHeldKey(state: ListState, key: HeldKey): boolean {
  if (state.heldKeys.length >= MAX_HELD_KEYS && isIdleRepeat(key.event)) {
    return false;
  }
  noteHeldKey(key.event);
  state.heldKeys.push(key);
  setEscapeKeyHolder(key.handle.session, (event) => holdEscapeBehindKeys(state, event));
  if (state.heldBound === null) {
    boundHeldKeys(state, key.handle);
    awaitsShow(state, key.handle.session);
  }
  return true;
}

// Holds the keys again that a run of them has not come to, with where their last Enter or Space is: a key that leaves the list closes it behind that one.
function holdAgain(state: ListState, keys: readonly HeldKey[]): void {
  for (const key of keys) {
    if (pushHeldKey(state, key) && activatesItem(key.event)) {
      state.heldForEnter = state.heldKeys.length;
    }
  }
}

// The review of 2026-12-01: an attach or an order report that never comes (lost, or a list no render shows) must not hold
// the keys for ever. Past the bound of five seconds, counted from the first key held or from the open when it came later, the
// held keys run as they would have without the hold: against the list as it is. Not on an open list whose family never applied
// the items' order (ADR 04 Amendments 2026-12-23): it does not know the chosen item, and they chose one counted from its top; a
// closed list waits for an order the connection took, which is sent again. ADR 01 measures the attach at up to 1,246 ms
// at 150 ms one way; the bound ends only a wait that has gone wrong, so a server that is seconds behind puts it off (the second
// review of the lost answers, 2026-12-17). An open that awaits C# has a bound of its own: the keys wait as long as it does.
function boundHeldKeys(state: ListState, handle: ListHandle): void {
  state.heldBound?.();
  const awaitsItems = state.heldOpen && state.floating?.awaitsItems() === true;
  state.heldBound = handle.channel.whenAnswering(() => {
    state.heldBound = null;
    if (awaitsItems) {
      state.floating?.passItems();
      replayHeldKeys(state, handle.session);
      if (state.heldKeys.length > 0 && state.heldBound === null) {
        boundHeldKeys(state, handle);
      }
      return;
    }
    const orderComes = !state.heldOpen && state.floating !== null && state.floating.awaitsOrder() && state.floating.orderUnderWay();
    if (state.heldForText || orderComes || (state.heldOpen && openingTriggerOf(handle.session) !== null)) {
      boundHeldKeys(state, handle);
    } else {
      runHeldKeys(state, handle.session, true);
    }
  }, awaitsItems);
}

// Whether the page still has the list as its last close left it: the batch of the open takes a Positioner's `hidden` and
// `data-closed` away together. A list the application's CSS hides, one without items for example, waits for nothing.
function isLeftClosed(element: Element): boolean {
  return closest(element, '[hidden][data-closed]') !== null;
}

// ADR 04 Amendments 2026-12-24, "a list that is about to close takes no focus": or it still has the list of the open before. A close and
// the open behind it can reach the module ahead of their batches, and the end of the closing hides the list and takes the focus out of
// it. The keys wait until the page has shown both, or, where one batch held both, until C# has ended the closing.
function watchReopen(state: ListState, handle: ListHandle): void {
  state.stopReopenWatch?.();
  const { session } = handle;
  const element = state.floating?.element;
  if (element === undefined || handle.channel.synchronous || !isSessionEnding(session) || closest(element, '[data-open], [data-closed]') === null) {
    return;
  }
  let closed = false;
  const check = (): void => {
    const shows = closest(element, '[data-open]') !== null && closest(element, '[hidden]') === null;
    closed ||= !shows;
    if (state.floating?.element !== element || !isSessionEnding(session) || (closed && shows)) {
      const focus = state.focusBehindReopen;
      stop();
      focus?.();
      replayHeldKeys(state, session);
    }
  };
  const observer = new MutationObserver(check);
  const unsubscribe = onSessionChange(session, check);
  const stop = (): void => {
    observer.disconnect();
    unsubscribe();
    state.stopReopenWatch = null;
    state.focusBehindReopen = null;
  };
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    observer.observe(node, { attributes: true, attributeFilter: ['data-open', 'hidden'] });
  }
  state.stopReopenWatch = stop;
  check();
}

// An open reaches the module before the batch that shows a list kept mounted, and no key reaches its items before that: the
// held keys run once it shows. The initial sync's own wait for the same batch ends with their replay too.
function awaitsShow(state: ListState, session: InteractionSession): boolean {
  const { floating } = state;
  if (floating === null || !state.heldOpen || !isOpen(state, session) || (state.stopReopenWatch === null && !isLeftClosed(floating.element))) {
    return false;
  }
  if (state.stopReopenWatch === null && state.stopWaitForShow === null) {
    waitForShow(state, state.heldKeys[0]!.handle, floating.element, () => !isLeftClosed(floating.element), () => replayHeldKeys(state, session));
  }
  return true;
}

// SEL-POS-10 (ADR 04 Amendments 2026-12-24, "a Select's first highlight comes with its placement"): the placement of the Positioner around
// the list, where no item is highlighted or selected.
function placementOf(state: ListState, handle: ListHandle): ListPlacement | null {
  return state.activeIndex !== null || selectedIndexOf(handle.list()) !== null ? null : placementAround(state);
}

function placementAround(state: ListState): ListPlacement | null {
  for (let element: AttachedElement | null = state.floating?.element ?? null; element !== null; element = element.parentElement) {
    if (element[listPlacement] !== undefined) {
      return element[listPlacement];
    }
  }
  return null;
}

// ADR 04 Amendments 2026-12-25, "a list's keys before its script": whether the script of a Select has still to come. Its Positioner hears the
// clicks on the items, places the list and makes the first highlight. Only a Select's list mounts while closed.
function awaitsPositioner(state: ListState, handle: ListHandle): boolean {
  return handle.list().mountsWhileClosed === true && state.floating !== null && placementAround(state) === null;
}

// Highlights the first item for a placement that did so. It can come before the session's open, after the open's initial highlight
// began to wait for the items, and before the list knows its items and which one is chosen.
function takePlacement(state: ListState, handle: ListHandle): void {
  const { floating } = state;
  if (floating === null || !isOpen(state, handle.session) || state.initialSync !== null || floating.awaitsOrder()) {
    return;
  }
  const placement = placementAround(state);
  if (placement?.highlightsFirst !== true) {
    return;
  }
  const settled = state.activeIndex !== null || selectedIndexOf(handle.list()) !== null;
  // Base UI looks for the first item at the placement (SelectPopup.tsx:396-403): one that comes to an empty list later is not highlighted.
  if (settled || highlightListEdge(floating.element, 'first', undefined) || floating.element.querySelector(LIST_ITEMS) === null) {
    placement.highlightsFirst = false;
  }
}

// Drops held keys pressed under another open state; the list now holds keys under `open`.
function beginHolding(state: ListState, open: boolean): void {
  if (state.heldOpen !== open) {
    state.heldOpen = open;
    dropHeldKeys(state);
  }
}

// CMP-KEY-25 (useListNavigation.ts:557-560) and the review of 2026-12-01: a keydown an input method owns navigates its
// candidates; the list neither holds it nor drops the keys it holds.
function isComposingKey(event: KeyboardEvent): boolean {
  return event.isComposing || (event as KeyboardEvent & { which?: number }).which === 229;
}

/**
 * Holds a key a reference's own handling acts on while the list holds keys. The consumer's verdict is asked as the key is
 * pressed, as for any key, so a vetoed key is never held; a held key that stops here is handled, and the caller's
 * handled-key report goes out for it now.
 * @returns `true` when the key was held; otherwise the caller handles it now, with the verdict `dispatch` carries.
 */
function holdKey(state: ListState, handle: ListHandle, dispatch: KeyDispatch, run: (event: KeyboardEvent) => void): boolean {
  const event = dispatch.event;
  if (isComposingKey(event)) {
    return false;
  }
  const open = holdingOpenOf(state, handle);
  if (open === null) {
    return false;
  }
  beginHolding(state, open);
  // Another module held the key first (holdListKey): the handle's own handling joins it.
  const existing = state.heldKeys.find((held) => held.event === event);
  if (existing) {
    existing.run = run;
    // The other module reports the keys that are its own (Combobox's Enter); this one is the list's.
    dispatch.stopped ||= heldKindOf(state, handle, event, open)?.prevent === true;
    return true;
  }
  if (MODIFIER_ONLY_KEYS.has(event.key)) {
    return false;
  }
  const kind = heldKindOf(state, handle, event, open);
  if (kind === null && open && holdEscapeBehindKeys(state, event)) {
    return true;
  }
  if (kind === null) {
    // A closed list's held characters only wait for its items, so they survive the keys the list leaves alone, such as the
    // Tab that moves on; an open drops them.
    if (open && event.key === TAB) {
      leaveHeldKeys(state);
    } else if (open && dropsHeldKeys(event, handle.list())) {
      dropHeldKeys(state);
    }
    return false;
  }
  const proceeds = kind.typeahead ? typeaheadProceeds(dispatch, handle, event) : proceed(dispatch, handle);
  if (!proceeds) {
    return false;
  }
  if (kind.prevent) {
    stopDispatch(dispatch);
  }
  if (event.key === ' ') {
    preventSpaceClick(handle.element, event);
  }
  if (pushHeldKey(state, { handle, event, run, followers: [], typeahead: kind.typeahead }) && open && activatesItem(event)) {
    // A Space behind letters that match nothing is the item's: only the items tell.
    state.heldForEnter = state.heldKeys.length;
  }
  return true;
}

// The hold of a key another module acts on (holdListKey), on the open list only.
function holdFollowedKey(state: ListState, handle: ListHandle, event: KeyboardEvent, replay: (open: boolean) => void): boolean {
  if (isComposingKey(event) || holdingOpenOf(state, handle) !== true) {
    return false;
  }
  beginHolding(state, true);
  const existing = state.heldKeys.find((held) => held.event === event);
  if (existing) {
    existing.followers.push(replay);
  } else {
    pushHeldKey(state, { handle, event, run: null, followers: [replay], typeahead: false });
  }
  stopEvent(event);
  return true;
}

// The keydowns a list sent again for held ones, which it does not hold a second time. Another list does: a submenu that one
// of them opened has the rest, as it has them in Base UI's commit.
const replayedKeys = new WeakMap<KeyboardEvent, { readonly list: ListState; readonly pressedAt: number }>();

// When a key was pressed: for a key sent again, when the held one was.
function pressedAtOf(event: KeyboardEvent): number {
  return replayedKeys.get(event)?.pressedAt ?? event.timeStamp;
}

// Runs a held key on the highlighted item, or on the list when it has none, as a new keydown: the item's own listeners, the
// list's and the consumer's hear it as they would have heard the held one.
function replayOnHighlight(state: ListState, event: KeyboardEvent): void {
  const target = elementsOf(state)[state.activeIndex ?? -1] ?? state.floating?.element;
  if (target) {
    replayOn(target, state, event);
  }
}

function replayOn(target: HTMLElement, state: ListState, event: KeyboardEvent): void {
  const { key, code, location, repeat, shiftKey } = event;
  const again = new (ownerWindow(target).KeyboardEvent)('keydown', { key, code, location, repeat, shiftKey, bubbles: true, cancelable: true, composed: true });
  replayedKeys.set(again, { list: state, pressedAt: pressedAtOf(event) });
  noteHeldKeyRun(again, event);
  endCloseTask();
  const runs = target.dispatchEvent(again);
  if (runs && key === TAB) {
    moveByTab(target, shiftKey);
  } else if (runs && key === 'Enter' && (isButtonElement(target) || isValidLinkElement(target))) {
    // Enter on a native button or a link is the browser's own click, which a dispatched key does not make.
    target.click();
  } else if (runs && key === ' ' && isButtonElement(target)) {
    // So is a Space's, whose keyup the hold prevented (preventSpaceClick). An item prevents the keydown: it acts on that.
    target.click();
  } else if (key === ' ' && !wasActivated(again) && !elementsOf(state).includes(target)) {
    releaseSpace(target, event);
  }
}

// The keyup of a held Space on a trigger that is no native button: `button.ts` prevents the keydown there, and makes the click on this one.
function releaseSpace(target: HTMLElement, event: KeyboardEvent): void {
  if (hasButtonHandle(target)) {
    const { key, code, location, shiftKey } = event;
    const up = new (ownerWindow(target).KeyboardEvent)('keyup', { key, code, location, shiftKey, bubbles: true, cancelable: true, composed: true });
    // The person can still have the key down: what waits for that keyup leaves this one alone.
    runAheadOfHeldKeys(up);
    target.dispatchEvent(up);
  }
}

// A trigger's Space click comes with the keyup: a native button's own, which a browser may make although the keydown was
// prevented (useButton.ts prevents that keyup too), and the one `button.ts` makes on any other element. The keyup goes to
// the document, as the focus may have moved by then. The next press of Space has a keyup of its own: the one of a key held
// for a second time can have come before. A Space can run while the person still has it down: the events it runs with pass here.
function preventSpaceClick(button: Element, held: KeyboardEvent): void {
  const doc = ownerDocument(button);
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== ' ' || (event.type === 'keydown' && (event.repeat || replayedKeys.has(event))) || (isHeldKeyRun(event) && !isHeldKeyRun(held))) {
      return;
    }
    doc.removeEventListener('keyup', onKey, true);
    doc.removeEventListener('keydown', onKey, true);
    if (event.type === 'keyup') {
      event.preventDefault();
    }
  };
  doc.addEventListener('keyup', onKey, true);
  doc.addEventListener('keydown', onKey, true);
}

// Puts the highlight and the focus where the held keys of an open list start, as they are in Base UI's commit: C#'s highlight
// can have arrived with the focus still queued behind it, and an arrow key on a list without a focused item starts at its edge.
function settleHighlight(state: ListState, handle: ListHandle): void {
  const index = state.activeIndex ?? selectedIndexOf(handle.list());
  if (index === null || isIndexOutOfListBounds(elementsOf(state), index)) {
    return;
  }
  state.index = index;
  state.forceSyncFocus = true;
  if (index === state.activeIndex) {
    focusItem(state, handle);
  } else {
    navigateTo(state, handle);
  }
}

const isPlain = ({ ctrlKey, metaKey, altKey }: KeyboardEvent): boolean => !ctrlKey && !metaKey && !altKey;
const activatesItem = (event: KeyboardEvent): boolean => (event.key === 'Enter' || event.key === ' ') && isPlain(event);

// Where the Enter or the Space is that chooses, among the keys the list holds; -1 without one. A Space behind letters does where they match
// nothing.
function choiceAt(state: ListState): number {
  const at = state.heldKeys.findIndex(({ event, typeahead }) => !typeahead && activatesItem(event));
  return at === -1 && state.heldOpen ? state.heldKeys.map(({ event }) => activatesItem(event)).lastIndexOf(true) : at;
}

// Whether the opening list holds a key that leaves it: a press behind it comes to the closed list.
const holdsLeave = (state: ListState): boolean => state.heldOpen && state.heldKeys.some(({ event }) => event.key === TAB || event.key === 'Escape');

// Whether an arrow before that one can open a submenu, which gets the Enter.
function choosesInSubmenu(state: ListState, { list }: ListHandle): boolean {
  const at = choiceAt(state);
  return at !== -1 && state.heldKeys.slice(0, at).some(({ event }) => isCrossOrientationOpenKey(event.key, orientationOf(list()), list().rtl === true));
}

// Whether the list holds a key behind that one that can choose in its turn: a letter on the closed trigger, or another Enter.
function choosesBehindEnter(state: ListState): boolean {
  const at = choiceAt(state);
  return at !== -1 && state.heldKeys.slice(at + 1).some(({ event }) => event.key === 'Enter' || Array.from(event.key).length === 1);
}

// Base UI's Tab meets the open list, closes it and moves on from the trigger; Shift+Tab stays there. Left alone, the list
// opened behind it and took the focus back, or the browser left the focus on the popup's focus guard beside the trigger.
function leaveOpeningList(state: ListState, handle: ListHandle, event: KeyboardEvent): boolean {
  const trigger = referenceElementOf(state, handle.session) ?? openingTriggerOf(handle.session);
  if (!isHTMLElement(trigger)) {
    return false;
  }
  const focusedIn = event.shiftKey ? barMenuFocus(handle.session) : null;
  if (focusedIn === 'popup') {
    // The focus that comes back from a bar's menu opens it again, so the key waits for the menu to have it.
    return holdForList(state, handle, event);
  }
  if (focusedIn === 'trigger') {
    // The browser moves the focus on from the trigger.
    requestFocusOutClose(handle, event);
    return false;
  }
  // Behind a Shift+Tab that waits for the list, a Tab comes in its turn.
  if (state.heldKeys.some((held) => held.event.key === TAB) && holdBehindKeys(state, event)) {
    return true;
  }
  const popup = state.floating?.element ?? handle.session.floatingElement;
  const order = tabbable(ownerDocument(trigger).body);
  const at = order.indexOf(trigger);
  // A trigger with a negative tabindex is in no such order: the Tab goes on from its place in the page.
  const behind = at === -1 ? order.filter((element) => (trigger.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) : order.slice(at + 1);
  const next = event.shiftKey ? trigger : behind.find((element) => !element.hasAttribute(FOCUS_GUARD) && !contains(popup, element));
  // The item has still to run, and the close behind it returns the focus to the trigger. Taking it there now would close a Select
  // first. Taking it out of the parent menu would close that one and its submenu, and the browser's own Tab out of the last control
  // of a dialog would close the list.
  const stays = event.shiftKey || next === undefined || handle.list().nested === true;
  // ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": there it comes in its turn, and so it does behind a key that chooses
  // after the item, on the trigger. Going ahead, it took that key with it to the next control. Behind a Tab that waits it is the next control's.
  if (state.heldForEnter > 0 && (stays || choosesInSubmenu(state, handle) || choosesBehindEnter(state) || holdsLeave(state)) && holdBehindKeys(state, event)) {
    return true;
  }
  const close = (): void => {
    const delivery = requestFocusOutClose(handle, event);
    if (event.shiftKey) {
      holdKeysBehindShiftTab(state, handle, delivery);
    }
  };
  const waits = closeBehindKeptKeys(state, null, close);
  if (!waits) {
    dropHeldKeys(state);
    close();
  }
  if (waits && stays) {
    stopEvent(event);
    return true;
  }
  if (next === undefined) {
    // The last control of the page: the browser's Tab goes on from the trigger.
    trigger.focus();
    return false;
  }
  stopEvent(event);
  next.focus();
  if (!event.shiftKey) {
    noteMovedOn(state, handle, next, waits);
    if (!waits && !handle.channel.synchronous) {
      holdTabBackBehindLeave(handle.session, next, true);
    }
  }
  return true;
}

// An open list's item takes the focus in the next frame. A key within that frame, as the held keys after the one that opened a
// submenu are, still comes to the trigger or the popup, where it would start at the top of the list, or in the parent menu:
// the focus goes ahead of it instead, and the key runs on the highlighted item.
function followsFocusIntoList(state: ListState, handle: ListHandle, event: KeyboardEvent, activates: boolean): boolean {
  const { element, list } = handle;
  if (list().virtual === true || !state.focusWaits || !isFocusQueued() || state.floating === null || !isOpen(state, handle.session)) {
    return false;
  }
  // Or it still comes to the item the highlight has left.
  const item = element === state.floating.element ? itemOfEvent(state, event) : null;
  if (event.target !== element && (item === null || event.target !== item || item === elementsOf(state)[state.activeIndex ?? -1])) {
    return false;
  }
  // On Server the open comes at any time, also right ahead of a Tab: the browser took the focus on from the trigger, and the item took it back.
  const leaves = event.key === TAB && !handle.channel.synchronous && isPlain(event);
  if (!leaves && !activates && heldKindOf(state, handle, event, true) === null) {
    return false;
  }
  if (leaves && !event.shiftKey) {
    // Without a next control on the page the key stays the browser's, on from the trigger.
    settleHighlight(state, handle);
    return leaveOpeningList(state, handle, event);
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === ' ') {
    preventSpaceClick(element, event);
  }
  settleHighlight(state, handle);
  replayOnHighlight(state, event);
  return true;
}

// ADR 04 Amendments 2026-12-25, "the keys behind the click that opens a menu, before its focus manager attaches": the manager moves the focus
// in the frame after it attached. A key of that time ran on the trigger, and a bar's trigger has no use for an ArrowUp.
function goesAheadOfFocus(state: ListState, handle: ListHandle, event: KeyboardEvent, activates: boolean): boolean {
  const { element, list, session } = handle;
  if (state.activeIndex !== null || state.floating === null || event.target !== element || list().virtual === true || !isOpen(state, session) || !awaitsInitialFocus(session, list().nested === true)) {
    return false;
  }
  if (!activates && heldKindOf(state, handle, event, true) === null) {
    return false;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === ' ') {
    preventSpaceClick(element, event);
  }
  replayOnHighlight(state, event);
  return true;
}

// The review of the scenario suite, 2026-12-16: Base UI's list has the focus, and its selected item the highlight, in the
// open's commit. On Server the next keys come before that: on the trigger, whose Enter would close the list again, or in a
// Select's list that shows a round trip before its selected index, where Enter would choose an item at the top.
/**
 * Holds a keydown before any listener of its target hears it, while the list holds keys: Enter or Space on the trigger that
 * opened the list, and every key the list or its items act on, on the list itself. It runs again on the highlighted item.
 * The trigger's other keys are `holdKey`'s.
 * @returns `true` when the key was held.
 */
function holdPressedKey(state: ListState, handle: ListHandle, event: KeyboardEvent, isFloating: boolean): boolean {
  if (isKeyless(event) || replayedKeys.get(event)?.list === state || isComposingKey(event) || !enabledOf(handle.list())) {
    return false;
  }
  // A Space held down is one press on a trigger, which makes its click as the key comes up.
  if (event.repeat && event.key === ' ' && event.target === handle.element && !isFloating && state.heldKeys.at(-1)?.event.key === ' ') {
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
  const activates = activatesItem(event);
  let trigger: AttachedElement | null = null;
  if (holdingOpenOf(state, handle) !== true) {
    if (followsFocusIntoList(state, handle, event, activates) || (!isFloating && (holdBehindCharacters(state, handle, event, activates) || goesAheadOfFocus(state, handle, event, activates)))) {
      return true;
    }
    trigger = isFloating && isOpen(state, handle.session) ? silentSubmenuTrigger(state, event) : null;
    if (trigger === null || event.target !== trigger) {
      return false;
    }
  }
  let typeahead = false;
  beginHolding(state, true);
  if (event.key === TAB && handle.list().virtual !== true && (isFloating || event.target === handle.element)) {
    return leaveOpeningList(state, handle, event);
  }
  if (isFloating) {
    const kind = heldKindOf(state, handle, event, true);
    if (event.target !== handle.element && !itemOfEvent(state, event)) {
      return false;
    }
    if (kind === null && holdEscapeBehindKeys(state, event)) {
      return true;
    }
    if (kind === null && !activates) {
      if (dropsHeldKeys(event, handle.list())) {
        dropHeldKeys(state);
      }
      return false;
    }
    typeahead = kind?.typeahead === true;
  } else {
    const { element, list } = handle;
    const continuesSearch = continuesHeldSearch(state, handle, event);
    const isReference = element === referenceElementOf(state, handle.session) || element === openingTriggerOf(handle.session);
    if (!activates || continuesSearch || list().virtual === true || event.target !== element || !isReference || isTypeableElement(element) || isTriggersKey(state, handle, event)) {
      return false;
    }
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!isFloating && event.key === ' ') {
    preventSpaceClick(handle.element, event);
  }
  if (pushHeldKey(state, { handle, event, run: (held) => (state.heldOpen ? replayOnHighlight(state, held) : replayOn(handle.element, state, held)), followers: [], typeahead }) && activates) {
    state.heldForEnter = state.heldKeys.length;
  }
  if (trigger !== null) {
    holdForTrigger(state, handle.session, trigger);
  }
  return true;
}

// The held keys' replay once the list attached: in order, while the open state they were pressed under lasts, after the
// open's initial highlight (a wait for the list ends with the replay), and with useTypeahead's reset timer applied
// between the keys as it ran while they were held.
function replayHeldKeys(state: ListState, session: InteractionSession): void {
  if (!state.heldOpen && state.heldKeys[0]?.handle.channel.synchronous === true) {
    // On WebAssembly Blazor calls from a render, and renders what a letter chooses in it behind the call: the key behind the letter opened
    // the list without that item's index.
    queueMicrotask(() => runHeldKeys(state, session, false));
  } else {
    runHeldKeys(state, session, false);
  }
}

// The replay, or, `expired`, the bound's: then the keys run against the list as it is, attached or not, as they would have
// without the hold.
function runHeldKeys(state: ListState, session: InteractionSession, expired: boolean): void {
  if (state.heldKeys.length === 0) {
    return;
  }
  if (!expired && (state.floating === null || state.initialSync !== null || state.heldForTrigger !== null || state.heldForText || state.floating.awaitsOrder() || (state.heldOpen && (openingTriggerOf(session) !== null || state.floating.awaitsItems())))) {
    return;
  }
  const first = state.heldKeys[0]!.handle;
  if (!expired && (awaitsShow(state, session) || (state.heldOpen && isOpen(state, session) && (awaitsPositioner(state, first) || awaitsPopupFocus(state, first) || placementOf(state, first)?.awaited() === true)))) {
    return;
  }
  const held = state.heldKeys;
  // The keys after one on a submenu's trigger are the submenu's: run here, they chose an item of this menu.
  const forSubmenu = state.heldForTrigger !== null;
  const unordered = state.heldOpen && state.floating?.awaitsOrder() === true;
  dropHeldKeys(state);
  if (forSubmenu || unordered || state.heldOpen !== isOpen(state, session)) {
    return;
  }
  if (state.heldOpen && state.floating !== null) {
    const { element, list } = held[0]!.handle;
    takePlacement(state, held[0]!.handle);
    if (list().virtual !== true) {
      settleHighlight(state, held[0]!.handle);
    } else if (state.heldFromFirst && state.activeIndex === null) {
      highlightListEdge(element, 'first', undefined);
    }
    state.heldFromFirst = false;
  }
  runKeys(state, session, held, expired);
}

function runKeys(state: ListState, session: InteractionSession, held: readonly HeldKey[], expired: boolean): void {
  // ADR 04 Amendments 2026-12-30, "a press elsewhere while keys wait behind a close": what the person did last, behind all of the keys. The ones
  // that wait for a close would run on what was pressed, and a Tab would take the focus from it. A press from before the popup was there closes
  // the list once the popup judges it.
  const leave = held.at(-1)?.closes ?? (awaitsJudgement(session) ? () => {} : undefined);
  for (const [position, key] of held.entries()) {
    if (!state.handles.has(key.handle)) {
      continue;
    }
    if (leave !== undefined && key.event.key === TAB) {
      leave();
      return;
    }
    const trigger = expired ? null : silentSubmenuTrigger(state, key.event);
    if (trigger !== null) {
      holdAgain(state, held.slice(position));
      holdForTrigger(state, session, trigger);
      return;
    }
    const resetMs = key.handle.list().typeahead?.resetMs;
    if (state.typeahead.timer !== null && resetMs != null && pressedAtOf(key.event) - state.typeahead.pressedAt >= resetMs) {
      endTypeaheadSearch(state);
    }
    const doc = ownerDocument(key.handle.element);
    const before = state.floating ? activeElement(ownerDocument(state.floating.element)) : null;
    // Asked before the key runs: the arrow towards the previous menu of a bar closes its own menu first.
    const relayed = state.floating?.relays(key.event) === true;
    if (opensAsTrigger(state, key)) {
      replayOn(key.handle.element, state, key.event);
    } else {
      const run = (): void => key.run?.(key.event);
      if (state.heldOpen && isAnsweredLater(key.event) && position < held.length - 1) {
        const item = elementsOf(state)[state.activeIndex ?? -1];
        runBeforeKeys(doc, run);
        if (item && key.handle.channel.synchronous && !key.typeahead && activatesItem(key.event) && isOpen(state, session) && state.floating?.closesOnClick(item) === true) {
          // The keys run in a call of C#'s, and Blazor hears of the click once that is over.
          awaitItemPress(key.handle);
        }
      } else {
        run();
      }
      if (key.typeahead && key.event.key === ' ' && !state.heldOpen && key.opensNothing !== true && !isButtonElement(key.handle.element)) {
        // On any other trigger the Space opens the list as it comes up, also where it went on with a search.
        releaseSpace(key.handle.element, key.event);
      }
    }
    for (const follower of key.followers) {
      follower(state.heldOpen);
    }
    if (key.endsSearch === true) {
      endTypeaheadSearch(state);
    }
    const rest = held.slice(position + 1);
    if ((isAnsweredLater(key.event) || key.event.key === TAB) && holdBehindEscape(doc, leave === undefined ? rest.map(({ event }) => event) : [])) {
      if (rest.length > 0) {
        leave?.();
      }
      return;
    }
    if (key.event.key === TAB && isOutside(state, activeElement(doc))) {
      // The keys behind a Tab are the next control's.
      runKeysAtFocus(doc, rest.map(({ event }) => event));
      return;
    }
    if (!state.heldOpen && openingTriggerOf(session) !== null) {
      // The key asked for the open, again after C# declined one: the rest wait for it.
      beginHolding(state, true);
      holdAgain(state, rest);
      return;
    }
    if (!state.heldOpen && isOpen(state, session)) {
      // On WebAssembly the key has opened the list inside its event.
      beginHolding(state, true);
      holdAgain(state, rest);
      replayHeldKeys(state, session);
      return;
    }
    if (relayed) {
      // The bar moves its focus a microtask later, to the trigger of the next menu, which opens as it takes it.
      queueMicrotask(() => {
        if (!runKeysWhereFocusWent(state, rest, before) && state.heldOpen === isOpen(state, session)) {
          runKeys(state, session, rest, expired);
        }
      });
      return;
    }
    if (runKeysWhereFocusWent(state, rest, before)) {
      return;
    }
    // A replayed key can end the open state the rest were pressed under (WebAssembly's close inside the keydown).
    if ((!expired && state.heldOpen && state.floating === null) || state.heldOpen !== isOpen(state, session)) {
      return;
    }
  }
}

// The keys behind an Escape, or behind an Enter or Space that chose an item, wait for the close it asked for.
const isAnsweredLater = ({ key }: KeyboardEvent): boolean => key === 'Escape' || key === 'Enter' || key === ' ';

// The keys after one that took the focus out of the list, into a submenu, back to the parent menu or to the next menu of a
// bar, are that list's. Where the focus finds no list they are dropped: they were not meant for this one.
function runKeysWhereFocusWent(state: ListState, keys: readonly HeldKey[], before: Element | null): boolean {
  const doc = before?.ownerDocument;
  const now = doc ? activeElement(doc) : null;
  if (!doc || !state.heldOpen || now === before || !isOutside(state, now)) {
    return false;
  }
  for (const [position, { event }] of keys.entries()) {
    const focused = activeElement(doc) as AttachedElement | null;
    if (!isHTMLElement(focused) || !(focused[listKeyHold] || focused.closest('[role="menu"]'))) {
      break;
    }
    // Behind the key that closed a submenu, the one that opens it again waits for that close, with the keys after it.
    if (holdBehindClose(doc, keys.slice(position).map((key) => key.event))) {
      break;
    }
    replayOn(focused, state, event);
    if (isAnsweredLater(event) && holdBehindEscape(doc, keys.slice(position + 1).map((key) => key.event))) {
      break;
    }
  }
  return true;
}

// Whether an element with the focus belongs neither to the open list nor to its trigger; a submenu's is the parent menu's item.
function isOutside(state: ListState, focused: Element | null): boolean {
  if (focused === null || focused === focused.ownerDocument.body || contains(state.floating?.element, focused)) {
    return false;
  }
  return ![...state.handles].some((handle) => handle.element === focused && !handle.list().nested);
}

// The floating element's keydown (useListNavigation.ts:769-797): Shift+Tab's `leave`, then the common handling.
function floatingKeyDown(state: ListState, handle: ListHandle, dispatch: KeyDispatch): void {
  const event = dispatch.event;
  const list = handle.list();
  if (event.key === TAB && event.shiftKey && isOpen(state, handle.session) && list.virtual !== true) {
    // A keydown from inside a nested element with its own focus management, such as a dialog, is not handled.
    const target = getTarget(event);
    if (isElement(target) && !contains(handle.element, target)) {
      return;
    }
    if (!proceed(dispatch, handle)) {
      return;
    }
    stopDispatch(dispatch);
    // CMP-KEY-24, CMP-EVT-08 (ADR 04 Amendments 2026-11-03 (3)): on WebAssembly C# runs the close inside `leave` and
    // answers whether it was canceled; on Server the close is requested and the focus returns (fallback run).
    // Issue 297 (design point 10e-1 (a), chosen by the user 2026-11-25): the return element is read before the decision,
    // as useListNavigation.ts:771-792 reads it in the same handler; on WebAssembly C#'s close inside `leave` unmounts the
    // popup, and the unmount clears the active trigger the read falls back to (PSH-STA-45).
    const returnElement = handle.returnFocusElement() ?? referenceElementOf(state, handle.session);
    // Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26): the return element's focus reopens a bar menu in
    // this task, a reopen React's batching collapses, so the session hears of the close request first.
    noteCloseRequest(handle.session);
    const verdict = decide(handle.channel, LEAVE_POINT, event, 'run');
    const close = handle.channel.lastDecisionWasSynchronous
      ? null
      : requestListClose(handle.session, handle.channel, 'focus-out', () => requestOpen(handle, false, 'focus-out', event, null)!);
    if (verdict === 'run' && isHTMLElement(returnElement)) {
      returnElement.focus();
      if (close !== null) {
        holdKeysBehindShiftTab(state, handle, close);
      }
    }
    return;
  }
  commonKeyDown(state, handle, dispatch, handle.element);
}

// The trigger's focus, pointer and mouse handlers (useListNavigation.ts:812-834, :913-926).
function triggerFocus(state: ListState, handle: ListHandle, event: FocusEvent): void {
  if (event.target !== handle.element) {
    return;
  }
  if (isOpen(state, handle.session) && handle.list().virtual !== true) {
    state.index = -1;
    navigateTo(state, handle, event);
  }
}

function checkVirtualMouse(state: ListState, handle: ListHandle, event: MouseEvent): void {
  const list = handle.list();
  if (focusItemOnOpenOf(list) === 'auto' && isVirtualClick(event)) {
    state.focusItemOnOpen = list.virtual !== true;
  }
}

function checkVirtualPointer(state: ListState, handle: ListHandle, event: PointerEvent): void {
  const list = handle.list();
  const focusItemOnOpen = focusItemOnOpenOf(list);
  state.focusItemOnOpen = focusItemOnOpen;
  if (focusItemOnOpen === 'auto' && isVirtualPointerEvent(event)) {
    state.focusItemOnOpen = true;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The items' handlers, delegated on the floating element (useListNavigation.ts:685-750)
// ---------------------------------------------------------------------------------------------------------------

// The registered item an event's composed path reaches inside the floating element, innermost first.
function itemOfEvent(state: ListState, event: Event): HTMLElement | null {
  const floating = state.floating;
  if (!floating) {
    return null;
  }
  for (const node of event.composedPath()) {
    if (node === floating.element) {
      break;
    }
    if (isHTMLElement(node) && floating.registry.indexOf(node) !== -1) {
      return node;
    }
  }
  return null;
}

// `syncCurrentTarget` (useListNavigation.ts:515-525).
function syncCurrentTarget(state: ListState, handle: ListHandle, item: HTMLElement, event: Event): void {
  if (!isOpen(state, handle.session)) {
    return;
  }
  const index = state.floating?.registry.indexOf(item) ?? -1;
  if (index !== -1 && (state.index !== index || state.activeIndex !== index)) {
    state.index = index;
    navigateTo(state, handle, event);
  }
}

function itemFocus(state: ListState, handle: ListHandle, event: FocusEvent): void {
  const item = itemOfEvent(state, event);
  if (!item) {
    return;
  }
  state.forceSyncFocus = true;
  if (state.focusLeft && state.floating?.opensSubmenu(item) === true && state.floating.registry.indexOf(item) === state.activeIndex && isOpen(state, handle.session)) {
    // MenuSubmenuTrigger.tsx:254-258 clears the parent's highlight as the focus enters the submenu, and the focus coming
    // back sets it again. C# does the first, so on Server the clear can still be on its way: the return is an act it loses to.
    // Any other item keeps its highlight, and its focus can come back from Blazor's dialog of a lost connection, no act of the person.
    state.focusLeft = false;
    actSequence += 1;
    state.acts = actSequence;
    state.reportedIndex = undefined;
    reportHighlight(state, handle, event);
    return;
  }
  syncCurrentTarget(state, handle, item, event);
}

function itemClick(state: ListState, handle: ListHandle, event: MouseEvent): void {
  const item = itemOfEvent(state, event);
  // Safari; skipped under virtual focus, which keeps the real focus on the reference, and for an item whose Enter came before
  // a Tab that has moved on.
  if (item && handle.list().virtual !== true && !hasMovedOn(handle.session)) {
    item.focus({ preventScroll: true });
  }
  if (item && !handle.channel.synchronous && state.floating?.closesOnClick(item) === true) {
    awaitItemPress(handle);
  }
}

// ADR 04 Amendments 2026-12-24, "the keys behind a choice". A menu item's click is C#'s, through Blazor, so the page cannot tell
// when it has been answered: on Server the page asks behind it, and C# answers behind the renders it made. The keys and the presses
// that come meanwhile wait, as in Base UI the menu has closed by then.
function awaitItemPress(handle: ListHandle): void {
  let delivery: Delivery | null = null;
  const hold = holdKeysBehindChoice(handle.session, () => delivery?.received !== true);
  const press: ItemPress = { sessions: popupsAround(handle.session), pending: hold.pending };
  itemPress = press;
  // Blazor listens on the document, so C# hears of the click before the question.
  setTimeout(() => {
    const asked = handle.channel.report('OnItemPress', {});
    delivery = asked;
    handle.channel.whenLost(asked, () => {
      hold.drop();
      if (itemPress === press) {
        itemPress = null;
        dropHeldPress(ownerDocument(handle.element));
      }
    });
  }, 0);
}

/** A click on an item that closes its menu and the menus around it. */
interface ItemPress {
  readonly sessions: readonly InteractionSession[];
  /** Whether C# has still to answer it, or the menus' sessions to hear of the close. */
  readonly pending: () => boolean;
}

// The last such click on Server; a later one comes once this one has been answered.
let itemPress: ItemPress | null = null;

// ADR 04 Amendments 2026-12-24, "a press on a control waits for the keys before it at a Combobox's input": moves the highlight for the
// pointer, behind the keys that wait at the list's input, which would move on from an item they were not typed for.
function highlightForPointer(state: ListState, highlight: () => void, moved: boolean): void {
  for (const handle of state.handles) {
    if ((handle.element as AttachedElement)[ownKeysPointer]?.(highlight, moved) === true) {
      return;
    }
  }
  highlight();
}

function itemMouseMove(state: ListState, handle: ListHandle, event: MouseEvent): void {
  const item = itemOfEvent(state, event);
  if (!item || isStationaryWebKitPointer(event)) {
    return;
  }
  highlightForPointer(state, () => highlightForMouse(state, handle, item, event), event.movementX !== 0 || event.movementY !== 0);
}

function highlightForMouse(state: ListState, handle: ListHandle, item: HTMLElement, event: MouseEvent): void {
  state.forceSyncFocus = true;
  state.forceScrollIntoView = false;
  if (handle.list().focusItemOnHover !== false) {
    syncCurrentTarget(state, handle, item, event);
  }
}

// An item's `pointerleave` (React's per-element onPointerLeave): `pointerleave` does not bubble, so the floating handle
// hears it in the capture phase, where its target is the element the pointer left.
function itemPointerLeave(state: ListState, handle: ListHandle, event: PointerEvent): void {
  const item = event.target;
  if (!isHTMLElement(item) || (state.floating?.registry.indexOf(item) ?? -1) === -1) {
    return;
  }
  if (!state.pointerModality || event.pointerType === 'touch') {
    return;
  }
  if (event.screenX === state.pointerAt?.screenX && event.screenY === state.pointerAt.screenY) {
    // The list closes or moves under a resting pointer: no act of the person that came behind the keys before it.
    leaveItem(state, handle, event);
  } else {
    highlightForPointer(state, () => leaveItem(state, handle, event), false);
  }
}

function leaveItem(state: ListState, handle: ListHandle, event: PointerEvent): void {
  if (!isOpen(state, handle.session)) {
    return;
  }
  const list = handle.list();
  state.forceSyncFocus = true;
  const relatedTarget = event.relatedTarget as HTMLElement | null;
  if (list.focusItemOnHover === false || elementsOf(state).includes(relatedTarget)) {
    return;
  }
  if (list.resetOnPointerLeave === false) {
    return;
  }
  state.cancelQueuedFocus?.();
  state.cancelQueuedFocus = null;
  delete handle.session.dataRef.current[LIST_QUEUED_FOCUS_KEY];
  state.focusWaits = false;
  state.index = -1;
  navigateTo(state, handle, event);
  if (list.virtual !== true) {
    const floatingElement = state.floating?.element ?? null;
    const focused = activeElement(ownerDocument(floatingElement));
    if (floatingElement && contains(floatingElement, focused)) {
      floatingElement.focus({ preventScroll: true });
    }
  }
}

// ADR 04 Amendments 2026-11-26 (issue 312, chosen by the user 2026-11-26): a read beside `update` and `dispose`, which C#
// calls with `TwinHandle.ReadAsync`. SEL-FRM-18's third priority matches the filled text against these labels.
/** The rendered labels of a floating list handle's items (CMP-STA-06/07), each beside its item's id, in the order report's order. */
export interface CompositeListLabels {
  /** The items' ids, in index order, as the order report names them. */
  ids: string[];
  /** Each item's label, aligned with `ids`: its registered label, else its text element's text, else its own text. */
  labels: Array<string | null>;
}

/** A list handle: the twin handle with the read of its items' labels. */
export interface CompositeListTwinHandle extends TwinHandle {
  /**
   * Reads the floating handle's items' labels after the registry's pending rebuild; a reference handle, or a disposed
   * one, reads none.
   * @returns The `CompositeListLabels` JSON.
   */
  labels(): string;
}
// ---------------------------------------------------------------------------------------------------------------
// attachList: a list handle in its role
// ---------------------------------------------------------------------------------------------------------------

// The development warnings of useListNavigation.ts:272-287 (CMP-EDGE-03..05), with the `Iodine: ` prefix.
function warnListOptions(list: CompositeListOptions): void {
  if (list.allowEscape) {
    if (!list.loopFocus) {
      console.warn('Iodine: `useListNavigation` looping must be enabled to allow escaping.');
    }
    if (!list.virtual) {
      console.warn('Iodine: `useListNavigation` must be virtual to allow escaping.');
    }
  }
  if (orientationOf(list) === 'vertical' && list.grid) {
    console.warn('Iodine: In grid list navigation mode, the `orientation` should', 'be either "horizontal" or "both".');
  }
}

// Base UI warns on every render; the port warns where the options are set: at attach, and on an `update` that changed
// an option the warnings read.
function sameWarningInputs(a: CompositeListOptions, b: CompositeListOptions): boolean {
  return (
    a.allowEscape === b.allowEscape &&
    a.loopFocus === b.loopFocus &&
    a.virtual === b.virtual &&
    a.grid === b.grid &&
    orientationOf(a) === orientationOf(b)
  );
}

// ADR 04 Amendments 2026-11-03 (1).
/**
 * Attaches a list handle: it joins the popup's interactions session by token and shares the list's state with the
 * list's other handles. The floating handle resolves and orders the items, writes the
 * highlight and handles the list's keys and the items' pointer and focus events; a reference or trigger handle opens
 * the list from its keys. Every handle runs the typeahead its options carry.
 */
function attachList(
  elementOrId: Element | string | null,
  initialOptions: CompositeOptions,
  twinReference: DotNetTwin,
  initialReferences: TwinReferences,
  captures: TwinCaptures,
): TwinHandle {
  const element = resolveElement(elementOrId, captures?.[0]) as AttachedElement;
  const existing = element[attachedHandle];
  if (existing) {
    return existing;
  }

  const channel = createTwinChannel(twinReference);
  let options = initialOptions;
  let references = initialReferences;
  let referenceCaptures = captures;
  let disposed = false;
  const session = acquireSession(options.sessionToken ?? '');
  const isFloating = options.floating != null;
  const state = listStateOf(session) ?? createListState(session, options.list!);

  const handle: ListHandle = {
    element,
    channel,
    session,
    options: () => options,
    list: () => options.list ?? {},
    returnFocusElement: () => {
      const index = options.list?.nestedReturnFocusElement;
      const found = index == null ? null : resolveReference<Element>(references, index, referenceCaptures);
      return isHTMLElement(found) ? found : null;
    },
  };
  state.handles.add(handle);
  if (!isFloating) {
    noteListTrigger(element, () => listShownHighlight(element) === 'opening');
  }
  warnListOptions(handle.list());

  // The floating half: the registry and the items, resolved by id from C#'s registrations.
  const registry = isFloating ? createCompositeRegistry() : null;
  let items = new Map<string, AttachedItem>();
  let itemsByElement = new Map<Element, AttachedItem>();
  // The ids of the elements with an item's role that C# had the time to register, and did not.
  const passedItems = new Set<string>();
  let reportedIds: string[] | null = null;
  const orderReports = createOrderReports(channel);
  let derived: number[] = [];

  const deriveDisabled = (): number[] => {
    const result: number[] = [];
    registry?.elements.forEach((item, index) => {
      const attached = item ? itemsByElement.get(item) : undefined;
      if (attached?.disabled && !attached.focusableWhenDisabled) {
        result.push(index);
      }
    });
    return result;
  };

  // `itemsSent`: whether C# sent the registrations now. An item with an index of C#'s whose element left the document since
  // the last ones stays registered until the next: the others keep the old indices until then, and a registry without it
  // would pass for the rendered list (`hasRemovedElements`; the release-readiness work, 2026-12-17).
  const syncListItems = (registrations: ReadonlyArray<CompositeItemRegistration>, itemsSent: boolean): boolean => {
    if (!registry) {
      return false;
    }
    const next = new Map<string, AttachedItem>();
    for (const registration of registrations) {
      const found = resolveById(element, registration.id);
      const removed = found || itemsSent || registration.index == null ? undefined : items.get(registration.id);
      if (removed) {
        next.set(registration.id, removed);
      } else if (found) {
        next.set(registration.id, {
          id: registration.id,
          element: found,
          tabIndex: registration.tabIndex ?? null,
          disabled: registration.disabled ?? false,
          focusableWhenDisabled: registration.focusableWhenDisabled ?? false,
          omitTabIndex: registration.omitTabIndex ?? false,
          delegateButton: registration.delegateButton ?? false,
          ownButton: registration.ownButton ?? false,
          buttonNative: registration.buttonNative ?? false,
          submenuTrigger: registration.submenuTrigger ?? false,
          closesOnClick: registration.closesOnClick ?? false,
          label: registeredLabel(registration.label),
          textId: registration.textId ?? null,
          index: registration.index ?? null,
        });
      }
    }
    const nextElements = new Set<Element>();
    next.forEach((attached) => nextElements.add(attached.element));
    let changed = false;
    items.forEach((previous, id) => {
      if (next.get(id)?.element !== previous.element && !nextElements.has(previous.element)) {
        registry.unregister(previous.element);
        changed = true;
      }
    });
    next.forEach((attached, id) => {
      if (!sameRegistryFields(items.get(id), attached)) {
        registry.register(attached.element, {
          index: attached.index,
          label: attached.label,
          textElement: attached.textId === null ? null : resolveById(element, attached.textId),
        });
        changed = true;
      }
    });
    items = next;
    itemsByElement = new Map();
    next.forEach((attached, id) => {
      itemsByElement.set(attached.element, attached);
      passedItems.delete(id);
      correctDelegatedDisabled(attached);
    });
    return changed;
  };

  // The items the list shows and C# has not registered, but those of a list inside it. The batch that opens a submenu renders it inside its
  // trigger's menu, a round trip before the submenu's own handle attaches; its portal's node says that it is another popup.
  const isUnregistered = (item: Element): boolean => {
    if (itemsByElement.has(item) || passedItems.has(item.id)) {
      return false;
    }
    let list: (Element & { [attachedHandle]?: unknown }) | null = item.parentElement;
    while (list !== null && list !== element && list[attachedHandle] === undefined && !list.hasAttribute(PORTAL)) {
      list = list.parentElement;
    }
    return list === null || list === element;
  };

  let floatingPart: ListFloating | null = null;
  let referencePart: ListReference | null = null;

  if (registry) {
    floatingPart = {
      element,
      registry,
      channel,
      ownsTabIndex: (item) => {
        const attached = itemsByElement.get(item);
        return attached !== undefined && attached.tabIndex == null && !attached.omitTabIndex;
      },
      idOf: (item) => (item ? (itemsByElement.get(item)?.id ?? null) : null),
      derivedDisabledIndices: () => derived,
      keyDown: (event) => onKeyDown(event),
      // The review of 2026-12-01: a list with no items has no order to wait for.
      awaitsOrder: () =>
        options.reportItems === true && handle.list().mountsWhileClosed === true && options.orderApplied !== true && registry.elements.length > 0,
      orderUnderWay: () => orderReports.underWay(),
      // ADR 04 Amendments 2026-12-25, "a key over items C# has still to register". An item with an index of C#'s is part of a window that moves
      // with the keys, which count past what it shows.
      awaitsItems: () => {
        if (channel.synchronous || [...items.values()].some((attached) => attached.index !== null)) {
          return false;
        }
        return [...element.querySelectorAll(LIST_ITEMS)].some(isUnregistered);
      },
      passItems: () => [...element.querySelectorAll(LIST_ITEMS)].filter(isUnregistered).forEach((item) => passedItems.add(item.id)),
      relays: (event) =>
        handle.list().relayElement != null && event.key.startsWith('Arrow') && !isMainOrientationKey(event.key, orientationOf(handle.list())),
      opensSubmenu: (item) => itemsByElement.get(item)?.submenuTrigger === true,
      closesOnClick: (item) => {
        const attached = itemsByElement.get(item);
        return attached !== undefined && attached.closesOnClick && !attached.disabled;
      },
      resolveItems: () => {
        if (itemsNeedResolving(options.items, items) && syncListItems(options.items, false)) {
          registry.flush();
          derived = deriveDisabled();
        }
      },
    };
    // CMP-EVT-03 (E2): the ids in index order on each publication that changed them, when asked.
    registry.subscribe(() => {
      derived = deriveDisabled();
      if (options.reportItems) {
        const ids: string[] = [];
        for (const item of registry.elements) {
          const attached = item ? itemsByElement.get(item) : undefined;
          if (attached) {
            ids.push(attached.id);
          }
        }
        if (!(reportedIds && ids.length === reportedIds.length && ids.every((id, index) => id === reportedIds![index]))) {
          reportedIds = ids;
          orderReports.send(ids);
        }
      }
      // Issue 261: a highlight committed against a registry that still held removed elements was computed on the
      // previous list, where Base UI's key always meets the committed one (React commits the filter before the key). Until
      // the registry has caught up, the highlight follows its element to the element's new index, which is the index
      // Base UI's key would have computed, and its deferred report then goes out with the key's event; every other
      // publication stays positional (AriaCombobox.tsx:1198-1222).
      let moves: CompositeListHighlightReport[] | null = null;
      if (state.staleHighlight) {
        const moved = state.highlightedItem !== null && state.activeIndex !== null ? registry.indexOf(state.highlightedItem) : -1;
        if (moved !== -1 && moved !== state.activeIndex) {
          state.activeIndex = moved;
          state.index = moved;
        }
        state.staleHighlight = hasRemovedElements(registry.elements);
        if (!state.staleHighlight && state.staleMoves.length > 0) {
          // ADR 04 Amendments 2026-12-03: every move made while the registry was stale, in order, each with its own key;
          // the last is the current highlight, which is then reported again only if its element left the list.
          moves = staleMoveReports(state, registry, state.staleMoves);
          state.staleMoves.length = 0;
        }
      }
      // MNU-STA-20 (FilterDropdownRoot.tsx:109-125; the orchestrator's 2026-11-12 grant): a positional highlight must not
      // move silently to another item. With itemsChangeHighlight, when a different element now holds the highlighted index,
      // the list highlights its first item or clears the highlight before writing and reporting.
      const policy = handle.list().itemsChangeHighlight;
      if (policy !== undefined && state.activeIndex !== null && state.highlightedItem !== null && registry.elements[state.activeIndex] !== state.highlightedItem) {
        const query = [...state.references].map((reference) => reference.element).find((reference): reference is HTMLInputElement => reference instanceof HTMLInputElement)?.value.trim() ?? '';
        const first = policy === 'first' || (policy === 'auto' && query !== '');
        state.index = first && registry.elements.length > 0 ? getMinListIndex(registry.elements, []) : -1;
        // The moves came before the item change that moves the highlight now.
        if (moves !== null) {
          sendHighlights(state, handle, moves, null);
          moves = null;
        }
        navigateTo(state, handle, undefined);
      }
      if (state.awaitedIndex !== null && state.awaitedIndex === state.activeIndex && registry.elements[state.activeIndex] != null) {
        syncActiveIndex(state, handle, state.activeIndex);
      }
      writeHighlight(state, handle);
      if (!state.staleHighlight) {
        if (moves === null) {
          reportHighlight(state, handle, undefined);
        } else {
          sendHighlights(state, handle, moves, highlightReport(state, undefined));
        }
      }
    });
  } else {
    referencePart = { element, isReference: options.reference != null };
    state.references.add(referencePart);
  }

  // Listeners. One keydown per handle runs the list navigation, then the typeahead, after the consumer's veto.
  const handleKeyDown = (dispatch: KeyDispatch): void => {
    const event = dispatch.event;
    const list = handle.list();
    const typeaheadOnly = options.typeaheadOnly === true;
    if (enabledOf(list) && !typeaheadOnly) {
      if (isFloating) {
        floatingKeyDown(state, handle, dispatch);
      } else {
        triggerKeyDown(state, handle, dispatch);
      }
    }
    if (list.typeahead && (!typeaheadOnly || !isOpen(state, handle.session)) && typeaheadProceeds(dispatch, handle, event)) {
      const stoppedBefore = event.defaultPrevented;
      typeaheadKeyDown(state, handle, event);
      if (!stoppedBefore && event.defaultPrevented) {
        dispatch.stopped = true;
      }
    }
  };

  // A held key's replay: its verdict was asked, and its handled-key report sent, as it was pressed. An open list that takes
  // the focus hears it itself, as it would have: on the trigger an arrow starts at the list's edge, not at the highlight.
  const runHeldKey = (event: KeyboardEvent): void => {
    if (state.heldOpen && state.floating !== null && handle.list().virtual !== true) {
      replayOnHighlight(state, event);
    } else {
      handleKeyDown({ event, vetoed: false, stopped: false });
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // A key another module owns (skipListNavigation), or none at all: no handle acts on it, but it still ends the pointer modality, as
    // useListNavigation.ts:551-553's commonOnKeyDown does first for every key on the reference (MNU-KEY-22): a typed key
    // keeps a later pointer leave from resetting the highlight.
    if (skippedListKeys.has(event) || isKeyless(event)) {
      state.pointerModality = false;
      return;
    }
    // CMP-KEY-22's note of 2026-11-10 (found by TLB-STR-05): useButton returns from a disabled trigger's keydown before
    // the merged list navigation and typeahead run (internals/use-button/useButton.ts:116-119), whether it renders the
    // `disabled` attribute or, focusable when disabled, `aria-disabled="true"`; no key is handled and nothing is asked.
    if (!isFloating && isElementDisabled(element)) {
      return;
    }
    if (isFloating) {
      const delegated = findDelegatedItem(event, element, itemsByElement);
      if (delegated) {
        handleDelegatedButtonKeyDown(event, delegated);
      }
    }
    const dispatch: KeyDispatch = { event, vetoed: null, stopped: false };
    // ADR 01's row of a popup element the opening render creates: a key the unattached list acts on waits for it.
    if (isFloating || options.typeaheadOnly === true || !holdKey(state, handle, dispatch, runHeldKey)) {
      handleKeyDown(dispatch);
    }
    // Option (i) (ADR 04 Amendments 2026-10-22, 2026-11-03 (3)): a key stopped here never reaches Blazor's dispatcher.
    if (dispatch.stopped && options.reportHandledKeys && !channel.lastDecisionWasSynchronous) {
      channel.report('OnKeyHandled', { event: eventInfo(event) });
    }
    // CMP-KEY-14 (Deliverable 7; MenuRoot.tsx:692-699): a menubar's root does not hear the keydowns of a menu portaled
    // outside it, so the floating handle relays one no listener stopped to the root its `relayElement` names; the root
    // stops what it handles.
    // MNU-KEY-20 (the Dialog audit's F1 follow-up, 2026-12-01): a key a popup marked for the composites around it is a
    // stopped key to the two paths below, as React's stop at a toolbar's menu popup (MenuPopup.tsx:169-173) is.
    const marked = compositeKeyBoundaryOf(event) !== undefined;
    const relayElement = handle.list().relayElement;
    if (isFloating && relayElement != null && !event.cancelBubble && !marked) {
      relayKeyboardEvent(resolveReference<Element>(references, relayElement, referenceCaptures), event);
    }
    // CMP-KEY-27, CMP-DIS-01 (Deliverable 6): React bubbles a portaled child popup's keydown through the React tree to its
    // parent popup's handlers, so a nested list's close key that is also the parent's main key moves the parent. The
    // port's child popup is outside the parent popup's DOM: a keydown no listener stopped is handed to the parent list's
    // floating handle, unless its path already reaches that element.
    if (isFloating && !event.cancelBubble && !marked) {
      const parentFloating = parentListFloatingOf(session);
      if (parentFloating && !event.composedPath().includes(parentFloating.element)) {
        parentFloating.keyDown(event);
      }
    }
  };

  // Design point 2 (c): an item's Space while typing is prevented before the item's own `button` listener runs, as
  // Base UI's item handler does (useMenuItemCommonProps.ts:85-88, SelectItem.tsx:161-169); `button` skips a prevented
  // Space on a `menuitem*`, `option` or `gridcell`.
  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (!isFloating) {
      state.keyOnOpenList = isOpen(state, handle.session) ? event : null;
      if (options.reference?.field === true && holdForField(event)) {
        return;
      }
    }
    if (holdPressedKey(state, handle, event, isFloating) || !isFloating) {
      return;
    }
    if (event.key === ' ' && state.typeahead.typing && itemOfEvent(state, event)) {
      event.preventDefault();
      return;
    }
    const item = event.key === 'Enter' || event.key === ' ' ? itemOfEvent(state, event) : null;
    if (item !== null && awaitsButton(item) && !event.defaultPrevented) {
      holdKeysFrom(session, event, () => awaitsButton(item), true);
    }
  };

  // ADR 04 Amendments 2026-12-25, "the keys in a menu's filter before its script": the filter's handle reports the typed text and says what each
  // key does (`getMenuFilterKeyAction`). Until it is there the keys that go to the list, and a Shift+Tab, wait; those that move the caret of a
  // text do so at once. A script that has not come by the bound of the first wait may never come: the next keys wait no more.
  let fieldGivenUp = false;
  let stopFieldBound: (() => void) | null = null;
  const holdForField = (event: KeyboardEvent): boolean => {
    if (fieldGivenUp || !awaitsFieldHandle(element) || !isOpen(state, session) || isComposingKey(event) || event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && (element as HTMLInputElement).value !== '') {
      skipListNavigation(event);
      return false;
    }
    if (event.key === TAB ? !event.shiftKey : event.shiftKey || !FIELD_LIST_KEYS.has(event.key)) {
      return false;
    }
    stopFieldBound ??= channel.whenAnswering(() => {
      fieldGivenUp = true;
    });
    holdKeysFrom(session, event, () => element.isConnected && awaitsFieldHandle(element), true);
    return true;
  };

  // ADR 04 Amendments 2026-12-25, "an Enter on a menu's item before the item's script": an item the list doesn't act for has a `button` handle of
  // its own, whose script can come after the list's.
  const awaitsButton = (item: HTMLElement): boolean => item.isConnected && itemsByElement.get(item)?.ownButton === true && !hasButtonHandle(item);

  const onFocusOut = (event: FocusEvent): void => {
    if (isFloating && !contains(element, isElement(event.relatedTarget) ? event.relatedTarget : null)) {
      state.focusLeft = true;
    }
    typeaheadFocusOut(state, handle, event);
  };

  const onListDelegatedKeyUp = (event: KeyboardEvent): void => {
    const delegated = findDelegatedItem(event, element, itemsByElement);
    if (delegated) {
      handleDelegatedButtonKeyUp(event, delegated);
    }
  };

  const onListDelegatedDisabledPress = (event: Event): void => {
    const delegated = findDelegatedItem(event, element, itemsByElement);
    if (delegated?.disabled) {
      event.preventDefault();
    }
  };

  const listeners: [string, EventListener, boolean][] = isFloating
    ? [
        ['keydown', onKeyDownCapture as EventListener, true],
        ['keydown', onKeyDown as EventListener, false],
        ['keyup', onListDelegatedKeyUp as EventListener, false],
        ['click', onListDelegatedDisabledPress, true],
        ['pointerdown', onListDelegatedDisabledPress, true],
        ['focusout', onFocusOut as EventListener, false],
        ['focusin', ((event: FocusEvent) => enabledOf(handle.list()) && itemFocus(state, handle, event)) as EventListener, false],
        ['click', ((event: MouseEvent) => enabledOf(handle.list()) && itemClick(state, handle, event)) as EventListener, false],
        ['mousemove', ((event: MouseEvent) => enabledOf(handle.list()) && itemMouseMove(state, handle, event)) as EventListener, false],
        ['pointerleave', ((event: PointerEvent) => enabledOf(handle.list()) && itemPointerLeave(state, handle, event)) as EventListener, true],
        [
          'pointermove',
          ((event: PointerEvent) => {
            if (enabledOf(handle.list()) && !isStationaryWebKitPointer(event)) {
              state.pointerModality = true;
              state.pointerAt = { screenX: event.screenX, screenY: event.screenY };
            }
          }) as EventListener,
          false,
        ],
      ]
    : [
        ['keydown', onKeyDownCapture as EventListener, true],
        ['keydown', onKeyDown as EventListener, false],
        ['focusout', onFocusOut as EventListener, false],
        ['focus', ((event: FocusEvent) => enabledOf(handle.list()) && triggerFocus(state, handle, event)) as EventListener, false],
        ['pointerdown', ((event: PointerEvent) => enabledOf(handle.list()) && checkVirtualPointer(state, handle, event)) as EventListener, false],
        ['pointerenter', ((event: PointerEvent) => enabledOf(handle.list()) && checkVirtualPointer(state, handle, event)) as EventListener, false],
        ['mousedown', ((event: MouseEvent) => enabledOf(handle.list()) && checkVirtualMouse(state, handle, event)) as EventListener, false],
        ['click', ((event: MouseEvent) => enabledOf(handle.list()) && checkVirtualMouse(state, handle, event)) as EventListener, false],
      ];
  for (const [type, listener, capture] of listeners) {
    element.addEventListener(type, listener, capture);
  }

  // The first publication, then the open sync of a floating element mounted open (CMP-STA-37; ADR 01 Amendments
  // 2026-10-27: a handle the opening render creates attaches from OnAfterRender).
  if (registry && floatingPart) {
    syncListItems(options.items, true);
    registry.flush();
    derived = deriveDisabled();
    // A kept-mounted list's new floating element: the waiting moves named the previous one's items.
    dropStaleMoves(state);
    state.floating = floatingPart;
    // The first publication ran before the list's floating handle was this one, so a highlight a C# request committed
    // through a handle that attached first (the reference, on WebAssembly) was reported naming no item; reported again,
    // it names its item now (2026-12-01: `menu.filter.spec.ts`'s autoHighlight "always" title, 5 of 20 on WebAssembly).
    reportHighlight(state, handle, undefined);
  }
  // The presses behind the choice of a menu's item wait for it: those on the popup, and on the trigger or the backdrop before the
  // list's floating handle has attached. The popup of a menu with a filter is a dialog.
  const opens = element.getAttribute('aria-haspopup');
  const isMenuTrigger = opens === 'menu' || (opens === 'dialog' && element.hasAttribute(CLICK_TRIGGER_ATTRIBUTE));
  const stopOwningPresses =
    channel.synchronous || !(isFloating || isMenuTrigger)
      ? null
      : addPressOwner({
          element,
          choicePending: () => (itemPress?.sessions.includes(session) === true && itemPress.pending()) || (!isFloating && listHoldsChoice(element)),
          keysBehind: () => !isFloating && listHoldsBehindChoice(element),
          // A question the menu took with it has settled.
          answered: () => true,
          opening: () => [...state.references].some((reference) => listShownHighlight(reference.element) === 'opening'),
          owns: (target) => isInPopupTree(session, target) || (!isFloating && isBehindBackdropOf(element, target)),
          // ADR 04 Amendments 2026-12-25, "the application's button behind a choice the list still holds".
          awaits: (target) => !isFloating && listHoldsChoice(element) && target.closest(PRESSED_CONTROLS) !== null,
          whenAnswering: (callback) => channel.whenAnswering(callback),
        });
  applyHighlightRequest(state, handle);
  if (registry) {
    syncOpenAndMount(state, handle);
    takePlacement(state, handle);
    replayHeldKeys(state, session);
  } else {
    session.dataRef.current.orientation = orientationOf(handle.list());
    writeHighlight(state, handle);
    // A press made before this handle listened, which the trigger replays (early-press.ts): its event says whether the
    // open focuses the first item, as the listeners above read it from a press they hear.
    const earlyPress = readEarlyPress(element);
    if (earlyPress !== null && enabledOf(handle.list())) {
      checkVirtualMouse(state, handle, earlyPress);
    }
  }

  const stopTypeaheadWitness =
    options.typeaheadOnly === true && !channel.synchronous ? setTypeaheadWitness(element, () => handle.list().typeahead?.awaited === true && !isOpen(state, session)) : null;

  const twinHandle: CompositeListTwinHandle = {
    update(nextOptionsJson: string, nextReferences?: TwinReferences, nextCaptures?: TwinCaptures) {
      if (disposed) {
        return;
      }
      // Issue 433: a render of a closed session ends the open the mark belongs to.
      if (!isOpen(state, session)) {
        clearOpenFocus(session);
      }
      const previous = handle.list();
      const next = parseUpdate(nextOptionsJson, options);
      options = next.options;
      if (nextReferences !== undefined) {
        references = nextReferences;
        referenceCaptures = nextCaptures;
      }
      const list = handle.list();
      if (!sameWarningInputs(previous, list)) {
        warnListOptions(list);
      }
      if (registry && (next.itemsSent || itemsNeedResolving(options.items, items)) && syncListItems(options.items, next.itemsSent)) {
        registry.flush();
      }
      if (registry) {
        derived = deriveDisabled();
      }
      session.dataRef.current.orientation = orientationOf(list);
      if (focusItemOnOpenOf(list) !== focusItemOnOpenOf(previous) && (!isOpen(state, session) || focusItemOnOpenOf(list) !== 'auto')) {
        state.focusItemOnOpen = focusItemOnOpenOf(list);
      }
      // Decision 6's revision rule (the scenario suite, 2026-12-15): an index C# sent before it heard of the user's last
      // highlight in the open list is older than that highlight, and moves neither it nor the word being typed.
      if (selectedIndexOf(list) !== selectedIndexOf(previous) && (!isOpen(state, session) || state.acts <= (list.selectedIndexAct ?? 0))) {
        onSelectedIndexChange(state, handle);
      }
      applyHighlightRequest(state, handle);
      writeHighlight(state, handle);
      // The family's first order applied: the closed keys held for it replay.
      if (registry) {
        takePlacement(state, handle);
        replayHeldKeys(state, session);
      }
    },
    labels() {
      const ids: string[] = [];
      const labels: Array<string | null> = [];
      if (!disposed && registry) {
        registry.flush();
        registry.elements.forEach((item, index) => {
          const attached = item ? itemsByElement.get(item) : undefined;
          if (attached) {
            ids.push(attached.id);
            labels.push(registry.labels[index] ?? null);
          }
        });
      }
      return JSON.stringify({ ids, labels } satisfies CompositeListLabels);
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      orderReports.stop();
      delete element[attachedHandle];
      delete element[listEdgeHighlight];
      delete element[listItemsResolve];
      delete element[listActCount];
      delete element[listItemHighlight];
      delete element[listMoveFrom];
      delete element[listKeyHold];
      delete element[opensByFilter];
      delete element[typedListOpen];
      delete element[heldKeysKeep];
      delete element[heldKeysDrop];
      delete element[listPlacementEnd];
      delete element[heldKeyQuery];
      delete element[heldChoiceQuery];
      delete element[heldBehindChoiceQuery];
      delete element[shownHighlightQuery];
      delete element[listHighlightClear];
      for (const [type, listener, capture] of listeners) {
        element.removeEventListener(type, listener, capture);
      }
      stopFieldBound?.();
      stopOwningPresses?.();
      stopTypeaheadWitness?.();
      state.handles.delete(handle);
      if (referencePart) {
        state.references.delete(referencePart);
        endListOpen(session, element);
      }
      if (registry) {
        noteListFloating(session, element, false);
      }
      if (registry && state.floating === floatingPart) {
        state.stopWaitForShow?.();
        state.stopReopenWatch?.();
        state.floating = null;
        // The unmount's effects (CMP-STA-33's reset, CMP-FOC-08), with the options of the handle that unmounted.
        syncOpenAndMount(state, handle);
        registry.dispose();
        // Issue 433: the mark names an item of the list that unmounted, even while the session stays open.
        clearOpenFocus(session);
      }
      releaseListState(state, session);
      releaseSession(session);
    },
  };
  element[listItemsResolve] = () => state.floating?.resolveItems();
  // useMenuFilterKeyDown.ts:157-165: the edge index over an empty disabled list, highlighted with the keydown.
  element[listEdgeHighlight] = (edge, event) => {
    if (edge === null) {
      if (state.activeIndex === null) {
        return false;
      }
      state.index = -1;
      navigateTo(state, handle, event);
      return true;
    }
    const elements = elementsOf(state);
    const index = edge === 'first' ? getMinListIndex(elements, []) : getMaxListIndex(elements, []);
    if (!elements[index]) {
      return false;
    }
    state.index = index;
    navigateTo(state, handle, event);
    return true;
  };
  element[listActCount] = () => state.acts;
  element[listItemHighlight] = (item, event) => {
    const index = elementsOf(state).indexOf(item as HTMLElement);
    if (index === -1) {
      return false;
    }
    state.index = index;
    navigateTo(state, handle, event);
    return true;
  };
  element[listMoveFrom] = (item, event) => {
    const index = elementsOf(state).indexOf(item as HTMLElement);
    if (index === -1) {
      return false;
    }
    state.index = index;
    commonKeyDown(state, handle, { event, vetoed: false, stopped: false }, element);
    return true;
  };
  if (!isFloating) {
    element[listKeyHold] = (event, replay) => holdFollowedKey(state, handle, event, replay);
    element[heldKeyQuery] = (event) => (event === null ? state.heldKeys.length > 0 : state.heldKeys.some((held) => held.event === event));
    // Read from the keys themselves: the rest of the keys a replay holds again (an open C# declined, a submenu's trigger) keep
    // their Enter, and `heldForEnter` counts only the ones held on their own.
    element[heldChoiceQuery] = () => holdsClosed(state) || choiceAt(state) !== -1 || holdsLeave(state);
    element[heldBehindChoiceQuery] = () => {
      if (holdsClosed(state)) {
        return opensBehindCharacters(state);
      }
      const at = choiceAt(state);
      return holdsLeave(state) || (at !== -1 && (at < state.heldKeys.length - 1 || choosesInSubmenu(state, handle)));
    };
    element[heldKeysKeep] = () => {
      state.heldForEnter = state.heldKeys.length;
    };
    element[heldKeysDrop] = () => {
      const close = state.heldKeys.at(-1)?.closes;
      dropHeldKeys(state);
      close?.();
    };
    element[shownHighlightQuery] = () =>
      // The initial highlight of an open can wait for the list's items: until it is there, the list has still to open.
      holdingOpenOf(state, handle) === true || state.heldKeys.length > 0 || (state.initialSync !== null && isOpen(state, session)) ? 'opening' : isOpen(state, session) ? state.activeIndex : null;
    element[typedListOpen] = (expected, highlightsFirst, again) => {
      // Issue 541: under autoHighlight an emptied text keeps the highlight (AriaCombobox.tsx:1123-1189, ComboboxInput.tsx:
      // 311-316), so the keys typed before it, which Base UI ran in the list the text before showed, move on from the place
      // they would have reached: they stay, from the first item still, and now wait for the emptied text's items.
      if (expected === 'kept') {
        state.heldForText = state.heldKeys.length > 0;
        expectTypedOpen(session, null);
        return;
      }
      const awaited = again && state.heldForText;
      state.heldForText = expected === true;
      if (expected === 'answered') {
        if (state.heldKeys.length > 0) {
          boundHeldKeys(state, handle);
          replayHeldKeys(state, session);
        }
        return;
      }
      // The close of an earlier text tells of the same open again: the keys held for it stay.
      if (expected !== 'declined' && !(expected === true && awaited)) {
        dropHeldKeys(state);
      }
      state.heldFromFirst = expected === true && highlightsFirst;
      expectTypedOpen(session, expected === true ? element : null);
    };
  }
  if (isFloating) {
    element[listPlacementEnd] = () => {
      takePlacement(state, handle);
      replayHeldKeys(state, session);
    };
  }
  element[listHighlightClear] = (event) => {
    if (state.activeIndex === null) {
      return false;
    }
    commitHighlight(state, handle, null, event);
    return true;
  };
  element[attachedHandle] = twinHandle;
  if (options.trigger != null) {
    element[opensByFilter] = true;
  }
  if (!isFloating && listensAsSubmenuTrigger(element)) {
    element[submenuArrival]?.();
  }
  // ADR 04 Amendments 2026-12-05: the popup's keys meet the list from here on, so a focus manager holding its initial focus
  // for it (`initialFocusAwaitsList`) runs it now, as Base UI's frame finds the list's props on the popup. Last, so the
  // focus that runs meets a handle fully attached.
  if (registry) {
    noteListFloating(session, element, true);
  }
  return disposeOnLost(channel, twinHandle);
}

// The typeahead runs after the list navigation of the same keydown under the same veto (mergeProps runs the consumer's
// handler first, and its preventBaseUIHandler() skips both); a key it does not act on asks nothing.
function typeaheadProceeds(dispatch: KeyDispatch, handle: ListHandle, event: KeyboardEvent): boolean {
  if (dispatch.vetoed !== null) {
    return !dispatch.vetoed;
  }
  const actsOnKey = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  return !actsOnKey || proceed(dispatch, handle);
}

// useListNavigation.ts:389-403 for a change of `selectedIndex` while the list is open and mounted; useTypeahead's reset.
function onSelectedIndexChange(state: ListState, handle: ListHandle): void {
  const list = handle.list();
  if (enabledOf(list) && isOpen(state, handle.session) && state.floating) {
    const selectedIndex = selectedIndexOf(list);
    state.index = selectedIndex ?? -1;
    if (state.focusItemOnOpen && selectedIndex != null) {
      state.forceScrollIntoView = true;
      navigateTo(state, handle);
    }
  }
  typeaheadOnOpenOrSelectedChange(state, handle);
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
