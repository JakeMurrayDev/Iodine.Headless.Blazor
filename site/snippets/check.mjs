// Compiles every Razor and C# code block of the consumer documentation against the library, so a renamed parameter or a
// mistyped example fails instead of reaching a reader (site/CONTEXT.md). Run from the repository root:
//
//   node site/snippets/check.mjs [Release|Debug]
//
// Each ```razor block becomes one component and each ```csharp block one C# file under obj/blocks, in a namespace per
// page; a block titled "Name.razor" keeps that name when no other block of its page has it, so the page's other blocks can
// use it. Names a block takes from the reader's own code come from Context.cs. A block that is not meant to compile is
// listed in `notCompiled` below with the reason.
//
// A line that quotes one of the library's messages (it starts with "Iodine: ") is checked against the source, so a reader
// who searches for the message finds it.
import { spawnSync } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const configuration = process.argv[2] ?? 'Release';
const files = [
  'README.md',
  'src/Iodine.Headless.Blazor/README.md',
  'docs/guides/base-ui-to-iodine.md',
  ...globSync('site/content/**/*.md', { cwd: root }).sort(),
];

/** Blocks that are not code to compile, by `file` and `title`, each with its reason. */
const notCompiled = [
  { file: 'site/content/handbook/customization.md', title: 'ChangeEventDetails', reason: 'a listing of a library type' },
  { file: 'site/content/handbook/customization.md', title: 'Change event signatures', reason: 'attributes without an element' },
];

const context = readFileSync(join(here, 'Context.cs'), 'utf8');
const output = join(here, 'obj', 'blocks');
rmSync(output, { recursive: true, force: true });

/** The library's source with its split string literals joined and its quotes unescaped, to find a quoted message in. */
const library = globSync('src/Iodine.Headless.Blazor/**/*.{cs,ts}', { cwd: root, exclude: (path) => /(^|\/)(obj|bin)(\/|$)/.test(path) })
  .map((path) => readFileSync(join(root, path), 'utf8').replace(/"\s*\+\s*\$?"/g, '').replace(/\\(["`])/g, '$1'))
  .join('\n');
const problems = new Set();

/** Generated file name -> the documentation file and the line its first code line comes from. */
const sources = new Map();
const unusedExceptions = new Set(notCompiled);
let blocks = 0;

for (const file of files) {
  const lines = readFileSync(join(root, file), 'utf8').split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    // The longest run between the names and values, which the source fills in.
    const fixed = lines[i].startsWith('Iodine: ') && lines[i].split(/`[^`]*`|"[^"]*"|'[^']*'|\. /).reduce((a, b) => (b.length > a.length ? b : a));
    if (fixed && !library.includes(fixed)) problems.add(`${file}:${i + 1}: the library has no message with "${fixed.trim()}".`);
    const fence = /^(\s*)```(razor|csharp)\b(.*)$/.exec(lines[i]);
    if (!fence) continue;
    const start = i + 1;
    while (lines[++i].trim() !== '```');
    const code = lines.slice(start, i).map((line) => (line.startsWith(fence[1]) ? line.slice(fence[1].length) : line));
    found.push({ language: fence[2], title: /title="([^"]*)"/.exec(fence[3])?.[1], line: start + 1, code });
  }

  const page = file
    .replace(/^site\/content\//, '')
    .replace(/\.md$/, '')
    .replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, _separator, letter) => letter.toUpperCase());
  const base = context.includes(`class ${page}Context`) ? `${page}Context` : 'Context';
  for (const block of found) {
    const exception = notCompiled.find((entry) => entry.file === file && entry.title === block.title);
    if (exception) {
      unusedExceptions.delete(exception);
      continue;
    }

    blocks++;
    const named = /^([A-Z][A-Za-z0-9]*)\.razor$/.exec(block.title ?? '')?.[1];
    const name = named && found.filter((other) => other.title === block.title).length === 1 ? named : `Line${block.line}`;
    const path = join(page, `${name}.${block.language === 'razor' ? 'razor' : 'cs'}`);
    const [before, after] = wrap(block, page, name, base);
    mkdirSync(join(output, page), { recursive: true });
    writeFileSync(join(output, path), `${before}${block.code.join('\n')}${after}\n`);
    sources.set(path.replaceAll('\\', '/'), { file, line: block.line, offset: before.split('\n').length - 1 });
  }
}

/** Returns the code around a block: one header, whose line count the report subtracts, and a footer. */
function wrap({ language, code }, page, name, base) {
  const text = code.join('\n');
  if (language === 'razor') {
    const inherits = /^@inherits /m.test(text) ? '' : `@inherits Snippets.${base}\n`;
    return [`@namespace Snippets.${page}\n${inherits}`, ''];
  }

  if (/^(public |internal )?(sealed |static |abstract |partial )*(class|record|enum|interface) /m.test(text)) {
    return [`namespace Snippets.${page};\n`, ''];
  }

  const header = `namespace Snippets.${page}; internal abstract class ${name} : Snippets.${base} {`;
  return /^(public|private|protected|internal) /m.test(text)
    ? [`${header}\n`, '\n}']
    : [`${header} private async Task Run() {\n`, '\n} }'];
}

const build = spawnSync('dotnet', ['build', join(here, 'Snippets.csproj'), '-c', configuration, '-nologo', '-v', 'q', '-clp:NoSummary'], {
  cwd: root,
  encoding: 'utf8',
});
for (const line of `${build.stdout}\n${build.stderr}`.split('\n')) {
  const match = /^(?<path>.*?)\((?<line>\d+),\d+(?:,\d+,\d+)?\): (?<severity>error|warning) (?<message>.*?)(?: \[[^\]]*\])?$/.exec(line.trim());
  if (!match) {
    if (/: error |^MSBUILD : error/.test(line)) problems.add(line.trim());
    continue;
  }

  const source = sources.get(match.groups.path.replaceAll('\\', '/').split('/obj/blocks/')[1] ?? '');
  problems.add(
    source
      ? `${source.file}:${source.line + Number(match.groups.line) - 1 - source.offset}: ${match.groups.message}`
      : `${match.groups.path}:${match.groups.line}: ${match.groups.message}`,
  );
}

for (const entry of unusedExceptions) problems.add(`site/snippets/check.mjs: no block "${entry.title}" in ${entry.file}.`);
if (blocks === 0) problems.add('site/snippets/check.mjs: no code block was found.');
if (problems.size > 0 || build.status !== 0) {
  console.error([...problems].sort().join('\n') || build.stdout);
  console.error(`\n${problems.size} problem(s) in ${blocks} code blocks of ${files.length} documentation files.`);
  process.exit(1);
}

console.log(`${blocks} code blocks of ${files.length} documentation files compile.`);
