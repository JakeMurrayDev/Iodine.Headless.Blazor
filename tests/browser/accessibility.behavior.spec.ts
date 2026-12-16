import { type Locator } from '@playwright/test';
import { expect, test as base, type Page } from './helpers';
import { restartTracing } from './helpers/test';
import { accessibilityTree, accessibleFocus, describeNodes, gotoAccessibility, tabOrder } from './accessibility.helpers';

// What a keyboard or screen reader user meets across families: the Tab order, labels that work when pressed, what a popup
// hides and gives back, where an error is found, what is announced, and what reduced motion and a small viewport change.
// Each family's own spec has its keys and its focus rows; these titles are the combinations between them, read through the
// browser's accessibility tree. Chromium only where the tree is read (DevTools protocol). Both render modes: JavaScript
// moves the focus and hides the page, and C# answers it.
//
// A title that reads the tree of a modal popup waits for the focus first. Chromium refuses to hide an element that still
// holds the focus when it computes the tree, and does not ask again; the popup hides the page in one task and moves the focus
// in the next animation frame, before that frame's tree (FloatingFocusManager.tsx, enqueueFocus.ts). Reading the tree over
// the DevTools protocol computes it at once, between the two. For the same reason the page keeps its own clock: `page.clock`
// answers `requestAnimationFrame` from a timer, so a real frame can come in between.
const test = base.extend({
  page: async ({ workerContext, trace }, use, testInfo) => {
    await restartTracing(workerContext, trace, testInfo);
    const page = await workerContext.newPage();
    await use(page);
    await page.close();
  },
});

test.skip(({ browserName }) => browserName !== 'chromium', 'the accessibility tree comes from the DevTools protocol');

/** Waits until the focus is inside a popup. */
const focusInside = (popup: Locator) => expect(popup.locator(':focus')).toHaveCount(1);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The exposed controls, as `role "name"` lines. */
async function exposed(page: Page): Promise<string[]> {
  const nodes = await accessibilityTree(page, 'alertdialog', 'button', 'combobox', 'dialog', 'heading', 'link', 'listbox', 'option', 'textbox');
  return nodes.map((node) => `${node.role} "${node.name.trim()}"`);
}

/** How many elements are hidden from a screen reader: at rest, the decoration and the hidden form inputs. */
const hiddenCount = (page: Page) => page.locator('[aria-hidden="true"], [inert], [data-base-ui-inert]').count();

const PAGE = ['heading "Overlays"', 'button "Edit profile"', 'button "Find"', 'button "Discard draft"', 'button "Open cart"', 'button "Inbox"', 'button "Bold"', 'link "typography"'];

test.describe('keyboard', { tag: '@coverage' }, () => {
  test('every control is one Tab stop, a composite widget is one, and no hidden form input is', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-controls');

    expect(await tabOrder(page)).toEqual([
      'button "Save"',
      'button "Close panel"',
      'button "Submitting"',
      'button "Custom element"',
      'button "Favourite"',
      'button "Bold"',
      'button "Left"',
      'button "Undo"',
      'checkbox "Wrapped label"',
      'checkbox "For label"',
      'checkbox "Mixed"',
      'checkbox "Read-only checkbox"',
      'checkbox "Required checkbox"',
      'checkbox "Fruit"',
      'checkbox "Apple"',
      'checkbox "Pear"',
      'switch "Wi-Fi"',
      'switch "Bluetooth"',
      'switch "Read-only switch"',
      'switch "Required switch"',
      'radio "Medium"',
      'radio "Free"',
      'radio "Europe"',
      // A disabled group keeps its one Tab stop, as in Base UI (RAD-FOC-01).
      'radio "Yes"',
    ]);
  });

  test('a form is walked one control at a time, its step buttons and popup buttons left out', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');

    expect((await tabOrder(page)).slice(0, 14)).toEqual([
      'textbox "Server name"',
      'textbox "Notes"',
      'checkbox "Accept terms"',
      'switch "Backups"',
      'radio "Solid state"',
      'checkbox "HTTP"',
      'checkbox "SSH"',
      'combobox "Size"',
      'combobox "Region"',
      'textbox "Instances"',
      'textbox "Verification code"',
      'slider "Volume"',
      'button "Create"',
      'slider "Lowest"',
    ]);
  });
});

// The label is inside the number field's root, which renders it again when the input claims its id.
test('port: pressing the label inside a number field moves the focus to its input', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  await gotoAccessibility(page, mode, 'accessibility-fields');

  await page.locator('form').getByText('Instances', { exact: true }).click();

  await expect(page.getByRole('textbox', { name: 'Instances' })).toBeFocused();
});

