import type { Page } from '@playwright/test';
import { gotoAccessibility } from './accessibility.helpers';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';

// Several presses on a part whose value the page holds, on a page that renders all the time (ADR 05 Amendments 2026-12-25, "a request whose
// answer waits for a render"). In Base UI the page has rendered its value before the next press. Blazor Server holds the renders back while ten
// batches wait for the page's acknowledgement, so the next press started from the value before the last one: two items of a group pressed behind
// each other left one on.

/** The part, what is pressed (test ids), and what the part asks for with each press, the last of which the page holds in the end. */
type Row = [part: string, presses: string, asked: string];
const rows: Row[] = [
  ['toggle', 'a a a', 'True False True'],
  ['toggles', 'a b c', 'a a,b a,b,c'],
  ['toggles', 'a b a', 'a a,b b'],
  ['accordion', 'a b c', 'a a,b a,b,c'],
  ['collapsible', 'a a a', 'True False True'],
  ['tabs', 'b a', 'b a'],
  ['checkbox', 'a a a', 'True False True'],
  ['switch', 'a a a', 'True False True'],
  ['boxes', 'a b c', 'a a,b a,b,c'],
  ['radios', 'b a', 'b a'],
  ['menu', 'a b a', 'a a,b b'],
  ['select', 'a b c', 'a a,b a,b,c'],
  ['combobox', 'a b c', 'a a,b a,b,c'],
];

const popups = ['menu', 'select', 'combobox'];

async function press(page: Page, id: string): Promise<void> {
  // Where the control is: a click of Playwright's would wait until it stands still.
  const box = (await page.getByTestId(id).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function run(page: Page, mode: RenderMode, [part, presses, asked]: Row, delay: number): Promise<void> {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.goto(`/${mode}/held-presses?part=${part}&busy=true`);
  const fixture = page.locator('[data-fixture="held-presses"][data-interactive="true"]');
  await expect(fixture).toBeAttached();
  // The person finds the page loaded, and an open list at rest.
  await page.waitForTimeout(700);
  if (popups.includes(part)) {
    await press(page, 'trigger');
    await expect(page.getByTestId('c')).toBeVisible();
    await page.waitForTimeout(500);
  }
  if (circuit !== null) {
    circuit.oneWayMs = delay;
    await page.waitForTimeout(4 * delay);
  }

  for (const id of presses.split(' ')) {
    await press(page, id);
    await page.waitForTimeout(40);
  }

  await expect.poll(() => recorded(fixture, 'data-asked')).toEqual(asked.split(' '));
  await expect(fixture).toHaveAttribute('data-held', asked.split(' ').at(-1)!);
}

for (const row of rows) {
  const [part, presses, asked] = row;
  // rc.2 took the wish of these two from what the input shows, so they pass there.
  const tag = part === 'checkbox' || part === 'switch' ? '@coverage' : '@coverage-wasm';
  test(`port: ${part}: ${presses} on a page that renders all the time asks for ${asked}`, { tag }, async ({ page, mode }) => {
    await run(page, mode, row, 200);
  });
}

// A press or a key right behind an Enter that chooses in a Combobox waits on Server until C# has answered, and is then made again (ADR 04 Amendments
// 2026-12-29, "a held press the person takes back" and "a held key released behind its run").
for (const [pace, delay] of [[15, 100], [40, 150]] as const) {
  const speed = `${pace} ms a key, ${delay} ms each way`;

  test(`port: a press behind a choice that the person takes back by sliding off a button does not press it: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/combobox-root-b?items=Bern|Oslo|Lima&form=true&behind=true`);
    const fixture = page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]');
    await expect(fixture).toBeAttached();
    await page.waitForTimeout(300);
    const box = (await page.getByTestId('empty').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.getByTestId('input').focus();
    if (circuit !== null) {
      circuit.oneWayMs = delay;
    }
    for (const key of ['l', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(pace);
    }

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 200, { steps: 3 });
    await page.mouse.up();

    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press']);
    await page.waitForTimeout(6 * delay);
    expect(await recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press']);
    // The button works still, and empties the value.
    await page.mouse.click(x, y);
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press', 'null:empty']);
  });

  // C# answers all of it within two seconds, so the longer one is let go once it has run.
  for (const held of pace === 15 ? [0, 2500] : [2500]) {
    test(`port: a click and a Space on a Checkbox behind a choice toggle it twice, the Space held for ${held} ms: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      // Tall enough for all of it: typing scrolls nothing away.
      await page.setViewportSize({ width: 1280, height: 3000 });
      await gotoAccessibility(page, mode, 'accessibility-fields');
      const region = page.getByRole('combobox', { name: 'Region' });
      await page.waitForTimeout(300);
      const terms = page.getByRole('checkbox').first();
      await terms.evaluate((box) => {
        const states: (string | null)[] = [];
        (window as unknown as { states: (string | null)[] }).states = states;
        // Each change, by the state before it: two can come in one task.
        new MutationObserver((records) => states.push(...records.map(({ oldValue }) => oldValue))).observe(box, { attributeFilter: ['aria-checked'], attributeOldValue: true });
      });
      const states = (): Promise<string[]> => page.evaluate(() => (window as unknown as { states: string[] }).states);
      const box = (await terms.boundingBox())!;
      await region.focus();
      if (circuit !== null) {
        circuit.oneWayMs = delay;
      }
      for (const key of ['e', 'ArrowDown', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(pace);
      }

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(pace);
      await page.keyboard.down('Space');
      await page.waitForTimeout(held);
      await page.keyboard.up('Space');

      await expect.poll(states).toEqual(['false', 'true']);
      await page.waitForTimeout(6 * delay);
      expect(await states()).toEqual(['false', 'true']);
      await expect(terms).toHaveAttribute('aria-checked', 'false');
    });
  }
}
