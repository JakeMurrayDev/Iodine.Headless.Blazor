import type { Locator, Page } from '@playwright/test';
import { droppingCircuit, expect, test, type DroppingCircuit } from './helpers';
import { openScenario, popupScripts } from './scenarios.helpers';

// The release-readiness work of 2026-12-17. A connection that drops takes the message under way with it, and Blazor sends
// neither it nor its answer again after the reconnect. A part that waits for that answer must not wait for ever: after five
// seconds it goes by what the page shows, and the same press works. WebAssembly has no connection to lose. `@coverage`: passes on
// 1.0.0-rc.2, where an arrow key asked again at once; the build before this fix failed every title.
test.skip(({ mode }) => mode === 'wasm', 'WebAssembly has no circuit to lose.');

/** The circuit's delay each way. */
const DELAY = 100;

/** Past the five seconds a part waits for an answer (`ANSWER_LIMIT_MS`). */
const PAST_LIMIT = 5_200;

/** Opens the page and lets its scripts and first renders arrive, so that only the message meant is lost. */
async function open(page: Page, scenario: string): Promise<DroppingCircuit> {
  const circuit = await droppingCircuit(page, DELAY);
  await openScenario(page, 'server', scenario);
  await popupScripts(page);
  await page.waitForTimeout(1_000);
  return circuit;
}

/** Acts with the message lost, reconnects and waits until the answer counts as lost. */
async function loseOne(page: Page, circuit: DroppingCircuit, act: () => Promise<void>): Promise<void> {
  circuit.lose('report');
  await act();
  await page.waitForTimeout(PAST_LIMIT);
  await circuit.drop();
}

const shown = (page: Page): Locator => page.locator('.sc-popup:visible');

for (const [list, key] of [['menu', 'Enter'], ['menu', 'ArrowDown'], ['menu-div', 'Space'], ['select', 'Enter'], ['select', 'ArrowDown'], ['combobox', 'ArrowDown'], ['autocomplete', 'ArrowDown']] as const) {
  test(`port: ${key} opens the list of ${list} after the connection took the first one`, { tag: key === 'ArrowDown' ? ['@coverage'] : [] }, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    await page.locator(`#${list}`).focus();

    await loseOne(page, circuit, () => page.keyboard.press(key));
    await expect(shown(page)).toHaveCount(0);

    await page.keyboard.press(key);
    await expect(shown(page)).toBeVisible();
  });
}

for (const list of ['menu', 'select'] as const) {
  test(`port: a click opens the list of ${list} after the connection took the first one`, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');

    await loseOne(page, circuit, () => page.locator(`#${list}`).click());
    await expect(shown(page)).toHaveCount(0);

    await page.locator(`#${list}`).click();
    await expect(shown(page)).toBeVisible();
  });

  // Seconds later they would open the list and run an item of it that nobody has seen.
  test(`port: the keys pressed on ${list} while its lost open was waited for run on nothing`, { tag: ['@coverage'] }, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    await page.locator(`#${list}`).focus();

    circuit.lose('report');
    await page.keyboard.press('Enter');
    await circuit.drop();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(PAST_LIMIT);
    await expect(shown(page)).toHaveCount(0);

    await page.keyboard.press('Enter');
    await expect(shown(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(shown(page)).toHaveCount(0);
  });

  test(`port: Escape closes the list of ${list} after the connection took the first one`, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    await page.locator(`#${list}`).focus();
    await page.keyboard.press('Enter');
    await expect(shown(page)).toBeVisible();
    await page.waitForTimeout(1_000);

    await loseOne(page, circuit, () => page.keyboard.press('Escape'));
    await expect(shown(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(shown(page)).toHaveCount(0);
  });
}

test('port: Escape closes a dialog after the connection took the first one', async ({ page }) => {
  const circuit = await open(page, 'scenario-overlays');
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await page.getByRole('button', { name: 'New project' }).click();
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(1_000);

  await loseOne(page, circuit, () => page.keyboard.press('Escape'));
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('port: a click chooses a tab after the connection took the first one', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await page.goto('/server/tabs-activation', { waitUntil: 'commit' });
  const fixture = page.locator('[data-fixture="tabs-activation"][data-interactive="true"]');
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  await page.waitForTimeout(1_000);
  const tab = fixture.locator('[data-case="uncontrolled"] [data-tab="1"]');

  await loseOne(page, circuit, () => tab.click());
  await expect(tab).toHaveAttribute('aria-selected', 'false');

  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});
