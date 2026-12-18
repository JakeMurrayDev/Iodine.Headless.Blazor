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
// Two mistakes compile, so they are looked for separately:
//
// - A misspelled parameter. A part takes every attribute it doesn't know as an HTML attribute of its element, so each
//   attribute a block writes on one of the library's components must be a parameter, an event handler (`on…`), a `data-…`
//   or `aria-…` attribute, or one of `htmlAttributes`. They are read from the code the Razor compiler generates.
// - A misquoted message. A line of a code block, or inline code, that starts with "Iodine: " must be one of the library's
//   messages, up to the end of one of its sentences, so a reader who searches for the message finds it.
//
// Outside this check: what a block does when it runs (a part outside its root, `Value` together with `Multiple`), blocks in
// other languages (CSS, XML, HTML, bash) and names in inline code. The site's export checks the links.
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** The HTML attributes a reader may write on a part: the global ones, then those of the elements parts render. */
const htmlAttributes = new Set(
  `accesskey autocapitalize autocorrect autofocus class contenteditable dir draggable enterkeyhint hidden id inert inputmode
  itemid itemprop itemref itemscope itemtype lang nonce part popover role slot spellcheck style tabindex title translate
  accept accept-charset action alt autocomplete checked cols command commandfor crossorigin decoding dirname disabled download
  enctype fetchpriority for form formaction formenctype formmethod formnovalidate formtarget height href hreflang list loading
  max maxlength method min minlength multiple name novalidate pattern placeholder popovertarget popovertargetaction readonly
  referrerpolicy rel required reversed rows size sizes src srcset start step target type value width wrap`.split(/\s+/),
);

const context = readFileSync(join(here, 'Context.cs'), 'utf8');
const output = join(here, 'obj', 'blocks');
/** Where the project writes the code the Razor compiler generates (Snippets.csproj). */
const generated = join(here, 'obj', 'generated');
for (const directory of [output, generated]) rmSync(directory, { recursive: true, force: true });

const messages = readMessages();
const problems = new Set();

/** Generated file name -> the documentation file and the line its first code line comes from. */
const sources = new Map();
const unusedExceptions = new Set(notCompiled);
let blocks = 0;

for (const file of files) {
  const lines = readFileSync(join(root, file), 'utf8').split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const quotes = lines[i].startsWith('Iodine: ')
      ? [lines[i].trimEnd()]
      : Array.from(lines[i].matchAll(/(?<!`)(`+) ?(Iodine: .*?) ?(?<!`)\1(?!`)/g), (match) => match[2]);
    for (const quote of quotes) {
      if (!messages.some((message) => message.test(quote))) problems.add(`${file}:${i + 1}: the library has no message "${quote}".`);
    }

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
    const { text, offset } = wrap(block, page, name, base);
    mkdirSync(join(output, page), { recursive: true });
    writeFileSync(join(output, path), `${text}\n`);
    sources.set(path.replaceAll('\\', '/'), { file, line: block.line, offset });
  }
}

// A misspelling of our own, so the check fails when it can no longer see one.
mkdirSync(join(output, 'Planted'), { recursive: true });
writeFileSync(join(output, 'Planted', 'Planted.razor'), '<Button Planted="true" />\n');

/** Returns a block as a file that compiles, and the number of lines before the block's first one. */
function wrap({ language, code }, page, name, base) {
  const text = code.join('\n');
  if (language === 'razor') {
    return /^@inherits /m.test(text)
      ? { text: `@namespace Snippets.${page}\n${text}`, offset: 1 }
      : { text: `@namespace Snippets.${page}\n@inherits Snippets.${base}\n${text}`, offset: 2 };
  }

  const namespace = `namespace Snippets.${page};\n`;
  if (/^(public |internal )?(sealed |static |abstract |partial )*(class|record|enum|interface) /m.test(text)) {
    return { text: namespace + text, offset: 1 };
  }

  // A whole Program.cs starts with its `using` lines, which stay outside the class.
  const usings = /^(?:using [\w.]+;\n|\n)*/.exec(text)[0];
  const body = text.slice(usings.length);
  const type = `internal abstract class ${name} : Snippets.${base} {`;
  return {
    text: namespace + usings + (/^(public|private|protected|internal) /m.test(body) ? `${type} ${body}\n}` : `${type} private async Task Run() { ${body}\n} }`),
    offset: 1,
  };
}

