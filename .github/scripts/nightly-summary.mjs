// ADR 11 sections 1 and 4: the summary of the nightly full L4 run.
//
//   node .github/scripts/nightly-summary.mjs merged-report.json [heading] [--projects=server,wasm]
//
// The input is the merged Playwright JSON report of all shards (`playwright merge-reports --reporter json`). The
// summary lists each failing test once per project, the flaky count (retries are 0 and --fail-on-flaky-tests is set,
// so the count is a guard and stays 0) and the number of quarantined specs (`test.fixme` with the `@quarantine` tag).
// `--projects` names the projects the run must have: one that ran no test, its report missing or its titles all skipped,
// fails the summary, which would otherwise be green over the others.
// The cross-browser run (Firefox and WebKit) passes its own heading; its summary also counts the titles
// skipped for their engine per project (tests/browser/cross-browser.ts, helpers/cpu.ts), so a growing list is seen.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

function* specsOf(suite, titles) {
  for (const spec of suite.specs ?? []) yield { spec, titles: [...titles, spec.title] };
  for (const child of suite.suites ?? []) yield* specsOf(child, [...titles, child.title]);
}

const NIGHTLY_HEADING = 'Nightly L4 (full, both render modes, --repeat-each 3)';

// The reason prefix of a title skipped for its engine (tests/browser/helpers/test.ts and cpu.ts).
const EXCLUSION = 'cross-browser: ';

/**
 * @param {{ stats?: Record<string, number>, suites?: object[] }} report a merged Playwright JSON report
 * @param {{ heading?: string, projects?: string[] }} [options] the summary's heading, the nightly full run's when absent, and
 *   the projects that must have run a test
 */
export function summarizeNightly(report, { heading = NIGHTLY_HEADING, projects = [] } = {}) {
  const failuresByTest = new Map();
  const excludedByProject = new Map();
  const quarantined = new Set();
  const ranProjects = new Set();
  let flaky = 0;
  let total = 0;
  let skipped = 0;

  for (const fileSuite of report.suites ?? []) {
    for (const { spec, titles } of specsOf(fileSuite, [])) {
      const title = titles.join(' › ');
      if (spec.tags?.includes('quarantine')) quarantined.add(`${fileSuite.file}::${title}`);
      for (const test of spec.tests ?? []) {
        total += 1;
        if (test.status === 'skipped') skipped += 1;
        else ranProjects.add(test.projectName);
        if (test.status === 'flaky') flaky += 1;
        if (test.annotations?.some(({ type, description }) => type === 'skip' && description?.startsWith(EXCLUSION))) {
          if (!excludedByProject.has(test.projectName)) excludedByProject.set(test.projectName, new Set());
          excludedByProject.get(test.projectName).add(`${fileSuite.file}::${title}`);
        }
        if (test.status !== 'unexpected') continue;
        const key = `${fileSuite.file}::${title}::${test.projectName}`;
        const known = failuresByTest.get(key);
        if (known) known.failedRepeats += 1;
        else failuresByTest.set(key, { file: fileSuite.file, title, project: test.projectName, failedRepeats: 1 });
      }
    }
  }

  const failures = [...failuresByTest.values()];
  flaky = Math.max(flaky, report.stats?.flaky ?? 0);
  // A run whose reports hold no executed test tested nothing: its shards were cancelled, or every title was skipped.
  const ran = total - skipped;
  const missing = projects.filter((project) => !ranProjects.has(project));
  const ok = failures.length === 0 && flaky === 0 && ran > 0 && missing.length === 0;
  const stats = report.stats ?? {};

  const lines = [
    `### ${heading}`,
    '',
    `Test runs: ${total}; passed ${stats['expected'] ?? 0}, failed ${stats['unexpected'] ?? failures.length}, skipped ${stats['skipped'] ?? 0}.`,
    `Flaky tests: ${flaky}${flaky === 0 ? ' (retries are 0 and --fail-on-flaky-tests is set: a flaky result cannot occur unless retries were turned on)' : ''}`,
    `Quarantined (\`@quarantine\`): ${quarantined.size}`,
    ...(excludedByProject.size > 0 ? [`Skipped for their engine, with the reason in the report: ${[...excludedByProject].map(([project, titles]) => `${project} ${titles.size}`).join(', ')}`] : []),
    '',
  ];
  if (ran === 0) lines.push('**No test ran.**', '');
  if (missing.length > 0) lines.push(`**No test ran in:** ${missing.join(', ')}`, '');
  if (failures.length > 0) {
    lines.push('**Failures**', '');
    for (const failure of failures) {
      lines.push(`- \`${failure.file}\` › ${failure.title} (${failure.project}, failed in ${failure.failedRepeats} of the repeats)`);
    }
    lines.push('');
  }
  return { ok, failures, flaky, quarantined: quarantined.size, markdown: lines.join('\n') };
}

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { projects: { type: 'string' } } });
  const [file = 'merged-report.json', heading = NIGHTLY_HEADING] = positionals;
  const { ok, markdown } = summarizeNightly(JSON.parse(readFileSync(file, 'utf8')), { heading, projects: values.projects?.split(',') ?? [] });
  if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], markdown + '\n');
  process.stdout.write(markdown + '\n');
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
