import type { Locator, Page } from '@playwright/test';
import { delayCircuit, markOf, stallingCircuit, waitForPositioned, writeClipboard } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';
import { pointOf, tapAt } from './helpers/touch';

// The keys that wait at a Combobox's or an Autocomplete's input (ADR 04 Amendments 2026-12-23): in Base UI each key runs in a
// commit of its own, so the next one meets the text, the list and the highlight it left. On Server a key whose predecessor C#
// has not answered waits, and they run one by one. Run back to back, or dropped by a key that could not wait, they chose another
// item, submitted another text or lost a letter. Every row ends as WebAssembly ends it, whatever the pace of the keys.

const CITIES = 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis';

interface Root {
  fixture: 'combobox-root-b' | 'autocomplete-root' | 'combobox-comparison';
  query: Record<string, string>;
}

const combobox = (query: Record<string, string> = {}): Root => ({ fixture: 'combobox-root-b', query: { items: CITIES, form: 'true', ...query } });
const autocomplete = (mode: string, query: Record<string, string> = {}): Root => ({ fixture: 'autocomplete-root', query: { items: 'cities', mode, ...query } });

const ROOTS = {
  Combobox: combobox(),
  'Combobox with autoHighlight': combobox({ autoHighlight: 'true' }),
  'Combobox with Bern selected': combobox({ defaultValue: 'Bern' }),
  'Combobox whose page holds the value Bern': combobox({ defaultValue: 'Bern', behind: 'true' }),
  'Combobox of several values with Bern selected': combobox({ case: 'chips', defaultValues: 'Bern' }),
  'Combobox of several values with Bern selected and autoHighlight': combobox({ case: 'chips', defaultValues: 'Bern', autoHighlight: 'true' }),
  'Combobox of several values with Bern, Oslo and Lima selected': combobox({ case: 'chips', defaultValues: 'Bern,Oslo,Lima' }),
  'Combobox in a Dialog, with the value Bern': { fixture: 'combobox-comparison', query: { case: 'dialog', value: 'Bern' } },
  'mode="list" with autoHighlight': autocomplete('list', { autoHighlight: 'true' }),
  'mode="both"': autocomplete('both'),
  'mode="both" with autoHighlight': autocomplete('both', { autoHighlight: 'true' }),
  'mode="both" with autoHighlight and the text Bern': autocomplete('both', { autoHighlight: 'true', defaultValue: 'Bern' }),
  'mode="inline"': autocomplete('inline'),
} satisfies Record<string, Root>;

/** What the keys end on: the input's text, the last recorded value change, what the form submitted, the list and the chips. */
interface Ending {
  text: string;
  value: string;
  submits?: string[];
  open?: boolean;
  chips?: string;
  /** Every open and close, where the keys end as they began. */
  opens?: string[];
  /** Every change of the value, where the last one does not tell what came before it. */
  values?: string[];
}

const rows: [keyof typeof ROOTS, string, Ending][] = [
  // An arrow, whose label is a round trip away, among edits.
  ['mode="inline"', 'l ArrowDown i ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="inline"', 'l ArrowDown Backspace ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="both"', 'ArrowDown x ArrowLeft Enter', { text: 'x', value: 'x:input-change', submits: ['x'] }],
  ['Combobox of several values with Bern selected and autoHighlight', 'l ArrowDown Backspace ArrowDown Enter', { text: '', value: 'Bern,Oslo:item-press', open: true, chips: 'Bern,Oslo' }],
  // A select-all, a text that empties the input, and what C# highlights after it.
  ['mode="both" with autoHighlight', 'l ControlOrMeta+a b Enter Enter', { text: 'Bern', value: 'Bern:item-press', submits: ['Bern'] }],
  ['mode="both" with autoHighlight', 'l ControlOrMeta+a Backspace ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="list" with autoHighlight', 'l Backspace ArrowUp Enter', { text: 'Elis', value: 'Elis:item-press' }],
  // The page's own render brings the emptied value a round trip later on a busy circuit (ADR 04 Amendments 2026-12-24, "the restored
  // highlight waits for the application's value"): the highlight went back to the item chosen before, and the arrows started there.
  ['Combobox whose page holds the value Bern', 'ControlOrMeta+a l Backspace ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox whose page holds the value Bern', 'ControlOrMeta+a l Backspace ArrowDown ArrowDown ArrowDown Enter', { text: 'Lima', value: 'Lima:item-press' }],
  // An Escape among edits and arrows.
  ['mode="list" with autoHighlight', 'b e Backspace Escape ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="list" with autoHighlight', 'l Escape ArrowDown Enter Enter', { text: 'Oslo', value: 'Oslo:item-press', submits: ['Oslo'] }],
  ['mode="list" with autoHighlight', 'l Escape Backspace ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="both" with autoHighlight and the text Bern', 'ControlOrMeta+a l Escape ArrowLeft x', { text: 'xl', value: 'xl:input-change', open: true }],
  ['mode="both" with autoHighlight and the text Bern', 'ArrowDown Escape Escape Enter', { text: '', value: ':escape-key', submits: [''] }],
  ['Combobox with autoHighlight', 'l Backspace Escape ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with Bern selected', 'ArrowDown Escape Escape Enter', { text: '', value: 'null:escape-key', submits: [''] }],
  // Nothing matches `Bernl` and no empty state shows, so the first Escape closes the Dialog with the list. The second one cleared the value.
  ['Combobox in a Dialog, with the value Bern', 'l Escape', { text: '', value: '' }],
  ['Combobox in a Dialog, with the value Bern', 'l Escape Escape', { text: '', value: '' }],
  ['Combobox in a Dialog, with the value Bern', 'l Escape ArrowDown Escape Escape', { text: '', value: '' }],
  // An item matches, or the list was opened by an arrow: the Escape is the list's.
  ['Combobox in a Dialog, with the value Bern', 'Backspace Escape', { text: 'Bern', value: '' }],
  ['Combobox in a Dialog, with the value Bern', 'ArrowDown Escape', { text: 'Bern', value: '' }],
  ['Combobox of several values with Bern selected', 'l Backspace Escape', { text: '', value: '', chips: 'Bern', opens: ['true:input-change', 'false:escape-key'] }],
  // A chip that an Enter has just added, and chips behind one that is on its way out: the page learns of both round trips later.
  ['Combobox of several values with Bern selected and autoHighlight', 'l Enter Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern selected', 'l ArrowDown Enter Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern selected and autoHighlight', 'l Enter ArrowLeft Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern, Oslo and Lima selected', 'ArrowLeft ArrowLeft ArrowLeft Delete Delete', { text: '', value: 'Lima:none', chips: 'Lima' }],
  ['Combobox of several values with Bern, Oslo and Lima selected', 'ArrowLeft Backspace Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  // A key that means nothing to the input leaves the arrow and the Enter before it alone; a shortcut that edits the text ends an
  // Enter's wait, which would submit the form or choose from a list nobody saw.
  ['Combobox', 'l ArrowDown Enter PageDown', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox', 'l ArrowDown Enter F8', { text: 'Oslo', value: 'Oslo:item-press' }],
  // Home and End move the caret alone (ADR 04 Amendments 2026-12-25, "Home and End behind an arrow the list still holds").
  ['Combobox', 'l ArrowDown End Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox', 'l ArrowDown Home ArrowDown Enter', { text: 'Lima', value: 'Lima:item-press' }],
  ['mode="list" with autoHighlight', 'l ArrowDown Home Enter', { text: 'Lima', value: 'Lima:item-press' }],
  ['mode="both"', 'l ArrowDown End Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['mode="list" with autoHighlight', 'l Enter ControlOrMeta+Backspace x', { text: 'x', value: 'x:input-change', open: true }],
  ['mode="list" with autoHighlight', 'l Enter x ControlOrMeta+Backspace y', { text: 'y', value: 'y:input-change', open: true }],
];

// The mark of a row (ADR 11 Amendments 2026-11-19 and 2026-12-01). 1.0.0-rc.2 has most of them right on WebAssembly alone; these on Server too, or
// on neither.
const RIGHT_BEFORE = new Set([
  'Combobox in a Dialog, with the value Bern: Backspace Escape',
  'Combobox of several values with Bern, Oslo and Lima selected: ArrowLeft Backspace Backspace',
  'Combobox with Bern selected: ControlOrMeta+a l e Backspace Escape Tab',
  'Combobox: ArrowDown Tab Shift+Tab l ArrowDown Enter',
]);
const WRONG_BEFORE = new Set(['Combobox with a Trigger: @trigger Tab', 'Combobox with a Trigger: l Escape @trigger Tab']);
const tagOf = (row: string): string | string[] => (WRONG_BEFORE.has(row) ? [] : RIGHT_BEFORE.has(row) ? '@coverage' : '@coverage-wasm');

const input = (page: Page): Locator => page.getByTestId('input');

/** @param first The one handle of the input that is waited for, where another script of the root's is held back. */
async function open(page: Page, mode: RenderMode, root: Root, first: 'combobox' | 'composite' | null = null): Promise<Locator> {
  await page.goto(`/${mode}/${root.fixture}?${new URLSearchParams(root.query)}`);
  const fixture = page.locator(`[data-fixture="${root.fixture}"][data-interactive="true"]${first ? '' : '[data-attached="true"]'}`);
  await expect(fixture).toBeAttached();
  if (first) {
    await expect.poll(() => input(page).evaluate((element, handle) => Object.getOwnPropertySymbols(element).some((symbol) => symbol.description === handle), `iodine.${first}.handle`)).toBe(true);
    // The script that is held back has not come yet.
    const other = first === 'combobox' ? 'composite' : 'combobox';
    expect(await input(page).evaluate((element, handle) => Object.getOwnPropertySymbols(element).some((symbol) => symbol.description === handle), `iodine.${other}.handle`)).toBe(false);
  }
  // A chip added or removed moved the input and its list between a title's look at an item and its press there.
  if (root.query?.case === 'chips') {
    await page.addStyleTag({ content: 'div:has(> [data-testid=input]) { position: relative; height: 140px; } [data-testid=input] { position: absolute; bottom: 0; left: 0; }' });
  }
  // The text the form would post, as the browser submits it.
  await page.evaluate(() => {
    const submits: string[] = [];
    (window as unknown as { submits: string[] }).submits = submits;
    window.addEventListener('submit', () => submits.push((document.querySelector('[data-testid=input]') as HTMLInputElement).value), true);
  });
  // An input inside the popup is there once the popup is.
  await (root.query?.popupInput === undefined ? input(page) : page.getByTestId('trigger')).focus();
  return fixture;
}

async function type(page: Page, keys: string, pace: number): Promise<void> {
  for (const [index, key] of keys.split(' ').entries()) {
    if (index > 0) {
      // The person's time, not the page's.
      await page.waitForTimeout(pace);
    }
    await page.keyboard.press(key);
  }
}

async function endsAs(page: Page, fixture: Locator, ending: Ending, quietMs: number): Promise<void> {
  // An input inside the popup goes with it, so it is read in one step: a second one waited for an input that had just gone.
  const field = async (): Promise<Pick<Ending, 'text' | 'open'>> =>
    (await input(page).evaluateAll((inputs) => inputs.map((element) => ({ text: (element as HTMLInputElement).value, open: element.getAttribute('aria-expanded') === 'true' }))))[0] ?? { text: '', open: false };
  const state = async (): Promise<Ending> => ({
    ...(await field()),
    value: (await recorded(fixture, 'data-value-changes')).at(-1) ?? '',
    submits: await page.evaluate(() => (window as unknown as { submits: string[] }).submits),
    chips: (await page.locator('[aria-label^="Remove "]').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('aria-label')!.slice(7)))).join(','),
    ...(ending.opens ? { opens: await recorded(fixture, 'data-open-changes') } : {}),
    ...(ending.values ? { values: await recorded(fixture, 'data-value-changes') } : {}),
  });
  const expected = { submits: [], open: false, chips: '', ...ending };
  await expect.poll(state).toEqual(expected);
  // Nothing more comes of the keys.
  await page.waitForTimeout(quietMs);
  expect(await state()).toEqual(expected);
}

for (const [root, keys, ending] of rows) {
  for (const [pace, delay] of [[15, 50], [130, 50], [75, 100]] as const) {
    const title = `port: ${root}: ${keys}: ${pace} ms a key, ${delay} ms each way`;
    test(title, { tag: markOf(title, tagOf(`${root}: ${keys}`)) }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, ROOTS[root]);
      await type(page, keys, pace);
      await endsAs(page, fixture, ending, 3 * delay);
    });
  }
}

