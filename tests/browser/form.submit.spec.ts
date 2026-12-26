import type { Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';

// A form submitted right behind what changes a field's value, on the page the comparison with WebAssembly uses (ADR 04 Amendments
// 2026-12-24). In Base UI the value has changed by then. On Server C# changes it a round trip later, so the form sent the value from
// before the press, and the application heard of the submission first.

/** The page, the control that has the focus first, the keys and presses (`@<test id>`; `~` for a pause), what the form sends, what C# has heard by then, the speeds (step/one way) at which rc.2 has it right too, and the row's own speeds, where rc.2's result varies at the common ones. */
type Row = [query: Record<string, string>, focus: string, steps: string, sent: string, heard: string, rc2?: string[], speeds?: string[]];
const rows: Row[] = [
  [{ case: 'number' }, 'input', '@increment @submit', 'amount=6', '6', ['30/50', '75/100', '300/100']],
  [{ case: 'number' }, 'input', '@increment Enter', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment @increment Enter', 'amount=7', '7'],
  [{ case: 'number' }, 'input', '@decrement @submit', 'amount=4', '4', ['30/50', '75/100', '300/100']],
  [{ case: 'number' }, 'input', '7 @increment Enter', 'amount=58', '58', ['30/50', '75/100', '150/100'], ['30/50', '75/100', '150/100']],
  [{ case: 'number', max: '6' }, 'input', '@increment Enter', 'amount=6', '6'],
];

// The page holds the value, and its own button `set` gives it another one: the edits before it are older (ADR 04 Amendments 2026-12-25). Each field
// is changed more often than Blazor renders ahead of the page.
const own: Row[] = [
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp '.repeat(12) + '@set ~ @submit', 'amount=40', '17'],
  [{ case: 'input', own: 'true' }, 'note', 'End ' + 'b '.repeat(24) + '@set ~ @submit', 'note=set', 'a' + 'b'.repeat(24)],
];

// What comes behind a submission goes with the next one (ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits").
const behind: Row[] = [
  [{ case: 'number' }, 'input', 'ArrowUp Enter ArrowUp', 'amount=6', '6'],
  [{ case: 'number' }, 'input', 'End 7 Enter 8', 'amount=57', '57'],
  [{ case: 'number' }, 'input', 'End 7 @submit @increment', 'amount=57', '57'],
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp '.repeat(12) + 'Enter @set', 'amount=17', '17'],
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp Enter @set', 'amount=6', '6', ['30/50', '75/100', '60/150']],
  [{ case: 'input', own: 'true' }, 'note', 'End b Enter @set', 'note=ab', 'ab', ['30/50', '75/100', '60/150']],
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
    if (step === '~') {
      // The person has seen what the page shows.
      await page.waitForTimeout(1_000);
    } else if (step.startsWith('@')) {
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

/** Declares a row's titles, one per speed, the row's own or else the given ones: the milliseconds a step and each way. */
function define(row: Row, speeds: number[][]): void {
  const [query, , steps, sent, , rc2 = [], own] = row;
  for (const [pace, delay] of (own?.map((speed) => speed.split('/').map(Number)) ?? speeds) as [number, number][]) {
    test(`port: ${partOf(query)}: ${steps}: the form sends "${sent}": ${pace} ms a step, ${delay} ms each way`, { tag: rc2.includes(`${pace}/${delay}`) ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
      await run(page, mode, row, pace, delay);
    });
  }
}

for (const row of rows) {
  define(row, [[30, 50], [75, 100], [300, 100]]);
}

for (const row of own) {
  define(row, [[15, 50], [15, 150], [30, 100]]);
}

for (const row of behind) {
  define(row, [[30, 50], [75, 100], [60, 150]]);
}
