import type { Locator, Page } from '@playwright/test';
import { busyCircuit, droppingCircuit, expect, markOf, stallingCircuit, test, waitForSwipeArea, type DroppingCircuit, type StallingCircuit } from './helpers';
import { openScenario, popupScripts } from './scenarios.helpers';
import { gotoPopupFixture } from './suites/popupFixture';

// The release-readiness work of 2026-12-17. A connection that drops takes the message under way with it, and Blazor sends
// neither it nor its answer again after the reconnect. A part that waits for that answer must not wait for ever: after five
// seconds it asks C# a question, and once that is answered it goes by what the page shows, and the same press works. WebAssembly
// has no connection to lose. `@coverage`: passes on 1.0.0-rc.2, where an arrow key asked again at once; the build before this fix
// failed every title of the first four groups.
test.skip(({ mode }) => mode === 'wasm', 'WebAssembly has no circuit to lose.');

/** The circuit's delay each way. */
const DELAY = 100;

/** Past the five seconds after which a part asks whether its message was lost, and the question's round trip. */
const PAST_QUESTION = 5_500;

/** Past the two seconds between two questions, the first of which was lost as well, and the round trip. */
const PAST_NEXT_QUESTION = 2_700;

/** Opens the page and lets its scripts and first renders arrive, so that only the message meant is lost. */
async function open(page: Page, scenario: string): Promise<DroppingCircuit> {
  const circuit = await droppingCircuit(page, DELAY);
  await openScenario(page, 'server', scenario);
  await popupScripts(page);
  await page.waitForTimeout(1_000);
  return circuit;
}

