// @vitest-environment node
/// <reference types="node" />
// L3 lint (ADR 06 §1; the sweep of 2026-12-02): every module that creates a twin channel hands each handle it returns to C#
// to `disposeOnLost`, so a module added later cannot leave a lost circuit's listeners running. The one exception is
// `interactions`, whose handle channels send through `request` and `invoke`, which never mark a channel lost; its handles
// leave with the circuit through `disposeWithCircuit`, as those of every module without a channel do (2026-12-15).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const directory = dirname(fileURLToPath(import.meta.url));
const exempt = new Set(['twin.ts', 'interactions.ts']);

function count(source: string, call: string): number {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return code.split(call).length - 1;
}

const modules = readdirSync(directory)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts') && !exempt.has(file))
  .map((file) => ({ file, source: readFileSync(join(directory, file), 'utf8') }))
  .filter(({ source }) => count(source, 'createTwinChannel(') > 0);

const attaching = readdirSync(directory)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && file !== 'twin.ts')
  .map((file) => ({ file, source: readFileSync(join(directory, file), 'utf8') }))
  .filter(({ source }) => /export (function|const) attach\b/.test(source));

describe('twin channels', () => {
  it('port: the lint finds the modules that create a twin channel', () => {
    expect(modules.length).toBeGreaterThan(15);
  });

  it.each(modules.map(({ file, source }) => ({ file, created: count(source, 'createTwinChannel('), disposed: count(source, 'disposeOnLost(') })))(
    'port: $file hands every handle of a channel it creates to disposeOnLost',
    ({ created, disposed }) => {
      expect(disposed).toBeGreaterThanOrEqual(created);
    },
  );

  it.each(attaching)("port: $file's handles are disposed when the Server circuit closes", ({ source }) => {
    expect(count(source, 'disposeOnLost(') + count(source, 'disposeWithCircuit(')).toBeGreaterThan(0);
  });

  // Issue 549 (decision record 21): the server sends an attach again when the connection took it or its answer, and the page
  // takes it once.
  it('port: the lint finds the modules that export attach', () => {
    expect(attaching.length).toBeGreaterThan(20);
  });

  it.each(attaching)("port: $file's attach takes an attach sent again once", ({ source }) => {
    expect(source).toMatch(/^export const attach = keyedAttach\(/m);
    expect(source).not.toMatch(/^export function attach\(/m);
  });
});
