// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addedNames,
  dotnetOutcomes,
  headPathspecsOnBase,
  isExempt,
  judge,
  judgeCoverage,
  parseDotnetList,
  parsePlaywrightCoverage,
  parsePlaywrightList,
  parseVitestList,
  playwrightProjectOutcomes,
  summarize,
  vitestCoverage,
  vitestFailedFiles,
  vitestOutcomes,
} from './red-check.mjs';
import * as redCheck from './red-check.mjs';

// ADR 11 section 3: the pure parts of the red-check job. The inputs below have the shapes the real tools print
// (`dotnet test --list-tests json`, a JUnit report, vitest's and Playwright's JSON reporters).
const root = '/work/repo';

describe('listing tests', () => {
  it('reads the display names from dotnet test --list-tests json, ignoring the lines printed before the JSON', () => {
    const output = [
      'Discovering tests from /work/repo/tests/A/bin/A.dll',
      '{"version":"1.0","testContainers":[{"tests":[{"displayName":"first test"},{"displayName":"theory(x: 1)"}]}]}',
    ].join('\n');
    expect(parseDotnetList(output)).toEqual(['first test', 'theory(x: 1)']);
  });

  it('reads the names from vitest\'s JSON reporter (vitest list does not expand it.each), relative to the repository root', () => {
    const json = JSON.stringify({
      testResults: [
        {
          name: `${root}/src/Iodine.Headless.Blazor/js/dom.test.ts`,
          assertionResults: [
            { ancestorTitles: ['outer'], title: 'inner one', status: 'passed' },
            { ancestorTitles: [], title: 'allows it when a is b', status: 'passed' },
            { ancestorTitles: [], title: 'allows it when c is d', status: 'failed' },
          ],
        },
      ],
    });
    expect(parseVitestList(json, root)).toEqual([
      'src/Iodine.Headless.Blazor/js/dom.test.ts::outer > inner one',
      'src/Iodine.Headless.Blazor/js/dom.test.ts::allows it when a is b',
      'src/Iodine.Headless.Blazor/js/dom.test.ts::allows it when c is d',
    ]);
  });

  it('reads Playwright --list --reporter=json as file::describe > title, once for both projects', () => {
    const test = (projectName) => ({ projectName, results: [], status: 'skipped' });
    const output = JSON.stringify({
      suites: [
        {
          title: 'tabs.spec.ts',
          file: 'tabs.spec.ts',
          specs: [{ title: 'top level', tags: [], tests: [test('server'), test('wasm')] }],
          suites: [{ title: 'indicator', specs: [{ title: 'moves', tags: [], tests: [test('server'), test('wasm')] }] }],
        },
      ],
    });
    expect(parsePlaywrightList(output)).toEqual(['tests/browser/tabs.spec.ts::top level', 'tests/browser/tabs.spec.ts::indicator > moves']);
  });
});

// ADR 11 Amendments 2026-12-16: the check ran every title of each file that gained one, 3,470 of them for 732 added.
describe('the list of titles Playwright runs against the base', () => {
  const spec = (title) => ({ title, tags: [], tests: [] });
  const listing = JSON.stringify({
    suites: [
      { title: 'tabs.spec.ts', file: 'tabs.spec.ts', specs: [spec('top level'), spec('old')], suites: [{ title: 'indicator', specs: [spec('moves > back'), spec('odd \u203a title'), spec('stays ')] }] },
      { title: 'menu.spec.ts', file: 'menu.spec.ts', specs: [spec('top level')] },
    ],
  });

  it('holds the added titles and no other title of their files', () => {
    const lines = redCheck.playwrightTestList(listing, ['tests/browser/tabs.spec.ts::top level', 'tests/browser/tabs.spec.ts::indicator > moves > back']);
    expect(lines).toEqual(['tabs.spec.ts \u203a top level', 'tabs.spec.ts \u203a indicator \u203a moves > back']);
  });

  it('runs the whole group of a title Playwright could not read back from a line', () => {
    expect(redCheck.playwrightTestList(listing, ['tests/browser/tabs.spec.ts::indicator > odd \u203a title'])).toEqual(['tabs.spec.ts \u203a indicator']);
    expect(redCheck.playwrightTestList(listing, ['tests/browser/tabs.spec.ts::indicator > stays '])).toEqual(['tabs.spec.ts \u203a indicator']);
  });

  // Playwright loads the files a line names, and then keeps the tests whose own source file a line names.
  it('names the file a shared suite is written in, beside the spec that runs it', () => {
    const suites = [{ title: 'conformance', file: 'suites/triggers.ts', specs: [{ ...spec('returns the focus'), file: 'suites/triggers.ts' }] }];
    const shared = JSON.stringify({ suites: [{ title: 'dialog.spec.ts', file: 'dialog.spec.ts', specs: [{ ...spec('opens'), file: 'dialog.spec.ts' }], suites }] });
    expect(redCheck.playwrightTestList(shared, ['tests/browser/dialog.spec.ts::conformance > returns the focus', 'tests/browser/dialog.spec.ts::opens'])).toEqual([
      'dialog.spec.ts \u203a opens',
      'dialog.spec.ts \u203a conformance \u203a returns the focus',
      'suites/triggers.ts \u203a conformance \u203a returns the focus',
    ]);
  });
});

describe('Playwright output lists a test once per project', () => {
  const project = (projectName, status) => ({ projectName, results: [{ status }], status: 'skipped' });

  it('names each test once, however many projects it runs in', () => {
    const output = JSON.stringify({
      suites: [
        {
          title: 'trial.spec.ts',
          file: 'trial.spec.ts',
          specs: [],
          suites: [
            {
              title: 'trial',
              specs: [
                { title: 'moves', tests: [project('server', 'passed')] },
                { title: 'moves', tests: [project('wasm', 'passed')] },
              ],
            },
          ],
        },
      ],
    });
    expect(parsePlaywrightList(output)).toEqual(['tests/browser/trial.spec.ts::trial > moves']);
  });

  // ADR 11 Amendments 2026-12-01 (audit F7) replaces the best-result scoring of the 2026-11-19 amendment (issue 301):
  // a pass in one project no longer hides a fail in the other; each project's result is kept and judged apart.
  it('keeps each project\'s result apart, so a pass in one project does not hide a fail in the other', () => {
    const output = JSON.stringify({
      suites: [
        {
          file: 'trial.spec.ts',
          specs: [
            { title: 'moves', tests: [project('server', 'failed')] },
            { title: 'moves', tests: [project('wasm', 'passed')] },
            { title: 'broken', tests: [project('server', 'failed')] },
            { title: 'broken', tests: [project('wasm', 'skipped')] },
          ],
          suites: [],
        },
      ],
    });
    const outcomes = playwrightProjectOutcomes(output);
    expect(Object.fromEntries([...outcomes].map(([name, byProject]) => [name, Object.fromEntries(byProject)]))).toEqual({
      'tests/browser/trial.spec.ts::moves': { server: 'failed', wasm: 'passed' },
      'tests/browser/trial.spec.ts::broken': { server: 'failed', wasm: 'skipped' },
    });
  });
});

describe('added names', () => {
  it('are the names on the head that the base does not have', () => {
    expect(addedNames(['a', 'b'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'd']);
  });

  it('count duplicates, so a second test with an existing name is added', () => {
    expect(addedNames(['a', 'a'], ['a', 'a', 'a'])).toEqual(['a']);
  });

  it('are empty when nothing was added or tests were only removed', () => {
    expect(addedNames(['a', 'b'], ['a'])).toEqual([]);
    expect(addedNames([], [])).toEqual([]);
  });
});

// ADR 11 Amendments 2026-12-25: the added browser titles of a large pull request over several jobs.
describe('a share of the added names', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  it('is every name exactly once over all the shares, neighbours apart', () => {
    const shares = [1, 2, 3].map((part) => redCheck.shareOf(names, `${part}/3`));
    expect(shares).toEqual([['a', 'd', 'g'], ['b', 'e'], ['c', 'f']]);
    expect(shares.flat().toSorted()).toEqual(names);
  });

  it('is all of them without a share', () => {
    expect(redCheck.shareOf(names, undefined)).toEqual(names);
  });

  it.each(['0/3', '4/3', '1', '1/0', 'x/3', '1/3/5', ''])('refuses "%s", which would leave names out in silence', (share) => {
    expect(() => redCheck.shareOf(names, share)).toThrow('--share');
  });
});

