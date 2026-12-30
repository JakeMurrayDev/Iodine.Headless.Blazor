// The `interactions` mechanism module (ADR 04 §1's row: press-to-toggle, dismissal, focus-to-open, cursor anchoring,
// hover with safe polygon, delay group, floating tree; contract docs/architecture/floating-and-positioning.md §4.7,
// §4.9, §4.10, §5.3). ADR 04 Amendments 2026-10-27 (chosen by the user 2026-10-27): the token form of `attach` and the
// per-popup session, the open-change relay, the decision point `press`, the verdict `Prevent` at `escape`, every hover,
// rest, close, intent and group timer in JavaScript, and the sanctioned page-global state (the session map and the
// delay groups, js/CONTEXT.md).
// One handle per attaching part, by role (design point 2 of M4 track 3):
// - `session`: the elementless handle of a popup Root (the token form). It owns Base UI's root-store context (FLT-STR-03,
//   FLT-STR-05), applies the relay and emits `openchange` (FLT-STA-02/03), and listens on the document for Escape and
//   outside presses (FLT-DIS-*, FLT-KEY-*), asking `escape` on its twin.
// - `trigger`: a Trigger's element: click (`press`), reference press, hover, focus, cursor anchoring, nested tooltip
//   triggers and the hovered line.
// - `floating`: the floating element (a Positioner, or Dialog's Popup): the inside-press marks, the floating `keydown`,
//   the hover-floating leave; it publishes the tree node's context (FLT-STR-08).
// - `provider`: the elementless handle of a TooltipProvider: one delay group per provider token (FLT-ALG-23).
// Transcribed from Base UI v1.9.0, packages/react/src/floating-ui-react: components/FloatingRootStore.ts,
// FloatingTreeStore.ts, FloatingTree.tsx, FloatingDelayGroup.tsx; hooks/useClick.ts, useDismiss.ts, useFocus.ts,
// useClientPoint.ts, useHoverReferenceInteraction.ts, useHoverFloatingInteraction.ts, useHoverShared.ts,
// useHoverInteractionSharedState.ts; safePolygon.ts; utils/createEventEmitter.ts, event.ts, element.ts, nodes.ts.
import { classifyClick, dispatchClickWithModifiers, isButtonElement, isValidLinkElement, type InteractionType } from './button';
import { decide } from './decide';
import { activeElement, closest, contains, getElementAtPoint, getTarget, isElement, isHTMLElement, isIdleRepeat, isInConnectionDialog, isKeyless, isMouseWithinBounds, observeBackdropInsertions, ownerDocument, ownerWindow, PART_OPEN_SELECTOR, platform } from './dom';
import { hasEarlyInput, takeEarlyPress } from './early-press';
import { eventInfo, type EventInfo } from './event-info';
import { cancelFrame, requestFrame } from './transitions';
import {
  attachTarget,
  createTwinChannel,
  type Delivery,
  deliveryOf,
  disposeWithCircuit,
  type AttachTarget,
  parseOptions,
  type DotNetTwin,
  type TwinChannel,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  type TwinCaptures,
  keyedAttach,
} from './twin';

// ---------------------------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------------------------

/** The decision point a trigger handle asks before it requests the open value a press computes. */
export const PRESS_POINT = 'press';

/** The decision point a session asks before it closes on Escape. */
export const ESCAPE_POINT = 'escape';

/** The role literals of `InteractionsOptions`: which sub-record a handle reads. */
export type InteractionsRole = 'session' | 'trigger' | 'floating' | 'provider';

// FLT-ALG-28: Base UI's utils/constants.ts.
const TYPEABLE_SELECTOR = "input:not([type='hidden']):not([disabled]),[contenteditable]:not([contenteditable='false']),textarea:not([disabled])";
// tooltip/trigger/TooltipTriggerDataAttributes.ts:10, read by isTargetInsideEnabledTrigger.
const TRIGGER_DISABLED_ATTRIBUTE = 'data-trigger-disabled';

/** Marks a trigger whose press opens a popup that takes the focus: a Dialog's, a Popover's, a Menu's and a Select's (PSH-DOM-16). */
export const CLICK_TRIGGER_ATTRIBUTE = 'data-base-ui-click-trigger';

// ---------------------------------------------------------------------------------------------------------------
// The options (mirrors InteractionsOptions in C#)
// ---------------------------------------------------------------------------------------------------------------

// ADR 04 Amendments 2026-10-27
/**
 * The last committed open change, relayed by C# in `update`; mirrors the popup store's
 * relay record. The session emits `openchange` when `revision` moves.
 */
export interface OpenChangeRelay {
  revision: number;
  reason: string;
  eventKind?: string | null;
  eventType?: string | null;
  pointerType?: string | null;
  triggerId?: string | null;
  /** Whether the change is a close; absent for an open, also for one a controlled `Open` left closed. */
  closes?: boolean;
  /** The revision of a close C# committed before the open this relay carries, in the same batch; else absent. */
  coalescedCloseRevision?: number | null;
  /** The reason of that close. */
  coalescedCloseReason?: string | null;
}

// FLT-API-02
/** The press type an outside press is read as. */
export type PressType = 'intentional' | 'sloppy';

// FLT §6.4
/** The options of `useDismiss` on a session; `null` turns dismissal off. */
export interface DismissOptions {
  // FLT-KEY-01
  /** Whether Escape closes the popup; `true` when absent. */
  escapeKey?: boolean | null;
  // FLT-DIS-09
  /** Whether an outside press closes the popup; `true` when absent. */
  outsidePress?: boolean | null;
  // FLT-API-02
  /** The press type per pointer type; `sloppy` for both when absent. */
  outsidePressEvent?: { mouse?: PressType | null; touch?: PressType | null } | null;
  // FLT-API-01
  /** Whether Escape bubbles through the tree; `false` when absent. */
  bubblesEscapeKey?: boolean | null;
  // FLT-API-01
  /** Whether an outside press bubbles through the tree; `true` when absent. */
  bubblesOutsidePress?: boolean | null;
  /** Dialog's predicate: only a primary-button press dismisses. */
  primaryButtonOnly?: boolean | null;
  /** Dialog's predicate: only a single-touch press dismisses. */
  singleTouch?: boolean | null;
  /** Dialog's predicate: the ids of the popup's own backdrops, a press on which dismisses even though they lie outside. */
  ownBackdropIds?: string[] | null;
  /** Dialog's predicate: only the topmost open popup dismisses. */
  topmost?: boolean | null;
  // DLG-KEY-04 (useDialogRoot.ts:28,84; ADR 04 Amendments 2026-12-02).
  /**
   * Whether `escapeKey: false` is the topmost gate of a dialog with open nested dialogs, which the module lifts once every
   * open popup nested in this one has a close in flight, or had one when C# committed it after the gate was sent.
   */
  nestedEscapeGate?: boolean | null;
  // FLT-DIS-09's cross-menu branch (NavigationMenuList.tsx:54-65); M5 track 2.
  /** A selector matched from the press target outward: a press inside a match is not outside. */
  outsidePressExemptSelector?: string | null;
  // Combobox's exemptions (AriaCombobox.tsx:1396-1410; CMB-DIS-01); M5 track 2.
  /** The ids of the elements a press inside which is not outside (a combobox's Trigger, Clear, Chips and InputGroup). */
  outsidePressExemptIds?: string[] | null;
  // ContextMenu's grace (MenuRoot.tsx:200-201, 322-333, 500-512; CTX-DIS-01); M5 track 2.
  /** Milliseconds after an open during which outside presses are ignored, unless the open came from a `contextmenu`. */
  outsidePressGrace?: number | null;
}

/** The options of a `session` handle (a popup Root). */
export interface SessionRoleOptions {
  /** Whether the popup is open, as committed by C#. */
  open?: boolean | null;
  /** The id of the registered trigger the popup is anchored to. */
  activeTriggerId?: string | null;
  /** The token of the enclosing popup's session, from the cascade; `null` at the top level. */
  parentToken?: string | null;
  /** The popup element's id (Base UI's `floatingId`). */
  floatingId?: string | null;
  /** Whether the list shows without a popup (Combobox's `Inline`): the session is open, and no popup ever shows it. */
  inline?: boolean | null;
  /** Whether the popup has no focus manager, so an open moves no focus into it (NavigationMenu, Tooltip, PreviewCard). */
  keepsFocus?: boolean | null;
  // FLT-PTR-13
  /** Whether the popup is in its closing transition (`transitionStatus === 'ending'`). */
  ending?: boolean | null;
  /** Whether the popup is mounted (PreviewCard); its fall from `true` clears the hovered line. */
  mounted?: boolean | null;
  /** The number of requests C# answered, canceled ones included; a move re-arms a session that requested a close. */
  answered?: number | null;
  /**
   * The highest number a trigger handle gave a request the popup's store has run, committed or not, every lower number
   * included, which ends those requests' effective open state (ADR 04 Amendments 2026-12-01).
   */
  ran?: number | null;
  /** Dismissal; `null` turns it off. */
  dismiss?: DismissOptions | null;
}

// FLT §6.3
/** The options of `useClick` on a trigger; `null` turns it off. */
export interface ClickOptions {
  // FLT-PTR-02/03
  /** Which pointer event toggles; `click` when absent. */
  event?: 'click' | 'mousedown' | 'mousedown-only' | null;
  // FLT-PTR-05
  /** Whether a repeated press closes; `true` when absent. */
  toggle?: boolean | null;
  /**
   * Whether a repeated press closes only on the session's active trigger, read as the press's event begins: the trigger an
   * open C# has not answered names (a hover switch's pending anchor, a press in flight), else the committed one.
   * NavigationMenu's `toggle: isActiveItem` (NAV-PTR-05); `toggle` is not read with it.
   */
  toggleActive?: boolean | null;
  /**
   * Whether a mousedown makes its trigger the session's reference for the press, before its toggle is decided: Combobox's
   * trigger with the input outside the popup (ComboboxTrigger.tsx:196-199). The open leaves the reference the input, so a
   * click without a mousedown (a script's, a key's) keeps an open popup open.
   */
  takesReference?: boolean | null;
  /** Whether strictly mouse-like presses are dropped. */
  ignoreMouse?: boolean | null;
  // FLT-PTR-06
  /** Whether a press keeps a hover- or focus-opened popup open; `true` when absent. */
  stickIfOpen?: boolean | null;
  /** Whether `stickIfOpen` holds only within the patient-click window after a hover open (Popover). */
  patientClick?: boolean | null;
  // FLT-PTR-04
  /** The touch-only open deferral in milliseconds. */
  touchOpenDelay?: number | null;
  /** The reason of the request; `trigger-press` when absent. */
  reason?: 'trigger-press' | 'input-press' | null;
  // PSH-ALG-20 (useMixedToggleClickHandler.ts:12-43); M5 track 2.
  /** The action a `mousedown` takes elsewhere: the click after a `mousedown` that matches it (opening a closed popup, closing an open one) asks nothing. */
  mouseDownAction?: 'open' | 'close' | null;
}

// FLT §6.7; §6.9
/** The options of `useHoverReferenceInteraction` on a trigger; `null` turns it off. */
export interface HoverOptions {
  /** The open delay in milliseconds. */
  delayOpen?: number | null;
  /** The close delay in milliseconds. */
  delayClose?: number | null;
  // FLT-PTR-16
  /** The rest time before a hover opens. */
  restMs?: number | null;
  /** Whether the first `mousemove` also opens; `true` when absent. */
  move?: boolean | null;
  // FLT-PTR-11
  /** Whether only mouse-like pointers hover. */
  mouseOnly?: boolean | null;
  // FLT-ALG-15
  /** Whether leaving the trigger is judged by the safe polygon. */
  safePolygon?: boolean | null;
  // FLT-DOM-19
  /** The safe polygon's `blockPointerEvents`. */
  blockPointerEvents?: boolean | null;
  // FLT-PTR-18
  /** Whether a `mouseout` cancels a pending open. */
  guardStaleOpen?: boolean | null;
  /** Whether a nested tooltip trigger (`data-base-ui-tooltip-trigger`) vetoes the hover (Tooltip's `shouldOpen`). */
  nestedTooltipTriggers?: boolean | null;
  // FLT-ALG-23
  /** The provider token whose delay group the trigger belongs to. */
  delayGroupToken?: string | null;
  // NavigationMenu's `getScope` (NavigationMenuTrigger.tsx:511-517); M5 track 2.
  /** The selector of the trigger's nearest ancestor the pointer-events lock scopes to; the default scope when absent. */
  pointerEventsScopeSelector?: string | null;
  // NavigationMenu's own lock on `mouseenter` (NavigationMenuTrigger.tsx:594-615); M5 track 2.
  /** Whether entering the trigger locks pointer events while the floating element exists. */
  blockPointerEventsOnEnter?: boolean | null;
  // NavigationMenu's `getHandleCloseContext` (NavigationMenuTrigger.tsx:503-509, 812-845); M5 track 2.
  /** The floating element (by id) and tree node the safe polygon closes against when the popup has no positioner. */
  inlineCloseContext?: InlineCloseContextOptions | null;
  // A submenu trigger's `shouldOpen` with a delay (MenuSubmenuTrigger.tsx:193-197; MNU-STA-12); M5 track 6.
  /** Whether a hover opens only after a pointer move over the parent menu (its `allowMouseEnter`). */
  requireParentMouseEnter?: boolean | null;
  // A submenu trigger's hover gate (MenuSubmenuTrigger.tsx:177; MNU-STA-11); M5 track 6.
  /** Whether the hover is off while the session's `hoverEnabled` is off. */
  requireHoverEnabled?: boolean | null;
}

/** The inline close context of a trigger whose popup has no positioner (NavigationMenu's nested content). */
export interface InlineCloseContextOptions {
  /** The `id` of the floating element, such as a navigation menu's viewport. */
  floatingId: string;
  /** The session token of the tree node the close is judged for; the trigger's own when absent. */
  nodeToken?: string | null;
}

// FLT §6.5
/** The options of `useFocus` on a trigger; `null` turns it off. */
export interface FocusOptions {
  // FLT-FOC-01
  /** The open delay in milliseconds. */
  delay?: number | null;
}

// FLT §6.6
/** The options of `useClientPoint` on a trigger; `null` turns it off. */
export interface ClientPointOptions {
  // FLT-API-14
  /** The tracked axis; `both` when absent. */
  axis?: 'x' | 'y' | 'both' | null;
}

/** The options of a `trigger` handle. */
export interface TriggerRoleOptions {
  /** The trigger's id in the session's trigger map; the element's `id` when absent. */
  triggerId?: string | null;
  click?: ClickOptions | null;
  // FLT-PTR-30
  /** Whether a press on the trigger closes the open popup. */
  referencePress?: boolean | null;
  /** Whether a press on a closed popup's trigger cancels a pending hover open on the bus alone (Tooltip). */
  cancelPendingOpenOnPress?: boolean | null;
  hover?: HoverOptions | null;
  focus?: FocusOptions | null;
  clientPoint?: ClientPointOptions | null;
  /** Whether the trigger records the hovered line for the inline middleware (PreviewCard). */
  hoveredLine?: boolean | null;
  // MenuTrigger.tsx:121-171, 240-256; MenuRoot.tsx:640-648; M5 track 6.
  /** A menu trigger's press-drag-release arm and the pointer move it records. */
  menu?: MenuTriggerOptions | null;
  /** Whether the keys on the trigger are a list's, whose script (`composite`) attaches a handle of its own. */
  list?: boolean | null;
  /** Whether the trigger is a Combobox's, whose own handle keeps the keys pressed on it (`setOwnKeyHold`). */
  field?: boolean | null;
}

// M5 track 6 (ADR 04 Amendments 2026-11-03 (4)): Menu's trigger additions.
/** The menu options of a trigger handle; mirrors `InteractionsMenuTriggerOptions` in C#. */
export interface MenuTriggerOptions {
  /** The id of the menu tree's root, which its popups render as `data-rootownerid`. */
  rootId?: string | null;
  /** Whether a press arms the tree's release activation and a release elsewhere cancels the open. */
  release?: boolean | null;
  /** Whether a pointer move over the active trigger sets the session's `allowMouseEnter`. */
  trackMouseEnter?: boolean | null;
  /** Whether focus returning to the trigger through the guard before the open popup closes it with `focus-out`. */
  closeOnGuardReturn?: boolean | null;
  /** Whether the tree stays armed when this trigger's open ends (a menubar's trigger). */
  keepArmedWhenClosed?: boolean | null;
}

// FLT §6.8
/** The options of `useHoverFloatingInteraction` on a floating element; `null` turns it off. */
export interface FloatingHoverOptions {
  // FLT-PTR-24
  /** The close delay in milliseconds after the pointer leaves the floating element. */
  closeDelay?: number | null;
  // MenuPopup.tsx:123-126 (MNU-STA-11); M5 track 6.
  /** Whether the hover is off while the session's `hoverEnabled` is off. */
  requireHoverEnabled?: boolean | null;
}

/** The options of a `floating` handle. */
export interface FloatingRoleOptions {
  // FLT-STR-07
  /** Whether the session registers a tree node for this floating element; `true` when absent. */
  node?: boolean | null;
  hover?: FloatingHoverOptions | null;
  // useMenuItemCommonProps.ts:89-143; MenuPositioner.tsx:187-216; MenuRoot.tsx:665-678; M5 track 6.
  /** A menu popup's item hover, sibling close and release activation. */
  menu?: MenuFloatingOptions | null;
}

// M5 track 6 (ADR 04 Amendments 2026-11-03 (4)): Menu's floating additions.
/** The menu options of a floating handle; mirrors `InteractionsMenuFloatingOptions` in C#. */
export interface MenuFloatingOptions {
  /** Whether a pointer move over an item emits the tree's `itemhover`. */
  itemHover?: boolean | null;
  /** The delay before hovering another item of the parent menu closes this submenu; absent for no parent menu. */
  siblingCloseDelay?: number | null;
  /** Whether releasing a press over an item activates it while the tree's release is armed. */
  release?: boolean | null;
  /** Whether a pointer move over the popup turns the session's `hoverEnabled` off (a submenu's). */
  disableHoverOnMove?: boolean | null;
}

// Design point 2 (a) of M5 track 6 (settled by the orchestrator 2026-11-04): ContextMenu's release rules, set as data on the tree's slot
// (CTX-PTR-09..12).
/** The release rules a context menu sets on its tree. */
export interface MenuReleaseRules {
  /** The button a release must use to activate an item, or `null` for any. */
  button: number | null;
  /** A button whose release never activates an item (the opening gesture's own), or `null`. */
  skipButton: number | null;
  /** The distance in pixels around `initialPoint` within which the first release does nothing. */
  slop: number;
  /** The point the gesture started at, consumed by the first release, or `null`. */
  initialPoint: { x: number; y: number } | null;
}

// FLT §6.9
/** The options of a `provider` handle (a TooltipProvider). */
export interface ProviderRoleOptions {
  /** The provider token the group is keyed by. */
  token?: string | null;
  /** The group's open delay in milliseconds. */
  delayOpen?: number | null;
  /** The group's close delay in milliseconds. */
  delayClose?: number | null;
  /** The warm period after the last member closes, in milliseconds. */
  timeout?: number | null;
}

/** The options of an `interactions` handle; mirrors `InteractionsOptions` in C#. Exactly one role is set. */
export interface InteractionsOptions extends TwinOptions {
  /** The session token the handle joins: a Root's token, drawn by C# and never rendered. */
  sessionToken?: string | null;
  /** The last committed open change; read by the `session` handle. */
  relay?: OpenChangeRelay | null;
  session?: SessionRoleOptions | null;
  trigger?: TriggerRoleOptions | null;
  floating?: FloatingRoleOptions | null;
  provider?: ProviderRoleOptions | null;
  /** The names of the popup's Close parts, separated by spaces: a capture id, or an id behind a `#`; read by the floating handle. */
  closeParts?: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Event and element predicates (FLT-ALG-26, FLT-ALG-28): utils/event.ts and utils/element.ts
// ---------------------------------------------------------------------------------------------------------------

// License: https://github.com/adobe/react-spectrum/blob/main/packages/@react-aria/utils/src/isVirtualEvent.ts
/**
 * Determines whether a click was produced without a pointer press: a keyboard, an assistive technology or a script.
 * @param event The click.
 * @returns `true` for a trusted click with an empty pointer type, Android's virtual click, or a click with no click
 * count and no pointer type.
 */
export function isVirtualClick(event: MouseEvent | PointerEvent): boolean {
  if ((event as PointerEvent).pointerType === '' && event.isTrusted) {
    return true;
  }
  if (platform.os.android && (event as PointerEvent).pointerType) {
    return event.type === 'click' && event.buttons === 1;
  }
  return event.detail === 0 && !(event as PointerEvent).pointerType;
}

/**
 * Determines whether a pointer event was synthesized by a screen reader (TalkBack, VoiceOver, NVDA).
 * @param event The pointer event.
 * @returns `true` for the zero-size, the pressureless 1x1 mouse `pointerdown` and the iOS VoiceOver shapes; always
 * `false` in jsdom.
 */
export function isVirtualPointerEvent(event: PointerEvent): boolean {
  if (platform.env.jsdom) {
    return false;
  }
  return (
    (!platform.os.android && event.width === 0 && event.height === 0) ||
    (event.type === 'pointerdown' &&
      event.width === 1 &&
      event.height === 1 &&
      event.pressure === 0 &&
      event.detail === 0 &&
      event.pointerType === 'mouse' &&
      (platform.os.android || event.buttons === 0)) ||
    (event.width < 1 && event.height < 1 && event.pressure === 0 && event.detail === 0 && event.pointerType === 'touch')
  );
}

/**
 * Determines whether a pointer type behaves like a mouse. Chromium on some Linux machines reports a mouse as `pen`.
 * @param pointerType The pointer type.
 * @param strict Whether an empty or missing pointer type counts as not mouse-like.
 * @returns `true` for `mouse` and `pen`, and unless `strict` for `''` and `undefined`.
 */
export function isMouseLikePointerType(pointerType: string | undefined, strict?: boolean): boolean {
  if (pointerType === 'mouse' || pointerType === 'pen') {
    return true;
  }
  return !strict && (pointerType === '' || pointerType === undefined);
}

// FLT-STA-04
/**
 * Determines whether an event is click-like.
 * @param event The event, or a stand-in carrying its type.
 * @returns `true` for `click`, `mousedown`, `keydown` and `keyup`.
 */
export function isClickLikeEvent(event: { type: string }): boolean {
  const type = event.type;
  return type === 'click' || type === 'mousedown' || type === 'keydown' || type === 'keyup';
}

/**
 * Determines whether an element accepts typed text.
 * @param element The element.
 * @returns `true` for an enabled non-hidden input, an enabled textarea and an editable element.
 */
export function isTypeableElement(element: unknown): boolean {
  return isHTMLElement(element) && element.matches(TYPEABLE_SELECTOR);
}

/**
 * Determines whether an element is interactive or inside an interactive element.
 * @param element The element.
 * @returns `true` inside a button, a link, a `role="button"`, a select, a tabbable element or a typeable element.
 */
export function isInteractiveElement(element: Element | null): boolean {
  return closest(element, `button,a[href],[role="button"],select,[tabindex]:not([tabindex="-1"]),${TYPEABLE_SELECTOR}`) != null;
}

/**
 * Determines whether an element is the document element or the body.
 * @param element The element.
 * @returns `true` for `<html>` and `<body>`.
 */
export function isRootElement(element: Element): boolean {
  return element.matches('html,body');
}

/**
 * Determines whether an event's path passes through a node.
 * @param event The event.
 * @param node The node, or `null`.
 * @returns `true` when the composed path includes the node (or, without a composed path, the node contains the target).
 */
export function isEventTargetWithin(event: Event, node: Node | null | undefined): boolean {
  if (node == null) {
    return false;
  }
  if ('composedPath' in event) {
    return event.composedPath().includes(node);
  }
  const target = (event as Event).target;
  return target != null && node.contains(target as Node);
}

// FLT-A11Y-08
/**
 * Determines whether an element matches `:focus-visible`.
 * @param element The element, or `null`.
 * @returns The match, or `true` without an element, in jsdom and where the selector is unsupported.
 */
export function matchesFocusVisible(element: Element | null): boolean {
  if (!element || platform.env.jsdom) {
    return true;
  }
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/**
 * Determines whether a target is a registered trigger, or inside one, that is not disabled.
 * @param target The target.
 * @param triggers The session's trigger map.
 * @returns `true` inside a registered trigger without `data-trigger-disabled`.
 */
export function isTargetInsideEnabledTrigger(target: EventTarget | null, triggers: SessionTriggerMap): boolean {
  if (!isElement(target)) {
    return false;
  }
  if (triggers.hasElement(target)) {
    return !target.hasAttribute(TRIGGER_DISABLED_ATTRIBUTE);
  }
  for (const [, trigger] of triggers.entries()) {
    if (contains(trigger, target)) {
      return !trigger.hasAttribute(TRIGGER_DISABLED_ATTRIBUTE);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// The event bus (FLT-STR-04): utils/createEventEmitter.ts
// ---------------------------------------------------------------------------------------------------------------

/** The synchronous emitter of a session or of a tree. */
export interface SessionEvents {
  emit(event: string, data?: unknown): void;
  on(event: string, handler: (data: any) => void): void;
  off(event: string, handler: (data: any) => void): void;
}

/**
 * Creates a synchronous emitter: a set of listeners per name, called in registration order.
 * @returns The emitter.
 */
export function createEventEmitter(): SessionEvents {
  const map = new Map<string, Set<(data: any) => void>>();
  return {
    emit(event, data) {
      map.get(event)?.forEach((listener) => listener(data));
    },
    on(event, listener) {
      let listeners = map.get(event);
      if (!listeners) {
        listeners = new Set();
        map.set(event, listeners);
      }
      listeners.add(listener);
    },
    off(event, listener) {
      map.get(event)?.delete(listener);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The tree (FLT-STR-06..09, FLT-ALG-20): utils/nodes.ts over the session forest
// ---------------------------------------------------------------------------------------------------------------

// FLT-STR-08
/** A tree node's context, written by the session from its floating handle. */
export interface SessionFloatingContext {
  readonly open: boolean;
  readonly nodeId: string;
  readonly floatingId: string | undefined;
  readonly elements: { readonly domReference: Element | null; readonly floating: HTMLElement | null };
  readonly dataRef: { readonly current: SessionData };
  readonly events: SessionEvents;
  readonly placement: string | undefined;
}

/** A node of the session tree: the session token and the enclosing popup's token. */
export interface SessionNode {
  readonly id: string | undefined;
  readonly parentId: string | null;
  readonly context?: ({ readonly open: boolean } & Partial<SessionFloatingContext>) | undefined;
}

/** The tree view of a session, shaped like Base UI's FloatingTreeStore. */
export interface SessionTree {
  readonly nodesRef: { readonly current: readonly SessionNode[] };
  readonly events: SessionEvents;
}

// FLT-ALG-20
/**
 * Returns the descendants of a node, depth first.
 * @param nodes The tree's nodes.
 * @param id The node's id.
 * @param onlyOpenChildren Whether closed or contextless descendants are left out (their own descendants are kept).
 * @returns The descendants.
 */
export function getNodeChildren<T extends SessionNode>(nodes: readonly T[], id: string | undefined, onlyOpenChildren = true): T[] {
  const directChildren = nodes.filter((node) => node.parentId === id);
  return directChildren.flatMap((child) => [
    ...(!onlyOpenChildren || child.context?.open ? [child] : []),
    ...getNodeChildren(nodes, child.id, onlyOpenChildren),
  ]);
}

// FLT-ALG-20
/**
 * Returns the ancestors of a node, nearest first.
 * @param nodes The tree's nodes.
 * @param id The node's id.
 * @returns The ancestors.
 */
export function getNodeAncestors<T extends SessionNode>(nodes: readonly T[], id: string | undefined): T[] {
  let allAncestors: T[] = [];
  let currentParentId = nodes.find((node) => node.id === id)?.parentId;
  while (currentParentId) {
    const currentNode = nodes.find((node) => node.id === currentParentId);
    currentParentId = currentNode?.parentId;
    if (currentNode) {
      allAncestors = allAncestors.concat(currentNode);
    }
  }
  return allAncestors;
}

// ---------------------------------------------------------------------------------------------------------------
// The session (ADR 04 Amendments 2026-10-27, decision 3): the token-keyed map
// ---------------------------------------------------------------------------------------------------------------

// FLT-STR-05
/** Base UI's `dataRef.current`. A module that adds a key owns it. */
export interface SessionData {
  openEvent?: Event | undefined;
  floatingContext?: SessionFloatingContext | undefined;
  insideReactTree?: boolean;
  __escapeKeyBubbles?: boolean;
  __outsidePressBubbles?: boolean;
  [key: string]: unknown;
}

/**
 * The key of the session data slot where the `composite` module marks, while open, the item its focus moved to and the
 * element focus came from; a focus manager reads it at the open's first arm (F1 of PR 183, settled by the orchestrator
 * 2026-11-04 as (b)).
 */
export const LIST_OPEN_FOCUS_KEY = 'iodine.composite.openFocus';

/**
 * The key of the session data slot the `composite` module sets while the focus of a list that mounted with the open waits
 * for its frame. The page keeps one queued focus, so a focus manager that attaches then waits for that frame (2026-12-17).
 */
export const LIST_QUEUED_FOCUS_KEY = 'iodine.composite.queuedFocus';

/**
 * The key of the session data slot where a popup's focus manager marks, from the moment it queues the open's initial focus
 * until the open ends, the element it chose, when that is neither the popup itself nor a default it may pick again (issue
 * 551, the owner's decision of 2026-12-19). In Base UI that focus is queued after the open focus of a list mounted before
 * the open, and takes its place; the `composite` module's open focus that comes later yields to it.
 */
export const POPUP_INITIAL_FOCUS_KEY = 'iodine.focusManager.initialFocus';

/** The mark of {@link POPUP_INITIAL_FOCUS_KEY}. */
export interface PopupInitialFocus {
  /** The element the initial focus moves to. */
  readonly element: Element;
  /** Whether the popup named it (`initialFocus`), rather than taking its first tabbable element. */
  readonly custom: boolean;
}

/**
 * The key of the session data slot where the `composite` module marks where the user took the focus while the list's open
 * awaited C#, with a Tab or a press elsewhere (2026-12-16). That open takes no focus from there.
 */
export const LIST_MOVED_ON_KEY = 'iodine.composite.movedOn';

/** The mark of {@link LIST_MOVED_ON_KEY}: the element that has the focus. */
export interface ListMovedOn {
  readonly to: Element;
  /** Whether the list only opens to run an item chosen before the focus left: it takes the focus from no other control either. */
  readonly follows?: boolean;
  /** Whether that open has closed: the next one takes the focus again. */
  closed?: boolean;
}

/**
 * Tells whether the focus still is where the user took it while the list's open awaited C#.
 * @param session The session of the list's popup.
 * @returns Whether the open leaves the focus alone.
 */
export function hasMovedOn(session: InteractionSession): boolean {
  const mark = session.dataRef.current[LIST_MOVED_ON_KEY] as ListMovedOn | undefined;
  if (mark === undefined) {
    return false;
  }
  const doc = ownerDocument(mark.to);
  const active = activeElement(doc);
  if (active === mark.to || mark.follows !== true) {
    return active === mark.to;
  }
  return active !== null && active !== doc.body && !contains(session.floatingElement, active) && !contains(session.domReferenceElement, active);
}

/** The key of the session data slot where the `composite` module takes a close that has to wait for keys (2026-12-16). */
export const LIST_KEPT_KEYS_KEY = 'iodine.composite.keptKeys';

/**
 * Puts a close of the list's popup behind the keys the list still holds for an Enter: pressed before the focus left, it
 * chooses its item first.
 * @param to The element that has the focus, or takes it next.
 * @param close Asks for the close.
 * @returns Whether the close waits; otherwise the caller asks for it.
 */
export type CloseBehindKeptKeys = (to: Element | null, close: () => void) => boolean;

// An Enter that still waits, in the list or at its input, came before what closes the popup: its item runs first (2026-12-23).
function closeBehindKeptKeys(record: SessionRecord, close: () => void): void {
  const waits = record.dataRef.current[LIST_KEPT_KEYS_KEY] as CloseBehindKeptKeys | undefined;
  if (waits?.(null, close) !== true) {
    close();
  }
}

/**
 * Closes the popup of a trigger, behind the keys its list still holds.
 * @param trigger The trigger.
 * @param close Asks for the close.
 */
export function closeBehindKeysAt(trigger: Element, close: () => void): void {
  for (const record of sessions.values()) {
    if (record.domReferenceElement === trigger || record.triggerElements.hasElement(trigger)) {
      closeBehindKeptKeys(record, close);
      return;
    }
  }
  close();
}

/**
 * The key of the session data slot where this module marks a collapsed reopen: an open requested in the same task as a
 * close request of the same session, which React's batching would collapse into no change at all (issue 372, design point
 * 10l-1 (a), chosen by the user 2026-11-26). A focus manager reads it at the initial focus of the open whose recorded open
 * event is the mark's, and leaves the focus where it is, as Base UI's initial-focus effect does not run again.
 */
export const COLLAPSED_REOPEN_KEY = 'iodine.interactions.collapsedReopen';

/** The mark of a collapsed reopen. */
export interface CollapsedReopen {
  /** The event of the reopen's request, or, once the reopen committed, the open event the commit recorded. */
  readonly event: Event;
  /** The reason of the reopen's request. */
  readonly reason: string;
  /** Whether the reopen has yet to commit: a focus manager that comes meanwhile is for the open before it, and leaves the mark. */
  readonly awaited?: true;
}

/** The `composite` module's open-focus mark. */
export interface ListOpenFocus {
  /** The item the list module last moved focus to while open. */
  readonly element: Element;
  /** The element that had focus before the list module first moved it this open, or `null` for the body. */
  readonly origin: Element | null;
}

// FLT-STA-02
/** The payload of the session bus's `openchange`. */
export interface SessionOpenChangeDetails {
  open: boolean;
  reason: string;
  nativeEvent: Event | undefined;
  nested: boolean;
  triggerElement: Element | undefined;
  /** Whether C# closed the popup; not set with `open: false` when a controlled `Open` refused an open. */
  closes?: boolean;
}

// PSH-STA-33 (the trigger map)
/** The triggers registered in a session, by id. */
export interface SessionTriggerMap {
  readonly size: number;
  getById(id: string): Element | undefined;
  hasElement(element: Element): boolean;
  hasMatchingElement(predicate: (element: Element) => boolean): boolean;
  entries(): IterableIterator<[string, Element]>;
  elements(): IterableIterator<Element>;
}

/** A virtual reference: cursor anchoring's point or the hovered line's rect. */
export interface SessionVirtualElement {
  getBoundingClientRect(): DOMRect | { x: number; y: number; width: number; height: number; top: number; right: number; bottom: number; left: number };
  getClientRects?(): DOMRect[] | DOMRectList;
  contextElement?: Element | undefined;
}

/** The per-popup session: what Base UI's root store keeps out of React state, shared by every module's handles. */
export interface InteractionSession {
  readonly token: string;
  /** Whether the popup is open, as last applied from C#. */
  readonly open: boolean;
  /** 0 while closed; otherwise a page-wide counter taken when the open was applied (the topmost gate). */
  readonly openOrder: number;
  readonly dataRef: { readonly current: SessionData };
  readonly events: SessionEvents;
  readonly node: SessionNode;
  readonly nested: boolean;
  readonly tree: SessionTree;
  readonly floatingElement: HTMLElement | null;
  readonly domReferenceElement: Element | null;
  readonly triggerElements: SessionTriggerMap;
  readonly positionReference: SessionVirtualElement | null;
  /**
   * Subscribes to changes of `positionReference` and of `domReferenceElement`, the references a position follows.
   * @param listener Called after each change.
   * @returns The unsubscribe function.
   */
  subscribePositionReference(listener: () => void): () => void;
  /**
   * Publishes the placement of the latest positioning pass, read by the safe polygon.
   * @param placement The placement, for example `bottom-start`.
   */
  setPlacement(placement: string | undefined): void;
}

/** The pending request a session's handle sent, kept so its event can be paired with the commit the relay brings. */
interface PendingRequest {
  open: boolean;
  reason: string;
  event: Event | undefined;
  /** The trigger a press was made on. */
  trigger?: Element;
}

// ADR 04 Amendments 2026-12-01 (the effective open state; audit 2026-12-01, popover-tooltip F1, F2 and composite F1).
/**
 * A trigger handle's request C# has not run yet. Base UI's store applies a `setOpen` at once, so the next input on a
 * trigger reads the state the request asked for; on Server the commit's relay comes a round trip later. The request is in
 * flight from its send until the session's `ran` reaches its number (C# ran it: the update carries the commit's relay when
 * it committed one) or its invocation fails.
 */
interface InFlightRequest {
  readonly open: boolean;
  readonly reason: string;
  readonly event: Event | undefined;
  /** The trigger the request names: an open makes it the session's reference at once, as Base UI's `setOpen` does. */
  readonly trigger: Element | null;
  /** The number the request carries, which C# answers with when its store declines it. */
  readonly number: number;
}

/** The module-side state of a session; the exported interface is its read-only face. */
interface SessionRecord extends InteractionSession {
  references: number;
  open: boolean;
  openOrder: number;
  ending: boolean;
  mounted: boolean;
  activeTriggerId: string | null;
  parentToken: string | null;
  floatingId: string | undefined;
  inline: boolean;
  keepsFocus: boolean;
  /** The look for a popup C# has still to render, while a key waits for its focus, or `null`. */
  popupLook: PopupLook | null;
  /** Whether the popup's element has been on the page in this opening. */
  shown: boolean;
  floatingElement: HTMLElement | null;
  hasNode: boolean;
  placement: string | undefined;
  positionReference: SessionVirtualElement | null;
  /** The trigger a hand-off request named, the reference until C# answers that request (design point 13.4 (1)). */
  pendingAnchor: Element | null;
  /** The mark of the request that set `pendingAnchor`. */
  pendingAnchorMark: object | null;
  lastRevision: number | undefined;
  /** The answered-requests counter last applied. */
  answered: number;
  pending: PendingRequest | null;
  /** The session's close request C# has not answered yet, or `null` (design point 13.9, gap 14). */
  closeInFlight: CloseClaim | null;
  /** Whether the session's last request was a close C# has neither committed nor canceled (`isOpenTakenBack`). */
  openTakenBack: boolean;
  /**
   * This module's own close whose claim a session update ended (the answered counter's re-arm, or a relay that left the
   * popup open) before its invocation's answer said whether it closed the popup, or `null`; the drops wait for that answer
   * (ADR 04 Amendments 2026-12-04).
   */
  closeAwaitingAnswer: CloseClaim | null;
  /**
   * The close that was on its way when a trigger asked for the popup again, until C# answers it, or `null` (ADR 04 Amendments
   * 2026-12-24): its answer comes first and says nothing about the open behind it, nor about a close behind that open.
   */
  closeBefore: CloseClaim | null;
  /** The number of the press on a trigger that closes the popup, once an open was asked for behind it (`isCloseAhead`), or 0. */
  pressCloseBefore: number;
  /** The dismissal sequence when C# committed a close this session had requested, or 0 (`nestedEscapeGateLifted`). */
  requestedCloseSequence: number;
  /** A press's open event recorded on its request, with the one it replaced, until C# commits or cancels the request. */
  optimisticOpenEvent: { request: PendingRequest; previous: Event | undefined } | null;
  /** The event that opened the popup, where its controlled `Open` has stayed through a close since; else `undefined`. */
  keptOpenEvent: Event | undefined;
  /**
   * The request of a press that opens the closed popup, until C# answers it (ADR 04 Amendments 2026-11-11): while it is
   * the pending request, the popup counts as open for Escape dismissal (`isOpenForDismissal`).
   */
  pressOpen: PendingRequest | null;
  /** Whether the open popup's initial focus is still to come (`noteInitialFocus`), or `null` while no focus manager has said so. */
  initialFocusToCome: (() => boolean) | null;
  /** The element of the open popup the page took the focus from while no focus manager listened (`takeFocusLostBefore`), or `null`. */
  focusLost: Element | null;
  /** The element that had the focus as the person first pressed in the open popup while no focus manager listened (`takeFocusBeforePress`), or `null`. */
  focusBeforePress: Element | null;
  /** The trigger whose key made the list ask for an open that awaits C# (`requestListOpen`), or `null`: the popup counts as open for Escape too. */
  listOpen: Element | null;
  /** The input whose typed text made C# open the popup, while that open is on its way (`expectTypedOpen`), or `null`. */
  typedOpen: Element | null;
  /** The trigger request in flight, the session's effective open state (`effectiveOpen`), or `null`. */
  inFlight: InFlightRequest | null;
  /** Ends the watch over the session's last request (`awaitAnswer`), or `null` while none is awaited. */
  stopWatch: (() => void) | null;
  /** The `ran` number last applied. */
  ran: number;
  /** The number of the request the collapsed-reopen mark names while that request is unanswered, else 0. */
  collapsedReopenRequest: number;
  /** Whether the open asked for or committed last is a collapsed reopen, whose popup takes no focus. */
  opensInPlace: boolean;
  /** Whether an outside press may dismiss; `false` while the Drawer SwipeArea's gesture holds it closed. */
  outsidePressEnabled: boolean;
  /** The element the next relayed `focus-out` close without a trigger names (`nameRelayTrigger`). */
  namedTrigger: Element | null;
  /** Whether a close of the session was requested in the current task (`noteCloseRequest`), until a 0 ms timer clears it. */
  closeRequestedInTask: boolean;
  triggers: Map<string, Element>;
  /** The channel of the session handle (the Root's twin), which answers `escape`. */
  channel: HandleChannel | null;
  positionListeners: Set<() => void>;
  /** The hook regions' private per-session state (`sessionSlot`). */
  slots: Map<string, unknown>;
  /** The session's tree node, a live view built on first use. */
  nodeView: SessionNode | undefined;
  /** Called after the session applied a commit, or gained or lost its floating element or a trigger (`onSessionChange`). */
  changeListeners: Set<() => void>;
  /** Called once a claimed close in flight is no longer, after its answer's state is applied (`subscribeCloseSettled`). */
  closeSettledListeners: Set<() => void>;
  /** Whether the listeners above run for a close that was lost with the connection. */
  closeLost: boolean;
  /** The elements the session's attached list floating handles listen on (`noteListFloating`). */
  listFloatings: Set<Element>;
  /** Called when the session's first list floating handle attaches (`subscribeListFloating`). */
  listFloatingListeners: Set<() => void>;
  /**
   * The closes the session dropped while another close was in flight, in order, each with the page's time of its drop
   * (ADR 04 Amendments 2026-12-03, the final review): the first is sent once that close settles canceled; a committed
   * close, or any committed closed state, discards them (`discardDroppedCloses`).
   */
  droppedCloses: DroppedClose[];
  /** How many times a claimed close settled: tells a replay that sent nothing from one WebAssembly answered inside it. */
  closeSettles: number;
  treeEvents: SessionEvents;
  context: SessionFloatingContext;
}

// The sanctioned page-global state of the module (ADR 04 Amendments 2026-10-27; js/CONTEXT.md): the session map. An
// entry is created by the first handle, of any module, that names a token, and deleted with the last release.
const sessions = new Map<string, SessionRecord>();
let openCounter = 0;
// ADR 04 Amendments 2026-12-01: the numbers of trigger requests, unique on the page, so a session C# keeps across a new
// session record never meets a number it already answered.
let requestCounter = 0;
// ADR 04 Amendments 2026-12-02: orders a requested close's commit against the dismissal options that carried a nested
// gate (`nestedEscapeGateLifted`).
let dismissSequence = 0;

function createTriggerMap(triggers: Map<string, Element>): SessionTriggerMap {
  return {
    get size() {
      return triggers.size;
    },
    getById: (id) => triggers.get(id),
    hasElement(element) {
      for (const trigger of triggers.values()) {
        if (trigger === element) {
          return true;
        }
      }
      return false;
    },
    hasMatchingElement(predicate) {
      for (const trigger of triggers.values()) {
        if (predicate(trigger)) {
          return true;
        }
      }
      return false;
    },
    entries: () => triggers.entries(),
    elements: () => triggers.values(),
  };
}

function liveNodes(): SessionNode[] {
  const nodes: SessionNode[] = [];
  for (const record of sessions.values()) {
    if (record.hasNode) {
      nodes.push(record.node);
    }
  }
  return nodes;
}

function forestRoot(record: SessionRecord): SessionRecord {
  let current = record;
  const seen = new Set<SessionRecord>();
  while (current.parentToken !== null && !seen.has(current)) {
    seen.add(current);
    const parent = sessions.get(current.parentToken);
    if (!parent) {
      break;
    }
    current = parent;
  }
  return current;
}

function createSessionRecord(token: string): SessionRecord {
  const dataRef: { current: SessionData } = { current: {} };
  const events = createEventEmitter();
  const triggers = new Map<string, Element>();
  const triggerElements = createTriggerMap(triggers);
  const record = {
    token,
    references: 0,
    open: false,
    openOrder: 0,
    ending: false,
    mounted: false,
    activeTriggerId: null,
    parentToken: null,
    floatingId: undefined,
    inline: false,
    keepsFocus: false,
    popupLook: null,
    shown: false,
    floatingElement: null,
    hasNode: false,
    placement: undefined,
    positionReference: null,
    pendingAnchor: null,
    pendingAnchorMark: null,
    lastRevision: undefined,
    answered: 0,
    pending: null,
    closeInFlight: null,
    closeBefore: null,
    pressCloseBefore: 0,
    openTakenBack: false,
    closeAwaitingAnswer: null,
    requestedCloseSequence: 0,
    optimisticOpenEvent: null,
    keptOpenEvent: undefined,
    pressOpen: null,
    initialFocusToCome: null,
    focusLost: null,
    focusBeforePress: null,
    listOpen: null,
    typedOpen: null,
    inFlight: null,
    stopWatch: null,
    ran: 0,
    collapsedReopenRequest: 0,
    opensInPlace: false,
    outsidePressEnabled: true,
    namedTrigger: null,
    closeRequestedInTask: false,
    triggers,
    channel: null,
    positionListeners: new Set(),
    slots: new Map(),
    nodeView: undefined,
    changeListeners: new Set(),
    closeSettledListeners: new Set(),
    closeLost: false,
    listFloatings: new Set(),
    listFloatingListeners: new Set(),
    droppedCloses: [],
    closeSettles: 0,
    treeEvents: createEventEmitter(),
    dataRef,
    events,
    triggerElements,
    get nested() {
      return record.parentToken !== null;
    },
    get domReferenceElement() {
      if (record.pendingAnchor !== null) {
        return record.pendingAnchor;
      }
      return record.activeTriggerId === null ? null : (triggers.get(record.activeTriggerId) ?? null);
    },
    get node(): SessionNode {
      return nodeOf(record);
    },
    get tree(): SessionTree {
      return { nodesRef: { get current() { return liveNodes(); } }, events: forestRoot(record).treeEvents };
    },
    subscribePositionReference(listener: () => void) {
      record.positionListeners.add(listener);
      return () => {
        record.positionListeners.delete(listener);
      };
    },
    setPlacement(placement: string | undefined) {
      record.placement = placement;
    },
  } as unknown as SessionRecord;
  // FLT-STR-08: the node's context, a live view of the session.
  record.context = {
    get open() {
      return record.open;
    },
    nodeId: token,
    get floatingId() {
      return record.floatingId;
    },
    elements: {
      get domReference() {
        return record.domReferenceElement;
      },
      get floating() {
        return record.floatingElement;
      },
    },
    dataRef,
    events,
    get placement() {
      return record.placement;
    },
  };
  return record;
}

// The node is a live view of the session, built once and kept on the session itself.
function nodeOf(record: SessionRecord): SessionNode {
  const cached = record.nodeView;
  if (cached) {
    return cached;
  }
  const node: SessionNode = {
    id: record.token,
    get parentId() {
      return record.parentToken;
    },
    get context() {
      return record.floatingElement ? record.context : undefined;
    },
  };
  record.nodeView = node;
  return node;
}

/**
 * Takes a reference on the session of a token, creating it on first use. Every handle that names a token, of any
 * module, takes one at `attach`, in any order.
 * @param token The session token C# drew for the popup.
 * @returns The session.
 */
export function acquireSession(token: string): InteractionSession {
  return acquireRecord(token);
}

function acquireRecord(token: string): SessionRecord {
  let record = sessions.get(token);
  if (!record) {
    record = createSessionRecord(token);
    sessions.set(token, record);
    notePortalPresses();
  }
  record.references += 1;
  return record;
}

/**
 * Drops one reference on a session; the entry is deleted when the last reference goes.
 * @param session The session `acquireSession` returned.
 */
export function releaseSession(session: InteractionSession): void {
  const record = session as SessionRecord;
  record.references -= 1;
  if (record.references <= 0 && sessions.get(record.token) === record) {
    sessions.delete(record.token);
    record.positionListeners.clear();
    stopAwaitingAnswer(record);
    // Issue 367: a bar menu's unarmed window ends with its session.
    endUnarmedBarOpen(record);
    endPopupLook(record);
    releaseEscapeHold(record);
  }
}

/**
 * Returns the live session of a token.
 * @param token The session token.
 * @returns The session, or `undefined` when no handle holds it.
 */
export function getSession(token: string): InteractionSession | undefined {
  return sessions.get(token);
}

/**
 * Returns the open state C# last committed for a popup, which reaches its session ahead of the parts' own updates.
 * @param token The session token.
 * @returns The open state, or `undefined` until the session's own handle has attached, when nothing but the parts know it.
 */
export function getCommittedOpen(token: string | null | undefined): boolean | undefined {
  const record = token ? sessions.get(token) : undefined;
  return record?.channel ? record.open : undefined;
}

/**
 * Names the element the next relayed `focus-out` close without a trigger carries as its trigger element, such as a
 * popup trigger's focus guard, which the guard's own close names; a canceled close clears it.
 * @param session The session.
 * @param element The element.
 */
export function nameRelayTrigger(session: InteractionSession, element: Element): void {
  (session as SessionRecord).namedTrigger = element;
}

// DRW-DIS-02; ADR 04 Amendments 2026-11-18, decision 21 (a): granted to session D (M6 track 8b), chosen by the user.
/**
 * Opens or closes a session's outside-press gate: while it is closed, no outside press dismisses the popup. The Drawer
 * SwipeArea closes it synchronously from its gesture start and reopens it from its guard (useDialogRoot.ts:43-45,
 * `outsidePressEnabledRef`).
 * @param session The session.
 * @param enabled Whether an outside press may dismiss; a new session's gate is open.
 */
export function setOutsidePressGate(session: InteractionSession, enabled: boolean): void {
  (session as SessionRecord).outsidePressEnabled = enabled;
}

/**
 * Determines whether no open session was opened later than this one (the topmost gate of nested popups).
 * @param session The session.
 * @returns `true` when the session is open and topmost.
 */
export function isTopmostOpenSession(session: InteractionSession): boolean {
  if (!session.open) {
    return false;
  }
  for (const record of sessions.values()) {
    if (record !== session && record.open && record.openOrder > session.openOrder) {
      return false;
    }
  }
  return true;
}

/** Clears the page-global state of the module: the session map and the delay groups. For tests. */
export function resetInteractionsForTest(): void {
  const hold = typeof document === 'undefined' ? undefined : escapeHolds.get(document);
  if (hold !== undefined) {
    endEscapeHold(hold);
  }
  sessions.clear();
  delayGroups.clear();
  managedReferences.clear();
  openCounter = 0;
  requestCounter = 0;
}

// FLT-STA-03: the recorded open event. A pending hover open never downgrades a click open; a click upgrades a hover open.
function syncOpenEvent(record: SessionRecord, newOpen: boolean, event: Event | undefined): void {
  if (!newOpen || !record.open || (event != null && isClickLikeEvent(event))) {
    record.dataRef.current.openEvent = newOpen ? event : undefined;
  }
}

// The event that opened the popup, also behind a close the application did not follow.
function openEventOf(record: SessionRecord): Event | undefined {
  return record.dataRef.current.openEvent ?? record.keptOpenEvent;
}

// A committed change C# did not start from this session's last request carries no browser event: a stand-in with the
// relayed type and pointer type takes its place (design point 3's interface).
function relayedEvent(record: SessionRecord, open: boolean, relay: OpenChangeRelay): Event | undefined {
  const pending = record.pending;
  if (pending !== null && pending.open === open && pending.reason === relay.reason && (pending.event?.type ?? null) === (relay.eventType ?? null)) {
    return pending.event;
  }
  if (relay.eventType == null || relay.eventType === 'base-ui') {
    return undefined;
  }
  return { type: relay.eventType, pointerType: relay.pointerType ?? undefined } as unknown as Event;
}

// FLT-STA-02 (with the FLT-EVT-02 fidelity correction: C# called the consumer first and relays only a change it did
// not cancel): record the open event, then emit `openchange`, then apply the committed state.
function applySessionOptions(record: SessionRecord, options: InteractionsOptions): void {
  const role = options.session ?? {};
  const open = role.open === true;
  const relay = options.relay ?? null;
  const reference = record.domReferenceElement;
  const answered = role.answered ?? 0;
  let declined = false;
  const relayed = relay !== null && relay.revision !== record.lastRevision;
  const answeredRequest = relayed || answered !== record.answered;
  const before = record.closeBefore;
  const behindClose = isCloseAhead(record);
  const claim = behindClose ? null : record.closeInFlight;
  const closeWasInFlight = claim !== null || before !== null;
  const tookOver = isBarMenu(record) && isBarMenuTakingOver(record);
  record.parentToken = role.parentToken ?? null;
  record.floatingId = role.floatingId ?? undefined;
  record.inline = role.inline === true;
  record.keepsFocus = role.keepsFocus === true;
  record.ending = role.ending === true;
  // ADR 04 Amendments 2026-10-29 (design point 11.2 of M4 track 7): PreviewCardStore.ts resets the hovered-line record when
  // the card unmounts, so a controlled reopen of the same trigger positions against the side-aligned line.
  const mounted = role.mounted === true;
  if (record.mounted && !mounted) {
    hoveredLineRef(record).current = undefined;
    // MenuRoot.tsx:226-231 (M5 track 6): a menu's unmount forgets the pointer move over it.
    const menu = record.slots.get('menu') as MenuSessionState | undefined;
    if (menu !== undefined) {
      menu.allowMouseEnter = false;
    }
  }
  record.mounted = mounted;
  // G4 of M5 track 5 (settled by the orchestrator 2026-11-04): a press still pending when the open it raced commits.
  let laterPress: PendingRequest | null = null;
  if (relayed) {
    if (!behindClose) {
      record.closeInFlight = null;
    }
    const first = record.lastRevision === undefined;
    const previousRevision = record.lastRevision ?? 0;
    record.lastRevision = relay.revision;
    // ADR 04 Amendments 2026-10-27 (design point 11, settled by the orchestrator 2026-10-27): a close C# committed before
    // this open in the same batch is replayed first with its own reason, and its state applied, as Base UI dispatches it.
    if (open && relay.coalescedCloseRevision != null && relay.coalescedCloseRevision > previousRevision && record.open) {
      replayClose(record, relay.coalescedCloseReason ?? 'none');
    }
    if (!first || relay.revision > 0) {
      const event = relayedEvent(record, open, relay);
      // Only the open's commit the press raced: a press made while the session held the open is never kept.
      const optimistic = record.optimisticOpenEvent;
      if (open && !record.open && optimistic !== null && record.pending === optimistic.request && event !== optimistic.request.event) {
        laterPress = optimistic.request;
      }
      // A close that commits while an open asked for after it is on its way (a press on the trigger behind an Escape) leaves that
      // open pending, so the keys behind the press still wait for its list. So does the open before that close, when it commits last.
      const asked = record.inFlight;
      const later = (!open || before !== null) && asked !== null && asked.open && asked.number > (role.ran ?? 0);
      const press = later && asked.reason.endsWith('-press') && record.pending?.event === asked.event ? record.pending : null;
      if (press !== null || record.closeInFlight === null) {
        record.pending = press;
      }
      record.pressOpen = press;
      if (!later) {
        record.listOpen = null;
      }
      record.optimisticOpenEvent = null;
      // The close of an open that is still to come is not this one.
      record.openTakenBack &&= open || later;
      // A controlled popup the application kept open: Base UI forgets the open event all the same. What still waits for the press's focus does not.
      const kept = open && relay.closes === true;
      record.keptOpenEvent = kept ? openEventOf(record) : undefined;
      syncOpenEvent(record, open && !kept, event);
      if (open && !record.open) {
        reconcileCollapsedReopen(record, relay.reason, event);
      }
      const details: SessionOpenChangeDetails = {
        open,
        reason: relay.reason,
        nativeEvent: event,
        nested: record.nested,
        triggerElement: relay.triggerId != null ? record.triggers.get(relay.triggerId) : namedTrigger(record, open, relay.reason),
        closes: relay.closes === true,
      };
      record.events.emit('openchange', details);
    }
  }
  const opened = open && !record.open;
  if (open !== record.open) {
    endPopupLook(record);
  }
  if (opened) {
    openCounter += 1;
    record.openOrder = openCounter;
    record.shown = record.floatingElement !== null;
    record.focusBeforePress = null;
  } else if (!open) {
    // ADR 04 Amendments 2026-12-02: a close this session requested, now committed; an enclosing dialog's nested gate counts
    // it until C# sends that dialog's dismissal again.
    if (record.open && closeWasInFlight) {
      dismissSequence += 1;
      record.requestedCloseSequence = dismissSequence;
    }
    record.openOrder = 0;
    record.focusLost = null;
    // Issue 269: the placement belongs to an open's positioning; a reopened popup's leave waits for its own pass (until then
    // it takes the plain close, G6 of PR 168) instead of a safe polygon drawn on the previous open's side.
    record.placement = undefined;
  }
  record.open = open;
  if (open) {
    record.typedOpen = null;
  } else if (relayed && before?.reason === relay.reason) {
    // An update that commits nothing can be from before the open that close is for, and C# can close the popup itself ahead of it.
    record.closeBefore = null;
  }
  // Design point 13.4 (1): C#'s answer replaces a hand-off's pending anchor with the active trigger it committed, or
  // reverts it when the hand-off was canceled.
  if (answeredRequest) {
    record.pendingAnchor = null;
    record.pendingAnchorMark = null;
  }
  record.activeTriggerId = role.activeTriggerId ?? null;
  // Design point 10 (settled by the orchestrator 2026-10-27): a canceled request moves no revision, so the answered
  // counter is what re-arms a session that requested a close.
  if (answered !== record.answered) {
    record.answered = answered;
    // A canceled close moves no revision: the name it was given does not wait for a later close.
    record.namedTrigger = null;
    if (!behindClose) {
      record.closeInFlight = null;
      rearmDismiss(record);
    }
    // ADR 04 Amendments 2026-11-11: C# answers a press it declined (canceled or vetoed), which stops counting as open. The
    // answer to the close before the press is none to the press, which C# has still to run (2026-12-24).
    if (!behindClose || record.inFlight === null || record.inFlight.number <= (role.ran ?? 0)) {
      declined = record.pressOpen !== null || record.listOpen !== null;
      record.pressOpen = null;
      record.listOpen = null;
      rollBackOptimisticOpenEvent(record);
    }
  }
  // ADR 04 Amendments 2026-12-01: C# ran the trigger requests up to `ran`, after the relay of any commit they made.
  const ran = role.ran ?? 0;
  if (ran > record.ran) {
    record.ran = ran;
    answerRequests(record, ran);
  }
  // A press that landed before this open's commit (a hover open on Server) comes after it, as Base UI's click upgrades
  // the open its store already holds: its click-like open event is recorded again on its request, still pending.
  if (open && laterPress !== null) {
    record.pending = laterPress;
    recordOptimisticOpenEvent(record, laterPress);
  }
  if (record.domReferenceElement !== reference) {
    notifyPositionListeners(record);
  }
  notifySessionChange(record);
  if (opened) {
    [...openedListeners].forEach((listener) => listener(record));
  }
  if (!record.open) {
    // A committed closed state ends any close a module dropped meanwhile, as Base UI's later close finds the popup closed.
    if (!behindClose && (!closeWasInFlight || record.closeInFlight !== null)) {
      discardDroppedCloses(record);
    }
  }
  if (behindClose && !isCloseAhead(record)) {
    notifyCloseSettledListeners(record);
  }
  if (claim !== null && record.closeInFlight === null) {
    settleEndedClaim(record, claim);
  }
  // Another request can still wait for its own answer.
  if (!awaitsAnswer(record)) {
    stopAwaitingAnswer(record);
  }
  if (tookOver && !isBarMenuTakingOver(record)) {
    tellBarOfEnd(record);
  }
  // Last, as a key the list held can ask for an open of its own.
  if (declined) {
    record.events.emit(OPEN_DECLINED_EVENT);
  }
}

// A session update ended a claimed close: C# answered a request (the relay of a commit, or the answered counter, which a
// request moves when it reaches C#, before its store runs). A committed closed state settles it as `committed`. This
// module's own request otherwise settles with its invocation's answer, which C# sends after this update (ADR 04 Amendments
// 2026-12-04): until then the drops wait; a claim of another module settles as `unknown`, as before.
function settleEndedClaim(record: SessionRecord, claim: CloseClaim): void {
  if (!record.open) {
    notifyCloseSettled(record, 'committed');
  } else if (claim.byRequest && claim.applied === undefined) {
    record.closeAwaitingAnswer = claim;
  } else {
    notifyCloseSettled(record, outcomeOf(claim.applied));
  }
}

// PR 400's verifier nits (issue 372): an open's commit spends or settles the collapsed-reopen mark, so it never outlives the
// open it names. A committed close keeps it: on Server the close commits before the reopen. So does an update that only
// moves the answered counter: C# moves it when a request arrives, so on Server such an update can land between the close's
// commit and the reopen's, and a reopen C# canceled leaves a mark that the next open's commit clears. The reopen's own event keeps
// the mark; a stand-in (Server's relay, once the close's commit ended the request's pairing) keeps it only with the
// request's type and reason, and the mark then names the stand-in the focus manager reads; any other open, a C#-controlled
// or imperative one included, clears it.
function reconcileCollapsedReopen(record: SessionRecord, reason: string, event: Event | undefined): void {
  const mark = record.dataRef.current[COLLAPSED_REOPEN_KEY] as CollapsedReopen | undefined;
  // An open committed: the mark's request is no longer one C# can decline.
  record.collapsedReopenRequest = 0;
  record.opensInPlace = false;
  if (mark === undefined) {
    return;
  }
  if (event !== undefined && (event === mark.event || (event.type === mark.event.type && reason === mark.reason))) {
    const settled: CollapsedReopen = { event, reason };
    record.dataRef.current[COLLAPSED_REOPEN_KEY] = settled;
    record.opensInPlace = true;
    return;
  }
  delete record.dataRef.current[COLLAPSED_REOPEN_KEY];
}

// ADR 04 Amendments 2026-12-01 (audit 2026-12-01, composite F5): C# ran every trigger request up to `ran`, or one failed to
// reach it. A request in flight among them is no longer, and a collapsed-reopen mark one of them set, still unsettled (its
// open's commit, which the same update relays first, settles it), names an open that never commits, so the mark goes before
// a later open of the same type and reason can settle it (PR 410 keeps an answered-only update from clearing it: that counter
// does not say which request it answered).
function answerRequests(record: SessionRecord, ran: number): void {
  if (record.inFlight !== null && record.inFlight.number <= ran) {
    record.inFlight = null;
  }
  if (record.collapsedReopenRequest !== 0 && record.collapsedReopenRequest <= ran) {
    record.collapsedReopenRequest = 0;
    delete record.dataRef.current[COLLAPSED_REOPEN_KEY];
  }
}

// A request whose invocation failed (a dropped circuit, a payload C# refused) never runs: it ends as if answered, alone.
function forgetRequest(record: SessionRecord, number: number): void {
  if (number === 0) {
    return;
  }
  const barOpening = isBarMenuFocusOpening(record);
  if (record.inFlight !== null && record.inFlight.number === number) {
    record.inFlight = null;
  }
  if (record.collapsedReopenRequest === number) {
    record.collapsedReopenRequest = 0;
    delete record.dataRef.current[COLLAPSED_REOPEN_KEY];
  }
  if (barOpening && !isBarMenuTakingOver(record)) {
    tellBarOfEnd(record);
  }
}

// The release-readiness work of 2026-12-17: Blazor sends nothing again after a connection that dropped and came back, and the
// page hears of neither the request nor the answer that was lost with it. What waited for that answer waited for ever: the
// trigger held every key for a list that never came, and the popup took no close. 1.0.0-rc.2 had the second alone.
function awaitsAnswer(record: SessionRecord): boolean {
  return [record.inFlight, record.pressOpen, record.listOpen, record.pendingAnchor, record.closeBefore, record.closeInFlight, record.closeAwaitingAnswer].some((waits) => waits !== null);
}

/** Watches over the session's request just sent, until C# answers it or it turns out to be lost (`TwinChannel.whenUnanswered`). */
function awaitAnswer(record: SessionRecord, channel: TwinChannel, delivery: Delivery): void {
  stopAwaitingAnswer(record);
  if (awaitsAnswer(record)) {
    record.stopWatch = channel.whenUnanswered(delivery, () => {
      record.stopWatch = null;
      forgetUnanswered(record);
    });
  }
}

/**
 * Watches over a close a module asked for on its own twin, after it claimed it (`claimSessionClose`).
 * @param session The session.
 * @param channel The module's channel.
 * @param delivery The request just sent.
 */
export function awaitSessionAnswer(session: InteractionSession, channel: TwinChannel, delivery: Delivery): void {
  awaitAnswer(session as SessionRecord, channel, delivery);
}

function stopAwaitingAnswer(record: SessionRecord): void {
  record.stopWatch?.();
  record.stopWatch = null;
}

// Ends every wait of the session as C#'s answer to a canceled request does, so the committed state counts again. The open a
// typed text asks for is the input's to watch.
function forgetUnanswered(record: SessionRecord): void {
  const declined = record.typedOpen === null && (record.pressOpen !== null || record.listOpen !== null);
  if (record.inFlight !== null) {
    forgetRequest(record, record.inFlight.number);
  }
  if (record.pendingAnchor !== null) {
    record.pendingAnchor = null;
    record.pendingAnchorMark = null;
    notifyPositionListeners(record);
  }
  record.pressCloseBefore = 0;
  setPressOpen(record, null);
  setListOpen(record, null);
  rollBackOptimisticOpenEvent(record);
  rearmDismiss(record);
  const claims = [record.closeBefore, record.closeInFlight ?? record.closeAwaitingAnswer].filter((claim) => claim !== null);
  if (claims.length > 0) {
    record.closeBefore = null;
    record.closeInFlight = null;
    record.closeAwaitingAnswer = null;
    for (const claim of claims) {
      claim.onLost?.();
    }
    record.closeLost = true;
    notifyCloseSettled(record, 'canceled');
    record.closeLost = false;
  }
  if (declined) {
    record.events.emit(OPEN_DECLINED_EVENT, true);
  }
}

/**
 * The session's effective open state (ADR 04 Amendments 2026-12-01): the state a trigger request in flight asks for, else
 * the committed one. Base UI's trigger handlers read the store right after an earlier `setOpen` applied; the port's
 * trigger-side guards read this, so an input inside a request's round trip meets the state Base UI's would.
 * @param record The session.
 * @returns Whether the popup counts as open.
 */
function effectiveOpen(record: SessionRecord): boolean {
  return record.inFlight !== null ? record.inFlight.open : record.open;
}

// Whether the popup is open for a press on its trigger. Base UI closes it inside the event that asks for the close (an Escape, a
// press outside, a focus that leaves), so the press behind it opens it again. On Server that press found it open, and closed
// it once more (ADR 04 Amendments 2026-12-24).
function openForPress(record: SessionRecord): boolean {
  return record.closeInFlight === null && record.closeAwaitingAnswer === null && effectiveOpen(record);
}

// A trigger asks for the popup again behind a close C# has not answered: from here on that close is the earlier popup's, and
// the closes dropped behind it with it.
function leaveCloseBehind(record: SessionRecord): void {
  const claim = record.closeInFlight ?? record.closeAwaitingAnswer;
  if (claim !== null) {
    record.closeBefore = claim;
    record.closeInFlight = null;
    record.closeAwaitingAnswer = null;
    record.droppedCloses.length = 0;
    rearmDismiss(record);
    const dismiss = record.slots.get('dismiss') as DismissState | undefined;
    if (dismiss !== undefined) {
      dismiss.pendingPresses = [];
    }
  }
}

// Whether C# has still to close the popup of before the open that is on its way: the popup it shows is not that open's (ADR 04 Amendments
// 2026-12-29, "the keys behind a second press on the trigger"). A press claims no close, so its number tells.
function isCloseAhead(record: SessionRecord): boolean {
  return record.closeBefore !== null || record.pressCloseBefore > record.ran;
}

/**
 * The effective reference: an open in flight that names a trigger makes it the reference at once, as Base UI's `setOpen`
 * writes the active trigger.
 * @param record The session.
 * @returns The trigger element, or `null` while no trigger is the reference.
 */
function effectiveReference(record: SessionRecord): Element | null {
  const inFlight = record.inFlight;
  return inFlight !== null && inFlight.open && inFlight.trigger !== null ? inFlight.trigger : record.domReferenceElement;
}

/**
 * The effective open event: FLT-STA-03's rule (`syncOpenEvent`) applied to an open in flight, which Base UI's store
 * records at its `setOpen`; a close in flight clears it.
 * @param record The session.
 * @returns The event, or `undefined`.
 */
function effectiveOpenEvent(record: SessionRecord): Event | undefined {
  const inFlight = record.inFlight;
  if (inFlight === null) {
    return record.dataRef.current.openEvent;
  }
  if (!inFlight.open) {
    return undefined;
  }
  return !record.open || (inFlight.event != null && isClickLikeEvent(inFlight.event)) ? inFlight.event : record.dataRef.current.openEvent;
}

/**
 * Starts a request's effective state: a trigger handle's request is numbered and in flight until C# answers that it ran
 * it; a request of another handle, which C# does not answer by number, ends the tracking, so the committed state counts.
 * @returns The number the request's payload carries, or 0 for an unnumbered one.
 */
function beginRequest(record: SessionRecord, channel: HandleChannel, open: boolean, reason: string, event: Event | undefined, trigger: Element | null): number {
  if (!channel.numbered) {
    record.inFlight = null;
    return 0;
  }
  if (open) {
    leaveCloseBehind(record);
    if (record.inFlight?.open === false) {
      record.pressCloseBefore = record.inFlight.number;
    }
  }
  requestCounter += 1;
  const number = requestCounter;
  record.inFlight = { open, reason, event, trigger, number };
  const mark = event === undefined ? undefined : pressRequests.get(event);
  if (mark !== undefined && mark.record === record) {
    mark.number = number;
  }
  return number;
}

// The Combobox audit's F6 follow-up (ADR 04 Amendments 2026-12-02): Combobox's Trigger keeps the keys typed while its press's
// open is on its way, for the input inside the popup. An open C# runs without committing (the consumer canceled it, or it
// changed nothing) leaves the focus on the trigger, where Base UI's keys go, so the keeping ends at C#'s answer. The watch is
// bound to the press's own event: the click controller marks the event it will request for, and its request's number is
// written on the mark when the request begins (a frame later for a mousedown, FLT-PTR-02).
const pressRequests = new WeakMap<Event, { readonly record: SessionRecord; number: number }>();

// The click controller will request for this press: the mark its request's number completes.
function markPressRequest(record: SessionRecord, event: Event): void {
  pressRequests.set(event, { record, number: 0 });
}

/**
 * Watches the request a press on a trigger made (its `mousedown` or `click` event, after the trigger's click handling ran
 * for it) and calls `onRan` once C# answers that it ran it (the session's `ran` reaches its number), with the session's
 * open state then: `false` for an open C# ran without committing. A request whose invocation fails, or that a later press
 * superseded before it began, is never answered.
 * @param event The press's `mousedown`, or the `click` of a press with no pointer.
 * @param onRan Called at most once.
 * @returns The cleanup that ends the watch, or `null` when the press made no request.
 */
export function watchPressRequest(event: Event, onRan: (open: boolean) => void): (() => void) | null {
  const mark = pressRequests.get(event);
  if (mark === undefined) {
    return null;
  }
  const { record } = mark;
  const answered = (): boolean => {
    if (mark.number === 0 || record.ran < mark.number) {
      return false;
    }
    stop();
    onRan(record.open);
    return true;
  };
  const stop = onSessionChange(record, () => void answered());
  answered();
  return stop;
}

// ADR 04 Amendments 2026-10-29 (gap 16 of M4 track 5): Base UI's `useClick` writes the open event in its click handler, so
// a press records its click-like open event on its request, as a hover open awaiting its commit already counts as open;
// the relay's commit confirms it, and an answer that leaves the request pending (C# canceled it) restores the previous.
function recordOptimisticOpenEvent(record: SessionRecord, request: PendingRequest): void {
  const previous = record.dataRef.current.openEvent;
  syncOpenEvent(record, true, request.event);
  record.optimisticOpenEvent = record.dataRef.current.openEvent === previous ? null : { request, previous };
}

function rollBackOptimisticOpenEvent(record: SessionRecord): void {
  const optimistic = record.optimisticOpenEvent;
  record.optimisticOpenEvent = null;
  if (optimistic !== null && record.pending === optimistic.request && record.dataRef.current.openEvent === optimistic.request.event) {
    record.dataRef.current.openEvent = optimistic.previous;
  }
}

// Design point 4's sub-point of M4 track 5 (settled by the orchestrator 2026-10-28): the element `nameRelayTrigger` named
// is the trigger of the next relayed `focus-out` close that names none, once.
function namedTrigger(record: SessionRecord, open: boolean, reason: string): Element | undefined {
  const named = record.namedTrigger;
  record.namedTrigger = null;
  return !open && reason === 'focus-out' && named !== null ? named : undefined;
}

// The coalesced close's dispatch: its `openchange` (with the session's own request event when it was that close), then
// its state, without the post-commit notification (Base UI never renders the transient close).
function replayClose(record: SessionRecord, reason: string): void {
  const pending = record.pending;
  const event = pending !== null && !pending.open && pending.reason === reason ? pending.event : undefined;
  if (event !== undefined) {
    record.pending = null;
  }
  syncOpenEvent(record, false, event);
  const details: SessionOpenChangeDetails = { open: false, reason, nativeEvent: event, nested: record.nested, triggerElement: undefined };
  record.events.emit('openchange', details);
  record.open = false;
  record.openOrder = 0;
  record.placement = undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Shared plumbing of the hooks: timers, listeners, requests
// ---------------------------------------------------------------------------------------------------------------

/** A restartable timer (Base UI's `Timeout`): `start` replaces a pending callback. */
interface Timer {
  start(delay: number, callback: () => void): void;
  clear(): void;
  isStarted(): boolean;
}

function createTimer(): Timer {
  let id: ReturnType<typeof setTimeout> | undefined;
  return {
    start(delay, callback) {
      if (id !== undefined) {
        clearTimeout(id);
      }
      id = setTimeout(() => {
        id = undefined;
        callback();
      }, delay);
    },
    clear() {
      if (id !== undefined) {
        clearTimeout(id);
        id = undefined;
      }
    },
    isStarted: () => id !== undefined,
  };
}

type Cleanup = () => void;

function listen<K extends keyof DocumentEventMap>(
  target: EventTarget,
  type: K | string,
  listener: (event: any) => void,
  options?: boolean | AddEventListenerOptions,
): Cleanup {
  target.addEventListener(type, listener, options);
  return () => target.removeEventListener(type, listener, options);
}

function mergeCleanups(...cleanups: (Cleanup | false | null | undefined)[]): Cleanup {
  return () => {
    for (const cleanup of cleanups) {
      if (cleanup) {
        cleanup();
      }
    }
  };
}

function triggerIdOf(record: SessionRecord, element: Element): string | null {
  for (const [id, trigger] of record.triggers) {
    if (trigger === element) {
      return id;
    }
  }
  return element.id || null;
}

// Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26; ADR 04 Amendments 2026-11-27).
/**
 * Notes that a close of the session was requested in the current task, by this module or by another that requests the
 * session's close on its own channel (the `composite` list's Shift+Tab `focus-out`), so an open requested before the task
 * ends is a collapsed reopen (issue 372).
 * @param session The session.
 */
export function noteCloseRequest(session: InteractionSession): void {
  const record = session as SessionRecord;
  if (record.closeRequestedInTask) {
    return;
  }
  record.closeRequestedInTask = true;
  setTimeout(() => {
    record.closeRequestedInTask = false;
  }, 0);
}

/** Ends the task a close was requested in, ahead of a key that is made again: the person pressed it after the one that asked for the close. */
export function endCloseTask(): void {
  for (const record of sessions.values()) {
    record.closeRequestedInTask = false;
  }
}

// Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26): every open request replaces the mark, so it names
// only the latest open, and only one that follows a close request of the same task.
// ADR 04 Amendments 2026-12-01: the mark remembers its request's number, which C# names if its store declines it.
function markCollapsedReopen(record: SessionRecord, event: Event | undefined, reason: string, number: number): void {
  record.opensInPlace = record.closeRequestedInTask && event !== undefined;
  if (record.closeRequestedInTask && event !== undefined) {
    const mark: CollapsedReopen = { event, reason, awaited: true };
    record.dataRef.current[COLLAPSED_REOPEN_KEY] = mark;
    record.collapsedReopenRequest = number;
  } else {
    delete record.dataRef.current[COLLAPSED_REOPEN_KEY];
    record.collapsedReopenRequest = 0;
  }
}

// ADR 04 Amendments 2026-10-27
/**
 * A request a handle sends: recorded for the relay's pairing, then reported on the
 * handle's own twin. Nothing is emitted here: `openchange` follows the commit the relay brings.
 * @returns `false` when a close is dropped because a close request of the session is in flight; otherwise `true`.
 */
function requestOpenChange(
  record: SessionRecord,
  channel: HandleChannel,
  open: boolean,
  reason: string,
  event: Event | undefined,
  trigger?: Element | null,
  extra?: Record<string, unknown>,
): boolean {
  // ADR 04 Amendments 2026-10-28 (design point 13.9 of M4 track 6, settled by the orchestrator 2026-10-28), widened from
  // the handle to the session by ADR 04 Amendments 2026-10-29 (gap 14): one close request in flight per session. Base UI's
  // second close (the reference press's `click` after its `pointerdown`, or the outside press after a focus-out close) is
  // a no-op on a store the first closed; on Server it would reach the store a round trip later. The boundary: from the
  // emission until C# answers, which is the first of a session update whose relay revision or answered counter moved
  // (`applySessionOptions`) and the request's own invocation, which answers with the store's result (`answerClose`; a
  // trigger's or the floating element's twin routes its request to the store directly, and a canceled one moves neither
  // counter). Marked before the call, which WebAssembly answers inside it.
  const claim = open ? null : claimClose(record, true, reason);
  if (!open && claim === null) {
    // Dropped: the caller does not disarm for a request it did not send. PR 400's verifier nit: nor is a dropped close a
    // close request of the task, so an open after it is no collapsed reopen. The final review of 2026-12-03: Base UI runs
    // this close after the first one; if C# cancels that one, this one is sent then.
    // A close known to be lost settles seconds later: a press outside is not sent then if the focus has come back since.
    const replay = (): void => {
      if (!(record.closeLost && reason === 'outside-press' && holdsFocus(record))) {
        requestOpenChange(record, channel, open, reason, event, trigger, extra);
      }
    };
    record.droppedCloses.push({ at: performance.now(), replay });
    return false;
  }
  // ADR 04 Amendments 2026-12-01: numbered before the collapsed-reopen mark, which remembers the number, and in flight
  // before the call, which WebAssembly answers inside.
  const number = beginRequest(record, channel, open, reason, event, trigger ?? null);
  if (open) {
    noteBarMenuOpenRequest(record);
    markCollapsedReopen(record, event, reason, number);
  }
  const payload = {
    open,
    reason,
    event: event === undefined ? null : eventInfo(event),
    triggerId: trigger ? triggerIdOf(record, trigger) : null,
    ...extra,
    ...(number === 0 ? {} : { request: number }),
  };
  record.openTakenBack = !open;
  const send = () => {
    const call = channel.request(payload);
    awaitAnswer(record, channel, deliveryOf(call));
    return call;
  };
  if (open) {
    record.pending = { open, reason, event };
    // ADR 04 Amendments 2026-10-28 (design point 13.4 (1) of M4 track 6, settled by the orchestrator 2026-10-28; ADR 01's
    // hand-off row): an open naming another trigger while open makes that trigger the session's reference at once, as
    // Base UI's store does inside `setOpen`, until C# answers the request (the boundary of a close in flight above).
    if (!trigger || !record.open || trigger === record.domReferenceElement) {
      void send().catch(() => forgetRequest(record, number));
      return true;
    }
    const anchor = {};
    record.pendingAnchor = trigger;
    record.pendingAnchorMark = anchor;
    notifyPositionListeners(record);
    void send().catch(() => forgetRequest(record, number)).finally(() => {
      if (record.pendingAnchorMark === anchor) {
        const reference = record.domReferenceElement;
        record.pendingAnchor = null;
        record.pendingAnchorMark = null;
        if (record.domReferenceElement !== reference) {
          notifyPositionListeners(record);
        }
      }
    });
    return true;
  }
  noteCloseRequest(record);
  record.pending = { open, reason, event };
  void send().then(
    (applied) => answerClose(record, claim!, applied),
    () => {
      forgetRequest(record, number);
      answerClose(record, claim!, undefined);
    },
  );
  return true;
}

/**
 * The session's one close in flight (design point 13.9, gap 14): claimed by a module that sends a close, and for this
 * module's own requests, the answer their invocation brings (ADR 04 Amendments 2026-12-04).
 */
interface CloseClaim {
  /** Whether the claim is this module's own request, whose invocation answers with the store's result. */
  readonly byRequest: boolean;
  /** The reason the close was asked for. */
  readonly reason: string;
  /** The store's result once the request's invocation answered: whether it applied the close. */
  applied?: boolean;
  /** Called when the answer can no longer come (`awaitAnswer`). */
  readonly onLost: (() => void) | undefined;
  /** Whether the dialog Blazor shows while the connection is away took the focus: the person closed nothing, and the dialog gives it back. */
  readonly byConnectionDialog: boolean;
}

function claimClose(record: SessionRecord, byRequest: boolean, reason: string, onLost?: () => void): CloseClaim | null {
  if (record.closeInFlight !== null) {
    return null;
  }
  const focused = record.floatingElement === null ? null : activeElement(ownerDocument(record.floatingElement));
  const claim: CloseClaim = { byRequest, reason, onLost, byConnectionDialog: isInConnectionDialog(focused) };
  record.closeInFlight = claim;
  return claim;
}

// ADR 04 Amendments 2026-12-04 (gap 14's last case): C# answers this module's own close with the store's result once the
// request ran, after the update that answered it, so the page meets the answer with the state C# answered in. A close the
// store did not apply, with the popup still open, sends the first close the session dropped meanwhile, as Base UI runs it
// after a canceled one; a committed close discards them, as Base UI's later close finds the popup closed. A committed answer
// that comes before its closing update (a render that back-pressure deferred) keeps the claim for the relay, so no second
// close leaves in between. A request still running when the call returned (`null`), or an invocation that failed, says
// nothing (`unknown`).
function answerClose(record: SessionRecord, claim: CloseClaim, applied: boolean | null | undefined): void {
  const answer = typeof applied === 'boolean' ? applied : undefined;
  if (answerCloseBefore(record, claim)) {
    return;
  }
  if (record.closeInFlight === claim) {
    if (answer === true && record.open) {
      claim.applied = true;
      return;
    }
    record.closeInFlight = null;
    notifyCloseSettled(record, outcomeOf(answer));
  } else if (record.closeAwaitingAnswer === claim) {
    // The update that ended the claim, and every commit before the answer, are applied: a close the store applied with the
    // popup still open (a controlled root that kept it open) leaves the popup open as a canceled one does, and Base UI's next
    // close runs against that open store.
    record.closeAwaitingAnswer = null;
    notifyCloseSettled(record, answer === undefined ? 'unknown' : record.open ? 'canceled' : 'committed');
  }
}

// The answer to a close a trigger left behind it (`leaveCloseBehind`): the popup is the later request's.
function answerCloseBefore(record: SessionRecord, claim: CloseClaim): boolean {
  if (record.closeBefore !== claim) {
    return false;
  }
  record.closeBefore = null;
  if (!awaitsAnswer(record)) {
    stopAwaitingAnswer(record);
  }
  notifyCloseSettledListeners(record);
  return true;
}

function outcomeOf(applied: boolean | undefined): CloseOutcome {
  return applied === undefined ? 'unknown' : applied ? 'committed' : 'canceled';
}

/**
 * Claims the session's one close request in flight (design point 13.9 of M4 track 6, widened to the session by ADR 04
 * Amendments 2026-10-29, gap 14): a module that sends a close through its own twin (the focus manager's focus-out) claims
 * it before the report, so the session's handles send no second close while C# has not answered the first, and hands the
 * report to `awaitSessionAnswer` after it. A session
 * update whose relay revision or answered counter moved clears the claim.
 * @param session The session.
 * @param reason The reason the close is asked for.
 * @param onLost Called when the report or its answer was lost with the connection; the claim is released then.
 * @returns The release to call once C# answered the request, canceled or not (with `true` when the answer says it closed the
 * popup), or `null` while a close is in flight.
 */
export function claimSessionClose(session: InteractionSession, reason = 'focus-out', onLost?: () => void): ((committed?: boolean) => void) | null {
  const record = session as SessionRecord;
  const claim = claimClose(record, false, reason, onLost);
  if (claim === null) {
    return null;
  }
  return (committed?: boolean) => {
    if (!answerCloseBefore(record, claim) && record.closeInFlight === claim) {
      record.closeInFlight = null;
      notifyCloseSettled(record, outcomeOf(committed));
    }
  };
}

// ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger": the session did not hear of a list's own close, so a
// press on the trigger behind a Tab out of the opening list read the popup as open and asked for one more close.
/**
 * Claims the session's close for one a list asks for on its own twin, whose call C# answers behind the renders the close made.
 * @param session The session.
 * @param channel The list's channel.
 * @param reason The reason the close is asked for.
 * @param send Sends the request.
 * @returns The request.
 */
export function requestListClose(session: InteractionSession, channel: TwinChannel, reason: string, send: () => Delivery): Delivery {
  const record = session as SessionRecord;
  const claim = channel.synchronous ? null : claimClose(record, true, reason);
  record.openTakenBack ||= claim !== null;
  const delivery = send();
  if (claim !== null) {
    // A close that has committed has ended the claim by then.
    delivery.onReceived = () => answerClose(record, claim, false);
    awaitAnswer(record, channel, delivery);
  }
  return delivery;
}

/** A close a module dropped while another close of its session was in flight. */
interface DroppedClose {
  /** The page's time of the drop. */
  readonly at: number;
  /** Sends the close again. */
  readonly replay: () => void;
  /** The popup's anchor, where the focus left the popup for the page and no close tells the anchor's component. */
  readonly focusLeft?: Element | null;
}

/**
 * How a claimed close ended: C# said it closed the popup or that it did not (this module's own requests, whose invocation
 * answers with the store's result, ADR 04 Amendments 2026-12-04; the focus manager's and the trigger guards' answers), or
 * nothing says (a claim a session update ended with the popup open, the answered counter moving when a request arrives,
 * before its store runs; a request whose invocation failed).
 */
type CloseOutcome = 'committed' | 'canceled' | 'unknown';

// A close dropped while this one was in flight is sent only once this one is known canceled and the popup is still open,
// after the listeners (a held initial focus decides against the drops made before its frame, and waits for the first),
// one at a time: the next waits for the answer to the one sent. Otherwise the drops are discarded first, as before the
// final review of 2026-12-03: Base UI's later close finds a committed close's popup closed, and an unknown outcome cannot
// tell.
function notifyCloseSettled(record: SessionRecord, outcome: CloseOutcome): void {
  if (outcome !== 'canceled' || !record.open) {
    discardDroppedCloses(record);
  }
  if (outcome === 'canceled') {
    record.openTakenBack = false;
  }
  record.closeSettles += 1;
  if (!awaitsAnswer(record)) {
    stopAwaitingAnswer(record);
  }
  notifyCloseSettledListeners(record);
  let sentNothing = false;
  while (record.closeInFlight === null && record.droppedCloses.length > 0) {
    const settles = record.closeSettles;
    record.droppedCloses.shift()!.replay();
    sentNothing = record.closeInFlight === null && record.closeSettles === settles;
  }
  // A last replay that sent nothing (its handle left, or its close was already requested) leaves no close in flight and
  // no settle: the listeners that waited for the drops run again.
  if (sentNothing) {
    notifyCloseSettledListeners(record);
  }
}

function notifyCloseSettledListeners(record: SessionRecord): void {
  for (const listener of [...record.closeSettledListeners]) {
    listener();
  }
}

/**
 * Records a close a module dropped because the session's close was in flight (`claimSessionClose` returned `null`), to be
 * sent once that close settles canceled (ADR 04 Amendments 2026-12-03, the final review).
 * @param session The session.
 * @param replay Sends the dropped close again.
 * @param focusOut Whether the focus left the popup for the page, which the anchor's component hears of when the close in
 * flight commits (`onFocusLeftBehindClose`).
 */
export function noteDroppedClose(session: InteractionSession, replay: () => void, focusOut = false): void {
  const record = session as SessionRecord;
  const reason = record.closeInFlight?.reason;
  const anchor = focusOut && reason !== 'focus-out' && reason !== 'outside-press' ? record.domReferenceElement : null;
  record.droppedCloses.push({ at: performance.now(), replay, focusLeft: anchor });
}

// Base UI's close moves the focus back to the trigger before the next key, so a Tab behind an Escape leaves from the trigger,
// and a field hears its blur. On Server the Tab can leave from the popup while the Escape's close is in flight: the trigger has
// no blur, and the focus-out's close is dropped (ADR 04 Amendments 2026-12-16). A focus-out or outside-press close tells the
// field by itself (SEL-FOC-10).
const focusLeftListeners = new WeakMap<Element, () => void>();

/**
 * Listens for a focus that left an anchor's popup for the page behind another close, once that close commits.
 * @param anchor The popup's anchor.
 * @param listener Called after the commit.
 * @returns Stops listening.
 */
export function onFocusLeftBehindClose(anchor: Element, listener: () => void): () => void {
  focusLeftListeners.set(anchor, listener);
  return () => {
    if (focusLeftListeners.get(anchor) === listener) {
      focusLeftListeners.delete(anchor);
    }
  };
}

function discardDroppedCloses(record: SessionRecord): void {
  const dropped = record.droppedCloses.splice(0);
  const anchor = record.open ? undefined : dropped.find((close) => close.focusLeft)?.focusLeft;
  if (anchor) {
    focusLeftListeners.get(anchor)?.();
  }
}

/**
 * Determines whether the session holds a dropped close made before `at` (the page's `performance.now()`), which Base UI
 * would have run before then.
 * @param session The session.
 * @param at The time to compare with.
 * @returns `true` when the first dropped close came before `at`.
 */
export function hasDroppedCloseBefore(session: InteractionSession, at: number): boolean {
  const first = (session as SessionRecord).droppedCloses[0];
  return first !== undefined && first.at < at;
}

/** Whether the popup has yet to end its closing in C#, also where C# has opened it again meanwhile. */
export function isSessionEnding(session: InteractionSession): boolean {
  return (session as SessionRecord).ending;
}

/**
 * Determines whether a close the session's modules asked for is in flight: claimed (`claimSessionClose`, every close
 * request of this module's handles and the focus manager's focus-out) and not yet answered by C#, or one of this module's
 * own whose outcome its invocation's answer has yet to bring (ADR 04 Amendments 2026-12-04).
 * @param session The session.
 * @returns `true` while such a close awaits C#'s answer.
 */
export function isSessionCloseInFlight(session: InteractionSession): boolean {
  const record = session as SessionRecord;
  return record.closeBefore !== null || record.closeInFlight !== null || record.closeAwaitingAnswer !== null;
}

/**
 * Determines whether the listeners of `subscribeCloseSettled` run because a close was lost with the connection, so whoever
 * asked for it may have left the popup seconds ago.
 * @param session The session.
 * @returns `true` while those listeners run.
 */
export function isSessionCloseLost(session: InteractionSession): boolean {
  return (session as SessionRecord).closeLost;
}

/**
 * Tells whether the popup around a session's popup has a close request on its way, as behind an Escape that closes both.
 * @param session The inner popup's session.
 * @returns Whether it has.
 */
export function isCloseAroundInFlight(session: InteractionSession): boolean {
  const { parentToken } = session as SessionRecord;
  return parentToken !== null && (sessions.get(parentToken)?.closeInFlight ?? null) !== null;
}

/**
 * Subscribes to the end of the session's claimed close in flight: C#'s update that answered it, once its state is applied
 * (a committed close's relay, or the answered counter of a canceled one), or the release of the module that claimed it
 * (its own answer, such as the focus manager's or the trigger guards').
 * @param session The session.
 * @param listener Called each time a claimed close stops being in flight.
 * @returns The unsubscribe function.
 */
export function subscribeCloseSettled(session: InteractionSession, listener: () => void): () => void {
  const record = session as SessionRecord;
  record.closeSettledListeners.add(listener);
  return () => {
    record.closeSettledListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The list's floating handle before the initial focus (CTX-KEY-05, MNU-KEY-11, CMP-KEY-24; ADR 04 Amendments 2026-12-05)
// ---------------------------------------------------------------------------------------------------------------
// Base UI's list navigation handles the floating element's keys through its React props, live from the open's commit, so
// the focus the initial focus's frame moves into the popup always meets them: a Shift+Tab then closes the popup with
// `focus-out` (useListNavigation.ts:769-797). Here the list's floating handle (the `composite` module) and the focus
// manager each attach from the popup's OnAfterRender after an import of their own, in no fixed order: on WebAssembly the
// focus manager's came first in about half the opens, by up to 50 ms under load, so the focus landed in a popup whose keys
// nothing handled, and a modal manager's Tab trap swallowed the Shift+Tab (a context menu stayed open). The `composite`
// module notes here the elements of the session's attached list floating handles; a focus manager whose popup's list
// attaches one (`initialFocusAwaitsList`) holds its initial focus until one is noted.

/**
 * Notes that one of the session's list floating handles attached to an element, or detached from it; the first attached
 * handle calls the `subscribeListFloating` listeners.
 * @param session The session.
 * @param element The element the floating handle listens on.
 * @param attached `true` at the handle's attach, `false` at its dispose.
 */
export function noteListFloating(session: InteractionSession, element: Element, attached: boolean): void {
  const record = session as SessionRecord;
  const had = record.listFloatings.size > 0;
  if (attached) {
    record.listFloatings.add(element);
  } else {
    record.listFloatings.delete(element);
  }
  if (!had && record.listFloatings.size > 0) {
    for (const listener of [...record.listFloatingListeners]) {
      listener();
    }
  }
}

/**
 * Whether one of the session's list floating handles is attached, so the popup's keys meet its list.
 * @param session The session.
 * @returns `true` while a list floating handle of the session is attached.
 */
export function hasListFloating(session: InteractionSession): boolean {
  return (session as SessionRecord).listFloatings.size > 0;
}

/**
 * Subscribes to the attach of the session's first list floating handle.
 * @param session The session.
 * @param listener Called each time the session goes from no attached list floating handle to one.
 * @returns The unsubscribe function.
 */
export function subscribeListFloating(session: InteractionSession, listener: () => void): () => void {
  const record = session as SessionRecord;
  record.listFloatingListeners.add(listener);
  return () => {
    record.listFloatingListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The anchor's focus-out before the focus manager attaches (issue 247, generalized by the review of 2026-12-03, item 3;
// ADR 04 Amendments 2026-12-03; FLT-FOC-11)
// ---------------------------------------------------------------------------------------------------------------
// Base UI's focus manager listens on the anchor from the open's commit. Here its handle attaches from the popup's
// `OnAfterRender`, after the portal's move: on Server several legs after the open's render, so a focus-out of the anchor in
// between met no listener, and the attach's initial focus pulled the focus back into a popup that stayed open. A focus-out
// of an anchor no live focus-manager handle manages is noted here while its popup is open: by each trigger handle of a
// session (below), and by a component module whose own element is the anchor (the combobox input). The next handle's first
// open sync takes the note and replays the close if Base UI's would have closed (the focus is still outside, and the
// focus-out had a related target). A focus-in of the anchor, or the open ending before any handle attached, drops it; the
// combobox input's stands although the focus returns (ADR 04 Amendments 2026-12-24), and what comes behind the return waits.

/** A focus-out of an anchor no focus-manager handle observed. */
export interface ReferenceFocusOut {
  /** The `focusout` event's snapshot, the close's event. */
  readonly event: EventInfo;
  /** The focus-out's related target, which the replay judges as Base UI's listener does (FLT-ALG-22); `null` closes nothing. */
  readonly relatedTarget: Element | null;
  /** Whether the popup it closes is still to open, for the text typed before it: no word of an earlier popup drops it. */
  readonly awaitsOpen: boolean;
  /** Whether the close comes although the focus has returned, as in Base UI, where it came first. */
  readonly stands: boolean;
  /** Whether the focus has returned to the anchor of a note that stands. */
  readonly returned: boolean;
}

/** What a component module knows of the focus-out it notes. */
export interface ReferenceFocusOutNote {
  /** Whether the popup it closes is still to open, whatever handle still manages the one before it. */
  readonly awaitsOpen?: boolean;
  /** Whether the close comes although the focus returns meanwhile. */
  readonly stands?: boolean;
  /** The element outside that was pressed, where the press gave the focus to nothing. */
  readonly pressed?: Element | null;
}

const managedReferences = new Map<Element, number>();
const pendingFocusOuts = new WeakMap<Element, ReferenceFocusOut & { readonly source: FocusEvent }>();

/**
 * Counts a focus-manager handle managing an anchor (its focus-out listener is live), or one letting it go.
 * @param reference The anchor, or `null`.
 * @param delta `1` when a handle takes the anchor, `-1` when it lets it go.
 */
export function manageReferenceFocusOut(reference: Element | null, delta: 1 | -1): void {
  if (reference === null) {
    return;
  }
  const count = (managedReferences.get(reference) ?? 0) + delta;
  if (count > 0) {
    managedReferences.set(reference, count);
  } else {
    managedReferences.delete(reference);
  }
}

/**
 * Notes a focus-out of a popup's anchor that no live focus-manager handle observes, for the next handle to replay.
 * @param reference The anchor focus left.
 * @param event The `focusout` event.
 * @param note What the caller knows of it.
 */
export function noteReferenceFocusOut(reference: Element, event: FocusEvent, { awaitsOpen = false, stands = false, pressed = null }: ReferenceFocusOutNote = {}): void {
  const noted = pendingFocusOuts.get(reference);
  if ((!awaitsOpen && managedReferences.has(reference)) || (noted?.source === event && noted.stands && !stands)) {
    return;
  }
  const relatedTarget = event.relatedTarget instanceof Element ? event.relatedTarget : pressed;
  pendingFocusOuts.set(reference, { event: eventInfo(event), relatedTarget, awaitsOpen, stands, returned: false, source: event });
}

/**
 * Tells of the focus that returned to an anchor: the noted focus-out is dropped, unless it stands.
 * @param reference The anchor.
 */
export function returnReferenceFocus(reference: Element): void {
  const note = pendingFocusOuts.get(reference);
  if (note?.stands) {
    pendingFocusOuts.set(reference, { ...note, returned: true });
  } else {
    pendingFocusOuts.delete(reference);
  }
}

/**
 * Drops the noted focus-out of an anchor whose popup was still to open: C# has answered, and does not open it.
 * @param reference The anchor.
 */
export function dropAwaitedFocusOut(reference: Element): void {
  if (pendingFocusOuts.get(reference)?.awaitsOpen) {
    pendingFocusOuts.delete(reference);
  }
}

/**
 * Drops a noted focus-out of an anchor: it took focus again, or its popup's open ended before a handle attached.
 * @param reference The anchor.
 */
export function dropReferenceFocusOut(reference: Element): void {
  pendingFocusOuts.delete(reference);
}

/**
 * Takes the noted focus-out of an anchor, once: the first open sync of the handle that manages it.
 * @param reference The anchor.
 * @returns The note, or `undefined`.
 */
export function takeReferenceFocusOut(reference: Element): ReferenceFocusOut | undefined {
  const note = pendingFocusOuts.get(reference);
  pendingFocusOuts.delete(reference);
  return note;
}

// A trigger handle notes its element's focus-out while the session's popup is open with it as the anchor: the state an
// open in flight asks for counts (Base UI's store applies a press's open at once), and so does the open its batch rendered
// (`aria-expanded`), which can land before the session's update. A bar menu's window before its focus manager arms is the
// bar's (issue 367: the trigger's blur close is held there and re-judged at the arm), so it notes nothing then.
function createAnchorFocusOutController(context: HandleContext): Controller {
  const { record } = context;
  const element = context.element as HTMLElement;
  const isOpenAnchor = (): boolean =>
    (effectiveOpen(record) && effectiveReference(record) === element) || element.getAttribute('aria-expanded') === 'true';
  // C# answered what asked for the open before the focus left without opening, so nothing is left to close.
  const onOpenDeclined = (): void => dropAwaitedFocusOut(element);
  record.events.on(OPEN_DECLINED_EVENT, onOpenDeclined);
  const cleanup = mergeCleanups(
    listen(element, 'focusout', (event: FocusEvent) => {
      if (isOpenAnchor() && !unarmedBarOpens.has(record)) {
        noteReferenceFocusOut(element, event);
      }
    }),
    listen(element, 'focusin', () => returnReferenceFocus(element)),
    // The open ended (committed closed, or C# answered the press without opening) before a handle took the note.
    onSessionChange(record, () => {
      if (!record.open && record.inFlight === null && pendingFocusOuts.get(element)?.awaitsOpen !== true) {
        dropReferenceFocusOut(element);
      }
    }),
    () => record.events.off(OPEN_DECLINED_EVENT, onOpenDeclined),
  );
  return { dispose: cleanup };
}

// ADR 04 Amendments 2026-12-25, "a list's keys before its script": Base UI's trigger and its list come in one script. Here `composite` can
// attach after the trigger, which opened its popup by then while nothing heard the arrows. The triggers and inputs that have its handle,
// with what tells whether their list is still opening:
const listTriggers = new WeakMap<Element, () => boolean>();

/**
 * Notes that the list's handle has attached to a trigger or an input, whose keys waited for it.
 * @param element The element.
 * @param opening Whether an open of the list is on its way, or its first highlight is.
 */
export function noteListTrigger(element: Element, opening: () => boolean): void {
  listTriggers.set(element, opening);
}

// The triggers of a Combobox (`InteractionsTriggerOptions.field`).
const fieldTriggers = new WeakSet<Element>();

// ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the own handle of its input and of its trigger, which holds their keys,
// has to attach as well, and the input's to report the text typed before it. Until then the list's keys would act on the items from before
// that text.
function awaitsField(trigger: Element): boolean {
  return (isTypeableElement(trigger) || fieldTriggers.has(trigger)) && awaitsFieldHandle(trigger);
}

/**
 * Whether a field's own handle, which holds its keys, is still to come, or has still to report the text typed before it.
 * @param field The field.
 * @returns Whether it is.
 */
export function awaitsFieldHandle(field: Element): boolean {
  return !ownKeyHolds.has(field) || hasEarlyInput(field);
}

function awaitsList(record: SessionRecord, trigger: Element): boolean {
  return sessions.get(record.token) === record && (awaitsField(trigger) || (listTriggers.get(trigger)?.() ?? true));
}

// The triggers and inputs whose list's handle is still to come.
const awaitingLists = new WeakSet<Element>();

/**
 * Whether the arrows pressed on a trigger or an input wait for its list's handle, and come again once it has attached.
 * @param trigger The trigger or the input.
 * @returns Whether they do.
 */
export function isBeforeList(trigger: Element): boolean {
  return awaitingLists.has(trigger) && (!listTriggers.has(trigger) || awaitsField(trigger));
}

// The first key that waits. An input's other keys edit its text; Enter and Space press a button, whose popup's keys wait behind that press
// (`holdKeysBehindOpening`). Before the input's own handle an Escape waits too, but for one that closes the list a press opened, and so do
// the keys that an empty field gives to its chips.
function startsListKeys(element: HTMLElement, event: KeyboardEvent): boolean {
  const { key } = event;
  if (key === 'Escape') {
    return awaitsField(element) && (hasEarlyInput(element) || element.getAttribute('aria-expanded') !== 'true');
  }
  if (key === 'Tab' || behindEscapeKindOf(event) !== 'keep') {
    return false;
  }
  if (!isTypeableElement(element)) {
    return key !== 'Enter' && key !== ' ';
  }
  return (
    key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' ||
    (['Backspace', 'ArrowLeft', 'ArrowRight'].includes(key) && awaitsField(element) && (element as HTMLInputElement).value === '')
  );
}

function createListKeysController({ record, element, options }: HandleContext): Controller {
  const trigger = element as HTMLElement;
  if (options.trigger?.field === true) {
    fieldTriggers.add(trigger);
  }
  if (options.trigger?.list !== true || (listTriggers.has(trigger) && !awaitsField(trigger))) {
    return { dispose() {} };
  }
  awaitingLists.add(trigger);
  // A script that has not come by the bound of the first wait may never come: the next keys wait no more.
  let stopBound: (() => void) | null = null;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isBeforeList(trigger) && startsListKeys(trigger, event)) {
      stopBound ??= record.channel?.whenAnswering(() => awaitingLists.delete(trigger)) ?? null;
      holdKeysFrom(record, event, () => awaitsList(record, trigger), true);
    }
  };
  const stop = listen(trigger, 'keydown', onKeyDown, true);
  return {
    dispose() {
      stop();
      stopBound?.();
      awaitingLists.delete(trigger);
    },
  };
}

/** A handle's channel to its twin, with the request path whose invocation settles once C# ran the request. */
interface HandleChannel extends TwinChannel {
  /**
   * Whether C# answers the handle's requests by number: a trigger's twin answers each request it ran in the session's
   * `ran` (ADR 04 Amendments 2026-12-01), so its requests are tracked in flight.
   */
  readonly numbered: boolean;
  /**
   * Sends a request to the twin's `OnRequest`, as `report` does.
   * @returns The invocation, settled with the store's result once C# ran the request inside the call (whether it applied the
   * change), or with `null` while it still runs (ADR 04 Amendments 2026-12-04).
   */
  request(payload: unknown): Promise<boolean | null | undefined>;
  /**
   * Invokes one of the twin's report methods.
   * @returns The invocation, which rejects when the call cannot reach C#.
   */
  invoke(methodName: string, payload: unknown): Promise<void>;
}

function createHandleChannel(twin: DotNetTwin, numbered: boolean): HandleChannel {
  return Object.assign(createTwinChannel(twin), {
    numbered,
    request: (payload: unknown) => twin.invokeMethodAsync<boolean | null | undefined>('OnRequest', JSON.stringify(payload)),
    invoke: (methodName: string, payload: unknown) => twin.invokeMethodAsync<void>(methodName, JSON.stringify(payload)),
  });
}

/**
 * A region's private state on a session, created on first use: each hook region keeps what Base UI keeps in its refs
 * per root store here (never in a module-level map), under its own key.
 */
function sessionSlot<T>(record: SessionRecord, key: string, create: () => T): T {
  let value = record.slots.get(key) as T | undefined;
  if (value === undefined) {
    value = create();
    record.slots.set(key, value);
  }
  return value;
}

/**
 * Subscribes to a session's applied changes: a commit the relay brought, after the state is applied (the moment Base UI's
 * effects keyed on the store re-run), and the floating element or a trigger attaching or detaching.
 * @returns The unsubscribe function.
 */
export function onSessionChange(session: InteractionSession, listener: () => void): Cleanup {
  const record = session as SessionRecord;
  record.changeListeners.add(listener);
  return () => {
    record.changeListeners.delete(listener);
  };
}

const openedListeners = new Set<(session: InteractionSession) => void>();

/**
 * Subscribes to the opens of every session: called after C#'s commit of an open is applied, which can be ahead of the open's render.
 * @param listener Called with the session that opened.
 * @returns The unsubscribe function.
 */
export function onSessionOpened(listener: (session: InteractionSession) => void): Cleanup {
  openedListeners.add(listener);
  return () => {
    openedListeners.delete(listener);
  };
}

function notifySessionChange(record: SessionRecord): void {
  for (const listener of [...record.changeListeners]) {
    listener();
  }
}

/** What a hook's controller reads: its session, its handle's element and channel, and the handle's current options. */
interface HandleContext {
  readonly record: SessionRecord;
  /** The trigger or floating element; `null` for the session handle. */
  readonly element: HTMLElement | null;
  readonly channel: HandleChannel;
  readonly twinReference: DotNetTwin;
  /** The options of the last `attach` or `update`. */
  readonly options: InteractionsOptions;
}

/** One hook's half of a handle: told after every `update`, disposed with the handle. */
interface Controller {
  update?(previous: InteractionsOptions): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------
// #region dismiss: useDismiss (FLT-DIS-01..16, FLT-KEY-01..03, FLT-PTR-26..30, FLT-ALG-17) and the `escape` point
// ---------------------------------------------------------------------------------------------------------------
// Transcribed from hooks/useDismiss.ts. The hook's refs live in the session's `dismiss` slot, shared by its three
// halves: the session handle (the document listeners, the options, the published bubbling flags), the floating handle
// (the floating prop bag) and each trigger handle (the reference prop bag). The options are the session's; a `null`
// `dismiss` is Base UI's `enabled: false`. Escape asks `escape` on the session's twin before it acts (ADR 04
// Amendments 2026-10-27, the verdict `Prevent`); Dialog's `outsidePress` function is the four data predicates.

// FLT-DIS-06: `createAttribute('inert')`, the marker the focus manager's outside marking writes (useDismiss.ts:405).
const INERT_MARKER_SELECTOR = '[data-base-ui-inert]';
// The portal node's attribute, read by Dialog's backdrop predicate (dialog/root/useDialogRoot.ts:72-76).
const PORTAL_ATTRIBUTE = 'data-base-ui-portal';
// What the `portal` module, which imports this one through `focus-manager`, keeps on a portal it has moved.
const PORTAL_STATE = Symbol.for('iodine.portal');

// One close per keydown (FLT §10 Q11, POP §16 Q7; the js/button.ts precedent): the tokens of the sessions that asked
// `escape` for a keydown, so a session's document listener skips a keydown its floating or reference listener handled.
const escapeHandled = Symbol('iodine.interactions.escapeHandled');

// FLT-KEY-01, FLT-KEY-02; MNU-EVT-14, MNU-EVT-15 (issue 251; design points 2 (a) and 10c-2b (a′) of M6 track 10, chosen
// by the user 2026-11-24; ADR 04 Amendments 2026-11-24): the token of the session whose close took an Escape that does not
// bubble. Base UI stops only React's propagation, after the
// consumer's merged onKeyDown ran (useDismiss.ts:216-228); the port leaves the native keydown running, so Blazor's
// delegated handler and the page hear it, and every other session's listener reads this mark and skips the key. The mark
// is on the event, so a synchronous close that clears the taking session before an outer listener runs keeps it.
const escapeTaken = Symbol('iodine.interactions.escapeTaken');

// FLT-KEY-01, FLT-KEY-02 (issue 251): the innermost session whose floating element the keydown passed. That listener only claims the key; the
// close runs from the document listener, after Blazor's delegated handler (registered on the document when the
// first element with a C# key handler rendered, so before any session's), because on WebAssembly a close in the
// floating element's own listener unmounts the popup before Blazor dispatches the keydown to it. The first session
// listener on the document runs the claimant's decision before its own, so the innermost popup still decides first.
const escapeClaimed = Symbol('iodine.interactions.escapeClaimed');

interface EscapeMarkedEvent extends KeyboardEvent {
  [escapeHandled]?: Set<string>;
  [escapeTaken]?: string;
  [escapeClaimed]?: { token: string; ran: boolean };
}

// FLT-KEY-01, FLT-KEY-02 (issue 251; design point 10c-2c (vii) of M6 track 10, chosen by the user 2026-11-24): the
// sessions' document keydown listeners, in the order they were added. A claim re-adds them in that order, so they run after
// Blazor's document listener, which the popup's render may have added after them (a popup whose consumer key handler is
// the page's first C# key handler).
const escapeDocumentListeners: { doc: Document; listener: (event: KeyboardEvent) => void }[] = [];

function listenEscapeOnDocument(doc: Document, listener: (event: KeyboardEvent) => void): Cleanup {
  const entry = { doc, listener };
  escapeDocumentListeners.push(entry);
  doc.addEventListener('keydown', listener);
  return () => {
    const index = escapeDocumentListeners.indexOf(entry);
    if (index >= 0) {
      escapeDocumentListeners.splice(index, 1);
    }
    doc.removeEventListener('keydown', listener);
  };
}

/** Claims an Escape for the session whose floating element it passed first (the innermost). */
function claimEscapeKeyDown(record: SessionRecord, event: KeyboardEvent): void {
  if (event.key !== 'Escape' || (event as EscapeMarkedEvent)[escapeClaimed] !== undefined) {
    return;
  }
  (event as EscapeMarkedEvent)[escapeClaimed] = { token: record.token, ran: false };
  for (const { doc, listener } of escapeDocumentListeners) {
    doc.removeEventListener('keydown', listener);
    doc.addEventListener('keydown', listener);
  }
}

// useDismiss.ts:151-157.
/** The touch an outside `touchstart` records. */
interface DismissTouchState {
  startTime: number;
  startX: number;
  startY: number;
  dismissOnTouchEnd: boolean;
  dismissOnMouseDown: boolean;
}

/** What `useDismiss` keeps in refs for one popup, shared by the session's three dismissal halves. */
interface DismissState {
  /** The options the session handle last received; `null` while dismissal is off or no session handle is attached. */
  options: DismissOptions | null;
  /** The session handle's context that stored `options`. */
  owner: HandleContext | null;
  pressStartedInside: boolean;
  pressStartPrevented: boolean;
  /** Ignore only the very next outside click after dragging from inside to outside. */
  suppressNextOutsideClick: boolean;
  /** A click whose press began before the popup opened is the tail of that gesture, not an outside press. */
  sawPressWhileOpen: boolean;
  isComposing: boolean;
  currentPointerType: string;
  touchState: DismissTouchState | null;
  /** Whether a close was requested and the relay has not brought the next open since. */
  disarmed: boolean;
  /** The dismissal sequence when C# last sent options carrying `nestedEscapeGate`, or 0. */
  gateSequence: number;
  cancelDismissOnEndTimeout: Timer;
  /** The end of the touch window `cancelDismissOnEndTimeout` runs, on the events' clock (`timeStamp`); `null` without one. */
  touchCancelAt: number | null;
  clearInsideReactTreeTimeout: Timer;
  /** Outlives the listeners' re-installs, so a pending reset cannot leave `isComposing` stuck. */
  compositionTimeout: Timer;
  // ContextMenu's outside-press grace (M5 track 2).
  /** Runs while an open's outside-press grace lasts. */
  graceTimeout: Timer;
  /** Re-runs the session handle's listener effect when a press-requested open starts or ends; `null` without one. */
  resync: (() => void) | null;
  /**
   * Runs a recorded press event through the outside-press listeners, as their capture and target phases would have run
   * it, while they are installed; `null` otherwise (issue 367; audit 2026-12-01, popup-floating F1).
   */
  replayPress: ((event: Event) => void) | null;
  /** The press events recorded while the session was open with no floating element, in order; a close drops them. */
  pendingPresses: RecordedPress[];
  /** The dispatched press events the outside-press listeners have run, live or replayed, so none is judged twice. */
  judgedPresses: WeakSet<Event>;
}

/** A press event recorded before the outside-press listeners were installed (`withComposedPath`'s view of it). */
interface RecordedPress {
  readonly event: Event;
  /** The document the recorder listened on; `null` for a press another path recorded (issue 367's held blur). */
  readonly doc: Document | null;
}

/** The most press events a session keeps while its floating element is not attached; the oldest go first. */
const MAX_RECORDED_PRESSES = 32;

// Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27): a held bar trigger blur that a press outside caused
// is replayed through the outside-press path, with the same gates, once the listener is installed (the floating attach).
function replayOutsidePress(record: SessionRecord, event: PointerEvent): void {
  const state = dismissState(record);
  if (state.replayPress !== null) {
    state.replayPress(event);
    return;
  }
  // The review of 2026-12-01 (F1): the session's own recorder may already hold the same press.
  const dispatched = dispatchedEvent(event);
  if (!state.pendingPresses.some((press) => dispatchedEvent(press.event) === dispatched)) {
    recordPress(state, { event, doc: null });
  }
}

/**
 * Whether a press the document saw may have been inside an element that a closed shadow root hides from it: the path
 * reaches the host of a shadow root holding the element, and not the root itself (an open root is in the path).
 * @param event The press, as the document saw it.
 * @param element The element.
 * @returns `true` when the document cannot tell.
 */
function mayBeInsideClosedRoot(event: Event, element: Element | null): boolean {
  const path = event.composedPath();
  let node: Node | null = element;
  while (node !== null) {
    const root = node.getRootNode();
    if (!isShadowRootNode(root)) {
      return false;
    }
    if (path.includes(root.host) && !path.includes(root)) {
      return true;
    }
    node = root.host;
  }
  return false;
}

function recordPress(state: DismissState, press: RecordedPress): void {
  const queue = state.pendingPresses;
  // The review of 2026-12-01: a touch drag is many `touchmove`s, and only its farthest one from the `touchstart` decides
  // (FLT-PTR-27's 5 and 10 px), so a gesture keeps one, and the cap cannot evict its `touchstart`.
  if (press.event.type === 'touchmove') {
    const last = queue.at(-1);
    if (last !== undefined && last.event.type === 'touchmove') {
      let start: RecordedPress | undefined;
      for (let index = queue.length - 1; index >= 0 && start === undefined; index--) {
        if (queue[index]!.event.type === 'touchstart') {
          start = queue[index];
        }
      }
      if (start !== undefined && touchDistance(start.event, press.event) <= touchDistance(start.event, last.event)) {
        return;
      }
      queue.pop();
    }
  }
  if (queue.length >= MAX_RECORDED_PRESSES) {
    queue.shift();
  }
  queue.push(press);
}

function touchDistance(from: Event, to: Event): number {
  const start = (from as TouchEvent).touches?.[0];
  const end = (to as TouchEvent).touches?.[0];
  if (start === undefined || end === undefined) {
    return 0;
  }
  return Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY);
}

/** Re-arms a session that requested a close: C# answered a request (canceled ones included). */
function rearmDismiss(record: SessionRecord): void {
  const state = record.slots.get('dismiss') as DismissState | undefined;
  if (state !== undefined) {
    state.disarmed = false;
  }
}

// ADR 04 Amendments 2026-11-11 (menu.others.spec.ts:205 on Server, PR 233's run 42954678792; option (b), settled by the
// orchestrator 2026-11-11): Base UI's popup is open from its press's commit, inside the press. On Server the commit reaches
// the session a round trip after the popup renders, and an Escape in between found the nested popup closed, so its parent
// closed. A press that opens the closed popup counts as open for Escape dismissal from its request until C# answers it:
// committed (the relay), or canceled or vetoed (the answered counter, which a declined press moves, (b1)). Outside presses
// keep the committed state, so the opening press can never count as outside its own popup.
/**
 * Whether a session counts as open for Escape dismissal: it is open, or a press's or a list key's request to open it awaits C#.
 * @param record The session.
 * @returns `true` while open, while the press-requested open is the pending request, or while a list's open awaits C#.
 */
function isOpenForDismissal(record: SessionRecord): boolean {
  return record.open || record.listOpen !== null || (record.pressOpen !== null && record.pending === record.pressOpen) || isBarMenuFocusOpening(record);
}

// Issue 540: the next menu of a bar is open in Base UI from the commit of the arrow key that moved the focus to its trigger,
// so an Escape right behind that key closes it. On Server its open was in flight, and the Escape closed the menu left behind.
function isBarMenuFocusOpening(record: SessionRecord): boolean {
  const asked = record.inFlight;
  return asked !== null && asked.open && asked.reason === 'trigger-focus' && barMenuOpenRequests.has(record);
}

/**
 * Determines whether the focus has gone on to the trigger of another menu of the session's bar, which is open or whose open awaits
 * C#. In Base UI that open closed the session's menu in the same commit; here its close, and the batch that hides it, come later
 * (ADR 04 Amendments 2026-12-26, "the next menu of a bar has the focus").
 * @param session A menu's session.
 * @param focused The element that has the focus.
 * @returns `true` until the other menu closes or C# declines its open, which `subscribeCloseSettled` tells.
 */
export function isNextBarMenuFocused(session: InteractionSession, focused: Element | null): boolean {
  const record = session as SessionRecord;
  if (!isBarMenu(record)) {
    return false;
  }
  return [...sessions.values()].some((other) =>
    other !== record && other.parentToken === record.parentToken && isBarMenuTakingOver(other) && other.triggerElements.hasMatchingElement((trigger) => trigger === focused));
}

function isBarMenuTakingOver(record: SessionRecord): boolean {
  return record.open || isBarMenuFocusOpening(record);
}

// ADR 04 Amendments 2026-12-26, "the focus of a bar's trigger behind a close": C# says that a menu of the bar is open until it has heard of
// the close. The task that asks for one still has it open: Base UI renders behind it.
function hasOpenBarMenu(record: SessionRecord): boolean {
  return [...sessions.values()].some((other) =>
    other.parentToken === record.parentToken && isBarMenuTakingOver(other) && ((other.closeInFlight === null && !other.openTakenBack) || other.closeRequestedInTask));
}

// The other menus of the bar hear that this one closed, or never opened.
function tellBarOfEnd(record: SessionRecord): void {
  for (const other of [...sessions.values()]) {
    if (other !== record && other.parentToken === record.parentToken) {
      notifyCloseSettledListeners(other);
    }
  }
}

/** The session event of an open a press or a list's key asked for that C# answered without opening, or, with `true`, never answered. */
export const OPEN_DECLINED_EVENT = 'opendeclined';

// The review of the scenario suite, 2026-12-16: in Base UI the next key after the opening press or arrow key meets the open
// popup. On Server it comes inside the request's round trip, while the session is closed.
/**
 * The trigger whose press, list key or focus asked for the open that awaits C#, or the input whose typed text did.
 * @param session The session.
 * @returns The trigger, or `null` while the popup is open or no such open is pending.
 */
export function openingTriggerOf(session: InteractionSession): Element | null {
  const record = session as SessionRecord;
  // The popup a close is still to end is not the one the press behind that close asked for.
  if (record.open && !isCloseAhead(record)) {
    return null;
  }
  if (record.typedOpen !== null) {
    return record.typedOpen;
  }
  // Not the request in flight: C# says it ran that one before a popup kept mounted tells the session of its open.
  const trigger = isOpenForDismissal(record) ? (record.listOpen ?? record.pressOpen?.trigger ?? null) : null;
  if (trigger !== null) {
    return trigger;
  }
  // The next menu of a bar opens as its trigger takes the focus.
  const asked = record.inFlight;
  return asked !== null && asked.open && asked.reason === 'trigger-focus' ? asked.trigger : null;
}

/**
 * The event of the press that opened the popup, or of the one that has asked for it, which the close before it does not take back.
 * @param session The session.
 * @returns The event, or `undefined`.
 */
export function openingEventOf(session: InteractionSession): Event | undefined {
  const record = session as SessionRecord;
  return record.pressOpen?.event ?? record.dataRef.current.openEvent;
}

/**
 * Whether an Escape or a press took the session's open back: the open or its list may still arrive, and the close after it.
 * @param session The session.
 * @returns `true` until that close commits or is canceled, or another open is asked for.
 */
export function isOpenTakenBack(session: InteractionSession): boolean {
  return (session as SessionRecord).openTakenBack;
}

// The scenario suite, 2026-12-15: the same round trip after a key. Base UI's popup is open from its arrow key's commit, so an
// Escape right after closes it; on Server the closed session left that Escape to the dialog around the list.
/**
 * Sends a list's request to open its popup on a key, and counts the popup as open for Escape dismissal until C# answers:
 * with the commit, or through the answered counter when nothing opened.
 * @param session The session.
 * @param trigger The trigger the key was pressed on.
 * @param channel The handle's channel; WebAssembly's answers inside `send`.
 * @param send Sends the request.
 */
export function requestListOpen(session: InteractionSession, trigger: Element, channel: TwinChannel, send: () => Delivery): void {
  const record = session as SessionRecord;
  record.openTakenBack = false;
  const opens = !record.open;
  setListOpen(record, opens ? trigger : null);
  const delivery = send();
  if (channel.synchronous) {
    setListOpen(record, null);
    if (opens && record.open) {
      holdKeysBehindOpening(record, () => false, trigger);
    }
  } else if (record.listOpen !== null) {
    awaitAnswer(record, channel, delivery);
    // ADR 04 Amendments 2026-12-25, "the keys behind the arrow that opens a menu with a filter".
    holdKeysBehindOpening(record, () => record.listOpen === trigger, trigger);
  }
}

// ADR 04 Amendments 2026-12-30, "an arrow on a trigger that has gone": C# hears nothing more of a trigger it has removed, so it answers none
// of its requests. As with a press on it, the popup is not opened.
/**
 * Ends the wait for the open a list's trigger asked for, as the trigger goes: C# neither opens nor answers.
 * @param session The session.
 * @param trigger The trigger, whose list handle is disposed.
 */
export function endListOpen(session: InteractionSession, trigger: Element): void {
  const record = session as SessionRecord;
  if (record.listOpen !== trigger) {
    return;
  }
  setListOpen(record, null);
  if (!awaitsAnswer(record)) {
    stopAwaitingAnswer(record);
  }
  record.events.emit(OPEN_DECLINED_EVENT);
}

// The review of the fixes, 2026-12-16: Base UI opens a Combobox in its typed change's handler. On Server C# decides that open,
// so nothing here has asked for it. The input handles its own Escape meanwhile, so the dismissal does not count it as open.
/**
 * Notes that C# is about to open the popup for a text typed into an input, or that it answered the text without opening.
 * @param session The session.
 * @param input The input, or `null` when no open comes.
 */
export function expectTypedOpen(session: InteractionSession, input: Element | null): void {
  const record = session as SessionRecord;
  const ends = input === null && record.typedOpen !== null;
  // A popup that closes is as good as closed: the text typed meanwhile opens it again.
  record.typedOpen = record.open && !awaitsClose(record) ? null : input;
  record.openTakenBack &&= input === null;
  if (ends) {
    record.events.emit(OPEN_DECLINED_EVENT);
  }
}

function setListOpen(record: SessionRecord, trigger: Element | null): void {
  if (record.listOpen !== trigger) {
    record.listOpen = trigger;
    // The list's key takes the focus into the popup.
    record.opensInPlace &&= trigger === null;
    (record.slots.get('dismiss') as DismissState | undefined)?.resync?.();
  }
}

/**
 * Starts or ends a press-requested open, and re-runs the session's listener effect.
 * @param record The session.
 * @param request The press's request, or `null` to end it.
 */
function setPressOpen(record: SessionRecord, request: PendingRequest | null): void {
  if (record.pressOpen === request) {
    return;
  }
  record.pressOpen = request;
  (record.slots.get('dismiss') as DismissState | undefined)?.resync?.();
}

/**
 * Whether a session is a dialog's (Dialog, AlertDialog, Drawer), by the press rule C# sends for dialogs alone.
 * @param session The session.
 * @returns `true` for a dialog's session.
 */
export function isDialogSession(session: InteractionSession): boolean {
  return ((session as SessionRecord).slots.get('dismiss') as DismissState | undefined)?.options?.singleTouch === true;
}

function dismissState(record: SessionRecord): DismissState {
  return sessionSlot(record, 'dismiss', () => ({
    options: null,
    owner: null,
    pressStartedInside: false,
    pressStartPrevented: false,
    suppressNextOutsideClick: false,
    sawPressWhileOpen: false,
    isComposing: false,
    currentPointerType: '',
    touchState: null,
    disarmed: false,
    gateSequence: 0,
    graceTimeout: createTimer(),
    resync: null,
    replayPress: null,
    pendingPresses: [],
    judgedPresses: new WeakSet(),
    touchCancelAt: null,
    cancelDismissOnEndTimeout: createTimer(),
    clearInsideReactTreeTimeout: createTimer(),
    compositionTimeout: createTimer(),
  }));
}

/**
 * Normalizes the bubbling flags of a dismissal: a boolean applies to both keys; otherwise Escape does not bubble and
 * outside presses do, unless a key says otherwise.
 * @param bubbles The option.
 * @returns The two flags.
 */
export function normalizeBubbles(
  bubbles?: boolean | { escapeKey?: boolean | null | undefined; outsidePress?: boolean | null | undefined } | null,
): { escapeKey: boolean; outsidePress: boolean } {
  return {
    escapeKey: typeof bubbles === 'boolean' ? bubbles : (bubbles?.escapeKey ?? false),
    outsidePress: typeof bubbles === 'boolean' ? bubbles : (bubbles?.outsidePress ?? true),
  };
}

// useDismiss.ts:164-167.
function clearInsideReactTree(record: SessionRecord): void {
  dismissState(record).clearInsideReactTreeTimeout.clear();
  record.dataRef.current.insideReactTree = false;
}

// useDismiss.ts:234-237 (FLT-DIS-12).
function markInsideReactTree(record: SessionRecord): void {
  record.dataRef.current.insideReactTree = true;
  dismissState(record).clearInsideReactTreeTimeout.start(0, () => clearInsideReactTree(record));
}

// useDismiss.ts:239-258 (FLT-DIS-12).
function markPressStartedInsideReactTree(record: SessionRecord, event: MouseEvent): void {
  const state = dismissState(record);
  if (!record.open || event.button !== 0) {
    return;
  }
  // Only presses that start within the floating DOM subtree are inside, so nested portals do not suppress the parent.
  if (!contains(record.floatingElement, getTarget(event) as Element | null)) {
    return;
  }
  if (!state.pressStartedInside) {
    state.pressStartedInside = true;
    state.pressStartPrevented = false;
  }
}

// useDismiss.ts:260-274 (FLT-DIS-13).
function markInsidePressStartPrevented(record: SessionRecord, event: MouseEvent): void {
  const state = dismissState(record);
  if (!record.open || !event.defaultPrevented) {
    return;
  }
  if (state.pressStartedInside) {
    state.pressStartPrevented = true;
  }
}

// useDismiss.ts:169-178 (FLT-KEY-02, FLT-DIS-10): an open descendant in the session forest that does not bubble.
// Issue 156 (M5 track 2; ADR 04 Amendments 2026-11-03 (5), chosen by the user 2026-11-03): Base UI's dismissal reads the tree
// of the render before the keydown (useFloating.ts:90-118), so within one keydown a child that has just closed, or whose
// popup has just left the document, still blocks its parent, whatever order the sessions' listeners run in. The first
// Escape listener of a keydown records the forest's nodes (their parents, open states and Escape bubbling) before any
// listener closes a popup, and every session's check reads that record for the keydown. Design point 11.6's in-flight rule
// stays the hover cascade's (ADR 04 Amendments 2026-10-29), and the outside press keeps the committed state. A later keydown
// reads a child whose close is in flight as closed (ADR 04 Amendments 2026-12-02): React flushed that close before it, so
// a second Escape inside the close's round trip reaches the parent, as in Base UI.
const nodesAtKeydownStart = new WeakMap<Event, readonly SessionNode[]>();

function recordNodesAtKeydownStart(record: SessionRecord, event: KeyboardEvent): readonly SessionNode[] {
  let nodes = nodesAtKeydownStart.get(event);
  if (nodes === undefined) {
    // ADR 04 Amendments 2026-11-11: a nested popup whose press-requested open awaits C# blocks its parent's Escape. A
    // kept-mounted popup is a node while closed, and its press-requested open counts as open.
    const recorded = record.tree.nodesRef.current.map((node): SessionNode => {
      const context = node.context;
      const session = node.id === undefined ? undefined : sessions.get(node.id);
      const open = context !== undefined && (context.open || (session !== undefined && isOpenForDismissal(session))) && !(session !== undefined && session.closeInFlight !== null);
      return {
        id: node.id,
        parentId: node.parentId,
        context: context === undefined ? undefined : { open, dataRef: { current: { ...context.dataRef?.current } } } as SessionNode['context'],
      };
    });
    // A popup's node joins the forest with its floating element's handle, which on Server attaches a round trip or more
    // after the open's render, later than the session's own update (menu.others.spec.ts:205: the dialog's session was open
    // at the Escape, its node not yet in the forest). Until then an open session, or a press-requested open, is recorded
    // from its session, under the parent token its root sent; Base UI's popup is a node from its render.
    for (const session of sessions.values()) {
      if (session.parentToken !== null && isOpenForDismissal(session) && session.closeInFlight === null && !(session.hasNode && session.floatingElement !== null)) {
        recorded.push({
          id: session.token,
          parentId: session.parentToken,
          context: { open: true, dataRef: { current: { ...session.dataRef.current } } } as SessionNode['context'],
        });
      }
    }
    nodes = recorded;
    nodesAtKeydownStart.set(event, nodes);
  }
  return nodes;
}

// DLG-KEY-04 (useDialogRoot.ts:28,84; ADR 04 Amendments 2026-12-02): a dialog's `escapeKey` is `isTopmost`, which React
// sets again in the flush that closes its nested dialog, before the next keydown. C# sends the gate with the commit, a
// round trip later on Server, so the module keeps the Escape listener of a gated dialog (`listensForEscape`) and lifts the
// gate itself once every open popup nested in the dialog is closing. The guess yields to C#: a nested close C# commits
// counts only until C# sends the dialog's dismissal again, and a close C# declines ends its close in flight with the
// answer.
function listensForEscape(options: DismissOptions | null): boolean {
  return options !== null && (options.escapeKey !== false || options.nestedEscapeGate === true);
}

/**
 * Whether a dialog's nested gate is lifted in the browser: no session nested in it (in the session forest, at any depth) is
 * open without a close in flight in it or between them, and at least one is closing, or closed by a close it requested
 * after C# last sent the gate.
 * @param record The dialog's session.
 * @param options Its dismissal options.
 * @param state Its dismissal state.
 * @returns `true` when the gate is lifted.
 */
function nestedEscapeGateLifted(record: SessionRecord, options: DismissOptions, state: DismissState): boolean {
  if (options.nestedEscapeGate !== true) {
    return false;
  }
  let lifted = false;
  for (const session of sessions.values()) {
    const closing = closingBelow(session, record);
    if (closing === undefined) {
      continue;
    }
    if (closing) {
      lifted = true;
    } else if (isOpenForDismissal(session)) {
      return false;
    } else if (session.requestedCloseSequence > state.gateSequence) {
      lifted = true;
    }
  }
  return lifted;
}

/**
 * Walks a session's parents up to an ancestor.
 * @returns `undefined` when the session is not nested in the ancestor; otherwise whether it, or a session between them,
 * has a close in flight.
 */
function closingBelow(session: SessionRecord, ancestor: SessionRecord): boolean | undefined {
  let closing = false;
  let current = session;
  for (let depth = 0; depth < sessions.size; depth++) {
    if (current === ancestor) {
      return undefined;
    }
    if (current.closeInFlight !== null) {
      closing = true;
    }
    const parentToken = current.parentToken;
    if (parentToken === null) {
      return undefined;
    }
    if (parentToken === ancestor.token) {
      return closing;
    }
    const parent = sessions.get(parentToken);
    if (parent === undefined) {
      return undefined;
    }
    current = parent;
  }
  return undefined;
}

function hasBlockingChild(record: SessionRecord, bubbleKey: '__escapeKeyBubbles' | '__outsidePressBubbles', nodes: readonly SessionNode[] = record.tree.nodesRef.current): boolean {
  const nodeId = record.dataRef.current.floatingContext?.nodeId;
  const children = getNodeChildren(nodes, nodeId);
  return children.some((child) => child.context?.open && !child.context.dataRef?.current[bubbleKey]);
}

// useDismiss.ts:180-185.
function isEventWithinOwnElements(record: SessionRecord, event: Event): boolean {
  return isEventTargetWithin(event, record.floatingElement) || isEventTargetWithin(event, record.domReferenceElement);
}

// Whether the focus is in the popup, on one of its triggers (a Combobox's input is one) or in an open popup inside it.
function holdsFocus(record: SessionRecord): boolean {
  const active = activeElement(ownerDocument(record.floatingElement));
  const children = getNodeChildren(record.tree.nodesRef.current, record.token).map((node) => node.context?.elements?.floating ?? null);
  return [record.floatingElement, ...children].some((element) => contains(element, active)) || record.triggerElements.hasMatchingElement((trigger) => contains(trigger, active));
}

// FLT-KEY-01, FLT-KEY-02, FLT-EVT-05; ADR 04 Amendments 2026-10-27 and 2026-11-24 (issue 251).
/**
 * Closes the popup on Escape: an open, enabled, not composing popup with no open descendant that keeps Escape asks
 * `escape` on its session's twin, then prevents the keydown and marks it taken as the verdict says (never marking it when
 * Escape bubbles), and on Server reports the close itself. A keydown another session took is left alone. A keydown this session already handled, or a second Escape
 * before the next open arrives, is left alone; a top-level popup keeps one made while its own close is in flight as a drop,
 * sent if C# answers that close canceled.
 */
function closeOnEscapeKeyDown(record: SessionRecord, event: KeyboardEvent): void {
  if (event.key !== 'Escape') {
    return;
  }
  const nodesAtStart = recordNodesAtKeydownStart(record, event);
  const state = dismissState(record);
  const options = state.options;
  if (!isOpenForDismissal(record) || options === null || (options.escapeKey === false && !nestedEscapeGateLifted(record, options, state))) {
    return;
  }
  // Issue 540: behind the keys an opening list holds, the Escape waits with them.
  if (escapeKeyHolders.get(record)?.(event) === true) {
    return;
  }
  // FLT-KEY-02 (issue 251): the innermost popup decides first, whichever session's document listener runs first.
  const claim = (event as EscapeMarkedEvent)[escapeClaimed];
  if (claim !== undefined && !claim.ran) {
    claim.ran = true;
    const claimant = sessions.get(claim.token);
    if (claimant !== undefined && claimant !== record) {
      closeOnEscapeKeyDown(claimant, event);
    }
  }
  const handled = (event as EscapeMarkedEvent)[escapeHandled];
  if (handled?.has(record.token)) {
    return;
  }
  const taken = (event as EscapeMarkedEvent)[escapeTaken];
  if (taken !== undefined && taken !== record.token) {
    return;
  }
  // Wait until IME is settled: Escape while composing closes the compose menu, not the popup. The flag covers Safari,
  // which fires `compositionend` before `keydown`; `isComposing` covers compositions that began while closed.
  if (state.isComposing || event.isComposing) {
    return;
  }
  // The innermost open popup takes the key (FLT-KEY-02): with Escape not bubbling, an open descendant in the session
  // forest that does not bubble it blocks this popup.
  const escapeKeyBubbles = normalizeBubbles({ escapeKey: options.bubblesEscapeKey, outsidePress: options.bubblesOutsidePress }).escapeKey;
  if (!escapeKeyBubbles && hasBlockingChild(record, '__escapeKeyBubbles', nodesAtStart)) {
    return;
  }
  const channel = record.channel;
  if (channel === null) {
    return;
  }
  if (state.disarmed) {
    // ADR 04 Amendments 2026-12-04: a top-level popup's Escape while its own close is in flight is kept as a drop, sent once
    // C# answers that close canceled, as Base UI's Escape after a canceled close closes. The keydown is left alone, as for
    // a close that commits, the likelier answer; a nested popup's is the parent's (ADR 04 Amendments 2026-12-02).
    if (record.closeInFlight !== null && record.parentToken === null) {
      if (handled) {
        handled.add(record.token);
      } else {
        (event as EscapeMarkedEvent)[escapeHandled] = new Set([record.token]);
      }
      requestOpenChange(record, channel, false, 'escape-key', event);
    }
    return;
  }
  if (handled) {
    handled.add(record.token);
  } else {
    (event as EscapeMarkedEvent)[escapeHandled] = new Set([record.token]);
  }
  // On WebAssembly C# requests the close inside the decider; the pending request pairs the relay with this keydown.
  if (channel.synchronous) {
    record.pending = { open: false, reason: 'escape-key', event };
  }
  // An answer C# sends while the request is being made (a commit-path `update` inside the dispatch) already re-armed
  // the session, so the disarm below applies only when none arrived (design point 10).
  const answeredBefore = record.answered;
  const verdict = decide(channel, ESCAPE_POINT, event, 'prevent-and-stop');
  let sent = true;
  if (!channel.lastDecisionWasSynchronous) {
    sent = requestOpenChange(record, channel, false, 'escape-key', event);
  }
  const accepted = verdict === 'prevent-and-stop' || verdict === 'prevent';
  if (accepted) {
    event.preventDefault();
  }
  if (!escapeKeyBubbles && (verdict === 'prevent-and-stop' || verdict === 'stop')) {
    // FLT-KEY-01 (design point 10c-2b (a′), chosen by the user 2026-11-24): the trigger's listener and the document listener
    // run after Blazor's dispatch reached the popup's parts, so the native stop keeps the key from the window and from the
    // trigger's ancestors, as React's does in Base UI.
    (event as EscapeMarkedEvent)[escapeTaken] = record.token;
    event.stopPropagation();
  }
  // A close is pending until the relay brings the next open or C# answers the request; a cancel the verdict reports
  // leaves the session armed.
  if (accepted && sent && record.answered === answeredBefore) {
    state.disarmed = true;
  }
  if (!channel.synchronous && record.closeInFlight !== null) {
    const pressedIn = getTarget(event);
    holdKeysBehindClose(record, isElement(pressedIn) ? pressedIn : null);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The keys behind an Escape (issues 540, 542 and 543; ADR 04 Amendments 2026-12-20)
// ---------------------------------------------------------------------------------------------------------------
// Base UI closes a popup in its Escape's commit, and the next key meets what the close leaves: the trigger the focus returns
// to, or a Combobox's input, closed and with its text given back. On Server C# runs the close a round trip later, and a key
// pressed meanwhile met the closing list: it moved its highlight, chose its item or ran its command, and a Backspace shortened
// the completed text. So the keys pressed behind an Escape whose close is in flight wait, in order, on the window, before any
// listener of the page hears them, with their keyups. Once C# has answered the close and the popup has ended on the page
// (removed, unmounted by C# after its exit animation, or hidden with the focus out of it), they run as new keydowns and keyups
// on the element that has the focus then, each with the default action of a typed key where no listener prevented it. A
// Combobox's input holds the keys behind its own popup's Escape itself (`setOwnKeyHold`). The
// keys pressed until then wait too, also where C# answered before them: a committed close returns the focus once the popup's
// exit animation has ended, and a key during it met the closing list. A key that opens a list again is held there as any key
// that opens it. A key the page cannot run again in the same way (Tab, a shortcut, an input method's) and a press drop the
// keys that wait, and go on as they would: they leave nothing chosen. A close lost with the connection drops them too, as the
// keys held for a list whose open was lost, and so does a popup that has not ended by the channel's bound: run seconds late,
// they chose an item or ran a command (the review of 2026-12-20). The keyup of a key run or dropped, still to come, is
// swallowed when it comes. A session the application releases (its Root removed as it closes) has ended. WebAssembly closes
// inside the Escape's keydown, and holds nothing.

/** The keys that wait behind the Escapes of one document. */
interface EscapeHold {
  readonly doc: Document;
  readonly win: Window;
  /** The sessions whose Escape's close the keys wait for, with the element each Escape was pressed on. */
  readonly sessions: Map<SessionRecord, Element | null>;
  /** The keys, in order; `up` once the key's own keyup was held too. */
  readonly keys: { readonly key: KeptKey; up: boolean }[];
  readonly stops: (() => void)[];
  /** The choices, the closes of submenus and the opens of dialogs the keys wait for as well. */
  readonly choices: HeldChoice[];
  /** Whether every close has been answered and the keys wait for the last question or for the focus. */
  answered: boolean;
  /** What became of the keys, for a press that waits behind them. */
  readonly fate: { dropped: boolean };
  /** The focus guard a Tab that was run again reached, while it has still to send the focus on. */
  guard: Element | null;
  /** What a press outside a popup that asked for a close was made on: a Tab waits behind it wherever the focus is, and so does what is pressed behind that Tab. */
  outside: Element | null;
  /** Whether that was the press itself, ahead of the browser's move of the focus: the trigger doesn't get back what is pressed on the page. */
  beforeFocus: boolean;
}

/** The lists that hold the keys after the one that opened them, asked whether they hold an Escape too (composite). */
const escapeKeyHolders = new WeakMap<SessionRecord, (event: KeyboardEvent) => boolean>();

/**
 * Names the hold that an Escape of the session waits in, behind the keys a list of the session holds: in Base UI that Escape
 * meets what those keys left. The dismissal asks it before it closes anything.
 * @param session The session.
 * @param holder Holds the Escape and stops it, or answers `false`.
 */
export function setEscapeKeyHolder(session: InteractionSession, holder: (event: KeyboardEvent) => boolean): void {
  escapeKeyHolders.set(session as SessionRecord, holder);
}

// The fields that hold the keys behind the Escape that closes their own popup themselves (ADR 04 Amendments 2026-12-23).
const ownKeyHolds = new Map<Element, () => boolean>();

/**
 * Names a field that holds the keys pressed behind an Escape itself while the Escape closes only the field's own popup: a
 * Combobox's input, which has one queue for every key that waits, and gets its text back in its own update after the render
 * that ends the popup. The keys pressed in such a field, or on its trigger, before that wait for it (`awaitsField`).
 * @param element The field.
 * @param holds Whether it holds them now.
 * @returns Removes it.
 */
export function setOwnKeyHold(element: Element, holds: () => boolean): () => void {
  ownKeyHolds.set(element, holds);
  return () => {
    if (ownKeyHolds.get(element) === holds) {
      ownKeyHolds.delete(element);
    }
  };
}

// The triggers whose typeahead gets its labels from C# in a message of its own, behind the render that ends the popup (ADR 04 Amendments
// 2026-12-24, "a letter behind the Escape that closes the popup around its input").
const typeaheadWitnesses = new Map<Element, () => boolean>();

/**
 * Names a trigger whose typeahead can still wait for its labels as its popup ends: the keys behind the close wait on for them.
 * @param element The trigger.
 * @param awaits Whether the labels are still to come.
 * @returns Removes it.
 */
export function setTypeaheadWitness(element: Element, awaits: () => boolean): () => void {
  typeaheadWitnesses.set(element, awaits);
  return () => {
    typeaheadWitnesses.delete(element);
  };
}

/**
 * Tells whether an element is a trigger whose typeahead still waits for its labels.
 * @param element The element.
 * @returns Whether it does.
 */
export function awaitsTypeahead(element: Element | null): boolean {
  return element !== null && typeaheadWitnesses.get(element)?.() === true;
}

/**
 * Tells whether a popup whose trigger or reference is the element (Combobox's input) is open for an Escape: C# has opened it,
 * or a press or a list's key asked for the open and C# has not answered (`isOpenForDismissal`). Base UI's popup is mounted
 * from that key's commit; on Server the element's own update says so two round trips later (the review's finding 1, ADR 04
 * Amendments 2026-12-21).
 * @param element The element.
 * @returns Whether such a session is open or opening.
 */
export function isOpenForEscapeAt(element: Element): boolean {
  for (const record of sessions.values()) {
    if ((record.open || isOpenForDismissal(record)) && (record.domReferenceElement === element || record.triggerElements.hasElement(element))) {
      return true;
    }
  }
  return false;
}

/**
 * Finds the popup session an element is a trigger of.
 * @param element The element.
 * @returns The session, or `null`.
 */
export function sessionAt(element: Element): InteractionSession | null {
  for (const record of sessions.values()) {
    if (record.domReferenceElement === element || record.triggerElements.hasElement(element)) {
      return record;
    }
  }
  return null;
}

/**
 * Finds the innermost popup session an element is in.
 * @param element The element.
 * @returns The session, or `null`.
 */
export function sessionAround(element: Element): InteractionSession | null {
  let inner: SessionRecord | null = null;
  for (const record of sessions.values()) {
    if (contains(record.floatingElement, element) && (inner === null || contains(inner.floatingElement, record.floatingElement))) {
      inner = record;
    }
  }
  return inner;
}

/**
 * Tells whether C# has opened a popup whose trigger or reference is the element (Combobox's input), from the session's relay,
 * which can come ahead of the element's own update.
 * @param element The element.
 * @returns Whether such a session is open.
 */
export function isOpenAt(element: Element): boolean {
  for (const record of sessions.values()) {
    if (record.open && (record.domReferenceElement === element || record.triggerElements.hasElement(element))) {
      return true;
    }
  }
  return false;
}

// Whether a close of the open popup is on its way, asked for by a dismissal or by a press on the trigger.
function awaitsClose(record: SessionRecord): boolean {
  return record.closeBefore !== null || record.closeInFlight !== null || (record.inFlight !== null && !record.inFlight.open);
}

/**
 * Tells whether an open popup whose trigger or reference is the element (Combobox's input) is about to close.
 * @param element The element.
 * @returns Whether C# has still to answer that close.
 */
export function isClosingAt(element: Element): boolean {
  for (const record of sessions.values()) {
    if (record.open && awaitsClose(record) && (record.domReferenceElement === element || record.triggerElements.hasElement(element))) {
      return true;
    }
  }
  return false;
}

/**
 * Tells whether the popup whose trigger or reference is the element (Combobox's input) is about to close for something that came
 * before now: a close C# has still to answer, also of a popup whose open is on its way, or a focus-out or a press outside that
 * waits for the popup's handles.
 * @param element The element.
 * @returns Whether such a close is on its way.
 */
export function awaitsCloseAt(element: Element): boolean {
  if (pendingFocusOuts.get(element)?.stands) {
    return true;
  }
  for (const record of sessions.values()) {
    if (record.domReferenceElement !== element && !record.triggerElements.hasElement(element)) {
      continue;
    }
    if (awaitsClose(record) || awaitsJudgement(record)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a press on the page, made before the popup attached, has still to be judged by it, which can close it.
 * @param session The session.
 * @returns `true` until then.
 */
export function awaitsJudgement(session: InteractionSession): boolean {
  const record = session as SessionRecord;
  return (record.slots.get('dismiss') as DismissState | undefined)?.pendingPresses.some(({ event }) => !isTouchOfFinger(event) && isPressOutside(record, event)) === true;
}

// ADR 04 Amendments 2026-12-30, "a finger's touch is no press elsewhere yet": it can scroll, and its press comes with the mouse events of the
// tap, which `held-press` can keep behind the keys. A finger that moves closes a popup by itself.
const isTouchOfFinger = (event: Event): boolean =>
  event.type === 'touchstart' || event.type === 'touchend' || (event.type.startsWith('pointer') && (event as PointerEvent).pointerType === 'touch');

// ADR 04 Amendments 2026-12-24, "a press on the trigger behind one on the page": in Base UI the press on the page has closed the popup, and the
// one on the trigger opens it again. On Server the popup had still to judge the first, so the second closed it. It waits, with its keys.
function holdBehindRecordedPress(record: SessionRecord, channel: TwinChannel, trigger: Element, press: () => void): boolean {
  if (!awaitsJudgement(record)) {
    return false;
  }
  const win = ownerWindow(trigger);
  let waits = true;
  const run = (): void => {
    if (waits) {
      waits = false;
      stop();
      press();
    }
  };
  const look = (): void => {
    if (waits && awaitsJudgement(record)) {
      win.requestAnimationFrame(look);
    } else {
      run();
    }
  };
  const stop = channel.whenAnswering(run);
  win.requestAnimationFrame(look);
  if (trigger.hasAttribute(CLICK_TRIGGER_ATTRIBUTE)) {
    holdBehindAnswer([record], { pending: () => waits, holds: () => true });
  }
  return true;
}

// Whether a recorded press lies outside the triggers and the reference; whether it lies in the popup is judged once that attaches.
function isPressOutside(record: SessionRecord, event: Event): boolean {
  const target = getTarget(event) as Element | null;
  return !contains(record.domReferenceElement, target) && !record.triggerElements.hasMatchingElement((trigger) => contains(trigger, target));
}

/** Takes an opening press that would meet what C# has still to answer, with what makes it then, and tells whether it waits. */
export type PressGate = (press: () => void) => boolean;

const pressGates = new Map<Element, PressGate>();

/**
 * Lets a component module hold the presses that open or close the popup of its element behind the keys that wait there.
 * @param element The element, a trigger or the reference of the popup's session.
 * @param gate Takes a press.
 * @returns Ends it.
 */
export function setPressGate(element: Element, gate: PressGate): () => void {
  pressGates.set(element, gate);
  return () => {
    pressGates.delete(element);
  };
}

function holdPress(record: SessionRecord, press: () => void): boolean {
  for (const [element, gate] of pressGates) {
    if (record.domReferenceElement === element || record.triggerElements.hasElement(element)) {
      return gate(press);
    }
  }
  return false;
}

/**
 * Tells whether a closed popup whose trigger or reference is the element (Combobox's input) still runs its exit animation.
 * @param element The element.
 * @returns Whether an animation runs on or in such a popup.
 */
export function isExitingAt(element: Element): boolean {
  for (const record of sessions.values()) {
    if (
      !record.open &&
      (record.domReferenceElement === element || record.triggerElements.hasElement(element)) &&
      record.floatingElement?.getAnimations?.({ subtree: true }).some((animation) => animation.playState === 'running') === true
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Puts keys a list held itself behind the close of a submenu, as the key would wait that is pressed now, when the first is one that can
 * open the submenu again and the focus is on its trigger.
 * @param doc The document.
 * @param events The keydowns, in the order they were pressed.
 * @returns Whether they wait there.
 */
export function holdBehindClose(doc: Document, events: readonly KeyboardEvent[]): boolean {
  const hold = escapeHolds.get(doc);
  const first = events[0];
  const focused = activeElement(doc);
  if (hold === undefined || first === undefined || focused === null || !hold.choices.some((choice) => choice.holds(first)) || !isElementOf(hold, focused)) {
    return false;
  }
  return holdBehindEscape(doc, events);
}

/**
 * Hands the keys a list held behind an Escape it ran to the hold that Escape started, as keys pressed behind it.
 * @param doc The document.
 * @param events The keydowns, in order.
 * @returns `false` when the Escape started no hold: its close was not sent, or ran inside it.
 */
export function holdBehindEscape(doc: Document, events: readonly KeyboardEvent[]): boolean {
  const hold = escapeHolds.get(doc);
  if (hold === undefined) {
    return false;
  }
  for (const event of events) {
    joinHold(hold, { key: keptKeyOf(event), up: true });
  }
  return true;
}

/** The most keys that wait before the repeats of a key that types nothing no longer join them. */
const MAX_KEYS_BEHIND_ESCAPE = 64;

// What the person presses always joins. The repeats of a key held down come by themselves.
function joinHold(hold: EscapeHold, held: HeldKeptKey): void {
  if (hold.keys.length < MAX_KEYS_BEHIND_ESCAPE || !isIdleRepeat(held.key)) {
    hold.keys.push(held);
  }
}

const escapeHolds = new WeakMap<Document, EscapeHold>();

// The hold each closing session's Escape started, which its release ends for it.
const escapeHoldOfSession = new WeakMap<SessionRecord, EscapeHold>();

// The keydowns and keyups the hold runs, which it never holds again.
const runBehindEscape = new WeakSet<Event>();
// The events of the presses that waited behind a choice and are made again.
const pressesMadeAgain = new WeakSet<Event>();

/**
 * Notes that an event is of a press that waited and is made again (`held-press`).
 * @param event The event.
 * @returns The event.
 */
export function madeAgain<T extends Event>(event: T): T {
  pressesMadeAgain.add(event);
  return event;
}

/**
 * Tells whether an event is of a press that waited and is made again, which the person has released already.
 * @param event The event.
 * @returns Whether it is.
 */
export function isMadeAgain(event: Event): boolean {
  return pressesMadeAgain.has(event);
}

// The keydowns and keyups of kept keys (`runKeptKeys`), which an Escape among them can hold again.
const runKept = new WeakSet<Event>();

// Named keys the hold runs again; any other named key, and a shortcut, ends it.
const KEYS_BEHIND_ESCAPE: ReadonlySet<string> = new Set([
  'Enter',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

// What the hold does with a keydown: `keep` it, let it `pass` (a modifier alone), or `leave`: drop the keys and let it go on.
// An arrow that moves the caret of a field, and Shift with a named key there, change the selection, which a key run again
// cannot. Issue 547: the keys behind a press that waits for a Select's choice are judged the same way (`select`).
/**
 * Tells what a hold of keys does with a keydown: `keep` it to run again later, let it `pass` (a modifier alone), or `leave`:
 * drop what is held and let the key go on, as a key the page cannot run again in the same way (a shortcut, an input method's, an
 * arrow or Shift that moves a field's caret). A Tab is kept, as it comes after the keys before it.
 * @param event The keydown.
 * @returns The verdict.
 */
export function behindEscapeKindOf(event: KeyboardEvent): 'keep' | 'pass' | 'leave' {
  if (event.isComposing || event.which === 229 || event.key === 'Process') {
    return 'leave';
  }
  if (isKeyless(event) || PASSING_KEYS.has(event.key)) {
    return 'pass';
  }
  const target = getTarget(event);
  if (event.key === 'Tab') {
    // On a Mac, Option+Tab moves the focus too, except in Firefox. In Safari it is the key that reaches a button.
    const moves = !event.altKey || (platform.os.mac && !platform.engine.gecko);
    return event.ctrlKey || event.metaKey || !moves ? 'leave' : 'keep';
  }
  if (Array.from(event.key).length === 1) {
    const altGraph = event.getModifierState('AltGraph');
    return event.metaKey || ((event.ctrlKey || event.altKey) && !altGraph) ? 'leave' : 'keep';
  }
  if (event.ctrlKey || event.metaKey || event.altKey || !KEYS_BEHIND_ESCAPE.has(event.key)) {
    return 'leave';
  }
  if (isTypeableElement(target) && (event.shiftKey || event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    return 'leave';
  }
  return 'keep';
}

// Whether a key goes to one of the closing popups, their triggers, or the page itself once the popup's element has gone.
// A key that types a character into a field.
function isTypedLetter(event: KeyboardEvent): boolean {
  return Array.from(event.key).length === 1 && isTypeableElement(getTarget(event));
}

// A key that scrolls from any element but a field or a `select`. The arrows and Space do too, but open a trigger's popup.
function scrollsPage(event: KeyboardEvent): boolean {
  const target = getTarget(event);
  return (event.key === 'PageUp' || event.key === 'PageDown') && !isTypeableElement(target) && !(target instanceof HTMLSelectElement);
}

// ADR 04 Amendments 2026-12-24, "a letter behind the Escape that closes the popup around its input": a Combobox's input in its own popup,
// whose text opens that popup again. A key meets the popup in Base UI only while it fades out, which the page knows once C# has
// answered the Escape. A popup that does not is still there for a moment after the answer.
function opensPopupAround(hold: EscapeHold, event: Event): boolean {
  const target = getTarget(event) as Element;
  return (
    target.getAttribute('role') === 'combobox' &&
    [...hold.sessions.keys()].some((record) => contains(record.floatingElement, target)) &&
    !(hold.answered && isInFadingPopup(target))
  );
}

function isInFadingPopup(field: Element): boolean {
  const popup = closest(field, '[data-ending-style]');
  return popup?.getAnimations?.({ subtree: true }).some((animation) => animation.playState === 'running') === true;
}

// Runs the first keys that wait in the input of a popup that fades out, as far as they edit its text. An arrow or an Enter would act on
// the closing list: they wait until the text has opened the popup again, or it has gone.
function editInFadingPopup(hold: EscapeHold, focused: Element | null): void {
  const others = hold.keys.findIndex(({ key }) => !(key.key === 'Backspace' || key.key === 'Delete' || Array.from(key.key).length === 1));
  const count = others < 0 ? hold.keys.length : others;
  if (count === 0 || focused?.getAttribute('role') !== 'combobox' || !isInFadingPopup(focused)) {
    return;
  }
  const edits = hold.keys.splice(0, count);
  const pressed = edits.filter(({ up }) => !up).map(({ key }) => key);
  for (const { key } of edits) {
    runKeyBehindEscape(hold.doc, key);
  }
  if (pressed.length > 0) {
    swallowKeyUps(hold.win, pressed);
  }
}

// ADR 04 Amendments 2026-12-25, "a Tab in a popup that is about to close": from inside it the browser's Tab goes to its next control or its
// guard, and from its trigger to the guard that leads into it. The focus came back to the trigger with the close. So it does from the page
// itself, which has the focus after a press outside the popup (2026-12-26, "the keys behind a press outside a popup").
function leadsIntoPopup(hold: EscapeHold, event: Event): boolean {
  const target = getTarget(event) as Element;
  if (target === hold.doc.body || hold.outside !== null) {
    return hasFocusGuard(hold.doc);
  }
  if (hold.choices.some((choice) => choice.from === target)) {
    return true;
  }
  const guarded = target.nextElementSibling?.hasAttribute(FOCUS_GUARD_ATTRIBUTE) === true;
  return [...hold.sessions.keys()].some((record) => contains(record.floatingElement, target) || (guarded && record.triggerElements.hasElement(target)));
}

// Whether C# has still to answer a close the page asked for.
function holdsBehindClose(hold: EscapeHold): boolean {
  return [...hold.sessions.keys()].some(
    (session) => sessions.get(session.token) === session && (session.closeInFlight !== null || session.closeAwaitingAnswer !== null),
  );
}

function isBehindEscape(hold: EscapeHold, event: KeyboardEvent): boolean {
  const target = getTarget(event);
  return isElement(target) && (isElementOf(hold, target) || isBehindLastKeys(hold) || (hold.outside !== null && (hold.keys.length > 0 || (event.key === 'Tab' && hasFocusGuard(hold.doc)))));
}

// ADR 04 Amendments 2026-12-30, "a key as the popup goes": the keys that wait run within some frames of the close's answer, or once the
// application has taken the popup away. The focus can be back by then on a button of the application, which the popup knows nothing of.
function isBehindLastKeys(hold: EscapeHold): boolean {
  return hold.keys.length > 0 && (hold.answered || [...hold.sessions.keys()].some((record) => sessions.get(record.token) !== record));
}

function hasFocusGuard(doc: Document): boolean {
  return doc.querySelector(`[${FOCUS_GUARD_ATTRIBUTE}]`) !== null;
}

function isElementOf(hold: EscapeHold, target: Element): boolean {
  return target === hold.doc.body || target === hold.doc.documentElement || target === hold.guard || hold.choices.some((choice) => choice.from === target) || isInPopupsOf(hold, target);
}

function isInPopupsOf(hold: EscapeHold, target: Element): boolean {
  for (const [record, pressedOn] of hold.sessions) {
    if (target === pressedOn || contains(record.floatingElement, target) || record.triggerElements.hasElement(target) || target === record.domReferenceElement) {
      return true;
    }
  }
  return false;
}

// The choices that say which keys pressed on an element start to wait. A control outside the popups waits for those alone that name it: the way
// back into a menu, not what waits on the menu's trigger.
function choicesFor(hold: EscapeHold, target: Element): readonly HeldChoice[] {
  const own = hold.choices.filter((choice) => choice.from === target);
  return own.length > 0 && !isInPopupsOf(hold, target) ? own : hold.choices;
}

/**
 * The hold of a document's keys, a new one when none waits there.
 * @param doc The document.
 * @param win Its window.
 * @returns The hold.
 */
function escapeHoldAt(doc: Document, win: Window): EscapeHold {
  const waiting = escapeHolds.get(doc);
  if (waiting !== undefined) {
    return waiting;
  }
  const current: EscapeHold = { doc, win, sessions: new Map(), keys: [], stops: [], choices: [], answered: false, fate: { dropped: false }, guard: null, outside: null, beforeFocus: false };
  escapeHolds.set(doc, current);
  const onKeyDown = (keyEvent: KeyboardEvent): void => {
    if (runBehindEscape.has(keyEvent) || !isBehindEscape(current, keyEvent)) {
      return;
    }
    if (isHeldByField(current, keyEvent)) {
      return;
    }
    const sideArrow = (keyEvent.key === 'ArrowLeft' || keyEvent.key === 'ArrowRight') && !hasModifier(keyEvent) && current.choices.some((choice) => choice.sideArrows === true && choice.pending());
    const kind = sideArrow ? 'keep' : behindEscapeKindOf(keyEvent);
    // A second Escape right behind the first is the dismissal's own, which knows the close in flight (ADR 04 Amendments
    // 2026-12-02, 2026-12-04): it is the parent popup's, or dropped. A letter typed into a field is its text: in Base UI it
    // meets the closing popup. Behind other keys each waits with them, and behind a choice, which is no close the page asked for.
    const starts =
      current.choices.length > 0
        ? choicesFor(current, getTarget(keyEvent) as Element).some((choice) => choice.holds(keyEvent))
        : !(
            keyEvent.key === 'Escape' ||
            (current.beforeFocus && keyEvent.key !== 'Tab' && getTarget(keyEvent) === doc.body) ||
            (kind === 'keep' && isTypedLetter(keyEvent) && !opensPopupAround(current, keyEvent))
          );
    if (kind === 'pass' || (current.keys.length === 0 && !starts)) {
      return;
    }
    const opens = opensPopup(current);
    // A Tab with no key before it goes on at once where it leads to the control it reaches in Base UI: from a Combobox's input, or from the
    // trigger of a popup that has no focus to take. Shift+Tab waits with every other key, and so does a Tab behind a press that opens a popup.
    const goesOn = keyEvent.key === 'Tab' && !keyEvent.shiftKey && current.keys.length === 0 && !opens && !leadsIntoPopup(current, keyEvent) && !isBeforeFocusOf(current, keyEvent);
    if (kind === 'leave' || goesOn) {
      endEscapeHold(current);
      return;
    }
    keyEvent.stopImmediatePropagation();
    // No script can scroll as the key does, so the browser has it, and nothing in the closing popup hears it. What an opening popup has to
    // scroll is not there yet.
    if (current.keys.length === 0 && !opens && scrollsPage(keyEvent)) {
      return;
    }
    keyEvent.preventDefault();
    // The key that pressed the trigger, still down: its repeats would press what the popup focuses.
    if (opens && keyEvent.repeat) {
      return;
    }
    joinHold(current, { key: keptKeyOf(keyEvent), up: false });
  };
  // The keyup of a held key goes with it: a native button's Space clicks on its keyup, and a list's item would hear it.
  const onKeyUp = (keyEvent: KeyboardEvent): void => {
    if (runBehindEscape.has(keyEvent)) {
      return;
    }
    // With its repeats, which are one press.
    const held = current.keys.filter(({ key, up }) => !up && key.code === keyEvent.code && key.key.toLowerCase() === keyEvent.key.toLowerCase());
    if (held.length > 0) {
      for (const key of held) {
        key.up = true;
      }
      keyEvent.preventDefault();
      keyEvent.stopImmediatePropagation();
    }
  };
  // A finger that comes down can scroll: its press begins with the first mouse event of a tap, unless `held-press` keeps that one. It is
  // the click where a listener prevented the `pointerdown` (ADR 04 Amendments 2026-12-24, "a tap waits as a press does").
  let finger = false;
  const onPress = (press: PointerEvent): void => {
    finger = press.pointerType === 'touch';
    if (!finger) {
      endEscapeHold(current);
    }
  };
  const onTap = (): void => {
    if (finger) {
      endEscapeHold(current);
    }
  };
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', onKeyUp, true);
  win.addEventListener('pointerdown', onPress, true);
  win.addEventListener('mousedown', onTap, true);
  win.addEventListener('click', onTap, true);
  current.stops.push(() => {
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('keyup', onKeyUp, true);
    win.removeEventListener('pointerdown', onPress, true);
    win.removeEventListener('mousedown', onTap, true);
    win.removeEventListener('click', onTap, true);
  });
  return current;
}

/**
 * Holds the keys pressed behind an Escape, or a press outside the popup, whose close the session has in flight, until C# has answered it.
 * @param record The session.
 * @param pressedIn The element the Escape was pressed in; `null` for a press outside.
 * @param outside The event of a press outside.
 */
function holdKeysBehindClose(record: SessionRecord, pressedIn: Element | null, outside?: Event): void {
  const doc = ownerDocument(record.floatingElement ?? pressedIn);
  const win = doc.defaultView;
  if (win === null) {
    return;
  }
  const hold = escapeHoldAt(doc, win);
  hold.beforeFocus = outside !== undefined && outside.type !== 'click' && (hold.sessions.size === 0 || hold.beforeFocus);
  if (outside !== undefined) {
    const pressed = getTarget(outside);
    hold.outside = isElement(pressed) ? pressed : doc.body;
  }
  // The Escape takes the open back: the keys behind it wait for the close instead.
  const opening = hold.choices.findIndex((choice) => choice.opens === record);
  if (opening >= 0) {
    hold.choices.splice(opening, 1);
  } else if (hold.sessions.has(record)) {
    return;
  }
  hold.sessions.set(record, pressedIn);
  escapeHoldOfSession.set(record, hold);
  hold.answered = false;

  const unsubscribe = subscribeCloseSettled(record, () => {
    if (record.closeLost) {
      endEscapeHold(hold);
    } else if (record.closeInFlight === null && record.closeAwaitingAnswer === null) {
      settleEscapeHold(hold, record);
    }
  });
  hold.stops.push(unsubscribe);
}

// ADR 04 Amendments 2026-12-24, "the keys behind a choice": Base UI's list closes inside the Enter or the click that chooses, so the next
// key meets the trigger. On Server it met the closing list and was lost, or chose there.
/** The hold of the keys behind a choice. */
export interface ChoiceHold {
  /** Whether C# has still to answer the choice, or the popups' sessions to hear of the close it made. */
  pending(): boolean;
  /** Drops the keys: the choice was lost with the connection. A field keeps the text among them, but where `text` is `false`. */
  drop(text?: boolean): void;
}

/** What a choice is still waiting for, and which keys start to wait behind it. */
interface HeldChoice {
  readonly pending: () => boolean;
  readonly holds: (event: KeyboardEvent) => boolean;
  /** The session a press opens, whose popup the keys are for; not set for a close. */
  readonly opens?: SessionRecord | undefined;
  /** Whether ArrowLeft and ArrowRight in a field wait too, as they can act in its list. */
  readonly sideArrows?: boolean;
  /** The element outside the popups that has the focus, whose keys wait as well: the filter of the menu around a submenu. */
  readonly from?: Element | null;
  /** Whether the keys wait for the script of a list, which holds none itself before. */
  readonly list?: boolean;
  /** The element the first key was pressed in. A field keeps the text among the keys that are dropped. */
  readonly field?: Element | null;
  /** The session whose popup had the focus, and no focus manager yet, as it closed: C# asks for the focus's return some tasks after the popup has gone. */
  readonly returning?: SessionRecord | undefined;
}

/**
 * Holds the keys pressed behind a choice that closes its popup, as behind an Escape, until C# has answered it and the popups it closed
 * have ended. Where the popup stays open the keys go on in it.
 * @param session The session of the popup the choice was made in; the choice of a submenu's item closes the menus around it too.
 * @param pending Whether C# has still to answer the choice. Asked at each frame while a key waits.
 * @returns The hold.
 */
export function holdKeysBehindChoice(session: InteractionSession, pending: () => boolean): ChoiceHold {
  const around = sessionsAround(session as SessionRecord);
  // On Server C# answers behind the renders of the close.
  const returning = around.find((record) => record.channel?.synchronous === true && takesFocusAlong(record, ownerDocument(record.domReferenceElement)));
  return holdBehindAnswer(around, { pending, holds: () => true, returning });
}

/**
 * Where the focus is while the menu of a bar opens: in its popup, or still on its trigger, for a menu that a `Shift+Tab` closed and the
 * focus on its trigger opened again in the same task.
 * @param session The menu's session.
 * @returns Which of the two, or `null` for a popup outside a bar.
 */
export function barMenuFocus(session: InteractionSession): 'popup' | 'trigger' | null {
  const record = session as SessionRecord;
  return !isBarMenu(record) ? null : record.opensInPlace ? 'trigger' : 'popup';
}

/**
 * Holds the keys pressed behind one that closed a popup and gave the focus back to its trigger, from the first that `holds` names on: the
 * popup is open until C# has answered.
 * @param session The popup's session.
 * @param pending Whether C# has still to answer the close.
 * @param holds Whether a key on the trigger would meet the open popup.
 * @returns The hold.
 */
export function holdKeysBehindReturn(session: InteractionSession, pending: () => boolean, holds: (event: KeyboardEvent) => boolean): ChoiceHold {
  return holdBehindAnswer([session as SessionRecord], { pending, holds });
}

/**
 * Holds the Tab that goes back right behind the one that left a popup, and the keys behind it, until the popup has closed.
 * @param session The popup's session, with its close in flight.
 * @param from The control the first Tab went to.
 * @param backwards Whether the way back is a Shift+Tab.
 */
export function holdTabBackBehindLeave(session: InteractionSession, from: Element | null, backwards: boolean): void {
  // ADR 04 Amendments 2026-12-26, "a Tab back into a popup that is about to close": Base UI's popup is gone, and the key goes to its trigger. On
  // Server it met the guard of the closing popup, which took the focus with it.
  if (from !== null) {
    holdBehindAnswer([session as SessionRecord], { pending: () => isSessionCloseInFlight(session), holds: ({ key, shiftKey }) => key === 'Tab' && shiftKey === backwards, from });
  }
}

/** A look for the popup of an open: whether it has found that C# renders none now, and what ends it. */
interface PopupLook {
  none: boolean;
  readonly stop: () => void;
}

/** The frames in which WebAssembly, on the page's own thread, renders what an open renders. */
const FRAMES_OF_AN_OPEN = 4;

function endPopupLook(record: SessionRecord): void {
  record.popupLook?.stop();
  record.popupLook = null;
}

// Whether the open popup has still to take the focus. Before its focus manager is there, that is while its popup is on its way.
function awaitsPopupFocus(record: SessionRecord, trigger: Element): boolean {
  return record.initialFocusToCome?.() ?? (!record.keepsFocus && !hasNoPopup(record, trigger));
}

// ADR 04 Amendments 2026-12-29, "the keys behind a press that shows no popup yet": the application can render the popup only once its data is
// there, and in Base UI the next key goes to the trigger meanwhile. The page shows the popup's portal with the open, and waits for its script and
// what comes in it. With neither the portal nor the popup, C# is asked as often as the popup's own round trips take, once a key waits.
function hasNoPopup(record: SessionRecord, trigger: Element): boolean {
  const doc = ownerDocument(trigger);
  if (hasPopup(record) || showsPopupToCome(rootsAround(doc, trigger), record.floatingId)) {
    endPopupLook(record);
    return false;
  }
  if (record.popupLook === null && record.channel !== null && (escapeHolds.get(doc)?.keys.length ?? 0) > 0) {
    const look: PopupLook = { none: false, stop: afterOpenRenders(record.channel, ownerWindow(trigger), () => (look.none = true)) };
    record.popupLook = look;
  }
  return record.popupLook?.none === true;
}

function hasPopup({ floatingElement }: SessionRecord): boolean {
  return floatingElement !== null && showsPopup(floatingElement);
}

// Whether a look has found no popup, and none has come since.
function isWithoutPopup(record: SessionRecord): boolean {
  return record.popupLook?.none === true && !hasPopup(record);
}

// Whether the element of a popup's floating handle shows the popup: a Positioner is there without its Popup where the application has not rendered
// that yet. A Dialog's element is the popup itself, with something in it or not.
function showsPopup(floating: Element): boolean {
  return floating.childElementCount > 0 || floating.getAttribute('role') !== 'presentation';
}

// Where a popup can be: on the page, or in its trigger's shadow root.
function rootsAround(doc: Document, trigger: Element | null): readonly ParentNode[] {
  return trigger === null ? [doc] : [doc, trigger.getRootNode() as ParentNode];
}

function findPopup(roots: readonly ParentNode[], floatingId: string | undefined): Element | null {
  return floatingId === undefined ? null : (roots.map((root) => root.querySelector(`[id="${CSS.escape(floatingId)}"]`)).find((popup) => popup !== null) ?? null);
}

// The popup of a session, also before its handle has attached.
function popupOf(record: SessionRecord, doc: Document): Element | null {
  return record.floatingElement ?? findPopup(rootsAround(doc, record.domReferenceElement), record.floatingId);
}

function showsPopupToCome(roots: readonly ParentNode[], floatingId: string | undefined): boolean {
  return findPopup(roots, floatingId) !== null || roots.some((root) => Array.from(root.querySelectorAll(`[${PORTAL_ATTRIBUTE}]`)).some((portal) => !(PORTAL_STATE in portal)));
}

function afterOpenRenders(channel: TwinChannel, win: Window, callback: () => void): () => void {
  if (!channel.synchronous) {
    return channel.whenAnswering(callback, true);
  }
  let frames = 0;
  let frame = 0;
  const next = (): void => {
    frames += 1;
    if (frames === FRAMES_OF_AN_OPEN) {
      callback();
    } else {
      frame = win.requestAnimationFrame(next);
    }
  };
  frame = win.requestAnimationFrame(next);
  return () => win.cancelAnimationFrame(frame);
}

// ADR 04 Amendments 2026-12-24, "the keys behind the press that opens a dialog": Base UI's popup is open from the press's commit and takes
// the focus a frame later, so the next key meets it. On Server it met the trigger, and a Tab left for the page's next control, where an
// Enter pressed it; on WebAssembly too while the page's first popup loads its scripts. A list's trigger holds such keys itself (`composite`).
function holdKeysBehindOpening(record: SessionRecord, asked: () => boolean, trigger: Element): void {
  // ADR 04 Amendments 2026-12-25, "a focus that is in the popup already": it stays there, as in Base UI, so no focus is waited for.
  const isFocusInside = (): boolean => record.open && contains(record.floatingElement, activeElement(ownerDocument(trigger)));
  const awaitsFocus = (): boolean => sessions.get(record.token) === record && record.open && !isFocusInside() && awaitsPopupFocus(record, trigger);
  if (isBeforeList(trigger) && !isTypeableElement(trigger)) {
    // The list can be there while its popup has still to take the focus. A Combobox's input has the focus before the trigger's own handle has
    // come, and holds its keys itself.
    const awaitsTrigger = (): boolean => !(fieldTriggers.has(trigger) && isFocusInside()) && awaitsList(record, trigger);
    holdBehindAnswer([record], { pending: () => awaitsTrigger() || awaitsFocus(), holds: (event) => event.key !== 'Escape', opens: record, list: true });
    return;
  }
  const opensField = fieldSubmenuTriggers.has(trigger);
  if (!opensField && (!trigger.hasAttribute(CLICK_TRIGGER_ATTRIBUTE) || ['menu', 'listbox'].includes(trigger.getAttribute('aria-haspopup') ?? ''))) {
    return;
  }
  const pending = (): boolean => (sessions.get(record.token) === record && asked()) || awaitsFocus();
  // The dismissal counts the popup as open for an Escape (`isOpenForDismissal`).
  holdBehindAnswer([record], { pending, holds: (event) => event.key !== 'Escape' && !isFocusInside(), opens: record, from: opensField ? activeElement(ownerDocument(trigger)) : null });
}

// ADR 04 Amendments 2026-12-25, "the keys behind the one that opens a filterable submenu": its input takes the focus, so they are its.
const fieldSubmenuTriggers = new WeakSet<Element>();

/**
 * Notes that a submenu's trigger opens a popup whose field takes the focus.
 * @param trigger The trigger.
 * @returns Takes it back.
 */
export function noteFieldSubmenuTrigger(trigger: Element): () => void {
  fieldSubmenuTriggers.add(trigger);
  return () => fieldSubmenuTriggers.delete(trigger);
}

/**
 * Holds the keys pressed behind the one that opens a submenu with a field, until the field has the focus.
 * @param session The submenu's session.
 * @param trigger The submenu's trigger.
 * @param asked Whether C# has still to answer, with the renders its answer makes.
 * @param shown Whether the page shows the submenu open, which its session can hear of later; an open the application declined it never does.
 * @returns The hold.
 */
export function holdKeysBehindSubmenuOpen(session: InteractionSession, trigger: Element, asked: () => boolean, shown: () => boolean): ChoiceHold {
  const record = session as SessionRecord;
  const pending = (): boolean =>
    sessions.get(record.token) === record && (asked() || (record.open ? awaitsPopupFocus(record, trigger) : shown()));
  return holdBehindAnswer([record], { pending, holds: () => true, opens: record, sideArrows: true, from: activeElement(ownerDocument(trigger)) });
}

// ADR 04 Amendments 2026-12-24, "the keys behind a press that closes the popup": Base UI's popup is closed from the press's commit, so an
// arrow behind it opens a list again. On Server it met the popup that was still open, or whose open had only come, and was lost with it.
function holdKeysBehindClosing(record: SessionRecord, number: number, trigger: Element): void {
  if (trigger.hasAttribute(CLICK_TRIGGER_ATTRIBUTE)) {
    holdBehindAnswer([record], { pending: () => sessions.get(record.token) === record && record.inFlight?.number === number, holds: () => true });
  }
}

// ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's filter": they ran on the items from before the letter.
/**
 * Holds a key pressed in a popup's field that acts on items C# has still to render, and every key behind it, until it has.
 * @param session The popup's session.
 * @param event The key's keydown, which goes no further.
 * @param pending Whether C# has still to render them.
 * @param list Whether the keys wait for the script of a list, which holds none itself before.
 * @returns The hold.
 */
export function holdKeysFrom(session: InteractionSession, event: KeyboardEvent, pending: () => boolean, list = false): ChoiceHold {
  event.preventDefault();
  event.stopImmediatePropagation();
  return holdFromField(session as SessionRecord, getTarget(event) as Element, { key: keptKeyOf(event), up: runBehindEscape.has(event) }, pending, list);
}

/**
 * Holds a text no key typed, such as a paste, as `holdKeysFrom` holds a key.
 * @param session The popup's session.
 * @param field The field it goes into.
 * @param text The text, as `keptTextOf` keeps it.
 * @param pending Whether C# has still to render the items.
 * @returns The hold.
 */
export function holdTextFrom(session: InteractionSession, field: Element, text: HeldKeptKey, pending: () => boolean): ChoiceHold {
  return holdFromField(session as SessionRecord, field, text, pending, false);
}

function holdFromField(record: SessionRecord, field: Element, first: HeldKeptKey, pending: () => boolean, list: boolean): ChoiceHold {
  const held = holdBehindAnswer([record], { pending, holds: () => true, sideArrows: true, list, field });
  escapeHolds.get(ownerDocument(field))?.keys.push(first);
  return held;
}

/**
 * Says whether the initial focus of the session's popup is still to come, for the keys that wait for it.
 * @param session The session.
 * @param toCome Whether it is, asked while a key waits.
 * @param open Whether the popup is open; a closed one has said nothing yet.
 */
export function noteInitialFocus(session: InteractionSession, toCome: () => boolean, open: boolean): void {
  const record = session as SessionRecord;
  if (open) {
    const first = record.initialFocusToCome === null;
    record.initialFocusToCome = toCome;
    if (first) {
      record.events.emit(FOCUS_MANAGED_EVENT);
    }
  } else if (record.initialFocusToCome === toCome) {
    record.initialFocusToCome = null;
  }
}

/**
 * Takes the note of the element of the session's popup that lost the focus to the page, as a press on a backdrop makes it, before the
 * popup's focus manager was there to see it (ADR 04 Amendments 2026-12-25).
 * @param session The session.
 * @returns The element, or `null`.
 */
export function takeFocusLostBefore(session: InteractionSession): Element | null {
  const record = session as SessionRecord;
  const element = record.focusLost;
  record.focusLost = null;
  return element;
}

/**
 * Takes the note of the element that had the focus as the person first pressed in the session's popup, before the popup's focus manager
 * was there to see it (ADR 04 Amendments 2026-12-25).
 * @param session The session.
 * @returns The element, or `null`.
 */
export function takeFocusBeforePress(session: InteractionSession): Element | null {
  const record = session as SessionRecord;
  const element = record.focusBeforePress;
  record.focusBeforePress = null;
  return element;
}

/** The session event of a focus manager that takes over the initial focus of the open popup. */
export const FOCUS_MANAGED_EVENT = 'focusmanaged';

/**
 * Whether a press has opened the popup and no focus manager has attached yet to move the focus into it: the trigger still has it.
 * @param session The session.
 * @param isSubmenu Whether the popup belongs to another menu, or to a menu bar, whose menus take the focus.
 * @returns `true` until the manager attaches.
 */
export function awaitsFocusManager(session: InteractionSession, isSubmenu: boolean): boolean {
  const record = session as SessionRecord;
  return record.open && (!isSubmenu || isBarMenu(record)) && record.initialFocusToCome === null && !record.keepsFocus && isClickLikeOpenEvent(openEventOf(record)?.type, false);
}

/**
 * Whether a press has opened the popup and its focus manager is there, but has still to move the focus into it: the trigger still has it.
 * @param session The session.
 * @param isSubmenu Whether the popup belongs to another menu, or to a menu bar, whose menus take the focus.
 * @returns `true` until the focus moves.
 */
export function awaitsInitialFocus(session: InteractionSession, isSubmenu: boolean): boolean {
  const record = session as SessionRecord;
  return record.open && (!isSubmenu || isBarMenu(record)) && record.initialFocusToCome?.() === true && isClickLikeOpenEvent(openEventOf(record)?.type, false);
}

function holdBehindAnswer(closing: readonly SessionRecord[], choice: HeldChoice): ChoiceHold {
  const record = closing[0]!;
  const doc = ownerDocument(record.floatingElement ?? record.domReferenceElement);
  const win = doc.defaultView;
  if (win === null) {
    return { pending: choice.pending, drop: () => {} };
  }
  const hold = escapeHoldAt(doc, win);
  for (const around of closing) {
    if (!hold.sessions.has(around)) {
      hold.sessions.set(around, null);
      escapeHoldOfSession.set(around, hold);
    }
  }
  hold.answered = false;
  // A popup the application took away has let go of its session, and its answer may never come: nothing is left to wait for.
  // The session hears of the close a round trip after the page shows it. A list without a popup has none to show, nor has a popup not rendered yet.
  const underWay = (): boolean =>
    (sessions.get(record.token) === record && choice.pending()) || closing.some((around) => sessions.get(around.token) === around && around.open && !around.inline && !isWithoutPopup(around) && around.floatingElement?.matches(PART_OPEN_SELECTOR) !== true);
  hold.choices.push({ ...choice, pending: underWay });
  let frame = 0;
  const look = (): void => {
    if (escapeHolds.get(doc) !== hold || hold.answered) {
      return;
    }
    if (hold.keys.length > 0) {
      settleEscapeHold(hold, record);
    } else if (!hold.choices.some((other) => other.pending()) && !holdsBehindClose(hold) && isCloseEnded(record, doc, activeElement(doc))) {
      // Nothing was pressed meanwhile, not even an Escape.
      endEscapeHold(hold);
      return;
    }
    frame = win.requestAnimationFrame(look);
  };
  frame = win.requestAnimationFrame(look);
  hold.stops.push(() => win.cancelAnimationFrame(frame));
  // The connection can have taken the choice or its answer.
  if (record.channel !== null) {
    hold.stops.push(record.channel.whenAnswering(() => endEscapeHold(hold)));
  }
  return { pending: underWay, drop: (text) => endEscapeHold(hold, false, text) };
}

/**
 * A popup's session and those of the popups around it, outwards.
 * @param session The session.
 * @returns The sessions.
 */
export function popupsAround(session: InteractionSession): readonly InteractionSession[] {
  return sessionsAround(session as SessionRecord);
}

function sessionsAround(record: SessionRecord): SessionRecord[] {
  const around: SessionRecord[] = [];
  for (let current: SessionRecord | undefined = record; current !== undefined && !around.includes(current); current = current.parentToken === null ? undefined : sessions.get(current.parentToken)) {
    around.push(current);
  }
  return around;
}

/**
 * Whether an element is in a popup nested in another one, at any depth: what bubbles there in Base UI's component tree reaches the outer popup.
 * @param session The outer popup's session.
 * @param element The element.
 * @returns Whether it is.
 */
export function isInNestedPopup(session: InteractionSession, element: Element): boolean {
  for (const nested of sessions.values()) {
    if (nested !== session && contains(nested.floatingElement, element) && sessionsAround(nested).includes(session as SessionRecord)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether an element belongs to a popup or to one around it: it is in the portal of one, where its backdrop is too, or in its trigger,
 * or it is another trigger of the menu bar.
 * @param session The popup's session.
 * @param element The element.
 * @returns Whether it does.
 */
export function isInPopupTree(session: InteractionSession, element: Element): boolean {
  return sessionsAround(session as SessionRecord).some(
    (around) => contains(closest(around.floatingElement, `[${PORTAL_ATTRIBUTE}]`) ?? around.floatingElement, element) || contains(around.domReferenceElement, element) || around.triggerElements.hasElement(element) || (isBarMenu(around) && isOnBarTrigger(around, element)),
  );
}

let waitsBehindChoice: (target: Element) => boolean = () => false;

/**
 * Names what tells whether a press on an element waits behind a choice (`held-press`).
 * @param waits Tells whether it does now.
 */
export function setWaitsBehindChoice(waits: (target: Element) => boolean): void {
  waitsBehindChoice = waits;
}

/** A kept key, and whether its keyup came. */
export interface HeldKeptKey {
  readonly key: KeptKey;
  up: boolean;
}

/**
 * The keys that wait behind a choice in a document, for a press that comes after them.
 * @param doc The document.
 * @returns `null` when none waits. Once none does any more, `dropped` tells whether they were dropped instead of run.
 */
export function keysBehindChoice(doc: Document): { readonly dropped: boolean } | null {
  const hold = escapeHolds.get(doc);
  return hold !== undefined && hold.choices.length > 0 && hold.keys.length > 0 ? hold.fate : null;
}

// ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": in Base UI a popup is closed once the key that closes it is over, and a press
// behind that key meets what lies under the popup.
/**
 * Whether the keys before a press have still to act: a popup closes, and the page still shows it open, keys wait for its close, or a Tab
 * is on its way out of it.
 * @param doc The document.
 * @returns Whether the press waits.
 */
export function isClosingIn(doc: Document): boolean {
  // A Tab leaves a popup through its focus guard, which passes the focus on, and asks for the close, some milliseconds later.
  if ((escapeHolds.get(doc)?.keys.length ?? 0) > 0 || activeElement(doc)?.hasAttribute(FOCUS_GUARD_ATTRIBUTE) === true) {
    return true;
  }
  return [...sessions.values()].some((record) => record.floatingElement !== null && ownerDocument(record.floatingElement) === doc && isClosing(record));
}

/**
 * Whether an element is in a popup that `isClosingIn` tells of: a press there comes behind that close.
 * @param target The element.
 * @returns Whether it is.
 */
export function isInClosingPopup(target: Element): boolean {
  return [...sessions.values()].some((record) => contains(record.floatingElement, target) && isClosing(record));
}

// Whether the page shows a popup that is about to close, or that C# has closed: one it has not closed shows ahead of the update that opens it. A
// close that the dialog of a lost connection brought about comes behind nothing the person did, who sees the popup again once the dialog has
// gone, and can press an item of it.
function isClosing(record: SessionRecord): boolean {
  const { closeInFlight, ending, floatingElement, open } = record;
  return floatingElement?.isConnected === true && (open ? awaitsClose(record) && closeInFlight?.byConnectionDialog !== true : ending && floatingElement.matches(PART_OPEN_SELECTOR));
}

/**
 * Lets a key a module runs again go ahead of the keys that wait: it was pressed before them.
 * @param event The new keydown, before it is dispatched.
 */
export function runAheadOfHeldKeys(event: KeyboardEvent): void {
  runBehindEscape.add(event);
}

/**
 * Whether an event is a held key run again.
 * @param event The event.
 * @returns Whether it is.
 */
export function isHeldKeyRun(event: Event): boolean {
  return runBehindEscape.has(event) || runKept.has(event);
}

/**
 * Puts kept keys behind the Escape or the choice one before them made, when it is under way.
 * @param doc The document.
 * @param keys The keys.
 * @returns Whether they wait there.
 */
export function keepBehindEscape(doc: Document, keys: readonly HeldKeptKey[]): boolean {
  const hold = escapeHolds.get(doc);
  if (hold !== undefined) {
    handOver(hold, keys);
  }
  return hold !== undefined;
}

// Whether a press before the keys opens a popup, which has still to take the focus.
function opensPopup(hold: EscapeHold): boolean {
  return hold.choices.some((choice) => choice.opens !== undefined && choice.pending());
}

// Hands a hold the keys behind the one that started it. The repeats of a key that opened a popup would press what the popup focuses.
function handOver(hold: EscapeHold, keys: readonly HeldKeptKey[]): void {
  hold.keys.push(...(opensPopup(hold) ? keys.filter(({ key }) => !key.repeat) : keys));
}

// One closing session has its answer; once all have, the keys wait for the popups to go.
function settleEscapeHold(hold: EscapeHold, record: SessionRecord): void {
  if (escapeHolds.get(hold.doc) !== hold || hold.answered) {
    return;
  }
  hold.sessions.set(record, null);
  if (!holdsBehindClose(hold) && !hold.choices.some((choice) => choice.pending())) {
    hold.answered = true;
    awaitCloseBehindEscape(hold);
  }
}

// ADR 04 Amendments 2026-12-26, "the keys behind an Escape the application refuses": Base UI's popup is there for that Escape and stays, and the
// next key meets it. On Server the Escape can come before the popup, or before it has taken the focus: the keys behind it wait for that.
function isBeforeFocusOf(hold: EscapeHold, tab: KeyboardEvent): boolean {
  // From the page's last control only the browser's own Tab leaves the page.
  return [...hold.sessions.keys()].some(awaitsFocusOf) && nextTabStop(getTarget(tab) as HTMLElement, false) !== null;
}

function awaitsFocusOf(record: SessionRecord): boolean {
  const trigger = record.listOpen ?? record.pressOpen?.trigger ?? record.domReferenceElement;
  if (trigger === null || isTypeableElement(trigger) || contains(record.floatingElement, activeElement(ownerDocument(trigger)))) {
    return false;
  }
  if (!record.open) {
    return record.openTakenBack;
  }
  const isSubmenu = record.parentToken !== null && !isBarMenu(record);
  return (record.initialFocusToCome !== null || (!isSubmenu && isClickLikeOpenEvent(openEventOf(record)?.type, false))) && awaitsPopupFocus(record, trigger);
}

// Whether a session's close has ended on the page: C# canceled it, or the popup is gone or hidden, after its exit animation,
// and the focus has left it. Base UI returns the focus and gives a Combobox's input back its value's text in that commit. A
// released session has ended.
function isCloseEnded(record: SessionRecord, doc: Document, focused: Element | null): boolean {
  if (sessions.get(record.token) !== record) {
    return true;
  }
  if (record.open) {
    // An Escape that took an open back closes it after it commits: the open that came is not the close canceled.
    return !record.openTakenBack && !awaitsFocusOf(record);
  }
  const roots = rootsAround(doc, record.domReferenceElement);
  const floating = popupOf(record, doc);
  if (floating === null || !floating.isConnected) {
    // The review of 2026-12-20, finding 1: a Combobox's positioner lets go of its floating handle in the close's commit, and
    // C# keeps the popup mounted through its exit animation, which the session's `mounted` and `ending` say. One the application
    // never rendered has no exit (ADR 04 Amendments 2026-12-29, "the keys behind a press that shows no popup yet"), and stays `mounted`.
    return (!record.mounted && !record.ending) || (!record.shown && !showsPopupToCome(roots, record.floatingId));
  }
  return !showsPopup(floating) || (closest(floating, '[hidden]') !== null && !contains(floating, focused));
}

// Whether a popup that closes now has the focus, and no focus manager that returns it in the task that takes the popup away.
function takesFocusAlong(record: SessionRecord, doc: Document): boolean {
  return record.initialFocusToCome === null && !record.keepsFocus && contains(popupOf(record, doc), activeElement(doc));
}

// Whether the field a key goes to holds it itself: every Escape the hold is for closed that field's own popup.
function isHeldByField(hold: EscapeHold, event: KeyboardEvent): boolean {
  const target = getTarget(event) as Element | null;
  return (
    target !== null &&
    !hold.choices.some(({ list }) => list === true) &&
    ownKeyHolds.get(target)?.() === true &&
    [...hold.sessions.keys()].every((record) => record.domReferenceElement === target || record.triggerElements.hasElement(target))
  );
}

// Waits for every closed popup to end on the page, then runs the keys. A popup that has not ended by the channel's bound (its removal lost with the connection,
// or one the application keeps shown) drops them.
function awaitCloseBehindEscape(hold: EscapeHold): void {
  if (escapeHolds.get(hold.doc) !== hold) {
    return;
  }
  const records = [...hold.sessions.keys()];
  const channel = records.find((record) => record.channel !== null)?.channel ?? null;
  let ended = false;
  let framesOnPage = 0;
  // ADR 04 Amendments 2026-12-30, "the keys behind one that closes a list, among those it held": the popup has gone, and the focus it had is on
  // its way back to the trigger. The keys would be the page's. It may never come back (an application that wants none), so they wait as long as on
  // a focus guard.
  const awaitsReturn = (focused: Element | null): boolean =>
    (focused === null || focused === hold.doc.body) &&
    hold.choices.some(({ returning }) => returning !== undefined && sessions.get(returning.token) === returning) &&
    (framesOnPage += 1) <= MAX_GUARD_FRAMES;
  const end = (): void => {
    if (ended || escapeHolds.get(hold.doc) !== hold) {
      return;
    }
    ended = true;
    runKeysBehindEscape(hold);
  };
  const check = (): boolean => {
    const focused = activeElement(hold.doc);
    if (records.every((record) => isCloseEnded(record, hold.doc, focused)) && !awaitsTypeahead(focused) && !awaitsReturn(focused)) {
      end();
      return true;
    }
    editInFadingPopup(hold, focused);
    return false;
  };
  if (check()) {
    return;
  }
  let frame = 0;
  const next = (): void => {
    // Another popup closes behind this one, by a second Escape for example. Its answer starts a wait for all of them.
    ended ||= !hold.answered;
    if (!ended && escapeHolds.get(hold.doc) === hold && !check()) {
      frame = hold.win.requestAnimationFrame(next);
    }
  };
  frame = hold.win.requestAnimationFrame(next);
  hold.stops.push(() => hold.win.cancelAnimationFrame(frame));
  if (channel !== null) {
    hold.stops.push(
      channel.whenAnswering(() => {
        if (!ended) {
          endEscapeHold(hold);
        }
      }),
    );
  }
}

/**
 * Ends the part of an Escape's hold that a session's close has, when the session is released: the application removed the
 * popup's Root as it closed, and no answer or end of the close will come.
 * @param record The released session.
 */
function releaseEscapeHold(record: SessionRecord): void {
  const hold = escapeHoldOfSession.get(record);
  escapeHoldOfSession.delete(record);
  if (hold === undefined || escapeHolds.get(hold.doc) !== hold) {
    return;
  }
  // A frame later, once the release's render has returned the focus.
  hold.win.requestAnimationFrame(() => settleEscapeHold(hold, record));
}

// Ends the hold and drops what it holds. The keyup of a held key still pressed is swallowed when it comes: the key ran with
// its keyup, or never reached the page.
function endEscapeHold(hold: EscapeHold, runs = false, text = true): void {
  if (escapeHolds.get(hold.doc) === hold) {
    escapeHolds.delete(hold.doc);
  }
  const pressed = hold.keys.filter(({ up }) => !up).map(({ key }) => key);
  const typed = runs || !text ? [] : typedInField(hold);
  hold.fate.dropped = hold.keys.length > 0 && !runs;
  hold.keys.length = 0;
  for (const stop of hold.stops.splice(0)) {
    stop();
  }
  if (pressed.length > 0) {
    swallowKeyUps(hold.win, pressed);
  }
  runInOrder(hold.doc, typed);
}

// What runs among a field's keys chooses, submits or closes: too late for that, with the rest of the keys dropped.
const ACTS_ON_LIST: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Enter', 'Escape']);

// ADR 04 Amendments 2026-12-25, "a text behind a key that waits for the list": the keys that edit the field, and a Tab with the text behind it,
// as far as the person is still there. In Base UI none of them waits for anything.
function typedInField(hold: EscapeHold): KeptKey[] {
  const field = hold.choices.find((choice) => choice.field != null)?.field;
  if (field == null || !isTypeableElement(field) || activeElement(hold.doc) !== field || isInClosingPopup(field)) {
    return [];
  }
  return hold.keys.map(({ key }) => key).filter(({ key }) => !ACTS_ON_LIST.has(key));
}

/**
 * Swallows the next keyup of each key, until a blur of the window, after which they never come: the keyups of held keys that
 * are dropped. Issue 547: also those of the keys behind a press that waited for a Select's choice (`select`).
 * @param win The window.
 * @param keys The keys still down.
 */
export function swallowKeyUps(win: Window, keys: KeptKey[]): void {
  // A key held until it repeats is let go once.
  const pending = keys.filter((key, index) => keys.findIndex(({ code, key: name }) => code === key.code && name === key.key) === index);
  const stop = (): void => {
    win.removeEventListener('keyup', onKeyUp, true);
    win.removeEventListener('blur', stop);
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (runBehindEscape.has(event)) {
      return;
    }
    const index = pending.findIndex((key) => key.code === event.code && key.key.toLowerCase() === event.key.toLowerCase());
    if (index < 0) {
      return;
    }
    pending.splice(index, 1);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending.length === 0) {
      stop();
    }
  };
  win.addEventListener('keyup', onKeyUp, true);
  win.addEventListener('blur', stop);
}

// Runs the held keys on the element with the focus, in order, each a microtask after the one before, as a menu bar moves the
// focus a microtask after its key. A key that starts another hold (an Escape that closes the next popup) hands it the keys
// after it. So does one that closed a popup at once, as WebAssembly's do: at typing speed the popup has gone by the next key, and has
// given a Combobox's input its text back (ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script").
function runKeysBehindEscape(hold: EscapeHold): void {
  if (escapeHolds.get(hold.doc) !== hold) {
    return;
  }
  const keys = hold.keys.map(({ key }) => key);
  endEscapeHold(hold, true);
  runInOrder(hold.doc, keys, hold.outside);
}

function runInOrder(doc: Document, keys: KeptKey[], pressed: Element | null = null): void {
  const next = (): void => {
    const later = escapeHolds.get(doc);
    if (later !== undefined) {
      handOver(later, keys.splice(0).map((key) => ({ key, up: true })));
      return;
    }
    const key = keys.shift();
    if (key !== undefined) {
      const run = (): void => runKeyBehindEscape(doc, key, pressed);
      if (keys.length > 0) {
        runBeforeKeys(doc, run);
      } else {
        run();
      }
      queueMicrotask(next);
    }
  };
  next();
}

/**
 * Runs keys a list held on the element that has the focus, in order: those behind a Tab that has left the list.
 * @param doc The document.
 * @param events The keydowns, in the order they were pressed.
 */
export function runKeysAtFocus(doc: Document, events: readonly KeyboardEvent[]): void {
  runInOrder(doc, events.map(keptKeyOf));
}

/**
 * Runs a key that waited, with others behind it. On WebAssembly it can close a popup at once: those behind it then wait for the end of that close,
 * in the hold it starts (`holdBehindEscape`).
 * @param doc The document.
 * @param run Runs the key.
 */
export function runBeforeKeys(doc: Document, run: () => void): void {
  const open = [...sessions.values()].filter((record) => record.open && popupOf(record, doc)?.ownerDocument === doc);
  const focused = open.filter((record) => takesFocusAlong(record, doc));
  run();
  const closing = open.filter((record) => !record.open && sessions.get(record.token) === record);
  if (closing.length > 0 && !escapeHolds.has(doc)) {
    holdBehindAnswer(closing, { pending: () => false, holds: () => true, returning: closing.find((record) => focused.includes(record)) });
  }
}

/**
 * Runs kept keys on the element that has the focus as each comes, a Tab with its move.
 * @param doc The document.
 * @param keys The keys, in the order they were pressed.
 */
export function runKeptKeysAtFocus(doc: Document, keys: readonly KeptKey[]): void {
  runInOrder(doc, [...keys]);
}

// Where the browser's Tab goes from an element; `focus-manager`, which imports this module, knows the page's order.
let nextTabStop: (from: HTMLElement, backwards: boolean) => HTMLElement | SVGElement | null = () => null;

/**
 * Sets what finds the control a Tab that is run again goes to.
 * @param next Finds it from an element, the one before it when `backwards`; `null` where the browser's Tab leaves the page.
 */
export function setNextTabStop(next: (from: HTMLElement, backwards: boolean) => HTMLElement | SVGElement | null): void {
  nextTabStop = next;
}

/** The most frames the keys behind a Tab wait on a focus guard, and those behind an Escape for the return of the focus. */
const MAX_GUARD_FRAMES = 30;

/**
 * Moves the focus from an element as the browser's Tab does, for one that is run again. A modal popup's focus guard sends the focus on a
 * frame later, so the keys behind the Tab wait there (`keepBehindEscape`, `holdBehindEscape`).
 * @param from The element.
 * @param backwards Whether it is Shift+Tab.
 */
export function moveByTab(from: HTMLElement, backwards: boolean): void {
  const next = nextTabStop(from, backwards);
  next?.focus();
  const doc = ownerDocument(from);
  if (next instanceof HTMLInputElement && activeElement(doc) === next && isTypeableElement(next)) {
    next.select();
  }
  const guard = activeElement(doc);
  if (guard?.hasAttribute(FOCUS_GUARD_ATTRIBUTE) !== true || escapeHolds.has(doc)) {
    return;
  }
  const win = ownerWindow(from);
  const hold = escapeHoldAt(doc, win);
  hold.guard = guard;
  hold.answered = true;
  let frames = 0;
  const look = (): void => {
    if (escapeHolds.get(doc) !== hold) {
      return;
    }
    if (activeElement(doc) !== guard) {
      runKeysBehindEscape(hold);
    } else if ((frames += 1) === MAX_GUARD_FRAMES) {
      endEscapeHold(hold);
    } else {
      win.requestAnimationFrame(look);
    }
  };
  win.requestAnimationFrame(look);
}

// One held key, as a keydown and a keyup on the focused element, with the default action a typed key has: an edit or an
// implicit submission in a field, a click of a button or a link on Enter, and of a native button on Space, and the move of a Tab.
/**
 * Runs a held key on the element that has the focus, as a keydown and a keyup with the default action of a typed key; the
 * hold of the keys behind an Escape never holds it again. Issue 547: also the keys behind a press that waited for a Select's
 * choice (`select`).
 * @param doc The document.
 * @param key The key.
 * @param pressed What the person pressed before it: with the focus on the page, the browser's Tab goes on from there.
 */
export function runKeyBehindEscape(doc: Document, key: KeptKey, pressed: Element | null = null): void {
  const focused = activeElement(doc);
  const target = isHTMLElement(focused) ? focused : doc.body;
  // No key made this text, which can come from the clipboard: no one hears of one.
  if (key.pasted !== undefined) {
    if (takesText(target)) {
      insertText(target, key.pasted);
    }
    return;
  }
  // A Space held down until it repeats presses once, on its keyup; only a field takes each repeat, as text.
  if (key.repeat && key.key === ' ' && !takesText(target)) {
    return;
  }
  const init: KeyboardEventInit = { ...key, bubbles: true, cancelable: true, composed: true };
  const down = new (ownerWindow(target).KeyboardEvent)('keydown', init);
  runBehindEscape.add(down);
  endCloseTask();
  const runs = target.dispatchEvent(down);
  if (runs && key.key === 'Tab') {
    moveByTab(target === doc.body && isHTMLElement(pressed) ? pressed : target, key.shiftKey);
  } else if (runs && key.key === 'Enter' && (isNativeButton(target) || isDetailsSummary(target) || isButtonElement(target) || isValidLinkElement(target))) {
    target.click();
  } else if (runs && isTypeableElement(target)) {
    runKeyDefault(target, key);
  }
  const up = new (ownerWindow(target).KeyboardEvent)('keyup', init);
  runBehindEscape.add(up);
  const clicks = target.dispatchEvent(up) && runs;
  if (clicks && key.key === ' ' && (isNativeButton(target) || isDetailsSummary(target) || (target instanceof HTMLInputElement && ['checkbox', 'radio'].includes(target.type)))) {
    target.click();
  }
}

function isDetailsSummary(element: Element): boolean {
  return element.parentElement instanceof HTMLDetailsElement && element.parentElement.querySelector(':scope > summary') === element;
}

function isNativeButton(element: Element): boolean {
  return element instanceof HTMLButtonElement || (element instanceof HTMLInputElement && ['button', 'submit', 'reset', 'image'].includes(element.type));
}

// Dialog's `outsidePress` function (dialog/root/useDialogRoot.ts:43-80) as data: each predicate set narrows the presses
// that dismiss; with none set every press passes, as without a function.
function passesOutsidePressGuard(record: SessionRecord, event: MouseEvent | PointerEvent | TouchEvent, recorded: boolean): boolean {
  // The gate comes first, as `outsidePressEnabledRef` does (useDialogRoot.ts:43-45).
  if (!record.outsidePressEnabled) {
    return false;
  }
  const options = dismissState(record).options;
  if (options === null) {
    return true;
  }
  if (dismissState(record).graceTimeout.isStarted()) {
    return false;
  }
  // Combobox's exemptions (AriaCombobox.tsx:1396-1410; CMB-DIS-01), M5 track 2.
  const exemptIds = options.outsidePressExemptIds;
  if (exemptIds != null && exemptIds.length > 0) {
    const target = getTarget(event) as Element | null;
    const doc = ownerDocument(record.floatingElement ?? (target as Element | null));
    // A recorded press can have taken its target away, as a chip's remove button does: its path tells where it was.
    if (exemptIds.map((id) => doc.getElementById(id)).some((exempt) => contains(exempt, target) || (recorded && isEventTargetWithin(event, exempt)))) {
      return false;
    }
  }
  // NavigationMenu's cross-menu outside press (NavigationMenuList.tsx:54-65; NAV-PTR-17), a branch of FLT-DIS-09 as data
  // (M5 track 2): a press inside a match of the selector, such as any navigation menu's trigger, is not outside.
  const exemptSelector = options.outsidePressExemptSelector;
  if (exemptSelector != null && exemptSelector !== '' && closest(getTarget(event) as Element | null, exemptSelector) !== null) {
    return false;
  }
  // For mouse events, only the left button.
  if (options.primaryButtonOnly === true && 'button' in event && event.button !== 0) {
    return false;
  }
  // A single touch is the left button; on `touchend`, exactly one touch ended and no other finger is still down.
  if (options.singleTouch === true && 'touches' in event) {
    if (event.type === 'touchend') {
      if (event.changedTouches.length !== 1 || event.touches.length !== 0) {
        return false;
      }
    } else if (event.touches.length !== 1) {
      return false;
    }
  }
  if (options.topmost === true && !isTopmostOpenSession(record)) {
    return false;
  }
  // Only a press on one of the popup's own backdrops, or on an ancestor of the popup other than a portal node.
  const backdropIds = options.ownBackdropIds;
  if (backdropIds != null && backdropIds.length > 0) {
    const covering = recorded ? elementAtPress(record, event) : null;
    const target = covering ?? getTarget(event);
    if (!isElement(target) || contains(record.floatingElement, covering)) {
      return false;
    }
    return (target.id !== '' && backdropIds.includes(target.id)) || (contains(target, record.floatingElement) && !target.hasAttribute(PORTAL_ATTRIBUTE));
  }
  return true;
}

// ADR 04 Amendments 2026-12-24, "a press on the page behind the press that opens a popup": Base UI's backdrop covers the page from the
// opening press's commit. On Server the press behind it met the page, so a recorded one is judged by what lies at its point now.
function elementAtPress(record: SessionRecord, event: MouseEvent | PointerEvent | TouchEvent): Element | null {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event;
  // A click a key or an assistive technology made is at no point.
  return point === undefined || (event.type === 'click' && isVirtualClick(event as MouseEvent))
    ? null
    : getElementAtPoint(record.floatingElement?.getRootNode(), point.clientX, point.clientY);
}

function nodeNameOf(node: Node): string {
  return (node.nodeName || '').toLowerCase();
}

function isShadowRootNode(value: unknown): value is ShadowRoot {
  return typeof ShadowRoot !== 'undefined' && value instanceof ownerWindow(value as Node).ShadowRoot;
}

// @floating-ui/utils/dom's isLastTraversableNode and getParentNode.
function isLastTraversableNode(node: Node): boolean {
  return /^(html|body|#document)$/.test(nodeNameOf(node));
}

function getParentNodeOf(node: Node): Node {
  if (nodeNameOf(node) === 'html') {
    return node;
  }
  const result: Node =
    (node as Element).assignedSlot || node.parentNode || (isShadowRootNode(node) ? node.host : null) || ownerDocument(node).documentElement;
  return isShadowRootNode(result) ? result.host : result;
}

function addTargetEventListenerOnce<E extends Event>(event: E, listener: (event: E) => void): void {
  const target = getTarget(event);
  if (!target) {
    return;
  }
  const unsubscribe = listen(target, event.type, () => {
    listener(event);
    unsubscribe();
  });
}

/**
 * The session's half: while the popup is open and dismissal is on, listens on the document for Escape, compositions
 * and outside presses, and publishes the bubbling flags for the enclosing popups to read.
 */
function createSessionDismissController(context: HandleContext): Controller {
  const { record } = context;
  const state = dismissState(record);
  let effectKey: string | null = null;
  let effectCleanup: Cleanup | null = null;

  // A new hook instance starts with fresh refs.
  state.pressStartedInside = false;
  state.pressStartPrevented = false;
  state.suppressNextOutsideClick = false;
  state.sawPressWhileOpen = false;
  state.isComposing = false;
  state.currentPointerType = '';
  state.touchState = null;
  state.disarmed = false;

  // FLT-DIS-14: a same-batch close and reopen never renders closed, so only `openchange` observes that boundary; only
  // the closing half ends it, since a redundant open (hovering an inactive trigger) must not drop a press mid-gesture.
  const onOpenChange = (details: SessionOpenChangeDetails) => {
    if (!details.open) {
      // A recorded press belongs to the open it was made in (issue 367's replay too). Behind a press that asked for the popup again it is
      // that open's, which C# has still to commit (`leaveCloseBehind` ended the ones before).
      if (!isCloseAhead(record)) {
        state.pendingPresses = [];
      }
      state.sawPressWhileOpen = false;
      state.graceTimeout.clear();
    } else {
      // The relay brought the next open: the session may request a close again.
      state.disarmed = false;
      // ContextMenu's grace (MenuRoot.tsx:200-201, 322-333, 500-512; CTX-DIS-01, M5 track 2): outside presses wait out the
      // grace after an open that did not come from a `contextmenu`; the timer is the module's (ADR 01 decision 4).
      const grace = state.options?.outsidePressGrace ?? 0;
      state.graceTimeout.clear();
      if (grace > 0 && details.nativeEvent?.type !== 'contextmenu') {
        state.graceTimeout.start(grace, () => {});
      }
    }
  };

  // Audit 2026-12-01 (popup-floating F1): records the press events on `doc` while the outside-press listeners are not
  // installed and the session counts as open, for `install` to replay once they are. ContextMenu's grace ignores the
  // presses made while it runs (passesOutsidePressGuard reads it when a press is judged), so one made then is not kept for
  // a judgement after it ended.
  const recordPresses = (doc: Document): Cleanup => {
    const recordPressEvent = (event: Event) => {
      if (!state.graceTimeout.isStarted()) {
        recordPress(state, { event: withComposedPath(event, event.composedPath()), doc });
      }
    };
    return mergeCleanups(
      listen(doc, 'click', recordPressEvent, true),
      listen(doc, 'pointerdown', recordPressEvent, true),
      listen(doc, 'pointerup', recordPressEvent, true),
      listen(doc, 'pointercancel', recordPressEvent, true),
      listen(doc, 'mousedown', recordPressEvent, true),
      listen(doc, 'mouseup', recordPressEvent, true),
      listen(doc, 'touchstart', recordPressEvent, { capture: true, passive: true }),
      listen(doc, 'touchmove', recordPressEvent, { capture: true, passive: true }),
      listen(doc, 'touchend', recordPressEvent, { capture: true, passive: true }),
    );
  };

  // useDismiss.ts:297-753: Base UI's effect, re-run when one of its inputs changes.
  const install = (options: DismissOptions | null): Cleanup => {
    // ADR 04 Amendments 2026-11-11: a press-requested open installs the Escape listeners, not the outside-press ones.
    if (!isOpenForDismissal(record) || options === null) {
      // Reset in the effect body, not the cleanup, which also runs when a dependency changes mid-gesture.
      if (!isOpenForDismissal(record)) {
        // A press-requested open C# declined records nothing more (the presses it recorded go with it).
        state.pendingPresses = [];
        state.sawPressWhileOpen = false;
        state.isComposing = false;
        state.currentPointerType = '';
        state.touchState = null;
      } else if (!record.open) {
        // A root that sends its dismissal with the open (Popover's, while closed and unmounted): the press-requested
        // open's presses are recorded all the same, and judged with the options the open brings.
        return mergeCleanups(recordPresses(ownerDocument(record.floatingElement)), () => clearInsideReactTree(record));
      }
      return () => clearInsideReactTree(record);
    }

    // FLT-DIS-15.
    const bubbles = normalizeBubbles({ escapeKey: options.bubblesEscapeKey, outsidePress: options.bubblesOutsidePress });
    record.dataRef.current.__escapeKeyBubbles = bubbles.escapeKey;
    record.dataRef.current.__outsidePressBubbles = bubbles.outsidePress;

    const preventedPressSuppressionTimeout = createTimer();
    const doc = ownerDocument(record.floatingElement);

    function handleCompositionStart() {
      state.compositionTimeout.clear();
      state.isComposing = true;
    }

    function handleCompositionEnd() {
      // Safari fires `compositionend` before `keydown`, so `isComposing` clears on the next tick (5 ms on WebKit, where
      // 0 or 1 ms do not work). Set here too: closing resets it while a composition can continue into the next open.
      state.isComposing = true;
      state.compositionTimeout.start(platform.engine.webkit ? 5 : 0, () => {
        state.isComposing = false;
      });
    }

    function suppressImmediateOutsideClickAfterPreventedStart() {
      state.suppressNextOutsideClick = true;
      // Firefox can emit the synthetic outside click in a later task after pointer lock exit.
      preventedPressSuppressionTimeout.start(0, () => {
        state.suppressNextOutsideClick = false;
      });
    }

    function resetPressStartState() {
      state.pressStartedInside = false;
      state.pressStartPrevented = false;
    }

    // A replayed press runs its target phase right after its capture phase (`replayPress`); a live one on its target,
    // after the target's own handlers and the floating element's capture handlers (FLT-DIS-02).
    let replayTarget: (() => void) | null = null;
    let replaying = false;
    // While a recorded press is judged: its time is the event's, and its target may have left the document since.
    let judgingRecorded = false;
    function onTarget<E extends Event>(event: E, listener: (event: E) => void) {
      if (replaying) {
        replayTarget = () => listener(event);
      } else {
        addTargetEventListenerOnce(event, listener);
      }
    }

    // FLT-API-02: resolved at each event; `touch` selects the touch type, any other pointer type the mouse type.
    function getOutsidePressEvent(): PressType {
      const type = state.currentPointerType;
      const computedType = type === 'pen' || !type ? 'mouse' : type;
      const value = state.options?.outsidePressEvent;
      return (computedType === 'touch' ? value?.touch : value?.mouse) ?? 'sloppy';
    }

    // FLT-DIS-03.
    function shouldIgnoreEvent(event: Event) {
      const computedOutsidePressEvent = getOutsidePressEvent();
      return (computedOutsidePressEvent === 'intentional' && event.type !== 'click') || (computedOutsidePressEvent === 'sloppy' && event.type === 'click');
    }

    // FLT-DIS-08.
    function isEventWithinFloatingTree(event: Event) {
      const nodeId = record.dataRef.current.floatingContext?.nodeId;
      const targetIsInsideChildren = getNodeChildren(record.tree.nodesRef.current, nodeId).some((node) =>
        isEventTargetWithin(event, node.context?.elements?.floating),
      );
      return isEventWithinOwnElements(record, event) || targetIsInsideChildren;
    }

    // FLT-ALG-17.
    function closeOnPressOutside(event: MouseEvent | PointerEvent | TouchEvent) {
      if (shouldIgnoreEvent(event)) {
        // A new press began outside the floating element and its trigger: clear any leftover drag-out suppression so
        // this press's eventual click can dismiss.
        if (event.type !== 'click' && !isEventWithinOwnElements(record, event)) {
          preventedPressSuppressionTimeout.clear();
          state.suppressNextOutsideClick = false;
        }
        clearInsideReactTree(record);
        return;
      }

      // FLT-DIS-04.
      if (record.dataRef.current.insideReactTree) {
        clearInsideReactTree(record);
        return;
      }

      const target = getTarget(event);
      const targetRoot = isElement(target) ? target.getRootNode() : null;
      // The popup's own backdrop is marked from its render, the page around it only once the popup's focus manager has attached: a press
      // recorded before found the page unmarked, as an element injected after the popup is (the same amendment).
      const portal = judgingRecorded ? closest(record.floatingElement, `[${PORTAL_ATTRIBUTE}]`) : null;
      const ownPortal = isElement(target) && !contains(portal, target) ? portal : null;
      const markers = Array.from(
        (isShadowRootNode(targetRoot) ? targetRoot : ownerDocument(record.floatingElement)).querySelectorAll(INERT_MARKER_SELECTOR),
      ).filter((marker) => !contains(ownPortal, marker));

      // FLT-DIS-05: a press on another trigger does not close the popup.
      const triggers = record.triggerElements;
      if (isElement(target) && (triggers.hasElement(target) || triggers.hasMatchingElement((trigger) => contains(trigger, target)))) {
        return;
      }

      let targetRootAncestor = isElement(target) ? target : null;
      while (targetRootAncestor && !isLastTraversableNode(targetRootAncestor)) {
        const nextParent = getParentNodeOf(targetRootAncestor);
        if (isLastTraversableNode(nextParent) || !isElement(nextParent)) {
          break;
        }
        targetRootAncestor = nextParent;
      }

      // FLT-DIS-06: a press on a third-party element injected after the floating element rendered. The review of 2026-12-01
      // (F3): a recorded press whose target a handler has removed since is judged by the path of its dispatch, which a
      // removed element no longer shows; its place in the document then was an ordinary one.
      const removedSinceRecorded = judgingRecorded && isElement(target) && !target.isConnected && event.composedPath().some((node) => node !== target && isElement(node) && node.isConnected);
      if (
        !removedSinceRecorded &&
        markers.length &&
        isElement(target) &&
        !isRootElement(target) &&
        // A press on a direct ancestor (an overlay) is not one.
        !contains(target, record.floatingElement) &&
        // The target's top-level ancestor contains none of the markers: it was injected after the popup opened.
        markers.every((marker) => !contains(targetRootAncestor, marker))
      ) {
        return;
      }

      // FLT-DIS-07, FLT-I18N-04: a press on the target's scrollbar. Touch is skipped: scrollbars get no touch events on
      // most platforms.
      if (isHTMLElement(target) && !('touches' in event)) {
        const lastTraversableNode = isLastTraversableNode(target);
        const style = ownerWindow(target).getComputedStyle(target);
        const scrollRe = /auto|scroll/;
        const isScrollableX = lastTraversableNode || scrollRe.test(style.overflowX);
        const isScrollableY = lastTraversableNode || scrollRe.test(style.overflowY);
        const canScrollX = isScrollableX && target.clientWidth > 0 && target.scrollWidth > target.clientWidth;
        const canScrollY = isScrollableY && target.clientHeight > 0 && target.scrollHeight > target.clientHeight;
        const isRTL = style.direction === 'rtl';
        // A body or window scrollbar on the left side is rare and not checked; a backdrop matters more.
        const pressedVerticalScrollbar =
          canScrollY && (isRTL ? event.offsetX <= target.offsetWidth - target.clientWidth : event.offsetX > target.clientWidth);
        const pressedHorizontalScrollbar = canScrollX && event.offsetY > target.clientHeight;
        if (pressedVerticalScrollbar || pressedHorizontalScrollbar) {
          return;
        }
      }

      if (isEventWithinFloatingTree(event)) {
        return;
      }

      // Only `click` events reach this point in intentional mode (FLT-PTR-28, FLT-A11Y-05).
      if (getOutsidePressEvent() === 'intentional') {
        // Press-less clicks (keyboard, assistive technology, `element.click()`) report no click count; `isVirtualClick`
        // also catches the ones that do.
        if ((event as MouseEvent).detail !== 0 && !isVirtualClick(event as MouseEvent) && !state.sawPressWhileOpen) {
          return;
        }
        // A press that starts inside and ends outside gets one suppressed outside click (FLT-PTR-29). Checked after the
        // inside-target checks so inside clicks do not consume it.
        if (state.suppressNextOutsideClick) {
          preventedPressSuppressionTimeout.clear();
          state.suppressNextOutsideClick = false;
          return;
        }
      }

      // FLT-DIS-09.
      if (!passesOutsidePressGuard(record, event, judgingRecorded)) {
        return;
      }

      // FLT-DIS-10.
      if (hasBlockingChild(record, '__outsidePressBubbles')) {
        return;
      }

      // FLT-DIS-11. The disarm (ADR 04 Amendments 2026-10-27): one close request until the relay brings the next open,
      // so a press's compatibility `mousedown` does not request again before the commit arrives. While that close is in
      // flight a second one is kept as a drop (ADR 04 Amendments 2026-12-04): Base UI's sloppy `mousedown` closes again
      // after a canceled `pointerdown` close (useDismiss.ts:368-374, 586-612), and the drop is sent once C# answers so.
      const close = (): void => {
        const answeredBefore = record.answered;
        if ((!state.disarmed || record.closeInFlight !== null) && requestOpenChange(record, context.channel, false, 'outside-press', event) && record.answered === answeredBefore) {
          state.disarmed = true;
        }
        if (!context.channel.synchronous && record.closeInFlight !== null) {
          holdKeysBehindClose(record, null, event);
        }
      };
      closeBehindKeptKeys(record, () => (record.open ? close() : undefined));
      clearInsideReactTree(record);
    }

    // FLT-PTR-26.
    function handlePointerDown(event: PointerEvent) {
      if (getOutsidePressEvent() !== 'sloppy' || event.pointerType === 'touch' || !record.open || isEventWithinOwnElements(record, event)) {
        return;
      }
      closeOnPressOutside(event);
    }

    // FLT-PTR-27.
    function handleTouchStart(event: TouchEvent) {
      if (getOutsidePressEvent() !== 'sloppy' || !record.open || isEventWithinOwnElements(record, event)) {
        return;
      }
      const touch = event.touches[0];
      if (touch) {
        // The review of 2026-12-01: a recorded `touchstart` starts its window at its own time, not at its replay.
        const elapsed = judgingRecorded ? Math.max(0, performance.now() - event.timeStamp) : 0;
        state.touchState = {
          startTime: Date.now() - elapsed,
          startX: touch.clientX,
          startY: touch.clientY,
          dismissOnTouchEnd: false,
          dismissOnMouseDown: true,
        };
        state.touchCancelAt = event.timeStamp + 1000;
        state.cancelDismissOnEndTimeout.start(Math.max(0, 1000 - elapsed), () => {
          if (state.touchState) {
            state.touchState.dismissOnTouchEnd = false;
            state.touchState.dismissOnMouseDown = false;
          }
        });
      }
    }

    function handleTouchStartCapture(event: TouchEvent) {
      state.currentPointerType = 'touch';
      onTarget(event, handleTouchStart);
    }

    // FLT-DIS-02: the capture listener only records; the decision runs on the target, after its own handlers and the
    // floating element's capture handlers.
    function closeOnPressOutsideCapture(event: PointerEvent | MouseEvent) {
      state.cancelDismissOnEndTimeout.clear();
      // Only `pointerdown` marks a press; `mousedown` is its compatibility event, and counting it would misattribute a
      // gesture that started before open.
      if (event.type === 'pointerdown') {
        // Only a primary press can produce a `click`.
        if (event.button === 0) {
          state.sawPressWhileOpen = true;
        }
        state.currentPointerType = (event as PointerEvent).pointerType;
      }
      if (event.type === 'mousedown' && state.touchState && !state.touchState.dismissOnMouseDown) {
        return;
      }
      onTarget(event, (targetEvent) => {
        if (targetEvent.type === 'pointerdown') {
          handlePointerDown(targetEvent as PointerEvent);
        } else {
          closeOnPressOutside(targetEvent as MouseEvent);
        }
      });
    }

    // FLT-PTR-28, FLT-PTR-29.
    function handlePressEndCapture(event: PointerEvent | MouseEvent) {
      // A canceled gesture produces no click. Not cleared on `pointerup`: the click fires after it.
      if (event.type === 'pointercancel') {
        state.sawPressWhileOpen = false;
      }
      if (!state.pressStartedInside) {
        return;
      }
      const pressStartedInsideDefaultPrevented = state.pressStartPrevented;
      resetPressStartState();
      if (getOutsidePressEvent() !== 'intentional') {
        return;
      }
      if (event.type === 'pointercancel') {
        if (pressStartedInsideDefaultPrevented) {
          suppressImmediateOutsideClickAfterPreventedStart();
        }
        return;
      }
      if (isEventWithinFloatingTree(event)) {
        return;
      }
      // A prevented pointerdown may generate no click, but Firefox may still emit one right after pointerup (a scrub
      // with pointer lock): suppress for one tick to absorb that synthetic click only.
      if (pressStartedInsideDefaultPrevented) {
        suppressImmediateOutsideClickAfterPreventedStart();
        return;
      }
      // Avoid suppressing when the guard ignores this target.
      if (!passesOutsidePressGuard(record, event, judgingRecorded)) {
        return;
      }
      preventedPressSuppressionTimeout.clear();
      state.suppressNextOutsideClick = true;
      clearInsideReactTree(record);
    }

    function handleTouchMove(event: TouchEvent) {
      if (getOutsidePressEvent() !== 'sloppy' || !state.touchState || isEventWithinOwnElements(record, event)) {
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        return;
      }
      const deltaX = Math.abs(touch.clientX - state.touchState.startX);
      const deltaY = Math.abs(touch.clientY - state.touchState.startY);
      const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
      if (distance > 5) {
        state.touchState.dismissOnTouchEnd = true;
      }
      if (distance > 10) {
        closeOnPressOutside(event);
        state.cancelDismissOnEndTimeout.clear();
        state.touchState = null;
      }
    }

    function handleTouchMoveCapture(event: TouchEvent) {
      onTarget(event, handleTouchMove);
    }

    function handleTouchEnd(event: TouchEvent) {
      if (getOutsidePressEvent() !== 'sloppy' || !state.touchState || isEventWithinOwnElements(record, event)) {
        return;
      }
      if (state.touchState.dismissOnTouchEnd) {
        closeOnPressOutside(event);
      }
      state.cancelDismissOnEndTimeout.clear();
      state.touchState = null;
    }

    function handleTouchEndCapture(event: TouchEvent) {
      onTarget(event, handleTouchEnd);
    }

    // FLT-DIS-01, FLT-DIS-08 (audit 2026-12-01, popup-floating F1; ADR 04 Amendments 2026-12-01, superseding issue 268's
    // design point 3 (a)): Base UI's listeners are armed in the open's commit, where a ref sets the floating element. The
    // popup's floating handle attaches a round trip or more after the open's render on Server (and after the module
    // imports on WebAssembly), and before it a press inside the popup cannot be told from one outside. So until it
    // attaches the session records the press events (a press-requested open counts, as it does for Escape: Base UI's
    // popup is open from its press's commit), and once the listeners are installed replays them through them, in order,
    // with the gates of a press made then: the floating element and the forest decide inside or outside.
    const outsidePressOn = options.outsidePress !== false;
    const outsidePressArmed = outsidePressOn && record.open && record.floatingElement !== null;
    const recordsPresses = outsidePressOn && !outsidePressArmed;

    // The capture listeners by event type, shared by the live listeners and the replay.
    const captureListeners: Record<string, (event: Event) => void> = {
      click: closeOnPressOutsideCapture as (event: Event) => void,
      pointerdown: closeOnPressOutsideCapture as (event: Event) => void,
      pointerup: handlePressEndCapture as (event: Event) => void,
      pointercancel: handlePressEndCapture as (event: Event) => void,
      mousedown: closeOnPressOutsideCapture as (event: Event) => void,
      mouseup: handlePressEndCapture as (event: Event) => void,
      touchstart: handleTouchStartCapture as (event: Event) => void,
      touchmove: handleTouchMoveCapture as (event: Event) => void,
      touchend: handleTouchEndCapture as (event: Event) => void,
    };

    // Runs a press event as the capture listener, the floating element's own marks (createFloatingDismissController's
    // capture and bubble handlers, which were not attached when it happened) and the target listener would have.
    const replayPress = (event: Event) => {
      const capture = captureListeners[event.type];
      // In a closed shadow root only the floating element's own handlers tell an inside press (FLT-DIS-04's marker), and
      // they were not attached when it happened: a press the document saw on a host that holds the popup in a closed root
      // may have been inside it, so it is not judged.
      const dispatched = dispatchedEvent(event);
      if (capture === undefined || state.judgedPresses.has(dispatched) || mayBeInsideClosedRoot(event, record.floatingElement)) {
        return;
      }
      state.judgedPresses.add(dispatched);
      // FLT-PTR-27's one-second window, on the events' clock: a recorded event later than its end finds it ended.
      if (state.touchState !== null && state.touchCancelAt !== null && event.timeStamp >= state.touchCancelAt && state.cancelDismissOnEndTimeout.isStarted()) {
        state.cancelDismissOnEndTimeout.clear();
        state.touchState.dismissOnTouchEnd = false;
        state.touchState.dismissOnMouseDown = false;
      }
      judgingRecorded = true;
      try {
        replaying = true;
        replayTarget = null;
        try {
          capture(event);
        } finally {
          replaying = false;
        }
        const target = replayTarget as (() => void) | null;
        replayTarget = null;
        const pressStart = (event.type === 'pointerdown' || event.type === 'mousedown') && isEventTargetWithin(event, record.floatingElement);
        if (pressStart) {
          markPressStartedInsideReactTree(record, event as MouseEvent);
        }
        target?.();
        if (pressStart) {
          markInsidePressStartPrevented(record, event as MouseEvent);
        }
      } finally {
        judgingRecorded = false;
      }
    };

    // A live press is judged here too, so a recorded view of it (issue 367's bar window) is not judged again.
    const live = (listener: (event: never) => void) => (event: Event) => {
      state.judgedPresses.add(event);
      (listener as (event: Event) => void)(event);
    };

    // FLT-DIS-01, FLT-DIS-16.
    const unsubscribe = mergeCleanups(
      listensForEscape(options) &&
        mergeCleanups(
          listenEscapeOnDocument(doc, (event: KeyboardEvent) => closeOnEscapeKeyDown(record, event)),
          listen(doc, 'compositionstart', handleCompositionStart),
          listen(doc, 'compositionend', handleCompositionEnd),
        ),
      outsidePressArmed &&
        mergeCleanups(
          listen(doc, 'click', live(closeOnPressOutsideCapture), true),
          listen(doc, 'pointerdown', live(closeOnPressOutsideCapture), true),
          listen(doc, 'pointerup', live(handlePressEndCapture), true),
          listen(doc, 'pointercancel', live(handlePressEndCapture), true),
          listen(doc, 'mousedown', live(closeOnPressOutsideCapture), true),
          listen(doc, 'mouseup', live(handlePressEndCapture), true),
          listen(doc, 'touchstart', live(handleTouchStartCapture), { capture: true, passive: true }),
          listen(doc, 'touchmove', live(handleTouchMoveCapture), { capture: true, passive: true }),
          listen(doc, 'touchend', live(handleTouchEndCapture), { capture: true, passive: true }),
        ),
      recordsPresses && recordPresses(doc),
    );

    if (outsidePressArmed) {
      state.replayPress = replayPress;
      if (state.pendingPresses.length > 0) {
        // After the install that runs inside a session change, so the close request does not re-enter it. The presses stay
        // in the state until then (the review of 2026-12-01, F2): an install that a re-key replaced in between leaves them
        // to the one that replaced it. A press the recorder heard on another document than the floating element's is not
        // one Base UI's listeners would hear.
        queueMicrotask(() => {
          if (state.replayPress !== replayPress) {
            return;
          }
          const pending = state.pendingPresses;
          state.pendingPresses = [];
          for (const press of pending) {
            if (state.replayPress === replayPress && (press.doc === null || press.doc === doc)) {
              replayPress(press.event);
            }
          }
        });
      }
    }

    return () => {
      unsubscribe();
      if (state.replayPress === replayPress) {
        state.replayPress = null;
      }
      preventedPressSuppressionTimeout.clear();
      resetPressStartState();
      state.suppressNextOutsideClick = false;
    };
  };

  const sync = () => {
    const options = context.options.session?.dismiss ?? null;
    // ADR 04 Amendments 2026-12-02: a record C# sent with the gate on, which counts only the requested closes committed
    // after it (an update re-applied by a session change is the same record).
    if (options !== state.options && options?.nestedEscapeGate === true) {
      dismissSequence += 1;
      state.gateSequence = dismissSequence;
    }
    state.options = options;
    state.owner = context;
    const bubbles = normalizeBubbles({ escapeKey: options?.bubblesEscapeKey, outsidePress: options?.bubblesOutsidePress });
    // The effect's inputs that can change here (useDismiss.ts:754-773); the stable callbacks read `state.options`.
    const key = [record.open, isOpenForDismissal(record), record.floatingElement !== null, options !== null, listensForEscape(options), options?.outsidePress !== false, bubbles.escapeKey, bubbles.outsidePress].join();
    if (key === effectKey) {
      return;
    }
    effectKey = key;
    effectCleanup?.();
    effectCleanup = install(options);
  };

  record.events.on('openchange', onOpenChange);
  state.resync = sync;
  // FLT-DIS-01 (issue 268): the floating element attaching or detaching arms or disarms outside press.
  const stopListening = onSessionChange(record, sync);
  sync();

  return {
    update: sync,
    dispose() {
      stopListening();
      record.events.off('openchange', onOpenChange);
      if (state.resync === sync) {
        state.resync = null;
      }
      effectCleanup?.();
      effectCleanup = null;
      effectKey = null;
      // Not cleared by the listeners' cleanup, which can run mid-press; in a closed shadow root the marker is the only
      // inside-press signal (useDismiss.ts:293-295).
      clearInsideReactTree(record);
      state.cancelDismissOnEndTimeout.clear();
      state.compositionTimeout.clear();
      // The review of 2026-12-01: the dismissal's presses go with it.
      state.pendingPresses = [];
      if (state.owner === context) {
        state.options = null;
        state.owner = null;
      }
    },
  };
}

// ADR 04 Amendments 2026-12-24, "the keys behind a popup's Close": in Base UI the popup is closed by the next key, which meets what the focus
// went back to. C# hears of the click from Blazor, so the page asks behind it, as it does for a menu's item (`composite`).
function createClosePartController(context: HandleContext): Controller {
  const { record, channel, element } = context;
  const isClosePart = (target: Element): boolean =>
    context.options.closeParts?.split(' ').some((name) => target.closest(name.startsWith('#') ? `[id="${CSS.escape(name.slice(1))}"]` : `[_bl_${name}]`) !== null) === true;
  const onClick = (event: MouseEvent): void => {
    const target = getTarget(event);
    if (channel.synchronous || !record.open || !isElement(target) || !isClosePart(target)) {
      return;
    }
    let delivery: Delivery | null = null;
    const hold = holdBehindAnswer([record], { pending: () => delivery?.received !== true, holds: () => true });
    setTimeout(() => {
      delivery = channel.report('OnClosePress', {});
      channel.whenLost(delivery, hold.drop);
    }, 0);
  };
  return { dispose: listen(element as HTMLElement, 'click', onClick) };
}

/**
 * The floating element's half: Escape on the floating element, and the inside-press marks of its capture and bubble
 * handlers, run for its session and for every enclosing session.
 */
function createFloatingDismissController(context: HandleContext): Controller {
  const { record } = context;
  const element = context.element as HTMLElement;

  // React's synthetic events bubble through the React tree across portals, so a press inside a nested popup's floating
  // element also runs the floating handlers of every enclosing popup (each Popover Root has its own FloatingTree in
  // Base UI). The forest stands in: the handlers run for this session and its ancestors by `parentToken`, each one
  // whose dismissal is on (Base UI's prop bag is empty while disabled).
  const enabledSessionsUp = (): SessionRecord[] => {
    const chain: SessionRecord[] = [];
    let current: SessionRecord | undefined = record;
    while (current && !chain.includes(current)) {
      chain.push(current);
      current = current.parentToken === null ? undefined : sessions.get(current.parentToken);
    }
    return chain.filter((session) => dismissState(session).options !== null);
  };

  const onKeyDown = (event: KeyboardEvent) => claimEscapeKeyDown(record, event);

  // `onPointerDown`/`onMouseDown`: the latter may be blocked when `preventDefault()` is called in the former (a
  // NumberField scrub area).
  const onPressStart = (event: MouseEvent) => {
    for (const session of enabledSessionsUp()) {
      markInsidePressStartPrevented(session, event);
    }
  };

  const onInsideCapture = () => {
    for (const session of enabledSessionsUp()) {
      markInsideReactTree(session);
    }
  };

  const onPressStartCapture = (event: MouseEvent) => {
    for (const session of enabledSessionsUp()) {
      markInsideReactTree(session);
      markPressStartedInsideReactTree(session, event);
    }
  };

  const cleanup = mergeCleanups(
    listen(element, 'keydown', onKeyDown),
    listen(element, 'pointerdown', onPressStart),
    listen(element, 'mousedown', onPressStart),
    listen(element, 'click', onInsideCapture, true),
    listen(element, 'mousedown', onPressStartCapture, true),
    listen(element, 'pointerdown', onPressStartCapture, true),
    listen(element, 'mouseup', onInsideCapture, true),
    listen(element, 'touchend', onInsideCapture, true),
    listen(element, 'touchmove', onInsideCapture, true),
  );
  return { dispose: cleanup };
}

/**
 * The trigger's half: Escape on the trigger, and the reference press, which requests a close with reason
 * `trigger-press` on each `pointerdown` and `click` while the trigger's `referencePress` is set.
 */
function createReferenceDismissController(context: HandleContext): Controller {
  const { record, channel } = context;
  const element = context.element as HTMLElement;

  // useDismiss.ts:187-199 (FLT-PTR-30, FLT-API-07): the getter is read at each press; closes carry no trigger.
  // ADR 04 Amendments 2026-12-01 (audit 2026-12-01, popover-tooltip F1): Tooltip's root mounts its dismissal once open
  // (TooltipRoot.tsx:137) and puts its bag, with the reference press, on the trigger that owns the mounted popup
  // (TooltipTrigger.tsx:216-219). An open this trigger has in flight does both at once in Base UI; C#'s `dismiss` and
  // `referencePress` follow a round trip later. `cancelPendingOpenOnPress` is the trigger's `closeOnClick` (TIP-API-17),
  // the store's value its press writes (TooltipTrigger.tsx:249); a disabled tooltip has no hover or focus to open it.
  const closeOnReferencePress = (event: Event) => {
    const trigger = context.options.trigger;
    const mountedByRequest =
      trigger?.cancelPendingOpenOnPress === true && record.inFlight !== null && record.inFlight.open && record.inFlight.trigger === element;
    const pressCloses = (dismissState(record).options !== null && trigger?.referencePress === true) || mountedByRequest;
    if (!pressCloses) {
      return;
    }
    requestOpenChange(record, channel, false, 'trigger-press', event);
  };

  const onKeyDown = (event: KeyboardEvent) => closeOnEscapeKeyDown(record, event);

  const cleanup = mergeCleanups(
    listen(element, 'keydown', onKeyDown),
    listen(element, 'pointerdown', closeOnReferencePress),
    listen(element, 'click', closeOnReferencePress),
  );
  return { dispose: cleanup };
}

// #endregion dismiss

// ---------------------------------------------------------------------------------------------------------------
// #region click: useClick (FLT-PTR-01..06, FLT-ALG-16) and the `press` point
// ---------------------------------------------------------------------------------------------------------------

/** A next-frame callback over `transitions.ts`'s frame scheduler (Base UI's `useAnimationFrame`). */
interface FrameRequest {
  request(callback: () => void): void;
  cancel(): void;
}

function createFrameRequest(): FrameRequest {
  let id: number | undefined;
  return {
    request(callback) {
      if (id !== undefined) {
        cancelFrame(id);
      }
      id = requestFrame(() => {
        id = undefined;
        callback();
      });
    },
    cancel() {
      if (id !== undefined) {
        cancelFrame(id);
        id = undefined;
      }
    },
  };
}

// popover/store/PopoverStore.ts:161-167, internals/constants.ts:4 (PATIENT_CLICK_THRESHOLD).
const PATIENT_CLICK_THRESHOLD = 500;

/** How a click happened (Base UI's `InteractionType`); `''` when unknown. */
export type PressInteractionType = InteractionType;

// Popover's patient-click window (FLT-API-06), per session: a hover open or close keeps `stickIfOpen` on for 500 ms, then
// off; read at press time and never sent to C#. It starts when the relay brings the hover change, as the store applies it.
interface PatientClickState {
  stickIfOpen: boolean;
  timer: Timer;
  listening: number;
  onOpenChange: (details: SessionOpenChangeDetails) => void;
}

function patientClickState(record: SessionRecord): PatientClickState {
  return sessionSlot(record, 'click.patient', () => {
    const state: PatientClickState = {
      stickIfOpen: true,
      timer: createTimer(),
      listening: 0,
      onOpenChange: (details) => {
        if (details.reason === 'trigger-hover') {
          state.stickIfOpen = true;
          state.timer.start(PATIENT_CLICK_THRESHOLD, () => {
            state.stickIfOpen = false;
          });
        }
      },
    };
    return state;
  });
}

// FLT-ALG-16. The deferred press: M5 track 2, the consumer's declined onmousedown (ADR 01 Amendments 2026-11-04).
/**
 * useClick on a trigger (useClick.ts) with the decision point `press`: the trigger computes the next open value from the
 * relayed state and asks `press` on its own twin, fallback `run`. On WebAssembly it first hands the press
 * over (`OnPressing`) and C# runs the consumer's declined `onclick` and the request inside the dispatch; on Server it
 * reports the press (`OnPress`) with its snapshot and interaction type, and C# runs both a round trip later. A press
 * deferred to a frame or a touch delay fires after Blazor dispatched its event, so it says `deferred` and C# takes the
 * consumer's verdict from that dispatch.
 */
function createClickController(context: HandleContext): Controller {
  const { record, channel, twinReference } = context;
  const element = context.element as HTMLElement;
  const frame = createFrameRequest();
  const touchOpenTimeout = createTimer();
  const earlyPressTimer = createTimer();
  let pointerType: 'mouse' | 'pen' | 'touch' | 'virtual' | string | undefined;
  // The enhanced click handler's last pointerdown type (PSH-ALG-19), kept apart from useClick's own record.
  let lastPressPointerType: PressInteractionType = '';
  let cleanup: Cleanup | null = null;
  let installedToggleActive = false;
  let patient: PatientClickState | null = null;
  // NAV-PTR-05, NAV-PTR-07 (useClick.ts:112-123; NavigationMenuTrigger.tsx:537-541, 729-735): Base UI's click role reads
  // `toggle: isActiveItem` from the render before the event, its handler's closure. The trigger's activity is read in the
  // browser as the event begins, in the document's capture phase, ahead of every listener on the trigger: a hover switch C#
  // has not answered counts at once (the session's effective reference), and a click activation that commits inside the
  // dispatch, as NavigationMenu's does on WebAssembly before this role's listener, does not count for its own click.
  let startedEvent: Event | null = null;
  let activeAtStart = false;

  const clickOptions = (): ClickOptions | null => context.options.trigger?.click ?? null;

  const noteActiveAtStart = (event: Event) => {
    startedEvent = event;
    activeAtStart = effectiveReference(record) === element;
  };

  // An event the document did not see begin (one dispatched on a detached trigger) reads the state as it is.
  const activeBefore = (event: Event) => (startedEvent === event ? activeAtStart : effectiveReference(record) === element);

  // PSH-ALG-19 (utils/useOpenInteractionType.ts:18-27): `button.ts`'s classification (design point 5, settled by the
  // orchestrator 2026-10-27); iOS's empty type is touch.
  const classify = (event: MouseEvent): PressInteractionType => classifyClick(event, lastPressPointerType) || (platform.os.ios ? 'touch' : '');

  const press = (nextOpen: boolean, event: MouseEvent, target: HTMLElement, deferred: boolean, interactionType = classify(event)): void => {
    // Behind a close that is on its way, or keys that wait, the press meets what they leave (ADR 04 Amendments 2026-12-24).
    const again = (): void => {
      if (cleanup !== null) {
        press(nextOpenFor(event), event, target, true, interactionType);
      }
    };
    if (!channel.synchronous && (holdPress(record, again) || (!nextOpen && holdBehindRecordedPress(record, channel, element, again)))) {
      return;
    }
    const options = clickOptions();
    const reason = options?.reason ?? 'trigger-press';
    const pressed = target === element ? element : target;
    // ADR 04 Amendments 2026-12-01: in flight before the call, which WebAssembly answers inside.
    const number = beginRequest(record, channel, nextOpen, reason, event, pressed);
    const payload = {
      open: nextOpen,
      reason,
      triggerId: triggerIdOf(record, pressed),
      interactionType,
      ...(deferred ? { deferred } : {}),
      request: number,
    };
    const request: PendingRequest = { open: nextOpen, reason, event, trigger: pressed };
    record.pending = request;
    if (nextOpen) {
      record.openTakenBack = false;
      recordOptimisticOpenEvent(record, request);
      noteBarMenuOpenRequest(record);
    }
    // ADR 04 Amendments 2026-11-11: before the call, which WebAssembly answers inside.
    const opens = nextOpen && (!record.open || isCloseAhead(record));
    if (opens) {
      setPressOpen(record, request);
    }
    if (channel.synchronous) {
      twinReference.invokeMethod<void>('OnPressing', JSON.stringify(payload));
      decide(channel, PRESS_POINT, event, 'run');
      // C# ran the press inside the decision: committed (the commit-path update ended the count) or not. The press stays in
      // flight until C# answers it (`ran`): with a consumer callback that awaits, its commit comes after the decision.
      setPressOpen(record, null);
      if (opens && record.open) {
        holdKeysBehindOpening(record, () => false, element);
      }
      return;
    }
    if (opens) {
      holdKeysBehindOpening(record, () => record.pressOpen === request, element);
    } else if (!nextOpen) {
      holdKeysBehindClosing(record, number, element);
    }
    decide(channel, PRESS_POINT, event, 'run');
    const call = channel.invoke('OnPress', { ...payload, event: eventInfo(event) });
    awaitAnswer(record, channel, deliveryOf(call));
    void call.catch(() => {
      forgetRequest(record, number);
      if (record.pressOpen === request) {
        setPressOpen(record, null);
        rollBackOptimisticOpenEvent(record);
        record.events.emit(OPEN_DECLINED_EVENT, true);
      }
    });
  };

  // FLT-PTR-04: a touch open waits `touchOpenDelay`; a close never waits. A tap that waited behind a choice has waited already, and the
  // keys behind it meet the popup it opens (ADR 04 Amendments 2026-12-24, "a tap waits as a press does").
  const setOpenWithTouchDelay = (nextOpen: boolean, event: MouseEvent, target: HTMLElement, type: string | undefined, deferred = false) => {
    const touchOpenDelay = clickOptions()?.touchOpenDelay ?? 0;
    if (nextOpen && type === 'touch' && touchOpenDelay > 0 && !isMadeAgain(event)) {
      touchOpenTimeout.start(touchOpenDelay, () => press(true, event, target, true));
    } else {
      press(nextOpen, event, target, deferred);
    }
  };

  // FLT-ALG-16: the next open value.
  // ADR 04 Amendments 2026-12-01 (audit 2026-12-01, composite F1): the effective state, so a press inside the round trip of
  // an earlier request reads what Base UI's store holds after that request's `setOpen` (useClick.ts:94-122).
  const getNextOpen = (
    open: boolean,
    currentTarget: EventTarget | null,
    event: Event,
    isClickLikeOpenEvent: (type: string | undefined) => boolean,
  ) => {
    const options = clickOptions();
    const openEvent = effectiveOpenEvent(record);
    const tookReference = options?.takesReference === true && event.type === 'mousedown';
    // Such a trigger's open leaves the reference the input, also while it is on its way (ADR 04 Amendments 2026-12-30, "a second Enter on a
    // Combobox's trigger beside its input").
    const reference = options?.takesReference === true ? record.domReferenceElement : effectiveReference(record);
    const hasClickedOnInactiveTrigger = !tookReference && reference !== currentTarget;
    if (open && hasClickedOnInactiveTrigger) {
      return true;
    }
    if (!open) {
      return true;
    }
    if (options?.toggleActive ? !activeBefore(event) : options?.toggle === false) {
      return true;
    }
    // The patient-click window starts with the hover open's relay (FLT-API-06's reading), so a hover open still in flight
    // is inside it.
    const hoverOpenInFlight = !record.open && record.inFlight !== null && record.inFlight.open && record.inFlight.reason === 'trigger-hover';
    const stickIfOpen = options?.patientClick ? hoverOpenInFlight || (patient?.stickIfOpen ?? true) : options?.stickIfOpen !== false;
    if (openEvent && stickIfOpen) {
      return !isClickLikeOpenEvent(openEvent.type);
    }
    return false;
  };

  // useClick.ts:125-160: a click also closes what a key opened.
  const nextOpenFor = (event: MouseEvent): boolean =>
    getNextOpen(
      openForPress(record),
      element,
      event,
      (type) => type === 'click' || type === 'mousedown' || (event.type === 'click' && (type === 'keydown' || type === 'keyup')),
    );

  // Base UI's `isOpenedByThisTrigger`, from the effective state: C#'s options say it a round trip after the change.
  const openedHere = () => openForPress(record) && effectiveReference(record) === element;

  // MBR-PTR-02 (MenuTrigger.tsx:197-203): a bar trigger presses on `click` while it is the trigger of its open menu and on
  // `mousedown` otherwise.
  const pressEvent = () => {
    const options = clickOptions();
    if (options?.event && options.mouseDownAction === 'open') {
      return openedHere() ? 'click' : 'mousedown';
    }
    return options?.event ?? 'click';
  };

  const onPointerDown = (event: PointerEvent) => {
    pointerType = isMouseLikePointerType(event.pointerType, true) && isVirtualPointerEvent(event) ? 'virtual' : event.pointerType;
    if (!event.defaultPrevented) {
      lastPressPointerType = event.pointerType as PressInteractionType;
    }
  };

  // FLT-PTR-02: the mousedown paths (no M4 consumer; built and proven at L3).
  const onMouseDown = (event: MouseEvent) => {
    const options = clickOptions();
    const eventOption = pressEvent();
    const type = pointerType;
    if (event.button !== 0 || eventOption === 'click' || (isMouseLikePointerType(type, true) && options?.ignoreMouse)) {
      return;
    }
    const nextOpen = nextOpenFor(event);
    markPressRequest(record, event);
    const target = getTarget(event);
    const isTypeable = isTypeableElement(target);
    if (isTypeable || type === 'virtual') {
      setOpenWithTouchDelay(nextOpen, event, (isTypeable ? target : element) as HTMLElement, type);
      return;
    }
    frame.request(() => setOpenWithTouchDelay(nextOpen, event, element, type, true));
  };

  // PSH-ALG-20 (useMixedToggleClickHandler.ts:12-43; MenuTrigger.tsx:209-213): a mousedown whose action matches this trigger's
  // state (its menu can be open from another trigger) arms a one-shot suppression of the trigger's next click; the next
  // document click, which follows the trigger's own listener, disarms it.
  let ignoreClick = false;
  const armMixedToggle = (event: MouseEvent) => {
    const action = clickOptions()?.mouseDownAction;
    const open = openedHere();
    if ((action === 'open' && !open) || (action === 'close' && open)) {
      ignoreClick = true;
      ownerDocument(event.currentTarget as Element).addEventListener(
        'click',
        () => {
          ignoreClick = false;
        },
        { once: true },
      );
    }
  };

  // FLT-PTR-03.
  const onClick = (event: MouseEvent) => {
    takeEarlyPress(element);
    if (ignoreClick) {
      ignoreClick = false;
      return;
    }
    const options = clickOptions();
    const eventOption = pressEvent();
    if (eventOption === 'mousedown-only') {
      return;
    }
    const type = pointerType;
    if (eventOption === 'mousedown' && type) {
      pointerType = undefined;
      return;
    }
    if (isMouseLikePointerType(type, true) && options?.ignoreMouse) {
      return;
    }
    const nextOpen = nextOpenFor(event);
    markPressRequest(record, event);
    setOpenWithTouchDelay(nextOpen, event, element, type);
    lastPressPointerType = '';
  };

  // FLT-KEY-08.
  const onKeyDown = () => {
    pointerType = undefined;
  };

  const install = () => {
    const options = clickOptions();
    if (cleanup !== null || options === null) {
      return;
    }
    installedToggleActive = options.toggleActive === true;
    const doc = ownerDocument(element);
    patient = patientClickState(record);
    if (patient.listening === 0) {
      record.events.on('openchange', patient.onOpenChange);
    }
    patient.listening += 1;
    const state = patient;
    cleanup = mergeCleanups(
      listen(element, 'pointerdown', onPointerDown),
      listen(element, 'mousedown', armMixedToggle),
      listen(element, 'mousedown', onMouseDown),
      listen(element, 'click', onClick),
      listen(element, 'keydown', onKeyDown),
      installedToggleActive && listen(doc, 'mousedown', noteActiveAtStart, true),
      installedToggleActive && listen(doc, 'click', noteActiveAtStart, true),
      () => {
        state.listening -= 1;
        // NAV-PTR-05 (M5 track 2): the window is the session's, as Base UI keeps it on the Trigger (stickIfOpenTimeout) and
        // Popover's store does, so the last uninstall leaves a running timer to end it.
        if (state.listening === 0) {
          record.events.off('openchange', state.onOpenChange);
        }
      },
    );
  };

  const uninstall = () => {
    cleanup?.();
    cleanup = null;
    startedEvent = null;
    frame.cancel();
    touchOpenTimeout.clear();
    earlyPressTimer.clear();
  };

  install();

  // A press made before the trigger listened (early-press.ts) opens the popup now, in a task of its own, once C# has the
  // handle. It only opens: a popup open by then was opened meanwhile, as by the consumer's own handler for the press. Its
  // dispatch is over, so it takes the verdict of the consumer's onclick that ran there, as a deferred press does.
  const earlyPress = takeEarlyPress(element);
  if (earlyPress !== null && clickOptions() !== null) {
    earlyPressTimer.start(0, () => {
      if (!openForPress(record)) {
        markPressRequest(record, earlyPress);
        press(true, earlyPress, element, true);
      }
    });
  }
  return {
    update() {
      const options = clickOptions();
      if (options === null) {
        uninstall();
      } else {
        if (cleanup !== null && installedToggleActive !== (options.toggleActive === true)) {
          uninstall();
        }
        install();
      }
    },
    dispose: uninstall,
  };
}

// #endregion click

// ---------------------------------------------------------------------------------------------------------------
// #region hover: the hover pair, the shared hover state and safePolygon (FLT-PTR-11..25, FLT-ALG-15, FLT-ALG-24)
// ---------------------------------------------------------------------------------------------------------------

// Tooltip's private marker of an enabled Trigger (tooltip/trigger/TooltipTrigger.tsx:31), rendered by C#.
const TOOLTIP_TRIGGER_IDENTIFIER = 'data-base-ui-tooltip-trigger';

// FLT-ALG-15: safePolygon.ts:10-12.
const CURSOR_SPEED_THRESHOLD = 0.1;
const CURSOR_SPEED_THRESHOLD_SQUARED = CURSOR_SPEED_THRESHOLD * CURSOR_SPEED_THRESHOLD;
const POLYGON_BUFFER = 0.5;

/**
 * Resolves a hover delay where it is used: a pointer type that is not mouse-like has none.
 * @param value The delay in milliseconds, or nothing.
 * @param pointerType The recorded pointer type.
 * @returns 0 for a recorded pointer type that is not mouse-like; otherwise the delay, or `undefined` without one.
 */
function getHoverDelay(value: number | null | undefined, pointerType?: string): number | undefined {
  // FLT-API-03: useHoverShared.ts:31-57 (`getDelay`). The port's delays are numbers, resolved at each use (FLT-API-04).
  if (pointerType != null && !isMouseLikePointerType(pointerType)) {
    return 0;
  }
  return value ?? undefined;
}

/**
 * Determines whether the popup counts as opened by a click for the hover hooks.
 * @param openEventType The type of the recorded open event.
 * @param interactedInside Whether a nested popup's trigger was pressed inside the floating element.
 * @returns `true` after a press inside, or for a `click` or `mousedown` open.
 */
function isClickLikeOpenEvent(openEventType: string | undefined, interactedInside: boolean): boolean {
  // FLT-STA-06: useHoverShared.ts:66-68.
  return interactedInside || openEventType === 'click' || openEventType === 'mousedown';
}

/**
 * Determines whether an open event is a hover.
 * @param openEventType The type of the recorded open event.
 * @returns `true` for a type that contains `mouse` other than `mousedown`.
 */
function isHoverOpenEvent(openEventType: string | undefined): boolean {
  // FLT-STA-05: useHoverShared.ts:70-72.
  return openEventType !== undefined && openEventType.includes('mouse') && openEventType !== 'mousedown';
}

// ---------------------------------------------------------------------------------------------------------------
// safePolygon (FLT-ALG-15, FLT-EDGE-13): safePolygon.ts
// ---------------------------------------------------------------------------------------------------------------

/** The options a close strategy was created with. */
export interface SafePolygonOptions {
  /** Whether pointer events outside the trigger and the floating element are blocked while the popup is hover-open. */
  blockPointerEvents?: boolean | undefined;
  // NavigationMenu's getScope (NavigationMenuTrigger.tsx:511-517) as data (M5 track 2; NAV-PTR-10).
  /** The selector of the trigger's nearest ancestor the lock scopes to; the default scope when absent or unmatched. */
  scopeSelector?: string | null | undefined;
}

/**
 * Returns the lock's scope a strategy's selector names for a trigger: its nearest ancestor that matches.
 * @param options The strategy's options.
 * @param trigger The trigger.
 * @returns The scope, or `null` for the caller's default.
 */
function scopeFromSelector(options: SafePolygonOptions | undefined, trigger: Element | null): HTMLElement | SVGSVGElement | null {
  const selector = options?.scopeSelector;
  return selector != null && selector !== '' ? closest<HTMLElement>(trigger, selector) : null;
}

/** What a close strategy is invoked with when the pointer leaves a trigger. */
export interface HandleCloseContext {
  x: number | null;
  y: number | null;
  placement: string | null | undefined;
  elements: { readonly domReference: Element | null; readonly floating: HTMLElement | null };
  onClose: () => void;
  nodeId?: string | undefined;
  tree?: SessionTree | null | undefined;
  leave?: boolean | undefined;
}

/** A close strategy: invoked with the close context, it returns the `mousemove` handler that decides the close. */
export interface HandleClose {
  (context: HandleCloseContext): (event: MouseEvent) => void;
  __options?: SafePolygonOptions | undefined;
}

function hasIntersectingEdge(pointX: number, pointY: number, xi: number, yi: number, xj: number, yj: number): boolean {
  return yi >= pointY !== yj >= pointY && pointX <= ((xj - xi) * (pointY - yi)) / (yj - yi) + xi;
}

function isPointInQuadrilateral(
  pointX: number,
  pointY: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
): boolean {
  let isInsideValue = false;
  if (hasIntersectingEdge(pointX, pointY, x1, y1, x2, y2)) {
    isInsideValue = !isInsideValue;
  }
  if (hasIntersectingEdge(pointX, pointY, x2, y2, x3, y3)) {
    isInsideValue = !isInsideValue;
  }
  if (hasIntersectingEdge(pointX, pointY, x3, y3, x4, y4)) {
    isInsideValue = !isInsideValue;
  }
  if (hasIntersectingEdge(pointX, pointY, x4, y4, x1, y1)) {
    isInsideValue = !isInsideValue;
  }
  return isInsideValue;
}

function isInsideRect(pointX: number, pointY: number, rect: { x: number; y: number; width: number; height: number }): boolean {
  return pointX >= rect.x && pointX <= rect.x + rect.width && pointY >= rect.y && pointY <= rect.y + rect.height;
}

function isInsideAxisAlignedRect(pointX: number, pointY: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  return pointX >= minX && pointX <= maxX && pointY >= minY && pointY <= maxY;
}

/**
 * Creates the safe-polygon close strategy: once the pointer leaves the trigger, the popup stays open while the pointer
 * travels through the trough between the two elements or the triangle from the leave point to the popup's far edge,
 * and closes when it leaves that area, rests outside it, or lingers in the triangle for 40 ms without landing.
 * @param options The strategy's options.
 * @returns The strategy; each invocation starts a fresh traversal.
 */
export function safePolygon(options: SafePolygonOptions = {}): HandleClose {
  const { blockPointerEvents = false } = options;
  const timeout = createTimer();

  const fn: HandleClose = ({ x, y, placement, elements, onClose, nodeId, tree }) => {
    const side = placement?.split('-')[0];
    // FLT-EDGE-13: fresh traversal state per invocation (safePolygon.ts:94-99).
    let hasLanded = false;
    let lastX: number | null = null;
    let lastY: number | null = null;
    let lastCursorTime = typeof performance !== 'undefined' ? performance.now() : 0;

    function isCursorMovingSlowly(nextX: number, nextY: number): boolean {
      const currentTime = performance.now();
      const elapsedTime = currentTime - lastCursorTime;

      if (lastX === null || lastY === null || elapsedTime === 0) {
        lastX = nextX;
        lastY = nextY;
        lastCursorTime = currentTime;
        return false;
      }

      const deltaX = nextX - lastX;
      const deltaY = nextY - lastY;
      const distanceSquared = deltaX * deltaX + deltaY * deltaY;
      const thresholdSquared = elapsedTime * elapsedTime * CURSOR_SPEED_THRESHOLD_SQUARED;

      lastX = nextX;
      lastY = nextY;
      lastCursorTime = currentTime;

      return distanceSquared < thresholdSquared;
    }

    function close(): void {
      timeout.clear();
      onClose();
    }

    return function onMouseMove(event: MouseEvent): void {
      timeout.clear();

      const domReference = elements.domReference;
      const floating = elements.floating;
      if (!domReference || !floating || side == null || x == null || y == null) {
        return;
      }

      const { clientX, clientY } = event;
      const target = getTarget(event) as Element | null;
      const isLeave = event.type === 'mouseleave';
      const isOverFloatingEl = contains(floating, target);
      const isOverReferenceEl = contains(domReference, target);

      if (isOverFloatingEl) {
        hasLanded = true;

        if (!isLeave) {
          return;
        }
      }

      if (isOverReferenceEl) {
        hasLanded = false;

        if (!isLeave) {
          hasLanded = true;
          return;
        }
      }

      // Prevent overlapping floating element from being stuck in an open-close
      // loop: https://github.com/floating-ui/floating-ui/issues/1910
      if (isLeave && isElement(event.relatedTarget) && contains(floating, event.relatedTarget)) {
        return;
      }

      // FLT-ALG-20 over the session forest (FLT-STR-08): the open descendants of the popup's node.
      function hasOpenChildNode(): boolean {
        return Boolean(tree && getNodeChildren(tree.nodesRef.current, nodeId).length > 0);
      }

      function closeIfNoOpenChild(): void {
        if (!hasOpenChildNode()) {
          close();
        }
      }

      // If any nested child is open, abort.
      if (hasOpenChildNode()) {
        return;
      }

      const refRect = domReference.getBoundingClientRect();
      const rect = floating.getBoundingClientRect();
      const cursorLeaveFromRight = x > rect.right - rect.width / 2;
      const cursorLeaveFromBottom = y > rect.bottom - rect.height / 2;
      const isFloatingWider = rect.width > refRect.width;
      const isFloatingTaller = rect.height > refRect.height;
      const left = (isFloatingWider ? refRect : rect).left;
      const right = (isFloatingWider ? refRect : rect).right;
      const top = (isFloatingTaller ? refRect : rect).top;
      const bottom = (isFloatingTaller ? refRect : rect).bottom;

      // If the pointer is leaving from the opposite side, the "buffer" logic
      // creates a point where the floating element remains open, but should be
      // ignored.
      // A constant of 1 handles floating point rounding errors.
      if (
        (side === 'top' && y >= refRect.bottom - 1) ||
        (side === 'bottom' && y <= refRect.top + 1) ||
        (side === 'left' && x >= refRect.right - 1) ||
        (side === 'right' && x <= refRect.left + 1)
      ) {
        closeIfNoOpenChild();
        return;
      }

      // Ignore when the cursor is within the rectangular trough between the
      // two elements. Since the triangle is created from the cursor point,
      // which can start beyond the ref element's edge, traversing back and
      // forth from the ref to the floating element can cause it to close. This
      // ensures it always remains open in that case.
      let isInsideTroughRect = false;

      switch (side) {
        case 'top':
          isInsideTroughRect = isInsideAxisAlignedRect(clientX, clientY, left, refRect.top + 1, right, rect.bottom - 1);
          break;
        case 'bottom':
          isInsideTroughRect = isInsideAxisAlignedRect(clientX, clientY, left, rect.top + 1, right, refRect.bottom - 1);
          break;
        case 'left':
          isInsideTroughRect = isInsideAxisAlignedRect(clientX, clientY, rect.right - 1, bottom, refRect.left + 1, top);
          break;
        case 'right':
          isInsideTroughRect = isInsideAxisAlignedRect(clientX, clientY, refRect.right - 1, bottom, rect.left + 1, top);
          break;
        default:
      }

      if (isInsideTroughRect) {
        return;
      }

      if (hasLanded && !isInsideRect(clientX, clientY, refRect)) {
        closeIfNoOpenChild();
        return;
      }

      if (!isLeave && isCursorMovingSlowly(clientX, clientY)) {
        closeIfNoOpenChild();
        return;
      }

      let isInsidePolygon = false;

      switch (side) {
        case 'top': {
          const cursorXOffset = isFloatingWider ? POLYGON_BUFFER / 2 : POLYGON_BUFFER * 4;
          const cursorPointOneX = isFloatingWider ? x + cursorXOffset : cursorLeaveFromRight ? x + cursorXOffset : x - cursorXOffset;
          const cursorPointTwoX = isFloatingWider ? x - cursorXOffset : cursorLeaveFromRight ? x + cursorXOffset : x - cursorXOffset;
          const cursorPointY = y + POLYGON_BUFFER + 1;

          const commonYLeft = cursorLeaveFromRight ? rect.bottom - POLYGON_BUFFER : isFloatingWider ? rect.bottom - POLYGON_BUFFER : rect.top;
          const commonYRight = cursorLeaveFromRight ? (isFloatingWider ? rect.bottom - POLYGON_BUFFER : rect.top) : rect.bottom - POLYGON_BUFFER;

          isInsidePolygon = isPointInQuadrilateral(
            clientX,
            clientY,
            cursorPointOneX,
            cursorPointY,
            cursorPointTwoX,
            cursorPointY,
            rect.left,
            commonYLeft,
            rect.right,
            commonYRight,
          );
          break;
        }
        case 'bottom': {
          const cursorXOffset = isFloatingWider ? POLYGON_BUFFER / 2 : POLYGON_BUFFER * 4;
          const cursorPointOneX = isFloatingWider ? x + cursorXOffset : cursorLeaveFromRight ? x + cursorXOffset : x - cursorXOffset;
          const cursorPointTwoX = isFloatingWider ? x - cursorXOffset : cursorLeaveFromRight ? x + cursorXOffset : x - cursorXOffset;
          const cursorPointY = y - POLYGON_BUFFER;

          const commonYLeft = cursorLeaveFromRight ? rect.top + POLYGON_BUFFER : isFloatingWider ? rect.top + POLYGON_BUFFER : rect.bottom;
          const commonYRight = cursorLeaveFromRight ? (isFloatingWider ? rect.top + POLYGON_BUFFER : rect.bottom) : rect.top + POLYGON_BUFFER;

          isInsidePolygon = isPointInQuadrilateral(
            clientX,
            clientY,
            cursorPointOneX,
            cursorPointY,
            cursorPointTwoX,
            cursorPointY,
            rect.left,
            commonYLeft,
            rect.right,
            commonYRight,
          );
          break;
        }
        case 'left': {
          const cursorYOffset = isFloatingTaller ? POLYGON_BUFFER / 2 : POLYGON_BUFFER * 4;
          const cursorPointOneY = isFloatingTaller ? y + cursorYOffset : cursorLeaveFromBottom ? y + cursorYOffset : y - cursorYOffset;
          const cursorPointTwoY = isFloatingTaller ? y - cursorYOffset : cursorLeaveFromBottom ? y + cursorYOffset : y - cursorYOffset;
          const cursorPointX = x + POLYGON_BUFFER + 1;

          const commonXTop = cursorLeaveFromBottom ? rect.right - POLYGON_BUFFER : isFloatingTaller ? rect.right - POLYGON_BUFFER : rect.left;
          const commonXBottom = cursorLeaveFromBottom ? (isFloatingTaller ? rect.right - POLYGON_BUFFER : rect.left) : rect.right - POLYGON_BUFFER;

          isInsidePolygon = isPointInQuadrilateral(
            clientX,
            clientY,
            commonXTop,
            rect.top,
            commonXBottom,
            rect.bottom,
            cursorPointX,
            cursorPointOneY,
            cursorPointX,
            cursorPointTwoY,
          );
          break;
        }
        case 'right': {
          const cursorYOffset = isFloatingTaller ? POLYGON_BUFFER / 2 : POLYGON_BUFFER * 4;
          const cursorPointOneY = isFloatingTaller ? y + cursorYOffset : cursorLeaveFromBottom ? y + cursorYOffset : y - cursorYOffset;
          const cursorPointTwoY = isFloatingTaller ? y - cursorYOffset : cursorLeaveFromBottom ? y + cursorYOffset : y - cursorYOffset;
          const cursorPointX = x - POLYGON_BUFFER;

          const commonXTop = cursorLeaveFromBottom ? rect.left + POLYGON_BUFFER : isFloatingTaller ? rect.left + POLYGON_BUFFER : rect.right;
          const commonXBottom = cursorLeaveFromBottom ? (isFloatingTaller ? rect.left + POLYGON_BUFFER : rect.right) : rect.left + POLYGON_BUFFER;

          isInsidePolygon = isPointInQuadrilateral(
            clientX,
            clientY,
            cursorPointX,
            cursorPointOneY,
            cursorPointX,
            cursorPointTwoY,
            commonXTop,
            rect.top,
            commonXBottom,
            rect.bottom,
          );
          break;
        }
        default:
      }

      if (!isInsidePolygon) {
        closeIfNoOpenChild();
      } else if (!hasLanded) {
        timeout.start(40, closeIfNoOpenChild);
      }
    };
  };

  // FLT-PTR-19: safePolygon.ts:444-448.
  fn.__options = {
    ...options,
    blockPointerEvents,
  };

  return fn;
}

// ---------------------------------------------------------------------------------------------------------------
// The shared hover state and the pointer-events mutation (FLT-STR-05, FLT-DOM-19): useHoverInteractionSharedState.ts
// ---------------------------------------------------------------------------------------------------------------

/** What a hover state's last pointer-events mutation touched. */
interface PointerEventsMutationState {
  performedPointerEventsMutation: boolean;
  pointerEventsScopeElement: HTMLElement | SVGSVGElement | null;
  pointerEventsReferenceElement: HTMLElement | SVGSVGElement | null;
  pointerEventsFloatingElement: HTMLElement | null;
  /** The observer that re-asserts the mutation after a write of the elements' `style` while it holds. */
  pointerEventsObserver?: MutationObserver | null | undefined;
}

/** The hover state of a session, shared by its trigger and floating hover controllers. */
interface HoverInteraction extends PointerEventsMutationState {
  pointerType: string | undefined;
  interactedInside: boolean;
  handler: ((event: MouseEvent) => void) | undefined;
  blockMouseMove: boolean;
  restTimeoutPending: boolean;
  openChangeTimeout: Timer;
  restTimeout: Timer;
  handleCloseOptions: SafePolygonOptions | undefined;
  dispose(): void;
}

// The owner of a scope element's mutation, kept on the element (Base UI keeps a module-level WeakMap,
// useHoverInteractionSharedState.ts:47-50; the port keeps no module-level registry).
const pointerEventsOwner = Symbol('iodine.interactions.pointerEventsOwner');

type PointerEventsScope = (HTMLElement | SVGSVGElement) & { [pointerEventsOwner]?: PointerEventsMutationState | undefined };

/**
 * Removes a hover state's inline `pointer-events` from its scope, anchor and floating element, unless a newer hover
 * state owns the scope by now, and forgets the mutation.
 * @param instance The hover state.
 */
function clearSafePolygonPointerEventsMutation(instance: PointerEventsMutationState): void {
  if (!instance.performedPointerEventsMutation) {
    return;
  }

  const scopeElement = instance.pointerEventsScopeElement as PointerEventsScope | null;

  instance.pointerEventsObserver?.disconnect();
  instance.pointerEventsObserver = null;
  if (scopeElement && scopeElement[pointerEventsOwner] === instance) {
    instance.pointerEventsScopeElement?.style.removeProperty('pointer-events');
    instance.pointerEventsReferenceElement?.style.removeProperty('pointer-events');
    if (instance.pointerEventsFloatingElement && !isPositioningHold(instance.pointerEventsFloatingElement)) {
      instance.pointerEventsFloatingElement.style.removeProperty('pointer-events');
    }
    delete scopeElement[pointerEventsOwner];
  }

  instance.performedPointerEventsMutation = false;
  instance.pointerEventsScopeElement = null;
  instance.pointerEventsReferenceElement = null;
  instance.pointerEventsFloatingElement = null;
}

// G5 of PR 168 (ADR 04 Amendments 2026-11-04 and 2026-11-10): until the first pass of the open, the `positioning` module
// holds a Positioner at `opacity: 0` and `pointer-events: none`, as Base UI positions before paint and its transparent
// Positioner never sits at the origin under a resting pointer. The lock neither lifts nor clears that hold.
function isPositioningHold(element: HTMLElement): boolean {
  return element.style.pointerEvents === 'none' && element.style.opacity === '0';
}

/**
 * Blocks pointer events on a scope element except on the anchor and the floating element, taking the scope over from
 * its previous owner.
 * @param instance The hover state.
 * @param options The scope, the anchor and the floating element.
 */
function applySafePolygonPointerEventsMutation(
  instance: PointerEventsMutationState,
  options: { scopeElement: HTMLElement | SVGSVGElement; referenceElement: HTMLElement | SVGSVGElement; floatingElement: HTMLElement },
): void {
  const { referenceElement, floatingElement } = options;
  const scopeElement = options.scopeElement as PointerEventsScope;

  const existingOwner = scopeElement[pointerEventsOwner];
  if (existingOwner && existingOwner !== instance) {
    clearSafePolygonPointerEventsMutation(existingOwner);
  }

  clearSafePolygonPointerEventsMutation(instance);
  instance.performedPointerEventsMutation = true;
  instance.pointerEventsScopeElement = scopeElement;
  instance.pointerEventsReferenceElement = referenceElement;
  instance.pointerEventsFloatingElement = floatingElement;
  scopeElement[pointerEventsOwner] = instance;

  scopeElement.style.pointerEvents = 'none';
  referenceElement.style.pointerEvents = 'auto';
  // The `positioning` module's hold stays until the first pass lifts it; the observer below sees that write.
  const liftFloating = () => {
    if (floatingElement.style.pointerEvents !== 'auto' && !isPositioningHold(floatingElement)) {
      floatingElement.style.pointerEvents = 'auto';
    }
  };
  liftFloating();

  // ADR 04 Amendments 2026-11-04 (design point 3, settled by the orchestrator 2026-11-04): Blazor rewrites an element's
  // whole `style` attribute when its rendered value changes (a Trigger's or a List's C#-rendered `style`), which drops the
  // three values. While this state owns the scope, the observer re-asserts a value that differs at the microtask after
  // the write, before the next input task; a matching value is left alone, so its own writes end the loop.
  if (typeof MutationObserver === 'function') {
    const reassert = (element: HTMLElement | SVGSVGElement, value: string) => {
      if (element.style.pointerEvents !== value) {
        element.style.pointerEvents = value;
      }
    };
    const observer = new MutationObserver(() => {
      if (scopeElement[pointerEventsOwner] !== instance) {
        return;
      }
      reassert(scopeElement, 'none');
      reassert(referenceElement, 'auto');
      liftFloating();
    });
    for (const element of [scopeElement, referenceElement, floatingElement]) {
      observer.observe(element, { attributes: true, attributeFilter: ['style'] });
    }
    instance.pointerEventsObserver = observer;
  }
}

/**
 * Returns the session's hover state, creating it on first use.
 * @param record The session.
 * @returns The state every hover controller of the session shares.
 */
function getHoverInteraction(record: SessionRecord): HoverInteraction {
  // FLT-STR-05: useHoverInteractionSharedState.ts:103-116, kept in `dataRef.current.hoverInteractionState`.
  const data = record.dataRef.current;
  let instance = data.hoverInteractionState as HoverInteraction | undefined;
  if (instance === undefined) {
    const created: HoverInteraction = {
      pointerType: undefined,
      interactedInside: false,
      handler: undefined,
      blockMouseMove: true,
      performedPointerEventsMutation: false,
      pointerEventsScopeElement: null,
      pointerEventsReferenceElement: null,
      pointerEventsFloatingElement: null,
      restTimeoutPending: false,
      openChangeTimeout: createTimer(),
      restTimeout: createTimer(),
      handleCloseOptions: undefined,
      dispose() {
        created.openChangeTimeout.clear();
        created.restTimeout.clear();
      },
    };
    instance = created;
    data.hoverInteractionState = instance;
  }
  return instance;
}

/** The session's last relayed open-change reason, read by the nested-trigger close. */
interface HoverSessionState {
  lastOpenChangeReason: string | null;
}

/**
 * Returns the session's hover slot: the reason of the last committed open change, kept from the session's relay.
 * @param record The session.
 * @returns The slot.
 */
function hoverSessionState(record: SessionRecord): HoverSessionState {
  // Tooltip's `lastOpenChangeReason` (TooltipStore.ts:40, 85-91): every applied open change records its reason.
  return sessionSlot(record, 'hover', () => {
    const state: HoverSessionState = { lastOpenChangeReason: null };
    record.events.on('openchange', (details: SessionOpenChangeDetails) => {
      state.lastOpenChangeReason = details.reason;
    });
    return state;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The trigger side (FLT-PTR-11..19, FLT-ALG-24, FLT-EDGE-10): useHoverReferenceInteraction.ts, with Tooltip's nested
// triggers and press cancel (tooltip/trigger/TooltipTrigger.tsx:92-258)
// ---------------------------------------------------------------------------------------------------------------

// Design point 5 of M5 track 8 (settled by the orchestrator 2026-11-11; MBR-PTR-07; ADR 04 Amendments 2026-11-11): the
// last `mouseover` per document, with the pointer type of the `pointerover` before it. On Server a trigger's handle attaches
// a round trip after its element appears, so a pointer that entered it meanwhile reached no listener. Base UI attaches its
// listeners in an effect React flushes before the next input (useHoverReferenceInteraction.ts:189-397), so it never misses
// the entry. A `mouseout` out of the record's target (into an element outside it, or out of the window) clears the record;
// the handle that runs it consumes it.
interface HoverEntry {
  readonly event: MouseEvent;
  readonly target: Element;
  readonly pointerType: string | undefined;
  /** The entry's place in the document's sequence of recorded entries (issue 363). */
  readonly seq: number;
}

// Issue 363: the number of entries recorded so far, which orders an entry against a bar menu's open.
let hoverEntrySeq = 0;

// Issue 363: bar menus whose open the module requested and whose relay has not arrived yet.
const barMenuOpenRequests = new WeakSet<SessionRecord>();

/**
 * Notes a bar menu's open request on its bar's session: Base UI commits the open, and with it its siblings' hover, in the
 * event that requested it, so an entry recorded since counts for a sibling whose hover arrives later. The relay, which can
 * reach the module after the sibling's update, then leaves the note as it is.
 */
function noteBarMenuOpenRequest(record: SessionRecord): void {
  const parent = record.parentToken === null ? undefined : sessions.get(record.parentToken);
  if (parent === undefined || !menuForestRoots.has(parent)) {
    return;
  }
  menuSessionState(parent).childOpenedSeq = hoverEntrySeq;
  barMenuOpenRequests.add(record);
}

// Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27; ADR 04 Amendments 2026-11-27; MBR-EVT-01,
// MBR-PTR-06, MBR-PTR-09, FLT-FOC-04): a bar menu opened by a press shows, cut out of its backdrop, before its popup's
// focus manager takes the initial focus, a round trip later on Server. Base UI's popup has the focus from the open's
// commit, so a blur of the trigger never closes the menu. From the bar trigger's opening press (on Server the menu is
// inserted before the session's relay brings the open), or from a press-opened open's relay, until the focus manager's
// initial-focus arm (`noteInitialFocusArmed`), the trigger's blur close is held, and the window records the last
// non-touch `pointerdown` outside the trigger. The arm re-judges the held close from where the focus is before the
// initial focus moves; any other open change of the session ends the window and drops it (the revision rule).
interface UnarmedBarOpen {
  /** The trigger whose press or open change started the window. */
  readonly element: Element;
  /** The open change that started or adopted the window; `null` while the press's open has not arrived. */
  details: SessionOpenChangeDetails | null;
  /** The last non-touch `pointerdown` outside the trigger in the window, with the composed path of its dispatch. */
  press: PointerEvent | null;
  /** The trigger's held blur close. */
  held: HeldTriggerBlur | null;
  readonly cleanup: Cleanup;
}

interface HeldTriggerBlur {
  /** The trigger whose blur was held. */
  readonly element: Element;
  /** The press that moved the focus, read at the blur. */
  readonly press: PointerEvent | null;
  /** Requests the close with `trigger-focus`. */
  readonly send: () => void;
}

const unarmedBarOpens = new WeakMap<SessionRecord, UnarmedBarOpen>();

/** A view of a dispatched event whose `composedPath()` is the one of its dispatch, which a finished event no longer has. */
function withComposedPath<T extends Event>(event: T, path: EventTarget[]): T {
  const view = new Proxy(event, {
    get(target, property) {
      if (property === 'composedPath') {
        return () => path;
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  composedViews.set(view, dispatchedEvent(event));
  return view;
}

// The dispatched event behind each `withComposedPath` view (the review of 2026-12-01, F1: two paths may record one press).
const composedViews = new WeakMap<Event, Event>();

/** The dispatched event a recorded view stands for, or the event itself. */
function dispatchedEvent(event: Event): Event {
  return composedViews.get(event) ?? event;
}

/** Whether the session's menu belongs to a menubar: its parent is the bar's session. */
function isBarMenu(record: SessionRecord): boolean {
  const parent = record.parentToken === null ? undefined : sessions.get(record.parentToken);
  return parent !== undefined && menuForestRoots.has(parent);
}

/**
 * Makes what the pointer does over a menu bar's trigger wait for a choice in the bar's open menu, on Server. In Base UI the Enter that
 * chooses has closed that menu by the time the pointer is there, and the trigger opens nothing and takes no focus (ADR 04 Amendments
 * 2026-12-24, "a press on another trigger of the bar behind a choice").
 * @param trigger The trigger under the pointer.
 * @param run Runs once the choice has been answered, if it left the bar open and the pointer is still there.
 * @returns Stops the wait, or `null` when the trigger is not a bar's or no choice is under way.
 */
export function hoverBehindBarChoice(trigger: Element, run: () => void): (() => void) | null {
  const record = [...sessions.values()].find((session) => session.triggerElements.hasElement(trigger) && isBarMenu(session));
  if (record === undefined || !waitsBehindChoice(trigger)) {
    return null;
  }
  const win = ownerWindow(trigger);
  const isBarOpen = () => [...sessions.values()].some((sibling) => sibling.parentToken === record.parentToken && effectiveOpen(sibling));
  const look = () => {
    if (waitsBehindChoice(trigger)) {
      frame = win.requestAnimationFrame(look);
    } else if (takeHoverEntry(trigger, false) !== null && isBarOpen()) {
      run();
    }
  };
  let frame = win.requestAnimationFrame(look);
  return () => win.cancelAnimationFrame(frame);
}

/** Whether an element is inside a trigger of a menu of the session's bar, its own included. */
function isOnBarTrigger(record: SessionRecord, target: Element | null): boolean {
  if (target === null || record.parentToken === null) {
    return false;
  }
  for (const sibling of sessions.values()) {
    if (sibling.parentToken === record.parentToken && sibling.triggerElements.hasMatchingElement((trigger) => contains(trigger, target))) {
      return true;
    }
  }
  return false;
}

/**
 * Ends the session's unarmed window at another open change, dropping a held close, and starts one at a bar menu's
 * press-opened open. A window a press started adopts the press-opened open it requested. The triggers of one menu each
 * call it with the same change; the first one acts.
 */
function syncUnarmedBarOpen(record: SessionRecord, details: SessionOpenChangeDetails, element: Element): void {
  const current = unarmedBarOpens.get(record);
  if (current?.details === details) {
    return;
  }
  const pressOpen = details.open && details.reason === 'trigger-press';
  if (current !== undefined && current.details === null && pressOpen) {
    current.details = details;
    // PR 414's verifier: a press recorded while the open had not arrived and no blur took it belongs to no blur of this
    // open (an open that never came leaves the window waiting while the menu is closed). A blur before the adoption
    // took its press already.
    current.press = null;
    return;
  }
  endUnarmedBarOpen(record);
  if (pressOpen && isBarMenu(record)) {
    startUnarmedBarOpen(record, details, element);
  }
}

/**
 * Ends the session's unarmed window, if any, dropping a held close; with `element`, only the window that trigger started
 * (PR 414's verifier: a trigger that detaches, or a session released, before the arm).
 */
function endUnarmedBarOpen(record: SessionRecord, element?: Element): void {
  const current = unarmedBarOpens.get(record);
  if (current !== undefined && (element === undefined || current.element === element)) {
    current.cleanup();
    unarmedBarOpens.delete(record);
  }
}

/**
 * Starts the session's unarmed window: at a bar trigger's opening press (`details` `null`, adopted by the open's relay)
 * or at a press-opened open's relay.
 */
function startUnarmedBarOpen(record: SessionRecord, details: SessionOpenChangeDetails | null, element: Element): void {
  endUnarmedBarOpen(record);
  const state: UnarmedBarOpen = {
    element,
    details,
    press: null,
    held: null,
    cleanup: listen(ownerDocument(element), 'pointerdown', (event: PointerEvent) => {
      const target = getTarget(event);
      // A touch's outside press is judged at its `touchend`, which no replay reaches: its held close is sent as it is.
      if (event.pointerType === 'touch' || (isElement(target) && contains(record.domReferenceElement ?? element, target))) {
        return;
      }
      state.press = withComposedPath(event, event.composedPath());
    }, true),
  };
  unarmedBarOpens.set(record, state);
}

/**
 * Holds a trigger's blur close while its bar menu's press-opened open has not armed its initial focus.
 * @returns `true` when the close is held.
 */
function holdBarTriggerBlur(record: SessionRecord, held: HeldTriggerBlur): boolean {
  const unarmed = unarmedBarOpens.get(record);
  // Before the press's open arrives the session is still closed, and the arm drops a close it then finds closed.
  if (unarmed === undefined || (!record.open && unarmed.details !== null)) {
    return false;
  }
  unarmed.held = held;
  return true;
}

/** The press the session's unarmed window recorded, read by a trigger's blur; `null` outside a window. */
function takeUnarmedBarPress(record: SessionRecord): PointerEvent | null {
  const unarmed = unarmedBarOpens.get(record);
  const press = unarmed?.press ?? null;
  if (unarmed !== undefined) {
    unarmed.press = null;
  }
  return press;
}

// Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27; ADR 04 Amendments 2026-11-27).
/**
 * Notes that the session's popup armed its initial focus (the `focus-manager` module's initial-focus effect, before
 * the focus moves), which ends a bar menu's unarmed window. A trigger blur close held in it is dropped when the focus is
 * now in the popup, on the trigger or on a trigger of the bar; replayed through the outside-press dismissal, once the
 * floating handle attaches, when a press outside moved the focus; and requested with `trigger-focus` otherwise.
 * @param session The session.
 * @returns `true` when the focus left the trigger in the window and is still away from it: Base UI's popup took its
 * initial focus before that move, so the arm moves no focus.
 */
export function noteInitialFocusArmed(session: InteractionSession): boolean {
  const record = session as SessionRecord;
  const unarmed = unarmedBarOpens.get(record);
  if (unarmed === undefined) {
    return false;
  }
  unarmedBarOpens.delete(record);
  unarmed.cleanup();
  const held = unarmed.held;
  if (!record.open) {
    return false;
  }
  // PR 414's CI: on Server a trigger's focus option can arrive after a press in the window, so the press's blur met no
  // listener and nothing was held. The press the window recorded runs through the outside-press path all the same, whose
  // gates tell an inside press from an outside one.
  if (held === null) {
    return replayUnheldPress(record, unarmed);
  }
  const doc = ownerDocument(held.element);
  const active = activeElement(doc);
  if (contains(record.domReferenceElement, active) || contains(held.element, active)) {
    return false;
  }
  const named = record.floatingId ? doc.getElementById(record.floatingId) : null;
  if (
    contains(record.dataRef.current.floatingContext?.elements.floating, active) ||
    contains(record.floatingElement, active) ||
    contains(named, active) ||
    isOnBarTrigger(record, active)
  ) {
    return true;
  }
  // PR 414's verifier: a session whose outside press is off, or has no dismissal, would lose a replayed press.
  const dismiss = dismissState(record).options;
  if (held.press !== null && dismiss !== null && dismiss.outsidePress !== false) {
    replayOutsidePress(record, held.press);
  } else {
    held.send();
  }
  return true;
}

/**
 * Replays the press a window recorded when no blur close was held for it.
 * @returns `true` when the press moved the focus away from the trigger: the arm then moves no focus.
 */
function replayUnheldPress(record: SessionRecord, unarmed: UnarmedBarOpen): boolean {
  const press = unarmed.press;
  const dismiss = dismissState(record).options;
  if (press === null || dismiss === null || dismiss.outsidePress === false) {
    return false;
  }
  replayOutsidePress(record, press);
  const active = activeElement(ownerDocument(unarmed.element));
  return !contains(record.domReferenceElement, active) && !contains(unarmed.element, active);
}

const hoverEntries = new WeakMap<Document, HoverEntry>();
const hoverEntryDocuments = new WeakSet<Document>();

function trackHoverEntries(doc: Document): void {
  if (hoverEntryDocuments.has(doc)) {
    return;
  }
  hoverEntryDocuments.add(doc);
  let pointerType: string | undefined;
  doc.addEventListener('pointerover', (event) => {
    pointerType = event.pointerType;
  }, true);
  doc.addEventListener('mouseover', (event) => {
    const target = getTarget(event);
    if (isElement(target)) {
      hoverEntrySeq += 1;
      hoverEntries.set(doc, { event, target, pointerType, seq: hoverEntrySeq });
    }
  }, true);
  doc.addEventListener('mouseout', (event) => {
    const entry = hoverEntries.get(doc);
    if (entry !== undefined && !contains(entry.target, event.relatedTarget as Element | null)) {
      hoverEntries.delete(doc);
    }
  }, true);
}

/** Reads the document's recorded entry when its target is inside `element`; `consume` removes it. */
function takeHoverEntry(element: Element, consume = true): HoverEntry | null {
  const doc = ownerDocument(element);
  const entry = hoverEntries.get(doc);
  if (entry === undefined || !contains(element, entry.target)) {
    return null;
  }
  if (consume) {
    hoverEntries.delete(doc);
  }
  return entry;
}

/**
 * A view of a dispatched event as the live listener it replays would receive it: its `currentTarget` is the element the
 * listener runs for and its `type` the event that listener handles (`mouseenter`, `mousemove`).
 */
function retargetEvent<T extends Event>(event: T, currentTarget: EventTarget, type: string = event.type): T {
  return new Proxy(event, {
    get(target, property) {
      if (property === 'currentTarget') {
        return currentTarget;
      }
      if (property === 'type') {
        return type;
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function hoverListenerKey(options: HoverOptions | null): string | null {
  return options === null ? null : [options.move !== false, options.guardStaleOpen === true, options.nestedTooltipTriggers === true].join();
}

/**
 * The hover interaction on a trigger. A `mouseenter` (and, with `move`, the first `mousemove`) opens after the open
 * delay, or on rest when only a rest time is set; a `mouseleave` closes after the close delay or hands the decision to
 * the safe polygon; `pointerdown` and `pointerenter` record the pointer type. With `nestedTooltipTriggers`, a nested
 * tooltip trigger under the pointer vetoes the hover and closes a hover-opened popup; with `cancelPendingOpenOnPress`,
 * a press on a closed popup's trigger drops a pending hover open on the session's bus alone. Every timer reports a
 * request when it fires.
 */
function createHoverReferenceController(context: HandleContext): Controller {
  const { record, channel } = context;
  const element = context.element as HTMLElement;
  const instance = getHoverInteraction(record);
  trackHoverEntries(ownerDocument(element));
  const session = hoverSessionState(record);
  // useHoverReferenceInteraction.ts:99: whether the last close was hover-initiated (FLT-PTR-13, FLT-PTR-17).
  let isHoverCloseActive = false;
  // TooltipTrigger.tsx:108-111: the nested-trigger state and the trigger's own copy of the pointer type.
  let isNestedTriggerHovered = false;
  const nestedTriggerOpenTimeout = createTimer();
  let triggerPointerType: string | undefined;
  let handleClose: HandleClose | null = null;
  let handleCloseKey: string | null = null;
  let hoverCleanup: Cleanup | null = null;
  let hoverKey: string | null = null;
  let pressCleanup: Cleanup | null = null;
  let gateCleanup: Cleanup | null = null;

  // Menu's gate (M5 track 6): a submenu trigger's hover is off while its menu's is (MenuSubmenuTrigger.tsx:177).
  const hoverOptions = (): HoverOptions | null => {
    const options = context.options.trigger?.hover ?? null;
    return options !== null && isMenuHoverGated(record, options.requireHoverEnabled) ? null : options;
  };

  // Base UI's `isActiveTrigger`: this trigger is the session's anchor, or no anchor is set yet.
  const isActiveTrigger = () => record.domReferenceElement === null || record.domReferenceElement === element;

  // A delay group's reading while the trigger belongs to one (TooltipTrigger.tsx:92-97).
  const groupReading = (): DelayGroupReading | null => {
    const token = hoverOptions()?.delayGroupToken;
    return token == null ? null : readDelayGroup(token);
  };

  // FLT-API-04: the rest time, resolved at each use; 0 while the group is active (TooltipTrigger.tsx:113-119, 151).
  const resolveRestMs = (): number => {
    const reading = groupReading();
    if (reading !== null && reading.delayOpen === 0) {
      return 0;
    }
    return hoverOptions()?.restMs ?? 0;
  };

  // FLT-API-03: a delay, resolved at each use; the close delay falls back to the group's (TooltipTrigger.tsx:152-157).
  const resolveDelay = (phase: 'open' | 'close', pointerType: string | undefined): number | undefined => {
    const options = hoverOptions();
    const reading = groupReading();
    if (phase === 'open') {
      return getHoverDelay(reading !== null && reading.delayOpen === 0 ? 0 : options?.delayOpen, pointerType);
    }
    return getHoverDelay(options?.delayClose ?? reading?.delayClose, pointerType);
  };

  const isClickLikeOpen = () => isClickLikeOpenEvent(record.dataRef.current.openEvent?.type, instance.interactedInside);

  // FLT-PTR-12's `shouldOpen`: Tooltip's veto while a nested trigger is hovered (TooltipTrigger.tsx:161-163), and a
  // delayed submenu trigger's wait for a pointer move over its parent menu (MenuSubmenuTrigger.tsx:183; M5 track 6).
  const checkShouldOpen = () => {
    const options = hoverOptions();
    return !(options?.nestedTooltipTriggers === true && isNestedTriggerHovered) && !(options?.requireParentMouseEnter === true && !parentAllowsMouseEnter(record));
  };

  // FLT-EDGE-10, FLT-ALG-24: useHoverReferenceInteraction.ts:116-140.
  const isOverInactiveTrigger = (currentDomReference: Element | null, currentTarget: Element, target: EventTarget | null): boolean => {
    const allTriggers = record.triggerElements;

    // Fast path for normal usage where handlers are attached directly to triggers.
    if (allTriggers.hasElement(currentTarget)) {
      return !currentDomReference || !contains(currentDomReference, currentTarget);
    }

    // Fallback for delegated/wrapper usage where currentTarget may be outside the trigger map.
    if (!isElement(target)) {
      return false;
    }

    const targetElement = target;
    return (
      allTriggers.hasMatchingElement((trigger) => contains(trigger, targetElement)) &&
      (!currentDomReference || !contains(currentDomReference, targetElement))
    );
  };

  const cleanupMouseMoveHandler = () => {
    if (!instance.handler) {
      return;
    }
    const doc = ownerDocument(record.domReferenceElement);
    doc.removeEventListener('mousemove', instance.handler);
    instance.handler = undefined;
  };

  const clearPointerEvents = () => clearSafePolygonPointerEventsMutation(instance);

  // NavigationMenu's getHandleCloseContext (NavigationMenuTrigger.tsx:503-509, 812-845; NAV-PTR-09, NAV-PTR-13), as data:
  // the named element (the Viewport) is the floating element, placed on the dominant axis from the trigger's center to
  // its center, and the node is the one the option names (the nested Root's), else this session's.
  const inlineCloseContext = () => {
    const inline = hoverOptions()?.inlineCloseContext;
    const floating = inline == null ? null : ownerDocument(element).getElementById(inline.floatingId);
    if (inline == null || floating === null) {
      return undefined;
    }
    const reference = element.getBoundingClientRect();
    const target = floating.getBoundingClientRect();
    const deltaX = target.left + target.width / 2 - (reference.left + reference.width / 2);
    const deltaY = target.top + target.height / 2 - (reference.top + reference.height / 2);
    const placement = Math.abs(deltaX) >= Math.abs(deltaY) ? (deltaX >= 0 ? 'right' : 'left') : deltaY >= 0 ? 'bottom' : 'top';
    return { placement, elements: { domReference: element, floating }, nodeId: inline.nodeToken ?? record.token };
  };

  // NavigationMenu's own lock (NavigationMenuTrigger.tsx:594-615, 488-501, 651-675; NAV-PTR-10..12, NAV-EDGE-10), as data:
  // entering the trigger while the floating element exists locks pointer events, at once for a closed popup or the active
  // trigger and in a microtask after a switch, so the switch's commit lands first; a pointerdown and a leave while closed
  // release it.
  const lockOnEnter = (event: MouseEvent) => {
    const options = hoverOptions();
    if (options?.blockPointerEventsOnEnter !== true || options.blockPointerEvents !== true || record.floatingElement === null) {
      return;
    }
    const trigger = event.currentTarget as HTMLElement;
    const apply = () => {
      const floating = record.floatingElement;
      if (floating !== null) {
        const scopeElement = scopeFromSelector({ scopeSelector: options.pointerEventsScopeSelector }, trigger) ?? trigger.ownerDocument.body;
        applySafePolygonPointerEventsMutation(instance, { scopeElement, referenceElement: trigger, floatingElement: floating });
      }
    };
    // Base UI's `value != null && value !== itemValue`: the committed active trigger, which a hover hand-off has not moved.
    if (record.open && record.activeTriggerId !== null && record.activeTriggerId !== triggerIdOf(record, trigger)) {
      queueMicrotask(apply);
    } else {
      apply();
    }
  };

  const releaseOnPointerDown = () => {
    if (hoverOptions()?.blockPointerEventsOnEnter === true) {
      clearPointerEvents();
    }
  };

  const releaseOnClosedLeave = () => {
    if (hoverOptions()?.blockPointerEventsOnEnter === true && !record.open) {
      clearPointerEvents();
    }
  };

  // FLT-PTR-19 (useHoverReferenceInteraction.ts:156-159): the strategy, rebuilt when its options change, and its options
  // published to the shared state while this trigger is the active one. A trigger without hover publishes nothing.
  const refreshHandleClose = () => {
    const options = hoverOptions();
    if (options === null) {
      return;
    }
    const scopeSelector = options.pointerEventsScopeSelector ?? null;
    const key = options.safePolygon === true ? `${options.blockPointerEvents === true}|${scopeSelector ?? ''}` : null;
    if (key !== handleCloseKey) {
      handleCloseKey = key;
      handleClose = key === null ? null : safePolygon({ blockPointerEvents: options.blockPointerEvents === true, scopeSelector });
    }
    if (isActiveTrigger()) {
      instance.handleCloseOptions = handleClose?.__options;
    }
  };

  let stopBarWait: (() => void) | null = null;

  // An open the trigger reports: the hovered line recomputed first, the delay group's instant phase carried with it.
  const requestHoverOpen = (event: MouseEvent, trigger: Element | null) => {
    // ADR 04 Amendments 2026-10-28 (design point 13.4 (3) of M4 track 6; TIP-PTR-23): a timer whose trigger left the
    // document reports nothing. On Server the element leaves in C#'s render batch, before this handle's dispose arrives.
    if (!(trigger ?? element)?.isConnected) {
      return;
    }
    recordHoveredLineBeforeOpen(context, event);
    stopBarWait?.();
    stopBarWait = channel.synchronous
      ? null
      : hoverBehindBarChoice(trigger ?? element, () => {
          if (hoverOptions() !== null && !effectiveOpen(record)) {
            requestHoverOpen(event, trigger);
          }
        });
    if (stopBarWait !== null) {
      return;
    }
    const token = hoverOptions()?.delayGroupToken;
    const instant = token != null && delayGroupInstantPhase(record, token);
    requestOpenChange(record, channel, true, 'trigger-hover', event, trigger, instant ? { instant: true } : undefined);
  };


  // FLT-PTR-17 (useHoverReferenceInteraction.ts:163-187): runs when the relay brings the commit.
  const onOpenChange = (details: SessionOpenChangeDetails) => {
    if (!details.open) {
      isHoverCloseActive = details.reason === 'trigger-hover';
      cleanupMouseMoveHandler();
      instance.openChangeTimeout.clear();
      instance.restTimeout.clear();
      instance.blockMouseMove = true;
      instance.restTimeoutPending = false;
    } else {
      isHoverCloseActive = false;
      // Base UI re-renders the trigger the open made active, which publishes its strategy's options; the anchor is
      // applied after the relay, so the trigger is matched by the relayed one.
      if (details.triggerElement === element && hoverOptions() !== null) {
        instance.handleCloseOptions = handleClose?.__options;
      }
    }
  };

  // FLT-PTR-15 (useHoverReferenceInteraction.ts:194-206): the close and `floating.closed` (FLT-EVT-03), after the close
  // delay or at once.
  const closeWithDelay = (event: MouseEvent, runElseBranch = true) => {
    // FLT §10 Q12, the port's reading (ADR 04 Amendments 2026-10-27, untested quirks): a leave while the popup is closed
    // (effectively: an open in flight counts as open, ADR 04 Amendments 2026-12-01) cancels the pending open only; Base UI
    // would also request a close of the closed popup.
    if (!effectiveOpen(record)) {
      instance.openChangeTimeout.clear();
      return;
    }
    const closeDelay = resolveDelay('close', instance.pointerType);
    if (closeDelay) {
      instance.openChangeTimeout.start(closeDelay, () => {
        requestOpenChange(record, channel, false, 'trigger-hover', event);
        record.tree.events.emit('floating.closed', event);
      });
    } else if (runElseBranch) {
      instance.openChangeTimeout.clear();
      requestOpenChange(record, channel, false, 'trigger-hover', event);
      record.tree.events.emit('floating.closed', event);
    }
  };

  // FLT-PTR-12, FLT-ALG-24: useHoverReferenceInteraction.ts:216-300.
  const onMouseEnter = (event: MouseEvent) => {
    instance.openChangeTimeout.clear();
    instance.blockMouseMove = false;

    const options = hoverOptions();
    if (options === null || (options.mouseOnly === true && !isMouseLikePointerType(instance.pointerType))) {
      return;
    }

    // Only rest delay is set; there's no fallback delay.
    // This will be handled by `onMouseMove`.
    const restMsValue = resolveRestMs();
    const openDelay = resolveDelay('open', instance.pointerType);
    const eventTarget = getTarget(event);
    const currentTarget = (event.currentTarget as HTMLElement | null) ?? null;
    // ADR 04 Amendments 2026-12-01: the effective state, which a trigger request in flight sets as Base UI's `setOpen` does.
    const currentDomReference = effectiveReference(record);
    let triggerNode: HTMLElement | null = currentTarget;

    // Wrapper/delegated mode: resolve the actual trigger from the event target.
    if (isElement(eventTarget) && !record.triggerElements.hasElement(eventTarget)) {
      for (const triggerElement of record.triggerElements.elements()) {
        if (contains(triggerElement, eventTarget)) {
          triggerNode = triggerElement as HTMLElement;
          break;
        }
      }
    }

    // Wrapper/delegated mode fallback: if the wrapper contains the active trigger,
    // treat this as re-entering that active trigger.
    if (
      isElement(currentTarget) &&
      isElement(currentDomReference) &&
      !record.triggerElements.hasElement(currentTarget) &&
      contains(currentTarget, currentDomReference)
    ) {
      triggerNode = currentDomReference as HTMLElement;
    }

    const isOverInactive = triggerNode == null ? false : isOverInactiveTrigger(currentDomReference, triggerNode, eventTarget);
    const isOpen = effectiveOpen(record);
    // FLT-PTR-13: the closing transition is C#'s `transitionStatus === 'ending'`.
    const isInClosingTransition = record.ending;
    const isHoverCloseTransition = !isOpen && isInClosingTransition && isHoverCloseActive;
    const isReenteringSameTriggerDuringCloseTransition =
      !isOverInactive &&
      isElement(triggerNode) &&
      isElement(currentDomReference) &&
      contains(currentDomReference, triggerNode) &&
      isHoverCloseTransition;
    const isRestOnlyDelay = restMsValue > 0 && !openDelay;
    const shouldOpenImmediately = (isOverInactive && (isOpen || isHoverCloseTransition)) || isReenteringSameTriggerDuringCloseTransition;

    const shouldOpen = !isOpen || isOverInactive;

    // Open immediately when moving between triggers while open, or during
    // a hover-driven close transition (including same-trigger re-entry).
    if (shouldOpenImmediately) {
      if (checkShouldOpen()) {
        requestHoverOpen(event, triggerNode);
      }
      return;
    }

    if (isRestOnlyDelay) {
      return;
    }

    if (openDelay) {
      instance.openChangeTimeout.start(openDelay, () => {
        if (shouldOpen && checkShouldOpen()) {
          requestHoverOpen(event, triggerNode);
        }
      });
    } else if (shouldOpen) {
      if (checkShouldOpen()) {
        requestHoverOpen(event, triggerNode);
      }
    }
  };

  // FLT-PTR-14: useHoverReferenceInteraction.ts:302-360.
  const onMouseLeave = (event: MouseEvent) => {
    if (isClickLikeOpen()) {
      clearPointerEvents();
      return;
    }

    cleanupMouseMoveHandler();

    const doc = ownerDocument(record.domReferenceElement);
    instance.restTimeout.clear();
    instance.restTimeoutPending = false;

    // useHoverReferenceInteraction.ts:315: the session's published floating context, else the trigger's inline one
    // (NavigationMenu's getHandleCloseContext, M5 track 2). G3 of PR 168 (ADR 04 Amendments 2026-11-04, settled by the
    // orchestrator 2026-11-04): only Base UI's useFloating publishes a context, so a published one with no placement (an
    // unpositioned floating element, NavigationMenu's inline Viewport) yields to the inline one. G6 of PR 168 (settled by
    // the orchestrator 2026-11-05): with no inline one either it is no handle-close context, so the leave takes the plain
    // close; Base UI's context carries a placement from the start.
    const published = record.dataRef.current.floatingContext;
    const handleCloseContextBase = (published?.placement != null ? published : undefined) ?? inlineCloseContext();

    if (isTargetInsideEnabledTrigger(event.relatedTarget, record.triggerElements)) {
      return;
    }

    if (handleClose && handleCloseContextBase) {
      if (!effectiveOpen(record)) {
        instance.openChangeTimeout.clear();
      }

      const currentTrigger = element;

      instance.handler = handleClose({
        ...handleCloseContextBase,
        tree: record.tree,
        x: event.clientX,
        y: event.clientY,
        onClose() {
          // NAV-PTR-12: Base UI keeps a NavigationMenu's hover state per Trigger, so a polygon that outlived a hover switch
          // releases its own trigger's lock, never the one the new trigger applied. Every other popup's triggers share one state there too.
          if (hoverOptions()?.blockPointerEventsOnEnter !== true || instance.pointerEventsReferenceElement === currentTrigger) {
            clearPointerEvents();
          }
          cleanupMouseMoveHandler();
          if (hoverOptions() !== null && !isClickLikeOpen() && currentTrigger === effectiveReference(record)) {
            closeWithDelay(event, true);
          }
        },
      });

      doc.addEventListener('mousemove', instance.handler);
      instance.handler(event);

      return;
    }

    const shouldClose = instance.pointerType === 'touch' ? !contains(record.floatingElement, event.relatedTarget as Element | null) : true;

    if (shouldClose) {
      closeWithDelay(event);
    }
  };

  // FLT-PTR-18: backup cancellation for Chrome's dropped `mouseleave` (useHoverReferenceInteraction.ts:362-374).
  const onMouseOut = (event: MouseEvent) => {
    if (contains(element, event.relatedTarget as Element | null)) {
      return; // moved within the trigger's own subtree
    }
    instance.openChangeTimeout.clear();
    instance.restTimeout.clear();
    instance.restTimeoutPending = false;
  };

  // The hook's once-`mousemove` open (useHoverReferenceInteraction.ts:377-378), taken once per install, so a replayed
  // entry takes it as the live first move would.
  let firstMoveTaken = false;
  const onFirstMouseMove = (event: MouseEvent) => {
    if (!firstMoveTaken) {
      firstMoveTaken = true;
      onMouseEnter(event);
    }
  };

  // FLT-PTR-11: useHoverReferenceInteraction.ts:419-421.
  const setPointerRef = (event: PointerEvent) => {
    instance.pointerType = event.pointerType;
  };

  // FLT-PTR-16: useHoverReferenceInteraction.ts:426-497 (the prop bag's `onMouseMove`, with React's `event.target`).
  const onMouseMove = (event: MouseEvent) => {
    const options = hoverOptions();
    if (options === null) {
      return;
    }
    const trigger = event.currentTarget as HTMLElement;

    // ADR 04 Amendments 2026-12-01 (audit 2026-12-01, popover-tooltip F2 (a)): the effective state, so a move inside the
    // round trip of this trigger's open returns early, as a move after Base UI's open does.
    const currentDomReference = effectiveReference(record);
    const currentOpen = effectiveOpen(record);
    const isOverInactive = isOverInactiveTrigger(currentDomReference, trigger, event.target);

    if (options.mouseOnly === true && !isMouseLikePointerType(instance.pointerType)) {
      return;
    }

    // ADR 04 Amendments 2026-11-04 (2): a trigger with its own lock (NavigationMenu's) takes none here, so the lock applies once.
    if (currentOpen && isOverInactive && instance.handleCloseOptions?.blockPointerEvents && options.blockPointerEventsOnEnter !== true) {
      const floatingElement = record.floatingElement;

      if (floatingElement) {
        // FLT-PTR-16 with NavigationMenu's getScope (M5 track 2): the strategy's scope, else the document.
        const scopeElement = scopeFromSelector(instance.handleCloseOptions, trigger) ?? trigger.ownerDocument.body;

        applySafePolygonPointerEventsMutation(instance, {
          scopeElement,
          referenceElement: trigger,
          floatingElement,
        });
      }
    }

    const restMsValue = resolveRestMs();
    if ((currentOpen && !isOverInactive) || restMsValue === 0) {
      return;
    }

    if (!isOverInactive && instance.restTimeoutPending && (event.movementX ?? 0) ** 2 + (event.movementY ?? 0) ** 2 < 2) {
      return;
    }

    instance.restTimeout.clear();

    const handleMouseMove = () => {
      instance.restTimeoutPending = false;

      // A delayed hover open should not override a click-like open that happened
      // while the hover delay was pending.
      if (isClickLikeOpen()) {
        return;
      }

      const latestOpen = effectiveOpen(record);

      if (!instance.blockMouseMove && (!latestOpen || isOverInactive) && checkShouldOpen()) {
        requestHoverOpen(event, trigger);
      }
    };

    if (instance.pointerType === 'touch') {
      handleMouseMove();
    } else if (isOverInactive && currentOpen) {
      handleMouseMove();
    } else {
      instance.restTimeoutPending = true;
      instance.restTimeout.start(restMsValue, handleMouseMove);
    }
  };

  // TooltipTrigger.tsx:121-131.
  const isEnabledNestedTriggerTarget = (target: Element | null): boolean => {
    if (!target) {
      return false;
    }
    const nearestTrigger = closest(target, `[${TOOLTIP_TRIGGER_IDENTIFIER}]`);
    return nearestTrigger !== null && nearestTrigger !== element && contains(element, nearestTrigger);
  };

  // TooltipTrigger.tsx:133-144.
  const detectNestedTriggerHover = (target: Element | null): boolean => {
    const nestedTriggerHovered = isEnabledNestedTriggerTarget(target);

    isNestedTriggerHovered = nestedTriggerHovered;
    if (nestedTriggerHovered) {
      instance.openChangeTimeout.clear();
      instance.restTimeout.clear();
      instance.restTimeoutPending = false;
      nestedTriggerOpenTimeout.clear();
    }
    return nestedTriggerHovered;
  };

  // TooltipTrigger.tsx:168-214 (React's `onMouseOver`).
  const handleNestedTriggerHover = (event: MouseEvent) => {
    const wasNestedTriggerHovered = isNestedTriggerHovered;
    const eventTarget = getTarget(event);
    const target = isElement(eventTarget) ? eventTarget : null;
    const nestedTriggerHovered = detectNestedTriggerHover(target);
    const targetInsideTrigger = target !== null && contains(element, target);

    // Only close hover-opened parents. Focus/click-like opens remain owned by
    // their original interaction and should not be clobbered by nested hover.
    // ADR 04 Amendments 2026-12-01 (audit 2026-12-01, popover-tooltip F2 (b)): the effective state and reason, which an
    // open in flight sets as Base UI's `setOpen` writes `openChangeReason` (TooltipStore.ts:85-91).
    const lastOpenChangeReason = record.inFlight?.reason ?? session.lastOpenChangeReason;
    if (nestedTriggerHovered && effectiveOpen(record) && lastOpenChangeReason === 'trigger-hover') {
      requestOpenChange(record, channel, false, 'trigger-hover', event);
      return;
    }

    if (
      wasNestedTriggerHovered &&
      !nestedTriggerHovered &&
      targetInsideTrigger &&
      hoverOptions() !== null &&
      !effectiveOpen(record) &&
      // Match the hover hook's non-strict mouse fallback for mouse-only event sequences.
      isMouseLikePointerType(triggerPointerType)
    ) {
      const open = () => {
        if (!isNestedTriggerHovered && hoverOptions() !== null && !effectiveOpen(record)) {
          requestHoverOpen(event, element);
        }
      };

      const openDelay = resolveRestMs();

      // With `move: false`, the hover hook only listens to mouseenter/mouseleave
      // on the parent trigger. Leaving a nested child for the parent area fires
      // no event the hook can react to, so reopen locally.
      if (openDelay === 0) {
        nestedTriggerOpenTimeout.clear();
        open();
      } else {
        nestedTriggerOpenTimeout.start(openDelay, open);
      }
    }
  };

  // TooltipTrigger.tsx:239-248.
  const onNestedTriggerMouseLeave = () => {
    isNestedTriggerHovered = false;
    nestedTriggerOpenTimeout.clear();
    triggerPointerType = undefined;
  };

  const setTriggerPointerType = (event: PointerEvent) => {
    triggerPointerType = event.pointerType;
  };

  // Tooltip's press cancel (TooltipTrigger.tsx:247-258, TooltipStore.ts:93-99): the root store's `dispatchOpenChange`
  // alone, so the session's listeners drop a pending hover open; nothing is reported and nothing commits. The emission
  // is not an applied change, so the last relayed reason is kept. An open in flight is open (ADR 04 Amendments
  // 2026-12-01): the reference press closes it instead (`createReferenceDismissController`).
  const cancelPendingOpen = (event: MouseEvent) => {
    if (effectiveOpen(record)) {
      return;
    }
    record.dataRef.current.openEvent = undefined;
    const lastOpenChangeReason = session.lastOpenChangeReason;
    const details: SessionOpenChangeDetails = {
      open: false,
      reason: 'trigger-press',
      nativeEvent: event,
      nested: record.nested,
      triggerElement: undefined,
    };
    record.events.emit('openchange', details);
    session.lastOpenChangeReason = lastOpenChangeReason;
  };

  const installHover = () => {
    const options = hoverOptions();
    if (hoverCleanup !== null || options === null) {
      return;
    }
    const nested = options.nestedTooltipTriggers === true;
    hoverKey = hoverListenerKey(options);
    firstMoveTaken = false;
    record.events.on('openchange', onOpenChange);
    // The hook's native listeners first, then its prop bag, then Tooltip's handlers (React runs delegated handlers last).
    hoverCleanup = mergeCleanups(
      options.move !== false && listen(element, 'mousemove', onFirstMouseMove, { once: true }),
      // NavigationMenu's own lock decides on the state before this event's switch (Base UI reads the render's `value`), so
      // its listener runs before the hover hook's.
      options.blockPointerEventsOnEnter === true && listen(element, 'mouseenter', lockOnEnter),
      listen(element, 'mouseenter', onMouseEnter),
      listen(element, 'mouseleave', onMouseLeave),
      options.blockPointerEventsOnEnter === true && mergeCleanups(listen(element, 'pointerdown', releaseOnPointerDown), listen(element, 'mouseleave', releaseOnClosedLeave)),
      options.guardStaleOpen === true && listen(element, 'mouseout', onMouseOut),
      listen(element, 'pointerdown', setPointerRef),
      listen(element, 'pointerenter', setPointerRef),
      listen(element, 'mousemove', onMouseMove),
      nested && listen(element, 'mouseover', handleNestedTriggerHover),
      nested && listen(element, 'mouseleave', onNestedTriggerMouseLeave),
      nested && listen(element, 'pointerenter', setTriggerPointerType),
      nested && listen(element, 'pointerdown', setTriggerPointerType),
      () => record.events.off('openchange', onOpenChange),
    );
  };

  const uninstallHover = () => {
    hoverCleanup?.();
    hoverCleanup = null;
    hoverKey = null;
  };

  const installPress = () => {
    if (pressCleanup !== null || context.options.trigger?.cancelPendingOpenOnPress !== true) {
      return;
    }
    pressCleanup = mergeCleanups(listen(element, 'pointerdown', cancelPendingOpen), listen(element, 'click', cancelPendingOpen));
  };

  const uninstallPress = () => {
    pressCleanup?.();
    pressCleanup = null;
  };

  // What an `update` re-runs, and a change of the menu's `hoverEnabled` too (the hook's `enabled`).
  const refreshHover = () => {
    refreshHandleClose();
    if (hoverListenerKey(hoverOptions()) !== hoverKey) {
      uninstallHover();
      installHover();
    }
  };

  const syncGate = () => {
    const gated = context.options.trigger?.hover?.requireHoverEnabled === true;
    if (gated && gateCleanup === null) {
      gateCleanup = onMenuHoverGateChange(record, refreshHover);
    } else if (!gated && gateCleanup !== null) {
      gateCleanup();
      gateCleanup = null;
    }
  };

  // Design point 5 of M5 track 8: at the attach only, an entry the pointer made before the handle existed runs the live
  // listeners in the browser's order (pointerenter, mouseover, mouseenter, mousemove) with the trigger as currentTarget,
  // so every live guard applies: the pointer type, the disabled gate, the delays and the rest time counted from now, the
  // nested triggers, the locks and the delay group. A handle whose hover is off now takes nothing.
  const replayEntry = () => {
    const options = hoverOptions();
    if (hoverCleanup === null || options === null) {
      return;
    }
    const entry = takeHoverEntry(element);
    if (entry === null) {
      return;
    }
    const over = retargetEvent(entry.event, element);
    const enter = retargetEvent(entry.event, element, 'mouseenter');
    const move = retargetEvent(entry.event, element, 'mousemove');
    if (entry.pointerType !== undefined) {
      instance.pointerType = entry.pointerType;
      if (options.nestedTooltipTriggers === true) {
        triggerPointerType = entry.pointerType;
      }
    }
    if (options.nestedTooltipTriggers === true) {
      handleNestedTriggerHover(over);
    }
    if (options.blockPointerEventsOnEnter === true) {
      lockOnEnter(enter);
    }
    onMouseEnter(enter);
    if (options.move !== false) {
      onFirstMouseMove(move);
    }
    onMouseMove(move);
  };

  // Issue 363 (design point 5's replay, at an enable): Base UI commits a menubar's flag and its triggers' hover together, so
  // a pointer that enters a sibling trigger once a bar menu opened finds its hover on. On Server the hover arrives with the
  // trigger's update, a round trip after the open: an entry recorded since a menu of the bar opened runs when it does.
  const replayBarEntry = () => {
    const parent = record.parentToken === null ? undefined : sessions.get(record.parentToken);
    if (parent === undefined || !menuForestRoots.has(parent)) {
      return;
    }
    const entry = takeHoverEntry(element, false);
    if (entry !== null && entry.seq > menuSessionState(parent).childOpenedSeq) {
      replayEntry();
    }
  };

  syncGate();
  refreshHandleClose();
  installHover();
  installPress();
  replayEntry();
  return {
    update() {
      const installed = hoverCleanup !== null;
      syncGate();
      refreshHover();
      if (!installed && hoverCleanup !== null) {
        replayBarEntry();
      }
      if ((context.options.trigger?.cancelPendingOpenOnPress === true) !== (pressCleanup !== null)) {
        uninstallPress();
        installPress();
      }
    },
    dispose() {
      // NavigationMenuTrigger.tsx:488-501 (NAV-EDGE-10): the unmount of the trigger the lock was applied for releases it.
      if (hoverOptions()?.blockPointerEventsOnEnter === true && instance.pointerEventsReferenceElement === element) {
        clearPointerEvents();
      }
      stopBarWait?.();
      gateCleanup?.();
      uninstallHover();
      uninstallPress();
      cleanupMouseMoveHandler();
      nestedTriggerOpenTimeout.clear();
      instance.dispose();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The floating side (FLT-PTR-20..25): useHoverFloatingInteraction.ts
// ---------------------------------------------------------------------------------------------------------------

/**
 * The hover interaction on a floating element. Entering it cancels a pending close; leaving it closes a hover-opened
 * popup after the close delay, hands the leave to an active safe polygon, or waits for a nested popup's close; a
 * `pointerdown` inside records whether a nested popup's trigger was pressed; while the popup is hover-open with blocked
 * pointer events, pointer events stay off everything but the anchor and the floating element. A close resets the
 * shared pointer type.
 */
function createHoverFloatingController(context: HandleContext): Controller {
  const { record, channel } = context;
  const floatingElement = context.element as HTMLElement;
  const instance = getHoverInteraction(record);
  trackHoverEntries(ownerDocument(floatingElement));
  const childClosedTimeout = createTimer();
  let cleanup: Cleanup | null = null;
  let pointerEventsCleanup: Cleanup | null = null;
  let subscribedTreeEvents: SessionEvents | null = null;
  let gateCleanup: Cleanup | null = null;

  // Menu's gate (M5 track 6): a menu popup's hover is off while its menu's is (MenuPopup.tsx:123-126).
  const hoverOptions = (): FloatingHoverOptions | null => {
    const options = context.options.floating?.hover ?? null;
    return options !== null && isMenuHoverGated(record, options.requireHoverEnabled) ? null : options;
  };
  // ADR 04 Amendments 2026-10-29 (design point 11.6 of M4 track 7, a fidelity correction): Base UI's hook reads
  // `useFloatingParentNodeId()` in the Popup, inside the Positioner's floating node, so the parent it reads is the popup's
  // own node when it has one (Popover, PreviewCard, Menu) and the enclosing popup's otherwise (Tooltip).
  const treeParentId = (): string | null => (record.hasNode ? record.token : record.parentToken);

  const isClickLikeOpen = () => isClickLikeOpenEvent(record.dataRef.current.openEvent?.type, instance.interactedInside);

  const isHoverOpen = () => isHoverOpenEvent(record.dataRef.current.openEvent?.type);

  const clearPointerEvents = () => clearSafePolygonPointerEventsMutation(instance);

  // useHoverFloatingInteraction.ts:81-154: the two layout effects, run as React runs them when their dependencies
  // change (the mutation effect's cleanup, then the reset on a change of `open`, then the mutation effect).
  const runLayoutEffects = (open: boolean, domReference: Element | null, openChanged: boolean) => {
    pointerEventsCleanup?.();
    pointerEventsCleanup = null;

    // FLT-PTR-20.
    if (openChanged && !open) {
      instance.pointerType = undefined;
      instance.restTimeoutPending = false;
      instance.interactedInside = false;
      clearPointerEvents();
    }

    // FLT-PTR-21.
    if (hoverOptions() === null) {
      return;
    }

    if (open && instance.handleCloseOptions?.blockPointerEvents && isHoverOpen() && isElement(domReference)) {
      const ref = domReference as HTMLElement | SVGSVGElement;
      const doc = ownerDocument(floatingElement);
      const parentId = treeParentId();

      const parentFloating =
        parentId === null ? null : (record.tree.nodesRef.current.find((node) => node.id === parentId)?.context?.elements?.floating ?? null);

      if (parentFloating && !isPositioningHold(parentFloating)) {
        parentFloating.style.pointerEvents = '';
      }

      // A keep-mounted submenu can appear in the tree before it opens, so a
      // cached scope or parent lookup may resolve to the submenu itself. That
      // would not shield sibling items in the parent menu.
      const cachedScopeElement = instance.pointerEventsScopeElement !== floatingElement ? instance.pointerEventsScopeElement : null;
      const parentScopeElement = parentFloating !== floatingElement ? parentFloating : null;
      // useHoverFloatingInteraction.ts:124-129: the strategy's scope (NavigationMenu's getScope, M5 track 2) comes first.
      const scopeElement =
        scopeFromSelector(instance.handleCloseOptions, ref) ?? cachedScopeElement ?? parentScopeElement ?? closest<HTMLElement>(ref, '[data-rootownerid]') ?? doc.body;

      applySafePolygonPointerEventsMutation(instance, {
        scopeElement,
        referenceElement: ref,
        floatingElement,
      });

      // G1 of PR 168 (ADR 04 Amendments 2026-11-04, settled by the orchestrator 2026-11-04): Base UI keeps a hover state per
      // trigger, so this run's cleanup clears only the lock it applied, never one a hover switch moved to another trigger.
      pointerEventsCleanup = () => {
        if (instance.pointerEventsReferenceElement === ref) {
          clearPointerEvents();
        }
      };
    }
  };

  // The effects re-run once the session applied a change of `open` or of the anchor (the commit the relay brought, or an
  // anchor that attached later), as React re-runs them after the render that changed their dependencies. A change of
  // neither (the press cancel on a closed popup) runs nothing, as it re-renders nothing in Base UI.
  let lastOpen = record.open;
  let lastReference = record.domReferenceElement;
  const onSessionApplied = () => {
    const open = record.open;
    const domReference = record.domReferenceElement;
    const openChanged = open !== lastOpen;
    if (openChanged || domReference !== lastReference) {
      lastOpen = open;
      lastReference = domReference;
      runLayoutEffects(open, domReference, openChanged);
    }
  };

  // ADR 04 Amendments 2026-10-29 (design point 11.6): a child whose close request is in flight counts as closed here, as
  // Base UI's child has closed before it emits `floating.closed`; the dismissal's blocking-child check keeps the committed
  // state, as Base UI's node context is a render snapshot that a close within the same event has not yet changed.
  const hasParentChildren = () => {
    const parentId = treeParentId();
    const isOpenChild = (node: SessionNode) => node.id === undefined || sessions.get(node.id)?.closeInFlight == null;
    return !!(parentId && getNodeChildren(record.tree.nodesRef.current, parentId).some(isOpenChild));
  };

  // FLT-PTR-15 with `closeDelay` (useHoverFloatingInteraction.ts:165-178).
  const closeWithDelay = (event: MouseEvent) => {
    const closeDelay = getHoverDelay(hoverOptions()?.closeDelay, instance.pointerType);
    const close = () => {
      requestOpenChange(record, channel, false, 'trigger-hover', event);
      record.tree.events.emit('floating.closed', event);
    };

    if (closeDelay) {
      instance.openChangeTimeout.start(closeDelay, close);
    } else {
      instance.openChangeTimeout.clear();
      close();
    }
  };

  const unsubscribeNodeClosed = () => {
    subscribedTreeEvents?.off('floating.closed', onNodeClosed);
    subscribedTreeEvents = null;
  };

  // FLT-PTR-25: useHoverFloatingInteraction.ts:235-245.
  function onNodeClosed(event: MouseEvent): void {
    if (!treeParentId() || hasParentChildren()) {
      return;
    }
    // Allow the mouseenter event to fire in case child was closed because mouse moved into parent.
    childClosedTimeout.start(0, () => {
      unsubscribeNodeClosed();
      requestOpenChange(record, channel, false, 'trigger-hover', event);
      record.tree.events.emit('floating.closed', event);
    });
  }

  const subscribeNodeClosed = () => {
    const events = record.tree.events;
    if (subscribedTreeEvents !== events) {
      unsubscribeNodeClosed();
    }
    events.on('floating.closed', onNodeClosed);
    subscribedTreeEvents = events;
  };

  // FLT-PTR-22: useHoverFloatingInteraction.ts:180-188.
  const handleInteractInside = (event: PointerEvent) => {
    const target = getTarget(event) as Element | null;
    if (!isInteractiveElement(target)) {
      instance.interactedInside = false;
      return;
    }

    instance.interactedInside = closest(target, '[aria-haspopup]') != null;
  };

  // FLT-PTR-23: useHoverFloatingInteraction.ts:190-195.
  const onFloatingMouseEnter = () => {
    instance.openChangeTimeout.clear();
    childClosedTimeout.clear();
    unsubscribeNodeClosed();
    clearPointerEvents();
  };

  // FLT-PTR-24: useHoverFloatingInteraction.ts:197-233.
  const onFloatingMouseLeave = (event: MouseEvent) => {
    if (hasParentChildren()) {
      subscribeNodeClosed();
      return;
    }

    if (isTargetInsideEnabledTrigger(event.relatedTarget, record.triggerElements)) {
      // If the mouse is leaving the reference element to another trigger, don't explicitly close the popup
      // as it will be moved.
      return;
    }

    const currentNodeId = record.dataRef.current.floatingContext?.nodeId;
    const relatedTarget = event.relatedTarget;
    const isMovingIntoDescendantFloating =
      currentNodeId &&
      isElement(relatedTarget) &&
      getNodeChildren(record.tree.nodesRef.current, currentNodeId, false).some((node) => contains(node.context?.elements?.floating, relatedTarget));

    if (isMovingIntoDescendantFloating) {
      return;
    }

    // If the safePolygon handler is active, let it handle the close logic.
    if (instance.handler) {
      instance.handler(event);
      return;
    }

    clearPointerEvents();
    if (isHoverOpen() && !isClickLikeOpen()) {
      closeWithDelay(event);
    }
  };

  const install = () => {
    if (cleanup !== null || hoverOptions() === null) {
      return;
    }
    cleanup = mergeCleanups(
      listen(floatingElement, 'mouseenter', onFloatingMouseEnter),
      listen(floatingElement, 'mouseleave', onFloatingMouseLeave),
      listen(floatingElement, 'pointerdown', handleInteractInside, true),
      unsubscribeNodeClosed,
    );
  };

  const uninstall = () => {
    cleanup?.();
    cleanup = null;
  };

  // The hook's `enabled`: an `update` and a change of the menu's `hoverEnabled` re-run the effects when it flips.
  let enabled = hoverOptions() !== null;
  const refreshEnabled = () => {
    const next = hoverOptions() !== null;
    if (next !== enabled) {
      enabled = next;
      runLayoutEffects(record.open, record.domReferenceElement, false);
      if (next) {
        install();
      } else {
        uninstall();
      }
    }
  };

  const syncGate = () => {
    const gated = context.options.floating?.hover?.requireHoverEnabled === true;
    if (gated && gateCleanup === null) {
      gateCleanup = onMenuHoverGateChange(record, refreshEnabled);
    } else if (!gated && gateCleanup !== null) {
      gateCleanup();
      gateCleanup = null;
    }
  };

  const stopListening = onSessionChange(record, onSessionApplied);
  syncGate();
  runLayoutEffects(record.open, record.domReferenceElement, true);
  install();
  // Design point 5 of M5 track 8, the floating side: at the attach, a pointer already inside the popup runs its enter, which
  // cancels a pending close. The record is read, not consumed, so a trigger inside the popup that attaches later takes it.
  if (cleanup !== null && takeHoverEntry(floatingElement, false) !== null) {
    onFloatingMouseEnter();
  }
  return {
    update() {
      syncGate();
      refreshEnabled();
    },
    dispose() {
      gateCleanup?.();
      stopListening();
      uninstall();
      pointerEventsCleanup = null;
      clearPointerEvents();
      childClosedTimeout.clear();
      instance.dispose();
    },
  };
}

// #endregion hover

// ---------------------------------------------------------------------------------------------------------------
// #region menu: Menu's hover gates, the tree's item hover and release activation (MNU-STA-11, MNU-STA-12, MNU-PTR-02..04,
// MNU-PTR-08, MNU-PTR-09, MNU-PTR-11, MNU-DIS-07); M5 track 6
// ---------------------------------------------------------------------------------------------------------------
// ADR 04 Amendments 2026-11-04 (3). Each menu session keeps Base UI's `hoverEnabled` and `allowMouseEnter` store fields
// (MenuStore.ts:24, 42) in its `menu` slot: pointer state that no C# decision reads. A popup's pointer move and click, a
// child menu's open, the menu's close, the active trigger's move and the unmount set them (MenuRoot.tsx:230, 336-339,
// 640-690; MenuPositioner.tsx:134-140). React's synthetic events bubble through portals, so Base UI's popup handlers also
// see a child popup's moves and clicks; the child's open already turned these menus' hover off, so the port listens on
// each popup alone.

// The roles of the items a pointer move over which tells the tree (every part over useMenuItemCommonProps).
const MENU_ITEM_SELECTOR = '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]';

/** The tree's `itemhover`: the session of the menu whose item the pointer moved over, and the item. */
interface MenuItemHoverEvent {
  nodeId: string;
  target: Element;
}

// The tree's release slot (design point 2 (a) of M5 track 6, settled by the orchestrator 2026-11-04): Base UI's
// `allowMouseUpTriggerRef`, shared by every menu of a tree (MenuStore.ts:173-181), and ContextMenu's rules and
// `initialCursorPointRef`, in the `dataRef.current` of the menu tree's outermost menu session (`menuTreeRoot` below).
const MENU_RELEASE_KEY = 'iodine.interactions.menuRelease';

interface MenuReleaseSlot {
  armed: boolean;
  rules: MenuReleaseRules | null;
  initialPoint: { x: number; y: number } | null;
}

// Sessions whose floating handle carries Menu's options: every menu Positioner sends them (`floating.menu`).
const menuSessions = new WeakSet<SessionRecord>();

// Sessions a menubar trigger's menu names as its parent (`trigger.menu.keepArmedWhenClosed`): the bar's elementless
// session, which holds the slot its menus share (MenuStore.ts:173-181, MenubarContext.ts:19-30; MBR-STA-07; Deliverable 4
// of M5 track 8).
const menuForestRoots = new WeakSet<SessionRecord>();

// MenuStore.ts:173-181: Base UI's `allowMouseUpTriggerRef` belongs to the top-level menu, and a submenu, a menubar's menu
// or a context menu's shares its parent's (the interim review of PR 183, F8). The slot is the outermost session of the
// chain of menu sessions, so two top-level menus inside one popup of another family keep their own.
// The ContextMenu and Menubar audit's F3 (2026-12-01; CTX-STR-07): a context menu's own menu holds its own
// `allowMouseUpTriggerRef` (ContextMenuRoot.tsx:27, MenuStore.ts:175-181) wherever its Root sits, inside an open Menu
// popup or a Menubar included, whose session its Root names as its parent; the `context-menu` Root marks its session.
const menuReleaseRoots = new WeakSet<SessionRecord>();

/**
 * Makes the session of a token the root of its menu tree's release slot, which the chain of parents above it does not share.
 * @param token The session token of a context menu's own menu; an unknown token is ignored.
 */
export function markMenuReleaseRoot(token: string): void {
  const record = sessions.get(token);
  if (record !== undefined) {
    menuReleaseRoots.add(record);
  }
}

function menuTreeRoot(record: SessionRecord): SessionRecord {
  let current = record;
  const seen = new Set<SessionRecord>();
  while (current.parentToken !== null && !seen.has(current) && !menuReleaseRoots.has(current)) {
    seen.add(current);
    const parent = sessions.get(current.parentToken);
    if (!parent || !(menuSessions.has(parent) || menuForestRoots.has(parent))) {
      break;
    }
    current = parent;
  }
  return current;
}

function menuReleaseSlot(record: SessionRecord): MenuReleaseSlot {
  const data = menuTreeRoot(record).dataRef.current;
  let slot = data[MENU_RELEASE_KEY] as MenuReleaseSlot | undefined;
  if (slot === undefined) {
    slot = { armed: false, rules: null, initialPoint: null };
    data[MENU_RELEASE_KEY] = slot;
  }
  return slot;
}

// CTX-EDGE-05 and MNU-EDGE-15 (issue 258): useMenuItemCommonProps.ts:107-131 reads the ContextMenu context, which every
// menu inside a ContextMenu.Root sees, while the armed flag stays the menu's own tree's. A plain menu inside a closed
// context menu's Trigger is no part of that menu's tree (its Positioner is unmounted), so its rules are those of the
// nearest session up its chain of parents, of any family, whose slot holds rules: the context menu's.
function menuReleaseRulesSlot(record: SessionRecord): MenuReleaseSlot | null {
  let current: SessionRecord | undefined = menuTreeRoot(record);
  const seen = new Set<SessionRecord>();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const slot = current.dataRef.current[MENU_RELEASE_KEY] as MenuReleaseSlot | undefined;
    if (slot !== undefined && slot.rules !== null) {
      return slot;
    }
    current = current.parentToken === null ? undefined : sessions.get(current.parentToken);
  }
  return null;
}

interface MenuSessionState {
  hoverEnabled: boolean;
  allowMouseEnter: boolean;
  /** A menubar's session: the entry sequence when one of its menus last opened, `Infinity` before any (issue 363). */
  childOpenedSeq: number;
  /** Told when `hoverEnabled` changes, so a hover handle that requires it re-runs as on an `update`. */
  readonly gateListeners: Set<() => void>;
}

function menuSessionState(record: SessionRecord): MenuSessionState {
  return sessionSlot(record, 'menu', () => {
    const state: MenuSessionState = { hoverEnabled: true, allowMouseEnter: false, childOpenedSeq: Infinity, gateListeners: new Set() };
    record.events.on('openchange', (details: SessionOpenChangeDetails) => {
      if (details.open) {
        // MenuPositioner.tsx:134-140: a menu opening turns its parent menu's hover off.
        const parent = record.parentToken === null ? undefined : sessions.get(record.parentToken);
        const parentState = parent?.slots.get('menu') as MenuSessionState | undefined;
        if (parent !== undefined && parentState !== undefined) {
          setMenuHoverEnabled(parent, parentState, false);
        }
      } else {
        setMenuHoverEnabled(record, state, true);
      }
    });
    return state;
  });
}

function setMenuHoverEnabled(record: SessionRecord, state: MenuSessionState, hoverEnabled: boolean): void {
  // MenuRoot.tsx:336-339: a layout effect turns a closed menu's hover back on at once, so turning it off while closed is
  // no change.
  if (state.hoverEnabled === hoverEnabled || (!hoverEnabled && !record.open)) {
    return;
  }
  state.hoverEnabled = hoverEnabled;
  for (const listener of [...state.gateListeners]) {
    listener();
  }
}

/** Whether a hover handle that requires its menu's hover is off. */
function isMenuHoverGated(record: SessionRecord, requireHoverEnabled: boolean | null | undefined): boolean {
  return requireHoverEnabled === true && !menuSessionState(record).hoverEnabled;
}

/** Whether the parent menu had a pointer move since it mounted, which a delayed submenu trigger's hover open needs. */
function parentAllowsMouseEnter(record: SessionRecord): boolean {
  const parent = record.parentToken === null ? undefined : sessions.get(record.parentToken);
  return parent === undefined || menuSessionState(parent).allowMouseEnter;
}

function onMenuHoverGateChange(record: SessionRecord, listener: () => void): Cleanup {
  const state = menuSessionState(record);
  state.gateListeners.add(listener);
  return () => {
    state.gateListeners.delete(listener);
  };
}

/**
 * A menu trigger's half: the active trigger's pointer move counts as a move over the menu (MenuRoot.tsx:646-649); with
 * `trigger.menu.release`, a press on the closed menu arms the tree's release after 200 ms, and a release outside the
 * trigger, its bounds and the tree, after that press or after this trigger's hover open, cancels the open
 * (MenuTrigger.tsx:121-171, 240-256). With `trigger.menu.closeOnGuardReturn`, a submenu trigger's focus closes the open
 * submenu with `focus-out` when it came from the guard before the popup (MenuSubmenuTrigger.tsx:108-125, 246-253).
 */
function createMenuTriggerController(context: HandleContext): Controller {
  const { record, channel } = context;
  const element = context.element as HTMLElement;
  const releaseArmTimeout = createTimer();
  let documentMouseUp: Cleanup | null = null;
  let lastReason: string | null = null;
  let openedByThisTrigger = false;
  let guardPositioner: HTMLElement | null = null;
  let guardFocusOut: Cleanup | null = null;
  let focusReturnedThroughGuard = false;
  const menuOptions = () => context.options.trigger?.menu ?? null;

  // A menubar's trigger: the session its menu names as parent is the bar's, whose slot the bar's menus share.
  const markForestRoot = () => {
    const parent = menuOptions()?.keepArmedWhenClosed === true && record.parentToken !== null ? sessions.get(record.parentToken) : undefined;
    if (parent !== undefined) {
      menuForestRoots.add(parent);
    }
  };

  const onMouseMove = () => {
    const isActive = record.domReferenceElement === null || record.domReferenceElement === element;
    if (menuOptions()?.trackMouseEnter === true && isActive) {
      menuSessionState(record).allowMouseEnter = true;
    }
  };

  const removeDocumentMouseUp = () => {
    documentMouseUp?.();
    documentMouseUp = null;
  };

  // MenuTrigger.tsx:129-157: the release disarms the tree, and one outside the trigger, its bounds and the tree cancels.
  const onDocumentMouseUp = (event: MouseEvent) => {
    removeDocumentMouseUp();
    releaseArmTimeout.clear();
    menuReleaseSlot(record).armed = false;
    const target = getTarget(event);
    const targetElement = isElement(target) ? target : null;
    if (targetElement === element || contains(element, targetElement) || contains(record.floatingElement, targetElement)) {
      return;
    }
    const rootId = menuOptions()?.rootId;
    if (targetElement !== null && rootId != null && closest(targetElement, '[data-rootownerid]')?.getAttribute('data-rootownerid') === rootId) {
      return;
    }
    if (isMouseWithinBounds(event, element)) {
      return;
    }
    closeBehindKeptKeys(record, () => requestOpenChange(record, channel, false, 'cancel-open', event));
  };

  // One listener for both paths, as Base UI adds the same function for both and the document keeps one.
  const addDocumentMouseUp = () => {
    if (documentMouseUp === null) {
      documentMouseUp = listen(ownerDocument(element), 'mouseup', onDocumentMouseUp);
    }
  };

  const onMouseDown = () => {
    if (record.open) {
      return;
    }
    // Issue 363: a bar trigger's press opens its menu through C# (`mouseDownAction`), so the press is the request. The
    // bar's session can register after this handle's attach, so it is marked here, before the note reads it.
    if (menuOptions()?.keepArmedWhenClosed === true) {
      markForestRoot();
      noteBarMenuOpenRequest(record);
      // Issue 367: the window before the menu's initial focus starts at the press, before the open's relay.
      startUnarmedBarOpen(record, null, element);
    }
    if (menuOptions()?.release !== true) {
      return;
    }
    // A press and a release over an item within 200 ms does not activate it.
    releaseArmTimeout.start(200, () => {
      menuReleaseSlot(record).armed = true;
    });
    addDocumentMouseUp();
  };

  const onOpenChange = (details: SessionOpenChangeDetails) => {
    lastReason = details.reason;
    // Issue 363: a bar menu's open that no request of the module made (C# opened it), for the replay a sibling trigger's
    // hover enable makes; a requested one was noted at its request. The bar's session can register after the attach.
    markForestRoot();
    const parent = details.open && record.parentToken !== null ? sessions.get(record.parentToken) : undefined;
    if (parent !== undefined && menuForestRoots.has(parent) && !barMenuOpenRequests.delete(record)) {
      menuSessionState(parent).childOpenedSeq = hoverEntrySeq;
    }
    // Issue 367: a press-opened bar menu's window before its initial focus arms.
    syncUnarmedBarOpen(record, details, element);
  };

  // Issue 363: the backdrop of this trigger's menu is cut at insertion from its first open (the `popup` module's own install
  // waits for its first attach).
  const releaseBackdropObserver = observeBackdropInsertions(ownerDocument(element));

  // The guard is observed on the positioner, as the trigger's focus event can report a shadow host as `relatedTarget`.
  const onGuardFocusOut = (event: FocusEvent) => {
    const guard = guardPositioner?.querySelector(`[${FOCUS_GUARD_ATTRIBUTE}][data-type="inside"]`) ?? null;
    if (guard !== null && getTarget(event) === guard) {
      focusReturnedThroughGuard = event.relatedTarget === element;
    }
  };

  const syncGuardFocusOut = () => {
    const positioner = menuOptions()?.closeOnGuardReturn === true && record.open && isHTMLElement(record.floatingElement)
      ? record.floatingElement
      : null;
    if (positioner === guardPositioner) {
      return;
    }
    guardFocusOut?.();
    guardFocusOut = positioner === null ? null : listen(positioner, 'focusout', onGuardFocusOut, true);
    guardPositioner = positioner;
    focusReturnedThroughGuard = false;
  };

  const onFocus = (event: FocusEvent) => {
    if (record.open && focusReturnedThroughGuard) {
      focusReturnedThroughGuard = false;
      requestOpenChange(record, channel, false, 'focus-out', event);
    }
  };

  // MenuTrigger.tsx:120-124, 159-171: when this trigger's open ends, the tree is disarmed and the listener removed; a
  // hover open by this trigger listens for the release. A trigger with a parent, a menubar's, keeps the arm
  // (`keepArmedWhenClosed`; design point 1 (a) of M5 track 8, settled by the orchestrator 2026-11-11; MBR §16 Q9).
  const onSessionApplied = () => {
    markForestRoot();
    syncGuardFocusOut();
    const opened = record.open && record.domReferenceElement === element;
    if (opened === openedByThisTrigger) {
      return;
    }
    openedByThisTrigger = opened;
    if (menuOptions()?.release !== true) {
      return;
    }
    if (!opened) {
      if (menuOptions()?.keepArmedWhenClosed !== true) {
        menuReleaseSlot(record).armed = false;
      }
      removeDocumentMouseUp();
    } else if (lastReason === 'trigger-hover') {
      addDocumentMouseUp();
    }
  };

  record.events.on('openchange', onOpenChange);
  const stopListening = onSessionChange(record, onSessionApplied);
  const cleanup = mergeCleanups(
    listen(element, 'mousemove', onMouseMove),
    listen(element, 'mousedown', onMouseDown),
    listen(element, 'focus', onFocus),
  );
  markForestRoot();
  syncGuardFocusOut();
  return {
    update() {
      markForestRoot();
    },
    dispose() {
      cleanup();
      stopListening();
      record.events.off('openchange', onOpenChange);
      guardFocusOut?.();
      removeDocumentMouseUp();
      releaseArmTimeout.clear();
      // Issue 367: the window this trigger started ends with it.
      endUnarmedBarOpen(record, element);
      releaseBackdropObserver();
    },
  };
}

/**
 * A menu popup's half: a pointer move over an item tells the tree (`floating.menu.itemHover`); a pointer move over the
 * popup counts as a move over the menu and, in a submenu, turns its hover off; a click in it turns its hover off
 * (MenuRoot.tsx:665-690). A submenu (`floating.menu.siblingCloseDelay`) closes with `sibling-open` when the pointer moves
 * over another item of its parent menu. The slot exists from the attach, so a child's open finds it.
 */
function createMenuFloatingController(context: HandleContext): Controller {
  const { record, channel } = context;
  const floatingElement = context.element as HTMLElement;
  const siblingCloseTimeout = createTimer();
  let treeEvents: SessionEvents | null = null;
  const menuOptions = () => context.options.floating?.menu ?? null;
  if (menuOptions() !== null) {
    menuSessions.add(record);
  }

  // The menu's own popup, whose items are this menu's (a nested popup inside the floating element has its own).
  const ownPopup = (): Element | null => (floatingElement.matches('[data-rootownerid]') ? floatingElement : floatingElement.querySelector('[data-rootownerid]'));

  // useMenuItemCommonProps.ts:89-101: the item's move tells the tree. Issue 296 (MNU-PTR-11): in the capture phase, so
  // the tree hears it before the list's own `mousemove` (a listener of the popup inside this element) moves the hover
  // focus. Base UI runs both in one React dispatch, so a submenu the move closes with `sibling-open` is closed before the
  // focus-out its focus manager queues runs; here the browser runs microtasks between the two listeners.
  const onItemMouseMove = (event: MouseEvent) => {
    const options = menuOptions();
    if (options === null || options.itemHover !== true) {
      return;
    }
    const target = getTarget(event);
    const item = isElement(target) ? target.closest(MENU_ITEM_SELECTOR) : null;
    if (item !== null && contains(floatingElement, item) && item.closest('[data-rootownerid]') === ownPopup()) {
      const hover: MenuItemHoverEvent = { nodeId: record.token, target: item };
      record.tree.events.emit('itemhover', hover);
    }
  };

  // MenuRoot.tsx:665-690: then the popup's move (React's bubbling order).
  const onMouseMove = () => {
    const options = menuOptions();
    if (options === null) {
      return;
    }
    const state = menuSessionState(record);
    state.allowMouseEnter = true;
    if (options.disableHoverOnMove === true) {
      setMenuHoverEnabled(record, state, false);
    }
  };
  const onClick = () => {
    if (menuOptions() !== null) {
      setMenuHoverEnabled(record, menuSessionState(record), false);
    }
  };

  // useMenuItemCommonProps.ts:107-145: a release over an item while the tree is armed clicks it as a mouse gesture; a
  // submenu trigger takes no click. A context menu's rules consume the gesture's point and gate the button.
  const onMouseUp = (event: MouseEvent) => {
    if (menuOptions()?.release !== true) {
      return;
    }
    const target = getTarget(event);
    const item = isElement(target) ? target.closest(MENU_ITEM_SELECTOR) : null;
    if (item === null || !contains(floatingElement, item) || item.closest('[data-rootownerid]') !== ownPopup()) {
      return;
    }
    const slot = menuReleaseSlot(record);
    const rulesSlot = menuReleaseRulesSlot(record);
    const rules = rulesSlot?.rules ?? null;
    if (rulesSlot !== null && rules !== null) {
      const point = rulesSlot.initialPoint;
      rulesSlot.initialPoint = null;
      if (point !== null && Math.abs(event.clientX - point.x) <= rules.slop && Math.abs(event.clientY - point.y) <= rules.slop) {
        return;
      }
      if (rules.skipButton !== null && event.button === rules.skipButton) {
        return;
      }
    }
    if (slot.armed && (rules === null || rules.button === null || event.button === rules.button) && item.getAttribute('aria-haspopup') !== 'menu') {
      dispatchClickWithModifiers(item, event, { detail: 1, pointerType: 'mouse' });
    }
  };

  // MenuPositioner.tsx:187-216: an item hover in the parent menu closes this submenu unless the item is its trigger; a
  // pending close is not restarted by further hovers, and hovering the trigger cancels it.
  const onItemHover = (event: MenuItemHoverEvent) => {
    const delay = menuOptions()?.siblingCloseDelay;
    if (delay == null || !record.open || event.nodeId !== record.parentToken) {
      return;
    }
    const trigger = record.domReferenceElement;
    if (trigger !== null && trigger !== event.target) {
      if (delay <= 0) {
        requestOpenChange(record, channel, false, 'sibling-open', undefined);
      } else if (!siblingCloseTimeout.isStarted()) {
        siblingCloseTimeout.start(delay, () => {
          requestOpenChange(record, channel, false, 'sibling-open', undefined);
        });
      }
    } else {
      siblingCloseTimeout.clear();
    }
  };

  // MenuPositioner.tsx:180-185: a close clears the pending sibling close.
  const onOpenChange = (details: SessionOpenChangeDetails) => {
    if (!details.open) {
      siblingCloseTimeout.clear();
    }
  };

  // The tree's bus is the forest root's, which a new parent token changes.
  const syncTreeEvents = () => {
    const events = record.tree.events;
    if (events !== treeEvents) {
      treeEvents?.off('itemhover', onItemHover);
      events.on('itemhover', onItemHover);
      treeEvents = events;
    }
  };

  const ensureSlot = () => {
    if (menuOptions() !== null) {
      menuSessionState(record);
    }
  };

  ensureSlot();
  syncTreeEvents();
  record.events.on('openchange', onOpenChange);
  const stopListening = onSessionChange(record, syncTreeEvents);
  const cleanup = mergeCleanups(
    listen(floatingElement, 'mousemove', onItemMouseMove, true),
    listen(floatingElement, 'mousemove', onMouseMove),
    listen(floatingElement, 'click', onClick),
    listen(floatingElement, 'mouseup', onMouseUp),
  );
  return {
    update() {
      if (menuOptions() !== null) {
        menuSessions.add(record);
      } else {
        menuSessions.delete(record);
      }
      ensureSlot();
      syncTreeEvents();
    },
    dispose() {
      menuSessions.delete(record);
      cleanup();
      stopListening();
      record.events.off('openchange', onOpenChange);
      treeEvents?.off('itemhover', onItemHover);
      treeEvents = null;
      siblingCloseTimeout.clear();
    },
  };
}

// #endregion menu

// ---------------------------------------------------------------------------------------------------------------
// #region delay-group: FloatingDelayGroup and useDelayGroup (FLT-ALG-23, FLT-EVT-07, FLT-ANI-01)
// ---------------------------------------------------------------------------------------------------------------

// A delay as a provider gives it (Base UI's `Delay` in its object form; FloatingDelayGroup's `delay`).
interface GroupDelay {
  open: number | undefined;
  close: number | undefined;
}

// The member that opened last (Base UI's `currentContextRef.current`): its session, whose Root twin closes it when
// another member opens. Base UI also keeps the member's `setIsInstantPhase`; the port carries the phase on the requests
// instead (`delayGroupInstantPhase` on the open, `instant: true` on the previous member's close), and C# holds it.
interface DelayGroupContext {
  record: SessionRecord;
}

// One group per provider token: the sanctioned page-global state of the module beside the session map (FLT-ALG-23's
// `G`). The refs of FloatingDelayGroup.tsx:64-105 are its fields.
interface DelayGroup {
  token: string;
  /** The provider handles that hold the group; the last dispose deletes it. */
  references: number;
  /** Base UI's `delayRef.current`: what a member reads. */
  delay: GroupDelay;
  /** Base UI's `initialDelayRef.current`: the provider's delay, restored on reset. */
  initialDelay: GroupDelay;
  /** How long the group stays warm after its last member closed. */
  timeoutMs: number;
  timer: Timer;
  /** The session token of the member keeping the group active (Base UI's `currentIdRef.current`, the `floatingId`). */
  currentId: string | null;
  currentContext: DelayGroupContext | null;
}

const delayGroups = new Map<string, DelayGroup>();

// useHoverShared.ts:46-57 (`getDelay`) over the object form.
function resolveGroupDelay(value: GroupDelay, prop: 'open' | 'close'): number | undefined {
  return value[prop];
}

function providerDelayOf(options: InteractionsOptions): GroupDelay {
  return { open: options.provider?.delayOpen ?? undefined, close: options.provider?.delayClose ?? undefined };
}

/**
 * Defers a hook's effects to a microtask, once however often it is asked before then: React runs a hook's effects after
 * the commit of the render an event or a store change caused, and the session emits `openchange` before it applies the
 * committed state, so the effects re-read the session a microtask later, still before the next paint.
 * @param run The effects.
 * @returns The scheduler.
 */
function createDeferredRun(run: () => void): () => void {
  let scheduled = false;
  return () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      run();
    });
  };
}

/**
 * Attaches a TooltipProvider's group (FloatingDelayGroup): the group of the token is created by the first handle and
 * deleted with the last; an `update` that changes the delay replaces the provider's delay, keeping the open delay at 0
 * while a member is current.
 * @param token The provider token.
 * @param initialOptions The options of the `attach`.
 * @param _twinReference The twin, which the group never reports to.
 * @returns The handle.
 */
function attachProvider(token: string, initialOptions: InteractionsOptions, _twinReference: DotNetTwin): TwinHandle {
  let group = delayGroups.get(token);
  if (!group) {
    const initialDelay = providerDelayOf(initialOptions);
    group = {
      token,
      references: 0,
      delay: initialDelay,
      initialDelay,
      timeoutMs: 0,
      timer: createTimer(),
      currentId: null,
      currentContext: null,
    };
    delayGroups.set(token, group);
  }
  group.references += 1;
  const owned = group;
  let delay = providerDelayOf(initialOptions);
  let disposed = false;

  // FLT-EDGE-12: FloatingDelayGroup.tsx:73-85, run at mount and when the provider's `delay` changes.
  const applyDelay = () => {
    owned.initialDelay = delay;

    if (!owned.currentId) {
      owned.delay = delay;
      return;
    }

    owned.delay = {
      open: resolveGroupDelay(owned.delay, 'open'),
      close: resolveGroupDelay(delay, 'close'),
    };
  };

  // FloatingDelayGroup's `timeoutMs = 0` default; the members read it from the group, as from Base UI's context.
  owned.timeoutMs = initialOptions.provider?.timeout ?? 0;
  applyDelay();

  return {
    update(optionsJson) {
      if (disposed) {
        return;
      }
      const options = parseOptions<InteractionsOptions>(optionsJson);
      owned.timeoutMs = options.provider?.timeout ?? 0;
      const next = providerDelayOf(options);
      if (next.open !== delay.open || next.close !== delay.close) {
        delay = next;
        applyDelay();
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      owned.references -= 1;
      if (owned.references <= 0 && delayGroups.get(token) === owned) {
        // useTimeout clears the group's timer when the provider unmounts.
        owned.timer.clear();
        delayGroups.delete(token);
      }
    },
  };
}

/** What a member trigger's hover reads from its group at `mouseenter`. */
interface DelayGroupReading {
  /** The group's open delay now: 0 while a member is current (open, or closed and still warm), else the provider's. */
  delayOpen: number | undefined;
  /** The group's close delay: the provider's. */
  delayClose: number | undefined;
}

/**
 * Reads the group a trigger's hover belongs to: its current delay.
 * @param token The provider token the trigger names.
 * @returns The reading, or `null` without a provider of that token.
 */
export function readDelayGroup(token: string | null | undefined): DelayGroupReading | null {
  const group = token ? delayGroups.get(token) : undefined;
  if (!group) {
    return null;
  }
  return { delayOpen: resolveGroupDelay(group.delay, 'open'), delayClose: resolveGroupDelay(group.delay, 'close') };
}

/**
 * The instant phase an open request of this session carries: whether another member of the group is the current one,
 * so C# renders `data-instant="delay"` in the batch of `data-open`.
 * @param record The session that requests the open.
 * @param token The provider token its trigger names.
 * @returns `true` when the group has a current member and it is another session.
 */
export function delayGroupInstantPhase(record: SessionRecord, token: string | null | undefined): boolean {
  const group = token ? delayGroups.get(token) : undefined;
  // FloatingDelayGroup.tsx:234: `prevId !== null && prevId !== floatingId`, read when the open is requested.
  return group !== undefined && group.currentId !== null && group.currentId !== record.token;
}

/**
 * A trigger's membership in its provider's group (useDelayGroup): the trigger is a member while its hover names a
 * provider token whose group exists, and its `open` is whether the popup is open and anchored to it. When that changes
 * (on the relay, a microtask later), an open member becomes the group's current one and closes the previous member
 * through that popup's Root twin with reason `none`; a member that closes keeps the group warm for the provider's
 * timeout, then resets it.
 */
function createDelayGroupController(context: HandleContext): Controller {
  const { record } = context;
  const element = context.element as HTMLElement;
  // Base UI's `floatingId`: the popup's identity in the group, shared by every trigger of one popup.
  const floatingId = record.token;
  let group: DelayGroup | null = null;
  let open = false;
  // Base UI's `openRef.current`.
  let openRef = false;
  let timeoutMs = 0;
  let closeEffectCleanup: Cleanup | null = null;
  let disposed = false;

  const tokenOf = () => context.options.trigger?.hover?.delayGroupToken ?? null;
  const isOpenedByThisTrigger = () => record.open && record.domReferenceElement === element;

  // FloatingDelayGroup.tsx:165-214: a member that closes while it is the current one.
  const runCloseEffect = (current: DelayGroup, isOpen: boolean): Cleanup | null => {
    function unset() {
      // `currentContextRef.current?.setIsInstantPhase(false)`: that member is closed, and its last request carried the
      // phase C# holds.
      current.currentId = null;
      current.currentContext = null;
      current.delay = current.initialDelay;
      current.timer.clear();
    }

    if (!current.currentId) {
      return null;
    }

    if (!isOpen && current.currentId === floatingId) {
      // `setIsInstantPhase(false)`: the close request carries no instant phase.
      if (current.timeoutMs) {
        const closingId = floatingId;
        current.timer.start(current.timeoutMs, () => {
          // If another tooltip has taken over the group, skip resetting.
          if (record.open || (current.currentId && current.currentId !== closingId)) {
            return;
          }
          unset();
        });
        return () => {
          if (openRef || current.currentId !== closingId) {
            current.timer.clear();
          }
        };
      }

      unset();
    }

    return null;
  };

  // FloatingDelayGroup.tsx:216-251 (FLT-ALG-23, FLT-EVT-07, FLT-ANI-01): a member that opens becomes the current one.
  const runOpenEffect = (current: DelayGroup, isOpen: boolean) => {
    if (!isOpen) {
      return;
    }

    const prevContext = current.currentContext;
    const prevId = current.currentId;

    // A new tooltip is opening, so cancel any pending timeout that would reset
    // the group's delay back to the initial value.
    current.timer.clear();
    current.currentContext = { record };
    current.currentId = floatingId;
    current.delay = {
      open: 0,
      close: resolveGroupDelay(current.initialDelay, 'close'),
    };

    if (prevId !== null && prevId !== floatingId) {
      // `setIsInstantPhase(true)` on both: this member's open request carried it (`delayGroupInstantPhase`) and the
      // previous member's close carries it. `prevContext?.onOpenChange(false, details('none'))` is that popup's
      // `setOpen`: a request through its Root's twin, as it is when the close is sent.
      const previous = prevContext?.record;
      const channel = previous?.channel;
      if (previous && channel) {
        requestOpenChange(previous, channel, false, 'none', undefined, null, { instant: true });
      }
    }
    // Else `setIsInstantPhase(false)` on both: the open request carried no instant phase.
  };

  // FloatingDelayGroup.tsx:253-267 (FLT-EDGE-11), after the close effect's own cleanup, as React unmounts in order.
  const leave = (current: DelayGroup) => {
    closeEffectCleanup?.();
    closeEffectCleanup = null;
    if (current.currentId === floatingId) {
      current.currentContext = null;

      if (!openRef) {
        return;
      }

      current.currentId = null;
      current.delay = current.initialDelay;
      current.timer.clear();
    }
  };

  // The effects run when their inputs change, as React re-runs them on commit: all of them when the member joins a
  // group, the close effect when `open` or the timeout changes, the open effect when `open` changes. The cleanup runs
  // first, with `openRef` still the previous value, then `openRef` is written, then the effects run in order.
  const sync = () => {
    if (disposed) {
      return;
    }
    const token = tokenOf();
    const next = token !== null ? (delayGroups.get(token) ?? null) : null;
    const isOpen = isOpenedByThisTrigger();
    if (next !== group) {
      if (group) {
        leave(group);
      }
      group = next;
      if (!group) {
        return;
      }
      openRef = isOpen;
      open = isOpen;
      timeoutMs = group.timeoutMs;
      closeEffectCleanup = runCloseEffect(group, isOpen);
      runOpenEffect(group, isOpen);
      return;
    }
    if (!group) {
      return;
    }
    const openChanged = isOpen !== open;
    if (!openChanged && group.timeoutMs === timeoutMs) {
      return;
    }
    closeEffectCleanup?.();
    closeEffectCleanup = null;
    openRef = isOpen;
    open = isOpen;
    timeoutMs = group.timeoutMs;
    closeEffectCleanup = runCloseEffect(group, isOpen);
    if (openChanged) {
      runOpenEffect(group, isOpen);
    }
  };

  const stopListening = onSessionChange(record, sync);
  sync();

  return {
    update: sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stopListening();
      if (group) {
        leave(group);
        group = null;
      }
    },
  };
}

// #endregion delay-group

// ---------------------------------------------------------------------------------------------------------------
// #region focus: useFocus (FLT-FOC-01..04, FLT-API-15)
// ---------------------------------------------------------------------------------------------------------------

// FLT-A11Y-06: Mac Safari moves no focus on a pointer press, so modality is read from the last keydown or pointerdown.
const isMacSafari = platform.os.mac && platform.engine.webkit;

// The `data-base-ui-focus-guard` attribute and its `data-type="outside"` (portal guards), read by the blur close.
const FOCUS_GUARD_ATTRIBUTE = 'data-base-ui-focus-guard';

// FLT-FOC-01; FLT-FOC-02/03; FLT-FOC-04
/**
 * useFocus on a trigger (useFocus.ts): a focus opens the popup after `delay`; a window blur while the
 * reference holds focus, and a press or Escape close, block the next focus on that reference; a blur
 * closes it after 0 ms unless focus stayed in the reference, moved into the floating element, onto an outside focus
 * guard or onto another enabled trigger. React's `onFocus`/`onBlur` are `focusin`/`focusout`.
 */
function createFocusController(context: HandleContext): Controller {
  const { record, channel } = context;
  const element = context.element as HTMLElement;
  const timeout = createTimer();
  let blockFocus = false;
  let blockedReference: Element | null = null;
  let keyboardModality = true;
  let cleanup: Cleanup | null = null;

  const focusOptions = (): FocusOptions | null => context.options.trigger?.focus ?? null;

  const resetBlockedFocus = () => {
    blockFocus = false;
    blockedReference = null;
  };

  const onWindowBlur = () => {
    const currentDomReference = record.domReferenceElement;
    if (!record.open && isHTMLElement(currentDomReference) && currentDomReference === activeElement(ownerDocument(currentDomReference))) {
      blockFocus = true;
      blockedReference = currentDomReference;
    }
  };

  // FLT-FOC-03: the listener runs when the relay brings the commit (on Server a round trip after it).
  const onOpenChange = (details: SessionOpenChangeDetails) => {
    if (details.reason === 'trigger-press' || details.reason === 'escape-key') {
      const referenceElement = record.domReferenceElement;
      if (isElement(referenceElement)) {
        blockedReference = referenceElement;
        blockFocus = true;
      }
    }
  };

  const onFocus = (event: FocusEvent) => {
    if (!channel.synchronous && isBarMenu(record) && !hasOpenBarMenu(record)) {
      return;
    }
    const delay = focusOptions()?.delay ?? 0;
    // Tooltip's nested triggers (tooltip/trigger/TooltipTrigger.tsx:234-238): a focus inside an enabled nested tooltip
    // trigger is that trigger's, so the outer trigger's focus handling is skipped (its preventBaseUIHandler()).
    if (context.options.trigger?.hover?.nestedTooltipTriggers) {
      const target = getTarget(event);
      const nested = isElement(target) ? closest(target, `[${TOOLTIP_TRIGGER_IDENTIFIER}]`) : null;
      if (nested !== null && nested !== element && contains(element, nested)) {
        return;
      }
    }
    if (blockFocus) {
      if (blockedReference === element) {
        return;
      }
      resetBlockedFocus();
    }
    const target = getTarget(event);
    if (isElement(target)) {
      if (isMacSafari && !event.relatedTarget) {
        if (!keyboardModality && !isTypeableElement(target)) {
          return;
        }
      } else if (!matchesFocusVisible(target)) {
        return;
      }
    }
    const movedFromOtherEnabledTrigger = isTargetInsideEnabledTrigger(event.relatedTarget, record.triggerElements);
    // A delay group's member opens in the group's instant phase whatever the origin (FloatingDelayGroup.tsx:216-251, on
    // commit): the request carries it, as a hover open's does.
    const open = () => {
      const instant = delayGroupInstantPhase(record, context.options.trigger?.hover?.delayGroupToken);
      requestOpenChange(record, channel, true, 'trigger-focus', event, element, instant ? { instant: true } : undefined);
    };
    if ((record.open && movedFromOtherEnabledTrigger) || !delay) {
      open();
      return;
    }
    timeout.start(delay, () => {
      if (blockFocus) {
        return;
      }
      open();
    });
  };

  const onBlur = (event: FocusEvent) => {
    resetBlockedFocus();
    // Issue 367: the press that moved the focus, when the menu's initial focus has not armed yet.
    const press = takeUnarmedBarPress(record);
    const relatedTarget = event.relatedTarget;
    const movedToFocusGuard =
      isElement(relatedTarget) && relatedTarget.hasAttribute(FOCUS_GUARD_ATTRIBUTE) && relatedTarget.getAttribute('data-type') === 'outside';
    // ADR 04 Amendments 2026-12-31, "a press right behind the focus of a bar's menu": what takes the focus from the menu before the task below
    // is the menu's to judge, by its focus manager or its outside press.
    const movedIntoMenu = isBarMenu(record) && isElement(relatedTarget) && contains(popupOf(record, ownerDocument(element)), relatedTarget);
    timeout.start(0, () => {
      if (movedIntoMenu) {
        return;
      }
      // An open this focus requested may still await its commit (Server); Base UI's `setOpen` has set the reference by now.
      const domReference = effectiveReference(record);
      const activeEl = activeElement(ownerDocument(domReference ?? element));
      if (!relatedTarget && activeEl === domReference) {
        return;
      }
      if (contains(record.dataRef.current.floatingContext?.elements.floating, activeEl) || contains(domReference, activeEl) || movedToFocusGuard) {
        return;
      }
      // The popup the session names by its floating id, before the positioner's floating handle attaches (Base UI's
      // floating ref is set at commit; on a slow host the focus manager can focus inside first, M5 track 8).
      const named = record.floatingId ? ownerDocument(element).getElementById(record.floatingId) : null;
      if (contains(named, activeEl)) {
        return;
      }
      const nextFocusedElement = relatedTarget ?? activeEl;
      if (isTargetInsideEnabledTrigger(nextFocusedElement, record.triggerElements)) {
        return;
      }
      const send = () => requestOpenChange(record, channel, false, 'trigger-focus', event);
      // Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27): held until the menu's initial focus arms.
      if (holdBarTriggerBlur(record, { element, press, send })) {
        return;
      }
      send();
    });
  };

  const install = () => {
    if (cleanup !== null || focusOptions() === null) {
      return;
    }
    const win = ownerWindow(element);
    record.events.on('openchange', onOpenChange);
    cleanup = mergeCleanups(
      listen(win, 'blur', onWindowBlur),
      isMacSafari && listen(win, 'keydown', () => (keyboardModality = true), true),
      isMacSafari && listen(win, 'pointerdown', () => (keyboardModality = false), true),
      listen(element, 'mouseleave', resetBlockedFocus),
      listen(element, 'focusin', onFocus),
      listen(element, 'focusout', onBlur),
      () => record.events.off('openchange', onOpenChange),
    );
  };

  const uninstall = () => {
    cleanup?.();
    cleanup = null;
    timeout.clear();
  };

  install();
  return {
    update() {
      if (focusOptions() === null) {
        // Issue 297 (design point 10e-1 (a), chosen by the user 2026-11-25): React applies the props a re-render brings
        // after the handler that caused it, so a focus inside that handler still meets this listener; on WebAssembly C#
        // turns the option off inside it. The uninstall waits for the end of the task and checks again.
        queueMicrotask(() => {
          if (focusOptions() === null) {
            uninstall();
          }
        });
      } else {
        install();
      }
    },
    dispose: uninstall,
  };
}

// #endregion focus

// ---------------------------------------------------------------------------------------------------------------
// #region client-point: useClientPoint (FLT-PTR-07..10, FLT-ALG-25) and the hovered line (PSH-PTR-08/29)
// ---------------------------------------------------------------------------------------------------------------

function setPositionReference(record: SessionRecord, reference: SessionVirtualElement | null): void {
  if (record.positionReference === reference) {
    return;
  }
  record.positionReference = reference;
  notifyPositionListeners(record);
}

// NAV-PTR-07 (M5 track 2; settled by the orchestrator 2026-11-04 under ADR 04 §1): the recorded open event is this
// module's key (`dataRef.current.openEvent`), so a component module that switches without a click (NavigationMenu's hover
// and key switches) clears it through this export.
/**
 * Forgets the open event recorded on the session of a token.
 * @param token The session token; an unknown token is ignored.
 */
export function clearSessionOpenEvent(token: string): void {
  const record = sessions.get(token);
  if (record !== undefined) {
    record.dataRef.current.openEvent = undefined;
    record.keptOpenEvent = undefined;
  }
}

// The platform flags (ADR 04 Amendments 2026-11-04, design point 4, settled by the orchestrator 2026-11-04; MNU-A11Y-01),
// M5 track 2: C#'s PlatformFlags service reads them once per circuit or runtime, for the attributes C# renders that depend
// on them (the VoiceOver `aria-expanded` omission, ContextMenu's macOS branch). `ios`: NUM-STA-19, issue 277, granted by the
// orchestrator 2026-11-18.
/**
 * Returns the platform flags C# renders with: whether VoiceOver may be running, whether the platform is macOS, and
 * whether it is iOS, where NumberField's input picks its `inputmode` from the minimum.
 * @returns The JSON of `{ voiceOver, mac, ios }`.
 */
export function readPlatformFlags(): string {
  return JSON.stringify({ voiceOver: platform.screenReader.voiceOver, mac: platform.os.mac, ios: platform.os.ios });
}

// The tree's release slot (design point 2 (a) of M5 track 6, settled by the orchestrator 2026-11-04; ADR 04 Amendments 2026-11-03 (4)): Menu's
// trigger arms it 200 ms after a press (MenuTrigger.tsx:240-256); a context menu arms it with its own rules (track 7).
/**
 * Arms or disarms the release activation of the menu tree a session belongs to, with optional rules.
 * @param token The session token of a menu of the tree; an unknown token is ignored.
 * @param armed Whether a release over an item activates it.
 * @param rules The rules a release must meet, whose `initialPoint` the first release consumes; `null` for a plain menu's;
 * absent to keep the rules set before.
 */
export function armMenuRelease(token: string, armed: boolean, rules?: MenuReleaseRules | null): void {
  const record = sessions.get(token);
  if (record === undefined) {
    return;
  }
  const slot = menuReleaseSlot(record);
  slot.armed = armed;
  if (rules !== undefined) {
    slot.rules = rules;
    slot.initialPoint = rules?.initialPoint ?? null;
  }
}

// ContextMenu's anchor (ADR 04 Amendments 2026-11-03 (4); CTX-STA-04; ContextMenuTrigger.tsx:16, 58), M5 track 2: the
// `context-menu` module anchors its session to a 0 x 0 rect at the gesture's point, or the origin rect before any. The
// Positioner's explicit anchor keeps precedence (FLT-API-11): `positioning` follows the session's reference only without one.
/**
 * Sets the position reference of the session of a token to a rectangle, or clears it.
 * @param token The session token.
 * @param rect The rectangle in viewport coordinates, or `null` to clear the reference.
 */
export function setSessionPositionReference(token: string, rect: { x: number; y: number; width: number; height: number } | null): void {
  const record = sessions.get(token);
  if (record === undefined) {
    return;
  }
  if (rect === null) {
    setPositionReference(record, null);
    return;
  }
  const { x, y, width, height } = rect;
  const box = { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
  setPositionReference(record, { getBoundingClientRect: () => box });
}

function notifyPositionListeners(record: SessionRecord): void {
  for (const listener of [...record.positionListeners]) {
    listener();
  }
}

// The cursor point a virtual reference is built around, and what its later measurements read (useClientPoint.ts:12-18).
interface ClientPointData {
  axis: 'x' | 'y' | 'both';
  dataRef: { readonly current: SessionData };
  pointerType: string | undefined;
  x: number | null;
  y: number | null;
}

/**
 * Creates the virtual reference of cursor anchoring: its first measurement is at the cursor; later ones follow the DOM
 * element by the first offset, or keep the cursor when a mouse hover opened the popup. On the untracked axis it takes
 * the element's coordinate and extent.
 * @param domElement The element measured, or none.
 * @param data The cursor point, the axis, the pointer type and the session data.
 * @returns The virtual reference.
 */
function createVirtualElement(domElement: Element | null | undefined, data: ClientPointData): SessionVirtualElement {
  // FLT-ALG-25: useClientPoint.ts:10-75.
  let offsetX: number | null = null;
  let offsetY: number | null = null;
  let isAutoUpdateEvent = false;

  return {
    contextElement: domElement || undefined,
    getBoundingClientRect() {
      const domRect = domElement?.getBoundingClientRect() || {
        width: 0,
        height: 0,
        x: 0,
        y: 0,
      };

      const isXAxis = data.axis === 'x' || data.axis === 'both';
      const isYAxis = data.axis === 'y' || data.axis === 'both';
      const canTrackCursorOnAutoUpdate =
        ['mouseenter', 'mousemove'].includes(data.dataRef.current.openEvent?.type || '') && data.pointerType !== 'touch';

      const width = data.axis === 'y' ? domRect.width : 0;
      const height = data.axis === 'x' ? domRect.height : 0;
      let x = domRect.x;
      let y = domRect.y;

      if (offsetX == null && data.x && isXAxis) {
        offsetX = domRect.x - data.x;
      }

      if (offsetY == null && data.y && isYAxis) {
        offsetY = domRect.y - data.y;
      }

      x -= offsetX || 0;
      y -= offsetY || 0;

      if (!isAutoUpdateEvent || canTrackCursorOnAutoUpdate) {
        x = isXAxis && data.x != null ? data.x : x;
        y = isYAxis && data.y != null ? data.y : y;
      }

      isAutoUpdateEvent = true;

      return {
        width,
        height,
        x,
        y,
        top: y,
        right: x + width,
        bottom: y + height,
        left: x,
      };
    },
  };
}

function isMouseBasedEvent(event: Event | undefined): event is MouseEvent {
  return event != null && (event as MouseEvent).clientX != null;
}

// The inputs of useClientPoint's main effect as of its last run (useClientPoint.ts:202-212), and of the two `initialRef`
// effects.
interface ClientPointDeps {
  enabled: boolean;
  open: boolean;
  floating: HTMLElement | null;
  domReference: Element | null;
  openCheck: HTMLElement | boolean | null;
  reactive: number;
}

/**
 * useClientPoint on a trigger: while closed, a pointer move or entry on the trigger anchors the popup at the cursor (a
 * virtual reference in the session's `positionReference`); while open, a window `mousemove` listener keeps following
 * the cursor until it lands on the floating element, and a move back on the trigger re-attaches it. A popup opened by a
 * non-mouse event is anchored to the DOM reference instead. Turning the option off anchors to the DOM reference and
 * ignores cursor updates while the popup stays open; disposing clears the position reference. A trigger whose option
 * has never been on leaves the position reference alone.
 */
function createClientPointController(context: HandleContext): Controller {
  const { record } = context;
  const element = context.element as HTMLElement;
  const dataRef = record.dataRef;
  // Whether the hook runs at all: from the first time the option is on, as Base UI calls it only where it is used.
  let mounted = false;
  // Base UI's `initialRef.current`.
  let initial = false;
  // Base UI's `cleanupListenerRef.current`.
  let cleanupListener: Cleanup | null = null;
  let pointerType: string | undefined;
  // Base UI's `reactive` state: a change re-runs the main effect.
  let reactive = 0;
  let effectCleanup: Cleanup | null = null;
  let deps: ClientPointDeps | null = null;
  let referenceListeners: Cleanup | null = null;
  let disposed = false;

  const clientPointOptions = (): ClientPointOptions | null => context.options.trigger?.clientPoint ?? null;

  // `store.set('positionReference', reference)`.
  const resetReference = (reference: Element | null) => {
    setPositionReference(record, reference);
  };

  const setReference = (newX: number | null, newY: number | null, referenceElement?: Element | null) => {
    if (initial) {
      return;
    }

    // FLT-PTR-09: prevent setting if the open event was not a mouse-like one
    // (e.g. focus to open, then hover over the reference element).
    // Only apply if the event exists.
    if (dataRef.current.openEvent && !isMouseBasedEvent(dataRef.current.openEvent)) {
      return;
    }

    setPositionReference(
      record,
      createVirtualElement(referenceElement ?? record.domReferenceElement, {
        x: newX,
        y: newY,
        axis: clientPointOptions()?.axis ?? 'both',
        dataRef,
        pointerType,
      }),
    );
  };

  // The main effect and the `initialRef` effects re-run after the event that changed their inputs (Base UI's re-render).
  const schedule = createDeferredRun(() => sync());

  // FLT-PTR-07: useClientPoint.ts:150-160.
  const handleReferenceEnterOrMove = (event: MouseEvent) => {
    if (!record.open) {
      setReference(event.clientX, event.clientY, event.currentTarget as Element);
    } else if (!cleanupListener) {
      // If there's no cleanup, there's no listener, but we want to ensure
      // we add the listener if the cursor landed on the floating element and
      // then back on the reference (i.e. it's interactive).
      setReference(event.clientX, event.clientY, event.currentTarget as Element);
      reactive += 1;
      schedule();
    }
  };

  const setPointerTypeRef = (event: PointerEvent) => {
    pointerType = event.pointerType;
    schedule();
  };

  // FLT-PTR-08, FLT-PTR-10: useClientPoint.ts:168-212.
  const runEffect = (
    enabled: boolean,
    openCheck: HTMLElement | boolean | null,
    floating: HTMLElement | null,
    domReference: Element | null,
  ): Cleanup | null => {
    if (!enabled) {
      resetReference(domReference);
      return null;
    }

    if (!openCheck) {
      return null;
    }

    function cleanup() {
      cleanupListener?.();
      cleanupListener = null;
    }

    const win = ownerWindow(floating);

    function handleMouseMove(event: MouseEvent) {
      const target = getTarget(event) as Element | null;

      if (!contains(floating, target)) {
        setReference(event.clientX, event.clientY);
      } else {
        cleanup();
      }
    }

    if (!dataRef.current.openEvent || isMouseBasedEvent(dataRef.current.openEvent)) {
      cleanupListener = listen(win, 'mousemove', handleMouseMove);
    } else {
      resetReference(domReference);
    }

    return cleanup;
  };

  const sync = () => {
    if (disposed) {
      return;
    }
    const enabled = clientPointOptions() !== null;
    if (!mounted) {
      if (!enabled) {
        return;
      }
      mounted = true;
    }

    // The prop bag, only while enabled (useClientPoint.ts:234-250).
    if (enabled && referenceListeners === null) {
      referenceListeners = mergeCleanups(
        listen(element, 'pointerdown', setPointerTypeRef),
        listen(element, 'pointerenter', setPointerTypeRef),
        listen(element, 'mousemove', handleReferenceEnterOrMove),
        listen(element, 'mouseenter', handleReferenceEnterOrMove),
      );
    } else if (!enabled && referenceListeners !== null) {
      referenceListeners();
      referenceListeners = null;
    }

    const open = record.open;
    const floating = record.floatingElement;
    const domReference = record.domReferenceElement;
    // If the pointer is a mouse-like pointer, we want to continue following the
    // mouse even if the floating element is transitioning out. On touch
    // devices, this is undesirable because the floating element will move to
    // the dismissal touch point.
    const openCheck = isMouseLikePointerType(pointerType) ? floating : open;
    const previous = deps;
    deps = { enabled, open, floating, domReference, openCheck, reactive };

    if (
      previous === null ||
      previous.openCheck !== openCheck ||
      previous.enabled !== enabled ||
      previous.floating !== floating ||
      previous.domReference !== domReference ||
      previous.reactive !== reactive
    ) {
      effectCleanup?.();
      effectCleanup = runEffect(enabled, openCheck, floating, domReference);
    }

    // useClientPoint.ts:222-232.
    if (previous === null || previous.enabled !== enabled || previous.floating !== floating) {
      if (enabled && !floating) {
        initial = false;
      }
    }

    if (previous === null || previous.enabled !== enabled || previous.open !== open) {
      if (!enabled && open) {
        initial = true;
      }
    }
  };

  const stopListening = onSessionChange(record, sync);
  sync();

  return {
    update: sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stopListening();
      referenceListeners?.();
      referenceListeners = null;
      effectCleanup?.();
      effectCleanup = null;
      // Clear virtual cursor references when the hook unmounts (FLT-PTR-10).
      if (mounted) {
        setPositionReference(record, null);
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The hovered line: the recording half of utils/popups/inlineRect.ts and preview-card/store/PreviewCardStore.ts:75-98.
// The record is the session's (Base UI's `inlineRectCoordsRef`, one per PreviewCard store); the inline middleware that
// reads it through `readHoveredLine` is positioning's.
// ---------------------------------------------------------------------------------------------------------------

/** The hovered point of a trigger that renders more than one line box, and the index of the line box under it. */
export interface HoveredLine {
  /** The x position in viewport coordinates. */
  x: number;
  /** The y position in viewport coordinates. */
  y: number;
  /** The line index under the pointer when the coordinates were captured. */
  lineIndex?: number | undefined;
  /** The trigger element whose rects produced these coordinates. */
  element: Element;
}

const HOVERED_LINE_SLOT = 'client-point.hovered-line';

interface HoveredLineRef {
  current: HoveredLine | undefined;
}

/** A line box of a trigger: the union of the client rects whose tops lie within half a line of each other. */
export interface LineRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function hoveredLineRef(record: SessionRecord): HoveredLineRef {
  return sessionSlot<HoveredLineRef>(record, HOVERED_LINE_SLOT, () => ({ current: undefined }));
}

// inlineRect.ts:62-94: the line boxes of a trigger's client rects, those whose tops are within half a line merged.
/**
 * Merges a trigger's client rects into line boxes, top to bottom; positioning's inline middleware reads the same lines.
 * @param rects The client rects.
 * @returns The line boxes, new objects.
 */
export function getLineRects(rects: ArrayLike<LineRect>): LineRect[] {
  const lines: LineRect[] = [];
  let previousRect: LineRect | undefined;

  for (const rect of Array.from(rects).sort((a, b) => a.top - b.top)) {
    if (!previousRect || rect.top - previousRect.top > previousRect.height / 2) {
      lines.push({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      });
    } else {
      const line = lines[lines.length - 1]!;
      line.left = Math.min(line.left, rect.left);
      line.right = Math.max(line.right, rect.right);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.width = line.right - line.left;
      line.height = line.bottom - line.top;
    }

    previousRect = rect;
  }

  return lines;
}

// inlineRect.ts:96-104: the line box under a point, with a 2px tolerance.
/**
 * Finds the line box under a client point, with a 2 px tolerance.
 * @param lines The line boxes.
 * @param x The x position in viewport coordinates.
 * @param y The y position in viewport coordinates.
 * @returns The index of the line box, or -1 when the point is on none.
 */
export function findLineIndex(lines: LineRect[], x: number, y: number): number {
  return lines.findIndex(
    (lineRect) => x > lineRect.left - 2 && x < lineRect.right + 2 && y > lineRect.top - 2 && y < lineRect.bottom + 2,
  );
}

// inlineRect.ts:110-129.
function getInlineRectCoords(element: Element, clientX: number, clientY: number): HoveredLine | undefined {
  const lines = getLineRects(element.getClientRects());

  if (lines.length < 2) {
    return undefined;
  }

  const lineIndex = findLineIndex(lines, clientX, clientY);

  return {
    x: clientX,
    y: clientY,
    lineIndex: lineIndex === -1 ? undefined : lineIndex,
    element,
  };
}

/**
 * Reads the session's hovered line, for the inline middleware.
 * @param session The session.
 * @returns The record, or `undefined` when none was taken or the trigger did not wrap.
 */
export function readHoveredLine(session: InteractionSession): HoveredLine | undefined {
  return ((session as SessionRecord).slots.get(HOVERED_LINE_SLOT) as HoveredLineRef | undefined)?.current;
}

/**
 * Records the hovered line of a trigger at a client point, replacing the session's record.
 * @param session The session.
 * @param element The trigger.
 * @param clientX The point's x in viewport coordinates.
 * @param clientY The point's y in viewport coordinates.
 * @returns The new record: `undefined` when the trigger renders fewer than two line boxes.
 */
export function updateHoveredLine(
  session: InteractionSession,
  element: Element,
  clientX: number,
  clientY: number,
): HoveredLine | undefined {
  // inlineRect.ts:226-235 (`updateInlineRectCoords`).
  const nextCoords = getInlineRectCoords(element, clientX, clientY);
  hoveredLineRef(session as SessionRecord).current = nextCoords;
  return nextCoords;
}

/**
 * Recomputes the hovered line just before the hover region reports a hover open, unless the record already belongs to
 * this trigger: the trigger's own listeners ignore moves while the popup is open by it. A no-op unless the trigger
 * records the hovered line.
 */
function recordHoveredLineBeforeOpen(context: HandleContext, event: MouseEvent): void {
  // PSH-PTR-29: PreviewCardStore.ts:78-96; the hover region calls this for a `trigger-hover` open of this trigger.
  const trigger = context.element;
  if (context.options.trigger?.hoveredLine !== true || trigger === null) {
    return;
  }
  if ('clientX' in event && 'clientY' in event && hoveredLineRef(context.record).current?.element !== trigger) {
    updateHoveredLine(context.record, trigger, event.clientX, event.clientY);
  }
}

/**
 * The hovered line on a trigger (`getInlineRectTriggerProps`): `mouseenter` and `mousemove` record it while the popup is
 * not open by this trigger, and a focus clears it.
 */
function createHoveredLineController(context: HandleContext): Controller {
  const { record } = context;
  const element = context.element as HTMLElement;
  let cleanup: Cleanup | null = null;

  const isOpenedByThisTrigger = () => record.open && record.domReferenceElement === element;

  // PSH-PTR-08: inlineRect.ts:203-224.
  function updateCoordsIfClosed(event: MouseEvent) {
    if (!isOpenedByThisTrigger()) {
      updateHoveredLine(record, event.currentTarget as Element, event.clientX, event.clientY);
    }
  }

  function onFocus() {
    hoveredLineRef(record).current = undefined;
  }

  const install = () => {
    if (cleanup !== null || context.options.trigger?.hoveredLine !== true) {
      return;
    }
    cleanup = mergeCleanups(
      listen(element, 'focusin', onFocus),
      listen(element, 'mouseenter', updateCoordsIfClosed),
      listen(element, 'mousemove', updateCoordsIfClosed),
    );
  };

  const uninstall = () => {
    cleanup?.();
    cleanup = null;
  };

  // Called by the hover region before it reports a hover open.
  void recordHoveredLineBeforeOpen;

  install();
  return {
    update() {
      if (context.options.trigger?.hoveredLine === true) {
        install();
      } else {
        uninstall();
      }
    },
    dispose: uninstall,
  };
}

// #endregion client-point

// ---------------------------------------------------------------------------------------------------------------
// Handles
// ---------------------------------------------------------------------------------------------------------------

type ControllerFactory = (context: HandleContext) => Controller;

// Builds a handle over its controllers: `update` stores the options, then tells each controller; `dispose` is idempotent
// and a repeated `attach` of the same element is the caller's (ADR 06 Amendments 2026-10-18 rule 2).
function composeHandle(
  record: SessionRecord,
  element: HTMLElement | null,
  initialOptions: InteractionsOptions,
  twinReference: DotNetTwin,
  factories: ControllerFactory[],
  onUpdate: (options: InteractionsOptions, previous: InteractionsOptions) => void,
  onDispose: () => void,
  numbered = false,
): TwinHandle {
  const channel = createHandleChannel(twinReference, numbered);
  const context = { record, element, channel, twinReference, options: initialOptions };
  const controllers = factories.map((factory) => factory(context));
  let disposed = false;
  return {
    update(optionsJson) {
      if (disposed) {
        return;
      }
      const previous = context.options;
      context.options = parseOptions<InteractionsOptions>(optionsJson);
      onUpdate(context.options, previous);
      for (const controller of controllers) {
        controller.update?.(previous);
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const controller of controllers) {
        controller.dispose();
      }
      onDispose();
      releaseSession(record);
    },
  };
}

function attachSession(token: string, initialOptions: InteractionsOptions, twinReference: DotNetTwin): TwinHandle {
  const record = acquireRecord(token);
  applySessionOptions(record, initialOptions);
  let channel: HandleChannel | null = null;
  const handle = composeHandle(
    record,
    null,
    initialOptions,
    twinReference,
    [
      (context) => {
        channel = context.channel;
        record.channel = context.channel;
        return { dispose() {} };
      },
      createSessionDismissController,
    ],
    (options) => applySessionOptions(record, options),
    () => {
      if (record.channel === channel) {
        record.channel = null;
      }
    },
  );
  return handle;
}

// ADR 04 Amendments 2026-12-25, "a page's first popup finds its scripts loaded": the modules every popup needs, fetched once the page has a
// popup's trigger. The URLs are the ones C# imports them by, so an import map gives both the same module.
const POPUP_MODULES = ['popup', 'portal', 'positioning', 'focus-manager', 'transitions'];
let popupModulesAsked = false;

function fetchPopupModules(): void {
  if (popupModulesAsked) {
    return;
  }
  popupModulesAsked = true;
  for (const name of POPUP_MODULES) {
    import(/* @vite-ignore */ new URL(`./_content/Iodine.Headless.Blazor/js/${name}.js`, document.baseURI).href).catch(() => {
      // C# imports the module again with the first popup, and reports one that is missing.
    });
  }
}

function attachTrigger(element: HTMLElement, token: string, initialOptions: InteractionsOptions, twinReference: DotNetTwin): TwinHandle {
  const record = acquireRecord(token);
  fetchPopupModules();
  let triggerId = initialOptions.trigger?.triggerId ?? element.id;
  record.triggers.set(triggerId, element);
  const handle = composeHandle(
    record,
    element,
    initialOptions,
    twinReference,
    [
      createReferenceDismissController,
      createClickController,
      createHoverReferenceController,
      createDelayGroupController,
      createFocusController,
      createClientPointController,
      createHoveredLineController,
      createMenuTriggerController,
      createAnchorFocusOutController,
      createListKeysController,
    ],
    (options) => {
      const nextId = options.trigger?.triggerId ?? element.id;
      if (nextId !== triggerId) {
        if (record.triggers.get(triggerId) === element) {
          record.triggers.delete(triggerId);
        }
        triggerId = nextId;
        record.triggers.set(triggerId, element);
        notifySessionChange(record);
      }
    },
    () => {
      if (record.triggers.get(triggerId) === element) {
        record.triggers.delete(triggerId);
        notifySessionChange(record);
      }
    },
    true,
  );
  notifySessionChange(record);
  return handle;
}

// ADR 04 Amendments 2026-12-25, "a press in a popup before its focus manager came": on Server the page shows a popup up to a round trip
// before its session has its element. The last press inside a portal's node, with the element that had the focus before the presses there. Both
// weakly: the popup can go with its page, and no press may come after it.
let portalPress: { readonly portal: WeakRef<Element>; readonly active: WeakRef<Element> } | null = null;
let notesPortalPresses = false;

/**
 * The element that had the focus before the last presses in a popup, for one whose session has not come to its element or is gone.
 * @param popup The popup's element.
 * @returns The element, or `null` where the last press was not in that popup.
 */
export function focusBeforePressIn(popup: Element | null): Element | null {
  const portal = portalPress?.portal.deref();
  const active = portalPress?.active.deref();
  return portal !== undefined && active !== undefined && popup?.closest(`[${PORTAL_ATTRIBUTE}]`) === portal && !contains(popup, active) ? active : null;
}

/**
 * Finds a popup that has left the page, where the last press was in it.
 * @param captureId The capture id of its element.
 * @returns The element, or `null`.
 */
export function findPressedPopup(captureId: string): Element | null {
  return portalPress?.portal.deref()?.querySelector(`[_bl_${captureId}]`) ?? null;
}

function notePortalPresses(): void {
  if (notesPortalPresses) {
    return;
  }
  notesPortalPresses = true;
  listen(
    document,
    'pointerdown',
    (event: PointerEvent) => {
      const target = getTarget(event);
      const portal = isElement(target) ? target.closest(`[${PORTAL_ATTRIBUTE}]`) : null;
      const active = activeElement(document);
      if (portal === null || active === null) {
        portalPress = null;
      } else if (portalPress?.portal.deref() !== portal || !contains(portal, active)) {
        portalPress = { portal: new WeakRef(portal), active: new WeakRef(active) };
      }
    },
    { capture: true, passive: true },
  );
}

function attachFloating(element: HTMLElement, token: string, initialOptions: InteractionsOptions, twinReference: DotNetTwin): TwinHandle {
  const record = acquireRecord(token);
  record.floatingElement = element;
  record.shown = true;
  endPopupLook(record);
  record.focusBeforePress = focusBeforePressIn(element) ?? record.focusBeforePress;
  record.hasNode = initialOptions.floating?.node !== false;
  // FLT-STR-05, FLT-STR-08: the latest floating context, never cleared once published (FLT §10 Q13, replicated).
  record.dataRef.current.floatingContext = record.context;
  const stopNotingFocus = listen(element, 'focusout', (event: FocusEvent) => {
    const target = getTarget(event);
    if (record.open && record.initialFocusToCome === null && event.relatedTarget === null && isElement(target)) {
      record.focusLost = target;
    }
  });
  const stopNotingPress = listen(
    element,
    'pointerdown',
    () => {
      const active = activeElement(ownerDocument(element));
      if (record.open && record.initialFocusToCome === null && active !== null && !contains(element, active)) {
        record.focusBeforePress ??= active;
      }
    },
    true,
  );
  const handle = composeHandle(
    record,
    element,
    initialOptions,
    twinReference,
    [createFloatingDismissController, createClosePartController, createHoverFloatingController, createMenuFloatingController],
    (options) => {
      record.hasNode = options.floating?.node !== false;
    },
    () => {
      stopNotingFocus();
      stopNotingPress();
      if (record.floatingElement === element) {
        record.floatingElement = null;
        record.hasNode = false;
        notifySessionChange(record);
      }
    },
  );
  notifySessionChange(record);
  return handle;
}

/**
 * Attaches the module. The token form (`elementOrId` `null`) attaches an elementless handle, a popup Root's session or a
 * TooltipProvider's group, by the token in the options; the element and id forms attach a trigger or a floating element.
 * @param elementOrId The element, its id, or `null` for the token form.
 * @param optionsJson The JSON of an `InteractionsOptions` with exactly one role set.
 * @param twinReference The twin's `DotNetObjectReference`.
 * @param _references The element-typed option values passed after the options; the module's options carry none.
 * @param captures The capture ids C# sends beside the element and the references, which find them inside a shadow root.
 * @returns The handle.
 */
function attachHandle(
  elementOrId: AttachTarget,
  optionsJson: string,
  twinReference: DotNetTwin,
  _references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  return disposeWithCircuit(twinReference, attachRole(attachTarget(elementOrId, captures), parseOptions<InteractionsOptions>(optionsJson), twinReference));
}

function attachRole(element: HTMLElement | null, options: InteractionsOptions, twinReference: DotNetTwin): TwinHandle {
  if (options.provider) {
    return attachProvider(options.provider.token ?? '', options, twinReference);
  }
  const token = options.sessionToken ?? '';
  if (element === null) {
    return attachSession(token, options, twinReference);
  }
  if (options.floating) {
    return attachFloating(element, token, options, twinReference);
  }
  return attachTrigger(element, token, options, twinReference);
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);

// ---------------------------------------------------------------------------------------------------------------
// Keys run again (moved here from `combobox` on 2026-12-20 for the keys behind an Escape, issue 540)
// ---------------------------------------------------------------------------------------------------------------
// A key a module held and runs later goes out as a new keydown and keyup, which a browser gives no default action: the text
// edit, the caret's Home and End, and an input's implicit submission are made here, as typing would make them.

// The input types whose fields block the implicit submission of a form without a submit button (HTML's "implicit
// submission").
const IMPLICIT_SUBMISSION_BLOCKERS: ReadonlySet<string> = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
  'number',
]);

function isSubmitButton(element: Element): element is HTMLButtonElement | HTMLInputElement {
  if (element instanceof HTMLButtonElement) {
    return element.type === 'submit';
  }
  return element instanceof HTMLInputElement && (element.type === 'submit' || element.type === 'image');
}

/**
 * Submits an input's form as the browser's implicit submission of an Enter in it would (HTML's "implicit submission"):
 * a click on the form's default button unless it is disabled; without one, the form itself unless another field blocks it.
 * @param input The input the Enter was pressed in.
 */
export function submitImplicitly(input: HTMLInputElement): void {
  const form = input.form;
  if (!form) {
    return;
  }
  const fields = Array.from(form.elements);
  // The default button is the first submit button the form owns in tree order; `form.elements` leaves out image inputs.
  let button: HTMLButtonElement | HTMLInputElement | undefined;
  for (const candidate of input.ownerDocument.querySelectorAll('button, input')) {
    if (isSubmitButton(candidate) && candidate.form === form) {
      button = candidate;
      break;
    }
  }
  if (button) {
    // A disabled default button, its own or its fieldset's, blocks the submission.
    if (!button.matches(':disabled')) {
      button.click();
    }
    return;
  }
  const blockers = fields.filter((field) => field instanceof HTMLInputElement && IMPLICIT_SUBMISSION_BLOCKERS.has(field.type)).length;
  if (blockers <= 1) {
    form.requestSubmit();
  }
}

// Keys pressed alone to modify the next one, and an input method's: they pass the keeping and neither join nor drop it.
export const PASSING_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Process']);

// The named keys the input inside the popup or its list acts on: the text edits, the selection and the close, the list's
// navigation and the caret's Home and End (CMB-KEY-06).
const KEPT_NAMED_KEYS: ReadonlySet<string> = new Set(['Backspace', 'Delete', 'Enter', 'Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End']);

/** What the replay of a kept key needs of its keydown. */
export interface KeptKey {
  readonly key: string;
  readonly code: string;
  readonly location: number;
  readonly repeat: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  /** A text no key typed (a paste, a drop, what an input method writes at once), which waits among the keys and is none. */
  readonly pasted?: string;
}

/**
 * What the trigger does with a keydown while it keeps keys: `keep` a character typing inserts (with Shift or AltGraph, not
 * a shortcut) or a named key the input or its list acts on; `leave` on Tab, which moves the focus on and drops the kept keys;
 * `pass` anything else (a modifier alone, an input method's key, a shortcut), which neither joins nor drops them.
 * @param event The keydown on the trigger.
 * @returns The keeping's verdict.
 */
export function keptKindOf(event: KeyboardEvent): 'keep' | 'leave' | 'pass' {
  // CMB-KEY-14: an input method's keydown is its own (event.isComposing, `which === 229`).
  if (event.isComposing || event.which === 229 || PASSING_KEYS.has(event.key)) {
    return 'pass';
  }
  if (event.key === 'Tab') {
    return 'leave';
  }
  if (Array.from(event.key).length === 1) {
    const altGraph = event.getModifierState('AltGraph');
    return event.metaKey || ((event.ctrlKey || event.altKey) && !altGraph) ? 'pass' : 'keep';
  }
  return !event.ctrlKey && !event.metaKey && !event.altKey && KEPT_NAMED_KEYS.has(event.key) ? 'keep' : 'pass';
}

/**
 * A text no key typed, in its place among the kept keys.
 * @param text The text.
 * @returns What waits.
 */
export function keptTextOf(text: string): HeldKeptKey {
  return { key: { key: '', code: '', location: 0, repeat: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, pasted: text }, up: true };
}

export function keptKeyOf(event: KeyboardEvent): KeptKey {
  return {
    key: event.key,
    code: event.code,
    location: event.location,
    repeat: event.repeat,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
  };
}

// The text edit typing a key makes, which a dispatched keydown does not run. `execCommand` makes it through the browser's
// editing, as typing does (its `input` with the `inputType`, the undo history); without it (jsdom), or once the focus has left
// the field, the text is written at the selection and an `input` event of the same `inputType` follows, which the input's
// handle classifies as typed. The `beforeinput` of typing, by which a field can hold the text or know where the edit begins,
// comes from the command in WebKit alone (measured in three engines on 2026-12-30), so it is made here for the others.
function editText(field: HTMLElement, inputType: 'insertText' | 'deleteContentBackward' | 'deleteContentForward', data: string | null): void {
  const doc = field.ownerDocument;
  const command = inputType === 'insertText' ? 'insertText' : inputType === 'deleteContentBackward' ? 'delete' : 'forwardDelete';
  const isTextControl = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  if (isTextControl && (field.readOnly || field.disabled)) {
    return;
  }
  const hasCommand = (): boolean => activeElement(doc) === field && typeof doc.execCommand === 'function' && doc.queryCommandSupported(command);
  const tellsItself = platform.engine.webkit && hasCommand();
  if (!tellsItself && !field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType, data }))) {
    return;
  }
  if (hasCommand()) {
    doc.execCommand(command, false, data ?? undefined);
    return;
  }
  // An `email` or a `number` tells no selection, and throws where one is written.
  if (!isTextControl || field.selectionStart === null) {
    return;
  }
  const length = field.value.length;
  let from = field.selectionStart;
  let to = field.selectionEnd ?? from;
  if (from === to && inputType === 'deleteContentBackward') {
    from = Math.max(0, from - 1);
  } else if (from === to && inputType === 'deleteContentForward') {
    to = Math.min(length, to + 1);
  }
  if (from === to && data === null) {
    return;
  }
  field.setRangeText(data ?? '', from, to, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data }));
}

/**
 * Inserts a text at the caret, over the selection, as typing it would.
 * @param field The text field.
 * @param text The text.
 */
export function insertText(field: HTMLElement, text: string): void {
  editText(field, 'insertText', text);
}

// The inputs a letter or an edit changes nothing in. Chromium's edit command writes into the field that had the caret before them, and
// gives it the focus back.
const TEXTLESS_INPUTS: ReadonlySet<string> = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

function takesText(target: HTMLElement): boolean {
  return isTypeableElement(target) && !(target instanceof HTMLInputElement && TEXTLESS_INPUTS.has(target.type));
}

// The default action of a kept key that its keydown left alone: a character, Backspace and Delete edit a text field, Home
// and End move its caret; Enter in an input submits its form as the browser's implicit submission would (CMB-FRM-07), and in a
// textarea adds a new line.
export function runKeyDefault(target: HTMLElement, key: KeptKey): void {
  if (!isTypeableElement(target)) {
    return;
  }
  if (key.key === 'Enter') {
    if (target instanceof HTMLInputElement) {
      submitImplicitly(target);
    } else if (target instanceof HTMLTextAreaElement) {
      insertText(target, '\n');
    }
  } else if (target instanceof HTMLInputElement && target.type === 'radio' && ARROWS.has(key.key)) {
    chooseRadio(target, key.key === 'ArrowDown' || key.key === forwardArrow(target));
  } else if (target instanceof HTMLInputElement && (target.type === 'range' ? RANGE_KEYS : target.type === 'number' ? NUMBER_KEYS : null)?.has(key.key) === true) {
    stepValue(target, key.key);
  } else if (!takesText(target)) {
    return;
  } else if (key.key === 'Backspace') {
    editText(target, 'deleteContentBackward', null);
  } else if (key.key === 'Delete') {
    editText(target, 'deleteContentForward', null);
  } else if (key.key === 'Home' || key.key === 'End') {
    // The caret's move, which a dispatched keydown does not make (an input the `combobox` handle owns moves it itself and
    // prevents the key, CMB-KEY-06).
    if (hidesSelection(target)) {
      moveHiddenCaret(target, key.key === 'Home' ? 'backward' : 'forward', 'lineboundary', key.shiftKey);
    } else if ((target instanceof HTMLInputElement && target.selectionStart !== null) || target instanceof HTMLTextAreaElement) {
      const caret = key.key === 'Home' ? 0 : target.value.length;
      if (key.shiftKey) {
        // With Shift the selection grows from its anchor, the end the caret did not move last, to the start or the end.
        const anchor = (target.selectionDirection === 'backward' ? target.selectionEnd : target.selectionStart) ?? caret;
        target.setSelectionRange(Math.min(anchor, caret), Math.max(anchor, caret), caret < anchor ? 'backward' : 'forward');
      } else {
        target.setSelectionRange(caret, caret);
      }
    }
  } else if ((key.key === 'ArrowLeft' || key.key === 'ArrowRight') && !hasModifier(key)) {
    moveCaret(target, key.key === 'ArrowLeft');
  } else if (Array.from(key.key).length === 1) {
    editText(target, 'insertText', key.key);
  }
}

// ADR 04 Amendments 2026-12-29, "the keys the browser acts on itself": what Chromium does with them, measured that day. A date's arrows step the
// part of it that has the caret, which no script can tell.
const ARROWS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']);
const NUMBER_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp']);
const RANGE_KEYS: ReadonlySet<string> = new Set([...ARROWS, 'PageUp', 'PageDown', 'Home', 'End']);

// Safari leaves the arrows of a radio group and a slider as they are in a right-to-left page.
function forwardArrow(input: HTMLInputElement): string {
  return !platform.engine.webkit && ownerWindow(input).getComputedStyle(input).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
}

// The next radio of the group that takes the focus, from the last one on to the first, except in Safari.
function chooseRadio(radio: HTMLInputElement, forward: boolean): void {
  const group = Array.from((radio.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter(
    ({ name, form }) => name === radio.name && form === radio.form,
  );
  if (!forward) {
    group.reverse();
  }
  const at = group.indexOf(radio);
  for (const next of [...group.slice(at + 1), ...(platform.engine.webkit ? [] : group.slice(0, at))]) {
    next.focus();
    if (activeElement(ownerDocument(radio)) === next) {
      next.click();
      return;
    }
  }
}

function numberOf(text: string, otherwise: number): number {
  const number = parseFloat(text);
  return Number.isFinite(number) ? number : otherwise;
}

// The keys of a number field and of the browser's own slider. The input itself keeps to its limits and its steps.
function stepValue(input: HTMLInputElement, key: string): void {
  const slides = input.type === 'range';
  if (input.readOnly && !slides) {
    return;
  }
  const before = input.value;
  const min = numberOf(input.min, 0);
  const max = numberOf(input.max, 100);
  // `step="any"`, measured on 2026-12-30: 1 in Firefox. Elsewhere an arrow goes a hundredth of the range, and a page has no least step.
  const free = input.step.toLowerCase() === 'any';
  const stepless = free && !platform.engine.gecko;
  const moveBy = (step: number): void => {
    input.value = String(Number((input.valueAsNumber + step).toPrecision(15)));
  };
  if (key === 'Home' || key === 'End') {
    input.value = String(key === 'Home' ? min : max);
  } else if (key === 'PageUp' || key === 'PageDown') {
    const step = Math.max((max - min) / 10, stepless ? 0 : numberOf(input.step, 1));
    moveBy(key === 'PageUp' ? step : -step);
  } else {
    const forward = key === 'ArrowUp' || key === forwardArrow(input);
    if (!free) {
      input[forward ? 'stepUp' : 'stepDown']();
    } else if (slides) {
      const step = stepless ? (max - min) / 100 : 1;
      moveBy(forward ? step : -step);
    } else {
      stepFreely(input, forward);
    }
  }
  if (input.value !== before) {
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

// ADR 04 Amendments 2026-12-30, "an arrow in a number field without a step": every Blazor InputNumber has `step="any"`, where `stepUp` throws and the
// browser's arrow goes by 1. It ends at `min` and at the last whole step below `max`, counted from `min` or the value in the markup. Firefox goes to
// the next number so counted; in the others a value outside the limits goes to the nearer one.
function stepFreely(input: HTMLInputElement, up: boolean): void {
  const { gecko } = platform.engine;
  const min = numberOf(input.min, -Infinity);
  const max = numberOf(input.max, Infinity);
  const start = Number.isFinite(min) ? min : numberOf(input.defaultValue, 0);
  // 2.01 - 0.01 is a little less than 2 in binary fractions.
  const from = (value: number): number => Number((value - start).toFixed(12));
  const last = Number.isFinite(max) ? start + Math.floor(from(max)) : max;
  const at = numberOf(input.value, 0);
  const past = gecko ? from(at) - Math.floor(from(at)) : 0;
  let next = Number(Math.max(min, Math.min(last, up ? at + 1 - past : at - (past || 1))).toFixed(12));
  if (!gecko && (up ? at < min : at > max)) {
    next = up ? min : max;
  }
  if (!(gecko && min > last) && (input.value === '' || (up ? next > at : next < at))) {
    input.value = String(next);
  }
}

// The text fields that tell no selection and throw where a script sets one. A Tab selects their text, so an End that did nothing would let the
// letter behind it replace all of it.
function hidesSelection(field: HTMLElement): boolean {
  return field instanceof HTMLInputElement && (field.type === 'email' || field.type === 'number');
}

function moveHiddenCaret(field: HTMLElement, direction: 'backward' | 'forward' | 'left' | 'right', by: 'character' | 'lineboundary', grows = false): void {
  ownerDocument(field).getSelection()?.modify?.(grows ? 'extend' : 'move', direction, by);
}

// ArrowLeft and ArrowRight in a field: the caret goes one character on, or to that end of the selection.
function moveCaret(field: HTMLElement, left: boolean): void {
  if (hidesSelection(field)) {
    moveHiddenCaret(field, left ? 'left' : 'right', 'character');
    return;
  }
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || field.selectionStart === null || field.selectionEnd === null) {
    return;
  }
  const back = left === (ownerWindow(field).getComputedStyle(field).direction !== 'rtl');
  let caret = back ? field.selectionStart : field.selectionEnd;
  if (field.selectionStart === field.selectionEnd) {
    const characters = Array.from(new Intl.Segmenter().segment(back ? field.value.slice(0, caret) : field.value.slice(caret)), ({ segment }) => segment.length);
    caret += back ? -(characters.at(-1) ?? 0) : (characters[0] ?? 0);
  }
  field.setSelectionRange(caret, caret);
}

function hasModifier({ shiftKey, ctrlKey, altKey, metaKey }: Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean {
  return shiftKey || ctrlKey || altKey || metaKey;
}

// Each kept key, in order, as a keydown and a keyup on the target, with the keydown's default action when no listener
// prevented it; a key that moved the focus away (Escape's close, an Enter's selection) leaves the rest unrun, as the keys
// after it would have gone elsewhere.
export function runKeptKeys(target: HTMLElement, keys: readonly KeptKey[]): void {
  const doc = target.ownerDocument;
  for (const key of keys) {
    if (activeElement(doc) !== target) {
      return;
    }
    const init: KeyboardEventInit = { ...key, bubbles: true, cancelable: true, composed: true };
    const down = new KeyboardEvent('keydown', init);
    const up = new KeyboardEvent('keyup', init);
    runKept.add(down).add(up);
    if (target.dispatchEvent(down)) {
      runKeyDefault(target, key);
    }
    target.dispatchEvent(up);
  }
}
