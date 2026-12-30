// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  checkAssembly,
  checkEngineBanner,
  checkJavaScript,
  checkNuspec,
  checkPackageEntries,
  checkSize,
  checkSymbols,
  checkTexts,
  engineOutput,
  engineOutputByBanner,
  engineVersions,
  jsModules,
} from './assert-package.mjs';

// ADR 10 decision 1 and ADR 07 decision 4: what the one NuGet package contains. The entry names are those of the
// package `dotnet pack` produces (listed with `unzip -Z1`), and nothing else may be in it (ADR 10 Amendments 2026-12-15):
// 1.0.0-rc.1 and rc.2 shipped a test's case table as `content/` and `contentFiles/`, which a list of forbidden names missed.
const modules = ['Iodine.Headless.Blazor.lib.module', 'js/dom', 'js/positioning'];
const complete = [
  '_rels/.rels',
  'Iodine.Headless.Blazor.nuspec',
  'LICENSE',
  'README.md',
  'THIRD-PARTY-NOTICES.md',
  'analyzers/dotnet/cs/Iodine.Headless.Blazor.Generators.dll',
  'build/Iodine.Headless.Blazor.PackageAssets.json',
  'build/Iodine.Headless.Blazor.targets',
  'build/Microsoft.AspNetCore.StaticWebAssets.targets',
  'buildMultiTargeting/Iodine.Headless.Blazor.targets',
  'buildTransitive/Iodine.Headless.Blazor.targets',
  'docs/base-ui-to-iodine.md',
  'icon.png',
  'lib/net11.0/Iodine.Headless.Blazor.dll',
  'lib/net11.0/Iodine.Headless.Blazor.xml',
  'staticwebassets/Iodine.Headless.Blazor.5055uwdyua.lib.module.js',
  'staticwebassets/js/chunks/chunk-24LABQGS.js',
  'staticwebassets/js/chunks/held-submit-VB2NK6UJ.js',
  'staticwebassets/js/dom.js',
  'staticwebassets/js/positioning.js',
  '[Content_Types].xml',
  'package/services/metadata/core-properties/nuget.psmdcp',
];

describe('package content', () => {
  it('accepts the package `dotnet pack` produces', () => {
    expect(checkPackageEntries(complete, modules)).toEqual([]);
  });

  it.each(complete.filter((name) => !name.includes('/chunks/')))('reports a package without %s', (entry) => {
    const problems = checkPackageEntries(complete.filter((name) => name !== entry), modules);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^missing: /);
    expect(problems[0]).toContain(entry.includes('.lib.module') ? 'the JavaScript initializer' : entry.includes('psmdcp') ? 'psmdcp' : entry);
  });

  it('reports a package whose staticwebassets hold no JavaScript at all (the JavaScript build did not run)', () => {
    const problems = checkPackageEntries(complete.filter((name) => !name.startsWith('staticwebassets/')), modules);
    expect(problems.join('\n')).toContain('staticwebassets');
  });

  it.each([
    ['the test data the Razor SDK globbed as content', 'content/js/test-support/transition-evaluation.cases.json'],
    ['its contentFiles copy', 'contentFiles/any/net11.0/js/test-support/transition-evaluation.cases.json'],
    ['the internal analyzers assembly', 'analyzers/dotnet/cs/Iodine.Headless.Blazor.Analyzers.dll'],
    ['a sourcemap', 'staticwebassets/js/dom.js.map'],
    ['a module no IodineJsEntry item names', 'staticwebassets/js/toolbar.js'],
    ['a chunk name esbuild does not write', 'staticwebassets/js/chunks/shared.js'],
    ['a chunk of a module that no module loads on demand', 'staticwebassets/js/chunks/combobox-VB2NK6UJ.js'],
    ['a second target framework', 'lib/net10.0/Iodine.Headless.Blazor.dll'],
    ['a library symbol file', 'lib/net11.0/Iodine.Headless.Blazor.pdb'],
    ['a second fingerprint of the initializer', 'staticwebassets/Iodine.Headless.Blazor.aaaaaaaaaa.lib.module.js'],
  ])('reports %s as unexpected', (_, entry) => {
    const problems = checkPackageEntries([...complete, entry], modules);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('unexpected: ');
    expect(problems[0]).toContain(entry);
  });

  it('takes the modules from the project file, so a new IodineJsEntry item is required in the package', () => {
    const project = `
      <IodineJsEntry Include="js/initializer.ts" Out="Iodine.Headless.Blazor.lib.module" />
      <IodineJsEntry Include="js/dom.ts" Out="js/dom" />
      <IodineJsOutput Include="@(IodineJsEntry->'wwwroot/%(Out).js')" />`;
    expect(jsModules(project)).toEqual(['Iodine.Headless.Blazor.lib.module', 'js/dom']);
    expect(checkPackageEntries(complete, [...modules, 'js/toast'])).toEqual(['missing: staticwebassets/js/toast.js']);
  });

  it('reports a package over the size ceiling', () => {
    expect(checkSize(2_400_000)).toEqual([]);
    expect(checkSize(4_000_000)).toEqual([expect.stringContaining('4000000 bytes')]);
  });
});

