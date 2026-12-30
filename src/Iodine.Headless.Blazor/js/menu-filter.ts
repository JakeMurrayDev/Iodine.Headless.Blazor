// The `menu-filter` component module (M5 track 12's design point 1 (a), settled by the orchestrator 2026-11-11): Menu's filter mode in the
// browser, for docs/components/menu.md §6.1.1 and the filter rows of §5.8 and §6.2. One handle per part that owns a
// MenuFilterTwin, joined to its menu by `menuKey`:
// - the Input: composition (EVT-19, KEY-31), the committed-value writes (C# -> JS, the Input/Field.Control precedent of
//   ADR 04 Amendments 2026-10-22), the key router over Base UI's getMenuFilterKeyAction table (KEY-22..33), the consumer's
//   `navigate` veto (design point 6 (a)), data-highlighted (STA-22, design point 5 (a)) and the WebKit aria-selected
//   (ARIA-15, design point 5 (c));
// - the Trigger: the relay of the vertical arrows while the popup is open (KEY-28), off in a menubar (MBR-KEY-14);
// - the List: the mousedown default of the List and its items (PTR-20), a key on the List replayed onto the Input (KEY-27)
//   and the items' rendered texts (STA-17, design point 2 (b′));
// - the Popup: the background mousedown, the pointer's refocus of the Input (PTR-22) and the cross-axis close key (KEY-33).
// It imports `composite`'s exported predicates and reads the session through `interactions`' exports; it edits neither.
// Interface commit: the option and report names; every acting body throws until its red-first commit.

import { dispatchClickWithModifiers } from './button';
import {
  highlightListEdge,
  highlightListItem,
  isCrossOrientationCloseKey,
  isCrossOrientationOpenKey,
  isMainOrientationKey,
  listHighlightActs,
  moveListHighlightFrom,
  noteFilterTriggerListens,
  resolveListItems,
  skipListNavigation,
} from './composite';
import { isKeyless } from './dom';
import { hasEarlyInput, takeEarlyInput } from './early-press';
import { eventInfo, type EventInfo } from './event-info';
import { behindEscapeKindOf, getCommittedOpen, getSession, holdKeysBehindReturn, holdKeysBehindSubmenuOpen, holdKeysFrom, holdTextFrom, insertText, isClosingAt, isInNestedPopup, isSessionCloseInFlight, isVirtualPointerEvent, keepBehindEscape, keptTextOf, keysBehindChoice, noteFieldSubmenuTrigger, requestListClose, runAheadOfHeldKeys, setOwnKeyHold, type ChoiceHold, type InteractionSession } from './interactions';
import { platform } from './platform';
import {
  createTwinChannel,
  disposeOnLost,
  parseOptions,
  resolveElement,
  type Delivery,
  type DotNetTwin,
  type TwinCaptures,
  type TwinChannel,
  type DecisionPolicy,
  type TwinHandle,
  type TwinOptions,
  type TwinReferences,
  keyedAttach,
} from './twin';

/** The part names, as `MenuFilterTwin`'s constants. */
export type MenuFilterPart = 'input' | 'trigger' | 'list' | 'popup' | 'clear' | 'submenu-trigger';

/** The options of a `menu-filter` handle, as `MenuFilterOptions` serializes them. */
export interface MenuFilterOptions extends TwinOptions {
  /** The part the handle is attached to. */
  part: MenuFilterPart;
  /** The key that joins the handles of one filterable menu. */
  menuKey?: string | null;
  /** The committed query C# last sent; the Input's. */
  value?: string | null;
  /** The count of committed values C# has sent; the Input's. */
  valueRevision?: number | null;
  /** The sequence number of the last typed edit whose request C# has run; the Input's. */
  inputAck?: number | null;
  /** Whether the menu is open; the Input's and the Trigger's. */
  open?: boolean | null;
  /** Whether the menu opened from the keyboard, which seeds the focus ring; the Input's. */
  keyboardOpen?: boolean | null;
  /** The axis of the menu's list; the Input's. */
  orientation?: 'horizontal' | 'vertical' | null;
  /** Whether the reading direction is right to left; the Input's, the submenu trigger's and the Popup's. */
  rtl?: boolean | null;
  /** Whether the menu is a submenu; the Input's. */
  submenu?: boolean | null;
  /** Whether the menu belongs to a menubar, where the Trigger's relay is off; the Trigger's. */
  inBar?: boolean | null;
  /** Whether C# holds a consumer key handler the `navigate` point asks; the Input's and the Trigger's. */
  decidesKeyDown?: boolean | null;
  /** The ids of the registered items whose rendered text C# needs; the List's. */
  textIds?: readonly string[] | null;
  /** The automatic highlight mode an item-set change follows, `true` or `always`; the List's. */
  autoHighlight?: 'true' | 'always' | null;
  /** The parent menu's session token, whose input a filterable submenu returns to; a submenu's trigger and popup. */
  parentKey?: string | null;
  /** The parent menu's orientation; a submenu's trigger. */
  parentOrientation?: 'horizontal' | 'vertical' | null;
  /** Whether a plain submenu hands focus and its parent's highlight back to a filterable parent; a submenu's popup. */
  handoff?: boolean | null;
  /** The reason of the menu's last open change; a submenu's trigger and popup. */
  reason?: string | null;
  /** Whether the Input reports the keys it keeps for its caret, for a popup with a consumer key handler; the Input's. */
  reportsOwnedKeys?: boolean | null;
}

/**
 * What a key does while the filter input owns the keyboard: Base UI's `MenuFilterKeyAction`
 * (`menu/filter-root/useMenuFilterKeyDown.ts:22-35`).
 */
export type MenuFilterKeyAction = 'edit' | 'navigate' | 'enter-list' | 'submenu' | 'activate' | 'close' | 'ignore';

/** The menu's state a key's action depends on: Base UI's `MenuFilterKeyContext`. */
export interface MenuFilterKeyContext {
  orientation: 'horizontal' | 'vertical';
  rtl: boolean;
  /** Whether an item is highlighted. */
  hasActiveItem: boolean;
  /** Whether the highlighted item opens a submenu. */
  activeItemOpensSubmenu: boolean;
  /** Whether the input has text. */
  hasValue: boolean;
}

/** The fields of a keydown the table reads. */
export interface MenuFilterKey {
  key: string;
  which?: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * Decides what a key does while the filter input owns the keyboard (KEY-22, KEY-30; `getMenuFilterKeyAction`).
 * @param event The keydown.
 * @param context The menu's state.
 * @returns The key's action.
 */
export function getMenuFilterKeyAction(event: MenuFilterKey, context: MenuFilterKeyContext): MenuFilterKeyAction {
  const { orientation, rtl, hasActiveItem, activeItemOpensSubmenu, hasValue } = context;
  const { key } = event;
  // useMenuFilterKeyDown.ts:58-61: the Enter that commits an IME composition belongs to the input, not the list.
  if (event.which === 229) {
    return 'ignore';
  }
  if (key === 'Tab') {
    return event.shiftKey ? 'close' : 'ignore';
  }
  if (key === 'Enter') {
    return hasActiveItem ? 'activate' : 'navigate';
  }

  const isArrow = key.startsWith('Arrow');
  const isBoundary = key === 'Home' || key === 'End';

  // :72-76: modified arrows and boundary keys are text-editing commands, like a modified character.
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
    return isArrow || isBoundary || key.length === 1 ? 'edit' : 'navigate';
  }
  // :77-80: characters stay out of parent handlers such as typeahead.
  if (key.length === 1) {
    return 'edit';
  }
  // :81-85: Home and End move the caret while the input has text, and jump to the ends of the list otherwise once an
  // item is highlighted.
  if (isBoundary) {
    return hasActiveItem && !hasValue ? 'navigate' : 'edit';
  }
  if (!isArrow) {
    return 'navigate';
  }

  // :90-93: Left and Right move the caret of a non-empty input while nothing is highlighted.
  if (isMainOrientationKey(key, orientation)) {
    return orientation === 'horizontal' && !hasActiveItem && hasValue ? 'edit' : 'navigate';
  }

  // :95-102: a highlighted submenu trigger takes the cross-axis keys to open or close its submenu.
  if (activeItemOpensSubmenu && (isCrossOrientationOpenKey(key, orientation, rtl) || isCrossOrientationCloseKey(key, orientation, rtl, false))) {
    return 'submenu';
  }
  if (orientation === 'horizontal' && !hasActiveItem) {
    return 'enter-list';
  }
  // :106-108: otherwise the cross-axis keys move the caret; on an empty input they fall through so they can still close a
  // submenu.
  return hasValue ? 'edit' : 'navigate';
}

const handleKey = Symbol('iodine.menu-filter.handle');

/** The decision point asked before the module handles a key: the consumer's onKeyDown veto (design point 6 (a)). */
export const NAVIGATE_POINT = 'navigate';

function isStopVerdict(verdict: DecisionPolicy): boolean {
  return verdict === 'stop' || verdict === 'prevent-and-stop';
}

interface MenuFilterElement extends HTMLElement {
  [handleKey]?: TwinHandle;
}

// The Inputs by menu key, the focus owners the List and the Popup hand focus back to (filter-dropdown/utils/
// refocusOwner.ts), with the Input's current options (its orientation and direction).
interface FocusOwner {
  input: HTMLInputElement;
  options: () => MenuFilterOptions;
  /** Ends the keyboard modality the input's `data-highlighted` reads: a pointer on the input or the list. */
  endKeyboardModality: () => void;
  /** Reports the text typed before the list's handle had reported the texts of its items. */
  reportEarlyText: () => void;
  /** Makes the keys behind a press on the Clear wait for the text and the items it leaves. */
  clears: () => void;
}