/** Acts with the message and the first question about it lost, reconnects and waits until the next question is answered. */
async function loseOne(page: Page, circuit: DroppingCircuit, act: () => Promise<void>): Promise<void> {
  circuit.lose('report');
  await act();
  await page.waitForTimeout(PAST_QUESTION);
  await circuit.drop();
  await page.waitForTimeout(PAST_NEXT_QUESTION);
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
    await page.waitForTimeout(PAST_QUESTION);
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
  await waitForSwipeArea(page);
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

test('port: the next letter opens the list and an item can be chosen after the connection took the first two', async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  const input = page.locator('#combobox');
  await input.focus();

  await loseOne(page, circuit, () => input.pressSequentially('li'));
  // The text is sent again (ADR 21 Amendments 2026-12-23).
  await expect(shown(page).getByRole('option')).toHaveText(['Berlin', 'Lima', 'Lisbon']);

  await input.pressSequentially('s');
  await expect(shown(page).getByRole('option')).toHaveText(['Lisbon']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Lisbon');
  await expect(page.getByLabel('Ran')).toHaveText('Lisbon');
  await expect(shown(page)).toHaveCount(0);
});

// The third review of these fixes, 2026-12-17. Where the page has a reconnect dialog, the dialog takes the focus and gives it back;
// Blazor's own display leaves it where it is. Either way the keys typed behind a lost text must not choose from the list of another.
// Since 2026-12-23 the text is sent again and opens its own list; the keys behind it are still dropped (ADR 21 Amendments).
for (const [display, keys] of [
  ['a dialog', ['ArrowDown', 'ArrowDown', 'Enter']],
  ['no dialog', ['ArrowDown', 'Enter', 'ArrowDown', 'Enter']],
] as const) {
  test(`port: the keys behind a text that was lost choose nothing, and the item chosen next shows, on a page that reconnects with ${display}`, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    if (display === 'no dialog') {
      await page.evaluate(() => document.getElementById('components-reconnect-modal')!.remove());
    }
    const input = page.locator('#combobox');
    await input.focus();

    circuit.lose('report');
    await input.pressSequentially('li');
    await page.waitForTimeout(700);
    await circuit.drop();
    await expect(input).toBeFocused();
    await page.waitForTimeout(300);
    for (const key of keys) {
      await page.keyboard.press(key);
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(PAST_QUESTION + PAST_NEXT_QUESTION);
    await expect(page.getByLabel('Ran')).toHaveText('');
    await expect(shown(page).getByRole('option')).toHaveText(['Berlin', 'Lima', 'Lisbon']);
    await expect(input).toHaveValue('li');

    await shown(page).getByRole('option', { name: 'Lisbon' }).click();
    await expect(page.getByLabel('Ran')).toHaveText('Lisbon');
    await expect(input).toHaveValue('Lisbon');
  });
}

// Issue 550's review (findings 4 and 5), settled by the owner on 2026-12-23: a Combobox sends its lost text again, as an Input does
// (ADR 21 Amendments). Until then "li" became "l" five to eight seconds later, or stayed in the field although the application never
// had it. Each row ends as WebAssembly does with the same keys. `before` reaches C#, `lost` does not, `after` follows the reconnect.
const lists = { fixture: 'combobox-input', texts: 'data-input-changes' } as const;
const cities = { fixture: 'autocomplete-root', texts: 'data-value-changes' } as const;
for (const [title, part, query, keys, end] of [
  ['the second letter of a controlled Combobox stays', lists, { case: 'controlled-input' }, { before: ['l'], lost: ['i'] }, { text: 'li', last: 'li:input-change' }],
  ['a text opens the list of its items', lists, { case: 'type-open' }, { lost: ['b', 'a', 'n'] }, { text: 'ban', last: 'ban:input-change', options: ['banana'] }],
  ['an emptied text clears the value', lists, { case: 'escape-clear' }, { lost: ['ControlOrMeta+a', 'Backspace'] }, { text: '', value: 'null:input-clear' }],
  ['a text gives way to the value when the person leaves the Combobox', lists, { case: 'tab' }, { lost: ['b', 'a'], after: ['Tab'] }, { text: '', options: [] }],
  ['an Escape behind the text keeps the value', lists, { case: 'escape-clear' }, { lost: ['End', 'x'], after: ['Escape'] }, { text: 'apple', value: null, options: [] }],
  ["a text stays in an Autocomplete the person leaves and opens nothing", cities, { items: 'cities' }, { lost: ['l', 'i'], after: ['Tab'] }, { text: 'li', last: 'li:input-change', options: [] }],
] as const satisfies readonly (readonly [string, typeof lists | typeof cities, Record<string, string>, { before?: readonly string[]; lost: readonly string[]; after?: readonly string[] }, { text: string; last?: string; value?: string | null; options?: readonly string[] }])[]) {
  test(`port: ${title} after the connection took it`, async ({ page }) => {
    const circuit = await droppingCircuit(page, DELAY);
    const fixture = await gotoPopupFixture(page, 'server', part.fixture, query);
    await page.waitForTimeout(1_500);
    const input = page.getByTestId('input');
    await input.focus();
    const press = async (some: readonly string[] = []): Promise<void> => {
      for (const key of some) {
        await page.keyboard.press(key);
        await page.waitForTimeout(40);
      }
    };
    await press('before' in keys ? keys.before : []);

    circuit.lose('report');
    await press(keys.lost);
    await page.waitForTimeout(500);
    await circuit.drop();
    await page.waitForTimeout(500);
    if ('after' in keys) {
      await input.focus();
      await press(keys.after);
    }
    await page.waitForTimeout(PAST_QUESTION + PAST_NEXT_QUESTION);

    await expect(input).toHaveValue(end.text);
    if ('last' in end) {
      await expect(fixture).toHaveAttribute(part.texts, new RegExp(`(^| )${end.last}$`));
    }
    if ('value' in end) {
      await (end.value === null ? expect(fixture).not.toHaveAttribute('data-value-changes') : expect(fixture).toHaveAttribute('data-value-changes', end.value));
    }
    if ('options' in end) {
      await expect(page.getByRole('option')).toHaveText([...end.options]);
    }
  });
}

// Before, the Enter found no list and submitted the form.
test('port: Enter chooses the first item of a text the connection took, once it was sent again', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  const fixture = await gotoPopupFixture(page, 'server', 'combobox-root-b', { items: 'Bern|Oslo|Lima|Lisbon', form: 'true', autoHighlight: 'true' });
  await page.waitForTimeout(1_500);
  const input = page.getByTestId('input');
  await input.focus();

  await loseOne(page, circuit, () => input.pressSequentially('li'));
  await page.keyboard.press('Enter');

  await expect(input).toHaveValue('Lima');
  await expect(fixture).toHaveAttribute('data-value-changes', 'Lima:item-press');
  await expect(fixture).not.toHaveAttribute('data-submits', /./);
});

test('port: a list stays open for a person who came back to its input after a lost Escape and a press beside it', { tag: ['@coverage'] }, async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  const input = page.locator('#combobox');
  await input.focus();
  await page.keyboard.press('ArrowDown');
  await expect(shown(page)).toBeVisible();
  await page.waitForTimeout(800);

  circuit.lose('report');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.mouse.click(1_200, 700);
  await page.waitForTimeout(300);
  await circuit.drop();
  await page.waitForTimeout(400);
  await input.focus();
  await input.pressSequentially('li');
  await page.waitForTimeout(PAST_QUESTION + PAST_NEXT_QUESTION);

  await expect(shown(page).getByRole('option')).toHaveText(['Berlin', 'Lima', 'Lisbon']);
  await expect(input).toHaveValue('li');
});