// During its exit animation a letter meets the closing popup, as in Base UI, and opens it again; the Enter behind it waits for the
// first match of the new text, which C# highlights a round trip after the list is there.
for (const [pace, delay] of [[15, 50], [75, 100]] as const) {
  const title = `port: mode="list" with autoHighlight, with an exit animation: l Escape l Enter chooses the first match: ${pace} ms a key, ${delay} ms each way`;
  test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const root = ROOTS['mode="list" with autoHighlight'];
    const fixture = await open(page, mode, { ...root, query: { ...root.query, animations: '1' } });
    await page.addStyleTag({ content: '[data-testid=popup]{transition:opacity 120ms}[data-testid=popup][data-starting-style],[data-testid=popup][data-ending-style]{opacity:0}' });
    await type(page, 'l Escape l Enter', pace);
    await endsAs(page, fixture, { text: 'Lille', value: 'Lille:item-press' }, 3 * delay);
  });
}

// The input inside the popup, whose list is gone with it (`null`) or shows the text. ADR 04 Amendments 2026-12-24, "a popup's exit waits for the
// text typed in it": in Base UI that text opens the popup again in its own commit, so the exit never ends and the focus stays in the input.
const EXITS: [boolean, string, string[], string | null][] = [
  [true, 'l ArrowDown Enter i ArrowDown Enter', ['Oslo:item-press', 'Lima:item-press'], null],
  [true, 'l ArrowDown Enter Backspace b ArrowDown Enter', ['Oslo:item-press', 'Bern:item-press'], null],
  // "a letter behind the Escape that closes the popup around its input": it is the trigger's, or the text's while the popup fades. The
  // trigger's typeahead has all the items again, also behind a choice.
  [false, 'l Escape b', ['Bern:none'], null],
  [false, 'l Escape b Enter', ['Bern:none'], ''],
  [false, 'l ArrowDown Enter b', ['Oslo:item-press', 'Bergen:none'], null],
  [false, 'Escape o Enter', ['Oslo:none'], ''],
  [true, 'l Escape b', [], 'lb'],
  [true, 'l Escape i ArrowDown Enter', ['Lima:item-press'], null],
  [true, 'l Escape Backspace b ArrowDown Enter', ['Bern:item-press'], null],
];
for (const [fades, steps, values, text] of EXITS) {
  for (const [pace, delay] of [[50, 50], [90, 50], [90, 100], [110, 100]] as const) {
    const title = `port: Combobox with its input in a popup ${fades ? 'that fades out' : 'without an exit animation'}: ${steps}: ${pace} ms a key, ${delay} ms each way`;
    test(title, { tag: markOf(title, fades && steps === 'l Escape b' ? '@coverage' : '@coverage-wasm') }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, combobox({ trigger: 'true', popupInput: 'true', ...(fades && { animations: '1' }) }));
      if (fades) {
        // On WebAssembly the exit starts with the key, and the last letter must still meet it on a busy computer. The popup shows at once: a
        // transition turned back while it runs is cut short.
        await page.addStyleTag({ content: `[data-testid=popup][data-ending-style]{opacity:0;transition:opacity ${mode === 'wasm' ? 900 : 300}ms}` });
      }
      await page.getByTestId('trigger').click();
      await expect(input(page)).toBeFocused();
      await type(page, steps, pace);
      const state = async (): Promise<unknown> => [await recorded(fixture, 'data-value-changes'), (await input(page).evaluateAll((inputs) => inputs.map((element) => (element as HTMLInputElement).value)))[0] ?? null];
      await expect.poll(state).toEqual([values, text]);
      await page.waitForTimeout(3 * delay);
      expect(await state()).toEqual([values, text]);
    });
  }
}

