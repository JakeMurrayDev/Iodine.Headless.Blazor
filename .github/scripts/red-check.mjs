// ADR 11 section 3, the red check: a test added by a pull request must fail against the base branch's src/.
//
//   node .github/scripts/red-check.mjs --base-sha <sha> --base-dir <checkout of that sha> [--layers l1,l2,generators,l3,l4] [--share 2/5]
//
// `--share` takes one of several equal shares of the added browser titles, for a pull request that adds more than one job can
// run (ADR 11 Amendments 2026-12-25); the other layers run whole.
//
// Run at the root of the pull request's head checkout, after `npm ci`. For each layer it lists the tests in the base
// checkout and in the head checkout, takes the names the head added, swaps the head checkout's src/ for the base's
// (the tests/ and fixtures stay the pull request's), runs the added tests at their layer, and fails when one passes.
// A layer whose test sources did not change is not even listed; a pull request that adds no test passes at once.
//
// A coverage title (ADR 11 Amendments 2026-11-19), one that ports behaviour the base already has, carries `@coverage`
// (Playwright), `[Trait("Coverage", "issue-N")]` (C#) or the vitest tag `coverage`. It runs against the base with the others but must pass there,
// and it is listed apart; its red is the planted fault the pull request quotes. An unmarked title is judged as before.
//
// An added L4 title is judged in each project it runs in (ADR 11 Amendments 2026-12-01, audit F7): each run is an entry
// of its own, `file::title [project]`, red unless the title carries `@coverage-<project>` (or `@coverage`), which makes
// that project's run a coverage run that must pass. A project the title skips is left out. The summary names each title
// whose render modes disagree, with the mode where it fails and the one where it passes (Amendments 2026-12-05).
//
// A pull request that renames paths (ADR 11 Amendments 2026-12-08) has its base listed where the base has each layer
// (the directory the layer's renamed files came from), and the base's titles named as the head names them (a renamed
// test file's path, a namespace, type or member the renamed files declare under a new name) before the two are compared,
// so a rename alone adds no title. One that moves a source project to a directory the base lacks and also adds tests
// fails: the base's src/ cannot stand in under the new project, so the move lands on its own.
//
// An L4 run with the wrong result (an added run that passes, a coverage run that fails) is repeated ten times against the
// base (ADR 11 Amendments 2026-12-26): it fails the check only when no repeat comes out as its mark says. One that varies is
// named in the summary and counts neither way. The pull request's own runs, in the browser jobs, are never repeated.
//
// The first half of the file is pure and unit-tested (red-check.test.mjs); the second half drives the tools.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const decodeEntities = (text) =>
  text.replace(/&(quot|apos|lt|gt|amp|#(\d+)|#x([0-9a-fA-F]+));/g, (_, name, decimal, hex) => {
    if (decimal) return String.fromCodePoint(Number(decimal));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' }[name];
  });

// ---- listings ----------------------------------------------------------------------------------------------------

/** @param {string} text the output of `dotnet test --list-tests json`, which may start with progress lines */
export function parseDotnetList(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  const report = JSON.parse(text.slice(start, end + 1));
  return report.testContainers.flatMap((container) => container.tests.map((test) => test.displayName));
}

/**
 * @param {string} text vitest's JSON reporter output @param {string} root the repository root
 * Names come from a run, not from `vitest list`, which shows an it.each title once with its placeholder.
 */
export function parseVitestList(text, root) {
  return [...vitestOutcomes(text, root).keys()];
}

function* playwrightSpecs(suite, titles) {
  for (const spec of suite.specs ?? []) yield { spec, titles: [...titles, spec.title] };
  for (const child of suite.suites ?? []) yield* playwrightSpecs(child, [...titles, child.title]);
}

/** @param {string} text the output of `playwright test --list --reporter=json`, which has one spec per project */
export function parsePlaywrightList(text) {
  const report = JSON.parse(text);
  const keys = new Set();
  for (const fileSuite of report.suites ?? []) {
    for (const { titles } of playwrightSpecs(fileSuite, [])) {
      keys.add(`tests/browser/${fileSuite.file}::${titles.join(' > ')}`);
    }
  }
  return [...keys];
}

/**
 * The Playwright specs marked as coverage ports, tagged `@coverage` (ADR 11 Amendments 2026-11-19), named as
 * `parsePlaywrightList` names them.
 * @param {string} text the output of `playwright test --list --reporter=json`
 */
export function parsePlaywrightCoverage(text) {
  const report = JSON.parse(text);
  const keys = new Set();
  for (const fileSuite of report.suites ?? []) {
    for (const { spec, titles } of playwrightSpecs(fileSuite, [])) {
      // The JSON listing gives a tag without its `@`.
      if ((spec.tags ?? []).some((tag) => tag.replace(/^@/, '') === COVERAGE_TAG.slice(1))) keys.add(`tests/browser/${fileSuite.file}::${titles.join(' > ')}`);
    }
  }
  return [...keys];
}

/**
 * The lines of a `--test-list` file that run the named titles and no others (ADR 11 Amendments 2026-12-16): the file,
 * then each title on the way to the test, with Playwright's own delimiter between them. A title that holds the delimiter
 * or a line break, or that starts or ends with a space, cannot be written that way; its line stops before it, which runs
 * its whole group or file, and the verdict reads the named titles only.
 *
 * Playwright loads the files the lines name, and of their tests runs those whose own source file a line names. A title
 * written in a shared suite (`suites/*.ts`) needs both: the spec that runs the suite, and the suite. The second line also
 * takes the same title of the other loaded specs (ADR 11 Amendments 2026-12-30).
 * @param {string} text the output of `playwright test --list --reporter=json`
 * @param {Iterable<string>} names titles as `parsePlaywrightList` names them
 * @returns {string[]}
 */
export function playwrightTestList(text, names) {
  const wanted = new Set(names);
  const lines = new Set();
  for (const fileSuite of JSON.parse(text).suites ?? []) {
    for (const { spec, titles } of playwrightSpecs(fileSuite, [])) {
      if (!wanted.has(`tests/browser/${fileSuite.file}::${titles.join(' > ')}`)) continue;
      const end = titles.findIndex((title) => /[\u203a\r\n]/.test(title) || title !== title.trim());
      for (const file of [fileSuite.file, spec.file ?? fileSuite.file]) lines.add([file, ...(end < 0 ? titles : titles.slice(0, end))].join(' \u203a '));
    }
  }
  return [...lines];
}

/**
 * The lines of a `--test-list` file that run each named title in the one project given with it (ADR 11 Amendments 2026-12-26).
 * @param {string} text the output of `playwright test --list --reporter=json`
 * @param {{ name: string, project: string }[]} runs titles as `parsePlaywrightList` names them
 * @returns {string[]}
 */
export function playwrightRepeatList(text, runs) {
  const projects = [...new Set(runs.map(({ project }) => project))];
  return projects.flatMap((project) =>
    playwrightTestList(text, runs.filter((run) => run.project === project).map(({ name }) => name)).map((line) => `[${project}] \u203a ${line}`),
  );
}

