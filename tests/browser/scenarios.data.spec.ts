import { expect, test } from './helpers/test';
import { expectNoLeftovers, expectNoProblems, openScenario, partsListen, scenarioDelays } from './scenarios.helpers';

// A people directory: an asynchronous multi-select, two filters over 640 people, and row menus whose rows come and go.
for (const delay of scenarioDelays) {
  test.describe(`data, ${delay} ms one way`, { tag: '@coverage' }, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    test('async search: late answers never replace newer ones, chips persist, errors and empty results show', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1&latency=80', delay });
      const input = page.getByRole('combobox', { name: 'Reviewers' });
      // An open list hides the rest of the page from assistive technology, this output with it.
      const chosen = page.getByRole('status', { name: 'Reviewers chosen', includeHidden: true });
      await input.pressSequentially('grace h', { delay: 70 });
      await expect(page.getByRole('option')).toHaveText(['Grace Hopper', 'Grace Hopper II']);
      await expect(page.getByText('Searching…')).toBeHidden();
      await page.getByRole('option', { name: 'Grace Hopper', exact: true }).click();
      await expect(chosen).toHaveText('Grace Hopper');
      await expect(input).toHaveValue('');
      await expect(input).toBeFocused();
      // Enter before the answer arrives chooses no one: it closes the list, as Base UI's does.
      await input.pressSequentially('ada');
      await expect(page.getByText('Searching…')).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(input).toHaveAttribute('aria-expanded', 'false');
      await expect(chosen).toHaveText('Grace Hopper');
      await input.fill('ada');
      await expect(page.getByRole('option', { name: 'Ada Allen', exact: true })).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(chosen).toHaveText('Grace Hopper, Ada Allen');
      await input.fill('zzzz');
      await expect(page.getByText('No one matches “zzzz”.')).toBeVisible();
      await input.fill('error');
      await expect(page.getByText('The search is unavailable.')).toBeVisible();
      await expect(chosen).toHaveText('Grace Hopper, Ada Allen');
      await input.fill('');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toBeHidden();
      await page.keyboard.press('Backspace');
      await expect(chosen).toHaveText('Grace Hopper');
      await input.pressSequentially('barb');
      await expect(page.getByRole('option').first()).toHaveText('Barbara Allen');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toBeHidden();
      await page.getByRole('button', { name: 'Remove Grace Hopper' }).click();
      await expect(chosen).toHaveText('');
      await expect(input).toBeFocused();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('filters 640 people while the user types fast', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay });
      const filter = page.getByRole('textbox', { name: 'Filter' });
      await filter.pressSequentially('grace hop', { delay: 15 });
      await expect(page.getByRole('status', { name: 'Count' })).toHaveText('2 of 640');
      await expect(filter).toHaveValue('grace hop');
      const jump = page.getByRole('combobox', { name: 'Go to person' });
      await jump.pressSequentially('hedy tur', { delay: 15 });
      await expect(page.getByRole('option')).toHaveText(['Hedy Turing', 'Hedy Turing II']);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status', { name: 'Going to' })).toHaveText('Hedy Turing II');
      await expect(jump).toHaveValue('Hedy Turing II');
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('a row menu with submenus, by keyboard, and the focus back on the row', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay, impatient: true });
      const trigger = page.getByRole('button', { name: 'Actions for Claude Allen' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: 'Compilers' })).toBeFocused();
      // The teams' own submenu triggers have just rendered: a key reaches them once they listen (ADR 01).
      await partsListen(page, delay);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: 'As member' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('row', { name: /Claude Allen/ })).toContainText('Networks (lead)');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('deleting a row from its own menu moves the focus where the page says, and keeping it returns to the row', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay });
      const trigger = page.getByRole('button', { name: 'Actions for Claude Allen' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeFocused();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      const confirm = page.getByRole('alertdialog', { name: 'Delete Claude Allen?' });
      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole('button', { name: 'Keep' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(confirm).toBeHidden();
      await expectNoLeftovers(page);
      await expect(trigger).toBeFocused();
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeFocused();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: 'Delete' }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByRole('status', { name: 'Count' })).toHaveText('639 of 639');
      await expect(trigger).toHaveCount(0);
      await expectNoLeftovers(page);
      await expect(page.getByRole('textbox', { name: 'Filter' })).toBeFocused();
      await expectNoProblems(page, scenario);
    });

    test('the context menu of a row, and the row deleted from it', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay });
      const row = page.getByRole('row', { name: /^Ada Allen Compilers/ });
      await row.getByRole('cell').first().click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeVisible();
      await page.getByRole('menuitem', { name: 'Add a title' }).click();
      await expect(page.getByRole('row', { name: /Dr\. Ada Allen/ })).toBeVisible();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await page.getByRole('row', { name: /Dr\. Ada Allen/ }).getByRole('cell').first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Delete…' }).click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByRole('status', { name: 'Count' })).toHaveText('639 of 639');
      await expect(confirm).toBeHidden();
      await expectNoLeftovers(page);
      await expect(page.getByRole('textbox', { name: 'Filter' })).toBeFocused();
      await expectNoProblems(page, scenario);
    });

    test('the list changes under an open row menu, context menu and select', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay });
      const sync = () => page.getByRole('button', { name: 'Sync', includeHidden: true }).evaluate((button) => (button as HTMLElement).click());
      // The first row goes away with its trigger: the menu it opened closes.
      await page.getByRole('button', { name: 'Actions for Ada Allen' }).click();
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeVisible();
      await sync();
      await expect(page.getByRole('cell', { name: 'Newcomer', exact: true, includeHidden: true })).toHaveCount(1);
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expectNoLeftovers(page);
      // A renamed row keeps its trigger: the menu stays and acts on the row's new data.
      await page.getByRole('button', { name: 'Actions for Alan Allen (renamed)' }).click();
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      // The context menu's row goes away with the whole ContextMenuRoot.
      await page.getByRole('cell', { name: 'Newcomer', exact: true }).click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeVisible();
      await sync();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expectNoLeftovers(page);
      const sort = page.getByRole('combobox', { name: 'Sort by' });
      await sort.click();
      await expect(page.getByRole('option', { name: 'Name' })).toBeVisible();
      await sync();
      await page.getByRole('option', { name: 'Name' }).click();
      await expect(sort).toHaveText(/Name/);
      await expect(page.getByRole('row').nth(1)).toContainText('Ada Allen II');
      await page.getByRole('button', { name: 'Actions for Ada Bartik', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Delete…' }).click();
      await expect(page.getByRole('alertdialog', { name: 'Delete Ada Bartik?' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });
  });
}
