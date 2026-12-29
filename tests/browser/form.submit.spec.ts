import type { Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';

// A form submitted right behind what changes a field's value, on the page the comparison with WebAssembly uses (ADR 04 Amendments
// 2026-12-24). In Base UI the value has changed by then. On Server C# changes it a round trip later, so the form sent the value from
// before the press, and the application heard of the submission first. `combobox.submit.spec.ts` has the rows of a Combobox.

/** The page, the control that has the focus first, the keys and presses (`@<test id>`; `=<text>` for an item, once it shows; `~` for a pause), what the form sends and what C# has heard by then; the speeds (`<step>/<one way>`) at which rc.2 has the row right on Server too, and the row's own speeds where rc.2's result varies at the common ones. */
type Row = [query: Record<string, string>, focus: string, steps: string, sent: string, heard: string, inRc2?: string, speeds?: string];
const rows: Row[] = [
  [{ case: 'number' }, 'input', '@increment @submit', 'amount=6', '6', '30/50 75/100 300/100'],
  [{ case: 'number' }, 'input', '@increment Enter', 'amount=6', '6'],
  [{ case: 'number' }, 'input', '@increment @increment Enter', 'amount=7', '7'],
  [{ case: 'number' }, 'input', '@decrement @submit', 'amount=4', '4', '30/50 75/100 300/100'],
  [{ case: 'number' }, 'input', '7 @increment Enter', 'amount=58', '58', '30/50 75/100 150/100', '30/50 75/100 150/100'],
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
  // The Tabs and the submission go ahead of the keys the opening list holds, and wait for its choice.
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter Tab Tab Enter', 'city=Lima', 'Lima', '', '110/100 110/150 160/200'],
  [{ case: 'select' }, 'trigger', 'ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter Tab Tab Space', 'city=Lima', 'Lima', '', '110/100 110/150 160/200'],
  [{ case: 'select' }, 'trigger', 'Enter Escape ArrowDown ArrowDown Enter Tab Tab Enter', 'city=Oslo', 'Oslo', '', '110/100 110/150 160/200'],
  // The letter runs only once the first items have come, and opens the list behind it, which holds the other keys again.
  [{ case: 'select' }, 'trigger', 'l ArrowDown ArrowDown Enter Tab Tab Enter', 'city=Lisbon', 'Lisbon', '', '220/100 260/100 320/150'],
  [{ case: 'select', multiple: 'true' }, 'trigger', 'ArrowDown ArrowDown Enter Escape @submit', 'city=Oslo', 'Oslo'],
  // The page holds the value, and its own button `set` makes it Bern: the choice before it is older (ADR 04 Amendments 2026-12-25).
  [{ case: 'select', own: 'true' }, 'trigger', 'l @set ~ @submit', 'city=Bern', 'Lima'],
  [{ case: 'select', own: 'true' }, 'trigger', 'ArrowDown ArrowDown Enter @set ~ @submit', 'city=Bern', 'Oslo'],
  [{ case: 'select', own: 'true' }, 'trigger', 'ArrowDown ArrowDown Enter @set @submit', 'city=Bern', 'Oslo'],
  [{ case: 'select', own: 'true' }, 'trigger', '@trigger ArrowDown Enter @set ~ @submit', 'city=Bern', 'Oslo'],
  [{ case: 'select', own: 'true' }, 'trigger', 'l Tab Space ~ @submit', 'city=Bern', 'Lima'],
  [{ case: 'select', own: 'true' }, 'trigger', 'ArrowDown ArrowDown Enter Tab Enter ~ @submit', 'city=Bern', 'Oslo'],
  // A number and a Select in one form, from the one to the other: the form sends both.
  [{ case: 'number-select' }, 'input', 'End 7 Tab ArrowDown ArrowDown Enter Tab Enter', 'amount=57&city=Oslo', 'Oslo'],
  [{ case: 'number-select' }, 'input', 'End 7 Tab ArrowDown ArrowDown Enter ArrowDown ArrowDown Enter Tab Enter', 'amount=57&city=Lima', 'Lima'],
  [{ case: 'number-select' }, 'input', 'End 7 Tab l Tab Enter', 'amount=57&city=Lima', 'Lima'],
  [{ case: 'number-select' }, 'select', 'ArrowDown ArrowDown Enter Shift+Tab 7 Enter', 'amount=7&city=Oslo', '7'],
  // So do the other fields: a number, a box, a slider and a text, each changed more often than Blazor renders ahead of the page.
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp '.repeat(12) + '@set ~ @submit', 'amount=40', '17'],
  [{ case: 'boxes', own: 'true' }, 'checkbox', 'Space '.repeat(11) + '@set ~ @submit', 'size=small', 'agree=True', '15/50 15/150', '15/50 15/150 120/50'],
  [{ case: 'slider', own: 'true' }, 'other', '@track ' + 'ArrowRight ArrowLeft '.repeat(6) + '@set ~ @submit', 'volume=1', '5', '60/50', '60/50 60/150 15/300'],
  [{ case: 'input', own: 'true' }, 'note', 'End ' + 'b '.repeat(24) + '@set ~ @submit', 'note=set', 'a' + 'b'.repeat(24), '', '15/50 15/150 30/150'],
  // A refused change (`cancel`) and one that is not applied (`keep`), the value of an unchecked box (`off`), and a group's parent box.
  [{ case: 'boxes' }, 'other', '@checkbox @submit', 'agree=on&size=small', 'agree=True', '30/50 75/100 300/100'],
  [{ case: 'boxes' }, 'other', '@all @submit', 'size=small&lima=Lima&oslo=Oslo', 'Lima,Oslo'],
  [{ case: 'boxes' }, 'other', '@lima @all @submit', 'size=small&lima=Lima&oslo=Oslo', 'Lima,Oslo'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@checkbox @checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@switch @submit', 'size=small', 'mail=True'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@large @submit', 'size=small', 'large', '300/100'],
  [{ case: 'boxes', cancel: 'true' }, 'other', '@all @submit', 'size=small', 'Lima,Oslo', '30/50 75/100 300/100'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@checkbox @submit', 'size=small', 'agree=True'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@switch @submit', 'size=small', 'mail=True'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@large @submit', 'size=small', 'large', '400/100', '30/50 75/100 400/100'],
  [{ case: 'boxes', keep: 'true' }, 'other', '@lima @submit', 'size=small', 'Lima'],
  [{ case: 'boxes', off: 'true' }, 'other', '@checkbox @submit', 'agree=on&mail=no&size=small', 'agree=True', '400/100', '30/50 75/100 400/100'],
  [{ case: 'boxes', off: 'true' }, 'other', '@switch @submit', 'agree=no&mail=on&size=small', 'mail=True', '300/100'],
  // The slider shows the new value at once, a refused one until C# has answered.
  [{ case: 'slider' }, 'other', '@track @submit', 'volume=5', '5', '30/50 75/100 300/100'],
  [{ case: 'slider' }, 'other', '@track ArrowRight Enter', 'volume=6', '6', '30/50 75/100 300/100'],
  [{ case: 'slider', cancel: 'true' }, 'other', '@track @submit', 'volume=2', '5', '300/100'],
  [{ case: 'slider', cancel: 'true' }, 'other', '@track Enter', 'volume=2', '5', '300/100'],
  [{ case: 'slider', keep: 'true' }, 'other', '@track @submit', 'volume=2', '5', '300/100'],
];

// Several presses of a box within a few round trips (ADR 04 Amendments 2026-12-25, "every press of a box counts"). rc.2 has them right.
const presses: Row[] = [
  [{ case: 'boxes' }, 'checkbox', 'Space Space Space ~ @submit', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes' }, 'checkbox', 'Space Space Space Space ~ @submit', 'size=small', 'agree=False'],
  [{ case: 'boxes' }, 'checkbox', 'Space Space Space Space Space ~ @submit', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes' }, 'other', '@switch @switch @switch ~ @submit', 'mail=on&size=small', 'mail=True'],
];

// What comes behind a submission goes with the next one (ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits"). rc.2 has
// the second list right: it held no submission behind a box or a slider.
const behind: Row[] = [
  [{ case: 'number' }, 'input', 'ArrowUp Enter ArrowUp', 'amount=6', '6'],
  [{ case: 'number' }, 'input', 'End 7 Enter 8', 'amount=57', '57'],
  [{ case: 'number' }, 'input', 'End 7 @submit @increment', 'amount=57', '57'],
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp '.repeat(12) + 'Enter @set', 'amount=17', '17'],
  [{ case: 'select' }, 'trigger', 'l @submit @trigger', 'city=Lima', 'Lima'],
  [{ case: 'select', own: 'true' }, 'trigger', 'l @submit @set', 'city=Lima', 'Lima'],
];
const behindInRc2: Row[] = [
  [{ case: 'number', own: 'true' }, 'input', 'ArrowUp Enter @set', 'amount=6', '6'],
  [{ case: 'input', own: 'true' }, 'note', 'End b Enter @set', 'note=ab', 'ab'],
  [{ case: 'boxes' }, 'other', '@checkbox @submit @switch', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes' }, 'other', '@checkbox @submit @checkbox', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes' }, 'other', '@checkbox @submit @large', 'agree=on&size=small', 'agree=True'],
  [{ case: 'boxes', own: 'true' }, 'checkbox', 'Space @submit @set', 'agree=on&size=small', 'agree=True'],
  [{ case: 'slider' }, 'other', '@track ArrowRight Enter ArrowRight', 'volume=6', '6'],
  [{ case: 'slider', own: 'true' }, 'other', '@track ArrowRight Enter @set', 'volume=6', '6'],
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
  const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"][data-trigger-attached="true"]');
  await expect(fixture).toBeAttached();
  // The person finds the page loaded.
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
    } else if (step.startsWith('=')) {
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
}

/** A row's page, as the titles name it. */
const partOf = (query: Record<string, string>) => Object.entries(query).map(([name, value]) => (name === 'case' ? value : `${name}=${value}`)).join(' ');

/** A row's tag at a speed: a title that rc.2 has right in both modes covers what was there already (ADR 11). */
const tagOf = ([, , , , , inRc2]: Row, tag: string, pace: number, delay: number) => (inRc2?.split(' ').includes(`${pace}/${delay}`) ? '@coverage' : tag);

/** Declares a row's titles, one per speed: the milliseconds a step and each way. */
function define(row: Row, tag: string, speeds: number[][]): void {
  const [query, , steps, sent, , , own] = row;
  for (const [pace, delay] of (own?.split(' ').map((speed) => speed.split('/').map(Number)) ?? speeds) as [number, number][]) {
    test(`port: ${partOf(query)}: ${steps}: the form sends "${sent}": ${pace} ms a step, ${delay} ms each way`, { tag: tagOf(row, tag, pace, delay) }, async ({ page, mode }) => {
      await run(page, mode, row, pace, delay);
    });
  }
}

for (const row of rows) {
  const [query] = row;
  // WebAssembly's own first list takes about 100 ms to come, as in `popup.reopen.spec.ts`.
  define(row, '@coverage-wasm', query.case === 'select' || query.case === 'number-select' ? [[110, 50], [110, 100], [220, 100]] : query.own === 'true' ? [[15, 50], [15, 150], [30, 100]] : [[30, 50], [75, 100], [300, 100]]);
}

for (const row of presses) {
  define(row, '@coverage', [[60, 50], [60, 150], [120, 150], [200, 300]]);
}

for (const row of behind) {
  define(row, '@coverage-wasm', row[0].case === 'select' ? [[110, 50], [220, 100]] : [[30, 50], [75, 100]]);
}

for (const row of behindInRc2) {
  define(row, '@coverage', [[30, 50], [75, 100], [60, 150]]);
}

// The boxes load the hold behind their own script, on Server alone (ADR 04 Amendments 2026-12-25).
for (const row of rows.filter(([query]) => query.case === 'boxes' && query.cancel === 'true')) {
  const [query, , steps, sent] = row;
  test(`port: ${partOf(query)}: ${steps}: the form sends "${sent}": 30 ms a step, 50 ms each way, the held-submit script late`, { tag: tagOf(row, '@coverage-wasm', 30, 50) }, async ({ page, mode }) => {
    await page.route(/\/js\/chunks\/held-submit[^/]*[.]js$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      await route.continue();
    });
    await run(page, mode, row, 30, 50);
  });
}

// ADR 04 Amendments 2026-12-29, "another submit button behind a submission": the second took the place of the first.
for (const [pace, delay] of [[30, 50], [75, 100]] as const) {
  test(`port: number: End 7 and two submit buttons, one behind the other: the form sends both: ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/form-comparison?case=number`);
    const fixture = page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]');
    await expect(fixture).toBeAttached();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const buttons: string[] = [];
      (window as unknown as { buttons: string[] }).buttons = buttons;
      document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button data-testid="draft">Draft</button>');
      window.addEventListener('submit', ({ submitter }) => buttons.push(submitter!.textContent!));
    });
    const submits = await watchSubmits(page);
    if (circuit !== null) {
      circuit.oneWayMs = delay;
    }
    await page.getByTestId('input').focus();
    for (const step of [() => page.keyboard.press('End'), () => page.keyboard.press('7'), () => page.getByTestId('submit').click(), () => page.getByTestId('draft').click()]) {
      await step();
      await page.waitForTimeout(pace);
    }

    await expect.poll(submits).toEqual(['amount=57', 'amount=57']);
    expect(await page.evaluate(() => (window as unknown as { buttons: string[] }).buttons)).toEqual(['Submit', 'Draft']);
    await expect.poll(() => recorded(fixture, 'data-saved')).toEqual(['57', '57']);
  });
}