/** The Playwright tag of a coverage port. */
export const COVERAGE_TAG = '@coverage';

/**
 * The Playwright specs tagged as coverage in some projects only, `@coverage-<project>` (ADR 11 Amendments 2026-12-01):
 * a title whose change is on one render mode and whose flow the other mode already has, so that mode's run ports
 * coverage. Named as `parsePlaywrightList` names them, with the projects the tags name.
 * @param {string} text the output of `playwright test --list --reporter=json`
 * @returns {Map<string, Set<string>>}
 */
export function parsePlaywrightProjectCoverage(text) {
  const report = JSON.parse(text);
  const byName = new Map();
  const prefix = `${COVERAGE_TAG.slice(1)}-`;
  for (const fileSuite of report.suites ?? []) {
    for (const { spec, titles } of playwrightSpecs(fileSuite, [])) {
      for (const tag of spec.tags ?? []) {
        const bare = tag.replace(/^@/, '');
        if (!bare.startsWith(prefix) || bare.length === prefix.length) continue;
        const key = `tests/browser/${fileSuite.file}::${titles.join(' > ')}`;
        if (!byName.has(key)) byName.set(key, new Set());
        byName.get(key).add(bare.slice(prefix.length));
      }
    }
  }
  return byName;
}

/** The xUnit trait of a coverage port, `[Trait("Coverage", "issue-N")]`, as a filter that lists every marked test. */
export const COVERAGE_TRAIT_FILTER = 'Coverage=*';

/** The names `head` has more of than `base`: a multiset difference that keeps the head's order. */
export function addedNames(base, head) {
  const remaining = new Map();
  for (const name of base) remaining.set(name, (remaining.get(name) ?? 0) + 1);
  const added = [];
  for (const name of head) {
    const count = remaining.get(name) ?? 0;
    if (count > 0) remaining.set(name, count - 1);
    else added.push(name);
  }
  return added;
}

/**
 * One share of the added names, every n-th one: titles that wait on a slow circuit lie side by side in a file, so each share gets its part of them.
 * @param {string[]} names @param {string | undefined} share `2/5`, or nothing for all names
 */
export function shareOf(names, share) {
  if (share === undefined) return names;
  const [part, of] = /^(\d+)\/(\d+)$/.exec(share)?.slice(1).map(Number) ?? [];
  if (part === undefined || of === undefined || part < 1 || part > of) throw new Error(`--share takes a part of a whole, such as 2/5, not "${share}"`);
  return names.filter((_, index) => index % of === part - 1);
}

/**
 * Lint tests read the repository (documents, imports, source text) and are green on the base branch by
 * construction; their red run is the planted violation the pull request shows. They live in a `Lints` namespace (L1,
 * L2) or a `*.lint.test.ts` file (L3), which is what the check recognises.
 */
export function isExempt(layer, name) {
  if (layer === 'l3') return name.split('::')[0]?.endsWith('.lint.test.ts') ?? false;
  if (layer === 'l4') return false;
  return /\.Lints\./.test(name);
}

// ---- outcomes ----------------------------------------------------------------------------------------------------

/** @param {string} xml a JUnit report written by `--report-xunit-junit` @returns {Map<string, 'passed'|'failed'|'skipped'>} */
export function dotnetOutcomes(xml) {
  const outcomes = new Map();
  for (const match of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const name = /\bname="([^"]*)"/.exec(match[1] ?? '')?.[1];
    if (name === undefined) continue;
    const body = match[3] ?? '';
    const status = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    outcomes.set(decodeEntities(name), status);
  }
  return outcomes;
}

/** @param {string} text vitest's JSON reporter output @param {string} root the repository root */
export function vitestOutcomes(text, root) {
  const outcomes = new Map();
  for (const file of JSON.parse(text).testResults ?? []) {
    for (const test of file.assertionResults ?? []) {
      const key = `${relative(root, file.name)}::${[...test.ancestorTitles, test.title].join(' > ')}`;
      outcomes.set(key, test.status === 'passed' ? 'passed' : test.status === 'failed' ? 'failed' : 'skipped');
    }
  }
  return outcomes;
}

/**
 * The vitest tests marked as coverage ports (ADR 11 Amendments 2026-11-19), by vitest's own test tag
 * (`it(title, { tags: ['coverage'] }, ...)`, defined in vitest.config.ts), named as `vitestOutcomes` names them.
 * @param {string} text vitest's JSON reporter output @param {string} root the repository root
 */
export function vitestCoverage(text, root) {
  const keys = [];
  for (const file of JSON.parse(text).testResults ?? []) {
    for (const test of file.assertionResults ?? []) {
      if ((test.tags ?? []).includes(COVERAGE_TAG.slice(1))) keys.push(`${relative(root, file.name)}::${[...test.ancestorTitles, test.title].join(' > ')}`);
    }
  }
  return keys;
}

/**
 * Files vitest could not load (an import that does not resolve): a failed suite with no per-test results. Against the
 * base's src/ this is what a test file for a module the pull request adds looks like.
 * @param {string} text vitest's JSON reporter output @param {string} root the repository root
 */
export function vitestFailedFiles(text, root) {
  return (JSON.parse(text).testResults ?? [])
    .filter((file) => file.status === 'failed' && (file.assertionResults ?? []).length === 0)
    .map((file) => relative(root, file.name));
}

/**
 * Each Playwright title's result in each project it was listed in (ADR 11 Amendments 2026-12-01): `passed`, `skipped`,
 * `notrun` for a run that never started (no result: its worker died, the run was interrupted), or `failed` for any other
 * status (a time-out, an interruption). The JSON report has one spec per title with a test per project, or one spec per
 * project.
 * @param {string} text the Playwright JSON report
 * @returns {Map<string, Map<string, 'passed'|'failed'|'skipped'|'notrun'>>}
 */
export function playwrightProjectOutcomes(text) {
  const outcomes = new Map();
  for (const fileSuite of JSON.parse(text).suites ?? []) {
    for (const { spec, titles } of playwrightSpecs(fileSuite, [])) {
      const key = `tests/browser/${fileSuite.file}::${titles.join(' > ')}`;
      if (!outcomes.has(key)) outcomes.set(key, new Map());
      for (const test of spec.tests ?? []) outcomes.get(key).set(test.projectName ?? '', playwrightStatus(test));
    }
  }
  return outcomes;
}

function playwrightStatus(test) {
  const status = test.results?.at(-1)?.status;
  return status === undefined ? 'notrun' : status === 'passed' ? 'passed' : status === 'skipped' ? 'skipped' : 'failed';
}

/** How often an L4 run with the wrong result is repeated against the base (ADR 11 Amendments 2026-12-26). */
export const REPEATS = 10;

/**
 * The most runs one job repeats. More wrong results than this are not chance, and repeating them would take the job past its
 * limit before it says what is wrong, so then none is repeated and each counts as it came out.
 */
export const MAX_REPEATED_RUNS = 20;

