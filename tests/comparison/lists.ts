/// <reference types="node" />
// The lists of lists/*.json as the cells they stand for. A list:
//   roots   by name, a page of the fixture host (cell.ts, `Root`)
//   speeds  [between two steps, each way, joined for] in ms
//   repeat  runs of a cell at each speed on Server (1); WebAssembly runs it twice at each pace
//   cells   by root, the sequences
//   pauses  as further sequences, each one again with each of these pauses behind each of its keys but the last
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Root, Speed } from './cell';

const folder = join(dirname(fileURLToPath(import.meta.url)), 'lists');

export interface Cell {
  list: string;
  name: string;
  root: Root;
  steps: string;
  speeds: readonly Speed[];
  repeat: number;
}

interface List {
  roots: Record<string, Root & { speeds?: Speed[] }>;
  speeds: Speed[];
  repeat?: number;
  cells: Record<string, string[]>;
  pauses?: number[];
}

export const listNames = (): string[] => readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();

export function withPauses(steps: string, pauses: readonly number[]): string[] {
  const keys = steps.split(' ');
  return keys.slice(0, -1).flatMap((_, index) => pauses.map((pause) => [...keys.slice(0, index + 1), `@wait:${pause}`, ...keys.slice(index + 1)].join(' ')));
}

export function cellsOf(list: string): Cell[] {
  const { roots, speeds, repeat = 1, cells, pauses } = JSON.parse(readFileSync(join(folder, `${list}.json`), 'utf8')) as List;
  return Object.entries(cells).flatMap(([name, sequences]) => {
    const root = roots[name];
    if (!root) {
      throw new Error(`${list}: no root ${name}`);
    }
    const all = pauses ? sequences.flatMap((steps) => withPauses(steps, pauses)) : sequences;
    return [...new Set(all)].map((steps) => ({ list, name, root, steps, speeds: root.speeds ?? speeds, repeat }));
  });
}