/** `End 7` in the number of the `form-comparison` page, whose submissions are recorded by their buttons. On Server C# has yet to answer. */
async function editNumber(page: Page, mode: RenderMode, query: string, delay = 100): Promise<() => Promise<string[]>> {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.goto(`/${mode}/form-comparison?${query}`);
  await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]')).toBeAttached();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const sent: string[] = [];
    (window as unknown as { sent: string[] }).sent = sent;
    document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button data-testid="draft">Draft</button>');
    document.addEventListener('submit', ({ target, submitter }) => sent.push(`${submitter?.textContent ?? 'no button'} ${String(new FormData(target as HTMLFormElement).get('amount'))}`));
  });
  if (circuit !== null) {
    circuit.oneWayMs = delay;
  }
  await page.getByTestId('input').focus();
  for (const key of ['End', '7']) {
    await page.keyboard.press(key);
  }
  return () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
}

test('port: number: End 7, the submit button and a submission the application asks for: the form sends both', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  const sent = await editNumber(page, mode, 'case=number');

  await page.getByTestId('submit').click();
  await page.evaluate(() => document.querySelector('form')!.requestSubmit());

  await expect.poll(sent).toEqual(['Submit 57', 'no button 57']);
});

// ADR 04 Amendments 2026-12-30, "a submission a waiting press makes": the draft waited as a press behind the plain button, and then went last.
test("port: number: End 7, the submit button, a plain button, the draft's and a submission the application asks for: the form sends them in this order", { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  const sent = await editNumber(page, mode, 'case=number', 400);

  for (const id of ['submit', 'plain', 'draft']) {
    await page.getByTestId(id).click();
  }
  await page.evaluate(() => document.querySelector('form')!.requestSubmit());

  await expect.poll(sent, { timeout: 10_000 }).toEqual(['Submit 57', 'Draft 57', 'no button 57']);
});