/**
 * The L4 runs with the wrong result against the base (ADR 11 Amendments 2026-12-26): an added run that passes, and a coverage
 * run that fails. One that was skipped or never started has no result to repeat.
 * @param {{ added: string[], coverage: string[], projectCoverage: Map<string, Set<string>>,
 *   results: Map<string, Map<string, string>> }} input the input of `splitByProject`
 * @returns {{ name: string, project: string, expected: 'passed'|'failed' }[]}
 */
export function wrongRuns({ added, coverage, projectCoverage, results }) {
  const marked = new Set(coverage);
  return [...added, ...coverage].flatMap((name) =>
    [...(results.get(name) ?? [])].flatMap(([project, status]) => {
      const expected = marked.has(name) || (projectCoverage.get(name)?.has(project) ?? false) ? 'passed' : 'failed';
      return (status === 'passed' || status === 'failed') && status !== expected ? [{ name, project, expected }] : [];
    }),
  );
}

/**
 * Every result of the repeated runs, by `file::title [project]`.
 * @param {string} text the Playwright JSON report of a `--repeat-each` run
 * @returns {Map<string, ('passed'|'failed'|'skipped'|'notrun')[]>}
 */
export function playwrightRepeatOutcomes(text) {
  const outcomes = new Map();
  for (const fileSuite of JSON.parse(text).suites ?? []) {
    for (const { spec, titles } of playwrightSpecs(fileSuite, [])) {
      for (const test of spec.tests ?? []) {
        const key = `tests/browser/${fileSuite.file}::${titles.join(' > ')} [${test.projectName ?? ''}]`;
        outcomes.set(key, [...(outcomes.get(key) ?? []), playwrightStatus(test)]);
      }
    }
  }
  return outcomes;
}

/**
 * The L4 results with the repeats taken into account: a run that came out as its mark says in one repeat or more `varies`;
 * any other keeps its result, and so does one with no repeat that ran.
 * @param {Map<string, Map<string, string>>} results as `playwrightProjectOutcomes` reads them
 * @param {{ name: string, project: string, expected: string }[]} wrong @param {Map<string, string[]>} repeats
 * @returns {{ results: Map<string, Map<string, string>>, repeated: { name: string, expected: string, asExpected: number, of: number }[] }}
 */
export function settleRepeats(results, wrong, repeats) {
  const settled = new Map([...results].map(([name, byProject]) => [name, new Map(byProject)]));
  const repeated = wrong.map(({ name, project, expected }) => {
    const key = `${name} [${project}]`;
    const ran = (repeats.get(key) ?? []).filter((status) => status === 'passed' || status === 'failed');
    const asExpected = ran.filter((status) => status === expected).length;
    if (asExpected > 0) settled.get(name)?.set(project, 'varies');
    return { name: key, expected, asExpected, of: ran.length };
  });
  return { results: settled, repeated };
}

/**
 * The entries an added L4 title is judged by (ADR 11 Amendments 2026-12-01, audit F7): one per project it ran in,
 * `file::title [project]`. A run is a coverage run when the title is marked `@coverage`, or `@coverage-<project>` for
 * that project, and an ordinary one otherwise. A run that never started keeps its entry with no outcome, so it is
 * reported as not run and fails the check. A title skipped in every project stays one skipped entry; one absent from
 * the report stays one entry with no outcome, so it is reported as not run.
 * @param {{ added: string[], coverage: string[], projectCoverage: Map<string, Set<string>>,
 *   results: Map<string, Map<string, string>> }} input
 * @returns {{ added: string[], coverage: string[], outcomes: Map<string, string> }}
 */
export function splitByProject({ added, coverage, projectCoverage, results }) {
  const split = { added: [], coverage: [], outcomes: new Map() };
  const marked = new Set(coverage);
  for (const name of [...added, ...coverage]) {
    const byProject = results.get(name);
    const ran = [...(byProject ?? [])].filter(([, status]) => status !== 'skipped');
    if (byProject === undefined || ran.length === 0) {
      (marked.has(name) ? split.coverage : split.added).push(name);
      if (byProject !== undefined) split.outcomes.set(name, 'skipped');
      continue;
    }
    for (const [project, status] of ran) {
      const key = `${name} [${project}]`;
      const isCoverage = marked.has(name) || (projectCoverage.get(name)?.has(project) ?? false);
      (isCoverage ? split.coverage : split.added).push(key);
      if (status !== 'notrun') split.outcomes.set(key, status);
    }
  }
  return split;
}

/**
 * The L4 titles whose render modes disagree against the base (ADR 11 Amendments 2026-12-05; DP 1 (D) and E, chosen by
 * the user 2026-12-01): each fails in one project and passes in another, so the summary names it with both. A project
 * the title skips, or whose run never started, disagrees with nothing. `unmarked` lists the projects where it passes in
 * an ordinary run, which fails the check (Amendments 2026-12-01, audit F7); `redCoverage` the projects where it fails in
 * a coverage run (`@coverage`, or `@coverage-<project>` for that project), which fails the check too. A title with
 * neither is settled by its tags.
 * @param {{ added: string[], coverage: string[], projectCoverage: Map<string, Set<string>>,
 *   results: Map<string, Map<string, string>> }} input the input of `splitByProject`
 * @returns {{ name: string, failing: string[], passing: string[], unmarked: string[], redCoverage: string[] }[]}
 */
export function disagreeingModes({ added, coverage, projectCoverage, results }) {
  const found = [];
  const marked = new Set(coverage);
  for (const name of [...added, ...coverage]) {
    const byProject = [...(results.get(name) ?? [])];
    const failing = byProject.filter(([, status]) => status === 'failed').map(([project]) => project);
    const passing = byProject.filter(([, status]) => status === 'passed').map(([project]) => project);
    if (failing.length === 0 || passing.length === 0) continue;
    const isCoverage = (project) => marked.has(name) || (projectCoverage.get(name)?.has(project) ?? false);
    found.push({ name, failing, passing, unmarked: passing.filter((project) => !isCoverage(project)), redCoverage: failing.filter(isCoverage) });
  }
  return found;
}

// ---- the base's working tree ----------------------------------------------------------------------------------------

/**
 * The paths the pull request's head puts back after the base's src/ replaces its own: the L3 tests sit beside the
 * modules under src/, and so do their harnesses under js/test-support/. With the harnesses there, a test file that
 * still fails to load against the base imports the subject the pull request adds (issue 178: PR 170's
 * composite-list.test.ts failed to load only for want of its harness, so eight titles that passed counted as red).
 * @returns {string[]} git pathspecs, relative to the repository root
 */
export function headPathspecsOnBase() {
  return [':(glob)src/Iodine.Headless.Blazor/js/**/*.test.ts', ':(glob)src/Iodine.Headless.Blazor/js/test-support/**'];
}

// ---- renames -----------------------------------------------------------------------------------------------------
// ADR 11 Amendments 2026-12-08: a pull request that renames paths. Its layers' paths are the head's, so the base's tests
// are listed where the base has them, and their titles are named as the head names them before the two are compared: a
// rename alone adds no title.

