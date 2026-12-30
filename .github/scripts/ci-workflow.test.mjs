// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ADR 11 Amendments 2026-12-05 (DP 2 (A) and DP 3 (C) of 2026-12-01, chosen by the user): the docs-lint job checks every
// Source citation at the Base UI pin and runs every test of the documentation tools, each step after a failure of the
// step before, so one run reports every finding. A change confined to docs/ runs docs-lint alone, so before this the
// tools' vitest files ran only in build-and-test, which skips such a change: PR 421 changed migrate-citations.mjs and its
// test, and neither ran on the pull request. There is no script here: the test reads workflows/ci.yml.

/**
 * The steps of one job of a workflow, as text, each from its `- ` line to the next.
 * @param {string} workflow @param {string} job
 */
function jobSteps(workflow, job) {
  const lines = workflow.split('\n');
  const start = lines.indexOf(`  ${job}:`);
  if (start < 0) return [];
  // The job ends at the next line indented as a job key or a comment between jobs.
  const end = lines.findIndex((line, index) => index > start && /^ {2}\S/.test(line));
  const steps = [];
  for (const line of lines.slice(start + 1, end < 0 ? undefined : end)) {
    if (/^ {6}- /.test(line)) steps.push(line);
    else if (steps.length > 0) steps[steps.length - 1] += `\n${line}`;
  }
  return steps;
}

describe('the docs-lint job', () => {
  const steps = jobSteps(readFileSync('.github/workflows/ci.yml', 'utf8'), 'docs-lint');
  const tools = readdirSync('docs/_tools');
  const index = (pattern) => steps.findIndex((step) => pattern.test(step));

  it('checks every Source citation at the Base UI pin, with Node set up first', () => {
    const check = index(/node docs\/_tools\/base-ui-pin\.mjs --check-citations "\$RUNNER_TEMP\/base-ui"/);
    expect(check).toBeGreaterThan(0);
    expect(index(/uses: actions\/setup-node@/)).toBeGreaterThan(0);
    expect(index(/uses: actions\/setup-node@/)).toBeLessThan(check);
  });

  it('runs every test of the documentation tools: each Python test file by name, then the vitest files after npm ci', () => {
    const python = tools.filter((name) => name.endsWith('_tests.py'));
    expect(python.length).toBeGreaterThan(0);
    for (const file of python) expect(index(new RegExp(`python3 docs/_tools/${file.replace('.', '\\.')}`))).toBeGreaterThan(0);
    expect(tools.some((name) => name.endsWith('.test.mjs'))).toBe(true);
    const vitest = index(/run: npx vitest run docs\/_tools$/m);
    expect(vitest).toBeGreaterThan(0);
    expect(index(/run: npm ci$/m)).toBeGreaterThan(0);
    expect(index(/run: npm ci$/m)).toBeLessThan(vitest);
  });

  it('runs each step after the document lint even when the step before failed, so one run reports every finding', () => {
    const lint = index(/check_docs\.py/);
    expect(lint).toBeGreaterThan(0);
    const after = steps.slice(lint + 1);
    for (const step of after) expect(step).toMatch(/^ {8}if: success\(\) \|\| failure\(\)$/m);
    expect(after.length).toBeGreaterThan(1);
  });
});

// The source-compatibility tests were written before any job ran them: nothing noticed, because a test project the
// workflow does not name is simply not run.
describe('the build-and-test job', () => {
  it('runs every .NET test project of tests/', () => {
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
    const listed = /TEST_PROJECTS: >-\n((?: {8}\S+\n)+)/.exec(workflow)?.[1].trim().split(/\s+/);
    const projects = readdirSync('tests').filter((name) => /\.Tests(\.|$)/.test(name)).map((name) => `tests/${name}`);
    expect(projects.length).toBeGreaterThan(3);
    expect(listed?.toSorted()).toEqual(projects.toSorted());
  });
});

