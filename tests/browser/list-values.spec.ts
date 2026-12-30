/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { type Browser, type BrowserContext, type Locator } from '@playwright/test';
import { delayCircuit, expect, gotoFixture, test, type Page, type RenderMode } from './helpers';
import { gotoPopupFixture } from './suites/popupFixture';

// M5 track 4 (issue 162): the shared list value layer's L4 titles on its test-only fixtures (`list-values-*`), both render
// modes unless a title is about one. Select, Combobox, Autocomplete and Menu's filter mode re-run the family rows on their
// own parts (ADR 13 Amendments 2026-10-22).

test.describe('form-participation input', () => {
  // Design point 4 of M5 track 4 (settled by the orchestrator 2026-11-04): the form module's control role with ReportAutofill
  // on the test-only host `list-values-hidden-input`. The autofill is the browser's: the page sets the value and dispatches
  // `change`, as an autofill does.
  async function autofill(page: Page, text: string): Promise<void> {
    await page.getByTestId('hidden-input').evaluate((element, value) => {
      (element as HTMLInputElement).value = value;
      element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    }, text);
  }

  test('port: reports an autofilled text once and keeps the committed value when the root rejects it', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'list-values-hidden-input', { reject: 1 });
    const hidden = page.getByTestId('hidden-input');
    await expect(hidden).toHaveValue('apple');

    await autofill(page, 'Banana');

    await expect(fixture).toHaveAttribute('data-autofills', 'Banana');
    await expect(hidden).toHaveValue('apple');
    await expect(fixture).toHaveAttribute('data-committed', 'apple');
  });

  test('port: writes the matched value the root commits', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'list-values-hidden-input');
    const hidden = page.getByTestId('hidden-input');

    await autofill(page, 'Banana');

    await expect(fixture).toHaveAttribute('data-committed', 'banana');
    await expect(hidden).toHaveValue('banana');
    await expect(fixture).toHaveAttribute('data-autofills', 'Banana');
  });

  // ADR 01's relaxation row "SEL-FRM-18, CMB-EVT-11 (the autofill of a list root's hidden input matched to an item)"
  // (added 2026-11-04): the match is C#'s. On WebAssembly the report runs it synchronously, so the matched value is in the input when the change's
  // dispatch returns; on Server it lands a round trip later (the circuit delayed 75 ms each way here), and until then the
  // input holds the committed value the module put back inside the dispatch. A MutationObserver records when
  // data-committed changes (ADR 06 §2's recorded marker).
  test('port: the autofill match lands inside the change dispatch on WebAssembly and a round trip later on Server, where the input keeps the committed value until then', async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 75);
    }
    const fixture = await gotoPopupFixture(page, mode, 'list-values-hidden-input');
    const timing = await page.evaluate(() => new Promise<{ restored: string; elapsed: number }>((resolve) => {
      const container = document.querySelector('[data-fixture="list-values-hidden-input"]')!;
      const element = document.querySelector('[data-testid="hidden-input"]') as HTMLInputElement;
      let start = 0;
      let restored = '';
      new MutationObserver(() => {
        if (container.getAttribute('data-committed') === 'banana') {
          resolve({ restored, elapsed: performance.now() - start });
        }
      }).observe(container, { attributes: true, attributeFilter: ['data-committed'] });
      element.value = 'Banana';
      start = performance.now();
      element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      restored = element.value;
    }));
    test.info().annotations.push({ type: 'autofill match', description: `${mode}: ${Math.round(timing.elapsed)} ms after the change` });

    if (mode === 'server') {
      expect(timing.restored).toBe('apple');
      expect(timing.elapsed).toBeGreaterThan(150);
    } else {
      expect(timing.restored).toBe('banana');
    }
    await expect(fixture).toHaveAttribute('data-committed', 'banana');
  });
});

