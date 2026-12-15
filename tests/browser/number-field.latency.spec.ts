import type { Locator } from '@playwright/test';
import { test, expect, delayCircuit, stallModule, type Page, type RenderMode } from './helpers';

// NumberField under a slow circuit (the release-readiness work of 2026-12-16, scenario findings 5, 7 and 8; NUM-KEY-01,
// NUM-EVT-15): what a person types while C# still answers the step before it, or before the module attached, ends where the
// same keys end on WebAssembly. The keys follow an ordinary typist's pace, and nothing between them waits for C#, the module
// or a round trip. One expectation covers both modes and every delay: the text, the app's value and the events.

/** The pause after each key or press. */
const PACE = 120;

/** The circuit's delay each way; WebAssembly has no circuit and runs the first only. */
const DELAYS = [0, 100, 300];

interface Parts {
  fixture: Locator;
  input: Locator;
}

/** A key's name, `=` and the text to type, or a gesture. */
type Act = string | ((page: Page, parts: Parts) => Promise<void>);

/** Opens the fixture over the delayed circuit and waits only until a person can see the field. */
async function open(page: Page, mode: RenderMode, delay: number, query = ''): Promise<Parts> {
  test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');
  if (delay > 0) {
    await delayCircuit(page, delay);
  }
  await page.goto(`/${mode}/number-field-latency${query}`, { waitUntil: 'commit' });
  const fixture = page.locator('[data-fixture="number-field-latency"][data-interactive="true"]');
  const input = fixture.getByTestId('input');
  await input.waitFor();
  return { fixture, input };
}

async function act(page: Page, parts: Parts, acts: readonly Act[]): Promise<void> {
  for (const step of acts) {
    if (typeof step === 'string' && step.startsWith('=')) {
      await page.keyboard.type(step.slice(1), { delay: PACE });
      continue;
    }
    if (typeof step !== 'string') {
      await step(page, parts);
    } else {
      await page.keyboard.press(step);
    }
    await page.waitForTimeout(PACE);
  }
}

/** Checks the field and the app once every answer arrived, and again after a further round trip: nothing late undoes them. */
async function expectOutcome(page: Page, { fixture, input }: Parts, delay: number, expected: Record<string, string>): Promise<void> {
  const state = async () => {
    const all: Record<string, string | null> = {
      text: await input.inputValue(),
      value: await fixture.getAttribute('data-value'),
      changes: await fixture.getAttribute('data-changes'),
      commits: await fixture.getAttribute('data-commits'),
    };
    return Object.fromEntries(Object.keys(expected).map((name) => [name, all[name]]));
  };
  await expect.poll(state).toEqual(expected);
  await page.waitForTimeout(200 + 4 * delay);
  expect(await state()).toEqual(expected);
}

const increment: Act = async (page, { fixture }) => {
  const box = (await fixture.getByTestId('increment').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
};

const wheelUp: Act = async (page, { input }) => {
  const box = (await input.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -10);
};

// Two steps of two pixels. The exact movement needs dispatched moves, as number-field.scrub.spec.ts explains; a press without
// a pointer type takes no pointer lock.
const scrub: Act = async (_page, { fixture }) => {
  await fixture.getByTestId('scrub-area').evaluate((element) => {
    const box = element.getBoundingClientRect();
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: box.left + 10, clientY: box.top + 10 }));
    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, movementX: 2 }));
    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, movementX: 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
};

interface Sequence {
  name: string;
  query?: string;
  acts: Act[];
  text: string;
  value: string;
  changes: string;
  commits: string;
  /** Whether the sequence guards what already held before the fix. */
  held?: boolean;
}