// A press on a chip's remove button removes that chip, also while the page has still to show or to report what an earlier press
// left; without a `@key` Blazor then gives the button the next chip.
for (const keyed of [true, false]) {
  for (const [pace, delay] of [[30, 100], [150, 100], [400, 50]] as const) {
    const title = `port: the remove buttons of two chips ${keyed ? 'with' : 'without'} a @key, pressed one after the other, remove those chips: ${pace} ms a press, ${delay} ms each way`;
    test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const root = ROOTS['Combobox of several values with Bern, Oslo and Lima selected'];
      const fixture = await open(page, mode, { ...root, query: { ...root.query, ...(keyed ? {} : { keyed: 'false' }) } });
      for (const city of ['Bern', 'Oslo']) {
        await page.getByLabel(`Remove ${city}`).click();
        await page.waitForTimeout(pace);
      }
      await endsAs(page, fixture, { text: '', value: 'Lima:chip-remove-press', chips: 'Lima' }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "a key over items C# has still to register": a text that replaces another over a list that is there. The new
// items show a round trip before the list knows them, and the arrow counted from the one that had stayed: Lisbon.
for (const root of ['Combobox', 'mode="list"'] as const) {
  for (const [pace, delay] of [[110, 50], [150, 50], [230, 100], [330, 100]] as const) {
    test(`port: ${root}: ArrowDown and Enter behind a text that replaces another choose its first item: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root === 'Combobox' ? ROOTS.Combobox : autocomplete('list'));
      await page.keyboard.press('l');
      await expect(page.getByRole('option', { name: 'Oslo' })).toBeVisible();
      // The list and its items are known to the page as well.
      await page.waitForTimeout(10 * delay);
      await page.keyboard.press('ControlOrMeta+a');
      await type(page, 'b ArrowDown Enter', pace);
      await endsAs(page, fixture, { text: 'Bern', value: 'Bern:item-press' }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "an arrow behind a text that leaves the items as they are": the letter clears the highlight, and the next
// arrow went on from it: Bergen, or Oslo where nothing is filtered.
for (const root of ['Combobox', 'mode="list"', 'mode="none"'] as const) {
  for (const [pace, delay] of [[30, 50], [60, 50], [230, 200]] as const) {
    test(`port: ${root}: ArrowDown and Enter behind a letter that leaves the items as they are choose the first item: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root === 'Combobox' ? ROOTS.Combobox : autocomplete(root.slice(6, 10)));
      await type(page, 'b e', pace);
      await expect(page.getByRole('option', { name: 'Bergen' })).toBeVisible();
      // The list and its items are known to the page as well.
      await page.waitForTimeout(10 * delay);
      await type(page, 'ArrowDown r ArrowDown Enter', pace);
      await endsAs(page, fixture, { text: 'Bern', value: 'Bern:item-press' }, 3 * delay);
    });
  }
}

// The same with autoHighlight, where the letter highlights the first item again and the arrow goes on from there. The mode that completes the text
// writes Bern behind the first letter, so the ones after it match nothing.
for (const [name, root, ending] of [
  ['Combobox with autoHighlight', combobox({ autoHighlight: 'true' }), { text: 'Bergen', value: 'Bergen:item-press' }],
  ['mode="list" with autoHighlight', autocomplete('list', { autoHighlight: 'true' }), { text: 'Bergen', value: 'Bergen:item-press' }],
  ['mode="both" with autoHighlight', autocomplete('both', { autoHighlight: 'true' }), { text: 'Berner', value: 'Berner:input-change', submits: ['Berner'] }],
] as [string, Root, Ending][]) {
  for (const [pace, delay] of [[30, 50], [60, 50], [230, 200]] as const) {
    test(`port: ${name}: b e ArrowDown r ArrowDown Enter: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root);
      await type(page, 'b e', pace);
      await expect(page.getByRole('option', { name: 'Bergen' })).toHaveCount(ending.text === 'Bergen' ? 1 : 0);
      await page.waitForTimeout(10 * delay);
      await type(page, 'ArrowDown r ArrowDown Enter', pace);
      await endsAs(page, fixture, ending, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-26, "an arrow a later text has overtaken": the list opens with the first arrow, whose answer comes behind the `r`. That arrow
// ran again then, C#'s first item for the `r` lost to it, and the next arrow went round from Bergen to Bern. (In rc.2 at other speeds.)
for (const [name, root] of [
  ['Combobox with autoHighlight', combobox({ autoHighlight: 'true' })],
  ['mode="list" with autoHighlight', autocomplete('list', { autoHighlight: 'true' })],
] as const) {
  for (const [pace, delay] of [[150, 50], [165, 50], [300, 100]] as const) {
    test(`port: ${name}: b e ArrowDown r ArrowDown Enter without a pause: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root);
      await type(page, 'b e ArrowDown r ArrowDown Enter', pace);
      await endsAs(page, fixture, { text: 'Bergen', value: 'Bergen:item-press' }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-26, "a letter behind an arrow is completed too": "Lim" is completed to "Lima" ahead of the next letter, also where an arrow
// has moved the highlight before. That letter joined "Lim", and the form sent "Liml".
for (const keys of ['l ArrowDown Backspace l Enter', 'l ArrowDown Backspace l ArrowDown Enter'] as const) {
  for (const [pace, delay] of [[210, 50], [220, 50], [230, 50], [440, 100]] as const) {
    test(`port: mode="both" with autoHighlight: ${keys}: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, ROOTS['mode="both" with autoHighlight']);
      await type(page, keys, pace);
      await endsAs(page, fixture, { text: 'Limal', value: 'Limal:input-change', submits: ['Limal'] }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "an arrow behind the pointer": the arrow goes on from the item the mouse has highlighted since the letter, Bern,
// and C#'s answer to the letter started it from the first item again. `~` moves the mouse to an item.
for (const [name, autoHighlight, steps] of [
  ['Combobox with autoHighlight', 'true', 'r ~Bern ArrowDown Enter'],
  ['Combobox with autoHighlight', 'true', 'r ArrowDown ~Bern ArrowDown Enter'],
  ['Combobox', 'false', 'r ArrowDown ~Bern ArrowDown Enter'],
] as const) {
  for (const [pace, delay] of [[30, 50], [60, 100], [150, 200]] as const) {
    test(`port: ${name}: ${steps}: ${pace} ms a step, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, combobox({ items: 'Berlin|Bern|Bergen|Berkeley', autoHighlight }));
      // A page's first move of the mouse says that it moved by nothing, as one says that comes when the items move under a resting mouse.
      await page.mouse.move(2, 2);
      await type(page, 'b e', pace);
      await expect(page.getByRole('option', { name: 'Berkeley' })).toBeVisible();
      await page.waitForTimeout(10 * delay);
      for (const step of steps.split(' ')) {
        await (step.startsWith('~') ? page.getByRole('option', { name: step.slice(1), exact: true }).hover() : page.keyboard.press(step));
        await page.waitForTimeout(pace);
      }
      await endsAs(page, fixture, { text: 'Bergen', value: 'Bergen:item-press' }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "a list's keys before its script": the input opened its popup, and nothing heard the arrows; the Enter chose the
// first item, or submitted the form.
// The arrow that opens a Combobox highlights its first item, an Autocomplete's none.
for (const [title, root, ends] of [['Combobox', 'one', ['Oslo', 'Oslo', 'Lima']], ['Autocomplete', 'auto', ['Oslo', 'Bern', 'Oslo']]] as const) {
  for (const [index, keys] of ['l ArrowDown Enter', 'ArrowDown ArrowDown Enter', 'ArrowDown ArrowDown ArrowDown Enter Tab'].entries()) {
    const chosen = ends[index]!;
    for (const [pace, delay] of [[30, 50], [75, 50]] as const) {
      test(`port: ${title}: ${keys}: ${pace} ms a key, ${delay} ms each way, the composite script late`, { tag: [] }, async ({ page, mode }) => {
        await page.route(/\/js\/composite[.][^/]*js$/, async (route) => {
          await new Promise((done) => setTimeout(done, 1_500));
          await route.continue();
        });
        const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
        const fixture = await open(page, mode, { fixture: 'combobox-comparison', query: { case: root } }, 'combobox');
        // The input's handles attach right behind the page's own; the person finds the page loaded.
        await page.waitForTimeout(150);
        if (circuit !== null) {
          circuit.oneWayMs = delay;
        }
        await type(page, keys, pace);
        // The page records an Autocomplete's choice with its texts.
        await endsAs(page, fixture, { text: chosen, value: root === 'one' ? `${chosen}:item-press` : '' }, 1_000);
        expect((await recorded(fixture, 'data-input-changes')).at(-1)).toBe(`${chosen}:item-press`);
      });
    }
  }
}

// ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the text was in the input and C# never heard of it. The list stayed the
// whole one, or closed, so an Enter chose an item nobody had filtered for, or submitted the form.
async function holdBack(page: Page, script: string): Promise<void> {
  await page.route(new RegExp(`/js/${script}[.][^/]*js$`), async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
}

for (const [title, root, sequences] of [
  ['Combobox', 'one', { l: { text: 'l', value: '', open: true }, 'l ArrowDown Enter': { text: 'Oslo', value: 'Oslo:item-press' }, 'l Escape': { text: '', value: '' }, 'ArrowDown ArrowDown Enter': { text: 'Oslo', value: 'Oslo:item-press' } }],
  // The Escape leaves the text and the list as they were before the script came, so its ending is what C# has heard.
  ['Autocomplete', 'auto', { l: { text: 'l', value: '', open: true }, 'l ArrowDown Enter': { text: 'Oslo', value: '' }, 'l Escape': { text: 'l', value: '', opens: ['true:input-change', 'false:escape-key'] }, 'ArrowDown ArrowDown Enter': { text: 'Bern', value: '' } }],
] as const) {
  for (const [keys, ending] of Object.entries(sequences)) {
    for (const [pace, delay] of [[30, 50], [75, 100]] as const) {
      test(`port: ${title}: ${keys}: ${pace} ms a key, ${delay} ms each way, the combobox script late`, { tag: [] }, async ({ page, mode }) => {
        await holdBack(page, 'combobox');
        const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
        const fixture = await open(page, mode, { fixture: 'combobox-comparison', query: { case: root } }, 'composite');
        await page.waitForTimeout(150);
        if (circuit !== null) {
          circuit.oneWayMs = delay;
        }
        await type(page, keys, pace);
        await endsAs(page, fixture, ending, 1_000);
      });
    }
  }
}

// The texts before the last one count too: `l` opens the list, whose place Backspace leaves on the value, and an emptied text clears it.
for (const [title, root, keys, ending] of [
  ['Combobox of several values with Bern selected', combobox({ behind: 'true', case: 'chips', defaultValues: 'Bern' }), 'l Backspace ArrowDown Enter', { text: '', value: 'Bern,Oslo:item-press', chips: 'Bern,Oslo', open: true }],
  ['Combobox with Bern selected', combobox({ behind: 'true', defaultValue: 'Bern' }), 'ControlOrMeta+a Backspace x Escape', { text: '', value: 'null:input-clear' }],
] as const) {
  for (const [pace, delay] of [[30, 50], [75, 100]] as const) {
    test(`port: ${title}: ${keys}: ${pace} ms a key, ${delay} ms each way, the combobox script late`, { tag: [] }, async ({ page, mode }) => {
      await holdBack(page, 'combobox');
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      const fixture = await open(page, mode, root, 'composite');
      await page.waitForTimeout(150);
      if (circuit !== null) {
        circuit.oneWayMs = delay;
      }
      await type(page, keys, pace);
      await endsAs(page, fixture, ending, 1_000);
    });
  }
}

// A list without a popup, in a Dialog: the arrows waited for a popup that never came, and were dropped.
for (const script of ['combobox', 'composite']) {
  test(`port: Combobox whose list shows in a Dialog: ArrowDown ArrowDown: 30 ms a key, 50 ms each way, the ${script} script late`, { tag: script === 'combobox' ? '@coverage' : [] }, async ({ page, mode }) => {
    await holdBack(page, script);
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/combobox-root-c?case=dialog-inline`);
    await expect(page.locator('[data-fixture="combobox-root-c"][data-interactive="true"]')).toBeAttached();
    await page.waitForTimeout(300);
    if (circuit !== null) {
      circuit.oneWayMs = 50;
    }
    await page.getByRole('button', { name: 'Choose fruit' }).click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await type(page, 'ArrowDown ArrowDown', 30);
    await expect(page.getByRole('option', { name: 'Banana' })).toHaveAttribute('data-highlighted', '');
  });
}

for (const [how, press] of [['Enter', (page: Page) => page.keyboard.press('Enter')], ['a click', (page: Page) => page.getByTestId('trigger').click()]] as const) {
  for (const [keys, chosen] of [['ArrowDown Enter', 'Bern'], ['l ArrowDown Enter', 'Oslo']] as const) {
    test(`port: Combobox with its input in the popup: ${how} on the trigger and ${keys}: 30 ms a key, 50 ms each way, the combobox script late`, { tag: [] }, async ({ page, mode }) => {
      await holdBack(page, 'combobox');
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      await page.goto(`/${mode}/combobox-comparison?case=inside`);
      const fixture = page.locator('[data-fixture="combobox-comparison"][data-interactive="true"]');
      await expect(fixture).toBeAttached();
      await page.waitForTimeout(300);
      if (circuit !== null) {
        circuit.oneWayMs = 50;
      }
      await page.getByTestId('trigger').focus();
      await press(page);
      await page.waitForTimeout(30);
      await type(page, keys, 30);
      await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).at(-1)).toBe(`${chosen}:item-press`);
      await expect(page.getByTestId('trigger')).toBeFocused();
    });
  }
}

// ADR 04 Amendments 2026-12-25, "a text behind a key that waits for the list": the text was dropped with the arrow it waited behind.
for (const root of ['one', 'auto'] as const) {
  for (const [behind, act] of [
    ['5 s of waiting', (page: Page) => page.waitForTimeout(7_000)],
    ['a press elsewhere', (page: Page) => page.mouse.move(2, 2).then(() => page.mouse.down())],
  ] as const) {
    test(`port: ${root === 'one' ? 'Combobox' : 'Autocomplete'}: a text behind an ArrowDown is there after ${behind}, the composite script never`, { tag: [] }, async ({ page, mode }) => {
      await page.route(/\/js\/composite[.][^/]*js$/, () => {});
      const fixture = await open(page, mode, { fixture: 'combobox-comparison', query: { case: root } }, 'combobox');
      await page.waitForTimeout(150);
      await type(page, 'ArrowDown o s x Backspace l o Enter', 30);
      await expect(input(page)).toHaveValue('');
      await act(page);
      await expect.poll(async () => (await recorded(fixture, 'data-input-changes')).at(-1)).toBe('oslo:input-change');
      expect(await submits(page)).toEqual([]);
    });
  }
}

// A press on an item comes after the keys before it: the letters of keys that still wait are not written behind its label.
for (const root of ['mode="inline"', 'mode="both" with autoHighlight'] as const) {
  for (const [pace, delay] of [[15, 50], [75, 100]] as const) {
    test(`port: ${root}: a press on an item right behind ArrowDown and a letter chooses it, with its label as the text: ${pace} ms a key, ${delay} ms each way`, { tag: root === 'mode="inline"' ? '@coverage' : [] }, async ({ page, mode }) => {
      test.skip(mode === 'wasm' && root !== 'mode="inline"', 'there the letter, behind the label and its completion, has emptied the list before the press');
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, ROOTS[root]);
      await page.keyboard.press('l');
      const oslo = page.getByRole('option', { name: 'Oslo' });
      await expect(oslo).toBeVisible();
      await expect(input(page)).toHaveAttribute('aria-expanded', 'true');
      // The letter's own answer: its completion or, without one, its value change.
      await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).length).toBe(1);
      await page.waitForTimeout(3 * delay);
      await waitForPositioned(page.getByRole('listbox').locator('xpath=ancestor-or-self::*[@data-side][last()]'));
      const box = (await oslo.boundingBox())!;
      await type(page, 'ArrowDown i', pace);
      await page.waitForTimeout(pace);
      await page.mouse.click(box.x + 8, box.y + box.height / 2);
      await endsAs(page, fixture, { text: 'Oslo', value: 'Oslo:item-press' }, 3 * delay);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "a held press on an item in a row": an item of a `ComboboxRow` is a grid's cell, and a press on it overtook the
// Enter before it, which chooses and closes the list. As with an item outside a row, there is no list left to press then.
for (const pace of [20, 60]) {
  test(`port: Combobox with rows: a press on an item right behind the Enter that chooses another leaves that choice: ${pace} ms a key, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    const fixture = await open(page, mode, { fixture: 'combobox-root-b', query: { case: 'grid', rows: 'Bern,Oslo|Lima,Elis', form: 'true' } });
    // No arrow opens a list with rows, whose arrows left and right are its main ones.
    await input(page).click();
    const lima = page.getByRole('gridcell', { name: 'Lima' });
    await expect(lima).toBeVisible();
    // The list of rows is as wide as the page and fades in nowhere, so it is where it stays.
    await page.waitForTimeout(500);
    const box = (await lima.boundingBox())!;
    if (circuit !== null) {
      circuit.oneWayMs = 50;
    }
    await type(page, 'b Backspace ArrowDown Enter', pace);
    await page.mouse.click(box.x + 8, box.y + box.height / 2);
    await endsAs(page, fixture, { text: 'Bern', value: 'Bern:item-press' }, 1_000);
  });
}

// The independent review of 2026-12-23. A held key repeats faster than C# answers. Its repeats waited, and went on removing chips
// or moving the highlight for seconds after the key was let go, so the Enter chose another item than the person had stopped at.
const MANY = Array.from({ length: 40 }, (_, index) => `v${index}`);
const REPEAT = 33;

async function hold(page: Page, key: string, until: () => Promise<boolean>): Promise<void> {
  do {
    await page.keyboard.down(key);
    // The keyboard's own repeat.
    await page.waitForTimeout(REPEAT);
  } while (!(await until()));
  await page.keyboard.up(key);
}

for (const delay of [50, 100]) {
  test(`port: a Backspace held on the chips and let go removes no more of them: ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    await open(page, mode, combobox({ case: 'chips', items: MANY.join('|'), defaultValues: MANY.join(',') }));
    const chips = page.locator('[aria-label^="Remove "]');
    await hold(page, 'Backspace', async () => (await chips.count()) <= 35);
    const left = await chips.count();
    await page.waitForTimeout(1_500);
    // The one that was on its way.
    expect(await chips.count()).toBeGreaterThanOrEqual(left - 1);
  });

  test(`port: an ArrowDown held behind an emptied text and let go stays on its item, which Enter chooses: ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, combobox({ items: MANY.join('|') }));
    await type(page, 'v Backspace', 60);
    const highlighted = page.locator('[role=option][data-highlighted]');
    const at = async (): Promise<string> => (await highlighted.allTextContents()).join();
    await hold(page, 'ArrowDown', async () => /^v([5-9]|\d\d)$/.test(await at()));
    const seen = await at();
    await page.waitForTimeout(4 * delay);
    expect(await at()).toBe(seen);
    await page.keyboard.press('Enter');
    await endsAs(page, fixture, { text: seen, value: `${seen}:item-press` }, 3 * delay);
  });
}

// What the person clicks after the keys is the last word: the keys that still wait then choose nothing over it.
// Their choice came up to a second behind the click.
const LATER = 1_500;
for (const [pace, delay] of [[15, 50], [75, 100]] as const) {
  for (const keys of ['l ArrowDown Enter', 'l Backspace ArrowDown Enter', 'l Escape ArrowDown Enter']) {
    test(`port: Clear pressed right behind ${keys} leaves no value: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, combobox({ defaultValue: 'Lima', clear: 'true' }));
      const box = (await page.getByTestId('clear').boundingBox())!;
      await type(page, `ControlOrMeta+a ${keys}`, pace);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      // The click comes behind the keys, which take a round trip each.
      const value = async (): Promise<string | undefined> => (await recorded(fixture, 'data-value-changes')).at(-1);
      await expect.poll(value).toBe('null:clear-press');
      await page.waitForTimeout(LATER);
      expect(await value()).toBe('null:clear-press');
      await expect(input(page)).toHaveValue('');
    });
  }

  test(`port: the remove button of a chip pressed right behind l ArrowDown Enter removes it for good: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, ROOTS['Combobox of several values with Bern, Oslo and Lima selected']);
    const box = (await page.getByLabel('Remove Oslo').boundingBox())!;
    await type(page, 'l ArrowDown Enter', pace);
    // The Enter takes Oslo out itself where it has run, and the press then meets no Oslo.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(LATER);
    expect((await recorded(fixture, 'data-value-changes')).at(-1)).not.toContain('Oslo');
  });

  test(`port: a paste behind a select-all that waits replaces the text: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode, browserName }) => {
    test.skip(browserName !== 'chromium', 'the clipboard needs a click or a permission in the other browsers');
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, combobox());
    await writeClipboard(page, 'bern');
    await type(page, 'l ArrowDown ControlOrMeta+a ControlOrMeta+v', pace);
    await expect(input(page)).toHaveValue('bern');
    await page.waitForTimeout(6 * delay);
    await expect(input(page)).toHaveValue('bern');
    expect((await recorded(fixture, 'data-input-changes')).at(-1)).toBe('bern:input-change');
  });
}

// The second independent review of 2026-12-23. The person moves on before C# has answered the Enter: by Tab, by a click on another
// control, or into another Combobox. Base UI's Enter has chosen by then. Here any click on a control and any Tab ended the wait of
// that Enter, so the choice was lost without a word.
const BEHIND = { behind: 'true' };
const chosen = async (fixture: Locator): Promise<string> => (await recorded(fixture, 'data-value-changes')).at(-1) ?? '';
const submits = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { submits: string[] }).submits);

for (const [pace, delay] of [[15, 50], [130, 50], [75, 100]] as const) {
  const speed = `${pace} ms a key, ${delay} ms each way`;
  const slow = async (page: Page, mode: RenderMode): Promise<void> => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
  };

  for (const mode of ['list', 'both']) {
    test(`port: mode="${mode}": l ArrowDown Enter x Tab chooses, types and closes the list: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode: renderMode }) => {
      await slow(page, renderMode);
      const fixture = await open(page, renderMode, autocomplete(mode));
      await type(page, 'l ArrowDown Enter x Tab', pace);
      await expect.poll(async () => (await recorded(fixture, 'data-open-changes')).at(-1)).toBe('false:focus-out');
      await page.waitForTimeout(LATER);
      await expect(input(page)).toHaveValue('Oslox');
      await expect(input(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(input(page)).not.toBeFocused();
    });
  }

  for (const [root, query, value] of [
    ['Combobox', {}, 'Bern'],
    ['Combobox with autoHighlight', { autoHighlight: 'true' }, 'Oslo'],
    ['Combobox of several values with autoHighlight', { case: 'chips', autoHighlight: 'true' }, 'Oslo'],
  ] as const) {
    const title = `port: ${root}: l Backspace ArrowDown Enter Tab chooses and moves on: ${speed}`;
    test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
      await slow(page, mode);
      const fixture = await open(page, mode, combobox({ ...query, ...(root.includes('several') ? {} : BEHIND) }));
      await type(page, 'l Backspace ArrowDown Enter Tab', pace);

      await expect.poll(() => chosen(fixture)).toBe(`${value}:item-press`);
      await page.waitForTimeout(LATER);
      expect([await chosen(fixture), await submits(page), await input(page).getAttribute('aria-expanded')]).toEqual([`${value}:item-press`, [], 'false']);
      await expect(input(page)).not.toBeFocused();
    });
  }

  for (const [keys, value] of [['l ArrowDown Enter', 'Oslo'], ['l Backspace ArrowDown Enter', 'Bern'], ['l Escape ArrowDown Enter', 'Bern']] as const) {
    test(`port: ${keys}, then Tab and Space on a checkbox: chooses and checks: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await slow(page, mode);
      const fixture = await open(page, mode, combobox(BEHIND));
      await type(page, `${keys} Tab Space`, pace);

      await expect(page.getByTestId('check')).toBeChecked();
      await expect.poll(() => chosen(fixture)).toBe(`${value}:item-press`);
      await page.waitForTimeout(LATER);
      expect([await chosen(fixture), await input(page).inputValue(), await submits(page)]).toEqual([`${value}:item-press`, value, []]);
      await expect(page.getByTestId('check')).toBeFocused();
    });

    test(`port: ${keys}, then a click on another button: chooses: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await slow(page, mode);
      const fixture = await open(page, mode, combobox(BEHIND));
      const box = (await page.getByTestId('plain').boundingBox())!;
      await type(page, keys, pace);
      await page.waitForTimeout(pace);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

      await expect.poll(() => chosen(fixture)).toBe(`${value}:item-press`);
      await page.waitForTimeout(LATER);
      expect([await chosen(fixture), await input(page).inputValue(), await submits(page)]).toEqual([`${value}:item-press`, value, []]);
    });

    // The form's reset is the last word, by the mouse and by the keyboard.
    for (const by of ['a click on', 'Tab to and Space on'] as const) {
      const title = `port: ${keys}, then ${by} the form's reset leaves no value: ${speed}`;
      test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
        await slow(page, mode);
        const fixture = await open(page, mode, combobox(BEHIND));
        const box = (await page.getByTestId('reset').boundingBox())!;
        await type(page, keys, pace);
        await page.waitForTimeout(pace);
        if (by === 'a click on') {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else {
          await type(page, 'Tab Tab Tab Space', pace);
        }
        await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('null:reset');
        await page.waitForTimeout(LATER);
        expect([await chosen(fixture), await submits(page)]).toEqual(['null:reset', []]);
      });
    }
  }

  // The application answers the choice by moving the focus or by disabling the input: in Base UI the keys behind it go there, or nowhere.
  for (const onChoice of ['focus', 'disable'] as const) {
    for (const keys of ['ArrowDown Enter', 'b ArrowDown Enter', 'ArrowDown Enter Tab', 'Tab']) {
      test(`port: l ArrowDown Enter ${keys}, the application answers the choice with ${onChoice}: chooses once: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        await slow(page, mode);
        const fixture = await open(page, mode, combobox({ ...BEHIND, onChoice }));
        await type(page, `l ArrowDown Enter ${keys}`, pace);

        await expect.poll(() => chosen(fixture)).toBe('Oslo:item-press');
        await page.waitForTimeout(LATER);
        expect([await recorded(fixture, 'data-value-changes'), await input(page).inputValue(), await submits(page)]).toEqual([['Oslo:item-press'], 'Oslo', []]);
      });
    }
  }

  test(`port: a choice in one Combobox leaves the keys typed into the next one: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await slow(page, mode);
    const fixture = await open(page, mode, combobox(BEHIND));
    const box = (await page.getByTestId('other').boundingBox())!;
    await type(page, 'l ArrowDown Enter', pace);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await type(page, 'l Backspace ArrowDown Enter', pace);

    await expect.poll(async () => (await recorded(fixture, 'data-other-changes')).at(-1)).toBe('Bern:item-press');
    await page.waitForTimeout(LATER);
    expect([await chosen(fixture), (await recorded(fixture, 'data-other-changes')).at(-1), await submits(page)]).toEqual(['Oslo:item-press', 'Bern:item-press', []]);
  });
}

// Older than 1.0.0's fixes and in rc.2: a press on the Trigger or a letter while the popup is about to close asks for the next open,
// and the keys behind it met the closed list. The Enter then submitted the form.
for (const [pace, delay] of [[90, 50], [150, 50], [90, 100], [150, 100]] as const) {
  for (const [name, steps, value] of [
    ['two presses on the Trigger, l ArrowDown Enter', ['press', 'press', 'l ArrowDown Enter'], ['Oslo']],
    // The press can open the list again before C# has given the text back, and the list is then the text's, as during an exit animation.
    ['l Escape, a press on the Trigger, ArrowDown Enter', ['l Escape', 'press', 'ArrowDown Enter'], ['Bern', 'Oslo']],
  ] as const) {
    const title = `port: ${name} chooses from the list that opens: ${pace} ms a key, ${delay} ms each way`;
    test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, combobox({ trigger: 'true' }));
      const box = (await page.getByTestId('trigger').boundingBox())!;
      for (const step of steps) {
        if (step === 'press') {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else {
          await type(page, step, pace);
        }
        await page.waitForTimeout(pace);
      }
      await expect.poll(() => chosen(fixture)).toMatch(/:item-press$/);
      await page.waitForTimeout(LATER);
      expect(value.map((item) => `${item}:item-press`)).toContain(await chosen(fixture));
      expect(await submits(page)).toEqual([]);
    });
  }
}

