// A press behind a choice (issue 547; select.md's port note of 2026-12-20 under SEL-KEY-08; ADR 04 Amendments 2026-12-24, "the
// keys behind a choice"), for the modules of the popups whose items choose and close: `select` and, since 2026-12-24, `composite` for
// Menu's lists. The build puts this file into one chunk, which the modules import, so a window has one hold.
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
// nothing chosen. A wait that has gone wrong ends with the channel's bound, which drops them too.
// A finger's `pointerdown` can begin a scroll, so a tap is held from its mouse events on, which the browser makes together once the finger
// has lifted, and only for a tap (ADR 04 Amendments 2026-12-24, "a tap waits as a press does"). Its pointer and touch events have gone out.
// Presses and keys run in the order they were made, one press at a time, and a press behind keys that close a popup, or on a list that is
// closing, waits until the page shows it closed (ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made").
// WebAssembly commits the choice inside the key, and holds nothing.
import { activeElement, backdropCutoutId, closest, contains, forPerson, getTarget, isElement, isHTMLElement, isIdleRepeat, isInConnectionDialog, isShadowRoot, ownerDocument, ownerWindow } from './dom';
import { behindEscapeKindOf, isClosingIn, isHeldKeyRun, isInClosingPopup, isTypeableElement, isVirtualClick, keepBehindEscape, keptKeyOf, keysBehindChoice, madeAgain, runKeyBehindEscape, setWaitsBehindChoice, swallowKeyUps, type HeldKeptKey } from './interactions';
import { platform } from './platform';

/** A part whose presses wait behind a choice: a Select's Positioner and a Menu's list, and their triggers before those attach. */
export interface PressOwner {
  readonly element: HTMLElement;
  /** Whether a choice made by a key is under way: the list holds its Enter, or C# has not acknowledged its activation. */
  choicePending(): boolean;
  /** Whether the opening list holds keys behind the Enter that chooses: a press anywhere comes after them. */
  keysBehind(): boolean;
  /** Whether a press that waits goes on when the part leaves: the choice, answered, closed its popup. */
  answered(): boolean;
  /** Whether the popup is opening: a press behind a key that opened it goes to the popup it shows. */
  opening(): boolean;
  /** Whether an element is the part's own: a press on it waits. */
  owns(target: Element): boolean;
  /** Whether a press on an element that is not the part's own waits as well: one on a control of the page, while the list still holds the choice. */
  awaits?(target: Element): boolean;
  /** Hears that a press it held has been made again, before the keys behind it run. */
  pressed?(): void;
  /** Calls back once C# answers again after a wait that has gone wrong (`TwinChannel.whenAnswering`). */
  whenAnswering(callback: () => void): () => void;
}

// Whether an element is the internal backdrop of a trigger's modal popup, which names what it is cut out for (SEL-STR-07, `dom`'s
// cut-out): the trigger, or the menu bar around it (MenuPositioner.tsx:271-276).
function isBackdropOf(trigger: Element, candidate: Element | null): boolean {
  const cutout = candidate?.getAttribute('role') === 'presentation' ? backdropCutoutId(candidate) : null;
  return cutout !== null && contains(ownerDocument(trigger).getElementById(cutout), trigger);
}

/**
 * Whether an element is a trigger's internal backdrop, or in the Positioner after it: on the first open they show before the popup's
 * handles attach.
 * @param trigger The trigger.
 * @param target The element.
 * @returns Whether it is.
 */
export function isBehindBackdropOf(trigger: Element, target: Element): boolean {
  for (let node: Element | null = target; node !== null; node = node.parentElement) {
    if (isBackdropOf(trigger, node) || isBackdropOf(trigger, node.previousElementSibling)) {
      return true;
    }
  }
  return false;
}

/**
 * The controls a press on which only acts once it is over, so it can be made again behind the keys before it. Not a text field, where the
 * browser puts the caret, nor a thumb, a `select` or a color, whose press begins something. An element with the role `combobox` can be a text
 * field, or hold one; a Select's trigger that is no native button takes the focus itself.
 */
export const PRESSED_CONTROLS =
  'a[href], button, summary, input:is([type="button"], [type="checkbox"], [type="image"], [type="radio"], [type="reset"], [type="submit"]), [role="button"], [role="checkbox"], [role="combobox"][tabindex]:not(input, textarea, [contenteditable]), [role="option"], [role="radio"], [role="switch"], [role="tab"]';

/** The most keys a held press keeps before the repeats of a key that types nothing no longer join them, as behind an Escape. */
const MAX_KEYS_BEHIND_PRESS = 64;

/**
 * How long a press waits at most, as what comes behind a held submission does (`held-submit`): while the connection is away, nothing C# says
 * ends the wait.
 */
export const HELD_PRESS_BOUND_MS = 5000;

/**
 * How long a pen's press waits for its click. On a touch screen the browser recognises the tap first, as a finger's: up to 300 ms, in which it could
 * become a double tap. A click later than that goes to the page by itself.
 */
const PEN_CLICK_MS = 400;

/** What a press was aimed at, a control where it is in one: what it says, by which the person knows it, and an item's list. */
interface AimedControl {
  readonly says: string;
  readonly list: Element | null;
  /** Which of the list's items that say the same, and how many of them. */
  readonly nth: number;
  readonly count: number;
}

/** A control whose press went ahead of the ones that wait, and what the person picked in it meanwhile. */
interface AheadPick {
  readonly control: HTMLSelectElement | HTMLInputElement;
  /** Hears no more: what the person picks from now on comes behind a later press. */
  close(): void;
  /** Puts the value back and tells the page of it, now that the presses before it have been made. */
  putBack(): void;
}

