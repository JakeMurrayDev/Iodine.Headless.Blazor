import type { Page } from '@playwright/test';

/**
 * Writes the system clipboard, for a title that pastes with a real Ctrl/Cmd+V. Chromium asks for a permission first, which
 * Firefox and WebKit do not know (Playwright refuses its name there) and do not need.
 */
export async function writeClipboard(page: Page, text: string): Promise<void> {
  if (page.context().browser()?.browserType().name() === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
}
