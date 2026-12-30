import { delayCircuitMessages, holdCircuit, type Page } from './helpers';
import { expect, test } from './helpers/test';
import { expectNoProblems, openScenario, popupScripts, sameOnRc2 } from './scenarios.helpers';

// The first keys a person presses on every list a keyboard opens, at a fixed pace that never waits for the page. In Base UI
// each key meets the open list of the one before it; on Server the open takes several round trips, and a key that met the
// page half open closed the list again, was lost, or ran another item. Each row has to end as it does on WebAssembly.

type List = 'menu' | 'menu-div' | 'menu-handle' | 'select' | 'select-div' | 'combobox' | 'combobox-auto' | 'autocomplete' | 'chips' | 'select-several' | 'combobox-refuses' | 'menu-refuses' | 'file' | 'edit';
type Ending = {
  /** What ran or was chosen, in order. */
  ran?: string | RegExp;
  /**
   * What WebAssembly runs where that depends on when a key comes, as it does in Base UI: a key during the exit animation of
   * a list meets that list. Server holds the keys until the list has gone, so it ends as `ran` says.
   */
  wasm?: RegExp;
  /** The keys end on an open list: the first one still, one they opened again, or one they opened again more than once. */
  open?: 'still' | 'again' | 'reopened';
  /** The last key runs in a list they opened again: at 300 ms one way that takes more round trips than one assertion waits. */
  twice?: true;
  /** That list has no items, and the page hides it. */
  hidden?: true;
  /** What the input shows. */
  text?: string;
  /**
   * The element with the focus; the list's own trigger when left out. `null` where two menus of a bar close within a round
   * trip: each returns the focus, and either can be last.
   */
  focus?: string | null;
};