/** One held press: its point and buttons, and how far it has gone. */
interface HeldPress {
  readonly init: PointerEventInit;
  /** The finger's `pointerdown`, for a tap: its mouse events and its click are made again, or its click alone where a listener prevented that. */
  readonly tap: PointerEvent | null;
  /** What the press was aimed at, under a backdrop too, and where that was: the choice can move it, as the trigger shows another label. */
  readonly aim: { readonly element: Element; readonly bounds: DOMRect; readonly control: AimedControl } | null;
  /** Whether its `pointerup` (or `pointercancel`) came. */
  ended: boolean;
  /** Whether it has had its `click`, or a task has passed since it ended: nothing more of it comes. */
  settled: boolean;
  /** Whether it was canceled, and so makes no click. */
  canceled: boolean;
  /** The `contextmenu` it brought, which ended it without a click, since the browser's menu can take the release. WebKit can still send one, which is dropped. */
  menu: Event | null;
  /** What its first event was on. */
  readonly target: EventTarget | null;
  /** Its release, where the pointer went up on another element than it went down on. */
  release: HeldPress | null;
  /** Whether the person took it back: the release was off what it was aimed at. */
  takenBack: boolean;
  /** The count of its click, 2 for the second of a double click: the browser's, or 1 where a render between its start and its end kept the browser from one. 0 for none. */
  clicks: number;
  /** Whether the browser made a `dblclick` of it. */
  doubled: boolean;
  /** Whether a later press went ahead of it, which has the focus. */
  overtaken: boolean;
  /** The controls whose presses went ahead of it, and of the ones before it. */
  readonly ahead: AheadPick[];
}

// The parts whose presses wait behind a choice: the attached Positioners, and the triggers, which hold a press before their
// Positioner's first attach (the Enter that opens the list and the one that chooses both come before it).
const pressOwners = new Set<PressOwner>();
const partsIn = (win: Window): PressOwner[] => [...pressOwners].filter((part) => ownerWindow(part.element) === win);

// ADR 04 Amendments 2026-12-29, "a held press while the connection is away": what a press waited for until its bound, the parts with their choices
// and the keys behind one. The next press waits for them no more, until they are over.
const overdueParts = new Set<PressOwner>();
let overdueKeys: object | null = null;
const isPending = (part: PressOwner): boolean => part.choicePending() && !overdueParts.has(part);
const holdsKeys = (part: PressOwner): boolean => part.keysBehind() && !overdueParts.has(part);

function keysBefore(doc: Document): { readonly dropped: boolean } | null {
  const keys = keysBehindChoice(doc);
  return keys === overdueKeys ? null : keys;
}

function forgetOverdue(): void {
  for (const part of overdueParts) {
    if (!part.choicePending()) {
      overdueParts.delete(part);
    }
  }
}

/** The keys behind a press that has been made again, which run from the frame after it on. */
interface KeyRun {
  readonly keys: HeldKeptKey[];
}

/** An Enter or a Space on a control of the page, which does what a press on it does. */
interface HeldActivation {
  readonly held: HeldKeptKey;
  /** The control, which has the focus. */
  readonly on: Element;
}

/** A press that waits for the choices before it, and what came behind it. */
interface PressHold {
  readonly win: Window;
  /** The part whose choice the first press waited for, or `null` when it waited for keys behind an answered one. */
  readonly owner: PressOwner | null;
  readonly press: HeldPress | HeldActivation;
  /** The keys and the presses behind it, in the order they were made. The next press has a hold of its own once this one is over. */
  readonly rest: Array<HeldKeptKey | HeldPress>;
  /**
   * Whether the hold was dropped: by a key the page cannot run again, by the loss of the choice with the connection, at the
   * channel's bound, or as its Select left. Its presses' events are still kept from the page until they end, and nothing
   * runs again.
   */
  dropped: boolean;
  /** Whether keys behind a choice, or another held press, came before the press: it waits for the popup they open or close too. */
  behindKeys: boolean;
  /** The keys behind an earlier press that had still to run: this one comes behind them. */
  readonly after: KeyRun | null;
  /** What became of those keys, once they waited for the answer (`keysBehindChoice`). */
  fate: { readonly dropped: boolean } | null;
  frame: number;
  stopBound: () => void;
}

const isPress = (held: HeldKeptKey | HeldPress): held is HeldPress => 'init' in held;
const isActivation = (press: HeldPress | HeldActivation): press is HeldActivation => 'on' in press;
const pressesOf = ({ press, rest }: PressHold): HeldPress[] => [...(isActivation(press) ? [] : [press]), ...rest.filter(isPress)];
const keysOf = ({ press, rest }: PressHold): HeldKeptKey[] => [...(isActivation(press) ? [press.held] : []), ...rest.filter((held): held is HeldKeptKey => !isPress(held))];

const pressHolds = new WeakMap<Window, PressHold>();
// The keys behind a press that has been made again, until they have run: a key the person presses meanwhile waits behind them.
const keyRuns = new WeakMap<Window, KeyRun>();
const pressHearers = new WeakMap<Window, { count: number; stop: () => void }>();
// The last Space that ran on a control, and whether it is still down: its repeats are no presses of what has the focus by then.
const spacesRun = new WeakMap<Window, { down: boolean }>();
// Set while the module makes a held press again, runs a key behind it or tells the page of a pick: those events are not held again.
let replaying = false;

