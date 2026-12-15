// ADR 11 section 1: decides from a pull request's changed paths which jobs have work, and which L4 specs run.
//
//   node .github/scripts/classify-paths.mjs --event pull_request --base <sha> --head <sha> --labels "a,b"
//
// Writes the keys below to $GITHUB_OUTPUT (stdout when unset) and a table to $GITHUB_STEP_SUMMARY.
//
//   docs      a path under docs/ changed                         -> docs-lint
//   code      a path outside docs/ changed                       -> build-and-test
//   site      a path the documentation site is built from changed -> site (ADR 18 decision 8)
//   consumers a path the package or its consumer tests are made from changed -> consumers (tests/consumers/CONTEXT.md)
//   l4        none | scoped | full
//   run-l4    true when the browser jobs have specs to run
//   families  the families a scoped run covers (space-separated)
//   specs     the spec files of a scoped run (space-separated); empty for a full run, which runs every spec
//
// The rule, in the order the code applies it:
//   a push to main, or the label full-l4            -> full
//   any shared path (the list below, or unknown)    -> full, so a new folder is never silently skipped
//   only family paths and harness specs             -> scoped to those specs, widened by the source graph (below)
//   only docs, Markdown, the L1/L2/generator and consumer tests, samples/ and site/ -> none (nothing a browser can observe)
//
// The source graph (audit 2026-12-01, F1; ADR 11 Amendments 2026-12-01). A family folder holds behaviours other families
// are built on (Button/ButtonBehavior.cs under Tabs, Radio and NavigationMenu; Field/CheckableFieldBehavior.cs under
// Checkbox, Switch and Radio), and a fixture of one family renders another's parts (a SwitchRoot inside a ToolbarRoot).
// So a scoped run also covers:
//   - every family with a file that uses a type a changed file declares, directly or through other files of the library
//     (shared folders included), read from the head's sources at each run, so the list cannot fall out of date;
//   - every spec whose fixtures use such a file's types: the fixture names the spec (or a module it imports) quotes,
//     the fixture's sources in tests/Iodine.Headless.Blazor.Fixtures.Client, and the library types they name.
// The graph is lexical: a name used where a type can stand links the file to the files that declare a top-level type of
// that name. It over-approximates (a member that shares a type's name may link two files) and never under-approximates a
// reference written in the source; a fixture named only through a computed string is not found, and its spec still runs
// with its own family.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const libraryRoot = 'src/Iodine.Headless.Blazor/';
const browserRoot = 'tests/browser/';
const fixtureRoot = 'tests/Iodine.Headless.Blazor.Fixtures.Client/';
// Paths that L4 never builds or runs against: a change confined to them cannot change a browser result. The four test
// projects have tests of their own; tests/consumers/ has applications and a Playwright configuration of its own, which the
// consumers job runs; samples/ is the sample application (ADR 09, Amendments 2026-10-22), which build-and-test builds and no
// spec visits; site/ is the documentation site (ADR 18), which the site job builds and tests.
const inertPrefixes = [
  'tests/Iodine.Headless.Blazor.Tests/',
  'tests/Iodine.Headless.Blazor.Tests.Components/',
  'tests/Iodine.Headless.Blazor.Tests.SourceCompatibility/',
  'tests/Iodine.Headless.Blazor.Tests.Generators/',
  'tests/consumers/',
  'samples/',
  'site/',
];
// What the documentation site is built from (ADR 18 decision 8): its own folder, the library (its API tables and the
// demos), the translation guide it publishes, the files that pin the toolchain and the packages, and README.md, whose code
// blocks the job compiles with the site's (ADR 18 Amendments 2026-12-16).
const sitePrefixes = ['site/', 'src/Iodine.Headless.Blazor/', 'docs/guides/'];
// What the package is made from, with the tests that consume it (tests/consumers/CONTEXT.md).
const consumerPrefixes = ['src/', 'tests/consumers/', '.github/actions/setup/'];
// The files that pin the toolchain and the packages, for both.
const toolchainFiles = ['Directory.Build.props', 'Directory.Packages.props', 'global.json', 'package.json', 'package-lock.json', '.node-version'];
// The files outside src/ that go into the package, the script that asserts its content, and the workflow that runs the job.
const consumerFiles = ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'docs/guides/base-ui-to-iodine.md', '.github/scripts/assert-package.mjs', '.github/workflows/ci.yml', ...toolchainFiles];
const siteFiles = ['README.md', ...toolchainFiles];

