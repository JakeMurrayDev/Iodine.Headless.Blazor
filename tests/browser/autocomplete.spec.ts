import { type Locator, type Route } from '@playwright/test';
import { delayCircuit, expect, fixtureUrl, gotoFixture, holdCircuit, markOf, test, type Page, type RenderMode } from './helpers';
import { center, gotoCombobox, recorded } from './combobox.helpers';
import { openChangeCompletes, openChanges, pressControl, settle } from './suites/popupFixture';

// Base UI's AutocompleteRoot.test.tsx at L4 (M5 track 11, issue 196), titles verbatim where the title is Base UI's, on the
// `autocomplete-root` fixture (tests/Iodine.Headless.Blazor.Fixtures.Client/Autocomplete/L4/AutocompleteRootL4Fixture.razor): the
// root's items are apple, banana and cherry. Callbacks are read from the container's recorded attributes. The inline
// completion is computed in C# (decision 11 (a)), so on Server the Input shows it a round trip after the arrow: the titles
// wait for the value, never for a frame.

async function goto(page: Page, mode: RenderMode, options: Record<string, string | boolean> = {}): Promise<Locator> {
  return gotoCombobox(page, mode, 'autocomplete-root', options);
}

function input(page: Page): Locator {
  return page.getByTestId('input');
}

function options(page: Page): Locator {
  return page.getByRole('option');
}

async function watchSubmits(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { submitted: string[] }).submitted = [];
    document.querySelector('[data-testid=form]')!.addEventListener('submit', (event) => {
      (window as unknown as { submitted: string[] }).submitted.push(String(new FormData(event.target as HTMLFormElement).get('tag')));
    });
  });
}

function submitted(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { submitted: string[] }).submitted);
}

async function openWithArrow(page: Page): Promise<void> {
  await input(page).focus();
  await input(page).press('ArrowDown');
  await expect(options(page)).toHaveCount(3);
}

async function typeText(page: Page, text: string): Promise<void> {
  await input(page).click();
  await input(page).pressSequentially(text);
}

