import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { expectNoLeftovers, expectNoProblems, openScenario, partsListen, scenarioDelays } from './scenarios.helpers';

/** Shows a tab and waits until the parts of its panel listen, which a panel mounted just now takes a moment for. */
async function showTab(page: Page, name: string, delay: number): Promise<void> {
  await page.getByRole('tab', { name }).click();
  await expect(page.getByRole('tabpanel', { name })).toBeVisible();
  await partsListen(page, delay);
}

// Account settings as an application writes them: tabs over one form, the library's validation or an EditForm, and toasts.
for (const delay of scenarioDelays) {
  test.describe(`settings, ${delay} ms one way`, { tag: '@coverage' }, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    test('edits survive tab switches; a double click saves once; the toast undoes it', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings', { query: '?animations=1&latency=200', delay });
      const output = (name: string) => page.getByRole('status', { name, exact: true });
      await expect(page.getByRole('form', { name: 'Account settings' })).toBeVisible();
      await page.getByRole('textbox', { name: 'Display name' }).fill('Grace Hopper');
      await page.getByRole('combobox', { name: 'Time zone' }).click();
      await page.getByRole('option', { name: 'Manila' }).click();
      await expect(page.getByRole('combobox', { name: 'Time zone' })).toHaveText(/Manila/);
      await expect(page.getByRole('combobox', { name: 'Time zone' })).toBeFocused();

      await showTab(page, 'Preferences', delay);
      await page.getByRole('switch', { name: 'Weekly digest' }).click();
      await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
      await page.getByRole('radio', { name: 'light' }).click();
      await expect(page.getByRole('radio', { name: 'light' })).toBeChecked();

      await showTab(page, 'Security', delay);
      await page.getByRole('button', { name: 'Longer' }).click();
      await expect(page.getByRole('textbox', { name: 'Session length' })).toHaveValue('35');

      await showTab(page, 'Profile', delay);
      await expect(page.getByRole('textbox', { name: 'Display name' })).toHaveValue('Grace Hopper');
      await showTab(page, 'Preferences', delay);
      await expect(page.getByRole('switch', { name: 'Weekly digest' })).toBeChecked();
      await expect(page.getByRole('radio', { name: 'light' })).toBeChecked();
      await expect(output('Draft')).toHaveText('Grace Hopper|ada@example.com|manila|light|True|True|35');

      await page.getByRole('button', { name: 'Save changes' }).dblclick();
      await expect(page.getByText('Settings saved').first()).toBeVisible();
      await expect(output('Saves')).toHaveText('1');
      await expect(page.getByRole('button', { name: 'Save changes' })).toBeFocused();
      await expect(output('Stored')).toHaveText('Grace Hopper|ada@example.com|manila|light|True|True|35');

      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(output('Stored')).toHaveText('Ada Lovelace|ada@example.com|utc|system|False|True|30');
      await expect(output('Draft')).toHaveText('Ada Lovelace|ada@example.com|utc|system|False|True|30');
      await expect(page.getByRole('switch', { name: 'Weekly digest' })).not.toBeChecked();
      await expect(page.getByRole('radio', { name: 'system' })).toBeChecked();
      await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
      await showTab(page, 'Profile', delay);
      await expect(page.getByRole('textbox', { name: 'Display name' })).toHaveValue('Ada Lovelace');
      await expect(page.getByRole('combobox', { name: 'Time zone' })).toHaveText(/UTC/);
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('client errors block the save, server errors show on their fields until the value changes', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings', { query: '?animations=1&latency=100', delay });
      const name = page.getByRole('textbox', { name: 'Display name' });
      const email = page.getByRole('textbox', { name: 'Email' });
      const emailError = page.locator('.sc-field', { has: email }).locator('.sc-error');
      const save = page.getByRole('button', { name: 'Save changes' });
      await name.fill('');
      await email.fill('');
      await save.click();
      await expect(emailError).toBeVisible();
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('status', { name: 'Saves' })).toHaveText('0');
      // Text resolves the missing value at once; what else is wrong with it shows on blur.
      await email.fill('nope');
      await expect(emailError).toBeHidden();
      await email.blur();
      await expect(emailError).toBeVisible();
      await email.fill('blocked@example.com');
      await name.fill('taken');
      await expect(page.locator('.sc-error:visible')).toHaveCount(0);
      await save.click();
      await expect(page.getByText('That name is taken.')).toBeVisible();
      await expect(page.getByText('That address is blocked.')).toBeVisible();
      await expect(name).toBeFocused();
      const described = await name.evaluate((element) => (element.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).join('|'));
      expect(described).toContain('That name is taken.');
      await name.press('End');
      await name.pressSequentially('x');
      await expect(page.getByText('That name is taken.')).toBeHidden();
      await expect(page.getByText('That address is blocked.')).toBeVisible();
      await name.fill('taken');
      await email.fill('ok@example.com');
      await save.click();
      await expect(page.getByText('That name is taken.')).toBeVisible();
      await name.fill('offline');
      await save.click();
      await expect(page.getByText('Could not save').first()).toBeVisible();
      await expect(name).toHaveValue('offline');
      await expect(save).not.toHaveAttribute('aria-disabled', 'true');
      await name.fill('Barbara');
      await save.click();
      await expect(page.getByText('Settings saved').first()).toBeVisible();
      await expect(page.getByRole('status', { name: 'Stored' })).toHaveText(/^Barbara\|ok@example.com/);
      await expectNoProblems(page, scenario);
    });

    test('discarding reverts the values and clears every message', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings', { query: '?animations=1&latency=100', delay });
      const name = page.getByRole('textbox', { name: 'Display name' });
      await name.fill('');
      await page.getByRole('textbox', { name: 'Email' }).fill('nope');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.locator('.sc-error:visible')).toHaveCount(2);
      await page.getByRole('button', { name: 'Discard changes' }).click();
      await expect(name).toHaveValue('Ada Lovelace');
      await expect(page.locator('.sc-error:visible')).toHaveCount(0);
      await expect(name).not.toHaveAttribute('aria-invalid', 'true');
      await name.fill('taken');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('That name is taken.')).toBeVisible();
      await page.getByRole('button', { name: 'Discard changes' }).click();
      await expect(name).toHaveValue('Ada Lovelace');
      await expect(page.locator('.sc-error:visible')).toHaveCount(0);
      await expectNoProblems(page, scenario);
    });

    test('a field in a hidden panel blocks the save, and its message waits in the panel', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings', { query: '?animations=1&latency=100', delay });
      await page.getByRole('textbox', { name: 'Display name' }).fill('ab');
      await showTab(page, 'Security', delay);
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.locator('.sc-error')).toHaveCount(1);
      await expect(page.getByRole('status', { name: 'Saves' })).toHaveText('0');
      await showTab(page, 'Profile', delay);
      await expect(page.locator('.sc-error')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Display name' })).toHaveAttribute('aria-invalid', 'true');
      await expectNoProblems(page, scenario);
    });

    test('EditForm: the model, its messages and the server errors across tabs', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings-edit-form', { query: '?animations=1&latency=100', delay });
      const name = page.getByRole('textbox', { name: 'Display name' });
      const save = page.getByRole('button', { name: 'Save changes' });
      await name.fill('ab');
      await showTab(page, 'Preferences', delay);
      await page.getByRole('radio', { name: 'dark' }).click();
      await showTab(page, 'Security', delay);
      await page.getByRole('textbox', { name: 'Session length' }).fill('500');
      await page.getByRole('checkbox', { name: 'I accept the terms' }).click();
      await save.click();
      await expect(page.locator('.validation-errors li')).toHaveCount(4);
      await expect(page.locator('.sc-error', { hasText: 'Choose between 5 and 240 minutes.' })).toBeVisible();
      await expect(page.locator('.sc-error', { hasText: 'Accept the terms to continue.' })).toBeVisible();
      await showTab(page, 'Profile', delay);
      await expect(name).toHaveValue('ab');
      await expect(page.locator('.sc-error', { hasText: 'Use at least 3 characters.' })).toBeVisible();
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await name.fill('taken');
      await expect(page.locator('.sc-error', { hasText: 'Use at least 3 characters.' })).toBeHidden();
      await showTab(page, 'Preferences', delay);
      await expect(page.locator('.sc-error', { hasText: 'Dark is not available' })).toBeVisible();
      await page.getByRole('radio', { name: 'light' }).click();
      await showTab(page, 'Security', delay);
      await page.getByRole('textbox', { name: 'Session length' }).fill('60');
      await page.getByRole('checkbox', { name: 'I accept the terms' }).click();
      await expect(page.locator('.validation-errors li')).toHaveCount(0);
      await save.dblclick();
      await expect(page.locator('.validation-errors li')).toHaveText(['That name is taken.']);
      await expect(page.getByRole('status', { name: 'Saves' })).toHaveText('1');
      await showTab(page, 'Profile', delay);
      await expect(page.locator('.sc-error', { hasText: 'That name is taken.' })).toBeVisible();
      await name.fill('Katherine');
      await expect(page.locator('.sc-error:visible')).toHaveCount(0);
      await save.click();
      await expect(page.getByText('Settings saved').first()).toBeVisible();
      await expect(page.getByRole('status', { name: 'Modified' })).toHaveText('False');
      await name.fill('zz');
      await page.getByRole('button', { name: 'Discard changes' }).click();
      await expect(name).toHaveValue('Katherine');
      await expect(page.locator('.sc-error:visible')).toHaveCount(0);
      await name.fill('y');
      await save.click();
      await expect(page.locator('.sc-error', { hasText: 'Use at least 3 characters.' })).toBeVisible();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('the select from the keyboard: type-ahead open and closed, and Escape', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-settings', { query: '?animations=1', delay });
      const zone = page.getByRole('combobox', { name: 'Time zone' });
      await zone.focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'UTC' })).toBeFocused();
      await page.keyboard.type('de');
      await expect(page.getByRole('option', { name: 'Denver' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(zone).toHaveText(/Denver/);
      await expect(zone).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Denver' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(zone).toBeFocused();
      await expect(zone).toHaveText(/Denver/);
      // A new word: the letters typed within half a second make one.
      await page.clock.runFor(1_000);
      await page.keyboard.type('l');
      await expect(zone).toHaveText(/Lisbon/);
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });
  });
}
