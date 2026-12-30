import { test, type Page } from '@playwright/test';

/**
 * Slows the page's main thread by `rate` through CDP's `Emulation.setCPUThrottlingRate`, for a title that must hold on a
 * slow host (issue 154: a CI runner's WebAssembly page). It lasts for the page, which the worker's context closes after the
 * test. On Server it slows only the browser's side; the circuit's latency is `delayCircuit`'s. Firefox and WebKit have no
 * such control, and the title without its slow page proves nothing it names, so the cross-browser projects skip it here.
 */
export async function throttleCpu(page: Page, rate: number): Promise<void> {
  test.skip(page.context().browser()?.browserType().name() !== 'chromium', "cross-browser: only Chromium's DevTools protocol slows the page's CPU");
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate });
}
