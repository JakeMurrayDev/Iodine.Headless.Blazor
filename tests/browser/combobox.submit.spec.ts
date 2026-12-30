import type { Page } from '@playwright/test';
import { delayCircuit, delayCircuitMessages, markOf } from './helpers';
import { recorded } from './combobox.helpers';
import { expect, test } from './helpers/test';

// A form submitted right behind what changes a Combobox's value (ADR 04 Amendments 2026-12-24, "a submission waits for the value a
// Combobox posts"). In Base UI the value has changed by then. On Server C# changes it a round trip later: the form sent the value and
// the text from before, and the application heard of the submission before the choice. The submission waits for that answer.

const CITIES = 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis';

/** The root, the keys and presses (`@<test id>`, `#<name>` for a chip's remove button, `%<name>` for an option; `!<test id>` puts the focus there, `~<test id>` waits for it), what the form sends and what C# has heard by then; the milliseconds a step at which rc.2 has the row right on Server too; the milliseconds in which C#'s messages reach the page as one, as a busy server's do; and the milliseconds a step, where the row is about those alone. */
const rows: [Record<string, string>, string, string, string, (number | undefined)?, (number | undefined)?, number[]?][] = [
  [{}, 'l ArrowDown Enter @submit', 'city=Oslo', 'Oslo:item-press'],
  [{}, 'l ArrowDown Enter Tab Enter', 'city=Oslo', 'Oslo:item-press'],
  [{}, 'l ArrowDown Enter Enter', 'city=Oslo', 'Oslo:item-press'],
  [{ required: 'true' }, 'l ArrowDown Enter @submit', 'city=Oslo', 'Oslo:item-press'],
  [{ autoHighlight: 'true' }, 'l Enter @submit', 'city=Oslo', 'Oslo:item-press'],
  [{}, 'l ArrowDown %Lima @submit', 'city=Lima', 'Lima:item-press'],
  [{ defaultValue: 'Bern' }, 'ControlOrMeta+a Backspace @submit', 'city=', 'null:input-clear', 220],
  [{ defaultValue: 'Bern' }, 'Escape @submit', 'city=', 'null:escape-key', 220],
  [{ defaultValue: 'Bern', clear: 'true' }, '@clear @submit', 'city=', 'null:clear-press', 220],
  [{ popupInput: 'true', trigger: 'true' }, '@trigger ~input l ArrowDown Enter @submit', 'city=Oslo', 'Oslo:item-press'],
  // A Tab out of the popup goes to the control behind the trigger.
  [{ popupInput: 'true', trigger: 'true' }, '@trigger ~input l ArrowDown Enter Tab Enter', 'city=Oslo', 'Oslo:item-press'],
  // The keys right behind the press that opens the popup, before the input has the focus.
  [{ popupInput: 'true', trigger: 'true' }, '@trigger l ArrowDown Enter @submit', 'city=Oslo', 'Oslo:item-press'],
  [{ popupInput: 'true', trigger: 'true' }, '@trigger l ArrowDown Enter Tab Enter', 'city=Oslo', 'Oslo:item-press'],
  // The first choice closes the popup, and the next `Enter` opens it again from the trigger. The Tab comes behind the second choice (ADR 04 Amendments
  // 2026-12-26, "a Tab behind a second choice, with the input in the popup").
  [{ popupInput: 'true', trigger: 'true' }, '!trigger Enter l ArrowDown Enter Enter l ArrowDown ArrowDown Enter Tab Enter', 'city=Lima', 'Lima:item-press'],
  // The answer to the first choice comes with the close, ahead of the focus's way back (ADR 04 Amendments 2026-12-29, "an answer that comes with
  // the close, with the input in the popup").
  [{ popupInput: 'true', trigger: 'true' }, '!trigger Enter l ArrowDown Enter Enter l ArrowDown ArrowDown Enter Tab Enter', 'city=Lima', 'Lima:item-press', undefined, 20],
  // A letter on the closed trigger chooses (ADR 04 Amendments 2026-12-24, "a submission waits for a letter that chooses on a closed
  // ComboboxTrigger").
  [{ popupInput: 'true', trigger: 'true' }, '!trigger o @submit', 'city=Oslo', 'Oslo:none', 220],
  [{ popupInput: 'true', trigger: 'true', defaultValue: 'Bern' }, '!trigger l Tab Enter', 'city=Lima', 'Lima:none', 220],
  [{ trigger: 'true' }, '!trigger o @submit', 'city=Oslo', 'Oslo:none', 220],
  [{ case: 'chips', defaultValues: 'Bern' }, 'l ArrowDown Enter @submit', 'city=Bern&city=Oslo', 'Bern,Oslo:item-press'],
  [{ case: 'chips', defaultValues: 'Bern,Oslo' }, 'Backspace @submit', 'city=Bern', 'Bern:none'],
  [{ case: 'chips', defaultValues: 'Bern,Oslo' }, 'ArrowLeft Delete @submit', 'city=Bern', 'Bern:none'],
  [{ case: 'chips', defaultValues: 'Bern,Oslo' }, '#Bern @submit', 'city=Oslo', 'Oslo:chip-remove-press'],
  // The arrow moves to the chip, and the Tab from there back to the input (ADR 04 Amendments 2026-12-26, "a Tab behind an arrow to a chip").
  [{ case: 'chips', defaultValues: 'Bern' }, 'l ArrowDown Enter ArrowLeft Backspace Tab Enter', 'city=Bern', 'Bern:none'],
  [{ case: 'chips', defaultValues: 'Bern,Oslo,Lima' }, 'Backspace ArrowLeft Delete Tab Enter', 'city=Bern', 'Bern:none'],
  // The value whose item has the highlight, taken away again, and what comes right behind it (ADR 04 Amendments 2026-12-29, "what comes right
  // behind the removal of the highlighted value").
  [{ case: 'chips', defaultValues: 'Bern' }, 'ArrowDown ArrowDown Enter Backspace @submit', 'city=Bern', 'Bern:none', undefined, 20],
  [{ case: 'chips', defaultValues: 'Bern,Lima' }, 'ArrowDown ArrowDown Enter #Oslo #Lima @submit', 'city=Bern', 'Bern:chip-remove-press', undefined, undefined, [30, 75]],
  // What comes behind the submission goes with the next one (ADR 04 Amendments 2026-12-25, "what comes behind a submission that waits").
  [{}, 'l ArrowDown Enter Enter x', 'city=Oslo', 'Oslo:item-press'],
  [{}, 'l ArrowDown Enter Enter ControlOrMeta+a Backspace', 'city=Oslo', 'Oslo:item-press'],
  [{ case: 'chips', defaultValues: 'Bern' }, 'l ArrowDown Enter Enter Backspace', 'city=Bern&city=Oslo', 'Bern,Oslo:item-press'],
  [{ case: 'chips', defaultValues: 'Bern,Oslo' }, 'Backspace @submit #Bern', 'city=Bern', 'Bern:none'],
];

