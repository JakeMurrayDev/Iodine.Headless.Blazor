import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { expectNoProblems, openScenario, partsListen } from './scenarios.helpers';

// A person at the keyboard: the keys come at a fixed pace and never wait for what the page has answered, which the other
// titles of the suite do before each step. On Server the first open of a list takes several round trips, so the next keys
// meet it half open; each has to act as it does on WebAssembly. Only the first key waits, until the page's parts listen: input
// before that is the lifecycle titles' subject.

/** The time a person takes between one choice and the next. */
const look = (page: Page, delay: number) => page.waitForTimeout(800 + 2 * delay);

/** Presses the keys one after another, each at `pace` milliseconds after the one before. */
async function press(page: Page, pace: number, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await page.waitForTimeout(pace);
    await page.keyboard.press(key);
  }
}

// Every list has Bern, its third city, selected. A menu opens on its first item whatever is checked, and has no highlight
// when the mouse opened it. The first two are used twice, as their second open takes another path: a Select keeps its popup.
const lists = [
  { role: 'combobox', name: 'Office', kind: 'a select', stored: { ArrowDown: ['Lima', 'Lisbon'], Enter: ['Lima', 'Lisbon'], click: ['Lima', 'Lisbon'] } },
  { role: 'combobox', name: 'Destination', kind: 'a combobox', stored: { ArrowDown: ['Lima', 'Lisbon'], click: ['Lima', 'Lisbon'] } },
  { role: 'button', name: 'Time zone', kind: 'a menu of radio items', stored: { ArrowDown: ['Bergen'], Enter: ['Bergen'], click: ['Berlin'] } },
] as const;

const cells = [
  { delay: 0, paces: [150, 350] },
  { delay: 50, paces: [150, 250, 350, 500] },
  { delay: 100, paces: [150, 250, 350, 500] },
  { delay: 150, paces: [150, 250, 350, 500] },
  { delay: 300, paces: [250] },
].flatMap(({ delay, paces }) => paces.map((pace, index) => ({ delay, pace, all: index % 2 === 0 })));

for (const { delay, pace, all } of cells) {
  test.describe(`${pace} ms a key, ${delay} ms one way`, { tag: '@coverage' }, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    for (const { role, name, kind, stored } of lists) {
      if (kind !== 'a select' && !all) {
        continue;
      }
      for (const [opener, cities] of Object.entries(stored)) {
        test(`${kind} opened by ${opener}, ArrowDown and Enter`, async ({ page, mode }) => {
          const scenario = await openScenario(page, mode, 'scenario-pace', { query: '?animations=1', delay });
          const trigger = page.getByRole(role, { name });
          for (const city of cities) {
            if (city !== cities[0]) {
              await look(page, delay);
            }
            if (opener === 'click') {
              await trigger.click();
            } else {
              await trigger.focus();
              await press(page, pace, [opener]);
            }
            await press(page, pace, ['ArrowDown', 'Enter']);
            // By its label: the outputs are out of the accessibility tree while a list is open.
            await expect(page.getByLabel(`${name} value`)).toHaveText(city);
            await expect(trigger).toHaveAttribute('aria-expanded', 'false');
            await expect(trigger).toBeFocused();
          }
          await expectNoProblems(page, scenario);
        });
      }
    }
  });
}

for (const delay of [0, 100]) {
  test(`a project filled in at a person's pace, ${delay} ms one way`, { tag: '@coverage' }, async ({ page, mode }) => {
    test.skip(mode === 'wasm' && delay > 0, 'no circuit');
    const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1', delay });
    await page.getByRole('button', { name: 'New project' }).click();
    const project = page.getByRole('dialog', { name: 'New project' });
    await project.waitFor();
    await partsListen(page, delay);
    await project.getByRole('textbox', { name: 'Name' }).click();
    await page.keyboard.type('Apollo', { delay: 120 });
    // The priority from Normal to High, then the owner by two letters. The person sees each choice before going on: leaving a
    // list whose choice is on its way gives it up.
    await press(page, 250, ['Tab', 'ArrowDown', 'ArrowDown', 'Enter']);
    await expect(project.getByRole('combobox', { name: 'Priority' })).toHaveText(/High/);
    await press(page, 250, ['Tab']);
    await page.keyboard.type('gr', { delay: 120 });
    await press(page, 250, ['ArrowDown', 'Enter']);
    await expect(project.getByRole('combobox', { name: 'Owner' })).toHaveValue('Grace');
    await project.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Apollo, high, Grace')).toBeVisible();
    await expect(project).toBeHidden();
    await expectNoProblems(page, scenario);
  });
}