// The third review of the last fixes, 2026-12-24. An Escape before the list has shown closes it as it opens. C# answers that close a round
// trip before the list's unmount gives the text back, and the keys pressed between the two met the closed input: the Enter submitted "l".
// Where the application refuses that close, every later Enter submitted the form instead of choosing.
const PAUSED: [string, Root, Ending][] = [
  ['Combobox', combobox(), { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with autoHighlight', combobox({ autoHighlight: 'true' }), { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with Lima selected', combobox({ defaultValue: 'Lima' }), { text: 'Lima', value: 'Lima:item-press' }],
  ['Combobox of several values', combobox({ case: 'chips' }), { text: '', value: 'Bern:item-press', open: true, chips: 'Bern' }],
  ['Combobox whose application refuses the open a text asks for', combobox({ refuse: 'open' }), { text: '', value: 'null:escape-key', submits: [''] }],
  ['Combobox whose application refuses the close an Escape asks for', combobox({ refuse: 'escape' }), { text: 'Oslo', value: 'Oslo:item-press' }],
  ['mode="list"', autocomplete('list'), { text: 'l', value: 'l:input-change', submits: ['l'] }],
  ['mode="both" with autoHighlight', autocomplete('both', { autoHighlight: 'true' }), { text: 'Oslo', value: 'Oslo:item-press' }],
];
for (const [name, root, ending] of PAUSED) {
  for (const [delay, pause] of [[50, 300], [100, 450], [100, 600], [150, 750]] as const) {
    test(`port: ${name}: l Escape, ${pause} ms, ArrowDown Enter: ${delay} ms each way`, { tag: name === 'Combobox whose application refuses the close an Escape asks for' ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root);
      await type(page, 'l Escape', 30);
      await page.waitForTimeout(pause);
      await type(page, 'ArrowDown Enter', 30);
      await endsAs(page, fixture, ending, LATER);
    });
  }
}

