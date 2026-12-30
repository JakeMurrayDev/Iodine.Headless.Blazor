// The `gate` job of ci.yml, the one required check: decides from the results of the jobs it needs whether the run passes.
//
//   NEEDS='${{ toJSON(needs) }}' EVENT=push node .github/scripts/gate.mjs
//
// A job skipped by its `if` is not a failure, and on its own a skip says nothing about why: a misspelled output of
// `changes` is an empty string, every job that reads it skips, and the run would pass with nothing tested. So the gate also
// requires (ADR 11 Amendments 2026-12-16):
//   on a push to main, that every job ran; only the red check is for pull requests alone. release.yml publishes the package
//   of such a run, and "successful" must mean tested;
//   on a pull request, that `changes` said true or false for every key the jobs read.
import { pathToFileURL } from 'node:url';

/** The jobs a push to main may skip. */
const pullRequestJobs = ['red-check'];
/** The outputs of `changes` that select jobs. */
const selections = ['docs', 'code', 'site', 'consumers', 'run-l4'];

/**
 * @param {Record<string, { result: string, outputs?: Record<string, string> }>} needs the `needs` context of the gate
 * @param {string} event the workflow's event
 * @returns {string[]} one message per problem; none when the gate passes
 */
export function gateProblems(needs, event) {
  const problems = [];
  for (const [job, { result }] of Object.entries(needs)) {
    if (result === 'success') continue;
    if (result !== 'skipped') problems.push(`${job}: ${result}`);
    else if (event === 'push' && !pullRequestJobs.includes(job)) problems.push(`${job}: skipped, and a push to main runs every job`);
  }
  const { changes } = needs;
  if (changes === undefined) problems.push('changes: not among the needs');
  else if (changes.result === 'success') {
    for (const key of selections) {
      const value = changes.outputs?.[key];
      if (value !== 'true' && value !== 'false') problems.push(`changes: the output ${key} is ${value ? `"${value}"` : 'empty'}, so the jobs it selects never ran`);
    }
  }
  return problems;
}

function main() {
  const { NEEDS, EVENT } = process.env;
  if (!NEEDS || !EVENT) throw new Error('usage: NEEDS=<the needs context as JSON> EVENT=<the event name> node .github/scripts/gate.mjs');
  const needs = JSON.parse(NEEDS);
  const problems = gateProblems(needs, EVENT);
  for (const [job, { result }] of Object.entries(needs)) console.log(`${job}: ${result}`);
  if (problems.length > 0) {
    console.error(`\nThe gate fails:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