test.describe('item indicator', () => {
  // RND-DOM-52, RND-ANI-03 (SelectItemIndicator.test.tsx; the family is incidental, ADR 13 Amendments 2026-10-22): the
  // test-only indicator over ItemIndicatorBehavior, kept mounted, with a 150 ms keyframe exit on `list-values-indicator`.
  test('settles out of its transition state after the item is deselected', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'list-values-indicator', { animations: 1 });
    const indicator = page.getByTestId('indicator');
    await expect(indicator).toHaveAttribute('data-selected');
    // The exit's animationstart, recorded with the ending style the indicator carried then (ADR 06 §2's recorded marker).
    await indicator.evaluate((element) => {
      const starts: boolean[] = [];
      (window as unknown as { indicatorExits: boolean[] }).indicatorExits = starts;
      element.addEventListener('animationstart', () => starts.push(element.hasAttribute('data-ending-style')));
    });

    await page.locator('[data-select="b"]').click();

    await expect(indicator).not.toHaveAttribute('data-selected');
    await expect.poll(() => page.evaluate(() => (window as unknown as { indicatorExits: boolean[] }).indicatorExits)).toEqual([true]);
    // A kept-mounted indicator must not be left advertising an exit transition once the deselection has finished.
    await expect(indicator).not.toHaveAttribute('data-ending-style');
    await expect(indicator).toHaveCount(1);
  });

  test('preserves the kept-mounted element across selection changes', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'list-values-indicator', { animations: 1 });
    const indicator = page.getByTestId('indicator');
    const element = await indicator.elementHandle();
    const same = () => element!.evaluate((node) => node === document.querySelector('[data-testid="indicator"]'));

    await page.locator('[data-select="b"]').click();
    await expect(indicator).not.toHaveAttribute('data-selected');
    expect(await same()).toBe(true);
    await expect(indicator).not.toHaveAttribute('data-ending-style');

    await page.locator('[data-select="a"]').click();
    await expect(indicator).toHaveAttribute('data-selected');
    expect(await same()).toBe(true);
  });
});