// The owner's list of 2026-12-24, 1 b, d and e (ADR 04 Amendments 2026-12-24, "what comes behind a close of a Combobox"). In Base UI a popup that
// a press outside, a Tab or a second press on the Trigger closes has gone by the next key or press, with the text that opened it. On Server
// the keys and the press that opens it again met the closing list and its text: they chose another item or submitted the form. The steps
// are keys, and presses as `@<test id>`, on an item as `=<its text>` or, on the remove button of a chip, `#<its label>`.
const REOPENED: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'l @plain @input ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox', combobox(BEHIND), 'l Tab Shift+Tab ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter @plain @input ArrowDown ArrowDown Enter', { text: 'Lisbon', value: 'Lisbon:item-press' }],
  ['Combobox with autoHighlight', combobox({ ...BEHIND, autoHighlight: 'true' }), 'l @plain @input ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with Bern selected', combobox({ ...BEHIND, defaultValue: 'Bern' }), 'ControlOrMeta+a l @plain @input ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), 'l Tab @trigger ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), 'l Escape @trigger ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), 'l Escape @trigger l ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  // On Server the press waits for the close, and the Tab leaves before it: the list doesn't open. WebAssembly opens and closes it.
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), 'l Escape @trigger Tab', { text: '', value: '' }],
  ['Combobox', combobox(BEHIND), 'ArrowDown Tab', { text: '', value: '', opens: ['true:list-navigation', 'false:focus-out'] }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), '@trigger Tab', { text: '', value: '', opens: ['true:trigger-press', 'false:focus-out'] }],
  ['Combobox', combobox(BEHIND), 'ArrowDown Tab Shift+Tab l ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), '@trigger @trigger ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with a Trigger', combobox({ ...BEHIND, trigger: 'true' }), '@trigger @trigger ArrowDown ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
];

// The same list, 1 c (ADR 04 Amendments 2026-12-24, "a Tab selects the text C# is still to write"): the browser selects the text of an input
// a Tab brings the focus to, so the next key replaces it. On Server C# wrote the item's label after that, with the caret behind it.
const SELECTED: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Tab Shift+Tab Backspace', { text: '', value: 'null:input-clear' }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Tab Shift+Tab e ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox', combobox(BEHIND), 'ArrowDown Enter Tab Shift+Tab Backspace', { text: '', value: 'null:input-clear' }],
  ['Combobox with autoHighlight', combobox({ ...BEHIND, autoHighlight: 'true' }), 'l Enter Tab Shift+Tab b Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="list"', autocomplete('list'), 'l ArrowDown Enter Tab Shift+Tab e ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
];

