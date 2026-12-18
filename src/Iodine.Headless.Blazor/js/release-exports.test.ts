// @vitest-environment node
/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A Release build trims each module's entry to the exports C# calls (`runtimeExports` in build.mjs), so a call whose export
// the list does not name works in every Debug run and fails in the package alone ("The value 'updateByElement' is not a
// function", 1.0.0-rc.2). This builds both configurations from the csproj's own entries and compares them.
const library = fileURLToPath(new URL('..', import.meta.url));

const entries = [...readFileSync(join(library, 'Iodine.Headless.Blazor.csproj'), 'utf8').matchAll(/<IodineJsEntry Include="([^"]+)" Out="([^"]+)"/g)]
  .map(([, source, out]) => ({ source: source!, out: out! }));

/** The names a built module exports, from its one `export{local as name,...}` list. */
function exportsOf(code: string): string[] {
  const list = /export\s*\{([^}]*)\};?\s*(?:\/\/#.*)?\s*$/.exec(code)?.[1] ?? '';
  return list.split(',').map((item) => item.trim().split(/\s+as\s+/).at(-1)!).filter(Boolean);
}

function build(configuration: 'Debug' | 'Release', root: string): Map<string, string[]> {
  const outdir = join(root, configuration);
  execFileSync(process.execPath, [
    join(library, 'js/build.mjs'), '--root', library, '--outdir', relative(library, outdir), '--configuration', configuration,
    ...entries.flatMap(({ source, out }) => ['--entry', `${source}=${out}`]),
  ]);
  return new Map(entries.map(({ source, out }) => [source, exportsOf(readFileSync(join(outdir, `${out}.js`), 'utf8'))]));
}

/**
 * The exports C# calls: the identifier of each `Invoke…Async` call, a literal or a constant. `TwinHandle.cs` is left out: it
 * calls the methods of the object `attach` answered, and `update` is also an export of `positioning` for its unit tests.
 */
function calledExports(): string[] {
  const code = readdirSync(library, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.cs') && !/^(?:bin|obj)\b|TwinHandle\.cs$/.test(path))
    .map((path) => readFileSync(join(library, path), 'utf8'))
    .join('\n');
  const constants = new Map([...code.matchAll(/const string (\w+) = "([^"]+)"/g)].map(([, name, value]) => [name!, value!]));
  const names = [...code.matchAll(/\bInvoke(?:Module)?(?:Void)?Async(?:<[^(]*>)?\(\s*(?:"([^"]+)"|([A-Z]\w*)\s*,)/g)]
    .map(([, literal, constant]) => literal ?? constants.get(constant!) ?? constant!);
  return [...new Set(names)].sort();
}

describe('the exports of a Release build', () => {
  let temporary: string;
  let debug: Map<string, string[]>;
  let release: Map<string, string[]>;

  beforeAll(() => {
    temporary = mkdtempSync(join(tmpdir(), 'iodine-release-exports-'));
    debug = build('Debug', temporary);
    release = build('Release', temporary);
  });

  afterAll(() => rmSync(temporary, { recursive: true, force: true }));

  it('port: every module keeps its attach, and the initializer its callbacks', { tags: ['coverage'] }, () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const [source, names] of release) {
      expect(names, source).toContain(source === 'js/initializer.ts' ? 'beforeWebStart' : 'attach');
    }
  });

  it('port: no export that C# calls is trimmed', () => {
    const called = calledExports();
    expect(called).toEqual(expect.arrayContaining(['attach', 'markRuntime', 'retainExit', 'updateByElement']));
    const trimmed = [...debug].flatMap(([source, names]) =>
      names.filter((name) => called.includes(name) && !release.get(source)!.includes(name)).map((name) => `${source}: ${name}`));
    expect(trimmed).toEqual([]);
  });
});
