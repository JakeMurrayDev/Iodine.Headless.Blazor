// L4 for docs/decisions/04-js-interop-boundary.md, Amendments 2026-12-17 (the renders that wait for one attach): the newest
// render's options reach a module whose script loads after the popup opened. On WebAssembly the renders that wait resume the
// first one first and the others newest first, so a render of the closed popup had the last word: the page behind an open
// modal popup scrolled, and the popup's backdrop covered its trigger. Server resumes them in order, so its titles are guards,
// and so are Popover's, which has no second render while it is closed.
import { type Locator, type Route } from '@playwright/test';
import { expect, Fixture, fixtureUrl, isScrollLocked, test, type Page, type RenderMode } from './helpers';
import { gotoPopupFixture, settle } from './suites/popupFixture';

/** Holds back one script of the library until the returned function runs, and tells whether the page asked for it. */
async function hold(page: Page, script: string): Promise<{ asked: () => number; release: () => Promise<void> }> {
  const held: Route[] = [];
  let hits = 0;
  let released = false;
  await page.route(new RegExp(`/_content/Iodine\\.Headless\\.Blazor/js/${script}(\\.[0-9a-z]+)?\\.js(\\?|$)`), (route) => {
    hits += 1;
    return released ? route.continue() : held.push(route);
  });
  return {
    asked: () => hits,
    release: async () => {
      released = true;
      for (const route of held.splice(0)) {
        await route.continue();
      }
    },
  };
}

// A page whose handles wait for the held script never says that they attached, so this waits for the runtime alone.
async function open(page: Page, mode: RenderMode, name: string, query: string): Promise<Locator> {
  await page.goto(`${fixtureUrl(mode, name)}?${query}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  return page.locator(Fixture.container(name));
}

/** Whether a click at the middle of an element reaches it. */
function reached(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
}

/** Records every change of the page's scroll lock from here on. */
async function recordLocks(page: Page): Promise<() => Promise<boolean[]>> {
  await page.evaluate(() => {
    const { body, documentElement: html } = document;
    const locked = () => html.style.overflow === 'hidden' || html.hasAttribute('data-base-ui-scroll-locked') || body.style.overflow === 'hidden';
    const seen: boolean[] = [locked()];
    (window as unknown as { locks: boolean[] }).locks = seen;
    new MutationObserver(() => {
      if (locked() !== seen[seen.length - 1]) {
        seen.push(locked());
      }
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['style', 'data-base-ui-scroll-locked'] });
  });
  return () => page.evaluate(() => (window as unknown as { locks: boolean[] }).locks);
}

test.describe('js/popup.js loads after the popup opened', () => {
  // PSH-PTR-05; SEL-DOM-54, POP-STR-13, MNU-DOM-25. The popup is in the page before it opens (a Select's mounts when its
  // trigger takes the focus), so renders of the closed popup wait for the script with the open's.
  for (const { family, name, query, trigger, popup } of [
    { family: 'select', name: 'select-lifecycle-actions', query: 'uncontrolled=true', trigger: 'trigger', popup: '[role="listbox"]' },
    { family: 'popover', name: 'popover-root', query: 'modal=true&keepMounted=true', trigger: 'trigger', popup: '[data-testid="popover-popup"]' },
    { family: 'menu', name: 'menu-root', query: 'modal=true&keepMounted=true', trigger: 'trigger', popup: '[data-testid="menu"]' },
  ]) {
    test(`port: a modal ${family} locks the scroll once and leaves its trigger uncovered`, { tag: family === 'popover' ? '@coverage' : '@coverage-server' }, async ({ page, mode }) => {
      const script = await hold(page, 'popup');
      const fixture = await open(page, mode, name, query);
      const button = page.getByTestId(trigger);
      await button.focus();
      await expect(page.locator(popup)).toBeAttached();
      await settle(fixture);
      await settle(fixture);
      await expect.poll(script.asked).toBeGreaterThan(0);
      await button.click();
      await expect(page.locator(popup)).toBeVisible();
      await settle(fixture);
      expect(await isScrollLocked(page)).toBe(false);
      const locks = await recordLocks(page);

      await script.release();

      await expect.poll(() => isScrollLocked(page)).toBe(true);
      await settle(fixture);
      await settle(fixture);
      expect(await locks()).toEqual([false, true]);
      expect(await reached(button)).toBe(true);
    });
  }
});

// ADR 04 Amendments 2026-12-25, "a page's first popup finds its scripts loaded".
test.describe('the scripts of a page\'s first popup', () => {
  const MODULES = ['focus-manager', 'popup', 'portal', 'positioning', 'transitions'];

  /** Notes the first popup's scripts as the page asks for them, one entry per request. */
  const watchModules = (page: Page): string[] => {
    const asked: string[] = [];
    page.on('request', (request) => {
      const name = /\/js\/([a-z-]+)[.][^/]*js$/.exec(new URL(request.url()).pathname)?.[1];
      if (name !== undefined && MODULES.includes(name)) {
        asked.push(name);
      }
    });
    return asked;
  };

  for (const [popup, query, role] of [['Select', 'select', 'listbox'], ['Menu', 'menu', 'menu'], ['Popover', 'popover', 'dialog'], ['Dialog', 'dialog', 'dialog']] as const) {
    test(`port: a page with a ${popup} fetches them before the first open, each once`, async ({ page, mode }) => {
      const asked = watchModules(page);
      await gotoPopupFixture(page, mode, 'form-comparison', { case: query });
      await expect.poll(() => [...asked].sort()).toEqual(MODULES);

      await page.getByTestId('trigger').click();
      await expect(page.getByRole(role)).toBeVisible();
      await expect(page.getByTestId('trigger')).toHaveAttribute('aria-expanded', 'true');
      expect([...asked].sort()).toEqual(MODULES);
    });
  }

  test('port: a page without a popup fetches none of them', { tag: '@coverage' }, async ({ page, mode }) => {
    const asked = watchModules(page);
    await gotoPopupFixture(page, mode, 'form-comparison', { case: 'boxes' });
    await page.waitForTimeout(1_000);
    expect(asked).toEqual([]);
  });

  test('port: a script that failed to load is fetched again as the popup opens', async ({ page, mode }) => {
    let requests = 0;
    await page.route(/\/js\/popup[.][^/]*js$/, async (route) => {
      requests += 1;
      await (requests === 1 ? route.abort('connectionfailed') : route.continue());
    });
    await gotoPopupFixture(page, mode, 'form-comparison', { case: 'menu' });
    await expect.poll(() => requests).toBe(1);

    await page.getByTestId('trigger').click();
    await page.getByRole('menuitem').first().click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});