describe('the packed JavaScript', () => {
  const initializer = 'staticwebassets/Iodine.Headless.Blazor.5055uwdyua.lib.module.js';
  const sources = {
    [initializer]: 'import{a}from"./js/chunks/chunk-24LABQGS.js";export function beforeStart(){a()}',
    'staticwebassets/js/dom.js': 'import"./chunks/chunk-24LABQGS.js";export{t as attach}from"./chunks/chunk-MRCTZCWJ.js";',
    'staticwebassets/js/chunks/chunk-24LABQGS.js': 'export const a=()=>{};',
    'staticwebassets/js/chunks/chunk-MRCTZCWJ.js': 'export const t=()=>import("./chunk-24LABQGS.js");',
  };

  it('accepts minified modules whose imports are all in the package', () => {
    expect(checkJavaScript(sources)).toEqual([]);
  });

  it('reports an import the package lacks, static, re-exported or dynamic, with the file that makes it', () => {
    const { 'staticwebassets/js/chunks/chunk-MRCTZCWJ.js': _, ...withoutChunk } = sources;
    expect(checkJavaScript(withoutChunk)).toEqual(['staticwebassets/js/dom.js imports ./chunks/chunk-MRCTZCWJ.js, which the package lacks']);
    expect(checkJavaScript({ 'staticwebassets/js/dom.js': 'const m=()=>import("./gone.js");' })).toEqual([
      'staticwebassets/js/dom.js imports ./gone.js, which the package lacks',
    ]);
  });

  it('reports a chunk nothing imports (a file of an older build)', () => {
    expect(checkJavaScript({ ...sources, 'staticwebassets/js/chunks/chunk-OLDCHUNK.js': 'export{};' })).toEqual([
      'staticwebassets/js/chunks/chunk-OLDCHUNK.js: no packed module imports it (a chunk of another build)',
    ]);
  });

  it('reports JavaScript of a Debug build: a sourcemap reference, or line comments esbuild keeps when it does not minify', () => {
    expect(checkJavaScript({ 'staticwebassets/js/dom.js': 'export{};\n//# sourceMappingURL=dom.js.map\n' })).toEqual([
      'staticwebassets/js/dom.js: JavaScript of a Debug build (pack with -c Release)',
    ]);
    expect(checkJavaScript({ 'staticwebassets/js/dom.js': '// js/dom.ts\nexport const a = 1;\n' })).toHaveLength(1);
  });
});

describe('the packed texts', () => {
  const packed = {
    LICENSE: 'MIT',
    'THIRD-PARTY-NOTICES.md': 'Base UI',
    'README.md': '# Iodine',
    'docs/base-ui-to-iodine.md': '# From Base UI',
    'lib/net11.0/Iodine.Headless.Blazor.xml': '<member name="T:Iodine.Headless.Blazor.TabsRoot`1">',
  };
  const repository = {
    LICENSE: 'MIT',
    'THIRD-PARTY-NOTICES.md': 'Base UI',
    'src/Iodine.Headless.Blazor/README.md': '# Iodine',
    'docs/guides/base-ui-to-iodine.md': '# From Base UI',
  };
  const check = (changes = {}) => {
    const entries = { ...packed, ...changes };
    return checkTexts((entry) => entries[entry], (path) => repository[path]);
  };

  it("accepts the repository's own texts", () => {
    expect(check()).toEqual([]);
  });

  it('reports a text that is not the repository\'s, and a documentation file without a type', () => {
    expect(check({ LICENSE: '' })).toEqual(["LICENSE is not the repository's LICENSE"]);
    expect(check({ 'README.md': '# Older' })).toEqual(["README.md is not the repository's src/Iodine.Headless.Blazor/README.md"]);
    expect(check({ 'lib/net11.0/Iodine.Headless.Blazor.xml': '<doc />' })).toEqual(['lib/net11.0/Iodine.Headless.Blazor.xml documents no type']);
  });
});