test.describe('labels', { tag: '@coverage' }, () => {
  test('pressing a field label moves the focus to its control, and turns a checkbox or a switch on once', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');
    const press = (text: string) => page.locator('form').getByText(text, { exact: true }).click();

    for (const [label, focused] of [
      ['Server name', 'textbox "Server name"'],
      ['Notes', 'textbox "Notes"'],
      ['Size', 'combobox "Size"'],
      ['Region', 'combobox "Region"'],
      ['Verification code', 'textbox "Verification code"'],
      ['Volume', 'slider "Volume"'],
    ] as const) {
      await press(label);
      await expect.poll(() => accessibleFocus(page), label).toBe(focused);
    }

    await press('Accept terms');
    await expect(page.getByRole('checkbox', { name: 'Accept terms' })).toBeChecked();
    await press('Backups');
    await expect(page.getByRole('switch', { name: 'Backups' })).toBeChecked();
    await press('Hard disk');
    await expect(page.getByRole('radio', { name: 'Hard disk' })).toBeChecked();
    await press('SSH');
    await expect(page.getByRole('checkbox', { name: 'SSH' })).toBeChecked();
  });
});

test.describe('errors', { tag: '@coverage' }, () => {
  // Field.Error is a plain element its control's `aria-describedby` names, with no role and no live region
  // (FieldError.tsx; FFI-ARIA-*): what announces it is the focus the submit moves to the first invalid control.
  test('an invalid submit moves the focus to the first invalid control, whose description ends with its message', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-fields');
    await button(page, 'Create').focus();
    await page.keyboard.press('Enter');

    await expect(page.getByText('Enter a server name')).toBeVisible();
    await expect.poll(() => accessibleFocus(page)).toBe('textbox "Server name"');
    const [focused] = (await accessibilityTree(page, 'textbox')).filter((node) => node.states.focused === true);
    expect(focused?.description).toBe('Three or more characters Enter a server name');
    expect(focused?.states.invalid).toBe('true');
    expect(await page.getByText('Enter a server name').evaluate((element) => element.closest('[aria-live], [role="alert"], [role="status"]'))).toBeNull();
  });

  // Blazor's EditForm knows no controls. The handler is the one the forms page of the documentation gives.
  test('an invalid submit of an EditForm leaves the focus on the button, and its OnInvalidSubmit can move it to the first invalid control', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-edit-form');
    const submit = button(page, 'Launch server');
    const name = page.getByRole('textbox', { name: 'Server name' });
    await submit.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Enter a server name.')).toBeVisible();
    await expect(submit).toBeFocused();

    await page.getByRole('checkbox', { name: 'Move the focus' }).check();
    await name.fill('api');
    await name.fill('');
    // What a screen reader reads when the focus arrives: the control is already marked invalid and its message rendered.
    await name.evaluate((element) => {
      element.addEventListener('focus', () => {
        const message = (element.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
        element.setAttribute('data-read-on-focus', `${element.getAttribute('aria-invalid')} ${message.trim()}`);
      });
    });
    await submit.focus();
    await page.keyboard.press('Enter');
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('data-read-on-focus', 'true Enter a server name.');

    await name.fill('api');
    await submit.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Number of instances' })).toBeFocused();
    await expect(page.getByText('Enter a number.')).toBeVisible();
  });
});

