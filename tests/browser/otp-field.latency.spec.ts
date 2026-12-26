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

/**
 * Opens the fixture over the delayed circuit and waits only until a person can see the field, or, with `attached`, until its
 * module listens. That attach runs without the delay: it takes six round trips, 4.8 s of the assertion's 5 s at 400 ms each way.
 */
async function open(page: Page, mode: RenderMode, delay: number, name: string, query: string, attached = false): Promise<Field> {
  test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');
  const circuit = delay > 0 ? await delayCircuit(page, attached ? 0 : delay) : null;
  await page.goto(`/${mode}/${name}${query}`, { waitUntil: 'commit' });
  const fixture = page.locator(`[data-fixture="${name}"][data-interactive="true"]`);
  const slot = (index: number): Locator => fixture.getByTestId(`slot-${index}`);
  await slot(0).waitFor();
  if (attached) {
    await expect(fixture).toHaveAttribute('data-attached', 'true');
    if (circuit) {
      circuit.oneWayMs = delay;
    }
  }
  return { fixture, slot };
}

async function act(page: Page, field: Field, acts: readonly Act[], pace = PACE): Promise<void> {
  for (const step of acts) {
    if (typeof step === 'string' && step.startsWith('=')) {
      await page.keyboard.type(step.slice(1), { delay: pace });
      continue;
    }
    if (typeof step !== 'string') {
      await step(field);
    } else {
      await page.keyboard.press(step);
    }
    await page.waitForTimeout(pace);
  }
}

/** Opens a native form around a field and gives what it submitted, at once and after a further round trip. */
async function openForm(page: Page, mode: RenderMode, delay: number, query: string): Promise<{ field: Field; expectSubmits: (codes: string[]) => Promise<void> }> {
  const field = await open(page, mode, delay, 'otp-field-autosubmit', query, true);
  await field.slot(0).focus();
  await page.waitForTimeout(200 + 4 * delay);
  const submits = () => page.evaluate(() => (window as unknown as { otpSubmits?: string[] }).otpSubmits ?? []);
  return {
    field,
    async expectSubmits(codes) {
      await expect.poll(submits).toEqual(codes);
      await page.waitForTimeout(200 + 4 * delay);
      expect(await submits()).toEqual(codes);
    },
  };
}

/** Checks the field once every answer arrived, and again after a further round trip: nothing late undoes it. */
async function expectOutcome(page: Page, { fixture }: Field, delay: number, expected: Record<string, string>): Promise<void> {
  const state = async () => {
    const all: Record<string, string | null> = {
      slots: (await fixture.locator('[data-testid^="slot-"]').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value || '_'))).join(''),
      hidden: await fixture.locator('input[aria-hidden="true"]').inputValue(),
      focus: await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null),
      changes: await fixture.getAttribute('data-changes'),
      completes: await fixture.getAttribute('data-completes'),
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
  /** The middle delay, 100 when absent: another one where rc.2's result varies at 100. */
  middle?: number;
}

