// ADR 10 decision 1 and ADR 07 decision 4: asserts what the one NuGet package contains.
//
//   node .github/scripts/assert-package.mjs path/to/Iodine.Headless.Blazor.<version>.nupkg [--inputs iodine-js.inputs.json]
//
// The package holds the files listed below and nothing else (ADR 10 Amendments 2026-12-15): a file nobody listed fails,
// whatever put it there. The JavaScript modules are the project file's `IodineJsEntry` items, and the shared chunks are the
// files those modules import, each of which must be packed. The script also checks the JavaScript (minified, as a Release
// build writes it), the nuspec, the licence, notices, README and guide against the repository's, the assembly's metadata, the package's size and, when the `.snupkg` lies beside the
// package, the symbols and their Source Link map. What it compares with (the project file, the pinned versions) is read at
// the commit the nuspec names, unless that is the checked-out commit, whose working tree is read: release.yml runs main's
// scripts on the package of an earlier tag.
//
// The packed output that bundles the Floating UI
// engine must carry the engine's legal comment (ADR 07 Amendments 2026-10-27, issue 16): the vendored dist files have none,
// so the notice is the `/*! … */` comment of js/floating-ui.ts, the wrapper only positioning imports. That output is
// js/positioning.js while positioning is the engine's only importer; once a second entry imports positioning, esbuild moves
// the engine into a shared chunk, which the build's inputs manifest names (`--inputs`, ADR 07 Amendments 2026-10-28). The
// output is found by its inputs, not its text, because minification renames `computePosition`.
//
// Without `--inputs` (skip-js-build.yml packs prebuilt outputs, so no build writes the manifest), the output is the packed
// JavaScript file that carries a legal comment naming Floating UI: esbuild keeps a `/*! … */` comment in the output that
// bundles the module that wrote it, so that file is the one that bundles the wrapper. When no file carries one, the check
// fails as a missing banner does.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageId = 'Iodine.Headless.Blazor';
const repositoryUrl = 'https://github.com/JakeMurrayDev/Iodine.Headless.Blazor';
const projectFile = `src/${packageId}/${packageId}.csproj`;

/** The target framework and the one runtime dependency (ADR 10 decision 5 and Amendments 2026-10-20). */
const targetFramework = 'net11.0';
const dependency = 'Microsoft.AspNetCore.Components.Web';

/**
 * The size the package may reach, in bytes: 3 MiB, a third more than the 2.36 MB of 2026-12-15. Every file is on the list,
 * so the ceiling catches what grows inside one: a resource or debug information embedded in the assembly, JavaScript that is
 * not minified, a dependency bundled twice. Raise it with the reason when the library has grown.
 */
const sizeCeiling = 3 * 1024 * 1024;

/** The packed positioning entry, which bundles the Floating UI engine while it is the engine's only importer. */
const engineEntry = 'staticwebassets/js/positioning.js';

/** The engine wrapper, the input that marks the output that bundles the engine. */
const engineWrapper = 'js/floating-ui.ts';

/**
 * Finds the packed output that bundles the Floating UI engine.
 * @param {Record<string, string[]>} inputsByOutput the build's inputs manifest: each output under wwwroot/ with its inputs
 * @returns {string | null} the output's packed static web asset name, or `null` when no output bundles the wrapper
 */
export function engineOutput(inputsByOutput) {
  const output = Object.entries(inputsByOutput).find(([, inputs]) => inputs.includes(engineWrapper))?.[0];
  return output === undefined ? null : `staticwebassets/${output.replace(/^wwwroot\//, '')}`;
}

/** The files of the package besides its JavaScript: exact names, or a pattern where the packing tool picks the name. */
const files = [
  '_rels/.rels',
  '[Content_Types].xml',
  { description: 'package/services/metadata/core-properties/*.psmdcp', pattern: /^package\/services\/metadata\/core-properties\/[^/]+\.psmdcp$/ },
  `${packageId}.nuspec`,
  'LICENSE',
  'README.md',
  'THIRD-PARTY-NOTICES.md',
  'icon.png',
  'docs/base-ui-to-iodine.md',
  `lib/${targetFramework}/${packageId}.dll`,
  `lib/${targetFramework}/${packageId}.xml`,
  `analyzers/dotnet/cs/${packageId}.Generators.dll`,
  // The static web assets' manifest and its imports, written by the Razor SDK.
  `build/${packageId}.PackageAssets.json`,
  `build/${packageId}.targets`,
  'build/Microsoft.AspNetCore.StaticWebAssets.targets',
  `buildMultiTargeting/${packageId}.targets`,
  `buildTransitive/${packageId}.targets`,
];