const owners = new Map<string, FocusOwner>();

// What the Input asks of its menu's List before it runs a navigation key again.
interface FilterList {
  /** Handles the item changes the observer has seen and not yet delivered (MNU-STA-20), which in Base UI come before the key. */
  handleItemChanges: () => void;
  /** The items, in the order of the page. */
  items: () => readonly Element[];
  /** Whether the query highlights its first item (MNU-STA-19). */
  autoHighlights: () => boolean;
  /** Whether an item the list has shown opens a submenu. */
  hasSubmenus: () => boolean;
}

// The Lists by menu key.
const lists = new Map<string, FilterList>();

// The trigger of each filterable submenu, by the submenu's session token: its popup's close key returns there
// (MenuFilterSubmenuRoot.tsx:203, `activeTriggerElement`).
const submenuTriggers = new Map<string, HTMLElement>();

// The filterable submenus a key has closed, by session token, each with its report: Base UI's store is closed at once, so a focus or key on
// the trigger treats the submenu as closed. Once C# has answered, the submenu's session tells, which hears of a close ahead of the answer:
// where it is open, the application refused the close, or C# opened it again.
const closingMenus = new Map<string, Delivery>();

function isSubmenuClosing(menuKey: string | null | undefined): boolean {
  const close = menuKey ? closingMenus.get(menuKey) : undefined;
  return close !== undefined && (!close.received || getCommittedOpen(menuKey) === false);
}

// MenuFilterPopup.tsx (MNU-PTR-19): the menus whose trigger a screen reader pressed (`virtualPress`, read at the trigger's
// `pointerdown`), by session token. Such a press reads as a touch, which moves no focus, yet the popup focuses its input.
const virtualPresses = new Set<string>();

// The menus whose popup took a virtual press before their input's handle attached: that handle takes focus when it
// registers (a slow WebAssembly start can attach it a frame after the popup's).
const pendingVirtualFocus = new Set<string>();

function recordPress(menuKey: string | null | undefined, event: PointerEvent): void {
  if (!menuKey) {
    return;
  }
  if (isVirtualPointerEvent(event)) {
    virtualPresses.add(menuKey);
  } else {
    virtualPresses.delete(menuKey);
  }
}

// MenuFilterSubmenuRoot.tsx:198-237: the close key closes the submenu and returns to the parent. The port leaves first and
// reports after: a WebAssembly report closes and unmounts the popup within the call, and the focus manager returns focus
// to the trigger when focus is still inside the popup at its unmount. A close the consumer cancels leaves the submenu open
// with focus already back in the parent (Base UI leaves only after an uncanceled close).
function closeSubmenu(channel: TwinChannel, menuKey: string | null | undefined, event: KeyboardEvent, exit: () => void): void {
  const leaving: Delivery = { received: false };
  if (menuKey) {
    closingMenus.set(menuKey, leaving);
  }
  exit();
  const close = channel.report('OnSubmenuKey', { open: false, event: eventInfo(event) });
  // On WebAssembly the submenu can have closed by now.
  if (menuKey && closingMenus.get(menuKey) === leaving) {
    closingMenus.set(menuKey, close);
  }
  channel.whenLost(close, () => {
    if (menuKey && closingMenus.get(menuKey) === close) {
      closingMenus.delete(menuKey);
    }
  });
}

// The keys the Input keeps for its caret (the router's `edit`), which Base UI stops from reaching the popup
// (useMenuFilterKeyDown.ts:138-140); a submenu popup's close key ignores them.
const inputOwnedKeys = new WeakSet<KeyboardEvent>();

// MenuFilterSubmenuRoot.tsx:41-49, 172-207 (MNU-KEY-31..33): leaving a filterable submenu returns focus to the parent's
// input and highlights the submenu's trigger there; a plain parent gets the trigger focused. A close key that is also
// the parent's main-axis key then moves on in the parent from the trigger.
function exitSubmenu(trigger: HTMLElement, parentKey: string | null | undefined, parentOrientation: 'horizontal' | 'vertical', event: KeyboardEvent): void {
  const parent = parentKey ? owners.get(parentKey) : undefined;
  if (parent === undefined) {
    // A plain parent (MenuFilterSubmenuRoot.tsx:186-196, moveInParent): the trigger takes real focus, and a main-axis close
    // key moves on through the parent's list, whose handle sits on an ancestor of the trigger.
    trigger.focus({ preventScroll: true });
    if (isMainOrientationKey(event.key, parentOrientation)) {
      for (let element = trigger.parentElement; element !== null; element = element.parentElement) {
        if (moveListHighlightFrom(element, trigger, event)) {
          // `item?.focus()` at once, as Base UI's moveInParent does, so the closing submenu's return focus finds focus
          // already moved on in the parent and leaves it there.
          const next = element.querySelector<HTMLElement>('[data-highlighted]');
          if (next !== null && next !== trigger) {
            next.focus({ preventScroll: true });
          }
          break;
        }
      }
    }
    return;
  }
  refocusOwner(parent.input);
  highlightListItem(parent.input, trigger, event);
  if (isMainOrientationKey(event.key, parent.options().orientation ?? parentOrientation)) {
    moveListHighlightFrom(parent.input, trigger, event);
    // moveHighlightFrom.ts:30-41 (MNU-KEY-32): a step that would escape the list to its input keeps the trigger
    // highlighted. The list's own step clears the highlight there, so the trigger takes it back (one extra report pair).
    if (!parent.input.getAttribute('aria-activedescendant')) {
      highlightListItem(parent.input, trigger, event);
    }
  }
}

// MenuFilterList.tsx:91-100: the item of a popup whose `aria-controls` names the nested popup or list holding the target,
// looked up in the target's root, which is a shadow root when the nested popup is portaled into one.
function nestedPopupTrigger(popup: HTMLElement, target: Element): HTMLElement | null {
  const root = target.getRootNode() as Document | ShadowRoot;
  for (const item of popup.querySelectorAll<HTMLElement>('[aria-controls]')) {
    const id = item.getAttribute('aria-controls');
    const controlled = id ? root.getElementById(id) : null;
    if (controlled !== null && controlled.contains(target)) {
      return item;
    }
  }
  return null;
}

// isTypeableElement (floating-ui-react/utils): a key on a text field is the field's.
function isTypeable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit', 'reset', 'image', 'range', 'color', 'file'].includes(target.type)));
}

// isRefocusingOwner (filter-dropdown/utils/refocusOwner.ts): focus handlers that run during the call treat the move as a
// continuation, not the user's.
let refocusing = false;

function refocusOwner(owner: HTMLElement): void {
  refocusing = true;
  try {
    owner.focus({ preventScroll: true });
  } finally {
    refocusing = false;
  }
}

