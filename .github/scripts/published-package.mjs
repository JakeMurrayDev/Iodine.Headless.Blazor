// For release.yml's `confirm` job (ADR 10 Amendments 2026-12-16): nuget.org serves the package that was verified.
//
//   node .github/scripts/published-package.mjs --published <file.nupkg> --verified <file.nupkg>
//
// nuget.org signs what it receives, so its file has another SHA-256: it adds the entry `.signature.p7s`. Every other entry
// must be the verified one's, byte for byte. A version that was already on nuget.org when `publish` ran is the case this is
// for: the push skips a duplicate without comparing it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const signature = '.signature.p7s';

/** @param {string} file @returns {Map<string, string>} the SHA-256 of each entry, by its name */
export function packageEntries(file) {
  const names = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).split('\n').filter((name) => name !== '' && !name.endsWith('/'));
  // `[` starts a pattern in unzip's arguments, and the package holds `[Content_Types].xml`.
  const content = (name) => execFileSync('unzip', ['-p', file, name.replaceAll('[', '[[]')], { maxBuffer: 64 * 1024 * 1024 });
  return new Map(names.map((name) => [name, createHash('sha256').update(content(name)).digest('hex')]));
}

/**
 * @param {Map<string, string>} published the entries of nuget.org's package
 * @param {Map<string, string>} verified the entries of the package `verify` checked
 * @returns {string[]} one message per difference
 */
export function differences(published, verified) {
  const problems = [];
  for (const [name, hash] of verified) {
    if (!published.has(name)) problems.push(`missing from nuget.org's package: ${name}`);
    else if (published.get(name) !== hash) problems.push(`not the verified content: ${name}`);
  }
  for (const name of published.keys()) if (name !== signature && !verified.has(name)) problems.push(`only in nuget.org's package: ${name}`);
  return problems;
}

/** @param {string} flag @returns {string} */
function argument(flag) {
  const index = process.argv.indexOf(flag);
  const value = index > 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error('usage: published-package.mjs --published <file.nupkg> --verified <file.nupkg>');
  return value;
}

function main() {
  const verified = packageEntries(argument('--verified'));
  const problems = differences(packageEntries(argument('--published')), verified);
  if (problems.length > 0) {
    console.error(`nuget.org serves another package than the verified one:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`nuget.org serves the verified package: ${verified.size} entries are equal`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
