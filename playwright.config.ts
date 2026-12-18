/// <reference types="node" />
import { defineConfig } from '@playwright/test';
import { DEVELOPMENT_HOST, PRODUCTION_HOST as productionHost, RELEASE_RUN } from './tests/browser/helpers/hosts';
import type { RenderMode } from './tests/browser/helpers/test';
import { crossBrowserProjects } from './tests/browser/cross-browser';

type Options = { mode: RenderMode };

// L4 (ADR 06 §2 as amended 2026-10-20 and 2026-12-12, ADR 11 §2 and §4): two projects, one per render mode, against the
// fixture host started by `webServer`, built in Debug, and the same host published in Release (the production host,
// development warnings off) for the titles of `productionTest`. Readiness is each host's endpoint and the page markers;
// timeouts are ceilings. With IODINE_FIXTURE_RELEASE=1 every title but the `@development` ones runs on the production host
// alone, which serves the trimmed JavaScript entries and the fingerprinted files the package holds (Amendments 2026-12-16).
const inCi = !!process.env.CI;
const host = RELEASE_RUN ? productionHost : DEVELOPMENT_HOST;
const productionOut = 'artifacts/fixtures-production';

export default defineConfig<Options>({
  testDir: 'tests/browser',
  fullyParallel: true,
  ...(RELEASE_RUN ? { grepInvert: /@development/ } : {}),
  // ADR 11 §4: no retries in the gate, and enabling them anywhere still fails the run.
  retries: 0,
  failOnFlakyTests: true,
  forbidOnly: inCi,
  ...(inCi ? { workers: 2 } : {}),
  reporter: inCi ? [['blob'], ['github']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: host,
    // A failure keeps its trace, DOM snapshots included, on the gate and the nightly alike: tests/browser/helpers/test.ts
    // gives each test a trace of its own on the worker's shared context (ADR 11 Amendments 2026-11-04, issue 158).
    trace: 'retain-on-failure',
    // The host sets BASE_UI_ANIMATIONS_DISABLED by default (ADR 06 §2); the switch itself is the transitions module (M1).
  },
  webServer: [
    ...(RELEASE_RUN ? [] : [{
      command: 'dotnet run --project tests/Iodine.Headless.Blazor.Fixtures --no-launch-profile',
      url: `${host}/_fixture/ready`,
      reuseExistingServer: !inCi,
      timeout: Number(process.env.IODINE_WEBSERVER_TIMEOUT ?? 240_000),
      stdout: 'ignore' as const,
      stderr: 'pipe' as const,
      env: {
        ASPNETCORE_URLS: host,
        ASPNETCORE_ENVIRONMENT: 'Development',
        DOTNET_NOLOGO: '1',
      },
    }]),
    // The cross-browser suite has no title of `productionTest`, so its jobs do not pay for the publish.
    ...(process.env.IODINE_CROSS_BROWSER === 'suite' && !RELEASE_RUN ? [] : [{
      // The production host (ADR 06 Amendments 2026-12-12): the same project published in Release, so its development
      // warnings are off and the WebAssembly client is trimmed. Playwright starts the webServers one after the other, so
      // this publish follows the Debug build. A Release build rewrites the generated JavaScript in the library's and the
      // fixture client's `wwwroot/` (decision record 04 §4: one folder, cleaned per configuration), which the Debug host
      // serves from there; the two targets put the Debug output back before the published host starts (the published
      // host serves its own copies). The build's output goes to stderr, which Playwright shows on a failure.
      command: [
        `dotnet publish tests/Iodine.Headless.Blazor.Fixtures -c Release -o ${productionOut} -nologo -v q 1>&2`,
        'dotnet msbuild src/Iodine.Headless.Blazor -t:IodineBuildJs -p:Configuration=Debug -nologo -v:q 1>&2',
        'dotnet msbuild tests/Iodine.Headless.Blazor.Fixtures.Client -t:FixtureBuildJs -p:Configuration=Debug -nologo -v:q 1>&2',
        // The content root is the current directory, where the published `wwwroot/` and settings are.
        `cd ${productionOut}`,
        'dotnet Iodine.Headless.Blazor.Fixtures.dll',
      ].join(' && '),
      url: `${productionHost}/_fixture/ready`,
      reuseExistingServer: !inCi,
      // A cold Release publish (the library, the client's trim and compression) takes longer than the Debug build.
      timeout: Number(process.env.IODINE_PRODUCTION_WEBSERVER_TIMEOUT ?? 480_000),
      stdout: 'ignore' as const,
      stderr: 'pipe' as const,
      env: {
        ASPNETCORE_URLS: productionHost,
        ASPNETCORE_ENVIRONMENT: 'Production',
        DOTNET_NOLOGO: '1',
      },
    }]),
  ],
  projects: [
    {
      name: 'server',
      testIgnore: /wasm-warmup\.setup\.ts/,
      use: { mode: 'server' },
      expect: { timeout: 5_000 },
      timeout: 30_000,
    },
    {
      // Opens one WebAssembly page before the wasm project so the runtime download and the host's asset pipeline
      // are paid once per run, and so a broken WebAssembly boot fails fast with one message (ADR 06 §2).
      name: 'wasm-warmup',
      testMatch: /wasm-warmup\.setup\.ts/,
      use: { mode: 'wasm' },
      expect: { timeout: 60_000 },
      timeout: 120_000,
    },
    {
      name: 'wasm',
      dependencies: ['wasm-warmup'],
      testIgnore: /wasm-warmup\.setup\.ts/,
      use: { mode: 'wasm' },
      expect: { timeout: 15_000 },
      timeout: 60_000,
    },
    ...crossBrowserProjects(),
  ],
});
