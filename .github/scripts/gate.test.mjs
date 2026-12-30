// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { gateProblems } from './gate.mjs';

// ADR 11 Amendments 2026-12-16 (the release-engineering review of the 1.0.0 readiness work): the gate's expression read only
// `failure` and `cancelled`, so a run whose jobs were never selected passed.
describe('the gate', () => {
  const outputs = { docs: 'true', code: 'true', site: 'false', consumers: 'false', 'run-l4': 'true' };
  const run = (results, changes = outputs) => ({
    changes: { result: 'success', outputs: changes },
    ...Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result, outputs: {} }])),
  });

  it('passes a pull request whose selected jobs passed, whatever was skipped', () => {
    expect(gateProblems(run({ 'build-and-test': 'success', site: 'skipped', pack: 'skipped' }), 'pull_request')).toEqual([]);
  });

  it.each(['failure', 'cancelled'])('fails on a job that ended in %s', (result) => {
    expect(gateProblems(run({ 'build-and-test': result }), 'pull_request')).toEqual([`build-and-test: ${result}`]);
  });

  it('fails when the classification itself did not succeed', () => {
    expect(gateProblems({ changes: { result: 'failure', outputs: {} } }, 'pull_request')).toEqual(['changes: failure']);
    expect(gateProblems({ 'build-and-test': { result: 'success' } }, 'pull_request')).toEqual(['changes: not among the needs']);
  });

  it('fails when an output that selects jobs is missing or is not a boolean', () => {
    const { code, ...withoutCode } = outputs;
    expect(code).toBe('true');
    expect(gateProblems(run({ 'build-and-test': 'skipped' }, withoutCode), 'pull_request')).toEqual(['changes: the output code is empty, so the jobs it selects never ran']);
    expect(gateProblems(run({}, { ...outputs, site: 'yes' }), 'pull_request')).toHaveLength(1);
  });

  it('fails a push to main that skipped any job but the red check', () => {
    expect(gateProblems(run({ 'build-and-test': 'success', 'red-check': 'skipped' }), 'push')).toEqual([]);
    expect(gateProblems(run({ 'browser-wasm': 'skipped', 'red-check': 'skipped' }), 'push')).toEqual(['browser-wasm: skipped, and a push to main runs every job']);
  });
});