const build = spawnSync('dotnet', ['build', join(here, 'Snippets.csproj'), '-c', configuration, '-nologo', '-v', 'q', '-clp:NoSummary'], {
  cwd: root,
  encoding: 'utf8',
});
const before = problems.size;
for (const line of `${build.stdout}\n${build.stderr}`.split('\n')) {
  const match = /^(?<path>.*?)\((?<line>\d+),\d+(?:,\d+,\d+)?\): (?<severity>error|warning) (?<message>.*?)(?: \[[^\]]*\])?$/.exec(line.trim());
  if (!match) {
    if (/: error |^MSBUILD : error/.test(line)) problems.add(line.trim());
    continue;
  }

  const block = match.groups.path.replaceAll('\\', '/').split('/obj/blocks/')[1] ?? '';
  const source = sources.get(block.replace(/_razor\.g\.cs$/, '.razor'));
  // An error in generated code that Razor ties to no line of the block is reported at the block's first line.
  const below = sources.has(block) ? Number(match.groups.line) - 1 - source.offset : 0;
  problems.add(source ? `${source.file}:${source.line + below}: ${match.groups.message}` : `${match.groups.path}:${match.groups.line}: ${match.groups.message}`);
}

if (build.status === 0) checkAttributes();
else if (problems.size === before) problems.add(`site/snippets/Snippets.csproj: the build failed.\n${build.stdout}${build.stderr}`);

/** Reports each attribute on one of the library's components that is neither a parameter nor an HTML attribute. */
function checkAttributes() {
  // Razor names a parameter with `nameof`. It writes a name as text for a slot, such as `<ItemContent>`, and for an
  // attribute it found no parameter for. The public API lists tell the two apart: a slot is a `RenderFragment`.
  const slots = new Set();
  for (const list of ['PublicAPI.Shipped.txt', 'PublicAPI.Unshipped.txt']) {
    const api = readFileSync(join(root, 'src/Iodine.Headless.Blazor', list), 'utf8');
    for (const match of api.matchAll(/Iodine\.Headless\.Blazor\.(?:\w+\.)*?(\w+)(?:<[^>]*>)?\.(\w+)\.get -> Microsoft\.AspNetCore\.Components\.RenderFragment\b/g)) {
      slots.add(`${match[1]}.${match[2]}`);
    }
  }

  let seesPlanted = false;
  for (const path of existsSync(generated) ? globSync('**/*_razor.g.cs', { cwd: generated }) : []) {
    const block = path.replaceAll('\\', '/').split('/obj/blocks/')[1]?.replace(/_razor\.g\.cs$/, '.razor');
    for (const { component, name } of unboundAttributes(readFileSync(join(generated, path), 'utf8'))) {
      if (slots.has(`${component}.${name}`) || slots.has(`PartBase.${name}`) || /^(on|data-|aria-)/.test(name) || htmlAttributes.has(name)) continue;
      if (block === 'Planted/Planted.razor') {
        seesPlanted = true;
        continue;
      }

      const source = sources.get(block);
      const code = readFileSync(join(output, block), 'utf8');
      const written = new RegExp(`<${component}\\b[^]*?[\\s-]${name}(?![\\w-])`).exec(code);
      // `@bind-Open` also passes `OpenChanged`, which the block doesn't write; `Open` is reported.
      if (!written && /(Changed|Expression)$/.test(name)) continue;
      const line = written ? code.slice(0, written.index + written[0].length).split('\n').length - 1 : source.offset;
      problems.add(`${source.file}:${source.line + line - source.offset}: ${component} has no parameter "${name}", and it is not an HTML attribute.`);
    }
  }

  if (!seesPlanted) problems.add('site/snippets/check.mjs: the planted misspelled parameter was not found in the generated code.');
}

