import type { Locator } from '@playwright/test';
import { test, expect, delayCircuit, stallModule, type Page, type RenderMode } from './helpers';
import { paste } from './otp-field.helpers';

// OtpField under a slow circuit (the release-readiness work of 2026-12-16, scenario findings 5 and 7; OTP-FOC-10,
// OTP-DOM-08): what a person does while C# still answers the edit before it, or typed before the module attached, ends where
// the same keys end on WebAssembly. The keys follow an ordinary typist's pace, and nothing between them waits for C#, the
// module or a round trip. One expectation covers both modes and every delay: the slots, the hidden input's value, the focus
// and, once the module listens, the events.

/** The pause after each key or press. */
const PACE = 120;

/** The circuit's delay each way; WebAssembly has no circuit and runs the first only. */
const DELAYS = [0, 100, 300];

interface Field {
  fixture: Locator;
  slot(index: number): Locator;
}

/** A key's name, `=` and the text to type, or a gesture. */
type Act = string | ((field: Field) => Promise<void>);

/** Opens the fixture over the delayed circuit and waits only until a person can see the field. */
async function open(page: Page, mode: RenderMode, delay: number, name: string, query: string): Promise<Field> {
  test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');
  if (delay > 0) {
    await delayCircuit(page, delay);
  }
  await page.goto(`/${mode}/${name}${query}`, { waitUntil: 'commit' });
  const fixture = page.locator(`[data-fixture="${name}"][data-interactive="true"]`);
  const slot = (index: number): Locator => fixture.getByTestId(`slot-${index}`);
  await slot(0).waitFor();
  return { fixture, slot };
}

async function act(page: Page, field: Field, acts: readonly Act[]): Promise<void> {
  for (const step of acts) {
    if (typeof step === 'string' && step.startsWith('=')) {
      await page.keyboard.type(step.slice(1), { delay: PACE });
      continue;
    }
    if (typeof step !== 'string') {
      await step(field);
    } else {
      await page.keyboard.press(step);
    }
    await page.waitForTimeout(PACE);
  }
}

/** Checks the field once every answer arrived, and again after a further round trip: nothing late undoes it. */
async function expectOutcome(page: Page, { fixture }: Field, delay: number, expected: Record<string, string>): Promise<void> {
  const state = async () => {
    const all: Record<string, string | null> = {
      slots: (await fixture.locator('[data-testid^="slot-"]').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value || '_'))).join(''),
      hidden: await fixture.locator('input[aria-hidden="true"]').inputValue(),
      focus: await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null),
      changes: await fixture.getAttribute('data-changes'),
    };
    return Object.fromEntries(Object.keys(expected).map((name) => [name, all[name]]));
  };
  await expect.poll(state).toEqual(expected);
  await page.waitForTimeout(200 + 4 * delay);
  expect(await state()).toEqual(expected);
}

const controlled = { fixture: 'otp-field-controlled', query: '?mode=mirror' };
const normalized = { fixture: 'otp-field-normalize', query: '?fn=upper&type=alphanumeric' };
const own = { fixture: 'otp-field-basic', query: '' };
const refusing = { fixture: 'otp-field-controlled', query: '?mode=ignore&value=12' };

interface Sequence {
  name: string;
  field: { fixture: string; query: string };
  acts: Act[];
  slots: string;
  hidden: string;
  focus: string;
  changes: string;
  /** The longest delay at which the sequence held before the fix, 0 when absent: up to it the title guards, beyond it proves. */
  heldTo?: number;
}

