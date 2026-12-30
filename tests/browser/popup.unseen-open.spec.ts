import { type Locator, type Page } from '@playwright/test';
import { delayCircuitMessages, expect, stallModule, test } from './helpers';
import { gotoPopupFixture, pressControl, settle } from './suites/popupFixture';

// ADR 04 Amendments 2026-12-29, "an open and a close the page never showed". A part with KeepMounted that the application opened and closed before
// the browser had shown it open stayed visible, and its close never ended: C# waited for the exit of a part the page had never opened.
const HANDLES = ['dialog', 'alert-dialog', 'drawer', 'popover', 'menu', 'tooltip', 'preview-card'];
const BOUND = ['select', 'combobox', 'navigation-menu', 'collapsible', 'accordion', 'tabs'];
const SILENT = ['collapsible', 'accordion', 'tabs'];
// Their animated element carries `hidden` itself. The others' WebAssembly page ended such a close before, from the update each render sends.
const HIDDEN_ELEMENT = ['dialog', 'alert-dialog', 'drawer', 'tabs'];

for (const family of [...HANDLES, ...BOUND]) {
  for (const how of ['once', 'twice']) {
    if (how === 'once' && !HANDLES.includes(family)) {
      continue;
    }

    for (const animated of [false, true]) {
      const step = how === 'once' ? 'in one render' : 'in two renders of one step';
      const tag = how === 'twice' && !HIDDEN_ELEMENT.includes(family) ? ['@coverage-wasm'] : [];
      test(`port: a kept ${family} that opens and closes ${step} is hidden, and its close ends${animated ? ', with a transition' : ''}`, { tag }, async ({ page, mode }) => {
        // C#'s messages of one step reach the page in one task, as a busy server sends them.
        await delayCircuitMessages(page, 0, 'no message has this text', 0, 20);
        const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family, animated, animations: animated ? 1 : undefined, bound: how === 'twice' ? true : undefined });
        const content = page.getByTestId('content');
        const backdrop = page.getByTestId('backdrop');
        const ends = async (count: number): Promise<void> => {
          await expect(content).toBeHidden();
          if (HANDLES.includes(family) && family !== 'tooltip') {
            await expect(backdrop).toHaveAttribute('hidden');
          }
          if (!SILENT.includes(family)) {
            await expect.poll(async () => ((await fixture.getAttribute('data-open-change-completes')) ?? '').split(' ').filter((value) => value === 'false').length).toBe(count);
          }
        };
        const show = async (open: boolean): Promise<void> => pressControl(page.locator(`[data-set="${open}"]`));

        // As the first opening, and again behind one the page showed.
        for (const round of [0, 1]) {
          await pressControl(page.locator(`[data-${how}]`));
          await settle(fixture);
          await ends(2 * round + 1);

          await show(true);
          await expect(content).toBeVisible();
          await settle(fixture);
          await show(false);
          await ends(2 * round + 2);
        }
      });
    }
  }
}

// ADR 04 Amendments 2026-12-30. The other way round, C# held the ending status of a close the page never showed for as long as the part was open:
// a class or a style that follows the status stayed, and a Combobox told the application of no highlight.
for (const family of [...HANDLES, ...BOUND]) {
  for (const how of ['again', 'twice']) {
    if (how === 'again' && !HANDLES.includes(family)) {
      continue;
    }

    const step = how === 'again' ? 'in one render' : 'in two renders of one step';
    // These hold no status of a close: the Collapsible takes its own from the page. On WebAssembly the page is told of each of two renders.
    const settled = ['collapsible', 'accordion'].includes(family);
    const tag = settled ? ['@coverage'] : how === 'twice' && !HIDDEN_ELEMENT.includes(family) ? ['@coverage-wasm'] : [];
    test(`port: an open ${family} that closes and opens ${step} is not left ending`, { tag }, async ({ page, mode }) => {
      await delayCircuitMessages(page, 0, 'no message has this text', 0, 20);
      const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family, bound: how === 'twice' ? true : undefined });
      const content = page.getByTestId('content');
      const part = page.locator('[class*="status-"]').filter({ has: content });
      await pressControl(page.locator('[data-set="true"]'));
      await expect(content).toBeVisible();
      await expect(part).toHaveClass(/status-(None|Idle)/);
      await settle(fixture);

      await pressControl(page.locator(`[data-${how}]`));
      await settle(fixture);

      await expect(part).toHaveClass(/status-(None|Idle)/);
      await expect(content).toBeVisible();
      await pressControl(page.locator('[data-set="false"]'));
      await expect(content).toBeHidden();
    });
  }
}

