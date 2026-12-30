/// <reference types="node" />
// Sorts the runs of comparison.spec.ts by how they differ from WebAssembly's on the same keys.
import { readFileSync } from 'node:fs';
import type { End } from './cell';

export interface Run extends End {
  list: string;
  name: string;
  steps: string;
  mode: 'server' | 'wasm';
  speed: number[];
  /** The value the root starts with. */
  start: string;
  failed?: string;
}

export const KINDS = {
  other: 'another choice or value',
  submit: 'a submission nobody made, or with other data',
  lost: 'a choice or a change lost',
  unsent: 'a submission lost',
  text: 'another text',
  open: 'a popup left open',
  closed: 'a popup closed',
  rest: 'only the focus or a callback',
  same: 'as WebAssembly',
  empty: 'as WebAssembly, a step with nothing to act on',
  failed: 'the run failed',
  unknown: 'no WebAssembly run',
} as const;
export type Kind = keyof typeof KINDS;

/** The kinds a release must explain (CONTEXT.md). */
export const FAULTS: readonly Kind[] = ['other', 'submit', 'lost', 'unsent', 'text', 'open', 'failed', 'unknown'];

// What the application was told of values and choices, and what it holds; not texts, opens or highlights.
const isChange = (name: string): boolean => /(^|-)(changes|clicks|value|values|app|saved)$/.test(name) && !/^(input|open)-/.test(name);
const entries = (run: Run): [string, string[]][] =>
  Object.entries(run.records).filter(([name]) => isChange(name)).sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => [name, text.split(/[ |]/).filter((entry) => entry !== '' && !entry.endsWith(':input-change'))]);
const isCallback = (name: string): boolean => /-(changes|clicks)$/.test(name) || name === 'clicks';
// A value the page holds from the start is nothing it was told.
const changes = (run: Run): string[] =>
  entries(run).flatMap(([name, list]) => list.filter((entry) => isCallback(name) || ![run.start, 'null', 'nothing'].includes(entry)).map((entry) => `${name}:${entry}`));
// The values one after the other. A change to the value that is there already (`null:input-clear` with nothing chosen) leaves the page
// as it was.
const steps = (list: readonly string[], start: string): string[] =>
  list.map((entry) => entry.replace(/:[a-z-]+$/, '') || 'null').filter((value, index, all) => value !== (index === 0 ? start : all[index - 1]));
const values = (run: Run): string =>
  JSON.stringify([
    entries(run).map(([name, list]) => [name, name.endsWith('-changes') ? steps(list, run.start) : list]),
    run.chips,
    Object.values(run.fields).filter((value) => value === 'on' || value === 'off'),
    run.holds,
  ]);
// What its forms would send, without what was there from the start.
const held = (run: Run): string[] => run.holds.flatMap((data) => [...new URLSearchParams(data)]).filter(([, value]) => value !== '' && value !== run.start).map(([name, value]) => `${name}=${value}`);
const texts = (run: Run): string => JSON.stringify(run.fields);
const popups = (run: Run): string => JSON.stringify([...run.open].sort());

/**
 * How a run differs from every one of WebAssembly's. Where those end in several ways, each of them is right.
 */
export function kindOf(run: Run, wanted: readonly Run[]): Kind {
  if (run.failed !== undefined) {
    return 'failed';
  }
  const right = wanted.filter((other) => other.failed === undefined);
  if (right.length === 0) {
    return 'unknown';
  }
  const like = (...parts: ((run: Run) => string)[]): boolean => right.some((other) => parts.every((part) => part(other) === part(run)));
  const submits = (other: Run): string => JSON.stringify(other.submits);
  if (like(values, submits, texts, popups)) {
    // A cell whose step found nothing on WebAssembly either says less than it seems to.
    const alike = right.every((other) => other.note?.includes('nothing at')) ? 'empty' : 'same';
    return like(values, submits, texts, popups, (other) => JSON.stringify([other.focus, other.records])) ? alike : 'rest';
  }
  if (!like(values)) {
    // Something the application was told, or a form holds, that WebAssembly never says is a wrong choice; without that, one is missing.
    const told = new Set(right.flatMap((other) => [...changes(other), ...held(other)]));
    if ([...changes(run), ...held(run)].some((change) => !told.has(change))) {
      return 'other';
    }
  }
  if (!like(submits) && run.submits.some((data) => right.every((other) => other.submits.filter((sent) => sent === data).length < run.submits.filter((sent) => sent === data).length))) {
    return 'submit';
  }
  if (!like(values)) {
    return 'lost';
  }
  if (!like(submits)) {
    return 'unsent';
  }
  if (!like(texts)) {
    return 'text';
  }
  if (like(popups)) {
    // Each of the ends is one of WebAssembly's, only not all of the same run.
    return 'rest';
  }
  return right.every((other) => run.open.length > other.open.length) ? 'open' : 'closed';
}