test.describe('<Autocomplete.Root />', () => {
  test('does not highlight on open via click or when pressing arrow keys initially', async ({ page, mode }) => {
    await goto(page, mode);
    await input(page).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);

    await input(page).press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(options(page)).toHaveCount(3);
    await expect(input(page)).not.toHaveAttribute('aria-activedescendant', /.+/);
    await expect(page.locator('[role=option][data-highlighted]')).toHaveCount(0);
  });

  test('highlights the first item when opening via ArrowDown', async ({ page, mode }) => {
    await goto(page, mode, { autoHighlight: 'true' });
    await input(page).focus();

    await input(page).press('ArrowDown');
    await expect(options(page)).toHaveCount(3);
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');
    await expect(input(page)).toHaveAttribute('aria-activedescendant', (await page.getByTestId('item-apple').getAttribute('id'))!);
  });

  test('highlights the first item when typing and keeps it during filtering', async ({ page, mode }) => {
    await goto(page, mode, { autoHighlight: 'true' });
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');

    await input(page).pressSequentially('n');
    await expect(options(page)).toHaveCount(1);
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
  });

  // AutocompleteRoot.test.tsx:800-839, as Base UI writes it (the Autocomplete audit's F7, 2026-12-01): autoHighlight, the
  // key `a`, and the last call is alpha's with the reason none; the port had run `always` with a click and asserted any call.
  test('calls onItemHighlighted when the popup auto highlights on open', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'al' });
    await input(page).click();
    await input(page).pressSequentially('a');

    const firstOption = page.getByRole('option', { name: 'alpha' });
    await expect(firstOption).toBeVisible();
    await expect.poll(async () => (await recorded(fixture, 'data-highlights')).length).toBeGreaterThan(0);
    await settle(fixture);

    const [value, reason] = (await recorded(fixture, 'data-highlights')).at(-1)!.split(':');
    expect(value).toBe('alpha');
    expect(reason).toBe('none');
    await expect(firstOption).toHaveAttribute('data-highlighted', '');
  });

  test('links aria-activedescendant to the highlighted item after filtering', async ({ page, mode }) => {
    await goto(page, mode, { autoHighlight: 'true' });
    await typeText(page, 'b');
    await expect(options(page)).toHaveCount(1);

    const banana = page.getByTestId('item-banana');
    await expect(banana).toHaveAttribute('data-highlighted', '');
    await expect(input(page)).toHaveAttribute('aria-activedescendant', (await banana.getAttribute('id'))!);
  });

  test('does not highlight first/last item when pressing ArrowDown/ArrowUp initially', async ({ page, mode }) => {
    await goto(page, mode);
    await input(page).click();
    await expect(input(page)).not.toHaveAttribute('aria-activedescendant', /.+/);

    await input(page).press('ArrowDown');
    await expect(options(page)).toHaveCount(3);
    await expect(input(page)).not.toHaveAttribute('aria-activedescendant', /.+/);

    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveAttribute('aria-activedescendant', /.+/);
  });

  test('retains highlight when clearing the query with autoHighlight enabled', async ({ page, mode }) => {
    await goto(page, mode, { autoHighlight: 'true', openOnInputClick: true });
    await input(page).click();
    await input(page).pressSequentially('ban');
    await expect(options(page)).toHaveCount(1);
    await expect(input(page)).toHaveAttribute('aria-activedescendant', /.+/);
    const before = await input(page).getAttribute('aria-activedescendant');

    await input(page).press('ControlOrMeta+a');
    await input(page).press('Backspace');
    await expect(options(page)).toHaveCount(3);
    // Base UI's ids are `{rootId}-{index}`, so its unchanged aria-activedescendant is the same index; the port's ids are
    // stable per item (AUT-DOM-03's dated deviation), so the title asserts the highlight stays at the first index.
    expect(before).not.toBeNull();
    await expect(input(page)).toHaveAttribute('aria-activedescendant', (await options(page).first().getAttribute('id'))!);
    await expect(options(page).first()).toHaveAttribute('data-highlighted', '');
  });

  // The review of the release-readiness work, 2026-12-17: on Server the close that the Backspace asked for took the keys typed for
  // the next letter's popup with it, and a kept-mounted list got its highlight a round trip after it opened. Each Enter chose nothing.
  for (const { what, keys, gap, query } of [
    { what: 'a, after a wrong letter and a Backspace', keys: ['b', 'Backspace', 'a'], gap: 60, query: {} },
    { what: 'a that opened a kept-mounted popup', keys: ['a'], gap: 130, query: { keepMounted: true } },
  ]) {
    test(`port: Enter ${gap} ms after ${what} chooses the first match, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      await goto(page, mode, { autoHighlight: 'true', items: 'al', animations: '1', ...query });
      await input(page).focus();
      for (const key of keys) {
        await page.keyboard.press(key);
        // The network's time, not the page's.
        await page.waitForTimeout(gap);
      }
      await page.keyboard.press('Enter');

      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(input(page)).toHaveValue('alpha');
    });
  }

  // Base UI 1.9.0 in Chromium, 2026-12-21, these items in a form, 4 to 8 runs a cell. In list mode the Backspace that empties the
  // text closes the list (openOnInputClick is off), and the arrow opens it again on its first item, which Enter chooses: Bern in
  // 92 of 92 runs at 15, 40, 75, 130, 200 and 250 ms a key, with and without a 120 ms exit animation. An arrow during the exit
  // meets the index the letter highlighted, which the close keeps (AriaCombobox.tsx:800-808 forgets the query only for a single
  // selection); after it the unmount's cleanup forgets the query (:952-992), and the arrow's open highlights the first item
  // (:1425). With mode="both" the letter completes "Bern", the Backspace leaves "Ber", the arrow moves on to Bergen and Enter
  // chooses it: 16 of 16 runs at 15, 40, 75 and 130 ms. On Server the list opened on no item and Enter submitted the form, or
  // the Enter was lost, or (mode="both", 130 ms) the Backspace emptied the letter and Enter chose Bern.
  for (const { listMode, paces, chosen } of [
    { listMode: 'list', paces: [15, 40, 75, 130, 250], chosen: 'Bern' },
    { listMode: 'both', paces: [15, 40, 75, 130], chosen: 'Bergen' },
  ]) {
    for (const pace of paces) {
      const title = `port: mode="${listMode}" with autoHighlight: b, Backspace, ArrowDown and Enter ${pace} ms apart choose ${chosen} and submit nothing, 50 ms each way`;
      test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'cities', mode: listMode, animations: '1' });
        await watchSubmits(page);
        await input(page).focus();
        for (const [index, key] of ['b', 'Backspace', 'ArrowDown', 'Enter'].entries()) {
          await page.keyboard.press(key);
          if (index < 3) {
            await page.waitForTimeout(pace);
          }
        }

        await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).at(-1)).toBe(`${chosen}:item-press`);
        await expect(page.getByRole('listbox')).toBeHidden();
        await expect(input(page)).toHaveValue(chosen);
        expect(await submitted(page)).toEqual([]);
      });
    }
  }

  // The same review: the keys typed behind a letter that completes wait for the completion on Server, an Escape among them
  // included. Without an exit animation Base UI unmounts the popup within a frame of the Escape and gives the typed text back
  // (AriaCombobox.tsx:952-992, AutocompleteRoot.tsx:90-105), so the next letter types "ll" and Enter chooses Lille, as on
  // WebAssembly. Run behind the completion, the Escape's letter typed onto it: "Oslol", and Enter submitted the form. At 130 ms
  // the completion is on the page before the Escape, nothing waits behind the letter, and the letter typed right after the
  // Escape still types at once (ADR 04 Amendments 2026-12-20, issue 540): a gap that predates this fix, not a title here.
  for (const pace of [35, 75]) {
    const title = `port: mode="both" with autoHighlight: l, Escape, l and Enter ${pace} ms apart choose Lille and submit nothing, 50 ms each way`;
    test(title, { tag: markOf(title, '@coverage-wasm') }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'cities', mode: 'both' });
      await watchSubmits(page);
      await input(page).focus();
      for (const [index, key] of ['l', 'Escape', 'l', 'Enter'].entries()) {
        await page.keyboard.press(key);
        if (index < 3) {
          await page.waitForTimeout(pace);
        }
      }

      await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).at(-1)).toBe('Lille:item-press');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(input(page)).toHaveValue('Lille');
      expect(await submitted(page)).toEqual([]);
    });
  }

  // The review of the issue 541, 544 and 545 fixes (2026-12-21): with mode="both" an arrow writes its item's label into the
  // input in its own commit, so the keys after it edit that label, as on WebAssembly: ArrowDown opens the list on Bern and
  // writes "Bern", the Backspace leaves "Ber", `l` empties the list, the next Backspace brings Bern and Bergen back, and the
  // last arrow moves on to Bergen. On Server the label came a round trip or two after the arrow, and the keys typed meanwhile
  // edited the text before it: Enter chose Bern or Lima, or (l, the arrows and a Backspace) Oslo, where WebAssembly chooses
  // Lisbon, or the form submitted.
  for (const pace of [35, 75, 130]) {
    test(`port: mode="both" with autoHighlight: ArrowDown, Backspace, l, ArrowDown, Backspace, ArrowDown and Enter ${pace} ms apart choose Bergen and submit nothing, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'cities', mode: 'both' });
      await watchSubmits(page);
      await input(page).focus();
      const keys = ['ArrowDown', 'Backspace', 'l', 'ArrowDown', 'Backspace', 'ArrowDown', 'Enter'];
      for (const [index, key] of keys.entries()) {
        await page.keyboard.press(key);
        if (index < keys.length - 1) {
          await page.waitForTimeout(pace);
        }
      }

      await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).at(-1)).toBe('Bergen:item-press');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(input(page)).toHaveValue('Bergen');
      expect(await submitted(page)).toEqual([]);
    });

    test(`port: mode="both" with autoHighlight: l, ArrowDown, ArrowDown, Backspace, Enter and Enter ${pace} ms apart choose Lisbon, which the second Enter submits, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'cities', mode: 'both' });
      await watchSubmits(page);
      await input(page).focus();
      const keys = ['l', 'ArrowDown', 'ArrowDown', 'Backspace', 'Enter', 'Enter'];
      for (const [index, key] of keys.entries()) {
        await page.keyboard.press(key);
        if (index < keys.length - 1) {
          await page.waitForTimeout(pace);
        }
      }

      await expect.poll(() => submitted(page)).toEqual(['Lisbon']);
      expect((await recorded(fixture, 'data-value-changes')).at(-1)).toBe('Lisbon:item-press');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(input(page)).toHaveValue('Lisbon');
    });
  }

  // ADR 04 Amendments 2026-12-25, "an arrow's label before the page's first list": the same keys on WebAssembly while the page's first popup
  // loads its scripts, which the label waits for. They edited the text without it, and Enter chose Bern or Oslo.
  for (const pace of [35, 75, 130]) {
    for (const [keys, change, value, submits] of [
      ['ArrowDown n Enter', 'Bernn:input-change', 'Bernn', ['Bernn']],
      ['ArrowDown Backspace l ArrowDown Backspace ArrowDown Enter', 'Bergen:item-press', 'Bergen', []],
      ['l ArrowDown ArrowDown Backspace Enter Enter', 'Lisbon:item-press', 'Lisbon', ['Lisbon']],
    ] as const) {
      test(`port: mode="both" with autoHighlight: ${keys} ${pace} ms apart end in ${value}, the portal script late`, async ({ page, mode }) => {
        await page.route(/\/js\/portal[.][^/]*js$/, async (route) => {
          await new Promise((done) => setTimeout(done, 600));
          await route.continue();
        });
        const fixture = await goto(page, mode, { autoHighlight: 'true', items: 'cities', mode: 'both' });
        await watchSubmits(page);
        await input(page).focus();
        for (const [index, key] of keys.split(' ').entries()) {
          if (index > 0) {
            await page.waitForTimeout(pace);
          }
          await page.keyboard.press(key);
        }

        await expect.poll(async () => (await recorded(fixture, 'data-value-changes')).at(-1)).toBe(change);
        await expect(page.getByRole('listbox')).toBeHidden();
        await expect(input(page)).toHaveValue(value);
        await expect.poll(() => submitted(page)).toEqual(submits);
      });
    }
  }

  // Issue 543: Base UI gives the typed text back as the list closes, which without an exit animation is the Escape's commit.
  // On Server it came a round trip later, and a Backspace right after the Escape shortened the completion.
  test('port: mode="both": a Backspace right after the Escape shortens the typed text, not the completion, 100 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 100);
    }
    const fixture = await goto(page, mode, { mode: 'both' });
    await typeText(page, 'b');
    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveValue('banana');

    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');

    await expect(page.getByRole('listbox')).toBeHidden();
    await settle(fixture);
    await expect(input(page)).toHaveValue('');
  });

  // The review's finding 2 (ADR 04 Amendments 2026-12-21): a letter right after the Escape typed at once, onto the completion
  // the input still showed, and the completion became typed text ("bananax"). Base UI gives the typed text back as the list
  // closes, and the letter follows it.
  for (const delay of [100, 300]) {
    test(`port: mode="both": a letter right after the Escape types onto the typed text, not the completion, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, delay);
      }
      const fixture = await goto(page, mode, { mode: 'both' });
      await typeText(page, 'b');
      await input(page).press('ArrowDown');
      await expect(input(page)).toHaveValue('banana');

      await page.keyboard.press('Escape');
      await page.keyboard.press('x');

      await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['b:input-change', 'bx:input-change']);
      await settle(fixture);
      await expect(input(page)).toHaveValue('bx');
      expect(await recorded(fixture, 'data-value-changes')).toEqual(['b:input-change', 'bx:input-change']);
    });
  }

  // The Autocomplete audit's F4 (2026-12-01; AUT-STA-05, AUT-STA-12): a typed query that keeps banana first emits no
  // highlight (AriaCombobox.tsx:1213-1227), so the completion the Backspace cleared stays cleared.
  test('port: mode="both" with autoHighlight lets a Backspace shorten a completed match', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { mode: 'both', autoHighlight: 'true' });
    await typeText(page, 'b');
    await expect(input(page)).toHaveValue('banana');

    await input(page).press('Backspace');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['b:input-change', 'banan:input-change']);
    await settle(fixture);

    await expect(input(page)).toHaveValue('banan');
  });

  test('mode="both": inline overlay + autocomplete handles filtering', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { mode: 'both' });
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);

    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveValue('apple');
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveValue('banana');
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
    expect(await recorded(fixture, 'data-value-changes')).toEqual(['a:input-change']);
  });

  test('mode="list" (default): no inline overlay, consumer handles filtering', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);

    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');
    await expect.poll(async () => (await recorded(fixture, 'data-highlights')).length).toBeGreaterThan(0);
    await expect(input(page)).toHaveValue('a');
  });

  test('mode="inline": static items with inline overlay', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { mode: 'inline', openOnInputClick: true });
    await input(page).click();
    await expect(options(page)).toHaveCount(3);

    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveValue('apple');
    await input(page).press('End');
    await input(page).press('b');
    await expect(input(page)).toHaveValue('appleb');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['appleb:input-change']);
    await expect(options(page)).toHaveCount(3);
  });

  test('mode="both": hovering items should not change the inline overlay (preserve temporary value)', async ({ page, mode }) => {
    await goto(page, mode, { mode: 'both' });
    await typeText(page, 'a');
    // The typed open is a round trip on Server (Combobox's typing relaxation, adopted): the arrow follows the open list.
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(input(page)).toHaveValue('apple');

    await page.getByTestId('item-banana').hover();
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
    await expect(input(page)).toHaveValue('apple');
  });

  // AutocompleteRoot.test.tsx:452-498, as Base UI writes it (the Autocomplete audit's F7, 2026-12-01): the input inside the
  // popup (a kept-mounted Portal, Base UI's browser run), opened by the Trigger; the Escape returns the focus to the Trigger,
  // whose Value shows the typed text, and the reopened input keeps it with the list filtered. The port had run the
  // outside-popup layout and waited for the listbox before the Escape (the Autocomplete audit's F3 is the Escape's own title).
  test('preserves the typed value when the popup is dismissed with Escape', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { insidePopup: true, items: 'al', keepMounted: true });
    const trigger = page.getByTestId('trigger');
    await trigger.click();
    await expect(input(page)).toBeFocused();
    await input(page).pressSequentially('al');
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText('al');
    expect((await recorded(fixture, 'data-value-changes')).at(-1)).toBe('al:input-change');

    await trigger.click();

    await expect(input(page)).toHaveValue('al');
    await expect(page.getByRole('option', { name: 'alpha' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'alpine' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'beta' })).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  // The Autocomplete audit's F3 (2026-12-01; AUT-KEY-06, CMB-DIS-02): Base UI's typed change opens the popup in the same
  // handler, so an Escape right after the keys meets an open popup: it closes it, the text stays, and the key goes no further.
  // On Server the open is a round trip away; an Escape pressed inside it was the closed Escape, which cleared the text.
  // WebAssembly runs C# inside the keystroke's dispatch, so the window is Server's: its run is a coverage run (ADR 11
  // Amendments 2026-12-01).
  test('port: an Escape pressed right after typing closes the popup and keeps the typed text', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    const fixture = await goto(page, mode);
    const outside: string[] = [];
    await page.exposeFunction('recordOutsideEscape', (key: string) => outside.push(key));
    await page.evaluate(() => document.body.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        (window as unknown as { recordOutsideEscape: (key: string) => void }).recordOutsideEscape(event.key);
      }
    }));
    await input(page).click();

    await input(page).pressSequentially('ap');
    await input(page).press('Escape');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('ap:input-change');
    await settle(fixture);

    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(input(page)).toHaveValue('ap');
    expect(await recorded(fixture, 'data-value-changes')).toEqual(['a:input-change', 'ap:input-change']);
    expect(outside).toEqual([]);
  });

  test('port: the closed Escape after an activation clears the text and stops the keydown, and the next closed Escape does not', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await typeText(page, 'ban');
    await page.getByTestId('item-banana').click();
    await expect(input(page)).toHaveValue('banana');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await page.evaluate(() => {
      (window as unknown as { escapes: number }).escapes = 0;
      window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          (window as unknown as { escapes: number }).escapes++;
        }
      });
    });

    await input(page).press('Escape');
    await expect(input(page)).toHaveValue('');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain(':escape-key');
    expect(await page.evaluate(() => (window as unknown as { escapes: number }).escapes)).toBe(0);
    // On Server the input hears that nothing is left to clear in a message after the render that shows it; until then each
    // closed Escape stays the input's (CMB-KEY-05, §9).
    await settle(fixture);

    await input(page).press('Escape');
    await expect.poll(() => page.evaluate(() => (window as unknown as { escapes: number }).escapes)).toBe(1);
  });

  test('submits the typed input value when name is provided on Autocomplete.Root', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await typeText(page, 'xyz');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('xyz:input-change');

    const entries = await page.evaluate(() => new FormData(document.querySelector('[data-testid=form]') as HTMLFormElement).getAll('tag').map(String));
    expect(entries).toEqual(['xyz']);
  });

  // AUT-KEY-10 (Test: none; the brief's proposed L4): the closed trigger's typeahead is single mode's only.
  test('port: printable keys on a focused, closed trigger do nothing', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { insidePopup: true });
    await page.getByTestId('trigger').focus();

    await page.keyboard.press('b');
    await settle(fixture);

    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(page.getByTestId('trigger')).toHaveText('');
    expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
    expect(await recorded(fixture, 'data-highlights')).toEqual([]);
  });

  test('submits the input value directly (not selection value)', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await watchSubmits(page);
    await typeText(page, 'ban');
    await page.getByTestId('item-banana').click();
    await expect(input(page)).toHaveValue('banana');
    await input(page).pressSequentially('a');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('bananaa:input-change');

    await page.getByTestId('submit').click();
    await expect.poll(() => submitted(page)).toEqual(['bananaa']);
  });

  test('pressing Enter in the Input submits the owning form when no item is highlighted', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await watchSubmits(page);
    await typeText(page, 'q');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('q:input-change');

    await input(page).press('Enter');
    await expect.poll(() => submitted(page)).toEqual(['q']);
  });

  test('triggers native validation when required and empty', async ({ page, mode }) => {
    await goto(page, mode, { required: true });

    await expect(input(page)).toHaveAttribute('required', '');
    expect(await input(page).evaluate((element) => (element as HTMLInputElement).validity.valueMissing)).toBe(true);
    expect(await page.getByTestId('form').evaluate((form) => (form as HTMLFormElement).checkValidity())).toBe(false);
  });

  test('submits to an external form when `form` is provided', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { externalForm: true });
    await typeText(page, 'xyz');
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('xyz:input-change');

    await expect(input(page)).toHaveAttribute('form', 'external-form');
    expect(await page.evaluate(() => new FormData(document.getElementById('external-form') as HTMLFormElement).getAll('tag').map(String))).toEqual(['xyz']);
  });

  test('when true, clicking with pointer submits an associated external form when `form` is provided', async ({ page, mode }) => {
    await goto(page, mode, { externalForm: true, submit: true });
    await page.evaluate(() => {
      (window as unknown as { submitted: string[] }).submitted = [];
      document.getElementById('external-form')!.addEventListener('submit', (event) => {
        (window as unknown as { submitted: string[] }).submitted.push(String(new FormData(event.target as HTMLFormElement).get('tag')));
      });
    });
    await typeText(page, 'ch');

    await page.getByTestId('item-cherry').click();
    await expect.poll(() => submitted(page)).toEqual(['cherry']);
  });

  test('when true, clicking with pointer submits the owning form', async ({ page, mode }) => {
    await goto(page, mode, { submit: true });
    await page.evaluate(() => {
      (window as unknown as { submitted: string[] }).submitted = [];
      document.querySelector('[data-testid=form]')!.addEventListener('submit', (event) => {
        (window as unknown as { submitted: string[] }).submitted.push(String(new FormData(event.target as HTMLFormElement).get('tag')));
      });
    });
    await typeText(page, 'ch');

    await page.getByTestId('item-cherry').click();

    await expect.poll(() => page.evaluate(() => (window as unknown as { submitted: string[] }).submitted)).toEqual(['cherry']);
    await expect(input(page)).toHaveValue('cherry');
  });

  test('keeps the current highlight when the pointer leaves the list', async ({ page, mode }) => {
    await goto(page, mode, { keepHighlight: true });
    await openWithArrow(page);
    await page.getByTestId('item-banana').hover();
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');

    await page.mouse.move(1, 1);
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
  });

  test('clears the highlight when the pointer leaves the list without keepHighlight', async ({ page, mode }) => {
    await goto(page, mode);
    await openWithArrow(page);
    await page.getByTestId('item-banana').hover();
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');

    await page.mouse.move(1, 1);
    await expect(page.locator('[role=option][data-highlighted]')).toHaveCount(0);
  });

  test('continues keyboard navigation from the kept highlight after pointer leave', async ({ page, mode }) => {
    await goto(page, mode, { keepHighlight: true });
    await openWithArrow(page);
    await page.getByTestId('item-banana').hover();
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
    await page.mouse.move(1, 1);

    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-cherry')).toHaveAttribute('data-highlighted', '');
  });

  test('passes native mouse and pointer events for pointer highlights', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await openWithArrow(page);

    await page.getByTestId('item-banana').hover();
    await expect.poll(() => recorded(fixture, 'data-highlight-events')).toContain('mousemove');
    await page.mouse.move(1, 1);
    await expect.poll(() => recorded(fixture, 'data-highlight-events')).toContain('pointerleave');
  });

  test('prevents submit on Enter when an item is highlighted by default (false)', async ({ page, mode }) => {
    await goto(page, mode);
    await watchSubmits(page);
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');

    await input(page).press('Enter');
    await expect(input(page)).toHaveValue('apple');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    expect(await submitted(page)).toEqual([]);
  });

  test('when true, pressing Enter in the Input submits the owning form when an item is highlighted', async ({ page, mode }) => {
    await goto(page, mode, { submit: true });
    await watchSubmits(page);
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');

    await input(page).press('Enter');
    await expect.poll(() => submitted(page)).toEqual(['apple']);
  });

  test('Enter submits when no item is highlighted', async ({ page, mode }) => {
    await goto(page, mode, { openOnInputClick: true });
    await watchSubmits(page);
    await input(page).click();
    await expect(options(page)).toHaveCount(3);
    await input(page).pressSequentially('zz');
    await expect(input(page)).toHaveValue('zz');

    await input(page).press('Enter');
    await expect.poll(() => submitted(page)).toEqual(['zz']);
  });

  test('closes popup on Tab after selecting with Enter and typing again', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');
    await input(page).press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);

    await input(page).press('Backspace');
    await expect(page.getByRole('listbox')).toBeVisible();
    // On Server the session's update follows the reopen's render, and a focus-out before it is lost (with the circuit delayed
    // 150 ms, 3 of 3; PR 193's STA-21 window in the interactions module): the title waits for a round trip first.
    await settle(fixture);
    await input(page).press('Tab');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(input(page)).toHaveValue('appl');
  });

  // Issue 247 (AUT-KEY-04, KEY-08, KEY-09, STA-12): on Server, with the circuit delayed 150 ms each way, a Tab pressed as
  // soon as a typed reopen's list is visible, before the reopened popup's focus-manager handle attaches, closes the popup.
  test('port: on Server a Tab right after a typed reopen, before the popup\'s focus manager attaches, closes the popup', async ({ page, mode }) => {
    test.skip(mode === 'wasm', 'WebAssembly applies the reopen and its session update in one task: there is no window');
    await delayCircuit(page, 150);
    const fixture = await goto(page, mode);
    await typeText(page, 'a');
    await expect(options(page)).toHaveCount(2);
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-apple')).toHaveAttribute('data-highlighted', '');
    await input(page).press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);

    await input(page).press('Backspace');
    await expect(page.getByRole('listbox')).toBeVisible();
    await input(page).press('Tab');
    await settle(fixture);

    await expect(page.getByRole('listbox')).toHaveCount(0);
    expect((await openChanges(fixture)).at(-1)).toBe('false:focus-out');
  });

  test('opens the list with the arrow keys but does not commit on item press when readOnly', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { readOnly: true, defaultValue: 'a' });
    await input(page).focus();
    await input(page).press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();

    await page.getByTestId('item-apple').click();
    await expect(input(page)).toHaveValue('a');
    expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
  });

  test('does not fill the input with the highlighted item when readOnly', async ({ page, mode }) => {
    await goto(page, mode, { readOnly: true, mode: 'both', defaultValue: 'a' });
    await input(page).focus();
    await input(page).press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();
    await input(page).press('ArrowDown');
    await expect(page.locator('[role=option][data-highlighted]')).toHaveCount(1);

    await expect(input(page)).toHaveValue('a');
    await expect(input(page)).toHaveAttribute('aria-autocomplete', 'none');
  });

  test('calls onClick when clicked with a pointer', async ({ page, mode }) => {
    const fixture = await goto(page, mode);
    await openWithArrow(page);

    await page.getByTestId('item-banana').click();
    await expect.poll(() => recorded(fixture, 'data-item-clicks')).toEqual(['banana']);
    await expect(input(page)).toHaveValue('banana');
  });

  test('commits a keyboard selection, restores trigger focus, and preserves it on reopen', async ({ page, mode }) => {
    // Issue 261: on Server the list's registry update for the filtered items lands a round trip after the batch that
    // filtered them; an arrow pressed meanwhile highlights the surviving item at its old index, and the update re-indexes
    // it. The circuit's messages are held from that update (its one filtered item) until the title has
    // pressed the arrow and checked it (release).
    const hold = await holdCircuit(page, { armOn: (text) => text.includes('OnInputChange') && text.includes('\\"text\\":\\"c\\"'), from: (text) => text.includes('\\u0022items\\u0022:[{') && (text.match(/\\u0022id\\u0022/g) ?? []).length === 1 });
    await goto(page, mode, { insidePopup: true });
    const trigger = page.getByTestId('trigger');
    await trigger.click();
    await expect(input(page)).toBeFocused();
    hold.arm();
    await input(page).pressSequentially('ch');
    await expect(options(page)).toHaveCount(1);
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-cherry')).toHaveAttribute('data-highlighted', '');
    if (mode === 'server') {
      await hold.release();
    }

    await input(page).press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText('cherry');

    await trigger.click();
    await expect(input(page)).toHaveValue('cherry');
  });

  test('resets the list scroll position to the top when typing', async ({ page, mode }) => {
    await goto(page, mode, { many: true });
    await typeText(page, 'item');
    const list = page.getByTestId('list');
    await expect(options(page)).toHaveCount(50);
    await list.evaluate((element) => {
      element.scrollTop = 40;
    });
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    await input(page).pressSequentially(' 1');
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0);
  });

  test('mode="both": inline navigation does not reset the scroll to the top', async ({ page, mode }) => {
    const fixture = await goto(page, mode, { many: true, mode: 'both' });
    await typeText(page, 'item');
    await expect(options(page)).toHaveCount(50);
    // Every item matches the first keystroke, so the list is full before the typing settles: on Server the arrows wait for
    // the last typed change and a round trip (Combobox's typing relaxation, adopted).
    await expect.poll(() => recorded(fixture, 'data-value-changes')).toContain('item:input-change');
    await settle(fixture);

    for (let i = 0; i < 20; i += 1) {
      await input(page).press('ArrowDown');
    }
    await expect(input(page)).toHaveValue('item 19');
    await expect.poll(() => page.getByTestId('list').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  });
});