// ADR 11 Amendments 2026-12-16 (the release-engineering review, which planted 35 violations in the workflows and found 22
// that no test noticed): what each job must still do, so that a job cannot go green by doing less.
describe('the jobs of ci.yml', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n')).match(/^ {2}[a-z0-9-]+(?=:$)/gm)?.map((name) => name.trim()) ?? [];
  const text = (job) => jobSteps(workflow, job).join('\n');

  it('all report to the gate, which always runs and reads every result', () => {
    const gate = workflow.slice(workflow.indexOf('\n  gate:\n'));
    const needs = /^ {4}needs: \[([^\]]+)\]$/m.exec(gate)?.[1].split(', ') ?? [];
    expect(jobs.length).toBeGreaterThan(10);
    expect(needs.toSorted()).toEqual(jobs.filter((job) => job !== 'gate').toSorted());
    expect(gate).toMatch(/^ {4}if: always\(\)$/m);
    expect(gate).toMatch(/NEEDS: \$\{\{ toJSON\(needs\) \}\}/);
    expect(gate).toMatch(/^ {8}run: node \.github\/scripts\/gate\.mjs$/m);
  });

  it('read only outputs that `changes` declares, each from the classifier output of the same name', () => {
    const declared = [...workflow.matchAll(/^ {6}([a-z0-9-]+): \$\{\{ steps\.classify\.outputs\.([a-z0-9-]+) \}\}$/gm)];
    for (const [, name, source] of declared) expect(source).toBe(name);
    const read = new Set([...workflow.matchAll(/needs\.changes\.outputs\.([a-z0-9-]+)/g)].map((match) => match[1]));
    expect(read.size).toBeGreaterThan(4);
    for (const name of read) expect(declared.map((match) => match[1])).toContain(name);
  });

  it.each([
    ['build-and-test', ['dotnet test --project "$project" -c Release --no-build', 'allocation-budgets.mjs --configuration Release', 'Under_invariant_globalization', 'npm run typecheck', 'npm run test:js', 'src-lint.mjs']],
    ['site', ['site/snippets/check.mjs Release', '--export', 'npm run test:site']],
    ['red-check', ['red-check.mjs --base-sha']],
    ['pack', ['dotnet pack', 'assert-package.mjs artifacts/packages/*.nupkg --inputs']],
    ['consumers', ['tests/consumers/run.mjs --package artifacts/packages', 'assert-package.mjs artifacts/packages/*.nupkg --inputs', 'tests/consumers/run.mjs --quick --package artifacts/packages']],
  ])('%s still runs its checks', (job, commands) => {
    for (const command of commands) expect(text(job)).toContain(command);
  });

  it('let no check fail without failing the job', () => {
    expect(workflow).not.toContain('continue-on-error');
    // The one tolerated exit code: check_docs.py's, whose output the next line compares.
    const tolerated = workflow.split('\n').filter((line) => !/^\s*#/.test(line) && /\|\| *(true|:)/.test(line));
    expect(tolerated).toEqual([expect.stringContaining('check_docs.py > docs-lint.actual.txt || true')]);
  });
});

