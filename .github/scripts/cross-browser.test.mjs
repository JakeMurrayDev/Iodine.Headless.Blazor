// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EXCLUSIONS, exclusionReason, OMITTED, SUITE } from '../../tests/browser/cross-browser.ts';

// The cross-browser projects (tests/browser/cross-browser.ts) stay out of every job that did not ask for them, and the
// suite's two lists name only what exists: a renamed spec or title would otherwise drop out of the suite, or keep an
// exclusion nobody needs, without a word. There is no script here: the test reads Playwright's own listing.

/** @param {string | undefined} request IODINE_CROSS_BROWSER @returns {{ projects: string[], titles: Map<string, Set<string>> }} */
function listing(request) {
  const env = { ...process.env, IODINE_CROSS_BROWSER: request ?? '' };
  const { stdout, stderr } = spawnSync('npx', ['playwright', 'test', '--list', '--reporter=json'], { env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (!stdout.startsWith('{')) throw new Error(`playwright --list failed: ${stderr || stdout}`);
  const report = JSON.parse(stdout);
  const projects = new Set();
  const titles = new Map();
  const visit = (file, suite, path) => {
    for (const spec of suite.specs ?? []) {
      if (!titles.has(file)) titles.set(file, new Set());
      titles.get(file).add(` › ${[...path, spec.title].join(' › ')}`);
      for (const test of spec.tests) projects.add(test.projectName);
    }
    for (const child of suite.suites ?? []) visit(file, child, [...path, child.title]);
  };
  for (const suite of report.suites) visit(suite.file, suite, []);
  return { projects: [...projects].sort(), titles };
}

describe('the cross-browser suite', () => {
  it('adds no project to a run that did not ask for it', () => {
    expect(listing(undefined).projects).toEqual(['server', 'wasm', 'wasm-warmup']);
  }, 60_000);

  it('runs its specs on Firefox and WebKit in both render modes, and every exclusion names a title of theirs', () => {
    const { projects, titles } = listing('suite');
    for (const engine of ['firefox', 'webkit']) {
      expect(projects).toEqual(expect.arrayContaining([`${engine}-server`, `${engine}-wasm`, `${engine}-wasm-warmup`]));
    }

    const missingSpecs = SUITE.filter((file) => !titles.has(file));
    expect(missingSpecs).toEqual([]);

    const stale = EXCLUSIONS.flatMap(({ titles: byFile }) =>
      Object.entries(byFile).flatMap(([file, excluded]) =>
        excluded
          .filter((title) => !SUITE.includes(file) || ![...(titles.get(file) ?? [])].some((full) => full.endsWith(` › ${title}`)))
          .map((title) => `${file} › ${title}`)));
    expect(stale).toEqual([]);
  }, 60_000);

  it('puts every spec in the suite or in one group of the specs left out, each group with its reason', () => {
    const specs = readdirSync('tests/browser').filter((file) => file.endsWith('.spec.ts')).sort();
    expect([...SUITE, ...OMITTED.flatMap(({ files }) => files)].sort()).toEqual(specs);
    for (const { reason } of OMITTED) expect(reason.length).toBeGreaterThan(30);
  });

  it('excludes a title in the render mode its entry names, and in both when it names none', () => {
    const at = (mode, engine = 'webkit', request) => {
      vi.stubEnv('IODINE_CROSS_BROWSER', request ?? 'suite');
      const perMode = EXCLUSIONS.find((exclusion) => exclusion.mode === mode && exclusion.on.includes(engine));
      const [[file, [title]]] = Object.entries(perMode.titles);
      const reasons = ['server', 'wasm'].map((each) => exclusionReason(engine, each, file, ['a describe', title]));
      vi.unstubAllEnvs();
      return reasons;
    };
    expect(at('wasm')).toEqual([undefined, expect.any(String)]);
    expect(at('wasm', 'webkit', 'all')).toEqual([undefined, undefined]);
    const both = EXCLUSIONS.find((exclusion) => !exclusion.mode && exclusion.on.includes('firefox'));
    const [[file, [title]]] = Object.entries(both.titles);
    expect(['server', 'wasm'].map((mode) => exclusionReason('firefox', mode, file, [title]))).toEqual([both.reason, both.reason]);
  });

  it('gives every exclusion an engine, a kind and a reason', () => {
    for (const { on, kind, reason, titles } of EXCLUSIONS) {
      expect(on.length).toBeGreaterThan(0);
      expect(['devtools', 'engine', 'harness']).toContain(kind);
      expect(reason.length).toBeGreaterThan(30);
      expect(Object.keys(titles).length).toBeGreaterThan(0);
    }
  });

  it('fails a job whose specs are none of the suite, where a scoped Chromium shard may be empty', () => {
    // The step's own script, with a `npx` that prints what it is given.
    const action = readFileSync('.github/actions/browser-tests/action.yml', 'utf8');
    const script = /- name: Test \(browser\)[\s\S]*?\n {6}run: \|\n((?: {8}.*\n)+)/.exec(action)[1].replace(/^ {8}/gm, '');
    const bin = mkdtempSync(join(tmpdir(), 'browser-tests-'));
    writeFileSync(join(bin, 'npx'), '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    const args = (project, request, specs) =>
      spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PROJECT: project, IODINE_CROSS_BROWSER: request, SPECS: specs, SHARD: '1', SHARDS: '1', REPEAT_EACH: '1' },
        encoding: 'utf8',
      }).stdout.trim().split('\n');

    expect(args('server', '', 'tabs.spec.ts')).toContain('--pass-with-no-tests');
    expect(args('server', '', '')).not.toContain('--pass-with-no-tests');
    expect(args('firefox-server', 'suite', 'tabs.spec.ts')).toEqual(['playwright', 'test', '--project=firefox-server', '--shard=1/1', '--fail-on-flaky-tests', '--repeat-each=1', 'tabs.spec.ts']);
  });

  it('runs on both engines through the shared action, which installs the one browser a job needs', () => {
    const action = readFileSync('.github/actions/browser-tests/action.yml', 'utf8');
    expect(action).toContain("IODINE_CROSS_BROWSER: ${{ (startsWith(inputs.project, 'firefox-') || startsWith(inputs.project, 'webkit-')) && 'suite' || '' }}");
    expect(action).toContain("playwright-browser: ${{ startsWith(inputs.project, 'firefox-') && 'firefox' || startsWith(inputs.project, 'webkit-') && 'webkit' || 'chromium' }}");
  });
});
