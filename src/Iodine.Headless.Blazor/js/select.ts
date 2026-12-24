// The `select` component module (ADR 04 §1's component row, its `select` row dated 2026-11-04 by M5 track 9; Amendments
// 2026-11-03 (4), `activate` on the `select` twin, chosen by the user 2026-11-03; contract docs/components/select.md).
// Four kinds of handle, one per part that owns a twin:
// - The Positioner's: aligned placement after the positioning module's first pass (SEL-POS-03..19), its fallback and the
//   latch's report, scroll-grow (SEL-POS-11, 22, 23), the scroll arrows' visibility (SEL-STA-29, SEL-POS-12), the window
//   resize close while aligned (SEL-DIS-06), and the items' press-and-release gates and click classification, delegated
//   from the Positioner (SEL-PTR-05..09, 12, 22), each activation asking `activate` (fallback run).
// - The List's: its style, which the Positioner's handle writes the aligned layout over (SEL-DOM-32).
// - Each scroll arrow's: the 40 ms auto-scroll while hovered (SEL-PTR-15..17), which clears the highlight through the popup's
//   `composite` list handle, and its `data-visible` (SEL-DOM-44).
// - The Trigger's: the release check of the opening press (SEL-PTR-04, a 0 ms macrotask, one document `mouseup`, the 5 px
//   slip) and its blur's related target (SEL-FOC-10).
// Transcribed from Base UI v1.9.0: select/popup/SelectPopup.tsx:85-176, 195-419, 535-592; select/item/SelectItem.tsx:
// 153-236; select/scroll-arrow/SelectScrollArrow.tsx:86-235; select/trigger/SelectTrigger.tsx:104-207; select/root/
// SelectRoot.tsx:342-350. It composes `dom` (the aligned band, the scroll offsets, the pseudo-element bounds), `positioning`
// (setAligned, readPlacement), `interactions` (isVirtualClick, isOpenAt, and the keys behind a held press, issue 547), `button`
// (isElementDisabled), `composite` (clearListHighlight, the scroll arrows' clear of the popup list's highlight; listHoldsChoice)
// and `platform`.
import { isElementDisabled } from './button';
import { clearListHighlight, endListPlacement, hearListMatch, listHoldsChoice, listHoldsKeys, setListPlacement, type ListPlacement } from './composite';
import {
  activeElement,
  backdropCutoutId,
  contains,
  getCssDimensions,
  getMaxScrollOffset,
  getTarget,
  isElement,
  isHTMLElement,
  isMouseWithinBounds,
  normalizeScrollOffset,
  ownerDocument,
  ownerWindow,
  PART_OPEN_SELECTOR,
  SCROLL_EDGE_TOLERANCE_PX,
  styleWriter,
  type StyleLayer,
} from './dom';
import { decide } from './decide';
import { eventInfo } from './event-info';
import { holdSubmits } from './held-submit';
import { behindEscapeKindOf, closeBehindKeysAt, isOpenAt, isVirtualClick, keptKeyOf, onFocusLeftBehindClose, runKeyBehindEscape, swallowKeyUps, type KeptKey } from './interactions';
import { platform } from './platform';
import { setAligned } from './positioning';
import { observeOpenInput } from './transitions';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  resolveReference,
  type Delivery,
  type DotNetTwin,
  type TwinCaptures,
  type TwinChannel,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  keyedAttach,
} from './twin';

// ---------------------------------------------------------------------------------------------------------------
// Constants and types
// ---------------------------------------------------------------------------------------------------------------

/** The name of the decision point asked before an item click activates the item. */
export const ACTIVATE_POINT = 'activate';

/** The part literals of the handles. */
export const POSITIONER_PART = 'positioner';
export const LIST_PART = 'list';
export const SCROLL_ARROW_PART = 'scroll-arrow';
export const TRIGGER_PART = 'trigger';

// select/trigger/SelectTrigger.tsx:27 (SEL-PTR-05).
export const SELECTED_DELAY = 400;

// select/scroll-arrow/SelectScrollArrow.tsx:118 (SEL-PTR-15/16).
export const SCROLL_STEP_DELAY = 40;

// SEL-POS-07's port note of 2026-12-12: an open's first aligned placement waits, hidden, for C# to join the rendered
// items' order report, which resolves the texts it measures: about a round trip after the first positioning pass. Past
// this bound, counted from the first attempt held, it places with the texts C# has. The bound ends only a wait that has
// gone wrong (an order report that never comes), as `composite`'s bound on held keys does.
/** The longest an open's first aligned placement waits for C# to join the rendered items, in milliseconds. */
export const FIRST_PLACEMENT_WAIT_MS = 1_000;

// SEL-POS-08 (select/popup/SelectPopup.tsx:286-297).
const PADDING_X = 5;
const TRIGGER_COLLISION_THRESHOLD = 20;
const DEFAULT_MARGIN = 10;
const DEFAULT_MIN_HEIGHT = 100;

// SEL-DOM-27, SEL-DOM-32 (select/popup/utils.ts:7-12).
const LIST_FUNCTIONAL_STYLES: ReadonlyArray<readonly [string, string]> = [
  ['position', 'relative'],
  ['max-height', '100%'],
  ['overflow-x', 'hidden'],
  ['overflow-y', 'auto'],
];

// SEL-POS-19 (select/popup/SelectPopup.tsx:565-592).
const TRANSFORM_STYLE_RESETS: ReadonlyArray<readonly [string, string]> = [
  ['transform', 'none'],
  ['scale', '1'],
  ['translate', '0 0'],
];

const OPTION_SELECTOR = '[role="option"]';
// The trigger's state attribute while no value is selected (SelectTrigger's `data-placeholder`, SEL-DOM-04).
const PLACEHOLDER_ATTRIBUTE = 'data-placeholder';

/** The options of a `select` handle; mirrors `SelectOptions` in C#. */
export interface SelectOptions extends TwinOptions {
  part: typeof POSITIONER_PART | typeof LIST_PART | typeof SCROLL_ARROW_PART | typeof TRIGGER_PART;
  open?: boolean;
  mounted?: boolean;
  ending?: boolean;
  alignItemWithTrigger?: boolean;
  touchOpened?: boolean;
  highlightItemOnHover?: boolean;
  rtl?: boolean;
  hasSelectedValue?: boolean;
  selectedTextId?: string | null;
  firstTextId?: string | null;
  firstItemId?: string | null;
  itemsRevision?: number;
  trigger?: number | null;
  popup?: number | null;
  list?: number | null;
  /** The trigger's names the hidden input, where the root names a form. */
  value?: number | null;
  positioner?: number | null;
  direction?: 'up' | 'down' | null;
  /**
   * Issue 547: the number of the last item activation C# ran, sent in an update that follows the renders it made. The trigger's is the number
   * of the last `OnValueAwait` it answered, behind the value the hidden input takes.
   */
  activationAck?: number;
}

interface Scale {
  x: number;
  y: number;
}

interface Rect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const positionerHandle = Symbol('iodine.select.positioner');
// Interim review B2: arrows whose handle attached before the positioner's wait here, and the positioner adopts them.
const waitingArrows = Symbol('iodine.select.waitingArrows');
// The attached Positioners, which a trigger reads live (select/trigger/SelectTrigger.tsx:186-191): an open's batch mounts the
// Positioner after the trigger's after-render, so the trigger's own reference can lag one update behind.
const positioners = new Set<PositionerState>();
const listHandle = Symbol('iodine.select.list');
const arrowHandle = Symbol('iodine.select.arrow');
const triggerHandle = Symbol('iodine.select.trigger');
const valueChosen = Symbol('iodine.select.value-chosen');
// The pointer type of the last press on a trigger while its popup was closed, `''` for a key: how the next open is made.
const lastPress = new WeakMap<Element, string>();

interface SelectElement extends HTMLElement {
  [positionerHandle]?: PositionerState;
  [waitingArrows]?: Set<ArrowState>;
  [listHandle]?: TwinHandle;
  [arrowHandle]?: TwinHandle;
  [triggerHandle]?: TwinHandle;
  /** The trigger's: an item chooses a value that C# has yet to make, so the form's submission waits. */
  [valueChosen]?: () => void;
}

/** A part whose presses wait behind a choice made by a key (issue 547): the Positioner, and the trigger before it attaches. */
interface PressOwner {
  readonly element: HTMLElement;
  /** Whether a choice made by a key is under way: the list holds its Enter, or C# has not acknowledged its activation. */
  choicePending(): boolean;
  /** Whether an element is the part's own: a press on it waits. */
  owns(target: Element): boolean;
  /** Calls back once C# answers again after a wait that has gone wrong (`TwinChannel.whenAnswering`). */
  whenAnswering(callback: () => void): () => void;
}

/** The Positioner handle's state, which the arrows and the trigger of the same select read. */
interface PositionerState extends PressOwner {
  readonly element: HTMLElement;
  readonly handle: TwinHandle;
  trigger(): HTMLElement | null;
  readonly arrows: Set<ArrowState>;
  options: SelectOptions;
  popup(): HTMLElement | null;
  list(): HTMLElement | null;
  scroller(): HTMLElement | null;
  items(): HTMLElement[];
  updateArrowVisibility(): void;
  scheduleArrowVisibility(): void;
}

interface ArrowState {
  readonly element: HTMLElement;
  readonly direction: 'up' | 'down';
}

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for the L3 titles)
// ---------------------------------------------------------------------------------------------------------------

// SEL-POS-18 (floating-ui's platform.getScale, through `dom`'s CSS dimensions).
/**
 * Returns an element's rendered scale: its box size over its CSS size.
 * @param element The element.
 * @returns The horizontal and vertical scale; 1 when not measurable.
 */