const sequences: Sequence[] = [
  { name: 'a digit after ArrowUp', acts: ['ArrowUp', '=3'], text: '63', value: '63', changes: '6/keyboard 63/input-change', commits: '6/keyboard' },
  { name: 'steps and digits in turn, then Tab', acts: ['ArrowUp', '=3', 'ArrowUp', '=2', 'Tab'], text: '642', value: '642', changes: '6/keyboard 63/input-change 64/keyboard 642/input-change', commits: '6/keyboard 64/keyboard 642/input-blur' },
  { name: 'a digit after six ArrowUps', acts: [...Array<string>(6).fill('ArrowUp'), '=3'], text: '113', value: '113', changes: '6/keyboard 7/keyboard 8/keyboard 9/keyboard 10/keyboard 11/keyboard 113/input-change', commits: '6/keyboard 7/keyboard 8/keyboard 9/keyboard 10/keyboard 11/keyboard' },
  { name: 'a digit after ArrowUp and ArrowLeft', query: '?value=15', acts: ['ArrowUp', 'ArrowLeft', '=3'], text: '136', value: '136', changes: '16/keyboard 136/input-change', commits: '16/keyboard' },
  { name: 'a digit after ArrowUp on the selected text', acts: ['ControlOrMeta+a', 'ArrowUp', '=3'], text: '63', value: '63', changes: '6/keyboard 63/input-change', commits: '6/keyboard' },
  { name: 'two digits after two presses of Increment', acts: [increment, increment, '=34'], text: '734', value: '734', changes: '6/increment-press 7/increment-press 73/input-change 734/input-change', commits: '6/increment-press 7/increment-press' },
  { name: 'a digit after a turn of the wheel', acts: [wheelUp, '=3'], text: '63', value: '63', changes: '6/wheel 63/input-change', commits: '6/wheel' },
  { name: 'a digit after a scrub', acts: [scrub, '=3'], text: '93', value: '93', changes: '7/scrub 9/scrub 93/input-change', commits: '9/scrub' },
  { name: 'a digit after a step to the maximum', query: '?value=9&max=10', acts: ['ArrowUp', 'ArrowUp', '=5'], text: '105', value: '10', changes: '10/keyboard 10/input-change', commits: '10/keyboard' },
  { name: 'a digit after a step in a German field', query: '?value=1234.5&culture=de-DE', acts: ['ArrowUp', '=2'], text: '1.235,52', value: '1235.52', changes: '1235.5/keyboard 1235.52/input-change', commits: '1235.5/keyboard' },
  { name: 'a digit after a step to a decimal', query: '?value=1&step=0.5', acts: ['ArrowUp', '=2'], text: '1.52', value: '1.52', changes: '1.5/keyboard 1.52/input-change', commits: '1.5/keyboard' },
  { name: 'a digit after a step in a field that owns its value', query: '?mode=own', acts: ['ArrowUp', '=3'], text: '63', value: '63', changes: '6/keyboard 63/input-change', commits: '6/keyboard' },
  { name: 'a digit after a step, over what the app allows, then Tab', query: '?mode=cap', acts: ['ArrowUp', '=3', 'Tab'], text: '50', value: '50', changes: '6/keyboard 63/input-change 63/input-blur', commits: '6/keyboard 63/input-blur' },
  { name: 'Backspace and a digit after ArrowUp', acts: ['ArrowUp', 'Backspace', '=4'], text: '4', value: '4', changes: '6/keyboard null/input-clear 4/input-change', commits: '6/keyboard', held: true },
  { name: 'a digit over the text selected after ArrowUp', acts: ['ArrowUp', 'ControlOrMeta+a', '=8'], text: '8', value: '8', changes: '6/keyboard 8/input-change', commits: '6/keyboard', held: true },
  { name: 'a digit in the middle after a step at the maximum', query: '?value=15&max=15', acts: ['ArrowLeft', 'ArrowUp', '=3'], text: '135', value: '15', changes: '15/input-change', commits: '', held: true },
  { name: 'a step the app refuses, then a digit and Tab', query: '?mode=refuse', acts: ['ArrowUp', '=3', 'Tab'], text: '5', value: '5', changes: '6/keyboard 53/input-change 53/input-blur', commits: '6/keyboard 53/input-blur', held: true },
  { name: 'a step the app cancels, then a digit and Tab', query: '?mode=cancel', acts: ['ArrowUp', '=3', 'Tab'], text: '5', value: '5', changes: '6/keyboard 53/input-change 53/input-blur', commits: '', held: true },
  { name: 'a typed digit taken back with undo', acts: ['=2', 'ControlOrMeta+z'], text: '5', value: '5', changes: '52/input-change 5/input-change', commits: '', held: true },
];

for (const delay of DELAYS) {
  for (const { name, query, acts, held, ...expected } of sequences) {
    test(`port: ${name}, ${delay} ms each way`, { tag: delay === 0 || held ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const parts = await open(page, mode, delay, query);
      // The module listens: these titles are about what follows an answered attach.
      await expect(parts.fixture).toHaveAttribute('data-attached', 'true');
      await parts.input.focus();
      await page.keyboard.press('End');
      await page.waitForTimeout(PACE);

      await act(page, parts, acts);

      await expectOutcome(page, parts, delay, expected);
    });
  }

  // Scenario finding 5: the page shows the field before its module attached, and the module gives the text back to C#. The
  // module's file arrives once the first digit is typed, as on a slow connection; the other keys fall before, inside and
  // after its attach. How many edits the digits make depends on that, so the changes are not compared.
  for (const { name, query, acts, ...expected } of [
    { name: 'text typed at once', query: '', acts: ['=7'], text: '577', value: '577', commits: '' },
    { name: 'text typed at once, then Tab', query: '', acts: ['=7', 'Tab'], text: '577', value: '577', commits: '577/input-blur' },
    { name: 'text typed at once with a letter in it', query: '', acts: ['=x7'], text: '577', value: '577', commits: '' },
    { name: 'text typed at once that the app refuses, then Tab', query: '?mode=refuse', acts: ['=7', 'Tab'], text: '5', value: '5', commits: '577/input-blur' },
  ]) {
    test(`port: ${name}, ${delay} ms each way`, async ({ page, mode }) => {
      const module = await stallModule(page, 'number-field');
      const parts = await open(page, mode, delay, query);
      await parts.input.click();

      await act(page, parts, ['End', '=7']);
      await module.release();
      await act(page, parts, acts);

      await expectOutcome(page, parts, delay, expected);
    });
  }
}
