/// <reference types="node" />
import { defineConfig } from '@playwright/test';
import type { RenderMode } from '../browser/helpers/test';
import { DEVELOPMENT_HOST } from '../browser/helpers/hosts';

// The comparison of Server with WebAssembly (CONTEXT.md). Started by run.mjs, never by CI.
const host = process.env.COMPARISON_HOST ?? DEVELOPMENT_HOST;

export default defineConfig<{ mode: RenderMode }>({
  testDir: '.',
  testMatch: 'comparison.spec.ts',
  fullyParallel: true,
  retries: 0,
  reporter: [['line']],
  outputDir: `${process.env.COMPARISON_OUT}/test-results`,
  // A cell runs all its speeds and repeats in one test, so the time is the list's and not a title's.
  timeout: 3_600_000,
  // A page without the element a cell starts from is a run that failed, and says so.
  use: { baseURL: host, trace: 'off', actionTimeout: 10_000 },
  ...(process.env.COMPARISON_HOST
    ? {}
    : {
        webServer: {
          command: 'dotnet run --project ../Iodine.Headless.Blazor.Fixtures --no-launch-profile',
          url: `${host}/_fixture/ready`,
          reuseExistingServer: true,
          timeout: 240_000,
          stdout: 'ignore' as const,
          stderr: 'pipe' as const,
          env: { ASPNETCORE_URLS: host, ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_NOLOGO: '1' },
        },
      }),
  projects: [
    { name: 'server', use: { mode: 'server' } },
    { name: 'wasm', use: { mode: 'wasm' } },
  ],
});