test.describe('modal isolation', { tag: '@coverage' }, () => {
  test('a dialog, and each popup inside it, exposes only itself, and closing gives everything back', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-overlays');
    expect(await exposed(page)).toEqual(PAGE);
    const atRest = await hiddenCount(page);

    await button(page, 'Edit profile').focus();
    await page.keyboard.press('Enter');
    await focusInside(page.getByRole('dialog', { name: 'Profile' }));
    const dialog = ['dialog "Profile"', 'heading "Profile"', 'textbox "Name"', 'combobox "Role"', 'button "Help"', 'button "Change photo"', 'button "Close profile"'];
    await expect.poll(() => exposed(page), 'the dialog').toEqual(dialog);

    // A select inside it: its listbox alone.
    await page.getByRole('combobox', { name: 'Role' }).press('Enter');
    await focusInside(page.getByRole('listbox'));
    await expect.poll(() => exposed(page), 'the select').toEqual(expect.arrayContaining(['listbox ""', 'option "Developer"', 'option "Operator"']));
    expect(await exposed(page)).not.toContain('button "Edit profile"');
    await page.keyboard.press('Escape');
    await expect.poll(() => exposed(page), 'the dialog after the select').toEqual(dialog);
    await expect.poll(() => accessibleFocus(page)).toBe('combobox "Role"');

    // A dialog inside it: the outer one goes too.
    await button(page, 'Change photo').focus();
    await page.keyboard.press('Enter');
    await focusInside(page.getByRole('dialog', { name: 'Photo' }));
    await expect.poll(() => exposed(page), 'the nested dialog').toEqual(['dialog "Photo"', 'heading "Photo"', 'button "Done"']);
    await page.keyboard.press('Escape');
    await expect.poll(() => exposed(page), 'the dialog after the nested one').toEqual(dialog);
    await expect.poll(() => accessibleFocus(page)).toBe('button "Change photo"');

    await page.keyboard.press('Escape');
    await expect.poll(() => exposed(page), 'the page').toEqual(PAGE);
    await expect.poll(() => accessibleFocus(page)).toBe('button "Edit profile"');
    await expect.poll(() => hiddenCount(page), 'what stays hidden').toBe(atRest);
  });

  // FloatingFocusManager.tsx, isUntrappedTypeableCombobox: the list hides the page but does not trap the focus.
  test('an open list hides the page around its input, and Tab out of the input shows it again', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-lists');
    const atRest = await hiddenCount(page);
    const fruit = page.getByRole('combobox', { name: 'Fruit' });
    await fruit.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
    await expect.poll(() => exposed(page)).not.toContain('combobox "Produce"');
    expect(await accessibleFocus(page)).toBe('combobox "Fruit"');

    await page.keyboard.press('Tab');
    await expect(page.getByRole('option', { name: 'Banana' })).toHaveCount(0);
    await expect.poll(() => accessibleFocus(page)).toBe('combobox "Skills"');
    await expect.poll(() => exposed(page)).toContain('combobox "Produce"');
    await expect.poll(() => hiddenCount(page), 'what stays hidden').toBe(atRest);
  });

  // The label is hidden with the page. A `<label for>` alone then names nothing in Chromium; these still do. The dismiss
  // button an open list puts before its input (ComboboxInput.tsx:439) is part of a label that wraps the input.
  for (const [name, how, open] of [
    ['Fruit', 'aria-labelledby', 'Fruit'],
    ['Skills', 'a FieldLabel', 'Skills'],
    ['Reviewer', 'a label around it', 'Reviewer Dismiss'],
    ['Tags', 'aria-labelledby on an autocomplete', 'Tags'],
  ] as const) {
    test(`an input keeps its name while its list is open: ${how}`, async ({ page, mode }) => {
      await gotoAccessibility(page, mode, 'accessibility-lists');
      await page.getByRole('combobox', { name }).focus();
      await page.keyboard.type('a');
      const input = page.locator('input:focus');
      await expect(input).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('section[aria-labelledby="selects"]')).toHaveAttribute('aria-hidden', 'true');
      expect(await accessibleFocus(page)).toBe(`combobox "${open}"`);
    });
  }

  test('a non-modal dialog and a popover leave the page exposed', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-overlays');

    await button(page, 'Find').click();
    await expect(page.getByRole('dialog', { name: 'Find in page' })).toBeVisible();
    expect(await exposed(page)).toEqual(expect.arrayContaining([...PAGE, 'dialog "Find in page"']));
    await page.keyboard.press('Escape');

    await button(page, 'Inbox').click();
    await expect(page.getByRole('dialog', { name: 'Inbox' })).toBeVisible();
    expect(await exposed(page)).toEqual(expect.arrayContaining([...PAGE, 'dialog "Inbox"']));
  });
});

