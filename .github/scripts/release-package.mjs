// ADR 10 Amendments 2026-12-11: the release workflow publishes the package that CI's `pack` job built for a tag's commit,
// and only when that package is the tag's. This script checks the downloaded `packages` artifact before the push:
//
//   node .github/scripts/release-package.mjs --tag v1.0.0-rc.1 --commit <sha> --dir artifacts/packages
//
// The tag must be a version tag (`v<major>.<minor>.<patch>[-<prerelease>]`, MinVer's `v` prefix, ADR 10 decision 4). The
// directory must hold exactly `Iodine.Headless.Blazor.<version>.nupkg` and its `.snupkg`. The package's nuspec must carry
// that version and the tag's commit, and the README of a stable version must not call it a release candidate or install it
// with `--prerelease`: nuget.org shows that README, and a published package cannot be changed. A `pack` job that ran before the tag was pushed versions the package from the tag
// before it (MinVer reads the tags present at checkout), so the check names that case and its remedy.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const packageId = 'Iodine.Headless.Blazor';

/**
 * @param {string} tag the tag the workflow was asked to publish
 * @returns {string | null} the package version the tag names, or `null` when it is not a version tag
 */
export function releaseVersion(tag) {
  const match = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)$/.exec(tag);
  return match === null ? null : match[1];
}

/**
 * @param {string[]} files the file names in the downloaded `packages` artifact
 * @param {string} version the version the tag names
 * @returns {string[]} one message per problem
 */
export function checkReleaseFiles(files, version) {
  const expected = [`${packageId}.${version}.nupkg`, `${packageId}.${version}.snupkg`];
  const problems = expected.filter((name) => !files.includes(name)).map((name) => `missing: ${name}`);
  const others = files.filter((name) => !expected.includes(name));
  if (others.length > 0) {
    const stale = others.some((name) => name.endsWith('.nupkg'));
    problems.push(
      `unexpected: ${others.join(', ')}` +
        (stale
          ? ` (the pack job versioned the package from another tag: it probably ran before ${'`v' + version + '`'} was pushed; re-run that job of the ci run, then this workflow)`
          : ''),
    );
  }
  return problems;
}

/**
 * @param {string} nuspec the package's nuspec
 * @param {string} version the version the tag names
 * @param {string} commit the commit the tag points to
 * @returns {string[]} one message per problem
 */
export function checkNuspec(nuspec, version, commit) {
  const problems = [];
  const id = /<id>([^<]*)<\/id>/.exec(nuspec)?.[1];
  const packed = /<version>([^<]*)<\/version>/.exec(nuspec)?.[1];
  const repositoryCommit = /<repository\b[^>]*\bcommit="([0-9a-f]+)"/.exec(nuspec)?.[1];
  if (id !== packageId) problems.push(`the nuspec's id is ${id ?? 'missing'}, not ${packageId}`);
  if (packed !== version) problems.push(`the nuspec's version is ${packed ?? 'missing'}, not ${version}`);
  if (repositoryCommit !== commit) problems.push(`the package was built from ${repositoryCommit ?? 'an unrecorded commit'}, not the tag's commit ${commit}`);
  return problems;
}

/**
 * @param {string} readme the README inside the package
 * @param {string} version the version the tag names
 * @returns {string[]} one message per line that contradicts a stable version
 */
export function checkReadme(readme, version) {
  if (version.includes('-')) return [];
  return readme
    .split('\n')
    .flatMap((line, index) => (/release candidate|--prerelease/i.test(line) ? [`the package's README.md, line ${index + 1}, is not a stable version's: ${line.trim().slice(0, 100)}`] : []));
}

/** @param {string} flag @returns {string} */
function argument(flag) {
  const index = process.argv.indexOf(flag);
  const value = index > 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error('usage: release-package.mjs --tag <v-tag> --commit <sha> --dir <packages directory>');
  return value;
}

function main() {
  const tag = argument('--tag');
  const commit = argument('--commit');
  const dir = argument('--dir');
  const version = releaseVersion(tag);
  if (version === null) {
    console.error(`${tag}: not a version tag (v<major>.<minor>.<patch>[-<prerelease>])`);
    process.exit(1);
  }
  const problems = checkReleaseFiles(readdirSync(dir), version);
  if (problems.length === 0) {
    const nupkg = join(dir, `${packageId}.${version}.nupkg`);
    const nuspec = execFileSync('unzip', ['-p', nupkg, `${packageId}.nuspec`], { encoding: 'utf8' });
    problems.push(...checkNuspec(nuspec, version, commit));
    problems.push(...checkReadme(execFileSync('unzip', ['-p', nupkg, 'README.md'], { encoding: 'utf8' }), version));
  }
  if (problems.length > 0) {
    console.error(`${dir} for ${tag}:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`${packageId} ${version}, built from ${commit}: ready to publish`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
