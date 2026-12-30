#!/usr/bin/env node
// Compares Blazor Server with WebAssembly, key by key (CONTEXT.md). From anywhere, after `npm ci`:
//
//   node tests/comparison/run.mjs                      every list, on the working tree
//   node tests/comparison/run.mjs combobox-typed menu  these lists
//
//   --only <text>      only the cells whose root and steps hold this text
//   --host <url>       a fixture host that runs already, of another build for instance
//   --name <build>     the build's column in the table (`server`); its runs are kept as artifacts/comparison/<build>/<list>.jsonl
//   --with <builds>    further columns, by the names of earlier runs, separated by commas
//   --keep-wasm        takes WebAssembly's runs from the last time; needed where a host serves another build
//   --workers <n>      pages at a time (6)
//   --repeat <n>       runs of a cell at each speed on Server
//   --again            runs nothing, and sorts the runs kept from the last time
//   --all              lists the sequences of every difference, also where only the focus or a callback differs
//   --late <script>    compares WebAssembly with itself instead, with this script (`popup`, or `(popup|portal)` for several) 600 ms late, as on a page's first open
//   --log              keeps what happened on each page, in the runs' file
//
// The exit code is 0 when no run ended on another value, submission or text than WebAssembly's, or with a popup left open.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FAULTS, KINDS, readRuns, report } from './compare.ts';
import { listNames } from './lists.ts';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    only: { type: 'string' }, host: { type: 'string' }, name: { type: 'string' }, with: { type: 'string' },
    workers: { type: 'string', default: '6' }, repeat: { type: 'string' }, 'keep-wasm': { type: 'boolean' }, again: { type: 'boolean' }, all: { type: 'boolean' }, log: { type: 'boolean' }, late: { type: 'string' },
  },
});
const name = values.name ?? (values.late ? `late-${values.late}` : 'server');
const lists = positionals.length > 0 ? positionals : listNames();
const unknown = lists.filter((list) => !listNames().includes(list));
if (unknown.length > 0) {
  throw new Error(`no list ${unknown.join(', ')}; there are ${listNames().join(', ')}`);
}

const folder = join(repository, 'artifacts/comparison');
const fileOf = (/** @type {string} */ build, /** @type {string} */ list) => join(folder, build, `${list}.jsonl`);

/** @param {'server' | 'wasm'} mode @param {string} build @param {string} [late] */
function run(mode, build, late) {
  mkdirSync(join(folder, build), { recursive: true });
  lists.forEach((list) => rmSync(fileOf(build, list), { force: true }));
  const { status } = spawnSync('npx', ['playwright', 'test', '-c', 'tests/comparison/playwright.config.ts', `--project=${mode}`, `--workers=${values.workers}`], {
    cwd: repository,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, COMPARISON_LISTS: lists.join(','), COMPARISON_OUT: join(folder, build), ...(values.only && { COMPARISON_ONLY: values.only }), ...(values.host && { COMPARISON_HOST: values.host }), ...(values.repeat && { COMPARISON_REPEAT: values.repeat }), ...(values.log && { COMPARISON_LOG: '1' }), ...(late && { COMPARISON_LATE: late }) },
  });
  if (status !== 0) {
    throw new Error(`the ${mode} runs did not finish`);
  }
}

if (!values['keep-wasm'] && !values.again) {
  run('wasm', 'wasm');
}
if (!values.again) {
  run(values.late ? 'wasm' : 'server', name, values.late);
}

const mine = (/** @type {import('./compare.ts').Run} */ { list, name, steps }) => lists.includes(list) && (!values.only || `${name}: ${steps}`.includes(values.only));
const builds = [name, ...(values.with?.split(',') ?? [])];
const runsOf = (/** @type {string} */ build) => lists.flatMap((list) => (existsSync(fileOf(build, list)) ? readRuns(fileOf(build, list)) : [])).filter(mine);
const { text, faults } = report(runsOf('wasm'), new Map(builds.map((build) => [build, runsOf(build)])), values.all ? Object.keys(KINDS).filter((kind) => kind !== 'same') : FAULTS);
console.log(`\n${text}`);
process.exitCode = faults ? 1 : 0;
