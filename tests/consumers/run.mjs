#!/usr/bin/env node
// The consumer tests' driver (CONTEXT.md): builds applications outside this repository from the packed library, the way an
// application developer does, runs them, and drives them with Playwright. Run from anywhere, after `npm ci`:
//
//   node tests/consumers/run.mjs                        packs the library, then tests that package
//   node tests/consumers/run.mjs --package <dir>        tests the one .nupkg in <dir>; never builds the library
//   node tests/consumers/run.mjs --published <version>  tests that version as nuget.org serves it
//
//   --quick   the bounded subset for pull requests: no `dotnet new` applications, one page per runtime
//   --aot     also compiles the standalone application ahead of time (needs the wasm-tools workload)
//   --serve   builds and starts the applications, prints their addresses and waits, for working on the specs
//   --keep    keeps the work directory (a failed run always does)
//
// Arguments after `--` go to Playwright. The exit code is 0 only when tests ran and every one passed, no server logged an
// error, and the package the applications were built from is the one named above.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './static-host.mjs';

const packageId = 'Iodine.Headless.Blazor';
const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, '../..');
const started = Date.now();

/** @type {{ label: string, seconds: number }[]} */
const timings = [];
/** What stops the processes this one started, in the order they started. @type {(() => void)[]} */
const stops = [];

function parseArguments() {
  const options = { package: '', published: '', quick: false, aot: false, serve: false, keep: false, playwright: /** @type {string[]} */ ([]) };
  const args = process.argv.slice(2);
  while (args.length > 0) {
    const flag = args.shift();
    if (flag === '--') {
      options.playwright = args.splice(0);
    } else if (flag === '--package' || flag === '--published') {
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
      options[flag === '--package' ? 'package' : 'published'] = value;
    } else if (flag === '--quick' || flag === '--aot' || flag === '--serve' || flag === '--keep') {
      options[/** @type {'quick' | 'aot' | 'serve' | 'keep'} */ (flag.slice(2))] = true;
    } else {
      throw new Error(`unknown argument ${flag}; the usage is at the top of ${relative(repository, fileURLToPath(import.meta.url))}`);
    }
  }
  if (options.package && options.published) throw new Error('--package and --published exclude each other');
  if (options.published && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(options.published)) throw new Error(`--published ${options.published}: not a package version`);
  return options;
}

/** @template T @param {string} label @param {() => Promise<T>} action @returns {Promise<T>} */
async function timed(label, action) {
  const from = Date.now();
  console.log(`\n> ${label}`);
  const result = await action();
  const seconds = (Date.now() - from) / 1000;
  timings.push({ label, seconds });
  console.log(`  ${seconds.toFixed(1)} s`);
  return result;
}

/**
 * Runs a command to its end; a failure throws with the end of its output (MSBuild repeats an error many times; each line once).
 * @param {string} command @param {string[]} args @param {{ cwd: string, env?: NodeJS.ProcessEnv }} options
 * @returns {Promise<string>} its standard output
 */
function run(command, args, options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    stops.push(() => child.kill());
    let output = '';
    let standard = '';
    child.stdout.on('data', (data) => {
      output += data;
      standard += data;
    });
    child.stderr.on('data', (data) => (output += data));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolvePromise(standard) : reject(new Error(`\`${command} ${args.join(' ')}\` exited with ${code}:\n${[...new Set(output.split('\n'))].slice(-30).join('\n')}`)),
    );
  });
}

/** @param {string} file @param {string} algorithm @param {'hex' | 'base64'} encoding */
const hash = (file, algorithm, encoding) => createHash(algorithm).update(readFileSync(file)).digest(encoding);

/** @param {string} directory @returns {string[]} the files under `directory`, relative to it, with forward slashes */
const filesUnder = (directory) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();

/**
 * The package under test: packed here, taken from a directory, or named on nuget.org.
 * @param {ReturnType<typeof parseArguments>} options @param {string} feed the local feed to put it in
 * @returns {Promise<{ version: string, file: string | null }>}
 */