// `-div` is the same list on a trigger that is no native button, `-auto` the same one with AutoHighlight, and `file` and
// `edit` the two menus of a bar. The menu's items are One, Two and More, a submenu with Deep and Deeper; the select has Bern
// selected, its third city. `chips` and `select-several` take several values. The application refuses the open a typed text
// asks `combobox-refuses` for, and the one a press asks `menu-refuses` for.
// The last column is rc.2 (`f94dd56f`): the cells, `pace/delay`, where the keys ended otherwise there, on Server. It passes every
// other cell, so the release changed the cells named.
const LATE = ['15/100', '120/100', '120/300'];
// With a delay of 100 ms the open had come by the second key.
const LATEST = ['15/100', '120/300'];
// And the cell without a delay, on both render modes, or on Server alone.
const EVERY = ['120/0', ...LATE];
const EVERY_ON_SERVER = ['120/0 server', ...LATE];
const OPENS = { still: /^\+[a-z]+$/, again: /^\+[a-z]+ -[a-z]+ \+[a-z]+$/, reopened: /^\+[a-z]+( -[a-z]+ \+[a-z]+){2,}$/, closed: /^\+[a-z]+ (.* )?-[a-z]+$/ };
// The list opened, closed and opened again, whatever came after.
const OPENED_TWICE = /^\+[a-z]+ -[a-z]+ \+[a-z]+/;
const rows: [List, string, Ending, string[]][] = [
  ['menu', 'Space Space', { ran: 'one' }, LATE],
  ['menu', 'Enter t Enter', { ran: 'two' }, LATE],
  ['menu', 'ArrowUp Enter ArrowDown Enter', { ran: 'deeper' }, LATE],
  ['menu', 'Enter m ArrowRight ArrowDown Enter', { ran: 'deeper' }, LATE],
  ['menu', 'Enter ArrowUp ArrowRight ArrowLeft ArrowUp Enter', { ran: 'two' }, LATE],
  ['menu', 'Enter ArrowDown Tab', { focus: 'select' }, LATE],
  ['menu', 'ArrowDown Shift+Tab', {}, LATE],
  ['menu-div', 'Space Space', { ran: 'one' }, LATE],
  ['menu-div', 'ArrowUp Enter ArrowDown Enter', { ran: 'deeper' }, LATE],
  ['select', 'Enter ArrowDown Enter', { ran: 'Lima' }, LATE],
  ['select', 'Space l i s Enter', { ran: 'Lisbon' }, LATE],
  ['select', 'ArrowUp End ArrowUp Enter', { ran: 'Manila' }, LATE],
  ['select', 'Enter Tab', { focus: 'menu-div' }, LATE],
  ['select', 'Space Shift+Tab', {}, LATE],
  ['select-div', 'Space ArrowDown Space', { ran: 'Lima' }, LATE],
  ['combobox', 'b e r ArrowDown Enter', { ran: 'Berlin', text: 'Berlin' }, LATE],
  ['combobox', 'l i ArrowDown ArrowDown Enter', { ran: 'Lima', text: 'Lima' }, LATE],
  ['combobox', 'b ArrowDown e ArrowDown ArrowDown Enter', { ran: 'Bergen', text: 'Bergen' }, LATEST],
  ['combobox', 'b e Tab', { focus: 'autocomplete' }, LATEST],
  // The page hides a list without items, so no batch shows it.
  ['combobox', 'z z Enter', { text: '' }, LATEST],
  ['autocomplete', 'z z Enter', { text: 'zz' }, LATEST],
  // An Enter without a highlight closes the list, and the arrow after it opens the list again. Pressed before the popup has
  // gone, it finds the list as the query left it, without a highlight; afterwards the whole list, on its first item.
  ['combobox', 'm Enter ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'l Enter ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'b Enter ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'b e r Enter ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'm a n Enter ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'b Enter ArrowDown ArrowDown', { open: 'again' }, LATE],
  ['combobox', 'm Enter ArrowDown Enter', { ran: /^(Berlin)?$/ }, LATE],
  ['combobox', 'ArrowDown Enter ArrowDown Enter', { ran: 'Berlin Berlin', text: 'Berlin' }, LATE],
  ['autocomplete', 'm a n Enter ArrowDown', { open: 'again', text: 'man' }, LATE],
  ['autocomplete', 'b Enter ArrowDown', { open: 'again', text: 'b' }, LATE],
  ['chips', 'b Enter ArrowDown', { open: 'again' }, LATE],
  ['chips', 'l Enter ArrowDown', { open: 'again' }, LATE],
  // A letter after an Enter is the next query, not the one the Enter chooses from.
  ['combobox', 'b ArrowDown Enter x', { ran: 'Berlin', open: 'again', hidden: true, text: 'Berlinx' }, LATE],
  ['autocomplete', 'b Enter x Tab', { text: 'bx', focus: 'combobox-auto' }, LATEST],
  ['chips', 'b ArrowDown Enter m ArrowDown Enter p ArrowDown Enter', { ran: 'Berlin Berlin+Lima Berlin+Lima+Paris', text: '' }, LATE],
  ['combobox-auto', 'l ArrowDown Enter', { ran: 'Lima', text: 'Lima' }, LATE],
  ['autocomplete', 'b e r ArrowDown Enter', { text: 'Berlin' }, LATE],
  ['file', 'Enter ArrowDown Enter', { ran: 'open' }, LATE],
  ['file', 'Enter ArrowRight ArrowDown Enter', { ran: 'undo', focus: 'edit' }, LATE],
  ['edit', 'Enter ArrowLeft ArrowDown Enter', { ran: 'new', focus: 'file' }, LATE],
  ['file', 'Enter Escape ArrowRight Enter Enter', { ran: 'undo', focus: null, twice: true }, LATE],
  ['select-several', 'Enter p Enter', { ran: 'Bern+Paris', open: 'still' }, LATE],
  // The arrow asks the closed list for an open the application allows.
  ['combobox-refuses', 'b ArrowDown ArrowDown Enter', { ran: 'Berlin', text: 'Berlin' }, LATE],
  ['menu-refuses', 'Enter ArrowDown Enter', { ran: 'one' }, LATE],
  // A Tab after the Enter that chooses: the item runs first. A modal list that has not gone yet leaves the focus on the page.
  ['menu', 'Enter ArrowDown Enter Tab', { ran: 'two', focus: null }, LATE],
  ['menu', 'Enter ArrowDown Enter Shift+Tab', { ran: 'two', focus: null }, LATE],
  ['select', 'Enter ArrowDown Enter Tab', { ran: 'Lima', focus: null }, LATE],
  ['select', 'Enter ArrowDown Enter Shift+Tab', { ran: 'Lima', focus: null }, LATE],
  ['select-several', 'Enter p Enter Tab', { ran: 'Bern+Paris', focus: null }, LATE],
  ['file', 'Enter ArrowDown Enter Tab', { ran: 'open', focus: null }, LATE],
  ['combobox', 'ArrowDown Enter Tab', { ran: 'Berlin', text: 'Berlin', focus: 'autocomplete' }, LATE],
  ['combobox', 'b ArrowDown Enter Tab', { ran: 'Berlin', text: 'Berlin', focus: 'autocomplete' }, LATE],
  // The text the Enter chose comes after the select-all, and the letters replace all of it.
  ['combobox-auto', 'b Enter ControlOrMeta+a p a Enter', { ran: 'Berlin Paris', text: 'Paris' }, LATE],
  // Issues 540 and 542: the keys after an Escape meet the closed list, which opens again from its selected item. Base UI 1.9.0
  // gives the first arrow to the closing list at 120 ms a key and ends on Bern (12 of 12 runs, 2026-12-20,
  // artifacts/release-readiness/probes/baseui-select-1.9.0); WebAssembly does either, by when the key comes.
  ['select', 'Enter ArrowDown Escape ArrowDown ArrowDown Enter', { ran: 'Lima', wasm: /^(Lima|Bern)$/ }, EVERY_ON_SERVER],
  // A key during the exit of the list a choice closed meets that list in Base UI too: the Enter that opens the list again, and
  // the letter that a closed Combobox types after the text its value gives back. The Enter is lost then: the arrow behind it
  // opens the list on Lima, and the last Enter chooses Lima again. Base UI 1.9.0 ends so in 11 of 12 runs at 120 ms a key,
  // its focus on the closing list until the exit ends (SelectPopup.tsx:482); there the Enter in the exit chooses Lima once
  // more as well (2026-12-20, artifacts/release-readiness/probes/baseui-select-1.9.0).
  ['select', 'Enter ArrowDown Enter Enter ArrowDown Enter', { ran: /^Lima( Lisbon| Lima)?$/ }, LATE],
  ['menu', 'Enter Escape ArrowDown ArrowUp ArrowUp Enter', { ran: 'two', twice: true }, LATE],
  ['file', 'Enter ArrowRight Escape ArrowLeft Enter Enter', { ran: 'new' }, LATE],
  ['chips', 'l Enter l Escape ArrowUp Enter', { ran: 'Paris', open: 'reopened', twice: true }, EVERY_ON_SERVER],
  ['combobox', 'b Enter b ArrowDown Enter', { ran: /^(Berlin)?$/ }, LATEST],
  // The closing list gives the input back the text of its value, which has none.
  ['combobox', 'b ArrowDown Escape Enter', { text: '' }, []],
  ['autocomplete', 'b ArrowDown Escape Enter', { text: 'b' }, []],
  // The owner's list of 2026-12-19: Shift+Home behind an Enter selects the text, and the letter after it replaces it.
  ['autocomplete', 'b e Enter Shift+Home x', { open: 'again', hidden: true, text: 'x' }, LATE],
  // Issue 546: a trigger connected through a Handle, rendered before its Root, takes the keys as one inside its Root does.
  // In rc.2 it never joined the menu's list, on either render mode: an arrow opened nothing, the open highlighted no item,
  // and on Server the keys pressed while the menu opened were not held for it. The Tab moves on from the trigger.
  ['menu-handle', 'Enter Tab', { focus: 'notes' }, []],
  ['menu-handle', 'ArrowDown Tab', { focus: 'notes' }, EVERY],
  ['menu-handle', 'Enter ArrowDown Tab', { focus: 'notes' }, ['120/100']],
  ['menu-handle', 'ArrowDown Shift+Tab', {}, EVERY],
  ['menu-handle', 'Enter ArrowDown Enter', { ran: 'two' }, EVERY],
  ['menu-handle', 'Enter ArrowDown Enter Tab', { ran: 'two', focus: null }, EVERY],
];

// Past 300 ms a submenu's item runs some fifteen one-way delays after the first key, later than an assertion waits.
for (const { delay, pace } of [
  { delay: 0, pace: 120 },
  { delay: 100, pace: 15 },
  { delay: 100, pace: 120 },
  { delay: 300, pace: 120 },
]) {
  test.describe(`${pace} ms a key, ${delay} ms one way`, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    for (const [list, keys, { ran: ranOnServer = '', wasm, open, twice = false, hidden = false, text, focus = list }, changed] of rows) {
      test(`${list}: ${keys}`, sameOnRc2(changed.includes(`${pace}/${delay} server`) ? 'wasm' : !changed.includes(`${pace}/${delay}`)), async ({ page, mode }) => {
        const ran = mode === 'wasm' && wasm !== undefined ? wasm : ranOnServer;
        const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
        const trigger = page.locator(`#${list}`);
        await popupScripts(page);
        await trigger.focus();
        for (const key of keys.split(' ')) {
          await page.keyboard.press(key);
          await page.waitForTimeout(pace);
        }
        if (twice) {
          await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENED_TWICE);
        }
        // The root's log is written as C# runs the close, so nothing is on its way to open the list afterwards.
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS[open ?? 'closed']);
        const log = page.getByLabel('Ran', { exact: true });
        // Each choice takes round trips of its own.
        for (const choice of typeof ran === 'string' ? ran.split(' ') : []) {
          await expect(log).toContainText(choice);
        }
        await expect(log).toHaveText(ran);
        await expect(page.locator('.sc-popup:visible')).toHaveCount(open && !hidden ? 1 : 0);
        // The first list still open is one that takes the focus.
        if (focus !== null) {
          await expect(page.locator(open === 'still' ? '.sc-popup:visible :focus' : `#${focus}`)).toBeFocused();
        }
        if (text !== undefined) {
          await expect(trigger).toHaveValue(text);
        }
        await expectNoProblems(page, scenario);
      });
    }
  });
}

