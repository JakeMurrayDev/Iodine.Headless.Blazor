import { expect, test } from './helpers/test';
import { expectNoLeftovers, expectNoProblems, openScenario, partsListen, sameOnRc2, scenarioDelays } from './scenarios.helpers';

// A people directory: an asynchronous multi-select, two filters over 640 people, and row menus whose rows come and go.
for (const delay of scenarioDelays) {
  test.describe(`data, ${delay} ms one way`, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    test('async search: late answers never replace newer ones, chips persist, errors and empty results show', sameOnRc2(true), async ({ page, mode }) => {
      // A short text takes a multiple of it, so an early answer comes last, and "Searching…" stays long enough for a busy computer to see it.
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1&latency=400', delay });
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
      // Enter before the answer arrives chooses no one: it closes the list, as Base UI's does. The list has to be open first:
      // the popup that is still closing shows "Searching…" as well, and the check after Enter would find it closed already.
      await input.pressSequentially('ada');
      await expect(input).toHaveAttribute('aria-expanded', 'true');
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

    test('filters 640 people while the user types fast', sameOnRc2(true), async ({ page, mode }) => {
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

    test('a row menu with submenus, by keyboard, and the focus back on the row', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay, impatient: true });
      const trigger = page.getByRole('button', { name: 'Actions for Claude Allen' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Add a title' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: 'Compilers' })).toBeFocused();
      // The teams' own submenu triggers have just rendered: a key reaches them once they listen (ADR 01).
      await partsListen(page);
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

    test('deleting a row from its own menu moves the focus where the page says, and keeping it returns to the row', sameOnRc2(true), async ({ page, mode }) => {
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

    test('the context menu of a row, and the row deleted from it', sameOnRc2(true), async ({ page, mode }) => {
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

    test('a row of another page deleted from its menu, and brought back from the toast', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1', delay });
      const count = page.getByRole('status', { name: 'Count' });
      const next = page.getByRole('button', { name: 'Next' });
      await next.click();
      await next.click();
      await expect(page.getByRole('status', { name: 'Page' })).toHaveText('3 of 22');
      await expect(page.getByRole('row')).toHaveCount(31);
      // Person 75; the row and its menu's trigger came with the page.
      const trigger = page.getByRole('button', { name: 'Actions for Jean Engelbart', exact: true });
      await trigger.click();
      await page.getByRole('menuitem', { name: 'Delete…' }).click();
      await page.getByRole('alertdialog', { name: 'Delete Jean Engelbart?' }).getByRole('button', { name: 'Delete' }).click();
      await expect(count).toHaveText('639 of 639');
      await expect(trigger).toHaveCount(0);
      const toast = page.getByRole('dialog', { name: 'Jean Engelbart deleted' });
      await expect(toast).toBeVisible();
      await expectNoLeftovers(page);
      await toast.getByRole('button', { name: 'Undo' }).click();
      await expect(count).toHaveText('640 of 640');
      await expect(toast).toHaveCount(0);
      // The row that came back has a menu that works, on the page the user is on.
      await expect(page.getByRole('status', { name: 'Page' })).toHaveText('3 of 22');
      await trigger.click();
      await page.getByRole('menuitem', { name: 'Add a title' }).click();
      await expect(page.getByRole('row', { name: /^Dr\. Jean Engelbart/ })).toBeVisible();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Actions for Dr. Jean Engelbart' })).toBeFocused();
      await expectNoProblems(page, scenario);
    });

    test('virtual rows: the menu of a row far down works, and outlives a row that scrolls away under it', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-data', { query: '?animations=1&virtual=1', delay, popupFollowsScroll: true });
      const scroller = page.locator('.sc-rows');
      // Person 320 of 640, or the first ones.
      const scrollTo = (share: number) => scroller.evaluate((element, value) => element.scrollTo({ top: element.scrollHeight * value - 100 }), share);
      const trigger = page.getByRole('button', { name: 'Actions for Radia Ullman', exact: true });
      const menu = page.getByRole('menu');
      await scrollTo(0.5);
      await trigger.click();
      await expect(menu).toBeVisible();
      // The page scrolls the list itself, as one that follows new entries does; the row and the menu's trigger are removed.
      await scrollTo(0);
      await expect(page.locator('[id="actions-320"]')).toHaveCount(0);
      await expect(page.locator('tr', { hasText: 'Ada Allen' }).first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expectNoLeftovers(page);
      // Back at the row, which is a new one with the same id.
      await scrollTo(0.5);
      await trigger.click();
      await page.getByRole('menuitem', { name: 'Add a title' }).click();
      await expect(page.getByRole('row', { name: /^Dr\. Radia Ullman/ })).toBeVisible();
      await expect(menu).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Actions for Dr. Radia Ullman' })).toBeFocused();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('the list changes under an open row menu, context menu and select', sameOnRc2(delay === 0), async ({ page, mode }) => {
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