/** Yields the attributes of the library's components that Razor found no parameter for, and the slots, in one generated file. */
function* unboundAttributes(text) {
  const code = text.replace(/^[ \t]*#.*$/gm, '').replace(/\s+/g, ' ');
  // Each nested fragment has its own builder variable, so one stack per variable gives the component an attribute is on.
  const open = {};
  for (const match of code.matchAll(
    /\b(__builder\d*)\.(?:OpenComponent<\s*global::([\w.]+)[^;]*?>\s*\(|(CloseComponent)\(|(?:AddComponentParameter|AddAttribute)(?:<[^(]*>)?\(\s*\w+,\s*"([^"]+)")/g,
  )) {
    const [, builder, opened, closed, name] = match;
    const components = (open[builder] ??= []);
    if (opened) components.push(opened);
    else if (closed) components.pop();
    else if (components.at(-1)?.startsWith('Iodine.Headless.Blazor.')) yield { component: components.at(-1).split('.').at(-1), name };
  }
}

/** Reads the library's messages as patterns: what the source fills in matches any text, and a message may end after any sentence. */
function readMessages() {
  const patterns = [];
  for (const path of globSync('src/Iodine.Headless.Blazor/**/*.{cs,ts}', { cwd: root, exclude: (name) => /(^|\/)(obj|bin)(\/|$)/.test(name) })) {
    const source = readFileSync(join(root, path), 'utf8');
    for (const match of source.matchAll(path.endsWith('.cs') ? /\$?"Iodine: /g : /["'`]Iodine: /g)) {
      const sentences = readLiteral(source, match.index).replace(/\{\d+\}/g, '\0').split(/(?<=\.) /);
      const pattern = sentences.map((sentence) => sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\0', '.+?'));
      patterns.push(new RegExp(`^${pattern.join('(?: ')}${')?'.repeat(pattern.length - 1)}$`));
    }
  }

  return patterns;
}

/** Returns the text of the string literal at `i` and of the literals added to it, with "\0" for what the source fills in. */
function readLiteral(source, i) {
  let text = '';
  for (;;) {
    const [prefix, quote] = /^\$?(["'`])/.exec(source.slice(i, i + 2));
    const hole = quote === '`' ? '${' : prefix.startsWith('$') ? '{' : null;
    for (i += prefix.length; source[i] !== quote; i++) {
      if (source[i] === '\\') {
        text += source[++i];
      } else if (hole === '{' && /^(\{\{|\}\})/.test(source.slice(i, i + 2))) {
        text += source[i++];
      } else if (hole && source.startsWith(hole, i)) {
        i = endOfHole(source, i + hole.length);
        text += '\0';
      } else {
        text += source[i];
      }
    }

    const added = /^\s*\+\s*(?<literal>\$?["'`])?/.exec(source.slice(++i, i + 200));
    if (!added) return text;
    if (!added.groups.literal) return `${text}\0`;
    i += added[0].length - added.groups.literal.length;
  }
}

/** Returns the index of the brace that closes the hole whose content starts at `i`, past the braces in its own strings. */
function endOfHole(source, i) {
  for (let depth = 1; ; i++) {
    if (/["'`]/.test(source[i])) {
      const quote = source[i];
      while (source[++i] !== quote) if (source[i] === '\\') i++;
    } else if (source[i] === '{') {
      depth++;
    } else if (source[i] === '}' && --depth === 0) {
      return i;
    }
  }
}

for (const entry of unusedExceptions) problems.add(`site/snippets/check.mjs: no block "${entry.title}" in ${entry.file}.`);
if (blocks === 0) problems.add('site/snippets/check.mjs: no code block was found.');
if (problems.size > 0) {
  console.error([...problems].sort().join('\n'));
  console.error(`\n${problems.size} problem(s) in ${blocks} code blocks of ${files.length} documentation files.`);
  process.exit(1);
}

console.log(`${blocks} code blocks of ${files.length} documentation files compile.`);
