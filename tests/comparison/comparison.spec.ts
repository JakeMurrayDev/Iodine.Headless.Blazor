/// <reference types="node" />
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '../browser/helpers/test';
import { runCell, type Speed } from './cell';
import { cellsOf } from './lists';

// One test runs a cell at all its speeds and writes a line per run; it passes whatever the cell ends on. compare.ts judges.
const out = process.env.COMPARISON_OUT!;
const only = process.env.COMPARISON_ONLY;
for (const { list, name, root, steps, speeds, repeat } of (process.env.COMPARISON_LISTS ?? '').split(',').filter(Boolean).flatMap(cellsOf)) {
  if (only && !`${name}: ${steps}`.includes(only)) {
    continue;
  }
  test(`${list}: ${name}: ${steps}`, async ({ workerContext, mode }) => {
    // On WebAssembly nothing is on its way, so the delay is none and only the pace can matter.
    const runs: Speed[] = mode === 'server' ? speeds.flatMap((speed) => Array<Speed>(Number(process.env.COMPARISON_REPEAT ?? repeat)).fill(speed)) : [...new Set(speeds.map(([pace]) => pace))].flatMap((pace) => [[pace, 0], [pace, 0]] as Speed[]);
    for (const speed of runs) {
      const run = { list, name, steps, mode, speed, start: root.start ?? root.query?.defaultValue ?? root.query?.defaultValues ?? root.query?.value ?? 'null' };
      const end = await runCell(workerContext, mode, root, steps, speed, process.env.COMPARISON_LOG === '1').catch((error: unknown) => ({ failed: String(error).slice(0, 300) }));
      appendFileSync(join(out, `${list}.jsonl`), `${JSON.stringify({ ...run, ...end })}\n`);
    }
  });
}