test('port: a dialog stays open for a person who came back to it after a lost Escape and a press beside it', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await gotoPopupFixture(page, 'server', 'dialog-root', { triggers: 'contained' });
  await page.waitForTimeout(800);
  await page.evaluate(() => document.getElementById('components-reconnect-modal')!.remove());
  const dialog = page.getByRole('dialog');
  await page.getByTestId('trigger').click();
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(1_000);

  circuit.lose('report');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.mouse.click(900, 650);
  await page.waitForTimeout(400);
  await circuit.drop();
  await page.waitForTimeout(1_000);
  await dialog.click({ force: true });
  await page.waitForTimeout(PAST_QUESTION + PAST_NEXT_QUESTION);
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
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

// The same review's second round: no part may take the answer of a server that stops for seconds for a lost one. At five seconds
// each title's build before that round gave up: it ran the keys behind a press on nothing or on another item, opened a popup the
// person had closed, or dropped a click.
const STALL = 7_000;

/** Opens a page whose popup scripts have arrived, so that a stall delays the keys alone. */
async function openStalling(page: Page, scenario: string): Promise<StallingCircuit> {
  const server = await stallingCircuit(page);
  await openScenario(page, 'server', scenario);
  await popupScripts(page);
  await page.waitForTimeout(1_000);
  return server;
}

for (const [list, opens, keys, chosen] of [
  ['menu', ['Enter'], ['ArrowDown', 'Enter'], 'two'],
  ['select', ['Enter'], ['ArrowDown', 'Enter'], 'Lima'],
  ['combobox', ['l', 'i'], ['ArrowDown', 'ArrowDown', 'Enter'], 'Lima'],
  ['combobox-auto', ['l', 'i'], ['ArrowDown', 'Enter'], 'Lima'],
] as const) {
  test(`port: the keys pressed on ${list} while the server stalls for seconds choose the item they reach`, async ({ page }) => {
    const server = await openStalling(page, 'scenario-keys');
    await page.locator(`#${list}`).focus();

    server.stall(STALL);
    for (const key of opens) {
      await page.keyboard.press(key);
    }
    await server.at(3_000);
    for (const key of keys) {
      await page.keyboard.press(key);
    }
    await server.at(STALL + 3_000);

    await expect(page.getByLabel('Ran')).toHaveText(chosen);
    await expect(shown(page)).toHaveCount(0);
  });
}

for (const [title, close] of [
  ['an Escape', (page: Page) => page.keyboard.press('Escape')],
  ['a second click', (page: Page) => page.locator('#menu').click()],
] as const) {
  test(`port: ${title} takes back the press a stalled server answers seconds later`, { tag: ['@coverage'] }, async ({ page }) => {
    const server = await openStalling(page, 'scenario-keys');

    server.stall(STALL);
    await page.locator('#menu').click();
    await server.at(5_500);
    await close(page);
    await server.at(STALL + 3_000);

    await expect(shown(page)).toHaveCount(0);
    await expect(page.locator('#menu')).toBeFocused();
  });
}

test('port: a click back on the first tab counts however long a stalled server takes to answer the click before it', { tag: ['@coverage'] }, async ({ page }) => {
  const server = await stallingCircuit(page);
  await page.goto('/server/tabs-activation', { waitUntil: 'commit' });
  const fixture = page.locator('[data-fixture="tabs-activation"][data-interactive="true"]');
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  await page.waitForTimeout(1_000);
  const tabs = fixture.locator('[data-case="uncontrolled"]');

  server.stall(STALL);
  await tabs.locator('[data-tab="1"]').click();
  await server.at(5_500);
  await tabs.locator('[data-tab="0"]').click();
  await server.at(STALL + 2_000);

  await expect(tabs.locator('[data-tab="0"]')).toHaveAttribute('aria-selected', 'true');
});

test('port: a Select left by Escape and Tab while the server stalls leaves its field without focus', async ({ page }) => {
  const server = await stallingCircuit(page);
  const fixture = await gotoPopupFixture(page, 'server', 'select-form-field');
  await fixture.getByTestId('trigger').press('Enter');
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(1_000);

  server.stall(STALL);
  await page.keyboard.press('Escape');
  await server.at(300);
  await page.keyboard.press('Tab');
  await server.at(STALL + 3_000);

  await expect(fixture.getByTestId('field')).not.toHaveAttribute('data-focused');
  await expect(fixture.getByTestId('outside')).toBeFocused();
});

// Issue 549 (decision record 21): a connection that drops while a popup opens takes the server's calls under way with it, or
// their answers: the attach of the popup's scripts, an update, an import. The server asks the page whether its calls arrived and
// sends again those that did not, each of which the page takes once. Measured on the build before the fix: at 350 ms no list
// showed and the key did not open it, at 500 ms and 800 ms the list showed and Escape did not close it, both for more than a minute.
/** Past the second in which the server sees a call unanswered, the question it then asks, and the call it sends again. */
const PAST_RESEND = 4_000;

for (const [name, opening] of [
  ['the menu', 'menu'],
  ['the select', 'select'],
  ['a dialog', 'dialog'],
] as const) {
  for (const after of [150, 350, 500, 800]) {
    const title = `port: ${name} works after the connection dropped ${after} ms into its opening`;
    test(title, { tag: markOf(title, []) }, async ({ page }) => {
      const circuit = await open(page, opening === 'dialog' ? 'scenario-overlays' : 'scenario-keys');
      const popup = opening === 'dialog' ? page.getByRole('dialog', { name: 'New project' }) : shown(page);
      const openIt = async (): Promise<void> => {
        if (opening === 'dialog') {
          await page.getByRole('button', { name: 'New project' }).click();
        } else {
          await page.locator(`#${opening}`).focus();
          await page.keyboard.press('Enter');
        }
      };

      await openIt();
      await page.waitForTimeout(after);
      await circuit.drop();
      await page.waitForTimeout(PAST_RESEND);

      // Open, it closes; closed, it opens again.
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await openIt();
      await expect(popup).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
    });
  }
}

// Issue 550: an edit the connection took is sent again, and the app takes it once.
test('port: the text typed into an Input reaches the app after the connection took it', { tag: '@coverage' }, async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await page.goto('/server/input-showcase', { waitUntil: 'commit' });
  await expect(page.locator('[data-fixture="input-showcase"][data-interactive="true"]')).toBeVisible();
  await page.waitForTimeout(1_000);
  const bound = page.locator('[data-case="bound"]');
  const input = bound.getByTestId('control');
  await input.focus();
  await input.pressSequentially('ab');
  await expect(bound).toHaveAttribute('data-value', 'ab');

  await loseOne(page, circuit, () => input.pressSequentially('cd'));

  await expect(input).toHaveValue('abcd');
  await expect(bound).toHaveAttribute('data-value', 'abcd');
  await input.pressSequentially('e');
  await expect(bound).toHaveAttribute('data-value', 'abcde');
});