test('port: number: End 7 and two submit buttons, answered after five seconds: the form sends both', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  test.setTimeout(60_000);
  // Two round trips.
  const sent = await editNumber(page, mode, 'case=number', 1_600);

  await page.getByTestId('submit').click();
  await page.getByTestId('draft').click();

  await expect.poll(sent, { timeout: 20_000 }).toEqual(['Submit 57', 'Draft 57']);
});

// The browser focuses the control it refuses.
test('port: number: End 7, two submit buttons the browser refuses, and a text elsewhere: the text gets every letter', { tag: '@coverage' }, async ({ page, mode }) => {
  const sent = await editNumber(page, mode, 'case=number', 200);
  await page.evaluate(() => {
    document.querySelector('form')!.insertAdjacentHTML('beforeend', '<input required data-testid="empty">');
    document.body.insertAdjacentHTML('beforeend', '<input data-testid="elsewhere" style="position: fixed; top: 500px; left: 50px">');
  });

  await page.getByTestId('submit').click();
  await page.getByTestId('draft').click();
  await page.getByTestId('elsewhere').click();
  await page.keyboard.type('hello there', { delay: 80 });

  await expect(page.getByTestId('elsewhere')).toHaveValue('hello there');
  await expect(page.getByTestId('empty')).toHaveValue('');
  expect(await sent()).toEqual([]);
});