async function takePackage(options, feed) {
  if (options.published) {
    console.log(`Package: ${packageId} ${options.published}, from nuget.org`);
    return { version: options.published, file: null };
  }
  let directory = resolve(options.package);
  if (!options.package) {
    directory = join(dirname(feed), 'pack');
    await timed('Pack the library', () => run('dotnet', ['pack', 'src/Iodine.Headless.Blazor', '-c', 'Release', '-o', directory], { cwd: repository }));
  }
  const packages = readdirSync(directory).filter((name) => name.endsWith('.nupkg'));
  if (packages.length !== 1) throw new Error(`${directory} must hold exactly one .nupkg, and holds ${packages.length}${packages.length > 0 ? `: ${packages.join(', ')}` : ''}`);
  const file = join(directory, packages[0]);
  const nuspec = await run('unzip', ['-p', file, `${packageId}.nuspec`], { cwd: directory });
  const version = /<version>([^<]+)<\/version>/.exec(nuspec)?.[1];
  if (!version) throw new Error(`${file}: no version in its nuspec`);
  cpSync(file, join(feed, basename(file)));
  console.log(`Package: ${file}\n  version ${version}\n  sha256  ${hash(file, 'sha256', 'hex')}`);
  return { version, file };
}

/**
 * Makes `work` a directory an application developer could have: the SDK of this repository's global.json, a NuGet
 * configuration whose only source for the library is the package under test, and nothing inherited from a parent folder.
 * @param {string} work @param {boolean} published
 */
function prepareDirectory(work, published) {
  const { sdk } = JSON.parse(readFileSync(join(repository, 'global.json'), 'utf8'));
  writeFileSync(join(work, 'global.json'), `${JSON.stringify({ sdk }, null, 2)}\n`);
  for (const file of ['Directory.Build.props', 'Directory.Build.targets', 'Directory.Packages.props']) writeFileSync(join(work, file), '<Project />\n');
  writeFileSync(join(work, '.editorconfig'), 'root = true\n');
  const source = published
    ? { add: '', mapping: '' }
    : { add: '<add key="under-test" value="feed" />', mapping: `<packageSource key="under-test"><package pattern="${packageId}" /></packageSource>` };
  // A package id maps to its most specific pattern's sources alone, so a local run can never take the library from nuget.org.
  writeFileSync(
    join(work, 'nuget.config'),
    `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources><clear />${source.add}<add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></packageSources>
  <fallbackPackageFolders><clear /></fallbackPackageFolders>
  <packageSourceMapping><clear />${source.mapping}<packageSource key="nuget.org"><package pattern="*" /></packageSource></packageSourceMapping>
</configuration>
`,
  );
}

/**
 * Asserts that restore took the library from the source under test, and returns its folder in the packages folder.
 * @param {string} packages the isolated global packages folder @param {{ version: string, file: string | null }} subject @param {string} feed
 */
function checkRestored(packages, subject, feed) {
  const versions = readdirSync(join(packages, packageId.toLowerCase()));
  if (versions.length !== 1 || versions[0] !== subject.version.toLowerCase()) throw new Error(`restored ${packageId} ${versions.join(', ')}, not ${subject.version}`);
  const folder = join(packages, packageId.toLowerCase(), versions[0]);
  const { source } = JSON.parse(readFileSync(join(folder, '.nupkg.metadata'), 'utf8'));
  const restored = join(folder, `${packageId.toLowerCase()}.${versions[0]}.nupkg`);
  if (subject.file === null) {
    if (!source.startsWith('https://api.nuget.org/')) throw new Error(`the package was restored from ${source}, not nuget.org`);
  } else {
    if (realpathSync(source) !== realpathSync(feed)) throw new Error(`the package was restored from ${source}, not the local feed ${feed}`);
    if (hash(restored, 'sha512', 'base64') !== hash(subject.file, 'sha512', 'base64')) throw new Error(`${restored} is not ${subject.file}`);
  }
  console.log(`  restored ${packageId} ${subject.version} from ${source} (sha256 ${hash(restored, 'sha256', 'hex')})`);
  return folder;
}

/**
 * The files the package adds to every project that references it: NuGet lists each one under `contentFiles/` in the
 * project, where an IDE shows it among the application's own files. The library means to add none.
 * @param {string} folder the restored package @returns {string[]} one message per file
 */
