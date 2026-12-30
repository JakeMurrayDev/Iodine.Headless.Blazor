import { type Locator } from '@playwright/test';
import { expect, test, type Page } from './helpers';
import { expectNoFindings, gotoAccessibility, type AcceptedFinding } from './accessibility.helpers';

// axe-core over the accessibility fixtures (tests/Iodine.Headless.Blazor.Fixtures.Client/Accessibility/): pages composed as
// a consumer composes them, every family in its meaningful states. axe judges rules a machine can decide (a name exists,
// a role has the children and states it needs, nothing focusable is hidden); accessibility.tree.spec.ts and
// accessibility.behavior.spec.ts cover what it cannot.
//
// One render mode, `server`: the attributes axe reads are rendered by the same C# and written by the same JavaScript
// modules on both, L2 asserts the rendered ones without a mode, and every family's L4 spec already runs its attribute and
// focus titles on both modes. A second pass over an identical DOM would double the cost and find nothing new.
test.skip(({ mode }) => mode !== 'server', 'axe reads the DOM, which the two render modes share');

/** The states in which a list hides the page: its input is outside the popup. */
const COMBOBOX_OPEN = [
  'fields: combobox open',
  'lists: combobox open',
  'lists: combobox empty',
  'lists: combobox with chips open',
  'lists: combobox loading',
  'lists: combobox loaded',
  'lists: autocomplete open',
];

/** The states in which a modal popup hides the page and keeps the focus. */
const MODAL_OPEN = [
  'menus: context menu open',
  'overlays: dialog open',
  'overlays: nested dialog open',
  'overlays: select in a dialog open',
  'overlays: popover in a dialog open',
  'overlays: alert dialog open',
  'overlays: drawer open',
];

/** The states in which a popup has focus guards around it. */
const GUARDED = [
  'fields: select open',
  'lists: grouped select open',
  'lists: multiple select open',
  'lists: combobox with its input in the popup open',
  'lists: autocomplete grid open',
  'menus: menubar menu open',
  'menus: menu and submenu open',
  'menus: filterable menu open',
  'menus: filterable menu empty',
  'overlays: non-modal dialog open',
  'overlays: popover open',
  'toasts: viewport focused',
  ...MODAL_OPEN,
];

/**
 * The accepted findings: the whole list, each on the narrowest rule and elements, in the states that show it. Everything
 * else axe reports fails the test. An entry that stops occurring fails too.
 */
