import { expect, test } from './helpers';
import { accessibilityTree, describeNodes, gotoAccessibility } from './accessibility.helpers';

// What Chromium hands to assistive technology for the accessibility fixtures: every interactive part once, with the name,
// description and states the browser computes. The attributes have their own L2 titles; these show that they resolve (an
// `aria-labelledby` to an element that is not there names nothing), that a label's text is the whole name, and that a
// hidden form input or a decorative element is neither exposed nor a Tab stop. It is evidence about the tree, not about
// what a screen reader says: tests/accessibility/manual-matrix.md is for that.
//
// Chromium only: the full tree comes from the DevTools protocol. One render mode: see accessibility.spec.ts.
test.skip(({ browserName }) => browserName !== 'chromium', 'the accessibility tree comes from the DevTools protocol');
test.skip(({ mode }) => mode !== 'server', 'the tree is computed from the DOM, which the two render modes share');

const CONTROLS = ['button', 'checkbox', 'combobox', 'link', 'radio', 'slider', 'switch', 'textbox'];
const GROUPS = ['group', 'radiogroup', 'toolbar'];

test.describe('names, descriptions and states', { tag: '@coverage' }, () => {
  test('buttons, checkboxes, switches and radios take the whole label, however it is attached', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-controls');

    expect(describeNodes(await accessibilityTree(page, ...CONTROLS, ...GROUPS))).toEqual([
      'button "Save"',
      'button "Close panel"',
      'button "Publish" disabled=true',
      'button "Submitting" disabled=true',
      'button "Custom element"',
      'button "Favourite" pressed=false',
      'button "Bold" pressed=true',
      'button "Italic" pressed=false disabled=true',
      'group "Alignment"',
      'button "Left" pressed=true',
      'button "Centre" pressed=false',
      'button "Right" pressed=false disabled=true',
      'toolbar "Formatting"',
      'button "Undo"',
      'button "Redo" disabled=true',
      'group "Number format"',
      'button "Format as currency"',
      'button "Format as percent"',
      'textbox "Font size"',
      'link "Help"',
      'checkbox "Wrapped label" checked=false',
      'checkbox "For label" checked=true',
      'checkbox "Mixed" checked=mixed',
      'checkbox "Disabled checkbox" checked=false disabled=true',
      'checkbox "Read-only checkbox" checked=true',
      'checkbox "Required checkbox" checked=false',
      'group "Fruit"',
      'checkbox "Fruit" checked=mixed',
      'checkbox "Apple" checked=true',
      'checkbox "Pear" checked=false',
      'switch "Wi-Fi" checked=false',
      'switch "Bluetooth" checked=true',
      'switch "Disabled switch" checked=false disabled=true',
      'switch "Read-only switch" checked=false',
      'switch "Required switch" checked=false',
      'radiogroup "Size"',
      'radio "Small" checked=false',
      'radio "Medium" checked=true',
      'radio "Large" checked=false disabled=true',
      'radiogroup "Plan"',
      'radio "Free" checked=false',
      'radio "Paid" checked=false',
      'radiogroup "Region"',
      'radio "Europe" checked=true',
      'radio "America" checked=false',
      'radiogroup "Archived" disabled=true',
      'radio "Yes" checked=false disabled=true',
      'radio "No" checked=false disabled=true',
    ]);
  });

  test('progress, meter, avatar and separator are named and decorative text is not read twice', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-controls');

    expect(describeNodes(await accessibilityTree(page, 'progressbar', 'meter', 'image'))).toEqual([
      'progressbar "Export data"',
      'progressbar "Loading results"',
      'progressbar "Upload"',
      'meter "Storage used"',
      'image "Ada Lovelace"',
      'image "Grace Hopper"',
    ]);
  });

  test('a field names and describes every control', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');
    const form = (await accessibilityTree(page, ...CONTROLS, ...GROUPS)).slice(0, FIELDS.length);

    expect(describeNodes(form)).toEqual(FIELDS);
  });

  test('an invalid submit adds every message to its control and marks it invalid', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Enter the code')).toBeVisible();
    const form = (await accessibilityTree(page, ...CONTROLS, ...GROUPS)).slice(0, FIELDS.length);

    expect(describeNodes(form)).toEqual([
      'textbox "Server name" (Three or more characters Enter a server name) invalid=true',
      'textbox "Notes" (Enter a note) invalid=true',
      'checkbox "Accept terms" (You can read them later Accept the terms) checked=false invalid=true',
      'switch "Backups" (Nightly copies Turn backups on) checked=false invalid=true',
      'radiogroup "Storage" (Where the data lives Choose the storage) invalid=true',
      'radio "Solid state" (Where the data lives Choose the storage) checked=false invalid=true',
      'radio "Hard disk" (Where the data lives Choose the storage) checked=false invalid=true',
      'group "Protocols" (Choose a protocol)',
      'checkbox "HTTP" (Choose a protocol) checked=false invalid=true',
      'checkbox "SSH" (Choose a protocol) checked=false invalid=true',
      'combobox "Size" (Memory and cores Choose a size) expanded=false invalid=true hasPopup=listbox',
      'group ""',
      'combobox "Region" (Close to your users Choose a region) expanded=false invalid=true hasPopup=listbox',
      'button "Region" (Close to your users Choose a region) expanded=false invalid=true hasPopup=listbox',
      'group ""',
      'button "Decrease"',
      'textbox "Instances" (From 1 to 64 Enter a number) invalid=true roledescription=Number field',
      'button "Increase"',
      // The slots are not marked invalid: OTPFieldInput.tsx:162 reads the field's own `Invalid` only (OTP-ARIA-09). The
      // group carries the message.
      'group "Verification code" (Sent to your phone Enter the code)',
      'textbox "Verification code"',
      'textbox "Character 2 of 3"',
      'textbox "Character 3 of 3"',
      'group "Volume" (Applies to alerts)',
      'slider "Volume" (Applies to alerts)',
      'button "Create"',
    ]);
  });

  test('controls outside a field take a native label or aria-label', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');
    const plain = (await accessibilityTree(page, ...CONTROLS, ...GROUPS)).slice(FIELDS.length);

    expect(describeNodes(plain)).toEqual([
      'group "Sound"',
      'group ""',
      'slider "Lowest"',
      'slider "Highest"',
      'group ""',
      'slider "Balance"',
      'group ""',
      'slider "Disabled slider" disabled=true',
      'group ""',
      'button "Decrease"',
      'textbox "Amount" roledescription=Number field',
      'button "Increase"',
      'textbox "Disabled amount" disabled=true roledescription=Number field',
      'textbox "Read-only amount" roledescription=Number field',
      'group "One-time code"',
      'textbox "One-time code"',
      'textbox "Character 2 of 2"',
      'combobox "Disabled select" expanded=false disabled=true hasPopup=listbox',
      'combobox "Read-only select" expanded=false hasPopup=listbox',
      'combobox "Disabled combobox" expanded=false disabled=true hasPopup=listbox',
      'combobox "Read-only combobox" expanded=false hasPopup=listbox',
    ]);
  });

  test('an open menu and its submenu take their triggers\' names and give every kind of item its state', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-menus');
    await page.getByRole('button', { name: 'More actions' }).press('Enter');
    // By pointer: a keyboard open leaves `aria-expanded` out on a Mac (MenuSubmenuTrigger.tsx:27, MNU-A11Y-01).
    await page.getByRole('menuitem', { name: 'Share' }).click();
    await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
    // The submenu's owner comes with a render after the submenu's own; the tree below is read once.
    await expect(page.getByRole('menu', { name: 'More actions' }).locator('span[aria-owns]')).toHaveCount(1);

    expect(describeNodes(await accessibilityTree(page, 'button', 'group', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'separator'))).toEqual([
      'menubar "Editor"',
      'menuitem "File" expanded=false hasPopup=menu',
      'menuitem "Edit" expanded=false hasPopup=menu',
      'menuitem "Help" expanded=false disabled=true hasPopup=menu',
      'button "More actions" expanded=true hasPopup=menu',
      'menu "More actions"',
      'menuitem "Rename"',
      'menuitem "Delete" disabled=true',
      'menuitem "Open in a new tab"',
      'separator ""',
      'group "Show"',
      'menuitemcheckbox "Minimap" checked=true',
      'menuitemcheckbox "Sidebar" checked=false',
      'group "Sort by"',
      'menuitemradio "Name" checked=true',
      'menuitemradio "Date" checked=false',
      'menuitem "Share" expanded=true hasPopup=menu',
      // The `aria-owns` element that puts the portaled submenu under its trigger.
      'group ""',
      'menu "Share"',
      'menuitem "Copy link"',
      'menuitem "Email"',
      'button "Commands" expanded=false hasPopup=dialog',
    ]);
  });

  test('lists name their groups, options and chips, and an input inside the popup belongs to a named dialog', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-lists');
    const list = async () => describeNodes(await accessibilityTree(page, 'dialog', 'grid', 'gridcell', 'group', 'listbox', 'option', 'row'));

    await page.getByRole('combobox', { name: 'Produce' }).press('Enter');
    await expect(page.getByRole('option', { name: 'Pear' })).toBeFocused();
    // The listbox has no name of its own (SelectPopup.tsx:441, SelectList.tsx:33): the trigger that has it open is named.
    expect((await list()).slice(0, 7)).toEqual([
      'listbox ""',
      'group "Fruit"',
      'option "Apple"',
      'option "Pear" selected=true',
      'group "Vegetables"',
      'option "Carrot"',
      'option "Leek" disabled=true',
    ]);
    await page.keyboard.press('Escape');

    await page.getByRole('combobox', { name: 'Country' }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Search countries' })).toBeFocused();
    expect((await list()).filter((line) => !line.startsWith('group'))).toEqual(['dialog "Pick a country"', 'listbox ""', 'option "Apple"', 'option "Banana"', 'option "Cherry"', 'option "Pear"']);
    await page.keyboard.press('Escape');

    await page.getByRole('combobox', { name: 'Choose a symbol' }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Search symbols' })).toBeFocused();
    expect((await list()).filter((line) => !line.startsWith('group'))).toEqual([
      'dialog "Choose a symbol"',
      'grid "Symbols"',
      'row "Apple Banana"',
      'gridcell "Apple"',
      'gridcell "Banana"',
      'row "Cherry Pear"',
      'gridcell "Cherry"',
      'gridcell "Pear"',
    ]);
  });

  test('dialogs take their title and description, an alert dialog its own role', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-overlays');
    const dialogs = async () => describeNodes(await accessibilityTree(page, 'alertdialog', 'dialog'));

    for (const [trigger, dialog] of [
      ['Edit profile', 'dialog "Profile" (Shown to your team)'],
      ['Discard draft', 'alertdialog "Discard draft?" (You cannot undo this)'],
      ['Open cart', 'dialog "Cart" (Two items)'],
      ['Inbox', 'dialog "Inbox" (No new messages)'],
    ] as const) {
      await page.getByRole('button', { name: trigger }).press('Enter');
      await expect.poll(dialogs, trigger).toEqual([dialog]);
      await page.keyboard.press('Escape');
      await expect.poll(dialogs, trigger).toEqual([]);
    }
  });

  test('an accordion, a collapsible, tabs and a navigation menu name what they open', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-disclosure');
    await page.getByRole('button', { name: 'Recovery keys' }).click();
    await page.getByRole('button', { name: 'Products' }).press('Enter');
    await expect(page.getByRole('link', { name: 'Databases' })).toBeVisible();

    expect(describeNodes(await accessibilityTree(page, 'button', 'link', 'navigation', 'region', 'tab', 'tablist', 'tabpanel'))).toEqual([
      'navigation "Site"',
      'button "Products" expanded=true',
      'link "Databases"',
      'link "Storage"',
      'button "Company" expanded=false',
      'link "Pricing"',
      'region "Accordion"',
      'button "What is it?" expanded=true',
      'region "What is it?"',
      'button "Why use it?" expanded=false',
      'button "When is it ready?" expanded=false disabled=true',
      'region "Collapsible"',
      'button "Recovery keys" expanded=true',
      'button "Locked keys" expanded=false disabled=true',
      'region "Tabs"',
      'tablist "Project"',
      'tab "Overview" selected=true',
      'tab "Issues"',
      'tab "Wiki" disabled=true',
      'tabpanel "Overview"',
      'tablist "Settings"',
      'tab "Profile" selected=true',
      'tab "Security"',
      'tabpanel "Profile"',
      'region "Scroll area"',
      'region "Release notes"',
      // The popup is a `nav` of its own at the end of the body (NavigationMenuPopup.tsx); its content hangs under the trigger.
      'navigation ""',
    ]);
  });
});

/** The `New server` form at rest. */
const FIELDS = [
  'textbox "Server name" (Three or more characters)',
  'textbox "Notes"',
  'checkbox "Accept terms" (You can read them later) checked=false',
  'switch "Backups" (Nightly copies) checked=false',
  'radiogroup "Storage" (Where the data lives)',
  'radio "Solid state" (Where the data lives) checked=false',
  'radio "Hard disk" (Where the data lives) checked=false',
  'group "Protocols"',
  'checkbox "HTTP" checked=false',
  'checkbox "SSH" checked=false',
  'combobox "Size" (Memory and cores) expanded=false hasPopup=listbox',
  'group ""',
  'combobox "Region" (Close to your users) expanded=false hasPopup=listbox',
  'button "Region" (Close to your users) expanded=false hasPopup=listbox',
  'group ""',
  'button "Decrease"',
  'textbox "Instances" (From 1 to 64) roledescription=Number field',
  'button "Increase"',
  'group "Verification code" (Sent to your phone)',
  'textbox "Verification code"',
  'textbox "Character 2 of 3"',
  'textbox "Character 3 of 3"',
  'group "Volume" (Applies to alerts)',
  'slider "Volume" (Applies to alerts)',
  'button "Create"',
];
