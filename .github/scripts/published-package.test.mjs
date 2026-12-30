// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { differences, packageEntries } from './published-package.mjs';

describe('the package nuget.org serves', () => {
  let folder;

  /** @param {string} name @param {Record<string, string>} files */
  function pack(name, files) {
    const source = join(folder, `${name}-files`);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(source, path, '..'), { recursive: true });
      writeFileSync(join(source, path), text);
    }
    const file = join(folder, `${name}.nupkg`);
    execFileSync('zip', ['-q', '-r', file, '.'], { cwd: source });
    return packageEntries(file);
  }

  const files = { '[Content_Types].xml': '<Types />', 'lib/net11.0/Library.dll': 'code' };
  beforeAll(() => (folder = mkdtempSync(join(tmpdir(), 'published-package-'))));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('is the verified one when only the signature was added', () => {
    const verified = pack('verified', files);
    expect([...verified.keys()].toSorted()).toEqual(['[Content_Types].xml', 'lib/net11.0/Library.dll']);
    expect(differences(pack('signed', { ...files, '.signature.p7s': 'signature' }), verified)).toEqual([]);
  });

  it('is another one when an entry differs, is missing or was added', () => {
    const verified = pack('first', files);
    expect(differences(pack('changed', { ...files, 'lib/net11.0/Library.dll': 'other' }), verified)).toEqual(['not the verified content: lib/net11.0/Library.dll']);
    expect(differences(pack('types', { ...files, '[Content_Types].xml': '<Other />' }), verified)).toEqual(['not the verified content: [Content_Types].xml']);
    expect(differences(pack('less', { '[Content_Types].xml': '<Types />' }), verified)).toEqual(["missing from nuget.org's package: lib/net11.0/Library.dll"]);
    expect(differences(pack('more', { ...files, 'build/extra.targets': 'x' }), verified)).toEqual(["only in nuget.org's package: build/extra.targets"]);
  });
});
