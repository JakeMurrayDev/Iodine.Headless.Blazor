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
];

interface State {
  /** The fixture, quoted in full: `.github/scripts/classify-paths.mjs` finds a scoped run's specs by the names they quote. */
  readonly page: string;
  readonly state: string;
  readonly reach: (page: Page) => Promise<void>;
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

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
    },
  },
  {
    page: 'accessibility-lists',
    state: 'multiple select open',
    reach: async (page) => {
      await page.getByRole('combobox', { name: 'Languages' }).click();
      await expect(page.getByRole('option', { name: 'F#' })).toBeVisible();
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
      await expect(page.getByRole('dialog', { name: 'Photo' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'select in a dialog open',
    reach: async (page) => {
      await openProfile(page);
      await page.getByRole('combobox', { name: 'Role' }).click();
      await expect(page.getByRole('option', { name: 'Operator' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'popover in a dialog open',
    reach: async (page) => {
      await openProfile(page);
      await button(page, 'Help').click();
      await expect(page.getByRole('dialog', { name: 'About roles' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'non-modal dialog open',
    reach: async (page) => {
      await button(page, 'Find').click();
      await expect(page.getByRole('dialog', { name: 'Find in page' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'alert dialog open',
    reach: async (page) => {
      await button(page, 'Discard draft').click();
      await expect(page.getByRole('alertdialog', { name: 'Discard draft?' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'drawer open',
    reach: async (page) => {
      await button(page, 'Open cart').click();
      await expect(page.getByRole('dialog', { name: 'Cart' })).toBeVisible();
    },
  },
  {
    page: 'accessibility-overlays',
    state: 'popover open',
    reach: async (page) => {
      await button(page, 'Inbox').click();
      await expect(page.getByRole('dialog', { name: 'Inbox' })).toBeVisible();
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
  await expect(page.getByRole('dialog', { name: 'Profile' })).toBeVisible();
  // The parts inside the popup have attached as well, so the next press is not lost.
  await expect(page.locator('[data-fixture]')).toHaveAttribute('data-attached', 'true');
}

for (const { page: fixture, state, reach } of STATES) {
  const name = `${fixture.replace('accessibility-', '')}: ${state}`;
  test(name, { tag: '@coverage' }, async ({ page, mode }) => {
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

test('an accepted finding that no longer occurs is reported', { tag: '@coverage' }, async ({ page, mode }) => {
  await gotoAccessibility(page, mode, 'accessibility-controls');
  const stale: AcceptedFinding = { rule: 'button-name', selector: 'button', states: ['controls: at rest'], reason: 'stale' };
  await expect(expectNoFindings(page, 'controls: at rest', [stale])).rejects.toThrow(/button-name on button/);
});