const addedFiles = (folder) => filesUnder(folder).filter((file) => /^content(Files)?\//.test(file)).map((file) => `the package adds ${file} to the projects that reference it`);

/**
 * Asserts that the published application holds the package's own assembly and static web assets, and that the assembly's
 * version is the major version alone: assemblies compiled against one 1.x release load with any other.
 * @param {string} folder the restored package @param {string} output the published application @param {string} version the package's version
 */
function checkPublished(folder, output, version) {
  const assembly = `${packageId}.dll`;
  if (hash(join(output, assembly), 'sha256', 'hex') !== hash(join(folder, 'lib/net11.0', assembly), 'sha256', 'hex')) throw new Error(`${output}/${assembly} is not the package's`);
  const dependencies = JSON.parse(readFileSync(join(output, 'Web.deps.json'), 'utf8')).targets['.NETCoreApp,Version=v11.0'];
  const { assemblyVersion } = dependencies[`${packageId}/${version}`].runtime[`lib/net11.0/${assembly}`];
  if (assemblyVersion !== `${version.split('.')[0]}.0.0.0`) throw new Error(`${assembly} has the assembly version ${assemblyVersion}, which is not stable across the major version`);
  for (const asset of filesUnder(join(folder, 'staticwebassets'))) {
    const file = join(output, 'wwwroot/_content', packageId, asset);
    if (!existsSync(file)) throw new Error(`the published application lacks the package's static web asset ${asset}`);
    if (hash(file, 'sha256', 'hex') !== hash(join(folder, 'staticwebassets', asset), 'sha256', 'hex')) throw new Error(`${file} is not the package's`);
  }
}

/**
 * Starts an ASP.NET Core application on a free port and waits for its address.
 * @param {string} name @param {string[]} args the arguments of `dotnet` @param {string} cwd @param {NodeJS.ProcessEnv} env @param {string} logs
 * @returns {Promise<string>} the application's address, with a trailing slash
 */
function startServer(name, args, cwd, env, logs) {
  const log = join(logs, `${name}.log`);
  const file = createWriteStream(log);
  const child = spawn('dotnet', args, { cwd, env: { ...env, ASPNETCORE_URLS: 'http://127.0.0.1:0', 'Logging__LogLevel__Microsoft.AspNetCore': 'Warning' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  // `dotnet run` starts the application as a child of its own, so the whole process group is stopped.
  stops.push(() => {
    try {
      if (child.pid !== undefined) process.platform === 'win32' ? child.kill() : process.kill(-child.pid);
    } catch {
      // It has already stopped.
    }
  });
  return new Promise((resolvePromise, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`${name} did not start within 90 s:\n${output}`)), 90_000);
    const read = (/** @type {Buffer} */ data) => {
      file.write(data);
      output += data;
      const address = /Now listening on: (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (address) {
        clearTimeout(timer);
        resolvePromise(`${address}/`);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`${name} stopped with ${code}:\n${output}`));
    });
  });
}

/** The quick start of the package's README, followed on the SDK's own templates. */
const templates = [
  { name: 'quick-start-server', args: ['blazor', '-int', 'Server'], renderMode: 'InteractiveServer', pages: 'Components/Pages', client: '' },
  { name: 'quick-start-wasm', args: ['blazor', '-int', 'WebAssembly'], renderMode: 'InteractiveWebAssembly', pages: 'Pages', client: '.Client' },
  { name: 'quick-start-auto', args: ['blazor', '-int', 'Auto'], renderMode: 'InteractiveAuto', pages: 'Pages', client: '.Client' },
  { name: 'quick-start-standalone', args: ['blazorwasm'], renderMode: '', pages: 'Pages', client: '' },
];

/**
 * What the package's README tells an application developer to do, read from its text, so that a wrong or missing step
 * fails here instead of being followed from memory.
 * @param {string} readme @returns {{ registration: string, using: string, example: string }}
 */