test('port: the step of a slider reaches the app after the connection took it', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  const fixture = await gotoPopupFixture(page, 'server', 'slider-basic');
  await page.waitForTimeout(1_000);
  const thumb = fixture.locator('input[type=range]');
  await thumb.focus();
  const first = Number(await thumb.inputValue());

  await loseOne(page, circuit, () => page.keyboard.press('ArrowRight'));

  await expect(thumb).toHaveValue(`${first + 1}`);
  await expect(fixture.getByTestId('value')).toHaveText(`${first + 1}`);
  await page.keyboard.press('ArrowRight');
  await expect(fixture.getByTestId('value')).toHaveText(`${first + 2}`);
  await expect(thumb).toHaveValue(`${first + 2}`);
});

test('port: the snap point a swipe chose reaches the app after the connection took it', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  const fixture = await gotoPopupFixture(page, 'server', 'drawer-swipe', { case: 'snap', snap: '100px', sequential: 'true', alwaysOpen: 'true' });
  await page.waitForTimeout(1_000);
  const popup = page.getByTestId('popup');
  // DrawerRoot.test.tsx's timed swipe: a drag past the next snap point, dispatched step by step.
  const swipe = async (): Promise<void> => {
    for (const [type, y, time] of [['pointerdown', 500, 1000], ['pointermove', 501, 1010], ['pointermove', 50, 1039], ['pointerup', 50, 1040]] as const) {
      await popup.evaluate((element, [type, y, time]) => {
        const event = new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: 100, clientY: y });
        Object.defineProperty(event, 'timeStamp', { value: time });
        (element.ownerDocument.elementFromPoint(100, y) ?? element).dispatchEvent(event);
      }, [type, y, time] as const);
    }
  };

  await loseOne(page, circuit, swipe);

  await expect(fixture).toHaveAttribute('data-active-snap', '1');
  await expect(fixture).toHaveAttribute('data-snap-changes', '1:swipe');
});

