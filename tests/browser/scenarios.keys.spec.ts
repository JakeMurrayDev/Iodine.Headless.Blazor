import { expect, test } from './helpers/test';
import { expectNoProblems, openScenario } from './scenarios.helpers';

// The first keys a person presses on every list a keyboard opens, at a fixed pace that never waits for the page. In Base UI
// each key meets the open list of the one before it; on Server the open takes several round trips, and a key that met the
// page half open closed the list again, was lost, or ran another item. Each row has to end as it does on WebAssembly.

type List = 'menu' | 'menu-div' | 'select' | 'select-div' | 'combobox' | 'combobox-auto' | 'autocomplete' | 'file';
type Ending = {
  /** What ran or was chosen, in order. */
  ran?: string;
  /** What the input shows. */
  text?: string;
  /** The element with the focus; the list's own trigger when left out. */
  focus?: string;
};

// `-div` is the same list on a trigger that is no native button, `-auto` the same one with AutoHighlight, and `file` the first
// menu of a bar. The menu's items are One, Two and More, a submenu with Deep and Deeper; the select has Bern selected, its
// third city.
const rows: [List, string, Ending][] = [
  ['menu', 'Space Space', { ran: 'one' }],
  ['menu', 'Enter t Enter', { ran: 'two' }],
  ['menu', 'ArrowUp Enter ArrowDown Enter', { ran: 'deeper' }],
  ['menu', 'Enter m ArrowRight ArrowDown Enter', { ran: 'deeper' }],
  ['menu', 'Enter ArrowUp ArrowRight ArrowLeft ArrowUp Enter', { ran: 'two' }],
  ['menu', 'Enter ArrowDown Tab', { focus: 'select' }],
  ['menu', 'ArrowDown Shift+Tab', {}],
  ['menu-div', 'Space Space', { ran: 'one' }],
  ['menu-div', 'ArrowUp Enter ArrowDown Enter', { ran: 'deeper' }],
  ['select', 'Enter ArrowDown Enter', { ran: 'Lima' }],
  ['select', 'Space l i s Enter', { ran: 'Lisbon' }],
  ['select', 'ArrowUp End ArrowUp Enter', { ran: 'Manila' }],
  ['select', 'Enter Tab', { focus: 'menu-div' }],
  ['select', 'Space Shift+Tab', {}],
  ['select-div', 'Space ArrowDown Space', { ran: 'Lima' }],
  ['combobox', 'b e r ArrowDown Enter', { ran: 'Berlin', text: 'Berlin' }],
  ['combobox', 'l i ArrowDown ArrowDown Enter', { ran: 'Lima', text: 'Lima' }],
  ['combobox', 'b ArrowDown e ArrowDown ArrowDown Enter', { ran: 'Bergen', text: 'Bergen' }],
  ['combobox', 'b e Tab', { focus: 'autocomplete' }],
  // The page hides a list without items, so no batch shows it.
  ['combobox', 'z z Enter', { text: '' }],
  ['autocomplete', 'z z Enter', { text: 'zz' }],
  ['combobox-auto', 'l ArrowDown Enter', { ran: 'Lima', text: 'Lima' }],
  ['autocomplete', 'b e r ArrowDown Enter', { text: 'Berlin' }],
  ['file', 'Enter ArrowDown Enter', { ran: 'open' }],
  ['file', 'Enter ArrowRight ArrowDown Enter', { ran: 'undo', focus: 'edit' }],
];

// Past 300 ms a submenu's item runs some fifteen one-way delays after the first key, later than an assertion waits.
for (const { delay, pace } of [
  { delay: 0, pace: 120 },
  { delay: 100, pace: 15 },
  { delay: 100, pace: 120 },
  { delay: 300, pace: 120 },
]) {
  test.describe(`${pace} ms a key, ${delay} ms one way`, { tag: '@coverage' }, () => {
    test.beforeEach(({ mode }) => test.skip(mode === 'wasm' && delay > 0, 'no circuit'));

    for (const [list, keys, { ran = '', text, focus = list }] of rows) {
      test(`${list}: ${keys}`, async ({ page, mode }) => {
        const scenario = await openScenario(page, mode, 'scenario-keys', { query: '?animations=1', delay });
        const trigger = page.locator(`#${list}`);
        await trigger.focus();
        for (const key of keys.split(' ')) {
          await page.keyboard.press(key);
          await page.waitForTimeout(pace);
        }
        // The root's log is written as C# runs the close, so nothing is on its way to open the list afterwards.
        await expect(page.getByLabel('Opens', { exact: true })).toHaveText(/^\+[a-z]+ (.* )?-[a-z]+$/);
        await expect(page.getByLabel('Ran', { exact: true })).toHaveText(ran);
        await expect(page.locator('.sc-popup:visible')).toHaveCount(0);
        await expect(page.locator(`#${focus}`)).toBeFocused();
        if (text !== undefined) {
          await expect(trigger).toHaveValue(text);
        }
        await expectNoProblems(page, scenario);
      });
    }
  });
}