// The same list, 1 e (ADR 04 Amendments 2026-12-24, "the keys that change the value run although the focus has left"): a Tab behind them
// dropped those that waited for the Enter before them.
const LEFT: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Escape Tab', { text: '', value: 'null:escape-key' }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter ControlOrMeta+a Backspace Tab', { text: '', value: 'null:input-clear' }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Backspace Tab', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox with Bern selected', combobox({ ...BEHIND, defaultValue: 'Bern' }), 'ControlOrMeta+a l e Backspace Escape Tab', { text: 'Bern', value: '' }],
  ['Combobox of several values with Bern selected', combobox({ ...BEHIND, case: 'chips', defaultValues: 'Bern' }), 'l ArrowDown Enter Backspace Tab', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern selected', combobox({ ...BEHIND, case: 'chips', defaultValues: 'Bern' }), 'l ArrowDown Enter Escape Tab', { text: '', value: ':escape-key', chips: '' }],
  ['mode="list"', autocomplete('list'), 'l ArrowDown Enter Escape Tab', { text: '', value: ':escape-key' }],
  ['mode="both" with autoHighlight', autocomplete('both', { autoHighlight: 'true' }), 'l i Tab', { text: 'Osloi', value: 'Osloi:input-change' }],
  ['mode="both" with autoHighlight', autocomplete('both', { autoHighlight: 'true' }), 'l ArrowDown Backspace Tab', { text: 'Lim', value: 'Lim:input-change' }],
  ['Combobox of several values with Bern selected', combobox({ ...BEHIND, case: 'chips', defaultValues: 'Bern' }), 'l ArrowDown Enter ArrowDown Enter Tab', { text: '', value: 'Oslo:item-press', chips: 'Oslo' }],
];

// The same rule for a press that changes the value (ADR 04 Amendments 2026-12-24, "the keys behind a press that changes the value wait for
// C#"): the letter typed right behind Clear edited the text Clear had still to empty, and one behind an item the text before the choice.
const CLEARED: [string, Root, string, Ending][] = [
  ['Combobox with a Clear and Bern selected', combobox({ ...BEHIND, clear: 'true', defaultValue: 'Bern' }), '@clear l ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox', combobox(BEHIND), 'l =Lima ControlOrMeta+a l ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['Combobox', combobox(BEHIND), 'l =Lima Backspace Tab', { text: 'Lima', value: 'Lima:item-press' }],
  ['Combobox', combobox(BEHIND), 'l =Lima ArrowDown ArrowDown Enter', { text: 'Lisbon', value: 'Lisbon:item-press' }],
  ['Combobox of several values with Bern selected', combobox({ ...BEHIND, case: 'chips', defaultValues: 'Bern' }), 'l =Lima b ArrowDown Enter', { text: '', value: 'Lima:item-press', chips: 'Lima' }],
  ['mode="list"', autocomplete('list'), 'l =Oslo x Tab', { text: 'Oslox', value: 'Oslox:input-change' }],
];

// The third review of the last fixes, 2026-12-24 (ADR 04 Amendments 2026-12-24, "a chip's remove button waits for the keys before it"): the
// press ended the wait of the Enter or the edit before it, whose choice was lost.
const several = (defaultValues: string): Root => combobox({ ...BEHIND, case: 'chips', defaultValues });
const REMOVED: [string, Root, string, Ending][] = [
  ['Combobox of several values with Bern selected', several('Bern'), 'l ArrowDown Enter #Bern', { text: '', value: 'Oslo:chip-remove-press', chips: 'Oslo' }],
  ['Combobox of several values with Elis and Bern selected', several('Elis,Bern'), 'ArrowDown Enter #Elis', { text: '', value: ':chip-remove-press', chips: '', open: true }],
  ['Combobox of several values with Elis, Lima and Bern selected', several('Elis,Lima,Bern'), 'l ArrowDown Enter Backspace #Elis', { text: '', value: 'Lima,Bern:chip-remove-press', chips: 'Lima,Bern' }],
  ['Combobox of several values with Elis, Lima and Bern selected', several('Elis,Lima,Bern'), 'l ArrowDown Enter ArrowLeft #Elis Backspace', { text: '', value: 'Lima,Bern:none', chips: 'Lima,Bern' }],
  ['Combobox of several values with Elis, Lima and Bern selected, whose chips have no key', combobox({ ...BEHIND, case: 'chips', defaultValues: 'Elis,Lima,Bern', keyed: 'false' }), 'ArrowDown ArrowDown ArrowDown Enter #Bern', { text: '', value: 'Elis:chip-remove-press', chips: 'Elis', open: true }],
];

// The same review (ADR 04 Amendments 2026-12-24, "a kept Enter is as old as its keydown"): a button of the application that empties the value
// was overtaken by the Enter before it, which waited for the keys before that and then chose over it. Where the value is empty already as
// the button is pressed, C# sees no change, and the Enter still wins (known-limitations.md).
const EMPTIED: [string, Root, string, Ending][] = [
  ['Combobox with Bern selected', combobox({ ...BEHIND, defaultValue: 'Bern' }), 'ControlOrMeta+a l ArrowDown Enter @empty', { text: '', value: 'null:empty' }],
  ['Combobox with Bern selected', combobox({ ...BEHIND, defaultValue: 'Bern' }), 'ControlOrMeta+a l ArrowDown Enter @empty @input l ArrowDown ArrowDown Enter', { text: 'Lima', value: 'Lima:item-press' }],
];

// The comparison with WebAssembly of 2026-12-24 (ADR 04 Amendments 2026-12-24, "a press on a control waits for the keys before it at a
// Combobox's input"): Clear, the form's reset and an item ended the wait of the Enter before them, whose choice nobody heard of, and
// the application's own button acted ahead of it.
const PRESSED: [string, Root, string, Ending][] = [
  ['Combobox with a Clear and Bern selected', combobox({ ...BEHIND, clear: 'true', defaultValue: 'Bern' }), 'ControlOrMeta+a l ArrowDown Enter @clear', { text: '', value: 'null:clear-press', values: ['Oslo:item-press', 'null:clear-press'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter @reset', { text: '', value: 'null:reset', values: ['Oslo:item-press', 'null:reset'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter @empty', { text: '', value: 'null:empty', values: ['Oslo:item-press', 'null:empty'] }],
  // By the keyboard too (ADR 04 Amendments 2026-12-25, "the application's button behind a choice the list still holds").
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Tab Tab Tab Tab Space', { text: '', value: 'null:empty', values: ['Oslo:item-press', 'null:empty'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter Tab Tab Tab Enter', { text: '', value: 'null:reset', values: ['Oslo:item-press', 'null:reset'] }],
  // The mouse reaches the item before its press does, and the arrows that waited moved on from there: Lisbon.
  ['Combobox of several values with Bern selected', several('Bern'), 'l Backspace ArrowDown Enter =Lima', { text: '', value: 'Bern,Oslo,Lima:item-press', chips: 'Bern,Oslo,Lima', open: true, values: ['Bern,Oslo:item-press', 'Bern,Oslo,Lima:item-press'] }],
  ['Combobox of several values with Bern selected', several('Bern'), 'l Backspace ArrowDown ArrowDown Enter =Lima', { text: '', value: 'Bern:item-press', chips: 'Bern', open: true, values: ['Bern,Lima:item-press', 'Bern:item-press'] }],
];

// The same comparison (ADR 04 Amendments 2026-12-24, "a second Escape behind one before the typed open"): the second Escape ran on the list
// the first one had taken back, and cleared nothing.
const ESCAPED: [string, Root, string, Ending][] = [
  ['Combobox with Bern selected', combobox({ ...BEHIND, defaultValue: 'Bern' }), 'ControlOrMeta+a l Escape Escape', { text: '', value: 'null:escape-key', opens: ['true:input-change', 'false:escape-key'] }],
  ['Combobox of several values with Bern selected', several('Bern'), 'l Escape Escape', { text: '', value: ':escape-key', opens: ['true:input-change', 'false:escape-key'] }],
];

// The same comparison (ADR 04 Amendments 2026-12-24, "the shortcuts that edit the text wait for the keys before them"): the browser ran them
// on the text from before the Enter, whose choice was lost.
const SHORTCUTS: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter ControlOrMeta+Backspace', { text: '', value: 'null:input-clear', values: ['Oslo:item-press', 'null:input-clear'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter ControlOrMeta+ArrowLeft y', { text: 'yOslo', value: 'Oslo:item-press', open: true }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter ControlOrMeta+a ControlOrMeta+x', { text: '', value: 'null:input-clear', values: ['Oslo:item-press', 'null:input-clear'] }],
  ['mode="list"', autocomplete('list'), 'l ArrowDown Enter ControlOrMeta+Backspace b', { text: 'b', value: 'b:input-change', open: true, values: ['l:input-change', 'Oslo:item-press', ':input-change', 'b:input-change'] }],
];

// The same comparison (ADR 04 Amendments 2026-12-24, "the keys behind a choice in a popup that holds its input"); `~` waits for the focus.
const INSIDE: [string, Root, string, Ending][] = [
  ['Combobox with its input in the popup', combobox({ trigger: 'true', popupInput: 'true', autoHighlight: 'true' }), '@trigger ~input l ControlOrMeta+a b ArrowDown Enter Enter', { text: '', value: 'Lisbon:item-press', open: true, opens: ['true:trigger-press', 'false:item-press', 'true:trigger-press'] }],
  ['Combobox with its input in the popup', combobox({ trigger: 'true', popupInput: 'true' }), '@trigger ~input l ArrowDown Enter ArrowDown', { text: '', value: 'Oslo:item-press', open: true, opens: ['true:trigger-press', 'false:item-press', 'true:list-navigation'] }],
];

// The same comparison (ADR 04 Amendments 2026-12-24, "a text no key types waits for the keys before it"): `^` is a composition, `+` a text the
// browser inserts at once.
const COMPOSED: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter ^\u00e9', { text: 'Oslo\u00e9', value: 'Oslo:item-press', open: true }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter x ^\u00e9', { text: 'Oslox\u00e9', value: 'Oslo:item-press', open: true }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter +\u{1F600}', { text: 'Oslo\u{1F600}', value: 'Oslo:item-press', open: true }],
  ['mode="list" with autoHighlight', autocomplete('list', { autoHighlight: 'true' }), 'l Enter b ^\u00e9', { text: 'Oslob\u00e9', value: 'Oslob\u00e9:input-change', open: true }],
  ['mode="list"', autocomplete('list'), 'l ArrowDown Enter ^\u00e9', { text: 'Oslo\u00e9', value: 'Oslo\u00e9:input-change', open: true }],
];
async function compose(page: Page, text: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Input.imeSetComposition', { text: '\u00b4', selectionStart: 1, selectionEnd: 1 });
  await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  // A person takes a while to compose a character, so C# answers the keys before it meanwhile.
  await page.waitForTimeout(200);
  await session.send('Input.insertText', { text });
}

