import { test, expect, type Page, type RenderMode } from './helpers';
import { Fixture } from './helpers/navigation';
import { delayCircuit } from './helpers/circuit';

// ADR 01's rows for the input role's C#-origin consumer vetoes (NUM-KEY-11, NUM-EVT-14; ADR 04 Amendments 2026-11-18,
// NumberField point 1 (a), the `input-key` and `input-blur` points, fallback run) and for the paste's text after C#'s
// parse (NUM-EVT-16), on the `number-field-input` fixture, Server then WebAssembly (issue 277, 6b; decision 8 of the M6
// plan). A consumer onkeydown or onblur that calls PreventPartHandler() runs inside the decision on WebAssembly, so the
// key does not step and the blur is not the field's; on Server the decision falls back to run, and since 2026-12-01 (audit
// finding F9) C# applies nothing for the report, as Blazor's dispatch brought the veto first. An oninput veto is honoured
// on WebAssembly and late on Server. Figures: the median of 5 fresh renders per delay, Server under 0, 50 and 150 ms one-way,
// WebAssembly once, in the page's clock (a capture listener and a mutation observer); each is a test annotation and a
// `[figure]` log line.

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

// Audit finding F9 (2026-12-01): on Server Blazor's dispatch of the keydown (document, bubble, registered before the module's
// listener there) and of the blur (document, capture) reaches C# before the module's report on the one circuit, so C#
// holds the consumer's verdict when the report arrives and applies nothing. Each title ends with an edit the fixture does
// not veto, whose report follows the vetoed one, so the absence of the step or the commit is read after it was handled.
test('port: a C# consumer veto of the keydown keeps ArrowUp from stepping (NUM-KEY-11)', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  const { fixture, input } = await gotoInput(page, mode, 'veto');

  await page.keyboard.press('ArrowUp');

  await expect(fixture).toHaveAttribute('data-vetoes', '1');
  await input.fill('8');
  await expect(fixture).toHaveAttribute('data-changes', '8/input-change');
  await expect(input).toHaveValue('8');
});

// ADR 21 Amendments 2026-12-30, "a second copy takes no word of the application's": with 400 ms each way the first key has no answer yet as the
// second is pressed, so its report goes again. The copy took the veto of the second key, which then stepped.
test('port: a C# consumer veto of a second arrow key pressed before the answer to the first holds too (NUM-KEY-11)', { tag: '@coverage' }, async ({ page, mode }) => {
  if (mode === 'server') {
    await delayCircuit(page, 400);
  }
  const { fixture, input } = await gotoInput(page, mode, 'veto');

  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(600);
  await page.keyboard.press('ArrowUp');

  await expect(fixture).toHaveAttribute('data-vetoes', '2');
  await input.fill('8');
  await expect(fixture).toHaveAttribute('data-changes', '8/input-change');
  await expect(input).toHaveValue('8');
});

// Blazor tells C# of each key at once, and what a key does waits behind a submission that waits. C# kept the application's word on the last key
// alone, so the second step was made (2026-12-30).
test('port: a C# consumer veto of two arrow keys pressed behind a submission that waits holds for both (NUM-KEY-11)', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  if (mode === 'server') {
    await delayCircuit(page, 200);
  }
  const { fixture, input } = await gotoInput(page, mode, 'veto');
  await page.evaluate(() => {
    const form = Object.assign(document.createElement('form'), { id: 'around' });
    form.append(Object.assign(document.createElement('button'), { textContent: 'Go' }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      form.dataset.submits = String(Number(form.dataset.submits ?? 0) + 1);
    });
    document.body.append(form);
    for (const field of document.querySelectorAll('[data-fixture="number-field-input"] input')) {
      field.setAttribute('form', form.id);
    }
  });
  await input.fill('7');

  for (const key of ['Enter', 'ArrowUp', 'ArrowUp']) {
    await page.keyboard.press(key);
  }

  await expect(page.locator('#around')).toHaveAttribute('data-submits', '1');
  await expect(fixture).toHaveAttribute('data-vetoes', '3');
  await input.fill('9');
  await expect(fixture).toHaveAttribute('data-changes', '7/input-change 9/input-change');
  await expect(input).toHaveValue('9');
});

test('port: a C# consumer veto of the blur keeps it from committing (NUM-EVT-14)', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
  const { fixture, input } = await gotoInput(page, mode, 'veto');
  await input.fill('7');
  await expect(fixture).toHaveAttribute('data-changes', '7/input-change');

  await input.blur();

  await expect(fixture).toHaveAttribute('data-vetoes', '1');
  await input.fill('8');
  await expect(fixture).toHaveAttribute('data-changes', '7/input-change 8/input-change');
  await expect(fixture).toHaveAttribute('data-commits', '');
});