describe('exempt tests', () => {
  it('lint tests verify the repository, not the base branch\'s src, so the check leaves them to their own planted-violation run', () => {
    expect(isExempt('l1', 'Iodine.Headless.Blazor.Tests.Lints.OwnershipLintTests.Flags_a_js_row_without_an_entry')).toBe(true);
    expect(isExempt('l3', 'src/Iodine.Headless.Blazor/js/module-graph.lint.test.ts::a mechanism module imports no component module')).toBe(true);
  });

  it('ordinary tests are not exempt', () => {
    expect(isExempt('l1', 'Iodine.Headless.Blazor.Tests.Rendering.MergePropsTests.Merges')).toBe(false);
    expect(isExempt('l3', 'src/Iodine.Headless.Blazor/js/dom.test.ts::reads the platform flags')).toBe(false);
    expect(isExempt('l4', 'tests/browser/tabs.spec.ts::moves')).toBe(false);
  });
});

describe('outcomes', () => {
  it('reads a JUnit report: passed, failed and skipped by test name', () => {
    const xml = `<testsuites><testsuite name="A.dll">
      <testcase name="passes" classname="X" />
      <testcase name="fails" classname="X"><failure message="boom">trace</failure></testcase>
      <testcase name="errors" classname="X"><error message="boom" /></testcase>
      <testcase name="skipped" classname="X"><skipped>no</skipped></testcase>
      <testcase name="a &amp; b &quot;quoted&quot;" classname="X" />
    </testsuite></testsuites>`;
    expect(Object.fromEntries(dotnetOutcomes(xml))).toEqual({
      passes: 'passed',
      fails: 'failed',
      errors: 'failed',
      skipped: 'skipped',
      'a & b "quoted"': 'passed',
    });
  });

  it('reads the vitest JSON reporter as file::ancestors > title', () => {
    const json = JSON.stringify({
      testResults: [
        {
          name: `${root}/src/Iodine.Headless.Blazor/js/dom.test.ts`,
          assertionResults: [
            { ancestorTitles: ['outer'], title: 'inner one', status: 'failed' },
            { ancestorTitles: [], title: 'top level', status: 'passed' },
            { ancestorTitles: [], title: 'later', status: 'pending' },
          ],
        },
      ],
    });
    expect(Object.fromEntries(vitestOutcomes(json, root))).toEqual({
      'src/Iodine.Headless.Blazor/js/dom.test.ts::outer > inner one': 'failed',
      'src/Iodine.Headless.Blazor/js/dom.test.ts::top level': 'passed',
      'src/Iodine.Headless.Blazor/js/dom.test.ts::later': 'skipped',
    });
  });

  it('reads the Playwright JSON reporter per project; a time-out counts as failed', () => {
    const result = (status) => ({ status });
    const json = JSON.stringify({
      suites: [
        {
          file: 'tabs.spec.ts',
          specs: [
            {
              title: 'moves',
              tests: [
                { projectName: 'server', results: [result('failed')] },
                { projectName: 'wasm', results: [result('passed')] },
              ],
            },
            { title: 'broken', tests: [{ projectName: 'server', results: [result('timedOut')] }, { projectName: 'wasm', results: [result('failed')] }] },
            { title: 'parked', tests: [{ projectName: 'server', results: [result('skipped')] }] },
          ],
          suites: [],
        },
      ],
    });
    const outcomes = playwrightProjectOutcomes(json);
    expect(Object.fromEntries([...outcomes].map(([name, byProject]) => [name, Object.fromEntries(byProject)]))).toEqual({
      'tests/browser/tabs.spec.ts::moves': { server: 'failed', wasm: 'passed' },
      'tests/browser/tabs.spec.ts::broken': { server: 'failed', wasm: 'failed' },
      'tests/browser/tabs.spec.ts::parked': { server: 'skipped' },
    });
  });
});

describe('a vitest file that does not load', () => {
  // Against the base's src/, a test file for a module the pull request adds cannot import it: vitest reports the file as
  // a failed suite with no per-test results. That is the same red as a .NET project that does not build.
  const report = JSON.stringify({
    testResults: [
      {
        name: `${root}/src/Iodine.Headless.Blazor/js/dom.test.ts`,
        status: 'failed',
        message: 'Failed to resolve import "./dom.js" from "src/Iodine.Headless.Blazor/js/dom.test.ts". Does the file exist?',
        assertionResults: [],
      },
      {
        name: `${root}/src/Iodine.Headless.Blazor/js/twin.test.ts`,
        status: 'passed',
        message: '',
        assertionResults: [{ ancestorTitles: [], title: 'attaches', status: 'passed' }],
      },
      {
        name: `${root}/src/Iodine.Headless.Blazor/js/decide.test.ts`,
        status: 'failed',
        message: '',
        assertionResults: [{ ancestorTitles: [], title: 'falls back', status: 'failed' }],
      },
    ],
  });

  it('is a failed file with no per-test results; a file whose tests ran and failed is not one', () => {
    expect(vitestFailedFiles(report, root)).toEqual(['src/Iodine.Headless.Blazor/js/dom.test.ts']);
  });

  it('counts every added test of such a file as red, and says why', () => {
    const added = ['src/Iodine.Headless.Blazor/js/dom.test.ts::reads the flags', 'src/Iodine.Headless.Blazor/js/dom.test.ts::outer > inner'];
    const verdict = judge(added, new Map(), { failedFiles: ['src/Iodine.Headless.Blazor/js/dom.test.ts'] });
    expect(verdict).toMatchObject({ red: added, unloadable: added, passed: [], notRun: [], ok: true });
  });

  it('still reports as not run a test whose file ran but which produced no result', () => {
    const outcomes = new Map([['src/Iodine.Headless.Blazor/js/twin.test.ts::attaches', 'passed']]);
    const added = ['src/Iodine.Headless.Blazor/js/dom.test.ts::reads the flags', 'src/Iodine.Headless.Blazor/js/twin.test.ts::filtered out'];
    const verdict = judge(added, outcomes, { failedFiles: ['src/Iodine.Headless.Blazor/js/dom.test.ts'] });
    expect(verdict.red).toEqual(['src/Iodine.Headless.Blazor/js/dom.test.ts::reads the flags']);
    expect(verdict.notRun).toEqual(['src/Iodine.Headless.Blazor/js/twin.test.ts::filtered out']);
    expect(verdict.ok).toBe(false);
  });

  it('fails when another added test of the layer passes, whatever the unloadable file says', () => {
    const outcomes = new Map([['src/Iodine.Headless.Blazor/js/twin.test.ts::attaches', 'passed']]);
    const added = ['src/Iodine.Headless.Blazor/js/dom.test.ts::reads the flags', 'src/Iodine.Headless.Blazor/js/twin.test.ts::attaches'];
    expect(judge(added, outcomes, { failedFiles: ['src/Iodine.Headless.Blazor/js/dom.test.ts'] }).ok).toBe(false);
  });

  it('is named in the summary', () => {
    const added = ['src/Iodine.Headless.Blazor/js/dom.test.ts::a', 'src/Iodine.Headless.Blazor/js/dom.test.ts::b'];
    const verdict = judge(added, new Map(), { failedFiles: ['src/Iodine.Headless.Blazor/js/dom.test.ts'] });
    const { markdown, ok } = summarize([{ layer: 'l3', added, exempt: [], verdict }]);
    expect(ok).toBe(true);
    expect(markdown).toContain('| l3 | 2 | 2 | 0 |');
    expect(markdown).toContain('red (does not load)');
    expect(markdown).toContain('`src/Iodine.Headless.Blazor/js/dom.test.ts` (2 tests)');
  });

  // Issue 178 (ADR 11 Amendments 2026-11-19, design point 3 (a), chosen by the user): PR 170's composite-list.test.ts
  // failed to load on the base only because it imported a harness the pull request added under js/test-support/, so its
  // eight titles counted as red though they passed against the base's module. The pull request's harness files go onto
  // the base beside its test files; what still fails to load then is the subject itself.
  it("runs against the base with the pull request's test files and test-support harnesses put back", () => {
    expect(headPathspecsOnBase()).toEqual([
      ':(glob)src/Iodine.Headless.Blazor/js/**/*.test.ts',
      ':(glob)src/Iodine.Headless.Blazor/js/test-support/**',
    ]);
  });
});