test.describe('collation', () => {
  // UTL-I18N-09..11 and ADR 01 decision 2's notes of 2026-11-04 and 2026-12-01: the L1 collation table
  // (tests/Iodine.Headless.Blazor.Tests/ListValues/Data/collation-table.json) run by the collator filter in the page's runtime, as
  // `contains,startsWith,endsWith`. The expected answers are the table's, Intl.Collator's.
  //
  // Restated 2026-11-19 (M6 track 6, issue 277; design point 5 (a), granted by the orchestrator 2026-11-18; the M6 plan's
  // decision 11 (a), chosen by the user 2026-11-18): the fixture host loads all globalization data
  // (BlazorWebAssemblyLoadAllGlobalizationData, for NumberField's cultures), so tr-TR and ja-JP are predefined on WebAssembly
  // too and every row holds on both modes. The `loaded` filter and the title "port: on WebAssembly a culture outside the
  // loaded ICU data compares under the root collation" are gone with the EFIGS-only data they described; the root-collation
  // fallback of a culture outside an application's loaded data stays a consumer fact in ADR 01.
  //
  // Restated 2026-12-01 (the audit's AUT F2 and F6): every row of the table, read here and embedded in the fixture, instead
  // of a subset of nine copied by hand, so the search-collation and symbol rows run on WebAssembly's ICU too. The rows marked
  // `search` need CLDR's search collation, which WebAssembly's ICU data does not have (dotnet/icu's wasm filter keeps only
  // the `default`, `standard` and `private-kana` collations; ADR 01 decision 2's note of 2026-12-01): on WebAssembly they are
  // the second title's, and the first asserts every other row. The fixture's `data-search-collation` pins that profile per
  // mode, so a runtime that ships the search collations turns the titles red.
  interface CollationRow { locale: string; text: string; query: string; contains: boolean; startsWith: boolean; endsWith: boolean; search: boolean }
  const table = JSON.parse(readFileSync(new URL('../Iodine.Headless.Blazor.Tests/ListValues/Data/collation-table.json', import.meta.url), 'utf8')) as { rows: CollationRow[] };
  const key = (row: CollationRow): string => `${row.locale}|${row.text}|${row.query}`;
  const intl = (row: CollationRow): string => `${row.contains},${row.startsWith},${row.endsWith}`;

  async function answers(page: Page, mode: RenderMode): Promise<{ search: string | null; filter: Record<string, string>; standard: Record<string, string> }> {
    const fixture = await gotoFixture(page, mode, 'list-values-collation');
    await expect(fixture).toHaveAttribute('data-rows', String(table.rows.length));
    test.info().annotations.push({ type: 'globalization', description: (await fixture.getAttribute('data-globalization')) ?? '' });
    const rows = await fixture.locator('[data-row]').evaluateAll((elements) =>
      elements.map((element) => [element.getAttribute('data-row')!, element.textContent ?? '', element.getAttribute('data-standard') ?? ''] as const));
    return {
      search: await fixture.getAttribute('data-search-collation'),
      filter: Object.fromEntries(rows.map(([row, answer]) => [row, answer])),
      standard: Object.fromEntries(rows.map(([row, , standard]) => [row, standard])),
    };
  }

  test('port: the collator filter answers the collation table on both modes for every culture the runtime has data for', async ({ page, mode }) => {
    const { search, filter } = await answers(page, mode);
    expect(search).toBe(mode === 'server' ? 'present' : 'absent');

    const asserted = table.rows.filter((row) => search === 'present' || !row.search);
    expect(Object.fromEntries(asserted.map((row) => [key(row), filter[key(row)]]))).toEqual(Object.fromEntries(asserted.map((row) => [key(row), intl(row)])));
  });

  // `@coverage`: it pins the runtime's profile, which the old comparer had too (the standard collation on WebAssembly).
  test('port: on WebAssembly, whose ICU data has no search collations, a row that needs one compares under the culture\'s standard collation', { tag: '@coverage' }, async ({ page, mode }) => {
    test.skip(mode !== 'wasm', 'Server runs CoreCLR, whose ICU data has the search collations; the first title asserts these rows there');
    const { search, filter, standard } = await answers(page, mode);
    expect(search).toBe('absent');

    const rows = table.rows.filter((row) => row.search);
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.fromEntries(rows.map((row) => [key(row), filter[key(row)]]))).toEqual(Object.fromEntries(rows.map((row) => [key(row), standard[key(row)]])));
    // The relaxation is real: at least one row's standard answer is not Intl's.
    expect(rows.some((row) => standard[key(row)] !== intl(row))).toBe(true);
  });
});

test.describe('browser culture', () => {
  // The audit's AUT F10 and NUM F3 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)"):
  // Base UI's `locale` left undefined is the browser's default locale on both modes. The port's parts with no Culture
  // take the culture of the browser's Intl default locale, which the `dom` module reports once per circuit or runtime
  // (BrowserCulture). The fixture filters AutocompleteRoot.test.tsx's locale items, Isparta and İzmir, under a browser
  // whose locale is tr-TR, where a typed `i` matches only İzmir; the fixture host's own culture is not Turkish. The worker's
  // shared context has the default locale, so each title opens a context of its own with `locale` set.
  async function openInLocale(browser: Browser, locale: string, mode: RenderMode, testCase: string, delayMs = 0): Promise<{ page: Page; fixture: Locator; context: BrowserContext }> {
    const baseURL = test.info().project.use.baseURL;
    const context = await browser.newContext({ locale, ...(baseURL ? { baseURL } : {}) });
    const page = await context.newPage();
    if (mode === 'server' && delayMs > 0) {
      await delayCircuit(page, delayMs);
    }
    const fixture = await gotoPopupFixture(page, mode, 'list-values-browser-culture', { case: testCase });
    return { page, fixture, context };
  }

  for (const [testCase, role, article] of [['autocomplete', 'option', 'an'], ['combobox', 'option', 'a'], ['menu', 'menuitem', 'a']] as const) {
    // `@coverage-wasm`: the defect was Server's; on WebAssembly the runtime's culture was the browser's language already.
    test(`port: ${article} ${testCase} filter without a Culture matches under the browser's locale on both modes`, { tag: '@coverage-wasm' }, async ({ browser, mode }) => {
      const { page, context } = await openInLocale(browser, 'tr-TR', mode, testCase);
      try {
        await page.getByTestId('input').click();
        await page.getByTestId('input').pressSequentially('i');

        await expect(page.getByRole(role)).toHaveText(['İzmir']);
      } finally {
        await context.close();
      }
    });
  }

  // On Server the locale is read after the first interactive render and arrives a round trip later (150 ms each way here);
  // a text typed before it stays as typed, reported once, and the list is filtered again under the new culture.
  test('port: a text typed before the browser\'s locale arrives stays as typed, and the list filters again under the locale', { tag: '@coverage-wasm' }, async ({ browser, mode }) => {
    const { page, fixture, context } = await openInLocale(browser, 'tr-TR', mode, 'autocomplete', 150);
    try {
      await page.getByTestId('input').click();
      await page.getByTestId('input').pressSequentially('i');

      await expect(page.getByRole('option')).toHaveText(['İzmir']);
      await expect(page.getByTestId('input')).toHaveValue('i');
      await expect(fixture).toHaveAttribute('data-value-changes', 'i:input-change');
    } finally {
      await context.close();
    }
  });
});

