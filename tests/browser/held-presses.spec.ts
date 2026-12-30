import type { Page } from '@playwright/test';
import { gotoAccessibility } from './accessibility.helpers';
import { delayCircuit, watchCircuit } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test, type RenderMode } from './helpers/test';
import { openScenario } from './scenarios.helpers';

// Several presses on a part whose value the page holds, on a page that renders all the time (ADR 05 Amendments 2026-12-25, "a request whose
// answer waits for a render"). In Base UI the page has rendered its value before the next press. Blazor Server holds the renders back while ten
// batches wait for the page's acknowledgement, so the next press started from the value before the last one: two items of a group pressed behind
// each other left one on.

/** The part, what is pressed (test ids), and what the part asks for with each press, the last of which the page holds in the end. */
type Row = [part: string, presses: string, asked: string];
const rows: Row[] = [
  ['toggle', 'a a a', 'True False True'],
  ['toggles', 'a b c', 'a a,b a,b,c'],
  ['toggles', 'a b a', 'a a,b b'],
  ['accordion', 'a b c', 'a a,b a,b,c'],
  ['collapsible', 'a a a', 'True False True'],
  ['tabs', 'b a', 'b a'],
  ['checkbox', 'a a a', 'True False True'],
  ['switch', 'a a a', 'True False True'],
  ['boxes', 'a b c', 'a a,b a,b,c'],
  ['radios', 'b a', 'b a'],
  ['menu', 'a b a', 'a a,b b'],
  ['select', 'a b c', 'a a,b a,b,c'],
  ['combobox', 'a b c', 'a a,b a,b,c'],
];

const popups = ['menu', 'select', 'combobox'];