// What a person types next must not depend on the connection either.
// The review of 2026-12-20, finding 1: on Server the keys after an Escape wait for the popup C# keeps mounted through its exit,
// and open the list again on its first item (CMB-KEY-02), so the second arrow reaches Bergen. They ran at the close's commit,
// met the closing list and chose Berlin. On WebAssembly an arrow that comes during the exit meets the closing list, which opens
// again without a highlight, and the keys choose Berlin; after the exit they choose Bergen. A multiple Combobox stays open.
test.describe('behind an Escape, after the exit', () => {
  for (const { delay, pace } of [
    { delay: 0, pace: 120 },
    { delay: 50, pace: 60 },
    { delay: 100, pace: 120 },
  ]) {
    for (const [list, wasm, open] of [
      ['combobox', /^(Bergen|Berlin)$/, OPENS.closed],
      ['chips', /^Bergen$/, OPENS.again],
    ] as const) {
      test(`${list}: b ArrowDown Escape ArrowDown ArrowDown Enter, ${pace} ms a key, ${delay} ms one way`, { tag: list === 'chips' && delay === 0 ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
        test.skip(mode === 'wasm' && delay > 0, 'no circuit');
        const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
        await popupScripts(page);
        await page.locator(`#${list}`).focus();
        for (const key of 'b ArrowDown Escape ArrowDown ArrowDown Enter'.split(' ')) {
          await page.keyboard.press(key);
          await page.waitForTimeout(pace);
        }
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(open);
        await expect(page.getByLabel('Ran', { exact: true })).toHaveText(mode === 'wasm' ? wasm : 'Bergen');
        await expectNoProblems(page, scenario);
      });
    }
  }
});