// Cypress and user-event make every event of a press, of which the trigger of a Select opens on the second.
test("port: number: End 7 Enter and a press a script makes as a whole on a Select's trigger: the list opens and stays", { tag: '@coverage' }, async ({ page, mode }) => {
  await editNumber(page, mode, 'case=number-select');
  await page.keyboard.press('Enter');

  await page.getByTestId('select').evaluate((trigger) => {
    const { left, top } = trigger.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, composed: true, detail: 1, clientX: left + 5, clientY: top + 5, pointerType: 'mouse', pointerId: 1, isPrimary: true, width: 1, height: 1, pressure: 0.5 };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      trigger.dispatchEvent(new (type.startsWith('mouse') ? MouseEvent : PointerEvent)(type, { ...init, buttons: type.endsWith('down') ? 1 : 0 }));
    }
  });

  await expect(page.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('option').first()).toBeVisible();
});

// ADR 04 Amendments 2026-12-29, "a submission asked for inside itself": a press the page holds and makes again comes before the timer of the first
// one on a busy computer. The page's clock stands still here instead.
test('port: number: a press on the submit button behind one that something stopped sends the number', { tag: '@coverage' }, async ({ page, mode }) => {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.clock.install();
  await page.goto(`/${mode}/form-comparison?case=number`);
  await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]')).toBeAttached();
  await page.waitForTimeout(300);
  const submits = await watchSubmits(page);
  await page.getByTestId('submit').evaluate((button) => button.addEventListener('click', (event) => event.preventDefault(), { once: true }));
  await page.getByTestId('input').focus();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  if (circuit !== null) {
    circuit.oneWayMs = 200;
  }
  await page.keyboard.press('End');
  await page.keyboard.press('7');
  await page.getByTestId('submit').click();
  await expect(page.locator('input[name="amount"]')).toHaveValue('57');
  await page.waitForTimeout(600);
  expect(await submits()).toEqual([]);

  await page.getByTestId('submit').click();

  await expect.poll(submits).toEqual(['amount=57']);
});
