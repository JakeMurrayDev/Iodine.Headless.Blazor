// The `focus-manager` mechanism module (ADR 04 §1; Amendments 2026-10-27): tabbable discovery, the outside marking,
// the one queued focus per page and the focus manager a popup's twin attaches (initial focus, the modal trap, the
// focus-out close, restoration, return focus, the managed `tabindex` and the inside focus guards' routing).
// Transcribed from Base UI v1.9.0: packages/react/src/floating-ui-react/utils/{tabbable,markOthers,enqueueFocus}.ts,
// utils/element.ts (`getFloatingFocusElement`) and components/FloatingFocusManager.tsx.
// Requirements: floating-and-positioning.md §4.4 (FLT-DOM-15..18), §4.5 (FLT-ARIA-01..03), §4.6 (FLT-KEY-04..06,
// FLT-KEY-09), §4.8 (FLT-FOC-05..22), FLT-A11Y-04, FLT-A11Y-07, FLT-EDGE-05..08, FLT-EDGE-14, FLT-ALG-18, 19, 21,
// 22, 27 and FLT-API-05.
// Page-global state (sanctioned, ADR 04 Amendments 2026-10-27; js/CONTEXT.md): the outside marking's counters, the
// previously-focused stack and the queued focus; `resetFocusManagerState` drops all three for tests.
import { activeElement, closest, contains, getTarget, isElementVisible, isHTMLElement, isShadowRoot, ownerDocument, ownerWindow, platform, PART_OPEN_SELECTOR } from './dom';
import { eventInfo, type EventInfo } from './event-info';
import {
  CLICK_TRIGGER_ATTRIBUTE,
  acquireSession,
  awaitSessionAnswer,
  claimSessionClose,
  COLLAPSED_REOPEN_KEY,
  type CollapsedReopen,
  findPressedPopup,
  focusBeforePressIn,
  getNodeAncestors,
  getNodeChildren,
  getSession,
  hasDroppedCloseBefore,
  hasListFloating,
  hasMovedOn,
  holdTabBackBehindLeave,
  isNextBarMenuFocused,
  isSessionCloseInFlight,
  isSessionCloseLost,
  isVirtualClick,
  isVirtualPointerEvent,
  LIST_KEPT_KEYS_KEY,
  LIST_MOVED_ON_KEY,
  LIST_OPEN_FOCUS_KEY,
  LIST_QUEUED_FOCUS_KEY,
  manageReferenceFocusOut,
  noteDroppedClose,
  noteInitialFocus,
  noteInitialFocusArmed,
  POPUP_INITIAL_FOCUS_KEY,
  releaseSession,
  setNextTabStop,
  subscribeCloseSettled,
  subscribeListFloating,
  takeFocusBeforePress,
  takeFocusLostBefore,
  takeReferenceFocusOut,
  type CloseBehindKeptKeys,
  type InteractionSession,
  type ListOpenFocus,
  type PopupInitialFocus,
  type SessionData,
  type SessionOpenChangeDetails,
} from './interactions';
import { cancelFrame, observeOpenInput, requestFrame } from './transitions';
import {
  createTwinChannel,
  disposeOnLost,
  findCaptured,
  parseOptions,
  resolveElement,
  resolveReference as resolveTwinReference,
  type DotNetTwin,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  type TwinCaptures,
  keyedAttach,
} from './twin';

/** An element that can take focus. */
export type FocusableElement = HTMLElement | SVGElement;

