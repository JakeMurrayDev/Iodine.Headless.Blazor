#!/usr/bin/env node
// The esbuild step, run from MSBuild before the C# build (node at build time only).
//
//   node build.mjs --root <project dir> --outdir <dir relative to root> --configuration Debug|Release \
//                  [--clean <dir relative to root>] [--manifest <file>] --entry <source>=<output name> [--entry ...]
//
// --clean removes that directory first, so a Release build leaves no Debug sourcemaps behind (the library passes
// its whole wwwroot/, which is generated; the fixture client passes its wwwroot/js/). --manifest writes the list of
// emitted files (relative to root, one per line) for MSBuild to register as static web assets without globbing, and
// beside it (`<name>.inputs.json` for `<name>.manifest.txt`) each output with its inputs, which the pack check reads.
//
// One ESM entry per module into the output directory, shared code as chunks under js/chunks/, legal comments
// kept inline so the `/*! … */` banner of js/floating-ui.ts survives in js/positioning.js (the vendored engine has none of
// its own; ADR 07 Amendments 2026-10-27), sourcemaps and no minification in Debug.
import * as esbuild from 'esbuild';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { resolve } from 'node:path';

const options = { root: process.cwd(), outdir: 'wwwroot', configuration: 'Debug', clean: undefined, manifest: undefined, entries: [] };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const flag = argv[i];
  const value = argv[i + 1];
  if (value === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  switch (flag) {
    case '--root':
      options.root = resolve(value);
      break;
    case '--outdir':
      options.outdir = value;
      break;
    case '--configuration':
      options.configuration = value;
      break;
    case '--clean':
      options.clean = value;
      break;
    case '--manifest':
      options.manifest = value;
      break;
    case '--entry': {
      const separator = value.indexOf('=');
      if (separator < 0) {
        throw new Error(`--entry expects <source>=<output name>, got '${value}'`);
      }
      options.entries.push({ in: value.slice(0, separator), out: value.slice(separator + 1) });
      break;
    }
    default:
      throw new Error(`Unknown argument ${flag}`);
  }
  i += 1;
}

if (options.entries.length === 0) {
  throw new Error('No --entry given');
}

const debug = options.configuration !== 'Release';

// In Release builds, trim each library entry point to the exports C# interop and browser tests call, letting esbuild
// tree-shake unit-test-only helpers and shrink entry re-export shims. Fixture entries are not in this map and pass through.
const runtimeExports = {
  'js/initializer.ts': ['beforeWebStart', 'beforeServerStart', 'beforeStart', 'afterWebStarted', 'afterStarted'],
  'js/dom.ts': ['attach', 'markRuntime', 'readDefaultLocale', 'getCssDimensions', 'getPseudoElementBounds'],
  'js/interactions.ts': ['attach', 'readPlatformFlags'],
  'js/transitions.ts': ['attach', 'retainExit'],
  'js/focus-manager.ts': ['attach', 'updateByElement', 'returnFocus', 'isTabbable', 'tabbable'],
  'js/scroll-lock.ts': ['attach', 'scrollLockCount'],
  'js/button.ts': ['attach'],
  'js/collapsible.ts': ['attach'],
  'js/composite.ts': ['attach'],
  'js/form.ts': ['attach'],
  'js/tabs.ts': ['attach'],
  'js/portal.ts': ['attach', 'returnFocus'],
  'js/positioning.ts': ['attach'],
  'js/popup.ts': ['attach'],
  'js/navigation-menu.ts': ['attach'],
  'js/combobox.ts': ['attach'],
  'js/context-menu.ts': ['attach'],
  'js/menu-filter.ts': ['attach'],
  'js/select.ts': ['attach'],
  'js/scroll-area.ts': ['attach'],
  'js/slider.ts': ['attach'],
  'js/drawer.ts': ['attach'],
  'js/number-field.ts': ['attach'],
  'js/toast.ts': ['attach'],
  'js/otp-field.ts': ['attach'],
};

const entryPoints = debug
  ? options.entries
  : options.entries.map((entry) =>
      Object.hasOwn(runtimeExports, entry.in) ? { in: `iodine-entry:${entry.in}`, out: entry.out } : entry,
    );

const plugins = debug
  ? []
  : [
      {
        name: 'iodine-runtime-entries',
        setup(build) {
          build.onResolve({ filter: /^iodine-entry:/ }, (args) => ({
            path: args.path.slice('iodine-entry:'.length),
            namespace: 'iodine-entry',
          }));
          build.onLoad({ filter: /.*/, namespace: 'iodine-entry' }, (args) => ({
            contents: `export { ${runtimeExports[args.path].join(', ')} } from './${args.path}';\n`,
            resolveDir: options.root,
            loader: 'ts',
          }));
        },
      },
    ];

if (options.clean !== undefined) {
  await rm(resolve(options.root, options.clean), { recursive: true, force: true });
}

const result = await esbuild.build({
  absWorkingDir: options.root,
  entryPoints,
  outdir: options.outdir,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  splitting: true,
  treeShaking: true,
  chunkNames: 'js/chunks/[name]-[hash]',
  sourcemap: debug ? 'linked' : false,
  minify: !debug,
  drop: debug ? [] : ['debugger'],
  legalComments: 'inline',
  logLevel: 'warning',
  metafile: true,
  plugins,
});

if (options.manifest !== undefined) {
  const manifest = resolve(options.root, options.manifest);
  await mkdir(dirname(manifest), { recursive: true });
  await writeFile(manifest, `${Object.keys(result.metafile.outputs).sort().join('\n')}\n`);
  // ADR 07 Amendments 2026-10-28: each output with its inputs, beside the list, so the pack check finds the output that
  // bundles the Floating UI engine wherever esbuild's splitting puts it.
  const inputs = Object.fromEntries(
    Object.entries(result.metafile.outputs)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([output, meta]) => [output, Object.keys(meta.inputs).filter((input) => !input.startsWith('iodine-entry:')).sort()]),
  );
  await writeFile(manifest.replace(/\.manifest\.txt$|$/, '.inputs.json'), `${JSON.stringify(inputs, null, 2)}\n`);
}
