import type { Locator, Page } from '@playwright/test';
import { busyCircuit, droppingCircuit, expect, test, type DroppingCircuit } from './helpers';
import { openScenario, popupScripts } from './scenarios.helpers';
import { gotoPopupFixture } from './suites/popupFixture';

// The release-readiness work of 2026-12-17. A connection that drops takes the message under way with it, and Blazor sends
// neither it nor its answer again after the reconnect. A part that waits for that answer must not wait for ever: after five
// seconds it goes by what the page shows, and the same press works. WebAssembly has no connection to lose. `@coverage`: passes on
// 1.0.0-rc.2, where an arrow key asked again at once; the build before this fix failed every title of the first four groups.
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

// The review of these titles, 2026-12-17: the open a swipe asks for and the text a person types are lost the same way.
test('port: a swipe opens a drawer after the connection took the first one', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await gotoPopupFixture(page, 'server', 'drawer-swipe-area', { parts: true });
  await page.waitForTimeout(1_000);
  const popup = page.getByTestId('popup');
  const swipe = async (): Promise<void> => {
    await page.mouse.move(20, 250);
    await page.mouse.down();
    for (let y = 240; y >= 40; y -= 20) {
      await page.mouse.move(20, y);
    }
    // A release without speed waits for the drawer's size, so for the answer.
    for (let y = 38; y >= 30; y -= 2) {
      await page.waitForTimeout(100);
      await page.mouse.move(20, y);
    }
    await page.mouse.up();
  };

  await loseOne(page, circuit, swipe);
  await expect(popup).toHaveCount(0);

  await swipe();
  await expect(popup).toBeVisible();
  await expect(popup).not.toHaveAttribute('data-swiping');
  // The lost swipe's place is not the new one's.
  await expect.poll(async () => (await popup.boundingBox())?.y).toBe(0);
});

test('port: the next letter opens the list and an item can be chosen after the connection took the first two', { tag: ['@coverage'] }, async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  const input = page.locator('#combobox');
  await input.focus();

  await loseOne(page, circuit, () => input.pressSequentially('li'));
  await expect(shown(page)).toHaveCount(0);

  await input.pressSequentially('s');
  await expect(shown(page).getByRole('option')).toHaveText(['Lisbon']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Lisbon');
  await expect(page.getByLabel('Ran')).toHaveText('Lisbon');
  await expect(shown(page)).toHaveCount(0);
});

// The second review of these fixes, 2026-12-17: a server that is seconds behind is no lost connection. Its answer to an early key
// comes long after the last one, and what the person typed since stays.
for (const [part, marker, scenario, control, keys, expected] of [
  ['an Input', 'OnControlReport', 'input-showcase', '[data-case="bound"] [data-testid="control"]', 'helloworldab', 'helloworldabz'],
  ['a Combobox', 'OnInputChange', 'scenario-keys', '#combobox', 'lisbonlisbon', 'lisbonlisbonz'],
] as const) {
  test(`port: text typed into ${part} stays when the server answers the first letters seconds later`, { tag: ['@coverage'] }, async ({ page }) => {
    const server = await busyCircuit(page, marker);
    await page.goto(`/server/${scenario}`, { waitUntil: 'commit' });
    await expect(page.locator(`[data-fixture="${scenario}"][data-interactive="true"]`)).toBeVisible();
    await page.waitForTimeout(1_000);
    const input = page.locator(control);
    await input.focus();
    await page.waitForTimeout(300);

    server.work(1_000);
    await page.keyboard.type(keys, { delay: 150 });
    // The server has answered some seven of the twelve letters. Read once: the later answers would hide an earlier one's text.
    await page.waitForTimeout(6_200);
    expect(await input.inputValue()).toBe(keys);
    await page.keyboard.type('z');
    await page.waitForTimeout(8_000);

    await expect(input).toHaveValue(expected);
  });
}

test('port: the keys pressed on a slider stay when the server answers the first ones seconds later', { tag: ['@coverage'] }, async ({ page }) => {
  const server = await busyCircuit(page, 'OnValueRequest');
  await gotoPopupFixture(page, 'server', 'slider-basic');
  await page.waitForTimeout(1_000);
  const thumb = page.locator('[data-fixture="slider-basic"] input[type=range]');
  await thumb.focus();
  const first = Number(await thumb.inputValue());

  server.work(1_000);
  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(6_200);
  expect(await thumb.inputValue()).toBe(`${first + 12}`);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(8_000);

  await expect(thumb).toHaveValue(`${first + 13}`);
});
