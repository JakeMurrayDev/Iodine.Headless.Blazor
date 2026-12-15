import { test as base, expect, type Locator, type Page } from '@playwright/test';

/** What went wrong on a page: console errors, unhandled exceptions, failed requests and error responses. */
export interface PageProblems {
  /** The problems so far, one line each. */
  readonly list: string[];
  /** Accepts the problems that match, for a title whose subject is an error. */
  allow(pattern: RegExp): void;
}

/** A test whose page must stay free of problems; the check runs after the test's body. */
export const test = base.extend<{ problems: PageProblems }>({
  problems: [
    async ({ page }, use) => {
      const list: string[] = [];
      const allowed: RegExp[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') list.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => list.push(`unhandled exception: ${error.message}`));
      page.on('response', (response) => {
        if (response.status() >= 400) list.push(`${response.status()}: ${response.url()}`);
      });
      page.on('requestfailed', (request) => {
        // A navigation the test makes aborts the requests of the page it leaves.
        const reason = request.failure()?.errorText ?? '';
        if (reason !== 'net::ERR_ABORTED') list.push(`request failed: ${request.url()} ${reason}`);
      });
      await use({ list, allow: (pattern) => allowed.push(pattern) });
      expect(list.filter((problem) => !allowed.some((pattern) => pattern.test(problem)))).toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Waits until a module of the library listens to `event` on every element `selector` matches.
 * A part's module is imported after the render that makes the page interactive, and an input before that does nothing, which
 * no public state shows; so this asks the browser for the elements' own listeners (Blazor's are on the document). A part can
 * have several modules, which arrive one after the other, so `event` is one that only the last of them listens to there, or
 * `times` is how many of them listen to it.
 */
export async function moduleListens(page: Page, selector: string, event: string, times = 1): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await expect
    .poll(async () => {
      const matches = await session.send('Runtime.evaluate', { expression: `[...document.querySelectorAll(${JSON.stringify(selector)})]` });
      const { result } = await session.send('Runtime.getProperties', { objectId: matches.result.objectId!, ownProperties: true });
      const elements = result.filter((property) => property.enumerable && property.value?.objectId);
      const own = await Promise.all(elements.map((element) => session.send('DOMDebugger.getEventListeners', { objectId: element.value!.objectId! })));
      return own.length > 0 && own.every(({ listeners }) => listeners.filter((listener) => listener.type === event).length >= times);
    }, `a module listens to ${event} on every ${selector}`)
    .toBe(true);
  await session.detach();
}

/** Waits until the gallery in `scope` is interactive on `renderer`, with its modules attached. @returns the gallery */
export async function interactiveGallery(scope: Page | Locator, renderer: 'Server' | 'WebAssembly'): Promise<Locator> {
  const gallery = scope.getByTestId('gallery');
  await expect(gallery).toHaveAttribute('data-interactive', 'true', { timeout: 45_000 });
  await expect(gallery).toHaveAttribute('data-renderer', renderer);
  const root = `[data-testid="gallery"][data-renderer="${renderer}"]`;
  await moduleListens(gallery.page(), `${root} button[aria-haspopup="dialog"]`, 'mousedown');
  await moduleListens(gallery.page(), `${root} [role="combobox"]`, 'pointerenter');
  await moduleListens(gallery.page(), `${root} [role="tablist"]`, 'click', 2);
  return gallery;
}

export { expect };
