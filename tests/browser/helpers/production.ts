import { type BrowserContext, type Locator } from '@playwright/test';
import { PRODUCTION_HOST } from './hosts';
import { expect, restartTracing, resumeClock, test } from './test';

export { DEVELOPMENT_HOST, PRODUCTION_HOST } from './hosts';

// ADR 06 Amendments 2026-12-12 (the production host, chosen by the user 2026-12-12): the fixture host published in
// Release, started by Playwright's first webServer (playwright.config.ts). Its development warnings are off in both
// modes, and the WebAssembly client is trimmed with the switch folded to false, so a title on it runs the paths a
// production app takes: a composite item's button without a twin, whose Enter and Space the `composite` module handles
// (PR 539's delegated activation).

/**
 * The `test` extension for titles on the production host: `page` is a page in a worker-scoped context of its own whose
 * `baseURL` is {@link PRODUCTION_HOST}, so the shared helpers' relative fixture URLs reach it. As on the shared context,
 * the pages of a worker share its HTTP cache, the clock is installed running on every page, and each title gets a trace
 * of its own.
 */
export const productionTest = test.extend<object, { productionContext: BrowserContext }>({
  productionContext: [
    async ({ browser }, use) => {
      const context = await browser.newContext({ baseURL: PRODUCTION_HOST });
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],

  page: async ({ productionContext, trace }, use, testInfo) => {
    await restartTracing(productionContext, trace, testInfo);
    const page = await productionContext.newPage();
    await page.clock.install();
    await use(page);
    await resumeClock(page);
    await page.close();
  },
});

/**
 * Asserts that a fixture rendered on the production host, with the development warnings off in its renderer's runtime
 * (the container's `data-development-warnings`, FixtureContainer.razor). A title that ran on the Debug host by mistake
 * would pass on the twin's activation without reaching the path it guards.
 * @param fixture The fixture's container.
 */
export async function expectProduction(fixture: Locator): Promise<void> {
  expect(new URL(fixture.page().url()).origin).toBe(PRODUCTION_HOST);
  await expect(fixture.first()).toHaveAttribute('data-development-warnings', 'off');
}
