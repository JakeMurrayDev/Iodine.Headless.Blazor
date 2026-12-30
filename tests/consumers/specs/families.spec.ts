import { appUrl, surfaces } from './apps';
import { expect, interactiveGallery, test } from './test';

// Each family loads JavaScript modules of its own, so every family on every hosting configuration also proves that those
// modules are delivered there. The families' behaviour in depth is tests/browser/'s subject.
for (const surface of surfaces) {
  test.describe(surface.name, { tag: surface.tag ?? [] }, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(appUrl(surface.app, surface.path));
      await interactiveGallery(page, surface.renderer);
    });

    test('Collapsible opens, closes and updates its binding', async ({ page }) => {
      const section = page.getByTestId('collapsible');
      const trigger = section.getByRole('button', { name: 'Recovery keys' });
      await trigger.click();
      await expect(section.getByText('alien-bean-pasta')).toBeVisible();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('collapsible-open')).toHaveText('True');
      await trigger.click();
      await expect(section.getByText('alien-bean-pasta')).toBeHidden();
      await expect(page.getByTestId('collapsible-open')).toHaveText('False');
    });

    test('Dialog traps the focus, closes on Escape and returns the focus', async ({ page }) => {
      const trigger = page.getByRole('button', { name: 'Edit profile' });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Profile' });
      const name = dialog.getByRole('textbox', { name: 'Name' });
      await expect(name).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(name).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test('Popover opens beside its trigger and closes on an outside press', async ({ page }) => {
      const trigger = page.getByRole('button', { name: 'Notifications' });
      await trigger.click();
      const popup = page.getByRole('dialog', { name: 'Inbox' });
      await expect(popup).toBeVisible();
      // The positioning module places the Positioner below the trigger by the side offset of 8 px, or above it where there is
      // no room. The popup is in the document, transparent, before its first placement, so the distance is polled.
      const positioner = popup.locator('..');
      await expect
        .poll(async () => {
          const [anchor, floating] = [(await trigger.boundingBox())!, (await positioner.boundingBox())!];
          return Math.round(Math.max(floating.y - (anchor.y + anchor.height), anchor.y - (floating.y + floating.height)));
        })
        .toBe(8);
      await page.mouse.click(1, 1);
      await expect(popup).toBeHidden();
    });

    test('Select takes the keyboard, its binding and its form value', async ({ page }) => {
      const trigger = page.getByTestId('select').getByRole('combobox', { name: 'Apple' });
      await trigger.focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Gala' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Fuji' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(trigger).toHaveText('Fuji');
      await expect(page.getByTestId('select-value')).toHaveText('fuji');
      await expect
        .poll(() => page.getByTestId('select-form').evaluate((form) => new FormData(form as HTMLFormElement).get('apple')))
        .toBe('fuji');
    });

    test('Combobox filters as the user types and selects', async ({ page }) => {
      const input = page.getByRole('combobox', { name: 'Fruit' });
      await input.click();
      await input.pressSequentially('bl');
      await expect(page.getByRole('option')).toHaveText(['Blueberry']);
      await page.getByRole('option', { name: 'Blueberry' }).click();
      await expect(input).toHaveValue('Blueberry');
      await expect(page.getByTestId('combobox-value')).toHaveText('Blueberry');
    });

    test('Form and Field validate natively, then submit the values', async ({ page }) => {
      const section = page.getByTestId('form');
      const email = section.getByRole('textbox', { name: 'Email' });
      await section.getByRole('button', { name: 'Subscribe' }).click();
      await expect(section.getByText('Enter your email.')).toBeVisible();
      await expect(email).toBeFocused();
      await expect(email).toHaveAttribute('aria-invalid', 'true');
      await email.fill('not an email');
      await expect(section.getByText('This is not an email.')).toBeVisible();
      await email.fill('jo@example.com');
      await expect(section.getByText('This is not an email.')).toBeHidden();
      await section.getByRole('button', { name: 'Subscribe' }).click();
      await expect(page.getByTestId('form-value')).toHaveText('jo@example.com');
    });

    test('a Field in an EditForm shows the DataAnnotations messages', async ({ page }) => {
      const section = page.getByTestId('edit-form');
      const name = section.getByRole('textbox', { name: 'Server name' });
      await section.getByRole('button', { name: 'Launch' }).click();
      await expect(section.getByText('Name the server.')).toBeVisible();
      await expect(page.getByTestId('edit-form-value')).toBeEmpty();
      await name.fill('api-01');
      await section.getByRole('button', { name: 'Launch' }).click();
      await expect(page.getByTestId('edit-form-value')).toHaveText('api-01');
    });

    test('Tabs move with the arrow keys', async ({ page }) => {
      const section = page.getByTestId('tabs');
      await section.getByRole('tab', { name: 'Overview' }).click();
      await page.keyboard.press('ArrowRight');
      await expect(section.getByRole('tab', { name: 'Projects' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(section.getByRole('tabpanel', { name: 'Projects' })).toHaveText('Milestones.');
      await page.keyboard.press('End');
      await expect(section.getByRole('tab', { name: 'Account' })).toBeFocused();
    });

    test("a consumer's own part projects its state with the package's generator", async ({ page }) => {
      const rating = page.getByTestId('rating');
      await expect(rating).not.toHaveAttribute('data-rated');
      await rating.click();
      await expect(rating).toHaveAttribute('data-rated', '');
      await expect(rating).toHaveAttribute('data-level', 'not-bad');
      await expect(rating).toHaveAttribute('data-stars', '1');
    });
  });
}