// Keys at a pace. `press` presses the list's input and `@id` moves the focus there. `showing` waits, a frame at a time, for the
// input to say the list is open. `shown` and `closed` wait for the list to show or to have gone, then four one-way delays
// more, for the input's own update, which nothing on the page marks.
async function pressKeys(page: Page, list: string, keys: string, pace: number, delay: number): Promise<void> {
  for (const key of keys.split(' ')) {
    if (key.startsWith('@')) {
      await page.locator(`#${key.slice(1)}`).focus();
    } else if (key === 'showing') {
      await page.waitForFunction((id) => document.getElementById(id)?.getAttribute('aria-expanded') === 'true', list, { polling: 'raf' });
    } else if (key === 'shown') {
      await expect(page.locator('.sc-popup:visible')).toHaveCount(1);
      await expect(page.locator(`#${list}`)).toHaveAttribute('aria-expanded', 'true');
      // The network's time, not the page's.
      await page.waitForTimeout(4 * delay + 200);
    } else if (key === 'closed') {
      await expectClosed(page);
      await page.waitForTimeout(4 * delay + 200);
    } else {
      await (key === 'press' ? page.locator(`#${list}`).click({ force: true, noWaitAfter: true }) : page.keyboard.press(key));
      await page.waitForTimeout(pace);
    }
  }
}

// C# has run the close, and the exit has ended.
async function expectClosed(page: Page): Promise<void> {
  await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
  await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
}

// What the log ends on, as written (the locator's text assertions fold the space a change to nothing leaves): once it
// shows it, and still a round trip later, when a change on its way has come.
async function expectRan(page: Page, ran: string, delay: number): Promise<void> {
  const log = page.getByLabel('Ran', { exact: true });
  await expect.poll(() => log.textContent()).toBe(ran);
  await page.waitForTimeout(2 * delay + 100);
  expect(await log.textContent()).toBe(ran);
}

// ADR 04 Amendments 2026-12-30, "a Space that waits on a trigger that is no native button": its click comes as the Space comes up, also of one that
// goes on with a search. Behind a letter that waited for the list the Space opened nothing, or opened the list ahead of the letter.
for (const { pace, delay } of [
  { pace: 30, delay: 100 },
  { pace: 120, delay: 100 },
  { pace: 120, delay: 300 },
  // The Space comes later than the reset time of the search.
  { pace: 800, delay: 300 },
]) {
  test(`port: select-div: m Space ArrowDown Enter, ${pace} ms a key, ${delay} ms one way`, async ({ page, mode }) => {
    test.skip(mode === 'wasm', 'no circuit');
    const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
    await popupScripts(page);
    await page.locator('#select-div').focus();
    await pressKeys(page, 'select-div', 'm Space ArrowDown Enter', pace, delay);
    await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
    await expectRan(page, 'Manila Paris', delay);
    await expectNoProblems(page, scenario);
  });
}