// Families whose parts are shells over another family's behaviours (ADR 08 Amendments 2026-10-27): any change under the
// behaviours' folder also runs the dependents' specs (design point 1 of M4 track 9, settled by the orchestrator
// 2026-10-27), whatever the source graph finds. The dependence runs one way: a change to a dependent's own folder or spec
// scopes to that family alone (and to what its files' users are).
// M5 track 7 (issue 194): ContextMenu's parts are sealed shells over Menu's behaviours (decision 12 of the M5 plan).
// M5 track 8 (issue 195; design point 4 (a), settled by the orchestrator 2026-11-11): Menubar's menus are Menu's parts.
// M5 track 11 (issue 196; Deliverable 10, the AlertDialog precedent): Autocomplete's parts are shells over Combobox's behaviours.
// M6 track 8a (issue 279; decision 20 (a) of the M6 plan, chosen by the user 2026-11-18): Drawer's parts are over Dialog's behaviours.
// Every other dependence comes from the source graph (audit 2026-12-01, F1).
const shellFamilies = new Map([
  ['dialog', ['alert-dialog', 'drawer']],
  ['combobox', ['autocomplete']],
  ['menu', ['context-menu', 'menubar']],
]);

/** @param {string} stem a document stem such as `alert-dialog` @returns {string} the family folder, `AlertDialog` (ADR 08) */
export function familyFolderName(stem) {
  return stem
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

/**
 * The family a file directly under tests/browser belongs to: the longest family stem its name starts with, followed by
 * `.` or `-` (`select-nav.spec.ts` and `select.spec.ts` are Select's, `checkbox-group.spec.ts` is CheckboxGroup's, not
 * Checkbox's). A name that starts with no stem (`scroll-lock.spec.ts`, `harness.spec.ts`) belongs to no family.
 * @param {string} fileName @param {Iterable<string>} families @returns {string | undefined}
 */
export function specOwner(fileName, families) {
  let owner;
  for (const stem of families) {
    const matches = fileName.startsWith(`${stem}.`) || fileName.startsWith(`${stem}-`);
    if (matches && (owner === undefined || stem.length > owner.length)) owner = stem;
  }
  return owner;
}

// ---- the source graph ----------------------------------------------------------------------------------------------

/**
 * C# source without its comments and without the text of its string and character literals; an interpolated string
 * keeps the code of its holes. What remains is code, so a type's name in a comment or a message links nothing.
 * @param {string} text @returns {string}
 */
export function csharpCode(text) {
  const n = text.length;
  let i = 0;

  /** At `at`, the prefix (`$`s, at most one `@`) and the opening quote of a string literal, or null. */
  const stringStart = (at) => {
    let j = at;
    let dollars = 0;
    let verbatim = false;
    while (j < n && (text[j] === '$' || text[j] === '@')) {
      if (text[j] === '$') dollars += 1;
      else if (verbatim) return null;
      else verbatim = true;
      j += 1;
    }
    return text[j] === '"' ? { dollars, verbatim, quoteAt: j } : null;
  };

  /** Skips the character literal at `i`. */
  const skipCharacter = () => {
    let j = i + 1;
    if (text[j] === '\\') j += 2;
    else j += 1;
    while (j < n && text[j] !== "'" && text[j] !== '\n') j += 1;
    i = j + 1;
  };

  /** Code up to the end, or, inside an interpolation hole, up to (not past) the `}` that closes it. */
  const code = (inHole) => {
    let out = '';
    let depth = 0;
    while (i < n) {
      const c = text[i];
      const next = text[i + 1];
      if (c === '/' && next === '/') {
        while (i < n && text[i] !== '\n') i += 1;
        continue;
      }
      if (c === '/' && next === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        out += ' ';
        continue;
      }
      if (c === "'") {
        skipCharacter();
        out += ' ';
        continue;
      }
      if (c === '"' || c === '$' || c === '@') {
        const start = stringStart(i);
        if (start) {
          out += ` ""${string(start)} `;
          continue;
        }
      }
      if (inHole) {
        if (c === '{') depth += 1;
        else if (c === '}') {
          if (depth === 0) return out;
          depth -= 1;
        }
      }
      out += c;
      i += 1;
    }
    return out;
  };

  /** Skips a string literal and returns the code of its holes. */
  const string = ({ dollars, verbatim, quoteAt }) => {
    let quotes = 0;
    while (text[quoteAt + quotes] === '"') quotes += 1;
    let holes = '';
    if (!verbatim && quotes >= 3) {
      // A raw string literal: it ends at a run of as many quotes; with `$`s, a run of as many braces opens a hole.
      i = quoteAt + quotes;
      while (i < n) {
        const c = text[i];
        if (c === '"' || (dollars > 0 && c === '{')) {
          let run = 0;
          while (text[i + run] === c) run += 1;
          i += run;
          if (c === '"' && run >= quotes) return holes;
          if (c === '{' && run >= dollars) {
            holes += ` ${code(true)} `;
            while (text[i] === '}') i += 1;
          }
          continue;
        }
        i += 1;
      }
      return holes;
    }
    i = quoteAt + 1;
    while (i < n) {
      const c = text[i];
      if (verbatim) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          return holes;
        }
      } else {
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '"') {
          i += 1;
          return holes;
        }
        if (c === '\n') return holes;
      }
      if (dollars > 0 && c === '{') {
        if (text[i + 1] === '{') {
          i += 2;
          continue;
        }
        i += 1;
        holes += ` ${code(true)} `;
        i += 1;
        continue;
      }
      i += 1;
    }
    return holes;
  };

  return code(false);
}