// Routes a key that landed elsewhere as the input's: a copy is dispatched on the input, and the original is prevented when
// the copy was.
function replayOnOwner(owner: HTMLInputElement, event: KeyboardEvent): void {
  const KeyboardEventConstructor = owner.ownerDocument.defaultView?.KeyboardEvent ?? KeyboardEvent;
  const replay = new KeyboardEventConstructor('keydown', {
    key: event.key,
    code: event.code,
    location: event.location,
    repeat: event.repeat,
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  if (!owner.dispatchEvent(replay)) {
    event.preventDefault();
  }
}

const HIGHLIGHTED = 'data-highlighted';

// The keys the list navigation moves the highlight with.
const NAVIGATION_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

const ARROW_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']);

// The Input (filter-dropdown/input/FilterDropdownInput.tsx; menu/input/MenuInput.tsx).
// The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): a part given another element by `Render` keeps its C#
// half and gets a new handle here. Numbered from one again, the new handle's edits passed for ones C# had run (`inputAck`), so
// the keys pressed before their items rendered were not kept. The inputs of the page number their edits from one line, as the
// composite numbers its acts (`actSequence`), so a handle numbers after the one it replaces.
let inputSeqs = 0;

// The texts no key typed.
const TEXT_INPUTS: ReadonlySet<string> = new Set(['insertText', 'insertFromPaste', 'insertFromDrop']);

function attachInput(input: HTMLInputElement, initial: MenuFilterOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let disposed = false;
  // EVT-19, KEY-31 (FilterDropdownInput.tsx:84-103): IME text is not committed until the composition ends.
  let composing = false;
  // The text and the selection that a composition behind the Clear, or behind keys that wait, began on, whose text is still to come.
  let composesBehind: { readonly text: string; readonly from: number; readonly to: number } | null = null;
  // STA-22 (FilterDropdownRoot.tsx:49-58): both seeded from a keyboard open on every open.
  let focusVisible = input.ownerDocument.activeElement === input || options.keyboardOpen === true;
  let keyboardModality = options.keyboardOpen === true;
  // C# renders the input without data-highlighted (MenuInputState.Highlighted starts false), so only a change is reported.
  let highlighted = false;
  let lastRevision = options.valueRevision ?? null;

  // The text the input last showed as the query: what it reported, or what C# wrote.
  let shownValue = hasEarlyInput(input) ? (options.value ?? '') : input.value;

  // MNU-STA-18 (FilterDropdownRoot.tsx:98-184): Base UI filters in the input's change event, so a navigation key always
  // moves through the items of the query typed before it. Here the query reaches C# and its filtered items render a round
  // trip later on Server; a key pressed in between acts at once on the items shown (issue 271: a user's key never waits for
  // the circuit), and when that query's render then removes the item the key highlighted, the key is lost
  // (menu.filter.spec.ts:1837 on CI, 2026-12-01). Each reported edit is numbered and C# echoes the number once the edit's
  // request has run and its items have rendered (`inputAck`). The navigation keys pressed before the echo are kept, and then
  // applied again from the query's reset, in order. ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's
  // filter": an Enter and a submenu's key wait for the echo, and every key behind them, as they ran the item from before.
  let seq = 0;
  let answered = 0;
  let actsAtEdit = 0;
  const pendingKeys: KeyboardEvent[] = [];
  // The highlight and the items the first of them met.
  let shownBefore: { readonly highlight: string | null; readonly items: readonly Element[] } | null = null;
  let keyHold: ChoiceHold | null = null;
  let stopWaitBound: (() => void) | null = null;
  const replays = new WeakSet<Event>();
  const listOf = (): FilterList | undefined => (options.menuKey ? lists.get(options.menuKey) : undefined);
  const awaitsItems = (): boolean => !channel.synchronous && !disposed && options.open === true && Math.max(options.inputAck ?? 0, answered) < seq;
  // The number of the last press on the Clear, whose text and items C# has still to send, and the revision of C#'s text it was made on.
  let clearSeq = 0;
  let clearedRevision: number | null = null;
  const awaitsClear = (): boolean => awaitsItems() && Math.max(options.inputAck ?? 0, answered) < clearSeq;
  // What waits comes ahead of a text that is being composed, and nothing can be written into that one.
  const isComposingBehind = (): boolean => !disposed && options.open === true && composesBehind !== null;
  const holdsKeys = (): boolean => awaitsItems() || isComposingBehind();
  // Whether a text that comes now goes behind what waits.
  const waitsBehind = (): boolean => awaitsClear() || isComposingBehind() || keysBehindChoice(input.ownerDocument) !== null;
  // Whether C# has still to say what the last edit left as the value; not for an edit the connection lost.
  let lostSeq = 0;
  // `first` is the number it had before it was sent again behind a press on the Clear.
  let lastEdit: { readonly value: string; readonly event: EventInfo; readonly first: number; delivery: Delivery } | null = null;
  let stopEditWatch = (): void => {};
  const awaitsValue = (): boolean => !channel.synchronous && options.open === true && Math.max(options.inputAck ?? 0, lostSeq) < seq;

  const stopBound = (): void => {
    stopWaitBound?.();
    stopWaitBound = null;
  };
  const dropKeys = (text = true): void => {
    stopBound();
    pendingKeys.length = 0;
    keyHold?.drop(text);
    keyHold = null;
  };
  // The connection can have taken the edit or the press: its items never come then, the keys are dropped, and the next ones do not wait.
  const boundWait = (): void => {
    stopBound();
    const edit = seq;
    stopWaitBound = channel.whenAnswering(() => {
      if (awaitsClear() && seq === clearSeq) {
        loseClear();
        return;
      }
      answered = Math.max(answered, edit);
      dropKeys();
    });
  };
  // Starts the wait of an Enter or a submenu's key, or of any key or text behind the Clear, whose bound runs from the press on.
  const holdFrom = (hold: (session: InteractionSession) => ChoiceHold, waits = awaitsItems): boolean => {
    const session = options.menuKey ? getSession(options.menuKey) : undefined;
    if (session === undefined || !waits()) {
      return false;
    }
    keyHold = hold(session);
    if (!awaitsClear() || stopWaitBound === null) {
      boundWait();
    }
    return true;
  };
  // `again` sends an edit the connection took once more (ADR 21, decision 4): C# makes each number once.
  const watchAnswer = (delivery: Delivery, again: () => Delivery): void => {
    const edit = seq;
    stopEditWatch();
    stopEditWatch = channel.whenUnanswered(delivery, () => {
      // The end of a composition sends its own text.
      if (!delivery.received && !composing) {
        // The keys behind the lost text are long past; the next ones wait for this one's items.
        dropKeys();
        answered = Math.min(answered, edit - 1);
        watchAnswer(again(), again);
        return;
      }
      // What C# last sent is older than this text: only a value it commits from now on is written.
      lostSeq = edit;
      lastRevision = options.valueRevision ?? null;
    });
  };
  const sendEdit = (value: string, event: EventInfo, first?: number): void => {
    seq = ++inputSeqs;
    actsAtEdit = listHighlightActs(input);
    // The new query resets what they highlighted.
    pendingKeys.length = 0;
    const change = { value, reason: value === '' ? 'input-clear' : 'input-change', seq, event, again: first };
    const edit = { value, event, first: first ?? seq, delivery: channel.report('OnValueChange', change) };
    lastEdit = edit;
    watchAnswer(edit.delivery, () => (edit.delivery = channel.report('OnValueChange', change, true)));
  };
  // The connection can have taken a letter typed ahead of the Clear too. Where the Clear has changed nothing, the input still shows it. It has a
  // new number, for which the keys wait. Behind a Clear that ran it would bring the text back: so it would where C# held an empty text already,
  // which a Clear it has answered (`cleared`) leaves as it is.
  const sendLostEdit = (cleared = false): void => {
    if (!disposed && options.open === true && seq === clearSeq && (options.valueRevision ?? null) === clearedRevision && lastEdit?.delivery.received === false && !composing && input.value === lastEdit.value) {
      if (cleared && (options.value ?? '') === '') {
        shownValue = input.value = '';
        return;
      }
      sendEdit(lastEdit.value, lastEdit.event, lastEdit.first);
      boundWait();
    }
  };
  // The answer to the Clear never comes. It typed nothing, so a text C# has sent since is the one it left; without one it has changed nothing.
  const loseClear = (): void => {
    stopEditWatch();
    answered = lostSeq = seq;
    if ((options.valueRevision ?? null) === clearedRevision) {
      lastRevision = clearedRevision;
    }
    writeValue();
    dropKeys();
    sendLostEdit();
  };
  // MNU-EVT-17: in Base UI the Clear empties the text and brings the items back in its click. On Server C# is asked to say when it has, also
  // where the application cancels it. Blazor hears of the click on the document, so the question goes behind it.
  const clears = (): void => {
    if (channel.synchronous || options.open !== true) {
      return;
    }
    if (!awaitsClear()) {
      clearedRevision = options.valueRevision ?? null;
    }
    // A press waits behind the keys that wait. A click without one, such as a script's, does not: it empties the text they would type into.
    dropKeys(false);
    const press = (clearSeq = seq = ++inputSeqs);
    actsAtEdit = listHighlightActs(input);
    boundWait();
    // An application that stops the click keeps it from both.
    const asked: Delivery = { received: false };
    stopEditWatch();
    stopEditWatch = channel.whenUnanswered(asked, loseClear);
    const ask = (): void => {
      if (!disposed) {
        channel.report('OnKeysWait', { seq: press }).onReceived = () => {
          asked.received = true;
        };
      }
    };
    (input.ownerDocument.defaultView ?? window).addEventListener('click', ask, { once: true });
  };
  // Behind the Clear every key waits that types, edits, moves the caret or acts on the list; an Escape and a Tab leave the menu. One that runs again
  // while a text is being composed behind it waits on, as a text does.
  const waitsForClear = (event: KeyboardEvent): boolean =>
    (awaitsClear() || isComposingBehind()) &&
    event.key !== 'Escape' &&
    event.key !== 'Tab' &&
    (behindEscapeKindOf(event) === 'keep' || ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)));
  // A text no key typed: behind the keys that wait already, or as the first of them.
  const holdText = (text: string): boolean => {
    const kept = keptTextOf(text);
    return keepBehindEscape(input.ownerDocument, [kept]) || holdFrom((session) => holdTextFrom(session, input, kept, holdsKeys), holdsKeys);
  };

  // FilterDropdownInput.tsx:45-53: an edit made while the popup animates out would land after the close reset the query,
  // so it is dropped; React's controlled input then shows the query again, which the port restores itself (MNU-STA-21).
  const commit = (event: Event): void => {
    if (options.open !== true) {
      if (input.value !== shownValue) {
        input.value = shownValue;
      }
      return;
    }
    const value = input.value;
    shownValue = value;
    sendEdit(value, eventInfo(event));
  };

  // ARIA-15 (MenuStore.ts:107-111, useMenuItemCommonProps.ts:63-68; design point 5 (c)): WebKit only, while the input has
  // focus, the item the composite's aria-activedescendant names is marked aria-selected="true".
  let selectedItem: Element | null = null;
  const syncSelected = (): void => {
    if (!platform.engine.webkit) {
      return;
    }
    const id = input.getAttribute('aria-activedescendant');
    const next = !disposed && id && input.ownerDocument.activeElement === input ? input.ownerDocument.getElementById(id) : null;
    if (next === selectedItem) {
      return;
    }
    selectedItem?.removeAttribute('aria-selected');
    next?.setAttribute('aria-selected', 'true');
    selectedItem = next;
  };

  const syncHighlighted = (): void => {
    const next = focusVisible && (!keyboardModality || !input.hasAttribute('aria-activedescendant'));
    if (next === highlighted) {
      return;
    }
    highlighted = next;
    input.toggleAttribute(HIGHLIGHTED, next);
    channel.report('OnHighlightedChange', { highlighted: next });
  };

  // C# -> JS (ADR 04 Amendments 2026-10-22, the Input/Field.Control precedent): a committed value is written when its
  // revision moves and the live text differs, which also re-asserts a controlled value the consumer did not apply. As in the
  // Combobox (`resolveCommittedValue`), a value from before the last edit is not written over it. That edit's answer brings the
  // value to write, whose revision can have come ahead of it.
  const writeValue = (): void => {
    const revision = options.valueRevision ?? null;
    if (revision === lastRevision || awaitsValue() || composesBehind !== null) {
      return;
    }
    lastRevision = revision;
    const value = options.value ?? '';
    shownValue = value;
    if (!composing && input.value !== value) {
      input.value = value;
    }
  };

  const controlledList = (): HTMLElement | null => {
    const id = input.getAttribute('aria-controls');
    return id ? input.ownerDocument.getElementById(id) : null;
  };
  // C# compares a text with those of the items. Until the list's handle has reported them the text stays noted as an early one, for which the keys wait.
  const staysEarly = (): boolean => hasEarlyInput(input) && listOf() === undefined && controlledList() !== null;

  const onInput = (event: Event): void => {
    if (staysEarly()) {
      return;
    }
    takeEarlyInput(input);
    // React's value tracker: an event that leaves the text as it was is no change. Firefox sends one after compositionend.
    if (composing || input.value === shownValue) {
      return;
    }
    commit(event);
  };
  const onCompositionStart = (): void => {
    // Some Android keyboards treat all typing as one composition.
    if (platform.os.android) {
      return;
    }
    composing = true;
    if (waitsBehind()) {
      const from = input.selectionStart ?? input.value.length;
      composesBehind = { text: input.value, from, to: input.selectionEnd ?? from };
    }
  };
  const onCompositionEnd = (event: Event): void => {
    if (!composing) {
      return;
    }
    composing = false;
    if (composesBehind !== null) {
      const { text, from, to } = composesBehind;
      composesBehind = null;
      const { data } = event as CompositionEvent;
      if (options.open === true && input.value === text.slice(0, from) + data + text.slice(to)) {
        input.value = text;
        input.setSelectionRange(from, to);
        writeValue();
        if (data !== '' && !holdText(data)) {
          insertText(input, data);
        }
        return;
      }
    }
    commit(event);
  };
  const onBeforeInput = (event: InputEvent): void => {
    // The browser puts a paste of several lines on the one line of an input.
    if (waitsBehind() && !event.isComposing && event.cancelable && event.data !== null && TEXT_INPUTS.has(event.inputType) && holdText(event.data.replace(/\r\n|[\r\n]/g, ' '))) {
      event.preventDefault();
    }
  };
  const onFocus = (event: FocusEvent): void => {
    focusVisible = true;
    // FilterDropdownInput.tsx:117-131 (MNU-FOC-14): a screen reader that followed aria-activedescendant put real focus on
    // the item, so focus coming back from an item is the user's, and the highlight no longer says where they are; the
    // module's own refocus and an "always" highlight keep it.
    const from = event.relatedTarget;
    const list = controlledList();
    if (!refocusing && options.autoHighlight !== 'always' && from instanceof Element && list !== null && list.contains(from) && from.closest('[role^="menuitem"]') !== null) {
      highlightListEdge(input, null, undefined);
    }
    syncHighlighted();
    syncSelected();
  };
  const onBlur = (): void => {
    focusVisible = false;
    syncHighlighted();
    syncSelected();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    keyboardModality = true;
    syncHighlighted();
    // A replayed key ends at the input: the popup's handlers and Blazor's, the consumer's onKeyDown among them, had the
    // original. (Stopped in the capture listener, it would not reach the input's own bubbling listeners either.)
    if (replays.has(event)) {
      event.stopPropagation();
    }
  };
  // KEY-22, KEY-24, KEY-25, KEY-26, KEY-29, KEY-30 (useMenuFilterKeyDown.ts:103-192): the router. A key the table gives to the
  // input (`edit`) or to no one (`ignore`) is marked before composite's reference handle runs, so it moves the caret, not
  // the highlight; `enter-list` highlights the list's edge, an `activate` key clicks the highlighted item, a `submenu` key
  // is dispatched on it, and `close` reports a focus-out.
  const onKeyDownCapture = (event: KeyboardEvent): void => {
    // MNU-ANI-09 (useMenuFilterKeyDown.ts:124-127): like a plain menu, keys are ignored while the popup animates out with
    // the input still focused; composite's reference handle would otherwise reopen the menu on a vertical arrow.
    if (options.open !== true) {
      skipListNavigation(event);
      return;
    }
    if (isKeyless(event)) {
      skipListNavigation(event);
      return;
    }
    // A replayed key is the router's and the list navigation's again, not the consumer's (it had the original).
    const replay = replays.has(event);
    if (!replay && (waitsForClear(event) || actsOnItem(event)) && holdFrom((session) => holdKeysFrom(session, event, holdsKeys), holdsKeys)) {
      return;
    }
    // Design point 6 (a): while C# holds the consumer's onKeyDown, it runs first and may veto the router and the list
    // navigation (Base UI's preventBaseUIHandler). On Server the point falls back to `run`.
    if (!replay && options.decidesKeyDown === true && isStopVerdict(channel.decide(NAVIGATE_POINT, event, 'run'))) {
      skipListNavigation(event);
      return;
    }
    if (!replay && awaitsItems() && navigatesItems(event)) {
      if (pendingKeys.length === 0) {
        shownBefore = { highlight: input.getAttribute('aria-activedescendant'), items: listOf()?.items() ?? [] };
      }
      pendingKeys.push(event);
    }
    const activeItem = activeItemOf();
    switch (actionOf(event, activeItem)) {
      case 'edit':
        inputOwnedKeys.add(event);
        skipListNavigation(event);
        // MNU-API-59, EVT-14: Base UI stops an editing key from reaching the popup's handlers; the port reports it before
        // Blazor dispatches it, so a filterable popup's consumer onkeydown skips it.
        if (options.reportsOwnedKeys === true) {
          channel.report('OnOwnedKey', { event: eventInfo(event) });
        }
        break;
      case 'ignore':
        skipListNavigation(event);
        break;
      // KEY-24 (:155-167): in a horizontal menu with nothing highlighted, ArrowDown highlights the first item and ArrowUp the
      // last, and the key is prevented only when an item was highlighted.
      case 'enter-list':
        skipListNavigation(event);
        if (highlightListEdge(input, event.key === 'ArrowDown' ? 'first' : 'last', event)) {
          event.preventDefault();
        }
        break;
      // KEY-25 (:173-176): Enter on a highlighted item clicks it, with the key's modifiers.
      case 'activate':
        skipListNavigation(event);
        event.preventDefault();
        dispatchClickWithModifiers(activeItem!, event);
        break;
      // KEY-29 (:161-169): the highlighted submenu trigger's own handlers decide, since opening depends on the item and on
      // both menus' orientations, so the key is dispatched on it.
      case 'submenu': {
        skipListNavigation(event);
        event.preventDefault();
        const KeyboardEventConstructor = input.ownerDocument.defaultView?.KeyboardEvent ?? KeyboardEvent;
        activeItem!.dispatchEvent(new KeyboardEventConstructor(event.type, event));
        break;
      }
      // KEY-26 (:179-192): Shift+Tab closes with focus-out; C# requests the close and the focus manager returns focus.
      case 'close': {
        skipListNavigation(event);
        event.preventDefault();
        const session = options.menuKey ? getSession(options.menuKey) : undefined;
        const report = () => channel.report('OnFocusOut', { event: eventInfo(event) });
        if (session === undefined) {
          report();
          break;
        }
        // ADR 04 Amendments 2026-12-26, "the keys behind a Shift+Tab out of a list": the input has the focus until C# has answered.
        requestListClose(session, channel, 'focus-out', report);
        if (isSessionCloseInFlight(session)) {
          holdKeysBehindReturn(session, () => isSessionCloseInFlight(session), () => true);
        }
        break;
      }
      default:
        break;
    }
  };
  // Whether the last edit has left no item highlighted, which the page shows only once C# has answered it: neither the query nor
  // the user has highlighted one since.
  const isHighlightReset = (): boolean => awaitsItems() && listOf()?.autoHighlights() !== true && listHighlightActs(input) === actsAtEdit;
  const activeItemOf = (): HTMLElement | null => {
    const activeId = input.getAttribute('aria-activedescendant');
    return activeId && !isHighlightReset() ? input.ownerDocument.getElementById(activeId) : null;
  };
  const actionOf = (event: KeyboardEvent, activeItem: HTMLElement | null): MenuFilterKeyAction =>
    getMenuFilterKeyAction(event, {
      orientation: options.orientation ?? 'vertical',
      rtl: options.rtl === true,
      hasActiveItem: activeItem !== null,
      activeItemOpensSubmenu: activeItem?.hasAttribute('aria-haspopup') ?? false,
      hasValue: input.value !== '',
    });
  // Whether the key moves the highlight through the items: the list navigation's keys and `enter-list`, not the keys the
  // input keeps for its caret, Enter (it presses the item the user sees) or a submenu's key.
  const navigatesItems = (event: KeyboardEvent): boolean => {
    if (!NAVIGATION_KEYS.has(event.key)) {
      return false;
    }
    const action = actionOf(event, activeItemOf());
    return action === 'navigate' || action === 'enter-list';
  };
  // Whether the key acts on the highlighted item: Enter, and an arrow across the list's axis, which opens the item's submenu or
  // closes its own, or moves the caret where the item has none. With none highlighted, and in a list without submenus, the arrow
  // is the caret's or the menu's.
  const actsOnItem = (event: KeyboardEvent): boolean =>
    event.which !== 229 &&
    (event.key === 'Enter' ||
      (ARROW_KEYS.has(event.key) &&
        !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) &&
        !isMainOrientationKey(event.key, options.orientation ?? 'vertical') &&
        listOf()?.hasSubmenus() === true &&
        !isHighlightReset() &&
        !(options.orientation === 'horizontal' && navigatesItems(event))));
  // Once C# has echoed the last edit, the kept keys run again from the query's reset, in order, each as a fresh keydown on the
  // input: Base UI's query resets the highlight before the key. Their highlight stands where that gives the same.
  const reconcileKeys = (): void => {
    if (pendingKeys.length === 0 || awaitsItems()) {
      return;
    }
    const keys = pendingKeys.splice(0);
    // MNU-STA-20 first: Base UI handles the item change in the commit that filtered the items, before the key. A busy
    // server flushes the query's render and this echo in one frame, which the page handles in one task; the List's
    // observer would then deliver the item change after the replay, judge the replay's highlight by the items it replaced
    // and clear it (CI's browser-server run of 2026-12-01, menu.filter.spec.ts:180). Its pending records are handled now.
    const list = listOf();
    list?.handleItemChanges();
    const items = list?.items() ?? [];
    const first = list?.autoHighlights() === true && items.length > 0;
    const activeId = input.getAttribute('aria-activedescendant');
    const shown = activeId !== null && input.ownerDocument.getElementById(activeId) !== null;
    if (shown && !first && shownBefore?.highlight === null && items.length === shownBefore.items.length && items.every((item, index) => item === shownBefore?.items[index])) {
      return;
    }
    highlightListEdge(input, first ? 'first' : null, undefined);
    const KeyboardEventConstructor = input.ownerDocument.defaultView?.KeyboardEvent ?? KeyboardEvent;
    for (const event of keys) {
      const replay = new KeyboardEventConstructor('keydown', {
        key: event.key,
        code: event.code,
        location: event.location,
        repeat: event.repeat,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      replays.add(replay);
      runAheadOfHeldKeys(replay);
      input.dispatchEvent(replay);
    }
  };
  const onPointer = (): void => {
    keyboardModality = false;
    syncHighlighted();
  };
  // ADR 04 :504: composite writes aria-activedescendant on its reference, the Input; the focus ring follows it.
  const observer = new MutationObserver(() => {
    syncHighlighted();
    syncSelected();
  });
  observer.observe(input, { attributes: true, attributeFilter: ['aria-activedescendant'] });

  input.addEventListener('beforeinput', onBeforeInput);
  input.addEventListener('input', onInput);
  input.addEventListener('compositionstart', onCompositionStart);
  input.addEventListener('compositionend', onCompositionEnd);
  input.addEventListener('focus', onFocus);
  input.addEventListener('blur', onBlur);
  input.addEventListener('keydown', onKeyDownCapture, true);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('pointerdown', onPointer);
  input.addEventListener('mouseenter', onPointer);
  const ownerKey = options.menuKey ?? null;
  // ADR 04 Amendments 2026-12-25, "the keys in a menu's filter before its script": the keys that wait for this handle wait for the report of the
  // text typed before it too.
  const reportEarlyText = (): void => {
    if (hasEarlyInput(input)) {
      queueMicrotask(() => {
        const event = disposed || staysEarly() ? null : takeEarlyInput(input);
        if (event !== null) {
          onInput(event);
        }
      });
    }
  };
  const owner: FocusOwner = { input, options: () => options, endKeyboardModality: onPointer, reportEarlyText, clears };
  if (ownerKey !== null) {
    owners.set(ownerKey, owner);
    // MNU-PTR-19: a virtual press the popup took before this handle attached focuses the input now.
    if (pendingVirtualFocus.delete(ownerKey) && options.open === true) {
      refocusOwner(input);
    }
  }
  const removeKeyHold = setOwnKeyHold(input, () => false);
  reportEarlyText();
  syncHighlighted();
  // MNU-A11Y-02 (MenuInput.tsx:32-55): the mount-time check; focus and aria-activedescendant can both precede the handle.
  syncSelected();

  return {
    update(optionsJson: string): void {
      if (disposed) {
        return;
      }
      const wasOpen = options.open === true;
      const awaitedClear = awaitsClear();
      const wasKeyboardOpen = options.keyboardOpen === true;
      options = parseOptions<MenuFilterOptions>(optionsJson);
      // FilterDropdownRoot.tsx:60-68: both follow a change of the keyboard open too, as when a key moves an open menu to another trigger.
      if (options.open === true && (!wasOpen || (options.keyboardOpen === true) !== wasKeyboardOpen)) {
        focusVisible = input.ownerDocument.activeElement === input || options.keyboardOpen === true;
        keyboardModality = options.keyboardOpen === true;
      }
      if (!awaitsValue()) {
        stopEditWatch();
      }
      writeValue();
      syncHighlighted();
      if (options.open !== true) {
        dropKeys();
        // The close has reset the text and the items. A kept popup's next opening waits for no edit of this one.
        answered = lostSeq = seq;
      } else if (!awaitsItems()) {
        stopBound();
        if (awaitedClear) {
          // C# took what came before the Clear first, and the page hears of that behind this packet.
          queueMicrotask(() => sendLostEdit(true));
        }
        resolveListItems(input);
        reconcileKeys();
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stopEditWatch();
      dropKeys();
      removeKeyHold();
      observer.disconnect();
      syncSelected();
      input.removeEventListener('beforeinput', onBeforeInput);
      input.removeEventListener('input', onInput);
      input.removeEventListener('compositionstart', onCompositionStart);
      input.removeEventListener('compositionend', onCompositionEnd);
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('keydown', onKeyDownCapture, true);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('pointerdown', onPointer);
      input.removeEventListener('mouseenter', onPointer);
      if (ownerKey !== null && owners.get(ownerKey) === owner) {
        owners.delete(ownerKey);
      }
    },
  };
}

// The List's item texts (design point 2 (b′), settled by the orchestrator 2026-11-11): C# names the items it has no label
// for, and the List reports what each renders, as useFilterDropdownItem.ts:100-140 reads it (`textContent`, empty when the
// item renders none). Only a changed text is reported; an id the list does not render is skipped, so a filtered-out item
// keeps the text C# cached. A mutation under the list re-reads the named items (an item's text can change without C#).
function attachList(list: HTMLElement, initial: MenuFilterOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let disposed = false;
  const reported = new Map<string, string>();

  const reportTexts = (): void => {
    const ids: string[] = [];
    const texts: string[] = [];
    for (const id of options.textIds ?? []) {
      const item = list.ownerDocument.getElementById(id);
      if (item === null || !list.contains(item)) {
        continue;
      }
      const text = item.textContent ?? '';
      if (reported.get(id) !== text) {
        reported.set(id, text);
        ids.push(id);
        texts.push(text);
      }
    }
    if (ids.length > 0) {
      channel.report('OnTexts', { ids, texts });
    }
  };

  // PTR-20 (useMenuItemCommonProps.ts:12-14, 84): under virtual focus pressing an item keeps focus on the input. The
  // list's own background is not an item: a scrollbar press may focus the list, which the Popup's refocus handles.
  const onMouseDown = (event: MouseEvent): void => {
    const target = event.target;
    const item = target instanceof Element ? target.closest('[role^="menuitem"]') : null;
    if (item !== null && list.contains(item)) {
      event.preventDefault();
    }
  };

  const ownerOf = (): HTMLInputElement | undefined => (options.menuKey ? owners.get(options.menuKey)?.input : undefined);

  // FilterDropdownList.tsx:33-43: a press on the list's own content (its background, a group, a group label) focuses the
  // list; focus that came from the input goes back to it.
  const onFocus = (event: FocusEvent): void => {
    const owner = ownerOf();
    if (owner !== undefined && event.relatedTarget === owner && event.target === list) {
      refocusOwner(owner);
    }
  };

  // KEY-22 (MenuFilterList.tsx:43-80): real focus inside the list while the input owns the keyboard (a screen reader
  // following aria-activedescendant focuses the item) goes back to the input, and the key is replayed there, so it is
  // routed as the input's; the list's own handles skip the original. A key an item already acted on stays the item's.
  const onKeyDown = (event: KeyboardEvent): void => {
    const owner = ownerOf();
    const target = event.target;
    if (owner === undefined || event.defaultPrevented || !(target instanceof Node) || !list.contains(target)) {
      return;
    }
    if (owner.ownerDocument.activeElement === owner) {
      return;
    }
    skipListNavigation(event);
    refocusOwner(owner);
    replayOnOwner(owner, event);
  };

  // STA-20 (FilterDropdownRoot.tsx:109-125, MenuFilterList.tsx:101-117): a positional highlight must not silently move to
  // another item. When the item set changes and a different item now holds the highlighted index, the highlight goes to the
  // first item under the automatic highlight, else it is cleared; an item set that leaves the highlighted item in place
  // keeps it.
  let previousItems: Element[] | null = null;
  let hasSubmenus = false;
  const itemsOf = (): Element[] => {
    const items = Array.from(list.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'));
    hasSubmenus ||= items.some((item) => item.hasAttribute('aria-haspopup'));
    return items;
  };
  // FilterDropdownRoot.tsx:89-90: from the query the input holds now.
  const autoHighlights = (): boolean => options.autoHighlight === 'always' || (options.autoHighlight === 'true' && (ownerOf()?.value ?? '').trim() !== '');
  const onItemsChange = (): void => {
    const items = itemsOf();
    const previous = previousItems;
    previousItems = items;
    if (previous === null || (previous.length === items.length && items.every((item, index) => item === previous[index]))) {
      return;
    }
    const owner = ownerOf();
    if (owner === undefined) {
      return;
    }
    const activeId = owner.getAttribute('aria-activedescendant');
    const active = activeId ? owner.ownerDocument.getElementById(activeId) : null;
    const activeIndex = active === null ? -1 : previous.indexOf(active);
    if (activeIndex !== -1 && items[activeIndex] === previous[activeIndex]) {
      return;
    }
    const autoHighlight = autoHighlights();
    if (activeIndex === -1 && !autoHighlight) {
      return;
    }
    highlightListEdge(owner, autoHighlight && items.length > 0 ? 'first' : null, undefined);
  };

  const onMutations = (): void => {
    reportTexts();
    onItemsChange();
  };
  const observer = new MutationObserver(onMutations);
  observer.observe(list, { subtree: true, childList: true, characterData: true });
  previousItems = itemsOf();
  // The Input's replay of a navigation key handles the records the observer holds first (`FilterList`); taken here,
  // they are not delivered again.
  const handleItemChanges = (): void => {
    if (!disposed && observer.takeRecords().length > 0) {
      onMutations();
    }
  };
  const listKey = options.menuKey ?? null;
  const known: FilterList = { handleItemChanges, items: itemsOf, autoHighlights, hasSubmenus: () => hasSubmenus };
  if (listKey !== null) {
    lists.set(listKey, known);
  }
  // FilterDropdownList.tsx:45-50 (MNU-STA-22): a pointer moving or pressing on the list ends the keyboard modality, so the
  // input shows its own highlight again while it has visible focus.
  const onPointer = (): void => {
    const owner = options.menuKey ? owners.get(options.menuKey) : undefined;
    owner?.endKeyboardModality();
  };
  list.addEventListener('mousedown', onMouseDown);
  list.addEventListener('focus', onFocus);
  list.addEventListener('keydown', onKeyDown);
  list.addEventListener('pointermove', onPointer);
  list.addEventListener('pointerdown', onPointer);
  reportTexts();
  if (listKey !== null) {
    owners.get(listKey)?.reportEarlyText();
  }

  return {
    update(optionsJson: string): void {
      if (disposed) {
        return;
      }
      options = parseOptions<MenuFilterOptions>(optionsJson);
      reportTexts();
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      observer.disconnect();
      if (listKey !== null && lists.get(listKey) === known) {
        lists.delete(listKey);
      }
      list.removeEventListener('mousedown', onMouseDown);
      list.removeEventListener('focus', onFocus);
      list.removeEventListener('keydown', onKeyDown);
      list.removeEventListener('pointermove', onPointer);
      list.removeEventListener('pointerdown', onPointer);
    },
  };
}

// The Clear (FilterDropdownClear.tsx:46-58, MNU-PTR-21): a press does not take focus from the input, and a click returns
// focus to it.
function attachClear(clear: HTMLElement, initial: MenuFilterOptions): TwinHandle {
  let options = initial;
  let disposed = false;

  const onMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };
  const onClick = (): void => {
    const owner = options.menuKey ? owners.get(options.menuKey) : undefined;
    if (owner !== undefined) {
      owner.clears();
      refocusOwner(owner.input);
    }
  };

  clear.addEventListener('mousedown', onMouseDown);
  clear.addEventListener('click', onClick);

  return {
    update(optionsJson: string): void {
      if (!disposed) {
        options = parseOptions<MenuFilterOptions>(optionsJson);
      }
    },
    dispose(): void {
      if (!disposed) {
        disposed = true;
        clear.removeEventListener('mousedown', onMouseDown);
        clear.removeEventListener('click', onClick);
      }
    },
  };
}

// The Trigger (MenuFilterDropdown.tsx:124-150, MNU-KEY-28): while the popup is open the input holds real focus, so the
// vertical arrows typed on the trigger move to the input and run there, a typed character's default action follows focus
// into the input, and the cross-axis arrows are left out of the list navigation (they drive submenus). The trigger's own
// list handle skips each key it relays. Off in a menubar, whose trigger keys move between triggers (MBR-KEY-14).
function attachTrigger(trigger: HTMLElement, initial: MenuFilterOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let disposed = false;

  const onKeyDown = (event: KeyboardEvent): void => {
    const owner = options.menuKey ? owners.get(options.menuKey) : undefined;
    // MNU-KEY-28's note of 2026-12-17: every trigger of the menu reads the same open state, and it changes with the commit.
    // This trigger's own options follow its render, a round trip later on Server, and an inactive trigger has no render.
    // A press before the key has closed it: on Server the menu is open until C# has answered.
    const isOpen = (getCommittedOpen(options.menuKey) ?? options.open === true) && !isClosingAt(trigger);
    if (!isOpen || options.inBar === true || owner === undefined || isKeyless(event)) {
      return;
    }
    // Design point 6 (a): the consumer's onKeyDown may keep the key on the trigger (MenuFilterDropdown.tsx:131-150 runs
    // after the consumer's handler, which preventBaseUIHandler() skips).
    const relays = event.key === 'ArrowUp' || event.key === 'ArrowDown' || (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey);
    if (relays && options.decidesKeyDown === true && isStopVerdict(channel.decide(NAVIGATE_POINT, event, 'run'))) {
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      skipListNavigation(event);
      event.preventDefault();
      refocusOwner(owner.input);
      replayOnOwner(owner.input, event);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      skipListNavigation(event);
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      refocusOwner(owner.input);
    }
  };

  const onPointerDown = (event: PointerEvent): void => recordPress(options.menuKey, event);

  // Capture, so the key is marked before the trigger's own handles run.
  trigger.addEventListener('keydown', onKeyDown, true);
  trigger.addEventListener('pointerdown', onPointerDown, true);

  return {
    update(optionsJson: string): void {
      if (!disposed) {
        options = parseOptions<MenuFilterOptions>(optionsJson);
      }
    },
    dispose(): void {
      if (!disposed) {
        disposed = true;
        trigger.removeEventListener('keydown', onKeyDown, true);
        trigger.removeEventListener('pointerdown', onPointerDown, true);
      }
    },
  };
}

// A filterable submenu's trigger (MenuFilterSubmenuRoot.tsx:240-276, MNU-KEY-29, KEY-31..33): the parent's cross-axis open
// key opens the submenu through the list-navigation reason, after clearing the parent's highlight (handleSubmenuEnter), or
// re-enters an open one; the submenu's close key closes it and returns to the parent. A key of an IME composition is the
// input's (MNU-EVT-19). The key reaches the trigger re-dispatched by the parent's router, or on its real focus in a plain
// parent; the trigger's own list handles skip it.
function attachSubmenuTrigger(trigger: HTMLElement, initial: MenuFilterOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let disposed = false;
  const isClosing = (): boolean => isSubmenuClosing(options.menuKey);
  const isOpen = (): boolean => options.open === true && !isClosing();
  // Whether the key goes back into the submenu or opens it anew, only C#'s answer to the close before it says.
  const waitsForClose = (event: KeyboardEvent): boolean => {
    const menuKey = options.menuKey ?? '';
    const close = closingMenus.get(menuKey);
    // The focus is in the parent, on the trigger or in the filter.
    const session = getSession(options.parentKey ?? '') ?? getSession(menuKey);
    if (close === undefined || close.received || session === undefined) {
      return false;
    }
    holdKeysFrom(session, event, () => !disposed && !close.received && closingMenus.get(menuKey) === close);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    const parent = options.parentKey ? owners.get(options.parentKey) : undefined;
    // Its own direction (MenuFilterSubmenuRoot.tsx:157): a plain parent has no input that says one.
    const rtl = options.rtl === true;
    const parentOrientation = options.parentOrientation ?? 'vertical';
    if (isOpen() && isCrossOrientationCloseKey(event.key, options.orientation ?? 'vertical', rtl, false)) {
      skipListNavigation(event);
      event.preventDefault();
      event.stopPropagation();
      closeSubmenu(channel, options.menuKey, event, () => exitSubmenu(trigger, options.parentKey, parentOrientation, event));
      return;
    }
    if (!isCrossOrientationOpenKey(event.key, parentOrientation, rtl)) {
      return;
    }
    if (waitsForClose(event)) {
      return;
    }
    skipListNavigation(event);
    event.preventDefault();
    event.stopPropagation();
    if (parent !== undefined) {
      highlightListEdge(parent.input, null, event);
    }
    if (isOpen()) {
      const own = options.menuKey ? owners.get(options.menuKey) : undefined;
      if (own !== undefined) {
        refocusOwner(own.input);
      }
      return;
    }
    const request = channel.report('OnSubmenuKey', { open: true, event: eventInfo(event) });
    const session = options.menuKey ? getSession(options.menuKey) : undefined;
    if (session !== undefined) {
      const hold = holdKeysBehindSubmenuOpen(session, trigger, () => !request.received, () => trigger.hasAttribute('data-popup-open'));
      channel.whenLost(request, hold.drop);
    }
  };

  // useMenuFilterSubmenuTrigger.ts:66-75 (MNU-PTR-22): a plain parent moves real focus to the item the pointer crosses.
  // While the submenu is open and its input held focus, focus goes straight back, so crossing the trigger does not
  // interrupt typing; the trigger's own focus handlers do not run.
  const onFocus = (event: FocusEvent): void => {
    const own = options.menuKey ? owners.get(options.menuKey) : undefined;
    if (own !== undefined && isOpen() && event.relatedTarget === own.input) {
      event.stopImmediatePropagation();
      refocusOwner(own.input);
    }
  };

  // useMenuFilterSubmenuTrigger.ts:46-56 (MNU-FOC-15): a click on the trigger of an open submenu enters it, focusing its
  // input, from the keyboard (a click with no detail and no press) or from a mouse when a trigger press opened it.
  let pressType = '';
  const onPointerDown = (event: PointerEvent): void => {
    pressType = event.pointerType || 'mouse';
    recordPress(options.menuKey, event);
  };
  const onClick = (event: MouseEvent): void => {
    const type = pressType !== '' ? pressType : event.detail === 0 ? 'keyboard' : 'mouse';
    pressType = '';
    const own = options.menuKey ? owners.get(options.menuKey) : undefined;
    if (own !== undefined && isOpen() && (type === 'keyboard' || (type === 'mouse' && options.reason === 'trigger-press'))) {
      refocusOwner(own.input);
    }
  };

  trigger.addEventListener('keydown', onKeyDown, true);
  trigger.addEventListener('focus', onFocus, true);
  trigger.addEventListener('pointerdown', onPointerDown, true);
  trigger.addEventListener('click', onClick);
  const register = (): void => {
    if (options.menuKey) {
      submenuTriggers.set(options.menuKey, trigger);
    }
  };
  const unregister = (): void => {
    if (options.menuKey && submenuTriggers.get(options.menuKey) === trigger) {
      submenuTriggers.delete(options.menuKey);
    }
  };
  register();
  const stopHolding = noteFieldSubmenuTrigger(trigger);
  const stopListening = noteFilterTriggerListens(trigger, isClosing);

  return {
    update(optionsJson: string): void {
      if (!disposed) {
        unregister();
        const wasOpen = options.open === true;
        options = parseOptions<MenuFilterOptions>(optionsJson);
        // C# confirmed the close, or opened the submenu again.
        if (options.menuKey && (options.open !== true || !wasOpen)) {
          closingMenus.delete(options.menuKey);
        }
        register();
        // MenuFilterSubmenuRoot.tsx:95-102 (MNU-KEY-29): any keyboard open clears the parent's highlight, a keyboard click
        // with no event (reason none); the open key's own clear in onKeyDown already carried its keydown.
        if (!wasOpen && options.open === true && options.keyboardOpen === true) {
          const parent = options.parentKey ? owners.get(options.parentKey) : undefined;
          if (parent !== undefined) {
            highlightListEdge(parent.input, null, undefined);
          }
        }
      }
    },
    dispose(): void {
      if (!disposed) {
        disposed = true;
        stopListening();
        stopHolding();
        if (options.menuKey && submenuTriggers.get(options.menuKey) === trigger) {
          closingMenus.delete(options.menuKey);
        }
        unregister();
        trigger.removeEventListener('keydown', onKeyDown, true);
        trigger.removeEventListener('focus', onFocus, true);
        trigger.removeEventListener('pointerdown', onPointerDown, true);
        trigger.removeEventListener('click', onClick);
      }
    },
  };
}

// The Popup (useMenuFilterPopup.ts): the input holds real focus while the menu filters. A press on the popup's own
// background keeps it there (PTR-22); a mouse moving over the popup returns it to the input when it is outside the popup
// (FOC-14); focus landing on the popup itself, the focus manager's fallback, moves on to the input; and the cross-axis
// close key on another control returns focus to the input (KEY-33). A nested popup is portaled outside this one in the
// DOM, so its events never reach this handle.
function attachPopup(popup: HTMLElement, initial: MenuFilterOptions, channel: TwinChannel): TwinHandle {
  let options = initial;
  let disposed = false;
  // A tap fires compatibility mouse events, which must not focus the input and raise the on-screen keyboard.
  let pointerType = 'mouse';
  // useMenuFilterPopup.ts:25-28: focus that entered a nested popup by keyboard or click stays there while the pointer
  // crosses this popup; focus that merely followed the pointer in (a refocus) follows it back out. The nested popup is
  // portaled outside this one, so its focus is seen on the document, where every other popup's is too: a plain parent menu
  // takes the focus as the pointer leaves its item for this popup.
  let nestedFocus: Element | null = null;

  const ownerOf = (): FocusOwner | undefined => (options.menuKey ? owners.get(options.menuKey) : undefined);

  const onMouseDown = (event: MouseEvent): void => {
    if (event.target === popup) {
      event.preventDefault();
    }
  };
  const trackPointerType = (event: PointerEvent): void => {
    pointerType = event.pointerType || 'mouse';
  };
  // useMenuFilterPopup.ts:50-95: a nested popup's focus stays unless the pointer entered one of this popup's submenu
  // triggers, and not from inside that trigger.
  const restoreInputFocus = (event: MouseEvent, enteredTrigger: boolean): void => {
    const owner = ownerOf();
    if (options.open !== true || owner === undefined) {
      return;
    }
    const active = popup.ownerDocument.activeElement;
    if (active === owner.input || (active !== null && popup.contains(active))) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const submenuTrigger = target?.closest('[aria-haspopup]') ?? null;
    const triggerInPopup = submenuTrigger !== null && popup.contains(submenuTrigger) ? submenuTrigger : null;
    if (nestedFocus !== null && !(enteredTrigger && triggerInPopup !== null)) {
      return;
    }
    if (enteredTrigger && triggerInPopup !== null && event.relatedTarget instanceof Node && triggerInPopup.contains(event.relatedTarget)) {
      return;
    }
    refocusOwner(owner.input);
  };
  const onMouseMove = (event: MouseEvent): void => {
    if (pointerType === 'mouse') {
      restoreInputFocus(event, false);
    }
  };
  const onMouseOver = (event: MouseEvent): void => {
    if (pointerType === 'mouse' && nestedFocus !== null) {
      restoreInputFocus(event, true);
    }
  };
  const onDocumentFocusIn = (event: FocusEvent): void => {
    const owner = ownerOf();
    const target = event.target;
    if (owner !== undefined && target === owner.input) {
      nestedFocus = null;
    } else if (target instanceof Element && !popup.contains(target) && !refocusing) {
      const session = options.menuKey ? getSession(options.menuKey) : undefined;
      if (session !== undefined && isInNestedPopup(session, target)) {
        nestedFocus = target;
      }
    }
  };
  const onFocusIn = (event: FocusEvent): void => {
    const owner = ownerOf();
    if (options.open === true && owner !== undefined && event.target === popup) {
      refocusOwner(owner.input);
    }
  };
  // A screen reader's press opened the menu: once the focus manager's initial focus has run (none, for a touch), the input
  // takes focus, as a keyboard open's would.
  const focusAfterVirtualPress = (): void => {
    if (!options.menuKey || !virtualPresses.delete(options.menuKey)) {
      return;
    }
    const menuKey = options.menuKey;
    requestAnimationFrame(() => {
      if (disposed || options.open !== true) {
        return;
      }
      const owner = ownerOf();
      if (owner !== undefined) {
        refocusOwner(owner.input);
      } else {
        pendingVirtualFocus.add(menuKey);
      }
    });
  };
  if (options.open === true) {
    focusAfterVirtualPress();
  }

  // useVirtualFocusParentHandoff.ts (MNU-KEY-29, FOC-15): a plain submenu of a filterable parent. The parent keeps real
  // focus on its input, so its trigger never blurs: real focus entering this popup clears the parent's highlight, and a
  // close by a key (list-navigation, escape-key) highlights the trigger there again; focus left inside the closing popup
  // goes back to the parent's input.
  let handoffTrigger: HTMLElement | null = null;
  const parentOwner = (): FocusOwner | undefined => (options.parentKey ? owners.get(options.parentKey) : undefined);
  const findHandoffTrigger = (): HTMLElement | null => {
    const root = popup.getRootNode() as Document | ShadowRoot;
    for (const item of popup.ownerDocument.querySelectorAll<HTMLElement>('[aria-haspopup][aria-controls]')) {
      const id = item.getAttribute('aria-controls');
      const controlled = id && !popup.contains(item) ? root.getElementById(id) : null;
      if (controlled !== null && (controlled === popup || popup.contains(controlled))) {
        return item;
      }
    }
    return null;
  };
  const onHandoffFocusIn = (): void => {
    // The trigger names this popup in `aria-controls` once it rendered open, which can follow this popup's own update.
    if (options.handoff === true) {
      handoffTrigger ??= findHandoffTrigger();
    }
    const parent = parentOwner();
    if (options.handoff === true && parent !== undefined && parent.input.hasAttribute('aria-activedescendant')) {
      highlightListEdge(parent.input, null, undefined);
    }
  };
  // The close's reason when the update brings it; a popup that unmounts with its close sends none, so the last key
  // pressed inside it tells a keyboard close (Escape, or the popup's cross-axis close key) from a pointer one.
  let keyClose = false;
  const onHandoffKeyDown = (event: KeyboardEvent): void => {
    const orientation = popup.getAttribute('aria-orientation') === 'horizontal' ? 'horizontal' : 'vertical';
    keyClose = event.key === 'Escape' || isCrossOrientationCloseKey(event.key, orientation, options.rtl === true, false);
  };
  const onHandoffPointer = (): void => {
    keyClose = false;
  };
  // useVirtualFocusParentHandoff.ts:28-30, MenuFilterSubmenuRoot.tsx:181-184 (MNU-DIS-06): a parent that closes too gets
  // neither focus nor a highlight back. An item press always closes the whole menu; on Server the parent's own update can
  // follow this popup's, so its reason settles that case.
  const openParent = (reason: string | null | undefined): FocusOwner | undefined => {
    const parent = parentOwner();
    return parent !== undefined && parent.options().open === true && reason !== 'item-press' ? parent : undefined;
  };
  const closeHandoff = (reason: string | null | undefined): void => {
    const trigger = handoffTrigger ?? findHandoffTrigger();
    const byKey = reason === 'list-navigation' || reason === 'escape-key' || ((reason === null || reason === undefined) && keyClose);
    handoffTrigger = null;
    keyClose = false;
    queueMicrotask(() => {
      const parent = openParent(reason);
      if (parent === undefined) {
        return;
      }
      if (focusLeftBehind()) {
        refocusOwner(parent.input);
      }
      if (byKey && trigger !== null && trigger.isConnected && !parent.input.hasAttribute('aria-activedescendant')) {
        highlightListItem(parent.input, trigger, undefined);
      }
    });
  };
  // MenuFilterSubmenuRoot.tsx:160-180 (MNU-FOC-14, EVT-07): the closing popup's return focus goes to the parent's input
  // only when focus was left behind, inside the popup or on the body; focus the user moved elsewhere is respected.
  function focusLeftBehind(): boolean {
    const active = popup.ownerDocument.activeElement;
    return active === null || active === popup.ownerDocument.body || (popup.isConnected && popup.contains(active));
  }
  const returnOnClose = (): void => {
    const reason = options.reason;
    queueMicrotask(() => {
      const parent = openParent(reason);
      if (parent !== undefined && focusLeftBehind()) {
        refocusOwner(parent.input);
      }
    });
  };
  const syncHandoff = (wasOpen: boolean): void => {
    if (options.submenu === true && wasOpen && options.open !== true) {
      returnOnClose();
    }
    if (options.handoff !== true) {
      return;
    }
    if (options.open === true) {
      handoffTrigger ??= findHandoffTrigger();
    } else if (wasOpen) {
      closeHandoff(options.reason);
    }
  };

  // MenuFilterList.tsx:43-73 (MNU-KEY-32; the Menu audit's F9, 2026-12-01): a plain submenu that closes on this menu's
  // main-axis key returns focus to the input and lets the key through, and this menu moves on from its trigger in the same
  // dispatch, keeping the key from its own list navigation, which lost its place while the submenu held focus; a step that
  // would escape the list moves nothing (moveHighlightFrom.ts), and the submenu's return gives the trigger the highlight
  // back. The nested list's close focuses its return element, this input, inside its keydown (composite.ts) and then hands
  // the key to this menu's list: the input's focus in that dispatch is where this menu steps from the trigger and marks the
  // key as handled, so the hand-over moves nothing.
  const onDocumentKeyDown = (event: KeyboardEvent): void => {
    const owner = ownerOf();
    // The key's own target, inside a shadow root the nested popup is portaled into (the document sees its host).
    const origin = event.composedPath()[0];
    const target = origin instanceof Element ? origin : null;
    if (owner === undefined || options.open !== true || target === null || popup.contains(target) || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (!isMainOrientationKey(event.key, owner.options().orientation ?? 'vertical')) {
      return;
    }
    const trigger = nestedPopupTrigger(popup, target);
    if (trigger === null) {
      return;
    }
    const nestedMenu = target.closest('[role="menu"]');
    const nestedOrientation = nestedMenu?.getAttribute('aria-orientation') === 'horizontal' ? 'horizontal' : 'vertical';
    if (isTypeable(target) || !isCrossOrientationCloseKey(event.key, nestedOrientation, owner.options().rtl === true, false)) {
      return;
    }
    const input = owner.input;
    const onReturnFocus = (): void => {
      input.removeEventListener('focus', onReturnFocus, true);
      if (disposed) {
        return;
      }
      skipListNavigation(event);
      moveListHighlightFrom(input, trigger, event);
    };
    input.addEventListener('focus', onReturnFocus, true);
    // The hand-back comes inside this key's dispatch or not at all; the timer only drops a listener no focus came for.
    setTimeout(() => input.removeEventListener('focus', onReturnFocus, true), 0);
  };

  // MenuFilterSubmenuRoot.tsx:76-90 (MNU-KEY-29, KEY-33): an Escape that closes a filterable submenu returns focus to the
  // parent's reference and highlights the trigger there with the key, once the close has committed (a canceled close
  // leaves the submenu open).
  let escape: KeyboardEvent | null = null;
  const onKeyDown = (event: KeyboardEvent): void => {
    const owner = ownerOf();
    escape = options.submenu === true && event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 ? event : null;
    // MenuFilterSubmenuRoot.tsx:278-292 (MNU-KEY-32): a filterable submenu's popup closes on its cross-axis close key and
    // returns to the parent; a key the input keeps for its caret, or of an IME composition, does not count.
    if (options.submenu === true && owner !== undefined && !inputOwnedKeys.has(event) && !event.isComposing && event.keyCode !== 229) {
      const ownerOptions = owner.options();
      if (isCrossOrientationCloseKey(event.key, ownerOptions.orientation ?? 'vertical', ownerOptions.rtl === true, false)) {
        const trigger = options.menuKey ? (submenuTriggers.get(options.menuKey) ?? null) : null;
        skipListNavigation(event);
        event.preventDefault();
        event.stopPropagation();
        closeSubmenu(channel, options.menuKey, event, () => {
          if (trigger !== null) {
            exitSubmenu(trigger, options.parentKey, options.parentOrientation ?? 'vertical', event);
          }
        });
        return;
      }
    }
    if (owner === undefined || event.target === owner.input || isTypeable(event.target)) {
      return;
    }
    const ownerOptions = owner.options();
    if (isCrossOrientationCloseKey(event.key, ownerOptions.orientation ?? 'vertical', ownerOptions.rtl === true, false)) {
      refocusOwner(owner.input);
    }
  };

  popup.addEventListener('mousedown', onMouseDown);
  popup.addEventListener('pointerdown', trackPointerType);
  popup.addEventListener('pointerover', trackPointerType);
  popup.addEventListener('pointermove', trackPointerType);
  popup.addEventListener('mousemove', onMouseMove);
  popup.ownerDocument.addEventListener('keydown', onDocumentKeyDown, true);
  popup.addEventListener('focusin', onHandoffFocusIn);
  popup.addEventListener('keydown', onHandoffKeyDown, true);
  popup.addEventListener('pointerdown', onHandoffPointer);
  popup.addEventListener('mouseover', onMouseOver);
  popup.addEventListener('focusin', onFocusIn);
  popup.ownerDocument.addEventListener('focusin', onDocumentFocusIn, true);
  popup.addEventListener('keydown', onKeyDown);

  return {
    update(optionsJson: string): void {
      if (!disposed) {
        const wasOpen = options.open === true;
        options = parseOptions<MenuFilterOptions>(optionsJson);
        const trigger = options.menuKey ? submenuTriggers.get(options.menuKey) : undefined;
        if (wasOpen && options.open !== true && escape !== null && trigger !== undefined) {
          if (options.menuKey) {
            closingMenus.set(options.menuKey, { received: true });
          }
          exitSubmenu(trigger, options.parentKey, options.parentOrientation ?? 'vertical', escape);
        }
        if (options.open !== true) {
          escape = null;
          if (options.menuKey) {
            pendingVirtualFocus.delete(options.menuKey);
          }
        }
        syncHandoff(wasOpen);
        if (!wasOpen && options.open === true) {
          focusAfterVirtualPress();
        }
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      popup.removeEventListener('mousedown', onMouseDown);
      popup.removeEventListener('pointerdown', trackPointerType);
      popup.removeEventListener('pointerover', trackPointerType);
      popup.removeEventListener('pointermove', trackPointerType);
      popup.removeEventListener('mousemove', onMouseMove);
      popup.removeEventListener('mouseover', onMouseOver);
      popup.removeEventListener('focusin', onFocusIn);
      popup.ownerDocument.removeEventListener('focusin', onDocumentFocusIn, true);
      popup.removeEventListener('keydown', onKeyDown);
      popup.ownerDocument.removeEventListener('keydown', onDocumentKeyDown, true);
      popup.removeEventListener('focusin', onHandoffFocusIn);
      popup.removeEventListener('keydown', onHandoffKeyDown, true);
      popup.removeEventListener('pointerdown', onHandoffPointer);
      if (options.menuKey) {
        pendingVirtualFocus.delete(options.menuKey);
      }
      // A plain popup without an exit animation unmounts with its close, before an update could bring it.
      if (options.submenu === true && options.open === true) {
        returnOnClose();
      }
      if (options.handoff === true && options.open === true) {
        closeHandoff(null);
      }
    },
  };
}

/**
 * Attaches a `menu-filter` handle to a part's element.
 * @param elementOrId The part's element, or its id.
 * @param optionsJson The `MenuFilterOptions` JSON.
 * @param twinReference The part's `MenuFilterTwin`.
 * @param references The elements the options name by index.
 * @param captures The captured element references.
 * @returns The handle; a repeated attach of the same element returns the first one.
 */
function attachHandle(
  elementOrId: Element | string | null,
  optionsJson: string,
  twinReference: DotNetTwin,
  references?: TwinReferences,
  captures?: TwinCaptures,
): TwinHandle {
  void references;
  const element = resolveElement(elementOrId, captures?.[0]) as MenuFilterElement;
  const existing = element[handleKey];
  if (existing) {
    return existing;
  }
  const options = parseOptions<MenuFilterOptions>(optionsJson);
  const channel = createTwinChannel(twinReference);
  let inner: TwinHandle;
  switch (options.part) {
    case 'input':
      inner = attachInput(element as HTMLInputElement, options, channel);
      break;
    case 'list':
      inner = attachList(element, options, channel);
      break;
    case 'popup':
      inner = attachPopup(element, options, channel);
      break;
    case 'trigger':
      inner = attachTrigger(element, options, channel);
      break;
    case 'clear':
      inner = attachClear(element, options);
      break;
    case 'submenu-trigger':
      inner = attachSubmenuTrigger(element, options, channel);
      break;
    default:
      throw new Error(`menu-filter: the ${options.part} part is not implemented`);
  }
  const handle: TwinHandle = {
    update: (json, refs, caps) => inner.update(json, refs, caps),
    dispose: () => {
      inner.dispose();
      if (element[handleKey] === handle) {
        delete element[handleKey];
      }
    },
  };
  element[handleKey] = handle;
  return disposeOnLost(channel, handle);
}

// Issue 549 (decision record 21): an attach the server sends again, as the connection took it or its answer, is taken once.
export const attach = keyedAttach(attachHandle);