/**
 * The renames between the base and the head, from `git diff -M -l0 -z --name-status --diff-filter=R <base> HEAD`: a
 * status (`R<score>`, or `C<score>` for a copy), the base path and the head path, each ended by NUL.
 * @param {string} text @returns {{ from: string, to: string }[]}
 */
export function parseRenames(text) {
  const fields = text.split('\0');
  const renames = [];
  for (let i = 0; i < fields.length && fields[i] !== ''; ) {
    const status = fields[i];
    if (status.startsWith('R')) renames.push({ from: fields[i + 1], to: fields[i + 2] });
    i += status.startsWith('R') || status.startsWith('C') ? 3 : 2;
  }
  return renames;
}

/**
 * Where a directory of the head was on the base: itself when the base has it; otherwise the directory most of the files
 * renamed into it came from, keeping their place under it. A directory the base lacks and no file was renamed into is
 * new, and stays itself.
 * @param {string} dir relative to the repository root, without a trailing slash
 * @param {{ from: string, to: string }[]} renames @param {(path: string) => boolean} existsAtBase
 */
export function basePathOf(dir, renames, existsAtBase) {
  if (existsAtBase(dir)) return dir;
  const origins = new Map();
  for (const { from, to } of renames) {
    if (!to.startsWith(`${dir}/`)) continue;
    const rest = to.slice(dir.length);
    if (from.length > rest.length && from.endsWith(rest)) {
      const origin = from.slice(0, from.length - rest.length);
      origins.set(origin, (origins.get(origin) ?? 0) + 1);
    }
  }
  let found = dir;
  let most = 0;
  for (const [origin, count] of origins) {
    if (count > most) [found, most] = [origin, count];
  }
  return found;
}

// A C# declaration: a namespace; a type; a member (a method, constructor or property) on a line led by its modifiers.
// A field, and a member without a modifier, are not read; a match in a comment or a string is read on both sides alike.
const csharpDeclaration = new RegExp(
  [
    String.raw`^[ \t]*namespace[ \t]+([\w.]+)`,
    String.raw`\b(?:class|struct|interface|enum|record)[ \t]+(?:(?:struct|class)[ \t]+)?([A-Za-z_]\w*)`,
    String.raw`^[ \t]*(?:(?:public|private|protected|internal|static|async|override|virtual|abstract|sealed|extern|unsafe|new|partial|readonly|required)[ \t]+)+[^=;{(\n]*?\b([A-Za-z_]\w*)[ \t]*(?:<[^>\n]*>)?[ \t]*(?:\(|\{|=>)`,
  ].join('|'),
  'gm',
);

/**
 * The names a file declares, in order: a C# file's namespaces, types and members; a Razor file's `@namespace`; a
 * project file's `<RootNamespace>`, or without one its file name (MSBuild's default).
 * @param {string} path @param {string} text
 */
export function declaredNames(path, text) {
  if (path.endsWith('.csproj')) {
    const root = /<RootNamespace>\s*([\w.]+)\s*<\/RootNamespace>/.exec(text)?.[1];
    return [root ?? (path.split('/').at(-1) ?? '').replace(/\.csproj$/, '')];
  }
  if (path.endsWith('.razor')) return [...text.matchAll(/^[ \t]*@namespace[ \t]+([\w.]+)/gm)].map((match) => match[1]);
  return [...text.matchAll(csharpDeclaration)].map((match) => match[1] ?? match[2] ?? match[3]);
}

/**
 * The names the head renamed: each renamed file's declarations before and after, paired in order, where they differ. A
 * file whose count of declarations changed pairs none, and a name renamed two ways is left out, so the titles that carry
 * it are listed as added and judged.
 * @param {{ from: string, to: string, before: string, after: string }[]} files
 * @returns {Map<string, string>}
 */
export function declaredRenames(files) {
  const targets = new Map();
  for (const { from, to, before, after } of files) {
    const old = declaredNames(from, before);
    const now = declaredNames(to, after);
    if (old.length !== now.length) continue;
    old.forEach((name, i) => {
      if (name === now[i]) return;
      if (!targets.has(name)) targets.set(name, new Set());
      targets.get(name).add(now[i]);
    });
  }
  return new Map([...targets].filter(([, to]) => to.size === 1).map(([name, to]) => [name, [...to][0]]));
}

/**
 * The renames no shorter one implies: `A.B` to `A2.B` is implied by `A` to `A2`. For the summary.
 * @param {Map<string, string>} names
 */
export function outermostRenames(names) {
  const implied = (from, to) =>
    [...names].some(([outer, outerTo]) => outer.length < from.length && from.startsWith(`${outer}.`) && to === `${outerTo}${from.slice(outer.length)}`);
  return new Map([...names].filter(([from, to]) => !implied(from, to)));
}

/**
 * The blobs `git cat-file --batch` prints, in the order they were asked for: `<oid> <type> <size>`, the content and a
 * newline for each object found, a `<name> missing` line for each not found (read as empty).
 * @param {Buffer} output @returns {string[]}
 */
