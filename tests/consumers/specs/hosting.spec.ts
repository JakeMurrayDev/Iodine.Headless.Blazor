import { appUrl } from './apps';
import { expect, interactiveGallery, test } from './test';

test('static server rendering renders the markup and nothing else', { tag: '@quick' }, async ({ page }) => {
  await page.goto(appUrl('web', 'static'));
  const gallery = page.getByTestId('gallery');
  await expect(gallery).toHaveAttribute('data-interactive', 'false');
  const trigger = gallery.getByRole('button', { name: 'Recovery keys' });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(gallery.getByRole('tab')).toHaveText(['Overview', 'Projects', 'Account']);
  await expect(gallery.getByRole('combobox', { name: 'Apple' })).toBeVisible();
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

for (const path of ['server', 'wasm', 'auto']) {
  test(`the prerendered page holds the parts' roles and states before any script runs (${path})`, { tag: '@quick' }, async ({ request }) => {
    const html = await (await request.get(appUrl('web', path))).text();
    const tag = (text: string) => new RegExp(`<(\\w+)([^<>]*)>\\s*${text}`).exec(html)?.[2] ?? '';
    expect(tag('Recovery keys')).toContain('aria-expanded="false"');
    for (const trigger of ['Edit profile', 'Notifications']) {
      expect(tag(trigger), trigger).toMatch(/(?=.*type="button")(?=.*aria-haspopup="dialog")(?=.*aria-expanded="false")/);
    }
    expect(/<button[^<>]*role="combobox"[^<>]*>/.exec(html)?.[0] ?? '').toMatch(/(?=.*aria-haspopup="listbox")(?=.*aria-expanded="false")/);
    // Every tab has tabindex="-1" until the module has put the tabs in order (CMP-STA-15).
    expect(tag('Overview')).toMatch(/(?=.*role="tab")(?=.*aria-selected="true")(?=.*tabindex="-1")/);
    expect(tag('Projects')).toMatch(/(?=.*role="tab")(?=.*aria-selected="false")(?=.*tabindex="-1")/);
  });
}

test('one page hosts a Server island and a WebAssembly island', { tag: '@quick' }, async ({ page }) => {
  await page.goto(appUrl('web', 'mixed'));
  const islands = [
    await interactiveGallery(page.getByTestId('server-island'), 'Server'),
    await interactiveGallery(page.getByTestId('wasm-island'), 'WebAssembly'),
  ];
  for (const island of islands) {
    await island.getByRole('button', { name: 'Recovery keys' }).click();
    await expect(island.getByText('alien-bean-pasta')).toBeVisible();
    await island.getByRole('combobox', { name: 'Apple' }).click();
    await page.getByRole('option', { name: 'Fuji' }).click();
    await expect(island.getByTestId('select-value')).toHaveText('fuji');
    const trigger = island.getByRole('button', { name: 'Edit profile' });
    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Profile' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Profile' })).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  const ids = await page.locator('[id]').evaluateAll((elements) => elements.map((element) => element.id));
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
});

test('Auto runs on Server first and on WebAssembly once the runtime is downloaded', { tag: '@quick' }, async ({ page }) => {
  await page.goto(appUrl('web', 'auto'));
  const gallery = await interactiveGallery(page, 'Server');
  await gallery.getByRole('button', { name: 'Recovery keys' }).click();
  await expect(gallery.getByText('alien-bean-pasta')).toBeVisible();

  // blazor.web.js downloads the runtime in the background; the visits after the download start on WebAssembly.
  await expect(async () => {
    await page.reload();
    await expect(gallery).toHaveAttribute('data-interactive', 'true');
    await expect(gallery).toHaveAttribute('data-renderer', 'WebAssembly', { timeout: 500 });
  }).toPass();
  await gallery.getByRole('button', { name: 'Recovery keys' }).click();
  await expect(gallery.getByText('alien-bean-pasta')).toBeVisible();
});

for (const { name, app, path, link, home, renderer } of [
  { name: 'Server', app: 'web', path: 'server', link: 'Server', home: 'Home', renderer: 'Server' },
  { name: 'WebAssembly', app: 'web', path: 'wasm', link: 'WebAssembly', home: 'Home', renderer: 'WebAssembly' },
  { name: 'standalone WebAssembly', app: 'standalone', path: 'gallery', link: 'Gallery', home: 'Home', renderer: 'WebAssembly' },
] as const) {
  test(`leaving a page with an open modal dialog cleans up, and coming back works (${name})`, { tag: '@quick' }, async ({ page }) => {
    await page.goto(appUrl(app, path));
    for (let visit = 0; visit < 3; visit += 1) {
      const gallery = await interactiveGallery(page, renderer);
      await gallery.getByRole('button', { name: 'Edit profile' }).click();
      await expect(page.getByRole('dialog', { name: 'Profile' })).toBeVisible();
      // The modal dialog covers the links for the pointer, so the link is followed as a script or a shortcut would.
      await page.locator('nav a', { hasText: home }).evaluate((anchor) => (anchor as HTMLAnchorElement).click());
      await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);
      // Nothing of the dialog stays behind: the page is neither scroll-locked nor hidden from assistive technology.
      await expect(page.locator('[inert], main[aria-hidden], nav[aria-hidden]')).toHaveCount(0);
      expect(await page.evaluate(() => [document.documentElement, document.body].map((element) => getComputedStyle(element).overflow))).toEqual(['visible', 'visible']);
      await page.locator('nav').getByRole('link', { name: link, exact: true }).click();
    }
    await interactiveGallery(page, renderer);
  });
}

test('without the registration in the server project, prerendering fails and names the missing service', { tag: '@quick' }, async ({ page, problems }) => {
  problems.allow(/^500: |^console error: Failed to load resource: the server responded with a status of 500 /);
  // The client project registers the services in this application too; only the server project does not.
  for (const path of ['wasm', 'auto', 'server', 'static']) {
    const response = await page.goto(appUrl('web-unregistered', path));
    expect(response?.status(), path).toBe(500);
    await expect(page.locator('body'), path).toContainText("There is no registered service of type 'Iodine.Headless.Blazor.Rendering.PartIdGenerator'");
  }

  // Without prerendering the server renders no part, so the client project's registration is enough.
  await page.goto(appUrl('web-unregistered', 'wasm-only'));
  const gallery = await interactiveGallery(page, 'WebAssembly');
  await gallery.getByRole('button', { name: 'Recovery keys' }).click();
  await expect(gallery.getByText('alien-bean-pasta')).toBeVisible();
});