/**
 * A Razor component's code: its comments and the text between its tags removed (`<button>Toggle</button>` names no
 * type), its attribute values kept (a component parameter's value is a C# expression), its `@code` block read as C#.
 * @param {string} text @returns {string}
 */
export function razorCode(text) {
  const withoutComments = text.replace(/@\*[\s\S]*?\*@/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const codeBlock = /^\s*@(?:code|functions)\s*\{/m.exec(withoutComments);
  const markup = codeBlock ? withoutComments.slice(0, codeBlock.index) : withoutComments;
  const block = codeBlock ? csharpCode(withoutComments.slice(codeBlock.index + codeBlock[0].length - 1)) : '';
  // Text between two tags with no Razor transition in it is markup text, not code.
  return `${markup.replace(/>[^<>@{}()="']*</g, '><')}\n${block}`;
}

const declarationModifiers = '(?:(?:public|internal|sealed|static|abstract|readonly|partial|ref|unsafe|new)\\s+)*';
const attributeLists = '(?:\\[[^\\]\\n]*\\]\\s*)*';
// A top-level type: declared at the start of a line, as the repository's file-scoped namespaces put them. A `file` type
// is invisible outside its file, and a nested type is reached through its outer type's name.
const typeDeclaration = new RegExp(`^${attributeLists}${declarationModifiers}(?:class|struct|interface|enum|record(?:\\s+(?:class|struct))?)\\s+([A-Za-z_]\\w*)`, 'gm');
const delegateDeclaration = new RegExp(`^${attributeLists}(?:(?:public|internal)\\s+)+delegate\\s+[^;{]*?\\b([A-Za-z_]\\w*)\\s*(?:<[^<>()]*>)?\\s*\\(`, 'gm');

/** @param {string} code the output of csharpCode @returns {Set<string>} the top-level types (and delegates) it declares */
export function declaredTypes(code) {
  return new Set([...code.matchAll(typeDeclaration), ...code.matchAll(delegateDeclaration)].map((match) => match[1]));
}

// The words after which a name can be a type: modifiers, operators that take a type, and the declaring keywords. After
// any other word (`bool Toggle`, `var input`), a name is the thing declared, not a type it uses.
const typeContextWords = new Set(
  (
    'public private protected internal static readonly const override virtual abstract sealed new required partial ' +
    'async extern unsafe volatile ref out in params this scoped return is as case typeof sizeof default await throw ' +
    'yield else do using when and or not with where class struct record interface enum delegate event implicit ' +
    'explicit operator global fixed stackalloc checked unchecked lock goto file from select orderby group by into ' +
    'join on equals let ascending descending ' +
    // Razor directives that take a type.
    'inherits implements inject layout'
  ).split(' '),
);
const isWord = (token) => /^[A-Za-z_]/.test(token);

/**
 * The names a piece of code uses where a type can stand. Left out: a member access (`x.Input`; a namespace-qualified
 * `Blazor.Orientation` stays, and so does a serializer context's `Default.TabsSelection`, the type's metadata), a name
 * assigned to (`Toggle = false`), a name declared after its type (`bool Toggle`, `string? Form {`).
 * @param {string} code @param {Set<string>} namespaceSegments the segments of the namespaces the sources declare
 * @returns {Set<string>}
 */
export function referencedNames(code, namespaceSegments) {
  const tokens = code.match(/[A-Za-z_]\w*|::|=>|==|\S/g) ?? [];
  const names = new Set();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!isWord(token)) continue;
    const previous = tokens[index - 1] ?? '';
    const next = tokens[index + 1] ?? '';
    let used;
    if (next === '=') used = false;
    else if (previous === '.') used = namespaceSegments.has(tokens[index - 2] ?? '') || tokens[index - 2] === 'Default';
    else if (previous === '::') used = true;
    else if (isWord(previous)) used = typeContextWords.has(previous);
    else if ((previous === '?' || previous === ']' || previous === '>') && [',', ')', ';', '{'].includes(next)) used = false;
    else used = true;
    if (used) names.add(token);
  }
  return names;
}

