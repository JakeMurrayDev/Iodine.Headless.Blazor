// The `popup` mechanism module (ADR 04 Amendments 2026-10-27, the `popup` row, chosen by the user 2026-10-27; M4 track 5,
// issue 125): the DOM half of Base UI's popup utilities that no other module owns, attached by the parts of every popup
// family. One handle per part, one role per handle (the `interactions` precedent). Design points 1-3 and 5-8 of track 5
// (the placement, the `[data-previous]` container, the physical side, the surface, the anchored lock, the trigger-change
// report, the keydown stop) are built as recommended, settled by the orchestrator 2026-10-28 (ADR 04 Amendments
// 2026-10-28).
// - The Viewport (utils/usePopupViewport.tsx, utils/usePopupAutoResize.ts; PSH-ALG-13..15, PSH-DOM-07..12, PSH-ANI-05..13,
//   PSH-I18N-01): a `MutationObserver` on the Viewport sees the keyed `[data-current]` C# remounts in the applied batch,
//   before paint on both modes. On a move between triggers while open, the removed `[data-current]` is cloned into a
//   `[data-previous inert]` container the module inserts before the new one (design point 2 (a)); the direction from the
//   previous trigger's center to the new one's (5 px tolerance) and `data-transitioning` are written on the Viewport and
//   reported for the C# mirror; the starting-style choreography runs over a frame and the previous container leaves once
//   the current one's animations finish. Auto-resize measures the popup with the measurement overrides restored and
//   writes `--popup-width/height` and the anchoring styles on the popup and `--positioner-width/height` on the
//   positioner, in the `auto-resize` layer of the `dom` style writer. Issue 176 (audit F3, 2026-12-01): C# attaches the role
//   at the Viewport's first after-render, not after the portal's move, and a role in the portal's hidden node measures once
//   a `ResizeObserver` sees the popup shown. A page's first Viewport is in the page before this module has loaded: the
//   module attaches its role when it loads, from the session the Viewport names in `data-iodine-viewport`, and C#'s attach
//   adopts it. The module observes no document.
// - The Positioner (utils/InternalBackdrop.tsx, utils/useAnchoredPopupScrollLock.ts, internals/useTriggerSwitchTransition.ts;
//   PSH-ALG-17, PSH-ALG-21, PSH-PTR-05..07): the internal backdrop's `clip-path` cut-out of the active trigger, re-measured
//   on attach, on update, on each positioning pass (a `MutationObserver` on the positioner's `style`), on scroll and on
//   resize; the anchored scroll lock with its 20 px width test for a touch open; the watch that reports a move between
//   triggers once the positioner's animations finish (POP-ANI-07; C# writes `trigger-change`).
// - The Popup (POP-KEY-12, DLG-KEY-09): the composite keys' `keydown` is marked at the popup for the composite handlers
//   around it when the option says so (2026-12-01: a mark, not a native stop; dom's stopCompositeKeyAt).
import { activeElement, cutoutPolygon, getCssDimensions, isShadowRoot, observeBackdropInsertions, ownerDocument, ownerWindow, stopCompositeKeyAt, styleWriter, type Dimensions, type StyleLayer, isPartOpen, OVERRIDDEN_MARKER } from './dom';
import { eventInfo, type EventInfo } from './event-info';
import { getTabbableNearElement, guardFocusOrigin, hearTriggerGuard, isOutsideEvent, noteGuardFocus } from './focus-manager';
import { acquireSession, awaitSessionAnswer, claimSessionClose, getSession, holdTabBackBehindLeave, nameRelayTrigger, onSessionOpened, releaseSession, type InteractionSession } from './interactions';
import { platform } from './platform';
import { readPlacement } from './positioning';
import { acquireScrollLock } from './scroll-lock';
import { createAnimationsWatcher, createFrameSlot, type AnimationsWatcher } from './transitions';
import { createTwinChannel, disposeOnLost, parseOptions, resolveElement, type DotNetTwin, type TwinCaptures, type TwinChannel, type TwinHandle, type TwinOptions, type TwinReferences, keyedAttach } from './twin';

/** The report of the Viewport's direction and transitioning flag. */
export const VIEWPORT_REPORT = 'OnViewportChange';

/** The report that a move between triggers has finished animating. */
export const TRIGGER_CHANGE_REPORT = 'OnTriggerChangeSettled';

/** The decision point a focused trigger guard asks on WebAssembly; C# closes the popup inside it. */
export const GUARD_POINT = 'guard';

/** The report a focused trigger guard sends on Server, after the module moved focus. */
export const GUARD_REPORT = 'OnGuardFocus';

/** The synchronous handover of the focused guard before {@link GUARD_POINT} on WebAssembly. */
export const GUARD_HANDOVER = 'OnGuardFocusing';

/** The options of a Viewport's handle; mirrors `PopupViewportOptions` in C#. */
export interface PopupViewportOptions {
  /** Whether the popup is open; a closed popup resets the measurement. */
  open?: boolean;
  /** The popup's rendered id, which the active trigger names. */
  popupId?: string | null;
  /** The payload's version, whose change re-measures the popup. */
  contentVersion?: number;
}

/** The options of a Positioner's handle; mirrors `PopupPositionerOptions` in C#. */
export interface PopupPositionerOptions {
  /** Whether a move between triggers is watched: the popup is open. */
  watchTriggerChange?: boolean;
  /** Whether the internal backdrop cuts out the active trigger (it is rendered). */
  cutout?: boolean;
  // PSH-ALG-21's element branch (InternalBackdrop.tsx:10-44); M5 track 2: a Menubar's element under a bar (MBR-DOM-08).
  /** The id of the element the backdrop cuts out instead of the active trigger; the trigger when absent. */
  cutoutElementId?: string | null;
  /** Whether the anchored scroll lock is enabled. */
  scrollLock?: boolean;
  /** Whether a touch opened the popup. */
  touchOpen?: boolean;
  /** The id of the active trigger. */
  activeTriggerId?: string | null;
}

/** The options of a Popup's handle; mirrors `PopupElementOptions` in C#. */
export interface PopupElementOptions {
  /** Whether the composite keys' keydown stops at the popup. */
  stopCompositeKeys?: boolean;
}

/** The options of the trigger role; mirrors `PopupTriggerOptions` in C#. */
export interface PopupTriggerOptions {
  /** Whether the trigger's focus guards render beside it (it owns the open popup outside focus-manager-modal mode). */
  guards?: boolean;
  /** How often C# rendered the guards: the options of a popup that closed and opened again within a round trip differ in it alone. */
  guardRenders?: number;
  /** The popup's id; its parent is the positioner the guards' destinations skip. */
  popupId?: string | null;
  /** How many guard closes C# has answered, canceled or not; the role releases the session close it claimed when it moves. */
  answered?: number;
  /** Whether the guard close C# answered last closed the popup: the claim then stays for the session's relay to clear. */
  answeredClose?: boolean;
}