test('port: the item a click chose shows in the input of a Combobox whose text the connection took', async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  const input = page.locator('#combobox');
  await input.focus();
  await page.keyboard.press('ArrowDown');
  await expect(shown(page)).toBeVisible();
  await page.waitForTimeout(800);

  circuit.lose('report');
  await input.pressSequentially('li');
  await page.waitForTimeout(400);
  await circuit.drop();
  await shown(page).getByRole('option', { name: 'Paris' }).click();
  await expect(page.getByLabel('Ran')).toHaveText('Paris');
  await page.waitForTimeout(PAST_QUESTION + PAST_NEXT_QUESTION);

  await expect(input).toHaveValue('Paris');
  await expect(page.getByLabel('Ran')).toHaveText('Paris');
});

// The dialog Blazor shows while the connection is away takes the focus, for which the list asks to close. The person closed nothing, and still
// sees the list once the dialog has gone (ADR 04 Amendments 2026-12-24, "what waits runs in the order it was made").
for (const [list, item] of [['select', 'Paris'], ['menu', 'Two'], ['combobox', 'Paris'], ['autocomplete', 'Paris']] as const) {
  test(`port: an item clicked in the list of ${list} that was open while the connection dropped is chosen`, { tag: ['@coverage'] }, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    await page.locator(`#${list}`).focus();
    await page.keyboard.press('ArrowDown');
    await expect(shown(page)).toBeVisible();
    await page.waitForTimeout(800);

    await circuit.drop();
    await shown(page).getByText(item, { exact: true }).click();

    if (list === 'autocomplete') {
      await expect(page.locator('#autocomplete')).toHaveValue(item, { timeout: 15_000 });
    } else {
      await expect(page.getByLabel('Ran', { exact: true })).toHaveText(list === 'menu' ? 'two' : item, { timeout: 15_000 });
    }
    await expect(shown(page)).toHaveCount(0);
  });
}

// The independent review of 2026-12-23. A Select's list shows on its first item, and C# sends the chosen item's place once the page
// has reported the items' order, for which the keys wait. The connection took that report, nothing made it again, and past the
// bound the arrow began at the first item: Bergen, where WebAssembly chooses Lima.
test('port: the keys that wait for the place of the item chosen in a Select begin there after the connection dropped', async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  await page.locator('#select').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'option', undefined, { polling: 'raf' });
  circuit.lose('answer');
  await expect(shown(page).getByRole('option', { name: 'Berlin' })).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await circuit.drop();

  await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Lima', { timeout: 15_000 });
  await expect(page.locator('#select')).toHaveText('Lima');
});

// The same review: C# had opened the list, and the focus that Blazor's dialog of the lost connection gave back to the button closed
// it again before the page heard of either. The keys took that for an open the app refused: the first arrow opened the list again,
// and the Enter chose Lima, one short of WebAssembly's Lisbon. Now they go with the list, and the next letter acts.
test('port: the keys typed for a Select that opened and closed while the connection was away choose nothing', { tag: '@coverage' }, async ({ page }) => {
  const circuit = await open(page, 'scenario-keys');
  await page.locator('#select').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(DELAY + 30);
  circuit.lose('answer');
  for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) {
    await page.keyboard.press(key);
  }
  await circuit.drop();
  await page.waitForTimeout(PAST_QUESTION);

  await expect(page.getByLabel('Ran', { exact: true })).toHaveText('');
  await expect(shown(page)).toHaveCount(0);
  await page.keyboard.press('p');
  await expect(page.locator('#select')).toHaveText('Paris');
});

// The review of issue 547's fix, 2026-12-21 (F1). A press right behind the Enter that chooses waits for C#'s acknowledgement of
// that choice. With the activation (`report`) or C#'s answer (`answer`) lost, the wait ends at the channel's bound, eight seconds
// or so after the press, and the press was made again there: on the list still open, where it chose Bern, or took Bern out of
// a Select of several values, or it closed the list seconds later. Now the press and the keys behind it are dropped when the
// wait has gone wrong: the choice is the one C# ran, or none, never another item.
/** Past the bound of the wait, from the reconnect: questions from five seconds after the press, four answered in a row. */
const PAST_BOUND = 5_000;