describe('the nuspec', () => {
  const commit = '5b3cb5cc1bf2fb9baa2c95c6f8fb60c3753e0989';
  const nuspec = `<package><metadata>
    <id>Iodine.Headless.Blazor</id>
    <version>1.0.0</version>
    <license type="expression">MIT</license>
    <icon>icon.png</icon>
    <readme>README.md</readme>
    <projectUrl>https://jakemurraydev.github.io/Iodine.Headless.Blazor/</projectUrl>
    <repository type="git" url="https://github.com/JakeMurrayDev/Iodine.Headless.Blazor" commit="${commit}" />
    <dependencies>
      <group targetFramework="net11.0">
        <dependency id="Microsoft.AspNetCore.Components.Web" version="11.0.0" exclude="Build,Analyzers" />
      </group>
    </dependencies>
  </metadata></package>`;

  it('accepts the one target framework with the one pinned dependency', () => {
    expect(checkNuspec(nuspec, '11.0.0')).toEqual([]);
  });

  it.each([
    ['the license expression', '<license type="expression">MIT</license>', '<license type="file">LICENSE</license>', 'license'],
    ['the icon', '<icon>icon.png</icon>', '', 'icon'],
    ['the README', '<readme>README.md</readme>', '', 'readme'],
    ['the repository commit', `commit="${commit}"`, '', 'commit'],
    ['the dependency version', 'version="11.0.0" exclude', 'version="11.0.0-rc.2.26504.105" exclude', 'Microsoft.AspNetCore.Components.Web 11.0.0-rc.2.26504.105'],
    ['the one dependency', '</group>', '<dependency id="MinVer" version="8.0.0" /></group>', 'MinVer 8.0.0'],
    ['the one target framework', '</dependencies>', '<group targetFramework="net10.0" /></dependencies>', 'net10.0'],
    ['no content files', '</dependencies>', '</dependencies><contentFiles><files include="any/x.json" /></contentFiles>', 'contentFiles'],
  ])('reports a nuspec that does not keep %s', (_, from, to, expected) => {
    const problems = checkNuspec(nuspec.replace(from, to), '11.0.0');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });
});

// A custom attribute's blob: the prolog, each string with its length, no named arguments (ECMA-335 II.23.3).
const attribute = (/** @type {string[]} */ ...values) =>
  Buffer.concat([Buffer.from([1, 0]), ...values.map((value) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])), Buffer.from([0, 0])]);
const guid = Buffer.from('067ae53b0cb68d419d521629fc9e3785', 'hex');
const codeView = Buffer.concat([Buffer.from('RSDS'), guid, Buffer.from([1, 0, 0, 0]), Buffer.from('/_/src/Iodine.Headless.Blazor/obj/Iodine.Headless.Blazor.pdb\0')]);
const commit = '5b3cb5cc1bf2fb9baa2c95c6f8fb60c3753e0989';
const identity = { version: '1.0.0', commit, baseUi: 'v1.9.0' };
const metadata = [attribute(`1.0.0+${commit}`), attribute('BaseUIVersion', 'v1.9.0'), attribute('IsTrimmable', 'True'), attribute('IsAotCompatible', 'True'), attribute('Release')];
const assembly = Buffer.concat([Buffer.from('MZ'), ...metadata, codeView]);

describe("the library's assembly", () => {
  it('accepts the version with its commit, the Base UI pin, the trimming and AOT marks and the Release configuration', () => {
    expect(checkAssembly(assembly, identity)).toEqual([]);
  });

  it.each([
    ['another commit', 0, 'InformationalVersion'],
    ['no BaseUIVersion', 1, 'BaseUIVersion'],
    ['no IsTrimmable', 2, 'IsTrimmable'],
    ['no IsAotCompatible', 3, 'IsAotCompatible'],
    ['a Debug build', 4, 'Release'],
  ])('reports an assembly with %s', (_, index, expected) => {
    const problems = checkAssembly(Buffer.concat([Buffer.from('MZ'), ...metadata.filter((__, at) => at !== index), codeView]), identity);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });
});