/** The files of the symbol package. */
const symbolFiles = [
  '_rels/.rels',
  '[Content_Types].xml',
  { description: 'package/services/metadata/core-properties/*.psmdcp', pattern: /^package\/services\/metadata\/core-properties\/[^/]+\.psmdcp$/ },
  `${packageId}.nuspec`,
  `lib/${targetFramework}/${packageId}.pdb`,
];

/**
 * A shared chunk, by the name js/build.mjs gives it (`js/chunks/[name]-[hash]`): `chunk`, or the name of a module another one loads on demand,
 * which is `held-submit` alone (js/button.ts). Which ones must exist is `checkJavaScript`'s.
 */
const chunk = /^staticwebassets\/js\/chunks\/(?:chunk|held-submit)-[0-9A-Z]{8}\.js$/;

/**
 * The JavaScript modules the project builds: the `Out` of each `IodineJsEntry` item.
 * @param {string} project the library's project file
 * @returns {string[]}
 */
export function jsModules(project) {
  return [...project.matchAll(/<IodineJsEntry\s+Include="[^"]+"\s+Out="([^"]+)"/g)].map((match) => match[1]);
}

/**
 * Compares a package's entries with the list: each name or pattern matches exactly one entry, and every entry matches one.
 * @param {string[]} entries
 * @param {(string | { description: string, pattern: RegExp })[]} expected
 * @param {RegExp} [optional] entries that may be there in any number
 * @returns {string[]} one message per problem
 */
function compareEntries(entries, expected, optional) {
  const rest = new Set(entries);
  const problems = [];
  for (const item of expected) {
    const entry = typeof item === 'string' ? (rest.has(item) ? item : undefined) : [...rest].find((name) => item.pattern.test(name));
    if (entry === undefined) problems.push(`missing: ${typeof item === 'string' ? item : item.description}`);
    else rest.delete(entry);
  }
  return [...problems, ...[...rest].filter((entry) => !optional?.test(entry)).map((entry) => `unexpected: ${entry} (no entry of assert-package.mjs's list names it)`)];
}

/**
 * @param {string[]} entries the entry names of the package
 * @param {string[]} modules the JavaScript modules it must hold (`jsModules`)
 * @returns {string[]} one message per problem
 */
export function checkPackageEntries(entries, modules) {
  const javaScript = modules.map((module) =>
    // The Razor SDK puts a fingerprint in the name of the JavaScript initializer, and of no other module.
    module.endsWith('.lib.module')
      ? {
          description: `staticwebassets/${packageId}.<fingerprint>.lib.module.js, the JavaScript initializer (the JavaScript build did not run, or its output was not packed)`,
          pattern: /^staticwebassets\/Iodine\.Headless\.Blazor\.[0-9a-z]{10}\.lib\.module\.js$/,
        }
      : `staticwebassets/${module}.js`,
  );
  return compareEntries(entries, [...files, ...javaScript], chunk);
}

/**
 * @param {Record<string, string>} sources each packed `staticwebassets/**.js` entry with its text
 * @returns {string[]} one message per problem: an import the package lacks, a chunk nothing imports, JavaScript of a Debug build
 */
export function checkJavaScript(sources) {
  const problems = [];
  const imported = new Set();
  for (const [name, source] of Object.entries(sources)) {
    // `import … from "./x.js"`, `import "./x.js"`, `export … from "./x.js"` and `import("./x.js")`; every import is relative.
    for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = posix.join(posix.dirname(name), specifier);
      imported.add(target);
      if (!Object.hasOwn(sources, target)) problems.push(`${name} imports ${specifier}, which the package lacks`);
    }
    // A Debug build links its sourcemap and is not minified, so esbuild's `// path` line before each input stays.
    if (/^\s*\/\//m.test(source)) problems.push(`${name}: JavaScript of a Debug build (pack with -c Release)`);
  }
  for (const name of Object.keys(sources)) {
    if (chunk.test(name) && !imported.has(name)) problems.push(`${name}: no packed module imports it (a chunk of another build)`);
  }
  return problems;
}

/** @param {number} bytes the size of the `.nupkg` @returns {string[]} one message when it is over the ceiling */
export function checkSize(bytes) {
  return bytes <= sizeCeiling ? [] : [`the package is ${bytes} bytes, over the ceiling of ${sizeCeiling} (assert-package.mjs says what the ceiling is for)`];
}

/**
 * @param {string} nuspec the package's nuspec
 * @param {string} dependencyVersion the pinned version of the one runtime dependency (Directory.Packages.props)
 * @returns {string[]} one message per problem
 */
export function checkNuspec(nuspec, dependencyVersion) {
  const problems = [];
  const expected = [
    ['id', `<id>${packageId}</id>`],
    ['license', '<license type="expression">MIT</license>'],
    ['icon', '<icon>icon.png</icon>'],
    ['readme', '<readme>README.md</readme>'],
  ];
  for (const [name, element] of expected) {
    if (!nuspec.includes(element)) problems.push(`the nuspec's ${name} is not ${element}`);
  }
  if (packageCommit(nuspec) === null) problems.push(`the nuspec names no commit of ${repositoryUrl}`);
  const groups = [...nuspec.matchAll(/<group\b[^>]*targetFramework="([^"]*)"/g)].map((match) => match[1]);
  if (groups.join() !== targetFramework) problems.push(`the nuspec's target frameworks are ${groups.join(', ') || 'none'}, not ${targetFramework}`);
  const dependencies = [...nuspec.matchAll(/<dependency\b[^>]*\bid="([^"]*)"[^>]*\bversion="([^"]*)"/g)].map((match) => `${match[1]} ${match[2]}`);
  if (dependencies.join() !== `${dependency} ${dependencyVersion}`) problems.push(`the nuspec's dependencies are ${dependencies.join(', ') || 'none'}, not ${dependency} ${dependencyVersion}`);
  if (nuspec.includes('<contentFiles>')) problems.push('the nuspec has contentFiles, which NuGet adds to every consuming project');
  return problems;
}

/** The text files the package carries as the repository has them, by their packed name. */
const texts = new Map([
  ['LICENSE', 'LICENSE'],
  ['THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-NOTICES.md'],
  ['README.md', `src/${packageId}/README.md`],
  ['docs/base-ui-to-iodine.md', 'docs/guides/base-ui-to-iodine.md'],
]);

/**
 * @param {(entry: string) => string} read the text of a packed entry @param {(path: string) => string} source the repository's file
 * @returns {string[]} one message per problem: a text that is not the repository's, an XML documentation file without the parts
 */
export function checkTexts(read, source) {
  const lines = (/** @type {string} */ text) => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const problems = [...texts].filter(([entry, path]) => lines(read(entry)) !== lines(source(path))).map(([entry, path]) => `${entry} is not the repository's ${path}`);
  const documentation = `lib/${targetFramework}/${packageId}.xml`;
  if (!read(documentation).includes(`<member name="T:${packageId}.`)) problems.push(`${documentation} documents no type`);
  return problems;
}

/** @param {string} nuspec @returns {string | null} the commit of the repository the package was built from */
function packageCommit(nuspec) {
  const repository = /<repository\b[^>]*>/.exec(nuspec)?.[0] ?? '';
  return repository.includes(`url="${repositoryUrl}"`) ? (/\bcommit="([0-9a-f]{40})"/.exec(repository)?.[1] ?? null) : null;
}

/**
 * @param {Buffer} assembly the library's assembly
 * @param {{ version: string, commit: string, baseUi: string }} identity the package's version and commit, and the Base UI tag
 * @returns {string[]} one message per problem
 */
export function checkAssembly(assembly, identity) {
  // A custom attribute's arguments are in the metadata as they are: a prolog, then each string after its length, which is
  // one byte below 128 (ECMA-335 II.23.3). So an attribute is found by its bytes, without a metadata reader.
  const has = (/** @type {string[]} */ ...values) =>
    assembly.includes(Buffer.concat([Buffer.from([1, 0]), ...values.map((value) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])), Buffer.from([0, 0])]));
  /** @type {[string, boolean][]} */
  const expected = [
    [`InformationalVersion ${identity.version}+${identity.commit}`, has(`${identity.version}+${identity.commit}`)],
    [`BaseUIVersion ${identity.baseUi}`, has('BaseUIVersion', identity.baseUi)],
    ['IsTrimmable True', has('IsTrimmable', 'True')],
    ['IsAotCompatible True', has('IsAotCompatible', 'True')],
    ['Configuration Release', has('Release')],
  ];
  return expected.filter(([, found]) => !found).map(([name]) => `the assembly's metadata lacks ${name}`);
}

