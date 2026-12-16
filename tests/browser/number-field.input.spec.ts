import { type Browser } from '@playwright/test';
import { test, expect, type Page, type RenderMode } from './helpers';
import { Fixture } from './helpers/navigation';
import { delayCircuit } from './helpers/circuit';

// The input role's [L4] rows with real keys and a real wheel (issue 277, 6b; NUM-KEY-01, 02, 07, 09, 10; NUM-PTR-07):
// NumberFieldInput.test.tsx's and NumberFieldRoot.test.tsx's titles on the `number-field-input` fixture, Server then
// WebAssembly. The `number-field` module gates and prevents in the dispatch; C# steps and answers the text.

async function gotoInput(page: Page, mode: RenderMode, inputCase: string) {
  await page.goto(`/${mode}/number-field-input?case=${inputCase}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.interactive('number-field-input'));
  // The circuit may take longer than the expect timeout to become interactive under load (PR 308's run 44452252075).
  await fixture.waitFor({ state: 'attached' });
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  const input = fixture.getByRole('textbox');
  await input.focus();
  return { fixture, input };
}

test('should not allow non-numeric characters on keydown', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'empty');

  await page.keyboard.press('a');

  await expect(input).toHaveValue('');
});

test('should increment on keydown ArrowUp', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'basic');

  await page.keyboard.press('ArrowUp');

  await expect(input).toHaveValue('1');
});

test('should decrement on keydown ArrowDown', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'basic');

  await page.keyboard.press('ArrowDown');

  await expect(input).toHaveValue('-1');
});

test('should set the value to min on keydown Home', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'bounds');

  await page.keyboard.press('Home');

  await expect(input).toHaveValue('-10');
});

test('should set the value to max on keydown End', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'bounds');

  await page.keyboard.press('End');

  await expect(input).toHaveValue('10');
});

// Base UI dispatches keydowns and a change; here the keys are typed, so the browser inserts what the gate lets through.
test('applies locale-aware decimal/group gating (de-DE)', async ({ page, mode }) => {
  const { input } = await gotoInput(page, mode, 'de');

  await page.keyboard.type('1,');
  await expect(input).toHaveValue('1,');

  await page.keyboard.press(',');
  await expect(input).toHaveValue('1,');

  await page.keyboard.type('..');
  await expect(input).toHaveValue('1,..');
});

test('should allow the user to scrub the input value with the mouse wheel', async ({ page, mode }) => {
  const { fixture, input } = await gotoInput(page, mode, 'wheel');
  const box = (await input.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  await page.mouse.wheel(0, 10);
  await expect(input).toHaveValue('4');

  await page.mouse.wheel(0, -10);
  await expect(input).toHaveValue('5');
  await expect(fixture).toHaveAttribute('data-changes', '4/wheel 5/wheel');
});

// ADR 01's rows for NUM-KEY-01 and NUM-PTR-07 (decision 8 of the M6 plan): Base UI commits a key or wheel step inside the
// event; here the module prevents in the dispatch and C# commits a leg later. From the keydown or wheel to the commit's
// record (`data-commits`), in the page's clock; the median of 5 fresh renders per delay, Server under 0, 50 and 150 ms
// one-way, WebAssembly once. Each figure is a test annotation and a `[figure]` log line.
for (const [label, act] of [
  ['ArrowUp', async (page: Page) => page.keyboard.press('ArrowUp')],
  ['wheel', async (page: Page) => page.mouse.wheel(0, -10)],
] as const) {
  for (const delay of [0, 50, 150]) {
    test(`port: the ${label} step's commit timing at ${delay} ms one-way (ADR 01, NUM-${label === 'wheel' ? 'PTR-07' : 'KEY-01'})`, async ({ page, mode }) => {
      test.skip(mode === 'wasm' && delay !== 0, 'No circuit to delay on WebAssembly');
      if (mode === 'server' && delay > 0) {
        await delayCircuit(page, delay);
      }

      const times: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        const { fixture, input } = await gotoInput(page, mode, 'wheel');
        const box = (await input.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.evaluate((eventType) => {
          const record = { t0: -1, t1: -1 };
          (window as unknown as { stepFigure: typeof record }).stepFigure = record;
          const root = document.querySelector('[data-fixture="number-field-input"][data-interactive="true"]')!;
          document.addEventListener(eventType, () => {
            if (record.t0 < 0) {
              record.t0 = performance.now();
            }
          }, true);
          new MutationObserver(() => {
            if (record.t0 >= 0 && record.t1 < 0 && (root.getAttribute('data-commits') ?? '') !== '') {
              record.t1 = performance.now();
            }
          }).observe(root, { attributes: true });
        }, label === 'wheel' ? 'wheel' : 'keydown');
        await act(page);
        await expect(fixture).toHaveAttribute('data-commits', /^6\//);
        const record = await page.evaluate(() => (window as unknown as { stepFigure: { t0: number; t1: number } }).stepFigure);
        times.push(record.t1 - record.t0);
      }

      const sorted = [...times].sort((a, b) => a - b);
      const description = `NUM-${label === 'wheel' ? 'PTR-07' : 'KEY-01'} ${mode} ${delay} ms: commit median ${sorted[2]!.toFixed(0)} ms (${sorted.map((t) => t.toFixed(0)).join(', ')})`;
      test.info().annotations.push({ type: 'figure', description });
      console.log(`[figure] ${description}`);
    });
  }
}

