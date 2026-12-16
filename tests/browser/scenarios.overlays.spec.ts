import { isScrollLocked } from './helpers/scrollLock';
import { expect, test } from './helpers/test';
import { expectNoLeftovers, expectNoProblems, openScenario, partsListen, sameOnRc2, scenarioDelays } from './scenarios.helpers';

// A dialog with a form whose popups nest three deep, a drawer with a dialog in it, and a page that closes them all.

for (const delay of scenarioDelays) {
  test.describe(`overlays, ${delay} ms one way`, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    test('the whole project flow by keyboard, one Escape per level', sameOnRc2(delay > 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
      const opener = page.getByRole('button', { name: 'New project' });
      const project = page.getByRole('dialog', { name: 'New project' });
      await opener.focus();
      await page.keyboard.press('Enter');
      const name = project.getByRole('textbox', { name: 'Name' });
      await expect(name).toBeFocused();
      await expect.poll(() => isScrollLocked(page)).toBe(true);
      await page.keyboard.type('Apollo');
      await page.keyboard.press('Tab');
      const priority = project.getByRole('combobox', { name: 'Priority' });
      await expect(priority).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Normal' })).toBeFocused();
      await page.keyboard.type('h');
      await expect(page.getByRole('option', { name: 'High' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(priority).toHaveText(/High/);
      await expect(priority).toBeFocused();
      await page.keyboard.press('ArrowDown');
      // Escape in the frame the list shows: on Server its session hears of the open a round trip later.
      await page.getByRole('listbox').waitFor();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(project).toBeVisible();
      await page.keyboard.press('Tab');
      const owner = project.getByRole('combobox', { name: 'Owner' });
      await expect(owner).toBeFocused();
      await page.keyboard.type('gr');
      await expect(page.getByRole('option')).toHaveText(['Grace']);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(owner).toHaveValue('Grace');
      await page.keyboard.press('Tab');
      const help = project.getByRole('button', { name: 'Help' });
      await expect(help).toBeFocused();
      await page.keyboard.press('Enter');
      const about = page.getByRole('dialog', { name: 'About projects' });
      await expect(about).toBeVisible();
      await expect(about.getByRole('button', { name: 'Copy link' })).toBeFocused();
      const tooltip = page.locator('.sc-popup', { hasText: /^Copy link$/ });
      await expect(tooltip).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(tooltip).toBeHidden();
      await expect(about).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(about).toBeHidden();
      await expect(project).toBeVisible();
      await expect(help).toBeFocused();
      await page.keyboard.press('Tab');
      const more = project.getByRole('button', { name: 'More' });
      await expect(more).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Advanced…' })).toBeFocused();
      await page.keyboard.press('Enter');
      const advanced = page.getByRole('dialog', { name: 'Advanced settings' });
      await expect(advanced).toBeVisible();
      await expect(advanced.getByRole('textbox', { name: 'Key' })).toBeFocused();
      await page.keyboard.type('AP');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      const archive = page.getByRole('alertdialog', { name: 'Archive this project?' });
      await expect(archive.getByRole('button', { name: 'Not now' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(archive).toBeHidden();
      await expect(advanced).toBeVisible();
      await expect(advanced.getByRole('button', { name: 'Archive instead' })).toBeFocused();
      await expect(advanced.getByRole('textbox', { name: 'Key' })).toHaveValue('AP');
      await page.keyboard.press('Escape');
      await expect(advanced).toBeHidden();
      await expect(project).toBeVisible();
      await expect(more).toBeFocused();
      await page.keyboard.press('Escape');
      const discard = page.getByRole('alertdialog', { name: 'Discard the project?' });
      await expect(discard).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(discard).toBeHidden();
      await expect(project).toBeVisible();
      await expect(more).toBeFocused();
      expect(await isScrollLocked(page)).toBe(true);
      await name.focus();
      await page.keyboard.press('Enter');
      await expect(project).toBeHidden();
      await expect(page.getByText('Apollo, high, Grace').first()).toBeVisible();
      await expect(opener).toBeFocused();
      await expectNoLeftovers(page);
      await page.getByRole('button', { name: 'New one' }).click();
      await expect(project).toBeVisible();
      await expect(name).toBeFocused();
      await expect(name).toHaveValue('');
      await expect(page.getByRole('button', { name: 'New one', includeHidden: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(project).toBeHidden();
      await expect(opener).toBeFocused();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('an outside press closes only the topmost popup', async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
      const project = page.getByRole('dialog', { name: 'New project' });
      await page.getByRole('button', { name: 'New project' }).click();
      await expect(project).toBeVisible();
      // The page's first popup: the scripts the next ones need to return the focus load now.
      await partsListen(page, delay);
      const heading = project.getByRole('heading', { name: 'New project' });
      await project.getByRole('button', { name: 'Help' }).click();
      const about = page.getByRole('dialog', { name: 'About projects' });
      await expect(about.getByRole('button', { name: 'Got it' })).toBeVisible();
      await heading.click();
      await expect(about).toBeHidden();
      await expect(project).toBeVisible();
      await project.getByRole('combobox', { name: 'Priority' }).click();
      await expect(page.getByRole('option', { name: 'Low' })).toBeVisible();
      await page.mouse.click(5, 5);
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(project.getByRole('combobox', { name: 'Priority' })).toBeFocused();
      await expect(project).toBeVisible();
      await project.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Advanced…' }).click();
      const advanced = page.getByRole('dialog', { name: 'Advanced settings' });
      await expect(advanced.getByRole('textbox', { name: 'Key' })).toBeFocused();
      await page.mouse.click(5, 5);
      await expect(advanced).toBeHidden();
      await expect(project.getByRole('button', { name: 'More' })).toBeFocused();
      await expect(project).toBeVisible();
      expect(await isScrollLocked(page)).toBe(true);
      await page.mouse.click(5, 5);
      await expect(project).toBeHidden();
      await expect(page.getByRole('button', { name: 'New project' })).toBeFocused();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    for (const inner of ['nothing', 'the select', 'the menu', 'the popover', 'the advanced dialog', 'the archive confirmation'] as const) {
      test(`the page closes the project under ${inner}`, sameOnRc2(true), async ({ page, mode }) => {
        const scenario = await openScenario(page, mode, 'scenario-overlays', { query: `?animations=1&session=${2_500 + 40 * delay}`, delay });
        await page.getByRole('button', { name: 'End the session soon' }).click();
        await page.getByRole('button', { name: 'New project' }).click();
        const project = page.getByRole('dialog', { name: 'New project' });
        await expect(project.getByRole('textbox', { name: 'Name' })).toBeFocused();
        if (inner === 'the select') {
          await project.getByRole('combobox', { name: 'Priority' }).click();
          await expect(page.getByRole('option', { name: 'Low' })).toBeVisible();
        } else if (inner === 'the popover') {
          await project.getByRole('button', { name: 'Help' }).click();
          await expect(page.getByRole('dialog', { name: 'About projects' })).toBeVisible();
        } else if (inner !== 'nothing') {
          await project.getByRole('button', { name: 'More' }).click();
          await expect(page.getByRole('menuitem', { name: 'Advanced…' })).toBeVisible();
          if (inner !== 'the menu') {
            await page.getByRole('menuitem', { name: 'Advanced…' }).click();
            await expect(page.getByRole('dialog', { name: 'Advanced settings' })).toBeVisible();
          }
          if (inner === 'the archive confirmation') {
            await page.getByRole('button', { name: 'Archive instead' }).click();
            await expect(page.getByRole('alertdialog')).toBeVisible();
          }
        }
        await expect(page.getByRole('status', { name: 'State' })).toContainText('project False', { timeout: 10_000 });
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        await expect(page.getByRole('menu')).toHaveCount(0);
        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expectNoLeftovers(page);
        await expect(page.getByRole('button', { name: 'New project' })).toBeFocused();
        // The page works afterwards: the dialog opens again and closes alone.
        await page.getByRole('button', { name: 'New project' }).click();
        await expect(project).toBeVisible();
        await expect(page.getByRole('dialog', { name: 'Advanced settings' })).toHaveCount(0);
        await expect.poll(() => isScrollLocked(page)).toBe(true);
        await page.keyboard.press('Escape');
        await expect(project).toBeHidden();
        await expectNoLeftovers(page);
        await expectNoProblems(page, scenario);
      });
    }

    // Playwright taps only in a context made with `hasTouch`, which the worker's shared one is not.
    test('the project flow by touch, one tap outside per level', sameOnRc2(true), async ({ browser, mode }) => {
      const context = await browser.newContext({ hasTouch: true });
      const page = await context.newPage();
      const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
      await page.getByRole('button', { name: 'New project' }).tap();
      const project = page.getByRole('dialog', { name: 'New project' });
      await project.getByRole('textbox', { name: 'Name' }).tap();
      await page.keyboard.type('Apollo');
      const priority = project.getByRole('combobox', { name: 'Priority' });
      await priority.tap();
      await page.getByRole('option', { name: 'High' }).tap();
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(priority).toHaveText(/High/);
      await project.getByRole('button', { name: 'More' }).tap();
      await page.getByRole('menuitem', { name: 'Advanced…' }).tap();
      const advanced = page.getByRole('dialog', { name: 'Advanced settings' });
      await expect(advanced).toBeVisible();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await page.touchscreen.tap(5, 5);
      await expect(advanced).toBeHidden();
      await expect(project).toBeVisible();
      await project.getByRole('button', { name: 'Create' }).tap();
      await expect(page.getByText('Apollo, high, no owner')).toBeVisible();
      await expect(project).toBeHidden();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
      await context.close();
    });

    test('a button inside the inner dialog closes every level', sameOnRc2(true), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
      await page.getByRole('button', { name: 'New project' }).click();
      const project = page.getByRole('dialog', { name: 'New project' });
      await project.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Advanced…' }).click();
      await page.getByRole('button', { name: 'Archive instead' }).click();
      await page.getByRole('button', { name: 'Archive and close' }).click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expectNoLeftovers(page);
      await expect(page.getByRole('button', { name: 'New project' })).toBeFocused();
      await expectNoProblems(page, scenario);
    });

    test('a drawer that holds a dialog', sameOnRc2(true), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
      const opener = page.getByRole('button', { name: 'Filters' });
      await opener.click();
      const drawer = page.getByRole('dialog', { name: 'Filters' });
      await expect(drawer).toBeFocused();
      await drawer.getByRole('textbox', { name: 'Contains' }).fill('moon');
      await drawer.getByRole('button', { name: 'Save this view' }).click();
      const view = page.getByRole('dialog', { name: 'Save view' });
      await expect(view.getByRole('textbox', { name: 'View name' })).toBeFocused();
      await page.keyboard.type('Moon');
      await page.keyboard.press('Escape');
      await expect(view).toBeHidden();
      await expect(drawer).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Save this view' })).toBeFocused();
      expect(await isScrollLocked(page)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByRole('status', { name: 'State' })).toHaveText('project False, drawer False, view Moon, contains moon');
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });
  });
}