const ACCEPTED: readonly AcceptedFinding[] = [
  {
    rule: 'region',
    selector: '[data-base-ui-portal], [data-base-ui-portal] *',
    states: [
      'fields: select open',
      'fields: combobox open',
      'lists: grouped select open',
      'lists: multiple select open',
      'lists: combobox open',
      'lists: combobox with chips open',
      'lists: combobox loaded',
      'lists: autocomplete open',
      'menus: menubar menu open',
      'menus: menu and submenu open',
      'menus: context menu open',
      'overlays: select in a dialog open',
      'overlays: tooltip open',
      'overlays: preview card open',
    ],
    reason:
      'A portal puts its popup at the end of the body, outside the landmarks, as Base UI does (floating-ui-react/components/FloatingPortal.tsx). ' +
      'The rule is a best practice for content a reader comes across; a popup is reached from its trigger, which has the focus or points at it. ' +
      'A consumer who wants it inside a landmark gives the portal a Container.',
  },
  {
    rule: 'aria-hidden-focus',
    on: ['chromium', 'firefox'],
    selector: 'span[data-base-ui-focus-guard]',
    states: ['disclosure: navigation menu open'],
    reason:
      'The focus guards around a popup that does not trap the focus: empty elements that take the Tab key at the edge of the popup and pass the focus on at once ' +
      '(utils/FocusGuard.tsx). They never keep the focus, so a reader is never on a hidden element.',
  },
  {
    rule: 'aria-hidden-focus',
    selector: '[aria-hidden="true"]:not(:focus):not(:focus-within)',
    states: COMBOBOX_OPEN,
    reason:
      'An open list whose input is outside the popup hides the rest of the page (FloatingFocusManager.tsx, isUntrappedTypeableCombobox) but does not trap the focus: ' +
      'Tab leaves the input, which closes the list and shows the page again before the next control is read (accessibility.behavior.spec.ts has the title). ' +
      'The selector leaves the element with the focus out, so a hidden input is still reported.',
  },
  {
    rule: 'page-has-heading-one',
    selector: 'html',
    states: COMBOBOX_OPEN,
    reason: 'The same hiding: the page has its level-one heading, hidden while the list is open.',
  },
  {
    rule: 'aria-hidden-focus',
    selector: '[role="alertdialog"][data-a11y-toast]',
    states: ['toasts: high priority'],
    reason:
      'A high-priority toast is read from a copy with the alert role, so the toast itself is hidden to be read once (toast/root/ToastRoot.tsx:469). ' +
      'The focus shows it in the same step: the copy goes and the toast is exposed (accessibility.behavior.spec.ts has the title).',
  },
  {
    rule: 'aria-command-name',
    on: ['webkit'],
    selector: 'span[data-base-ui-focus-guard][role="button"]',
    states: ['disclosure: navigation menu open', ...GUARDED],
    reason:
      'On WebKit the focus guards are buttons without a name instead of hidden elements, because VoiceOver moves the focus only to what it can reach (utils/FocusGuard.tsx). ' +
      'They pass the focus on as everywhere.',
  },
  {
    rule: 'aria-required-children',
    on: ['webkit'],
    selector: '[role="menubar"], [role="menu"]',
    states: ['menus: menubar menu open', 'menus: menu and submenu open'],
    reason: 'The same buttons: two of them stand beside the open menu\'s trigger, inside the menubar or the parent menu, which may own menu items alone.',
  },
  {
    rule: 'aria-hidden-focus',
    outcome: 'incomplete',
    on: ['webkit'],
    selector: 'span[data-base-ui-focus-guard][role="button"][aria-hidden="true"]',
    states: ['overlays: nested dialog open'],
    reason: 'The same buttons of the outer dialog, which is hidden while the inner one is open. axe asks whether the focus can reach them: the inner dialog keeps Tab inside.',
  },
  // What axe leaves to a person.
  {
    rule: 'aria-hidden-focus',
    outcome: 'incomplete',
    on: ['chromium', 'firefox'],
    selector: 'span[data-base-ui-focus-guard]',
    states: GUARDED,
    reason: 'The focus guards of the entry above. With something of the role dialog, or a modal popup, on the page, axe asks whether the focus can reach them: it can, and they pass it on.',
  },
  {
    rule: 'aria-hidden-focus',
    outcome: 'incomplete',
    selector: 'main[aria-hidden="true"], [role="dialog"][aria-hidden="true"]:not(:focus-within)',
    states: MODAL_OPEN,
    reason: 'The page, or the dialog, behind a modal popup. axe asks whether Tab can reach what is hidden: the popup keeps Tab inside (the Tab titles of dialog.spec.ts and of the other modal families).',
  },
  {
    rule: 'aria-hidden-focus',
    outcome: 'incomplete',
    selector: '[data-a11y-toast] button[aria-hidden="true"]:not(:focus)',
    states: ['toasts: low priority'],
    reason: 'The buttons of a toast are hidden until the viewport is expanded or has the focus (toast/close/ToastClose.tsx:47), so the focus shows a button in the same step.',
  },
  {
    rule: 'aria-required-children',
    outcome: 'incomplete',
    selector: '[role="listbox"]:empty, [role="menu"]:empty',
    states: ['lists: combobox empty', 'lists: combobox loading', 'menus: filterable menu empty'],
    reason:
      'A list without a match or a result yet has no options, and the input still controls it, as in Base UI (combobox/list/ComboboxList.tsx). ' +
      'The status region beside it says why it is empty.',
  },
  {
    rule: 'bypass',
    outcome: 'incomplete',
    selector: 'html',
    states: ['menus: context menu open'],
    reason: 'The page has its landmark and its headings, hidden while the menu is open; the menu has the focus and nothing to skip.',
  },
  {
    rule: 'color-contrast',
    outcome: 'incomplete',
    selector: 'body *',
    states: 'any',
    reason:
      'axe cannot measure text that something covers, nor an input without a value. The library has no colours, and the fixtures\' are measured wherever nothing is in front of them.',
  },
  {
    rule: 'target-size',
    outcome: 'incomplete',
    selector: 'input',
    states: 'any',
    reason: 'A popup covers a part of the input, so axe asks whether what is in front of it is a target. The input is measured in the states without a popup.',
  },
];

