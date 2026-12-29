import { type Locator } from '@playwright/test';
import { test, expect, delayCircuit, fixtureUrl, Fixture, holdCircuit, type Page, type RenderMode } from './helpers';

// docs/components/input.md: Input is Field.Control under another name (INP-STR-04), so its rows run on the field suite at
// L2 over both parts. The browser clauses the document names: INP-API-07 (the already-focused autofocus control, the
// prerendered `field-autofocus` page with an Input) and INP-API-08 (the browser's own constraints on an Input in a
// field), plus the page ADR 13 §1 asks for, `input-showcase`, with an Input outside any field.

declare global {
  interface Window {
    valueWrites: string[];
  }
}

// Installed before the page's scripts: every value a script writes to the `bound` case's control (the form module's writes;
// typing goes through no setter).
function recordValueWrites(): void {
  window.valueWrites = [];
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  Object.defineProperty(HTMLInputElement.prototype, 'value', {
    configurable: true,
    enumerable: descriptor.enumerable === true,
    get(this: HTMLInputElement) {
      return descriptor.get!.call(this);
    },
    set(this: HTMLInputElement, value: string) {
      if (this.closest('[data-case="bound"]')) {
        window.valueWrites.push(String(value));
      }
      descriptor.set!.call(this, value);
    },
  });
}

async function gotoInput(page: Page, mode: RenderMode, name: string, query = ''): Promise<Locator> {
  await page.goto(`${fixtureUrl(mode, name)}${query}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.container(name));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  return fixture;
}

test.describe('Input', () => {
  test('should sync focused state when autoFocus is used with SSR', async ({ page, mode }) => {
    const html = await (await page.request.get(`${fixtureUrl(mode, 'field-autofocus')}?control=input`)).text();
    expect(html).toMatch(/<input[^>]*autofocus/);

    const fixture = await gotoInput(page, mode, 'field-autofocus', '?control=input');
    const control = fixture.locator('[data-testid="control"]');

    await expect(control).toBeFocused();
    await expect(fixture.locator('[data-testid="root"]')).toHaveAttribute('data-focused', '');
    await expect(control).toHaveAttribute('data-focused', '');
  });

  test('should mark field as invalid for other errors (e.g., typeMismatch) even if not dirty', async ({ page, mode }) => {
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const control = fixture.locator('[data-case="field"] [data-testid="control"]');

    await control.focus();
    await control.blur();

    await expect(control).toHaveAttribute('data-invalid', '');
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await expect(fixture.locator('[data-case="field"] [data-testid="root"]')).toHaveAttribute('data-invalid', '');
  });

  // FLD-API-15 and ADR 04 Amendments 2026-11-18 decision 6, widened to the `form` module (Amendments 2026-12-01): C#'s
  // echo of the "a" keystroke is held while the user types "b"; once released, the stale echo is not written over "ab".
  // Server-only bug (the echo crosses the circuit); on WebAssembly the update applies inside the report's dispatch.
  test('port: keeps a keystroke typed while the echo of the previous one is held', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await page.addInitScript(recordValueWrites);
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnControlReport') && text.includes('\\"value\\":\\"a\\"'),
      // The module's `update` carrying the consumer's value "a", its JSON escaped as `\u0022` inside the invocation.
      from: (text) => text.includes('BeginInvokeJS') && text.includes('\\u0022value\\u0022:\\u0022a\\u0022'),
    });
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const scope = fixture.locator('[data-case="bound"]');
    const control = scope.locator('[data-testid="control"]');
    // The renderer's own write of the first render is not the module's.
    await page.evaluate(() => {
      window.valueWrites = [];
    });

    hold.arm();
    await control.pressSequentially('a');
    await expect(scope).toHaveAttribute('data-value', 'a');
    if (mode === 'server') {
      await hold.opened();
    }
    await control.pressSequentially('b');
    if (mode === 'server') {
      await hold.release();
    }

    await expect(scope).toHaveAttribute('data-value', 'ab');
    await expect(control).toHaveValue('ab');
    expect(await page.evaluate(() => window.valueWrites)).toEqual([]);
  });

  // FLD-API-15 under the revision rule (as above): typing at 40 ms a key over a 75 ms one-way circuit keeps every keystroke
  // in the element and in the bound value. C#'s echo of a keystroke comes back about 300 ms after it (the report, the render
  // batch, its acknowledgement and the update), so the typing outlasts several echoes.
  test('port: keeps every keystroke of fast typing into a bound Input over a slow circuit', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await delayCircuit(page, 75);
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const scope = fixture.locator('[data-case="bound"]');
    const control = scope.locator('[data-testid="control"]');

    await control.pressSequentially('abcdefghijklmnopqrstuvwxyz', { delay: 40 });

    await expect(scope).toHaveAttribute('data-value', 'abcdefghijklmnopqrstuvwxyz');
    await expect(control).toHaveValue('abcdefghijklmnopqrstuvwxyz');
  });

  // FLD-API-15 (the review of the scenario suite, 2026-12-16): a consumer that normalizes the text answers every key with
  // another value than the typed one. The answer to an earlier key took the ones typed since out of the input.
  test('port: keeps every letter typed into an Input whose consumer changes the text', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await delayCircuit(page, 100);
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const scope = fixture.locator('[data-case="normalized"]');
    const control = scope.locator('[data-testid="control"]');

    await control.pressSequentially('the 4 quick brown foxes', { delay: 120 });

    await expect(scope).toHaveAttribute('data-value', 'THEQUICKBROWNFOXES');
    await expect(control).toHaveValue('THEQUICKBROWNFOXES');
  });

  // The same answers come under the caret, which a browser moves to the end with every value a script writes.
  test('port: letters typed in the middle of a text the consumer changes stay there', async ({ page, mode }) => {
    await delayCircuit(page, 100);
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const scope = fixture.locator('[data-case="normalized"]');
    const control = scope.locator('[data-testid="control"]');
    await control.pressSequentially('abef');
    await expect(control).toHaveValue('ABEF');

    await control.press('ArrowLeft');
    await control.press('ArrowLeft');
    // Slower than the round trip, so every letter meets the answer to the one before.
    await control.pressSequentially('c4d', { delay: 600 });

    await expect(scope).toHaveAttribute('data-value', 'ABCDEF');
    await expect(control).toHaveValue('ABCDEF');
  });

  // INP-STR-03, INP-FRM-07 (the port's title): outside a field the Input reports its changes and renders no field state.
  test('reports value changes outside a field', async ({ page, mode }) => {
    const fixture = await gotoInput(page, mode, 'input-showcase');
    const scope = fixture.locator('[data-case="standalone"]');
    const input = scope.locator('[data-testid="input"]');

    await input.pressSequentially('ab');

    await expect(scope).toHaveAttribute('data-values', 'a,ab');
    await expect(input).toHaveValue('ab');
    await expect(input).not.toHaveAttribute('data-dirty');
    await expect(input).not.toHaveAttribute('data-filled');
  });
});