// The review's finding 1 (ADR 04 Amendments 2026-12-21): an Escape on a list that an arrow or a press opened again closes it,
// as in Base UI, and changes no value; CMB-KEY-05's clear is the closed list's. On Server the input's own update, which says
// the list is mounted, comes two round trips after the key, one after the render that shows the list open, and an Escape
// meanwhile ran that clear: Berlin went, or the value of an empty one was set to nothing again. The value is chosen first, at a pace the circuit keeps up with;
// the log keeps the Select's choice first where the list has none of its own, so a change to nothing shows.
test.describe('an Escape on the list opened again', () => {
  const rows = [
    ['combobox', 'b ArrowDown Enter closed', 'Berlin', 'ArrowDown Escape', 'Berlin'],
    ['autocomplete', 'b ArrowDown Enter closed', '', 'ArrowDown Escape', 'Berlin'],
    ['chips', 'b ArrowDown Enter closed', 'Berlin', 'ArrowDown Escape', ''],
    ['combobox', '@select Enter ArrowDown Enter closed @combobox', 'Lima', 'press Escape', ''],
    ['chips', '@select Enter ArrowDown Enter closed @chips', 'Lima', 'ArrowDown Escape', ''],
  ] as const;
  const cells = [
    ...[
      { delay: 0, pace: 60 },
      { delay: 100, pace: 15 },
      { delay: 100, pace: 120 },
      { delay: 100, pace: 250 },
      { delay: 300, pace: 60 },
      { delay: 300, pace: 250 },
    ].flatMap((cell) => rows.map((row) => ({ ...cell, row }))),
    // The Escape as soon as the page shows the list, before the input's update.
    ...[100, 300].flatMap((delay) => rows.slice(0, 3).map(([list, first, ran, , text]) => ({ delay, pace: 15, row: [list, first, ran, 'ArrowDown showing Escape', text] as const }))),
  ];
  for (const { delay, pace, row: [list, first, ran, keys, text] } of cells) {
    test(`${list}: ${first}, then ${keys}, ${pace} ms a key, ${delay} ms one way`, delay === 0 ? { tag: '@coverage' } : {}, async ({ page, mode }) => {
      test.skip(mode === 'wasm' && delay > 0, 'no circuit');
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
      await popupScripts(page);
      await page.locator(`#${list}`).focus();
      await pressKeys(page, list, first, 120, delay);
      await expect(page.getByLabel('Ran', { exact: true })).toHaveText(ran);

      await pressKeys(page, list, keys, pace, delay);

      await expectClosed(page);
      await expectRan(page, ran, delay);
      await expect(page.locator(`#${list}`)).toHaveValue(text);
      await expectNoProblems(page, scenario);
    });
  }

  // CMB-KEY-05 stays: an Escape on the closed list clears, on the open one closes it, and right behind that one, as the list
  // closes, it clears nothing either: Base UI's input reads `mounted`, which the exit keeps.
  for (const delay of [0, 100]) {
    for (const [list, kept, cleared] of [
      ['combobox', ['Berlin', 'Berlin'], ['Berlin none', '']],
      ['autocomplete', ['', 'Berlin'], ['', '']],
      ['chips', ['Berlin', ''], ['Berlin ', '']],
    ] as const) {
      for (const [keys, [ran, text]] of [
        ['Escape', cleared],
        ['ArrowDown shown Escape', kept],
        ['ArrowDown shown Escape Escape', kept],
        ['ArrowDown shown Escape closed Escape', cleared],
      ] as const) {
        // An Escape on the closed list clears an Autocomplete in rc.2 too.
        const right = delay === 0 || (list === 'autocomplete' && (keys === 'Escape' || keys.endsWith('closed Escape')));
        test(`${list}: b ArrowDown Enter closed, then ${keys}, ${delay} ms one way`, { tag: right ? '@coverage' : [] }, async ({ page, mode }) => {
          test.skip(mode === 'wasm' && delay > 0, 'no circuit');
          const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
          await popupScripts(page);
          await page.locator(`#${list}`).focus();
          await pressKeys(page, list, 'b ArrowDown Enter closed', 120, delay);
          await expect(page.getByLabel('Ran', { exact: true })).toHaveText(kept[0]);

          await pressKeys(page, list, keys, 15, delay);

          await expectClosed(page);
          await expectRan(page, ran, delay);
          await expect(page.locator(`#${list}`)).toHaveValue(text);
          await expectNoProblems(page, scenario);
        });
      }
    }
  }
});

// The review's finding 2 (ADR 04 Amendments 2026-12-21): a letter typed right behind the Escape that closes a list typed at
// once, onto the text the input still showed: a multiple Combobox's query, which the close clears in Base UI before the letter
// comes ("lx", not "x"). It waits now while the input is still to get its text back. A single Combobox's input, which gets
// the text of its value from C# and names none, still takes the letter at once ("bx" on Server, "x" on WebAssembly; the
// known limitation of 2026-12-21), and so does an input that shows the typed text.
test.describe('a letter behind an Escape', () => {
  for (const { delay, pace } of [
    { delay: 0, pace: 60 },
    { delay: 50, pace: 60 },
    { delay: 100, pace: 15 },
    { delay: 100, pace: 120 },
    { delay: 300, pace: 60 },
    { delay: 300, pace: 250 },
  ]) {
    for (const [list, keys, text, coverage] of [
      ['chips', 'l shown Escape x', 'x', false],
      ['autocomplete', 'b shown Escape x', 'bx', true],
    ] as const) {
      test(`${list}: ${keys}, ${pace} ms a key, ${delay} ms one way`, delay === 0 || coverage ? { tag: '@coverage' } : {}, async ({ page, mode }) => {
        test.skip(mode === 'wasm' && delay > 0, 'no circuit');
        const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
        await popupScripts(page);
        await page.locator(`#${list}`).focus();

        await pressKeys(page, list, keys, pace, delay);

        // The letter opens the list again; no city has an x, and the page hides a list without items.
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.again);
        await expect(page.locator(`#${list}`)).toHaveValue(text);
        await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
        await expect(page.getByLabel('Ran', { exact: true })).toHaveText('');
        await expect(page.locator(`#${list}`)).toHaveValue(text);
        await expectNoProblems(page, scenario);
      });
    }
  }
});

// The keys behind an Escape before the typed open (ADR 04 Amendments 2026-12-21): Base UI opens a list in its letter's change,
// so the Escape closes it in its own commit, which clears a multiple Combobox's query, and the next letter types onto the
// empty input. On Server the Escape came before that open, the input reported it for C# to run (the Autocomplete audit's F3),
// and the letter typed at once onto the query ("lx", not "x").
test.describe('a letter behind an Escape before the list shows', () => {
  for (const { delay, pace } of [
    { delay: 0, pace: 35 },
    { delay: 50, pace: 35 },
    { delay: 50, pace: 75 },
    { delay: 100, pace: 75 },
    { delay: 100, pace: 130 },
  ]) {
    test(`chips: l Escape x, ${pace} ms a key, ${delay} ms one way`, delay === 0 ? { tag: '@coverage' } : {}, async ({ page, mode }) => {
      test.skip(mode === 'wasm' && delay > 0, 'no circuit');
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
      await popupScripts(page);
      await page.locator('#chips').focus();

      await pressKeys(page, 'chips', 'l Escape x', pace, delay);

      // No city has an x, and the page hides a list without items.
      await expect(page.locator('#chips')).toHaveValue('x');
      await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
      await expectRan(page, '', delay);
      await expect(page.locator('#chips')).toHaveValue('x');
      await expectNoProblems(page, scenario);
    });
  }
});