// Audit finding F8 (2026-12-01): in a vertical toolbar ArrowUp and ArrowDown are the toolbar's navigation keys too. Base UI's
// input stops the key before the toolbar's handler (NumberFieldInput.tsx:377-379); here the toolbar's composite listens on
// its element, below the module's listener on the document, so it moved the focus and prevented the key first. The
// `number-field-toolbar` fixture's vertical cases end with a toolbar button after the field.
async function gotoToolbar(page: Page, mode: RenderMode, toolbarCase: string) {
  await page.goto(`/${mode}/number-field-toolbar?case=${toolbarCase}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  const container = page.locator(Fixture.interactive('number-field-toolbar'));
  // The circuit may take longer than the expect timeout to become interactive under load (PR 308's run 44452252075).
  await container.waitFor({ state: 'attached' });
  await expect(container).toHaveAttribute('data-attached', 'true');
  const input = container.getByRole('textbox');
  await input.focus();
  // The caret at the end, where a vertical toolbar's ArrowDown leaves a plain input.
  await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(element.value.length, element.value.length));
  return { container, input };
}

test('port: in a vertical toolbar ArrowDown with the caret at the end steps the value and keeps the focus (F8, NUM-KEY-01)', async ({ page, mode }) => {
  const { container, input } = await gotoToolbar(page, mode, 'vertical');

  await page.keyboard.press('ArrowDown');

  await expect(container).toHaveAttribute('data-changes', '4/keyboard');
  await expect(input).toHaveValue('4');
  await expect(input).toBeFocused();
});

// TLB-KEY-13 in the same toolbar: a disabled toolbar input prevents the key before the number field sees it, so the number
// field does not take it and the toolbar navigates, as Base UI's input returns before stopping the key.
test('port: in a vertical toolbar a disabled number field input lets ArrowDown navigate (F8, TLB-KEY-13)', { tag: '@coverage' }, async ({ page, mode }) => {
  const { container, input } = await gotoToolbar(page, mode, 'vertical-disabled');

  await page.keyboard.press('ArrowDown');

  await expect(container.getByTestId('after')).toBeFocused();
  await expect(input).toHaveValue('5');
  await expect(container).toHaveAttribute('data-changes', '');
});

// The audit's NUM F3 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)", shared-utilities.md
// §10 item 14): Base UI's `locale` left undefined is the browser's default locale on both modes (NUM-API-12). A root with no
// Culture formats and parses under the culture of the browser's Intl default locale, which the scoped BrowserCulture service
// reads once per circuit or runtime; the fixture host's own culture is not German. The worker's shared context has the
// default locale, so each title opens a context of its own with `locale` set. `@coverage-wasm`: the defect was Server's; on
// WebAssembly the runtime's culture was the browser's language already.
async function gotoInLocale(browser: Browser, locale: string, mode: RenderMode, inputCase: string, delayMs = 0) {
  const baseURL = test.info().project.use.baseURL;
  const context = await browser.newContext({ locale, ...(baseURL ? { baseURL } : {}) });
  const page = await context.newPage();
  if (mode === 'server' && delayMs > 0) {
    await delayCircuit(page, delayMs);
  }
  const { fixture, input } = await gotoInput(page, mode, inputCase);
  return { context, page, fixture, input };
}

test('port: a number field without a Culture formats and steps under the browser\'s locale on both modes (NUM-API-12)', { tag: '@coverage-wasm' }, async ({ browser, mode }) => {
  const { context, page, input } = await gotoInLocale(browser, 'de-DE', mode, 'default-culture');
  try {
    await expect(input).toHaveValue('1.234,5');

    await page.keyboard.press('ArrowUp');

    await expect(input).toHaveValue('1.235,5');
  } finally {
    await context.close();
  }
});

// On Server the locale is read after the first interactive render and arrives two round trips later (150 ms each way here);
// a typed text stays as typed whenever it lands (the L2 title "a text typed before the browser's locale arrives stays as
// typed" orders the two), and the blur formats it under the locale.
test('port: under a 150 ms one-way delay a typed number stays as typed, and its blur formats it under the browser\'s locale (NUM-API-12)', { tag: '@coverage-wasm' }, async ({ browser, mode }) => {
  const { context, page, fixture, input } = await gotoInLocale(browser, 'de-DE', mode, 'default-culture', 150);
  try {
    await input.selectText();
    await page.keyboard.type('98765');
    await expect(fixture).toHaveAttribute('data-changes', /(^| )98765\/input-change$/);
    await expect(input).toHaveValue('98765');

    await input.blur();

    await expect(input).toHaveValue('98.765');
  } finally {
    await context.close();
  }
});

// NUM-EVT-15 (the browser review of 2026-12-16): React's onChange fires once for a composed text, whatever `input` follows.
const gotoComposition = async (page: Page, mode: RenderMode) => {
  await page.goto(`/${mode}/number-field-latency?value=1`, { waitUntil: 'commit' });
  const fixture = page.locator(Fixture.interactive('number-field-latency'));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  const input = fixture.getByTestId('input');
  await input.focus();
  return { fixture, input };
};

// Firefox sends the composition's last `input` after `compositionend`. Playwright composes text with events of its own in
// Chromium alone, so the title dispatches Firefox's order in every engine.
test('port: a composed text is reported once when an input event follows compositionend', async ({ page, mode }) => {
  const { fixture, input } = await gotoComposition(page, mode);

  for (const digit of ['2', '3']) {
    await input.evaluate((element, data) => {
      const field = element as HTMLInputElement;
      const typed = { bubbles: true, inputType: 'insertCompositionText', data };
      field.setSelectionRange(field.value.length, field.value.length);
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      field.dispatchEvent(new InputEvent('beforeinput', { ...typed, cancelable: true }));
      field.value += data;
      field.dispatchEvent(new InputEvent('input', { ...typed, isComposing: true }));
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data }));
      field.dispatchEvent(new InputEvent('input', typed));
    }, digit);
  }
  await page.getByTestId('after').focus();

  await expect(fixture).toHaveAttribute('data-commits', '123/input-blur');
  await expect(fixture).toHaveAttribute('data-changes', '12/input-change 123/input-change');
});

// Playwright's Firefox fills a field with a composition that has no `input` in it, then one `input` after `compositionend`.
test('port: a text an input method commits in one step is reported once', { tag: '@coverage' }, async ({ page, mode }) => {
  const { fixture, input } = await gotoComposition(page, mode);

  await input.fill('12');
  await page.getByTestId('after').focus();

  await expect(fixture).toHaveAttribute('data-commits', '12/input-blur');
  await expect(fixture).toHaveAttribute('data-changes', '12/input-change');
});