function readSetup(readme) {
  const text = readme.replaceAll('\r\n', '\n');
  const [, install, register, imports] = (/^## Get started\n([\s\S]*?)^## /m.exec(text)?.[1] ?? '').split(/^\d\. /m);
  const code = (/** @type {string | undefined} */ step, /** @type {string} */ language) => new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``).exec(step ?? '')?.[1].trim();
  const setup = { registration: code(register, 'csharp'), using: code(imports, 'razor'), example: /^## Example\n+```razor\n([\s\S]*?)^```$/m.exec(text)?.[1] };
  /** @type {[string, boolean][]} */
  const steps = [
    [`step 1 installs ${packageId}`, (code(install, 'bash') ?? '').startsWith(`dotnet add package ${packageId}`)],
    ['step 2 has the registration', setup.registration !== undefined],
    ['step 2 names both projects of a Web App with WebAssembly or Auto interactivity', /WebAssembly or Auto interactivity: \*\*both\*\* the server project's and the client project's `Program\.cs`/.test(register ?? '')],
    ['step 3 has the `@using` line', setup.using !== undefined],
    ['`## Example` has a razor example', setup.example !== undefined],
  ];
  const missing = steps.filter(([, found]) => !found).map(([step]) => step);
  if (missing.length > 0) throw new Error(`the package's README no longer says what an application must do: ${missing.join('; ')}`);
  return /** @type {{ registration: string, using: string, example: string }} */ (setup);
}

/**
 * Creates an application with `dotnet new` and adds the library as the README's "Get started" and "Example" say.
 * @param {(typeof templates)[number]} template @param {string} work @param {string} version @param {NodeJS.ProcessEnv} env
 * @returns {Promise<string>} the directory of the project to run
 */
async function createFromTemplate(template, work, version, env) {
  const root = join(work, template.name);
  const project = 'MyApp';
  await run('dotnet', ['new', ...template.args, '--empty', '--no-restore', '-n', project, '-o', root], { cwd: work, env });
  // A Web App with a client project has one folder per project; the others are the project itself.
  const host = template.client ? join(root, project) : root;
  const ui = template.client ? join(root, `${project}${template.client}`) : root;
  // Step 1. The client project carries the reference: its pages use the parts, and the server project references it.
  await run('dotnet', ['add', 'package', packageId, '--version', version], { cwd: ui, env });
  const setup = readSetup(readFileSync(join(work, 'packages', packageId.toLowerCase(), version.toLowerCase(), 'README.md'), 'utf8'));
  // Step 2, in the server project and in the client project.
  for (const directory of new Set([host, ui])) {
    const program = join(directory, 'Program.cs');
    const source = readFileSync(program, 'utf8');
    const create = /^var builder = .*;$/m.exec(source)?.[0];
    if (!create) throw new Error(`${program}: the template no longer declares \`builder\``);
    writeFileSync(program, source.replace(create, `${create}\n\n${setup.registration}`));
  }
  // Step 3.
  const imports = template.client ? join(ui, '_Imports.razor') : [join(ui, 'Components/_Imports.razor'), join(ui, '_Imports.razor')].find(existsSync);
  appendFileSync(/** @type {string} */ (imports), `\n${setup.using}\n`);
  // The README's example, as a page that also says when it is interactive.
  mkdirSync(join(ui, template.pages), { recursive: true });
  writeFileSync(join(ui, template.pages, 'Example.razor'), `@page "/example"\n${template.renderMode ? `@rendermode ${template.renderMode}\n` : ''}\n<output>@(RendererInfo.IsInteractive ? "interactive" : "prerendered")</output>\n\n${setup.example}`);
  await run('dotnet', ['build', host], { cwd: work, env });
  return host;
}

/** @param {string} logs @param {string[]} expected the applications whose errors a spec expects @returns {string[]} one message per logged error */
function serverErrors(logs, expected) {
  return readdirSync(logs)
    .filter((file) => !expected.includes(basename(file, '.log')))
    .flatMap((file) => {
      const lines = readFileSync(join(logs, file), 'utf8').split('\n');
      return lines.flatMap((line, index) => (/^(fail|crit): |^Unhandled exception/.test(line) ? [`${file}: ${lines.slice(index, index + 8).join('\n    ')}`] : []));
    });
}

/** @param {Record<string, string>} apps @param {string} folder @param {string} work @param {ReturnType<typeof parseArguments>} options */
async function test(apps, folder, work, options) {
  const report = join(work, 'playwright.json');
  const env = { ...process.env, IODINE_CONSUMER_APPS: JSON.stringify(apps), IODINE_CONSUMER_PACKAGE: folder, IODINE_CONSUMER_REPORT: report };
  const args = [join(repository, 'node_modules/@playwright/test/cli.js'), 'test', '-c', join(here, 'playwright.config.ts'), ...(options.quick ? ['--grep', '@quick'] : []), ...options.playwright];
  const code = await new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { cwd: repository, env, stdio: 'inherit' });
    stops.push(() => child.kill());
    child.on('error', reject);
    child.on('close', resolvePromise);
  });
  const problems = [];
  if (code !== 0) problems.push(`Playwright exited with ${code}`);
  const stats = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')).stats : { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  console.log(`\nTests: ${stats.expected} passed, ${stats.unexpected} failed, ${stats.flaky} flaky, ${stats.skipped} skipped`);
  if (stats.expected === 0) problems.push('no test ran');
  if (stats.skipped > 0) problems.push(`${stats.skipped} tests were skipped`);
  return problems;
}