test.describe('announcements', { tag: '@coverage' }, () => {
  // TIP-A11Y-03: a tooltip has no role and no relationship with its trigger, so its text is never the only name.
  test('an open tooltip changes neither the name nor the description of its trigger', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-overlays');
    await button(page, 'Bold').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-base-ui-portal]').getByText('Bold')).toBeVisible();

    const trigger = (await accessibilityTree(page, 'button')).filter((node) => node.name === 'Bold');
    expect(describeNodes(trigger)).toEqual(['button "Bold"']);
  });

  test('a high-priority toast is exposed once, as an alert until the viewport has the focus and as a dialog after', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-toasts');
    await button(page, 'Pay').click();
    await expect(page.getByRole('alert')).toContainText('Payment failed');
    const toasts = async () => (await accessibilityTree(page, 'alert', 'alertdialog', 'dialog')).map((node) => node.role);
    expect(await toasts()).toEqual(['alert']);

    await page.keyboard.press('F6');
    await expect.poll(toasts).toEqual(['alertdialog']);
    await page.keyboard.press('Tab');
    await expect.poll(() => accessibleFocus(page)).toBe('alertdialog "Payment failed"');
  });

  test('a low-priority toast is announced by the viewport alone', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-toasts');
    await button(page, 'Save').click();
    await expect(page.getByRole('dialog', { name: 'Saved' })).toBeVisible();

    const [region] = await accessibilityTree(page, 'region');
    expect(region?.name).toBe('Notifications');
    expect(region?.states.live).toBe('polite');
    expect(await accessibilityTree(page, 'alert', 'status')).toEqual([]);
  });

  test('a search announces its progress and its count in one status region that outlives both', async ({ page, mode }) => {
    await gotoAccessibility(page, mode, 'accessibility-lists');
    await page.getByRole('combobox', { name: 'Reviewer' }).click();
    const status = page.getByRole('status').filter({ hasText: 'Searching…' });
    await expect(status).toHaveCount(1);
    const region = await status.elementHandle();

    await page.getByTestId('answer').dispatchEvent('click');
    await expect(page.getByText('2 people found')).toBeVisible();
    expect(await region?.evaluate((element) => [element.isConnected, element.textContent?.trim()])).toEqual([true, '2 people found']);
  });
});

test.describe('user preferences', { tag: '@coverage' }, () => {
  /**
   * The consumer's motion: a ten-second fade out, turned off for a user who asked for less. The entrance has none, since CSS
   * shortens a transition that is reversed before its end to the time it had run.
   */
  const MOTION = `
    .a11y-dialog[data-ending-style] { opacity: 0; transition: opacity 10s; }
    @media (prefers-reduced-motion: reduce) { .a11y-dialog[data-ending-style] { transition: none; } }`;

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`closing waits for the consumer's exit transition only while there is one (${reducedMotion})`, async ({ page, mode }) => {
      await page.emulateMedia({ reducedMotion });
      await gotoAccessibility(page, mode, 'accessibility-overlays', 'animations=1');
      await page.addStyleTag({ content: MOTION });
      await button(page, 'Find').click();
      const popup = page.locator('.a11y-dialog');
      await focusInside(popup);

      await page.keyboard.press('Escape');
      if (reducedMotion === 'no-preference') {
        await expect(popup).toHaveAttribute('data-ending-style', '');
        await expect.poll(() => popup.evaluate((element) => element.getAnimations().length)).toBe(1);
        // The focus manager stays on while the popup is mounted (DialogPopup.tsx:101), so the focus leaves with the popup.
        await focusInside(popup);
        await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
      }
      await expect(popup).toHaveCount(0);
      await expect.poll(() => accessibleFocus(page)).toBe('button "Find"');
    });
  }

  /** The whole element, less what rounding a scroll offset to a pixel cuts off. */
  const WHOLE = 0.98;

  // WCAG 1.4.10: 1280 by 1024 CSS pixels at 400% zoom is 320 by 256.
  test('every popup fits a 320 by 256 viewport and scrolls to its last item', async ({ page, mode }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    const fits = async (label: string) => {
      const popup = page.locator('.a11y-positioner .a11y-popup').last();
      await expect(popup).toBeVisible();
      await expect
        .poll(async () => {
          const box = (await popup.boundingBox())!;
          return box.x >= 0 && box.y >= 0 && box.x + box.width <= 320 && box.y + box.height <= 256;
        }, label)
        .toBe(true);
    };

    await gotoAccessibility(page, mode, 'accessibility-menus');
    await button(page, 'More actions').press('Enter');
    await fits('the menu');
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitem', { name: 'Share' })).toBeFocused();
    await expect(page.getByRole('menuitem', { name: 'Share' })).toBeInViewport({ ratio: WHOLE });

    await gotoAccessibility(page, mode, 'accessibility-lists');
    await page.getByRole('combobox', { name: 'Produce' }).press('Enter');
    await fits('the select');
    await page.keyboard.press('End');
    await expect(page.getByRole('option').last()).toBeFocused();
    await expect(page.getByRole('option').last()).toBeInViewport({ ratio: WHOLE });

    await gotoAccessibility(page, mode, 'accessibility-overlays');
    await button(page, 'Inbox').press('Enter');
    await fits('the popover');
  });
});
