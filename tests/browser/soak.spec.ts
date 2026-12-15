// L4 (ADR 06 §2): what the families leave in the page after hundreds of lives. The component tests pin the C# half
// (RemovedTreeTests); here the browser counts what only it can: the DOM nodes and event listeners it still holds after a
// garbage collection, and the marks the popup layer puts on the page outside its own elements.
import { expect, gotoFixture, readDiagnostics, stallModule, test, type Page } from './helpers';

const FAMILIES = ['dialog', 'alert', 'drawer', 'popover', 'menu', 'menubar', 'navigation', 'select', 'combobox', 'tooltip'] as const;

// The first lives load the modules and fill the browser's and Blazor's own pools.
const WARM_UP = 3;
const LIVES = 10;

interface Held {
  nodes: number;
  listeners: number;
}

async function held(page: Page): Promise<Held> {
  const cdp = await page.context().newCDPSession(page);
  try {
    // The second collection takes what the first one's finalization callbacks released.
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const counters = await cdp.send('Memory.getDOMCounters');
    return { nodes: counters.nodes, listeners: counters.jsEventListeners };
  } finally {
    await cdp.detach();
  }
}

// What the scroll lock, the focus manager, the portals and the modules' styles put outside the popups' own elements.
function marks(page: Page) {
  return page.evaluate(() => ({
    hidden: document.querySelectorAll('[inert], [aria-hidden="true"], [data-base-ui-inert]').length,
    bodyChildren: document.body.children.length,
    styles: document.querySelectorAll('style').length,
    html: document.documentElement.getAttribute('style') ?? '',
    body: document.body.getAttribute('style') ?? '',
  }));
}

async function open(page: Page, family: string) {
  const trigger = page.getByTestId(family);
  await (family === 'tooltip' ? trigger.hover() : trigger.click());
  await expect(page.getByTestId(`${family}-popup`)).toBeVisible();
}

// One life: every popup opens and closes, and the one left open goes with the whole tree.
async function live(page: Page, life: number) {
  const fixture = page.locator('[data-fixture="soak"]');
  await page.getByTestId('mount').click();
  await expect(fixture).toHaveAttribute('data-ready', String(life + 1));
  const last = FAMILIES[life % FAMILIES.length]!;
  for (const family of FAMILIES) {
    if (family !== last) {
      await open(page, family);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(`${family}-popup`)).toBeHidden();
    }
  }
  await open(page, last);
  if (last === 'dialog') {
    await open(page, 'nested');
  }
  // A modal popup covers the button, as it would a link a script follows.
  await page.getByTestId('mount').dispatchEvent('click');
  await expect(fixture).toHaveAttribute('data-mounted', 'false');
  await expect(page.locator('[data-testid$="-popup"]')).toHaveCount(0);
}

test('port: repeated lives of every popup, composite and form control leave no node, listener or mark in the page', async ({ page, mode }) => {
  test.setTimeout(120_000);
  const container = await gotoFixture(page, mode, 'soak');
  const clean = await marks(page);
  let life = 0;
  while (life < WARM_UP) {
    await live(page, life++);
  }
  await expect.poll(() => marks(page)).toEqual(clean);
  const before = await held(page);

  while (life < WARM_UP + LIVES) {
    await live(page, life++);
  }

  await expect.poll(() => marks(page)).toEqual(clean);
  // Less than one per life: whatever a life leaked would be here LIVES times.
  await expect.poll(async () => (await held(page)).listeners - before.listeners).toBeLessThan(LIVES);
  await expect.poll(async () => (await held(page)).nodes - before.nodes).toBeLessThan(LIVES);
  const after = await held(page);
  test.info().annotations.push({ type: 'held', description: JSON.stringify({ before, after, lives: LIVES }) });
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
});

test('port: controls removed while the browser still loads their modules leave a working page', async ({ page, mode }) => {
  const stalls = [await stallModule(page, 'button'), await stallModule(page, 'composite')];
  const container = await gotoFixture(page, mode, 'soak');
  await page.getByTestId('race').click();
  await expect(page.getByTestId('race-tree')).toBeVisible();
  await expect.poll(() => stalls.every((stall) => stall.hits() > 0)).toBe(true);
  await page.getByTestId('race').click();
  await expect(page.getByTestId('race-tree')).toHaveCount(0);

  for (const stall of stalls) {
    await stall.release();
  }

  // The modules' attaches run before this press reaches C#; an exception of theirs ends a Server circuit, which then
  // answers no press.
  for (let press = 1; press <= 3; press++) {
    await page.getByTestId('ping').click();
    await expect(page.getByTestId('pings')).toHaveText(String(press));
  }
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
});