const sequences: Sequence[] = [
  { name: 'a digit after Backspace in a field the app controls', field: controlled, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change' },
  { name: 'digits after two Backspaces in a field the app controls', field: controlled, acts: ['=1234', 'Backspace', 'Backspace', '=56'], slots: '1256__', hidden: '1256', focus: 'slot-4', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 123:keyboard 12:keyboard 125:input-change 1256:input-change' },
  { name: 'a digit after Backspace in a full field the app controls', field: controlled, acts: ['=123456', 'Backspace', '=9'], slots: '12349_', hidden: '12349', focus: 'slot-5', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 12345:input-change 123456:input-change 12345:keyboard 12349:input-change' },
  { name: 'digits after the field was cleared', field: controlled, acts: ['=123', 'ControlOrMeta+Backspace', '=45'], slots: '45____', hidden: '45', focus: 'slot-2', changes: '1:input-change 12:input-change 123:input-change _:keyboard 4:input-change 45:input-change', middle: 150 },
  { name: 'a digit after ArrowLeft and Delete', field: controlled, acts: ['=1234', 'ArrowLeft', 'ArrowLeft', 'Delete', '=9'], slots: '129___', hidden: '129', focus: 'slot-3', changes: '1:input-change 12:input-change 123:input-change 1234:input-change 124:keyboard 129:input-change' },
  { name: 'Tab after the digits', field: controlled, acts: ['=1234', 'Tab'], slots: '1234__', hidden: '1234', focus: 'apply', changes: '1:input-change 12:input-change 123:input-change 1234:input-change' },
  { name: 'a digit after Backspace in a field with NormalizeValue', field: normalized, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change' },
  { name: 'a digit after a paste', field: own, acts: [(field) => paste(field.slot(0), '123'), '=9'], slots: '1239__', hidden: '1239', focus: 'slot-4', changes: '123:input-paste 1239:input-change' },
  { name: 'a digit after Backspace in a field that owns its value', field: own, acts: ['=12', 'Backspace', '=9'], slots: '19____', hidden: '19', focus: 'slot-2', changes: '1:input-change 12:input-change 1:keyboard 19:input-change', heldTo: 300 },
  { name: 'the digits alone in a field the app controls', field: controlled, acts: ['=1234'], slots: '1234__', hidden: '1234', focus: 'slot-4', changes: '1:input-change 12:input-change 123:input-change 1234:input-change', heldTo: 300 },
];

/** A press of the mouse in the middle of an element, with nothing waited for. */
const press = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  await target.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 15 });
};

// The review of 2026-12-16 of the first fix: what the app does with the value, and what it hears of it, while the next keys
// are on their way. WebAssembly at a slow pace is the reference.
const typed = '1:input-change 12:input-change 123:input-change 1234:input-change';
const full = `${typed} 12345:input-change 123456:input-change`;
// `held` names the timings, delay/pace, at which the sequence held before the fix: without a delay when absent. `timings` are the sequence's
// own, where rc.2's result varies at the common ones.
const reviewed: (Omit<Sequence, 'heldTo' | 'middle'> & { completes: string; held?: string[]; timings?: string[] })[] = [
  { name: 'a digit more than the code has', field: controlled, acts: ['=1234569'], slots: '123459', hidden: '123459', focus: 'slot-5', changes: `${full} 123459:input-change`, completes: '123456:input-change' },
  { name: 'the last digit corrected', field: controlled, acts: ['=123456', 'Backspace', '=9'], slots: '12349_', hidden: '12349', focus: 'slot-5', changes: `${full} 12345:keyboard 12349:input-change`, completes: '123456:input-change' },
  { name: 'the last digit of a pasted code corrected', field: own, acts: [(field) => paste(field.slot(0), '123456'), 'Backspace', '=7'], slots: '12347_', hidden: '12347', focus: 'slot-5', changes: '123456:input-paste 12345:keyboard 12347:input-change', completes: '123456:input-paste' },
  { name: 'digits after a code the app takes and clears', field: { ...controlled, query: '?mode=consume' }, acts: ['=12345698'], slots: '98____', hidden: '98', focus: 'slot-2', changes: `${full} 9:input-change 98:input-change`, completes: '123456:input-change', held: [] },
  { name: "the slot's own character on a pressed slot, then another digit", field: controlled, acts: [(field) => paste(field.slot(0), '1234'), (field) => press(field.slot(1)), '=29'], slots: '1294__', hidden: '1294', focus: 'slot-3', changes: '1234:input-paste 1294:input-change', completes: '' },
  { name: "digits after the app's own button cleared the field", field: { ...controlled, query: '?mode=mirror&apply=' }, acts: ['=1234', (field) => press(field.fixture.getByTestId('apply')), (field) => press(field.slot(0)), '=98'], slots: '98____', hidden: '98', focus: 'slot-2', changes: `${typed} 9:input-change 98:input-change`, completes: '', held: ['0/250', '100/250'], timings: ['0/250', '100/15', '100/250', '400/15', '400/40'] },
  { name: 'a digit before the end while the app still handles the edits', field: { ...controlled, query: '?mode=slow' }, acts: ['=1234', 'Backspace', '=9', 'ArrowLeft', '=8'], slots: '1238__', hidden: '1238', focus: 'slot-4', changes: `${typed} 123:keyboard 1239:input-change 1238:input-change`, completes: '' },
];

for (const { name, field: where, acts, held = ['0/250'], timings = ['0/250', '100/15', '100/120', '400/15', '400/120'], ...expected } of reviewed) {
  for (const [delay, pace] of timings.map((timing) => timing.split('/').map(Number) as [number, number])) {
    test(`port: ${name}: ${delay} ms each way, ${pace} ms a key`, { tag: held.includes(`${delay}/${pace}`) ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const field = await open(page, mode, delay, where.fixture, where.query, true);
      await field.slot(0).focus();
      await page.waitForTimeout(200 + 4 * delay);

      await act(page, field, acts, pace);

      await expectOutcome(page, field, delay, expected);
    });
  }
}

for (const step of DELAYS) {
  for (const { name, field: where, acts, heldTo = 0, middle = 100, ...expected } of sequences) {
    const delay = step === 100 ? middle : step;
    test(`port: ${name}, ${delay} ms each way`, { tag: delay <= heldTo ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const field = await open(page, mode, delay, where.fixture, where.query, true);
      // The module listens: these titles are about what follows an answered attach.
      await field.slot(0).focus();
      await page.waitForTimeout(PACE);

      await act(page, field, acts);

      await expectOutcome(page, field, delay, expected);
    });
  }

  const delay = step;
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
    const field = await open(page, mode, delay, refusing.fixture, refusing.query, true);
    await field.slot(0).focus();

    await act(page, field, ['End', '=3', 'Backspace', '=9']);

    const all = { slots: '12____', hidden: '12' };
    await expectOutcome(page, field, delay, delay > 0 ? all : { ...all, focus: 'slot-2', changes: '123:input-change 1:keyboard 129:input-change' });
  });

  // ADR 05: an EditForm's submit reaches C# right behind the digits, and a circuit that still waits for the page's
  // acknowledgements holds the renders of the last ones back. The form judges the whole code.
  test(`port: a code submitted right after its last digit is whole, ${delay} ms each way`, { tag: ['@coverage'] }, async ({ page, mode }) => {
    const field = await open(page, mode, delay, 'otp-field-editcontext', '', true);
    await field.slot(0).focus();

    await page.keyboard.type('123456', { delay: 80 });
    await field.fixture.getByRole('button', { name: 'Submit' }).click();

    await expect(field.fixture).toHaveAttribute('data-valid-submits', '1');
    await expect(field.fixture).toHaveAttribute('data-invalid-submits', '0');
    await expectOutcome(page, field, delay, { slots: '123456', hidden: '123456' });
  });

  // The review of the typing fixes (2026-12-16, T8): the hidden input posts the code and takes it with C#'s answer, so a submit
  // right behind the last digit posted an empty or a cut code, or the browser's check of the shorter one stopped it.
  for (const { name, query = '', acts } of [
    { name: 'Enter right after the code', acts: ['=123456', 'Enter'] },
    { name: 'a press of Submit right after the code', acts: ['=123456', ({ fixture }) => fixture.getByRole('button', { name: 'Submit' }).click()] },
    { name: 'Enter right after a pasted code', acts: [({ slot }) => paste(slot(0), '123456'), 'Enter'] },
    { name: 'Enter right after a corrected code', acts: ['=1234576', 'Enter'] },
    { name: 'Enter right after the code in a form the browser does not check', query: '&novalidate', acts: ['=123456', 'Enter'] },
  ] satisfies { name: string; query?: string; acts: Act[] }[]) {
    test(`port: ${name} submits it once, ${delay} ms each way`, { tag: delay === 0 ? ['@coverage'] : [] }, async ({ page, mode }) => {
      const { field, expectSubmits } = await openForm(page, mode, delay, `?case=plain${query}`);

      await act(page, field, acts);

      await expectSubmits(['123456']);
    });
  }
}

