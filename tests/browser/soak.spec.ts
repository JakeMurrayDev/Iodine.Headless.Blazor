// L4 (ADR 06 §2): what the families leave in the page after hundreds of lives. The component tests pin the C# half
// (RemovedTreeTests); here the browser counts what only it can: the DOM nodes and event listeners it still holds after a
// garbage collection, and the marks the popup layer puts on the page outside its own elements.
import { expect, gotoFixture, readDiagnostics, splitMessages, stallModule, test, type Page } from './helpers';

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

// The page's answers to the calls C# makes, on Server: a number of them goes through and the others wait, so a title can act
// while the circuit waits for any one of them.
async function gateAnswers(page: Page) {
  let allowed = Infinity;
  let passed = 0;
  // Every call C# sends the page, and every answer the page gives, passed on or held.
  let calls = 0;
  let answered = 0;
  const count = (message: string | Buffer, name: string) => message.toString('latin1').split(name).length - 1;
  let send: (message: string | Buffer) => void = () => {};
  const waiting: (string | Buffer)[] = [];
  await page.routeWebSocket(/_blazor/, (socket) => {
    const server = socket.connectToServer();
    send = (message) => server.send(message);
    socket.onMessage((frame) => {
      // A busy page puts several answers in one frame, and the title acts after each of them.
      const isAnswer = (message: string | Buffer): boolean => message.toString('latin1').includes('EndInvokeJSFromDotNet');
      for (const message of typeof frame === 'string' || !isAnswer(frame) ? [frame] : splitMessages(frame)) {
        if (isAnswer(message)) {
          answered += 1;
          if (passed >= allowed) {
            waiting.push(message);
            continue;
          }
          passed += 1;
        }
        server.send(message);
      }
    });
    server.onMessage((message) => {
      calls += count(message, 'BeginInvokeJS');
      socket.send(message);
    });
  });
  return {
    passed: () => passed,
    running: () => calls - answered,
    waiting: () => waiting.length,
    limit: (answers: number) => {
      allowed = answers;
      passed = 0;
    },
    release: () => {
      allowed = Infinity;
      for (const message of waiting.splice(0)) {
        send(message);
      }
    },
  };
}

// A circuit that ended answers no press; one that answers has run everything the page sent before it.
async function ping(page: Page) {
  const pings = page.getByTestId('pings');
  const before = Number(await pings.textContent());
  await page.getByTestId('ping').click();
  await expect(pings).toHaveText(String(before + 1));
}

// Shows a tree, hides it once `answers` of its calls are answered, and then lets the others be answered. Returns whether the
// tree had no more calls than that.
async function hideAfter(page: Page, gate: Awaited<ReturnType<typeof gateAnswers>>, tree: string, answers: number): Promise<boolean> {
  gate.limit(answers);
  await page.getByTestId(tree).click();
  await expect(page.getByTestId(`${tree}-tree`)).toBeVisible();
  // An answer can make C# send the next call, which reaches the page before the answer to a press that followed it. The
  // page may answer that call after the press, though: a module's first import waits for the file.
  let seen = -1;
  while (gate.waiting() === 0 && gate.passed() !== seen) {
    seen = gate.passed();
    await ping(page);
    await expect.poll(() => gate.running()).toBe(0);
  }
  const all = gate.waiting() === 0;
  await page.getByTestId(tree).click();
  await expect(page.getByTestId(`${tree}-tree`)).toHaveCount(0);
  gate.release();
  await ping(page);
  await ping(page);
  return all;
}

