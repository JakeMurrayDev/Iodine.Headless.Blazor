import type { Locator, Page } from '@playwright/test';
import { delayCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';

// The keys that wait at a Combobox's or an Autocomplete's input (ADR 04 Amendments 2026-12-23): in Base UI each key runs in a
// commit of its own, so the next one meets the text, the list and the highlight it left. On Server a key whose predecessor C#
// has not answered waits, and they run one by one. Run back to back, or dropped by a key that could not wait, they chose another
// item, submitted another text or lost a letter. Every row ends as WebAssembly ends it, whatever the pace of the keys.

const CITIES = 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis';

interface Root {
  fixture: 'combobox-root-b' | 'autocomplete-root';
  query: Record<string, string>;
}

const combobox = (query: Record<string, string> = {}): Root => ({ fixture: 'combobox-root-b', query: { items: CITIES, form: 'true', ...query } });
const autocomplete = (mode: string, query: Record<string, string> = {}): Root => ({ fixture: 'autocomplete-root', query: { items: 'cities', mode, ...query } });

const ROOTS = {
  'Combobox with autoHighlight': combobox({ autoHighlight: 'true' }),
  'Combobox with Bern selected': combobox({ defaultValue: 'Bern' }),
  'Combobox of several values with Bern selected': combobox({ case: 'chips', defaultValues: 'Bern' }),
  'Combobox of several values with Bern selected and autoHighlight': combobox({ case: 'chips', defaultValues: 'Bern', autoHighlight: 'true' }),
  'Combobox of several values with Bern, Oslo and Lima selected': combobox({ case: 'chips', defaultValues: 'Bern,Oslo,Lima' }),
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
  // An Escape among edits and arrows.
  ['mode="list" with autoHighlight', 'b e Backspace Escape ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="list" with autoHighlight', 'l Escape ArrowDown Enter Enter', { text: 'Oslo', value: 'Oslo:item-press', submits: ['Oslo'] }],
  ['mode="list" with autoHighlight', 'l Escape Backspace ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['mode="both" with autoHighlight and the text Bern', 'ControlOrMeta+a l Escape ArrowLeft x', { text: 'xl', value: 'xl:input-change', open: true }],
  ['mode="both" with autoHighlight and the text Bern', 'ArrowDown Escape Escape Enter', { text: '', value: ':escape-key', submits: [''] }],
  ['Combobox with autoHighlight', 'l Backspace Escape ArrowDown Enter', { text: 'Bern', value: 'Bern:item-press' }],
  ['Combobox with Bern selected', 'ArrowDown Escape Escape Enter', { text: '', value: 'null:escape-key', submits: [''] }],
  ['Combobox of several values with Bern selected', 'l Backspace Escape', { text: '', value: '', chips: 'Bern', opens: ['true:input-change', 'false:escape-key'] }],
  // A chip that an Enter has just added, and chips behind one that is on its way out: the page learns of both round trips later.
  ['Combobox of several values with Bern selected and autoHighlight', 'l Enter Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern selected', 'l ArrowDown Enter Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern selected and autoHighlight', 'l Enter ArrowLeft Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
  ['Combobox of several values with Bern, Oslo and Lima selected', 'ArrowLeft ArrowLeft ArrowLeft Delete Delete', { text: '', value: 'Lima:none', chips: 'Lima' }],
  ['Combobox of several values with Bern, Oslo and Lima selected', 'ArrowLeft Backspace Backspace', { text: '', value: 'Bern:none', chips: 'Bern' }],
];

const input = (page: Page): Locator => page.getByTestId('input');

async function open(page: Page, mode: RenderMode, root: Root): Promise<Locator> {
  await page.goto(`/${mode}/${root.fixture}?${new URLSearchParams(root.query)}`);
  const fixture = page.locator(`[data-fixture="${root.fixture}"][data-interactive="true"][data-attached="true"]`);
  await expect(fixture).toBeAttached();
  // The text the form would post, as the browser submits it.
  await page.evaluate(() => {
    const submits: string[] = [];
    (window as unknown as { submits: string[] }).submits = submits;
    window.addEventListener('submit', () => submits.push((document.querySelector('[data-testid=input]') as HTMLInputElement).value), true);
  });
  await input(page).focus();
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
  const state = async (): Promise<Ending> => ({
    text: await input(page).inputValue(),
    value: (await recorded(fixture, 'data-value-changes')).at(-1) ?? '',
    submits: await page.evaluate(() => (window as unknown as { submits: string[] }).submits),
    open: (await input(page).getAttribute('aria-expanded')) === 'true',
    chips: (await page.locator('[aria-label^="Remove "]').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('aria-label')!.slice(7)))).join(','),
    ...(ending.opens ? { opens: await recorded(fixture, 'data-open-changes') } : {}),
  });
  const expected = { submits: [], open: false, chips: '', ...ending };
  await expect.poll(state).toEqual(expected);
  // Nothing more comes of the keys.
  await page.waitForTimeout(quietMs);
  expect(await state()).toEqual(expected);
}

for (const [root, keys, ending] of rows) {
  for (const [pace, delay] of [[15, 50], [130, 50], [75, 100]] as const) {
    test(`port: ${root}: ${keys}: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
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
  test(`port: mode="list" with autoHighlight, with an exit animation: l Escape l Enter chooses the first match: ${pace} ms a key, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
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

// A press on a chip's remove button removes that chip, also while the page has still to show or to report what an earlier press
// left; without a `@key` Blazor then gives the button the next chip.
for (const keyed of [true, false]) {
  for (const [pace, delay] of [[30, 100], [150, 100], [400, 50]] as const) {
    test(`port: the remove buttons of two chips ${keyed ? 'with' : 'without'} a @key, pressed one after the other, remove those chips: ${pace} ms a press, ${delay} ms each way`, { tag: keyed ? '@coverage-wasm' : [] }, async ({ page, mode }) => {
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

// A press on an item comes after the keys before it: the letters of keys that still wait are not written behind its label.
for (const root of ['mode="inline"', 'mode="both" with autoHighlight'] as const) {
  for (const [pace, delay] of [[15, 50], [75, 100]] as const) {
    test(`port: ${root}: a press on an item right behind ArrowDown and a letter chooses it, with its label as the text: ${pace} ms a key, ${delay} ms each way`, { tag: root === 'mode="inline"' ? '@coverage-wasm' : [] }, async ({ page, mode }) => {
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
      const box = (await oslo.boundingBox())!;
      await type(page, 'ArrowDown i', pace);
      await page.waitForTimeout(pace);
      await page.mouse.click(box.x + 8, box.y + box.height / 2);
      await endsAs(page, fixture, { text: 'Oslo', value: 'Oslo:item-press' }, 3 * delay);
    });
  }
}