/**
 * @param {string[]} entries the entry names of the symbol package
 * @param {Buffer} symbols its `.pdb`
 * @param {Buffer} assembly the library's assembly
 * @param {string} commit the commit the package was built from
 * @returns {string[]} one message per problem
 */
export function checkSymbols(entries, symbols, assembly, commit) {
  const problems = compareEntries(entries, symbolFiles).map((problem) => `symbols: ${problem}`);
  if (symbols.toString('latin1', 0, 4) !== 'BSJB') problems.push('symbols: the .pdb is not a portable PDB');
  // The assembly's CodeView record: `RSDS`, then the id of its symbols, which the portable PDB holds too.
  const codeView = assembly.indexOf('RSDS');
  if (codeView < 0 || !symbols.includes(assembly.subarray(codeView + 4, codeView + 20))) problems.push('symbols: the .pdb does not match the assembly');
  // The compiler writes the Source Link map into the symbols as plain JSON. `/_/` is the repository's root in a CI build.
  const map = `{"documents":{"/_/*":"${repositoryUrl.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${commit}/*"}}`;
  if (!symbols.includes(map)) problems.push(`symbols: no Source Link map from /_/ to ${commit} on GitHub (pack with CI=true in a clone whose origin is ${repositoryUrl})`);
  return problems;
}

