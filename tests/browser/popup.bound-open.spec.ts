import { expect, test } from './helpers';
import { gotoPopupFixture, settle } from './suites/popupFixture';

// FLT-FOC-10's note of 2026-12-17. A page's `@bind-Open` closes the popup inside the request, before the request records
// what closed it. FinalFocusResolver was then not called at all (Popover, Menu) or not told (Dialog), and the focus went to the
// trigger.
for (const { family, fixture: name } of [
  { family: 'Popover', fixture: 'popover-focus' },
  { family: 'Menu', fixture: 'menu-focus' },
  { family: 'Dialog', fixture: 'dialog-focus-props' },
]) {
  test(`port: a ${family} whose open state the page binds asks FinalFocusResolver once for each close, with what closed it`, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, name, { bound: true, finalFocus: 'fn-element' });
    const target = page.getByTestId('outside-target');

    for (const calls of ['keyboard', 'keyboard keyboard']) {
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      // The focus is inside once the focus manager runs; a popup closed before that leaves it on the trigger (docs/_qa-notes.md).
      await expect(page.locator('[role=dialog], [role=menu]').filter({ hasText: 'Close' }).and(page.locator(':focus-within'))).toBeVisible();
      await settle(fixture);
      await page.keyboard.press('Escape');

      await expect(target).toBeFocused();
      await settle(fixture);
      await expect(fixture).toHaveAttribute('data-final-focus-calls', calls);
    }
  });
}
