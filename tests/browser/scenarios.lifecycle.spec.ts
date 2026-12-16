import type { Page } from '@playwright/test';
import { watchCircuit } from './helpers/circuit';
import { throttleCpu } from './helpers/cpu';
import { isScrollLocked } from './helpers/scrollLock';
import { expect, test } from './helpers/test';
import { expectNoLeftovers, expectNoProblems, globalListeners, openScenario, partsListen, sameOnRc2, scenarioDelays } from './scenarios.helpers';

// What a page goes through around the components: parts that come and go, renders that never stop, navigation, a slow start
// and a lost circuit.

test('200 mounts and removals leave nothing behind', async ({ page, mode }) => {
  const scenario = await openScenario(page, mode, 'scenario-churn', { query: '?animations=1&cycles=200' });
  await expect(page.getByRole('region', { name: 'Widget 1' })).toBeVisible();
  // One full use first, so what a module sets up once for the page is there before the count.
  await page.getByRole('button', { name: 'Settings 0' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Actions 0' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hide widgets' }).click();
  await expect(page.getByTestId('widgets')).toHaveCount(0);
  const before = await globalListeners(page);
  await page.getByRole('button', { name: 'Show widgets' }).click();
  await page.getByRole('button', { name: 'Run 200 cycles' }).click();
  await expect(page.getByRole('status', { name: 'Cycles done' })).toHaveText('200', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Hide widgets' })).toBeVisible();
  await expectNoLeftovers(page);
  for (let i = 0; i < 5; i++) {
    await page.getByRole('button', { name: 'Reload widgets' }).click();
  }
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('button', { name: 'Reverse widgets' }).click();
  await page.getByRole('button', { name: 'Remove widget' }).click();
  // Two widgets were there before these clicks too; their order says that the server has handled the last one.
  const widgets = page.getByRole('region', { name: /^Widget/ });
  await expect(widgets.first()).toHaveAccessibleName('Widget 1');
  await expect(widgets).toHaveCount(2);
  await page.getByRole('button', { name: 'Settings 0' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings of 0' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hide widgets' }).click();
  await expect(page.getByTestId('widgets')).toHaveCount(0);
  await expect.poll(() => globalListeners(page)).toEqual(before);
  await expectNoLeftovers(page);
  await expectNoProblems(page, scenario);
});

const textOf = (message: string | Buffer): string => (typeof message === 'string' ? message : message.toString('latin1'));

/** Waits until the live screen rendered five times more. */
async function rendersOften(page: Page): Promise<void> {
  const ticks = async (): Promise<number> => Number(await page.getByRole('status', { name: 'Ticks', includeHidden: true }).textContent());
  const before = await ticks();
  await expect.poll(ticks).toBeGreaterThan(before + 5);
}

for (const delay of scenarioDelays) {
  test.describe(`lifecycle, ${delay} ms one way`, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    test('the user works while a timer renders the page 20 times a second', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-live', { query: '?animations=1&interval=50', delay, impatient: true });
      if (mode === 'wasm') {
        await throttleCpu(page, 4);
      }
      const output = (name: string) => page.getByRole('status', { name });
      const note = page.getByRole('textbox', { name: 'Note' });
      await note.click();
      await page.keyboard.type('The quick brown fox jumps over the lazy dog', { delay: 25 });
      await expect(output('Note value')).toHaveText('The quick brown fox jumps over the lazy dog');
      await expect(note).toHaveValue('The quick brown fox jumps over the lazy dog');
      await page.keyboard.press('Home');
      await page.keyboard.type('>> ', { delay: 25 });
      await expect(output('Note value')).toHaveText('>> The quick brown fox jumps over the lazy dog');
      await expect(note).toHaveValue('>> The quick brown fox jumps over the lazy dog');

      const city = page.getByRole('combobox', { name: 'City' });
      await city.click();
      await page.keyboard.type('ber', { delay: 60 });
      await expect(page.getByRole('option')).toHaveText(['Berlin', 'Bergen', 'Bern']);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Bergen' })).toHaveAttribute('data-highlighted', '');
      await rendersOften(page);
      await expect(page.getByRole('option', { name: 'Bergen' })).toHaveAttribute('data-highlighted', '');
      await page.keyboard.press('Enter');
      await expect(output('City value')).toHaveText('Bergen');
      await expect(city).toHaveValue('Bergen');

      const thumb = page.locator('.sc-handle');
      const track = (await page.locator('.sc-slider').boundingBox())!;
      const box = (await thumb.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(track.x + track.width * 0.5, box.y + 5, { steps: 12 });
      await rendersOften(page);
      await page.mouse.move(track.x + track.width * 0.8, box.y + 5, { steps: 12 });
      await page.mouse.up();
      const slider = page.getByRole('slider', { name: 'Volume' });
      await expect(output('Volume value')).toHaveText('80');
      await expect(slider).toHaveValue('80');
      await slider.press('ArrowRight');
      await slider.press('ArrowRight');
      await slider.press('ArrowRight');
      await expect(output('Volume value')).toHaveText('83');
      await expect(slider).toHaveValue('83');

      await page.getByRole('button', { name: 'View' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Switch theme' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: 'Zoom', exact: true })).toBeFocused();
      await rendersOften(page);
      await expect(page.getByRole('menuitem', { name: 'Zoom', exact: true })).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: 'Zoom in' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(output('Zoom value')).toHaveText('out');
      await expect(page.getByRole('menu')).toHaveCount(0);

      await page.getByRole('button', { name: 'Details' }).click();
      const comment = page.getByRole('textbox', { name: 'Comment' });
      await expect(comment).toBeFocused();
      await page.keyboard.type('Still typing while it renders', { delay: 20 });
      await expect(comment).toHaveValue('Still typing while it renders');
      await rendersOften(page);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(output('Comment value')).toHaveText('Still typing while it renders');
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('theme, direction and language change inside an open menu', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-live', { query: '?animations=1&interval=0', delay, impatient: true });
      const menu = page.getByRole('menu').first();
      await page.getByRole('button', { name: 'View' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menuitem', { name: 'Switch theme' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(menu).toHaveClass(/sc-dark/);
      await expect(page.getByTestId('board')).toHaveClass(/sc-dark/);
      await expect(page.getByRole('menuitem', { name: 'Switch theme' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('board')).toHaveAttribute('dir', 'rtl');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: 'Zoom', exact: true })).toBeFocused();
      // The menu learns the new direction with the update that follows the page's render, a round trip later.
      await expect(async () => {
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByRole('menuitem', { name: 'Zoom in' })).toBeFocused({ timeout: 1_000 });
      }).toPass();
      const parent = (await menu.boundingBox())!;
      await expect.poll(async () => (await page.getByRole('menu').nth(1).boundingBox())!.x).toBeLessThan(parent.x + 10);
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: 'Zoom', exact: true })).toBeFocused();
      await expect(page.getByRole('menu')).toHaveCount(1);
      await page.keyboard.press('ArrowUp');
      await expect(page.getByRole('menuitem', { name: 'Switch language' })).toBeFocused();
      const price = page.locator('#price');
      await expect(price).toHaveValue('1,234.50');
      await page.keyboard.press('Enter');
      await expect(price).toHaveValue('1.234,50');
      await expect(page.getByRole('menuitem', { name: 'Switch language' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Einzelheiten' })).toBeVisible();
      await price.fill('12,5');
      await price.blur();
      await expect(page.getByRole('status', { name: 'Price value' })).toHaveText('12.5');
      await expect(price).toHaveValue('12,50');
      const slider = page.getByRole('slider', { name: 'Volume' });
      await slider.press('ArrowRight');
      await expect(page.getByRole('status', { name: 'Volume value' })).toHaveText('19');
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('navigation between interactive pages with a popup open', sameOnRc2(delay === 0 && 'wasm'), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-app', { path: `/scenario-app/${mode}/projects`, query: '?animations=1', delay });
      await page.getByRole('button', { name: 'Leave…' }).click();
      await page.getByRole('link', { name: 'Go to the settings' }).click();
      await expect(page.getByRole('heading', { name: 'Account settings' })).toBeVisible();
      await expectNoLeftovers(page);
      await page.goBack();
      await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
      await page.getByRole('button', { name: 'New project' }).click();
      await page.getByRole('dialog', { name: 'New project' }).getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Advanced…' }).click();
      await expect(page.getByRole('dialog', { name: 'Advanced settings' })).toBeVisible();
      await page.goForward();
      await expect(page.getByRole('heading', { name: 'Account settings' })).toBeVisible();
      await expectNoLeftovers(page);
      await page.getByRole('combobox', { name: 'Time zone' }).click();
      await expect(page.getByRole('option', { name: 'Lisbon' })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    // The app focuses the new page's heading (FocusOnNavigate), on Server a round trip after the page shows and after this press.
    test('a trigger pressed as soon as a navigation shows it opens its popup', sameOnRc2(delay === 0 && 'server'), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-app', { path: `/scenario-app/${mode}/projects`, query: '?animations=1', delay });
      // The page presses, so that no time of the test's own passes between the render and the press.
      await page.evaluate(() => {
        new MutationObserver((_, observer) => {
          const trigger = document.querySelector<HTMLElement>('[role="combobox"][aria-haspopup="listbox"]');
          if (trigger) {
            observer.disconnect();
            setTimeout(() => {
              trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              trigger.click();
            }, 20);
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
      await page.getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByRole('option', { name: 'Lisbon' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expectNoProblems(page, scenario);
    });

    test('a menu that navigates, and a toast that outlives its page', sameOnRc2(true), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-app', { path: `/scenario-app/${mode}/projects`, query: '?animations=1', delay });
      const project = page.getByRole('dialog', { name: 'New project' });
      for (const target of ['Settings page', 'Board page', 'Projects page']) {
        await page.getByRole('button', { name: 'Go to' }).click();
        await page.getByRole('menuitem', { name: target }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(target === 'Settings page' ? 'Account settings' : target === 'Board page' ? 'Live board' : 'Projects');
        await expect(page.getByRole('menu')).toHaveCount(0);
        await expectNoLeftovers(page);
      }
      await page.getByRole('button', { name: 'New project' }).click();
      await project.getByRole('textbox', { name: 'Name' }).fill('Mercury');
      await project.getByRole('button', { name: 'Create' }).click();
      await expect(page.getByText('Project created').first()).toBeVisible();
      await page.getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByRole('heading', { name: 'Account settings' })).toBeVisible();
      await expect(page.getByText('Project created').first()).toBeVisible();
      // Its action belongs to a page that is gone: pressing it closes the toast and nothing more.
      await page.getByRole('button', { name: 'New one' }).click();
      await expect(page.getByText('Project created')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });

    test('enhanced navigation between static pages with an island and its dialog open', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-island', { path: `/scenario-static/${mode}/sales`, query: '?animations=1', delay });
      await page.evaluate(() => { (window as unknown as { samePage: boolean }).samePage = true; });
      for (const topic of ['support', 'sales', 'support']) {
        await page.getByRole('textbox', { name: 'Search' }).fill(`for ${topic}`);
        await page.getByRole('button', { name: 'Contact us' }).click();
        await page.getByRole('textbox', { name: 'Message' }).fill('Hello');
        await expect.poll(() => isScrollLocked(page)).toBe(true);
        await page.getByRole('link', { name: 'Read the other page first' }).click();
        await expect(page.getByRole('heading', { name: topic, exact: true, includeHidden: true })).toHaveCount(1);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage), 'the navigation kept the page').toBe(true);
        await expectNoLeftovers(page);
      }
      await expectNoProblems(page, scenario);
    });

    for (const [name, trigger, role] of [['menu', 'button', 'menu'], ['select', 'combobox', 'listbox']] as const) {
      test(`a ${name} trigger pressed before its module arrives opens its popup once it does`, async ({ page, mode }) => {
        const held: (() => void)[] = [];
        let holding = true;
        await page.route(/\/_content\/Iodine\.Headless\.Blazor\/js\/interactions(\.[a-z0-9]+)?\.js$/, (route) => {
          if (!holding) {
            return route.continue();
          }
          held.push(() => void route.continue());
          return undefined;
        });
        const scenario = await openScenario(page, mode, 'scenario-live', { query: '?animations=1&interval=0', delay, impatient: true });
        const opener = page.getByRole(trigger, { name: name === 'menu' ? 'View' : 'Period' });
        await expect.poll(() => held.length).toBeGreaterThan(0);
        await opener.click();
        await expect(opener).toHaveAttribute('aria-expanded', 'false');
        holding = false;
        held.forEach((go) => go());
        await expect(page.getByRole(role)).toBeVisible();
        await expect.poll(() => page.getByRole(role).evaluate((popup) => popup.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.getByRole(role)).toBeHidden();
        await expect(opener).toBeFocused();
        await expectNoLeftovers(page);
        await expectNoProblems(page, scenario);
      });
    }

    test('Escape right after the press that opens a menu, a dialog and a popover closes them', sameOnRc2(delay === 0), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-live', { query: '?animations=1&interval=0', delay });
      for (const [name, role] of [['View', 'menu'], ['Details', 'dialog'], ['Legend', 'dialog']] as const) {
        const trigger = page.getByRole('button', { name });
        const popup = page.getByRole(role, { name });
        // The first open shows that the trigger listens; the second is the impatient one.
        await trigger.click();
        await expect(popup).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(popup).toHaveCount(0);
        // Before Server answers the press nothing is open yet, so the page has to show the open before the close counts.
        const opens = await trigger.evaluateHandle((element) => {
          const seen = { count: 0 };
          // A busy server sends the open's batch and the close's as one message, so the open is read from the value it left.
          new MutationObserver((records) => { seen.count += records.filter((record) => record.oldValue === 'true').length; }).observe(element, { attributeFilter: ['aria-expanded'], attributeOldValue: true });
          return seen;
        });
        await trigger.click();
        // A menu opens in the frame after its press, as Base UI's does; no person is faster than that.
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
        await page.keyboard.press('Escape');
        await expect.poll(() => opens.evaluate((seen) => seen.count)).toBe(1);
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(popup).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
      await expectNoLeftovers(page);
      await expectNoProblems(page, scenario);
    });
  });
}

test.describe('the circuit', () => {
  test.beforeEach(({ mode }) => test.skip(mode !== 'server', 'the circuit belongs to Server'));

  // Blazor stops rendering while ten batches wait for the page's acknowledgement, which is what 20 renders a second do on a
  // slow connection; the edits below reach C# then, and every one of them counts.
  test('edits made while the circuit holds its renders back are kept', async ({ page, mode }) => {
    const circuit = await watchCircuit(page);
    const scenario = await openScenario(page, mode, 'scenario-live', { query: '?animations=1&interval=50' });
    const note = page.getByRole('textbox', { name: 'Note' });
    const slider = page.getByRole('slider', { name: 'Volume' });
    const price = page.locator('#price');
    const output = (name: string) => page.getByRole('status', { name });
    const use = async (edit: () => Promise<void>): Promise<void> => {
      circuit.holdAcknowledgements();
      let ticks = '';
      // The backlog is full once the ticks stop.
      await expect.poll(async () => { const before = ticks; ticks = (await output('Ticks').textContent())!; return before === ticks; }, { intervals: [150] }).toBe(true);
      await edit();
      circuit.release();
    };
    await note.click();
    await use(() => page.keyboard.type('every letter', { delay: 10 }));
    await expect(output('Note value')).toHaveText('every letter');
    await expect(note).toHaveValue('every letter');
    await slider.focus();
    await use(async () => {
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowRight');
      }
    });
    await expect(output('Volume value')).toHaveText('24');
    await expect(slider).toHaveValue('24');
    await price.focus();
    await use(async () => {
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('ArrowUp');
      }
    });
    await expect(output('Price value')).toHaveText('1237.5');
    await expect(price).toHaveValue('1,237.50');
    await expectNoProblems(page, scenario);
  });

  // A connection that stalls between an edit and the click on Send: C# runs both before its next render. What the validators
  // saw and what was sent are the same values, with the edit. One edit a page: one that waits for a render holds the form too.
  const unedited = { amount: '1', express: 'False', gift: 'False', note: '', size: 'small', tip: '5', wrap: 'none' };
  const edits: [edited: Partial<typeof unedited>, edit: (page: Page) => Promise<void>, same?: boolean][] = [
    [{ note: 'fragile' }, async (page) => { await page.getByRole('textbox', { name: 'Note' }).click(); await page.keyboard.type('fragile', { delay: 10 }); }, true],
    [{ gift: 'True' }, (page) => page.getByRole('checkbox', { name: 'Gift' }).click()],
    [{ express: 'True' }, (page) => page.getByRole('switch', { name: 'Express' }).click()],
    [{ size: 'large' }, (page) => page.getByRole('radio', { name: 'large' }).click()],
    [{ wrap: 'ribbon' }, (page) => page.getByRole('combobox', { name: 'Wrap' }).press('r')],
    [{ tip: '6' }, (page) => page.getByRole('slider', { name: 'Tip' }).press('ArrowRight')],
    [{ amount: '2' }, (page) => page.getByRole('textbox', { name: 'Amount' }).press('ArrowUp'), true],
  ];
  for (const [edited, edit, same = false] of edits) {
    test(`an edit of "${Object.keys(edited)[0]}" sent while the circuit holds its renders back is checked and sent`, sameOnRc2(same), async ({ page, mode }) => {
      const circuit = await watchCircuit(page);
      const scenario = await openScenario(page, mode, 'scenario-order', { query: '?animations=1&interval=50' });
      const output = (name: string) => page.getByRole('status', { name });
      // The closed Select's list, which its typeahead reads, mounts with the focus.
      await page.getByRole('combobox', { name: 'Wrap' }).focus();
      await partsListen(page, 0);
      circuit.holdAcknowledgements();
      let ticks = '';
      // The backlog is full once the ticks stop.
      await expect.poll(async () => { const before = ticks; ticks = (await output('Ticks').textContent())!; return before === ticks; }, { intervals: [150] }).toBe(true);
      await edit(page);
      await page.getByRole('button', { name: 'Send' }).click();
      // C# has done all it does before a render once the circuit is quiet.
      let messages = -1;
      await expect.poll(() => { const before = messages; messages = circuit.received(() => true); return before === messages; }, { intervals: [250] }).toBe(true);
      await expect(output('Sent')).toHaveText('');
      circuit.release();
      const values = Object.entries({ ...unedited, ...edited }).map(([name, value]) => `${name}=${value}`).join(' ');
      await expect(output('Sent')).toHaveText(values);
      await expect(output('Checked')).toHaveText(values);
      await expectNoProblems(page, scenario);
    });
  }

  // The focus mounts a Select's closed list, whose order tells C# the selected index. Here that report travels longer than the
  // key that opens the list, and reaches C# while the open waits for its render.
  test('a select whose list reports its order after the opening key still starts from its selected item', async ({ page, mode }) => {
    let order: string | Buffer | undefined;
    let opened = false;
    let answered = false;
    let release = (): void => {};
    await page.routeWebSocket(/_blazor/, (socket) => {
      const server = socket.connectToServer();
      let acknowledgements: (string | Buffer)[] | undefined;
      release = () => {
        acknowledgements?.forEach((message) => server.send(message));
        acknowledgements = undefined;
      };
      socket.onMessage((message) => {
        const text = textOf(message);
        if (!opened && text.includes('OnItemsChange')) {
          order = message;
          return;
        }
        if (acknowledgements && text.includes('OnRenderCompleted')) {
          acknowledgements.push(message);
          return;
        }
        server.send(message);
        if (!opened && order && /OnListOpenRequest|OnPress/.test(text)) {
          opened = true;
          acknowledgements = [];
          server.send(order);
        }
      });
      server.onMessage((message) => {
        answered ||= /orderApplied[^,]*true/.test(textOf(message));
        socket.send(message);
      });
    });
    const scenario = await openScenario(page, mode, 'scenario-pace', { query: '?animations=1' });
    const office = page.getByRole('combobox', { name: 'Office' });
    await office.focus();
    await expect.poll(() => order !== undefined).toBe(true);
    await page.keyboard.press('Enter');
    await expect.poll(() => answered).toBe(true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    release();
    await expect(page.getByLabel('Office value')).toHaveText('Lima');
    await expect(office).toHaveAttribute('aria-expanded', 'false');
    await expectNoProblems(page, scenario);
  });

  test('reconnects to the same circuit with a dialog open and a form half filled', sameOnRc2(true), async ({ page, mode }) => {
    const sockets: { close: () => void }[] = [];
    await page.routeWebSocket(/_blazor/, (socket) => {
      const server = socket.connectToServer();
      sockets.push({ close: () => { void socket.close({ code: 1006 }).catch(() => socket.close()); void server.close(); } });
    });
    const scenario = await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1' });
    await page.getByRole('button', { name: 'New project' }).click();
    const project = page.getByRole('dialog', { name: 'New project' });
    const name = project.getByRole('textbox', { name: 'Name' });
    await name.fill('Apollo');
    await project.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Advanced…' }).click();
    const advanced = page.getByRole('dialog', { name: 'Advanced settings' });
    const key = advanced.getByRole('textbox', { name: 'Key' });
    await key.fill('AP');
    // Blazor sends the renders a closed connection lost again, but not the calls to JavaScript: a part that attaches at that
    // moment never hears of it. The dialog is open and attached here.
    await partsListen(page, 0);
    sockets.at(-1)!.close();
    await expect.poll(() => sockets.length, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(page.locator('#components-reconnect-modal')).toBeHidden({ timeout: 15_000 });
    await expect(key).toBeFocused();
    await expect(advanced).toBeVisible();
    await expect(key).toHaveValue('AP');
    await key.press('End');
    await page.keyboard.type('OLLO');
    await page.keyboard.press('Escape');
    await expect(advanced).toBeHidden();
    await expect(project).toBeVisible();
    await expect(name).toHaveValue('Apollo');
    expect(await isScrollLocked(page)).toBe(true);
    await project.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Apollo, normal, no owner').first()).toBeVisible();
    await expectNoLeftovers(page);
    // The loss itself is all the page reported.
    expect(scenario.problems.filter((problem) => !/Connection disconnected|not in the 'Connected' State|WebSocket is already in CLOSING or CLOSED state/.test(problem))).toEqual([]);
  });

  test('a page that resumes in a new circuit starts without the old one\'s dialog, scroll lock and inert page', async ({ page, mode }) => {
    await openScenario(page, mode, 'scenario-overlays', { query: '?animations=1' });
    const opener = page.getByRole('button', { name: 'New project' });
    const project = page.getByRole('dialog', { name: 'New project' });
    const blazor = (call: 'pauseCircuit' | 'resumeCircuit'): Promise<boolean> =>
      page.evaluate((name) => (window as unknown as { Blazor: Record<string, () => Promise<boolean>> }).Blazor[name]!(), call);
    await opener.click();
    await expect(project.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await expect.poll(() => isScrollLocked(page)).toBe(true);
    expect(await blazor('pauseCircuit')).toBe(true);
    expect(await blazor('resumeCircuit')).toBe(true);
    // The old dialog is gone from the page; the template's own reconnect dialog stays, closed.
    await expect(page.locator('.sc-dialog')).toHaveCount(0);
    await expectNoLeftovers(page);
    await opener.click();
    await expect(project.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(project).toHaveCount(0);
    await expectNoLeftovers(page);
  });
});