export const readRuns = (path: string): Run[] => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Run);

const keyOf = (run: Run): string => `${run.list}: ${run.name}: ${run.steps}`;
const endOf = (run: Run): string => run.failed ?? [Object.entries(run.fields).map(([name, text]) => `${name}="${text}"`).join(' '), ...Object.entries(run.records).filter(([name, text]) => isChange(name) && text).map(([name, text]) => `${name}=${text.slice(-80)}`), run.chips && `chips=${run.chips}`, `submits=${run.submits.length}${run.submits.length > 0 ? `(${run.submits.join('; ')})` : ''}`, run.open.length > 0 && `open=${run.open.join(',')}`, `focus=${run.focus}`, run.note, run.missed && `pressed ${run.missed.join(', ')}`].filter(Boolean).join(' ');

/**
 * The table and the rows behind it.
 * @param builds The Server runs by the build's name.
 * @param shown The kinds whose sequences are listed.
 */
export function report(wasm: readonly Run[], builds: ReadonlyMap<string, readonly Run[]>, shown: readonly Kind[]): { text: string; faults: boolean } {
  const wanted = new Map<string, Run[]>();
  for (const run of wasm) {
    wanted.set(keyOf(run), [...(wanted.get(keyOf(run)) ?? []), run]);
  }
  const lines: string[] = [];
  const counts = new Map([...builds].map(([build, runs]) => {
    const byKind = new Map<Kind, Run[]>();
    for (const run of runs) {
      const kind = kindOf(run, wanted.get(keyOf(run)) ?? []);
      byKind.set(kind, [...(byKind.get(kind) ?? []), run]);
    }
    return [build, byKind] as const;
  }));
  lines.push(['', ...[...builds].map(([build, runs]) => `${build} (${runs.length} runs)`)].map((cell, index) => cell.padEnd(index === 0 ? 46 : 26)).join(''));
  for (const [kind, title] of Object.entries(KINDS) as [Kind, string][]) {
    lines.push([title, ...[...counts.values()].map((byKind) => {
      const runs = byKind.get(kind) ?? [];
      return runs.length === 0 ? '0' : `${runs.length} (${new Set(runs.map(keyOf)).size} sequences)`;
    })].map((cell, index) => cell.padEnd(index === 0 ? 46 : 26)).join(''));
  }
  // The page can have done what it was pressed for, which isn't what the step names. The end decides about the run all the same.
  lines.push(['of these, a press that met something else', ...[...counts.values()].map((byKind) => String([...byKind].filter(([kind]) => kind !== 'same' && kind !== 'empty').flatMap(([, runs]) => runs).filter((run) => run.missed !== undefined).length))]
    .map((cell, index) => cell.padEnd(index === 0 ? 46 : 26)).join(''));
  for (const kind of shown) {
    const keys = [...new Set([...counts.values()].flatMap((byKind) => (byKind.get(kind) ?? []).map(keyOf)))].sort();
    if (keys.length > 0) {
      lines.push('', `-- ${KINDS[kind]}`);
    }
    for (const key of keys) {
      lines.push(key, `    WebAssembly: ${[...new Set((wanted.get(key) ?? []).map(endOf))].join(' | ')}`);
      for (const [build, byKind] of counts) {
        const runs = (byKind.get(kind) ?? []).filter((run) => keyOf(run) === key);
        const total = (builds.get(build) ?? []).filter((run) => keyOf(run) === key).length;
        if (runs.length > 0) {
          lines.push(`    ${build}: ${runs.length} of ${total}, at ${[...new Set(runs.map((run) => run.speed.join('/')))].join(' ')}: ${[...new Set(runs.map(endOf))].slice(0, 3).join(' | ')}`);
        }
      }
    }
  }
  return { text: lines.join('\n'), faults: [...counts.values()].some((byKind) => FAULTS.some((kind) => (byKind.get(kind) ?? []).length > 0)) };
}
