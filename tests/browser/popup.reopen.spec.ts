import type { Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { expect, test } from './helpers/test';

// The owner's list of 2026-12-24, 1 e (ADR 04 Amendments 2026-12-24, "a close asked for counts as closed for the trigger"). In Base UI a popup is
// closed from the event that closes it, so a press on its trigger opens it again. On Server that press came while the close was on its
// way, read the popup as open and closed it once more. The steps are keys, and presses as `@<test id>`.

interface Ending {
  /** Whether the popup is open. */
  open: boolean;
  /** What was run or chosen. */
  ran?: string;
}

const REOPENED: [string, Record<string, string>, string, Ending][] = [
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger', { open: true }],
  ['Popover', { case: 'popover' }, '@trigger Escape @trigger', { open: true }],
  ['Popover', { case: 'popover' }, '@trigger Escape @trigger @trigger', { open: false }],
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger Escape', { open: false }],
  ['Popover', { case: 'popover' }, 'Enter Escape @trigger @plain', { open: false }],
  ['Dialog', { case: 'dialog' }, 'Enter Escape @trigger', { open: true }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger', { open: true }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'New' }],
  ['Menu', { case: 'menu' }, 'Enter Escape @trigger Escape ArrowDown Enter', { open: false, ran: 'New' }],
  ['Select', { case: 'select' }, 'Enter Escape @trigger Escape', { open: false }],
  ['Select with Bern selected', { case: 'select', value: 'Bern' }, 'Enter Escape @trigger ArrowDown Enter', { open: false, ran: 'Oslo:item-press' }],
];

async function endOf(page: Page): Promise<Ending> {
  const fixture = page.locator('[data-fixture="form-comparison"]');
  const ran = (await fixture.getAttribute('data-clicks')) || (await fixture.getAttribute('data-value-changes'));
  return { open: (await page.getByTestId('trigger').getAttribute('aria-expanded')) === 'true', ...(ran && { ran }) };
}

for (const [name, query, steps, ending] of REOPENED) {
  for (const [pace, delay] of [[30, 50], [30, 100], [60, 100], [75, 50], [110, 100], [150, 100]] as const) {
    test(`port: ${name}: ${steps}: ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      await page.goto(`/${mode}/form-comparison?${new URLSearchParams(query)}`);
      await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]')).toBeAttached();
      // The trigger's handles attach right behind the page's own; the person finds the page loaded.
      await page.waitForTimeout(300);
      if (circuit !== null) {
        circuit.oneWayMs = delay;
      }
      const trigger = page.getByTestId('trigger');
      await trigger.focus();
      for (const step of steps.split(' ')) {
        if (step.startsWith('@')) {
          const box = (await page.getByTestId(step.slice(1)).boundingBox())!;
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else {
          await page.keyboard.press(step);
        }
        // The person's time, not the page's.
        await page.waitForTimeout(pace);
      }
      await expect.poll(() => endOf(page)).toEqual(ending);
      // Nothing more comes of the steps.
      await page.waitForTimeout(1_500);
      expect(await endOf(page)).toEqual(ending);
    });
  }
}
