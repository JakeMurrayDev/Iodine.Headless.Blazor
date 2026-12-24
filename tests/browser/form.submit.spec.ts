import type { Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test } from './helpers/test';

// A form submitted right behind what changes a field's value, on the page the comparison with WebAssembly uses (ADR 04 Amendments
// 2026-12-24). In Base UI the value has changed by then. On Server C# changes it a round trip later, so the form sent the value from
// before the press, and the application heard of the submission first. `combobox.submit.spec.ts` has the rows of a Combobox.

/** The page, the control that has the focus first, the keys and presses (`@<test id>`; `=<text>` for an item, once it shows), what the form sends and what C# has heard by then. */
const rows: [Record<string, string>, string, string, string, string][] = [
  [{ case: 'number' }, 'input', '@increment @submit', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment Enter', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment @increment Enter', 'amount=7', '7'],
  [{ case: 'number' }, 'input', '@decrement @submit', 'amount=4', '4'],
  [{ case: 'number' }, 'input', '7 @increment Enter', 'amount=58', '58'],
  [{ case: 'number', max: '6' }, 'input', '@increment Enter', 'amount=6', '6'],
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter @submit', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter Tab Tab Enter', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', 'ArrowDown l i Enter @submit', 'city=Lima', 'Lima'],
  [{ case: 'select' }, 'trigger', '@trigger ArrowDown Enter @submit', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', '@trigger =Oslo @submit', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', 'o @submit', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', 'l Enter ArrowDown Enter @submit', 'city=Lisbon', 'Lisbon'],
  [{ case: 'select' }, 'trigger', 'l @trigger Enter Tab Tab Enter', 'city=Lima', 'Lima'],
  [{ case: 'select', value: 'Bern' }, 'trigger', 'ArrowDown ArrowDown Enter @submit', 'city=Oslo', 'Oslo'],
  [{ case: 'select', value: 'Bern' }, 'trigger', 'o Tab Tab Enter', 'city=Oslo', 'Oslo'],
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter l @submit', 'city=Lima', 'Lima'],
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter @submit', 'city=Lima', 'Lima'],
  [{ case: 'select', multiple: 'true' }, 'trigger', 'ArrowDown ArrowDown Enter Escape @submit', 'city=Oslo', 'Oslo'],
  // A refused change (`cancel`) and one that is not applied (`keep`), the value of an unchecked box (`off`), and a group's parent box.
  [{ case: 'boxes' }, 'other', '@checkbox @submit', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes' }, 'other', '@all @submit', 'size=small&lima=Lima&oslo=Oslo', 'Lima,Oslo'],
  [{ case: 'boxes' }, 'other', '@lima @all @submit', 'size=small&lima=Lima&oslo=Oslo', 'Lima,Oslo'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@checkbox @checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@switch @submit', 'size=small', 'mail=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@large @submit', 'size=small', 'large'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@all @submit', 'size=small', 'Lima,Oslo'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@switch @submit', 'size=small', 'mail=True'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@large @submit', 'size=small', 'large'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@lima @submit', 'size=small', 'Lima'],
  [{ case: 'boxes', off: 'true' }, 'other', '@checkbox @submit', 'agree=on&mail=no&size=small', 'agree=True'],
  [{ case: 'boxes', off: 'true' }, 'other', '@switch @submit', 'agree=no&mail=on&size=small', 'mail=True'],
  // The slider shows the new value at once, a refused one until C# has answered.
  [{ case: 'slider' }, 'other', '@track @submit', 'volume=5', '5'],
  [{ case: 'slider' }, 'other', '@track ArrowRight Enter', 'volume=6', '6'],
  [{ case: 'slider', cancel: 'true' }, 'other', '@track @submit', 'volume=2', '5'],
  [{ case: 'slider', cancel: 'true' }, 'other', '@track Enter', 'volume=2', '5'],
  [{ case: 'slider', keep: 'true' }, 'other', '@track @submit', 'volume=2', '5'],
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

for (const [query, focus, steps, sent, heard] of rows) {
  // WebAssembly's own first list takes about 100 ms to come, as in `popup.reopen.spec.ts`.
  for (const [pace, delay] of query.case === 'select' ? ([[110, 50], [110, 100], [220, 100]] as const) : ([[30, 50], [75, 100], [220, 100]] as const)) {
    const part = Object.entries(query).map(([name, value]) => (name === 'case' ? value : `${name}=${value}`)).join(' ');
    test(`port: ${part}: ${steps}: the form sends "${sent}": ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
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
        if (step.startsWith('=')) {
          await page.getByRole('option', { name: step.slice(1), exact: true }).click();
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
    });
  }
}
