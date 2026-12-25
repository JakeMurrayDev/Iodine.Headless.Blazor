import type { Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';

// A form submitted right behind what changes a field's value, on the page the comparison with WebAssembly uses (ADR 04 Amendments
// 2026-12-24). In Base UI the value has changed by then. On Server C# changes it a round trip later, so the form sent the value from
// before the press, and the application heard of the submission first.

/** The page, the control that has the focus first, the keys and presses (`@<test id>`), what the form sends and what C# has heard by then. */
type Row = [query: Record<string, string>, focus: string, steps: string, sent: string, heard: string];
const rows: Row[] = [
  [{ case: 'number' }, 'input', '@increment @submit', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment Enter', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment @increment Enter', 'amount=7', '7'],
  [{ case: 'number' }, 'input', '@decrement @submit', 'amount=4', '4'],
  [{ case: 'number' }, 'input', '7 @increment Enter', 'amount=58', '58'],
  [{ case: 'number', max: '6' }, 'input', '@increment Enter', 'amount=6', '6'],
];

/** What the form sent, as the browser would send it: behind the library's own listeners. */
async function watchSubmits(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const sent: string[] = [];
    (window as unknown as { sent: string[] }).sent = sent;
    window.addEventListener('submit', (event) => {
      sent.push([...new FormData(event.target as HTMLFormElement).entries()].map(([name, value]) => `${name}=${String(value)}`).join('&'));
    });
  });
  return () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
}

/** Presses the controls a row names, and checks what the form sends and what C# hears. */
async function run(page: Page, mode: RenderMode, [query, focus, steps, sent, heard]: Row, pace: number, delay: number): Promise<void> {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.goto(`/${mode}/form-comparison?${new URLSearchParams(query)}`);
  const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]');
  await expect(fixture).toBeAttached();
  // The controls' handles attach right behind the page's own; the person finds the page loaded.
  await page.waitForTimeout(300);
  if (circuit !== null) {
    circuit.oneWayMs = delay;
  }
  const submits = await watchSubmits(page);
  await page.getByTestId(focus).focus();
  for (const step of steps.split(' ')) {
    if (step.startsWith('@')) {
      // Where the control is, whatever covers it: a click of Playwright's would wait for the popup to go.
      const box = (await page.getByTestId(step.slice(1)).boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await page.keyboard.press(step);
    }
    // The person's time, not the page's.
    await page.waitForTimeout(pace);
  }

  await expect.poll(submits).toEqual([sent]);
  await expect.poll(() => recorded(fixture, 'data-saved')).toEqual([heard]);
  // Nothing more comes of it.
  await page.waitForTimeout(3 * delay);
  expect([await submits(), await recorded(fixture, 'data-saved')]).toEqual([[sent], [heard]]);
}

/** A row's page, as the titles name it. */
const partOf = (query: Record<string, string>) => Object.entries(query).map(([name, value]) => (name === 'case' ? value : `${name}=${value}`)).join(' ');

for (const row of rows) {
  const [query, , steps, sent] = row;
  for (const [pace, delay] of [[30, 50], [75, 100], [220, 100]] as const) {
    test(`port: ${partOf(query)}: ${steps}: the form sends "${sent}": ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await run(page, mode, row, pace, delay);
    });
  }
}