describe('the symbol package', () => {
  const entries = ['_rels/.rels', 'Iodine.Headless.Blazor.nuspec', 'lib/net11.0/Iodine.Headless.Blazor.pdb', '[Content_Types].xml', 'package/services/metadata/core-properties/nuget.psmdcp'];
  const map = `{"documents":{"/_/*":"https://raw.githubusercontent.com/JakeMurrayDev/Iodine.Headless.Blazor/${commit}/*"}}`;
  const pdb = (/** @type {string} */ sourceLink) => Buffer.concat([Buffer.from('BSJB'), guid, Buffer.from('....'), Buffer.from(sourceLink), Buffer.from('\x82\x99version', 'latin1')]);

  it("accepts the assembly's portable symbols with a Source Link map to the commit on GitHub", () => {
    expect(checkSymbols(entries, pdb(map), assembly, commit)).toEqual([]);
  });

  it.each([
    ['symbols of another assembly', entries, Buffer.concat([Buffer.from('BSJB'), Buffer.from(map)]), 'does not match'],
    ['Windows symbols', entries, Buffer.concat([Buffer.from('Microsoft C/C++ MSF 7.00'), guid, Buffer.from(map)]), 'portable'],
    ['no Source Link map', entries, pdb(''), 'Source Link'],
    ['a map to another commit', entries, pdb(map.replace(commit, 'f'.repeat(40))), 'Source Link'],
    ['a map of local paths (not a CI build)', entries, pdb(map.replace('/_/', '/home/me/')), 'Source Link'],
    ['an unexpected file', [...entries, 'lib/net11.0/Iodine.Headless.Blazor.dll'], pdb(map), 'unexpected: lib/net11.0/Iodine.Headless.Blazor.dll'],
  ])('reports %s', (_, names, symbols, expected) => {
    const problems = checkSymbols(names, symbols, assembly, commit);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });
});

// ADR 07 Amendments 2026-10-27 (issue 16): the vendored Floating UI dist files carry no legal comment, so the notice
// ships as the `/*! … */` comment of js/floating-ui.ts, which esbuild keeps inline in js/positioning.js (the engine's only
// importer, pinned by the module-graph lint). Minification renames `computePosition`, so the output is found by name.
const versions = { core: '1.8.0', dom: '1.8.0', utils: '0.2.12' };
const banner =
  '/*! Floating UI: @floating-ui/core 1.8.0, @floating-ui/dom 1.8.0, @floating-ui/utils 0.2.12 | MIT License | Copyright (c) 2021-present Floating UI contributors | https://floating-ui.com | Full notice: THIRD-PARTY-NOTICES.md */';
const minifiedEngine = 'function Ae(t,e,n){return t.x+e}const Ie={clippingAncestors:1};export{Ae as computePosition};';

describe('the Floating UI banner in the packed js/positioning.js', () => {
  it('@verifies ADR-07/1 accepts the minified engine output that carries the wrapper banner inline, and reports one that lacks it', () => {
    expect(checkEngineBanner(`${minifiedEngine.slice(0, 40)}${banner}\n${minifiedEngine.slice(40)}`, versions)).toEqual([]);
    const problems = checkEngineBanner(minifiedEngine, versions);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('staticwebassets/js/positioning.js');
    expect(problems[0]).toContain('Floating UI');
  });

  it('reports a legal comment that does not name Floating UI', () => {
    const problems = checkEngineBanner(`/*! some other notice, MIT */${minifiedEngine}`, versions);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('no /*! … */ legal comment naming Floating UI');
  });

  it.each([
    ['@floating-ui/core 1.8.0', banner.replace('@floating-ui/core 1.8.0', '@floating-ui/core 1.7.0')],
    ['@floating-ui/dom 1.8.0', banner.replace('@floating-ui/dom 1.8.0', '@floating-ui/dom')],
    ['@floating-ui/utils 0.2.12', banner.replace('@floating-ui/utils 0.2.12', '@floating-ui/utils')],
    ['MIT', banner.replace('MIT License', 'licence')],
    ['Copyright (c) 2021-present Floating UI contributors', banner.replace('Copyright (c) 2021-present Floating UI contributors', '')],
  ])('reports a banner that does not name %s', (expected, stale) => {
    const problems = checkEngineBanner(`${stale}${minifiedEngine}`, versions);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(expected);
  });

  it('reads the pinned versions from package.json (the dom dependency and the core and utils overrides)', () => {
    expect(engineVersions({ devDependencies: { '@floating-ui/dom': '1.9.1' }, overrides: { '@floating-ui/core': '1.9.0', '@floating-ui/utils': '0.3.0' } })).toEqual({
      core: '1.9.0',
      dom: '1.9.1',
      utils: '0.3.0',
    });
  });
});