test('port: repeated lives of every popup, composite and form control leave no node, listener or mark in the page', { tag: '@coverage' }, async ({ page, mode }) => {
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

test('port: controls removed after any one answer of the browser leave a working page', async ({ page, mode }) => {
  test.skip(mode !== 'server', 'only a circuit waits for the page: WebAssembly gets each answer before the next press');
  test.setTimeout(120_000);
  const gate = await gateAnswers(page);
  const container = await gotoFixture(page, mode, 'soak');
  let answers = 0;
  while (!(await hideAfter(page, gate, 'race', answers))) {
    answers += 1;
  }
  test.info().annotations.push({ type: 'answers', description: String(answers) });
  expect(answers).toBeGreaterThan(10);
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
});

// A Clear part has a behavior of its own and a transition, each with a module. Removed before either loaded, it has to let
// go of both at once: the one whose module arrives first would attach to an element that is gone.
test('port: a Clear part removed before its modules loaded leaves a working page', async ({ page, mode }) => {
  const combobox = await stallModule(page, 'combobox');
  const transitions = await stallModule(page, 'transitions');
  const container = await gotoFixture(page, mode, 'soak');
  await page.getByTestId('clear').click();
  await expect(page.getByTestId('clear-tree')).toBeVisible();
  await expect.poll(() => combobox.hits() > 0 && transitions.hits() > 0).toBe(true);
  await page.getByTestId('clear').click();
  await expect(page.getByTestId('clear-tree')).toHaveCount(0);

  const loaded = page.waitForResponse((response) => /\/js\/combobox(\.[0-9a-z]+)?\.js$/.test(response.url()));
  await combobox.release();
  await (await loaded).finished();
  // The module's import, the attach it lets C# send, and the page's answer to that: one press and its render each.
  for (let press = 0; press < 5; press++) {
    await ping(page);
  }
  await transitions.release();
  await ping(page);
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
});

// `Enabled` takes a part's element and leaves the part. What waits for a module then attaches to an element that is gone.
test('port: a control whose element went before its modules loaded leaves a working page, and works when it returns', async ({ page, mode }) => {
  const button = await stallModule(page, 'button');
  const container = await gotoFixture(page, mode, 'soak');
  await page.addStyleTag({ content: '[role=switch] { display: inline-block; min-width: 20px; min-height: 20px; }' });
  await page.getByTestId('race').click();
  const control = page.getByTestId('taken');
  await expect(control).toBeVisible();
  await expect.poll(() => button.hits()).toBeGreaterThan(0);
  await page.getByTestId('take').click();
  await expect(control).toHaveCount(0);

  const loaded = page.waitForResponse((response) => /\/js\/button(\.[0-9a-z]+)?\.js$/.test(response.url()));
  await button.release();
  await (await loaded).finished();
  for (let press = 0; press < 5; press++) {
    await ping(page);
  }
  await page.getByTestId('take').click();
  await control.focus();
  await page.keyboard.press('Space');
  await expect(control).toHaveAttribute('aria-checked', 'true');
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
});

// ADR 04 Amendments 2026-12-25, "the portal of the last press is held weakly": the module that notes the last press in a popup kept the popup,
// and with it the page it was removed with, until the next press.
test('port: a popup that goes with its page behind a press in it stays in no memory', { tag: '@coverage' }, async ({ page, mode }) => {
  await gotoFixture(page, mode, 'soak');
  await page.getByTestId('mount').click();
  await expect(page.locator('[data-fixture="soak"]')).toHaveAttribute('data-ready', '1');
  await open(page, 'popover');
  await page.getByTestId('popover-popup').click({ position: { x: 3, y: 3 } });
  await page.getByTestId('popover-popup').evaluate((popup) => {
    Object.assign(window, { portalRef: new WeakRef(popup.closest('[data-base-ui-portal]')!) });
  });

  // As a link the application follows by itself: no other press comes.
  await page.getByTestId('mount').dispatchEvent('click');
  await expect(page.getByTestId('popover-popup')).toHaveCount(0);
  await page.mouse.move(2, 2);

  await expect.poll(async () => {
    await held(page);
    return page.evaluate(() => (window as unknown as { portalRef: WeakRef<Element> }).portalRef.deref() === undefined);
  }).toBe(true);
});