test.describe('behind an Enter', () => {
  test.beforeEach(({ mode }) => test.skip(mode === 'wasm', 'no circuit'));

  for (const [list, keys, next] of [
    ['select', 'Enter ArrowDown Enter Tab', 'menu-div'],
    ['select-several', 'Enter p Enter Tab', 'chips'],
    ['menu', 'Enter ArrowDown Enter Tab', 'select'],
    ['menu-handle', 'Enter ArrowDown Enter Tab', 'notes'],
  ] as const) {
    test(`the list that opens late leaves the focus on the control a Tab reached: ${list}: ${keys}`, async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 100 });
      await popupScripts(page);
      await page.locator(`#${list}`).focus();
      for (const key of keys.split(' ')) {
        await page.keyboard.press(key);
        await page.waitForTimeout(120);
      }
      await expect(page.locator(`#${next}`)).toBeFocused();
      const moves = await page.evaluateHandle(() => {
        const seen: string[] = [];
        document.addEventListener('focusin', (event) => seen.push((event.target as Element).id));
        return seen;
      });
      await expect(page.getByLabel('Ran', { exact: true })).not.toHaveText('');
      await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
      expect(await moves.jsonValue()).toEqual([]);
      await expect(page.locator(`#${next}`)).toBeFocused();
      await expectNoProblems(page, scenario);
    });
  }

  // The page's first open fetches the popup's scripts behind the list's own, so the last handles attach after all of the keys.
  for (const [start, keys, { ran, focus, text }] of [
    ['menu', 'Tab Enter ArrowDown Enter Tab', { ran: 'Lima', focus: 'menu-div' }],
    ['select-several', 'Enter p Enter Tab', { ran: 'Bern+Paris', focus: 'chips' }],
    ['menu', 'Enter ArrowDown Enter press h i', { ran: 'two', focus: 'notes', text: 'hi' }],
  ] as const) {
    test(`the page's first open runs the item and leaves the focus where the keys took it: ${start}: ${keys}`, async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 100 });
      await page.locator(`#${start}`).focus();
      for (const key of keys.split(' ')) {
        await (key === 'press' ? page.locator('#notes').click({ force: true, noWaitAfter: true }) : page.keyboard.press(key));
        await page.waitForTimeout(120);
      }
      await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
      await expect(page.getByLabel('Ran', { exact: true })).toHaveText(ran);
      await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
      await expect(page.locator(`#${focus}`)).toBeFocused();
      await expect(page.locator('#notes')).toHaveValue(text ?? '');
      await expectNoProblems(page, scenario);
    });
  }

  // The close that follows the choice comes while the popup's focus manager attaches, and it is the only one.
  test('a list that closes behind its choice leaves the focus and the letters in the next list, 150 ms one way: select-several', async ({ page, mode }) => {
    const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 150 });
    await page.locator('#select-several').focus();
    for (const key of ['Enter', 'p', 'Enter', 'Tab', 'z']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(120);
    }
    await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Bern+Paris');
    await expect(page.getByLabel('Opens', { exact: true })).toHaveText('+several +chips -several');
    await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
    await expect(page.locator('#chips')).toBeFocused();
    await expect(page.locator('#chips')).toHaveValue('z');
    await expectNoProblems(page, scenario);
  });

  // A Tab into the input selects its text, and the choice ends that selection: the next key edits the text it chose.
  test('a key after the choice edits its text: combobox', async ({ page, mode }) => {
    const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 100 });
    await popupScripts(page);
    const input = page.locator('#combobox');
    const ran = page.getByLabel('Ran', { exact: true });
    await input.focus();
    for (const [keys, chosen] of [['b ArrowDown Enter', 'Berlin'], ['Shift+Tab Tab ArrowDown ArrowDown Enter', 'Berlin Bergen']] as const) {
      for (const key of keys.split(' ')) {
        await page.keyboard.press(key);
        await page.waitForTimeout(120);
      }
      await expect(ran).toHaveText(chosen);
      await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
    }
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('Berge');
    await expectNoProblems(page, scenario);
  });

  for (const [keys, text] of [
    ['b Enter x ArrowLeft y', 'byx'],
    ['b Enter x ControlOrMeta+a y', 'y'],
    ['b e Enter x Shift+ArrowLeft y', 'bey'],
  ] as const) {
    test(`an edit meets the letters typed before it: autocomplete: ${keys}`, sameOnRc2(true), async ({ page, mode }) => {
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 100 });
      await popupScripts(page);
      await page.locator('#autocomplete').focus();
      for (const key of keys.split(' ')) {
        await page.keyboard.press(key);
        await page.waitForTimeout(120);
      }
      await expect(page.locator('#autocomplete')).toHaveValue(text);
      await expectNoProblems(page, scenario);
    });
  }
});