// Only the person's own input waits: the keys a list runs again and the clicks its Enter makes on an item are the choice
// itself. jsdom dispatches no trusted event, so there every event stands for the person's.
const isPersons = (event: Event): boolean => event.isTrusted || (platform.env.jsdom && !isHeldKeyRun(event));

// The part a press on an element comes after: its choice is under way, and the element is its own or keys wait behind the choice.
const ownerBefore = (target: Element): PressOwner | null =>
  partsIn(ownerWindow(target)).find((part) => isPending(part) && (part.keysBehind() || part.owns(target) || part.awaits?.(target) === true)) ?? null;

// The part whose choice comes before an Enter or a Space on a control, after a Tab that went ahead of it (ADR 04 Amendments 2026-12-25, "the
// application's button behind a choice the list still holds").
function ownerBeforeActivation(event: KeyboardEvent): PressOwner | null {
  const target = getTarget(event);
  if ((event.key !== 'Enter' && event.key !== ' ') || !isElement(target) || behindEscapeKindOf(event) !== 'keep') {
    return null;
  }
  return partsIn(ownerWindow(target)).find((part) => isPending(part) && !part.owns(target) && part.awaits?.(target) === true) ?? null;
}

setWaitsBehindChoice((target) => pressHolds.has(ownerWindow(target)) || ownerBefore(target) !== null);

const isHeldPressKind = (event: PointerEvent): boolean =>
  event.button === 0 && event.isPrimary !== false && (event.pointerType === 'mouse' || event.pointerType === 'pen');

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * What an item says, without the mark of a chosen one, which a choice before the press can bring. An item that is hidden itself says the
 * same: the page hides what is around a popup as it shows.
 * @param node The item.
 * @returns Its text.
 */
export const spokenText = (node: Node): string =>
  node.nodeType === Node.TEXT_NODE ? node.nodeValue! : [...node.childNodes].filter((child) => !isElement(child) || child.getAttribute('aria-hidden') !== 'true').map(spokenText).join('');

const saysOf = (element: Element): string => `${element.localName} ${element.getAttribute('aria-label') ?? spokenText(element)}`;

// An item of a list: a Select's or a Combobox's, one in a Combobox's row, or a menu's.
const ITEM = '[role="option"], [role="gridcell"], [role^="menuitem"]';

const itemsSaying = (list: Element, says: string): Element[] => [...list.querySelectorAll(ITEM)].filter((other) => saysOf(other) === says);

// The element a press was aimed at. An item of a list that stays can have another element by then, and without a `@key` its own shows
// another item: it is the one that says the same now, or none. Of several that say the same it is the one in the same place, or none where
// there are more or fewer of them now.
function aimedNow({ element, control: { says, list, nth, count } }: NonNullable<HeldPress['aim']>): Element | null {
  if (list === null || (element.isConnected && saysOf(element) === says)) {
    return element;
  }
  const same = itemsSaying(list, says);
  return same.length === count ? same[nth]! : same.length > 0 || element.isConnected ? null : element;
}

const isLike = (one: AimedControl, other: AimedControl): boolean => one.says === other.says && one.nth === other.nth && one.count === other.count;

function aimedControl(element: Element): AimedControl {
  const says = saysOf(element);
  const list = element.matches(ITEM) ? element.closest('[role="listbox"], [role="grid"], [role="menu"]') : null;
  const same = list === null ? [] : itemsSaying(list, says);
  return { says, list, nth: same.indexOf(element), count: same.length };
}

// The press an event begins: its pointer's, or a tap's first mouse event, which names no pointer.
function heldPressOf(event: MouseEvent, down: PointerEvent): HeldPress {
  const { clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey } = event;
  const { pointerId, pointerType } = down;
  const tap = pointerType === 'touch' ? down : null;
  const target = getTarget(event);
  const element = isElement(target) ? aimedAt(target, clientX, clientY) : null;
  return {
    aim: element === null ? null : { element, bounds: element.getBoundingClientRect(), control: aimedControl(element) },
    init: { clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, pointerId, pointerType, isPrimary: true, width: 1, height: 1 },
    tap,
    ended: tap !== null,
    settled: false,
    canceled: false,
    menu: null,
    target,
    release: null,
    takenBack: false,
    clicks: tap !== null ? 1 : 0,
    doubled: false,
    overtaken: false,
    ahead: [],
  };
}

// The control the person sees at a point, or the element: what lies under a backdrop, and under the Positioner, which covers more than its
// popup. Both have that role.
function aimedAt(top: Element | null, x: number, y: number): Element | null {
  const covered = top?.getAttribute('role') === 'presentation';
  const seen = covered ? intoShadow(ownerDocument(top).elementsFromPoint(x, y).find((other) => other.getAttribute('role') !== 'presentation') ?? null, x, y) : top;
  return seen && (controlOf(seen) ?? seen);
}

// ADR 04 Amendments 2026-12-29, "a held press inside a shadow root": what lies at a point, where the document answers with a shadow tree's host.
const elementAt = (doc: Document, x: number, y: number): Element | null => intoShadow(doc.elementFromPoint(x, y), x, y);

function intoShadow(element: Element | null, x: number, y: number): Element | null {
  let inner = element;
  for (let root = inner?.shadowRoot; root; root = inner?.shadowRoot) {
    // The browser gives what is around the root as well.
    const found = root.elementsFromPoint(x, y).find((other) => root!.contains(other));
    if (found === undefined) {
      break;
    }
    inner = found;
  }
  return inner;
}

const parentOf = (element: Element): Element | null => element.assignedSlot ?? element.parentElement ?? (isShadowRoot(element.parentNode) ? element.parentNode.host : null);

