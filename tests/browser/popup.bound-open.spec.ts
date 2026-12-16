import { expect, test } from './helpers';
import { gotoPopupFixture, pressInPage, settle } from './suites/popupFixture';

// FLT-FOC-10's note of 2026-12-17. A page's `@bind-Open` closes the popup inside the request, before the request records
// what closed it. FinalFocusResolver was then not called (Popover, Menu), not told (Dialog) or called too late (Select), and
// the focus went to the trigger. A close the page makes itself called it with the cause of an earlier close, or not at all.
for (const { family, fixture: name } of [
  { family: 'Popover', fixture: 'popover-focus' },
  { family: 'Menu', fixture: 'menu-focus' },
  { family: 'Dialog', fixture: 'dialog-focus-props' },
  { family: 'Select', fixture: 'select-focus' },
]) {
  for (const { closes, calls } of [
    { closes: ['Escape', 'Escape'], calls: 'keyboard keyboard' },
    { closes: ['the page', 'Escape', 'the page'], calls: 'unknown keyboard unknown' },
  ]) {
    // 1.0.0-rc.2 passes this one on Server, in 8 of 8 runs, so there it guards what already worked.
    const tag = family === 'Select' && closes[0] === 'Escape' ? ['@coverage-server'] : [];
    test(`port: a ${family} whose open state the page binds asks FinalFocusResolver once for each close, by ${closes.join(', then ')}`, { tag }, async ({ page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, name, { bound: true, finalFocus: 'fn-element' });

      for (const close of closes) {
        await page.getByText('Open', { exact: true }).click();
        // The focus is inside once the focus manager runs; a popup closed before that leaves it on the trigger (docs/_qa-notes.md).
        await expect(page.locator('[role=dialog], [role=menu], [role=listbox]').filter({ hasText: 'Close' }).and(page.locator(':focus-within'))).toBeVisible();
        await settle(fixture);
        if (close === 'Escape') {
          await page.keyboard.press('Escape');
        } else {
          await pressInPage(page.getByTestId('page-toggle'));
        }

        await expect(page.getByTestId('outside-target')).toBeFocused();
        await settle(fixture);
      }

      await expect(fixture).toHaveAttribute('data-final-focus-calls', calls);
    });
  }
}