export function parseBlobBatch(output) {
  const blobs = [];
  let at = 0;
  while (at < output.length) {
    const end = output.indexOf(10, at);
    if (end < 0) break;
    const header = /^\S+ (\S+) (\d+)$/.exec(output.toString('utf8', at, end));
    at = end + 1;
    if (!header) {
      blobs.push('');
      continue;
    }
    const size = Number(header[2]);
    blobs.push(header[1] === 'blob' ? output.toString('utf8', at, at + size) : '');
    at += size + 1;
  }
  return blobs;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The base's titles of a layer, named as the head names them. A `file::title` name (L3, L4) takes its file's head path.
 * Every title (a .NET display name whole, the title after `::`) takes the head's name of each declared name in it,
 * matched whole, the longest first, in one pass: a dotted name (a namespace) not after a word character or a dot, a plain
 * name not after a word character, and either not before one. A title the rename leaves alone is unchanged.
 * @param {'dotnet'|'vitest'|'playwright'} kind @param {string[]} titles
 * @param {{ renames: { from: string, to: string }[], names: Map<string, string> }} map
 */
export function toHeadNames(kind, titles, { renames, names }) {
  const longestFirst = (keys) => keys.sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  const dotted = [...names.keys()].filter((name) => name.includes('.'));
  const plain = [...names.keys()].filter((name) => !name.includes('.'));
  const alternatives = [
    ...(dotted.length > 0 ? [`(?<![\\w.])(?:${longestFirst(dotted)})(?!\\w)`] : []),
    ...(plain.length > 0 ? [`(?<!\\w)(?:${longestFirst(plain)})(?!\\w)`] : []),
  ];
  const pattern = alternatives.length > 0 ? new RegExp(alternatives.join('|'), 'g') : undefined;
  const rename = (title) => (pattern ? title.replace(pattern, (from) => names.get(from) ?? from) : title);
  if (kind === 'dotnet') return titles.map(rename);
  const files = new Map(renames.map(({ from, to }) => [from, to]));
  return titles.map((name) => {
    const at = name.indexOf('::');
    if (at < 0) return name;
    const file = name.slice(0, at);
    return `${files.get(file) ?? file}::${rename(name.slice(at + 2))}`;
  });
}

/**
 * The source projects the head moved to a directory the base does not have, `src/<project>`, with where each was. The
 * base's src/ cannot stand in for the head's there: the head's tests and fixture host name the new project path and its
 * namespaces, so against the base they fail to build or load for the move alone.
 * @param {{ from: string, to: string }[]} renames @param {(path: string) => boolean} existsAtBase
 * @returns {{ from: string, to: string }[]}
 */
export function movedSourceProjects(renames, existsAtBase) {
  const projects = new Set(renames.filter(({ to }) => to.startsWith('src/') && to.split('/').length > 2).map(({ to }) => to.split('/').slice(0, 2).join('/')));
  return [...projects]
    .filter((project) => !existsAtBase(project))
    .map((to) => ({ from: basePathOf(to, renames, existsAtBase), to }))
    .filter(({ from, to }) => from !== to);
}

/**
 * The verdict on a pull request that moves a source project and adds tests: they cannot be judged against the base, so
 * the check fails and asks for the move to land on its own.
 * @param {{ from: string, to: string }[]} moved
 * @param {{ layer: string, added: string[], coverage?: string[] }[]} layers
 */
export function summarizeMovedSource(moved, layers) {
  const lines = [
    '### Red check',
    '',
    `**This pull request moves ${moved.map(({ from, to }) => `\`${from}\` to \`${to}\``).join(', ')} and adds tests. The base branch has no such project, so against its src/ the added tests fail to build or load for the move alone, which proves nothing about them. Land the move in a pull request of its own (a rename adds no test, so the check passes it), then add the tests (ADR 11 Amendments 2026-12-08):**`,
    '',
    '| layer | added | coverage |',
    '|---|---|---|',
  ];
  for (const { layer, added, coverage = [] } of layers) {
    if (added.length + coverage.length > 0) lines.push(`| ${layer} | ${added.length} | ${coverage.length} |`);
  }
  return { markdown: lines.join('\n') + '\n', ok: false };
}

// ---- verdict -----------------------------------------------------------------------------------------------------

/**
 * @param {string[]} added the added test names of one layer
 * @param {Map<string, string>} outcomes what running them against the base branch's src/ produced
 * @param {{ buildFailed?: boolean, failedFiles?: string[] }} [options] a layer that does not build against the base has
 *   every added test red; so does every added test of a vitest file that does not load (`failedFiles`)
 * A run whose repeats came out both ways (`varies`, ADR 11 Amendments 2026-12-26) is listed apart and does not fail the check.
 */
export function judge(added, outcomes, { buildFailed = false, failedFiles = [] } = {}) {
  const verdict = { red: [], unloadable: [], passed: [], varies: [], skipped: [], notRun: [], ok: true };
  for (const name of added) {
    const outcome = buildFailed ? 'failed' : outcomes.get(name);
    if (outcome === undefined && failedFiles.includes(name.split('::')[0] ?? '')) {
      verdict.red.push(name);
      verdict.unloadable.push(name);
    } else if (outcome === 'failed') verdict.red.push(name);
    else if (outcome === 'passed') verdict.passed.push(name);
    else if (outcome === 'varies') verdict.varies.push(name);
    else if (outcome === 'skipped') verdict.skipped.push(name);
    else verdict.notRun.push(name);
  }
  verdict.ok = verdict.passed.length === 0 && verdict.notRun.length === 0;
  return verdict;
}

/**
 * Coverage ports (ADR 11 Amendments 2026-11-19): titles for behaviour the base branch already has. They run against the
 * base like any added test, but they must pass there: one that is red there proves a change the pull request makes, so
 * its marker would hide that change, and the check fails. Their red is shown in the pull request with a planted fault.
 * One that cannot run against the base, its project not building there or its vitest file not loading, is not judged
 * (ADR 11 Amendments 2026-12-01, PR 474): it is listed apart, and it is judged whenever its project builds.
 * @param {string[]} coverage the added coverage titles of one layer
 * @param {Map<string, string>} outcomes what running them against the base branch's src/ produced
 * @param {{ buildFailed?: boolean, failedFiles?: string[] }} [options]
 */
export function judgeCoverage(coverage, outcomes, { buildFailed = false, failedFiles = [] } = {}) {
  const verdict = { passed: [], red: [], varies: [], skipped: [], notRun: [], unjudged: [], ok: true };
  for (const name of coverage) {
    const outcome = buildFailed ? undefined : outcomes.get(name);
    if (buildFailed || (outcome === undefined && failedFiles.includes(name.split('::')[0] ?? ''))) verdict.unjudged.push(name);
    else if (outcome === 'passed') verdict.passed.push(name);
    else if (outcome === 'failed') verdict.red.push(name);
    else if (outcome === 'varies') verdict.varies.push(name);
    else if (outcome === 'skipped') verdict.skipped.push(name);
    else verdict.notRun.push(name);
  }
  verdict.ok = verdict.red.length === 0 && verdict.notRun.length === 0;
  return verdict;
}

const names = (list) => list.map((name) => `- \`${name}\``).join('\n');

/** A title whose render modes disagree, as the summary names it (ADR 11 Amendments 2026-12-05). */
const modes = ({ name, failing, passing }) => `- \`${name}\`: fails on ${failing.join(', ')}, passes on ${passing.join(', ')}`;
const tags = (projects) => projects.map((project) => `\`${COVERAGE_TAG}-${project}\``).join(', ');

/**
 * @param {{ layer: string, added: string[], exempt: string[], coverage?: string[], verdict?: ReturnType<typeof judge>,
 *   coverageVerdict?: ReturnType<typeof judgeCoverage>, disagreeing?: ReturnType<typeof disagreeingModes>,
 *   renamed?: number, basePath?: string, repeated?: ReturnType<typeof settleRepeats>['repeated'], unrepeated?: number }[]} layers
 *   `renamed` counts the base's titles named as the head names them, and `basePath` is where the base has a layer the head
 *   renamed (ADR 11 Amendments 2026-12-08); `repeated` are the runs repeated for their wrong result, and `unrepeated` counts
 *   those of a job with too many to repeat (Amendments 2026-12-26)
 * @param {{ names?: Map<string, string> }} [options] the declared names the head renamed
 */
