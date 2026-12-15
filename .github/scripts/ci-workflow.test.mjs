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