/** What the form sent, as the browser would send it: behind the library's own listeners. */
async function watchSubmits(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const sent: string[] = [];
    (window as unknown as { sent: string[] }).sent = sent;
    window.addEventListener('submit', (event) => {
      sent.push([...new FormData(event.target as HTMLFormElement).entries()].map(([name, value]) => `${name}=${String(value)}`).join('&'));
    });
  });
  return () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
}

for (const [query, steps, sent, heard, inRc2, frameMs, only] of rows) {
  for (const [pace, delay] of [[30, 50], [75, 100], [220, 100]] as const) {
    if (only?.includes(pace) === false) {
      continue;
    }
    const root = Object.entries(query).map(([name, value]) => `${name}=${value}`).join(' ') || 'one value';
    const title = `port: ${root}: ${steps}: the form sends "${sent}": ${pace} ms a step, ${delay} ms each way${frameMs === undefined ? '' : ', messages joined'}`;
    test(title, { tag: markOf(title, pace === inRc2 ? '@coverage' : '@coverage-wasm') }, async ({ page, mode }) => {
      if (mode === 'server') {
        await (frameMs === undefined ? delayCircuit(page, delay) : delayCircuitMessages(page, delay, 'no message has this text', 0, frameMs));
      }
      await page.goto(`/${mode}/combobox-root-b?${new URLSearchParams({ items: CITIES, form: 'true', name: 'city', ...query })}`);
      const fixture = page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]');
      await expect(fixture).toBeAttached();
      const submits = await watchSubmits(page);
      if (query['popupInput'] === undefined) {
        await page.getByTestId('input').focus();
      }
      for (const step of steps.split(' ')) {
        if (step.startsWith('@')) {
          await page.getByTestId(step.slice(1)).click();
        } else if (step.startsWith('#')) {
          // By its attribute: an open popup hides the chips from screen readers, as in Base UI.
          await page.locator(`[aria-label="Remove ${step.slice(1)}"]`).click();
        } else if (step.startsWith('!')) {
          await page.getByTestId(step.slice(1)).focus();
          // The first letter finds the items once the page has them.
          await page.waitForTimeout(3 * delay);
        } else if (step.startsWith('~')) {
          await expect(page.getByTestId(step.slice(1))).toBeFocused();
        } else if (step.startsWith('%')) {
          await page.getByRole('option', { name: step.slice(1), exact: true }).click();
        } else {
          await page.keyboard.press(step);
        }
        // The person's time, not the page's.
        await page.waitForTimeout(pace);
      }

      await expect.poll(submits).toEqual([sent]);
      await expect.poll(() => recorded(fixture, 'data-saved')).toEqual([heard]);
      // Nothing more comes of it.
      await page.waitForTimeout(3 * delay);
      expect([await submits(), await recorded(fixture, 'data-saved')]).toEqual([[sent], [heard]]);
    });
  }
}

// ADR 04 Amendments 2026-12-29, "a form waits for an item in a row": an item in a `ComboboxRow` is a grid's cell. A press on the submit button waits for
// the Enter before it. A click without a press, as assistive technology makes it, and an Enter in another field of the form don't.
for (const pace of [15, 60]) {
  for (const by of ['a click without a press on the submit button', 'an Enter in another field']) {
    test(`port: Combobox with rows: l ArrowDown Enter and ${by}: the form sends the item: ${pace} ms a step, 100 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
      await page.goto(`/${mode}/combobox-root-b?${new URLSearchParams({ items: CITIES, form: 'true', name: 'city', case: 'grid', rows: 'Bern,Oslo|Lima,Lisbon', behind: 'true' })}`);
      const fixture = page.locator('[data-fixture="combobox-root-b"][data-interactive="true"][data-attached="true"]');
      await expect(fixture).toBeAttached();
      const submits = await watchSubmits(page);
      await page.getByTestId('input').focus();
      if (circuit !== null) {
        circuit.oneWayMs = 100;
      }
      for (const key of ['l', 'ArrowDown', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(pace);
      }
      if (by.startsWith('a click')) {
        await page.getByTestId('submit').evaluate((button: HTMLButtonElement) => button.click());
      } else {
        await page.keyboard.press('Tab');
        await page.getByTestId('other').focus();
        await page.keyboard.press('Enter');
      }

      await expect.poll(submits).toEqual(['city=Bern']);
      await expect.poll(() => recorded(fixture, 'data-saved')).toEqual(['Bern:item-press']);
      await page.waitForTimeout(300);
      expect(await submits()).toEqual(['city=Bern']);
    });
  }
}
