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

async function act(page: Page, parts: Parts, acts: readonly Act[], pace = PACE): Promise<void> {
  for (const step of acts) {
    if (typeof step === 'string' && step.startsWith('=')) {
      await page.keyboard.type(step.slice(1), { delay: pace });
      continue;
    }
    if (typeof step !== 'string') {
      await step(page, parts);
    } else {
      await page.keyboard.press(step);
    }
    await page.waitForTimeout(pace);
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
      read: await fixture.getAttribute('data-read'),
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

const paste = (text: string): Act => async (_page, { input }) => {
  await input.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, text);
};

/** The app's own button, whose handler reads the value. */
const read: Act = async (_page, { fixture }) => {
  await fixture.getByTestId('read').evaluate((button) => (button as HTMLElement).click());
};

const wait: Act = async (page) => {
  await page.waitForTimeout(3000);
};

interface Sequence {
  name: string;
  query?: string;
  acts: Act[];
  text: string;
  value: string;
  changes: string;
  commits: string;
  /** The value the app's own button found. */
  read?: string;
  /** The longest delay at which the sequence held before the fix, 0 when absent: up to it the title guards, beyond it proves. */
  heldTo?: number;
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
  { name: 'a decimal separator after a step to a whole number, then Tab', query: '?value=2.5&step=0.5', acts: ['ArrowUp', '=.25', 'Tab'], text: '3.25', value: '3.25', changes: '3/keyboard 3/input-change 3.2/input-change 3.25/input-change', commits: '3/keyboard 3.25/input-blur' },
  { name: 'a decimal separator after a press of Increment', query: '?value=2.5&step=0.5', acts: [increment, '=.25'], text: '3.25', value: '3.25', changes: '3/increment-press 3/input-change 3.2/input-change 3.25/input-change', commits: '3/increment-press' },
  { name: 'a decimal separator after a turn of the wheel in a German field', query: '?value=2.5&step=0.5&culture=de-DE', acts: [wheelUp, '=,25'], text: '3,25', value: '3.25', changes: '3/wheel 3/input-change 3.2/input-change 3.25/input-change', commits: '3/wheel' },
  { name: 'Backspace and a decimal after a step to a whole number', query: '?value=2.5&step=0.5', acts: ['ArrowUp', 'Backspace', '=1.5'], text: '1.5', value: '1.5', changes: '3/keyboard null/input-clear 1/input-change 1/input-change 1.5/input-change', commits: '3/keyboard' },
  { name: 'a second decimal separator after a step to a decimal', query: '?value=1&step=0.5', acts: ['ArrowUp', '=.2'], text: '1.52', value: '1.52', changes: '1.5/keyboard 1.52/input-change', commits: '1.5/keyboard' },
  { name: 'a second decimal separator after two presses of Increment', query: '?value=2.5&step=0.5', acts: [increment, increment, '=.2'], text: '3.52', value: '3.52', changes: '3/increment-press 3.5/increment-press 3.52/input-change', commits: '3/increment-press 3.5/increment-press', heldTo: 100 },
  { name: 'a minus sign at the start after a step to a positive number', query: '?value=-1&step=2', acts: ['ArrowUp', 'ArrowLeft', '=-'], text: '-1', value: '-1', changes: '1/keyboard -1/input-change', commits: '1/keyboard' },
  { name: 'the digit the field shows, typed over all of it after a press of Increment', acts: [increment, 'ControlOrMeta+a', '=5'], text: '5', value: '5', changes: '6/increment-press 5/input-change', commits: '6/increment-press', heldTo: 300 },
  { name: 'a second decimal separator in a typed number', query: '?value=', acts: ['=1.2.5'], text: '1.25', value: '1.25', changes: '1/input-change 1/input-change 1.2/input-change 1.25/input-change', commits: '', heldTo: 300 },
  { name: 'a digit after a step in a field that owns its value', query: '?mode=own', acts: ['ArrowUp', '=3'], text: '63', value: '63', changes: '6/keyboard 63/input-change', commits: '6/keyboard' },
  { name: 'a digit after a step, over what the app allows, then Tab', query: '?mode=cap', acts: ['ArrowUp', '=3', 'Tab'], text: '50', value: '50', changes: '6/keyboard 63/input-change 63/input-blur', commits: '6/keyboard 63/input-blur' },
  { name: 'Backspace and a digit after ArrowUp', acts: ['ArrowUp', 'Backspace', '=4'], text: '4', value: '4', changes: '6/keyboard null/input-clear 4/input-change', commits: '6/keyboard', heldTo: 300 },
  { name: 'a digit over the text selected after ArrowUp', acts: ['ArrowUp', 'ControlOrMeta+a', '=8'], text: '8', value: '8', changes: '6/keyboard 8/input-change', commits: '6/keyboard', heldTo: 300 },
  { name: 'a digit in the middle after a step at the maximum', query: '?value=15&max=15', acts: ['ArrowLeft', 'ArrowUp', '=3'], text: '135', value: '15', changes: '15/input-change', commits: '', heldTo: 300 },
  { name: 'a step the app refuses, then a digit and Tab', query: '?mode=refuse', acts: ['ArrowUp', '=3', 'Tab'], text: '5', value: '5', changes: '6/keyboard 53/input-change 53/input-blur', commits: '6/keyboard 53/input-blur', heldTo: 300 },
  { name: 'a step the app cancels, then a digit and Tab', query: '?mode=cancel', acts: ['ArrowUp', '=3', 'Tab'], text: '53', value: '5', changes: '6/keyboard 53/input-change 53/input-blur', commits: '', heldTo: -1 },
  { name: 'a typed digit taken back with undo', acts: ['=2', 'ControlOrMeta+z'], text: '5', value: '5', changes: '52/input-change 5/input-change', commits: '', heldTo: 300 },
];

// The review of 2026-12-16 of the first fix: what a key does while a step or a paste is unanswered is judged and done in the
// text that answer brings. WebAssembly at a slow pace is the reference; the last two are acts C# has to see in order.
const reviewed: Sequence[] = [
  { name: 'a price: 19.5, ArrowUp, .99', query: '?value=19.5&step=0.5', acts: ['ArrowUp', '=.99'], text: '20.99', value: '20.99', changes: '20/keyboard 20/input-change 20.9/input-change 20.99/input-change', commits: '20/keyboard' },
  { name: 'a price and Tab: 19.5, ArrowUp, .99, Tab', query: '?value=19.5&step=0.5', acts: ['ArrowUp', '=.99', 'Tab'], text: '20.99', value: '20.99', changes: '20/keyboard 20/input-change 20.9/input-change 20.99/input-change', commits: '20/keyboard 20.99/input-blur' },
  { name: '2.5, ArrowUp, .25', query: '?value=2.5&step=0.5', acts: ['ArrowUp', '=.25'], text: '3.25', value: '3.25', changes: '3/keyboard 3/input-change 3.2/input-change 3.25/input-change', commits: '3/keyboard' },
  { name: '2.5, ArrowUp, .25, Tab', query: '?value=2.5&step=0.5', acts: ['ArrowUp', '=.25', 'Tab'], text: '3.25', value: '3.25', changes: '3/keyboard 3/input-change 3.2/input-change 3.25/input-change', commits: '3/keyboard 3.25/input-blur' },
  { name: '2.5, Increment, .25', query: '?value=2.5&step=0.5', acts: [increment, '=.25'], text: '3.25', value: '3.25', changes: '3/increment-press 3/input-change 3.2/input-change 3.25/input-change', commits: '3/increment-press' },
  { name: '2.5, the wheel, .25', query: '?value=2.5&step=0.5', acts: [wheelUp, '=.25'], text: '3.25', value: '3.25', changes: '3/wheel 3/input-change 3.2/input-change 3.25/input-change', commits: '3/wheel' },
  { name: '9.99, ArrowUp, .5', query: '?value=9.99&step=0.01', acts: ['ArrowUp', '=.5'], text: '10.5', value: '10.5', changes: '10/keyboard 10/input-change 10.5/input-change', commits: '10/keyboard' },
  { name: '2,5 in German, ArrowUp, ,25', query: '?value=2.5&step=0.5&culture=de-DE', acts: ['ArrowUp', '=,25'], text: '3,25', value: '3.25', changes: '3/keyboard 3/input-change 3.2/input-change 3.25/input-change', commits: '3/keyboard' },
  { name: '2.5, ArrowUp, Backspace, 1.5', query: '?value=2.5&step=0.5', acts: ['ArrowUp', 'Backspace', '=1.5'], text: '1.5', value: '1.5', changes: '3/keyboard null/input-clear 1/input-change 1/input-change 1.5/input-change', commits: '3/keyboard' },
  { name: '1, ArrowUp, .2', query: '?value=1&step=0.5', acts: ['ArrowUp', '=.2'], text: '1.52', value: '1.52', changes: '1.5/keyboard 1.52/input-change', commits: '1.5/keyboard' },
  { name: '0, ArrowDown, Home, -', query: '?value=0', acts: ['ArrowDown', 'Home', '=-'], text: '-1', value: '-1', changes: '-1/keyboard', commits: '-1/keyboard' },
  { name: '-1, ArrowUp twice, Home, -', query: '?value=-1', acts: ['ArrowUp', 'ArrowUp', 'Home', '=-'], text: '-1', value: '-1', changes: '0/keyboard 1/keyboard -1/input-change', commits: '0/keyboard 1/keyboard' },
  { name: '5, all selected, 5 pasted, 3', acts: ['ControlOrMeta+a', paste('5'), '=3'], text: '53', value: '53', changes: '5/input-paste 53/input-change', commits: '' },
  { name: '15 at the maximum, ArrowLeft, ArrowUp, 34', query: '?value=15&max=15', acts: ['ArrowLeft', 'ArrowUp', '=34'], text: '1345', value: '15', changes: '15/input-change 15/input-change', commits: '', heldTo: 400 },
  { name: '15, ArrowLeft, an ArrowUp the app refuses, 34', query: '?value=15&mode=refuse', acts: ['ArrowLeft', 'ArrowUp', '=34'], text: '1345', value: '15', changes: '16/keyboard 135/input-change 1345/input-change', commits: '16/keyboard', heldTo: 400 },
  { name: '15, ArrowLeft, an ArrowUp the app cancels, 34', query: '?value=15&mode=cancel', acts: ['ArrowLeft', 'ArrowUp', '=34'], text: '1345', value: '15', changes: '16/keyboard 135/input-change 1345/input-change', commits: '', heldTo: 400 },
  { name: '15 at the maximum, ArrowLeft, ArrowUp, Delete', query: '?value=15&max=15', acts: ['ArrowLeft', 'ArrowUp', 'Delete'], text: '1', value: '1', changes: '1/input-change', commits: '', heldTo: 400 },
  { name: '15 at the maximum, Home, ArrowUp, Backspace', query: '?value=15&max=15', acts: ['Home', 'ArrowUp', 'Backspace'], text: '15', value: '15', changes: '', commits: '', heldTo: 400 },
  { name: '9, ArrowUp, Backspace twice, 2', query: '?value=9', acts: ['ArrowUp', 'Backspace', 'Backspace', '=2'], text: '2', value: '2', changes: '10/keyboard 1/input-change null/input-clear 2/input-change', commits: '10/keyboard' },
  { name: '1, 8 pasted, Backspace twice', query: '?value=1', acts: [paste('8'), 'Backspace', 'Backspace'], text: '', value: 'null', changes: '18/input-paste 1/input-change null/input-clear', commits: '' },
  { name: 'an emptied field, ArrowUp, Backspace', acts: ['Backspace', 'ArrowUp', 'Backspace'], text: '', value: 'null', changes: 'null/input-clear 0/keyboard null/input-clear', commits: '0/keyboard' },
  { name: '5, all selected, ArrowUp, ArrowDown, 3', acts: ['ControlOrMeta+a', 'ArrowUp', 'ArrowDown', '=3'], text: '53', value: '53', changes: '6/keyboard 5/keyboard 53/input-change', commits: '6/keyboard 5/keyboard' },
  { name: '5, all selected, ArrowUp, ArrowDown, three seconds, 3', acts: ['ControlOrMeta+a', 'ArrowUp', 'ArrowDown', wait, '=3'], text: '53', value: '53', changes: '6/keyboard 5/keyboard 53/input-change', commits: '6/keyboard 5/keyboard' },
  { name: '15, ArrowLeft, ArrowUp, ArrowDown, 3', query: '?value=15', acts: ['ArrowLeft', 'ArrowUp', 'ArrowDown', '=3'], text: '153', value: '153', changes: '16/keyboard 15/keyboard 153/input-change', commits: '16/keyboard 15/keyboard' },
  { name: '2.5, Home, 8 pasted, 3', query: '?value=2.5&step=0.5', acts: ['Home', paste('8'), '=3'], text: '832.5', value: '832.5', changes: '82.5/input-paste 832.5/input-change', commits: '' },
  { name: '5, ArrowLeft, 8 pasted, 1', acts: ['ArrowLeft', paste('8'), '=1'], text: '815', value: '815', changes: '85/input-paste 815/input-change', commits: '' },
  { name: '9, ArrowUp, ArrowLeft, 3', query: '?value=9', acts: ['ArrowUp', 'ArrowLeft', '=3'], text: '130', value: '130', changes: '10/keyboard 130/input-change', commits: '10/keyboard' },
  { name: '99, ArrowUp, Home, ArrowRight, 3', query: '?value=99', acts: ['ArrowUp', 'Home', 'ArrowRight', '=3'], text: '1300', value: '1300', changes: '100/keyboard 1300/input-change', commits: '100/keyboard' },
  { name: '5, ArrowUp, 3, Increment', acts: ['ArrowUp', '=3', increment], text: '64', value: '64', changes: '6/keyboard 63/input-change 64/increment-press', commits: '6/keyboard 64/increment-press' },
  { name: '5, ArrowUp, 3, the app\'s own button', acts: ['ArrowUp', '=3', read], text: '63', value: '63', changes: '6/keyboard 63/input-change', commits: '6/keyboard', read: '63' },
];

/** The circuit's delay each way and the pause after each key, in ms. */
const TIMINGS = [[0, 250], [100, 15], [100, 120], [400, 15], [400, 120]] as const;

for (const [delay, pace] of TIMINGS) {
  for (const { name, query, acts, heldTo = 0, ...expected } of reviewed) {
    test(`port: ${name}: ${delay} ms each way, ${pace} ms a key`, { tag: delay <= heldTo ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const parts = await open(page, mode, delay, query);
      await expect(parts.fixture).toHaveAttribute('data-attached', 'true');
      await parts.input.focus();
      await page.keyboard.press('End');
      await page.waitForTimeout(200 + 4 * delay);

      await act(page, parts, acts, pace);

      await expectOutcome(page, parts, delay, expected);
    });
  }
}

for (const delay of DELAYS) {
  for (const { name, query, acts, heldTo = 0, ...expected } of sequences) {
    test(`port: ${name}, ${delay} ms each way`, { tag: delay <= heldTo ? ['@coverage'] : [] }, async ({ page, mode }) => {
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

// The second round of the typing review (2026-12-16, R2-1; NUM-FRM-01, OTP-FRM-01): the hidden inputs of a form's fields take
// their values with C#'s answers, so a submit right behind the last key waits for all of them. Each field held submits for
// itself alone: the first one's answer sent the form without the second one's value, or into the browser's check of it.
interface Submits {
  fixture: Locator;
  /** Checks what the browser posted, once every answer arrived and again a little later, and what a Form's OnSubmit got. */
  expectPosts(posts: string[], submits?: string): Promise<void>;
}

async function openForm(page: Page, mode: RenderMode, delay: number, query: string): Promise<Submits> {
  test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');
  if (delay > 0) {
    await delayCircuit(page, delay);
  }
  // The last listener of the page: what nobody prevented is posted.
  await page.addInitScript(() => {
    const posts: string[] = [];
    (window as unknown as { posts: string[] }).posts = posts;
    window.addEventListener('submit', (event) => {
      if (!event.defaultPrevented) {
        event.preventDefault();
        const data = [...new FormData(event.target as HTMLFormElement, event.submitter)];
        posts.push(data.map(([name, value]) => `${name}=${String(value)}`).join('&'));
      }
    });
  });
  await page.goto(`/${mode}/number-field-submit${query}`, { waitUntil: 'commit' });
  const fixture = page.locator('[data-fixture="number-field-submit"][data-interactive="true"]');
  await fixture.waitFor();
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  return {
    fixture,
    async expectPosts(posts, submits) {
      const state = async () => ({
        posts: await page.evaluate(() => (window as unknown as { posts: string[] }).posts),
        submits: await fixture.getAttribute('data-submits'),
      });
      const expected = { posts, submits: submits ?? '' };
      await expect.poll(state).toEqual(expected);
      await page.waitForTimeout(200 + 6 * delay);
      expect(await state()).toEqual(expected);
    },
  };
}

/** Types into the two fields of a form one after the other: `n` a NumberField, `o` an OtpField. */
async function fill(page: Page, { fixture }: Submits, kinds: string, pace: number): Promise<string> {
  const [first, second] = kinds === 'nn' ? (['7', '8'] as const) : kinds === 'on' ? (['123456', '8'] as const) : (['7', '123456'] as const);
  await fixture.getByTestId(kinds.startsWith('o') ? 'first-0' : 'first').focus();
  await page.keyboard.type(first, { delay: pace });
  await page.keyboard.press('Tab');
  await page.waitForTimeout(pace);
  await page.keyboard.type(second, { delay: pace });
  return `first=${first}&second=${second}`;
}

for (const [delay, pace] of [[0, 120], [100, 30], [100, 120], [400, 30], [400, 120]] as const) {
  for (const [kinds, names] of [['nn', 'two number fields'], ['on', 'a code and a number'], ['no', 'a number and a code']] as const) {
    for (const required of [true, false]) {
      test(`port: Enter behind ${names}${required ? ', both required,' : ''} posts both: ${delay} ms each way, ${pace} ms a key`, { tag: delay === 0 || (kinds === 'nn' && !required) ? ['@coverage'] : [] }, async ({ page, mode }) => {
        const form = await openForm(page, mode, delay, `?fields=${kinds}${required ? '&required' : ''}`);

        const values = await fill(page, form, kinds, pace);
        await page.keyboard.press('Enter');

        await form.expectPosts([`${values}&action=save`]);
      });
    }
  }
}

for (const delay of [0, 100, 400]) {
  const tag = delay === 0 ? ['@coverage'] : [];

  test(`port: a press of Submit behind two number fields posts both, ${delay} ms each way`, { tag }, async ({ page, mode }) => {
    const form = await openForm(page, mode, delay, '?fields=nn&required');

    const values = await fill(page, form, 'nn', 30);
    await form.fixture.getByRole('button', { name: 'Save', exact: true }).click();

    await form.expectPosts([`${values}&action=save`]);
  });

  test(`port: a button with formnovalidate posts a code the browser would stop and the number behind it, ${delay} ms each way`, { tag: ['@coverage'] }, async ({ page, mode }) => {
    const form = await openForm(page, mode, delay, '?fields=on&required');

    await form.fixture.getByTestId('first-0').focus();
    await page.keyboard.type('123', { delay: 30 });
    await form.fixture.getByTestId('second').click();
    await page.keyboard.type('8');
    await form.fixture.getByRole('button', { name: 'Save as draft' }).click();

    await form.expectPosts(['first=123&second=8&action=draft']);
  });

  test(`port: two forms on a page each post their own field, ${delay} ms each way`, { tag }, async ({ page, mode }) => {
    const form = await openForm(page, mode, delay, '?fields=nn&form=split&required');

    await form.fixture.getByTestId('first').focus();
    await page.keyboard.type('7');
    await form.fixture.getByTestId('second').click();
    await page.keyboard.type('8');
    await form.fixture.getByRole('button', { name: 'Save first' }).click();
    await form.fixture.getByRole('button', { name: 'Save second' }).click();

    await form.expectPosts(['first=7&action=save', 'second=8&action=save']);
  });

  for (const [kinds, names, heldTo] of [['nn', 'two number fields', 400], ['on', 'a code and a number', 100]] as const) {
    test(`port: Enter behind ${names} in a Form runs OnSubmit once with both values, ${delay} ms each way`, { tag: delay <= heldTo ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const form = await openForm(page, mode, delay, `?fields=${kinds}&form=iodine&required`);

      const values = await fill(page, form, kinds, 30);
      await page.keyboard.press('Enter');

      await form.expectPosts([`${values}&action=save`], values);
    });
  }

  // The save ends right behind the digit, so the Form posts before C# answered it.
  test(`port: a digit typed while a Form submits belongs to the next submission, ${delay} ms each way`, { tag: ['@coverage-wasm'] }, async ({ page, mode }) => {
    const form = await openForm(page, mode, delay, '?fields=nn&form=iodine&required&saves');

    const values = await fill(page, form, 'nn', PACE);
    await page.keyboard.press('Enter');
    await expect(form.fixture).toHaveAttribute('data-saving', 'true');
    await page.keyboard.type('9');
    await form.fixture.getByRole('button', { name: 'Saved' }).click();

    await form.expectPosts([`${values}&action=save`], values);
    await expect(form.fixture.getByTestId('second')).toHaveValue('89');
  });

  test(`port: AutoSubmit posts the number typed before the code, ${delay} ms each way`, { tag: ['@coverage'] }, async ({ page, mode }) => {
    const form = await openForm(page, mode, delay, '?fields=no&auto&required');

    const values = await fill(page, form, 'no', 30);

    await form.expectPosts([values]);
  });
}

// R2-3 of that round: a connection that drops takes the messages under way with it, and Blazor sends none of them again, so a
// submit waited for an answer that never came, until the next edit. The page says nothing but that the dialog closed.
interface Circuit {
  /** From now on loses what the page sends (`report`) or what the server does (`answer`), until the connection is back. */
  lose(what: 'report' | 'answer'): void;
  /** Closes the connection and waits for the circuit's next one, as a person does who sees the dialog. */
  drop(): Promise<void>;
}

async function droppingCircuit(page: Page, delay: number): Promise<Circuit> {
  let sockets = 0;
  let lost: 'report' | 'answer' | null = null;
  let close = (): void => {};
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    const own = ++sockets;
    const passes = (what: 'report' | 'answer') => own === sockets && lost !== what;
    if (own > 1) {
      lost = null;
    }
    close = () => {
      void socket.close({ code: 1006 }).catch(() => socket.close());
      void server.close();
    };
    // What is lost is lost when it is sent, whenever it would have arrived.
    socket.onMessage((message) => {
      if (passes('report')) {
        setTimeout(() => server.send(message), delay);
      }
    });
    server.onMessage((message) => {
      if (passes('answer')) {
        setTimeout(() => socket.send(message), delay);
      }
    });
  });
  return {
    lose(what) {
      lost = what;
    },
    async drop() {
      const before = sockets;
      close();
      await expect.poll(() => sockets, { timeout: 15_000 }).toBeGreaterThan(before);
      await expect(page.locator('#components-reconnect-modal')).toBeHidden({ timeout: 15_000 });
    },
  };
}

for (const delay of [0, 100, 400]) {
  for (const [kinds, field] of [['nn', 'a number'], ['on', 'a code']] as const) {
    const [first, start, last] = kinds === 'nn' ? (['first', '7', '8'] as const) : (['first-0', '12345', '6'] as const);
    const posts = [`first=${start}${last}&second=&action=save`];

    for (const what of ['report', 'answer'] as const) {
      test(`port: Enter after the connection dropped with the ${what} of ${field}'s last digit posts it, ${delay} ms each way`, { tag: what === 'answer' && kinds === 'on' && delay <= 100 ? ['@coverage'] : [] }, async ({ page, mode }) => {
        test.skip(mode === 'wasm', 'WebAssembly has no circuit to lose.');
        const circuit = await droppingCircuit(page, delay);
        const form = await openForm(page, mode, 0, `?fields=${kinds}`);

        await form.fixture.getByTestId(first).focus();
        await page.keyboard.type(start, { delay: PACE });
        await page.waitForTimeout(200 + 4 * delay);
        circuit.lose(what);
        await page.keyboard.type(last);
        await page.waitForTimeout(200 + 2 * delay);
        await circuit.drop();
        await page.keyboard.press('Enter');

        await form.expectPosts(posts);
      });
    }

    test(`port: Enter right behind ${field} posts it once when the connection drops meanwhile, ${delay} ms each way`, async ({ page, mode }) => {
      test.skip(mode === 'wasm', 'WebAssembly has no circuit to lose.');
      const circuit = await droppingCircuit(page, delay);
      const form = await openForm(page, mode, 0, `?fields=${kinds}`);

      await form.fixture.getByTestId(first).focus();
      await page.keyboard.type(start, { delay: PACE });
      await page.waitForTimeout(200 + 4 * delay);
      circuit.lose('answer');
      await page.keyboard.type(last);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200 + 2 * delay);
      await circuit.drop();

      await form.expectPosts(posts);
    });
  }
}

// The third round, R3-1: on Server the page confirms the batch of a digit before C# answers it, so the batch can arrive and the
// answer be lost. The answer to the blur covers both reports.
test('port: Enter in the next field posts the number the page shows after the connection dropped with the answer to its last digit, 100 ms each way', async ({ page, mode }) => {
  test.skip(mode === 'wasm', 'WebAssembly has no circuit to lose.');
  const circuit = await droppingCircuit(page, 100);
  const form = await openForm(page, mode, 0, '?fields=nn');

  await form.fixture.getByTestId('first').focus();
  await page.keyboard.type('7');
  await page.waitForTimeout(600);
  await page.keyboard.type('8');
  // The batch is here after 200 ms; the answer leaves after 300.
  await page.waitForTimeout(250);
  circuit.lose('answer');
  await page.waitForTimeout(100);
  await circuit.drop();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');

  await form.expectPosts(['first=78&second=&action=save']);
});

// R3-2: what the connection took comes back by itself.
for (const delay of [0, 100]) {
  test(`port: AutoSubmit posts a code whose last digit the connection took, with nothing typed after it, ${delay} ms each way`, async ({ page, mode }) => {
    test.skip(mode === 'wasm', 'WebAssembly has no circuit to lose.');
    const circuit = await droppingCircuit(page, delay);
    const form = await openForm(page, mode, 0, '?fields=on&auto');

    await form.fixture.getByTestId('first-0').focus();
    await page.keyboard.type('12345', { delay: PACE });
    await page.waitForTimeout(200 + 4 * delay);
    circuit.lose('report');
    await page.keyboard.type('6');
    await page.waitForTimeout(50 + 2 * delay);
    await circuit.drop();

    await form.expectPosts(['first=123456&second=']);
  });
}