async function main() {
  const options = parseArguments();
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'iodine-consumers-')));
  if (!relative(repository, work).startsWith('..')) throw new Error(`the work directory ${work} is inside the repository; set TMPDIR to a directory outside it`);
  const [feed, packages, logs] = ['feed', 'packages', 'logs'].map((name) => join(work, name));
  for (const directory of [feed, packages, logs]) mkdirSync(directory);
  console.log(`Work directory: ${work}`);

  // The servers run in process groups of their own, which a signal to this one does not reach.
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
    process.once(signal, () => {
      for (const stop of stops) stop();
      // A stopped build may still write for a moment.
      if (!options.keep) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      process.exit(130);
    });
  }

  let failed = true;
  try {
    const subject = await takePackage(options, feed);
    prepareDirectory(work, options.published !== '');
    cpSync(join(here, 'apps'), join(work, 'apps'), { recursive: true });
    // NUGET_PACKAGES isolates the packages folder: a copy of the same version in the user's own cannot stand in for this one.
    /** @type {NodeJS.ProcessEnv} */
    const env = { ...process.env, NUGET_PACKAGES: packages, IodineVersion: subject.version, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' };
    const publish = (/** @type {string} */ app, /** @type {string[]} */ ...args) =>
      run('dotnet', ['publish', join('apps', app), '-c', 'Release', '-o', join(work, 'out', app), ...args], { cwd: work, env });

    await timed('Publish the Web App (Server, WebAssembly, Auto, static)', () => publish('Web'));
    const folder = checkRestored(packages, subject, feed);
    await timed(`Publish the standalone WebAssembly application${options.aot ? ', compiled ahead of time' : ''}`, () => publish('Standalone', ...(options.aot ? ['-p:RunAOTCompilation=true'] : [])));
    checkPublished(folder, join(work, 'out/Web'), subject.version);

    // The same standalone application for a subfolder: a copy with its base address changed, as GitHub Pages needs.
    const standalone = join(work, 'out/Standalone/wwwroot');
    const subfolder = join(work, 'out/Subfolder');
    cpSync(standalone, subfolder, { recursive: true });
    const index = readFileSync(join(subfolder, 'index.html'), 'utf8');
    if (!index.includes('<base href="/" />')) throw new Error('index.html has no <base href="/" />');
    writeFileSync(join(subfolder, 'index.html'), index.replace('<base href="/" />', '<base href="/sub/folder/" />'));

    /** @type {Record<string, string>} */
    const apps = {};
    const web = (/** @type {string} */ name, /** @type {NodeJS.ProcessEnv} */ settings) =>
      startServer(name, ['Web.dll'], join(work, 'out/Web'), { ...env, ASPNETCORE_ENVIRONMENT: 'Production', ...settings }, logs);
    await timed('Start the published applications', async () => {
      apps['web'] = await web('web', {});
      apps['web-base-path'] = `${await web('web-base-path', { PathBase: '/app' })}app/`;
      // Development, where the exception page shows the developer the error itself.
      apps['web-unregistered'] = await web('web-unregistered', { WithoutIodineOnTheServer: 'true', ASPNETCORE_ENVIRONMENT: 'Development' });
      for (const [name, root, path] of [['standalone', standalone, '/'], ['standalone-subfolder', subfolder, '/sub/folder/']]) {
        const host = await serveStatic(root, path);
        stops.push(host.close);
        apps[name] = host.url;
      }
    });

    if (!options.quick) {
      await timed("Follow the README's quick start on the SDK's templates", async () => {
        for (const template of templates) {
          const project = await createFromTemplate(template, work, subject.version, env);
          apps[template.name] = await startServer(template.name, ['run', '--no-build', '--no-launch-profile'], project, { ...env, ASPNETCORE_ENVIRONMENT: 'Development' }, logs);
        }
      });
    }

    if (options.serve) {
      console.log(`\nexport IODINE_CONSUMER_APPS='${JSON.stringify(apps)}' IODINE_CONSUMER_PACKAGE='${folder}'\nRunning; Ctrl+C stops them.`);
      await new Promise(() => {});
    }

    const problems = [...addedFiles(folder), ...(await timed('Test', () => test(apps, folder, work, options)))];
    problems.push(...serverErrors(logs, ['web-unregistered']).map((error) => `a server logged an error: ${error}`));
    failed = problems.length > 0;
    const total = ((Date.now() - started) / 1000).toFixed(0);
    console.log(`\n${timings.map(({ label, seconds }) => `  ${seconds.toFixed(1).padStart(6)} s  ${label}`).join('\n')}\n  ${total.padStart(6)} s  in total`);
    if (failed) console.error(`\nFAILED:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
    else console.log(`\n${packageId} ${subject.version}: the consumer tests passed${options.quick ? ' (the quick subset)' : ''}`);
  } finally {
    for (const stop of stops) stop();
    if (options.keep || (failed && existsSync(join(work, 'apps')))) console.log(`Kept ${work} (the applications under apps/, the servers' output under logs/)`);
    else rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
});