// The attach order (the brief's L4 plan; the lesson of CI run 40461905812): the Input's `combobox` and list handles and the
// root's session each wait for their module, and a gesture after it arrives runs once. A route holds the module, matched
// with or without WebAssembly's fingerprint.
// ADR 01's row "AUT-PTR-03 (the submission of an item press)" (added 2026-12-01, the audit's AUT F10): Base UI fills the
// input and requests the form's submission inside the item's click (ComboboxItem.tsx:150-161, flushSync then
// requestSubmit). The port's `combobox` module requests it from the `update` that carries the filled text, so the order
// holds (fill, then submit) on both modes. On WebAssembly the submission lands inside the click's task (measured
// 2026-12-01: 10–11 ms after the click, 3 runs); on Server about two round trips later (324–331 ms with the circuit delayed
// 75 ms each way, 3 runs). A capture `click` listener schedules a 0 ms task: a submission before it ran is inside the
// click's task.
test.describe('<Autocomplete.Root /> Server relaxations (ADR 01)', () => {
  // `@coverage`: it measures and pins behaviour the base had (ADR 01's row), no change of this branch.
  test('port: with submitOnItemClick an item press submits the filled text inside the click on WebAssembly and round trips later on Server', { tag: '@coverage' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 75);
    }
    await goto(page, mode, { submit: true });
    await typeText(page, 'ch');
    const item = page.getByTestId('item-cherry');
    await expect(item).toBeVisible();
    await page.evaluate(() => {
      const record = window as unknown as { press: { elapsed: number; insideClick: boolean; value: string; input: string } | null };
      record.press = null;
      let clickAt = 0;
      let clickTaskOver = true;
      document.addEventListener('click', () => {
        clickAt = performance.now();
        clickTaskOver = false;
        setTimeout(() => { clickTaskOver = true; }, 0);
      }, { capture: true });
      const form = document.querySelector('[data-testid=form]') as HTMLFormElement;
      form.addEventListener('submit', () => {
        record.press = {
          elapsed: performance.now() - clickAt,
          insideClick: !clickTaskOver,
          value: String(new FormData(form).get('tag')),
          input: (document.querySelector('[data-testid=input]') as HTMLInputElement).value,
        };
      });
    });

    await item.click();

    await expect.poll(() => page.evaluate(() => (window as unknown as { press: { value: string } | null }).press?.value ?? null)).toBe('cherry');
    const press = await page.evaluate(() => (window as unknown as { press: { elapsed: number; insideClick: boolean; value: string; input: string } }).press);
    test.info().annotations.push({ type: 'submit after click', description: `${mode}: ${Math.round(press.elapsed)} ms, inside the click's task: ${press.insideClick}` });
    expect(press.input).toBe('cherry');
    if (mode === 'server') {
      expect(press.insideClick).toBe(false);
      expect(press.elapsed).toBeGreaterThan(150);
    } else {
      expect(press.insideClick).toBe(true);
    }
  });
});

