// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkNuspec, checkReadme, checkReleaseFiles, releaseVersion } from './release-package.mjs';

// ADR 10 Amendments 2026-12-11: the release workflow publishes CI's package for a tag only when it is the tag's package.
// The first release showed why: the pack job of the tagged commit ran before v1.0.0-rc.1 was pushed and produced
// Iodine.Headless.Blazor.0.6.0-preview.1.196, which a push by file pattern would have published.
describe('the version a tag names', () => {
  it.each([
    ['v1.0.0-rc.1', '1.0.0-rc.1'],
    ['v1.0.0', '1.0.0'],
    ['v12.3.45-preview.2', '12.3.45-preview.2'],
  ])('%s is %s', (tag, version) => {
    expect(releaseVersion(tag)).toBe(version);
  });

  it.each(['1.0.0', 'v1.0', 'v1.0.0-', 'v1.0.0-rc..1', 'main', 'v1.0.0 ; rm -rf /', 'refs/tags/v1.0.0'])('%s is not a version tag', (tag) => {
    expect(releaseVersion(tag)).toBe(null);
  });
});

describe('the downloaded packages', () => {
  const files = ['Iodine.Headless.Blazor.1.0.0-rc.1.nupkg', 'Iodine.Headless.Blazor.1.0.0-rc.1.snupkg'];

  it('are exactly the package of the version and its symbols', () => {
    expect(checkReleaseFiles(files, '1.0.0-rc.1')).toEqual([]);
  });

  it('report a package versioned from the tag before, with the remedy', () => {
    const problems = checkReleaseFiles(['Iodine.Headless.Blazor.0.6.0-preview.1.196.nupkg', 'Iodine.Headless.Blazor.0.6.0-preview.1.196.snupkg'], '1.0.0-rc.1');
    expect(problems).toContain('missing: Iodine.Headless.Blazor.1.0.0-rc.1.nupkg');
    expect(problems).toContain('missing: Iodine.Headless.Blazor.1.0.0-rc.1.snupkg');
    expect(problems.join('\n')).toContain('re-run that job of the ci run');
  });

  it('report a missing symbols package', () => {
    expect(checkReleaseFiles([files[0]], '1.0.0-rc.1')).toEqual(['missing: Iodine.Headless.Blazor.1.0.0-rc.1.snupkg']);
  });
});

describe("the package's nuspec", () => {
  const commit = '4c87f88494597df3ea9271c254251617b54f172f';
  const nuspec = `<package><metadata><id>Iodine.Headless.Blazor</id><version>1.0.0-rc.1</version><repository type="git" url="https://github.com/JakeMurrayDev/Iodine.Headless.Blazor" commit="${commit}" /></metadata></package>`;

  it("carries the tag's version and commit", () => {
    expect(checkNuspec(nuspec, '1.0.0-rc.1', commit)).toEqual([]);
  });

  it('reports another version, another commit and another id', () => {
    expect(checkNuspec(nuspec, '1.0.0', commit)).toEqual(['the nuspec\'s version is 1.0.0-rc.1, not 1.0.0']);
    expect(checkNuspec(nuspec, '1.0.0-rc.1', '9803327cf2d474b7f26e4bcdf66c1ab9c52a8351')[0]).toContain('not the tag\'s commit 9803327c');
    expect(checkNuspec(nuspec.replace('<id>Iodine.Headless.Blazor<', '<id>Other<'), '1.0.0-rc.1', commit)[0]).toContain('id is Other');
  });
});

// 2026-12-16 (the release-engineering review): a tag on the commit before the stable wording was merged passed every check.
describe("the package's README", () => {
  it('may call a prerelease what it is, and not a stable version', () => {
    const readme = '# Library\n\n**Release candidate.** Report bugs.\n\ndotnet add package Iodine.Headless.Blazor --prerelease\n';
    expect(checkReadme(readme, '1.0.0-rc.3')).toEqual([]);
    expect(checkReadme(readme, '1.0.0')).toHaveLength(2);
    expect(checkReadme('# Library\n\ndotnet add package Iodine.Headless.Blazor\n', '1.0.0')).toEqual([]);
  });

  // The patch the checklist applies before the first stable tag (RELEASING.md, step 3), deleted with that change.
  it.skipIf(!existsSync('.github/stable-wording.patch'))('gets the stable wording from a patch that still applies', () => {
    execFileSync('git', ['apply', '--check', '.github/stable-wording.patch']);
  });
});