export function summarize(layers, { names: renamedNames = new Map() } = {}) {
  const lines = ['### Red check', ''];
  const renamed = layers.filter((layer) => (layer.renamed ?? 0) > 0);
  if (renamed.length > 0) {
    const outer = [...outermostRenames(renamedNames)].map(([from, to]) => `\`${from}\` → \`${to}\``);
    lines.push(
      `The pull request renames paths, so the base's titles are named as the head names them before the two are compared (ADR 11 Amendments 2026-12-08). Titles so named: ${renamed
        .map(({ layer, renamed: count, basePath }) => `${layer}: ${count}${basePath ? ` (listed on the base at \`${basePath}\`)` : ''}`)
        .join('; ')}.${outer.length > 0 ? ` Renamed names: ${outer.join(', ')}.` : ''}`,
      '',
    );
  }
  if (layers.every((layer) => layer.added.length === 0 && (layer.coverage ?? []).length === 0)) {
    const exempt = layers.reduce((total, layer) => total + layer.exempt.length, 0);
    lines.push(`No test was added, so there is nothing to run against the base branch.${exempt > 0 ? ` (${exempt} lint test(s) are exempt.)` : ''}`);
    return { markdown: lines.join('\n') + '\n', ok: true };
  }
  let ok = true;
  if (layers.some((layer) => layer.added.length > 0)) lines.push('| layer | added | red | passes | varies |', '|---|---|---|---|---|');
  for (const { layer, added, verdict } of layers) {
    if (added.length === 0 || !verdict) continue;
    lines.push(`| ${layer} | ${added.length} | ${verdict.red.length} | ${verdict.passed.length} | ${verdict.varies?.length ?? 0} |`);
    ok &&= verdict.ok;
  }
  for (const { layer, repeated = [], unrepeated = 0 } of layers) {
    const line = ({ name, expected, asExpected, of }) =>
      `- \`${name}\`: ${expected === 'failed' ? 'passed' : 'failed'} at first, then ${expected} in ${asExpected} of ${of} repeats`;
    const varying = repeated.filter(({ asExpected }) => asExpected > 0);
    const same = repeated.filter(({ asExpected }) => asExpected === 0);
    if (varying.length > 0) {
      lines.push(
        '',
        `${layer}: these vary against the base branch's src/. Each gave the wrong result at first and the one its mark asks for when repeated, so it neither proves the change nor fails the check (ADR 11 Amendments 2026-12-26). One that rarely comes out as marked needs other timing, or another mark:`,
        varying.map(line).join('\n'),
      );
    }
    if (same.length > 0) lines.push('', `**${layer}: these gave the wrong result every time they ran against the base branch's src/:**`, same.map(line).join('\n'));
    if (unrepeated > 0) {
      lines.push('', `**${layer}: ${unrepeated} browser runs gave the wrong result, more than the ${MAX_REPEATED_RUNS} the check repeats, so none was repeated (ADR 11 Amendments 2026-12-26).**`);
    }
  }
  for (const { layer, exempt, verdict, disagreeing = [] } of layers) {
    if (verdict && verdict.passed.length > 0) {
      lines.push('', `**${layer}: each of these passes against the base branch's src/, so it proves nothing about the change:**`, names(verdict.passed));
    }
    const unmarked = disagreeing.filter((title) => title.unmarked.length > 0);
    if (unmarked.length > 0) {
      lines.push(
        '',
        `**${layer}: these fail against the base branch's src/ on one render mode and pass on another, where the run is not marked as coverage, so that run proves nothing about the change (ADR 11 Amendments 2026-12-01, audit F7). A title whose behaviour exists on one mode only skips the other in its own \`test.skip\` condition, with the reason (Amendments 2026-11-19, issue 301); a title whose flow the other mode already has runs there too and is tagged \`${COVERAGE_TAG}-<project>\` for it:**`,
        unmarked.map((title) => `${modes(title)} (skip ${title.unmarked.join(', ')}, or tag ${tags(title.unmarked)})`).join('\n'),
      );
    }
    const settled = disagreeing.filter((title) => title.unmarked.length === 0 && title.redCoverage.length === 0);
    if (settled.length > 0) {
      lines.push(
        '',
        `${layer}: these fail against the base branch's src/ on one render mode and pass on another, where they are tagged as coverage, so each run is judged as its tag says:`,
        settled.map((title) => `${modes(title)}, tagged ${tags(title.passing)}`).join('\n'),
      );
    }
    const unloadable = verdict?.unloadable ?? [];
    if (unloadable.length > 0) {
      const perFile = new Map();
      for (const name of unloadable) perFile.set(name.split('::')[0], (perFile.get(name.split('::')[0]) ?? 0) + 1);
      lines.push(
        '',
        `**${layer}: red (does not load): with the pull request's test files and harnesses put back, the test file still does not load against the base's src/ (it imports the subject the pull request adds), so its tests fail there:**`,
        [...perFile].map(([file, count]) => `- \`${file}\` (${count} tests)`).join('\n'),
      );
    }
    if (verdict && verdict.notRun.length > 0) {
      lines.push('', `**${layer}: these tests did not run against the base branch's src/ (a filter or host problem), so they cannot be shown red:**`, names(verdict.notRun));
    }
    if (exempt.length > 0) lines.push('', `${layer}: ${exempt.length} lint test(s) exempt (they verify the repository, not the base branch's src/).`);
  }
  const covered = layers.filter((layer) => (layer.coverage ?? []).length > 0 && layer.coverageVerdict);
  if (covered.length > 0) {
    lines.push(
      '',
      `#### Coverage titles (\`${COVERAGE_TAG}\`, or the \`Coverage\` trait)`,
      '',
      `Ports of behaviour the base branch already has: each runs against the base and must pass there, on every render mode that runs it (\`${COVERAGE_TAG}-<project>\` marks one mode's run). The pull request quotes each one failing under a planted fault (ADR 11 Amendments 2026-11-19).`,
      '',
      '| layer | coverage | passes | red | skipped | varies |',
      '|---|---|---|---|---|---|',
    );
    for (const { layer, coverage, coverageVerdict } of covered) {
      lines.push(`| ${layer} | ${coverage.length} | ${coverageVerdict.passed.length} | ${coverageVerdict.red.length} | ${coverageVerdict.skipped.length} | ${coverageVerdict.varies?.length ?? 0} |`);
    }
    for (const { layer, coverageVerdict, disagreeing = [] } of covered) {
      ok &&= coverageVerdict.ok;
      if (coverageVerdict.red.length > 0) {
        lines.push('', `**${layer}: these are marked as coverage but fail against the base branch's src/, so they prove a change: drop the marker and let them count as red:**`, names(coverageVerdict.red));
      }
      const redOnOne = disagreeing.filter((title) => title.redCoverage.length > 0);
      if (redOnOne.length > 0) {
        lines.push(
          '',
          `**${layer}: of these, each passes against the base on one render mode and fails on another. A coverage title must pass there on every render mode that runs it (ADR 11 Amendments 2026-12-01 and 2026-12-05), so the base lacks the behaviour on the mode where it fails: the pull request changes it there (tag only the modes where it passes, \`${COVERAGE_TAG}-<project>\`, and let the other run count as red), or the title is not coverage there:**`,
          redOnOne.map((title) => `${modes(title)} (tag ${tags(title.passing)} only)`).join('\n'),
        );
      }
      if (coverageVerdict.notRun.length > 0) {
        lines.push('', `**${layer}: these coverage titles did not run against the base branch's src/:**`, names(coverageVerdict.notRun));
      }
      if ((coverageVerdict.unjudged ?? []).length > 0) {
        lines.push(
          '',
          `${layer}: these coverage titles are not judged (the project does not build against the base), or their test file does not load there; they are judged whenever they can run:`,
          names(coverageVerdict.unjudged),
        );
      }
    }
  }
  const varies = layers.some(({ repeated = [] }) => repeated.some(({ asExpected }) => asExpected > 0));
  const allRight = `${varies ? 'Apart from the runs that vary, every' : 'Every'} added test fails against the base branch, and every coverage title passes there.`;
  lines.push('', ok ? allRight : 'Show each test failing with its fix reverted before it counts (ADR 06 section 1, ADR 11 section 3).');
  return { markdown: lines.join('\n') + '\n', ok };
}

