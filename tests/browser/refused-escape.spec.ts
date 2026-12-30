import { delayCircuit } from './helpers';
import { expect, test } from './helpers/test';

// Keys pressed right behind an Escape that the application refuses, before the popup has the focus (ADR 04 Amendments 2026-12-26, "the keys
// behind an Escape the application refuses"). In Base UI the popup is there for the Escape and stays, and the next key meets it. On Blazor
// Server a Tab left the trigger ahead of the popup, which then took the focus back, and the key behind the Tab ran an item of it.

/** The fixture, the keys, what has the focus in the end (a test id), and what the popup asked the application for. */
type Row = [fixture: string, keys: string, focus: string, asked: string];
const rows: Row[] = [
  ['menu-root', 'Enter Escape Tab Space', 'outside', 'true:trigger-press false:escape-key false:focus-out'],
  ['select-basic', 'Enter Escape Tab Space', 'outside', 'true:trigger-press false:escape-key false:focus-out'],
  ['popover-root', 'Enter Escape Tab', 'after', 'true:trigger-press false:escape-key false:focus-out'],
  // The Tab goes from the dialog's input to its Close.
  ['dialog-root', 'Enter Escape Tab Enter', 'trigger', 'true:trigger-press false:escape-key false:close-press'],
];

for (const [name, keys, focus, asked] of rows) {
  for (const [first, pace] of [[90, 90], [400, 60], [400, 120]] as const) {
    test(`port: ${name}: ${keys}: ${first} ms behind the first, ${pace} ms a key, 75 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 75);
      }
      await page.goto(`/${mode}/${name}?cancelReason=escape-key${name === 'menu-root' ? '&content=items&items=Item' : ''}`);
      const fixture = page.locator(`[data-fixture="${name}"][data-interactive="true"]`);
      await expect(fixture).toBeAttached();
      // The person finds the page loaded.
      await page.waitForTimeout(700);
      if (name === 'popover-root' || name === 'dialog-root') {
        // From a page's last control only the browser's own Tab leaves the page, so there it goes on before the popup has come.
        await page.evaluate(() => {
          const after = document.createElement('button');
          after.dataset['testid'] = 'after';
          document.body.append(after);
        });
      }
      await page.getByTestId('trigger').focus();
      for (const [index, key] of keys.split(' ').entries()) {
        await page.keyboard.press(key);
        // The person's time, not the page's.
        await page.waitForTimeout(index === 0 ? first : pace);
      }

      await expect(fixture).toHaveAttribute('data-open-changes', new RegExp(`^${asked}\\s*$`));
      // What would still come has come.
      await page.waitForTimeout(900);
      await expect(fixture).toHaveAttribute('data-open-changes', new RegExp(`^${asked}\\s*$`));
      await expect(page.getByTestId(focus)).toBeFocused();
    });
  }
}