test.describe('<Autocomplete.Root /> attach order', () => {
  async function stall(page: Page, module: string): Promise<{ release: () => Promise<void>; held: () => number }> {
    const held: Route[] = [];
    let heldCount = 0;
    let released = false;
    const url = new RegExp(`/_content/Iodine\\.Headless\\.Blazor/js/${module}(\\.[a-z0-9]+)?\\.js$`);
    await page.route(url, (route) => {
      if (released) {
        return route.continue();
      }
      heldCount += 1;
      held.push(route);
      return undefined;
    });
    return {
      release: async () => {
        released = true;
        for (const route of held.splice(0)) {
          await route.continue();
        }
      },
      held: () => heldCount,
    };
  }

  for (const module of ['combobox', 'composite', 'interactions']) {
    test(`port: with js/${module}.js stalled the parts wait, and typing and a press run once the module arrives`, async ({ page, mode }) => {
      const { release, held } = await stall(page, module);
      const fixture = await gotoFixture(page, mode, 'autocomplete-root');
      // The module's request is held (on WebAssembly the fixture's marker can read attached before its parts' handles
      // start, so the hold itself is the witness).
      await expect.poll(held).toBeGreaterThan(0);

      await release();
      await expect(fixture).toHaveAttribute('data-attached', 'true');
      // The first letter comes once the input has its handle: typed before it, both letters are one edit.
      await expect.poll(() => input(page).evaluate((element) => Object.getOwnPropertySymbols(element).some((symbol) => symbol.description === 'iodine.combobox.handle'))).toBe(true);

      await typeText(page, 'ch');
      await expect(options(page)).toHaveCount(1);
      await page.getByTestId('item-cherry').click();
      await expect(input(page)).toHaveValue('cherry');
      await expect.poll(() => recorded(fixture, 'data-value-changes')).toEqual(['c:input-change', 'ch:input-change', 'cherry:item-press']);
    });
  }
});