// ---- driving the tools -------------------------------------------------------------------------------------------

const layers = {
  l1: { kind: 'dotnet', project: 'tests/Iodine.Headless.Blazor.Tests', changedUnder: ['tests/Iodine.Headless.Blazor.Tests/'] },
  l2: { kind: 'dotnet', project: 'tests/Iodine.Headless.Blazor.Tests.Components', changedUnder: ['tests/Iodine.Headless.Blazor.Tests.Components/'] },
  generators: { kind: 'dotnet', project: 'tests/Iodine.Headless.Blazor.Tests.Generators', changedUnder: ['tests/Iodine.Headless.Blazor.Tests.Generators/'] },
  l3: { kind: 'vitest', dir: 'src/Iodine.Headless.Blazor/js', changedUnder: ['src/Iodine.Headless.Blazor/js/'], changedSuffix: '.test.ts' },
  l4: { kind: 'playwright', changedUnder: ['tests/browser/'] },
};

function run(command, args, { cwd = process.cwd(), allowFailure = false } = {}) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!allowFailure && result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 4).join(' ')} failed (${result.status}):\n${result.stdout.slice(-2000)}\n${result.stderr.slice(-2000)}`);
  }
  return result;
}

// One Playwright listing per checkout: the names, the coverage marks and the per-project marks all read it.
const playwrightListings = new Map();
function playwrightListing(cwd) {
  if (!playwrightListings.has(cwd)) playwrightListings.set(cwd, run('npx', ['playwright', 'test', '--list', '--reporter=json'], { cwd }).stdout);
  return playwrightListings.get(cwd);
}

function dotnetBuild(project, cwd) {
  const result = run('dotnet', ['build', project, '-c', 'Release', '-v', 'q', '-nologo'], { cwd, allowFailure: true });
  return result.status === 0;
}

/** The layer's .NET project or vitest directory, as the head names it. */
const layerPath = (config) => config.project ?? config.dir;

/** @param {string} [path] the layer's project or directory at `cwd`: the head's, or where the base has it */
function listLayer(layer, cwd, path = layerPath(layers[layer])) {
  const config = layers[layer];
  if (config.kind === 'dotnet') {
    if (!dotnetBuild(path, cwd)) throw new Error(`${path} does not build at ${cwd}`);
    return parseDotnetList(run('dotnet', ['test', '--project', path, '-c', 'Release', '--no-build', '--list-tests', 'json'], { cwd }).stdout);
  }
  if (config.kind === 'vitest') {
    const report = join(cwd, 'red-check-list.json');
    run('npx', ['vitest', 'run', path, '--reporter=json', `--outputFile=${report}`], { cwd, allowFailure: true });
    const names = existsSync(report) ? parseVitestList(readFileSync(report, 'utf8'), cwd) : [];
    rmSync(report, { force: true });
    return names;
  }
  return parsePlaywrightList(playwrightListing(cwd));
}

/** The head's coverage titles of a layer (ADR 11 Amendments 2026-11-19). */
function listCoverage(layer, cwd) {
  const config = layers[layer];
  if (config.kind === 'dotnet') {
    // listLayer has built the project at `cwd`.
    const result = run('dotnet', ['test', '--project', config.project, '-c', 'Release', '--no-build', '--list-tests', 'json', '--filter-trait', COVERAGE_TRAIT_FILTER], { cwd, allowFailure: true });
    return result.stdout.includes('{') ? parseDotnetList(result.stdout) : [];
  }
  if (config.kind === 'vitest') {
    const report = join(cwd, 'red-check-coverage.json');
    run('npx', ['vitest', 'run', config.dir, '--reporter=json', `--outputFile=${report}`], { cwd, allowFailure: true });
    const keys = existsSync(report) ? vitestCoverage(readFileSync(report, 'utf8'), cwd) : [];
    rmSync(report, { force: true });
    return keys;
  }
  return parsePlaywrightCoverage(playwrightListing(cwd));
}

/** The head's per-project coverage tags of the L4 titles (ADR 11 Amendments 2026-12-01). */
function listProjectCoverage(cwd) {
  return parsePlaywrightProjectCoverage(playwrightListing(cwd));
}

function runLayer(layer, added, resultsDir) {
  const config = layers[layer];
  const cwd = process.cwd();
  mkdirSync(resultsDir, { recursive: true });
  if (config.kind === 'dotnet') {
    if (!dotnetBuild(config.project, cwd)) return { buildFailed: true, outcomes: new Map() };
    const outcomes = new Map();
    for (let i = 0; i < added.length; i += 200) {
      const file = `${layer}-${i}.xml`;
      const filters = added.slice(i, i + 200).flatMap((name) => ['--filter-display-name', name]);
      run('dotnet', ['test', '--project', config.project, '-c', 'Release', '--no-build', ...filters, '--report-xunit-junit', '--report-xunit-junit-filename', file, '--results-directory', resultsDir], { allowFailure: true });
      const report = join(resultsDir, file);
      if (existsSync(report)) for (const [name, status] of dotnetOutcomes(readFileSync(report, 'utf8'))) outcomes.set(name, status);
    }
    return { buildFailed: false, outcomes };
  }
  if (config.kind === 'vitest') {
    const report = join(resultsDir, `${layer}.json`);
    run('npx', ['vitest', 'run', config.dir, '--reporter=json', `--outputFile=${report}`], { allowFailure: true });
    if (!existsSync(report)) return { buildFailed: false, outcomes: new Map(), failedFiles: [] };
    const text = readFileSync(report, 'utf8');
    return { buildFailed: false, outcomes: vitestOutcomes(text, cwd), failedFiles: vitestFailedFiles(text, cwd) };
  }
  // The fixture host is part of what the base branch's src/ must build for.
  if (!dotnetBuild('tests/Iodine.Headless.Blazor.Fixtures', cwd)) return { buildFailed: true, outcomes: new Map() };
  const report = runPlaywright(layer, playwrightTestList(playwrightListing(cwd), added), resultsDir);
  return { buildFailed: false, outcomes: new Map(), projectResults: report === undefined ? new Map() : playwrightProjectOutcomes(report) };
}

/** Runs the listed browser titles and returns Playwright's JSON report, or nothing when it wrote none. */
function runPlaywright(name, lines, resultsDir, args = []) {
  const list = join(resultsDir, `${name}.list.txt`);
  const report = join(resultsDir, `${name}.json`);
  writeFileSync(list, `${lines.join('\n')}\n`);
  rmSync(report, { force: true });
  spawnSync('npx', ['playwright', 'test', '--test-list', list, '--reporter=json', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: report },
  });
  return existsSync(report) ? readFileSync(report, 'utf8') : undefined;
}

/** Repeats the L4 runs with the wrong result against the base's src/, which `runLayer` has built (ADR 11 Amendments 2026-12-26). */
function repeatWrongRuns(layer, input, resultsDir) {
  const wrong = wrongRuns(input);
  if (wrong.length === 0) return { results: input.results };
  if (wrong.length > MAX_REPEATED_RUNS) return { results: input.results, unrepeated: wrong.length };
  const report = runPlaywright(`${layer}-repeats`, playwrightRepeatList(playwrightListing(process.cwd()), wrong), resultsDir, [`--repeat-each=${REPEATS}`]);
  return settleRepeats(input.results, wrong, report === undefined ? new Map() : playwrightRepeatOutcomes(report));
}

/** Each renamed file's text on the base and on the head, read in one `git cat-file --batch`. */
function readRenamed(baseSha, renames) {
  if (renames.length === 0) return [];
  const input = `${renames.flatMap(({ from, to }) => [`${baseSha}:${from}`, `HEAD:${to}`]).join('\n')}\n`;
  const result = spawnSync('git', ['cat-file', '--batch'], { input, maxBuffer: 1024 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git cat-file --batch failed (${result.status}): ${result.stderr}`);
  const blobs = parseBlobBatch(result.stdout);
  return renames.map((rename, i) => ({ ...rename, before: blobs[2 * i] ?? '', after: blobs[2 * i + 1] ?? '' }));
}

