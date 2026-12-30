import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FAULTS, kindOf, report, type Kind, type Run } from './compare';
import { cellsOf, listNames, withPauses } from './lists';

// What WebAssembly ends on: Oslo chosen and submitted, the list closed.
const run = (changes: Partial<Run> = {}): Run => ({
  list: 'typed', name: 'one value', steps: 'l D N N', mode: 'server', speed: [15, 50], start: 'null',
  fields: { input: 'Oslo' }, records: { 'value-changes': 'Oslo:item-press', value: 'Oslo' }, chips: '', submits: ['city=Oslo'], holds: ['city=Oslo'], open: [], focus: 'input', errors: [], ...changes,
});
const bern = { 'value-changes': 'Bern:item-press', value: 'Bern' };

describe('the comparison with WebAssembly', () => {
  it.each<[Kind, string, Partial<Run>]>([
    ['same', 'the same end', {}],
    ['rest', 'another focus', { focus: '' }],
    ['rest', 'another callback', { records: { ...run().records, 'open-changes': 'true:input-change' } }],
    ['other', 'another item', { fields: { input: 'Bern' }, records: bern, submits: ['city=Bern'] }],
    ['other', 'the right item after another one', { records: { 'value-changes': 'Bern:item-press Oslo:item-press', value: 'Oslo' } }],
    ['submit', 'the form submitted twice', { submits: ['city=Oslo', 'city=Oslo'] }],
    ['submit', 'the form submitted with the value from before', { submits: ['city='] }],
    ['lost', 'no item', { fields: { input: 'l' }, records: { 'value-changes': '', value: 'null' }, submits: [] }],
    ['unsent', 'no submission', { submits: [] }],
    ['other', 'another value left in the form', { holds: ['city=Bern'] }],
    ['lost', 'no value left in the form', { holds: ['city='] }],
    ['text', 'another text', { fields: { input: 'Osl' } }],
    ['open', 'the list left open', { open: ['input'] }],
    ['failed', 'a run that failed', { failed: 'Error: closed' }],
  ])('sorts as "%s" a run with %s', (kind, _, changes) => {
    expect(kindOf(run(changes), [run({ mode: 'wasm' })])).toBe(kind);
  });

  it('takes each of the ends WebAssembly has for the same keys, and none without one', () => {
    const wanted = [run(), run({ fields: { input: 'Bern' }, records: bern, submits: ['city=Bern'] })];

    expect([kindOf(run(wanted[1]), wanted), kindOf(run(), []), kindOf(run(), [run({ failed: 'Error' })])]).toEqual(['same', 'unknown', 'unknown']);
  });

  it('names a run whose step found nothing on WebAssembly either', () => {
    const empty = run({ note: 'Error: nothing at click:plain' });

    expect([kindOf(empty, [empty, empty]), kindOf(run(), [run(), empty]), kindOf(run({ submits: [] }), [empty])]).toEqual(['empty', 'same', 'unsent']);
  });

  // Such a run was no fault once, whatever it ended on.
  it('sorts a run whose press met another item than the one it was aimed at by its end, and counts it once more', () => {
    const missed = { missed: ['Bern for item:Oslo'] };
    const runs = [run({ ...missed, records: bern }), run({ ...missed, submits: ['city=Oslo', 'city=Oslo'] }), run({ ...missed, submits: [] }), run({ ...missed, focus: '' }), run(missed)];
    const { text, faults } = report([run({ mode: 'wasm' })], new Map([['now', runs]]), FAULTS);

    expect(runs.map((other) => kindOf(other, [run()]))).toEqual(['other', 'submit', 'unsent', 'rest', 'same']);
    expect([faults, /of these, a press that met something else +4 /.test(text), text.includes('pressed Bern for item:Oslo')]).toEqual([true, true, true]);
  });

  // 46 cells pressed buttons their page did not have, and ended alike on both.
  it('finds what each root asks for and each step presses on the page of the root', () => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'Iodine.Headless.Blazor.Fixtures.Client');
    const files = readdirSync(fixtures, { recursive: true, encoding: 'utf8' }).filter((file) => /^(?!bin|obj).*\.razor$/.test(file)).map((file) => readFileSync(join(fixtures, file), 'utf8'));
    // Markup and code; the head of a file only documents.
    const pageOf = (name: string): string => files.filter((text) => text.includes(`Name="${name}"`)).join('\n').replace(/@\*.*?\*@/gs, '');
    const missing = listNames().flatMap(cellsOf).flatMap(({ root, steps }) => {
      const page = pageOf(root.page);
      return [
        // Every page reads `case` in its base class, and the host reads `animations`.
        ...Object.entries(root.query ?? {}).filter(([name, value]) => name !== 'animations' && !page.includes(name === 'case' ? `"${value}"` : `("${name}"`)).map(([name, value]) => `${name}=${value}`),
        ...[...steps.matchAll(/@(?:click|tap|call|focus):([\w-]+)/g)].map(([, id]) => id!).filter((id) => !page.includes(`data-testid="${id}"`)),
      ].map((name) => `${root.page}: ${name}`);
    });

    expect([...new Set(missing)]).toEqual([]);
  });

  it('counts a change to the value the page starts with as none', () => {
    const wanted = [run({ start: '5', records: { 'value-changes': '' }, submits: [] })];

    expect(kindOf(run({ start: '5', records: { 'value-changes': '5:input-change' }, submits: [] }), wanted)).toBe('rest');
  });

  it('fails for a fault alone, and names its sequence and speed', () => {
    const wanted = [run({ mode: 'wasm' })];
    const faulty = report(wanted, new Map([['now', [run(), run({ speed: [75, 100], submits: [] })]]]), FAULTS);
    const clean = report(wanted, new Map([['now', [run(), run({ focus: '' })]]]), FAULTS);

    expect([faulty.faults, clean.faults, /typed: one value: l D N N\n.*WebAssembly: .*\n +now: 1 of 2, at 75\/100/.test(faulty.text)]).toEqual([true, false, true]);
  });

  it('has a root and a speed for each sequence of every list, and puts a pause behind each key but the last', () => {
    expect(listNames().flatMap(cellsOf).every((cell) => cell.root.page !== '' && cell.speeds.length > 0)).toBe(true);
    expect(withPauses('l D N', [150, 900])).toEqual(['l @wait:150 D N', 'l @wait:900 D N', 'l D @wait:150 N', 'l D @wait:900 N']);
  });
});