// AUT-ANI-01, EVT-03, DIS-01: AutocompleteRoot.test.tsx's "manual unmount lifecycle" on `autocomplete-unmount`, the titles
// Combobox ports at L4 (combobox.root-a.spec.ts), each the same engine path under the Autocomplete parts. The other five of
// Base UI's twelve are L2 titles (AutocompleteLifecycleTests).
test.describe('<Autocomplete.Root /> manual unmount lifecycle', () => {
  // A popup that has gone is looked for among the hidden elements too: one that is only hidden is still mounted.
  const mountedListbox = (target: Page) => target.getByRole('listbox', { includeHidden: true });
  const completedClosings = async (fixture: Locator) => (await openChangeCompletes(fixture)).filter((open) => open === 'false');
  const unmountFixture = (page: Page, mode: RenderMode, options: Record<string, string | boolean> = {}) =>
    gotoCombobox(page, mode, 'autocomplete-unmount', options);

  async function pressOption(option: Locator): Promise<void> {
    const point = await center(option);
    await option.page().mouse.click(point.x, point.y);
  }

  test('automatically unmounts with an actions ref and completes closing once', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode);

    expect(await openChangeCompletes(fixture)).toEqual([]);
    await page.getByRole('combobox').click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);

    await pressControl(fixture.locator('[data-unmount]'));
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);
  });

  test('keeps the popup mounted until the unmount action completes closing', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, retainEveryClose: true });

    await pressOption(page.getByRole('option'));
    await settle(fixture);
    await expect(page.getByRole('listbox')).toHaveCount(1);
    expect(await openChangeCompletes(fixture)).not.toContain('false');
    await pressControl(fixture.locator('[data-unmount]'));
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);

    await pressControl(fixture.locator('[data-set-open="true"]'));
    await expect(page.getByRole('listbox')).toBeVisible();
    await pressControl(fixture.locator('[data-set-open="false"]'));
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(2);
  });

  test('clears the opt-out when a controlled reopen interrupts a pending unmount', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, retainEveryClose: true });

    await pressOption(page.getByRole('option'));
    await settle(fixture);
    await expect(page.getByRole('listbox')).toHaveCount(1);
    expect(await openChangeCompletes(fixture)).not.toContain('false');
    await pressControl(fixture.locator('[data-set-open="true"]'));
    await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
    await pressControl(fixture.locator('[data-set-open="false"]'));
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);
  });

  test('ignores an opt-out on a canceled close', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, cancelFirst: true });

    await pressOption(page.getByRole('option'));
    await settle(fixture);
    await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('listbox')).toHaveCount(1);

    await pressControl(fixture.locator('[data-set-cancel="false"]'));
    await pressOption(page.getByRole('option'));
    await expect(mountedListbox(page)).toHaveCount(0);
  });

  // Deviation (Combobox's, 2026-11-10): Base UI applies the controlled close in React.startTransition; Blazor has no
  // transitions, so the fixture applies it in the callback.
  test('keeps the opt-out when a controlled close is applied in a transition', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, retainEveryClose: true });

    await pressOption(page.getByRole('option'));
    await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
    await settle(fixture);
    await expect(page.getByRole('listbox')).toHaveCount(1);
    expect(await openChangeCompletes(fixture)).not.toContain('false');

    await pressControl(fixture.locator('[data-unmount]'));
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);
  });

  test('closes through the `close` action so `onOpenChange` can opt out', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, retainEveryClose: true });
    await expect(page.getByRole('listbox')).toBeVisible();

    await pressControl(fixture.locator('[data-close]'));
    await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
    await settle(fixture);
    expect(await openChanges(fixture)).toEqual(['false:imperative-action']);
    await expect(page.getByRole('listbox')).toHaveCount(1);

    await pressControl(fixture.locator('[data-unmount]'));
    await expect(mountedListbox(page)).toHaveCount(0);
  });

  test('completes closing once when `unmount` is called twice in one batch', async ({ page, mode }) => {
    const fixture = await unmountFixture(page, mode, { defaultOpen: true, retainEveryClose: true });

    await pressOption(page.getByRole('option'));
    await settle(fixture);
    await expect(page.getByRole('listbox')).toHaveCount(1);

    await pressControl(fixture.locator('[data-unmount-twice]'));
    await expect(mountedListbox(page)).toHaveCount(0);
    await settle(fixture);
    expect(await completedClosings(fixture)).toHaveLength(1);
  });
});