/**
 * The dependency graph of a set of C# and Razor files: which file declares which top-level type, and which files use a
 * type another file declares.
 * @param {Iterable<[string, string]>} files path and text
 * @returns {{ declaring: Map<string, string[]>, references: Map<string, Set<string>>, dependents: Map<string, Set<string>> }}
 */
export function sourceGraph(files) {
  const entries = [...files].map(([path, text]) => {
    const razor = path.endsWith('.razor');
    // A serializer context's `[JsonSerializable(typeof(X))]` registers X; it is not a use that the context's own users
    // inherit (each reaches X's metadata as `Default.X`, which counts as a use of X).
    const code = (razor ? razorCode(text) : csharpCode(text)).replace(/\[\s*JsonSerializable\s*\([^\]\n]*\]/g, ' ');
    const declared = razor ? new Set([basename(path, '.razor')]) : declaredTypes(code);
    if (path.endsWith('.razor.cs')) declared.add(basename(path, '.razor.cs'));
    return { path, code, declared };
  });
  const segments = new Set(['global']);
  for (const { code } of entries) {
    for (const match of code.matchAll(/^\s*namespace\s+([\w.]+)/gm)) for (const segment of (match[1] ?? '').split('.')) segments.add(segment);
  }
  const declaring = new Map();
  for (const { path, declared } of entries) {
    for (const name of declared) {
      if (!declaring.has(name)) declaring.set(name, []);
      declaring.get(name).push(path);
    }
  }
  const references = new Map();
  const dependents = new Map(entries.map(({ path }) => [path, new Set()]));
  for (const { path, code } of entries) {
    const names = referencedNames(code, segments);
    references.set(path, names);
    for (const name of names) {
      for (const declaringPath of declaring.get(name) ?? []) if (declaringPath !== path) dependents.get(declaringPath)?.add(path);
    }
  }
  return { declaring, references, dependents };
}

/** @param {{ dependents: Map<string, Set<string>> }} graph @param {Iterable<string>} changed @returns {Set<string>} the changed files and every file that uses them, directly or not */
export function affectedFiles(graph, changed) {
  const affected = new Set(changed);
  const queue = [...affected];
  while (queue.length > 0) {
    const file = queue.pop();
    for (const dependent of graph.dependents.get(file ?? '') ?? []) {
      if (!affected.has(dependent)) {
        affected.add(dependent);
        queue.push(dependent);
      }
    }
  }
  return affected;
}

