import { delayCircuitMessages, expect, test } from './helpers';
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
          if (family === 'dialog') {
            await expect(backdrop).toBeHidden();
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