// An application that searches in OnValueChange, beside `@bind-Value` (ADR 05 Amendments 2026-12-29): its page renders at the search's first
// await, and the text the binding gave back was the one from before the key.
for (const delay of [0, 100]) {
  test(`port: a text bound with @bind-Value stays while the page's OnValueChange still runs, ${delay} ms each way`, async ({ page, mode }) => {
    test.skip(mode === 'wasm' && delay > 0, 'WebAssembly has no circuit to delay.');
    if (delay > 0) {
      await delayCircuit(page, delay);
    }
    const fixture = await goto(page, mode, { items: 'cities', search: 'pending' });
    await input(page).focus();
    for (const key of ['l', 'i', 's']) {
      await page.keyboard.press(key);
      // The person's time, not the page's.
      await page.waitForTimeout(130);
    }

    const state = async (): Promise<unknown> => [await input(page).inputValue(), await fixture.getAttribute('data-text'), await options(page).allTextContents()];
    await expect.poll(state).toEqual(['lis', 'lis', ['Lisbon', 'Elis']]);
    // Nothing late undoes it.
    await page.waitForTimeout(300 + 4 * delay);
    expect(await state()).toEqual(['lis', 'lis', ['Lisbon', 'Elis']]);
  });
}

// AutocompleteItem.test.tsx at L4 (M6 track 11, issue 248; AUT-KEY-04), on the `autocomplete-root` fixture: the Items' consumer
// onclick is recorded as `item-clicks`.
test.describe('<Autocomplete.Item />', () => {
  test('calls onClick when selected with Enter key (via root interaction)', { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await goto(page, mode, { openOnInputClick: true });
    await input(page).click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await center(page.getByRole('listbox'));

    await input(page).press('ArrowDown');
    await input(page).press('ArrowDown');
    await expect(page.getByTestId('item-banana')).toHaveAttribute('data-highlighted', '');
    await input(page).press('Enter');

    await expect.poll(() => recorded(fixture, 'data-item-clicks')).toEqual(['banana']);
    await settle(fixture);
    expect(await recorded(fixture, 'data-item-clicks')).toEqual(['banana']);
  });
});