// The review of the typing fixes (2026-12-16, T9): the answer to the digit before the last let the completion go ahead, so
// AutoSubmit submitted the code without its last digit, which the browser's check refuses. On a quick circuit that answer
// comes after the last digit at an ordinary pace.
for (const pace of [100, 120]) {
  test(`port: AutoSubmit submits a code typed at ${pace} ms a digit, 40 ms each way`, async ({ page, mode }) => {
    const { field, expectSubmits } = await openForm(page, mode, 40, '?case=named');

    await act(page, field, ['=123456'], pace);

    await expectSubmits(['123456']);
    await expect(field.fixture).toHaveAttribute('data-completes', '123456:input-change');
  });
}

// The second round of the review (2026-12-16, R2-2): Base UI submits inside the last digit's own event. Here the page hears of
// it later, and posted what the hidden input held by then: the code a later key had cut or changed, or the app had cleared,
// which the browser's check refused. The completion names the code, and that is the one posted.
for (const [delay, pace] of [[0, 50], [0, 120], [100, 30], [200, 120], [400, 120]] as const) {
  // `held` is the tag of the undelayed run: the app that clears the code had the race on Server without a delay too.
  for (const { name, query, acts, held = '@coverage', ...expected } of [
    { name: 'a code corrected right behind its last digit', query: '?case=named', acts: ['=123456', 'Backspace', '=7'], slots: '12347_', hidden: '12347' },
    { name: 'a code the app keeps, corrected right behind its last digit', query: '?case=kept', acts: ['=123456', 'Backspace', '=7'], slots: '12347_', hidden: '12347' },
    { name: 'a code with a digit too many', query: '?case=named', acts: ['=1234567'], slots: '123457', hidden: '123457' },
    { name: 'a code the app clears, with the next one behind it', query: '?case=kept&clears', acts: ['=12345698'], held: '@coverage-wasm', slots: '98____', hidden: '98' },
  ]) {
    test(`port: AutoSubmit posts ${name}, ${delay} ms each way, ${pace} ms a key`, { tag: delay === 0 ? [held] : [] }, async ({ page, mode }) => {
      const { field, expectSubmits } = await openForm(page, mode, delay, query);

      await act(page, field, acts, pace);

      await expectSubmits(['123456']);
      await expectOutcome(page, field, delay, expected);
      await expect(field.fixture).toHaveAttribute('data-completes', '123456:input-change');
    });
  }
}

// R2-4 of that round: the browser focuses the slot it misses a digit in, a round trip after the Enter that asked for the
// submit, and took the digits typed meanwhile to the wrong slot.
for (const delay of [0, 100, 400]) {
  test(`port: digits typed on after an Enter in a required code go on where they were, ${delay} ms each way`, { tag: delay === 0 ? ['@coverage'] : [] }, async ({ page, mode }) => {
    const { field, expectSubmits } = await openForm(page, mode, delay, '?case=plain');

    await act(page, field, ['=1234', 'Enter', '=56', 'Enter']);

    await expectSubmits(['123456']);
    await expectOutcome(page, field, delay, { slots: '123456', hidden: '123456' });
  });
}

// ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits": the key behind the Enter belongs to the next submission.
for (const delay of [0, 100, 300]) {
  test(`port: a code changed right behind an Enter goes as it was, ${delay} ms each way`, { tag: delay === 0 ? ['@coverage'] : [] }, async ({ page, mode }) => {
    const { field, expectSubmits } = await openForm(page, mode, delay, '?case=plain');

    await act(page, field, ['=123456', 'Enter', 'Backspace']);

    await expectSubmits(['123456']);
    await expectOutcome(page, field, delay, { slots: '12345_', hidden: '12345' });
  });
}
