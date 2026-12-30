import { appUrl } from './apps';
import { expect, moduleListens, test } from './test';

// run.mjs made these applications with `dotnet new` and the "Get started" steps of the README in the package, and their
// page is the README's own example. They run as a developer first runs them: a Debug build in the Development environment.
for (const name of ['quick-start-server', 'quick-start-wasm', 'quick-start-auto', 'quick-start-standalone']) {
  test(`the README's quick start works on the SDK's template (${name})`, async ({ page }) => {
    await page.goto(appUrl(name, 'example'));
    await expect(page.getByRole('status')).toHaveText('interactive', { timeout: 45_000 });
    await page.getByRole('button', { name: 'Recovery keys' }).click();
    await expect(page.getByText('alien-bean-pasta')).toBeVisible();
    await moduleListens(page, 'button[aria-haspopup="dialog"]', 'mousedown');
    await page.getByRole('button', { name: 'Notifications' }).click();
    await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText('You are all caught up.');
  });
}