function getNodeName(node: Node): string {
  return (node.nodeName || '').toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------
// Tabbable discovery (FLT-ALG-18, FLT-FOC-14, FLT-FOC-15, FLT-EDGE-14)
// ---------------------------------------------------------------------------------------------------------------

const CANDIDATE_SELECTOR =
  'a[href],button,input,select,textarea,summary,details,iframe,object,embed,[tabindex],[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls]';

function getParentElement(element: Element): Element | null {
  const assignedSlot = (element as Element & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
  if (assignedSlot) {
    return assignedSlot;
  }

  if (element.parentElement) {
    return element.parentElement;
  }

  const rootNode = element.getRootNode();
  return isShadowRoot(rootNode) ? rootNode.host : null;
}

function getDetailsSummary(details: Element): Element | null {
  for (const child of Array.from(details.children)) {
    if (getNodeName(child) === 'summary') {
      return child;
    }
  }

  return null;
}

function isWithinOpenDetailsSummary(element: Element, details: Element): boolean {
  const summary = getDetailsSummary(details);
  return !!summary && (element === summary || contains(summary, element));
}

function isFocusableCandidate(element: Element | null): element is FocusableElement {
  const nodeName = element ? getNodeName(element) : '';

  return (
    element != null &&
    element.matches(CANDIDATE_SELECTOR) &&
    (nodeName !== 'summary' ||
      (element.parentElement != null &&
        getNodeName(element.parentElement) === 'details' &&
        getDetailsSummary(element.parentElement) === element)) &&
    (nodeName !== 'details' || getDetailsSummary(element) == null) &&
    (nodeName !== 'input' || (element as HTMLInputElement).type !== 'hidden')
  );
}

function isVisibleInTabbableTree(element: Element, isAncestor: boolean): boolean {
  const styles = getComputedStyle(element);

  if (!isAncestor) {
    return isElementVisible(element, styles);
  }

  return styles.display !== 'none';
}

function isFocusableElement(element: Element | null): element is FocusableElement {
  if (!isFocusableCandidate(element) || !element.isConnected || element.matches(':disabled')) {
    return false;
  }

  for (let current: Element | null = element; current; current = getParentElement(current)) {
    const isAncestor = current !== element;
    const isSlot = getNodeName(current) === 'slot';

    if (current.hasAttribute('inert')) {
      return false;
    }

    if (
      (isAncestor &&
        getNodeName(current) === 'details' &&
        !(current as HTMLDetailsElement).open &&
        !isWithinOpenDetailsSummary(element, current)) ||
      current.hasAttribute('hidden') ||
      (!isSlot && !isVisibleInTabbableTree(current, isAncestor))
    ) {
      return false;
    }
  }

  return true;
}

function getTabIndex(element: FocusableElement): number {
  const tabIndex = element.tabIndex;
  if (tabIndex < 0) {
    const nodeName = getNodeName(element);
    if (
      nodeName === 'details' ||
      nodeName === 'audio' ||
      nodeName === 'video' ||
      (isHTMLElement(element) && element.isContentEditable)
    ) {
      return 0;
    }
  }

  return tabIndex;
}

function getNamedRadioInput(element: FocusableElement): HTMLInputElement | null {
  if (getNodeName(element) !== 'input') {
    return null;
  }

  const input = element as HTMLInputElement;
  return input.type === 'radio' && input.name !== '' ? input : null;
}

function isTabbableRadio(element: FocusableElement, candidates: FocusableElement[]): boolean {
  const input = getNamedRadioInput(element);
  if (!input) {
    return true;
  }

  const checkedRadio = candidates.find((candidate) => {
    const radio = getNamedRadioInput(candidate);
    return radio?.name === input.name && radio.form === input.form && radio.checked;
  });

  if (checkedRadio) {
    return checkedRadio === input;
  }

  return (
    candidates.find((candidate) => {
      const radio = getNamedRadioInput(candidate);
      return radio?.name === input.name && radio.form === input.form;
    }) === input
  );
}

function getComposedChildren(container: ParentNode): Element[] {
  if (isHTMLElement(container) && getNodeName(container) === 'slot') {
    const assignedElements = (container as HTMLSlotElement).assignedElements({ flatten: true });
    if (assignedElements.length > 0) {
      return assignedElements;
    }
  }

  if (isHTMLElement(container) && container.shadowRoot) {
    return Array.from(container.shadowRoot.children);
  }

  return Array.from(container.children);
}

function appendCandidates(container: ParentNode, list: FocusableElement[]): void {
  getComposedChildren(container).forEach((child) => {
    if (isFocusableCandidate(child)) {
      list.push(child);
    }

    appendCandidates(child, list);
  });
}

function appendMatchingElements(container: ParentNode, selector: string, list: HTMLElement[]): void {
  getComposedChildren(container).forEach((child) => {
    if (isHTMLElement(child) && child.matches(selector)) {
      list.push(child);
    }

    appendMatchingElements(child, selector, list);
  });
}

/**
 * Determines whether an element is in the sequential focus order.
 * @param element The element, or `null`.
 * @returns `true` when the element is focusable and its tab index, with the zero floor of `<details>`, `<audio>`,
 * `<video>` and contenteditable hosts, is not negative.
 */
export function isTabbable(element: Element | null): boolean {
  return isFocusableElement(element) && getTabIndex(element) >= 0;
}

/**
 * Lists the focusable elements in a container, in composed-tree order (slotted content and open shadow roots
 * included).
 * @param container The container, which is not itself a candidate.
 * @returns The connected, enabled, rendered candidates outside `inert`, `hidden` and closed `<details>` subtrees.
 */
export function focusable(container: Element): FocusableElement[] {
  const candidates: FocusableElement[] = [];
  appendCandidates(container, candidates);
  return candidates.filter(isFocusableElement);
}

/**
 * Lists the tabbable elements in a container, in composed-tree order.
 * @param container The container, which is not itself a candidate.
 * @returns The focusable elements whose tab index is not negative, with each named radio group collapsed to its
 * checked radio, or to its first radio when none is checked.
 */
export function tabbable(container: Element): FocusableElement[] {
  const candidates = focusable(container);
  return candidates.filter((element) => getTabIndex(element) >= 0 && isTabbableRadio(element, candidates));
}

function getTabbableIn(container: HTMLElement, dir: 1 | -1): FocusableElement | undefined {
  const list = tabbable(container);
  const len = list.length;
  if (len === 0) {
    return undefined;
  }

  const active = activeElement(ownerDocument(container)) as FocusableElement;
  const index = list.indexOf(active);
  const nextIndex = index === -1 ? (dir === 1 ? 0 : len - 1) : index + dir;

  return list[nextIndex];
}

const MAX_TAB_INDEX = 32767;

// ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": the move the browser makes on a Tab, for one the page held and runs again. A
// focus guard is in the order, and sends the focus on. From the page's last control the browser's own Tab leaves the page, which no
// script can do: the focus stays.
setNextTabStop((from, backwards) => {
  // On Server a closed popup is there until C# has removed it, with its guards.
  const inClosedPortal = (element: Element): boolean => {
    const portal = element.closest(`[${PORTAL_ATTRIBUTE}]`);
    return portal !== null && portal.querySelector(PART_OPEN_SELECTOR) === null;
  };
  const { body } = ownerDocument(from);
  // Backwards before the radios are told apart: the browser enters a group with none chosen at the radio it meets first.
  const candidates = backwards ? focusable(body).reverse() : focusable(body);
  const places = candidates.filter((element) => getTabIndex(element) >= 0 && isTabbableRadio(element, candidates) && !(isFocusGuard(element) && inClosedPortal(element)));
  // The positive tabindexes come before the page's own order, the lowest first.
  const rank = (element: FocusableElement): number => getTabIndex(element) || MAX_TAB_INDEX + 1;
  const order = [...places].sort((a, b) => (backwards ? rank(b) - rank(a) : rank(a) - rank(b)));
  // An item of a list is in no such order: the Tab goes on from its place in the page. So does one behind a press on the page, or from the
  // page's end where a closed popup's backdrop took the press (ADR 04 Amendments 2026-12-26, "the keys behind a press outside a popup").
  const wanted = backwards ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const at = order.indexOf(from as FocusableElement);
  const nowhere = at === -1 && (from === body || !from.isConnected || inClosedPortal(from));
  return (at === -1 && !nowhere ? places.find((element) => (from.compareDocumentPosition(element) & wanted) !== 0) : order[at + 1]) ?? null;
});

/**
 * Finds the tabbable element after the focused one in the reference element's document body.
 * @param referenceElement The fallback, and the element whose document is searched.
 * @returns The next tabbable element (the first when focus is not on a tabbable element), else `referenceElement`.
 */
export function getNextTabbable(referenceElement: Element | null): FocusableElement | null {
  return getTabbableIn(ownerDocument(referenceElement).body, 1) || (referenceElement as FocusableElement | null);
}

/**
 * Finds the tabbable element before the focused one in the reference element's document body.
 * @param referenceElement The fallback, and the element whose document is searched.
 * @returns The previous tabbable element (the last when focus is not on a tabbable element), else `referenceElement`.
 */
export function getPreviousTabbable(referenceElement: Element | null): FocusableElement | null {
  return getTabbableIn(ownerDocument(referenceElement).body, -1) || (referenceElement as FocusableElement | null);
}

/**
 * Walks the body's candidates circularly from an element and returns the first tabbable one in a direction.
 * @param referenceElement The element to start from, which may itself be untabbable.
 * @param direction `1` for forward, `-1` for backward.
 * @param exclude An element whose subtree is skipped.
 * @returns The first tabbable, radio-eligible element outside `exclude`; else `referenceElement`; `null` when
 * `referenceElement` is missing or not in the composed tree.
 */
export function getTabbableNearElement(
  referenceElement: Element | null,
  direction: 1 | -1,
  exclude?: Element | null,
): FocusableElement | null {
  if (!referenceElement) {
    return null;
  }

  // Keep the anchor's composed-tree position separate from the focusable radio candidates.
  const list: FocusableElement[] = [];
  appendCandidates(ownerDocument(referenceElement).body, list);
  const index = list.indexOf(referenceElement as FocusableElement);
  if (index === -1) {
    return null;
  }

  const candidates = list.filter(isFocusableElement);
  for (let offset = 1; offset < list.length; offset += 1) {
    const element = list[(index + direction * offset + list.length) % list.length]!;
    if (!contains(exclude, element) && isTabbable(element) && isTabbableRadio(element, candidates)) {
      return element;
    }
  }

  return list[index] ?? null;
}

/**
 * Determines whether a focus event moved focus out of a container.
 * @param event The `focus`, `blur`, `focusin` or `focusout` event.
 * @param container The container; the event's current target when omitted.
 * @returns `true` when there is no related target or it is outside the container (composed).
 */
export function isOutsideEvent(event: FocusEvent, container?: Element): boolean {
  const containerElement = container || (event.currentTarget as Element);
  const relatedTarget = event.relatedTarget as HTMLElement | null;
  return !relatedTarget || !contains(containerElement, relatedTarget);
}

/**
 * Takes every tabbable element in a container out of the tab order, stashing each element's `tabindex` attribute (or
 * `''`) in `data-tabindex`.
 * @param container The container.
 */
export function disableFocusInside(container: HTMLElement): void {
  const tabbableElements = tabbable(container);
  tabbableElements.forEach((element) => {
    element.dataset.tabindex = element.getAttribute('tabindex') || '';
    element.setAttribute('tabindex', '-1');
  });
}

/**
 * Restores the `tabindex` attributes {@link disableFocusInside} stashed, removing the attribute where the stash is
 * empty, and deletes the stash.
 * @param container The container.
 */
export function enableFocusInside(container: HTMLElement): void {
  const elements: HTMLElement[] = [];
  appendMatchingElements(container, '[data-tabindex]', elements);
  elements.forEach((element) => {
    const tabindex = element.dataset.tabindex;
    delete element.dataset.tabindex;
    if (tabindex) {
      element.setAttribute('tabindex', tabindex);
    } else {
      element.removeAttribute('tabindex');
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Outside marking (FLT-ALG-19, FLT-ARIA-01..03, FLT-DOM-16, FLT-EDGE-05); a modified copy of theKashey/aria-hidden
// ---------------------------------------------------------------------------------------------------------------

/** The options of {@link markOthers}. */
export interface MarkOthersOptions {
  /** Whether the outside elements also get `aria-hidden="true"` (live regions and their ancestors excepted). */
  ariaHidden?: boolean | undefined;
  /** Whether the outside elements get the inert marker `data-base-ui-inert`; `true` by default. */
  mark?: boolean | undefined;
}

const markerName = 'data-base-ui-inert';

// Page-global: one count per element across every open popup, reset when the last lock releases.
let ariaHiddenCounterMap = new WeakMap<Element, number>();
let uncontrolledElementsSet = new WeakSet<Element>();
let markerCounterMap = new WeakMap<Element, number>();
let lockCount = 0;

function unwrapHost(node: Node | null): Element | null {
  if (!node) {
    return null;
  }

  return isShadowRoot(node) ? node.host : unwrapHost(node.parentNode);
}

function correctElements(parent: HTMLElement, targets: Element[]): Element[] {
  return targets
    .map((target) => {
      if (parent.contains(target)) {
        return target;
      }

      const correctedTarget = unwrapHost(target);

      if (parent.contains(correctedTarget)) {
        return correctedTarget;
      }

      return null;
    })
    .filter((x): x is Element => x != null);
}

function buildKeepSet(targets: Element[]): Set<Node> {
  const keep = new Set<Node>();

  targets.forEach((target) => {
    let node: Node | null = target;
    while (node && !keep.has(node)) {
      keep.add(node);
      node = node.parentNode;
    }
  });

  return keep;
}

function collectOutsideElements(root: HTMLElement, keepElements: Set<Node>, stopElements: Set<Node>): Element[] {
  const outside: Element[] = [];

  const walk = (parent: Element | null) => {
    if (!parent || stopElements.has(parent)) {
      return;
    }

    Array.from(parent.children).forEach((node: Element) => {
      if (getNodeName(node) === 'script') {
        return;
      }

      if (keepElements.has(node)) {
        walk(node);
      } else {
        outside.push(node);
      }
    });
  };

  walk(root);

  return outside;
}

function applyAttributeToOthers(
  uncorrectedAvoidElements: Element[],
  body: HTMLElement,
  ariaHidden: boolean,
  mark: boolean,
): () => void {
  const avoidElements = correctElements(body, uncorrectedAvoidElements);
  const markerTargets = mark ? collectOutsideElements(body, buildKeepSet(avoidElements), new Set<Node>(avoidElements)) : [];
  const hiddenElements: Element[] = [];
  const markedElements: Element[] = [];

  if (ariaHidden) {
    const ariaLiveElements = correctElements(body, Array.from(body.querySelectorAll('[aria-live]')));
    const controlElements = avoidElements.concat(ariaLiveElements);
    const controlTargets = collectOutsideElements(body, buildKeepSet(controlElements), new Set<Node>(controlElements));

    controlTargets.forEach((node) => {
      const attr = node.getAttribute('aria-hidden');
      const alreadyHidden = attr !== null && attr !== 'false';
      const counterValue = (ariaHiddenCounterMap.get(node) || 0) + 1;

      ariaHiddenCounterMap.set(node, counterValue);
      hiddenElements.push(node);

      if (counterValue === 1 && alreadyHidden) {
        uncontrolledElementsSet.add(node);
      }

      if (!alreadyHidden) {
        node.setAttribute('aria-hidden', 'true');
      }
    });
  }

  if (mark) {
    markerTargets.forEach((node) => {
      const markerValue = (markerCounterMap.get(node) || 0) + 1;

      markerCounterMap.set(node, markerValue);
      markedElements.push(node);

      if (markerValue === 1) {
        node.setAttribute(markerName, '');
      }
    });
  }

  lockCount += 1;

  return () => {
    hiddenElements.forEach((element) => {
      const counterValue = (ariaHiddenCounterMap.get(element) || 0) - 1;
      ariaHiddenCounterMap.set(element, counterValue);

      if (!counterValue) {
        if (!uncontrolledElementsSet.has(element)) {
          element.removeAttribute('aria-hidden');
        }

        uncontrolledElementsSet.delete(element);
      }
    });

    if (mark) {
      markedElements.forEach((element) => {
        const markerValue = (markerCounterMap.get(element) || 0) - 1;

        markerCounterMap.set(element, markerValue);

        if (!markerValue) {
          element.removeAttribute(markerName);
        }
      });
    }

    lockCount -= 1;

    if (!lockCount) {
      resetOutsideMarking();
    }
  };
}

function resetOutsideMarking(): void {
  ariaHiddenCounterMap = new WeakMap();
  uncontrolledElementsSet = new WeakSet();
  markerCounterMap = new WeakMap();
  lockCount = 0;
}

// Issue 139 (design point 10-139b (a'), "Portal order", narrowed by 10-139c, "Approve narrowing", both chosen by the user
// 2026-11-28): Base UI marks a modal's outside in a layout effect at its open's commit, before a later modal exists. The
// port marks once the handle has attached, so two modals opened before the module's first load are both rendered and open
// when they attach, in any order on Server. Of two live markings the one that started later is the newer, unless the
// other's popup was already open (rendered `data-open`) when the earlier one started: then the one whose portal (else
// floating element) comes later in the document is the newer, as a modal mounts its portal at its open; disconnected
// nodes (another tree or realm) get compareDocumentPosition's arbitrary but stable order. A marking keeps the newer ones'
// elements inside, and every older one applies again with the newer's element inside unless that element is nested in
// the older's own (a re-walk per older marking at each open, even when its walk had not marked the newer), so the newer
// stays outside the older's marking and marks it. Page-global with the counters above (ADR 04 Amendments 2026-10-27).
/** A live outside marking of one handle. */
interface LiveMarking {
  /** The element that orders the marking by document position, and which an older marking keeps inside. */
  readonly own: Element;
  /** The handle's floating element, looked up in another marking's open popups at its start. */
  readonly floating: Element;
  /** The elements rendered `data-open` when the marking started. */
  readonly openAtStart: ReadonlySet<Element>;
  /** The elements of the markings ordered newer than this one. */
  readonly newer: Set<Element>;
  /** Applies the marking again, with the current newer markings' elements inside. */
  readonly reapply: () => void;
}

let liveMarkings: LiveMarking[] = [];

/** Whether a marking starting now with `own` and `floating` is newer than the live marking `live`. */
function startsNewer(live: LiveMarking, own: Element, floating: Element): boolean {
  if (!live.openAtStart.has(floating)) {
    return true;
  }
  const position = live.own.compareDocumentPosition(own);
  return (position & Node.DOCUMENT_POSITION_PRECEDING) === 0;
}

/**
 * Marks every element outside a set of inside elements, with reference counting across overlapping calls. The native
 * `inert` attribute is never written.
 * @param avoidElements The inside elements; one inside another document's shadow tree counts as its shadow host.
 * @param options Whether to write `aria-hidden="true"` (off by default) and the inert marker (on by default).
 * @returns The function that releases this call's marks; an element's mark is removed when its last lock releases,
 * and an `aria-hidden` the element had before its first lock is kept.
 */
export function markOthers(avoidElements: Element[], options: MarkOthersOptions = {}): () => void {
  const { ariaHidden = false, mark = true } = options;
  const body = ownerDocument(avoidElements[0]).body;
  return applyAttributeToOthers(avoidElements, body, ariaHidden, mark);
}

// ---------------------------------------------------------------------------------------------------------------
// The queued focus (FLT-FOC-22): one pending frame per page
// ---------------------------------------------------------------------------------------------------------------

/** The options of {@link enqueueFocus}. */
export interface EnqueueFocusOptions {
  /** Passed to `focus()`. */
  preventScroll?: boolean | undefined;
  /** Focuses at once instead of on the next frame. */
  sync?: boolean | undefined;
  /** Read when the frame runs; `false` skips the focus. */
  shouldFocus?: (() => boolean) | undefined;
}

const noop = (): void => {};

// Page-global: the frame of the one pending focus, 0 when none is pending.
let queuedFocusFrame = 0;

/**
 * Focuses an element on the next animation frame, canceling the focus any earlier call left pending.
 * @param el The element, or `null` to only cancel.
 * @param options The scroll, synchronous and gate options.
 * @returns The function that cancels this call's frame while it is still the pending one.
 */
export function enqueueFocus(el: FocusableElement | null | undefined, options: EnqueueFocusOptions = {}): () => void {
  const { preventScroll = false, sync = false, shouldFocus } = options;

  cancelFrame(queuedFocusFrame);
  queuedFocusFrame = 0;

  function exec(): void {
    if (shouldFocus && !shouldFocus()) {
      return;
    }
    el?.focus({ preventScroll });
  }

  if (sync) {
    exec();
    return noop;
  }

  const frame = requestFrame(() => {
    if (queuedFocusFrame === frame) {
      queuedFocusFrame = 0;
    }
    exec();
  });
  queuedFocusFrame = frame;
  return () => {
    if (queuedFocusFrame === frame) {
      cancelFrame(frame);
      queuedFocusFrame = 0;
    }
  };
}

/**
 * Tells whether a focus this module queued still waits for its frame.
 * @returns Whether one waits.
 */
export function isFocusQueued(): boolean {
  return queuedFocusFrame !== 0;
}

// ---------------------------------------------------------------------------------------------------------------
// The previously-focused stack (FLT-FOC-09, FLT-EDGE-06): page-global, at most 20 weakly held entries
// ---------------------------------------------------------------------------------------------------------------

const LIST_LIMIT = 20;
let previouslyFocusedElements: WeakRef<Element>[] = [];

function clearDisconnectedPreviouslyFocusedElements(): void {
  previouslyFocusedElements = previouslyFocusedElements.filter((entry) => entry.deref()?.isConnected);
}

/**
 * Records an element that had the focus, the most recent return target of a manager that finds no other.
 * @param element The element; the body, `null` and `undefined` are not recorded.
 */
export function addPreviouslyFocusedElement(element: Element | null | undefined): void {
  clearDisconnectedPreviouslyFocusedElements();
  if (element && getNodeName(element) !== 'body') {
    previouslyFocusedElements.push(new WeakRef(element));
    if (previouslyFocusedElements.length > LIST_LIMIT) {
      previouslyFocusedElements = previouslyFocusedElements.slice(-LIST_LIMIT);
    }
  }
}

function getPreviouslyFocusedElement(isGone?: (element: Element) => boolean): Element | undefined {
  clearDisconnectedPreviouslyFocusedElements();
  for (let index = previouslyFocusedElements.length - 1; index >= 0; index--) {
    const element = previouslyFocusedElements[index]?.deref();
    if (element && !isGone?.(element)) {
      return element;
    }
  }
  return undefined;
}

/**
 * Drops the module's page-global state: every outside-marking lock's bookkeeping, the previously-focused stack and the
 * queued focus. For tests only, like `resetFrameScheduler`: the state is shared by every handle on the page, so a lock
 * or a pending focus one test left behind would otherwise reach the next.
 */
export function resetFocusManagerState(): void {
  resetOutsideMarking();
  liveMarkings = [];
  previouslyFocusedElements = [];
  cancelFrame(queuedFocusFrame);
  queuedFocusFrame = 0;
}

// ---------------------------------------------------------------------------------------------------------------
// The focus manager's handle (FloatingFocusManager.tsx)
// ---------------------------------------------------------------------------------------------------------------

const FOCUSABLE_ATTRIBUTE = 'data-base-ui-focusable';
const FOCUS_GUARD_ATTRIBUTE = 'data-base-ui-focus-guard';
const PORTAL_ATTRIBUTE = 'data-base-ui-portal';
const TYPEABLE_SELECTOR =
  "input:not([type='hidden']):not([disabled]),[contenteditable]:not([contenteditable='false']),textarea:not([disabled])";

// ADR 04 Amendments 2026-12-05: a list floating handle that never attaches (an attach lost or failed) must not keep the
// initial focus out of the popup for ever, as the `composite` module bounds the keys it holds for an unattached list: past
// this bound, counted from the held frame, the initial focus runs as it would have without the wait.
/** The longest the initial focus waits for the popup's list floating handle, in milliseconds. */
const LIST_WAIT_LIMIT_MS = 5_000;

/** The interaction type literals (Base UI's `InteractionType`); `''` when none is known. */
export type InteractionTypeLiteral = 'mouse' | 'touch' | 'pen' | 'keyboard' | '';

/** Where focus goes when the focused element inside the popup is lost; Base UI's `false`, `true` and `'popup'`. */
export type FocusRestoration = 'none' | 'tabbable' | 'popup';

// The record is the popup core's `OpenChangeRelay` (ADR 04 Amendments 2026-10-27), with the two coalesced-close
// members of track 3's design point 11.
/** The last committed open change, as C# relays it in `update`. */
export interface OpenChangeRelay {
  /** Moves on every committed open change; the module acts once per value. */
  revision: number;
  /** The change's reason literal, such as `focus-out` or `trigger-hover`. */
  reason: string;
  /** The `kind` of the change's event snapshot, or `null` when no browser event caused it. */
  eventKind?: string | null;
  /** The `type` of the change's event, such as `mouseleave`. */
  eventType?: string | null;
  /** The event's pointer type. */
  pointerType?: string | null;
  /** The id of the trigger the change names. */
  triggerId?: string | null;
  /** The revision of a close the same batch committed before this open, or `null` when there was none. */
  coalescedCloseRevision?: number | null;
  /** The reason of that close. */
  coalescedCloseReason?: string | null;
}

/** The options of a focus manager handle; mirrors `FocusManagerOptions` in C#. */
export interface FocusManagerOptions extends TwinOptions {
  /** Traps focus and hides the outside with `aria-hidden`; `true` by default. */
  modal?: boolean | undefined;
  /** Turns every behavior off: no initial focus, trap, marking or return focus. */
  disabled?: boolean | undefined;
  /** The open's resolved initial focus: `false` does nothing; `true` takes the target, else the default. */
  initialFocus?: boolean | undefined;
  /** The initial focus target, by the index of its reference in the references passed with the options. */
  initialFocusElement?: number | null | undefined;
  /** The initial focus target, by element id. */
  initialFocusId?: string | null | undefined;
  /** The close's resolved return focus: `false` does nothing; `true` takes the target, else the default. */
  returnFocus?: boolean | undefined;
  /** The return focus target, by reference index. */
  returnFocusElement?: number | null | undefined;
  /** The return focus target, by element id. */
  returnFocusId?: string | null | undefined;
  /** Whether return focus moves focus even when it already left the popup; by default, whether a target is set. */
  explicitReturnFocus?: boolean | null | undefined;
  /** The close's interaction type, as C# classified it; `keyboard` asks for `focusVisible`. */
  closeInteractionType?: string | null | undefined;
  /** Where focus goes when the focused element inside is removed or hidden; `none` by default. */
  restoreFocus?: FocusRestoration | undefined;
  /** Closes a non-modal popup when focus leaves it and restores focus inside; `true` by default. */
  closeOnFocusOut?: boolean | undefined;
  /** The open's interaction type literal; `null` for a programmatic open, which prefers the previous focus on return. */
  openInteractionType?: string | null | undefined;
  /** The selector the popup element matches while C# renders it open; `[data-open]` by default. */
  openSelector?: string | null | undefined;
  /** Whether the popup element is the floating element (Dialog); otherwise its parent is (the Positioner). */
  treatPopupAsFloatingElement?: boolean | undefined;
  /** The id of the anchor element, the active trigger. */
  domReferenceId?: string | null | undefined;
  /**
   * Whether the anchor carries the trigger focus guards: the guard before it is an inside element, the anchor is the
   * element before the popup in focus order and the guard after it the element after (Popover).
   */
  triggerFocusGuards?: boolean | undefined;
  /** The element focused when Tab leaves the popup backward, by reference index (Menu's). */
  previousFocusableElement?: number | null | undefined;
  /** The element focused when Tab leaves the popup forward, by reference index (Menu's). */
  nextFocusableElement?: number | null | undefined;
  /** Elements outside the popup that count as inside it, by reference index (Base UI's `getInsideElements`). */
  insideElements?: number[] | null | undefined;
  /** Elements outside the popup that count as inside it, by element id. */
  insideElementIds?: string[] | null | undefined;
  /** The last committed open change; the module acts when its revision moves. Unused while a session is joined. */
  relay?: OpenChangeRelay | null | undefined;
  // The session is the `interactions` module's export (M4 track 3).
  /**
   * The popup's interactions session token: the manager then reads the session's `openchange`, `dataRef`, anchor,
   * registered triggers and tree.
   */
  sessionToken?: string | null | undefined;
  /** How many of the module's requests C# has answered, canceled or not; the module asks again when it moves. */
  answered?: number | undefined;
  /**
   * Whether the request C# answered last closed the popup (ADR 04 Amendments 2026-12-03): a held initial focus is dropped
   * at the answer, whether or not the closing batch has reached the page.
   */
  answeredClose?: boolean | undefined;
  /**
   * Whether the popup's list attaches a floating handle in the session (Menu, Select): the initial focus waits for one to
   * be attached, so the popup's keys meet the list once it holds the focus (ADR 04 Amendments 2026-12-05).
   */
  initialFocusAwaitsList?: boolean | undefined;
  /**
   * Whether the popup was shown and closed again before this handle attached (issue 552, ADR 04 Amendments 2026-12-20): a
   * handle that never saw it open returns the focus once, as the close would have.
   */
  closedBeforeAttach?: boolean | undefined;
}

/** The focus-out close request; mirrors `FocusOutCloseRequest` in C#. */
export interface FocusOutCloseRequest {
  /** The `focusout` event's snapshot. */
  event: EventInfo;
  /** The interaction type the module last recorded. */
  interactionType: InteractionTypeLiteral;
}

/** The recorded interaction type; mirrors `InteractionTypeChange` in C#. */
export interface InteractionTypeChange {
  /** The literal, `''` after an open reset it. */
  type: InteractionTypeLiteral;
}

/**
 * The payload of the internal `openchange` listener (Base UI's `FloatingUIOpenChangeDetails`): the session's, or one
 * built from the relay when no session is joined.
 */
type OpenChangeDetails = Pick<SessionOpenChangeDetails, 'reason' | 'nested' | 'triggerElement'> & {
  nativeEvent: Event | { type: string; pointerType: string | null } | undefined;
};

/** The report a focus-out close sends. */
export const FOCUS_OUT_CLOSE_REPORT = 'OnFocusOutClose';
/** The report the recorded interaction type sends, once per change. */
export const INTERACTION_TYPE_REPORT = 'OnInteractionTypeChange';

// A symbol on the element, not a module registry: a repeated attach of the same element returns the live handle.
const attachedHandle = Symbol('iodine.focus-manager.handle');
// Issue 189: options sent by element before the element's attach ran, applied by that attach.
const lateOptions = new WeakMap<Element, { optionsJson: string; references?: TwinReferences; captures?: TwinCaptures }>();

interface AttachedElement extends HTMLElement {
  [attachedHandle]?: TwinHandle;
}

// The `portal` module publishes its state on its node under this key and the focus manager fills its slot (design
// point 3 of the focus-manager track, settled by the orchestrator 2026-10-27): the two modules import nothing from each
// other, so the shapes are declared on both sides.
const PORTAL_STATE = Symbol.for('iodine.portal');

/** What the manager publishes to the portal it is rendered inside (Base UI's `FocusManagerState`). */
interface PortalFocusPublication {
  modal: boolean;
  closeOnFocusOut: boolean;
  open: boolean;
  domReference: Element | null;
  insideGuards: { before: HTMLElement | null; after: HTMLElement | null };
  close(event: Event): void;
}

/** The part of the portal's published state the manager reads and writes. */
interface PortalState {
  outsideGuards(): { before: HTMLElement | null; after: HTMLElement | null };
  focusManager: PortalFocusPublication | null;
}

interface PortalNode extends HTMLElement {
  [PORTAL_STATE]?: PortalState;
}

/** One effect of the manager: set up while its key is non-null, torn down and set up again when the key changes. */
interface Effect {
  key: string | null;
  deps: unknown[];
  cleanup: (() => void) | void;
}

function sameDeps(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function getFloatingFocusElement(floatingElement: HTMLElement | null): HTMLElement | null {
  if (!floatingElement) {
    return null;
  }
  return floatingElement.hasAttribute(FOCUSABLE_ATTRIBUTE)
    ? floatingElement
    : (floatingElement.querySelector<HTMLElement>(`[${FOCUSABLE_ATTRIBUTE}]`) ?? floatingElement);
}

function getFirstTabbableElement(container: Element | null): Element | null {
  if (!container) {
    return null;
  }

  if (isTabbable(container)) {
    return container;
  }

  return tabbable(container)[0] || container;
}

// FLT-ALG-27
function handleTabIndex(floatingFocusElement: HTMLElement): void {
  if (floatingFocusElement.hasAttribute('tabindex') && !floatingFocusElement.hasAttribute('data-tabindex')) {
    return;
  }

  if (!floatingFocusElement.getAttribute('role')?.includes('dialog')) {
    return;
  }

  const focusableElements = focusable(floatingFocusElement);
  const tabbableContent = focusableElements.filter((element) => {
    const dataTabIndex = element.getAttribute('data-tabindex') || '';
    return isTabbable(element) || (element.hasAttribute('data-tabindex') && !dataTabIndex.startsWith('-'));
  });
  const tabIndex = floatingFocusElement.getAttribute('tabindex');

  if (tabbableContent.length === 0) {
    if (tabIndex !== '0') {
      floatingFocusElement.setAttribute('tabindex', '0');
      // Marks the module's own write, so the consumer-managed early return above does not freeze management.
      floatingFocusElement.setAttribute('data-tabindex', '0');
    }
  } else if (
    tabIndex !== '-1' ||
    (floatingFocusElement.hasAttribute('data-tabindex') && floatingFocusElement.getAttribute('data-tabindex') !== '-1')
  ) {
    floatingFocusElement.setAttribute('tabindex', '-1');
    floatingFocusElement.setAttribute('data-tabindex', '-1');
  }
}

function isTypeableElement(element: unknown): boolean {
  return isHTMLElement(element) && element.matches(TYPEABLE_SELECTOR);
}

// utils/element.ts (isTypeableCombobox): a typeable element with the `combobox` role.
function isTypeableCombobox(element: Element | null): boolean {
  return element !== null && isTypeableElement(element) && element.getAttribute('role') === 'combobox';
}

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

function isInsideGuard(element: Element | null): element is HTMLElement {
  return (
    isHTMLElement(element) && element.hasAttribute(FOCUS_GUARD_ATTRIBUTE) && element.getAttribute('data-type') === 'inside'
  );
}

/** Whether an element is the sibling right before or after another. */
function isBeside(element: Element, other: Element | null): boolean {
  return other !== null && (other.previousElementSibling === element || other.nextElementSibling === element);
}

// The guards of a trigger whose handle listens to them.
const heardTriggerGuards = new WeakSet<Element>();

/**
 * Marks a trigger's focus guard as one its handle listens to, so that nobody waits for that handle to run it.
 * @param guard The guard.
 */
export function hearTriggerGuard(guard: Element): void {
  heardTriggerGuards.add(guard);
}

/**
 * Whether an element is the trigger's own guard whose handle has not loaded yet. The portal's guard, which stands beside the
 * trigger where that has none (a Select's), and a guard that has run are left to the initial focus.
 * @param element The element.
 * @param trigger The trigger.
 * @returns `true` for a guard nobody listens to.
 */
export function awaitsTriggerHandle(element: Element | null, trigger: Element | null): boolean {
  return isFocusGuard(element) && isBeside(element, trigger) && element.getAttribute('data-type') !== 'outside' && !heardTriggerGuards.has(element);
}

function isFocusGuard(element: Element | null | undefined): element is HTMLElement {
  return isHTMLElement(element) && element.hasAttribute(FOCUS_GUARD_ATTRIBUTE);
}

/** The nearest focus guard among an element's siblings in one direction, when it is an inside guard. */
function nearestInsideGuard(element: Element, direction: 'previousElementSibling' | 'nextElementSibling'): HTMLElement | null {
  let sibling = element[direction];
  while (sibling !== null && !isFocusGuard(sibling)) {
    sibling = sibling[direction];
  }
  return isInsideGuard(sibling) ? sibling : null;
}

// Issue 247 (design point 10c-4 (b) of M6 track 10, chosen by the user 2026-11-24; FLT-FOC-11's focus-out close, AUT-KEY-04,
// CMB-STA-21), generalized by the review of 2026-12-03 (ADR 04 Amendments 2026-12-03): a focus-out of a popup's anchor that
// no live handle observes is noted in the `interactions` module, by each trigger handle and by the combobox input, and the
// next handle's first open sync takes the note. Re-exported for the combobox input, which imports them from here.
export { dropAwaitedFocusOut, dropReferenceFocusOut, noteReferenceFocusOut, returnReferenceFocus } from './interactions';

// Feature-detects `focus({ preventScroll })` by focusing a detached element with a getter (FLT-FOC-08).
function supportsPreventScroll(doc: Document): boolean {
  let supported = false;
  doc.createElement('div').focus({
    get preventScroll() {
      supported = true;
      return false;
    },
  });
  return supported;
}

/**
 * Attaches the focus manager to a popup element. From here on the module reads the open state from the applied
 * batch (the element matching `openSelector`), marks the outside while open, traps Tab when modal, moves initial focus
 * on open and returns it when the manager stops, closes a non-modal popup when focus leaves it (a request), restores
 * focus inside, manages the floating focus element's `tabindex`, routes the inside focus guards C# renders beside the
 * element and reports the interaction type it records.
 * @param elementOrId The popup element, or its id when the part has no element reference.
 * @param optionsJson The `FocusManagerOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The elements the options name by index, revived by Blazor.
 * @param captures The capture ids C# sends beside the element and the references, which find them inside a shadow root.
 * @returns The handle with `update(optionsJson, references)` and `dispose()`; the live handle when the element is
 * already attached.
 */
// Issue 552 (ADR 04 Amendments 2026-12-20): the element an inside guard of a popup took the focus from while no handle of
// the popup listened on it. The `popup` module's trigger guard moves a Tab from the trigger onto the popup's first guard;
// a handle that attaches later runs that guard's focus as coming from there, not from inside the popup.
const unheardGuardFocus = new WeakMap<Element, Element | null>();

/**
 * Notes the element a popup's inside guard is about to take the focus from, when no handle of the popup listens yet.
 * @param popup The popup element.
 * @param guard The inside guard.
 * @param from The element the focus leaves.
 */
export function noteGuardFocus(popup: Element, guard: Element, from: Element | null): void {
  if ((popup as AttachedElement)[attachedHandle]) {
    unheardGuardFocus.delete(guard);
  } else {
    unheardGuardFocus.set(guard, from);
  }
}

/**
 * Moves the focus from a focus guard to an element. When that element is another guard, the module that listens on it may
 * not have loaded yet, so the guard the focus came from is kept for it while the focus stands there (issue 552, ADR 04
 * Amendments 2026-12-23).
 * @param element The element to focus, or none.
 * @param from The guard the focus leaves.
 */
export function focusFromGuard(element: FocusableElement | null | undefined, from: Element | null): void {
  if (isFocusGuard(element)) {
    unheardGuardFocus.set(element, from);
    element.addEventListener('focusout', () => unheardGuardFocus.delete(element), { once: true });
  }
  element?.focus();
}

/**
 * The guard {@link focusFromGuard} took the focus from, for a guard that still has it.
 * @param guard The guard that has the focus.
 * @returns The guard the focus came from; nothing when the focus came another way.
 */
export function guardFocusOrigin(guard: Element): Element | null {
  return unheardGuardFocus.get(guard) ?? null;
}

// Issue 552 (ADR 04 Amendments 2026-12-20): Base UI arms its return focus in the commit that shows the popup
// (FloatingFocusManager.tsx:771-952), so a popup closed before this module's handle attached returns the focus all the
// same. The element focused before the open is known here only where a press in the popup took the focus from it: the default
// target is the anchor, else that element or the one focused last (those first when the open was programmatic, as
// `preferPreviousFocus` gives). The focus moves where the effect's cleanup would move it: to an explicit target always; to
// the default one from the page itself, from that target or from inside the closed popup. C# sends no request for a close on
// the anchor's hover or through a focus guard, after which Base UI returns no focus.
function returnFocusBeforeAttach(
  doc: Document,
  options: FocusManagerOptions,
  resolveTarget: (index: number | null | undefined, id: string | null | undefined) => HTMLElement | null,
  reference: HTMLElement | null,
  popup: Element | null,
): void {
  if (options.returnFocus === false) {
    return;
  }
  const explicitTarget = options.returnFocusElement != null || !!options.returnFocusId;
  const anchor = reference?.isConnected ? reference : null;
  const isGone = (element: Element): boolean => element.closest('[hidden]') !== null || contains(popup, element);
  const session = options.sessionToken ? getSession(options.sessionToken) : null;
  addPreviouslyFocusedElement((session ? takeFocusBeforePress(session) : null) ?? focusBeforePressIn(popup));
  const previous = getPreviouslyFocusedElement(isGone) ?? null;
  const defaultElement = options.openInteractionType === null ? previous || anchor : anchor || previous;
  const returnElement = explicitTarget ? resolveTarget(options.returnFocusElement, options.returnFocusId) || defaultElement : defaultElement;
  const active = activeElement(doc);
  // The popup's guards are beside it, in its portal.
  const insidePopup = contains(popup?.closest(`[${PORTAL_ATTRIBUTE}]`) ?? popup, active);
  queueMicrotask(() => {
    const tabbable = getFirstTabbableElement(returnElement);
    const hasExplicitReturnFocus = options.explicitReturnFocus ?? explicitTarget;
    if (
      isHTMLElement(tabbable) &&
      (!hasExplicitReturnFocus && tabbable !== active && active !== null && active !== doc.body ? insidePopup : true)
    ) {
      const focusOptions: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
      if (options.closeInteractionType === 'keyboard') {
        focusOptions.focusVisible = true;
      }
      tabbable.focus(focusOptions);
    }
  });
}

/**
 * Issue 552 (ADR 04 Amendments 2026-12-20): returns the focus for a popup that was shown and goes before C# has a handle for it. Its element is
 * gone already, or on Server still there with the focus in it: the request is ahead of the render that takes it away (2026-12-30).
 * @param optionsJson The `FocusManagerOptions` JSON of the close.
 * @param references The elements the options name by index, revived by Blazor.
 * @param captures The capture ids, the popup's first, as `attach` receives them.
 */
export function returnFocus(optionsJson: string, references?: TwinReferences, captures?: TwinCaptures): void {
  const captured = captures?.[0];
  const popup = captured ? ((document.querySelector(`[_bl_${captured}]`) ?? findCaptured(captured) ?? findPressedPopup(captured)) as AttachedElement | null) : null;
  if (popup?.[attachedHandle]) {
    // The attach came first, and its answer is on its way to C#: the handle's end returns the focus.
    popup[attachedHandle].dispose();
    return;
  }
  const options = parseOptions<FocusManagerOptions>(optionsJson);
  const doc = document;
  const resolveId = (id: string | null | undefined): HTMLElement | null => {
    const element = id ? doc.getElementById(id) : null;
    return isHTMLElement(element) ? element : null;
  };
  const resolveTarget = (index: number | null | undefined, id: string | null | undefined): HTMLElement | null => {
    const element = resolveTwinReference<Element>(references, index, captures);
    return isHTMLElement(element) ? element : resolveId(id);
  };
  const anchor = options.sessionToken ? (getSession(options.sessionToken)?.domReferenceElement ?? null) : null;
  returnFocusBeforeAttach(doc, options, resolveTarget, isHTMLElement(anchor) ? anchor : resolveId(options.domReferenceId), popup);
}

function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  const popup = resolveElement(elementOrId, captures?.[0]) as AttachedElement;
  const existing = popup[attachedHandle];
  if (existing) {
    return existing;
  }

  const twin = createTwinChannel(twinReference);
  let options = parseOptions<FocusManagerOptions>(optionsJson);
  let optionReferences: TwinReferences = references;
  let optionCaptures: TwinCaptures = captures;
  let disposed = false;
  const doc = ownerDocument(popup);

  const openSelectorOf = (current: FocusManagerOptions) => current.openSelector || PART_OPEN_SELECTOR;
  let open = popup.matches(openSelectorOf(options));

  // The per-handle refs of FloatingFocusManager.tsx:308-313.
  let preventReturnFocus = false;
  let isPointerDown = false;
  let pointerDownOutside = false;
  let lastFocusedTabbable: Element | null = null;
  let lastInteractionType: InteractionTypeLiteral = '';
  let pointerDownTimeout: ReturnType<typeof setTimeout> | undefined;
  let blurTimeout: ReturnType<typeof setTimeout> | undefined;
  let restoreFocusFrame = 0;
  // Stops a focus-out close request that waits for the browser's focus move to land.
  let cancelPendingFocusOutClose: (() => void) | null = null;
  // The popup's interactions session, joined by `sessionToken` (M4 track 3): Base UI's root store context. Without one,
  // the manager keeps its own `dataRef` and reads the relay.
  let session: InteractionSession | null = null;
  let sessionToken: string | null = null;
  const ownData: { current: SessionData } = { current: {} };
  const dataRef = (): { current: SessionData } => session?.dataRef ?? ownData;
  // Base UI's return-focus effect re-arms when `domReference` changes: a root opened without a trigger claims one that
  // mounts while it is open (useImplicitActiveTrigger). The session's reference moves with C#'s session options, not this
  // manager's, so the manager follows it.
  let stopFollowingReference: (() => void) | null = null;
  let followedReference: Element | null = null;
  // A held initial focus waits for the session's answer to a close it claimed (ADR 04 Amendments 2026-12-03), and for the
  // popup's list floating handle (Amendments 2026-12-05).
  let stopSessionChange: (() => void) | null = null;
  let onSessionChanged = (): void => {};
  const joinSession = (): void => {
    const token = disposed ? null : (options.sessionToken ?? null);
    if (token === sessionToken) {
      return;
    }
    if (session) {
      stopFollowingReference?.();
      stopFollowingReference = null;
      stopSessionChange?.();
      stopSessionChange = null;
      releaseSession(session);
    }
    session = token ? acquireSession(token) : null;
    sessionToken = token;
    const joined = session;
    if (joined) {
      followedReference = joined.domReferenceElement;
      stopFollowingReference = joined.subscribePositionReference(() => {
        if (!disposed && joined.domReferenceElement !== followedReference) {
          followedReference = joined.domReferenceElement;
          sync();
        }
      });
      const stopCloseSettled = subscribeCloseSettled(joined, () => onSessionChanged());
      const stopListFloating = subscribeListFloating(joined, () => onSessionChanged());
      stopSessionChange = () => {
        stopCloseSettled();
        stopListFloating();
      };
    }
  };
  joinSession();
  // A focus-out close is a request: the module disarms after sending one until the next open (ADR 04 Amendments
  // 2026-10-27, "a module disarms itself after requesting a close until the next open arrives").
  let closeRequested = false;
  // ADR 04 Amendments 2026-10-29 (gap 14 of M4 track 5): the session's close in flight this module claimed, released when
  // C# answers the request; the session clears it when the commit's relay arrives.
  let releaseSessionClose: ((committed?: boolean) => void) | null = null;
  let relayRevision = options.relay?.revision ?? null;
  let answered = options.answered ?? 0;
  let onOpenChangeLocal: ((details: OpenChangeDetails) => void) | null = null;
  let pendingReturnFocus: { cancelled: boolean } | null = null;
  // Whether the batch removed the popup element: the manager stops as it does on dispose (design point 1, chosen by
  // the user 2026-10-27: return focus also runs when the element leaves the document).
  let removed = false;
  // The list module's open-focus mark the handle last saw while closed: an earlier open's (issue 433).
  let closedOpenFocus: unknown;
  // Stops the one re-pick of the default initial focus (the attach-order rule); a recorded interaction calls it.
  let stopRepick: (() => void) | null = null;
  // FLT-FOC-06's port note of 2026-12-03 (ADR 04 Amendments 2026-12-03): the initial focus whose frame came while this
  // handle's focus-out close awaited C#. Base UI's close commits before that frame and its `shouldFocus` skips a closed
  // popup; here the frame holds the focus until C# answers, after the close's batch: run if the popup is still open (a
  // canceled close), dropped otherwise.
  let heldInitialFocus: (() => void) | null = null;
  // The page's time of the held frame: a close the session dropped before it is sent first, and the focus waits for it.
  let heldAt = 0;
  // ADR 04 Amendments 2026-12-05: the bound on the initial focus's wait for the popup's list floating handle, and whether it
  // ran out in this open.
  let listWait: ReturnType<typeof setTimeout> | null = null;
  let listWaitExpired = false;
  // The inside guards whose VoiceOver role has been written.
  const swappedGuards = new WeakSet<Element>();
  let guardListeners: { element: HTMLElement; listener: (event: FocusEvent) => void }[] = [];

  const resolveId = (id: string | null | undefined): HTMLElement | null => {
    if (!id) {
      return null;
    }
    const scope = popup.getRootNode();
    const found =
      'getElementById' in scope && typeof (scope as Document | ShadowRoot).getElementById === 'function'
        ? (scope as Document | ShadowRoot).getElementById(id)
        : null;
    const element = found ?? doc.getElementById(id);
    return isHTMLElement(element) ? element : null;
  };

  const resolveReference = (index: number | null | undefined): HTMLElement | null => {
    const element = resolveTwinReference<Element>(optionReferences, index, optionCaptures);
    return isHTMLElement(element) ? element : null;
  };

  const resolveTarget = (index: number | null | undefined, id: string | null | undefined): HTMLElement | null =>
    resolveReference(index) ?? resolveId(id);

  const hasTarget = (index: number | null | undefined, id: string | null | undefined): boolean => index != null || !!id;

  const floatingElement = (): HTMLElement | null =>
    options.treatPopupAsFloatingElement ? popup : isHTMLElement(popup.parentElement) ? popup.parentElement : popup;
  // Base UI stops the manager in the commit that hides the popup: `disabled={!mounted}` there, `hidden: !mounted` on the
  // popup or its positioner. `options.disabled` says the same a round trip later on Server, where other popups that end
  // meanwhile find the focus on the body and return it too. It counts only once the popup was seen open here, as C#'s
  // options for a close then arrive before its batch. A popup that closed before the attach arrived is released by C#,
  // whose next update may still name the return target.
  let hidden = false;
  let seenOpen = open;
  // The session's anchor (its active trigger), else the id C# sends.
  const domReferenceElement = (): HTMLElement | null => {
    const anchor = session?.domReferenceElement ?? null;
    return isHTMLElement(anchor) ? anchor : resolveId(options.domReferenceId);
  };
  // The inside guards wrap the manager's children, which may hold siblings of the popup: Combobox's end dismiss element
  // sits between the popup and the after guard (ComboboxPopup.tsx:139-142). Each guard is the nearest focus guard among
  // the popup's siblings on its side, and only an inside one (CMB-FOC-03, FOC-09).
  const beforeGuard = (): HTMLElement | null => nearestInsideGuard(popup, 'previousElementSibling');
  const afterGuard = (): HTMLElement | null => nearestInsideGuard(popup, 'nextElementSibling');
  // Popover's trigger focus guards (PSH-FOC-09, FLT-KEY-06), found by position around the anchor.
  const triggerBeforeGuard = (reference: Element | null): HTMLElement | null =>
    options.triggerFocusGuards && isFocusGuard(reference?.previousElementSibling) ? reference.previousElementSibling : null;
  // Popover passes the trigger and its after-guard (by position, `triggerFocusGuards`); Menu passes elements (by index).
  const previousFocusableElement = (reference: HTMLElement | null): HTMLElement | null =>
    resolveReference(options.previousFocusableElement) ?? (options.triggerFocusGuards ? reference : null);
  const nextFocusableElement = (reference: Element | null): HTMLElement | null =>
    resolveReference(options.nextFocusableElement) ??
    (options.triggerFocusGuards && isFocusGuard(reference?.nextElementSibling) ? reference.nextElementSibling : null);
  const insideElements = (reference: Element | null): Element[] => [
    ...(options.insideElements ?? []).map(resolveReference),
    ...(options.insideElementIds ?? []).map(resolveId),
    triggerBeforeGuard(reference),
  ].filter((x): x is HTMLElement => x != null);
  // The enclosing portal's node (Base UI's `PortalContext`), and the state the `portal` module published on it.
  const portalNode = (floating: Element | null): HTMLElement | null =>
    floating?.parentElement?.closest<HTMLElement>(`[${PORTAL_ATTRIBUTE}]`) ?? null;
  const portalState = (portal: HTMLElement | null): PortalState | null => (portal as PortalNode | null)?.[PORTAL_STATE] ?? null;
  const outsideGuards = (portal: HTMLElement | null): (HTMLElement | null)[] => {
    const guards = portalState(portal)?.outsideGuards();
    return [guards?.before ?? null, guards?.after ?? null];
  };

  // FLT-ALG-22's tree clause: a descendant node's floating element or anchor, or an ancestor node's floating element,
  // floating focus element or anchor.
  const isInTree = (target: Element | null): boolean => {
    if (!session || !target) {
      return false;
    }
    const nodes = session.tree.nodesRef.current;
    return (
      getNodeChildren(nodes, session.token).some(
        (node) => contains(node.context?.elements?.floating, target) || contains(node.context?.elements?.domReference, target),
      ) ||
      getNodeAncestors(nodes, session.token).some(
        (node) =>
          [node.context?.elements?.floating, getFloatingFocusElement(node.context?.elements?.floating ?? null)].includes(
            target as HTMLElement,
          ) || node.context?.elements?.domReference === target,
      )
    );
  };

  const getTabbableContent = (container: Element | null): FocusableElement[] => (container ? tabbable(container) : []);

  // FLT-ALG-22 (FloatingFocusManager.tsx:478-500): whether focus moved to a node unrelated to the popup: not the anchor,
  // the floating element or its portal, an inside element, a registered trigger, one of the popup's focus guards, or a
  // node of the floating tree. The focus-out close's and the replayed anchor focus-out's judgment.
  const isUnrelatedTarget = (relatedTarget: Element | null, reference: HTMLElement | null, floating: HTMLElement | null, portal: HTMLElement | null): boolean => {
    const inside = insideElements(reference);
    const isRelatedFocusGuard =
      isFocusGuard(relatedTarget) &&
      [beforeGuard(), afterGuard(), ...outsideGuards(portal), previousFocusableElement(reference), nextFocusableElement(reference)].includes(
        relatedTarget as HTMLElement,
      );
    return !(
      contains(reference, relatedTarget) ||
      contains(floating, relatedTarget) ||
      contains(relatedTarget, floating) ||
      contains(portal, relatedTarget) ||
      inside.some((element) => element === relatedTarget || contains(element, relatedTarget)) ||
      (session?.triggerElements.hasMatchingElement((trigger) => contains(trigger, relatedTarget)) ?? false) ||
      isRelatedFocusGuard ||
      isInTree(relatedTarget)
    );
  };

  const recordInteractionType = (type: InteractionTypeLiteral): void => {
    if (type === lastInteractionType) {
      return;
    }
    lastInteractionType = type;
    twin.report(INTERACTION_TYPE_REPORT, { type } satisfies InteractionTypeChange);
  };

  // `fromPopup`: the focus left the popup, not its anchor, which hears its own blur.
  const requestClose = (snapshot: EventInfo, fromPopup: boolean): void => {
    if (closeRequested || disposed) {
      return;
    }
    // One close request in flight per session: another module's close (the dismiss handle's outside press) is in flight.
    const release = session === null ? () => {} : claimSessionClose(session, 'focus-out', () => {
      closeRequested = false;
      releaseSessionClose = null;
    });
    if (release === null) {
      // The final review of 2026-12-03: sent once the close in flight settles canceled, as Base UI runs it after that one.
      // A close known to be lost settles seconds later: a focus that came back meanwhile keeps the popup open.
      const leftForGood = (): boolean =>
        !isSessionCloseLost(session!) || isUnrelatedTarget(activeElement(ownerDocument(popup)), domReferenceElement(), floatingElement(), portalNode(floatingElement()));
      noteDroppedClose(session!, () => leftForGood() && requestClose(snapshot, fromPopup), fromPopup);
      return;
    }
    releaseSessionClose = release;
    closeRequested = true;
    const delivery = twin.report(FOCUS_OUT_CLOSE_REPORT, { event: snapshot, interactionType: lastInteractionType } satisfies FocusOutCloseRequest);
    if (session !== null) {
      awaitSessionAnswer(session, twin, delivery);
    }
  };

  // An Enter the list still holds came before the focus left: its item runs first, and the close comes behind it.
  const waitsForKeptKeys = (to: Element | null, close: () => void): boolean =>
    (session?.dataRef.current[LIST_KEPT_KEYS_KEY] as CloseBehindKeptKeys | undefined)?.(to, close) === true;

  // A Tab out of the popup through the portal's guard: the guard has moved the focus on already.
  const closeFromGuard = (snapshot: EventInfo): void => {
    if (waitsForKeptKeys(activeElement(ownerDocument(popup)), () => closeFromGuard(snapshot))) {
      return;
    }
    requestClose(snapshot, true);
    if (session !== null && !twin.synchronous) {
      holdTabBackBehindLeave(session, activeElement(ownerDocument(popup)), true);
    }
  };

  // The browser fires `focusout` with the body as the active element and focuses the related target after the microtask
  // checkpoint. WebAssembly answers a request inside the call, so a focus-out close requested in that window would commit
  // and release return focus before focus lands, where Base UI's commit waits for React's render and Server's for the
  // round trip (M4 track 5's Gap 12, settled by the orchestrator 2026-10-28): the request waits for the next `focusin`,
  // or the next task when focus lands nowhere.
  const requestFocusOutClose = (snapshot: EventInfo, to: Element | null, fromPopup: boolean): void => {
    if (waitsForKeptKeys(to, () => requestFocusOutClose(snapshot, to, fromPopup))) {
      return;
    }
    cancelPendingFocusOutClose?.();
    const current = ownerDocument(popup);
    if (activeElement(current) !== current.body) {
      requestClose(snapshot, fromPopup);
      return;
    }
    const send = (): void => {
      cancelPendingFocusOutClose?.();
      requestClose(snapshot, fromPopup);
    };
    const timeout = setTimeout(send, 0);
    current.addEventListener('focusin', send, true);
    cancelPendingFocusOutClose = () => {
      clearTimeout(timeout);
      current.removeEventListener('focusin', send, true);
      cancelPendingFocusOutClose = null;
    };
  };

  // ---- the effects, in FloatingFocusManager.tsx's order ----

  // The Tab trap (FLT-KEY-04), :342-363.
  const trapEffect = (floatingFocusElement: HTMLElement | null, untrapped: boolean) => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') {
        return;
      }
      // The focus guards have nothing to focus, so the event is stopped; an untrapped combobox never stops it (:355).
      if (
        contains(floatingFocusElement, activeElement(ownerDocument(floatingFocusElement))) &&
        getTabbableContent(floatingFocusElement).length === 0 &&
        !untrapped
      ) {
        stopEvent(event);
      }
    };
    const target = ownerDocument(floatingFocusElement);
    target.addEventListener('keydown', onKeyDown);
    return () => target.removeEventListener('keydown', onKeyDown);
  };

  // The interaction recording (FLT-FOC-10's JavaScript half, FLT-FOC-13), :365-421.
  const recordingEffect = (floating: HTMLElement | null, reference: HTMLElement | null, portal: HTMLElement | null) => {
    const clearPointerDownOutside = () => {
      pointerDownOutside = false;
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = getTarget(event) as Element | null;
      const pointerTargetInside =
        contains(floating, target) ||
        contains(reference, target) ||
        contains(portal, target) ||
        insideElements(reference).some((element) => element === target || contains(element, target));
      pointerDownOutside = !pointerTargetInside;
      stopRepick?.();
      recordInteractionType(((event.pointerType as InteractionTypeLiteral) || 'keyboard') as InteractionTypeLiteral);

      if (closest(target, `[${CLICK_TRIGGER_ATTRIBUTE}]`)) {
        isPointerDown = true;
        // Reset on the next tick so one click on a click trigger does not suppress focus-out closing for good.
        clearTimeout(pointerDownTimeout);
        pointerDownTimeout = setTimeout(() => {
          isPointerDown = false;
        }, 0);
      }
    };
    const onKeyDown = () => {
      stopRepick?.();
      recordInteractionType('keyboard');
    };
    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('pointerup', clearPointerDownOutside, true);
    doc.addEventListener('pointercancel', clearPointerDownOutside, true);
    doc.addEventListener('keydown', onKeyDown, true);
    return () => {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('pointerup', clearPointerDownOutside, true);
      doc.removeEventListener('pointercancel', clearPointerDownOutside, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      // A stale `true` must not leak into the next open of a kept-mounted popup (FLT-EDGE-08).
      clearPointerDownOutside();
    };
  };

  // The focus-out close and the restoration (FLT-FOC-11, FOC-12, FOC-13, ALG-22), :423-617.
  const focusOutEffect = (
    floating: HTMLElement | null,
    floatingFocusElement: HTMLElement | null,
    reference: HTMLElement | null,
    portal: HTMLElement | null,
    modal: boolean,
    restoreFocus: FocusRestoration,
    untrapped: boolean,
  ) => {
    // In Safari, buttons lose focus when pressing them.
    const handlePointerDown = () => {
      isPointerDown = true;
      clearTimeout(pointerDownTimeout);
      pointerDownTimeout = setTimeout(() => {
        isPointerDown = false;
      }, 0);
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = getTarget(event) as Element | null;
      if (isTabbable(target)) {
        lastFocusedTabbable = target;
      }
    };

    const handleFocusOutside = (event: FocusEvent) => {
      const relatedTarget = event.relatedTarget as HTMLElement | null;
      const currentTarget = event.currentTarget;
      const target = getTarget(event) as HTMLElement | null;
      const snapshot = eventInfo(event);

      // Focus lost to the body (a backdrop press): record the element that had it, so a dialog opened while the body
      // is focused can return focus to it. Modal only, so non-modal popups do not pollute the shared stack.
      if (modal && relatedTarget == null && target != null && contains(floating, target)) {
        addPreviouslyFocusedElement(target);
      }

      // Base UI judges the target in the microtask, before React commits. A close that WebAssembly commits inside an earlier
      // report of the same Tab has removed the popup's guards by then (Firefox runs no microtask between the `focusout` and the
      // `focusin` of one move), so a target that was the popup's own when the focus moved stays so.
      const movedToOwnNode = !isUnrelatedTarget(relatedTarget, reference, floating, portal);

      queueMicrotask(() => {
        const movedToUnrelatedNode = !movedToOwnNode && isUnrelatedTarget(relatedTarget, reference, floating, portal);

        if (currentTarget === reference && floatingFocusElement) {
          handleTabIndex(floatingFocusElement);
        }

        // Restore focus to the previously focused tabbable element so focus is not lost outside the floating tree.
        if (
          restoreFocus !== 'none' &&
          currentTarget !== reference &&
          !isElementVisible(target) &&
          activeElement(doc) === doc.body
        ) {
          if (isHTMLElement(floatingFocusElement)) {
            floatingFocusElement.focus();
            // `popup` restores to the floating element itself without searching for a tabbable element.
            if (restoreFocus === 'popup') {
              // An element removed on pointerdown makes the browser move focus back to it right after the call above,
              // and because it is gone focus is lost instead; re-focusing on the next frame wins that race.
              cancelFrame(restoreFocusFrame);
              restoreFocusFrame = requestFrame(() => {
                floatingFocusElement.focus();
              });
              return;
            }
          }

          const tabbableContent = getTabbableContent(floatingFocusElement) as Element[];
          const prevTabbable = lastFocusedTabbable;
          const nodeToFocus =
            (prevTabbable && tabbableContent.includes(prevTabbable) ? prevTabbable : null) ||
            tabbableContent[tabbableContent.length - 1] ||
            floatingFocusElement;

          if (isHTMLElement(nodeToFocus)) {
            nodeToFocus.focus();
          }
        }

        if (dataRef().current.insideReactTree) {
          dataRef().current.insideReactTree = false;
          return;
        }

        // Focus moved outside the floating tree and no portal guard handles the close. An untrapped combobox closes even
        // when modal, and whatever was focused before, so a second Tab sequence closes it again (:551-563).
        if (
          (untrapped || !modal) &&
          relatedTarget &&
          movedToUnrelatedNode &&
          !isPointerDown &&
          (untrapped || relatedTarget !== getPreviouslyFocusedElement())
        ) {
          preventReturnFocus = true;
          requestFocusOutClose(snapshot, relatedTarget, currentTarget !== reference);
        }
      });
    };

    const markInsideReactTree = () => {
      if (pointerDownOutside) {
        return;
      }
      dataRef().current.insideReactTree = true;
      clearTimeout(blurTimeout);
      blurTimeout = setTimeout(() => {
        dataRef().current.insideReactTree = false;
      }, 0);
    };

    reference?.addEventListener('focusout', handleFocusOutside);
    reference?.addEventListener('pointerdown', handlePointerDown);
    floating?.addEventListener('focusin', handleFocusIn);
    floating?.addEventListener('focusout', handleFocusOutside);
    if (floating && portal) {
      floating.addEventListener('focusout', markInsideReactTree, true);
    }
    return () => {
      reference?.removeEventListener('focusout', handleFocusOutside);
      reference?.removeEventListener('pointerdown', handlePointerDown);
      floating?.removeEventListener('focusin', handleFocusIn);
      floating?.removeEventListener('focusout', handleFocusOutside);
      floating?.removeEventListener('focusout', markInsideReactTree, true);
    };
  };

  // The outside marking while open (FLT-ARIA-01..03, DOM-16), :619-677.
  const markingEffect = (floating: HTMLElement, reference: HTMLElement | null, portal: HTMLElement | null, modal: boolean, untrapped: boolean) => {
    // Portals nested inside this portal stay exposed.
    const portalNodes = Array.from(portal?.querySelectorAll(`[${PORTAL_ATTRIBUTE}]`) ?? []);
    const controlInsideElements = [
      floating,
      ...portalNodes,
      beforeGuard(),
      afterGuard(),
      ...outsideGuards(portal),
      ...insideElements(reference),
    ];
    // :629-653: an ancestor's typeable-combobox anchor, and an untrapped combobox's own anchor, stay exposed, and an untrapped
    // combobox hides the outside as the modal case does.
    const nodes = session?.tree.nodesRef.current ?? [];
    const ancestorComboboxReference =
      session === null ? null : (getNodeAncestors(nodes, session.token).find((node) => isTypeableCombobox(node.context?.elements?.domReference ?? null))?.context?.elements?.domReference ?? null);
    const inside = [
      ...controlInsideElements,
      ancestorComboboxReference,
      previousFocusableElement(reference),
      nextFocusableElement(reference),
      untrapped ? reference : null,
    ].filter((x): x is Element => x != null);

    // Issue 139: the newer markings' elements stay inside; the new marks apply before the old release, so the lock count
    // never reaches zero in between.
    const own = portal ?? floating;
    const newer = new Set<Element>();
    const apply = (): (() => void) => {
      const kept = Array.from(newer);
      const ariaHiddenCleanup = markOthers([...inside, ...kept], { ariaHidden: modal || untrapped, mark: false });
      const markerCleanup = markOthers([floating, ...portalNodes, ...kept]);
      return () => {
        markerCleanup();
        ariaHiddenCleanup();
      };
    };
    const reapplied: LiveMarking[] = [];
    for (const marking of liveMarkings) {
      if (startsNewer(marking, own, floating)) {
        marking.newer.add(own);
        if (!marking.own.contains(own)) {
          reapplied.push(marking);
        }
      } else {
        newer.add(marking.own);
      }
    }
    let release = apply();
    const live: LiveMarking = {
      own,
      floating,
      openAtStart: new Set(ownerDocument(floating).querySelectorAll(PART_OPEN_SELECTOR)),
      newer,
      reapply: () => {
        const next = apply();
        release();
        release = next;
      },
    };
    liveMarkings = [...liveMarkings, live];
    for (const marking of reapplied) {
      marking.reapply();
    }

    return () => {
      liveMarkings = liveMarkings.filter((marking) => marking !== live);
      for (const marking of liveMarkings) {
        marking.newer.delete(own);
      }
      release();
    };
  };

  // Whether the open popup's initial focus is still to come, for the keys that wait for it (`noteInitialFocus`).
  let isInitialFocusToCome = (): boolean => false;
  // The element that lost the focus to the page before this handle was there, until the open's first sync has read it.
  let focusLostBefore: Element | null = null;
  const initialFocusToCome = (): boolean => isInitialFocusToCome();

  // Initial focus on open (FLT-FOC-06, A11Y-04), :679-769.
  const initialFocusEffect = (floatingFocusElement: HTMLElement) => {
    // Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27): the arm ends a press-opened bar menu's window,
    // and the `interactions` module re-judges a trigger blur close it held there from where the focus is now, before the
    // initial focus moves. When the focus left the trigger in the window, Base UI's popup had its initial focus before
    // that move, so no focus moves now.
    if (session !== null && noteInitialFocusArmed(session)) {
      return;
    }

    // Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26): an open the `interactions` module marked as a
    // collapsed reopen is one React's batching never commits, so Base UI's initial-focus effect does not run again; the
    // mark is spent by the open it names. PR 400's verifier nit: the module settles the mark at the open's commit (on
    // Server, onto the relayed stand-in of the reopen's event), so the open it names is the one whose recorded event it
    // holds.
    const collapsed = dataRef().current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined;
    // ADR 04 Amendments 2026-12-25, "a collapsed reopen asked for before the first open's focus manager": on Server this effect can
    // be that of the open before, whose reopen is still on its way.
    if (collapsed !== undefined && collapsed.awaited !== true) {
      delete dataRef().current[COLLAPSED_REOPEN_KEY];
      if (dataRef().current.openEvent === collapsed.event) {
        return;
      }
    }

    // FLT-EDGE-08: the recorded type starts empty in each open session.
    recordInteractionType('');

    const previouslyFocusedElement = activeElement(doc);
    const lostFocus = focusLostBefore !== null;

    // A close C# has committed reaches the session before the batch that hides the popup, whose `data-open` `open` follows. In
    // Base UI both are one commit, so a frame after it finds the popup closed (ADR 04 Amendments 2026-12-23).
    let closeCommitted = false;
    const onCommitted = (details: SessionOpenChangeDetails): void => {
      closeCommitted = !details.open;
    };
    const joined = session;
    joined?.events.on('openchange', onCommitted);

    let ended = false;
    let initialFocusMark: PopupInitialFocus | null = null;
    // Whether the focus has been handed to the queue, or none comes.
    let decided = false;
    isInitialFocusToCome = () => !decided || isFocusQueued() || heldInitialFocus !== null;
    const takeInitialFocus = (hadFocusInside = contains(floatingFocusElement, activeElement(doc))): void => {
      decided = true;
      if (disposed || options.initialFocus === false) {
        return;
      }

      if (contains(floatingFocusElement, previouslyFocusedElement)) {
        return;
      }

      // ADR 04 Amendments 2026-12-25, "the focus a popup lost before its focus manager came": this open's initial focus is spent, and what
      // opened since, such as a dialog over this one, takes its own.
      if (lostFocus) {
        return;
      }

      // DP 10-179d (a), chosen by the user 2026-11-29 (issue 179): Base UI's initial focus runs in the open's commit, with
      // list navigation's open focus, before any user move. A handle that attaches after the `composite` module's open
      // focus moved focus in (its mark, F1 of PR 183, written as that focus lands) finds this open's initial focus spent,
      // and leaves the focus where it was moved since. A mark the handle saw while closed is an earlier open's: the
      // `composite` module clears its mark when it hears the open end (issue 433), but C# sends a kept-mounted list no
      // update on a close whose options did not change, and the handle's own close always reaches it.
      const listFocus = session?.dataRef.current[LIST_OPEN_FOCUS_KEY];
      if (listFocus !== undefined && listFocus !== closedOpenFocus) {
        return;
      }
      // The same, where the user had moved on before the open came: its list focuses nothing either (2026-12-16).
      if (session !== null && hasMovedOn(session)) {
        return;
      }
      const target = resolveTarget(options.initialFocusElement, options.initialFocusId);
      // The same, where that focus still waits for its frame (2026-12-17): the default one would take its place in the
      // queue. It is decided behind that frame, since the item may take no focus. A custom target takes the place (DP
      // 10-433 (a), chosen by the user 2026-11-30).
      const waiting = session?.dataRef.current;
      if (!target && waiting?.[LIST_QUEUED_FOCUS_KEY] === true && isFocusQueued()) {
        decided = false;
        requestFrame(() => {
          if (ended) {
            return;
          }
          // The list's frame clears the mark. One that is still there with nothing queued lost its place to another focus, which
          // keeps it. With a focus still queued, the list moved its own, or another came since: wait for that one too.
          if (waiting[LIST_QUEUED_FOCUS_KEY] === true && !isFocusQueued()) {
            delete waiting[LIST_QUEUED_FOCUS_KEY];
            decided = true;
            return;
          }
          takeInitialFocus(hadFocusInside);
        });
        return;
      }

      let focusableElements: FocusableElement[] | null = null;
      const getDefaultFocusElement = () => {
        if (focusableElements == null) {
          focusableElements = getTabbableContent(floatingFocusElement);
        }
        // D10 of PR 183 and the interim review's F4: a guard, or any element of a portal node, inside the popup belongs to a
        // nested portal not yet moved; in Base UI it is in the body.
        const unmovedPortal = (element: Element): boolean => {
          const node = element.closest(`[${PORTAL_ATTRIBUTE}]`);
          return node !== null && contains(floatingFocusElement, node);
        };
        return focusableElements.find((element) => !isFocusGuard(element) && !unmovedPortal(element)) || floatingFocusElement;
      };

      const elToFocus: FocusableElement = target || getDefaultFocusElement();

      if (!target) {
        watchLateTabStop(floatingFocusElement, elToFocus, previouslyFocusedElement);
      }

      // Screen readers re-sync focus to their cursor right after a synthesized press, so a focus a frame later reads as
      // a stray move (FLT-A11Y-04): the session's recorded open event decides.
      const openEvent = dataRef().current.openEvent;
      const openedByVirtualPress = openEvent?.type === 'mousedown' && isVirtualClick(openEvent as MouseEvent);

      const preventScroll = elToFocus === floatingFocusElement;
      const shouldFocus = (element: FocusableElement = elToFocus): boolean => {
        // A popup that closed before this runs (tabbing out of a kept-mounted popup) does not pull focus back.
        if (!open || disposed || closeCommitted || (session !== null && hasMovedOn(session))) {
          return false;
        }

        if (hadFocusInside) {
          return true;
        }

        const currentActiveElement = activeElement(doc);
        // Issue 552 (ADR 04 Amendments 2026-12-23): a Tab out of the trigger that stands on the trigger's own guard waits for
        // the trigger's handle, which runs the guard's focus once it has loaded.
        if (awaitsTriggerHandle(currentActiveElement, domReferenceElement())) {
          return false;
        }
        const focusMovedInside =
          currentActiveElement !== element && contains(floatingFocusElement, currentActiveElement);

        return !focusMovedInside;
      };

      // It takes the place of any other in the queue, the list's too.
      delete dataRef().current[LIST_QUEUED_FOCUS_KEY];
      // Issue 551 (the owner's decision of 2026-12-19: follow Base UI): and of the open focus of a list mounted before the
      // open that comes after it, as on Server, where the session hears the open a round trip after its render. A default
      // that is the popup itself is left out: Base UI's would be the list's highlighted item, a tab stop the list writes.
      if (target || elToFocus !== floatingFocusElement) {
        initialFocusMark = { element: elToFocus, custom: target !== null };
        dataRef().current[POPUP_INITIAL_FOCUS_KEY] = initialFocusMark;
      }
      enqueueFocus(elToFocus, {
        sync: openedByVirtualPress,
        preventScroll,
        shouldFocus() {
          // A close this handle or another module of the session asked for is committed in Base UI by now; C#'s answer
          // decides here. Only a sent request holds: C# answers every one (FLT-FOC-11 for the handle's own, the session's
          // answered counter for the others), and one the session dropped would never be answered.
          // ADR 04 Amendments 2026-12-05: Base UI's frame finds the list's props on the popup, so a key the user presses once
          // the focus is in meets the list; here the focus waits for the list's floating handle to attach.
          if (open && !disposed && (closeInFlight() || awaitsList())) {
            // Base UI's frame would have moved the focus now; a later move of the user's is the last word.
            const activeAtFrame = activeElement(doc);
            const heldForList = awaitsList();
            heldAt = performance.now();
            heldInitialFocus = () => {
              if (activeElement(doc) !== activeAtFrame) {
                return;
              }
              // A close that counts as lost was meant to leave the popup: where it took the focus elsewhere, that stands.
              if (session !== null && isSessionCloseLost(session) && activeAtFrame !== previouslyFocusedElement && activeAtFrame !== doc.body) {
                return;
              }
              // Base UI's frame picks its default with the list's props applied (a tab stop the list writes); a focus held
              // for the list picks it again now that the list has attached.
              let next = elToFocus;
              if (heldForList && !target) {
                focusableElements = null;
                next = getDefaultFocusElement();
              }
              if (shouldFocus(next)) {
                next.focus({ preventScroll: next === floatingFocusElement });
              }
            };
            armListWait();
            return false;
          }
          return shouldFocus();
        },
      });
    };
    // Waits for the other post-batch writes, such as the managed `tabindex`, to land.
    queueMicrotask(() => takeInitialFocus());

    return () => {
      ended = true;
      isInitialFocusToCome = () => false;
      joined?.events.off('openchange', onCommitted);
      stopRepick?.();
      heldInitialFocus = null;
      clearListWait();
      if (initialFocusMark !== null && dataRef().current[POPUP_INITIAL_FOCUS_KEY] === initialFocusMark) {
        delete dataRef().current[POPUP_INITIAL_FOCUS_KEY];
      }
    };
  };

  // Whether a close this handle sent, or one the session claimed for another of its modules, awaits C#'s answer. The next menu of
  // a bar closes this one as it opens.
  const closeInFlight = (): boolean => closeRequested || (session !== null && (isSessionCloseInFlight(session) || isNextBarMenuFocused(session, activeElement(doc))));

  // Whether the popup's list floating handle, which handles the popup's keys, has yet to attach (ADR 04 Amendments
  // 2026-12-05), within the wait's bound.
  const awaitsList = (): boolean =>
    options.initialFocusAwaitsList === true && session !== null && !hasListFloating(session) && !listWaitExpired;

  // Starts the wait's bound while the held focus waits for the list, once.
  const armListWait = (): void => {
    if (listWait === null && awaitsList()) {
      listWait = setTimeout(() => {
        listWait = null;
        listWaitExpired = true;
        runHeldInitialFocus();
      }, LIST_WAIT_LIMIT_MS);
    }
  };

  const clearListWait = (): void => {
    if (listWait !== null) {
      clearTimeout(listWait);
      listWait = null;
    }
    listWaitExpired = false;
  };

  // C# answered every close in flight (ADR 04 Amendments 2026-12-03). A committed close dropped the held focus already: the
  // handle's own answer says so (`answeredClose`), the session's answer carries the committed state, and the close's batch
  // tears the effect down. What is left is a canceled close, the popup still open: the focus runs as Base UI's frame would
  // have moved it, unless the user has moved it since. The popup is read from the document as well: the batch's observer
  // may not have run in this task.
  const runHeldInitialFocus = (): void => {
    const held = heldInitialFocus;
    if (held === null) {
      return;
    }
    // A focus held for a close may come to wait for the list too (its handle detached meanwhile): the bound covers it.
    if (awaitsList()) {
      armListWait();
      return;
    }
    if (closeInFlight() || (session !== null && hasDroppedCloseBefore(session, heldAt))) {
      return;
    }
    heldInitialFocus = null;
    clearListWait();
    if (!disposed && popup.isConnected && popup.matches(openSelectorOf(options)) && (session === null || session.open)) {
      held();
    }
  };
  onSessionChanged = runHeldInitialFocus;

  // The attach-order rule (design point 1's composite clause): a composite item renders `tabindex="-1"` until the
  // `composite` module attaches, so while initial focus holds the default it chose and nothing has been interacted with,
  // a `tabindex` written inside the floating focus element re-picks the default once.
  const watchLateTabStop = (floatingFocusElement: HTMLElement, chosen: Element, previouslyFocused: Element | null): void => {
    stopRepick?.();
    const observer = new (ownerWindow(floatingFocusElement).MutationObserver)((records) => {
      if (!records.some((record) => record.target !== floatingFocusElement)) {
        return;
      }
      const active = activeElement(doc);
      const untouched = active === chosen || active === previouslyFocused || active === doc.body;
      const next = getTabbableContent(floatingFocusElement)[0] || floatingFocusElement;
      if (!untouched || !open || disposed) {
        stop();
        return;
      }
      // ADR 04 Amendments 2026-12-05: while the initial focus waits for the list, no focus moves in; the held focus picks
      // its default when the list attaches.
      if (awaitsList()) {
        return;
      }
      if (next !== chosen) {
        stop();
        enqueueFocus(next, { preventScroll: next === floatingFocusElement, shouldFocus: () => open && !disposed });
      }
    });
    // Issue 221 (option (a), settled by the orchestrator 2026-11-11): a pointer move inside the popup is an interaction too,
    // as a pointer down or a key down anywhere is (the interaction recording), so a submenu that opens on that hover and
    // renders its trigger as a tab stop is not re-picked.
    const onPointerMove = () => stop();
    const stop = () => {
      observer.disconnect();
      floatingFocusElement.removeEventListener('pointermove', onPointerMove, true);
      if (stopRepick === stop) {
        stopRepick = null;
      }
    };
    observer.observe(floatingFocusElement, { subtree: true, attributes: true, attributeFilter: ['tabindex'] });
    floatingFocusElement.addEventListener('pointermove', onPointerMove, true);
    stopRepick = stop;
  };

  // Return focus, armed while enabled and released when the manager stops (FLT-FOC-07, FOC-08, FOC-20, FOC-21,
  // ALG-21, KEY-09, EDGE-07), :771-952.
  const returnFocusEffect = (floating: HTMLElement | null, floatingFocusElement: HTMLElement, reference: HTMLElement | null) => {
    // A re-arm while open finds the cleanup's return still pending (Base UI's own test of a dependency change).
    const rearmed = pendingReturnFocus !== null;
    if (pendingReturnFocus) {
      pendingReturnFocus.cancelled = true;
      pendingReturnFocus = null;
    }

    // F1 of PR 183 (settled by the orchestrator 2026-11-04 as (b)): at the open's first arm, focus the `composite` module's
    // open focus moved in is replaced by the element it came from, which Base UI's layout effect records before that focus.
    const active = activeElement(doc);
    const listFocus = rearmed ? undefined : (session?.dataRef.current[LIST_OPEN_FOCUS_KEY] as ListOpenFocus | undefined);
    // The press of a person who was quicker than this script has moved the focus into the popup (ADR 04 Amendments 2026-12-25).
    const beforePress = session !== null && contains(floating, active) ? takeFocusBeforePress(session) : null;
    const elementFocusedBeforeOpen = listFocus !== undefined && active === listFocus.element ? listFocus.origin : (beforePress ?? active);
    // Only `null` is a programmatic open; an absent value is Base UI's `''`.
    const preferPreviousFocus = options.openInteractionType === null;

    addPreviouslyFocusedElement(elementFocusedBeforeOpen);
    if (options.modal !== false) {
      // As `handleFocusOutside` records it from now on.
      addPreviouslyFocusedElement(focusLostBefore);
    }

    // The batch that removes the popup, or any of its ancestors, releases return focus pre-paint, before C# disposes
    // the handle. Each ancestor's own child list is observed, not the document's subtree; a move (the portal's) is
    // followed by observing the new ancestors.
    const observeAncestors = () => {
      for (let node = popup.parentNode; node; node = node.parentNode) {
        removal.observe(node, { childList: true });
      }
    };
    const removal = new (ownerWindow(popup).MutationObserver)(() => {
      if (removed) {
        return;
      }
      if (!popup.isConnected) {
        removed = true;
        sync();
        return;
      }
      observeAncestors();
    });
    observeAncestors();

    onOpenChangeLocal = (details) => {
      // Focus guards transfer focus themselves; other close handlers may still need return focus.
      if (
        (details.reason === 'focus-out' && details.triggerElement?.hasAttribute(FOCUS_GUARD_ATTRIBUTE)) ||
        (details.reason === 'trigger-hover' && details.nativeEvent?.type === 'mouseleave')
      ) {
        preventReturnFocus = true;
      }

      if (details.reason !== 'outside-press') {
        return;
      }

      const event = details.nativeEvent;
      if (details.nested) {
        preventReturnFocus = false;
      } else if (event instanceof Event && (isVirtualClick(event as MouseEvent) || isVirtualPointerEvent(event as PointerEvent))) {
        preventReturnFocus = false;
      } else {
        // An outside press returns focus only where `focus({ preventScroll })` is supported; elsewhere restoring
        // focus scrolls the page (Chrome on Android, Samsung Internet).
        preventReturnFocus = !supportsPreventScroll(ownerDocument(floatingFocusElement));
      }
    };
    const joined = session;
    joined?.events.on('openchange', onOpenChangeLocal);

    const isInNestedPopup = (element: Element | null): boolean =>
      joined !== null &&
      getNodeChildren(joined.tree.nodesRef.current, joined.token, false).some((node) => contains(node.context?.elements?.floating, element));

    const getReturnElement = (): Element | null => {
      if (options.returnFocus === false) {
        return null;
      }

      const referenceReturnElement = reference?.isConnected ? reference : null;
      // C# stops the manager before the `portal` module takes the moved popup out of the document, while Base UI's cleanup
      // runs once its portal node left it: an element focused inside the popup when the effect armed (a re-arm while open),
      // or recorded as the popup lost its focus to the body, is disconnected there, so it is no return target here either.
      // The same goes for an element of any popup that is hidden, such as the menu whose item opened this dialog when one
      // batch ends both: Base UI has removed it, and here it cannot take the focus. And to an element of a popup nested in
      // this one, such as a confirm whose button closed every level: Base UI unmounts it with this popup, and here it can
      // stay in the page for another round trip.
      const isGone = (element: Element) =>
        element.closest('[hidden]') !== null ||
        ((disposed || removed) && contains(portalNode(floating) ?? floating, element)) ||
        isInNestedPopup(element);
      const previousReturnElement =
        elementFocusedBeforeOpen?.isConnected &&
        getNodeName(elementFocusedBeforeOpen) !== 'body' &&
        !isGone(elementFocusedBeforeOpen)
          ? elementFocusedBeforeOpen
          : null;

      let defaultReturnElement = preferPreviousFocus
        ? previousReturnElement || referenceReturnElement
        : referenceReturnElement || previousReturnElement;

      if (!defaultReturnElement) {
        defaultReturnElement = getPreviouslyFocusedElement(isGone) || null;
      }

      if (!hasTarget(options.returnFocusElement, options.returnFocusId)) {
        return defaultReturnElement;
      }

      return resolveTarget(options.returnFocusElement, options.returnFocusId) || defaultReturnElement || null;
    };

    return () => {
      removal.disconnect();
      if (onOpenChangeLocal) {
        joined?.events.off('openchange', onOpenChangeLocal);
      }
      onOpenChangeLocal = null;

      const activeEl = activeElement(doc);
      const isFocusInsideFloatingTree =
        contains(floating, activeEl) ||
        insideElements(reference).some((element) => element === activeEl || contains(element, activeEl)) ||
        isInNestedPopup(activeEl);

      const returnFocusEnabled = options.returnFocus !== false;
      const closeType = options.closeInteractionType ?? '';
      const returnElement = getReturnElement();

      const job = { cancelled: false };
      pendingReturnFocus = job;

      queueMicrotask(() => {
        if (pendingReturnFocus === job) {
          pendingReturnFocus = null;
        }
        // The return element if it is tabbable, otherwise its first tabbable child, otherwise the element itself.
        const tabbableReturnElement = getFirstTabbableElement(returnElement);
        // Read here on purpose: the latest `explicitReturnFocus` decides.
        const hasExplicitReturnFocus =
          options.explicitReturnFocus ?? hasTarget(options.returnFocusElement, options.returnFocusId);

        if (
          !job.cancelled &&
          returnFocusEnabled &&
          !preventReturnFocus &&
          isHTMLElement(tabbableReturnElement) &&
          // Focus that moved somewhere else after mount entered a different element, which is respected.
          (!hasExplicitReturnFocus && tabbableReturnElement !== activeEl && activeEl !== doc.body
            ? isFocusInsideFloatingTree
            : true)
        ) {
          const focusOptions: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
          if (closeType === 'keyboard') {
            focusOptions.focusVisible = true;
          }
          tabbableReturnElement.focus(focusOptions);
        }

        // A canceled return also clears the suppression before the next close.
        preventReturnFocus = false;
      });
    };
  };

  // Safari may scroll to the bottom of the page when an input inside a popup has focus as the popup unmounts, so the
  // input is blurred in the batch that closes it (FLT-FOC-16), :954-970.
  const webkitBlurEffect = (floating: HTMLElement) => {
    const activeEl = activeElement(ownerDocument(floating));
    if (isHTMLElement(activeEl) && isTypeableElement(activeEl) && contains(floating, activeEl)) {
      activeEl.blur();
    }
  };

  // The publication to the enclosing portal (FLT-FOC-18), :972-990: the portal routes its outside guards with it, and
  // its close is the focus-out request.
  const publicationEffect = (state: PortalState, modal: boolean, closeOnFocusOut: boolean, reference: HTMLElement | null) => {
    state.focusManager = {
      modal,
      closeOnFocusOut,
      open,
      domReference: reference,
      insideGuards: { before: beforeGuard(), after: afterGuard() },
      close: (event: Event) => closeFromGuard(eventInfo(event)),
    };
    return () => {
      state.focusManager = null;
    };
  };

  // The managed `tabindex` (FLT-DOM-17), :992-1001.
  const tabIndexEffect = (floatingFocusElement: HTMLElement) => {
    handleTabIndex(floatingFocusElement);
    return () => {
      queueMicrotask(clearDisconnectedPreviouslyFocusedElements);
    };
  };

  const effects: Record<string, Effect> = {};
  const runEffect = (name: string, active: boolean, deps: unknown[], setup: () => (() => void) | void): void => {
    const current = effects[name];
    const key = active ? name : null;
    if (current && current.key === key && (key === null || sameDeps(current.deps, deps))) {
      return;
    }
    current?.cleanup?.();
    effects[name] = { key, deps, cleanup: key ? setup() : undefined };
  };

  // Reconciles every effect with the current inputs: the open state of the last batch and the latest options. The
  // layout effects run before the others, as React commits them.
  let managedReference: HTMLElement | null = null;
  const sync = (): void => {
    if (!open) {
      closedOpenFocus = session?.dataRef.current[LIST_OPEN_FOCUS_KEY];
    }
    const disabled = disposed || removed || hidden || options.disabled === true;
    const modal = options.modal !== false;
    const closeOnFocusOut = options.closeOnFocusOut !== false;
    // FLT-DOM-15, FOC-11, KEY-04, ARIA-01/03 (FloatingFocusManager.tsx:295): a typeable combobox anchor with initialFocus off.
    const untrapped = isTypeableCombobox(domReferenceElement()) && options.initialFocus === false;
    const restoreFocus = options.restoreFocus ?? 'none';
    const floating = floatingElement();
    const floatingFocusElement = getFloatingFocusElement(floating);
    const reference = domReferenceElement();
    const portal = portalNode(floating);
    const nextFocusable = nextFocusableElement(reference);
    const triggerGuard = triggerBeforeGuard(reference);

    focusLostBefore = session !== null && open && !disabled ? takeFocusLostBefore(session) : null;
    // Cleanups first, in declaration order, then setups: a teardown and re-arm in one sync is one commit.
    runEffect('initialFocus', open && !disabled && isHTMLElement(floatingFocusElement), [floatingFocusElement], () =>
      initialFocusEffect(floatingFocusElement!),
    );
    if (session !== null) {
      noteInitialFocus(session, initialFocusToCome, open && !disposed);
    }
    runEffect('returnFocus', !disabled && !!floatingFocusElement, [floating, floatingFocusElement, reference, session], () =>
      returnFocusEffect(floating, floatingFocusElement!, reference),
    );
    runEffect('webkitBlur', !disposed && !removed && platform.engine.webkit && !open && !!floating, [floating], () => webkitBlurEffect(floating!));
    const state = portalState(portal);
    runEffect(
      'publication',
      !disabled && state !== null,
      [state, modal, open, closeOnFocusOut, reference, beforeGuard(), afterGuard()],
      () => publicationEffect(state!, modal, closeOnFocusOut, reference),
    );
    runEffect('tabIndex', !disabled && !!floatingFocusElement, [floatingFocusElement], () =>
      tabIndexEffect(floatingFocusElement!),
    );
    runEffect('trap', !disabled && modal, [floatingFocusElement, untrapped], () => trapEffect(floatingFocusElement, untrapped));
    runEffect('recording', !disabled && open, [floating, reference, floatingFocusElement, portal], () =>
      recordingEffect(floating, reference, portal),
    );
    runEffect(
      'focusOut',
      !disabled && closeOnFocusOut && (!!floating || !!reference),
      [floating, floatingFocusElement, reference, portal, modal, restoreFocus, nextFocusable, triggerGuard, untrapped],
      () => focusOutEffect(floating, floatingFocusElement, reference, portal, modal, restoreFocus, untrapped),
    );
    runEffect(
      'marking',
      !disabled && !!floating && open,
      [floating, reference, portal, modal, nextFocusable, triggerGuard, beforeGuard(), afterGuard(), untrapped],
      () => markingEffect(floating!, reference, portal, modal, untrapped),
    );
    syncGuards(disabled);
    // Issue 247: the handle manages its reference from here on, and a focus-out it could not observe is replayed once.
    const nextManagedReference = disposed || removed ? null : reference;
    if (nextManagedReference !== managedReference) {
      manageReferenceFocusOut(managedReference, -1);
      managedReference = nextManagedReference;
      manageReferenceFocusOut(managedReference, 1);
    }
    // The first open sync consumes the note whether or not it replays it. It replays what Base UI's listener would have
    // closed (FLT-FOC-11, the review of 2026-12-03, item 3): a non-modal manager or an untrapped combobox, a focus-out
    // whose related target is unrelated to the popup (FLT-ALG-22: a registered trigger, the tree, an inside element are
    // not), and the focus still outside, or back at an input whose note stands (ADR 04 Amendments 2026-12-24). Base UI's previously-focused exception is not read: the return-focus effect of
    // this late attach has just recorded the element the focus moved to, which Base UI's commit-time effect never saw.
    const pendingFocusOut = open && reference !== null ? takeReferenceFocusOut(reference) : undefined;
    if (pendingFocusOut !== undefined && reference !== null) {
      const focused = activeElement(ownerDocument(reference));
      const relatedTarget = pendingFocusOut.relatedTarget;
      if (
        !disabled &&
        closeOnFocusOut &&
        (untrapped || !modal) &&
        relatedTarget !== null &&
        isUnrelatedTarget(relatedTarget, reference, floating, portal) &&
        (pendingFocusOut.returned || (!contains(reference, focused) && !contains(floating, focused) && !contains(portal, focused)))
      ) {
        preventReturnFocus = true;
        requestFocusOutClose(pendingFocusOut.event, pendingFocusOut.returned ? relatedTarget : focused, false);
      }
    }
  };

  // The inside focus guards (FLT-DOM-15, KEY-05, KEY-06), :1003-1054. C# renders them; the module listens on them and
  // writes the VoiceOver role once (FLT-DOM-13).
  const syncGuards = (disabled: boolean): void => {
    const guards = disabled ? [] : [beforeGuard(), afterGuard()].filter((x): x is HTMLElement => x != null);
    if (guards.length === guardListeners.length && guards.every((guard, index) => guardListeners[index]?.element === guard)) {
      return;
    }
    for (const { element, listener } of guardListeners) {
      element.removeEventListener('focusin', listener);
    }
    guardListeners = guards.map((element) => {
      const before = element === beforeGuard();
      const listener = (event: FocusEvent) => onGuardFocus(before, event);
      // React's `onFocus` is `focusin`, so the portal's capture listeners on its node run first (FLT-FOC-17).
      element.addEventListener('focusin', listener);
      if (!swappedGuards.has(element) && platform.screenReader.voiceOver && platform.engine.webkit) {
        swappedGuards.add(element);
        element.setAttribute('role', 'button');
        element.removeAttribute('aria-hidden');
      }
      return { element, listener };
    });
    // On Server the popup is open and has the focus before this handle attaches, so a Tab can have left the focus on a guard.
    // Issue 552: or a Tab out of the trigger, which the trigger's guard moved onto this popup's first guard.
    const missed = guards.find((guard) => guard === activeElement(doc));
    if (missed !== undefined) {
      const from = unheardGuardFocus.get(missed);
      unheardGuardFocus.delete(missed);
      onGuardFocus(missed === beforeGuard(), new FocusEvent('focusin', { relatedTarget: from ?? floatingElement() }));
    }
  };

  const onGuardFocus = (before: boolean, event: FocusEvent): void => {
    const floatingFocusElement = getFloatingFocusElement(floatingElement());
    if (options.modal !== false) {
      const els = getTabbableContent(floatingFocusElement);
      enqueueFocus(before ? els[els.length - 1] : els[0]);
      return;
    }
    const portal = portalNode(floatingElement());
    if (!portal) {
      return;
    }
    const reference = domReferenceElement();
    const [beforeOutside, afterOutside] = outsideGuards(portal);
    const guard = before ? beforeGuard() : afterGuard();
    if (before) {
      preventReturnFocus = false;
      if (isOutsideEvent(event, portal)) {
        focusFromGuard(getNextTabbable(reference), guard);
      } else {
        focusFromGuard(previousFocusableElement(reference) ?? beforeOutside, guard);
      }
    } else {
      if (options.closeOnFocusOut !== false) {
        preventReturnFocus = true;
      }
      if (isOutsideEvent(event, portal)) {
        focusFromGuard(getPreviousTabbable(reference), guard);
      } else {
        focusFromGuard(nextFocusableElement(reference) ?? afterOutside, guard);
      }
    }
  };

  // The relay (ADR 04 Amendments 2026-10-27): the internal `openchange` runs once per committed change.
  const applyRelay = (): void => {
    const relay = options.relay;
    // A joined session emits its own `openchange`, with the real event.
    if (session || !relay || relay.revision === relayRevision) {
      return;
    }
    relayRevision = relay.revision;
    onOpenChangeLocal?.({
      reason: relay.reason,
      nativeEvent: relay.eventType ? { type: relay.eventType, pointerType: relay.pointerType ?? null } : undefined,
      nested: false,
      triggerElement: resolveId(relay.triggerId) ?? undefined,
    });
  };

  const stopObserving = observeOpenInput(popup, openSelectorOf(options), (matches) => {
    if (disposed || matches === open) {
      return;
    }
    open = matches;
    if (open) {
      seenOpen = true;
      closeRequested = false;
    } else {
      // Where the focus was during this open says nothing about the next one.
      delete session?.dataRef.current[LIST_MOVED_ON_KEY];
    }
    sync();
  });
  const hiding = new (ownerWindow(popup).MutationObserver)(() => {
    hidden = seenOpen && (popup.hasAttribute('hidden') || floatingElement()?.hasAttribute('hidden') === true);
    sync();
  });
  for (const element of [popup, floatingElement()]) {
    if (element) {
      hiding.observe(element, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  // Issue 552: a popup shown and closed again before this handle attached returns the focus once, as the close would have.
  let returnedBeforeAttach = false;
  const returnClosedBeforeAttach = (): void => {
    if (returnedBeforeAttach || seenOpen || open || disposed || options.closedBeforeAttach !== true) {
      return;
    }
    returnedBeforeAttach = true;
    // The popup is closed: the focus this moves off the anchor asks no focus-out close (the next open re-arms it).
    closeRequested = true;
    returnFocusBeforeAttach(doc, options, resolveTarget, domReferenceElement(), floatingElement());
  };

  sync();
  returnClosedBeforeAttach();

  const handle: TwinHandle = {
    update(nextOptionsJson: string, nextReferences?: TwinReferences, nextCaptures?: TwinCaptures) {
      if (disposed) {
        return;
      }
      options = parseOptions<FocusManagerOptions>(nextOptionsJson);
      optionReferences = nextReferences;
      optionCaptures = nextCaptures;
      // A request C# answered, canceled or not, re-arms the focus-out close (ADR 04 Amendments 2026-10-27).
      if ((options.answered ?? 0) !== answered) {
        answered = options.answered ?? 0;
        if (options.answeredClose === true) {
          heldInitialFocus = null;
          clearListWait();
        }
        closeRequested = false;
        releaseSessionClose?.(options.answeredClose === true);
        releaseSessionClose = null;
      }
      joinSession();
      applyRelay();
      // The batch decides open and closed after attach; `update` never changes it.
      sync();
      runHeldInitialFocus();
      returnClosedBeforeAttach();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      heldInitialFocus = null;
      clearListWait();
      stopObserving();
      hiding.disconnect();
      sync();
      joinSession();
      for (const { element, listener } of guardListeners) {
        element.removeEventListener('focusin', listener);
      }
      guardListeners = [];
      clearTimeout(pointerDownTimeout);
      clearTimeout(blurTimeout);
      cancelFrame(restoreFocusFrame);
      cancelPendingFocusOutClose?.();
      delete popup[attachedHandle];
    },
  };
  popup[attachedHandle] = handle;
  // Issue 189: options sent by element before this attach ran are newer than the attach's own.
  const late = lateOptions.get(popup);
  if (late !== undefined) {
    lateOptions.delete(popup);
    handle.update(late.optionsJson, late.references, late.captures);
  }
  return disposeOnLost(twin, handle);
}

/**
 * Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): applies options to the handle attached to an
 * element when C# changed them while that attach was in flight, before C# holds the handle. Sent after the attach, the
 * call runs after it in the circuit's order, so a close's resolved return target reaches the manager before the batch
 * that removes the popup. Options for an element not attached yet are kept for its attach; an element no longer in the
 * document ignores them.
 * @param elementOrId The popup element, or its id, as `attach` received it.
 * @param optionsJson The `FocusManagerOptions` JSON.
 * @param references The elements the options name by index, revived by Blazor.
 * @param captures The capture ids, the element's first, as `attach` receives them.
 */
export function updateByElement(
  elementOrId: Element | string | null,
  optionsJson: string,
  references?: TwinReferences,
  captures?: TwinCaptures,
): void {
  let popup: AttachedElement;
  try {
    popup = resolveElement(elementOrId, captures?.[0]) as AttachedElement;
  } catch {
    return;
  }
  const handle = popup[attachedHandle];
  if (handle) {
    handle.update(optionsJson, references, captures);
    return;
  }
  lateOptions.set(popup, { optionsJson, references, captures });
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