describe('judging a layer', () => {
  const outcomes = new Map([
    ['red one', 'failed'],
    ['green one', 'passed'],
    ['parked', 'skipped'],
  ]);

  it('fails the check when an added test passes against the base branch\'s src', () => {
    const verdict = judge(['red one', 'green one'], outcomes);
    expect(verdict.passed).toEqual(['green one']);
    expect(verdict.red).toEqual(['red one']);
    expect(verdict.ok).toBe(false);
  });

  it('passes when every added test fails', () => {
    expect(judge(['red one'], outcomes)).toMatchObject({ red: ['red one'], passed: [], ok: true });
  });

  it('does not count a skipped test either way', () => {
    expect(judge(['red one', 'parked'], outcomes)).toMatchObject({ red: ['red one'], skipped: ['parked'], ok: true });
  });

  it('fails when an added test never ran, so a wrong filter cannot pass the check', () => {
    const verdict = judge(['red one', 'missing'], outcomes);
    expect(verdict.notRun).toEqual(['missing']);
    expect(verdict.ok).toBe(false);
  });

  it('counts every added test as red when the layer does not build against the base branch', () => {
    expect(judge(['a', 'b'], new Map(), { buildFailed: true })).toMatchObject({ red: ['a', 'b'], passed: [], notRun: [], ok: true });
  });

  it('has nothing to judge when nothing was added', () => {
    expect(judge([], new Map())).toMatchObject({ red: [], passed: [], notRun: [], ok: true });
  });
});

describe('summary', () => {
  it('skips cleanly when no layer added a test', () => {
    const { markdown, ok } = summarize([
      { layer: 'l1', added: [], exempt: [] },
      { layer: 'l3', added: [], exempt: [] },
    ]);
    expect(ok).toBe(true);
    expect(markdown).toContain('No test was added');
  });

  it('lists each layer\'s added, red and passing tests and fails on a passing one', () => {
    const { markdown, ok } = summarize([
      { layer: 'l1', added: ['a', 'b'], exempt: ['lint'], verdict: { red: ['a'], passed: ['b'], skipped: [], notRun: [], ok: false } },
      { layer: 'l2', added: [], exempt: [] },
    ]);
    expect(ok).toBe(false);
    expect(markdown).toContain('| l1 | 2 | 1 | 1 |');
    expect(markdown).toContain('passes against the base branch');
    expect(markdown).toContain('`b`');
  });
});

// ADR 11 Amendments 2026-11-19 (M6 track 11, design point U3-1 (a), chosen by the user 2026-11-19): a title that ports
// coverage of behaviour already on the base carries a marker, `@coverage` in Playwright or `[Trait("Coverage", "issue-N")]`
// in C#. Such a title still runs against the base, where it must pass; it is listed apart and not judged as red.
describe('coverage titles', () => {
  const list = JSON.stringify({
    suites: [
      {
        file: 'popover.spec.ts',
        specs: [
          { title: 'ported', tags: ['@coverage'], tests: [{ projectName: 'server', results: [] }] },
          { title: 'new behaviour', tags: [], tests: [{ projectName: 'server', results: [] }] },
        ],
        suites: [{ title: 'nested', specs: [{ title: 'also ported', tags: ['slow', 'coverage'], tests: [] }] }],
      },
    ],
  });

  // Playwright's JSON listing gives a tag without its `@` (`{ tag: '@coverage' }` lists as `coverage`); both forms count.
  it('are the Playwright specs tagged @coverage, named as the listing names them', () => {
    expect(parsePlaywrightCoverage(list)).toEqual(['tests/browser/popover.spec.ts::ported', 'tests/browser/popover.spec.ts::nested > also ported']);
    expect(parsePlaywrightList(list)).toContain('tests/browser/popover.spec.ts::new behaviour');
  });

  it('pass when each passes against the base branch, the behaviour they cover being already there', () => {
    const verdict = judgeCoverage(['a', 'b'], new Map([['a', 'passed'], ['b', 'skipped']]));
    expect(verdict).toMatchObject({ passed: ['a'], skipped: ['b'], red: [], notRun: [], ok: true });
  });

  it('fail when one is red against the base, so the marker cannot hide a change the pull request makes', () => {
    const verdict = judgeCoverage(['a', 'b'], new Map([['a', 'passed'], ['b', 'failed']]));
    expect(verdict.red).toEqual(['b']);
    expect(verdict.ok).toBe(false);
  });

  // Until 2026-12-01 a coverage title of a layer that does not build against the base failed too; it is now not judged
  // (ADR 11 Amendments 2026-12-01, "coverage titles that cannot run against the base" below).
  it('fail when one never ran', () => {
    expect(judgeCoverage(['a'], new Map())).toMatchObject({ notRun: ['a'], ok: false });
  });

  it('leave an unmarked title that passes against the base failing the check', () => {
    const { ok, markdown } = summarize([
      {
        layer: 'l4',
        added: ['vacuous'],
        coverage: ['ported'],
        exempt: [],
        verdict: judge(['vacuous'], new Map([['vacuous', 'passed']])),
        coverageVerdict: judgeCoverage(['ported'], new Map([['ported', 'passed']])),
      },
    ]);
    expect(ok).toBe(false);
    expect(markdown).toContain('`vacuous`');
  });

  it('are listed in their own section with their outcome against the base', () => {
    const { ok, markdown } = summarize([
      { layer: 'l2', added: [], coverage: ['ported', 'parked'], exempt: [], coverageVerdict: judgeCoverage(['ported', 'parked'], new Map([['ported', 'passed'], ['parked', 'skipped']])) },
    ]);
    expect(ok).toBe(true);
    expect(markdown).toContain('Coverage titles');
    expect(markdown).toContain('| l2 | 2 | 1 | 0 | 1 |');
    expect(markdown).not.toContain('No test was added');
  });

  it('name a marked title that is red against the base and fail the summary', () => {
    const { ok, markdown } = summarize([
      { layer: 'l4', added: [], coverage: ['changed'], exempt: [], coverageVerdict: judgeCoverage(['changed'], new Map([['changed', 'failed']])) },
    ]);
    expect(ok).toBe(false);
    expect(markdown).toContain('drop the marker');
    expect(markdown).toContain('`changed`');
  });
});

// ADR 11 Amendments 2026-11-19 (L3): vitest's own test tags, `it(title, { tags: ['coverage'] }, ...)`, which its JSON
// reporter gives per test; the tag is defined in vitest.config.ts.
describe('L3 coverage titles', () => {
  const report = JSON.stringify({
    testResults: [
      {
        name: `${root}/src/Iodine.Headless.Blazor/js/button.test.ts`,
        status: 'passed',
        assertionResults: [
          { ancestorTitles: ['button'], title: 'ported', status: 'passed', tags: ['coverage'] },
          { ancestorTitles: ['button'], title: 'new behaviour', status: 'passed', tags: [] },
          { ancestorTitles: [], title: 'untagged, older reporter', status: 'passed' },
        ],
      },
    ],
  });

  it('are the vitest tests tagged coverage, named as the listing names them', () => {
    expect(vitestCoverage(report, root)).toEqual(['src/Iodine.Headless.Blazor/js/button.test.ts::button > ported']);
    expect(parseVitestList(report, root)).toContain('src/Iodine.Headless.Blazor/js/button.test.ts::button > new behaviour');
  });
});