// On a Select of several values the Enter keeps the list open, and the point of its button is under the list's Bern: a press
// there takes Bern out, on WebAssembly too, so only the press whose activation was lost has one ending there.
const cases = [
  ['select', 'trigger', 'report'],
  ['select', 'trigger', 'answer'],
  ['select', 'backdrop', 'report'],
  ['select', 'backdrop', 'answer'],
  ['select-several', 'trigger', 'report'],
  ['select-several', 'backdrop', 'report'],
  ['select-several', 'backdrop', 'answer'],
] as const;
for (const [list, target, lost] of cases) {
  const where = target === 'trigger' ? 'on its button' : 'elsewhere';
  const what = lost === 'report' ? 'activation' : 'answer';
  test(`port: a press ${where} held behind the Enter that chooses on ${list}, whose ${what} the connection took, chooses no other item`, { tag: '@coverage' }, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    const trigger = page.locator(`#${list}`);
    const box = (await page.locator(target === 'trigger' ? `#${list}` : '#notes').boundingBox())!;
    const text = await trigger.textContent();
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(shown(page).getByRole('option', { name: 'Bern' })).toBeFocused();
    await page.waitForTimeout(2_500);

    circuit.lose(lost);
    for (const key of ['ArrowDown', 'Enter', 'press', 'p', 'a']) {
      await (key === 'press' ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.keyboard.press(key));
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(PAST_QUESTION);
    await circuit.drop();
    await page.waitForTimeout(PAST_BOUND);

    const ran = page.getByLabel('Ran', { exact: true });
    if (lost === 'report') {
      // Nothing ran, and nothing made the press again: the list is as the lost Enter left it.
      await expect(ran).toHaveText('');
      await expect(trigger).toHaveText(text!);
      await expect(shown(page)).toBeVisible();
    } else {
      await expect(ran).toHaveText(list === 'select' ? 'Lima' : 'Bern+Lima');
    }
  });
}

// A flake of 2026-12-21: with C#'s answer to the Enter's activation lost, the connection gives it back only at the reconnect,
// and then the acknowledgement came in the Positioner's update that shows the close, ahead of the one that tells the trigger
// the list closed. The press made again there, seconds after the click, read the list open and closed it, and the letters
// behind it chose on the closed button (`Lima Paris Paris`, once in six). C#'s answer never came: the press and the letters
// are dropped, and nothing is made again after the reconnect, whenever it comes.
for (const target of ['trigger', 'backdrop'] as const) {
  const where = target === 'trigger' ? 'on its button' : 'elsewhere';
  test(`port: a press ${where} held behind the Enter that chooses, whose answer the connection gave back a second later, is dropped with the letters after it`, { tag: '@coverage' }, async ({ page }) => {
    const circuit = await open(page, 'scenario-keys');
    const trigger = page.locator('#select');
    const box = (await page.locator(target === 'trigger' ? '#select' : '#notes').boundingBox())!;
    await page.evaluate(() => {
      window.addEventListener('pointerdown', (event) => {
        if (!event.isTrusted) {
          document.body.dataset.made = `${Number(document.body.dataset.made ?? 0) + 1}`;
        }
      }, true);
    });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(shown(page).getByRole('option', { name: 'Bern' })).toBeFocused();
    await page.waitForTimeout(2_500);

    circuit.lose('answer');
    for (const key of ['ArrowDown', 'Enter', 'press', 'p', 'a']) {
      await (key === 'press' ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.keyboard.press(key));
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(1_000);
    await circuit.drop();
    await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Lima');
    await page.waitForTimeout(3_000);

    await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Lima');
    await expect(trigger).toHaveText('Lima');
    await expect(page.locator('#notes')).toHaveValue('');
    await expect(page.locator('body')).not.toHaveAttribute('data-made');
  });
}

// The independent review of 2026-12-23: the page passed over a chip whose removal it had reported, also once the connection had
// lost that report, so the next Delete took out the chip before it.
for (const keys of ['ArrowLeft Delete', 'Backspace'] as const) {
  test(`port: a chip whose removal by ${keys} the connection took is the next one to go`, { tag: '@coverage' }, async ({ page }) => {
    const circuit = await droppingCircuit(page, DELAY);
    await page.goto(`/server/combobox-root-b?${new URLSearchParams({ case: 'chips', items: 'Bern|Oslo|Lima', defaultValues: 'Bern,Oslo,Lima' })}`);
    await expect(page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]')).toBeAttached();
    await popupScripts(page);
    await page.waitForTimeout(1_000);
    const chips = page.locator('[aria-label^="Remove "]');
    const input = page.getByTestId('input');
    const press = async (): Promise<void> => {
      await input.focus();
      for (const key of keys.split(' ')) {
        await page.keyboard.press(key);
      }
    };

    await loseOne(page, circuit, press);
    await expect(chips).toHaveCount(3);

    await press();
    await expect(chips).toHaveCount(2);
    await expect(page.getByLabel('Remove Lima')).toHaveCount(0);
  });
}

// ADR 04 Amendments 2026-12-30, "C# asks the page about a command": the letter's render is on its way as the press comes.
test('port: a press on a command whose question the connection took runs nothing, and the next press runs its command', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await page.goto('/server/combobox-comparison?commands=true');
  const fixture = page.locator('[data-fixture="combobox-comparison"][data-interactive="true"]');
  await expect(fixture).toBeAttached();
  await page.waitForTimeout(1_000);
  await page.getByTestId('input').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Oslo' })).toBeVisible();
  await page.waitForTimeout(1_000);

  await page.keyboard.press('l');
  await page.getByRole('option', { name: 'Oslo' }).click();
  circuit.lose('answer');
  await page.waitForTimeout(600);
  await circuit.drop();
  await expect(page.getByRole('option', { name: 'Bern' })).toHaveCount(0);
  await page.waitForTimeout(PAST_QUESTION);
  expect(await fixture.getAttribute('data-app') ?? '').toBe('');

  await page.getByRole('option', { name: 'Lima' }).click();
  await expect(fixture).toHaveAttribute('data-app', 'run=Lima');
});