// AUT-FRM-02, EDGE-03: Base UI's `renderToString` titles on the prerendered `autocomplete-prerender`, its static markup read
// with the scripts removed (the NavigationMenu precedent).
test.describe('<Autocomplete.Root /> prerendered', () => {
  async function staticMarkup(page: Page, mode: RenderMode, layout: string): Promise<void> {
    const response = await page.request.get(`${fixtureUrl(mode, 'autocomplete-prerender')}?layout=${layout}`);
    await page.setContent((await response.text()).replace(/<script[\s\S]*?<\/script>/g, ''));
  }

  function named(page: Page, value: string): Promise<number> {
    return page.evaluate(
      (expected) => [...document.querySelectorAll('input')].filter((element) => element.getAttribute('name') === 'search' && element.value === expected).length,
      value,
    );
  }

  test('submits the inline input value through native FormData', async ({ page, mode }) => {
    await gotoCombobox(page, mode, 'autocomplete-prerender', { layout: 'inline' });
    await page.getByTestId('input').pressSequentially('alp');
    await expect(page.getByTestId('input')).toHaveValue('alp');

    await expect.poll(() => page.evaluate(() => new FormData(document.querySelector('form') as HTMLFormElement).getAll('search').map(String))).toEqual(['alp']);
  });

  test('submits a default popup input value through native FormData before the popup opens', async ({ page, mode }) => {
    await gotoCombobox(page, mode, 'autocomplete-prerender', { layout: 'popup' });

    await expect.poll(() => page.evaluate(() => new FormData(document.querySelector('form') as HTMLFormElement).getAll('search').map(String))).toEqual(['alpha']);
    await expect(page.getByTestId('input')).toHaveCount(0);
  });

  test('server-renders only the inline input name for native FormData', async ({ page, mode }) => {
    await staticMarkup(page, mode, 'inline');

    expect(await named(page, '')).toBe(1);
    await expect(page.getByTestId('input')).toHaveAttribute('name', 'search');
  });

  test('server-renders only the outside-popup input name for native FormData', async ({ page, mode }) => {
    await staticMarkup(page, mode, 'outside');

    expect(await named(page, '')).toBe(1);
    await expect(page.getByTestId('input')).toHaveAttribute('name', 'search');
  });

  // store.test.tsx (M6 track 11, issue 248; AUT-EDGE-03). Deviation: Base UI names the Root; the fixture names the Field,
  // whose name the Root takes (AUT-FRM-01). The server markup is read with its scripts removed, then the page hydrates.
  test('keeps form value ownership across hydration', { tag: '@coverage' }, async ({ page, mode }) => {
    const namedControls = (): Promise<string[]> =>
      page.evaluate(() => [...document.querySelectorAll('[name="search"]')].map((element) => element.getAttribute('data-testid') ?? element.tagName));

    await staticMarkup(page, mode, 'outside');
    await expect(page.getByTestId('input')).toHaveAttribute('role', 'combobox');
    expect(await namedControls()).toEqual(['input']);

    await gotoCombobox(page, mode, 'autocomplete-prerender', { layout: 'outside' });
    await expect(page.getByTestId('input')).toHaveAttribute('role', 'combobox');
    expect(await namedControls()).toEqual(['input']);
  });

  test('server-renders the default popup input value without a form name before hydration', async ({ page, mode }) => {
    await staticMarkup(page, mode, 'popup');

    expect(await named(page, 'alpha')).toBe(0);
    await expect(page.getByTestId('input')).toHaveCount(0);
  });
});