const sequences: Sequence[] = [
  { name: 'a digit after Backspace in a field the app controls', field: controlled, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change' },
  { name: 'digits after two Backspaces in a field the app controls', field: controlled, acts: ['=1234', 'Backspace', 'Backspace', '=56'], slots: '1256__', hidden: '1256', focus: 'slot-4', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 123:keyboard 12:keyboard 125:input-change 1256:input-change' },
  { name: 'a digit after Backspace in a full field the app controls', field: controlled, acts: ['=123456', 'Backspace', '=9'], slots: '12349_', hidden: '12349', focus: 'slot-5', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 12345:input-change 123456:input-change 12345:keyboard 12349:input-change' },
  { name: 'digits after the field was cleared', field: controlled, acts: ['=123', 'ControlOrMeta+Backspace', '=45'], slots: '45____', hidden: '45', focus: 'slot-2', changes: '1:input-change 12:input-change 123:input-change _:keyboard 4:input-change 45:input-change', heldTo: 100 },
  { name: 'a digit after ArrowLeft and Delete', field: controlled, acts: ['=1234', 'ArrowLeft', 'ArrowLeft', 'Delete', '=9'], slots: '129___', hidden: '129', focus: 'slot-3', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 124:keyboard 129:input-change' },
  { name: 'Tab after the digits', field: controlled, acts: ['=1234', 'Tab'], slots: '1234__', hidden: '1234', focus: 'apply', changes: '1:input-change 12:input-change 123:input-change 1234:input-change' },
  { name: 'a digit after Backspace in a field with NormalizeValue', field: normalized, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change' },
  { name: 'a digit after a paste', field: own, acts: [(field) => paste(field.slot(0), '123'), '=9'], slots: '1239__', hidden: '1239', focus: 'slot-4', changes: '123:input-paste 1239:input-change' },
  { name: 'a digit after Backspace in a field that owns its value', field: own, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change', heldTo: 300 },
  { name: 'the digits alone in a field the app controls', field: controlled, acts: ['=1234'], slots: '1234__', hidden: '1234', focus: 'slot-4', changes: '1:input-change 12:input-change 123:input-change 1234:input-change', heldTo: 300 },
];

for (const delay of DELAYS) {
  for (const { name, field: where, acts, heldTo = 0, ...expected } of sequences) {
    test(`port: ${name}, ${delay} ms each way`, { tag: delay <= heldTo ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const field = await open(page, mode, delay, where.fixture, where.query);
      // The module listens: these titles are about what follows an answered attach.
      await expect(field.fixture).toHaveAttribute('data-attached', 'true');
      await field.slot(0).focus();
      await page.waitForTimeout(PACE);

      await act(page, field, acts);

      await expectOutcome(page, field, delay, expected);
    });
  }

  // Scenario finding 5: the page shows the slots before their module attached, and the module gives the text back to C#. The
  // module's file arrives once the first digit is typed, as on a slow connection; the other keys fall before, inside and
  // after its attach. How many edits the digits make depends on that, so the events are not compared.
  for (const { name, field: where, acts, held = false, ...expected } of [
    { name: 'a code typed at once into a field that owns its value', field: own, acts: ['=234'], slots: '1234__', hidden: '1234', focus: 'slot-4' },
    { name: 'a code typed at once into a field the app controls', field: controlled, acts: ['=234'], slots: '1234__', hidden: '1234', focus: 'slot-4' },
    { name: 'a code typed at once, then Tab', field: controlled, acts: ['=234', 'Tab'], slots: '1234__', hidden: '1234', focus: 'apply' },
    { name: 'digits typed at once that the app refuses', field: refusing, acts: ['=34'], slots: '12____', hidden: '12', held: true },
  ]) {
    test(`port: ${name}, ${delay} ms each way`, { tag: held ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const module = await stallModule(page, 'otp-field');
      const field = await open(page, mode, delay, where.fixture, where.query);
      await field.slot(0).click();

      await act(page, field, ['=1']);
      await module.release();
      await act(page, field, acts);

      await expectOutcome(page, field, delay, expected);
    });
  }

  // A circuit that waits for the page's acknowledgements holds renders back after a few edits, and only a render says that the
  // app refused one (OTP-STA-01, note of 2026-12-16): under latency the next edit can be made on a refused value, and the app
  // judges it again. What it asks for and where focus ends depend on that; the value the field shows does not.
  test(`port: edits the app refuses leave the value the app kept, ${delay} ms each way`, { tag: ['@coverage'] }, async ({ page, mode }) => {
    const field = await open(page, mode, delay, refusing.fixture, refusing.query);
    await expect(field.fixture).toHaveAttribute('data-attached', 'true');
    await field.slot(0).focus();

    await act(page, field, ['End', '=3', 'Backspace', '=9']);

    const all = { slots: '12____', hidden: '12' };
    await expectOutcome(page, field, delay, delay > 0 ? all : { ...all, focus: 'slot-2', changes: '123:input-change 1:keyboard 129:input-change' });
  });

  // ADR 05: an EditForm's submit reaches C# right behind the digits, and a circuit that still waits for the page's
  // acknowledgements holds the renders of the last ones back. The form judges the whole code.
  test(`port: a code submitted right after its last digit is whole, ${delay} ms each way`, { tag: ['@coverage'] }, async ({ page, mode }) => {
    const field = await open(page, mode, delay, 'otp-field-editcontext', '');
    await expect(field.fixture).toHaveAttribute('data-attached', 'true');
    await field.slot(0).focus();

    await page.keyboard.type('123456', { delay: 80 });
    await field.fixture.getByRole('button', { name: 'Submit' }).click();

    await expect(field.fixture).toHaveAttribute('data-valid-submits', '1');
    await expect(field.fixture).toHaveAttribute('data-invalid-submits', '0');
    await expectOutcome(page, field, delay, { slots: '123456', hidden: '123456' });
  });
}