/** The options of a `popup` handle; mirrors `PopupOptions` in C#. Exactly one role is set. */
export interface PopupOptions extends TwinOptions {
  sessionToken?: string | null;
  viewport?: PopupViewportOptions | null;
  positioner?: PopupPositionerOptions | null;
  trigger?: PopupTriggerOptions | null;
  popup?: PopupElementOptions | null;
}

/** The payload of {@link GUARD_REPORT}; mirrors `PopupGuardFocus` in C#. */
export interface PopupGuardFocus {
  guard: 'before' | 'after';
  event: EventInfo;
}

/** The payload of {@link VIEWPORT_REPORT}; mirrors `PopupViewportReport` in C#. */
export interface PopupViewportReport {
  activationDirection: string | null;
  transitioning: boolean;
}

/** A relative position between two trigger centers. */
export interface Offset {
  horizontal: number;
  vertical: number;
}

/** A physical side of the anchor. */
export type PhysicalSide = 'top' | 'right' | 'bottom' | 'left';

// usePopupViewport.tsx:296-343.
/**
 * Returns the direction a popup moved, as space-separated tokens (`right down`, `left`, ``): each axis beyond 5 px
 * contributes its token.
 * @param offset The offset from the previous trigger's center to the new one's, or `null`.
 * @returns The direction, or `undefined` without an offset.
 */
export function getActivationDirection(offset: Offset | null): string | undefined {
  if (!offset) {
    return undefined;
  }
  return `${withTolerance(offset.horizontal, 'right', 'left')} ${withTolerance(offset.vertical, 'down', 'up')}`;
}

function withTolerance(value: number, positive: string, negative: string): string {
  if (value > 5) {
    return positive;
  }
  return value < -5 ? negative : '';
}

/**
 * Calculates the offset between the centers of two elements.
 * @param from The previous trigger.
 * @param to The new trigger.
 * @returns The horizontal and vertical offset from `from`'s center to `to`'s.
 */
export function calculateRelativePosition(from: Element, to: Element): Offset {
  const fromRect = from.getBoundingClientRect();
  const toRect = to.getBoundingClientRect();
  return {
    horizontal: toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2),
    vertical: toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2),
  };
}

// usePopupAutoResize.ts:156-173: the popup grows away from the anchor, so it is pinned to the edge facing it.
/**
 * Returns the anchoring styles of a popup on a physical side: pinned to the bottom when above the anchor, to the right
 * when left of it.
 * @param side The physical side.
 * @returns The declarations, empty for the bottom and right sides.
 */
export function getPopupAnchoringStyles(side: PhysicalSide): Record<string, string> {
  const top = side === 'top';
  const left = side === 'left';
  if (!top && !left) {
    return {};
  }
  return { position: 'absolute', [top ? 'bottom' : 'top']: '0', [left ? 'right' : 'left']: '0' };
}

// InternalBackdrop.tsx:13-16: the cut-out polygon and the cut at insertion live in `dom` (issue 363), so the `interactions`
// module installs the observer too.
export { cutoutPolygon };

// useAnchoredPopupScrollLock.ts:6-10: up to 20 px of total gutter still counts as full width.
/**
 * Determines whether a touch-opened popup is wide enough to lock the page's scroll.
 * @param viewportWidth The document element's client width.
 * @param popupWidth The positioner's offset width.
 * @returns `true` when both are positive and the popup leaves at most 20 px.
 */
export function touchOpenLocksScroll(viewportWidth: number, popupWidth: number): boolean {
  return viewportWidth > 0 && popupWidth > 0 && popupWidth >= viewportWidth - 20;
}

// A popup part's element: one that renders `data-open` or `data-closed`, or that C# marked because a consumer attribute
// overrides its open state (ADR 04 Amendments 2026-12-03).
const PART_STATE_SELECTOR = `[data-open],[data-closed],[${OVERRIDDEN_MARKER}]`;

const COMPOSITE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
const PREVIOUS = 'data-previous';
const POPUP_OPEN = 'data-popup-open';
const CURRENT = 'data-current';
const STARTING = 'data-starting-style';
const ENDING = 'data-ending-style';
const DIRECTION = 'data-activation-direction';
const TRANSITIONING = 'data-transitioning';
// Issue 176 (audit F3, 2026-12-01): the attribute a Viewport names its session token in, C#'s `PopupMarkerAttributes.Viewport`.
const VIEWPORT_MARKER = 'data-iodine-viewport';

interface RoleHandle {
  update(options: PopupOptions, references: TwinReferences): void;
  dispose(): void;
}

/** The Viewport's role, which the module can attach when it loads, before C#'s attach adopts it. */
interface ViewportRole extends RoleHandle {
  /**
   * Binds the channel of C#'s attach to a role the module attached at its load: the role reports from then on, and C#'s
   * options replace the open state it read from the popup.
   * @param channel The channel of C#'s twin.
   */
  adopt(channel: TwinChannel): void;
}

// A symbol on the element, as every module's handle is kept: a repeated attach returns the live handle.
const attachedHandle = Symbol('iodine.popup.handle');
// Issue 176: the Viewport role the module attached at its load, until C#'s attach adopts it or its bound ends it.
const loadedViewport = Symbol('iodine.popup.loadedViewport');

interface LoadedViewport {
  readonly role: ViewportRole;
  /** Stops the role's bound (its session's close, its timer) before an adoption or a disposal. */
  readonly settle: () => void;
}

interface AttachedElement extends HTMLElement {
  [attachedHandle]?: TwinHandle;
  [loadedViewport]?: LoadedViewport;
}