// ADR 04 Amendments 2026-12-30, "a part no render showed open stays hidden". These parts hide with `hidden`, which only their script could put back:
// before it had come they were seen, for two round trips after the page on Server. A popup in a positioner is transparent until it has its place.
for (const family of ['dialog', 'alert-dialog', 'drawer', 'popover', 'menu', 'preview-card']) {
  const inPositioner = ['popover', 'menu', 'preview-card'].includes(family);
  const what = inPositioner ? `the backdrop of a kept ${family}` : `a kept ${family}, with its backdrop,`;
  test(`port: ${what} opened and closed in one render before its script has come is not seen, and the close ends`, async ({ page, mode }) => {
    const script = await stallModule(page, 'transitions');
    const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family });
    const [content, backdrop] = [page.getByTestId('content'), page.getByTestId('backdrop')];
    const parts = inPositioner ? [backdrop] : [content, backdrop];
    // The close of a popup in a positioner waits for its script, whose attach completes the open first.
    const completes = inPositioner ? 'true false' : 'false';
    // The portal hides what is in it until it has moved to the body.
    await expect(page.locator('body > [data-base-ui-portal]').filter({ has: backdrop })).toHaveCount(1);
    await expect.poll(script.hits).toBeGreaterThan(0);
    const seen = await Promise.all(parts.map((part) => part.evaluateHandle(recordShown)));

    await pressControl(page.locator('[data-once]'));
    await settle(fixture);
    expect(await Promise.all(seen.map((times) => times.jsonValue()))).toEqual(parts.map(() => []));
    await script.release();
    await expect(fixture).toHaveAttribute('data-open-change-completes', completes);
    await settle(fixture);
    expect(await Promise.all(seen.map((times) => times.jsonValue()))).toEqual(parts.map(() => []));

    await pressControl(page.locator('[data-set="true"]'));
    await expect(content).toBeVisible();
    await expect(backdrop).not.toHaveAttribute('hidden');
    await settle(fixture);
    await pressControl(page.locator('[data-set="false"]'));
    await expect(content).toBeHidden();
    await expect(backdrop).toHaveAttribute('hidden');
    await expect(fixture).toHaveAttribute('data-open-change-completes', `${completes} true false`);
  });
}

// The neighbour: a popup that is in the page only while it is mounted comes and goes in the same step.
for (const family of ['dialog', 'alert-dialog', 'drawer']) {
  test(`port: a ${family} that is not kept, opened and closed in one render, is gone, and opens the next time`, { tag: '@coverage' }, async ({ page, mode }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family, kept: false });
    const [content, backdrop] = [page.getByTestId('content'), page.getByTestId('backdrop')];

    // The first time while the portal's and the popup's scripts have not come, then with them.
    for (const completes of ['false', 'false true false false']) {
      await pressControl(page.locator('[data-once]'));
      await expect(fixture).toHaveAttribute('data-open-change-completes', completes);
      await expect(content).toHaveCount(0);
      await expect(backdrop).toHaveCount(0);
      await settle(fixture);

      await pressControl(page.locator('[data-set="true"]'));
      await expect(content).toBeVisible();
      await settle(fixture);
      await pressControl(page.locator('[data-set="false"]'));
      await expect(content).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}

/** Records each task that leaves the element, or one it is in, without `hidden` where it had one. */
function recordShown(element: Element): string[] {
  const shown: string[] = [];
  new MutationObserver((records) => {
    for (const { target } of records) {
      if (target.contains(element) && !(target as Element).hasAttribute('hidden') && element.closest('[hidden]') === null) {
        shown.push((target as Element).outerHTML);
      }
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  return shown;
}

// ADR 04 Amendments 2026-12-30, "the parts beside the popup hear of a close the application keeps". The popup stayed, and its backdrop, or the
// Drawer's viewport with the popup in it, was hidden.
for (const family of ['dialog', 'drawer']) {
  test(`port: a kept ${family} opened and closed in one render, and kept by the application, stays with all its parts until Unmount()`, { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family, retainEveryClose: true });
    await pressControl(page.locator('[data-once]'));
    await staysUntilUnmount(page, fixture);

    // The next close, which the page has seen, is kept as well.
    await pressControl(page.locator('[data-set="true"]'));
    await expect(page.getByTestId('backdrop')).toHaveAttribute('data-open');
    await settle(fixture);
    await pressControl(page.locator('[data-set="false"]'));
    await staysUntilUnmount(page, fixture);
  });
}

for (const family of ['select', 'combobox']) {
  const tag = family === 'select' ? ['@coverage-wasm'] : [];
  test(`port: a close of a ${family} the application keeps leaves its popup and its backdrop until Unmount()`, { tag }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popup-unseen-open', { case: family, retainEveryClose: true });
    await page.getByRole('combobox').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('content')).toBeVisible();
    await settle(fixture);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
    await staysUntilUnmount(page, fixture);
  });
}

async function staysUntilUnmount(page: Page, fixture: Locator): Promise<void> {
  const [content, backdrop] = [page.getByTestId('content'), page.getByTestId('backdrop')];
  await expect(backdrop).toHaveAttribute('data-closed');
  await settle(fixture);
  // An exit that is not kept ends within a frame or two.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await settle(fixture);
  await expect(content).toBeVisible();
  await expect(backdrop).not.toHaveAttribute('hidden');

  await pressControl(page.locator('[data-unmount]'));
  await expect(content).toBeHidden();
  await expect(page.locator('[data-testid="backdrop"]:not([hidden])')).toHaveCount(0);
}