// ADR 11 Amendments 2026-12-16: a matrix with fewer shards than its jobs divide the suite by leaves titles unrun, in silence.
describe('the sharded browser jobs', () => {
  it.each([
    ['ci.yml', 'browser-server', 16],
    ['ci.yml', 'browser-wasm', 16],
    ['nightly.yml', 'browser-server', 32],
    ['nightly.yml', 'browser-wasm', 32],
    ['nightly.yml', 'browser-release', 12],
  ])('%s %s runs every shard it divides the suite into', (file, job, count) => {
    const workflow = readFileSync(`.github/workflows/${file}`, 'utf8');
    const start = workflow.indexOf(`\n  ${job}:\n`);
    const body = workflow.slice(start + 1, start + 1 + workflow.slice(start + 1).search(/\n {2}(?:# .*\n {2})*[a-z-]+:\n(?<!^)/));
    const matrix = /^ {8}shard: (\[[\d, ]+\])$/m.exec(body);
    expect(JSON.parse(matrix?.[1] ?? '[]')).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    expect([...jobSteps(workflow, job).join('\n').matchAll(/^ {10}shards: (.+)$/gm)].map((match) => match[1])).toEqual([String(count)]);
  });
});

// ADR 11 Amendments 2026-12-25: a share or a layer no job runs is a title nobody checked against the base.
it('the red-check jobs cover every layer, and every share of the browser titles', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const body = workflow.slice(workflow.indexOf('\n  red-check:\n'), workflow.indexOf('\n  pack:\n'));
  const parts = [...body.matchAll(/^ {10}- "(--layers [^"]+)"$/gm)].map((match) => match[1]);
  const shares = parts.flatMap((part) => /^--layers l4 --share (\S+)$/.exec(part)?.[1] ?? []);
  expect(parts.length).toBe(shares.length + 1);
  expect(parts).toContain('--layers l1,l2,generators,l3');
  expect(shares.length).toBeGreaterThan(1);
  expect(shares).toEqual(shares.map((_, index) => `${index + 1}/${shares.length}`));
  expect(jobSteps(workflow, 'red-check').join('\n')).toMatch(/red-check\.mjs --base-sha "\$BASE_SHA" --base-dir \.\.\/base \$\{\{ matrix\.part \}\}$/m);
});

// The analyzer is referenced only when its baseline exists, because the red check builds older sources that have none.
it('records the public API, so a change of it fails the build', () => {
  expect(readFileSync('src/Iodine.Headless.Blazor/PublicAPI.Shipped.txt', 'utf8').split('\n').length).toBeGreaterThan(1000);
});

describe('the other workflows', () => {
  it('run every browser test three times a night and summarize the run', () => {
    const nightly = readFileSync('.github/workflows/nightly.yml', 'utf8');
    for (const job of ['browser-server', 'browser-wasm']) expect(jobSteps(nightly, job).join('\n')).toMatch(/^ {10}repeat-each: 3$/m);
    expect(jobSteps(nightly, 'report').join('\n')).toMatch(/nightly-summary\.mjs merged-report\.json --projects=server,wasm$/m);
    expect(jobSteps(nightly, 'consumers-aot').join('\n')).toContain('run.mjs --quick --aot');
    const release = jobSteps(nightly, 'browser-release').join('\n');
    expect(release).toContain('release: "true"');
    expect(release).not.toContain('specs:');
  });

  it('run the cross-browser suite on every Firefox and WebKit project, whole, once a night', () => {
    const workflow = readFileSync('.github/workflows/cross-browser.yml', 'utf8');
    expect(workflow).toMatch(/^ {2}schedule:\n {4}- cron: /m);
    const shards = [...workflow.matchAll(/^ {10}- \{ project: ([a-z-]+), shard: (\d+), shards: (\d+) \}$/gm)];
    const projects = new Map();
    for (const [, project, shard, of] of shards) projects.set(project, [...(projects.get(project) ?? []), `${shard}/${of}`]);
    expect([...projects.keys()].sort()).toEqual(['firefox-server', 'firefox-wasm', 'webkit-server', 'webkit-wasm']);
    for (const run of projects.values()) expect(run).toEqual(run.map((_, index) => `${index + 1}/${run.length}`));
    const browser = jobSteps(workflow, 'browser').join('\n');
    expect(browser).toContain('project: ${{ matrix.project }}');
    expect(browser).not.toMatch(/specs:|continue-on-error/);
    // The WebKit that shares Safari's system frameworks is the one for macOS.
    expect(workflow).toContain("runs-on: ${{ startsWith(matrix.project, 'webkit-') && 'macos-26' || 'ubuntu-26.04' }}");
    // A project whose reports are missing fails the summary.
    expect(jobSteps(workflow, 'report').join('\n')).toContain(`--projects=${[...projects.keys()].join(',')}`);
  });

  it('let a browser run without a test pass only when it was scoped to spec files', () => {
    const action = readFileSync('.github/actions/browser-tests/action.yml', 'utf8');
    expect(action.match(/--pass-with-no-tests/g)).toHaveLength(1);
    expect(action).toContain('if [ "${#spec_files[@]}" -gt 0 ] && [ -z "$IODINE_CROSS_BROWSER" ]; then args+=(--pass-with-no-tests); fi');
    expect(action).toContain("IODINE_FIXTURE_RELEASE: ${{ inputs.release == 'true' && '1' || '' }}");
  });

  it('deploy a site whose code blocks compile and whose smoke test passed, from a tag on main', () => {
    const build = jobSteps(readFileSync('.github/workflows/pages.yml', 'utf8'), 'build').join('\n');
    expect(build).toContain('site/snippets/check.mjs Release');
    expect(build).toContain('npm run test:site');
    expect(build).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
  });

  it('assert the package that was packed without Node', () => {
    expect(readFileSync('.github/workflows/skip-js-build.yml', 'utf8')).toContain('assert-package.mjs');
  });
});