/**
 * Attaches the module to a popup part's element in the role its options name.
 * @param elementOrId The part's element, or its id.
 * @param optionsJson The `PopupOptions` JSON.
 * @param twinReference The twin's object reference.
 * @param references The elements the options name by index, if any.
 * @param captures The capture ids C# sends: the element's first, then the references'.
 * @returns The handle with `update(optionsJson, references, captures)` and `dispose()`; the live handle when already attached.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  // ADR 04 Amendments 2026-10-28: a part inside a shadow root is revived as `null` and found by its capture id.
  const element = resolveElement(elementOrId, captures?.[0]) as AttachedElement;
  const existing = element[attachedHandle];
  if (existing) {
    return existing;
  }

  stopAttachingAtOpens();
  const channel = createTwinChannel(twinReference);
  const options = parseOptions<PopupOptions>(optionsJson);
  const releaseBackdropObserver = observeBackdropInsertions(ownerDocument(element));
  // Issue 176: the role the module attached at its load is adopted with what it saw since; C#'s attach of the element in
  // another role ends it.
  const loaded = element[loadedViewport];
  let adopted: ViewportRole | undefined;
  if (loaded !== undefined) {
    delete element[loadedViewport];
    loaded.settle();
    if (options.viewport) {
      loaded.role.adopt(channel);
      adopted = loaded.role;
    } else {
      loaded.role.dispose();
    }
  }
  const role: RoleHandle = options.viewport
    ? (adopted ?? attachViewport(element, options, channel))
    : options.positioner
      ? attachPositioner(element, options, channel)
      : options.trigger
        ? attachTrigger(element, options, channel, twinReference)
        : attachPopupElement(element, options);
  role.update(options, references);

  let disposed = false;
  const handle: TwinHandle = {
    update(nextOptionsJson, nextReferences) {
      if (!disposed) {
        role.update(parseOptions<PopupOptions>(nextOptionsJson), nextReferences);
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      delete element[attachedHandle];
      role.dispose();
      releaseBackdropObserver();
    },
  };
  element[attachedHandle] = handle;
  return disposeOnLost(channel, handle);
}

// An id resolves from the node's own root first (its shadow root, else its document), then from its document, as
// `composite` resolves its items (ADR 04 Amendments 2026-10-22 and 2026-10-26; track 5's early review item 8).
function findById(node: Node, id: string): Element | null {
  const scope = node.getRootNode();
  return (isShadowRoot(scope) ? scope.getElementById(id) : null) ?? ownerDocument(node).getElementById(id);
}

// ---------------------------------------------------------------------------------------------------------------
// The Viewport
// ---------------------------------------------------------------------------------------------------------------

function attachViewport(viewport: HTMLElement, initial: PopupOptions, initialChannel: TwinChannel | null): ViewportRole {
  let options: PopupViewportOptions = initial.viewport ?? {};
  // Issue 176 (audit F3, 2026-12-01): `null` while the role is the one the module attached at its load, until C#'s attach
  // adopts it.
  let channel = initialChannel;
  // Whether the next update is the adopting attach's.
  let adopting = false;
  // Whether a measurement was skipped because the portal still held the popup hidden; a `ResizeObserver` then waits for
  // the popup's box.
  let revealPending = false;
  let revealObserver: ResizeObserver | null = null;
  const doc = ownerDocument(viewport);
  const popup = viewport.parentElement?.closest<HTMLElement>(PART_STATE_SELECTOR) ?? null;
  const positioner = popup?.parentElement?.closest<HTMLElement>(PART_STATE_SELECTOR) ?? null;
  const popupLayer = popup === null ? null : styleWriter(popup).layer('auto-resize');
  const positionerLayer = positioner === null ? null : styleWriter(positioner).layer('auto-resize');
  const choreography = createFrameSlot();
  const resizeFrame = createFrameSlot();
  let currentContainer = findCurrent(viewport);
  let previousContainer: HTMLElement | null = null;
  let previousTrigger: Element | null = null;
  let lastHandledTrigger: Element | null = null;
  // Issue 176: the content a remount replaced while the session's reference was still the previous trigger, kept until
  // the reference follows and the morph starts from it.
  let keptContent: HTMLElement | null = null;
  // The popup's size before the remount that kept the content, which the late morph's previous container takes (audit F3).
  let keptSize: Dimensions | null = null;
  let cleanup: AbortController | null = null;
  let resizeCleanup: AbortController | null = null;
  let committed: Dimensions | null = null;
  let anchoring: Record<string, string> = {};
  let direction: string | null = null;
  let reported: PopupViewportReport | null = null;
  let contentVersion = options.contentVersion ?? 0;
  let placementPending = false;
  // A side change that landed while a morph ran, measured at the morph's cleanup.
  let measureAfterMorph = false;
  // Issue 142: whether the running morph has been measured since it started (its previous container sized).
  let morphMeasured = false;
  let disposed = false;
  const currentWatcher = createAnimationsWatcher(() => currentContainer, true);
  const popupWatcher: AnimationsWatcher = createAnimationsWatcher(popup, true);

  // The open state is the popup's rendered one, which C# renders in the batch that opens or closes it. ADR 04 Amendments 2026-12-24, "a kept
  // popup that opens again": on Server the update that carries it comes a round trip later, and the next trigger can be active by then.
  const isOpen = (): boolean => (popup === null ? channel !== null && options.open === true : isPartOpen(popup));
  // The open state the last batch or update was handled with.
  let handledOpen = isOpen();

  // Nothing is reported before the adoption; the adopting update reports the state then.
  const report = () => {
    if (channel === null) {
      return;
    }
    const next: PopupViewportReport = { activationDirection: direction, transitioning: previousContainer !== null };
    if (reported === null || reported.activationDirection !== next.activationDirection || reported.transitioning !== next.transitioning) {
      reported = next;
      channel.report(VIEWPORT_REPORT, next);
    }
  };

  // The active trigger is the `interactions` session's reference element, acquired by the token as `positioning` does
  // (design point 13.13 of M4 track 6, settled by the orchestrator 2026-10-28, ADR 04 Amendments 2026-10-28): every
  // family's trigger, including Tooltip's and PreviewCard's, which render no aria-controls (usePopupViewport reads the
  // store's activeTriggerElement).
  let session: InteractionSession | null = null;
  let sessionToken: string | null = null;
  const useSession = (token: string | null): void => {
    if (token === sessionToken) {
      return;
    }
    unsubscribeReference?.();
    unsubscribeReference = null;
    if (session !== null) {
      releaseSession(session);
    }
    sessionToken = token;
    session = token === null ? null : acquireSession(token);
    unsubscribeReference = session?.subscribePositionReference?.(() => onReferenceMove()) ?? null;
  };
  const findTrigger = (): Element | null => session?.domReferenceElement ?? null;
  // Issue 176: on Server the Viewport's handle can attach after the session's reference has moved to a new trigger whose
  // content C# has not rendered yet; the trigger the shown content belongs to is the one C# still renders open.
  const findRenderedTrigger = (): Element | null => {
    for (const element of session?.triggerElements?.elements() ?? []) {
      if (element.hasAttribute(POPUP_OPEN)) {
        return element;
      }
    }
    return findTrigger();
  };

  // usePopupViewport.tsx:122-156: the starting-style choreography, then the previous container leaves once the current
  // container's animations finish. Re-run when the current container remounts mid-transition.
  const runChoreography = () => {
    cleanup?.abort();
    const current = currentContainer;
    const previous = previousContainer;
    if (current === null || previous === null) {
      return;
    }
    current.setAttribute(STARTING, '');
    previous.removeAttribute(ENDING);
    choreography.request(() => {
      current.removeAttribute(STARTING);
      // Issue 176 (PSH-ANI-09/10): the previous container's style is resolved before its ending style, so its exit runs
      // as a transition in whatever frame it was inserted. A remount's measurement resolves it under `display: none`,
      // from which no transition starts; on Server under latency nothing else resolved it before this frame.
      void getComputedStyle(previous).opacity;
      previous.setAttribute(ENDING, '');
      const controller = new AbortController();
      cleanup = controller;
      currentWatcher.run(() => {
        if (controller.signal.aborted) {
          return;
        }
        previousContainer?.remove();
        previousContainer = null;
        viewport.removeAttribute(TRANSITIONING);
        report();
        if (measureAfterMorph) {
          measureAfterMorph = false;
          measure();
        }
      }, controller.signal);
    });
  };

  const startTransition = (removed: HTMLElement | null, from: Element, to: Element) => {
    const content = removed ?? currentContainer;
    if (content === null || currentContainer === null) {
      return;
    }
    const snapshot = doc.createElement('div');
    for (const child of Array.from(content.childNodes)) {
      snapshot.appendChild(child.cloneNode(true));
    }
    if (previousContainer === null) {
      previousContainer = doc.createElement('div');
      previousContainer.setAttribute(PREVIOUS, '');
      previousContainer.setAttribute('inert', '');
      previousContainer.style.position = 'absolute';
    }
    viewport.insertBefore(previousContainer, currentContainer);
    previousContainer.replaceChildren(...Array.from(snapshot.childNodes));
    morphMeasured = false;
    direction = getActivationDirection(calculateRelativePosition(from, to)) ?? null;
    if (direction === null) {
      viewport.removeAttribute(DIRECTION);
    } else {
      viewport.setAttribute(DIRECTION, direction);
    }
    viewport.setAttribute(TRANSITIONING, '');
    report();
    runChoreography();
  };

  const resetAnchoring = () => {
    for (const property of Object.keys(anchoring)) {
      popupLayer?.remove(property);
    }
    anchoring = {};
  };

  // The anchoring styles of the rendered side, from `positioning`'s reader.
  const applyAnchoring = () => {
    if (positioner === null || popupLayer === null) {
      return;
    }
    // Design point 3 (settled by the orchestrator 2026-10-28): the rendered physical side, from `positioning`'s reader. A
    // Positioner whose handle has not attached yet reads nothing; its first write re-measures (the side observer).
    const placement = readPlacement(positioner);
    placementPending = placement === null;
    const side = placement?.physicalSide ?? 'bottom';
    resetAnchoring();
    anchoring = getPopupAnchoringStyles(side);
    for (const [property, value] of Object.entries(anchoring)) {
      popupLayer.set(property, value);
    }
  };

  // The popup's first box after a measurement skipped while hidden; jsdom and old engines without the observer measure at the
  // next update instead.
  const watchReveal = () => {
    if (revealObserver !== null || popup === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (disposed || !revealPending || isHiddenByAncestor(popup)) {
        return;
      }
      observer.disconnect();
      revealObserver = null;
      measure();
    });
    revealObserver = observer;
    observer.observe(popup);
  };

  // One measurement; its own writes on the positioner are not the positioning handle's, so the side observer drops them.
  const measure = () => {
    measureNow();
    morphMeasured = previousContainer !== null;
    sideObserver.takeRecords();
  };

  // usePopupAutoResize.ts:42-121.
  const measureNow = () => {
    resizeCleanup?.abort();
    resizeFrame.cancel();
    if (!isOpen()) {
      committed = null;
      return;
    }
    if (popup === null || positioner === null || popupLayer === null || positionerLayer === null) {
      return;
    }
    // Issue 176: the role attaches before the portal's move, in the portal's hidden node; it measures once the move shows the
    // popup, as C#'s attach after the move did.
    revealPending = isHiddenByAncestor(popup);
    if (revealPending) {
      watchReveal();
      return;
    }

    applyAnchoring();
    setSize(popupLayer, '--popup', 'auto');

    const restore = [
      override(popup, 'position', 'static'),
      override(popup, 'transform', 'none'),
      override(popup, 'scale', '1'),
      override(positioner, '--available-width', 'max-content'),
      override(positioner, '--available-height', 'max-content'),
    ];
    const restoreMeasureLayout = [
      currentContainer === null ? null : override(currentContainer, 'animation', 'none'),
      currentContainer === null ? null : override(currentContainer, 'transition', 'none'),
      previousContainer === null ? null : override(previousContainer, 'display', 'none'),
    ];
    const restoreAll = () => {
      for (const undo of [...restore, ...restoreMeasureLayout]) {
        undo?.();
      }
    };

    setSize(positionerLayer, '--positioner', 'max-content');
    const next = getCssDimensions(popup);
    const previous = committed;
    committed = next;
    if (previous === null) {
      setSize(positionerLayer, '--positioner', next);
      restoreAll();
      return;
    }

    setSize(popupLayer, '--popup', previous);
    restoreAll();
    if (previousContainer !== null) {
      previousContainer.style.setProperty('--popup-width', `${previous.width}px`);
      previousContainer.style.setProperty('--popup-height', `${previous.height}px`);
    }
    setSize(positionerLayer, '--positioner', next);
    const controller = new AbortController();
    resizeCleanup = controller;
    resizeFrame.request(() => {
      setSize(popupLayer, '--popup', next);
      popupWatcher.run(() => {
        if (!controller.signal.aborted) {
          setSize(popupLayer, '--popup', 'auto');
        }
      }, controller.signal);
    });
  };

  // One applied batch: the remounted current container, a move between triggers, the measurement.
  const process = (removed: HTMLElement | null, remounted: boolean) => {
    currentContainer = findCurrent(viewport);
    const open = isOpen();
    handledOpen = open;
    if (!open) {
      lastHandledTrigger = null;
    }
    const trigger = open ? findTrigger() : null;
    if (open && trigger !== null && previousTrigger !== null && trigger !== previousTrigger && lastHandledTrigger !== trigger) {
      lastHandledTrigger = trigger;
      // Audit F3 (2026-12-01): a morph from kept content resizes the popup from its size before the remount that kept it.
      if (removed === null && keptContent !== null && keptSize !== null) {
        committed = keptSize;
      }
      startTransition(removed ?? keptContent, previousTrigger, trigger);
      keptContent = null;
      keptSize = null;
    } else if (
      open &&
      removed !== null &&
      keptContent === null &&
      previousTrigger !== null &&
      !previousTrigger.hasAttribute(POPUP_OPEN)
    ) {
      // Issue 176 (PSH-STA-30, PSH-ANI-09/10; ADR 04 Amendments 2026-11-19, chosen by the user): on Server the batch that
      // moved the active trigger off the previous one (its `data-popup-open` gone) and remounted the content can land
      // before the session's reference follows; the replaced content is kept for the morph the reference's move starts.
      // Issue 142: checked before the lagging payload, since a hand-off during a running morph is such a batch too (its
      // payload now lands with it); a running morph's previous container stays first until the reference moves.
      keptContent = removed;
      keptSize = committed;
      if (remounted && previousContainer !== null && currentContainer !== null) {
        viewport.insertBefore(previousContainer, currentContainer);
      }
    } else if (remounted && previousContainer !== null) {
      // A lagging payload remounted the current container mid-transition: keep the previous one first, re-run the
      // choreography on the new container.
      viewport.insertBefore(previousContainer, currentContainer);
      runChoreography();
    }
    if (!open) {
      keptContent = null;
      keptSize = null;
    }
    // The popup has just opened: the session's reference can already be the trigger after the one the shown content belongs to.
    previousTrigger = open ? (previousTrigger === null ? findRenderedTrigger() : trigger) : null;
    if (remounted) {
      measure();
    }
  };

  const onMutations = (records: MutationRecord[]) => {
    if (disposed) {
      return;
    }
    let removed: HTMLElement | null = null;
    let remounted = false;
    for (const record of records) {
      for (const node of Array.from(record.removedNodes)) {
        if (node instanceof HTMLElement && node.hasAttribute(CURRENT) && removed === null) {
          removed = node;
        }
      }
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof HTMLElement && node.hasAttribute(CURRENT)) {
          remounted = true;
        }
      }
    }
    if (removed !== null || remounted) {
      process(removed, remounted);
    }
  };
  const observer = new MutationObserver(onMutations);
  observer.observe(viewport, { childList: true });
  const openObserver = new MutationObserver(() => {
    if (!disposed && attached && isOpen() !== handledOpen) {
      process(null, false);
      measure();
    }
  });
  if (popup !== null) {
    openObserver.observe(popup, { attributes: true });
  }

  // Issue 176: the session's reference moving after the remount (ADR 04 Amendments 2026-10-28's design point 13.13 kept,
  // 2026-11-19): the morph starts once, from the previous trigger, with the kept content. A move with nothing kept (a
  // hand-off before its commit, a canceled request's fallback) or while closed starts nothing.
  let unsubscribeReference: (() => void) | null = null;
  const onReferenceMove = () => {
    if (!disposed && isOpen() && keptContent !== null) {
      process(null, false);
      // Audit F3 (2026-12-01): the morph the move started is measured at once, as a morph the batch started is: its previous
      // container takes the popup's size from before the remount and the popup resizes from it. C#'s next update can land
      // after the morph has finished (on Server about a round trip after the batch), and before the adoption none follows.
      // The content version's update then defers to the morph's cleanup (issue 142's rule).
      if (previousContainer !== null && !morphMeasured) {
        measure();
      }
    }
  };

  // A flip of the side re-anchors the popup (the anchoring styles follow the side, usePopupAutoResize's effect), and so
  // does the positioning handle's first write when the reader had nothing yet.
  // Gap 19's residual (M4 track 6, settled by the orchestrator 2026-10-29, option (i')): a side change that lands while a
  // morph runs re-anchors at once, a plain style write, and is measured at the morph's cleanup. The flip lands after the
  // morph started on both modes (on Server it comes in the Positioner's update, a message after the content batch), and
  // the measurement's overrides on the containers would cut the morph short; the measurement does not change with the
  // side, and Base UI resolves the side in the switching commit, before the morph runs.
  const sideObserver = new MutationObserver((records) => {
    if (!disposed && records.some((record) => record.attributeName === 'data-side' || placementPending)) {
      if (previousContainer !== null) {
        applyAnchoring();
        measureAfterMorph = true;
        return;
      }
      measure();
    }
  });
  if (positioner !== null) {
    sideObserver.observe(positioner, { attributes: true, attributeFilter: ['data-side', 'style'] });
  }

  let attached = false;
  return {
    update(next) {
      useSession(next.sessionToken ?? null);
      // On WebAssembly C#'s after-render update runs in the task that applied the render batch, before the observer's
      // microtask: the removed `[data-current]` is only in the pending records, so they are handled first.
      const pending = observer.takeRecords();
      if (pending.length > 0) {
        onMutations(pending);
      }
      options = next.viewport ?? {};
      const version = options.contentVersion ?? 0;
      if (!attached) {
        attached = true;
        handledOpen = isOpen();
        previousTrigger = handledOpen ? findRenderedTrigger() : null;
        measure();
        report();
        return;
      }
      if (adopting) {
        // Issue 176: the role the module attached at its load keeps what it saw since: the trigger, a running morph, its
        // measurement; it catches up with C#'s options and reports its state.
        adopting = false;
        contentVersion = version;
        process(null, false);
        if (committed === null || revealPending) {
          measure();
        }
        report();
        return;
      }
      const openChanged = isOpen() !== handledOpen;
      if (version !== contentVersion || openChanged) {
        contentVersion = version;
        process(null, false);
        if (previousContainer !== null && morphMeasured && !openChanged) {
          // Issue 142: a content version that lands while a morph runs that was already measured (a lagging payload's
          // remount measured in its own task; on Server C#'s update can follow the frame that started the remounted
          // container's transition) is measured at the morph's cleanup, as gap 19's side change: the measurement's
          // overrides on the containers would cancel the running transitions. A morph not yet measured (one this update
          // starts from kept content; the reference's move measures the one it starts, audit F3) is measured now, which
          // sizes its previous container.
          measureAfterMorph = true;
          return;
        }
        measure();
        return;
      }
      process(null, false);
    },
    adopt(adopted) {
      channel = adopted;
      adopting = true;
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      openObserver.disconnect();
      sideObserver.disconnect();
      revealObserver?.disconnect();
      revealObserver = null;
      cleanup?.abort();
      resizeCleanup?.abort();
      choreography.cancel();
      resizeFrame.cancel();
      currentWatcher.cancel();
      popupWatcher.cancel();
      previousContainer?.remove();
      previousContainer = null;
      popupLayer?.clear();
      positionerLayer?.clear();
      viewport.removeAttribute(TRANSITIONING);
      useSession(null);
    },
  };
}

// Issue 176: whether an ancestor of the element, or the element, is `display: none`, as the portal's node is until it moves.
function isHiddenByAncestor(element: HTMLElement): boolean {
  const view = ownerWindow(element);
  for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
    if (view.getComputedStyle(node).display === 'none') {
      return true;
    }
  }
  return false;
}

function findCurrent(viewport: HTMLElement): HTMLElement | null {
  for (const child of Array.from(viewport.children)) {
    if (child instanceof HTMLElement && child.hasAttribute(CURRENT)) {
      return child;
    }
  }
  return null;
}

function setSize(layer: StyleLayer, prefix: '--popup' | '--positioner', size: Dimensions | 'auto' | 'max-content'): void {
  const width = typeof size === 'string' ? size : `${size.width}px`;
  const height = typeof size === 'string' ? size : `${size.height}px`;
  layer.set(`${prefix}-width`, width);
  layer.set(`${prefix}-height`, height);
}

// usePopupAutoResize.ts:175-182: a measurement override, restored to the exact previous value and priority.
function override(element: HTMLElement, property: string, value: string): () => void {
  const previous = element.style.getPropertyValue(property);
  const priority = element.style.getPropertyPriority(property);
  element.style.setProperty(property, value);
  return () => {
    if (previous === '') {
      element.style.removeProperty(property);
    } else {
      element.style.setProperty(property, previous, priority);
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The Positioner
// ---------------------------------------------------------------------------------------------------------------

function attachPositioner(positioner: HTMLElement, initial: PopupOptions, channel: TwinChannel): RoleHandle {
  let options: PopupPositionerOptions = initial.positioner ?? {};
  const doc = ownerDocument(positioner);
  const win = ownerWindow(positioner);
  const watcher = createAnimationsWatcher(positioner);
  let switching: AbortController | null = null;
  let releaseLock: (() => void) | null = null;
  let lockedTrigger: Element | null = null;
  let backdrop: HTMLElement | null = null;
  let backdropLayer: StyleLayer | null = null;
  let disposed = false;
  let attached = false;

  const trigger = (): Element | null => (options.activeTriggerId ? findById(positioner, options.activeTriggerId) : null);

  // The named cut-out element (a Menubar's), looked up in the positioner's own root first, as the trigger is.
  const cutoutElement = (): HTMLElement | null => {
    const id = options.cutoutElementId;
    if (id == null || id === '') {
      return null;
    }
    const root = positioner.getRootNode();
    return (root instanceof ShadowRoot ? (root.getElementById(id) as HTMLElement | null) : null) ?? doc.getElementById(id);
  };

  // InternalBackdrop.tsx:13-16: the backdrop is the positioner's previous sibling, found by position. Issue 237: a focus
  // manager releasing its outside marking removes the backdrop's `data-base-ui-inert` until the next marking restores it
  // (markOthers.ts:160-170), so the backdrop already cut stays the backdrop while it is still the previous sibling.
  const cut = () => {
    const sibling = positioner.previousElementSibling;
    const next = sibling instanceof HTMLElement && (sibling === backdrop || sibling.hasAttribute('data-base-ui-inert')) ? sibling : null;
    if (next !== backdrop) {
      backdropLayer?.clear();
      backdrop = next;
      backdropLayer = next === null ? null : styleWriter(next).layer('positioning-measured');
    }
    if (backdropLayer === null) {
      return;
    }
    const anchor = options.cutout === false ? null : (cutoutElement() ?? trigger());
    if (anchor === null) {
      backdropLayer.remove('clip-path');
      return;
    }
    backdropLayer.set('clip-path', cutoutPolygon(anchor.getBoundingClientRect()));
  };

  // useAnchoredPopupScrollLock.ts: a touch open locks only a popup that spans the viewport's width.
  const lock = () => {
    const enabled = options.scrollLock === true;
    const wanted = enabled && (options.touchOpen !== true || touchOpenLocksScroll(doc.documentElement.clientWidth, positioner.offsetWidth));
    const reference = trigger();
    if (releaseLock !== null && (!wanted || reference !== lockedTrigger)) {
      releaseLock();
      releaseLock = null;
      lockedTrigger = null;
    }
    if (wanted && releaseLock === null) {
      lockedTrigger = reference;
      releaseLock = acquireScrollLock(reference);
    }
  };

  // useTriggerSwitchTransition.ts: a move between triggers while open reports once the positioner's animations finish.
  const watchSwitch = (previousId: string | null | undefined) => {
    if (options.watchTriggerChange !== true) {
      switching?.abort();
      switching = null;
      return;
    }
    if (!previousId || !options.activeTriggerId || previousId === options.activeTriggerId) {
      return;
    }
    switching?.abort();
    const controller = new AbortController();
    switching = controller;
    watcher.run(() => {
      if (!controller.signal.aborted) {
        channel.report(TRIGGER_CHANGE_REPORT, {});
      }
    }, controller.signal);
  };

  const styleObserver = new MutationObserver(() => {
    if (!disposed) {
      cut();
    }
  });
  styleObserver.observe(positioner, { attributes: true, attributeFilter: ['style'] });
  const siblingObserver = new MutationObserver(() => {
    if (!disposed) {
      cut();
    }
  });
  if (positioner.parentNode !== null) {
    siblingObserver.observe(positioner.parentNode, { childList: true });
  }
  const onScrollOrResize = () => {
    if (!disposed) {
      cut();
    }
  };
  win.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
  win.addEventListener('resize', onScrollOrResize);

  return {
    update(next) {
      const previousId = options.activeTriggerId;
      options = next.positioner ?? {};
      cut();
      lock();
      if (attached) {
        watchSwitch(previousId);
      }
      attached = true;
    },
    dispose() {
      disposed = true;
      styleObserver.disconnect();
      siblingObserver.disconnect();
      win.removeEventListener('scroll', onScrollOrResize, { capture: true });
      win.removeEventListener('resize', onScrollOrResize);
      switching?.abort();
      watcher.cancel();
      backdropLayer?.clear();
      releaseLock?.();
      releaseLock = null;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The Popup
// ---------------------------------------------------------------------------------------------------------------

function attachPopupElement(popup: HTMLElement, initial: PopupOptions): RoleHandle {
  let options: PopupElementOptions = initial.popup ?? {};

  // PopoverPopup.tsx:96-100, DialogPopup.tsx:82-86: the composite keys never reach the composite handlers around the popup
  // (no preventDefault). React's stop hides them from the handlers above the popup only, so the port marks the keydown for
  // those (dom's stopCompositeKeyAt; the Dialog audit's F1, 2026-12-01) and lets it reach the document, where Blazor's
  // dispatcher and the modules of the parts inside the popup listen.
  const onKeyDown = (event: KeyboardEvent) => {
    if (options.stopCompositeKeys === true && COMPOSITE_KEYS.has(event.key)) {
      stopCompositeKeyAt(event, popup);
    }
  };
  popup.addEventListener('keydown', onKeyDown);

  return {
    update(next) {
      options = next.popup ?? {};
    },
    dispose() {
      popup.removeEventListener('keydown', onKeyDown);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The Trigger
// ---------------------------------------------------------------------------------------------------------------

const FOCUS_GUARD = 'data-base-ui-focus-guard';

// Design point 5 of M4 track 5 (settled by the orchestrator 2026-10-28); useTriggerFocusGuards.ts, FocusGuard.tsx. C#
// renders the guards beside the trigger while it owns the open popup outside focus-manager-modal mode; the module listens
// on them. A focused guard names itself as the close's trigger (interactions' `nameRelayTrigger`, design point 4's
// sub-point), then: on WebAssembly it hands the guard over and asks `guard`, inside which C# closes the popup, and focuses
// the tabbable beside the trigger; on Server it focuses at once and reports. Tab onto the focus target from outside the
// popup moves into the popup's content instead.
function attachTrigger(trigger: HTMLElement, initial: PopupOptions, channel: TwinChannel, twinReference: DotNetTwin): RoleHandle {
  let options: PopupTriggerOptions = initial.trigger ?? {};
  let sessionToken = initial.sessionToken ?? null;
  let guards: (HTMLElement | null)[] = [null, null];
  // The review of 2026-12-03 (ADR 04 Amendments 2026-12-03): Base UI's guard close commits in `flushSync`, before the popup's
  // initial focus runs. On Server it is a report, so it claims the session's close until C# answers: the session's relay
  // of a committed close clears the claim, and the trigger's `answered` releases it for one the consumer canceled. The
  // focus manager holds its initial focus while the claim stands.
  let answered = options.answered ?? 0;
  // The guard closes sent on Server; the claim stands while one is unanswered (the final review: one claim for all).
  let sent = answered;
  let releaseClaim: ((committed?: boolean) => void) | null = null;
  const swapped = new WeakSet<Element>();

  const guardAt = (node: Element | null): HTMLElement | null => (node instanceof HTMLElement && node.hasAttribute(FOCUS_GUARD) ? node : null);

  const positioner = (): HTMLElement | null => {
    const popup = options.popupId ? findById(trigger, options.popupId) : null;
    return popup?.parentElement ?? null;
  };

  // The guards a close unmounts: the trigger's own, and the portal's outside guards around its owner (the element whose
  // aria-owns names the portal node around the positioner) and the placeholder the portal leaves after it.
  const closingGuards = (): HTMLElement[] => {
    const closing = guards.filter((element): element is HTMLElement => element !== null);
    for (let node = positioner()?.parentElement ?? null; node !== null; node = node.parentElement) {
      const owner = node.id ? node.ownerDocument.querySelector(`[aria-owns="${CSS.escape(node.id)}"]`) : null;
      if (owner !== null) {
        const placeholder = owner.nextElementSibling;
        for (const sibling of [owner.previousElementSibling, placeholder, placeholder?.nextElementSibling ?? null]) {
          const guard = guardAt(sibling);
          if (guard !== null && guard.getAttribute('data-type') === 'outside') {
            closing.push(guard);
          }
        }
        break;
      }
    }
    return closing;
  };

  // useTriggerFocusGuards.ts:42-58: the destination is resolved after the close, from the trigger if the guard left. On
  // WebAssembly the close commits inside the decision; on Server it lands after a round trip, so the destination is
  // resolved as the closed document would give it: from the trigger, with the guards the close unmounts out of the tab
  // order for the lookup only (else the next one takes focus and bounces it back into the popup).
  const closeAndFocus = (event: FocusEvent, guard: HTMLElement, name: 'before' | 'after', direction: 1 | -1): void => {
    const session = sessionToken ? getSession(sessionToken) : undefined;
    if (session) {
      nameRelayTrigger(session, guard);
    }
    if (channel.synchronous) {
      twinReference.invokeMethod<void>(GUARD_HANDOVER, JSON.stringify({ guard: name }));
      channel.decide(GUARD_POINT, event, 'run');
      getTabbableNearElement(guard.isConnected ? guard : trigger, direction, positioner())?.focus();
      return;
    }
    const closing = closingGuards().map((element) => [element, element.getAttribute('tabindex')] as const);
    let destination: ReturnType<typeof getTabbableNearElement>;
    try {
      for (const [element] of closing) {
        element.setAttribute('tabindex', '-1');
      }
      destination = getTabbableNearElement(trigger, direction, positioner());
    } finally {
      for (const [element, tabIndex] of closing) {
        if (tabIndex === null) {
          element.removeAttribute('tabindex');
        } else {
          element.setAttribute('tabindex', tabIndex);
        }
      }
    }
    destination?.focus();
    if (session && answered >= sent) {
      releaseClaim?.();
      releaseClaim = claimSessionClose(session);
    }
    sent += 1;
    const delivery = channel.report(GUARD_REPORT, { guard: name, event: eventInfo(event) } satisfies PopupGuardFocus);
    if (session) {
      awaitSessionAnswer(session, channel, delivery);
      holdTabBackBehindLeave(session, activeElement(ownerDocument(trigger)), direction === 1);
    }
  };

  const runBefore = (event: FocusEvent, guard: HTMLElement): void => closeAndFocus(event, guard, 'before', -1);

  const runAfter = (event: FocusEvent, guard: HTMLElement): void => {
    const container = positioner();
    if (container !== null && isOutsideEvent(event, container)) {
      const inside = container.querySelector<HTMLElement>(`[${FOCUS_GUARD}]`);
      const popup = options.popupId ? findById(trigger, options.popupId) : null;
      // Issue 552 (ADR 04 Amendments 2026-12-20): the popup's focus manager may attach after this focus.
      if (inside !== null && popup !== null) {
        noteGuardFocus(popup, inside, guard);
      }
      inside?.focus();
      return;
    }
    closeAndFocus(event, guard, 'after', 1);
  };

  const onBefore = (event: FocusEvent): void => runBefore(event, event.currentTarget as HTMLElement);
  const onAfter = (event: FocusEvent): void => runAfter(event, event.currentTarget as HTMLElement);

  // Issue 552 (ADR 04 Amendments 2026-12-23): Base UI's guards render with their handlers. Here C# renders them before this
  // module has loaded on a page's first popup, so a Tab out of the trigger, or out of the popup, can stand on one no
  // listener has heard. It runs once C#'s call that brought the listeners is over.
  const runMissed = (): void => {
    const focused = activeElement(trigger.ownerDocument);
    const missed = guards.find((element) => element !== null && element === focused);
    if (!missed) {
      return;
    }
    queueMicrotask(() => {
      if (guards.includes(missed) && activeElement(trigger.ownerDocument) === missed) {
        (missed === guards[0] ? runBefore : runAfter)(new FocusEvent('focusin', { relatedTarget: guardFocusOrigin(missed) ?? trigger }), missed);
      }
    });
  };

  const sync = (): void => {
    const wanted = options.guards === true ? [guardAt(trigger.previousElementSibling), guardAt(trigger.nextElementSibling)] : [null, null];
    if (wanted[0] === guards[0] && wanted[1] === guards[1]) {
      return;
    }
    release();
    guards = wanted;
    // React's `onFocus` is `focusin`.
    guards[0]?.addEventListener('focusin', onBefore);
    guards[1]?.addEventListener('focusin', onAfter);
    for (const element of guards) {
      if (element !== null) {
        hearTriggerGuard(element);
      }
      // FocusGuard.tsx:16-24: VoiceOver's virtual cursor fires focus only on a WebKit `role="button"` element.
      if (element !== null && !swapped.has(element) && platform.screenReader.voiceOver && platform.engine.webkit) {
        swapped.add(element);
        element.setAttribute('role', 'button');
        element.removeAttribute('aria-hidden');
      }
    }
    runMissed();
  };

  const release = (): void => {
    guards[0]?.removeEventListener('focusin', onBefore);
    guards[1]?.removeEventListener('focusin', onAfter);
  };

  return {
    update(next) {
      options = next.trigger ?? {};
      sessionToken = next.sessionToken ?? null;
      if ((options.answered ?? 0) !== answered) {
        answered = options.answered ?? 0;
        // A committed close keeps the claim until the session's relay brings the closed state, which clears it (the answer
        // can reach the page before the closing render); the last canceled one releases it. So does one that found the popup
        // closed already, as nothing is relayed then (ADR 04 Amendments 2026-12-29, "the keys behind a press that shows no popup yet").
        const closed = options.answeredClose === true;
        if (answered >= sent && !(closed && sessionToken !== null && getSession(sessionToken)?.open === true)) {
          releaseClaim?.(closed);
          releaseClaim = null;
        }
      }
      sync();
    },
    dispose() {
      release();
      releaseClaim?.();
      releaseClaim = null;
      guards = [null, null];
    },
  };
}


// ---------------------------------------------------------------------------------------------------------------
// The Viewport attached at the module's load
// ---------------------------------------------------------------------------------------------------------------

// Issue 176 (audit F3, 2026-12-01; ADR 04 Amendments 2026-12-01): C# attaches the Viewport's role at its first after-render.
// On a page's first popup that attach waits for this module's import, which the Viewport starts in the same after-render, so
// the Viewport is in the page before the module has loaded. When it loads, the module attaches the role to each Viewport
// already in the page, from the session the Viewport names in `data-iodine-viewport`, once: the module observes no
// document. C#'s attach adopts that role. A marked element is taken only inside a portal's node and a popup, for a live
// session one of whose triggers C# renders open, so a copied token outside a popup gets nothing. A role no C# attach
// adopts ends when its session closes, when C# attaches its element in another role, or after its bound.

/** The longest a role the module attached at its load waits for C#'s attach before it ends. */
export const INSERTED_VIEWPORT_BOUND_MS = 10_000;