// ADR 04 Amendments 2026-12-29, "a held press while the connection is away". A press right behind an Enter that chooses, or behind a submission,
// waits for C#. With the connection gone it waited for good, and the presses on Blazor's own dialog with it.
for (const behind of ['a choice', 'a submission'] as const) {
  test(`port: the dialog of a lost connection takes a click and a key at once behind a press that waits for ${behind}, and the page's button works again`, async ({ page }) => {
    const circuit = await droppingCircuit(page, DELAY);
    const [url, name, button] = behind === 'a choice'
      ? ['combobox-root-b?items=Bern|Oslo|Lima&form=true&behind=true', 'combobox-root-b', 'empty']
      : ['form-comparison?case=number&own=true', 'form-comparison', 'set'];
    await page.goto(`/server/${url}`);
    const fixture = page.locator(`[data-fixture="${name}"][data-interactive="true"][data-attached="true"]`);
    await expect(fixture).toBeAttached();
    await page.waitForTimeout(500);
    // The template shows the button once Blazor gives up, minutes later.
    await page.addStyleTag({ content: '#components-reconnect-button { display: block !important; }' });
    await page.evaluate((id) => {
      for (const element of [document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!, document.getElementById('components-reconnect-button')!]) {
        element.dataset['clicks'] = '0';
        element.addEventListener('click', () => (element.dataset['clicks'] = `${Number(element.dataset['clicks']) + 1}`));
      }
    }, button);
    const own = page.getByTestId(button);
    const retry = page.locator('#components-reconnect-button');
    const box = (await own.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2] as const;
    const input = page.getByTestId('input');
    await input.focus();
    if (behind === 'a choice') {
      await page.keyboard.press('l');
      await expect(page.getByRole('option', { name: 'Oslo' })).toBeVisible();
      await page.waitForTimeout(500);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(500);
    } else {
      await page.keyboard.press('End');
    }

    circuit.lose('report');
    for (const key of behind === 'a choice' ? ['Enter'] : ['7', 'Enter']) {
      await page.keyboard.press(key);
    }
    await page.mouse.click(x, y);
    const pressed = Date.now();
    await circuit.cut();
    await expect(page.locator('#components-reconnect-modal')).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(own).toHaveAttribute('data-clicks', '0');

    await retry.click();
    await expect(retry).toHaveAttribute('data-clicks', '1', { timeout: 500 });
    await page.keyboard.press('Enter');
    await expect(retry).toHaveAttribute('data-clicks', '2', { timeout: 500 });
    // The press waits still.
    expect(Date.now() - pressed).toBeLessThan(4_500);
    await expect(own).toHaveAttribute('data-clicks', '0');

    // Five seconds after it was made the press has ended: what comes behind a submission runs then, and behind a choice nothing does.
    await page.waitForTimeout(6_000 - (Date.now() - pressed));
    const made = behind === 'a choice' ? 0 : 1;
    await expect(own).toHaveAttribute('data-clicks', `${made}`);

    await circuit.mend();
    // Blazor's own next attempt. A press on its button in between makes a second one, which finds no circuit, and the dialog stays.
    await expect(page.locator('#components-reconnect-modal')).toBeHidden({ timeout: 15_000 });
    await page.mouse.click(x, y);

    await expect(own).toHaveAttribute('data-clicks', `${made + 1}`, { timeout: 1_000 });
    if (behind === 'a choice') {
      await expect(fixture).toHaveAttribute('data-value-changes', 'null:empty');
    } else {
      await expect(input).toHaveValue('40');
      await expect(fixture).toHaveAttribute('data-saved', '57');
    }
  });
}