test.describe('allocation', () => {
  // ADR 16 rule 7, ADR 05 Amendments 2026-10-20 (the M5 re-measure of Is<T> on the WebAssembly interpreter): the WebAssembly
  // half of the item equality's and the collator filter's allocation probe (tests/Iodine.Headless.Blazor.Tests/ListValues/ holds
  // the CoreCLR half, 0 bytes for every type). A scenario is one operation over 300 items, `<type>/<operation>`; the filter's
  // round is its three predicates over 1,000 item texts.
  const operations = ['compare', 'find-single', 'find-multiple', 'includes', 'dirty'];

  test('port: the item equality and the collator filter allocate nothing for an int, a string, an enum and a record class on the interpreter', async ({ page, mode }) => {
    test.skip(mode !== 'wasm', 'the probe is about the WebAssembly interpreter; Server runs CoreCLR');
    const probe = await gotoFixture(page, mode, 'list-values-allocation');

    await probe.locator('[data-measure]').click();

    await expect(probe).toHaveAttribute('data-rounds', /^[1-9]\d*$/, { timeout: 120_000 });
    test.info().annotations.push({ type: 'bytes per round', description: (await probe.getAttribute('data-scenarios')) ?? '' });
    for (const type of ['int', 'string', 'enum', 'record-class']) {
      for (const operation of operations) {
        await expect(probe.locator(`[data-scenario="${type}/${operation}"]`)).toHaveText('0');
      }
    }
    await expect(probe.locator('[data-scenario="filter"]')).toHaveText('0');
  });

  // A record struct still compares through EqualityComparer<T> (ADR 05 Amendments 2026-10-20, "Is<T> on the WebAssembly
  // interpreter", as amended 2026-10-23): measured 2026-11-04, 192 bytes per comparison pair and 19,232 per single lookup
  // over 300 items. The title pins the profile, so a change of the platform turns it red.
  // The Debug build's: on a Release build the interpreter stops boxing once it has optimized the lookup (2026-12-16).
  test('port: the item equality boxes a record struct on the interpreter', { tag: '@development' }, async ({ page, mode }) => {
    test.skip(mode !== 'wasm', 'the probe is about the WebAssembly interpreter; Server runs CoreCLR');
    const probe = await gotoFixture(page, mode, 'list-values-allocation');

    await probe.locator('[data-measure]').click();

    await expect(probe).toHaveAttribute('data-rounds', /^[1-9]\d*$/, { timeout: 120_000 });
    await expect(probe.locator('[data-scenario="record-struct/find-single"]')).not.toHaveText('0');
  });
});