export function getScale(element: HTMLElement): Scale {
  const rect = element.getBoundingClientRect();
  const { width, height } = getCssDimensions(element);
  let x = width ? rect.width / width : 1;
  let y = height ? rect.height / height : 1;
  if (!x || !Number.isFinite(x)) {
    x = 1;
  }
  if (!y || !Number.isFinite(y)) {
    y = 1;
  }
  return { x, y };
}

function normalizeRect(rect: DOMRect | DOMRectReadOnly, scale: Scale): Rect {
  const left = rect.left / scale.x;
  const top = rect.top / scale.y;
  const width = rect.width / scale.x;
  const height = rect.height / scale.y;
  return { top, left, width, height, right: left + width, bottom: top + height };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

// select/popup/SelectPopup.tsx:535-538.
/**
 * Reads the popup's maximum height: its computed `max-height` in pixels, `Infinity` for any other or a zero value.
 * @param styles The popup's computed styles.
 * @returns The maximum height.
 */
export function getMaxPopupHeight(styles: CSSStyleDeclaration): number {
  const maxHeight = styles.maxHeight;
  return maxHeight.endsWith('px') ? parseFloat(maxHeight) || Infinity : Infinity;
}

function getMaxScrollTop(scroller: HTMLElement): number {
  return getMaxScrollOffset(scroller.scrollHeight, scroller.clientHeight);
}

// SEL-STA-29 (select/root/SelectRoot.tsx:342-350).
/**
 * Computes the scroll arrows' visibility of a scroller.
 * @param scroller The scroll container.
 * @returns Whether the list can scroll up and down.
 */
export function getArrowVisibility(scroller: HTMLElement): { up: boolean; down: boolean } {
  const maxScrollTop = getMaxScrollTop(scroller);
  const scrollTop = normalizeScrollOffset(scroller.scrollTop, maxScrollTop);
  return { up: scrollTop > 0, down: scrollTop < maxScrollTop };
}

// SEL-PTR-17 (select/scroll-arrow/SelectScrollArrow.tsx:189-235).
/**
 * Computes the scroll offset one auto-scroll step of an arrow moves the list to.
 * @param items The items, in order.
 * @param isUp Whether the arrow scrolls up.
 * @param scrollTop The normalized scroll offset.
 * @param clientHeight The scroller's client height.
 * @param scrollArrowHeight The arrow's height.
 * @param maxScrollTop The largest scroll offset.
 * @returns The target offset.
 */
export function getTargetScrollTop(
  items: ReadonlyArray<HTMLElement | null>,
  isUp: boolean,
  scrollTop: number,
  clientHeight: number,
  scrollArrowHeight: number,
  maxScrollTop: number,
): number {
  if (isUp) {
    let firstVisibleIndex = 0;
    const visibleTop = scrollTop + scrollArrowHeight - SCROLL_EDGE_TOLERANCE_PX;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item && item.offsetTop >= visibleTop) {
        firstVisibleIndex = i;
        break;
      }
    }
    const targetIndex = Math.max(0, firstVisibleIndex - 1);
    const targetItem = items[targetIndex];
    return targetIndex < firstVisibleIndex && targetItem
      ? normalizeScrollOffset(targetItem.offsetTop - scrollArrowHeight, maxScrollTop)
      : 0;
  }

  let lastVisibleIndex = items.length - 1;
  const visibleBottom = scrollTop + clientHeight - scrollArrowHeight + SCROLL_EDGE_TOLERANCE_PX;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item && item.offsetTop + item.offsetHeight > visibleBottom) {
      lastVisibleIndex = Math.max(0, i - 1);
      break;
    }
  }
  const targetIndex = Math.min(items.length - 1, lastVisibleIndex + 1);
  const targetItem = items[targetIndex];
  return targetIndex > lastVisibleIndex && targetItem
    ? normalizeScrollOffset(targetItem.offsetTop + targetItem.offsetHeight - clientHeight + scrollArrowHeight, maxScrollTop)
    : maxScrollTop;
}

// SEL-POS-19: the popup's inline transform, scale and translate forced off for a measurement, restored after.
function unsetTransformStyles(popup: HTMLElement): () => void {
  const { style } = popup;
  const original = TRANSFORM_STYLE_RESETS.map(([property]) => [property, style.getPropertyValue(property), style.getPropertyPriority(property)] as const);
  for (const [property, value] of TRANSFORM_STYLE_RESETS) {
    style.setProperty(property, value, 'important');
  }
  return () => {
    for (const [property, value, priority] of original) {
      if (value) {
        style.setProperty(property, value, priority);
      } else {
        style.removeProperty(property);
      }
    }
  };
}