test.describe('a press behind an Enter', () => {
  // Issue 547: a press right behind the Enter that chooses, elsewhere or on the Select's own button, then letters. In Base UI
  // the Enter's choice commits before the press's events arrive, so the press meets the list it closed: elsewhere it takes the
  // focus, and the letters go there; on the button it opens the list again, and the letters move its highlight. On Server the
  // press closed the list before the choice reached C#, or landed on the list still shown, and the letters chose another item.
  // The keys come from the closed button (`closed`), or from the list once it has the focus (`open`). Without a delay each row
  // is coverage on both modes. With one, the rows are those where the press meets the list the Enter waits in or the list
  // still shown: a press elsewhere that comes before the list shows takes the focus out of it, and the keys the list holds up
  // to the Enter run before the close, as since 2026-12-16 (`composite-list.test.ts`); a press that comes after the close
  // meets the closed list.
  const rows: (readonly [start: 'closed' | 'open', target: 'notes' | 'select', pace: number, delay: number])[] = [
    ...(['closed', 'open'] as const).flatMap((start) => (['notes', 'select'] as const).flatMap((target) => [15, 120].map((pace) => [start, target, pace, 0] as const))),
    ...[50, 100, 300].flatMap((delay) => [15, 120].map((pace) => ['closed', 'select', pace, delay] as const)),
    ['closed', 'notes', 120, 50],
    ...(['notes', 'select'] as const).flatMap((target) => [[15, 50], [15, 100], [120, 100], [15, 300], [120, 300]].map(([pace, delay]) => ['open', target, pace!, delay!] as const)),
  ];
  for (const [start, target, pace, delay] of rows) {
    const keys = start === 'closed' ? 'Enter ArrowDown Enter' : 'ArrowDown Enter';
    const where = target === 'notes' ? 'elsewhere' : 'on its button';
    test(`a press ${where} right behind the Enter that chooses keeps the choice, and the letters after it go where it went: ${start}: ${keys}: ${pace} ms a key, ${delay} ms one way`, sameOnRc2(delay === 0), async ({ page, mode }) => {
      test.skip(mode === 'wasm' && delay > 0, 'no circuit');
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
      await popupScripts(page);
      const trigger = page.locator('#select');
      const box = (await page.locator(`#${target}`).boundingBox())!;
      await trigger.focus();
      if (start === 'open') {
        await page.keyboard.press('Enter');
        await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Bern');
      }
      for (const key of [...keys.split(' '), 'press', 'p', 'a']) {
        await (key === 'press' ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.keyboard.press(key));
        await page.waitForTimeout(pace);
      }
      const ran = page.getByLabel('Ran', { exact: true });
      await expect(ran).toContainText('Lima');
      if (target === 'notes') {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
        await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
        await expect(page.locator('#notes')).toBeFocused();
        await expect(page.locator('#notes')).toHaveValue('pa');
      } else {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.again);
        if (delay === 0 && pace === 15) {
          // The review of the fix, 2026-12-21 (F8): the press opens the list again a frame later (FLT-PTR-02), and a letter
          // 15 ms behind it can come first and choose Paris on the closed button, as in Base UI 1.9.0 (6 runs of 6). Where
          // nothing waits for C#, WebAssembly and a Server that answered the Enter before the press, either comes; the rows
          // with a delay hold the press, and the letters always meet the list.
          const ending = async (): Promise<string> => `${await ran.textContent()} | ${await trigger.textContent()} | ${(await page.locator('.sc-popup:visible [role="option"]:focus').allTextContents()).join()}`;
          await expect.poll(ending).toMatch(/^(Lima \| Lima \| Paris|Lima Paris \| Paris \| .+)$/);
          await expectNoProblems(page, scenario);
          return;
        }
        await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Paris');
      }
      await expect(ran).toHaveText('Lima');
      await expect(trigger).toHaveText('Lima');
      await expectNoProblems(page, scenario);
    });
  }

  // The complete run of 2026-12-23, on a busy machine: C#'s answer to the choice and its acknowledgement came together, or the
  // acknowledgement came before the popup's session knew of the close, or in one packet with the close. The press was lost, or
  // it asked for a close or met the closing list, and the letters chose another item on the closed button ("Lima Paris
  // Paris"). A busy server, or a proxy, sends its messages so.
  for (const [start, target, pace] of [['closed', 'select', 15], ['closed', 'select', 120], ['closed', 'notes', 60], ['closed', 'notes', 120], ['open', 'select', 15], ['open', 'select', 40]] as const) {
    const keys = start === 'closed' ? 'Enter ArrowDown Enter' : 'ArrowDown Enter';
    const where = target === 'notes' ? 'elsewhere' : 'on its button';
    test(`port: a press ${where} right behind the Enter that chooses keeps the choice, and the letters after it go where it went, when the server's messages come together: ${start}: ${keys}: ${pace} ms a key`, async ({ page, mode }) => {
      test.skip(mode === 'wasm', 'no circuit');
      await delayCircuitMessages(page, 10, 'no message has this text', 0, 40);
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1' });
      await popupScripts(page);
      const trigger = page.locator('#select');
      const box = (await page.locator(`#${target}`).boundingBox())!;
      await trigger.focus();
      if (start === 'open') {
        await page.keyboard.press('Enter');
        await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Bern');
      }
      for (const key of [...keys.split(' '), 'press', 'p', 'a']) {
        await (key === 'press' ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.keyboard.press(key));
        await page.waitForTimeout(pace);
      }
      if (target === 'notes') {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
        await expect(page.locator('#notes')).toBeFocused();
        await expect(page.locator('#notes')).toHaveValue('pa');
      } else {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.again);
        await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Paris');
      }
      await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Lima');
      await expect(trigger).toHaveText('Lima');
      await expectNoProblems(page, scenario);
    });
  }

  // The review of the grouped messages' fix, 2026-12-23: the press made again opens the list a frame later, and a letter that
  // came within that frame, the first behind the press, met the closed button and chose Paris (7 runs of 18 at 110 to 130 ms a
  // key and 50 ms one way). Here the page's frames come late from that press on, so the letter always comes first.
  test('port: a letter that comes as a held press on the button is made again meets the list the press opens: 120 ms a key, 50 ms one way', async ({ page, mode }) => {
    test.skip(mode === 'wasm', 'no circuit');
    const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 50 });
    await popupScripts(page);
    const trigger = page.locator('#select');
    const box = (await trigger.boundingBox())!;
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Bern');
    await page.evaluate(() => {
      const nextFrame = window.requestAnimationFrame.bind(window);
      window.addEventListener('pointerdown', (event) => {
        if (!event.isTrusted) {
          window.requestAnimationFrame = (callback) => window.setTimeout(() => nextFrame(callback), 150);
        }
      }, true);
    });
    for (const key of ['ArrowDown', 'Enter', 'press', 'p', 'a']) {
      await (key === 'press' ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.keyboard.press(key));
      await page.waitForTimeout(120);
    }
    await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Paris');
    await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.again);
    await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Lima');
    await expect(trigger).toHaveText('Lima');
    await expectNoProblems(page, scenario);
  });

  // The review of the fix, 2026-12-21 (F4): on Server every open shows the list a round trip before the Positioner's update
  // says it is open, and a press on the list then was held as if behind a choice, and made again later as an untrusted event.
  // No key chose anything here: the press goes to the item at once, as a trusted event.
  test('port: a click on an item of a list opened by mouse, as it shows, goes to the item at once: 100 ms one way', { tag: '@coverage' }, async ({ page, mode }) => {
    test.skip(mode === 'wasm', 'no circuit');
    const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay: 100 });
    await popupScripts(page);
    const trigger = page.locator('#select');
    // The first open attaches the Positioner; the second is the one whose update comes after its render.
    await trigger.click();
    await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Bern');
    await page.keyboard.press('Escape');
    await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
    await page.evaluate(() => {
      window.addEventListener('pointerdown', (event) => document.body.setAttribute('data-presses', `${document.body.getAttribute('data-presses') ?? ''}${event.isTrusted ? 'trusted' : 'made'} `), true);
    });
    await trigger.click();
    const paris = page.locator('.sc-popup [role="option"]', { hasText: 'Paris' });
    await expect(paris).toBeVisible();
    const box = (await paris.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByLabel('Ran', { exact: true })).toHaveText('Paris');
    await expect(page.locator('body')).toHaveAttribute('data-presses', 'trusted trusted ');
    await expectNoProblems(page, scenario);
  });

  // The review of the fix, 2026-12-21 (F3): on a list's first open the popup and its backdrop show a round trip or more before
  // the Positioner's handle attaches, and the list holds its keys until then. The press on the backdrop wasn't held: it closed
  // the list, the Enter it held never ran, and the focus went to the page's body. The circuit holds C#'s messages from the
  // Positioner's attach on, so the press always comes in that window.
  for (const target of ['notes', 'select'] as const) {
    const where = target === 'notes' ? 'elsewhere' : 'on its button';
    test(`port: a press ${where} right behind the Enter that chooses, before the list's Positioner has attached, keeps the choice, and the letters after it go where it went`, async ({ page, mode }) => {
      test.skip(mode === 'wasm', 'no circuit');
      const hold = await holdCircuit(page, { from: (text) => text.includes('BeginInvokeJS') && text.includes('\\u0022part\\u0022:\\u0022positioner\\u0022') });
      const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1' });
      await popupScripts(page);
      const trigger = page.locator('#select');
      const box = (await page.locator(`#${target}`).boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await trigger.focus();
      hold.arm();
      await page.keyboard.press('Enter');
      await hold.opened();
      // The list shows, and a press there meets what covers the page: the backdrop, or the trigger in its cut-out.
      await expect(page.locator('.sc-popup')).toBeAttached();
      await expect.poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[role]')?.getAttribute('role') ?? null, point)).toBe(target === 'notes' ? 'presentation' : 'combobox');
      for (const key of ['ArrowDown', 'Enter', 'press', 'p', 'a']) {
        await (key === 'press' ? page.mouse.click(point.x, point.y) : page.keyboard.press(key));
        await page.waitForTimeout(15);
      }
      await hold.release();
      await hold.released();
      const ran = page.getByLabel('Ran', { exact: true });
      await expect(ran).toContainText('Lima');
      if (target === 'notes') {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.closed);
        await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
        await expect(page.locator('#notes')).toBeFocused();
        await expect(page.locator('#notes')).toHaveValue('pa');
      } else {
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(OPENS.again);
        await expect(page.locator('.sc-popup:visible [role="option"]:focus')).toHaveText('Paris');
      }
      await expect(ran).toHaveText('Lima');
      await expect(trigger).toHaveText('Lima');
      await expectNoProblems(page, scenario);
    });
  }
});
