/// <reference types="node" />
// The two fixture hosts Playwright's webServers start (playwright.config.ts; ADR 06 §2 and Amendments 2026-12-12). This
// module holds only the addresses, so the config imports it without the test fixtures. IODINE_FIXTURE_PORT and
// IODINE_FIXTURE_PRODUCTION_PORT move them, so two checkouts of the repository can run L4 at once: outside CI the config
// reuses a host that already answers, which on a shared port would be the other checkout's.
const developmentPort = process.env.IODINE_FIXTURE_PORT ?? '5197';
const productionPort = process.env.IODINE_FIXTURE_PRODUCTION_PORT ?? '5198';

/** The Debug fixture host, development warnings on: the config's `baseURL`, which every spec but the production ones uses. */
export const DEVELOPMENT_HOST = `http://127.0.0.1:${developmentPort}`;

/** The fixture host published in Release, development warnings off (`productionTest`, helpers/production.ts). */
export const PRODUCTION_HOST = `http://127.0.0.1:${productionPort}`;

/**
 * Whether this run drives the published host alone (`IODINE_FIXTURE_RELEASE=1`; ADR 06 Amendments 2026-12-16): every title
 * without the `@development` tag then runs on the Release build of the library, which the package holds.
 */
export const RELEASE_RUN = !!process.env.IODINE_FIXTURE_RELEASE;