/**
 * @param {{ devDependencies?: Record<string, string>, overrides?: Record<string, string> }} manifest the repository's package.json
 * @returns {{ core: string, dom: string, utils: string }} the pinned Floating UI versions (ADR 03, ADR 15)
 */
export function engineVersions(manifest) {
  return {
    core: manifest.overrides?.['@floating-ui/core'] ?? '',
    dom: manifest.devDependencies?.['@floating-ui/dom'] ?? '',
    utils: manifest.overrides?.['@floating-ui/utils'] ?? '',
  };
}

/** @param {string} source a packed JavaScript output @returns {string | undefined} its first legal comment naming Floating UI */
function floatingUiBanner(source) {
  return [...source.matchAll(/\/\*![\s\S]*?\*\//g)].map((match) => match[0]).find((comment) => comment.includes('Floating UI'));
}

/**
 * Finds the packed output that bundles the Floating UI engine when there is no inputs manifest: the JavaScript file under
 * staticwebassets/ that carries a legal comment naming Floating UI.
 * @param {Record<string, string>} sources each packed `staticwebassets/**.js` entry with its text
 * @returns {string | null} the entry's name, or `null` when no packed JavaScript carries the comment
 */
export function engineOutputByBanner(sources) {
  const entry = Object.keys(sources)
    .filter((name) => name.startsWith('staticwebassets/') && name.endsWith('.js'))
    .sort()
    .find((name) => floatingUiBanner(sources[name]) !== undefined);
  return entry ?? null;
}

/**
 * @param {string} source the packed output that bundles the engine
 * @param {{ core: string, dom: string, utils: string }} versions the pinned versions the banner must name
 * @param {string} [entry] the output's packed name, for the messages; js/positioning.js by default
 * @returns {string[]} one message per problem
 */
export function checkEngineBanner(source, versions, entry = engineEntry) {
  const banner = floatingUiBanner(source);
  if (banner === undefined) {
    return [`${entry}: no /*! … */ legal comment naming Floating UI, so the bundled engine ships without its MIT notice (js/floating-ui.ts carries it)`];
  }
  const names = [
    `@floating-ui/core ${versions.core}`,
    `@floating-ui/dom ${versions.dom}`,
    `@floating-ui/utils ${versions.utils}`,
    'MIT',
    'Copyright (c) 2021-present Floating UI contributors',
  ];
  return names.filter((name) => !banner.includes(name)).map((name) => `${entry}: the Floating UI legal comment does not name ${name}`);
}

/**
 * Reads the repository's files as they were when the package was built: the working tree at the package's commit, or that
 * commit's files when another is checked out.
 * @param {string} commit
 * @returns {(path: string) => string}
 */
function sourcesAt(commit) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return git('rev-parse', 'HEAD').trim() === commit ? (path) => readFileSync(`${root}/${path}`, 'utf8') : (path) => git('show', `${commit}:${path}`);
}

function main() {
  const path = process.argv[2];
  if (!path) throw new Error('usage: assert-package.mjs <package.nupkg> [--inputs <iodine-js.inputs.json>]');
  const inputsFlag = process.argv.indexOf('--inputs');
  const inputs = inputsFlag > 0 ? JSON.parse(readFileSync(process.argv[inputsFlag + 1], 'utf8')) : null;
  const list = (/** @type {string} */ file) => execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).split('\n').filter(Boolean);
  // unzip takes the entry for a pattern: `[Content_Types].xml` is the one name with a bracket, and nothing reads it.
  const bytes = (/** @type {string} */ file, /** @type {string} */ entry) => execFileSync('unzip', ['-p', file, entry], { maxBuffer: 64 * 1024 * 1024 });
  const read = (/** @type {string} */ entry) => bytes(path, entry).toString('utf8');

  const nuspec = read(`${packageId}.nuspec`);
  const version = /<version>([^<]*)<\/version>/.exec(nuspec)?.[1] ?? '';
  const commit = packageCommit(nuspec);
  if (commit === null) throw new Error(`${path}: the nuspec names no commit of ${repositoryUrl}, so there is nothing to compare the package with`);
  const source = sourcesAt(commit);
  const project = source(projectFile);

  const entries = list(path);
  const scripts = entries.filter((entry) => entry.startsWith('staticwebassets/') && entry.endsWith('.js'));
  const sources = Object.fromEntries(scripts.map((entry) => [entry, read(entry)]));
  const problems = [
    ...checkPackageEntries(entries, jsModules(project)),
    ...checkJavaScript(sources),
    ...checkSize(statSync(path).size),
    ...checkNuspec(nuspec, /<AspNetCoreVersion>([^<]*)</.exec(source('Directory.Packages.props'))?.[1] ?? ''),
  ];
  if (problems.length === 0) problems.push(...checkTexts(read, source));
  const assembly = `lib/${targetFramework}/${packageId}.dll`;
  if (entries.includes(assembly)) {
    const baseUi = /<_Parameter1>BaseUIVersion<\/_Parameter1>\s*<_Parameter2>([^<]*)</.exec(project)?.[1] ?? '';
    problems.push(...checkAssembly(bytes(path, assembly), { version, commit, baseUi }));
  }
  const symbolPackage = path.replace(/\.nupkg$/, '.snupkg');
  const hasSymbols = existsSync(symbolPackage);
  if (hasSymbols && entries.includes(assembly)) {
    problems.push(...checkSymbols(list(symbolPackage), bytes(symbolPackage, `lib/${targetFramework}/${packageId}.pdb`), bytes(path, assembly), commit));
  }

  /** @type {string | null} */
  let engine;
  if (inputs !== null) {
    engine = engineOutput(inputs) ?? engineEntry;
  } else {
    engine = engineOutputByBanner(sources);
    if (engine === null) {
      problems.push('staticwebassets: no packed JavaScript file carries a /*! … */ legal comment naming Floating UI, so the bundled engine ships without its MIT notice (js/floating-ui.ts carries it)');
    }
  }
  if (engine !== null && !entries.includes(engine)) {
    problems.push(`missing: ${engine} (the output that bundles the Floating UI engine)`);
  } else if (engine !== null) {
    problems.push(...checkEngineBanner(read(engine), engineVersions(JSON.parse(source('package.json'))), engine));
  }
  if (problems.length > 0) {
    console.error(`${path}:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(
    `${path}: ${entries.length} entries, ${statSync(path).size} bytes, content as ADR 10 decision 1 requires at ${commit}; ${engine} carries the Floating UI banner; ` +
      (hasSymbols ? 'the symbols match, with Source Link to GitHub' : 'no .snupkg beside it, so no symbols were checked'),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
