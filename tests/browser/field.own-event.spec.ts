import type { Locator } from '@playwright/test';
import { delayCircuit, expect, test, type CircuitDelay, type Page, type RenderMode } from './helpers';

// The application's own event behind quick edits (ADR 04 Amendments 2026-12-25): its button, an Enter it saves on, the focus that leaves the field.
// In Base UI every edit has been made by then. On Server an edit waits for the consumer's render while ten batches are unacknowledged, and
// Blazor's message of the event waits for nothing, so the button's value was replaced by the edits made before it.

/**
 * The time between the keys, and the circuit's delay each way. WebAssembly runs the first pair alone. Without a delay 15 ms a key is too near what
 * rc.2 can follow, and its result there varies.
 */
const SPEEDS = [[30, 0], [15, 50], [15, 150], [60, 150], [15, 300]] as const;

const times = (count: number, ...keys: string[]) => Array<string[]>(count).fill(keys).flat();
const digits = (text: string) => [...text];

async function open(page: Page, mode: RenderMode, path: string): Promise<{ fixture: Locator; circuit: CircuitDelay | null }> {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.goto(`/${mode}/${path}`);
  const fixture = page.locator('[data-fixture][data-interactive="true"][data-attached="true"]');
  await expect(fixture).toBeAttached();
  return { fixture, circuit };
}

async function press(page: Page, keys: readonly string[], pace: number): Promise<void> {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(pace);
  }
}

/** Presses the application's button as a person does, with the mouse or the keyboard. */
async function pressOwn(button: Locator, by: 'mouse' | 'keyboard'): Promise<void> {
  if (by === 'mouse') {
    await button.click();
  } else {
    await button.focus();
    await button.page().keyboard.press('Enter');
  }
}

/** Checks a state once every answer has come, and again after a further two round trips. */
async function expectLasting(page: Page, delay: number, state: () => Promise<unknown>, expected: unknown): Promise<void> {
  await expect.poll(state).toEqual(expected);
  await page.waitForTimeout(200 + 4 * delay);
  expect(await state()).toEqual(expected);
}

const numbers: [name: string, keys: string[]][] = [
  ['five steps', times(5, 'ArrowUp')],
  ['twelve steps', times(12, 'ArrowUp')],
  ['eight digits', digits('12345678')],
  ['steps and digits in turn', ['ArrowUp', '3', 'ArrowUp', '2', 'ArrowUp', '1']],
];
const codes: [name: string, keys: string[]][] = [
  ['a code', digits('123456')],
  ['a code corrected', [...digits('123456'), ...times(3, 'Backspace'), ...digits('987')]],
  ['a code corrected twice', [...digits('123456'), ...times(3, 'Backspace'), ...digits('987'), ...times(3, 'Backspace'), ...digits('654')]],
];

for (const [pace, delay] of SPEEDS) {
  const at = `${pace} ms a key, ${delay} ms each way`;
  const skipped = (mode: RenderMode) => test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');

  for (const by of ['mouse', 'keyboard'] as const) {
    for (const [name, keys] of numbers) {
      test(`port: a number field keeps what the application's button sets behind ${name}, by ${by}: ${at}`, { tag: '@coverage' }, async ({ page, mode }) => {
        skipped(mode);
        const { fixture, circuit } = await open(page, mode, 'number-field-latency');
        if (circuit) {
          circuit.oneWayMs = delay;
        }
        const input = fixture.getByTestId('input');
        await input.focus();
        await press(page, ['End', ...keys], pace);
        await pressOwn(fixture.getByTestId('set'), by);

        await expectLasting(page, delay, async () => [await input.inputValue(), await fixture.locator('input[type="number"]').inputValue(), await fixture.getAttribute('data-value')], ['40', '40', '40']);
      });
    }

    for (const [name, keys] of codes) {
      test(`port: a code field keeps what the application's button sets behind ${name}, by ${by}: ${at}`, { tag: '@coverage' }, async ({ page, mode }) => {
        skipped(mode);
        const { fixture, circuit } = await open(page, mode, 'otp-field-controlled?mode=mirror&apply=77');
        if (circuit) {
          circuit.oneWayMs = delay;
        }
        await fixture.getByTestId('slot-0').focus();
        await press(page, keys, pace);
        await pressOwn(fixture.getByTestId('apply'), by);

        await expectLasting(page, delay, () => fixture.locator('[data-testid^="slot-"]').evaluateAll((slots) => slots.map((slot) => (slot as HTMLInputElement).value || '_').join('')), '77____');
      });
    }
  }

  for (const [name, keys, saved] of [['eight digits', digits('12345678'), '512345678'], ['twelve steps', times(12, 'ArrowUp'), '17']] as const) {
    test(`port: an application that saves on Enter and as the focus leaves saves the number behind ${name}: ${at}`, { tag: name === 'eight digits' || delay === 0 ? ['@coverage'] : [] }, async ({ page, mode }) => {
      skipped(mode);
      const { fixture, circuit } = await open(page, mode, 'number-field-latency?saves=true');
      if (circuit) {
        circuit.oneWayMs = delay;
      }
      await fixture.getByTestId('input').focus();
      await press(page, ['End', ...keys, 'Enter', 'Tab'], pace);

      await expectLasting(page, delay, () => fixture.getAttribute('data-saved'), `${saved} ${saved}`);
    });
  }

  for (const [name, keys] of [['eight digits', digits('12345678')], ['twelve steps', times(12, 'ArrowUp')]] as const) {
    test(`port: a number field keeps what the application sets as the focus leaves behind ${name}: ${at}`, { tag: '@coverage' }, async ({ page, mode }) => {
      skipped(mode);
      const { fixture, circuit } = await open(page, mode, 'number-field-latency?leaves=true');
      if (circuit) {
        circuit.oneWayMs = delay;
      }
      const input = fixture.getByTestId('input');
      await input.focus();
      await press(page, ['End', ...keys, 'Tab'], pace);

      await expectLasting(page, delay, async () => [await input.inputValue(), await fixture.locator('input[type="number"]').inputValue(), await fixture.getAttribute('data-value')], ['40', '40', '40']);
    });
  }

  // A page that stores another value than it is asked for: with no event of its own behind them, each step starts from what it stored, and
  // waits a round trip for it. Twelve of them take five seconds at 300 ms each way.
  if (delay === 300) {
    continue;
  }
  test(`port: twelve steps in a field whose application stores at most 50 each start from the value it stored: ${at}`, { tag: delay === 0 ? ['@coverage'] : [] }, async ({ page, mode }) => {
    skipped(mode);
    const { fixture, circuit } = await open(page, mode, 'number-field-latency?value=47&mode=cap');
    if (circuit) {
      circuit.oneWayMs = delay;
    }
    const input = fixture.getByTestId('input');
    await input.focus();
    await press(page, times(12, 'ArrowUp'), pace);

    const changes = ['48', '49', '50', ...times(9, '51')].map((value) => `${value}/keyboard`).join(' ');
    await expectLasting(page, delay, async () => [await input.inputValue(), await fixture.getAttribute('data-value'), await fixture.getAttribute('data-changes')], ['50', '50', changes]);
  });
}
