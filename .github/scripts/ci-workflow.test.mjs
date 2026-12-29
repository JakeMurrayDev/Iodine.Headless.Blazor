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

// ADR 11 Amendments 2026-12-16: a matrix with fewer shards than its jobs divide the suite by leaves titles unrun, in silence.
describe('the sharded browser jobs', () => {
  it.each([
    ['ci.yml', 'browser-server', 8],
    ['ci.yml', 'browser-wasm', 6],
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