// The workflow itself: one job may mint a NuGet key, only behind the `nuget` environment's approval, with the third-party
// login action pinned by commit SHA (.github/CONTEXT.md, Human check), the input passed through the environment rather than
// expanded into a script, and the package checked before the login.
describe('the release workflow', () => {
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8');

  it('is started by hand for a tag and runs in the nuget environment', () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}tag:/m);
    expect(workflow).not.toMatch(/^ {2}(push|pull_request|schedule):/m);
    expect(workflow).toMatch(/^ {4}environment: nuget$/m);
  });

  it('grants id-token only to the publishing job', () => {
    expect(workflow.match(/id-token: write/g)).toHaveLength(1);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
  });

  it('pins NuGet/login by commit SHA and passes the nuget.org user from a variable', () => {
    expect(workflow).toMatch(/uses: NuGet\/login@[0-9a-f]{40} # v\d/);
    expect(workflow).toContain('user: ${{ vars.NUGET_USER }}');
  });

  it('runs the scripts of its own commit on main, not those of the tag', () => {
    // A tag older than the release scripts must still publish: the tag is read through git only.
    const checkout = workflow.slice(workflow.indexOf('uses: actions/checkout@'), workflow.indexOf('uses: actions/setup-dotnet@'));
    expect(checkout).not.toMatch(/^\s*ref:/m);
    expect(checkout).toMatch(/fetch-depth: 0/);
  });

  it('never expands the tag input inside a run script', () => {
    const scripts = workflow.split('\n').filter((line) => !/^\s*(TAG|ref|run-name):/.test(line));
    expect(scripts.join('\n')).not.toContain('${{ inputs.tag }}');
  });

  it('checks the package before the login and pushes only the checked file', () => {
    const check = workflow.indexOf('node .github/scripts/release-package.mjs');
    const login = workflow.indexOf('uses: NuGet/login@');
    expect(check).toBeGreaterThan(0);
    expect(workflow.indexOf('node .github/scripts/assert-package.mjs')).toBeGreaterThan(0);
    expect(workflow.indexOf('node .github/scripts/assert-package.mjs')).toBeLessThan(login);
    expect(check).toBeLessThan(login);
    expect(workflow).toMatch(/dotnet nuget push "artifacts\/packages\/Iodine\.Headless\.Blazor\.\$VERSION\.nupkg" --no-symbols /);
    expect(workflow).toMatch(/dotnet nuget push "artifacts\/packages\/Iodine\.Headless\.Blazor\.\$VERSION\.snupkg" /);
  });

  // 2026-12-15: the package is verified by a job that holds no credentials, and the job that mints the key runs nothing of
  // the repository or of npm, only the checksum of what was verified, the login and the push.
  const job = (name) => {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    expect(start, `the job ${name}`).toBeGreaterThan(0);
    const next = workflow.slice(start + 1).search(/\n(?: {2}# .*\n)* {2}[a-z-]+:\n/);
    return next < 0 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
  };

  it('verifies the artifact in a job without credentials, in clean consumer applications too', () => {
    const verify = job('verify');
    expect(verify).not.toMatch(/id-token|environment:|secrets\./);
    expect(verify).toContain('node .github/scripts/release-package.mjs');
    expect(verify).toContain('node .github/scripts/assert-package.mjs');
    expect(verify).toContain('node tests/consumers/run.mjs --package artifacts/packages');
    expect(verify).toContain('sha256sum');
  });

  it("takes the artifact of the tag commit's successful push run on main, and of nothing else", () => {
    const verify = job('verify');
    expect(verify).toContain('commit=$(git rev-parse "refs/tags/$TAG^{commit}")');
    expect(verify).toMatch(/git merge-base --is-ancestor "\$commit" origin\/main \|\| \{ .*exit 1; \}/);
    const query = verify.split('\n').find((line) => line.includes('gh run list')) ?? '';
    for (const filter of ['--workflow ci.yml', '--branch main', '--event push', '--commit "$commit"', '--status success']) expect(query).toContain(filter);
    expect(verify).toMatch(/test -n "\$run_id" \|\| \{ .*exit 1; \}/);
  });

  it('lets no check fail without failing its job', () => {
    const executable = workflow.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
    expect(executable).not.toContain('continue-on-error');
    expect(executable).not.toMatch(/\|\| *(true|:)/);
    expect(executable).toMatch(/^ {10}printf '%s\\n' "\$SUMS" \| sha256sum --check --strict$/m);
  });

  it('pins every action of the job that holds the key by commit SHA', () => {
    const uses = job('publish').match(/uses: \S+/g) ?? [];
    expect(uses.length).toBeGreaterThan(3);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
  });

  it('publishes only the files verify recorded, and runs no script of the repository beside the key', () => {
    const publish = job('publish');
    expect(publish).toMatch(/^ {4}needs: verify$/m);
    expect(publish).toMatch(/^ {4}environment: nuget$/m);
    expect(publish).toContain('run-id: ${{ needs.verify.outputs.run-id }}');
    expect(publish.indexOf('sha256sum --check --strict')).toBeGreaterThan(0);
    expect(publish.indexOf('sha256sum --check --strict')).toBeLessThan(publish.indexOf('uses: NuGet/login@'));
    expect(publish).not.toMatch(/\bnode |\bnpm |\bnpx |actions\/setup\b(?!-dotnet)/);
  });

  it('checks what nuget.org serves after the push, without credentials', () => {
    const confirm = job('confirm');
    expect(confirm).toMatch(/needs: \[verify, publish\]/);
    expect(confirm).not.toMatch(/id-token|environment:|secrets\./);
    expect(confirm).toContain('node .github/scripts/published-package.mjs --published');
    expect(confirm).toContain('run-id: ${{ needs.verify.outputs.run-id }}');
    expect(confirm).toContain('node tests/consumers/run.mjs --published "$VERSION"');
  });
});
