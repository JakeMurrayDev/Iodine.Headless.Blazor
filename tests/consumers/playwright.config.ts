/// <reference types="node" />
import { defineConfig } from '@playwright/test';

// The consumer tests (CONTEXT.md): run.mjs starts the published applications and passes their addresses; this configuration
// starts nothing itself, so it can only test what the driver built from the package.
if (!process.env.IODINE_CONSUMER_APPS) {
  throw new Error('IODINE_CONSUMER_APPS is not set: run `node tests/consumers/run.mjs`, which builds and starts the applications.');
}

const inCi = !!process.env.CI;

export default defineConfig({
  testDir: 'specs',
  outputDir: '../../artifacts/consumers/test-results',
  fullyParallel: true,
  retries: 0,
  failOnFlakyTests: true,
  forbidOnly: inCi,
  ...(inCi ? { workers: 4 } : {}),
  // The driver reads the JSON report's counts: a run in which no test ran fails.
  reporter: [['list'], ...(inCi ? ([['github']] as const) : []), ['json', { outputFile: process.env.IODINE_CONSUMER_REPORT ?? '../../artifacts/consumers/playwright.json' }]],
  use: { trace: 'retain-on-failure' },
  // Ceilings, not waits: a WebAssembly page downloads and starts the runtime in every test's own context.
  timeout: 60_000,
  expect: { timeout: 15_000 },
});