// ADR 04 Amendments 2026-12-29, "a held press the person takes back": whether the pointer went up off what the press was aimed at. The browser
// tells by its click, but a render during the press can bring another element under a pointer that has not moved, or take the pressed one away.
function isTakenBack({ aim, init }: HeldPress, release: HeldPress): boolean {
  const { clientX = 0, clientY = 0 } = release.init;
  if (aim === null || release.aim?.element === aim.element || (clientX === init.clientX && clientY === init.clientY)) {
    return false;
  }
  const doc = ownerDocument(aim.element);
  if (aimedAt(elementAt(doc, init.clientX!, init.clientY!), init.clientX!, init.clientY!) === aim.element) {
    return true;
  }
  const { left, right, top, bottom } = aim.bounds;
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

/**
 * Makes the presses on a part wait while a choice is under way there.
 * @param owner The part.
 * @returns Stops it. A press that waits there goes on when the choice has been answered, and is dropped otherwise.
 */
export function addPressOwner(owner: PressOwner): () => void {
  pressOwners.add(owner);
  const stopHearing = hearPresses(ownerWindow(owner.element));
  return () => {
    pressOwners.delete(owner);
    overdueParts.delete(owner);
    const hold = pressHolds.get(ownerWindow(owner.element));
    if (hold?.owner === owner && !owner.answered()) {
      dropHold(hold);
    }
    stopHearing();
  };
}

/**
 * Hears the presses and keys of a window for the parts in it, once however many there are.
 * @param win The window.
 * @returns Stops hearing them for one part; the last one removes the listeners.
 */
function hearPresses(win: Window): () => void {
  let entry = pressHearers.get(win);
  if (entry === undefined) {
    // Whether the last press went to the page as it began: so does the rest of it.
    let passes = false;
    // The press an event begins, held when something it comes behind still waits.
    const holdFrom = (event: MouseEvent, pressOf: () => HeldPress): HeldPress | null => {
      const held = isInConnectionDialog(getTarget(event) as Node | null) ? null : holdBehind(event, pressOf);
      passes = held === null;
      return held;
    };
    const holdBehind = (event: MouseEvent, pressOf: () => HeldPress): HeldPress | null => {
      const hold = pressHolds.get(win);
      if (hold !== undefined) {
        if (goesAhead(win, getTarget(event), hold)) {
          return null;
        }
        stopEvent(event);
        const press = pressOf();
        // A pointer presses again only after its release, which the page can miss: that press is over, and makes nothing.
        for (const missed of pressesOf(hold).filter(({ ended, menu, init }) => !ended && menu === null && init.pointerId === press.init.pointerId)) {
          missed.ended = missed.settled = missed.canceled = true;
        }
        hold.rest.push(press);
        return press;
      }
      const target = getTarget(event);
      if (!isElement(target)) {
        return null;
      }
      // A press elsewhere waits for the keys pressed before it, when those wait for a choice.
      const owner = ownerBefore(target);
      // Behind a press made again it comes after the frame that press takes to open its popup, also with no key between them: sent on at once
      // it was no outside press of that popup, which stayed open.
      const after = keyRuns.get(win) ?? null;
      // Nor does the list under a close take one: in Base UI it has gone.
      const inClosing = isClosingPart(win, target);
      if (owner === null && after === null && !inClosing && keysBefore(win.document) === null) {
        return null;
      }
      stopEvent(event);
      const press = pressOf();
      startPressHold(win, owner, press, after, [], after !== null || inClosing);
      return press;
    };
    // Whether a pointer event came in this task: the mouse events it brings come with it.
    let pointed = false;
    let stopPointed: ReturnType<typeof setTimeout> | undefined;
    const notePointer = (): void => {
      pointed = true;
      clearTimeout(stopPointed);
      stopPointed = setTimeout(() => (pointed = false), 0);
    };
    // A click comes in the same task as its `pointerup`, or as a tap's `mousedown`, when it comes at all; a pen's can come later.
    const settleSoon = (press: HeldPress, ms = 0): void => {
      setTimeout(() => {
        press.settled = true;
        const hold = pressHolds.get(win);
        if (hold !== undefined) {
          checkHold(hold);
        }
      }, ms);
    };
    // The finger that is or was last down, and what it was aimed at as it came down, by a page that had still to answer.
    let finger: { readonly event: PointerEvent; readonly press: HeldPress | null } | null = null;
    const onPointerDown = (event: PointerEvent): void => {
      if (replaying || !isPersons(event)) {
        return;
      }
      notePointer();
      forgetOverdue();
      const target = getTarget(event);
      if (event.pointerType === 'touch' && event.isPrimary !== false) {
        const waits = pressHolds.has(win) || keyRuns.has(win) || keysBefore(win.document) !== null || (isElement(target) && (ownerBefore(target) !== null || isClosingPart(win, target)));
        finger = { event, press: waits ? heldPressOf(event, event) : null };
        return;
      }
      finger = null;
      if (isHeldPressKind(event)) {
        holdFrom(event, () => heldPressOf(event, event));
      }
    };
    // The first mouse event of a tap, whose other events come with it. It is the click where a listener prevented the `pointerdown`.
    const onTap = (event: MouseEvent, { event: down, press }: NonNullable<typeof finger>): void => {
      finger = null;
      const held = holdFrom(event, () => press ?? heldPressOf(event, down));
      if (held !== null) {
        settleSoon(held);
      }
    };
    const onPointerEnd = (event: PointerEvent): void => {
      // The finger scrolls, and makes no press.
      if (event.type === 'pointercancel' && event.pointerId === finger?.event.pointerId) {
        finger = null;
      }
      if (replaying || !isPersons(event)) {
        return;
      }
      notePointer();
      const hold = pressHolds.get(win);
      const press = hold && pressesOf(hold).find((held) => !held.ended && held.init.pointerId === event.pointerId);
      if (hold === undefined || press === undefined) {
        return;
      }
      stopEvent(event);
      press.ended = true;
      if (press.menu !== null) {
        return;
      }
      press.canceled = event.type === 'pointercancel';
      const release = heldPressOf(event, event);
      const isElsewhere = release.target !== press.target;
      press.takenBack = isTakenBack(press, release);
      // Two rows of a panel that takes the focus are in one control: the press ends on the second, and the click is on the panel.
      press.release = press.takenBack || (isElsewhere && press.aim !== null && release.aim?.element === press.aim.element) ? release : null;
      // Where a render brought another element under the pointer, the browser can make no click. On the same one it makes none on purpose, as
      // for Ctrl and a click on a Mac, which opens the context menu.
      press.clicks = !press.takenBack && isElsewhere ? 1 : 0;
      settleSoon(press, event.pointerType === 'pen' && !press.takenBack && !press.canceled ? PEN_CLICK_MS : 0);
    };
    // Ctrl and a click on a Mac, or a pen that stays down: the press is over, and what the person does next waits for its release no more.
    const onContextMenu = (event: MouseEvent): void => {
      const hold = pressHolds.get(win);
      const press = hold && pressesOf(hold).find(({ ended, menu }) => !ended && menu === null);
      if (!replaying && isPersons(event) && press !== undefined && event.button !== 2) {
        press.menu = event;
        settleSoon(press);
      }
    };
    // The compatibility mouse events and the clicks of the held presses, which no listener of the page hears either.
    const onMouse = (event: MouseEvent): void => {
      if (finger !== null && (event.type === 'mousedown' || (event.type === 'click' && event.detail > 0)) && !replaying && isPersons(event) && event.button === 0) {
        onTap(event, finger);
        return;
      }
      const hold = pressHolds.get(win);
      if (replaying || !isPersons(event) || hold === undefined || event.button !== 0 || passes || isInConnectionDialog(getTarget(event) as Node | null)) {
        return;
      }
      const presses = pressesOf(hold);
      const press = presses.find((held) => held.ended && !held.settled);
      if (press === undefined && event.type !== 'dblclick' && (!pointed || (event.type === 'click' && isVirtualClick(event)))) {
        // No press the page heard begin makes it: an access key's click has none, and Firefox makes a press of assistive technology without
        // pointer events. It goes to the page as it does where only a choice waits, with the focus it brought.
        const target = getTarget(event);
        if (event.type === 'click' && isElement(target) && contains(target, activeElement(win.document))) {
          presses.forEach((held) => (held.overtaken = true));
        }
        return;
      }
      stopEvent(event);
      if (event.type === 'click') {
        if (press !== undefined) {
          press.clicks = event.detail || 1;
          press.settled = true;
          checkHold(hold);
        }
      } else if (event.type === 'dblclick' && presses.length > 0) {
        // It comes in the task of the second click.
        presses.at(-1)!.doubled = true;
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const hold = pressHolds.get(win);
      const run = hold === undefined ? keyRuns.get(win) : undefined;
      if (replaying || !isPersons(event)) {
        return;
      }
      const space = event.key === ' ' ? spacesRun.get(win) : undefined;
      if (space?.down === true && event.repeat) {
        stopEvent(event);
        return;
      }
      if (space !== undefined && !event.repeat) {
        // Another press of it. The repeats that still wait are the last one's.
        space.down = false;
        if (hold === undefined && run === undefined) {
          spacesRun.delete(win);
        }
      }
      if (hold?.dropped === true) {
        return;
      }
      forgetOverdue();
      if (hold === undefined && run === undefined) {
        const owner = ownerBeforeActivation(event);
        if (owner !== null) {
          stopEvent(event);
          startPressHold(win, owner, { held: { key: keptKeyOf(event), up: false }, on: getTarget(event) as Element }, null);
        }
        return;
      }
      const kind = behindEscapeKindOf(event);
      // An open select, and one with the focus, takes its keys from the browser alone.
      const ahead = hold && aheadPicks(hold).find(({ control }) => control === getTarget(event));
      if (ahead !== undefined) {
        keepBehindLast(hold!, ahead.control);
      }
      if (kind === 'pass' || ahead !== undefined || isInConnectionDialog(getTarget(event) as Node | null)) {
        return;
      }
      if (kind === 'leave') {
        if (hold !== undefined) {
          dropHold(hold);
        } else {
          dropKeys(win, run!.keys.splice(0));
        }
        return;
      }
      stopEvent(event);
      if ((hold !== undefined ? keysOf(hold) : run!.keys).length < MAX_KEYS_BEHIND_PRESS || !isIdleRepeat(event)) {
        // A key held down comes again and again, and is let go once: the keyup is the first one's.
        (hold?.rest ?? run!.keys).push({ key: keptKeyOf(event), up: event.repeat });
      }
    };
    // The keyup of a held key goes with it, as behind an Escape.
    const onKeyUp = (event: KeyboardEvent): void => {
      const space = event.key === ' ' && !replaying && isPersons(event) ? spacesRun.get(win) : undefined;
      if (space !== undefined) {
        space.down = false;
      }
      const hold = pressHolds.get(win);
      const keys = [...(keyRuns.get(win)?.keys ?? []), ...(hold !== undefined ? keysOf(hold) : [])];
      const held = keys.find(({ key, up }) => !up && key.code === event.code && key.key.toLowerCase() === event.key.toLowerCase());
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
      ['contextmenu', onContextMenu as EventListener],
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
    stopHearingUnused(win);
  };
}

// Stops hearing a window with no part left, once no held press has still to end there: its release would go unheard, and the hold
// would keep every later press from the page.
function stopHearingUnused(win: Window): void {
  const entry = pressHearers.get(win);
  if (entry?.count === 0 && !pressHolds.has(win)) {
    pressHearers.delete(win);
    entry.stop();
  }
}

// ADR 04 Amendments 2026-12-29, "what a held press cannot make again": the browser opens these for the person's own press alone. A press on one goes
// ahead of the presses that wait, and what the person picks waits behind them. Not a range or a canvas, which take a value from the press
// itself. Nor where the focus is needed first: by keys that wait, which go to what has it, or by a popup that a press before it opens or closes.
const OPENED_BY_PRESS = 'select, input[type="color"]';

function goesAhead(win: Window, target: EventTarget | null, hold: PressHold): boolean {
  const presses = pressesOf(hold);
  const waitsForNoFocus = ({ aim }: HeldPress): boolean => aim !== null && !isPopupTrigger(aim.element) && !isOwned(win, aim.element);
  if (!isElement(target) || !target.matches(OPENED_BY_PRESS) || keysOf(hold).length > 0 || hold.behindKeys || !presses.every(waitsForNoFocus) || isOwned(win, target)) {
    return false;
  }
  presses.forEach((press) => (press.overtaken = true));
  keepBehindLast(hold, target as AheadPick['control']);
  return true;
}

const aheadPicks = (hold: PressHold): AheadPick[] => pressesOf(hold).flatMap(({ ahead }) => ahead);

// What the person picks from now on comes behind the last press that waits, and what they picked before that one ahead of it: a "Reset" pressed
// between two picks took the second for one made before it.
function keepBehindLast(hold: PressHold, control: AheadPick['control']): void {
  const last = pressesOf(hold).at(-1);
  if (last === undefined || last.ahead.some((pick) => pick.control === control)) {
    return;
  }
  aheadPicks(hold).filter((pick) => pick.control === control).forEach((pick) => pick.close());
  last.ahead.push(keepPick(hold.win, control));
}

/** What a control has: its value, or the values of a select that takes many. */
const valuesOf = (control: AheadPick['control']): string[] => ('selectedOptions' in control ? Array.from(control.selectedOptions, ({ value }) => value) : [control.value]);

const areSame = (first: string[], second: string[]): boolean => first.length === second.length && first.every((value, i) => value === second[i]);

function setValues(control: AheadPick['control'], values: string[]): boolean {
  if ('selectedOptions' in control && control.multiple) {
    Array.from(control.options).forEach((option) => (option.selected = values.includes(option.value)));
  } else {
    control.value = values[0] ?? '';
  }
  return areSame(valuesOf(control), values);
}

// A button pressed before can set the value again, as a "Reset" does: the page hears of the pick behind it, with the value back in place.
function keepPick(win: Window, control: AheadPick['control']): AheadPick {
  const types = ['input', 'change'];
  const told = new Set<string>();
  let picked: string[] = [];
  const onPick = (event: Event): void => {
    if (!replaying && isPersons(event) && getTarget(event) === control) {
      event.stopImmediatePropagation();
      told.add(event.type);
      picked = valuesOf(control);
    }
  };
  types.forEach((type) => win.addEventListener(type, onPick, true));
  const close = (): void => types.forEach((type) => win.removeEventListener(type, onPick, true));
  return {
    control,
    close,
    putBack() {
      close();
      const now = valuesOf(control);
      if (told.size > 0 && !areSame(now, picked) && !setValues(control, picked)) {
        // An option of it has gone.
        setValues(control, now);
        return;
      }
      replaying = true;
      try {
        told.forEach((type) => control.dispatchEvent(new (ownerWindow(control).Event)(type, { bubbles: true, composed: type === 'input' })));
      } finally {
        replaying = false;
      }
    },
  };
}

function startPressHold(win: Window, owner: PressOwner | null, press: HeldPress | HeldActivation, after: KeyRun | null, rest: PressHold['rest'] = [], behindKeys = false): void {
  const hold: PressHold = { win, owner, press, rest, dropped: false, behindKeys, after, fate: null, frame: 0, stopBound: () => {} };
  noteKeysBefore(hold);
  pressHolds.set(win, hold);
  // The review of the fix (2026-12-21, F1): once the wait has gone wrong, what the press would meet is not what the person saw;
  // on a list C# never closed it chose the item under it. The press and the keys are dropped.
  const giveUp = (): void => {
    partsIn(win).filter((part) => part.choicePending()).forEach((part) => overdueParts.add(part));
    overdueKeys = keysBehindChoice(win.document);
    dropHold(hold);
  };
  const stopAsking = (owner ?? partsIn(win)[0])?.whenAnswering(giveUp);
  const bound = setTimeout(giveUp, HELD_PRESS_BOUND_MS);
  hold.stopBound = () => {
    stopAsking?.();
    clearTimeout(bound);
  };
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

// Whether keys pressed before the press still wait, in the opening list or for the choice's answer.
function noteKeysBefore(hold: PressHold): boolean {
  const waiting = keysBefore(hold.win.document);
  hold.fate = waiting ?? hold.fate;
  hold.behindKeys ||= waiting !== null || partsIn(hold.win).some(holdsKeys);
  return waiting !== null;
}

/**
 * Drops the press that waits behind one Select's choice, which the connection lost: its Positioner's, or its trigger's.
 * @param positioner The Positioner's element.
 * @param trigger The trigger, when known.
 */
export function dropPressHolds(positioner: Element, trigger: Element | null): void {
  const hold = pressHolds.get(ownerWindow(positioner));
  if (hold !== undefined && (hold.owner?.element === positioner || hold.owner?.element === trigger)) {
    dropHold(hold);
  }
}

/**
 * Drops the press that waits in a document, whatever for: the connection lost a choice before it.
 * @param doc The document.
 */
export function dropHeldPress(doc: Document): void {
  const hold = pressHolds.get(ownerWindow(doc.documentElement));
  if (hold !== undefined) {
    dropHold(hold);
  }
}

// Drops a hold: nothing of it is made again, and the keyups of the keys it held that are still down are the page's no more,
// as behind an Escape (`endEscapeHold`).
function dropHold(hold: PressHold): void {
  if (!hold.dropped) {
    hold.dropped = true;
    const keys = keysOf(hold);
    hold.rest.splice(0, hold.rest.length, ...hold.rest.filter(isPress));
    dropKeys(hold.win, keys);
  }
  checkHold(hold);
}

// The keyups of keys the page has had, or never gets, that are still down.
function dropKeys(win: Window, keys: readonly HeldKeptKey[]): void {
  const pressed = keys.filter(({ up }) => !up).map(({ key }) => key);
  if (pressed.length > 0) {
    swallowKeyUps(win, pressed);
  }
}

// Ends the hold once its press is over, the choices before it have committed and the keys behind those have run, and makes it
// again, unless a key dropped it. A key can open a list, a submenu's included, that chooses in its turn.
function checkHold(hold: PressHold): void {
  const { press } = hold;
  if (pressHolds.get(hold.win) !== hold || !(hold.dropped ? pressesOf(hold) : isActivation(press) ? [] : [press]).every(({ settled }) => settled)) {
    return;
  }
  if (!hold.dropped) {
    if (hold.after !== null && keyRuns.get(hold.win) === hold.after) {
      return;
    }
    if (noteKeysBefore(hold) || partsIn(hold.win).some((part) => isPending(part) || (hold.behindKeys && part.opening())) || (hold.behindKeys && isClosingIn(hold.win.document))) {
      return;
    }
    // The application can have moved the focus: the key was for the control it was pressed on.
    if (hold.fate?.dropped === true || (isActivation(press) && activeElement(hold.win.document) !== press.on)) {
      dropHold(hold);
      return;
    }
  }
  pressHolds.delete(hold.win);
  hold.win.cancelAnimationFrame(hold.frame);
  hold.stopBound();
  if (hold.dropped) {
    aheadPicks(hold).forEach((pick) => pick.putBack());
    stopHearingUnused(hold.win);
    return;
  }
  if (isActivation(press)) {
    runHeldKey(hold.win, press.held);
    hold.owner?.pressed?.();
  } else if (!press.canceled && press.menu?.defaultPrevented !== true) {
    // A context menu of the page's own has the focus, and a press outside would close it.
    runPress(hold.win.document, press);
    hold.owner?.pressed?.();
  }
  if (!isActivation(press)) {
    press.ahead.forEach((pick) => pick.putBack());
  }
  // The keys come in the frame after the press, as a trigger's press opens its popup in the next frame (FLT-PTR-02), and then
  // one at a time, each a microtask after the one before, as behind an Escape (a menu bar moves the focus a microtask after
  // its key). A key pressed before they have all run goes after them; so does one that comes within that frame when none was
  // held, which chose an item on the trigger, still closed (the review of 2026-12-23).
  // ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": the next press comes behind the keys before it, and meets what
  // they and this press have opened. Run at once with this one, it came before the popup it closes, and before the keys.
  const at = hold.rest.findIndex(isPress);
  const keys = hold.rest.slice(0, at === -1 ? undefined : at) as HeldKeptKey[];
  const run: KeyRun = { keys };
  keyRuns.set(hold.win, run);
  if (at !== -1) {
    startPressHold(hold.win, hold.owner, hold.rest[at] as HeldPress, run, hold.rest.slice(at + 1), true);
  }
  stopHearingUnused(hold.win);
  const next = (): void => {
    if (keyRuns.get(hold.win) !== run) {
      return;
    }
    const held = run.keys.shift();
    if (held === undefined) {
      keyRuns.delete(hold.win);
      return;
    }
    runHeldKey(hold.win, held);
    if (keepBehindEscape(hold.win.document, run.keys)) {
      keyRuns.delete(hold.win);
      return;
    }
    queueMicrotask(next);
  };
  hold.win.requestAnimationFrame(next);
}

function runHeldKey(win: Window, held: HeldKeptKey): void {
  // ADR 04 Amendments 2026-12-29, "one held Space is one click": a control clicks on the keyup. A text takes each of its spaces.
  if (held.key.key === ' ') {
    const clicks = activeElement(win.document)?.matches(PRESSED_CONTROLS) === true;
    if (held.key.repeat && (clicks || spacesRun.has(win))) {
      return;
    }
    if (clicks) {
      spacesRun.set(win, { down: !held.up });
    } else {
      spacesRun.delete(win);
    }
  }
  replaying = true;
  try {
    runKeyBehindEscape(win.document, held.key);
  } finally {
    replaying = false;
  }
  // ADR 04 Amendments 2026-12-29, "a held key released behind its run": it ran with a keyup, and some controls act on that alone.
  dropKeys(win, [held]);
}

// The point of a held press, moved with the element it was aimed at; in a control, to the same place in it, as the trigger can have
// grown with its label.
function movedInit({ init, aim }: HeldPress): PointerEventInit {
  const element = aim === null ? null : aimedNow(aim);
  const now = element?.getBoundingClientRect();
  if (!aim || !element || !now || now.width === 0 || now.height === 0) {
    return init;
  }
  const { bounds } = aim;
  const inControl = controlOf(element) !== null && bounds.width > 0 && bounds.height > 0;
  const x = now.left - bounds.left + (inControl ? (init.clientX! - bounds.left) * (now.width / bounds.width - 1) : 0);
  const y = now.top - bounds.top + (inControl ? (init.clientY! - bounds.top) * (now.height / bounds.height - 1) : 0);
  return x === 0 && y === 0 ? init : { ...init, clientX: init.clientX! + x, clientY: init.clientY! + y, screenX: init.screenX! + x, screenY: init.screenY! + y };
}

const controlOf = (element: Element): Element | null => closest(element, 'a[href], button, input, select, textarea, summary, label, [tabindex], [role="option"], [role="gridcell"]');

// ADR 04 Amendments 2026-12-24, "a held press goes to what it was aimed at". Whether a press would meet a control the person did not aim at: one
// that has moved to the point, or lay under the list the person still saw. In Base UI they saw it there. A part's own elements
// are what the press waited for: a list the keys before it opened over the point, or the trigger under the closed one.
function meetsAnother(win: Window, target: Element, { aim }: HeldPress): boolean {
  const control = controlOf(target);
  if (control === null || aim === null) {
    return false;
  }
  const aimed = aimedNow(aim);
  if (aimed === null) {
    return true;
  }
  // A button that went meanwhile and came back, as Clear does with the value, is another element.
  const isAimed = control === controlOf(aimed) || (!aimed.isConnected && isLike(aimedControl(control), aim.control));
  return !isAimed && !isTypeableElement(control) && (!isOwned(win, target) || (aim.control.list !== null && control.matches(ITEM)));
}

const isOwned = (win: Window, element: Element): boolean => partsIn(win).some((part) => part.owns(element));

const isClosingPart = (win: Window, element: Element): boolean => isInClosingPopup(element) && isOwned(win, element);

// What a held press, or its release, meets at its point now: nothing the person did not aim at.
function placeOf(doc: Document, press: HeldPress): { readonly init: PointerEventInit; readonly target: Element; readonly meets: boolean } {
  const init = movedInit(press);
  const target = elementAt(doc, init.clientX!, init.clientY!) ?? doc.body;
  return { init, target, meets: !meetsAnother(ownerWindow(target), target, press) };
}

// A trigger that opens its popup on the mousedown, which a release elsewhere closes again (SelectTrigger.tsx:179-201, MenuTrigger.tsx).
const isPopupTrigger = (element: Element): boolean => closest(element, '[aria-haspopup]') !== null && !isTypeableElement(element);

// A held press made again at its point: on what is there now, with the focus a press gives (its nearest focusable ancestor,
// or none) when no listener prevented its `mousedown`, and a click. A tap's pointer events have gone out as they came.
function runPress(doc: Document, press: HeldPress): void {
  const { init, target, meets } = placeOf(doc, press);
  const win = ownerWindow(target);
  if (!meets) {
    // It presses nothing, and the focus goes where the person put it, with the keys behind it: nowhere from the closed list.
    const { element } = press.aim!;
    if (!press.overtaken) {
      focusByPress(doc, isOwned(win, element) ? doc.body : element);
    }
    return;
  }
  const PointerEventOf = win.PointerEvent ?? win.MouseEvent;
  const at = (point: PointerEventInit): PointerEventInit => ({ ...point, bubbles: true, cancelable: true, composed: true, button: 0, detail: press.clicks || 1 });
  const base = at(init);
  const { release, tap } = press;
  replaying = true;
  try {
    const pointerRuns = tap !== null ? !tap.defaultPrevented : target.dispatchEvent(madeAgain(new PointerEventOf('pointerdown', { ...base, buttons: 1, pressure: 0.5 })));
    const opensNothing = press.takenBack && isPopupTrigger(target);
    const mouseRuns = pointerRuns && (opensNothing || target.dispatchEvent(madeAgain(new win.MouseEvent('mousedown', { ...base, buttons: 1 }))));
    if (mouseRuns && !press.overtaken) {
      focusByPress(doc, target);
    }
    const end = release === null ? { init, target, meets } : placeOf(doc, release);
    const endsOn = end.meets ? end.target : doc.body;
    const endBase = at(end.init);
    if (tap === null) {
      endsOn.dispatchEvent(new PointerEventOf('pointerup', { ...endBase, buttons: 0, pressure: 0 }));
    }
    if (pointerRuns) {
      endsOn.dispatchEvent(new win.MouseEvent('mouseup', { ...endBase, buttons: 0 }));
    }
    if (press.clicks > 0) {
      // As the browser does: on the nearest element around both.
      let clicked: Element | null = target;
      while (clicked !== null && !contains(clicked, endsOn)) {
        clicked = parentOf(clicked);
      }
      (clicked ?? doc.body).dispatchEvent(forPerson(madeAgain(new PointerEventOf('click', { ...endBase, buttons: 0 }))));
      if (press.doubled) {
        (clicked ?? doc.body).dispatchEvent(new win.MouseEvent('dblclick', { ...endBase, buttons: 0 }));
      }
    }
  } finally {
    replaying = false;
  }
}

function focusByPress(doc: Document, target: Element): void {
  for (let node: Element | null = target; node !== null && node !== doc.body; node = parentOf(node)) {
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