for (const [name, root, steps, ending] of [...REOPENED, ...SELECTED, ...LEFT, ...CLEARED, ...REMOVED, ...EMPTIED, ...PRESSED, ...ESCAPED, ...SHORTCUTS, ...INSIDE, ...COMPOSED]) {
  for (const [pace, delay] of [[75, 50], [150, 50], [90, 100], [220, 100]] as const) {
    const title = `port: ${name}: ${steps}: ${pace} ms a step, ${delay} ms each way`;
    test(title, { tag: markOf(title, tagOf(`${name}: ${steps}`)) }, async ({ page, mode, browserName }) => {
      test.skip(/[\^+](?=[^\x00-\x7f])/.test(steps) && browserName !== 'chromium', 'the DevTools protocol makes the text');
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root);
      for (const step of steps.split(' ')) {
        if (step.startsWith('^')) {
          await compose(page, step.slice(1));
        } else if (step.startsWith('+')) {
          await page.keyboard.insertText(step.slice(1));
        } else if (step.startsWith('~')) {
          await expect(page.getByTestId(step.slice(1))).toBeFocused();
        } else if (step.startsWith('#')) {
          await page.getByLabel(`Remove ${step.slice(1)}`).click();
        } else if (step.startsWith('=')) {
          await page.getByRole('option', { name: step.slice(1), exact: true }).click();
        } else {
          await (step.startsWith('@') ? page.getByTestId(step.slice(1)).click() : page.keyboard.press(step));
        }
        // The person's time, not the page's.
        await page.waitForTimeout(pace);
      }
      await endsAs(page, fixture, ending, LATER);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "a composition that ends as it began": the keys behind it waited for an answer C# never gave, until the wait's
// bound of five seconds. `^` is a composition that Escape ends, which takes back its letter.
const ABANDONED: [string, Root, string, Ending][] = [
  ['Combobox', combobox(BEHIND), 'ArrowDown ^ Escape', { text: '', value: '', open: false, opens: ['true:list-navigation', 'false:escape-key'] }],
  ['Combobox', combobox(BEHIND), 'l ^ ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
  ['mode="list"', autocomplete('list'), 'l ^ ArrowDown Enter', { text: 'Oslo', value: 'Oslo:item-press' }],
];
for (const [name, root, steps, ending] of ABANDONED) {
  for (const [pace, delay] of [[75, 50], [220, 100]] as const) {
    test(`port: ${name}: ${steps}, a composition that Escape ends: ${pace} ms a step, ${delay} ms each way`, { tag: steps.endsWith('Enter') ? [] : '@coverage' }, async ({ page, mode, browserName }) => {
      test.skip(browserName !== 'chromium', 'the DevTools protocol makes the text');
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await open(page, mode, root);
      const session = await page.context().newCDPSession(page);
      for (const step of steps.split(' ')) {
        if (step === '^') {
          await session.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 });
          await page.waitForTimeout(200);
          await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
          await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
        } else {
          await page.keyboard.press(step);
        }
        await page.waitForTimeout(pace);
      }
      await expect(input(page)).toHaveAttribute('aria-expanded', 'false', { timeout: 2_000 });
      await endsAs(page, fixture, ending, LATER);
    });
  }
}

// ADR 04 Amendments 2026-12-25, "the key that closed a list": the Enter counted as one on the closed list, whose next open highlights the first
// item. The Enter behind the click then chose Bern.
test('port: Combobox with a Clear: the click behind a cleared choice highlights nothing, and an Enter submits', { tag: '@coverage-server' }, async ({ page, mode }) => {
  const fixture = await open(page, mode, combobox({ ...BEHIND, clear: 'true' }));
  await type(page, 'l ArrowDown Enter', 75);
  await expect(page.getByTestId('input')).toHaveValue('Oslo');
  await page.getByTestId('clear').click();
  await expect(page.getByTestId('input')).toHaveValue('');
  await page.getByTestId('input').click();
  await expect(page.getByRole('option')).toHaveCount(7);
  await expect(page.locator('[role="option"][data-highlighted]')).toHaveCount(0);
  await page.keyboard.press('Enter');

  await endsAs(page, fixture, { text: '', value: 'null:clear-press', submits: [''] }, LATER);
});

// The same comparison (ADR 04 Amendments 2026-12-24, "the keys behind an emptied text start from the chosen item"): C# answered the text before
// it had highlighted the chosen item again, so the arrow started from no item, and the Enter took the chosen one out.
for (const [pace, delay] of [[30, 50], [75, 50], [90, 50], [105, 50], [90, 100], [180, 100]] as const) {
  const title = `port: the arrow behind a text that empties the open list of a Combobox with Bern chosen moves on from Bern: ${pace} ms a key, ${delay} ms each way`;
  test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, { fixture: 'combobox-comparison', query: { case: 'chips', values: 'Bern' } });
    await page.keyboard.press('l');
    await expect(page.getByRole('option')).toHaveCount(5);
    // The page has answered the letter by now.
    await page.waitForTimeout(4 * delay);
    await type(page, 'Backspace ArrowDown Enter', pace);

    await endsAs(page, fixture, { text: '', value: 'Bern,Oslo:item-press', open: true, chips: 'Bern,Oslo' }, LATER);
  });
}

// The same comparison (ADR 04 Amendments 2026-12-24, "an application that moves the focus ends a held Enter too"): in Base UI the arrow and the
// Enter go to the field the application chose. Here they came before it could.
for (const [pace, delay] of [[15, 50], [30, 100], [75, 100]] as const) {
  test(`port: the keys before the focus an application moves on typed text choose nothing: l ArrowDown Enter: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, { fixture: 'combobox-comparison', query: { moveFocus: 'text' } });
    await type(page, 'l ArrowDown Enter', pace);

    await expect(page.getByTestId('other')).toBeFocused();
    await page.waitForTimeout(LATER);
    expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
    await expect(page.getByTestId('other')).toBeFocused();
  });
}

// The same comparison (ADR 04 Amendments 2026-12-24, "a tap waits as a press does"): a tap went ahead of the Enter before it, which then chose
// over it, or ended its wait, and the choice was lost. An item prevents the `pointerdown`, so that its tap makes a click alone.
const TAPPED: [string, Root, string, Ending][] = [
  ['Combobox with a Clear and Bern selected', combobox({ ...BEHIND, clear: 'true', defaultValue: 'Bern' }), 'ControlOrMeta+a l ArrowDown Enter @clear', { text: '', value: 'null:clear-press', values: ['Oslo:item-press', 'null:clear-press'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter @reset', { text: '', value: 'null:reset', values: ['Oslo:item-press', 'null:reset'] }],
  ['Combobox', combobox(BEHIND), 'l ArrowDown Enter @empty', { text: '', value: 'null:empty', values: ['Oslo:item-press', 'null:empty'] }],
  ['Combobox with its input in the popup', combobox({ ...BEHIND, trigger: 'true', popupInput: 'true' }), '.trigger ~input l ArrowDown Enter @plain', { text: '', value: 'Oslo:item-press', opens: ['true:trigger-press', 'false:item-press'] }],
  // The keys the page keeps for the input inside the popup, from the press on the trigger on.
  ['Combobox with its input in the popup', combobox({ ...BEHIND, trigger: 'true', popupInput: 'true' }), '.trigger l ArrowDown Enter @plain', { text: '', value: 'Oslo:item-press', opens: ['true:trigger-press', 'false:item-press'] }],
  ['Combobox of several values with Bern selected', several('Bern'), 'l Backspace ArrowDown Enter =Lima', { text: '', value: 'Bern,Oslo,Lima:item-press', chips: 'Bern,Oslo,Lima', open: true, values: ['Bern,Oslo:item-press', 'Bern,Oslo,Lima:item-press'] }],
  // ADR 04 Amendments 2026-12-25, "a recorded press on something that has gone": the tap can come before the page has the list, which then judges it
  // once the chip has gone.
  ['Combobox of several values with four selected', several('Bern,Oslo,Lima,Elis'), 'l Backspace Backspace -Oslo', { text: '', value: 'Bern,Lima:chip-remove-press', chips: 'Bern,Lima', open: true, opens: ['true:input-change'] }],
];
test.describe('port: a tap behind keys that wait', () => {
  test.use({ hasTouch: true });
  for (const [name, root, steps, ending] of TAPPED) {
    for (const [pace, delay] of [[75, 50], [150, 50], [90, 100], [220, 100]] as const) {
      const title = `${name}: ${steps}: ${pace} ms a step, ${delay} ms each way`;
      test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode, browserName }) => {
        test.skip(browserName !== 'chromium', 'the DevTools protocol makes the touches');
        if (mode === 'server') {
          await delayCircuit(page, delay);
        }
        const fixture = await open(page, mode, root);
        for (const step of steps.split(' ')) {
          if (step.startsWith('.')) {
            // The mouse opens the popup: a finger's press on the trigger focuses the popup and not its input, as in Base UI.
            await page.getByTestId(step.slice(1)).click();
          } else if (step.startsWith('~')) {
            await expect(page.getByTestId(step.slice(1))).toBeFocused();
          } else if (step.startsWith('@')) {
            await tapAt(page, await pointOf(page.getByTestId(step.slice(1))));
          } else if (step.startsWith('-')) {
            await tapAt(page, await pointOf(page.getByLabel(`Remove ${step.slice(1)}`)));
          } else if (step.startsWith('=')) {
            const item = page.getByRole('option', { name: step.slice(1), exact: true });
            // The list is in its place, and the finger comes down on the item.
            await expect.poll(() => item.evaluate((element) => {
              const { x, y, width, height } = element.getBoundingClientRect();
              return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
            await tapAt(page, await pointOf(item));
          } else {
            await page.keyboard.press(step);
          }
          // The person's time, not the page's.
          await page.waitForTimeout(pace);
        }
        await endsAs(page, fixture, ending, LATER);
      });
    }
  }
});

// The same comparison (ADR 04 Amendments 2026-12-24, "a press ends on the control it began on"): the chip before went during the touch, and
// the click went to the chip that had moved under the finger.
test.describe('port: a tap on a chip whose neighbor goes meanwhile', () => {
  test.use({ hasTouch: true });
  for (const [root, chips] of [[several('Bern,Oslo,Lima,Elis'), 'their own key'], [combobox({ ...BEHIND, case: 'chips', defaultValues: 'Bern,Oslo,Lima,Elis', keyed: 'false' }), 'no key']] as const) {
    for (const [first, second, left] of [['Bern', 'Oslo', 'Lima,Elis'], ['Oslo', 'Lima', 'Bern,Elis']] as const) {
      for (const delay of [50, 100]) {
        test(`removes that chip, ${second} behind ${first}, on chips with ${chips}: ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode, browserName }) => {
          test.skip(browserName !== 'chromium', 'the DevTools protocol makes the touches');
          if (mode === 'server') {
            await delayCircuit(page, delay);
          }
          const fixture = await open(page, mode, root);
          const session = await page.context().newCDPSession(page);
          const touch = async (label: string): Promise<void> => {
            const box = (await page.getByLabel(`Remove ${label}`).boundingBox())!;
            await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
          };
          const release = async (): Promise<void> => {
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          };
          await touch(first);
          await release();
          await touch(second);
          await expect(page.getByLabel(`Remove ${first}`)).toHaveCount(0);
          await release();

          await endsAs(page, fixture, { text: '', value: `${left}:chip-remove-press`, chips: left }, LATER);
        });
      }
    }
  }
});

