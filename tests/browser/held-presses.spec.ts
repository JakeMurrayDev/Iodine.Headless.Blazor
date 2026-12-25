import type { Page } from '@playwright/test';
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