interface State {
  /** The fixture, quoted in full: `.github/scripts/classify-paths.mjs` finds a scoped run's specs by the names they quote. */
  readonly page: string;
  readonly state: string;
  readonly reach: (page: Page) => Promise<void>;
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Waits until a popup's initial focus has landed on it or inside it, so the scan sees the state a user is in. */
const focusLanded = (popup: Locator) => expect.poll(() => popup.evaluate((element) => element.contains(document.activeElement)), { message: 'the focus is in the popup' }).toBe(true);

const STATES: readonly State[] = [
  { page: 'accessibility-controls', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-controls',
    state: 'used',
    reach: async (page) => {
      await page.getByRole('checkbox', { name: 'Wrapped label' }).click();
      await page.getByRole('switch', { name: 'Wi-Fi' }).click();
      await page.getByRole('button', { name: 'Favourite' }).click();
      await page.getByRole('radio', { name: 'Small' }).click();
      await page.getByRole('checkbox', { name: 'Fruit' }).click();
      await expect(page.getByRole('checkbox', { name: 'Pear' })).toBeChecked();
      await expect(page.getByRole('radio', { name: 'Small' })).toBeChecked();
    },
  },
  { page: 'accessibility-fields', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-fields',
    state: 'invalid',
    reach: async (page) => {
      await button(page, 'Create').click();
      await expect(page.getByText('Enter the code')).toBeVisible();
    },
  },
  {
    page: 'accessibility-fields',
    state: 'select open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Size' }).click();
      await expect(page.getByRole('option', { name: 'Large' })).toBeVisible();
      // Without a value the popup around the listbox has the focus, as in Base UI, until a key or the pointer highlights an item.
      await focusLanded(page.locator('.a11y-popup[data-open]'));
    },
  },
  {
    page: 'accessibility-fields',
    state: 'combobox open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Region' }).click();
      await expect(page.getByRole('option', { name: 'Europe' })).toBeVisible();
    },
  },
  { page: 'accessibility-disclosure', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-disclosure',
    state: 'expanded',
    reach: async (page) => {
      await button(page, 'Why use it?').click();
      await button(page, 'Recovery keys').click();
      await page.getByRole('tab', { name: 'Issues' }).click();
      await page.getByRole('tab', { name: 'Security' }).click();
      await expect(page.getByText('To save time.')).toBeVisible();
      await expect(page.getByText('alien-bean-pasta')).toBeVisible();
      await expect(page.getByText('Your keys.')).toBeVisible();
    },
  },
  {
    page: 'accessibility-disclosure',
    state: 'navigation menu open',
    reach: async (page) => {
      await button(page, 'Products').click();
      await expect(page.getByRole('link', { name: 'Databases' })).toBeVisible();
    },
  },
  { page: 'accessibility-lists', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-lists',
    state: 'grouped select open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Produce' }).click();
      await expect(page.getByRole('option', { name: 'Carrot' })).toBeVisible();
      await focusLanded(page.getByRole('listbox'));
    },
  },
  {
    page: 'accessibility-lists',
    state: 'multiple select open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Languages' }).click();
      await expect(page.getByRole('option', { name: 'F#' })).toBeVisible();
      await focusLanded(page.getByRole('listbox'));
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox open',
    reach: async (page) => {
      await button(page, 'Show fruit').click();
      await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox empty',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Fruit' }).fill('zzz');
      await expect(page.getByText('No fruit found')).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox with chips open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Skills' }).click();
      await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox with its input in the popup open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Country' }).click();
      await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox loading',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Reviewer' }).click();
      await expect(page.getByText('Searching…')).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'combobox loaded',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Reviewer' }).click();
      await page.getByTestId('answer').click();
      await expect(page.getByText('2 people found')).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'autocomplete open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Tags' }).fill('a');
      await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-lists',
    state: 'autocomplete grid open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Choose a symbol' }).click();
      await expect(page.getByRole('gridcell', { name: 'Banana' })).toBeVisible();
    },
  },
  { page: 'accessibility-menus', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-menus',
    state: 'menubar menu open',
    reach: async (page) => {
      await page.getByRole('menuitem', { name: 'File' }).click();
      await expect(page.getByRole('menuitem', { name: 'New' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-menus',
    state: 'menu and submenu open',
    reach: async (page) => {
      await button(page, 'More actions').click();
      await page.getByRole('menuitem', { name: 'Share' }).click();
      await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-menus',
    state: 'filterable menu open',
    reach: async (page) => {
      await button(page, 'Commands').click();
      await expect(page.getByRole('menuitem', { name: 'Build' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-menus',
    state: 'filterable menu empty',
    reach: async (page) => {
      await button(page, 'Commands').click();
      await page.getByRole('searchbox', { name: 'Filter commands' }).fill('zzz');
      await expect(page.getByText('No commands')).toBeVisible();
    },
  },
  {
    page: 'accessibility-menus',
    state: 'context menu open',
    reach: async (page) => {
      await page.getByTestId('canvas').click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Export' })).toBeVisible();
    },
  },
  { page: 'accessibility-overlays', state: 'at rest', reach: async () => {} },
  { page: 'accessibility-overlays', state: 'dialog open', reach: openProfile },
  {
    page: 'accessibility-overlays',
    state: 'nested dialog open',
    reach: async (page) => {
      await openProfile(page);
      await button(page, 'Change photo').click();
      await focusLanded(page.getByRole('dialog', { name: 'Photo' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'select in a dialog open',
    reach: async (page) => {
      await openProfile(page);
      await page.getByRole('combobox', { name: 'Role' }).click();
      await expect(page.getByRole('option', { name: 'Operator' })).toBeVisible();
      await focusLanded(page.getByRole('listbox'));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'popover in a dialog open',
    reach: async (page) => {
      await openProfile(page);
      await button(page, 'Help').click();
      await focusLanded(page.getByRole('dialog', { name: 'About roles' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'non-modal dialog open',
    reach: async (page) => {
      await button(page, 'Find').click();
      await focusLanded(page.getByRole('dialog', { name: 'Find in page' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'alert dialog open',
    reach: async (page) => {
      await button(page, 'Discard draft').click();
      await focusLanded(page.getByRole('alertdialog', { name: 'Discard draft?' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'drawer open',
    reach: async (page) => {
      await button(page, 'Open cart').click();
      await focusLanded(page.getByRole('dialog', { name: 'Cart' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'popover open',
    reach: async (page) => {
      await button(page, 'Inbox').click();
      await focusLanded(page.getByRole('dialog', { name: 'Inbox' }));
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'tooltip open',
    reach: async (page) => {
      await button(page, 'Bold').hover();
      await expect(page.locator('[data-base-ui-portal]').getByText('Bold')).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'preview card open',
    reach: async (page) => {
      await page.getByRole('link', { name: 'typography' }).hover();
      await expect(page.getByText('The art of arranging type.')).toBeVisible();
    },
  },
  { page: 'accessibility-toasts', state: 'at rest', reach: async () => {} },
  {
    page: 'accessibility-toasts',
    state: 'low priority',
    reach: async (page) => {
      await button(page, 'Save').click();
      await expect(page.getByRole('dialog', { name: 'Saved' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-toasts',
    state: 'high priority',
    reach: async (page) => {
      await button(page, 'Pay').click();
      await expect(page.getByRole('alert')).toContainText('Payment failed');
    },
  },
  {
    page: 'accessibility-toasts',
    state: 'viewport focused',
    reach: async (page) => {
      await button(page, 'Archive').click();
      await button(page, 'Pay').click();
      await expect(page.getByRole('alert')).toContainText('Payment failed');
      await page.keyboard.press('F6');
      await expect(page.getByRole('region', { name: 'Notifications' })).toBeFocused();
      await expect(page.getByRole('alertdialog', { name: 'Payment failed' })).toBeVisible();
    },
  },
];

async function openProfile(page: Page): Promise<void> {
  await button(page, 'Edit profile').click();
  await focusLanded(page.getByRole('dialog', { name: 'Profile' }));
  // The parts inside the popup have attached as well, so the next press is not lost.
  await expect(page.locator('[data-fixture]')).toHaveAttribute('data-attached', 'true');
}

for (const { page: fixture, state, reach } of STATES) {
  const name = `${fixture.replace('accessibility-', '')}: ${state}`;
  // The one state with a finding in v1.0.0-rc.2: the open list hid its focused input.
  test(name, { tag: name === 'lists: combobox open' ? [] : '@coverage' }, async ({ page, mode }) => {
    await gotoAccessibility(page, mode, fixture);
    await reach(page);
    await expectNoFindings(page, name, ACCEPTED);
  });
}

// The checks above can fail: the same call, over the same page, with a defect planted in it.
test('a planted violation is reported', { tag: '@coverage' }, async ({ page, mode }) => {
  await gotoAccessibility(page, mode, 'accessibility-controls');
  await button(page, 'Close panel').evaluate((element) => element.removeAttribute('aria-label'));
  await expect(expectNoFindings(page, 'controls: planted', [])).rejects.toThrow(/button-name \(critical\)/);
});

test('a planted result axe leaves to a person is reported', { tag: '@coverage' }, async ({ page, mode }) => {
  await gotoAccessibility(page, mode, 'accessibility-controls');
  // A name on an element without a role: axe cannot tell whether a screen reader reads it.
  await page.getByRole('heading', { level: 1 }).evaluate((element) => element.insertAdjacentHTML('afterend', '<div tabindex="-1" aria-label="Planted">Planted</div>'));
  await expect(expectNoFindings(page, 'controls: planted', [])).rejects.toThrow(/aria-prohibited-attr \(needs review, serious\)/);
});

test('an accepted finding that no longer occurs is reported', { tag: '@coverage' }, async ({ page, mode }) => {
  await gotoAccessibility(page, mode, 'accessibility-controls');
  const stale: AcceptedFinding = { rule: 'button-name', selector: 'button', states: ['controls: at rest'], reason: 'stale' };
  await expect(expectNoFindings(page, 'controls: at rest', [stale])).rejects.toThrow(/button-name on button/);
});
