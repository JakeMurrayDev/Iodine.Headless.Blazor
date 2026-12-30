import type { Page } from '@playwright/test';
import { delayCircuit, markOf } from './helpers';
import { expect, test } from './helpers/test';
import { pointOf, tapAt } from './helpers/touch';

// The owner's list of 2026-12-24, 1 e (ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger"). In Base UI a popup is
// closed from the event that closes it, so a press on its trigger opens it again. On Server that press came while the close was on its
// way, read the popup as open and closed it once more. The steps are keys, presses as `@<test id>`, and `~`, a look at the open popup.

interface Ending {
  /** Whether the popup is open. */
  open: boolean;
  /** What was run or chosen. */
  ran?: string;
  /** Where the focus is: a test id, or the text of an item. */
  focus?: string;
  /** What the popup's field holds. */
  text?: string;
  /** What the page's first field holds. */
  other?: string;
  /** Whether the page's checkbox is checked. */
  checked?: boolean;
  /** How many times the application heard that the popup opened or closed. */
  changes?: number;
}

const REOPENED: [string, Record<string, string>, string, Ending][] = [
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger', { open: true }],
  ['Popover', { case: 'popover' }, '@trigger Escape @trigger', { open: true }],
  ['Popover', { case: 'popover' }, '@trigger Escape @trigger @trigger', { open: false }],
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger Escape', { open: false }],
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger @plain', { open: false }],
  ['Dialog', { case: 'dialog' }, 'Enter Escape @trigger', { open: true }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger', { open: true }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'New' }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger Escape ArrowDown Enter', { open: false, ran: 'New' }],
  ['Select', { case: 'select' }, 'Enter Escape @trigger Escape', { open: false }],
  ['Select with Bern selected', { case: 'select', value: 'Bern' }, 'Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
];

// ADR 04 Amendments 2026-12-24, "a press on the page behind the press that opens a popup": the page's text takes no focus, so nothing but the press
// closes the popup. On Server it came before the popup, and was judged as a press on an element injected after it, on another element than
// the Dialog's backdrop, or as one of the popup an Escape had closed.
const PRESSED_OUTSIDE: typeof REOPENED = [
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger @text', { open: false }],
  ['Dialog', { case: 'dialog' }, '@trigger @text', { open: false }],
  ['Dialog', { case: 'dialog' }, 'Enter Escape @trigger @text', { open: false }],
  ['Menu', { case: 'menu' }, '@trigger @text', { open: false }],
  ['Menu', { case: 'menu' }, 'ArrowDown @text', { open: false }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger @text', { open: false }],
  ['Select', { case: 'select' }, 'ArrowDown @text', { open: false }],
  ['Select', { case: 'select' }, 'Enter Escape @trigger @text', { open: false }],
];

// SEL-POS-10 (ADR 04 Amendments 2026-12-24, "a Select's first highlight comes with its placement"): a Select over its trigger highlights its
// first item once it is placed. On Server C# made that highlight a round trip later, so the keys behind the press started above the first
// item and chose the one before. With less time between the steps WebAssembly's own list is not there yet for the first key.
const PLACED: typeof REOPENED = [
  ['Select', { case: 'select' }, '@trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, '@trigger ArrowDown ArrowDown Enter', { open: false, ran: 'Lima:item-press' }],
  ['Select', { case: 'select' }, '@trigger Enter', { open: false, ran: 'Bern:item-press' }],
  ['Select', { case: 'select' }, 'Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind a choice". In Base UI the list closes inside the key or the click that chooses, and a submenu
// inside the arrow that leaves it. What came next on Server met the popup that was still closing: it was lost, or acted on the parent menu.
const CHOSEN: typeof REOPENED = [
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter', { open: false, ran: 'Oslo:item-press Lima:item-press' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter l', { open: false, ran: 'Oslo:item-press Lima:none' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter l @text', { open: false, ran: 'Oslo:item-press Lima:none' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter ArrowDown @trigger', { open: false, ran: 'Oslo:item-press Oslo:item-press' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter ArrowDown Enter', { open: false, ran: 'Open New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter ArrowDown Enter', { open: false, ran: 'Open Open' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @trigger ArrowDown Enter', { open: false, ran: 'Open New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @plain', { open: false, ran: 'Open' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter ArrowDown Enter @plain', { open: false, ran: 'Open New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight ArrowLeft ArrowRight Enter', { open: false, ran: 'Mail' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight ArrowLeft ArrowRight ArrowDown Enter', { open: false, ran: 'Chat' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight ArrowLeft ArrowDown Enter', { open: false, ran: 'Print' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight Enter ArrowDown Enter', { open: false, ran: 'Mail New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight Enter ArrowDown Enter @plain', { open: false, ran: 'Mail New' }],
];

// ADR 04 Amendments 2026-12-24, "a Tab behind keys that wait": in Base UI the Tab comes after the choice before it, and after the letters behind that
// choice. On Server it went ahead of them, or dropped them.
const TABBED: typeof REOPENED = [
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter Tab', { open: false, ran: 'Oslo:item-press', focus: 'check' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter l Tab', { open: false, ran: 'Oslo:item-press Lima:none', focus: 'check' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter l Tab Tab', { open: false, ran: 'Oslo:item-press Lima:none', focus: 'submit' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter Shift+Tab', { open: false, ran: 'Oslo:item-press', focus: 'plain' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter Tab', { open: false, ran: 'Oslo:item-press Lima:item-press', focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Tab', { open: false, ran: 'Open', focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter ArrowDown Enter Tab', { open: false, ran: 'Open Open', focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight Enter Tab', { open: false, ran: 'Mail', focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight ArrowDown Enter Tab', { open: false, ran: 'Chat', focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown ArrowDown ArrowRight Enter Shift+Tab', { open: false, ran: 'Mail', focus: 'plain' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter Tab', { open: false, ran: 'Open', focus: 'check' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter Enter ArrowDown Enter Tab', { open: false, ran: 'Open Open', focus: 'check' }],
];

// ADR 04 Amendments 2026-12-24, "a press on another trigger of the bar behind a choice": in Base UI the choice has closed the bar's menu by the
// time the pointer is over the other trigger. On Server the pointer and the press opened the next menu, and the choice was lost.
const PRESSED_ALONG: typeof REOPENED = [
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter @edit', { open: false, ran: 'Open', focus: 'edit-menu' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter @plain', { open: false, ran: 'Open', focus: 'plain' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind an arrow along a menu bar": in Base UI the next menu is open inside the arrow. On Server the
// next key met its trigger: an Enter closed the menu again.
const MOVED_ALONG: typeof REOPENED = [
  ['Menubar', { case: 'menubar' }, 'Enter ArrowRight Enter', { open: false, focus: 'edit-menu' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowRight ArrowUp Enter', { open: false, ran: 'Undo', focus: 'edit' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowRight Enter ArrowDown Enter', { open: false, ran: 'Undo', focus: 'edit' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowRight ArrowLeft ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'ArrowDown ArrowRight Enter', { open: false, focus: 'edit-menu' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind the press that opens a dialog": in Base UI the popup has the focus by the next key. On Server the key
// met the trigger: letters were lost, and a Tab and an Enter pressed the page's next button.
const OPENED: typeof REOPENED = [
  ['Popover', { case: 'popover' }, 'Enter x y', { open: true, text: 'xy', focus: 'inside' }],
  ['Popover', { case: 'popover' }, 'Enter Tab Enter', { open: false, focus: 'trigger' }],
  ['Dialog', { case: 'dialog' }, 'Enter x y', { open: true, text: 'xy', focus: 'inside' }],
  ['Dialog', { case: 'dialog' }, '@trigger x y', { open: true, text: 'xy', focus: 'inside' }],
  ['Dialog', { case: 'dialog' }, 'Enter Tab Enter', { open: false, focus: 'trigger' }],
  ['Dialog', { case: 'dialog' }, 'Enter x Escape Enter y', { open: true, text: 'y', focus: 'inside' }],
  ['Dialog with a Select', { case: 'dialog-select' }, 'Enter Tab Tab ArrowDown ArrowDown Enter', { open: true, ran: 'Oslo:item-press', focus: 'select' }],
  ['Dialog with a Select', { case: 'dialog-select' }, 'Enter Tab Tab Enter ArrowDown Enter Tab', { open: true, ran: 'Oslo:item-press', focus: 'inside' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind a letter in a menu's filter": in Base UI the letter has filtered the items by the next key. On Server
// an Enter ran the item highlighted before the letter, and an arrow started from it.
const FILTERED: typeof REOPENED = [
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l Enter', { open: true, text: 'l', focus: 'filter' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ArrowDown l Enter', { open: true, text: 'l', focus: 'filter' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ArrowDown ArrowDown l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l ArrowDown x Backspace ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l ArrowDown Enter Tab', { open: false, ran: 'Oslo', focus: 'check' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ArrowDown l ArrowDown Enter @submit', { open: false, ran: 'Oslo' }],
];

// ADR 04 Amendments 2026-12-25, "the keys behind the arrow that opens a menu with a filter": only those behind a press waited for its field.
const OPENED_BY_ARROW: typeof REOPENED = [
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown Enter', { open: false, ran: 'Bern', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowUp Enter', { open: false, ran: 'Elis', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown Escape', { open: false, focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown Tab', { open: false, focus: 'check' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind a press that closes the popup": in Base UI the popup is closed by the next key, so an arrow or an
// Enter opens it again. On Server the key met the popup that was still open, and was lost with it.
const CLOSED: typeof REOPENED = [
  ['Menu', { case: 'menu' }, '@trigger @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter @trigger ArrowDown ArrowDown Enter', { open: false, ran: 'Open', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, '@trigger @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, '@trigger @trigger Enter l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Popover', { case: 'popover' }, '@trigger @trigger Enter x', { open: true, text: 'x', focus: 'inside' }],
];

// ADR 04 Amendments 2026-12-24, "a press on the trigger behind one on the page": in Base UI the press on the page has closed the popup, and the one
// on the trigger opens it again. On Server the first still waited for the popup, so the second closed it.
const PRESSED_AGAIN: typeof REOPENED = [
  ['Popover', { case: 'popover' }, 'Enter @plain @trigger', { open: true, focus: 'inside' }],
  ['Popover', { case: 'popover' }, 'Enter @plain @trigger x', { open: true, text: 'x', focus: 'inside' }],
  ['Dialog', { case: 'dialog' }, 'Enter @plain @trigger x', { open: true, text: 'x', focus: 'inside' }],
  ['Menu', { case: 'menu' }, 'Enter @plain @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter @plain @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter @plain @trigger l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
];

// ADR 04 Amendments 2026-12-24, "the keys behind a popup's Close": in Base UI the popup is closed by the next key, which meets the trigger. On Server
// it met the Close of the popup that was about to go.
const CLOSED_BY_PART: typeof REOPENED = [
  ['Popover', { case: 'popover' }, 'Enter Tab Enter Enter x', { open: true, text: 'x', focus: 'inside' }],
  ['Popover', { case: 'popover' }, 'Enter Tab Enter Tab', { open: false, focus: 'check' }],
  ['Dialog', { case: 'dialog' }, 'Enter Tab Enter Enter x', { open: true, text: 'x', focus: 'inside' }],
  ['Dialog', { case: 'dialog' }, 'Enter Tab Enter Tab', { open: false, focus: 'check' }],
];

// ADR 04 Amendments 2026-12-24, "a key that is run again on a checkbox is the checkbox's": the letter behind the Tab went into the field that
// had the focus before, and took the focus back there; Space did nothing.
const AT_CHECKBOX: typeof REOPENED = [
  ['Menu', { case: 'menu' }, '@other z Tab Tab Enter ArrowDown Enter ArrowDown Enter Tab a', { open: false, ran: 'Open New', focus: 'check', other: 'z' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter ArrowDown Enter Tab Space', { open: false, ran: 'Open New', focus: 'check', checked: true }],
];

// ADR 04 Amendments 2026-12-24, "what opens a closed list waits for the letters before it": the letter comes as the trigger has just taken the
// focus, before the page has the closed list's labels. In Base UI it has chosen by the time the next key opens the list; on Server that key
// dropped it, and the ones behind started from the item chosen before.
const LETTERS: typeof REOPENED = [
  ['Select', { case: 'select' }, 'l Enter ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Select', { case: 'select' }, 'l ArrowDown ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Select', { case: 'select' }, 'l @trigger ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Select', { case: 'select' }, 'l Enter Escape', { open: false, ran: 'Lima:none', focus: 'trigger' }],
  ['Select', { case: 'select' }, 'l Enter Tab', { open: false, ran: 'Lima:none', focus: 'check' }],
  ['Select', { case: 'select' }, 'l Enter @text', { open: false, ran: 'Lima:none' }],
  ['Select', { case: 'select' }, 'l Enter ArrowDown Enter @trigger ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press Bergen:item-press' }],
];

// ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made": on Server two presses that waited came at once, ahead of the keys between
// them, and a press behind an Escape or a Tab met the list those keys were about to close.
const IN_ORDER: typeof REOPENED = [
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter @trigger @text', { open: false, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter @trigger ArrowDown Enter @plain', { open: false, ran: 'Oslo:item-press Lima:item-press' }],
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press Lima:item-press' }],
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter Enter Tab @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press Lima:item-press' }],
  ['Select', { case: 'select' }, 'l Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Select', { case: 'select' }, 'l Enter Tab @trigger ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @trigger @text', { open: false, ran: 'Open' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @trigger ArrowDown Enter @plain', { open: false, ran: 'Open New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Open New' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter Tab @trigger ArrowDown Enter', { open: false, ran: 'Open New' }],
];

// ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger": the Tab's close of a list that was still opening was none the
// trigger knew of, so the press behind it closed the list once more.
const LEFT_OPENING: typeof REOPENED = [
  ['Select', { case: 'select' }, 'Enter Tab @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, 'Enter Tab @trigger Enter', { open: false, ran: 'Bern:item-press' }],
  ['Menu', { case: 'menu' }, 'Enter Tab @trigger ArrowDown Enter', { open: false, ran: 'New' }],
];

// ADR 04 Amendments 2026-12-24, "a list that is about to close takes no focus": the list opened with the close behind it on its way, and took the
// focus from the trigger; and the keys behind the press that opens it again ran on it before the page had shown that close.
const PRESSED_BESIDE: typeof REOPENED = [
  ['Select', { case: 'select' }, 'Enter @plain @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
  ['Menu', { case: 'menu' }, 'Enter @plain @trigger ArrowDown Enter', { open: false, ran: 'New' }],
  ['Menubar', { case: 'menubar' }, 'Enter @plain @trigger ArrowDown Enter', { open: false, ran: 'New' }],
];

// ADR 04 Amendments 2026-12-25, "a press right behind one made again": the press on the trigger waits for the Escape's close and asks for the popup in
// the frame after it is made again. The one on the page came within that frame, and the popup stayed open.
const PRESSED_BEHIND: typeof REOPENED = [
  ['Select', { case: 'select' }, '@trigger ~ Escape @trigger @text', { open: false }],
];

// ADR 04 Amendments 2026-12-25, "a Tab in a popup that is about to close": pressed in the popup, or on its trigger, the Tab went to the popup's
// next control or its guard. The focus came back to the trigger with the close, where the Space opened the popup again.
const TABBED_BEHIND_CLOSE: typeof REOPENED = [
  ...(['menu', 'menubar', 'popover', 'dialog'] as const).flatMap((family) => {
    const name = family[0]!.toUpperCase() + family.slice(1);
    return [
      [name, { case: family }, 'Enter Escape Tab Space', { open: false, focus: 'check', checked: true }],
      [name, { case: family }, 'Enter Escape Shift+Tab', { open: false, focus: 'plain' }],
      [name, { case: family }, 'Enter ~ Escape Tab Space', { open: false, focus: 'check', checked: true }],
    ] satisfies typeof REOPENED;
  }),
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Escape Tab', { open: false, focus: 'check' }],
  ['Menu', { case: 'menu' }, 'Enter ~ @trigger Tab Space', { open: false, focus: 'check', checked: true }],
  ['Menubar', { case: 'menubar' }, 'Enter ~ @trigger Tab Space', { open: false, focus: 'check', checked: true }],
  ['Popover', { case: 'popover' }, 'Enter ~ @trigger Tab Space', { open: false, focus: 'check', checked: true }],
];

// ADR 04 Amendments 2026-12-26, "the keys behind a press outside a popup": the press leaves the focus on the page, or gives it to what it pressed,
// and the close brings it back to the trigger in the first case. A Tab before that met the closing popup's guards and was lost; an Enter ran nowhere.
const KEYS_BEHIND_OUTSIDE: typeof REOPENED = [
  ['Dialog', { case: 'dialog' }, 'Enter ~ @text Tab Space', { open: false, focus: 'check', checked: true }],
  ['Dialog', { case: 'dialog' }, 'Enter ~ @text Enter x', { open: true, text: 'x', focus: 'inside' }],
  ['Popover', { case: 'popover' }, 'Enter ~ @text Tab Space', { open: false, focus: 'check', checked: true }],
  ['Popover', { case: 'popover' }, 'Enter ~ @text Enter x', { open: true, text: 'x', focus: 'inside' }],
  ['Popover', { case: 'popover' }, 'Enter ~ @plain Tab Space', { open: true, focus: 'inside' }],
  // A press beside a menu closes it before the browser moves the focus: no key behind it opens the menu again. Where the focus ends differs
  // between Server and WebAssembly, whatever the pace (the known limitations).
  ['Menu', { case: 'menu' }, 'Enter ~ @text Tab Space', { open: false, changes: 2 }],
  ['Menu', { case: 'menu' }, 'Enter ~ @text Enter', { open: false, changes: 2 }],
  // The browser's Tab goes on from what was pressed where the application wants no focus back.
  ['Popover without FinalFocus', { case: 'popover', final: 'false' }, 'Enter ~ @text Tab Tab', { open: false, focus: 'check' }],
  ['Popover without FinalFocus', { case: 'popover', final: 'false' }, 'Enter ~ @text Shift+Tab', { open: false, focus: 'plain' }],
];

// ADR 04 Amendments 2026-12-26, "a Tab behind a choice waits too": the Tab met the guard of the closing menu, whose close brought the focus back to
// the trigger, and the Space opened the menu again.
const TABBED_BEHIND_CHOICE: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Tab Space', { open: false, ran: 'Open', focus: 'check', checked: true }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter Tab Space', { open: false, ran: 'Open', focus: 'check', checked: true }],
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter Tab Space', { open: false, ran: 'Oslo:item-press', focus: 'check', checked: true }],
];

// ADR 04 Amendments 2026-12-26, "the keys behind a press that waited for a submission": the press and the arrow ran in one task, and the arrow opened
// the list ahead of the press, so the Enter chose the item before.
const BEHIND_SUBMISSION: typeof REOPENED = [
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter @submit @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press Lima:item-press' }],
];

// ADR 04 Amendments 2026-12-26, "the keys behind a Shift+Tab out of a list": Base UI's list is closed inside that key. On Server the next one met it
// open on its trigger: an Enter or a Space closed it once more, and an arrow or a letter was lost, so that an Enter behind it opened the list.
const BEHIND_SHIFT_TAB: typeof REOPENED = [
  ['Select', { case: 'select' }, 'Enter ~ Shift+Tab ArrowUp Enter', { open: false, ran: 'Elis:item-press', focus: 'trigger' }],
  ['Select', { case: 'select' }, 'Enter ~ Shift+Tab Enter ArrowDown Enter', { open: false, ran: 'Oslo:item-press', focus: 'trigger' }],
  ['Select', { case: 'select' }, 'Enter ~ Shift+Tab @trigger', { open: true }],
  ['Select', { case: 'select' }, 'Enter Shift+Tab ArrowUp Enter', { open: false, ran: 'Elis:item-press', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter ~ Shift+Tab ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter ~ Shift+Tab Enter ArrowDown Enter', { open: false, ran: 'Open', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter Shift+Tab Enter ArrowDown Enter', { open: false, ran: 'Open', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ Shift+Tab ArrowUp Enter', { open: false, ran: 'Elis', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter Shift+Tab ArrowDown Enter', { open: false, ran: 'Bern', focus: 'trigger' }],
  // The focus that comes back to a bar's trigger opens its menu again, and stays there.
  ['Menubar', { case: 'menubar' }, 'Enter ~ Shift+Tab ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter ~ Shift+Tab ArrowUp Enter', { open: false, changes: 4, focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter Shift+Tab ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter Shift+Tab Shift+Tab', { open: false, changes: 4, focus: 'plain' }],
];

// ADR 04 Amendments 2026-12-26, "the focus of a bar's trigger behind a close": the menu the Tab left was still open when the focus came back.
const BACK_TO_BAR: typeof REOPENED = [
  ['Menubar', { case: 'menubar' }, 'Enter ~ Shift+Tab Shift+Tab Tab Enter', { open: true, changes: 5, focus: 'New' }],
];

// ADR 04 Amendments 2026-12-26, "a Tab back into a popup that is about to close": in Base UI the popup is gone, and the key goes to its trigger. On
// Server it went to the popup, which took the focus with it.
const BACK_AT_ONCE: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter ~ Tab Shift+Tab', { open: false, changes: 2, focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter ~ Tab Shift+Tab ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter ~ Shift+Tab Shift+Tab Tab Enter', { open: true, changes: 3, focus: 'New' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ Tab Shift+Tab Enter', { open: true, changes: 3, focus: 'filter' }],
  ['Menubar', { case: 'menubar' }, 'Enter ~ Tab Shift+Tab', { open: false, changes: 2, focus: 'trigger' }],
  ['Select', { case: 'select' }, 'Enter ~ Tab Shift+Tab', { open: false, changes: 2, focus: 'trigger' }],
  ['Select', { case: 'select' }, 'Enter ~ Tab Shift+Tab ArrowDown ArrowDown Enter', { open: false, ran: 'Oslo:item-press', focus: 'trigger' }],
  ['Popover', { case: 'popover' }, 'Enter ~ Tab Tab Shift+Tab Enter', { open: true, changes: 3, focus: 'inside' }],
];

// ADR 04 Amendments 2026-12-26, "a mouse press that opens a filtered menu again": a menu that a mouse opens highlights nothing. On Server it
// highlighted its first item, as the Enter before had, and an Enter ran that item.
const FILTERED_AGAIN: typeof REOPENED = [
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ Shift+Tab @trigger ArrowDown Enter', { open: false, ran: 'Bern', focus: 'trigger' }],
];

// ADR 04 Amendments 2026-12-29, "the keys behind a second press on the trigger": the first press closes the popup and the second one opens it. On
// Server the page did not take the second one for an opening press before the first had its answer: an Enter closed the popup, a Tab left it open.
const PRESSED_TWICE: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter ~ @trigger @trigger Enter', { open: true, changes: 3 }],
  ['Menu', { case: 'menu' }, 'Enter ~ @trigger @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menu', { case: 'menu' }, 'Enter ~ @trigger @trigger Tab Space', { open: false, changes: 4, focus: 'check', checked: true }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ @trigger @trigger Enter', { open: true, changes: 3, focus: 'filter' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ @trigger @trigger ArrowDown Enter', { open: false, ran: 'Bern', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter ~ @trigger @trigger ArrowDown Enter', { open: false, ran: 'New', focus: 'trigger' }],
  ['Menubar', { case: 'menubar' }, 'Enter ~ @trigger @trigger Shift+Tab', { open: true, changes: 5, focus: 'trigger' }],
];

// ADR 04 Amendments 2026-12-29, "the guards of a popup that is open again": on Server nobody listened to the new guards beside the trigger, and no
// Tab left the popup any more, however late.
const NEW_GUARDS: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter ~ @trigger @trigger ~ Tab Space', { open: false, changes: 4, focus: 'check', checked: true }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ~ @trigger @trigger ~ Tab Space', { open: false, changes: 4, focus: 'check', checked: true }],
  ['Popover', { case: 'popover' }, 'Enter ~ @trigger @trigger ~ Tab Tab Space', { open: false, changes: 4, focus: 'check', checked: true }],
];

// SEL-POS-10 (ADR 04 Amendments 2026-12-29, "a Select's first highlight is the page's alone"): C# heard of the placement before it heard of the
// highlight the arrow made, and asked for the first item over it.
const LAST_KEPT: typeof REOPENED = [
  ['Select', { case: 'select' }, 'Enter ~ Escape ArrowUp ~ Enter', { open: false, ran: 'Elis:item-press', focus: 'trigger' }],
  ['Select', { case: 'select' }, 'Enter ~ Shift+Tab ArrowUp ~ Enter', { open: false, ran: 'Elis:item-press', focus: 'trigger' }],
];

// ADR 04 Amendments 2026-12-29, "a Close that takes the popup away": the page renders the dialog only while it is open. On Server the question behind
// the click on Close found the popup gone and had no answer, so the keys waited for 5 s, and were dropped.
const REMOVED_BY_CLOSE: typeof REOPENED = [
  ['Dialog the page removes', { case: 'dialog-if' }, '@trigger ~ @close Tab Space', { open: false, changes: 1, focus: 'check', checked: true }],
  ['Dialog the page removes', { case: 'dialog-if' }, '@trigger ~ @close Enter ~ x', { open: true, changes: 1, text: 'x', focus: 'inside' }],
];

// ADR 04 Amendments 2026-12-29, "a popup that takes no focus": the page keeps the menu open. On Server the key behind the Escape waited for a focus
// that a NavigationMenu never takes.
const KEPT_OPEN: typeof REOPENED = [
  ['NavigationMenu the page keeps open', { case: 'navigation' }, '@trigger ~ Escape Tab', { open: true, focus: 'link' }],
];

// ADR 04 Amendments 2026-12-29, "text behind two Shift+Tab": on Server the letters waited for the menu's close, and the arrow dropped them.
const TYPED_BEFORE: typeof REOPENED = [
  ['Menu', { case: 'menu', near: 'true' }, 'Enter ~ Shift+Tab Shift+Tab a b ArrowLeft c', { open: false, changes: 2, other: 'acb', focus: 'other' }],
];

// ADR 04 Amendments 2026-12-29, "the keys behind a press that shows no popup yet": the page waits for its data. The Tab waited for the popup's focus,
// or behind the Escape for its end.
const NOT_RENDERED: typeof REOPENED = [
  ['Popover without its popup yet', { case: 'popover', loading: 'true' }, 'Enter Tab Space', { open: false, focus: 'check', checked: true }],
  ['Popover without its popup yet', { case: 'popover', loading: 'true' }, 'Enter ~ Escape Tab Space', { open: false, focus: 'check', checked: true }],
  // ADR 04 Amendments 2026-12-30, "a Positioner that shows no popup yet".
  ['Popover whose Positioner has no popup yet', { case: 'popover', loading: 'popup' }, 'Enter Tab Space', { open: false, focus: 'check', checked: true }],
  ['Popover whose Positioner has no popup yet', { case: 'popover', loading: 'popup' }, 'Enter ~ Escape Tab Space', { open: false, focus: 'check', checked: true }],
];

// ADR 04 Amendments 2026-12-26, "a Tab in the frame before a list's first focus": the list took the focus back from the page's next control.
const IN_FOCUS_FRAME: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter Tab Space', { open: false, changes: 2, focus: 'check', checked: true }],
  ['Menubar', { case: 'menubar' }, 'Enter Tab Space', { open: false, changes: 2, focus: 'check', checked: true }],
];

// ADR 04 Amendments 2026-12-29, "a new search behind a choice on a closed list": the letter between ends the search. On Server the next one started
// from the item selected before the first letter, and chose the same item again.
const SEARCHED_AGAIN: typeof REOPENED = [
  ['Select', { case: 'select' }, '~ l b l', { open: false, ran: 'Lima:none Lisbon:none' }],
  ['Select', { case: 'select' }, 'l b l', { open: false, ran: 'Lima:none Lisbon:none' }],
];

// ADR 04 Amendments 2026-12-29, "a Space behind a letter that matches nothing": no item begins with the letter, so the Space opens the list. On Server
// it was lost while the closed list was on its way, the arrow opened the list, and the Enter chose the item before.
const BEHIND_NO_MATCH: typeof REOPENED = [
  ['Select', { case: 'select' }, 'z Space ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, 'l z Space ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
];

// ADR 04 Amendments 2026-12-30, "Home and End behind the key that opens a Select": they belong to the open list. The page gave them to the closed trigger,
// where they do nothing, and the Enter chose the item the letter had chosen.
const TO_THE_EDGE: typeof REOPENED = [
  ['Select', { case: 'select' }, 'l Enter End Enter', { open: false, ran: 'Lima:none Elis:item-press' }],
  ['Select', { case: 'select' }, 'l ArrowDown Home Enter', { open: false, ran: 'Lima:none Bern:item-press' }],
];

// These the base has right on Server at every speed (ADR 11 Amendments 2026-12-01); every other row on WebAssembly, and at the speeds `markOf` lists.
const RIGHT_BEFORE = new Set([
  'Dialog: Enter Escape Shift+Tab',
  'Dialog: Enter Escape Tab Space',
  'Menu: Enter ~ @trigger Tab Space',
  'Menu: Enter ~ Escape Tab Space',
  'Menubar: Enter ~ @trigger Tab Space',
  'Menu: Enter ~ Shift+Tab Shift+Tab Tab Enter',
  'Menubar: Enter ~ Shift+Tab ArrowUp Enter',
  'Menu: Enter ~ Shift+Tab Shift+Tab a b ArrowLeft c',
  'Menu: Enter ~ @text Enter',
  'Menu: Enter ~ @text Tab Space',
  'Menubar: Enter Escape Tab Space',
  'Menubar: Enter Escape Shift+Tab',
  'Menubar: Enter ~ Escape Tab Space',
  'NavigationMenu the page keeps open: @trigger ~ Escape Tab',
  'Popover without FinalFocus: Enter ~ @text Shift+Tab',
  'Popover without its popup yet: Enter ~ Escape Tab Space',
  'Popover whose Positioner has no popup yet: Enter Tab Space',
  'Popover whose Positioner has no popup yet: Enter ~ Escape Tab Space',
  'Popover: Enter Escape @trigger @plain',
  'Popover: Enter Escape @trigger @text',
  'Popover: Enter Escape @trigger Escape',
  'Select: @trigger ~ Escape @trigger @text',
]);

// The rows whose fault in rc.2 took a speed of its own: at the ones of their group some runs there were right.
const OWN_SPEEDS = new Map<string, readonly (readonly [number, number])[]>([
  ['Menu: Enter ~ @trigger @trigger ArrowDown Enter', [[75, 75], [75, 100], [100, 100]]],
  ['Menu: Enter ~ @trigger @trigger Tab Space', [[75, 50], [110, 100]]],
  // The Enter has to come before the close's answer: behind it the trigger has the focus on Server, and opens the menu.
  ['Menu: Enter ~ @text Enter', [[75, 100], [90, 100], [110, 150], [150, 150], [180, 200]]],
  ['Select: Enter ~ Shift+Tab @trigger', [[60, 75], [75, 75], [90, 100]]],
  ['Select: ~ l b l', [[30, 50], [30, 100], [60, 100], [75, 100]]],
]);

// The time between two steps and the delay each way, in ms.
const ROWS = [
  ...[...BEHIND_SHIFT_TAB, ...BACK_TO_BAR, ...BACK_AT_ONCE].map((row) => [row, [[75, 50], [110, 100], [100, 60]]] as const),
  ...[...FILTERED_AGAIN, ...PRESSED_TWICE, ...NEW_GUARDS].map((row) => [row, [[40, 50], [75, 50], [110, 100]]] as const),
  ...LAST_KEPT.map((row) => [row, [[60, 40], [75, 50], [110, 100]]] as const),
  ...[...REMOVED_BY_CLOSE, ...KEPT_OPEN, ...NOT_RENDERED].map((row) => [row, [[30, 75], [75, 100], [110, 100]]] as const),
  ...TYPED_BEFORE.map((row) => [row, [[30, 75], [75, 100], [110, 150]]] as const),
  ...IN_FOCUS_FRAME.map((row) => [row, [[330, 40], [350, 40]]] as const),
  ...[...SEARCHED_AGAIN, ...BEHIND_NO_MATCH].map((row) => [row, [[30, 50], [30, 100], [60, 100], [75, 50], [75, 100]]] as const),
  ...TABBED_BEHIND_CLOSE.map((row) => [row, [[40, 50], [75, 50], [90, 50], [110, 100], [150, 100], [180, 100]]] as const),
  ...KEYS_BEHIND_OUTSIDE.map((row) => [row, [[75, 50], [90, 50], [110, 100], [150, 100], [180, 100]]] as const),
  ...BEHIND_SUBMISSION.map((row) => [row, [[58, 100], [98, 50], [110, 100]]] as const),
  ...TABBED_BEHIND_CHOICE.map((row) => [row, [[165, 50], [175, 50], [185, 50], [195, 50], [205, 50]]] as const),
  ...PRESSED_BEHIND.map((row) => [row, [[66, 50], [70, 50], [104, 100], [108, 100], [112, 100], [116, 100]]] as const),
  ...PRESSED_BESIDE.map((row) => [row, [[104, 50], [155, 50], [208, 100], [240, 100], [285, 100], [297, 100]]] as const),
  ...REOPENED.map((row) => [row, [[30, 50], [30, 100], [60, 100], [75, 50], [110, 100], [150, 100]]] as const),
  ...PRESSED_OUTSIDE.map((row) => [row, [[30, 50], [60, 100], [110, 100], [220, 100]]] as const),
  ...PLACED.map((row) => [row, [[110, 50], [110, 100], [150, 100], [220, 100]]] as const),
  ...[...CHOSEN, ...TABBED, ...PRESSED_ALONG, ...MOVED_ALONG, ...OPENED, ...FILTERED, ...OPENED_BY_ARROW, ...CLOSED, ...PRESSED_AGAIN, ...CLOSED_BY_PART, ...AT_CHECKBOX, ...LETTERS, ...TO_THE_EDGE, ...IN_ORDER, ...LEFT_OPENING].map((row) => [row, [[30, 50], [75, 50], [110, 100], [220, 100]]] as const),
];

// ADR 04 Amendments 2026-12-24, "a tap waits as a press does": the steps with `@` are taps of a finger.
const TAPPED: typeof REOPENED = [
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter @plain', { open: false, ran: 'Oslo:item-press', focus: 'plain' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter @trigger', { open: true, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter l @text', { open: false, ran: 'Oslo:item-press Lima:none' }],
  ['Select', { case: 'select' }, 'l @trigger ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @plain', { open: false, ran: 'Open', focus: 'plain' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter @trigger', { open: true, ran: 'Open' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter ArrowDown Enter @plain', { open: false, ran: 'Open New', focus: 'plain' }],
  ['Menubar', { case: 'menubar' }, 'Enter ArrowDown Enter @edit', { open: false, ran: 'Open', focus: 'edit-menu' }],
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger', { open: true }],
  ['Popover', { case: 'popover' }, 'Enter @plain @trigger', { open: true }],
  ['Dialog', { case: 'dialog' }, 'Enter Escape @trigger', { open: true }],
];

async function endOf(page: Page, expected: Ending): Promise<Ending> {
  const fixture = page.locator('[data-fixture="form-comparison"]');
  const ran = (await fixture.getAttribute('data-clicks')) || (await fixture.getAttribute('data-value-changes'));
  const focus = expected.focus !== undefined && (await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.textContent));
  const field = page.getByTestId(/^(inside|filter)$/);
  // In one step: the field goes with its popup.
  const text = expected.text !== undefined && ((await field.evaluateAll((fields) => fields.map((element) => (element as HTMLInputElement).value)))[0] ?? false);
  const other = expected.other !== undefined && { other: await page.getByTestId('other').inputValue() };
  const checked = expected.checked !== undefined && { checked: await page.getByTestId('check').isChecked() };
  const changes = expected.changes !== undefined && { changes: ((await fixture.getAttribute('data-open-changes')) ?? '').split(' ').length };
  return { open: (await page.getByTestId('trigger').getAttribute('aria-expanded')) === 'true', ...(ran && { ran }), ...(focus && { focus }), ...(text !== false && { text }), ...other, ...checked, ...changes };
}

type Press = (page: Page, at: { x: number; y: number }) => Promise<void>;
function define([name, query, steps, ending]: (typeof REOPENED)[number], speeds: readonly (readonly [number, number])[], press: Press, late?: string, tag: string | string[] = '@coverage-wasm', lateMs = 600): void {
  for (const [pace, delay] of speeds) {
    const title = `port: ${name}: ${steps}: ${pace} ms a step, ${delay} ms each way${late === undefined ? '' : `, the ${late.replace('+', ' and then the ')} script late`}`;
    test(title, { tag: markOf(press === tapAt ? `with a finger › ${title}` : title, tag) }, async ({ page, mode, browserName }) => {
      test.skip(press === tapAt && browserName !== 'chromium', 'the DevTools protocol makes the touches');
      for (const [index, script] of (late?.split('+') ?? []).entries()) {
        await page.route(new RegExp(`/js/${script}[.][^/]*js$`), async (route) => {
          // The page asks for these as it starts, before it says that it is ready.
          await new Promise((done) => setTimeout(done, (['select', 'button', 'menu-filter'].includes(script) ? 1_200 : lateMs) + 100 * index));
          await route.continue();
        });
      }
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      await page.goto(`/${mode}/form-comparison?${new URLSearchParams(query)}`);
      // With a script held back the person is at the trigger before its handles are; else they find the page loaded.
      await expect(page.locator(`[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]${late === undefined ? '[data-trigger-attached="true"]' : ''}`)).toBeAttached();
      await page.waitForTimeout(300);
      if (circuit !== null) {
        circuit.oneWayMs = delay;
      }
      const trigger = page.getByTestId('trigger');
      await trigger.focus();
      for (const step of steps.split(' ')) {
        if (step === '~') {
          await page.waitForTimeout(1_300);
        } else if (step.startsWith('@')) {
          await press(page, await pointOf(page.getByTestId(step.slice(1))));
        } else {
          await page.keyboard.press(step);
        }
        // The person's time, not the page's.
        await page.waitForTimeout(pace);
      }
      await expect.poll(() => endOf(page, ending)).toEqual(ending);
      // Nothing more comes of the steps.
      await page.waitForTimeout(1_500);
      expect(await endOf(page, ending)).toEqual(ending);
    });
  }
}

const click: Press = (page, { x, y }) => page.mouse.click(x, y);
for (const [row, speeds] of ROWS) {
  const name = `${row[0]}: ${row[2]}`;
  define(row, OWN_SPEEDS.get(name) ?? speeds, click, undefined, RIGHT_BEFORE.has(name) ? '@coverage' : '@coverage-wasm');
}
// ADR 04 Amendments 2026-12-25, "one close is told once": the page dismissed a popup that C# had closed meanwhile, and the application heard
// of two closes.
define(['Select', { case: 'select' }, 'Enter @plain @trigger', { open: true, changes: 3 }], [[150, 50], [170, 50]], click);
define(['Popover', { case: 'popover' }, 'Enter ~ @close @other', { open: false, focus: 'other', changes: 2 }], [[30, 50], [75, 50]], click);
// ADR 04 Amendments 2026-12-25, "a page's first popup opens before its scripts": the first popup loads its scripts, on WebAssembly with the open.
for (const late of ['popup', 'portal', 'positioning']) {
  define(['Select', { case: 'select' }, '@trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }], [[30, 50], [75, 50], [150, 50]], click, late, []);
}
// On WebAssembly a letter waits for the items only while the scripts of the closed list load.
const LATE_LIST: typeof REOPENED = [
  ...TO_THE_EDGE,
  // ADR 04 Amendments 2026-12-30, "the keys behind an Escape that a Select's list held, on WebAssembly": they met the list that was closing.
  ['Select', { case: 'select' }, 'l Enter Escape Enter', { open: true, ran: 'Lima:none' }],
  ['Select', { case: 'select' }, 'l Enter Escape ArrowDown ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press' }],
  ['Select', { case: 'select' }, 'l Enter Escape b', { open: false, ran: 'Lima:none Bergen:none' }],
  // ADR 04 Amendments 2026-12-30, "the keys behind one that closes a list, among those it held": they were lost. Run as the popup goes, the first is
  // the page's, and the rest choose an item too early.
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Escape ArrowDown Enter', { open: false, ran: 'New' }],
  ['Menu', { case: 'menu' }, 'ArrowDown ArrowDown Escape ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  ['Menubar', { case: 'menubar' }, 'ArrowDown ArrowDown Escape ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter ArrowDown Enter', { open: false, ran: 'Open Open' }],
  ['Menubar', { case: 'menubar' }, 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter', { open: false, ran: 'Open Open' }],
  ['Select', { case: 'select' }, 'l Enter ArrowDown Enter Enter ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press Bergen:item-press' }],
];
for (const row of LATE_LIST) {
  define(row, [[30, 50], [75, 50]], click, 'portal', [], 1_200);
}
define(['Menu', { case: 'menu' }, 'Enter ArrowDown Escape Enter', { open: true, changes: 3 }], [[30, 50], [75, 50]], click, 'portal', '@coverage-wasm', 1_200);
// Without its focus manager C# asks for the return of the focus once the popup has gone.
define(['Menu', { case: 'menu' }, 'ArrowDown ArrowDown Escape ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }], [[30, 50], [75, 50]], click, 'portal+focus-manager', [], 1_200);
define(['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown Enter', { open: false, ran: 'Bern', focus: 'trigger' }], [[30, 50], [75, 50], [150, 50]], click, 'focus-manager', []);
// ADR 04 Amendments 2026-12-30, "the focus a popup gives back before its focus manager's script has come": the focus was on the page's body until then,
// and the first keys behind the close were lost. The rest opened the menu again and ran another item.
const BEFORE_FOCUS_MANAGER: typeof REOPENED = [
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter Enter ArrowDown Enter', { open: false, ran: 'Open Open' }],
  ['Menu', { case: 'menu' }, 'ArrowDown ArrowDown Escape ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  ['Menu', { case: 'menu' }, 'ArrowDown ArrowDown Enter Tab', { open: false, ran: 'Open', focus: 'check' }],
  ['Menubar', { case: 'menubar' }, 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter', { open: false, ran: 'Open Open' }],
  ['Select', { case: 'select' }, 'l Enter ArrowDown Enter Enter ArrowDown Enter', { open: false, ran: 'Lima:none Lisbon:item-press Bergen:item-press' }],
  ['Select', { case: 'select' }, 'Enter ArrowDown Enter Tab', { open: false, ran: 'Oslo:item-press', focus: 'check' }],
];
for (const row of BEFORE_FOCUS_MANAGER) {
  define(row, [[30, 50], [75, 50]], click, 'focus-manager', [], 1_200);
  define(row, [[150, 50]], click, 'focus-manager', row[2].includes('Escape') ? '@coverage-server' : [], 1_200);
}
// ADR 04 Amendments 2026-12-30, "a press elsewhere while keys wait behind a close": the list holds the keys until its scripts are there, and one of them
// closes it. The Enter behind that one met what the person had pressed meanwhile: it sent the form, or opened the list again.
for (const [name, list, steps, late, shown, ran] of [
  ['Select', 'select', 'l Enter Escape Enter', 'select', true, 'Lima:none'],
  ['Select', 'select', 'ArrowDown ArrowDown Enter Enter', 'select', false, 'Oslo:item-press'],
  ['Menu', 'menu', 'Enter ArrowDown Enter Enter', 'focus-manager', false, 'Open'],
] as const) {
  for (const target of ['other', 'plain', 'text'] as const) {
    const title = `port: ${name}: ${steps}, then a press on "${target}" ${shown ? `in the open list, before the ${late} script` : 'before the list is there'}: no key runs there, the list ends closed`;
    test(title, async ({ page, mode }) => {
      const releases = new Map<string, () => void>();
      for (const script of ['portal', late]) {
        const released = new Promise<void>((resolve) => releases.set(script, resolve));
        await page.route(new RegExp(`/js/${script}[.][^/]*js$`), async (route) => {
          await released;
          await route.continue();
        });
      }
      await page.goto(`/${mode}/form-comparison?case=${list}`);
      const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]');
      await expect(fixture).toBeAttached();
      await page.evaluate(() => {
        document.addEventListener('keydown', ({ key, target: on }) => {
          if (/^(other|plain)$/.test((on as Element).getAttribute('data-testid') ?? '')) {
            document.body.dataset['heard'] = `${document.body.dataset['heard'] ?? ''}${key}`;
          }
        }, true);
      });
      await page.waitForTimeout(300);
      const trigger = page.getByTestId('trigger');
      await trigger.focus();
      for (const step of steps.split(' ')) {
        await page.keyboard.press(step);
      }
      if (shown) {
        releases.get('portal')!();
        await expect(page.getByRole('listbox')).toBeVisible();
      }
      const { x, y } = await pointOf(page.getByTestId(target));
      await page.mouse.click(x, y);
      await page.waitForTimeout(300);
      releases.forEach((release) => release());
      await page.waitForTimeout(2_000);

      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect([await fixture.getAttribute(list === 'menu' ? 'data-clicks' : 'data-value-changes'), await fixture.getAttribute('data-saved'), await page.evaluate(() => document.body.dataset['heard'])]).toEqual([ran, null, undefined]);
    });
  }
}
// The same, where the script comes in the list's next open: the close before it turned the focus manager off, and the focus left the list.
test('port: Select: a list open again as its focus manager\'s script comes keeps the focus and its keys', async ({ page, mode }) => {
  let release = (): void => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/js\/focus-manager[.][^/]*js$/, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/${mode}/form-comparison?case=select`);
  const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]');
  await expect(fixture).toBeAttached();
  const trigger = page.getByTestId('trigger');
  await trigger.focus();
  const first = page.getByRole('option', { name: 'Bern' });
  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();

  const came = page.waitForResponse(/\/js\/focus-manager[.][^/]*js$/);
  release();
  await came;
  await page.waitForTimeout(500);

  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(fixture).toHaveAttribute('data-value-changes', 'Oslo:item-press');
});
// ADR 04 Amendments 2026-12-25, "the keys behind the click that opens a menu, before its focus manager attaches": the trigger has the focus until
// then. It lost some of the menu's keys, its bar acted on Home and End, and an Enter closed the menu.
const BEHIND_CLICK: typeof REOPENED = [
  ['Menu', { case: 'menu' }, '@trigger End Enter', { open: false, ran: 'Print' }],
  ['Menubar', { case: 'menubar' }, '@trigger End Enter', { open: false, ran: 'Open' }],
  ['Menubar', { case: 'menubar' }, '@trigger ArrowUp Enter', { open: false, ran: 'Open' }],
  ['Menubar', { case: 'menubar' }, '@trigger Tab', { open: false, focus: 'check' }],
];
for (const row of BEHIND_CLICK) {
  define(row, [[150, 0], [220, 0]], click, 'focus-manager', []);
}
// ADR 04 Amendments 2026-12-25, "a list's keys before its script": the trigger opened its popup, and nothing heard the keys behind it.
const BEFORE_LIST: typeof REOPENED = [
  ['Select', { case: 'select' }, 'ArrowDown ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
  ['Select', { case: 'select' }, '@trigger ArrowDown ArrowDown Enter', { open: false, ran: 'Lima:item-press' }],
  ['Menu', { case: 'menu' }, 'ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  ['Menu', { case: 'menu' }, '@trigger ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  // An Enter on the trigger opens the menu with its first item highlighted.
  ['Menu', { case: 'menu' }, 'Enter ArrowDown Enter', { open: false, ran: 'Open' }],
  // No item begins with the letter, and the Enter runs none. It pressed the trigger, which closed the menu.
  ['Menu', { case: 'menu' }, '@trigger l Enter', { open: true }],
  ['Menubar', { case: 'menubar' }, 'ArrowDown ArrowDown Enter', { open: false, ran: 'Open' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown ArrowDown Enter', { open: false, ran: 'Oslo' }],
  ['Menu with a filter', { case: 'menu-filter' }, '@trigger ArrowUp Enter', { open: false, ran: 'Elis' }],
  ['Menu with a filter', { case: 'menu-filter' }, '@trigger l Enter', { open: true, text: 'l' }],
];
for (const row of BEFORE_LIST) {
  define(row, [[30, 50], [75, 50]], click, 'composite', [], 1_200);
}
// The same with the script of the Select's Positioner, which hears the clicks on the items and places the list.
for (const row of BEFORE_LIST.filter(([title]) => title === 'Select')) {
  define(row, [[30, 50], [75, 50], [150, 50]], click, 'select', []);
}
// ADR 04 Amendments 2026-12-25, "an Enter on a menu's item before the item's script": the item has the focus, and nothing heard its Enter.
const BEFORE_ITEM: typeof REOPENED = [
  ...BEFORE_LIST.filter(([title, , steps]) => (title === 'Menu' || title === 'Menubar') && !steps.includes(' l ')),
  ['Menu', { case: 'menu' }, 'ArrowUp Enter', { open: false, ran: 'Print' }],
];
for (const row of BEFORE_ITEM) {
  define(row, [[30, 50], [75, 50]], click, 'button', []);
}
// ADR 04 Amendments 2026-12-25, "the keys in a menu's filter before its script": the filter's input had the focus, and nothing told C# of its text.
const BEFORE_FILTER: typeof REOPENED = [
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'ArrowDown ArrowDown Enter Tab', { open: false, ran: 'Oslo', focus: 'check' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l ArrowDown Enter', { open: false, ran: 'Oslo', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l i ArrowDown Enter', { open: false, ran: 'Lima', focus: 'trigger' }],
  ['Menu with a filter', { case: 'menu-filter' }, '@trigger l Enter', { open: true, text: 'l' }],
  ['Menu with a filter', { case: 'menu-filter' }, 'Enter l Escape', { open: false, focus: 'trigger' }],
];
for (const row of BEFORE_FILTER) {
  define(row, [[30, 50], [75, 50], [150, 50]], click, 'menu-filter', row[2] === 'Enter l Escape' ? '@coverage' : []);
}
// ADR 04 Amendments 2026-12-29, "an open for a trigger that has gone": the page shows the trigger until C#'s render reaches it, on Server alone.
for (const [pace, delay] of [[30, 75], [75, 100], [110, 100]] as const) {
  test(`port: a press on a menu's trigger that C# has removed opens nothing: ${pace} ms a step, ${delay} ms each way`, async ({ page, mode }) => {
    test.skip(mode !== 'server', 'a press on WebAssembly finds the trigger gone');
    const circuit = await delayCircuit(page, 0);
    await page.goto(`/${mode}/form-comparison?case=menu-row`);
    const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-trigger-attached="true"]');
    await expect(fixture).toBeAttached();
    await page.waitForTimeout(300);
    circuit.oneWayMs = delay;
    const trigger = await pointOf(page.getByTestId('trigger'));

    await click(page, await pointOf(page.getByTestId('remove')));
    await page.waitForTimeout(pace);
    await expect(page.getByTestId('trigger')).toBeAttached();
    await click(page, trigger);
    await expect(page.getByTestId('trigger')).toHaveCount(0);
    await page.waitForTimeout(1_500);

    expect([await page.getByTestId('menu').count(), await fixture.getAttribute('data-open-changes')]).toEqual([0, '']);
  });
}
// ADR 04 Amendments 2026-12-30, "an arrow on a trigger that has gone": the menu counted as open for some 15 s, and took the dialog's Escape.
for (const [pace, delay] of [[30, 75], [75, 100], [110, 150]] as const) {
  test(`port: an arrow on a menu's trigger that C# has removed leaves the next Escape to the dialog around: ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage-server' }, async ({ page, mode }) => {
    test.skip(mode !== 'server', 'a key on WebAssembly finds the trigger gone');
    const circuit = await delayCircuit(page, 0);
    await page.goto(`/${mode}/form-comparison?case=dialog-row`);
    await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-trigger-attached="true"]')).toBeAttached();
    await click(page, await pointOf(page.getByTestId('trigger')));
    await expect(page.getByTestId('remove')).toBeFocused();
    await page.waitForTimeout(500);
    circuit.oneWayMs = delay;
    const row = page.getByTestId('row');

    await click(page, await pointOf(page.getByTestId('remove')));
    await row.focus();
    await page.waitForTimeout(pace);
    await page.keyboard.press('ArrowDown');
    await expect(row).toBeAttached();
    await expect(row).toHaveCount(0);
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('popup')).toHaveCount(0, { timeout: 2_000 });
    expect(await page.getByTestId('menu').count()).toBe(0);
  });
}
// ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came": for a round trip the page took a new popup's Close for any other
// button, and for another one nothing gave the focus back. The keys ran in the closing popup, or from the page's start.
for (const [name, family] of [['Dialog', 'dialog'], ['Dialog the page removes', 'dialog-if']] as const) {
  for (const later of [0, 150, 300]) {
    test(`port: ${name}: Tab Space behind a Close pressed ${later} ms after it shows: 110 ms a step, 150 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      await page.goto(`/${mode}/form-comparison?case=${family}`);
      await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"][data-trigger-attached="true"]')).toBeAttached();
      await page.waitForTimeout(300);
      if (circuit !== null) {
        circuit.oneWayMs = 150;
      }
      await click(page, await pointOf(page.getByTestId('trigger')));
      // Each frame: a locator looks less often.
      await page.waitForFunction(() => (document.querySelector('[data-testid="close"]')?.getBoundingClientRect().width ?? 0) > 0, null, { polling: 'raf' });
      await page.waitForTimeout(later);
      for (const step of ['@close', 'Tab', 'Space']) {
        await (step === '@close' ? click(page, await pointOf(page.getByTestId('close'))) : page.keyboard.press(step));
        await page.waitForTimeout(110);
      }
      const ending: Ending = { open: false, focus: 'check', checked: true };

      await expect.poll(() => endOf(page, ending)).toEqual(ending);
      await page.waitForTimeout(1_500);
      expect(await endOf(page, ending)).toEqual(ending);
    });
  }
}
// ADR 04 Amendments 2026-12-29, "a Tab in the frame before a submenu takes the focus": on Server the submenu closed alone, and its trigger kept the
// focus. That frame is too short to meet at a pace, so the page's frames wait for the Tab.
test('port: Menu: a Tab in the frame before a submenu takes the focus leaves the menus', async ({ page, mode }) => {
  test.skip(mode !== 'server', 'in Base UI the frame comes with the key, and the item takes the focus back');
  await page.goto(`/${mode}/form-comparison?case=menu`);
  await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"][data-trigger-attached="true"]')).toBeAttached();
  await page.getByTestId('trigger').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const share = page.getByTestId('share');
  await expect(share).toBeFocused();
  const release = await page.evaluateHandle(() => {
    const { requestAnimationFrame, cancelAnimationFrame } = window;
    const held: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => held.push(callback);
    window.cancelAnimationFrame = (id) => {
      held[id - 1] = () => {};
    };
    return () => {
      Object.assign(window, { requestAnimationFrame, cancelAnimationFrame });
      held.forEach((callback) => requestAnimationFrame(callback));
    };
  });
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Mail' })).toHaveAttribute('data-highlighted');
  await expect(share).toBeFocused();
  await page.keyboard.press('Tab');
  await release.evaluate((run) => run());
  await expect(page.getByTestId('check')).toBeFocused();
  await expect(page.getByTestId('trigger')).toHaveAttribute('aria-expanded', 'false');
  // The item takes nothing back.
  await page.waitForTimeout(500);
  await expect(page.getByTestId('check')).toBeFocused();
});
test.describe('with a finger', () => {
  test.use({ hasTouch: true });
  for (const row of TAPPED) {
    define(row, [[30, 50], [75, 50], [110, 100], [220, 100]], tapAt);
  }
});