/** Cuts the connection for longer, until the page has just sent its lost report in vain: it does so again two seconds later. */
async function cutUntilSentInVain(page: Page, circuit: DroppingCircuit): Promise<void> {
  await circuit.cut();
  await expect(page.locator('#components-reconnect-modal')).toBeVisible();
  // Blazor's next attempt waits here until the page has just sent the digit in vain once more.
  let letThrough: (() => void) | undefined;
  await page.route(/_blazor\/negotiate/, async (route) => {
    await new Promise<void>((resolve) => (letThrough = resolve));
    await route.continue();
  });
  await expect.poll(() => letThrough !== undefined, { timeout: 10_000 }).toBe(true);
  await page.waitForEvent('pageerror', (error) => error.message.includes('Cannot send data'));
  letThrough!();
  await page.waitForFunction(() => document.querySelector('#components-reconnect-modal')?.checkVisibility() !== true);
}

// ADR 21 Amendments 2026-12-30, "a lost edit comes ahead of what the person does next". The page sends a report without an answer again every two
// seconds, and each time in vain while the connection is away; the press comes right behind one of those. The person has left the field before: a
// later report of the field, as of a focus that leaves, settles the lost one.
for (const away of ['shortly', 'for longer'] as const) {
  test(`port: number: a digit and a Tab the connection took, gone ${away}, and a press on a button that sets the number: the button has the last word`, async ({ page }) => {
    const circuit = await droppingCircuit(page, DELAY);
    await page.goto('/server/form-comparison?case=number&own=true');
    await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]')).toBeAttached();
    await page.waitForTimeout(500);
    const input = page.getByTestId('input');
    await input.focus();
    await page.keyboard.press('End');

    circuit.lose('report');
    await page.keyboard.press('7');
    await page.keyboard.press('Tab');
    if (away === 'shortly') {
      await circuit.drop();
    } else {
      await cutUntilSentInVain(page, circuit);
    }
    await page.getByTestId('set').click();

    await expect(input).toHaveValue('40');
    await page.waitForTimeout(3_000);
    await expect(input).toHaveValue('40');
  });
}

// ADR 21 Amendments 2026-12-30, "a lost edit comes ahead of the field's own acts". A stepper tells C# of its step itself, and the digit was typed
// into the number the step left.
test("port: number: a digit the connection took, and a press on the field's own +: the step is made on the number with the digit", async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await page.goto('/server/number-field-hold?case=basic');
  const fixture = page.locator('[data-fixture="number-field-hold"][data-interactive="true"][data-attached="true"]');
  await expect(fixture).toBeAttached();
  await page.waitForTimeout(500);
  const input = page.getByTestId('input');
  await input.fill('4');
  await expect(fixture).toHaveAttribute('data-changes', '4/input-change/none');
  await page.keyboard.press('End');
  await page.waitForTimeout(500);

  circuit.lose('report');
  await page.keyboard.press('7');
  await page.waitForTimeout(600);
  await cutUntilSentInVain(page, circuit);
  await page.getByTestId('increment').click();

  await expect(input).toHaveValue('48');
  await expect(fixture).toHaveAttribute('data-changes', '4/input-change/none 47/input-change/none 48/increment-press/1');
  // The digit goes again after two seconds as well, where no answer has come.
  await page.waitForTimeout(3_000);
  await expect(input).toHaveValue('48');
  await expect(fixture).toHaveAttribute('data-changes', '4/input-change/none 47/input-change/none 48/increment-press/1');
});

// ADR 21 Amendments 2026-12-30, "a key the connection took is the application's too": the field's reports are sent again, Blazor's keydowns are not.
test('port: number: two arrow keys the application prevents, lost as the connection drops, step nothing', async ({ page }) => {
  const circuit = await droppingCircuit(page, DELAY);
  await page.goto('/server/number-field-input?case=veto');
  const fixture = page.locator('[data-fixture="number-field-input"][data-interactive="true"][data-attached="true"]');
  await expect(fixture).toBeAttached();
  await page.waitForTimeout(500);
  const input = page.getByTestId('input');
  await input.focus();
  await page.waitForTimeout(500);

  circuit.lose('report');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(600);
  await circuit.drop();
  await input.fill('8');

  await expect(fixture).toHaveAttribute('data-changes', '8/input-change');
  await expect(input).toHaveValue('8');
  // Blazor's dialog can have taken the focus meanwhile, and the application's word on that blur counts here too.
  expect(Number(await fixture.getAttribute('data-vetoes'))).toBeGreaterThanOrEqual(2);
});