function writeLayer(layer: StyleLayer, declarations: ReadonlyArray<readonly [string, string]>): void {
  for (const [property, value] of declarations) {
    layer.set(property, value);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The Positioner's handle
// ---------------------------------------------------------------------------------------------------------------

function attachPositioner(element: SelectElement, initial: SelectOptions, twinReference: DotNetTwin, initialReferences: TwinReferences, initialCaptures: TwinCaptures): TwinHandle {
  const twin: TwinChannel = createTwinChannel(twinReference);
  let references = initialReferences;
  let captures = initialCaptures;
  let disposed = false;

  // SEL-POS-07's port note of 2026-12-17: the popup stays mounted after its first open, and on Server C#'s options of the
  // next open arrive a round trip after the render that shows it. The open, the mount and the exit's start are read from
  // that render, as the `positioning` module reads them, so the popup is placed before it is painted.
  let received = initial;
  // Whether a render has shown the popup open: C#'s options alone tell the state before the first.
  let everShown = false;
  const asShown = (): SelectOptions => {
    const open = element.matches(PART_OPEN_SELECTOR);
    everShown ||= open;
    if (!everShown) {
      return received;
    }
    // Until C# says how this open was made, its trigger's last press does.
    const trigger = open && !received.open ? resolveReference<Element>(references, received.trigger, captures) : null;
    const press = trigger ? lastPress.get(trigger) : undefined;
    return {
      ...received,
      open,
      mounted: !element.hidden,
      ending: Boolean(received.ending) && !open,
      touchOpened: press === undefined ? Boolean(received.touchOpened) : press === 'touch',
    };
  };
  let options = asShown();
  // The texts of a placement made before C#'s options of its open: other texts in those place the popup again.
  const textsOf = (from: SelectOptions) => JSON.stringify([from.selectedTextId ?? null, from.firstTextId ?? null, Boolean(from.hasSelectedValue)]);
  let textsAhead: string | null = null;

  const resolve = (index: number | null | undefined): HTMLElement | null => {
    const found = resolveReference<Element>(references, index, captures);
    return isHTMLElement(found) ? found : null;
  };

  const positionerLayer = styleWriter(element).layer('aligned');
  let popupLayer: StyleLayer | null = null;
  let popupLayerElement: HTMLElement | null = null;
  let listLayer: StyleLayer | null = null;
  let listLayerElement: HTMLElement | null = null;

  // The placement flags (select/popup/SelectPopup.tsx:79-81).
  let initialPlaced = false;
  let reachedMaxHeight = false;
  let alignedSent = false;
  // SEL-POS-04 (select/positioner/SelectPositioner.tsx:70-82): the fallback holds until the unmount, so an update C# sent
  // before it latched the report re-runs nothing.
  let fellBack = false;
  let placementKey: string | null = null;
  // Issue 252: the option elements the placement measured.
  let placedItems: readonly HTMLElement[] = [];
  // SEL-POS-07's port note of 2026-12-12: the open session whose first placement is held, the timer of its bound, and the
  // last session whose bound ran out.
  let heldSession: number | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let expiredSession: number | null = null;
  // Each open is a session of its own: a reopen during the exit places again (SelectPopup.tsx:407-419's `open`).
  let openSession = 0;
  let reportedArrows: { up: boolean; down: boolean } | null = null;
  let arrowFrame: number | null = null;

  // The press gates (SEL-PTR-05/06; SelectRoot.tsx:126-130).
  const selection = { allowSelectedMouseUp: false, allowUnselectedMouseUp: false, dragY: 0 };
  let gateTimer: ReturnType<typeof setTimeout> | null = null;
  let wasOpen = false;
  const pointerTypes = new WeakMap<Element, string>();
  const pressedItems = new WeakSet<Element>();
  // Issue 547: the number of the activation a key made here (an Enter's click on an item) that a press waits behind, until
  // C# has acknowledged it (`activationAck`) and the page shows the close it made; 0 when there is none. The review of the
  // fix (2026-12-21, F2): one the connection lost is no longer waited for (`stopLostWatch`). Its report's delivery tells
  // whether C#'s answer to it came.
  let choice = 0;
  let choiceDelivery: Delivery = { received: true };
  let stopLostWatch = (): void => {};

  const popupElement = (): HTMLElement | null => resolve(options.popup);
  const listElement = (): HTMLElement | null => resolve(options.list);
  const scrollerElement = (): HTMLElement | null => listElement() ?? popupElement();
  const items = (): HTMLElement[] => {
    const scroller = scrollerElement() ?? element;
    return Array.from(scroller.querySelectorAll<HTMLElement>(OPTION_SELECTOR));
  };

  const candidate = (): boolean => Boolean(options.mounted && options.alignItemWithTrigger && !options.touchOpened && !fellBack);

  // SEL-POS-10 (ADR 04 Amendments 2026-12-24, "a Select's first highlight comes with its placement"): on Server C# hears of the placement a
  // round trip later, so the page highlights the first item itself, and the list's keys wait for the placement that decides it. The
  // open's render can have come since the last sync.
  const placement: ListPlacement = {
    awaited: () => {
      const now = asShown();
      return Boolean(now.open && now.alignItemWithTrigger && now.highlightItemOnHover && !now.touchOpened) && !fellBack && !(options.open && initialPlaced);
    },
    highlightsFirst: false,
  };

  // SEL-STA-29: the arrows' visibility, reported once per change and written on the attached arrows. While unmounted the
  // flags stay reset (the unmount clears them, `clearArrows`), as Base UI's store keeps them until the next placement.
  const updateArrowVisibility = () => {
    const scroller = scrollerElement();
    if (!scroller || !options.mounted) {
      return;
    }
    const next = getArrowVisibility(scroller);
    for (const arrow of state.arrows) {
      const visible = arrow.direction === 'up' ? next.up : next.down;
      arrow.element.toggleAttribute('data-visible', visible && !options.touchOpened);
    }
    if (reportedArrows === null || reportedArrows.up !== next.up || reportedArrows.down !== next.down) {
      reportedArrows = next;
      twin.report('OnArrowsChange', next);
    }
  };

  // Whether a layer's element changed.
  const syncLayers = (): boolean => {
    const popup = popupElement();
    const list = listElement();
    let changed = false;
    if (popup !== popupLayerElement) {
      popupLayer?.clear();
      popupLayerElement = popup;
      popupLayer = popup ? styleWriter(popup).layer('aligned') : null;
      changed = true;
    }
    if (list !== listLayerElement) {
      listLayer?.clear();
      listLayerElement = list;
      listLayer = list ? styleWriter(list).layer('aligned') : null;
      changed = true;
    }
    return changed;
  };

  // SEL-DOM-27, SEL-DOM-32: the aligned layout of the popup and the list, while aligned placement is active.
  const writeLayout = (active: boolean) => {
    syncLayers();
    if (!active) {
      popupLayer?.clear();
      listLayer?.clear();
      return;
    }
    if (listLayer) {
      for (const [property] of LIST_FUNCTIONAL_STYLES) {
        popupLayer?.remove(property);
      }
      popupLayer?.set('height', '100%');
      writeLayer(listLayer, LIST_FUNCTIONAL_STYLES);
    } else if (popupLayer) {
      writeLayer(popupLayer, LIST_FUNCTIONAL_STYLES);
    }
  };

  // SEL-POS-04, SEL-POS-13 (clearStyles): the positioner's original styles are what its other writers hold, so a reset
  // clears the band.
  const resetPlacement = () => {
    positionerLayer.clear();
    popupLayer?.remove('--transform-origin');
    clearHold();
    initialPlaced = false;
    reachedMaxHeight = false;
    placementKey = null;
    placedItems = [];
    placement.highlightsFirst = false;
  };

  // SEL-POS-07's port note of 2026-12-12: C# resolves the texts the placement measures against the order report it last
  // joined. Until that report names the options rendered now (its first item is one of them), the texts are an earlier
  // open's or none, and a placement would show the popup without the item text and move it when the texts arrive.
  const awaitingItems = (): boolean => {
    if (expiredSession === openSession) {
      return false;
    }
    const rendered = items();
    if (rendered.length === 0) {
      return false;
    }
    const first = options.firstItemId;
    return !first || !rendered.some((item) => item.id === first);
  };

  // Issue 548 (SEL-POS-07's port note of 2026-12-20): the texts C# sent before the render that shows the popup are of the
  // selection it had then. A value changed in that same render shows another selected option, or another emptiness on the
  // trigger, and the old texts would place the popup over the old item's text until C#'s options of the open come.
  const awaitingTexts = (): boolean => {
    if (received.open || expiredSession === openSession) {
      return false;
    }
    const selected = items().find((item) => item.getAttribute('aria-selected') === 'true') ?? null;
    const text = received.selectedTextId ? ownerDocument(element).getElementById(received.selectedTextId) : null;
    if (text?.isConnected) {
      return text.closest(OPTION_SELECTOR) !== selected;
    }
    const trigger = resolve(options.trigger);
    return trigger !== null && Boolean(received.hasSelectedValue) === trigger.hasAttribute(PLACEHOLDER_ATTRIBUTE);
  };

  // Keeps the Positioner hidden, as the positioning module does until its pass lands (`opacity: 0`, and `pointer-events:
  // none` so the transparent popup takes no pointer), until the update that brings the items places it or the bound runs out.
  const holdPlacement = () => {
    positionerLayer.set('opacity', '0');
    positionerLayer.set('pointer-events', 'none');
    if (heldSession === openSession) {
      return;
    }
    clearHoldTimer();
    const session = openSession;
    heldSession = session;
    holdTimer = setTimeout(() => {
      holdTimer = null;
      expiredSession = session;
      if (!disposed && alignedSent && session === openSession) {
        setAligned(element, true, place);
      }
    }, FIRST_PLACEMENT_WAIT_MS);
  };

  const clearHoldTimer = () => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  // Ends a hold: the placement that follows in the same task shows the Positioner where it puts it.
  const clearHold = () => {
    if (heldSession === null) {
      return;
    }
    heldSession = null;
    clearHoldTimer();
    positionerLayer.remove('opacity');
    positionerLayer.remove('pointer-events');
  };

  // SEL-POS-07 (select/popup/SelectPopup.tsx:227-419).
  const place = () => {
    const trigger = resolve(options.trigger);
    const popup = popupElement();
    if (disposed || !options.open || !trigger || !popup || options.ending) {
      return;
    }

    // SEL-POS-07's port note of 2026-12-12: only an open's first placement waits; a later one moves a popup already shown.
    if (!initialPlaced) {
      if (awaitingItems() || awaitingTexts()) {
        holdPlacement();
        return;
      }
      clearHold();
    }

    const list = listElement();
    // SelectPopup.tsx:407-419: the elements, the List, `highlightItemOnHover`, the direction and the open, not the items or
    // their texts. Port deviation (SEL-POS-07): the texts register in C#'s render, so a text that was missing at the
    // placement and registers later places once more (an open's first placement waits for the items' texts, above).
    const key = JSON.stringify([openSession, trigger.id, list !== null, options.highlightItemOnHover, options.rtl, options.selectedTextId != null, options.firstTextId != null]);
    if (initialPlaced && key === placementKey) {
      return;
    }
    // SEL-POS-09: a re-run within the open starts from cleared heights. Issue 252: the item-map change that cleared them
    // before this re-run (a text that registers late arrives with the items' registration) no longer does when it reports
    // the measured items.
    if (initialPlaced) {
      positionerLayer.remove('height');
      popupLayer?.remove('height');
    }
    placementKey = key;
    textsAhead = received.open ? null : textsOf(options);
    initialPlaced = true;
    placedItems = items();
    popupLayer?.remove('--transform-origin');
    const restoreTransformStyles = unsetTransformStyles(popup);
    try {
      const doc = ownerDocument(trigger);
      let textElement = options.selectedTextId ? doc.getElementById(options.selectedTextId) : null;
      if (!textElement?.isConnected) {
        textElement = !options.hasSelectedValue && options.firstTextId ? doc.getElementById(options.firstTextId) : null;
      }
      const valueElement = resolve(options.value);

      const win = ownerWindow(element);
      const positionerStyles = win.getComputedStyle(element);
      const popupStyles = win.getComputedStyle(popup);
      const scale = getScale(trigger);
      const triggerRect = normalizeRect(trigger.getBoundingClientRect(), scale);
      const positionerRect = normalizeRect(element.getBoundingClientRect(), scale);
      const triggerHeight = triggerRect.height;
      const scroller = list ?? popup;
      const scrollHeight = scroller.scrollHeight;
      const borderBottom = parseFloat(popupStyles.borderBottomWidth);
      const marginTop = parseFloat(positionerStyles.marginTop) || DEFAULT_MARGIN;
      const marginBottom = parseFloat(positionerStyles.marginBottom) || DEFAULT_MARGIN;
      const minHeight = parseFloat(positionerStyles.minHeight) || DEFAULT_MIN_HEIGHT;
      const maxPopupHeight = getMaxPopupHeight(popupStyles);
      const viewportHeight = doc.documentElement.clientHeight - marginTop - marginBottom;
      const viewportWidth = doc.documentElement.clientWidth;
      const availableSpaceBeneathTrigger = viewportHeight - triggerRect.bottom + triggerHeight;

      let textRect: Rect | undefined;
      let alignedLeft = options.rtl ? triggerRect.right - positionerRect.width : triggerRect.left;
      let offsetY = 0;
      if (textElement && valueElement) {
        const valueRect = normalizeRect(valueElement.getBoundingClientRect(), scale);
        textRect = normalizeRect(textElement.getBoundingClientRect(), scale);
        alignedLeft = positionerRect.left + (options.rtl ? valueRect.right - textRect.right : valueRect.left - textRect.left);
        const valueCenterFromTriggerTop = valueRect.top - triggerRect.top + valueRect.height / 2;
        const textCenterFromPositionerTop = textRect.top - positionerRect.top + textRect.height / 2;
        offsetY = textCenterFromPositionerTop - valueCenterFromTriggerTop;
      }

      const idealHeight = availableSpaceBeneathTrigger + offsetY + marginBottom + borderBottom;
      let height = Math.min(viewportHeight, idealHeight);
      const maxHeight = viewportHeight - marginTop - marginBottom;
      const scrollTop = idealHeight - height;
      const maxRight = viewportWidth - PADDING_X;

      positionerLayer.set('left', `${clamp(alignedLeft, PADDING_X, maxRight - positionerRect.width)}px`);
      positionerLayer.set('height', `${height}px`);
      positionerLayer.set('max-height', 'none');
      positionerLayer.set('margin-top', `${marginTop}px`);
      positionerLayer.set('margin-bottom', `${marginBottom}px`);
      popupLayer?.set('height', '100%');

      const maxScrollTop = getMaxScrollTop(scroller);
      const isTopPositioned = scrollTop >= maxScrollTop - SCROLL_EDGE_TOLERANCE_PX;
      if (isTopPositioned) {
        height = Math.min(viewportHeight, positionerRect.height) - (scrollTop - maxScrollTop);
      }

      // SEL-POS-04: the fallback.
      const fallback =
        triggerRect.top < TRIGGER_COLLISION_THRESHOLD ||
        triggerRect.bottom > viewportHeight - TRIGGER_COLLISION_THRESHOLD ||
        Math.ceil(height) + SCROLL_EDGE_TOLERANCE_PX < Math.min(scrollHeight, minHeight);
      const isPinchZoomed = (win.visualViewport?.scale ?? 1) !== 1 && platform.engine.webkit;
      if (fallback || isPinchZoomed) {
        fellBack = true;
        stopAligned();
        endListPlacement(popup);
        twin.report('OnAlignedChange', { aligned: false });
        return;
      }

      const initialHeight = Math.max(minHeight, height);
      if (isTopPositioned) {
        const topOffset = Math.max(0, viewportHeight - idealHeight);
        positionerLayer.set('top', positionerRect.height >= maxHeight ? '0' : `${topOffset}px`);
        positionerLayer.remove('bottom');
        positionerLayer.set('height', `${height}px`);
        scroller.scrollTop = getMaxScrollTop(scroller);
      } else {
        positionerLayer.remove('top');
        positionerLayer.set('bottom', '0');
        scroller.scrollTop = scrollTop;
      }

      // SEL-DOM-29.
      if (textRect) {
        const popupTop = positionerRect.top;
        const popupHeight = positionerRect.height;
        const textCenterY = textRect.top + textRect.height / 2;
        const clampedY = clamp(popupHeight > 0 ? ((textCenterY - popupTop) / popupHeight) * 100 : 50, 0, 100);
        popupLayer?.set('--transform-origin', `50% ${clampedY}%`);
      }

      if (initialHeight === viewportHeight || height >= maxPopupHeight) {
        reachedMaxHeight = true;
      }

      updateArrowVisibility();

      // SEL-POS-10: C# asks list navigation for the first item when nothing is selected or highlighted.
      if (!twin.synchronous) {
        placement.highlightsFirst = options.highlightItemOnHover === true;
        endListPlacement(popup);
      }
      twin.report('OnPlaced', {});
    } finally {
      restoreTransformStyles();
    }
  };

  // A request made before the `positioning` handle attaches is held there and applied at its attach (final review F4).
  const startAligned = () => {
    if (alignedSent) {
      return;
    }
    writeLayout(true);
    alignedSent = setAligned(element, true, place);
  };

  const stopAligned = () => {
    if (!alignedSent) {
      // The `positioning` handle may keep the Positioner hidden for the placement C# expected when it rendered it. Options of
      // a closed popup tell nothing of it: they can come after the render that opened it.
      if (options.mounted) {
        setAligned(element, false);
      }
      writeLayout(false);
      return;
    }
    alignedSent = false;
    setAligned(element, false);
    writeLayout(false);
    resetPlacement();
  };

  // SEL-POS-11 (select/popup/SelectPopup.tsx:85-176).
  const handleScroll = (scroller: HTMLElement) => {
    if (!initialPlaced) {
      return;
    }
    const isTopPositioned = element.style.top === '0px';
    const isBottomPositioned = element.style.bottom === '0px';
    if (reachedMaxHeight || !alignedSent || (!isTopPositioned && !isBottomPositioned)) {
      updateArrowVisibility();
      return;
    }

    const scale = getScale(element);
    const currentHeight = element.getBoundingClientRect().height / scale.y;
    const doc = ownerDocument(element);
    const win = ownerWindow(element);
    const positionerStyles = win.getComputedStyle(element);
    const marginTop = parseFloat(positionerStyles.marginTop);
    const marginBottom = parseFloat(positionerStyles.marginBottom);
    const popup = popupElement();
    const maxPopupHeight = popup ? getMaxPopupHeight(win.getComputedStyle(popup)) : Infinity;
    const maxAvailableHeight = Math.min(doc.documentElement.clientHeight - marginTop - marginBottom, maxPopupHeight);
    const scrollTop = scroller.scrollTop;
    const maxScrollTop = getMaxScrollTop(scroller);
    let nextScrollTop: number | null = null;
    const setHeight = (value: number) => positionerLayer.set('height', `${value}px`);

    const diff = isTopPositioned ? maxScrollTop - scrollTop : scrollTop;
    const nextHeight = Math.min(currentHeight + diff, maxAvailableHeight);

    if (diff <= SCROLL_EDGE_TOLERANCE_PX) {
      const heightDelta = clamp(diff, 0, maxAvailableHeight - currentHeight);
      if (heightDelta > 0) {
        setHeight(currentHeight + heightDelta);
      }
      scroller.scrollTop = isTopPositioned ? maxScrollTop : 0;
      if (maxAvailableHeight - (currentHeight + heightDelta) <= SCROLL_EDGE_TOLERANCE_PX) {
        reachedMaxHeight = true;
      }
      updateArrowVisibility();
      return;
    }

    if (maxAvailableHeight - nextHeight > SCROLL_EDGE_TOLERANCE_PX) {
      nextScrollTop = isTopPositioned ? Infinity : 0;
    } else if (isBottomPositioned && scrollTop < maxScrollTop) {
      const overshoot = currentHeight + diff - maxAvailableHeight;
      nextScrollTop = scrollTop - (diff - overshoot);
    }

    const nextPositionerHeight = Math.ceil(nextHeight);
    if (nextPositionerHeight !== 0) {
      setHeight(nextPositionerHeight);
    }

    if (nextScrollTop != null) {
      const target = clamp(nextScrollTop, 0, getMaxScrollTop(scroller));
      if (Math.abs(scroller.scrollTop - target) > SCROLL_EDGE_TOLERANCE_PX) {
        scroller.scrollTop = target;
      }
    }

    if (nextPositionerHeight >= maxAvailableHeight - SCROLL_EDGE_TOLERANCE_PX) {
      reachedMaxHeight = true;
    }
    updateArrowVisibility();
  };

  // SEL-POS-23: the scroller is the List while one is registered, else the Popup; a scroll bubbling to the Popup from
  // the List is ignored (the listener sits on the scroller itself, scroll events do not bubble).
  let scrollTarget: HTMLElement | null = null;
  const onScroll = (event: Event) => {
    if (event.currentTarget === scrollTarget && scrollTarget !== null) {
      handleScroll(scrollTarget);
    }
  };
  const syncScrollListener = () => {
    const next = options.mounted ? scrollerElement() : null;
    if (next === scrollTarget) {
      return;
    }
    scrollTarget?.removeEventListener('scroll', onScroll);
    scrollTarget = next;
    scrollTarget?.addEventListener('scroll', onScroll, { passive: true });
  };

  // SEL-DIS-06 (select/popup/SelectPopup.tsx:421-433).
  let resizeWindow: Window | null = null;
  const onResize = (event: Event) => twin.report('OnWindowResize', eventInfo(event));
  const syncResize = () => {
    const next = alignedSent && options.open ? ownerWindow(element) : null;
    if (next === resizeWindow) {
      return;
    }
    resizeWindow?.removeEventListener('resize', onResize);
    resizeWindow = next;
    resizeWindow?.addEventListener('resize', onResize);
  };

  // SEL-POS-12: outside aligned placement, the arrows' visibility on the next frame after the placement.
  const scheduleArrowVisibility = () => {
    if (arrowFrame !== null) {
      cancelAnimationFrame(arrowFrame);
    }
    arrowFrame = requestAnimationFrame(() => {
      arrowFrame = null;
      if (!disposed && options.open) {
        updateArrowVisibility();
      }
    });
  };

  // SEL-PTR-05 (select/trigger/SelectTrigger.tsx:104-129): the gates open 400 ms after the open and reset on the close.
  const syncGates = () => {
    const open = Boolean(options.open);
    if (open === wasOpen) {
      return;
    }
    wasOpen = open;
    textsAhead = null;
    if (gateTimer !== null) {
      clearTimeout(gateTimer);
      gateTimer = null;
    }
    selection.allowSelectedMouseUp = false;
    selection.allowUnselectedMouseUp = false;
    selection.dragY = 0;
    if (open) {
      openSession += 1;
      gateTimer = setTimeout(() => {
        gateTimer = null;
        selection.allowSelectedMouseUp = true;
        selection.allowUnselectedMouseUp = true;
      }, SELECTED_DELAY);
    }
  };

  // The item an event is about: an option inside this Positioner.
  const itemOf = (event: Event): HTMLElement | null => {
    const target = getTarget(event);
    const found = target instanceof Element ? target.closest<HTMLElement>(OPTION_SELECTOR) : null;
    return found && contains(element, found) ? found : null;
  };

  // SEL-PTR-08, SEL-PTR-11, SEL-PTR-12: `activate` on WebAssembly runs the item's consumer onclick and the commit inside
  // the click; on Server the activation is reported. A click the item ignores (`ignored`) runs the consumer's onclick
  // alone, as Base UI's mergeProps runs it ahead of the item's own handler (SelectItem.tsx:170-193; the Select audit's F8).
  // Issue 547: on Server each reported activation is numbered, and one a key made holds the presses on this Select behind it. So does one
  // the mouse made (2026-12-24), but not in a list of several values, which stays open for the next press.
  const activate = (item: HTMLElement, event: MouseEvent, ignored: boolean, byKey: boolean) => {
    const activation = ignored ? { itemId: item.id, ignored: true } : { itemId: item.id };
    if (twin.synchronous) {
      twinReference.invokeMethod<void>('OnActivating', JSON.stringify(activation));
      decide(twin, ACTIVATE_POINT, event, 'run');
      return;
    }
    decide(twin, ACTIVATE_POINT, event, 'run');
    activations += 1;
    const number = activations;
    const delivery = twin.report('OnActivate', { ...activation, number, event: eventInfo(event) });
    if (!ignored) {
      (resolve(options.trigger) as SelectElement | null)?.[valueChosen]?.();
    }
    if (byKey || (!ignored && item.closest('[aria-multiselectable="true"]') === null)) {
      choice = number;
      choiceDelivery = delivery;
      stopLostWatch();
      // An activation the connection took is acknowledged never: the press waiting behind it goes with it, and the next one
      // goes on at once.
      stopLostWatch = twin.whenLost(delivery, () => {
        if (choice === number) {
          choice = 0;
          dropPressHolds(element, resolve(options.trigger));
        }
      });
    }
  };

  // Whether the choice made here is still under way, and forgets it once it is over: C# has acknowledged it, and the
  // page and the popup's session show the close it made, or C# kept the list open. The review of the fix (2026-12-21, F4):
  // only such a choice holds a press, not the render of every open, which shows the list open a round trip before its update
  // says so. The complete run of 2026-12-23: an update an earlier render sends late acknowledges the choice too, ahead of the
  // batch that shows the close or of the update that tells the session, which the trigger reads: a press made again in between
  // asked for a close, and the letters behind it chose on the closed trigger.
  const ownChoicePending = (): boolean => {
    if (choice === 0) {
      return false;
    }
    if ((options.activationAck ?? 0) < choice) {
      return true;
    }
    if (!choiceDelivery.received) {
      judgeAnswer();
      return true;
    }
    if (!received.open) {
      const trigger = resolve(options.trigger);
      if (element.matches(PART_OPEN_SELECTOR) || (trigger !== null && isOpenAt(trigger))) {
        return true;
      }
    }
    forgetChoice();
    return false;
  };

  // A flake of 2026-12-21: C# answers the activation's report before it acknowledges it. An acknowledgement without that
  // answer comes after a reconnect that gave back neither the answer nor the updates the connection lost, seconds after the
  // press: the press and the keys behind it are dropped, as at the bound. The answer and the acknowledgement can come in one
  // packet, whose messages the page handles in one task, and the module knows of the answer in a microtask after them; so
  // whether it came is judged a task later (the complete run of 2026-12-23).
  let answerJudge: ReturnType<typeof setTimeout> | null = null;
  const judgeAnswer = (): void => {
    const judged = choiceDelivery;
    answerJudge ??= setTimeout(() => {
      answerJudge = null;
      if (choice !== 0 && choiceDelivery === judged && !judged.received) {
        forgetChoice();
        dropPressHolds(element, resolve(options.trigger));
      }
    }, 0);
  };

  const forgetChoice = (): void => {
    choice = 0;
    stopLostWatch();
    stopLostWatch = () => {};
  };

  const onPointerOver = (event: PointerEvent) => {
    const item = itemOf(event);
    if (item) {
      pointerTypes.set(item, event.pointerType);
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    const item = itemOf(event);
    if (!item) {
      return;
    }
    pointerTypes.set(item, event.pointerType);
    pressedItems.add(item);
    selection.dragY = 0;
  };

  // SEL-PTR-06.
  const onPointerMove = (event: PointerEvent) => {
    if (!itemOf(event) || event.pointerType !== 'mouse' || event.buttons !== 1) {
      return;
    }
    selection.dragY += event.movementY;
    if (selection.dragY ** 2 >= 64) {
      selection.allowUnselectedMouseUp = true;
    }
  };

  // SEL-PTR-07, SEL-PTR-09, SEL-PTR-22.
  const onMouseUp = (event: MouseEvent) => {
    const item = itemOf(event);
    if (!item) {
      return;
    }
    selection.dragY = 0;
    if (isElementDisabled(item) || pointerTypes.get(item) === 'touch' || pressedItems.has(item)) {
      return;
    }
    const selected = item.getAttribute('aria-selected') === 'true';
    if ((!selection.allowSelectedMouseUp && selected) || (!selection.allowUnselectedMouseUp && !selected)) {
      return;
    }
    pressedItems.add(item);
    item.click();
    pressedItems.delete(item);
  };

  // SEL-PTR-08: the click classification.
  // SEL-PTR-08 (SelectItem.tsx:212-234): Base UI reads the item's highlight as last rendered, before this click. The
  // `composite` module's own click listener, on the popup inside this element, focuses and highlights the item first,
  // so the highlight is recorded in the capture phase, before any of the click's listeners run.
  let highlightedAtClick: Element | null = null;
  const onClickCapture = (event: MouseEvent) => {
    const item = itemOf(event);
    highlightedAtClick = item?.hasAttribute('data-highlighted') ? item : null;
  };

  const onClick = (event: MouseEvent) => {
    const item = itemOf(event);
    const wasHighlighted = item !== null && highlightedAtClick === item;
    highlightedAtClick = null;
    if (!item) {
      return;
    }
    const isMouseClick = pointerTypes.get(item) !== 'touch';
    const clickPointerType = (event as PointerEvent).pointerType;
    const isVirtualMouseClick = isMouseClick && isVirtualClick(event) && (clickPointerType !== undefined || wasHighlighted);
    const isInvalidMouseClick = isMouseClick && !isVirtualMouseClick && !pressedItems.has(item);
    // A click no press on the item made: the list's Enter, or an assistive technology's.
    const byKey = isVirtualClick(event) && !pressedItems.has(item);
    pressedItems.delete(item);
    // A disabled item's click is prevented with its handlers (UBT-PTR-01, SEL-PTR-10): its consumer's onclick never runs.
    if (isElementDisabled(item)) {
      return;
    }
    activate(item, event, isInvalidMouseClick, byKey);
  };

  element.addEventListener('pointerover', onPointerOver);
  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('mouseup', onMouseUp);
  element.addEventListener('click', onClickCapture, true);
  element.addEventListener('click', onClick);

  const sync = () => {
    syncGates();
    // SelectPopup.tsx:457-458, SelectList.tsx:38-40: the layout follows the List and the Popup present at each render.
    if (syncLayers() && alignedSent) {
      writeLayout(true);
    }
    if (candidate() && options.open && !options.ending) {
      startAligned();
      if (alignedSent && initialPlaced) {
        // An input changed while placed: SEL-POS-09, SEL-POS-13 (cleared heights before the next placement).
        place();
      } else if (alignedSent) {
        // Interim review F1 (b): an attempt that found an input missing placed nothing, and with anchor tracking off while
        // aligned no pass calls back again: ask again, which calls back at once when the Positioner is positioned.
        setAligned(element, true, place);
      }
    } else if (!candidate()) {
      stopAligned();
      // SelectPopup.tsx:217-246: an anchored open is placed once the popup shows (scroll events then update the arrows),
      // and its flags reset on the close.
      if (options.open && !options.ending) {
        initialPlaced = true;
        scheduleArrowVisibility();
      } else if (!options.open) {
        initialPlaced = false;
        reachedMaxHeight = false;
      }
    }
    if (!options.mounted) {
      // SEL-STA-29 (SelectRoot.tsx:206-214): the unmount resets both flags; C# resets its own in the same write, and a kept
      // arrow (a force-mounted portal) keeps no `data-visible` from the last session.
      reportedArrows = null;
      fellBack = false;
      for (const arrow of state.arrows) {
        arrow.element.removeAttribute('data-visible');
      }
    }
    syncScrollListener();
    syncResize();
    // An open that takes no placement of its own any more, such as one during the exit.
    if (!twin.synchronous && options.open && !placement.awaited()) {
      endListPlacement(popupElement());
    }
  };

  // A popup whose exit ended just before the reopen is still `hidden`: its `transitions` handle shows it in an observer of its
  // own, which can run after this one. The placement measures it, so it waits for the observers of the same render.
  const stopObserving = observeOpenInput(element, PART_OPEN_SELECTOR, () => {
    // Issue 547: the close a choice made shows; the next open is not that choice's.
    ownChoicePending();
    queueMicrotask(() => {
      const next = asShown();
      if (!disposed && (next.open !== options.open || next.mounted !== options.mounted)) {
        options = next;
        state.options = next;
        sync();
      }
    });
  });

  if (!twin.synchronous) {
    setListPlacement(element, placement);
  }

  let previousItemsRevision = options.itemsRevision ?? 0;
  const handle: TwinHandle = {
    update(nextJson, nextReferences, nextCaptures) {
      if (disposed) {
        return;
      }
      received = parseOptions<SelectOptions>(nextJson);
      references = nextReferences;
      captures = nextCaptures;
      options = asShown();
      state.options = options;
      if (received.open && textsAhead !== null) {
        if (textsOf(received) !== textsAhead) {
          placementKey = null;
        }
        textsAhead = null;
      }
      // SEL-POS-13: the item map changed while open and aligned: cleared heights before the next placement.
      const itemsRevision = options.itemsRevision ?? 0;
      if (itemsRevision !== previousItemsRevision) {
        previousItemsRevision = itemsRevision;
        // Issue 252: on Server the items' registration arrives a round trip after the placement, as a map change; Base UI's
        // map changes at mount, before its first pass and the placement, so its clear removes nothing there. A change that
        // reports the option elements the placement measured keeps the placement; a replacement clears the heights.
        const current = items();
        const measured =
          placedItems.length > 0 &&
          current.length === placedItems.length &&
          current.every((item, index) => item === placedItems[index]);
        if (alignedSent && options.open && !measured) {
          positionerLayer.remove('height');
          popupLayer?.remove('height');
          reportedArrows = null;
          twin.report('OnArrowsChange', { up: false, down: false });
        }
      }
      sync();
      // Issue 547: the acknowledgement of a choice a press waits behind, which the hold sees at its next frame.
      ownChoicePending();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      if (gateTimer !== null) {
        clearTimeout(gateTimer);
      }
      if (arrowFrame !== null) {
        cancelAnimationFrame(arrowFrame);
      }
      clearHoldTimer();
      stopObserving();
      setListPlacement(element, null);
      element.removeEventListener('pointerover', onPointerOver);
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('mouseup', onMouseUp);
      element.removeEventListener('click', onClickCapture, true);
      element.removeEventListener('click', onClick);
      scrollTarget?.removeEventListener('scroll', onScroll);
      resizeWindow?.removeEventListener('resize', onResize);
      if (alignedSent) {
        setAligned(element, false);
      }
      positionerLayer.clear();
      popupLayer?.clear();
      listLayer?.clear();
      positioners.delete(state);
      pressOwners.delete(state);
      delete element[positionerHandle];
      // A press that waits behind this Select's choice is dropped with it.
      stopLostWatch();
      if (answerJudge !== null) {
        clearTimeout(answerJudge);
      }
      releasePressHold(state);
      stopHearingPresses();
    },
  };

  const state: PositionerState = {
    element,
    handle,
    arrows: new Set(),
    trigger: () => resolve(options.trigger),
    options,
    popup: popupElement,
    list: listElement,
    scroller: scrollerElement,
    items,
    updateArrowVisibility,
    scheduleArrowVisibility,
    choicePending() {
      // WebAssembly runs the choice inside the key's dispatch.
      if (twin.synchronous) {
        return false;
      }
      if (ownChoicePending()) {
        return true;
      }
      const trigger = resolve(options.trigger);
      return trigger !== null && listHoldsChoice(trigger);
    },
    owns(target) {
      if (contains(element, target) || contains(resolve(options.trigger), target)) {
        return true;
      }
      // The internal backdrop is the Positioner's previous sibling (SEL-STR-07; `popup`'s cut-out finds it so too).
      return target === element.previousElementSibling && target.getAttribute('role') === 'presentation';
    },
    whenAnswering: (callback) => twin.whenAnswering(callback),
  };
  element[positionerHandle] = state;
  positioners.add(state);
  pressOwners.add(state);
  const stopHearingPresses = hearPresses(ownerWindow(element));
  const waiting = element[waitingArrows];
  if (waiting) {
    delete element[waitingArrows];
    for (const arrow of waiting) {
      state.arrows.add(arrow);
    }
    updateArrowVisibility();
    scheduleArrowVisibility();
  }
  sync();
  return disposeOnLost(twin, handle);
}

// ---------------------------------------------------------------------------------------------------------------
// A press behind a choice made by a key (issue 547; select.md's port note of 2026-12-20 under SEL-KEY-08)
// ---------------------------------------------------------------------------------------------------------------
// Base UI commits an Enter's choice inside its keydown: the list closes, its Positioner and the backdrop turn inert
// (SelectPositioner.tsx:136,228), and a press right behind meets what lies under them, the trigger, which opens the list again,
// or the page, which takes the focus; the keys typed next go there. On Server the choice is a round trip away, or more while
// the opening list still holds the Enter (`composite`, ADR 04 Amendments 2026-12-16). A press on the trigger closed the list the
// Enter waited in, a press on the backdrop closed it before the Enter reached C#, or landed on the list still shown and left
// the focus to come back to the trigger, where the letters typed next chose another item. So, on Server, a primary mouse or pen
// press on the Select's trigger, Positioner or backdrop, while a choice made by a key is under way there, waits with every
// event of it, and the keys pressed after it wait with it, on the window before any listener of the page hears them. Once C#
// has acknowledged the choice, in an update that follows the renders it made (`activationAck`), and the press has ended, it is
// made again at its point, on what is there then (the closed popup and its backdrop are inert to it), with the focus a press
// gives; then the keys run where the focus is, as the keys behind an Escape do (`interactions`). A key the page cannot run again
// in the same way (`behindEscapeKindOf`'s `leave`) drops the press and the keys, as it drops those behind an Escape: they leave
// nothing chosen. A wait that has gone wrong ends with the channel's bound, and the press goes to what is there then.
// WebAssembly commits the choice inside the key, and holds nothing.

/** The number of the last activation the module reported, across its handles: C# acknowledges each by its number. */
let activations = 0;

/** The most keys a held press keeps behind it; one more drops them all, as behind an Escape. */
const MAX_KEYS_BEHIND_PRESS = 64;

/** One held press: its point and buttons, and how far it has gone. */
interface HeldPress {
  readonly init: PointerEventInit;
  /** What a press on the backdrop was aimed at, and where that was: the choice can move it, as the trigger shows another label. */
  readonly aim: { readonly element: Element; readonly left: number; readonly top: number } | null;
  /** Whether its `pointerup` (or `pointercancel`) came. */
  ended: boolean;
  /** Whether it has had its `click`, or a task has passed since it ended: nothing more of it comes. */
  settled: boolean;
  /** Whether it was canceled, and so makes no click. */
  canceled: boolean;
}

// The parts whose presses wait behind a choice: the attached Positioners, and the triggers, which hold a press before their
// Positioner's first attach (the Enter that opens the list and the one that chooses both come before it).
const pressOwners = new Set<PressOwner>();

/** The presses, and the keys behind them, that wait for one Select's choice. */
interface PressHold {
  readonly win: Window;
  readonly owner: PressOwner;
  readonly presses: HeldPress[];
  readonly keys: { readonly key: KeptKey; up: boolean }[];
  /**
   * Whether the hold was dropped: by a key the page cannot run again, by the loss of the choice with the connection, at the
   * channel's bound, or as its Select left. Its presses' events are still kept from the page until they end, and nothing
   * runs again.
   */
  dropped: boolean;
  frame: number;
  stopBound: () => void;
}

const pressHolds = new WeakMap<Window, PressHold>();
// The keys behind a press that has been made again, until they have run: a key the person presses meanwhile waits behind them.
const keyRuns = new WeakMap<Window, { readonly keys: { readonly key: KeptKey; up: boolean }[] }>();
const pressHearers = new WeakMap<Window, { count: number; stop: () => void }>();
// Set while the module makes a held press again or runs a key behind it: those events are not held again.
let replaying = false;

// Only the person's own input waits: the keys a list runs again and the clicks its Enter makes on an item are the choice
// itself. jsdom dispatches no trusted event, so there every event stands for the person's.
const isPersons = (event: Event): boolean => event.isTrusted || platform.env.jsdom;

// A modal Select's internal backdrop names the trigger it is cut out for (SEL-STR-07, `dom`'s cut-out).
const isBackdropOf = (trigger: Element, candidate: Element | null): boolean =>
  candidate !== null && trigger.id !== '' && candidate.getAttribute('role') === 'presentation' && backdropCutoutId(candidate) === trigger.id;

const isHeldPressKind = (event: PointerEvent): boolean =>
  event.button === 0 && event.isPrimary !== false && (event.pointerType === 'mouse' || event.pointerType === 'pen');

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function heldPressOf(event: PointerEvent): HeldPress {
  const { clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, pointerId, pointerType } = event;
  const target = getTarget(event);
  // The backdrop and the Positioner, which covers more than its popup, have that role.
  const covered = isElement(target) && target.getAttribute('role') === 'presentation';
  const element = covered ? ownerDocument(target).elementsFromPoint(clientX, clientY).find((under) => under.getAttribute('role') !== 'presentation') : undefined;
  const bounds = element?.getBoundingClientRect();
  return {
    aim: element && bounds ? { element, left: bounds.left, top: bounds.top } : null,
    init: { clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, pointerId, pointerType, isPrimary: true, width: 1, height: 1 },
    ended: false,
    settled: false,
    canceled: false,
  };
}

/**
 * Hears the presses and keys of a window for the Select handles in it, once however many there are.
 * @param win The window.
 * @returns Stops hearing them for one handle; the last one removes the listeners.
 */
function hearPresses(win: Window): () => void {
  let entry = pressHearers.get(win);
  if (entry === undefined) {
    const onPointerDown = (event: PointerEvent): void => {
      if (replaying || !isPersons(event) || !isHeldPressKind(event)) {
        return;
      }
      const hold = pressHolds.get(win);
      if (hold !== undefined) {
        stopEvent(event);
        hold.presses.push(heldPressOf(event));
        return;
      }
      const target = getTarget(event);
      if (!isElement(target)) {
        return;
      }
      for (const owner of pressOwners) {
        if (owner.choicePending() && owner.owns(target)) {
          stopEvent(event);
          startPressHold(win, owner, heldPressOf(event));
          return;
        }
      }
    };
    const onPointerEnd = (event: PointerEvent): void => {
      const hold = pressHolds.get(win);
      const press = hold?.presses.find((held) => !held.ended && held.init.pointerId === event.pointerId);
      if (replaying || !isPersons(event) || hold === undefined || press === undefined) {
        return;
      }
      stopEvent(event);
      press.ended = true;
      press.canceled = event.type === 'pointercancel';
      // A click comes in the same task as its `pointerup`, when it comes at all.
      setTimeout(() => {
        press.settled = true;
        checkHold(hold);
      }, 0);
    };
    // The compatibility mouse events and the clicks of the held presses, which no listener of the page hears either.
    const onMouse = (event: MouseEvent): void => {
      const hold = pressHolds.get(win);
      if (replaying || !isPersons(event) || hold === undefined || event.button !== 0) {
        return;
      }
      stopEvent(event);
      if (event.type === 'click') {
        const press = hold.presses.find((held) => held.ended && !held.settled);
        if (press !== undefined) {
          press.settled = true;
          checkHold(hold);
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const hold = pressHolds.get(win);
      const run = hold === undefined ? keyRuns.get(win) : undefined;
      if (replaying || !isPersons(event) || (hold === undefined && run === undefined) || hold?.dropped === true) {
        return;
      }
      const kind = behindEscapeKindOf(event);
      if (kind === 'pass') {
        return;
      }
      const keys = (hold ?? run)!.keys;
      if (kind === 'leave' || keys.length >= MAX_KEYS_BEHIND_PRESS) {
        if (hold !== undefined) {
          dropHold(hold);
        } else {
          const pressed = keys.filter(({ up }) => !up).map(({ key }) => key);
          keys.length = 0;
          if (pressed.length > 0) {
            swallowKeyUps(win, pressed);
          }
        }
        return;
      }
      stopEvent(event);
      keys.push({ key: keptKeyOf(event), up: false });
    };
    // The keyup of a held key goes with it, as behind an Escape.
    const onKeyUp = (event: KeyboardEvent): void => {
      const keys = (pressHolds.get(win) ?? keyRuns.get(win))?.keys;
      const held = keys?.find(({ key, up }) => !up && key.code === event.code && key.key.toLowerCase() === event.key.toLowerCase());
      if (!replaying && isPersons(event) && held !== undefined) {
        held.up = true;
        stopEvent(event);
      }
    };
    const listeners: [string, EventListener][] = [
      ['pointerdown', onPointerDown as EventListener],
      ['pointerup', onPointerEnd as EventListener],
      ['pointercancel', onPointerEnd as EventListener],
      ['mousedown', onMouse as EventListener],
      ['mouseup', onMouse as EventListener],
      ['click', onMouse as EventListener],
      ['dblclick', onMouse as EventListener],
      ['keydown', onKeyDown as EventListener],
      ['keyup', onKeyUp as EventListener],
    ];
    for (const [type, listener] of listeners) {
      win.addEventListener(type, listener, true);
    }
    entry = {
      count: 0,
      stop: () => {
        for (const [type, listener] of listeners) {
          win.removeEventListener(type, listener, true);
        }
      },
    };
    pressHearers.set(win, entry);
  }
  const current = entry;
  current.count += 1;
  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    current.count -= 1;
    if (current.count === 0 && pressHearers.get(win) === current) {
      pressHearers.delete(win);
      current.stop();
    }
  };
}

function startPressHold(win: Window, owner: PressOwner, press: HeldPress): void {
  const hold: PressHold = { win, owner, presses: [press], keys: [], dropped: false, frame: 0, stopBound: () => {} };
  pressHolds.set(win, hold);
  // The review of the fix (2026-12-21, F1): once the wait has gone wrong, what the press would meet is not what the person saw;
  // on a list C# never closed it chose the item under it. The press and the keys are dropped.
  hold.stopBound = owner.whenAnswering(() => dropHold(hold));
  // The list runs the Enter it holds without a word to this module, so the hold looks again at each frame. It looks nowhere
  // else but as a press ends: the close and the acknowledgement can come in one packet, and the closed popup lets a press
  // through only once `positioning`'s observer has seen the close, in a microtask after it (the complete run of 2026-12-23).
  const look = (): void => {
    if (pressHolds.get(win) === hold) {
      checkHold(hold);
      hold.frame = win.requestAnimationFrame(look);
    }
  };
  hold.frame = win.requestAnimationFrame(look);
}

/**
 * Drops the press that waits behind a part's choice, as the part leaves.
 * @param owner The part.
 */
function releasePressHold(owner: PressOwner): void {
  const hold = pressHolds.get(ownerWindow(owner.element));
  if (hold?.owner === owner) {
    dropHold(hold);
  }
}

/**
 * Drops the press that waits behind one Select's choice, which the connection lost: its Positioner's, or its trigger's.
 * @param positioner The Positioner's element.
 * @param trigger The trigger, when known.
 */
function dropPressHolds(positioner: Element, trigger: Element | null): void {
  const hold = pressHolds.get(ownerWindow(positioner));
  if (hold !== undefined && (hold.owner.element === positioner || hold.owner.element === trigger)) {
    dropHold(hold);
  }
}

// Drops a hold: nothing of it is made again, and the keyups of the keys it held that are still down are the page's no more,
// as behind an Escape (`endEscapeHold`).
function dropHold(hold: PressHold): void {
  if (!hold.dropped) {
    hold.dropped = true;
    const pressed = hold.keys.filter(({ up }) => !up).map(({ key }) => key);
    hold.keys.length = 0;
    if (pressed.length > 0) {
      swallowKeyUps(hold.win, pressed);
    }
  }
  checkHold(hold);
}

// Ends the hold once its presses are over and the choice has committed, and makes them again, unless a key dropped them.
function checkHold(hold: PressHold): void {
  if (pressHolds.get(hold.win) !== hold || !hold.presses.every((press) => press.settled)) {
    return;
  }
  if (!hold.dropped && hold.owner.choicePending()) {
    return;
  }
  pressHolds.delete(hold.win);
  hold.win.cancelAnimationFrame(hold.frame);
  hold.stopBound();
  if (hold.dropped) {
    return;
  }
  for (const press of hold.presses) {
    if (!press.canceled) {
      runPress(hold.win.document, press);
    }
  }
  // The keys come in the frame after the press, as a trigger's press opens its popup in the next frame (FLT-PTR-02), and then
  // one at a time, each a microtask after the one before, as behind an Escape (a menu bar moves the focus a microtask after
  // its key). A key pressed before they have all run goes after them; so does one that comes within that frame when none was
  // held, which chose an item on the trigger, still closed (the review of 2026-12-23).
  const run = { keys: hold.keys.splice(0) };
  keyRuns.set(hold.win, run);
  const next = (): void => {
    if (keyRuns.get(hold.win) !== run) {
      return;
    }
    const later = pressHolds.get(hold.win);
    const held = run.keys.shift();
    if (held === undefined || (later !== undefined && !later.dropped)) {
      // Done, or a press waits behind another choice: the keys left wait with it, ahead of its own.
      keyRuns.delete(hold.win);
      later?.keys.unshift(...(held === undefined ? [] : [held]), ...run.keys);
      return;
    }
    replaying = true;
    try {
      runKeyBehindEscape(hold.win.document, held.key);
    } finally {
      replaying = false;
    }
    queueMicrotask(next);
  };
  hold.win.requestAnimationFrame(next);
}

// The point of a held press, moved with the element it was aimed at.
function movedInit({ init, aim }: HeldPress): PointerEventInit {
  const bounds = aim?.element.getBoundingClientRect();
  if (!aim || !bounds || bounds.width === 0 || bounds.height === 0 || (bounds.left === aim.left && bounds.top === aim.top)) {
    return init;
  }
  const x = bounds.left - aim.left;
  const y = bounds.top - aim.top;
  return { ...init, clientX: init.clientX! + x, clientY: init.clientY! + y, screenX: init.screenX! + x, screenY: init.screenY! + y };
}

// A held press made again at its point: on what is there now, with the focus a press gives (its nearest focusable ancestor,
// or none) when no listener prevented its `mousedown`, and a click.
function runPress(doc: Document, press: HeldPress): void {
  const init = movedInit(press);
  const { clientX = 0, clientY = 0 } = init;
  const target = doc.elementFromPoint(clientX, clientY) ?? doc.body;
  const win = ownerWindow(target);
  const PointerEventOf = win.PointerEvent ?? win.MouseEvent;
  const base: PointerEventInit = { ...init, bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
  replaying = true;
  try {
    const pointerRuns = target.dispatchEvent(new PointerEventOf('pointerdown', { ...base, buttons: 1, pressure: 0.5 }));
    const mouseRuns = pointerRuns && target.dispatchEvent(new win.MouseEvent('mousedown', { ...base, buttons: 1 }));
    if (mouseRuns) {
      focusByPress(doc, target);
    }
    target.dispatchEvent(new PointerEventOf('pointerup', { ...base, buttons: 0, pressure: 0 }));
    if (pointerRuns) {
      target.dispatchEvent(new win.MouseEvent('mouseup', { ...base, buttons: 0 }));
    }
    target.dispatchEvent(new PointerEventOf('click', { ...base, buttons: 0 }));
  } finally {
    replaying = false;
  }
}

function focusByPress(doc: Document, target: Element): void {
  for (let node: Element | null = target; node !== null && node !== doc.body; node = node.parentElement) {
    if (isHTMLElement(node) && (node.tabIndex >= 0 || node.hasAttribute('tabindex') || node.isContentEditable) && !node.matches(':disabled')) {
      if (activeElement(doc) !== node) {
        node.focus({ preventScroll: true });
      }
      return;
    }
  }
  const focused = activeElement(doc);
  if (isHTMLElement(focused) && focused !== doc.body) {
    focused.blur();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The List's handle (SEL-DOM-32): the consumer's style under the aligned layout the Positioner's handle writes.
// ---------------------------------------------------------------------------------------------------------------

function attachList(element: SelectElement, initial: SelectOptions): TwinHandle {
  const writer = styleWriter(element);
  writer.setConsumer(initial.style);
  const handle: TwinHandle = {
    update(nextJson) {
      writer.setConsumer(parseOptions<SelectOptions>(nextJson).style);
    },
    dispose() {
      delete element[listHandle];
    },
  };
  element[listHandle] = handle;
  return handle;
}

// ---------------------------------------------------------------------------------------------------------------
// A scroll arrow's handle (SEL-PTR-15..17)
// ---------------------------------------------------------------------------------------------------------------

function attachScrollArrow(element: SelectElement, initial: SelectOptions, references: TwinReferences, captures: TwinCaptures): TwinHandle {
  const positionerElement = resolveReference<SelectElement>(references, initial.positioner, captures);
  const arrow: ArrowState = { element, direction: initial.direction === 'down' ? 'down' : 'up' };
  const isUp = arrow.direction === 'up';
  // An arrow's handle can attach before the positioner's: the positioner is resolved on each use until it has a handle,
  // and the arrow joins it then. Its visibility is also read again on the next frame, once the scroller has its layout.
  let positioner: PositionerState | null = null;
  const resolvePositioner = (): PositionerState | null => {
    if (positioner === null && !disposed) {
      positioner = positionerElement?.[positionerHandle] ?? null;
      if (positioner !== null) {
        positioner.arrows.add(arrow);
        positioner.updateArrowVisibility();
        positioner.scheduleArrowVisibility();
      }
    }
    return positioner;
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  if (resolvePositioner() === null && positionerElement) {
    (positionerElement[waitingArrows] ??= new Set()).add(arrow);
  }

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  // SEL-PTR-15/16, SEL-STA-07 (SelectScrollArrow.tsx:91, 99): `store.set('activeIndex', null)` is the popup list's own clear,
  // in the browser (the Select audit's F1, 2026-12-01): the `composite` module writes it and reports it to C#'s mirror once,
  // and a step that finds no highlight sends nothing.
  const clearHighlight = (current: PositionerState | null, event: Event | undefined) => {
    clearListHighlight(current?.popup(), event);
  };

  // SEL-PTR-16.
  const scrollNextItem = () => {
    timer = null;
    const current = resolvePositioner();
    const scroller = current?.scroller();
    if (disposed || !current || !scroller) {
      return;
    }
    clearHighlight(current, undefined);
    current.updateArrowVisibility();
    const maxScrollTop = getMaxScrollOffset(scroller.scrollHeight, scroller.clientHeight);
    const scrollTop = normalizeScrollOffset(scroller.scrollTop, maxScrollTop);
    const isScrolledToEdge = scrollTop === (isUp ? 0 : maxScrollTop);
    const itemElements = current.items();
    if (scrollTop !== scroller.scrollTop) {
      scroller.scrollTop = scrollTop;
    }
    if (isScrolledToEdge) {
      return;
    }
    if (itemElements.length > 0) {
      scroller.scrollTop = getTargetScrollTop(itemElements, isUp, scrollTop, scroller.clientHeight, element.offsetHeight || 0, maxScrollTop);
    }
    timer = setTimeout(scrollNextItem, SCROLL_STEP_DELAY);
  };

  // SEL-PTR-15.
  const onMouseMove = (event: MouseEvent) => {
    if ((event.movementX === 0 && event.movementY === 0) || timer !== null) {
      return;
    }
    clearHighlight(resolvePositioner(), event);
    timer = setTimeout(scrollNextItem, SCROLL_STEP_DELAY);
  };

  element.addEventListener('mousemove', onMouseMove);
  element.addEventListener('mouseleave', clear);

  const handle: TwinHandle = {
    update() {
      resolvePositioner()?.updateArrowVisibility();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      clear();
      element.removeEventListener('mousemove', onMouseMove);
      element.removeEventListener('mouseleave', clear);
      positioner?.arrows.delete(arrow);
      positionerElement?.[waitingArrows]?.delete(arrow);
      delete element[arrowHandle];
    },
  };
  element[arrowHandle] = handle;
  return handle;
}

// ---------------------------------------------------------------------------------------------------------------
// The Trigger's handle (SEL-PTR-04, SEL-FOC-10)
// ---------------------------------------------------------------------------------------------------------------

function attachTrigger(element: SelectElement, initial: SelectOptions, twinReference: DotNetTwin, initialReferences: TwinReferences, initialCaptures: TwinCaptures): TwinHandle {
  const twin = createTwinChannel(twinReference);
  let options = initial;
  let references = initialReferences;
  let captures = initialCaptures;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let listening: Document | null = null;
  let disposed = false;

  const positionerElement = (): HTMLElement | null => {
    const found = resolveReference<Element>(references, options.positioner, captures);
    if (isHTMLElement(found)) {
      return found;
    }
    for (const positioner of positioners) {
      if (positioner.trigger() === element) {
        return positioner.element;
      }
    }
    return null;
  };

  const stop = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    listening?.removeEventListener('mouseup', onMouseUp);
    listening = null;
  };

  // select/trigger/SelectTrigger.tsx:179-201.
  const onMouseUp = (event: MouseEvent) => {
    listening = null;
    if (disposed) {
      return;
    }
    const target = getTarget(event);
    const targetElement = target instanceof Element ? target : null;
    if (contains(element, targetElement) || contains(positionerElement(), targetElement)) {
      return;
    }
    if (isMouseWithinBounds(event, element)) {
      return;
    }
    const canceled = eventInfo(event);
    closeBehindKeysAt(element, () => twin.report('OnCancelOpen', canceled));
  };

  // A press on the closed trigger: after a 0 ms macrotask (a Firefox mouseup during the mousedown), the next mouseup.
  const onMouseDown = () => {
    if (options.open) {
      return;
    }
    stop();
    const doc = ownerDocument(element);
    timer = setTimeout(() => {
      timer = null;
      if (!disposed) {
        listening = doc;
        doc.addEventListener('mouseup', onMouseUp, { once: true });
      }
    }, 0);
  };

  // SEL-FOC-10: a blur into the positioner is no blur of the field.
  const onBlur = (event: FocusEvent) => {
    const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
    twin.report('OnTriggerBlur', { intoPopup: contains(positionerElement(), related) });
  };

  // SEL-POS-03: the presses C# reads an open's method from (PSH-ALG-19), for the Positioner's handle. A press that closes
  // the popup is none.
  const onPress = (event: PointerEvent | KeyboardEvent) => {
    const type = 'key' in event ? (event.key === 'Enter' || event.key === ' ' ? 'keyboard' : null) : event.pointerType || (platform.os.ios ? 'touch' : '');
    if (type !== null && element.getAttribute('aria-expanded') !== 'true') {
      lastPress.set(element, type);
    }
  };

  // Issue 547: a press on the trigger waits behind a choice its list holds, before the Positioner has attached as after.
  const pressOwner: PressOwner = {
    element,
    choicePending() {
      for (const positioner of positioners) {
        if (positioner.trigger() === element && positioner.choicePending()) {
          return true;
        }
      }
      return listHoldsChoice(element) && !twin.synchronous;
    },
    // The review of the fix (2026-12-21, F3): on the list's first open the backdrop and the Positioner show before the
    // Positioner's handle attaches, so the trigger owns them too: the backdrop cut out for it, and the Positioner after it.
    owns: (target) => {
      if (contains(element, target)) {
        return true;
      }
      for (let node: Element | null = target; node !== null; node = node.parentElement) {
        if (isBackdropOf(element, node) || isBackdropOf(element, node.previousElementSibling)) {
          return true;
        }
      }
      return false;
    },
    whenAnswering: (callback) => twin.whenAnswering(callback),
  };
  pressOwners.add(pressOwner);
  const stopHearingPresses = hearPresses(ownerWindow(element));

  // SEL-FRM-01 (ADR 04 Amendments 2026-12-24, "a submission waits for the value a Select posts"): in Base UI the hidden input has the
  // value once the choice is made. On Server C# makes it a round trip later, so the page asks behind each choice, and the form's
  // submission waits for the answer, which follows the hidden input's value. It waits for the keys the list holds too.
  let asked = 0;
  let forgotten = 0;
  let stopBound = (): void => {};
  const answered = () => asked <= Math.max(options.activationAck ?? 0, forgotten);
  const submits = twin.synchronous
    ? null
    : holdSubmits(element, {
        form: () => resolveReference<HTMLInputElement>(references, options.value, captures)?.form ?? element.closest('form'),
        behind: () => !answered() || listHoldsKeys(element),
      });
  if (submits !== null) {
    const awaitValue = () => {
      activations += 1;
      const number = (asked = activations);
      twin.report('OnValueAwait', { number });
      stopBound();
      // The connection can have taken the choice or its answer.
      stopBound = twin.whenAnswering(() => {
        forgotten = number;
        submits.settle();
      });
    };
    element[valueChosen] = awaitValue;
    hearListMatch(element, awaitValue);
  }

  element.addEventListener('pointerdown', onPress);
  element.addEventListener('keydown', onPress);
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('blur', onBlur);
  // SEL-FRM-03: the field hears of a focus that went from the popup to the page behind a close, unless it came back since.
  const stopHearingFocusLeft = onFocusLeftBehindClose(element, () => {
    const focused = activeElement(ownerDocument(element));
    if (!contains(element, focused) && !contains(positionerElement(), focused)) {
      twin.report('OnTriggerBlur', { intoPopup: false });
    }
  });

  let wasOpen = Boolean(options.open);
  const handle: TwinHandle = {
    update(nextJson, nextReferences, nextCaptures) {
      options = parseOptions<SelectOptions>(nextJson);
      references = nextReferences;
      captures = nextCaptures;
      // SEL-PTR-04: the pending listener is cleared when the popup closes.
      const open = Boolean(options.open);
      if (wasOpen && !open) {
        stop();
      }
      wasOpen = open;
      if (answered()) {
        stopBound();
      }
      submits?.settle();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stop();
      element.removeEventListener('pointerdown', onPress);
      element.removeEventListener('keydown', onPress);
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('blur', onBlur);
      stopHearingFocusLeft();
      pressOwners.delete(pressOwner);
      releasePressHold(pressOwner);
      stopHearingPresses();
      stopBound();
      if (submits !== null) {
        delete element[valueChosen];
        hearListMatch(element, null);
        submits.dispose();
      }
      delete element[triggerHandle];
    },
  };
  element[triggerHandle] = handle;
  return disposeOnLost(twin, handle);
}

// ---------------------------------------------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------------------------------------------

/**
 * Attaches the module to a select part's element.
 * @param elementOrId The part's element, or its id.
 * @param optionsJson The `SelectOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The elements the options name by index.
 * @param captures The capture ids of the references.
 * @returns The handle; the live handle when the element is already attached in the same part.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const element = resolveElement(elementOrId, captures?.[0]) as SelectElement;
  const options = parseOptions<SelectOptions>(optionsJson);
  switch (options.part) {
    case LIST_PART:
      return element[listHandle] ?? attachList(element, options);
    case SCROLL_ARROW_PART:
      return element[arrowHandle] ?? attachScrollArrow(element, options, references, captures);
    case TRIGGER_PART:
      return element[triggerHandle] ?? attachTrigger(element, options, twinReference, references, captures);
    default:
      return element[positionerHandle]?.handle ?? attachPositioner(element, options, twinReference, references, captures);
  }
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