async function press(page: Page, id: string): Promise<void> {
  // Where the control is: a click of Playwright's would wait until it stands still.
  const box = (await page.getByTestId(id).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function run(page: Page, mode: RenderMode, [part, presses, asked]: Row, delay: number): Promise<void> {
  const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
  await page.goto(`/${mode}/held-presses?part=${part}&busy=true`);
  const fixture = page.locator('[data-fixture="held-presses"][data-interactive="true"]');
  await expect(fixture).toBeAttached();
  // The person finds the page loaded, and an open list at rest.
  await page.waitForTimeout(700);
  if (popups.includes(part)) {
    await press(page, 'trigger');
    await expect(page.getByTestId('c')).toBeVisible();
    await page.waitForTimeout(500);
  }
  if (circuit !== null) {
    circuit.oneWayMs = delay;
    await page.waitForTimeout(4 * delay);
  }

  for (const id of presses.split(' ')) {
    await press(page, id);
    await page.waitForTimeout(40);
  }

  await expect.poll(() => recorded(fixture, 'data-asked')).toEqual(asked.split(' '));
  await expect(fixture).toHaveAttribute('data-held', asked.split(' ').at(-1)!);
}

for (const row of rows) {
  const [part, presses, asked] = row;
  // rc.2 took the wish of these two from what the input shows, so they pass there.
  const tag = part === 'checkbox' || part === 'switch' ? '@coverage' : '@coverage-wasm';
  test(`port: ${part}: ${presses} on a page that renders all the time asks for ${asked}`, { tag }, async ({ page, mode }) => {
    await run(page, mode, row, 200);
  });
}

// A text with a change callback and a binding renders twice for a letter. Where the first render takes the last of the ten batches and the
// second is held back, the first one still has the text from before the letter. The page wrote it over the letter, and a letter typed until
// the second render came joined the wrong text (ADR 04 Amendments 2026-12-30).
for (const part of ['autocomplete', 'text', 'filter']) {
  // The renders that wait for the page's acknowledgement as the letter comes: none on a quiet page.
  for (const [waiting, tag] of [[0, '@coverage'], [9, '@coverage-wasm']] as const) {
    test(`port: ${part}: a typed text keeps its letters with ${waiting} renders unacknowledged`, { tag }, async ({ page, mode }) => {
      const circuit = await watchCircuit(page);
      await page.goto(`/${mode}/held-presses?part=${part}`);
      const fixture = page.locator('[data-fixture="held-presses"][data-interactive="true"]');
      await expect(fixture).toBeAttached();
      const input = page.getByTestId('input');
      await expect(input).toHaveValue('a');
      // The filter's menu opens with the page: its input takes the focus and the key once it is shown.
      await expect(input).toBeVisible();
      await input.focus();
      await input.press('End');
      await expect.poll(() => input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(1);
      await page.waitForTimeout(500);
      if (waiting > 0) {
        circuit.holdAcknowledgements();
        for (let render = 0; render < waiting; render++) {
          await page.getByTestId('render').dispatchEvent('dblclick');
        }
        await expect(page.getByTestId('render')).toHaveText(String(waiting));
      }

      // C# has all the time it needs to answer the first letter.
      await page.keyboard.press('b');
      await page.waitForTimeout(400);
      await page.keyboard.press('c');
      await page.waitForTimeout(400);
      circuit.release();

      await expect(fixture).toHaveAttribute('data-held', 'abc');
      await page.waitForTimeout(300);
      await expect(input).toHaveValue('abc');
      expect(await recorded(fixture, 'data-asked')).toEqual(['ab', 'abc']);
    });
  }
}

// A press or a key right behind an Enter that chooses in a Combobox waits on Server until C# has answered, and is then made again (ADR 04 Amendments
// 2026-12-29, "a held press the person takes back" and "a held key released behind its run").
for (const [pace, delay] of [[15, 100], [40, 150]] as const) {
  const speed = `${pace} ms a key, ${delay} ms each way`;

  test(`port: a press behind a choice that the person takes back by sliding off a button does not press it: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/combobox-root-b?items=Bern|Oslo|Lima&form=true&behind=true`);
    const fixture = page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]');
    await expect(fixture).toBeAttached();
    await page.waitForTimeout(300);
    const box = (await page.getByTestId('empty').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.getByTestId('input').focus();
    if (circuit !== null) {
      circuit.oneWayMs = delay;
    }
    for (const key of ['l', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(pace);
    }

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 200, { steps: 3 });
    await page.mouse.up();

    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press']);
    await page.waitForTimeout(6 * delay);
    expect(await recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press']);
    // The button works still, and empties the value.
    await page.mouse.click(x, y);
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['Oslo:item-press', 'null:empty']);
  });

  // C# answers all of it within two seconds, so the longer one is let go once it has run.
  for (const held of pace === 15 ? [0, 2500] : [2500]) {
    test(`port: a click and a Space on a Checkbox behind a choice toggle it twice, the Space held for ${held} ms: ${speed}`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      // Tall enough for all of it: typing scrolls nothing away.
      await page.setViewportSize({ width: 1280, height: 3000 });
      await gotoAccessibility(page, mode, 'accessibility-fields');
      const region = page.getByRole('combobox', { name: 'Region' });
      await page.waitForTimeout(300);
      const terms = page.getByRole('checkbox').first();
      await terms.evaluate((box) => {
        const states: (string | null)[] = [];
        (window as unknown as { states: (string | null)[] }).states = states;
        // Each change, by the state before it: two can come in one task.
        new MutationObserver((records) => states.push(...records.map(({ oldValue }) => oldValue))).observe(box, { attributeFilter: ['aria-checked'], attributeOldValue: true });
      });
      const states = (): Promise<string[]> => page.evaluate(() => (window as unknown as { states: string[] }).states);
      const box = (await terms.boundingBox())!;
      await region.focus();
      if (circuit !== null) {
        circuit.oneWayMs = delay;
      }
      for (const key of ['e', 'ArrowDown', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(pace);
      }

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(pace);
      await page.keyboard.down('Space');
      await page.waitForTimeout(held);
      await page.keyboard.up('Space');

      await expect.poll(states).toEqual(['false', 'true']);
      await page.waitForTimeout(6 * delay);
      expect(await states()).toEqual(['false', 'true']);
      await expect(terms).toHaveAttribute('aria-checked', 'false');
    });
  }
}

// ADR 04 Amendments 2026-12-30, "a Select's trigger that is no native button, behind a choice": the Space opened the list as it ran again, still down,
// and its repeats chose the item with the focus.
for (const trigger of ['select', 'select-div']) {
  test(`port: a Space held down on ${trigger}, behind a choice and a press, opens the list and chooses nothing`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await openScenario(page, mode, 'scenario-keys');
    await page.waitForTimeout(700);
    // A button of the application's, right before the trigger.
    await page.evaluate((id) => {
      document.getElementById(id)!.insertAdjacentHTML('beforebegin', '<button type="button" id="own" style="position: fixed; top: 500px; left: 800px; width: 80px; height: 40px">Own</button>');
    }, trigger);
    await page.locator('#combobox').focus();
    if (circuit !== null) {
      circuit.oneWayMs = 100;
    }
    for (const key of ['l', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(15);
    }

    await page.mouse.click(840, 520);
    await page.keyboard.press('Tab');
    // Each `down` of a key that is down already is a repeat of it, as the keyboard makes them.
    const repeat = async (): Promise<void> => {
      await page.keyboard.down('Space');
      await page.waitForTimeout(30);
    };
    if (circuit !== null) {
      // The page runs the Space that waited while the person holds it. Without a wait the list opens as the Space comes up.
      await expect.poll(async () => (await repeat(), page.evaluate(() => document.activeElement?.getAttribute('role')))).toBe('option');
    }
    for (let more = 0; more < 20; more += 1) {
      await repeat();
    }
    await page.keyboard.up('Space');

    await expect(page.getByLabel('Opens')).toHaveText('+combobox -combobox +select');
    await page.waitForTimeout(600);
    await expect(page.getByLabel('Ran')).toHaveText('Berlin');
    await expect(page.getByLabel('Opens')).toHaveText('+combobox -combobox +select');
  });
}

// ADR 04 Amendments 2026-12-29, "what a held press cannot make again" and "a held press inside a shadow root". The controls are the page's own.
test.describe('what comes behind a choice made with Enter', () => {
  const AT = 'position: fixed; top: 500px; width: 100px; height: 40px; left:';
  /** Where the page puts each control: its middle. */
  const middles = { first: 100, second: 250, third: 400 };
  type Place = keyof typeof middles;
  const left = (place: Place): string => `style="${AT} ${middles[place] - 50}px"`;
  const press = (page: Page, place: Place): Promise<void> => page.mouse.click(middles[place], 520);
  /** What the page's controls heard, in order: the id, the event and its count. */
  const heard = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  /** The clicks on the native select left out: one is the press, and Chromium on Linux makes another for the Enter in its list. */
  const besidesSizeClicks = (event: string): boolean => !event.startsWith('size click ');

  /** A page with controls of its own, on which an Enter has just chosen in a Combobox: on Server the page waits for C#. */
  async function choose(page: Page, mode: RenderMode, html: string, { delay = 100, shadow = '' } = {}): Promise<() => Promise<string[]>> {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/combobox-root-b?items=Bern|Oslo|Lima&form=true&behind=true`);
    const fixture = page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]');
    await expect(fixture).toBeAttached();
    await page.evaluate(([light, inner]) => {
      document.body.insertAdjacentHTML('beforeend', `${light}<div id="host"></div>`);
      document.getElementById('host')!.attachShadow({ mode: 'open' }).innerHTML = inner!;
      const events: string[] = [];
      (window as unknown as { heard: string[] }).heard = events;
      for (const type of ['click', 'dblclick', 'change']) {
        document.addEventListener(type, (event) => {
          const { id } = event.composedPath()[0] as HTMLElement;
          if (id !== '' && !id.startsWith('base-ui')) {
            events.push(`${id} ${type}${type === 'change' ? '' : ` ${(event as MouseEvent).detail}`}`);
          }
        }, true);
      }
    }, [html, shadow]);
    await page.waitForTimeout(300);
    await page.getByTestId('input').focus();
    if (circuit !== null) {
      circuit.oneWayMs = delay;
    }
    for (const key of ['l', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(15);
    }
    return () => recorded(fixture, 'data-value-changes');
  }

  test('port: a button and a text field inside an open shadow root take a press and the text behind it', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const chosen = await choose(page, mode, '', { shadow: `<button type="button" id="inner" ${left('first')}>Inner</button><input id="field" ${left('second')}>` });

    await press(page, 'first');
    await press(page, 'second');
    await page.keyboard.press('x');

    await expect.poll(() => heard(page)).toEqual(['inner click 1', 'field click 1']);
    await expect(page.locator('#field')).toHaveValue('x');
    await expect(page.locator('#field')).toBeFocused();
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  test('port: a double click is one still', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const chosen = await choose(page, mode, `<button type="button" id="own" ${left('first')}>Own</button>`);

    await page.mouse.dblclick(middles.first, 520);

    await expect.poll(() => heard(page)).toEqual(['own click 1', 'own click 2', 'own dblclick 2']);
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  // The browser opens these for the person's own press alone. What is picked comes behind the button pressed before it.
  test('port: a native select opens at once behind a button, and what is picked in it stays', { tag: '@coverage-wasm' }, async ({ page, mode, browserName }) => {
    const chosen = await choose(page, mode, `<button type="button" id="reset" ${left('first')}>Reset</button><select id="size" ${left('second')}><option>a</option><option>b</option></select>`, { delay: 150 });
    const size = page.locator('#size');
    await page.evaluate(() => document.getElementById('reset')!.addEventListener('click', () => ((document.getElementById('size') as HTMLSelectElement).value = 'a')));

    await press(page, 'first');
    await press(page, 'second');
    await expect(size).toBeFocused();
    if (browserName !== 'firefox') {
      // Firefox says nothing of its list.
      expect(await size.evaluate((select) => select.matches(':open'))).toBe(true);
    }
    // The list finds the option by its letter in every engine. The Enter closes it: Chromium on Linux tells of the choice only then.
    await page.keyboard.press('b');
    await page.keyboard.press('Enter');

    await expect.poll(async () => (await heard(page)).filter(besidesSizeClicks)).toEqual(['reset click 1', 'size change']);
    expect((await heard(page))[0]).toBe(mode === 'server' ? 'size click 1' : 'reset click 1');
    await expect(size).toHaveValue('b');
    await expect(size).toBeFocused();
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  // ADR 04 Amendments 2026-12-30, "two picks around a second press": one value was kept for the select, and the second button undid it.
  test('port: a value picked in a native select behind a second button stays, and the one picked before that button is told before it', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const chosen = await choose(page, mode, `<button type="button" id="apply" ${left('first')}>Apply</button><select id="size" ${left('second')}><option>a</option><option>b</option><option>c</option></select><button type="button" id="reset" ${left('third')}>Reset</button>`, { delay: 250 });
    const size = page.locator('#size');
    await page.evaluate(() => document.getElementById('reset')!.addEventListener('click', () => ((document.getElementById('size') as HTMLSelectElement).value = 'a')));

    await press(page, 'first');
    await press(page, 'second');
    await page.keyboard.press('b');
    await page.keyboard.press('Enter');
    await expect(size).toHaveValue('b');
    await press(page, 'third');
    // Letters typed within a second are one word to the select.
    await page.waitForTimeout(1_100);
    await press(page, 'second');
    await page.keyboard.press('c');
    await page.keyboard.press('Enter');
    await expect(size).toHaveValue('c');

    await expect.poll(async () => (await heard(page)).filter(besidesSizeClicks), { timeout: 10_000 }).toEqual(['apply click 1', 'size change', 'reset click 1', 'size change']);
    await expect(size).toHaveValue('c');
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  test('port: a colour input opens at once behind a button', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const chosen = await choose(page, mode, `<button type="button" id="own" ${left('first')}>Own</button><input type="color" id="colour" ${left('second')}>`);

    await press(page, 'first');
    await press(page, 'second');

    await expect.poll(() => page.locator('#colour').evaluate((input) => input.matches(':open'))).toBe(true);
    await expect.poll(() => heard(page)).toEqual(mode === 'server' ? ['colour click 1', 'own click 1'] : ['own click 1', 'colour click 1']);
    await expect(page.locator('#colour')).toBeFocused();
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  test('port: a press slid from one row of a panel to another presses neither', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const chosen = await choose(page, mode, `<button type="button" id="own" ${left('first')}>Own</button>
      <div id="panel" tabindex="0" style="position: fixed; top: 500px; left: 200px; width: 250px; height: 40px"><div id="one" ${left('second')}>One</div><div id="two" ${left('third')}>Two</div></div>`);

    await press(page, 'first');
    await page.mouse.move(middles.second, 520);
    await page.mouse.down();
    await page.mouse.move(middles.third, 520, { steps: 3 });
    await page.mouse.up();

    // The browser clicks what is around both.
    await expect.poll(() => heard(page)).toEqual(['own click 1', 'panel click 1']);
    await expect.poll(chosen).toEqual(['Oslo:item-press']);
  });

  // Playwright sends these through Chromium's DevTools protocol alone.
  test.describe('Chromium', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'The DevTools protocol makes these events.');

    // A trusted click without a press. (Chromium makes a whole press for assistive technology.)
    test('port: an access key clicks its control at once behind a press', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await choose(page, mode, `<button type="button" id="own" ${left('first')}>Own</button><button type="button" id="keyed" accesskey="x" ${left('second')}>Keyed</button>`);
      const protocol = await page.context().newCDPSession(page);
      const key = { key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x', unmodifiedText: 'x', modifiers: process.platform === 'darwin' ? 3 : 1 };

      await press(page, 'first');
      await protocol.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
      await protocol.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });

      await expect.poll(async () => (await heard(page))[mode === 'server' ? 0 : 1]).toBe('keyed click 0');
      await expect(page.locator('#keyed')).toBeFocused();
    });

    test('port: a tap of a pen presses a button once', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const chosen = await choose(page, mode, `<button type="button" id="own" ${left('first')}>Own</button>`);
      const protocol = await page.context().newCDPSession(page);
      const pen = { x: middles.first, y: 520, button: 'left', clickCount: 1, pointerType: 'pen' } as const;

      await protocol.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...pen, buttons: 1 });
      await page.waitForTimeout(50);
      await protocol.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pen });

      await expect.poll(() => heard(page)).toEqual(['own click 1']);
      await page.waitForTimeout(600);
      expect(await heard(page)).toEqual(['own click 1']);
      await expect.poll(chosen).toEqual(['Oslo:item-press']);
    });
  });

  // An item of a menu clicks on the keydown of a Space, and the keyboard repeats one that is held down.
  test('port: a Space held down on the trigger of a menu opens it and runs nothing of it', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await openScenario(page, mode, 'scenario-keys');
    await page.waitForTimeout(500);
    await page.evaluate((style) => {
      document.body.insertAdjacentHTML('beforeend', `<button type="button" id="own" ${style}>To the menu</button>`);
      document.getElementById('own')!.addEventListener('click', () => document.getElementById('menu')!.focus());
    }, `style="position: fixed; top: 10px; left: 600px; width: 100px; height: 40px"`);
    const ran = page.getByLabel('Ran', { exact: true });
    const items = page.getByRole('menuitem', { name: 'One' });
    await page.locator('#combobox').focus();
    if (circuit !== null) {
      circuit.oneWayMs = 100;
    }
    for (const key of ['l', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(15);
    }

    await page.mouse.click(650, 30);
    for (let i = 0; i < 50; i += 1) {
      await page.keyboard.down('Space');
      await page.waitForTimeout(40);
    }
    await page.keyboard.up('Space');

    await expect(items).toBeVisible();
    await page.waitForTimeout(600);
    await expect(items).toBeVisible();
    await expect(ran).toHaveText('Berlin');
  });
});