/** @param {string} text FixtureCatalog.cs @returns {Map<string, string>} each fixture's name and its component type */
export function fixtureCatalog(text) {
  return new Map([...text.matchAll(/\[\s*"([^"]+)"\s*\]\s*=\s*new\s*\(\s*typeof\s*\(\s*([A-Za-z_]\w*)/g)].map((match) => [match[1] ?? '', match[2] ?? '']));
}

/** @param {string} text a spec or a module it imports @param {Map<string, string>} catalog @returns {Set<string>} the fixture names it quotes */
export function quotedFixtures(text, catalog) {
  const names = new Set();
  for (const match of text.matchAll(/(['"`])([^'"`\n$]+)\1/g)) if (catalog.has(match[2] ?? '')) names.add(match[2] ?? '');
  return names;
}

/** The empty graph: no file uses another, so a scoped run covers the changed families' own specs. */
const noGraph = { declaring: new Map(), references: new Map(), dependents: new Map() };

// ---- the rule ----------------------------------------------------------------------------------------------------

/**
 * @param {{ changed: string[], labels: string[], event: string, families: string[], specFiles: string[],
 *   graph?: { dependents: Map<string, Set<string>> }, specSources?: Map<string, Set<string>>,
 *   specImports?: Map<string, Set<string>> }} input
 *   `families` are the stems of docs/components/*.md; `specFiles` are the files of tests/browser at the PR's head;
 *   `graph` is the source graph of src/Iodine.Headless.Blazor at the head, `specSources` the library files each spec's
 *   fixtures use and `specImports` the modules under tests/browser each spec imports (`readRepository`).
 */
export function classify({ changed, labels, event, families, specFiles, graph = noGraph, specSources = new Map(), specImports = new Map() }) {
  const familyByFolder = new Map(families.map((stem) => [familyFolderName(stem), stem]));
  const familySet = new Set(families);
  /** @param {string} path @returns {string | undefined} the family whose folder holds a library path */
  const familyOf = (path) => {
    if (!path.startsWith(libraryRoot)) return undefined;
    const [folder, ...rest] = path.slice(libraryRoot.length).split('/');
    return rest.length > 0 ? familyByFolder.get(folder ?? '') : undefined;
  };

  let docs = false;
  let code = false;
  let site = false;
  let consumers = false;
  const shared = [];
  const touchedFamilies = new Set();
  const changedFamilyFiles = [];
  const changedModules = new Set();
  const harnessSpecs = new Set();

  for (const path of changed) {
    if (sitePrefixes.some((prefix) => path.startsWith(prefix)) || siteFiles.includes(path)) site = true;
    if (consumerPrefixes.some((prefix) => path.startsWith(prefix)) || consumerFiles.includes(path)) consumers = true;
    if (path.startsWith('docs/')) {
      docs = true;
      continue;
    }
    code = true;
    if (path.endsWith('.md') || path === 'LICENSE' || inertPrefixes.some((prefix) => path.startsWith(prefix))) {
      continue;
    }
    if (path.startsWith(libraryRoot)) {
      const family = familyOf(path);
      if (family) {
        touchedFamilies.add(family);
        for (const shell of shellFamilies.get(family) ?? []) if (familySet.has(shell)) touchedFamilies.add(shell);
        changedFamilyFiles.push(path);
        continue;
      }
    } else if (path.startsWith(browserRoot) && !path.slice(browserRoot.length).includes('/')) {
      const fileName = path.slice(browserRoot.length);
      const owner = specOwner(fileName, familySet);
      // A module beside the specs (`combobox.helpers.ts`) also runs every spec that imports it.
      if (!fileName.endsWith('.spec.ts')) changedModules.add(path);
      if (owner) {
        touchedFamilies.add(owner);
        continue;
      }
      if (fileName.endsWith('.spec.ts')) {
        harnessSpecs.add(path);
        continue;
      }
    }
    shared.push(path);
  }

  const reasons = [];
  let l4;
  if (event === 'push') {
    // Every job has work on main, whatever the diff says (a push to a new branch has no earlier commit to diff against).
    docs = true;
    code = true;
    site = true;
    consumers = true;
    l4 = 'full';
    reasons.push('push to main: full L4');
  } else if (labels.includes('full-l4')) {
    l4 = 'full';
    reasons.push('label full-l4: full L4');
  } else if (shared.length > 0) {
    l4 = 'full';
    reasons.push(...shared.slice(0, 5).map((path) => `shared path: ${path}`));
    if (shared.length > 5) reasons.push(`... and ${shared.length - 5} more shared paths`);
  } else if (touchedFamilies.size > 0 || harnessSpecs.size > 0) {
    l4 = 'scoped';
  } else {
    l4 = 'none';
    reasons.push(docs && !code ? 'documents only: docs-lint only' : 'no path a browser can observe');
  }

  let specs = [];
  const dependentFamilies = new Set();
  const fixtureSpecs = new Set();
  const importerSpecs = new Set();
  if (l4 === 'scoped') {
    // The changed library files and every library file that uses them, directly or through others.
    const affected = affectedFiles(graph, changedFamilyFiles);
    for (const file of affected) {
      const family = familyOf(file);
      if (family && !touchedFamilies.has(family)) dependentFamilies.add(family);
    }
    for (const family of dependentFamilies) touchedFamilies.add(family);
    const inScope = new Set(harnessSpecs);
    for (const file of specFiles) {
      const owner = specOwner(basename(file), familySet);
      if (owner && touchedFamilies.has(owner)) inScope.add(file);
      else if ([...(specSources.get(file) ?? [])].some((source) => affected.has(source))) {
        inScope.add(file);
        fixtureSpecs.add(file);
      } else if ([...(specImports.get(file) ?? [])].some((module) => changedModules.has(module))) {
        inScope.add(file);
        importerSpecs.add(file);
      }
    }
    specs = [...inScope].filter((file) => specFiles.includes(file)).sort();
  }

  const sortedFamilies = [...touchedFamilies].sort();
  if (l4 === 'scoped') {
    reasons.push(`families: ${sortedFamilies.join(', ') || '(none)'}`);
    if (dependentFamilies.size > 0) reasons.push(`of which built on the changed files: ${[...dependentFamilies].sort().join(', ')}`);
    if (fixtureSpecs.size > 0) reasons.push(`specs whose fixtures use the changed files: ${[...fixtureSpecs].sort().map((file) => basename(file)).join(', ')}`);
    if (importerSpecs.size > 0) reasons.push(`specs that import the changed modules: ${[...importerSpecs].sort().map((file) => basename(file)).join(', ')}`);
    if (specs.length === 0) reasons.push('no spec exists for them yet: nothing to run');
  }

  return {
    docs,
    code,
    site,
    consumers,
    l4,
    runL4: l4 === 'full' || (l4 === 'scoped' && specs.length > 0),
    families: sortedFamilies,
    specs,
    reasons,
  };
}

/** @param {ReturnType<typeof classify>} result @returns {string} the lines written to $GITHUB_OUTPUT */
export function formatOutputs(result) {
  return (
    [
      `docs=${result.docs}`,
      `code=${result.code}`,
      `site=${result.site}`,
      `consumers=${result.consumers}`,
      `l4=${result.l4}`,
      `run-l4=${result.runL4}`,
      `families=${result.families.join(' ')}`,
      `specs=${result.specs.join(' ')}`,
    ].join('\n') + '\n'
  );
}

function summary(result) {
  const lines = [
    '### Scoped L4',
    '',
    `| docs-lint | build-and-test | site | consumers | L4 | specs |`,
    `|---|---|---|---|---|---|`,
    `| ${result.docs ? 'run' : 'skip'} | ${result.code ? 'run' : 'skip'} | ${result.site ? 'run' : 'skip'} | ${result.consumers ? 'run' : 'skip'} | ${result.l4} | ${
      result.l4 === 'full' ? 'all' : result.specs.map((spec) => `\`${spec}\``).join(', ') || 'none'
    } |`,
    '',
    ...result.reasons.map((reason) => `- ${reason}`),
    '',
  ];
  return lines.join('\n');
}

// ---- reading the repository --------------------------------------------------------------------------------------

/** @param {string} directory @param {string[]} suffixes @returns {string[]} the files under it, without bin/ and obj/ */
function filesUnder(directory, suffixes) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'bin' || entry.name === 'obj' || entry.name === 'node_modules' ? [] : filesUnder(path, suffixes);
    return suffixes.some((suffix) => entry.name.endsWith(suffix)) ? [path] : [];
  });
}

/** The text of a spec and of the modules under tests/browser it imports, directly or not, by repository path. */
function specModules(root, spec) {
  const texts = new Map();
  const seen = new Set();
  const queue = [join(root, spec)];
  while (queue.length > 0) {
    const file = queue.pop() ?? '';
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    texts.set(relative(root, file).split('\\').join('/'), text);
    // `import ... from './x'`, `import './x'` and `import('./x')`, in either quote; a `.js` suffix names the `.ts` file.
    for (const match of text.matchAll(/\b(?:from|import)\s*\(?\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g)) {
      const target = join(dirname(file), match[2] ?? '');
      const stem = target.endsWith('.js') ? target.slice(0, -'.js'.length) : target;
      for (const candidate of [target, `${target}.ts`, `${stem}.ts`, join(target, 'index.ts')]) {
        if (existsSync(candidate) && candidate.endsWith('.ts')) queue.push(candidate);
      }
    }
  }
  return texts;
}

/**
 * The inputs `classify` reads from a checkout: the families, the spec files, the library's source graph, the library
 * files each spec's fixtures use and the modules each spec imports.
 * @param {string} root the repository root
 */
export function readRepository(root) {
  const families = readdirSync(join(root, 'docs/components'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -'.md'.length));
  const specFiles = existsSync(join(root, browserRoot))
    ? readdirSync(join(root, browserRoot))
        .filter((file) => file.endsWith('.spec.ts'))
        .map((file) => `${browserRoot}${file}`)
    : [];
  const read = (paths) => paths.map((path) => [relative(root, path).split('\\').join('/'), readFileSync(path, 'utf8')]);
  const graph = sourceGraph(read(filesUnder(join(root, libraryRoot), ['.cs'])));

  const modules = new Map(specFiles.map((spec) => [spec, specModules(root, spec)]));
  const specImports = new Map([...modules].map(([spec, texts]) => [spec, new Set([...texts.keys()].filter((path) => path !== spec))]));
  const specSources = new Map();
  const catalogPath = join(root, fixtureRoot, 'FixtureCatalog.cs');
  if (existsSync(catalogPath)) {
    const catalog = fixtureCatalog(readFileSync(catalogPath, 'utf8'));
    const fixtures = sourceGraph(read(filesUnder(join(root, fixtureRoot), ['.razor', '.cs'])));
    /** The library files a fixture type uses: through its own files, and the fixture files those use. */
    const libraryFilesOf = (type) => {
      const files = new Set(fixtures.declaring.get(type) ?? []);
      const queue = [...files];
      const used = new Set();
      while (queue.length > 0) {
        const file = queue.pop() ?? '';
        for (const name of fixtures.references.get(file) ?? []) {
          for (const source of graph.declaring.get(name) ?? []) used.add(source);
          for (const fixtureFile of fixtures.declaring.get(name) ?? []) {
            if (!files.has(fixtureFile)) {
              files.add(fixtureFile);
              queue.push(fixtureFile);
            }
          }
        }
      }
      return used;
    };
    const byType = new Map();
    for (const spec of specFiles) {
      const used = new Set();
      for (const text of modules.get(spec)?.values() ?? []) {
        for (const name of quotedFixtures(text, catalog)) {
          const type = catalog.get(name) ?? '';
          if (!byType.has(type)) byType.set(type, libraryFilesOf(type));
          for (const source of byType.get(type)) used.add(source);
        }
      }
      specSources.set(spec, used);
    }
  }
  return { families, specFiles, graph, specSources, specImports };
}

function readOptions(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) options[argv[i]?.replace(/^--/, '') ?? ''] = argv[i + 1] ?? '';
  return options;
}

// Three dots: what the pull request changed since it forked, not what the base branch gained meanwhile. No renames: a
// detected rename prints only the new path, and a file moved out of a family must scope that family too.
function gitChangedPaths(base, head) {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}...${head}`], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.length > 0);
}

function main() {
  const options = readOptions(process.argv.slice(2));
  const event = options['event'] ?? 'pull_request';
  const labels = (options['labels'] ?? '').split(',').filter((label) => label.length > 0);
  // A push to a new branch has no usable "before" commit; the classification is then full anyway.
  const changed = event !== 'push' && options['base'] && options['head'] ? gitChangedPaths(options['base'], options['head']) : [];

  const result = classify({ changed, labels, event, ...readRepository(process.cwd()) });
  const outputs = formatOutputs(result);
  // The log carries the same text as the outputs and the summary, so a run can be read without opening the summary.
  process.stdout.write(`${outputs}${summary(result)}`);
  if (process.env['GITHUB_OUTPUT']) appendFileSync(process.env['GITHUB_OUTPUT'], outputs);
  if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], summary(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