function writeSummary(markdown) {
  if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], markdown);
  process.stdout.write(markdown);
}

function main() {
  const options = {};
  for (let i = 2; i < process.argv.length; i += 2) options[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  const baseSha = options['base-sha'];
  const baseDir = options['base-dir'];
  if (!baseSha || !baseDir) throw new Error('usage: red-check.mjs --base-sha <sha> --base-dir <dir> [--layers l1,l2,...]');
  const selected = (options['layers'] ?? Object.keys(layers).join(',')).split(',');
  shareOf([], options['share']);
  const changed = execFileSync('git', ['diff', '--name-only', baseSha, 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  // ADR 11 Amendments 2026-12-08: the renames, with no limit on the inexact search (`-l0`), and the names they carry.
  const renames = parseRenames(execFileSync('git', ['diff', '-M', '-l0', '-z', '--name-status', '--diff-filter=R', baseSha, 'HEAD'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  const existsAtBase = (path) => existsSync(join(baseDir, path));
  const names = declaredRenames(readRenamed(baseSha, renames.filter(({ to }) => /\.(cs|razor|csproj)$/.test(to))));

  const results = [];
  for (const layer of selected) {
    const config = layers[layer];
    const touched = changed.some((path) => config.changedUnder.some((prefix) => path.startsWith(prefix)) && (!config.changedSuffix || path.endsWith(config.changedSuffix)));
    if (!touched) {
      results.push({ layer, added: [], coverage: [], exempt: [] });
      continue;
    }
    // The base's tests are listed where the base has them and named as the head names them (Amendments 2026-12-08).
    const headPath = layerPath(config);
    const basePath = headPath === undefined ? undefined : basePathOf(headPath, renames, existsAtBase);
    const listed = listLayer(layer, baseDir, basePath);
    const baseNames = toHeadNames(config.kind, listed, { renames, names });
    const allAdded = addedNames(baseNames, listLayer(layer, process.cwd()));
    const all = config.kind === 'playwright' ? shareOf(allAdded, options['share']) : allAdded;
    const marked = new Set(listCoverage(layer, process.cwd()));
    results.push({
      layer,
      renamed: baseNames.filter((name, i) => name !== listed[i]).length,
      ...(basePath !== headPath ? { basePath } : {}),
      added: all.filter((name) => !isExempt(layer, name) && !marked.has(name)),
      coverage: all.filter((name) => !isExempt(layer, name) && marked.has(name)),
      exempt: all.filter((name) => isExempt(layer, name)),
      projectCoverage: layers[layer].kind === 'playwright' ? listProjectCoverage(process.cwd()) : new Map(),
    });
  }

  if (results.some((result) => result.added.length > 0 || result.coverage.length > 0)) {
    // A source project the head moved has no counterpart on the base for the head's tests to build against
    // (Amendments 2026-12-08): the added tests cannot be judged, so the move lands on its own.
    const moved = movedSourceProjects(renames, existsAtBase);
    if (moved.length > 0) {
      writeSummary(summarizeMovedSource(moved, results).markdown);
      process.exit(1);
    }
    // The base branch's src/, the pull request's tests/ and fixtures. The L3 tests and their harnesses sit beside the
    // modules under src/, so the pull request's *.test.ts files and js/test-support/ are put back after the swap.
    rmSync('src', { recursive: true, force: true });
    execFileSync('git', ['checkout', baseSha, '--', 'src']);
    for (const pathspec of headPathspecsOnBase()) {
      spawnSync('git', ['checkout', 'HEAD', '--', pathspec], { stdio: 'ignore' });
    }
    for (const result of results) {
      const coverage = result.coverage ?? [];
      if (result.added.length === 0 && coverage.length === 0) continue;
      // Every added title runs against the base, marked or not; only the verdict differs.
      const resultsDir = join(process.cwd(), 'red-check-results');
      const run = runLayer(result.layer, [...result.added, ...coverage], resultsDir);
      const { buildFailed, failedFiles } = run;
      let outcomes = run.outcomes;
      if (run.projectResults && !buildFailed) {
        // L4: one entry per project the title ran in (ADR 11 Amendments 2026-12-01), and the titles whose render modes
        // disagree, for the summary (Amendments 2026-12-05). A run with the wrong result is repeated first (Amendments 2026-12-26).
        const first = { added: result.added, coverage, projectCoverage: result.projectCoverage, results: run.projectResults };
        const { results: settled, ...repeats } = repeatWrongRuns(result.layer, first, resultsDir);
        Object.assign(result, repeats);
        const input = { ...first, results: settled };
        result.disagreeing = disagreeingModes(input);
        const split = splitByProject(input);
        result.added = split.added;
        result.coverage = split.coverage;
        outcomes = split.outcomes;
      }
      if (result.added.length > 0) result.verdict = judge(result.added, outcomes, { buildFailed, failedFiles });
      if (result.coverage.length > 0) result.coverageVerdict = judgeCoverage(result.coverage, outcomes, { buildFailed, failedFiles });
    }
  }

  const { markdown, ok } = summarize(results, { names });
  writeSummary(markdown);
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