const PORTAL_NODE = 'data-base-ui-portal';

function hasOpenTrigger(session: InteractionSession): boolean {
  for (const trigger of session.triggerElements?.elements() ?? []) {
    if (trigger.hasAttribute(POPUP_OPEN)) {
      return true;
    }
  }
  return session.domReferenceElement?.hasAttribute(POPUP_OPEN) === true;
}

function attachLoadedViewport(element: AttachedElement): void {
  if (element[attachedHandle] !== undefined || element[loadedViewport] !== undefined) {
    return;
  }
  const token = element.getAttribute(VIEWPORT_MARKER);
  const session = token === null || token === '' ? undefined : getSession(token);
  const popup = element.parentElement?.closest(PART_STATE_SELECTOR) ?? null;
  const portal = popup?.closest(`[${PORTAL_NODE}]`) ?? null;
  if (token === null || session === undefined || portal === null || !hasOpenTrigger(session)) {
    return;
  }
  const options: PopupOptions = { sessionToken: token, viewport: {} };
  const role = attachViewport(element, options, null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const end = () => {
    if (element[loadedViewport]?.role === role) {
      delete element[loadedViewport];
      settle();
      role.dispose();
    }
  };
  const onOpenChange = (details: { open?: boolean } | undefined) => {
    if (details?.open === false) {
      end();
    }
  };
  const settle = () => {
    session.events.off('openchange', onOpenChange);
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  element[loadedViewport] = { role, settle };
  session.events.on('openchange', onOpenChange);
  timer = setTimeout(end, INSERTED_VIEWPORT_BOUND_MS);
  role.update(options, undefined);
}

/** @returns The tokens of the sessions whose Viewport is in the page. */
function attachLoadedViewports(): Set<string | null> {
  const viewports = [...document.querySelectorAll<HTMLElement>(`[${VIEWPORT_MARKER}]`)];
  viewports.forEach(attachLoadedViewport);
  return new Set(viewports.map((viewport) => viewport.getAttribute(VIEWPORT_MARKER)));
}

// ADR 04 Amendments 2026-12-25, "a page's first popup finds its scripts loaded": a page that fetched the module before its first popup has no
// Viewport yet when it loads, and C#'s first import still takes a round trip on Server. Until C# attaches a first time, each open looks for
// one: C#'s commit of an open can reach the page ahead of its render, so once a frame until the popup is there, for about a second at most.
const OPENING_FRAMES = 60;
const opening = new Map<InteractionSession, number>();
// Its own frame, not the shared scheduler's, where a press that waits for a frame would join one that is already due.
let openingFrame: number | null = null;

function lookForViewports(): void {
  cancelLook();
  const found = attachLoadedViewports();
  for (const [session, left] of opening) {
    if (left === 0 || !session.open || session.floatingElement !== null || found.has(session.token)) {
      opening.delete(session);
    } else {
      opening.set(session, left - 1);
    }
  }
  if (opening.size > 0) {
    openingFrame = requestAnimationFrame(lookForViewports);
  }
}

function cancelLook(): void {
  if (openingFrame !== null) {
    cancelAnimationFrame(openingFrame);
    openingFrame = null;
  }
}

const stopListeningToOpens = onSessionOpened((session) => {
  opening.set(session, OPENING_FRAMES);
  lookForViewports();
});

function stopAttachingAtOpens(): void {
  stopListeningToOpens();
  opening.clear();
  cancelLook();
}

// One query when the module loads.
if (typeof document !== 'undefined') {
  attachLoadedViewports();
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