// The review of 2026-12-29. A press on an item or a chip's remove button ended on what the page held to be the same control: an item that showed a
// hint by then was none, and a mouse that had slid off by a few pixels still pressed. A press beside the items dropped the letters that waited.
const comparison = (query: Record<string, string> = {}): Root => ({ fixture: 'combobox-comparison', query });
/** The place of an element that has come to rest under the point. */
async function placeOf(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect.poll(() => target.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  return (await target.boundingBox())!;
}
for (const delay of [100, 200]) {
  const speed = `${delay} ms each way`;
  const start = async (page: Page, mode: RenderMode, root: Root): Promise<Locator> => {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    const fixture = await open(page, mode, root);
    // The answers to the attaches have come by now.
    await page.waitForTimeout(6 * delay);
    return fixture;
  };

  test(`port: a mouse press on an item that shows a hint while it is highlighted chooses that item: ${speed}`, { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, comparison({ hint: 'true' }));
    await page.keyboard.press('ArrowDown');
    const item = page.getByRole('option', { name: /^Lisbon/ });
    const { x, y, width, height } = await placeOf(item);
    await page.waitForTimeout(6 * delay);
    await page.mouse.move(x + width / 2, y + height / 2, { steps: 4 });
    await page.mouse.down();
    await expect(item).toHaveText(/Enter chooses it/);
    await page.mouse.up();

    await endsAs(page, fixture, { text: 'Lisbon', value: 'Lisbon:item-press' }, LATER);
  });

  // The page still shows Oslo where C# has Lima already. On WebAssembly the list has changed by the press, which is on Lima.
  test(`port: a press on an item without a key right behind a letter chooses that item or none: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, comparison({ keyless: 'true' }));
    await page.keyboard.press('ArrowDown');
    const { x, y, width, height } = await placeOf(page.getByRole('option').nth(1));
    await page.waitForTimeout(6 * delay);
    await page.keyboard.press('l');
    await page.mouse.click(x + width / 2, y + height / 2);

    await endsAs(page, fixture, mode === 'server' ? { text: 'l', value: '', open: true } : { text: 'Lima', value: 'Lima:item-press' }, LATER);
  });

  // Commands have no `Value`, so C# asks the page whether the item it has the click for still shows the text that was pressed. The letter behind the
  // press comes behind the command, which empties the input; on rc.2's Server the `l` stayed.
  for (const keyed of [true, false]) {
    test(`port: a press on a command with${keyed ? '' : 'out'} a key right behind a letter runs that command${keyed ? '' : ' or none'}: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const fixture = await start(page, mode, comparison({ commands: 'true', ...(keyed ? {} : { keyless: 'true' }) }));
      await page.keyboard.press('ArrowDown');
      const { x, y, width, height } = await placeOf(page.getByRole('option').nth(1));
      await page.waitForTimeout(6 * delay);
      await page.keyboard.press('l');
      await page.mouse.click(x + width / 2, y + height / 2);
      await page.keyboard.press('x');

      const runs = mode === 'wasm' ? ['run=Lima'] : keyed ? ['run=Oslo'] : [];
      await endsAs(page, fixture, runs.length > 0 ? { text: 'x', value: 'null:item-press', open: true } : { text: 'lx', value: '', open: true }, LATER);
      expect(await recorded(fixture, 'data-app')).toEqual(runs);
    });
  }

  // The mouse has been on the command for a while, so the first click asks nothing and closes the list in C#. The page still shows it for a round
  // trip, and the second click came from there.
  test(`port: a double click on a command runs it once: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, comparison({ commands: 'true' }));
    await page.keyboard.press('ArrowDown');
    const { x, y, width, height } = await placeOf(page.getByRole('option').nth(1));
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.waitForTimeout(6 * delay);
    await page.mouse.dblclick(x + width / 2, y + height / 2);

    await expect(page.getByRole('option')).toHaveCount(0);
    await page.waitForTimeout(6 * delay);
    expect(await recorded(fixture, 'data-app')).toEqual(['run=Oslo']);
  });

  // On rc.2's Server the letter joins the text the arrow has still to replace.
  test(`port: a letter behind an arrow is there after a press on the padding of the list: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, ROOTS['mode="both"']);
    await page.addStyleTag({ content: '[data-testid=list] { padding-top: 40px; }' });
    await page.keyboard.press('ArrowDown');
    const { x, y } = await placeOf(page.getByTestId('list'));
    await page.waitForTimeout(6 * delay);
    await type(page, 'l ArrowDown i', 15);
    await page.mouse.click(x + 10, y + 15);

    await endsAs(page, fixture, { text: 'Osloi', value: 'Osloi:input-change', open: true }, LATER);
  });

  // The list prevents the item's `pointerdown`, as Base UI does, so the browser sends a click to the list and nothing to the next item.
  test(`port: a mouse that slides from an item on to the next one chooses nothing: ${speed}`, { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, comparison());
    await page.keyboard.press('ArrowDown');
    const { x, y, width, height } = await placeOf(page.getByRole('option').nth(1));
    await page.waitForTimeout(6 * delay);
    await page.mouse.move(x + width / 2, y + height - 2, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height + 4, { steps: 3 });
    await page.mouse.up();

    await endsAs(page, fixture, { text: '', value: '', open: true }, LATER);
  });

  test(`port: a mouse that slides off a chip's remove button before its release removes nothing: ${speed}`, { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await start(page, mode, comparison({ case: 'chips', values: 'Bern,Oslo' }));
    const { x, y, height } = await placeOf(page.getByLabel('Remove Bern'));
    await page.mouse.move(x + 2, y + height / 2, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(x - 3, y + height / 2, { steps: 3 });
    await page.mouse.up();

    await endsAs(page, fixture, { text: '', value: '', chips: 'Bern,Oslo' }, LATER);
  });
}

// ADR 04 Amendments 2026-12-26, "an arrow behind the clear of a typed text": the server stops while the list's scripts attach, and takes the
// first arrow's highlight, the letter and the scripts' answers together. rc.2 chose Bern here too; the build before the fix failed in a fifth
// of the runs, so the L2 title of that amendment is the proof.
for (const stall of [350, 370, 390]) {
  test(`port: b e ArrowDown r ArrowDown Enter chooses the first item where the server stops for ${stall} ms before the letter: 330 ms a key, 100 ms each way`, { tag: '@coverage' }, async ({ page, mode }) => {
    const server = await stallingCircuit(page, 100);
    const fixture = await open(page, mode, ROOTS.Combobox);
    await page.waitForTimeout(500);

    await type(page, 'b e ArrowDown', 330);
    await page.waitForTimeout(230);
    server.stall(stall);
    await page.waitForTimeout(100);
    await type(page, 'r ArrowDown Enter', 330);

    await endsAs(page, fixture, { text: 'Bern', value: 'Bern:item-press' }, 1_000);
  });
}