// Review of PR 321 (2026-11-19): only the exact tag marks a coverage title; a near miss is an ordinary title, judged red.
describe('coverage tags that are near misses', () => {
  it('do not mark a vitest test (coverage-x, xcoverage, Coverage)', () => {
    const report = JSON.stringify({
      testResults: [
        {
          name: `${root}/src/Iodine.Headless.Blazor/js/button.test.ts`,
          status: 'passed',
          assertionResults: [
            { ancestorTitles: [], title: 'suffixed', status: 'passed', tags: ['coverage-x'] },
            { ancestorTitles: [], title: 'prefixed', status: 'passed', tags: ['xcoverage'] },
            { ancestorTitles: [], title: 'capitalised', status: 'passed', tags: ['Coverage'] },
            { ancestorTitles: [], title: 'marked', status: 'passed', tags: ['coverage'] },
          ],
        },
      ],
    });
    expect(vitestCoverage(report, root)).toEqual(['src/Iodine.Headless.Blazor/js/button.test.ts::marked']);
  });

  it('do not mark a Playwright spec (@coverage-x, coverage-x, @xcoverage)', () => {
    const list = JSON.stringify({
      suites: [
        {
          file: 'menu.spec.ts',
          specs: [
            { title: 'suffixed', tags: ['@coverage-x'], tests: [] },
            { title: 'bare suffixed', tags: ['coverage-x'], tests: [] },
            { title: 'prefixed', tags: ['@xcoverage'], tests: [] },
            { title: 'marked', tags: ['coverage'], tests: [] },
          ],
        },
      ],
    });
    expect(parsePlaywrightCoverage(list)).toEqual(['tests/browser/menu.spec.ts::marked']);
  });
});

// Audit 2026-12-01 (F7; ADR 11 Amendments 2026-12-01): an added L4 title is judged in each project it runs in, not by
// its best result across them. A title red on Server and passing on WebAssembly used to fail the check, so authors skipped
// the WebAssembly run (select-nav.spec.ts, navigation-menu.spec.ts, tooltip.spec.ts) and lost its coverage. Now each
// run is an entry of its own, `file::title [project]`: it must be red, unless the title carries `@coverage-<project>`
// (or `@coverage`), in which case that project's run is a coverage run and must pass.
describe('L4 judged per project', () => {
  const run = (projectName, status) => ({ projectName, results: [{ status }] });
  const report = (specs) => JSON.stringify({ suites: [{ file: 'select-nav.spec.ts', specs, suites: [] }] });
  const title = 'tests/browser/select-nav.spec.ts::keeps the placement';

  it('reads each title\'s result per project, from one spec per title or one per project', () => {
    const outcomes = redCheck.playwrightProjectOutcomes(
      report([
        { title: 'keeps the placement', tests: [run('server', 'failed'), run('wasm', 'passed')] },
        { title: 'split', tests: [run('server', 'timedOut')] },
        { title: 'split', tests: [run('wasm', 'skipped')] },
      ]),
    );
    expect(Object.fromEntries([...outcomes].map(([name, byProject]) => [name, Object.fromEntries(byProject)]))).toEqual({
      [title]: { server: 'failed', wasm: 'passed' },
      'tests/browser/select-nav.spec.ts::split': { server: 'failed', wasm: 'skipped' },
    });
  });

  it('reads the per-project coverage tags, with or without their @', () => {
    const list = JSON.stringify({
      suites: [
        {
          file: 'select-nav.spec.ts',
          specs: [
            { title: 'keeps the placement', tags: ['@coverage-wasm'], tests: [] },
            { title: 'both', tags: ['coverage-server', 'coverage-wasm'], tests: [] },
            { title: 'whole', tags: ['coverage'], tests: [] },
            { title: 'near miss', tags: ['@coverage-'], tests: [] },
          ],
        },
      ],
    });
    expect(Object.fromEntries([...redCheck.parsePlaywrightProjectCoverage(list)].map(([name, projects]) => [name, [...projects]]))).toEqual({
      [title]: ['wasm'],
      'tests/browser/select-nav.spec.ts::both': ['server', 'wasm'],
    });
  });

  it('passes a title red on Server and passing on WebAssembly that carries @coverage-wasm', () => {
    const results = new Map([[title, new Map([['server', 'failed'], ['wasm', 'passed']])]]);
    const split = redCheck.splitByProject({ added: [title], coverage: [], projectCoverage: new Map([[title, new Set(['wasm'])]]), results });
    expect(split.added).toEqual([`${title} [server]`]);
    expect(split.coverage).toEqual([`${title} [wasm]`]);
    expect(judge(split.added, split.outcomes)).toMatchObject({ red: [`${title} [server]`], ok: true });
    expect(judgeCoverage(split.coverage, split.outcomes)).toMatchObject({ passed: [`${title} [wasm]`], ok: true });
  });

  it('fails a title that passes on WebAssembly without the tag, and names that run', () => {
    const results = new Map([[title, new Map([['server', 'failed'], ['wasm', 'passed']])]]);
    const split = redCheck.splitByProject({ added: [title], coverage: [], projectCoverage: new Map(), results });
    const verdict = judge(split.added, split.outcomes);
    expect(verdict.passed).toEqual([`${title} [wasm]`]);
    expect(verdict.ok).toBe(false);
  });

  it('fails a @coverage-wasm title that is red on WebAssembly, so the tag cannot hide a WebAssembly change', () => {
    const results = new Map([[title, new Map([['server', 'failed'], ['wasm', 'failed']])]]);
    const split = redCheck.splitByProject({ added: [title], coverage: [], projectCoverage: new Map([[title, new Set(['wasm'])]]), results });
    expect(judgeCoverage(split.coverage, split.outcomes)).toMatchObject({ red: [`${title} [wasm]`], ok: false });
  });

  it('judges a @coverage title in every project it runs in: one red run fails it', () => {
    const results = new Map([[title, new Map([['server', 'failed'], ['wasm', 'passed']])]]);
    const split = redCheck.splitByProject({ added: [], coverage: [title], projectCoverage: new Map(), results });
    expect(split.coverage).toEqual([`${title} [server]`, `${title} [wasm]`]);
    expect(judgeCoverage(split.coverage, split.outcomes)).toMatchObject({ red: [`${title} [server]`], passed: [`${title} [wasm]`], ok: false });
  });

  it('leaves out a skipped project; a title skipped everywhere is skipped, one with no result did not run', () => {
    const results = new Map([
      [title, new Map([['server', 'failed'], ['wasm', 'skipped']])],
      ['tests/browser/select-nav.spec.ts::parked', new Map([['server', 'skipped'], ['wasm', 'skipped']])],
    ]);
    const added = [title, 'tests/browser/select-nav.spec.ts::parked', 'tests/browser/select-nav.spec.ts::filtered out'];
    const split = redCheck.splitByProject({ added, coverage: [], projectCoverage: new Map(), results });
    expect(split.added).toEqual([`${title} [server]`, 'tests/browser/select-nav.spec.ts::parked', 'tests/browser/select-nav.spec.ts::filtered out']);
    expect(judge(split.added, split.outcomes)).toMatchObject({
      red: [`${title} [server]`],
      skipped: ['tests/browser/select-nav.spec.ts::parked'],
      notRun: ['tests/browser/select-nav.spec.ts::filtered out'],
      ok: false,
    });
  });
});