// Audit finding F11 (2026-12-01): React's controlled input puts its text back after a change its consumer vetoed with
// preventBaseUIHandler(). On WebAssembly the `input-change` decision runs the C# consumer inside the dispatch, and the
// module put nothing back. On Server the module's report precedes Blazor's dispatch of the same input event, so the veto
// lands after the edit was applied (ADR 01's consumer-veto row).
// Red on WebAssembly (the base put nothing back); the Server run pins the late veto of ADR 01's row, so it is coverage there.
test('port: a C# consumer veto of an edit keeps the text on WebAssembly and is late on Server (F11, NUM-EVT-14)', { tag: '@coverage-server' }, async ({ page, mode }) => {
  const { fixture, input } = await gotoInput(page, mode, 'veto-input');
  await page.keyboard.press('End');

  await page.keyboard.type('7');

  await expect(fixture).toHaveAttribute('data-vetoes', '1');
  await expect(input).toHaveValue(mode === 'wasm' ? '5' : '57');
  await expect(fixture).toHaveAttribute('data-changes', mode === 'wasm' ? '' : '57/input-change');
});

const figure = (name: string, times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b);
  return `${name} median ${sorted[2]!.toFixed(0)} ms (${sorted.map((t) => t.toFixed(0)).join(', ')})`;
};

for (const act of ['keydown', 'blur', 'paste'] as const) {
  for (const delay of [0, 50, 150]) {
    const id = act === 'keydown' ? 'NUM-KEY-11' : act === 'blur' ? 'NUM-EVT-14' : 'NUM-EVT-16';
    test(`port: the ${act} timings at ${delay} ms one-way (${id}, ADR 01)`, async ({ page, mode }) => {
      test.skip(mode === 'wasm' && delay !== 0, 'No circuit to delay on WebAssembly');
      if (mode === 'server' && delay > 0) {
        await delayCircuit(page, delay);
      }

      const vetoes: number[] = [];
      const acts: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        const { fixture, input } = await gotoInput(page, mode, act === 'paste' ? 'basic' : 'veto');
        if (act === 'blur') {
          await input.fill('7');
          await expect(fixture).toHaveAttribute('data-changes', '7/input-change');
        }
        await page.evaluate((eventType) => {
          const record = { t0: -1, veto: -1, act: -1 };
          (window as unknown as { actFigure: typeof record }).actFigure = record;
          const root = document.querySelector('[data-fixture="number-field-input"][data-interactive="true"]')!;
          const input = root.querySelector('input[type="text"]') as HTMLInputElement;
          const started = () => {
            if (record.t0 < 0) {
              record.t0 = performance.now();
            }
          };
          document.addEventListener(eventType === 'blur' ? 'focusout' : eventType, started, true);
          new MutationObserver(() => {
            if (record.t0 < 0) {
              return;
            }
            if (record.veto < 0 && root.getAttribute('data-vetoes') === '1') {
              record.veto = performance.now();
            }
            const acted = eventType === 'keydown' ? (root.getAttribute('data-changes') ?? '') !== ''
              : eventType === 'blur' ? (root.getAttribute('data-commits') ?? '') !== ''
              : input.value === '42';
            if (record.act < 0 && acted) {
              record.act = performance.now();
            }
          }).observe(root, { attributes: true, subtree: true, characterData: true });
          // The module writes the input's value as a property, which no mutation reports: an own setter on the input
          // records the write of the parsed text.
          if (eventType === 'paste') {
            const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
            Object.defineProperty(input, 'value', {
              configurable: true,
              get() {
                return native.get!.call(this);
              },
              set(next: string) {
                native.set!.call(this, next);
                if (record.t0 >= 0 && record.act < 0 && next === '42') {
                  record.act = performance.now();
                }
              },
            });
          }
        }, act);
        // Audit finding F9 (2026-12-01): the veto holds on both modes, so neither the step nor the commit happens; the
        // figure is the veto's landing.
        if (act === 'keydown') {
          await page.keyboard.press('ArrowUp');
          await expect(fixture).toHaveAttribute('data-vetoes', '1');
        } else if (act === 'blur') {
          await input.blur();
          await expect(fixture).toHaveAttribute('data-vetoes', '1');
        } else {
          await input.evaluate((element: HTMLInputElement) => {
            element.select();
            const data = new DataTransfer();
            data.setData('text/plain', '42');
            element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
          });
          await expect(input).toHaveValue('42');
        }
        if (act === 'paste') {
          await expect.poll(() => page.evaluate(() => (window as unknown as { actFigure: { act: number } }).actFigure.act)).toBeGreaterThan(0);
        }
        const record = await page.evaluate(() => (window as unknown as { actFigure: { t0: number; veto: number; act: number } }).actFigure);
        if (act !== 'paste') {
          vetoes.push(record.veto - record.t0);
        } else {
          acts.push(record.act - record.t0);
        }
      }

      const parts = act !== 'paste' ? [figure('veto', vetoes)] : [figure('text', acts)];
      const description = `${id} ${mode} ${delay} ms: ${parts.join('; ')}`;
      test.info().annotations.push({ type: 'figure', description });
      console.log(`[figure] ${description}`);
    });
  }
}