// ADR 07 Amendments 2026-10-28 (settled by the orchestrator; M4 track 5): once a second entry imports positioning (the
// popup module), esbuild moves the engine and its legal comment into a shared chunk and js/positioning.js becomes a
// re-export, so the check finds the output whose inputs include js/floating-ui.ts in the build's inputs manifest.
describe('the packed output that bundles the engine', () => {
  const inputs = {
    'wwwroot/js/positioning.js': ['js/positioning.ts'],
    'wwwroot/js/popup.js': ['js/popup.ts'],
    'wwwroot/js/chunks/chunk-MRCTZCWJ.js': ['js/floating-ui.ts', 'js/positioning.ts', '../../node_modules/@floating-ui/core/dist/floating-ui.core.mjs'],
  };

  it('is the chunk whose inputs include the wrapper, as its packed static web asset', () => {
    expect(engineOutput(inputs)).toBe('staticwebassets/js/chunks/chunk-MRCTZCWJ.js');
  });

  it('is js/positioning.js while positioning is the only importer, and nothing without the wrapper', () => {
    expect(engineOutput({ 'wwwroot/js/positioning.js': ['js/floating-ui.ts', 'js/positioning.ts'] })).toBe('staticwebassets/js/positioning.js');
    expect(engineOutput({ 'wwwroot/js/dom.js': ['js/dom.ts'] })).toBe(null);
  });

  it('names the chunk in a missing-banner report', () => {
    const problems = checkEngineBanner(minifiedEngine, versions, 'staticwebassets/js/chunks/chunk-MRCTZCWJ.js');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('staticwebassets/js/chunks/chunk-MRCTZCWJ.js');
  });
});

// skip-js-build.yml packs prebuilt outputs, so no build writes the inputs manifest: without `--inputs` the check finds the
// output by the legal comment esbuild keeps in the output that bundles js/floating-ui.ts (it had assumed js/positioning.js,
// which since the shared chunk only re-exports the engine, so the release check of v1.0.0-rc.1 failed on a correct package).
describe('the packed output that bundles the engine, without an inputs manifest', () => {
  const chunk = 'staticwebassets/js/chunks/chunk-W52VLABL.js';
  const sources = {
    'staticwebassets/Iodine.Headless.Blazor.5055uwdyua.lib.module.js': 'export function afterStarted(){}',
    'staticwebassets/js/positioning.js': 'import{a as e}from"./chunks/chunk-W52VLABL.js";export{e as computePosition};',
    [chunk]: `${banner}\n${minifiedEngine}`,
    'staticwebassets/js/dom.js': '/*! not the engine, MIT */export const x=1;',
  };

  it('is the packed JavaScript file that carries the Floating UI legal comment, here the shared chunk', () => {
    expect(engineOutputByBanner(sources)).toBe(chunk);
    expect(checkEngineBanner(sources[chunk], versions, chunk)).toEqual([]);
  });

  it('is js/positioning.js when the engine is inline there', () => {
    expect(engineOutputByBanner({ 'staticwebassets/js/positioning.js': `${banner}${minifiedEngine}` })).toBe('staticwebassets/js/positioning.js');
  });

  it('is nothing when no packed JavaScript carries the comment, or the comment is outside staticwebassets', () => {
    expect(engineOutputByBanner({ ...sources, [chunk]: minifiedEngine })).toBe(null);
    expect(engineOutputByBanner({ 'docs/notes.js': banner })).toBe(null);
  });
});