// Review of the audit F7 change (2026-12-01): a project whose run of a title never started (its worker died, the run
// was interrupted) leaves the title with `results: []`. That is not a skip: the title proves nothing there, so the run
// is listed and reported as not run, and the check fails, instead of the other project's red passing alone.
describe('L4 runs that never started', () => {
  const title = 'tests/browser/select-nav.spec.ts::keeps the placement';
  const report = JSON.stringify({
    suites: [
      {
        file: 'select-nav.spec.ts',
        specs: [{ title: 'keeps the placement', tests: [{ projectName: 'server', results: [{ status: 'failed' }] }, { projectName: 'wasm', results: [] }] }],
        suites: [],
      },
    ],
  });

  it('are read as not run, apart from a skipped result', () => {
    const outcomes = redCheck.playwrightProjectOutcomes(report);
    expect(Object.fromEntries(outcomes.get(title) ?? [])).toEqual({ server: 'failed', wasm: 'notrun' });
  });

  it('keep an entry of their own, which the verdict reports as not run, so the other project\'s red does not pass alone', () => {
    const split = redCheck.splitByProject({ added: [title], coverage: [], projectCoverage: new Map(), results: redCheck.playwrightProjectOutcomes(report) });
    expect(split.added).toEqual([`${title} [server]`, `${title} [wasm]`]);
    expect(judge(split.added, split.outcomes)).toMatchObject({ red: [`${title} [server]`], notRun: [`${title} [wasm]`], ok: false });
  });

  it('fail a coverage title too', () => {
    const split = redCheck.splitByProject({ added: [], coverage: [title], projectCoverage: new Map(), results: new Map([[title, new Map([['server', 'passed'], ['wasm', 'notrun']])]]) });
    expect(judgeCoverage(split.coverage, split.outcomes)).toMatchObject({ passed: [`${title} [server]`], notRun: [`${title} [wasm]`], ok: false });
  });
});

// PR 474's run 46613703984 (2026-12-01): when a pull request's L2 project does not build against the base's src/ (its
// other added tests use new APIs), every added title of the layer counts as red, and a coverage title, which must pass
// there, failed the check although it never ran. A coverage title that cannot run against the base is not judged:
// listed apart, it neither passes nor fails the check, and it is judged whenever its project builds (ADR 11 Amendments
// 2026-12-01).
describe('coverage titles that cannot run against the base', () => {
  it('are not judged when the project does not build against the base, and do not fail the check', () => {
    const verdict = judgeCoverage(['ported', 'also ported'], new Map(), { buildFailed: true });
    expect(verdict).toMatchObject({ unjudged: ['ported', 'also ported'], passed: [], red: [], notRun: [], ok: true });
  });

  it('are not judged when their vitest file does not load against the base', () => {
    const verdict = judgeCoverage(
      ['src/Iodine.Headless.Blazor/js/dom.test.ts::ported', 'src/Iodine.Headless.Blazor/js/twin.test.ts::filtered out'],
      new Map(),
      { failedFiles: ['src/Iodine.Headless.Blazor/js/dom.test.ts'] },
    );
    expect(verdict.unjudged).toEqual(['src/Iodine.Headless.Blazor/js/dom.test.ts::ported']);
    // One that produced no result for another reason still fails.
    expect(verdict.notRun).toEqual(['src/Iodine.Headless.Blazor/js/twin.test.ts::filtered out']);
    expect(verdict.ok).toBe(false);
  });

  it('are named in the summary as not judged, beside the layer\'s red titles, and the check passes', () => {
    const { ok, markdown } = summarize([
      {
        layer: 'l2',
        added: ['new title'],
        coverage: ['ported'],
        exempt: [],
        verdict: judge(['new title'], new Map(), { buildFailed: true }),
        coverageVerdict: judgeCoverage(['ported'], new Map(), { buildFailed: true }),
      },
    ]);
    expect(ok).toBe(true);
    expect(markdown).toContain('not judged (the project does not build against the base)');
    expect(markdown).toContain('`ported`');
    expect(markdown).not.toContain('drop the marker');
  });
});

// ADR 11 Amendments 2026-12-05 (DP 1 (D) and E of 2026-12-01, chosen by the user): the summary names each L4 title whose
// render modes disagree against the base, with the mode where it fails and the one where it passes. PR 444's Server-only
// title failed the check through its WebAssembly run and took two more pushes to settle. An added title's run that passes
// unmarked fails the check (Amendments 2026-12-01, audit F7): the title skips that mode or tags it `@coverage-<project>`.
// A coverage title must pass on every mode that runs it, so one red on one mode fails, named with both modes.
describe('render modes that disagree', () => {
  const run = (projectName, status) => ({ projectName, results: status === undefined ? [] : [{ status }] });
  const json = JSON.stringify({
    suites: [
      {
        file: 'dialog.spec.ts',
        specs: [
          { title: 'server only', tests: [run('server', 'failed'), run('wasm', 'passed')] },
          { title: 'wasm only', tests: [run('server', 'passed'), run('wasm', 'timedOut')] },
          { title: 'both red', tests: [run('server', 'failed'), run('wasm', 'failed')] },
          { title: 'both green', tests: [run('server', 'passed'), run('wasm', 'passed')] },
          { title: 'one mode', tests: [run('server', 'failed'), run('wasm', 'skipped')] },
          { title: 'never started', tests: [run('server', 'passed'), run('wasm', undefined)] },
        ],
        suites: [],
      },
    ],
  });
  const key = (title) => `tests/browser/dialog.spec.ts::${title}`;
  const results = redCheck.playwrightProjectOutcomes(json);
  const serverOnly = { name: key('server only'), failing: ['server'], passing: ['wasm'] };

  // The layer as the driver builds it: one entry per run (splitByProject), judged, and the titles whose modes disagree.
  const layer = ({ added = [], coverage = [], projectCoverage = new Map() }) => {
    const input = { added, coverage, projectCoverage, results };
    const split = redCheck.splitByProject(input);
    return {
      layer: 'l4',
      added: split.added,
      coverage: split.coverage,
      exempt: [],
      verdict: split.added.length > 0 ? judge(split.added, split.outcomes) : undefined,
      coverageVerdict: split.coverage.length > 0 ? judgeCoverage(split.coverage, split.outcomes) : undefined,
      disagreeing: redCheck.disagreeingModes(input),
    };
  };

  it('are the titles that fail in one project and pass in another; a skipped project, or one whose run never started, disagrees with nothing', () => {
    const added = ['server only', 'wasm only', 'both red', 'both green', 'one mode', 'never started'].map(key);
    expect(redCheck.disagreeingModes({ added, coverage: [], projectCoverage: new Map(), results })).toEqual([
      { ...serverOnly, unmarked: ['wasm'], redCoverage: [] },
      { name: key('wasm only'), failing: ['wasm'], passing: ['server'], unmarked: ['server'], redCoverage: [] },
    ]);
  });

  it('say which runs fail the check: one that passes unmarked, and a coverage run that is red; a tag on the mode where the title passes settles it', () => {
    const added = [key('server only')];
    const tagged = (project) => new Map([[key('server only'), new Set([project])]]);
    expect(redCheck.disagreeingModes({ added, coverage: [], projectCoverage: tagged('wasm'), results })).toEqual([{ ...serverOnly, unmarked: [], redCoverage: [] }]);
    expect(redCheck.disagreeingModes({ added, coverage: [], projectCoverage: tagged('server'), results })).toEqual([{ ...serverOnly, unmarked: ['wasm'], redCoverage: ['server'] }]);
    expect(redCheck.disagreeingModes({ added: [], coverage: added, projectCoverage: new Map(), results })).toEqual([{ ...serverOnly, unmarked: [], redCoverage: ['server'] }]);
  });

  it('name an added title red on one mode in the summary, with both modes, the skip and the tag that settle it, and fail', () => {
    const { ok, markdown } = summarize([layer({ added: [key('server only')] })]);
    expect(ok).toBe(false);
    expect(markdown).toContain(`- \`${key('server only')}\`: fails on server, passes on wasm (skip wasm, or tag \`@coverage-wasm\`)`);
    expect(markdown).toContain('`test.skip`');
  });

  it('name a coverage title red on one mode in the summary, with both modes, and fail: it must pass on every render mode that runs it', () => {
    const { ok, markdown } = summarize([layer({ coverage: [key('server only')] })]);
    expect(ok).toBe(false);
    expect(markdown).toContain(`- \`${key('server only')}\`: fails on server, passes on wasm (tag \`@coverage-wasm\` only)`);
    expect(markdown).toContain('every render mode that runs it');
  });

  it('name a title settled by its tag in the summary, with both modes, and pass', () => {
    const { ok, markdown } = summarize([layer({ added: [key('server only')], projectCoverage: new Map([[key('server only'), new Set(['wasm'])]]) })]);
    expect(ok).toBe(true);
    expect(markdown).toContain(`- \`${key('server only')}\`: fails on server, passes on wasm, tagged \`@coverage-wasm\``);
  });

  it('name no title when the modes agree', () => {
    const { markdown } = summarize([layer({ added: [key('both red'), key('one mode')] })]);
    expect(markdown).not.toContain('fails on');
  });
});

