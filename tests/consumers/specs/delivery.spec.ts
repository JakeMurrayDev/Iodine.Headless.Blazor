/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appUrl } from './apps';
import { expect, interactiveGallery, test } from './test';

const content = '_content/Iodine.Headless.Blazor';
// The restored package, the one the applications were built from.
const assetRoot = join(process.env.IODINE_CONSUMER_PACKAGE ?? '', 'staticwebassets');
const assets = readdirSync(assetRoot, { recursive: true, encoding: 'utf8' })
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('.js'))
  .sort();
const modules = assets.filter((name) => /^js\/[^/]+\.js$/.test(name));

/** The hosts, with a page of each that has the library's import map and initializer. */
const hosts = [
  { app: 'web', path: 'wasm-only' },
  { app: 'web-base-path', path: 'wasm-only' },
  { app: 'standalone', path: 'gallery' },
  { app: 'standalone-subfolder', path: 'gallery' },
];

// The base path tests prove something only while the host refuses what lies outside the base path.
test('the application under a base path answers nothing outside it', { tag: '@quick' }, async ({ request }) => {
  for (const path of ['/server', `/${content}/${modules[0]}`, '/_framework/blazor.web.js']) {
    expect((await request.get(new URL(path, appUrl('web-base-path', '')).href)).status(), path).toBe(404);
  }
});

for (const { app, path } of hosts) {
  test(`${app}: every static web asset of the package is served as packed`, { tag: '@quick' }, async ({ request }) => {
    expect(modules.length).toBeGreaterThan(0);
    for (const asset of assets) {
      const response = await request.get(appUrl(app, `${content}/${asset}`));
      expect(response.status(), asset).toBe(200);
      expect(response.headers()['content-type'], asset).toContain('text/javascript');
      expect((await response.body()).equals(readFileSync(join(assetRoot, asset))), asset).toBe(true);
    }
  });

  test(`${app}: the initializer runs, and every module loads`, { tag: '@quick' }, async ({ page }) => {
    await page.goto(appUrl(app, path));
    await interactiveGallery(page, 'WebAssembly');
    // The initializer installs the guard against native submissions before Blazor starts.
    expect(await page.evaluate(() => (document as unknown as Record<symbol, unknown>)[Symbol.for('iodine.form.guard')])).toBe(true);
    // The specifier the library's C# passes to `import()`, relative to the document's base address.
    for (const module of modules) {
      const exported = await page.evaluate(async (specifier) => Object.keys(await import(new URL(specifier, document.baseURI).href)), `./${content}/${module}`);
      expect(exported, module).toContain('attach');
    }
  });
}

test('the Web App serves the modules compressed, under fingerprinted addresses a browser may keep', { tag: '@quick' }, async ({ page, request }) => {
  await page.goto(appUrl('web', 'wasm-only'));
  const map: { imports: Record<string, string> } = JSON.parse(await page.locator('script[type="importmap"]').textContent() ?? '{}');
  for (const asset of assets.filter((name) => name.startsWith('js/'))) {
    const mapped = map.imports[`./${content}/${asset}`];
    expect(mapped, asset).toMatch(/\.[0-9a-z]{10}\.js$/);
    for (const encoding of ['br', 'gzip']) {
      const response = await request.get(appUrl('web', mapped!), { headers: { 'Accept-Encoding': encoding } });
      expect(response.headers()['content-encoding'], asset).toBe(encoding);
      expect(response.headers()['cache-control'], asset).toBe('max-age=31536000, immutable');
    }
    // An application without an import map asks for the plain address, which a browser must check again on every use.
    const plain = await request.get(appUrl('web', `${content}/${asset}`));
    expect(plain.headers()['cache-control'], asset).toBe('no-cache');
  }
});

test('a Form submitted before WebAssembly has started is not sent natively', { tag: '@quick' }, async ({ page }) => {
  // Hold the runtime, as a slow network does; the page is prerendered meanwhile.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/_framework\/dotnet\.native/, async (route) => {
    await held;
    await route.continue();
  });
  const runtime = page.waitForRequest(/_framework\/dotnet\.native/);
  await page.goto(appUrl('web', 'wasm'));
  await runtime;
  const form = page.getByTestId('form');
  await form.getByRole('textbox', { name: 'Email' }).fill('jo@example.com');
  await form.getByRole('button', { name: 'Subscribe' }).click();
  expect(new URL(page.url()).search).toBe('');
  release();
  await interactiveGallery(page, 'WebAssembly');
  await form.getByRole('textbox', { name: 'Email' }).fill('jo@example.com');
  await form.getByRole('button', { name: 'Subscribe' }).click();
  await expect(page.getByTestId('form-value')).toHaveText('jo@example.com');
});