// ADR 11 Amendments 2026-12-26 (chosen by the user): against the base an L4 title that types faster than a slow circuit
// answers can come out either way by a few milliseconds. A run with the wrong result is repeated ten times on the base's
// src/, and fails the check only when no repeat comes out as its mark says.
describe('a browser run with the wrong result, repeated against the base', () => {
  const key = (title) => `tests/browser/form.spec.ts::${title}`;
  const [steady, other, ported] = ['steady', 'other', 'ported'].map(key);
  const input = (results) => ({ added: [steady, other], coverage: [ported], projectCoverage: new Map([[other, new Set(['wasm'])]]), results: new Map(results) });
  const wrong = input([
    [steady, new Map([['server', 'passed'], ['wasm', 'failed']])],
    [other, new Map([['server', 'failed'], ['wasm', 'failed']])],
    [ported, new Map([['server', 'failed'], ['wasm', 'passed']])],
  ]);
  const layerOf = (judged, repeated) => {
    const split = redCheck.splitByProject(judged);
    return {
      layer: 'l4',
      ...split,
      exempt: [],
      repeated,
      verdict: judge(split.added, split.outcomes),
      coverageVerdict: judgeCoverage(split.coverage, split.outcomes),
      disagreeing: redCheck.disagreeingModes(judged),
    };
  };
  const repeats = (entries) => new Map(entries.map(([name, project, statuses]) => [`${name} [${project}]`, statuses]));

  it('is an added run that passes, or a coverage run that fails; one that was skipped or never started is not repeated', () => {
    expect(redCheck.wrongRuns(wrong)).toEqual([
      { name: steady, project: 'server', expected: 'failed' },
      { name: other, project: 'wasm', expected: 'passed' },
      { name: ported, project: 'server', expected: 'passed' },
    ]);
    expect(redCheck.wrongRuns(input([[steady, new Map([['server', 'skipped'], ['wasm', 'notrun']])], [ported, new Map([['server', 'notrun']])]]))).toEqual([]);
  });

  it('is listed for Playwright with its render mode, so the other mode is not repeated', () => {
    const list = JSON.stringify({
      suites: [{ file: 'form.spec.ts', specs: [{ title: 'steady', tests: [] }, { title: 'other', tests: [] }], suites: [{ title: 'group', specs: [{ title: 'ported', tests: [] }] }] }],
    });
    expect(
      redCheck.playwrightRepeatList(list, [
        { name: steady, project: 'server' },
        { name: steady, project: 'wasm' },
        { name: key('group > ported'), project: 'server' },
      ]),
    ).toEqual(['[server] › form.spec.ts › steady', '[server] › form.spec.ts › group › ported', '[wasm] › form.spec.ts › steady']);
  });

  it('has every result of its repeats read, whether the report puts them in one spec or in one each', () => {
    const run = (projectName, status) => ({ projectName, results: status === undefined ? [] : [{ status }] });
    const report = JSON.stringify({
      suites: [
        {
          file: 'form.spec.ts',
          specs: [
            { title: 'steady', tests: [run('server', 'passed'), run('server', 'timedOut')] },
            { title: 'steady', tests: [run('server', 'passed')] },
            { title: 'steady', tests: [run('wasm', 'failed'), run('server', undefined)] },
          ],
        },
      ],
    });
    expect(Object.fromEntries(redCheck.playwrightRepeatOutcomes(report))).toEqual({
      [`${steady} [server]`]: ['passed', 'failed', 'passed', 'notrun'],
      [`${steady} [wasm]`]: ['failed'],
    });
  });

  it('varies when one repeat comes out as its mark says: it proves nothing either way, and does not fail the check', () => {
    const { results, repeated } = redCheck.settleRepeats(
      wrong.results,
      redCheck.wrongRuns(wrong),
      repeats([
        [steady, 'server', ['passed', 'passed', 'failed']],
        [other, 'wasm', ['passed', 'passed', 'passed']],
        [ported, 'server', ['failed', 'passed', 'failed']],
      ]),
    );
    const layer = layerOf({ ...wrong, results }, repeated);
    expect(layer.verdict).toMatchObject({ red: [`${steady} [wasm]`, `${other} [server]`], varies: [`${steady} [server]`], passed: [], ok: true });
    expect(layer.coverageVerdict).toMatchObject({ passed: [`${ported} [wasm]`], varies: [`${other} [wasm]`, `${ported} [server]`], red: [], ok: true });

    const { ok, markdown } = summarize([layer]);
    expect(ok).toBe(true);
    expect(markdown).toContain('| layer | added | red | passes | varies |');
    expect(markdown).toContain('| l4 | 3 | 2 | 0 | 1 |');
    expect(markdown).toContain(`- \`${steady} [server]\`: passed at first, then failed in 1 of 3 repeats`);
    expect(markdown).toContain(`- \`${other} [wasm]\`: failed at first, then passed in 3 of 3 repeats`);
    expect(markdown).toContain(`- \`${ported} [server]\`: failed at first, then passed in 1 of 3 repeats`);
    // Neither mode of a run that varies is a mode that disagrees: there is nothing to tag.
    expect(markdown).not.toContain('or tag');
    expect(markdown).not.toContain('Every added test fails');
  });

  it('fails the check when every repeat comes out wrong again, and when no repeat ran', () => {
    const { results, repeated } = redCheck.settleRepeats(
      wrong.results,
      redCheck.wrongRuns(wrong),
      repeats([
        [steady, 'server', ['passed', 'passed', 'skipped']],
        [ported, 'server', ['failed', 'failed', 'notrun']],
      ]),
    );
    expect(results).toEqual(wrong.results);
    const layer = layerOf({ ...wrong, results }, repeated);
    expect(layer.verdict).toMatchObject({ passed: [`${steady} [server]`], varies: [], ok: false });
    expect(layer.coverageVerdict).toMatchObject({ red: [`${other} [wasm]`, `${ported} [server]`], varies: [], ok: false });

    const { ok, markdown } = summarize([layer]);
    expect(ok).toBe(false);
    expect(markdown).toContain(`- \`${steady} [server]\`: passed at first, then failed in 0 of 2 repeats`);
    expect(markdown).toContain(`- \`${other} [wasm]\`: failed at first, then passed in 0 of 0 repeats`);
    expect(markdown).toContain(`- \`${ported} [server]\`: failed at first, then passed in 0 of 2 repeats`);
  });

  it('is not repeated when there are more than chance explains, and the summary says so', () => {
    const { ok, markdown } = summarize([{ ...layerOf(wrong, []), unrepeated: 21 }]);
    expect(ok).toBe(false);
    expect(markdown).toContain(`21 browser runs gave the wrong result, more than the ${redCheck.MAX_REPEATED_RUNS} the check repeats, so none was repeated`);
  });
});

// ADR 11 Amendments 2026-12-08: a pull request that renames paths. The check listed the base at the head's paths, so
// PR 335 (Blazix.Primitives to Iodine.Headless) and PR 511 (Iodine.Headless to Iodine.Headless.Blazor) failed before
// judging anything ("tests/Iodine.Headless.Blazor.Tests does not build at ../base", run 48013729430). The base's titles
// are now listed where the base has them and named as the head names them. The names below are neutral, so a rename
// of this repository leaves the examples alone.
describe('a pull request that renames paths', () => {
  const renames = [
    { from: 'src/Acme.Widgets/Acme.Widgets.csproj', to: 'src/Acme.Widgets.Blazor/Acme.Widgets.Blazor.csproj' },
    { from: 'src/Acme.Widgets/Tabs/TabsRoot.cs', to: 'src/Acme.Widgets.Blazor/Tabs/TabsRoot.cs' },
    { from: 'src/Acme.Widgets/js/tabs.test.ts', to: 'src/Acme.Widgets.Blazor/js/tabs.test.ts' },
    { from: 'src/Acme.Widgets/js/tabs.ts', to: 'src/Acme.Widgets.Blazor/js/tabs.ts' },
    { from: 'tests/Acme.Widgets.Tests/Acme.Widgets.Tests.csproj', to: 'tests/Acme.Widgets.Blazor.Tests/Acme.Widgets.Blazor.Tests.csproj' },
    { from: 'tests/Acme.Widgets.Tests/Tabs/TabsRootTests.cs', to: 'tests/Acme.Widgets.Blazor.Tests/Tabs/TabsRootTests.cs' },
    { from: 'tests/Acme.Widgets.Tests/Lints/OwnershipLintTests.cs', to: 'tests/Acme.Widgets.Blazor.Tests/Lints/OwnershipLintTests.cs' },
    { from: 'tests/browser/old-tabs.spec.ts', to: 'tests/browser/tabs-keyboard.spec.ts' },
  ];
  const onBase = new Set(['src', 'tests', 'tests/browser', 'src/Acme.Widgets', 'src/Acme.Widgets/js', 'tests/Acme.Widgets.Tests']);
  const existsAtBase = (path) => onBase.has(path);
  const names = new Map([
    ['Acme.Widgets', 'Acme.Widgets.Blazor'],
    ['Acme.Widgets.Tabs', 'Acme.Widgets.Blazor.Tabs'],
    ['Acme.Widgets.Tests.Tabs', 'Acme.Widgets.Blazor.Tests.Tabs'],
    ['Acme.Widgets.Tests.Lints', 'Acme.Widgets.Blazor.Tests.Lints'],
    ['AddAcmeWidgets', 'AddAcmeWidgetsBlazor'],
    ['AddAcmeWidgets_registers_one_manager', 'AddAcmeWidgetsBlazor_registers_one_manager'],
  ]);

  it('reads the renames git reports between the base and the head, NUL-separated', () => {
    const text = 'R100\0tests/browser/old-tabs.spec.ts\0tests/browser/tabs-keyboard.spec.ts\0R087\0src/Acme.Widgets/Tabs/TabsRoot.cs\0src/Acme.Widgets.Blazor/Tabs/TabsRoot.cs\0';
    expect(redCheck.parseRenames(text)).toEqual([
      { from: 'tests/browser/old-tabs.spec.ts', to: 'tests/browser/tabs-keyboard.spec.ts' },
      { from: 'src/Acme.Widgets/Tabs/TabsRoot.cs', to: 'src/Acme.Widgets.Blazor/Tabs/TabsRoot.cs' },
    ]);
    expect(redCheck.parseRenames('')).toEqual([]);
  });

  it("finds where a head directory was on the base: the directory its renamed files came from, or itself when the base has it", () => {
    expect(redCheck.basePathOf('tests/Acme.Widgets.Blazor.Tests', renames, existsAtBase)).toBe('tests/Acme.Widgets.Tests');
    expect(redCheck.basePathOf('src/Acme.Widgets.Blazor/js', renames, existsAtBase)).toBe('src/Acme.Widgets/js');
    expect(redCheck.basePathOf('tests/Acme.Widgets.Tests', renames, existsAtBase)).toBe('tests/Acme.Widgets.Tests');
    // A directory the base lacks and no file was renamed into is new: it stays itself.
    expect(redCheck.basePathOf('tests/Acme.Widgets.Tests.New', renames, existsAtBase)).toBe('tests/Acme.Widgets.Tests.New');
  });

  it("reads the names a file declares, in order: C#'s namespaces, types and members, Razor's @namespace, a project's RootNamespace or else its file name", () => {
    expect(redCheck.declaredNames('a/TabsRoot.cs', 'using System;\nnamespace Acme.Widgets.Tabs;\n\n// namespace Not.This\npublic class TabsRoot {}\n')).toEqual(['Acme.Widgets.Tabs', 'TabsRoot']);
    expect(redCheck.declaredNames('a/Polyfill.cs', 'namespace Acme.Widgets\n{\n    namespace Inner\n    {\n    }\n}\n')).toEqual(['Acme.Widgets', 'Inner']);
    const extensions = [
      'namespace Acme.Widgets;',
      '',
      'public static class AcmeWidgetsServiceCollectionExtensions',
      '{',
      '    public const string Name = "x";',
      '    public static IServiceCollection AddAcmeWidgets(this IServiceCollection services) => services;',
      '    internal static Task<IReadOnlyList<string>> ReadAsync<T>(T value) { return null; }',
      '    public int Count => 0;',
      '    public string Label { get; init; }',
      '    private record struct Entry(int Id);',
      '}',
    ].join('\n');
    expect(redCheck.declaredNames('a/Extensions.cs', extensions)).toEqual(['Acme.Widgets', 'AcmeWidgetsServiceCollectionExtensions', 'AddAcmeWidgets', 'ReadAsync', 'Count', 'Label', 'Entry']);
    expect(redCheck.declaredNames('a/Host.razor', '@namespace Acme.Widgets.Tests.Tabs\n<div />\n')).toEqual(['Acme.Widgets.Tests.Tabs']);
    expect(redCheck.declaredNames('src/Acme.Widgets/Acme.Widgets.csproj', '<Project><PropertyGroup><RootNamespace>Acme.Widgets</RootNamespace></PropertyGroup></Project>')).toEqual(['Acme.Widgets']);
    expect(redCheck.declaredNames('tests/Acme.Widgets.Tests/Acme.Widgets.Tests.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>')).toEqual(['Acme.Widgets.Tests']);
  });

  it('pairs the names each renamed file declares in order and keeps the ones that changed; one renamed two ways, or a file whose count changed, pairs none', () => {
    const file = (from, to, before, after) => ({ from, to, before, after });
    const found = redCheck.declaredRenames([
      file('a/A.cs', 'b/A.cs', 'namespace Acme.Widgets.Tabs;', 'namespace Acme.Widgets.Blazor.Tabs;'),
      file('a/B.cs', 'b/B.cs', 'namespace Acme.Widgets.Tabs;', 'namespace Acme.Widgets.Blazor.Tabs;'),
      file('a/Same.cs', 'b/Same.cs', 'namespace Acme.Widgets.Same;', 'namespace Acme.Widgets.Same;'),
      file('a/C.cs', 'b/C.cs', 'namespace Acme.Split;', 'namespace Acme.Left;'),
      file('a/D.cs', 'b/D.cs', 'namespace Acme.Split;', 'namespace Acme.Right;'),
      file('a/E.cs', 'b/E.cs', 'namespace Acme.Merged;', 'namespace Acme.One;\nnamespace Acme.Two;'),
      file('a/F.cs', 'b/F.cs', 'public static class X\n{\n    public static void AddAcmeWidgets() { }\n}', 'public static class X\n{\n    public static void AddAcmeWidgetsBlazor() { }\n}'),
    ]);
    expect([...found]).toEqual([
      ['Acme.Widgets.Tabs', 'Acme.Widgets.Blazor.Tabs'],
      ['AddAcmeWidgets', 'AddAcmeWidgetsBlazor'],
    ]);
  });

  it('reads the blobs `git cat-file --batch` prints, in order, a missing one as empty', () => {
    const blob = (text) => `${'a'.repeat(40)} blob ${Buffer.byteLength(text)}\n${text}\n`;
    const output = Buffer.from(blob('namespace Acme.Widgets;\n') + 'HEAD:gone.cs missing\n' + blob('é\n'));
    expect(redCheck.parseBlobBatch(output)).toEqual(['namespace Acme.Widgets;\n', '', 'é\n']);
  });

  it("names the base's titles as the head names them: a file::title by its file's head path, and every title by the head's declared names, the longest first", () => {
    const map = { renames, names };
    expect(redCheck.toHeadNames('vitest', ['src/Acme.Widgets/js/tabs.test.ts::moves > on arrow', 'src/Acme.Widgets/js/kept.test.ts::stays'], map)).toEqual([
      'src/Acme.Widgets.Blazor/js/tabs.test.ts::moves > on arrow',
      'src/Acme.Widgets/js/kept.test.ts::stays',
    ]);
    expect(redCheck.toHeadNames('playwright', ['tests/browser/old-tabs.spec.ts::Tabs > moves :: twice', 'tests/browser/setup.spec.ts::AddAcmeWidgets serves the page'], map)).toEqual([
      'tests/browser/tabs-keyboard.spec.ts::Tabs > moves :: twice',
      'tests/browser/setup.spec.ts::AddAcmeWidgetsBlazor serves the page',
    ]);
    expect(
      redCheck.toHeadNames(
        'dotnet',
        [
          'Acme.Widgets.Tests.Tabs.TabsRootTests.Activates(orientation: Acme.Widgets.Tabs.Orientation.Vertical)',
          'Acme.Widgets.Tests.Lints.OwnershipLintTests.Flags_a_row',
          'Acme.Widgets.TestsExtra.Other.Kept',
          'Acme.WidgetsX.Kept',
          'AddAcmeWidgets registers the generator per scope',
          'Acme.Widgets.Tests.Setup.SetupTests.AddAcmeWidgets_registers_one_manager',
          'AddAcmeWidgetsExtra and Acme.Widgets2 are other names',
        ],
        map,
      ),
    ).toEqual([
      'Acme.Widgets.Blazor.Tests.Tabs.TabsRootTests.Activates(orientation: Acme.Widgets.Blazor.Tabs.Orientation.Vertical)',
      'Acme.Widgets.Blazor.Tests.Lints.OwnershipLintTests.Flags_a_row',
      'Acme.Widgets.Blazor.TestsExtra.Other.Kept',
      'Acme.WidgetsX.Kept',
      'AddAcmeWidgetsBlazor registers the generator per scope',
      'Acme.Widgets.Blazor.Tests.Setup.SetupTests.AddAcmeWidgetsBlazor_registers_one_manager',
      'AddAcmeWidgetsExtra and Acme.Widgets2 are other names',
    ]);
    expect(redCheck.toHeadNames('dotnet', ['Acme.Widgets.Tests.Tabs.T.M'], { renames, names: new Map() })).toEqual(['Acme.Widgets.Tests.Tabs.T.M']);
  });

  it('adds no title for a rename alone, and still finds a title the renaming pull request adds', () => {
    const map = { renames, names };
    // PR 511's three AddIodineHeadless titles changed with the method they name, and are the same tests.
    const base = ['Acme.Widgets.Tests.Tabs.TabsRootTests.Activates', 'Acme.Widgets.Tests.Tabs.TabsRootTests.Moves', 'AddAcmeWidgets registers one manager per scope'];
    const head = ['Acme.Widgets.Blazor.Tests.Tabs.TabsRootTests.Activates', 'Acme.Widgets.Blazor.Tests.Tabs.TabsRootTests.Moves', 'AddAcmeWidgetsBlazor registers one manager per scope'];
    expect(addedNames(redCheck.toHeadNames('dotnet', base, map), head)).toEqual([]);
    expect(addedNames(redCheck.toHeadNames('dotnet', base, map), [...head, 'Acme.Widgets.Blazor.Tests.Tabs.TabsRootTests.Wraps'])).toEqual([
      'Acme.Widgets.Blazor.Tests.Tabs.TabsRootTests.Wraps',
    ]);
    // Before the change the base's names were compared as they were: every renamed title counted as added.
    expect(addedNames(base, head)).toHaveLength(3);
    // A title that changes otherwise is added, however close.
    expect(addedNames(redCheck.toHeadNames('dotnet', base, map), [...head.slice(0, 2), 'AddAcmeWidgetsBlazor registers two managers per scope'])).toEqual([
      'AddAcmeWidgetsBlazor registers two managers per scope',
    ]);
  });

  it('finds the source projects the head moved to a directory the base does not have', () => {
    expect(redCheck.movedSourceProjects(renames, existsAtBase)).toEqual([{ from: 'src/Acme.Widgets', to: 'src/Acme.Widgets.Blazor' }]);
    // A file moved between projects the base has moves no project.
    expect(redCheck.movedSourceProjects([{ from: 'src/Acme.Widgets/X.cs', to: 'src/Acme.Widgets.Generators/X.cs' }], (path) => path.startsWith('src/Acme.Widgets'))).toEqual([]);
    expect(redCheck.movedSourceProjects([{ from: 'src/Old.props', to: 'src/New.props' }], () => false)).toEqual([]);
  });

  it('fails, naming the moved projects and the added titles per layer, when the pull request that moves them also adds tests', () => {
    const { ok, markdown } = redCheck.summarizeMovedSource(
      [{ from: 'src/Acme.Widgets', to: 'src/Acme.Widgets.Blazor' }],
      [
        { layer: 'l1', added: ['A.T.M'], coverage: [], exempt: [] },
        { layer: 'l2', added: [], coverage: [], exempt: [] },
        { layer: 'l4', added: ['f::t'], coverage: ['f::c'], exempt: [] },
      ],
    );
    expect(ok).toBe(false);
    expect(markdown).toContain('`src/Acme.Widgets` to `src/Acme.Widgets.Blazor`');
    expect(markdown).toContain('| l1 | 1 | 0 |');
    expect(markdown).toContain('| l4 | 1 | 1 |');
    expect(markdown).not.toContain('| l2 |');
    expect(markdown).toContain('ADR 11 Amendments 2026-12-08');
  });

  it("says in the summary which layers' base titles were renamed to match, from where, and the outermost renames of the declared names", () => {
    expect([...redCheck.outermostRenames(names)]).toEqual([
      ['Acme.Widgets', 'Acme.Widgets.Blazor'],
      ['AddAcmeWidgets', 'AddAcmeWidgetsBlazor'],
      ['AddAcmeWidgets_registers_one_manager', 'AddAcmeWidgetsBlazor_registers_one_manager'],
    ]);
    const { ok, markdown } = summarize(
      [
        { layer: 'l1', added: [], coverage: [], exempt: [], renamed: 1204, basePath: 'tests/Acme.Widgets.Tests' },
        { layer: 'l4', added: [], coverage: [], exempt: [], renamed: 0 },
      ],
      { names },
    );
    expect(ok).toBe(true);
    expect(markdown).toContain('l1: 1204 (listed on the base at `tests/Acme.Widgets.Tests`)');
    expect(markdown).not.toContain('l4: 0');
    expect(markdown).toContain('`Acme.Widgets` → `Acme.Widgets.Blazor`, `AddAcmeWidgets` → `AddAcmeWidgetsBlazor`');
    expect(markdown).toContain('No test was added');
    // Nothing renamed, nothing said.
    expect(summarize([{ layer: 'l1', added: [], coverage: [], exempt: [] }]).markdown).not.toContain('renamed');
  });
});
