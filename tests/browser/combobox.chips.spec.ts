import { type Locator } from '@playwright/test';
import { delayCircuit, expect, markOf, test, type Page, type RenderMode } from './helpers';
import { settle } from './suites/popupFixture';
import { fire, gotoCombobox, moveTo, recorded, type FixtureOptions } from './combobox.helpers';

// Base UI's ComboboxChip.test.tsx, ComboboxChipRemove.test.tsx, ComboboxChips.test.tsx and parts.test.ts (M5 track 10, issue 174)
// on the `combobox-chips` fixture, titles verbatim, every title on both render modes. The fixture renders the page of each test
// from its query (tests/Iodine.Headless.Blazor.Fixtures.Client/Combobox/L4/ComboboxChipsL4Fixture.razor). `settle` is the barrier a
// negative assertion waits behind: every event dispatched before it has reached C#.

/** Opens the fixture and waits behind the barrier, so the chips' own handles (they report no marker of theirs) are attached. */
async function open(page: Page, mode: RenderMode, options: FixtureOptions = {}): Promise<Locator> {
  const fixture = await gotoCombobox(page, mode, 'combobox-chips', options);
  await settle(fixture);
  // The Chips part reports its chips' ids to the combobox module after a render of its own, and the module keeps them on the element
  // under a symbol key (js/combobox.ts `chipIdsKey`): the key navigation sees a chip only once that list has it, so the title waits
  // until the list is as long as the rendered chips.
  if (options.disabled) {
    return fixture; // A disabled root navigates nothing; on WebAssembly its Chips report no ids.
  }
  await expect
    .poll(() =>
      page.getByTestId('chips').evaluate((element) => {
        const key = Object.getOwnPropertySymbols(element).find((symbol) => symbol.description === 'iodine.combobox.chipIds');
        const ids = key ? ((element as unknown as Record<symbol, string[]>)[key] ?? []) : [];
        const chips = element.querySelectorAll('[data-testid^="chip-"]').length;
        return ids.length === chips ? 'ready' : `ids ${ids.length} chips ${chips} key ${Boolean(key)}`;
      }),
    )
    .toBe('ready');
  return fixture;
}

/** A press in the Chips container's padding: the area that is no chip and no input. */
async function pressChipsArea(chips: Locator): Promise<void> {
  await chips.click({ position: { x: 4, y: 4 } });
}

const listbox = (page: Page) => page.getByRole('listbox');

test.describe('<Combobox.Chip />', () => {
  test.describe('prop: disabled', () => {
    test('should prevent keyboard navigation when disabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { disabled: true });
      const chipApple = page.getByTestId('chip-apple');

      // Focus the chip manually (simulating navigation)
      await chipApple.focus();
      // Try to navigate with arrow keys
      await page.keyboard.press('ArrowRight');
      await settle(fixture);

      // The focus should remain on the same chip when disabled
      await expect(chipApple).toBeFocused();
    });

    test('should prevent deletion when disabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { disabled: true });

      // Focus the chip manually
      await page.getByTestId('chip-apple').focus();
      // Try to delete with backspace
      await page.keyboard.press('Backspace');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-apple')).toBeVisible();
    });

    test('should prevent mouse interactions when disabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { disabled: true, values: 'apple' });

      // Chip should not focus input on mouse down when disabled
      await page.getByTestId('chip-apple').click();
      await settle(fixture);

      await expect(page.getByTestId('input')).not.toBeFocused();
    });

    test('should prevent focus when disabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { disabled: true, values: 'apple', input: 'none' });

      const chip = page.getByTestId('chip-apple');
      await chip.click();
      await settle(fixture);

      await expect(chip).not.toBeFocused();
    });
  });

  test.describe('prop: readOnly', () => {
    test('should prevent deletion when readOnly', async ({ page, mode }) => {
      const fixture = await open(page, mode, { readOnly: true });

      // Focus the chip manually
      await page.getByTestId('chip-apple').focus();
      // Try to delete with backspace
      await page.keyboard.press('Backspace');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-apple')).toBeVisible();
    });

    // ComboboxInput.test.tsx (2026-11-30, M6 lane B, issue 467): Backspace in the read-only input, not on a chip, removes nothing.
    test('should handle multiple selection with chips when readOnly', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await open(page, mode, { readOnly: true, input: 'inside' });
      const field = page.getByTestId('input');

      await expect(field).toHaveAttribute('aria-readonly', 'true');

      await field.click();
      await page.keyboard.press('Backspace');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-banana')).toBeVisible();
    });

    test('should prevent navigation when readOnly and also prevent deletion', async ({ page, mode }) => {
      const fixture = await open(page, mode, { readOnly: true });
      const chipApple = page.getByTestId('chip-apple');

      // Focus the first chip
      await chipApple.focus();

      // Navigation should be blocked
      await page.keyboard.press('ArrowRight');
      await settle(fixture);
      await expect(chipApple).toBeFocused();

      // Deletion should be blocked
      await page.keyboard.press('Delete');
      await settle(fixture);
      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-banana')).toBeVisible();
    });

    test('moves focus to the input when a chip is pressed while readOnly', async ({ page, mode }) => {
      await open(page, mode, { readOnly: true, values: 'apple', input: 'inside' });

      await page.getByTestId('chip-apple').click();

      await expect(page.getByTestId('input')).toBeFocused();
    });
  });

  test.describe('interaction behavior', () => {
    test('does not dismiss the popup when clicking a chip (outsidePress is blocked)', async ({ page, mode }) => {
      const fixture = await open(page, mode, { popup: true, defaultOpen: true, items: 'a|b' });

      await expect(listbox(page)).toBeVisible();

      await page.getByTestId('chip-apple').click();
      await settle(fixture);

      await expect(listbox(page)).toBeVisible();
    });

    test('closes the popup when a chip receives focus', async ({ page, mode }) => {
      const fixture = await open(page, mode, { popup: true, defaultOpen: true, items: 'a|b' });

      const input = page.getByTestId('input');
      await expect(listbox(page)).toBeVisible();

      await input.click();
      // Readiness: the click's open request has reached C# (a focus-out right behind it can be missed on Server, see the report).
      await settle(fixture);
      await page.getByTestId('chip-apple').focus();

      await expect(listbox(page)).toHaveCount(0);
    });

    test('should handle keyboard navigation when enabled', async ({ page, mode }) => {
      await open(page, mode, { values: 'apple,banana,cherry' });
      const chipApple = page.getByTestId('chip-apple');
      const input = page.getByTestId('input');

      // Focus the first chip
      await chipApple.focus();

      // Navigate right
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('chip-banana')).toBeFocused();

      // Navigate right again
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('chip-cherry')).toBeFocused();

      // Navigate right at the end should focus input
      await page.keyboard.press('ArrowRight');
      await expect(input).toBeFocused();

      // Navigate left from first chip should also focus input
      await chipApple.focus();
      await page.keyboard.press('ArrowLeft');
      await expect(input).toBeFocused();
    });

    test('returns focus to the input for activation, vertical navigation, and text entry', async ({ page, mode }) => {
      await open(page, mode, { values: 'apple', popup: true, items: 'banana' });
      const chip = page.getByTestId('chip-apple');
      const input = page.getByTestId('input');

      await chip.focus();
      await page.keyboard.press('Enter');
      await expect(input).toBeFocused();

      await chip.focus();
      await page.keyboard.press(' ');
      await expect(input).toBeFocused();

      await chip.focus();
      await page.keyboard.press('ArrowDown');
      await expect(input).toBeFocused();
      await expect(listbox(page)).toBeVisible();

      await page.keyboard.press('Escape');
      // The Escape closes the popup (a round trip on Server) before the chip takes the focus again.
      await expect(listbox(page)).toHaveCount(0);
      await chip.focus();
      await page.keyboard.press('ArrowUp');
      await expect(input).toBeFocused();
      await expect(listbox(page)).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(listbox(page)).toHaveCount(0);
      await chip.focus();
      await page.keyboard.press('a');
      await expect(input).toBeFocused();
    });

    for (const key of ['ArrowDown', 'ArrowUp']) {
      test(`focuses a conditional input when reopening from a chip with ${key}`, async ({ page, mode }) => {
        const fixture = await open(page, mode, { values: 'apple', input: 'conditional', controlled: true, defaultOpen: true, popup: true, items: 'banana' });
        const chip = page.getByTestId('chip-apple');

        await page.getByRole('combobox').click();
        await settle(fixture);
        await page.keyboard.press('ArrowLeft');

        await expect(page.getByRole('combobox')).toHaveCount(0);
        await expect(chip).toBeFocused();

        await page.keyboard.press(key);

        await expect(page.getByRole('combobox')).toBeFocused();
      });
    }

    test('leaves focus on a chip for modified printable keys', async ({ page, mode }) => {
      const fixture = await open(page, mode, { values: 'apple' });
      const chip = page.getByTestId('chip-apple');

      await chip.focus();
      await page.keyboard.press('Control+a');
      await settle(fixture);
      await expect(chip).toBeFocused();

      await page.keyboard.press('Meta+a');
      await settle(fixture);
      await expect(chip).toBeFocused();

      await page.keyboard.press('Alt+a');
      await settle(fixture);
      await expect(chip).toBeFocused();
    });

    test('handles Delete as a chip removal key', async ({ page, mode }) => {
      const fixture = await open(page, mode);

      await page.getByTestId('chip-apple').focus();
      await page.keyboard.press('Delete');

      await expect(fixture).toHaveAttribute('data-value-changes', 'banana:none');
    });

    test('focuses the next chip after removing a chip rendered from the value', async ({ page, mode }) => {
      await open(page, mode, { values: 'apple,banana,cherry', fromValue: true, input: 'inside' });

      await page.getByTestId('chip-banana').focus();
      await page.keyboard.press('Delete');

      await expect(page.getByTestId('chip-cherry')).toBeFocused();
    });

    test('mirrors chip keyboard navigation in RTL mode', async ({ page, mode }) => {
      await open(page, mode, { rtl: true, input: 'inside' });
      const chipApple = page.getByTestId('chip-apple');
      const chipBanana = page.getByTestId('chip-banana');
      const input = page.getByTestId('input');

      await input.focus();
      await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(0, 0));

      await page.keyboard.press('ArrowRight');
      await expect(chipBanana).toBeFocused();

      await page.keyboard.press('ArrowRight');
      await expect(chipApple).toBeFocused();

      await page.keyboard.press('ArrowRight');
      await expect(input).toBeFocused();

      await chipApple.focus();

      await page.keyboard.press('ArrowLeft');
      await expect(chipBanana).toBeFocused();

      await page.keyboard.press('ArrowLeft');
      await expect(input).toBeFocused();
    });

    test('should navigate through only rendered chips', async ({ page, mode }) => {
      await open(page, mode, { values: 'apple,banana,cherry', fromValue: true, slice: 2, input: 'inside' });
      const chipBanana = page.getByTestId('chip-banana');
      const input = page.getByTestId('input');

      await input.focus();
      await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(0, 0));

      await page.keyboard.press('ArrowLeft');
      await expect(chipBanana).toBeFocused();

      await page.keyboard.press('ArrowRight');
      await expect(input).toBeFocused();

      await chipBanana.focus();

      await page.keyboard.press('ArrowRight');
      await expect(input).toBeFocused();
    });

    test('should handle deletion when enabled', async ({ page, mode }) => {
      const fixture = await open(page, mode);

      // Focus the chip and delete it
      await page.getByTestId('chip-apple').focus();
      await page.keyboard.press('Backspace');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual(['banana:none']);
    });

    test('should focus input on mouse down when enabled', async ({ page, mode }) => {
      await open(page, mode, { values: 'apple' });

      await page.getByTestId('chip-apple').click();

      await expect(page.getByTestId('input')).toBeFocused();
    });
  });
});

test.describe('<Combobox.ChipRemove />', () => {
  test.describe('prop: disabled', () => {
    test('should not remove chip when disabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { disabled: true, remove: true });

      // Deviation (2026-11-10): Playwright waits for a button with `aria-disabled` to be enabled, so the click is forced; it is still
      // a real pointer press at the button's centre.
      await page.getByTestId('remove-apple').click({ force: true });
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-apple')).toBeVisible();
    });
  });

  test.describe('prop: readOnly', () => {
    test('should not remove chip when readOnly', async ({ page, mode }) => {
      const fixture = await open(page, mode, { readOnly: true, remove: true });

      // The read-only remove button is `aria-disabled` too: the click is forced as above.
      await page.getByTestId('remove-apple').click({ force: true });
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(page.getByTestId('chip-apple')).toBeVisible();
    });

    test('should be focusable but not functional when readOnly', async ({ page, mode }) => {
      const fixture = await open(page, mode, { readOnly: true, remove: true, values: 'apple', input: 'none' });

      const remove = page.getByTestId('remove-apple');

      // Should be focusable
      await remove.focus();
      await expect(remove).toBeFocused();

      // But should not trigger action
      await page.keyboard.press('Enter');
      await settle(fixture);
      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(remove).toBeVisible();
    });
  });

  test.describe('interaction behavior', () => {
    test('should remove chip on click when enabled', async ({ page, mode }) => {
      const fixture = await open(page, mode, { remove: true });

      await page.getByTestId('remove-apple').click();
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual(['banana:chip-remove-press']);
    });

    test('should focus input after removing chip', async ({ page, mode }) => {
      await open(page, mode, { remove: true, values: 'apple' });

      await page.getByTestId('remove-apple').click();

      await expect(page.getByTestId('input')).toBeFocused();
    });

    test('should keep the popup open while removing a chip', async ({ page, mode }) => {
      const fixture = await open(page, mode, { popup: true, items: 'apple|banana', trigger: true, remove: true, values: 'apple' });

      await page.getByRole('button', { name: 'Open' }).click();
      await expect(listbox(page)).toBeVisible();

      await page.getByTestId('remove-apple').click();
      await settle(fixture);

      await expect(listbox(page)).toBeVisible();
      await expect(page.getByTestId('input')).toBeFocused();
    });

    test('keeps a popup input focused when removing a chip rendered outside the popup', async ({ page, mode }) => {
      await open(page, mode, { popup: true, items: 'apple|banana', trigger: true, remove: true, values: 'apple', fromValue: true, input: 'popup' });

      await page.getByRole('combobox').click();
      const input = page.getByTestId('input');
      await expect(input).toBeVisible();
      await expect(input).toBeFocused();

      await page.getByTestId('remove-apple').click();

      await expect(page.getByTestId('remove-apple')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(input).toBeFocused();
      await expect(page.getByRole('option', { name: 'apple' })).toHaveAttribute('aria-selected', 'false');
    });

    test('should prevent event propagation', async ({ page, mode }) => {
      const fixture = await open(page, mode, { clicks: true, remove: true, values: 'apple' });

      await page.getByTestId('remove-apple').click();
      await settle(fixture);

      // Remove click should happen but not propagate to chip
      expect(await recorded(fixture, 'data-remove-clicks')).toHaveLength(1);
      expect(await recorded(fixture, 'data-chip-clicks')).toHaveLength(0);
    });

    test('allows click and keyboard events to propagate when requested', async ({ page, mode }) => {
      const fixture = await open(page, mode, { clicks: true, allowPropagation: true, remove: true, values: 'apple' });

      const remove = page.getByTestId('remove-apple');
      await remove.click();
      if (mode === 'server') {
        // ADR 01 relaxation (CMB-EVT-09's ChipRemove clause, KEY-10, PTR-10; §9, 2026-11-11): on Server the consumer's
        // allowPropagation() arrives after the dispatch, so the remove point's fallback stops the click and the keydown.
        await expect(fixture).toHaveAttribute('data-value-changes', ':chip-remove-press');
        await remove.focus();
        await page.keyboard.press('Enter');
        await expect(fixture).toHaveAttribute('data-value-changes', ':chip-remove-press :chip-remove-press');
        await settle(fixture);
        expect(await recorded(fixture, 'data-chip-clicks')).toEqual([]);
        expect(await recorded(fixture, 'data-chip-keydowns')).toEqual([]);
        return;
      }
      await expect(fixture).toHaveAttribute('data-chip-clicks', 'x');
      await settle(fixture);
      expect(await recorded(fixture, 'data-chip-clicks')).toHaveLength(1);

      await remove.focus();
      await page.keyboard.press('Enter');
      await expect(fixture).toHaveAttribute('data-chip-keydowns', /Enter/);
    });

    for (const rootProps of [{ disabled: true }, { readOnly: true }]) {
      test(`ignores click and keyboard activation on a non-native button: ${rootProps.disabled ? '{ disabled: true }' : '{ readOnly: true }'}`, async ({ page, mode }) => {
        const fixture = await open(page, mode, { ...rootProps, nonNative: true, remove: true, values: 'apple', input: 'none' });

        // Deviation (2026-11-10): Base UI dispatches a bare `click` and a bare `keydown`; the click here is a real pointer press
        // (forced, since the part is `aria-disabled`) and the key a real Enter on the focused part, which reach every handler the
        // two dispatched events do.
        const remove = page.getByTestId('remove-apple');
        await remove.click({ force: true });
        await remove.focus();
        await page.keyboard.press('Enter');
        await settle(fixture);

        expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      });
    }

    test('removes a chip with Space but ignores unrelated keys', async ({ page, mode }) => {
      const fixture = await open(page, mode, { remove: true, input: 'none' });

      const remove = page.getByTestId('remove-apple');
      await remove.focus();
      await page.keyboard.press('ArrowDown');
      await settle(fixture);
      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);

      await page.keyboard.press(' ');
      await expect(fixture).toHaveAttribute('data-value-changes', 'banana:chip-remove-press');
      await settle(fixture);
      expect(await recorded(fixture, 'data-value-changes')).toEqual(['banana:chip-remove-press']);
    });

    test('keeps a different active item highlighted when removing a chip', async ({ page, mode }) => {
      const fixture = await open(page, mode, { popup: true, defaultOpen: true, remove: true, optionSuffix: true, items: 'apple|banana' });

      const apple = page.getByRole('option', { name: 'apple option' });
      await expect(apple).toBeVisible();
      await moveTo(page, apple);
      await expect(apple).toHaveAttribute('data-highlighted', '');
      // Deviation (2026-11-10): Base UI's `fireEvent.click` moves no pointer. A real click moves the pointer off the item, and the item's
      // pointer leave clears its highlight itself, so the click is dispatched where the pointer rests.
      await fire(page.getByTestId('remove-banana'), 'click');
      await settle(fixture);

      await expect(apple).toHaveAttribute('data-highlighted', '');
    });

    test('removes a filtered-out chip without clearing the visible highlight', async ({ page, mode }) => {
      const fixture = await open(page, mode, { popup: true, defaultOpen: true, remove: true, optionSuffix: true, items: 'banana' });

      const banana = page.getByRole('option', { name: 'banana option' });
      await expect(banana).toBeVisible();
      await moveTo(page, banana);
      await expect(banana).toHaveAttribute('data-highlighted', '');
      // Deviation (2026-11-10): as above, the click is dispatched where the pointer rests.
      await fire(page.getByTestId('remove-apple'), 'click');
      await settle(fixture);

      await expect(banana).toHaveAttribute('data-highlighted', '');
    });

    test('records pointer-origin removal when clearing the highlighted item', async ({ page, mode }) => {
      await open(page, mode, { popup: true, defaultOpen: true, remove: true, optionSuffix: true, items: 'apple', values: 'apple', input: 'none' });

      const apple = page.getByRole('option', { name: 'apple option' });
      await expect(apple).toBeVisible();
      await moveTo(page, apple, { unanchored: true });
      await expect(apple).toHaveAttribute('data-highlighted', '');
      await page.getByTestId('remove-apple').click();

      await expect(apple).not.toHaveAttribute('data-highlighted', '');
    });

    test('should handle keyboard activation', async ({ page, mode }) => {
      const fixture = await open(page, mode, { remove: true });

      await page.getByTestId('remove-apple').focus();
      await page.keyboard.press('Enter');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual(['banana:chip-remove-press']);
    });
  });
});

test.describe('<Combobox.Chips />', () => {
  test('focuses the input when clicking anywhere in the Chips area', async ({ page, mode }) => {
    await open(page, mode, { values: 'apple', input: 'inside' });

    const chips = page.getByTestId('chips');
    const chip = page.getByTestId('chip-apple');
    const input = page.getByTestId('input');

    await expect(input).not.toBeFocused();

    await pressChipsArea(chips);
    await expect(input).toBeFocused();

    // Blur and click on a chip: input should still receive focus.
    await input.evaluate((element: HTMLInputElement) => element.blur());
    await expect(input).not.toBeFocused();
    await chip.click();
    await expect(input).toBeFocused();
  });

  test('lets onMouseDown prevent the built-in focus and open behavior', async ({ page, mode }) => {
    const fixture = await open(page, mode, { chipsMouseDown: true, popup: true, items: 'apple|banana', values: 'apple', input: 'inside' });

    await pressChipsArea(page.getByTestId('chips'));
    await settle(fixture);

    expect(await recorded(fixture, 'data-chips-mousedowns')).toHaveLength(1);
    if (mode === 'server') {
      // ADR 01 Amendments 2026-11-10 (press): on Server the veto falls back to run. The press focuses and opens, and the handler still ran once.
      await expect(page.getByTestId('input')).toBeFocused();
      await expect(listbox(page)).toBeVisible();
      return;
    }
    await expect(page.getByTestId('input')).not.toBeFocused();
    await expect(listbox(page)).toHaveCount(0);
  });

  test('lets nested chip onMouseDown prevent the built-in focus and open behavior', async ({ page, mode }) => {
    const fixture = await open(page, mode, { chipMouseDown: true, popup: true, items: 'apple|banana', values: 'apple', input: 'inside' });

    await page.getByTestId('chip-apple').click();
    await settle(fixture);

    expect(await recorded(fixture, 'data-chip-mousedowns')).toHaveLength(1);
    if (mode === 'server') {
      // ADR 01 Amendments 2026-11-10 (press) and ADR 04 Amendments 2026-11-11 (the chip's handle): on Server the chip's veto
      // falls back to run. The press focuses and opens, and the chip's handler still ran once, from its handle's report.
      await expect(page.getByTestId('input')).toBeFocused();
      await expect(listbox(page)).toBeVisible();
      return;
    }
    await expect(page.getByTestId('input')).not.toBeFocused();
    await expect(listbox(page)).toHaveCount(0);
  });

  test('lets nested chip onContextMenu call preventBaseUIHandler', async ({ page, mode }) => {
    const fixture = await open(page, mode, { chipContextMenu: true, values: 'apple', input: 'inside' });

    // Deviation (2026-11-10): a real right click also presses (`mousedown`, button 2) before the `contextmenu`; Base UI fires only
    // the `contextmenu`. The assertion (the consumer's handler runs once and nothing throws) is Base UI's.
    await page.getByTestId('chip-apple').click({ button: 'right' });
    await settle(fixture);

    expect(await recorded(fixture, 'data-chip-contextmenus')).toHaveLength(1);
  });

  test('does not treat chip remove presses as chips-area presses', async ({ page, mode }) => {
    const fixture = await open(page, mode, { remove: true, popup: true, items: 'apple|banana', values: 'apple', input: 'inside' });

    const remove = page.getByTestId('remove-apple');
    await remove.hover();
    await page.mouse.down();
    try {
      await settle(fixture);
      await expect(listbox(page)).toHaveCount(0);
    } finally {
      await page.mouse.up();
    }
  });

  test('does not focus or open when disabled by Field.Root', async ({ page, mode }) => {
    const fixture = await open(page, mode, { field: true, popup: true, items: 'apple|banana', values: 'apple', input: 'inside' });

    await pressChipsArea(page.getByTestId('chips'));
    await settle(fixture);

    await expect(page.getByTestId('input')).not.toBeFocused();
    await expect(listbox(page)).toHaveCount(0);
  });

  test('focuses the input and opens when readOnly', async ({ page, mode }) => {
    await open(page, mode, { readOnly: true, popup: true, items: 'apple|banana', values: 'apple', input: 'inside' });

    await pressChipsArea(page.getByTestId('chips'));

    await expect(page.getByTestId('input')).toBeFocused();
    await expect(listbox(page)).toBeVisible();
  });

  test('opens and focuses an input rendered inside the popup when the chips area is pressed', async ({ page, mode }) => {
    await open(page, mode, { popup: true, items: 'apple|banana', trigger: true, values: 'apple', input: 'popup' });

    await pressChipsArea(page.getByTestId('chips'));

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('input')).toBeFocused();
  });

  test('clears the highlighted chip when the popup opens', async ({ page, mode }) => {
    await open(page, mode, { popup: true, items: 'banana', values: 'apple', input: 'inside' });

    const input = page.getByTestId('input');
    await input.focus();
    await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(0, 0));
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('chip-apple')).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await expect(listbox(page)).toBeVisible();

    await input.focus();
    await input.evaluate((element: HTMLInputElement) => element.setSelectionRange(0, 0));
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('chip-apple')).toBeFocused();
  });
});

test.describe('Combobox part utilities', () => {
  // parts.test.ts is a unit test of `getIndexAfterChipRemoval`; the browser test is the same behaviour through the real parts:
  // removing the only chip (a chip rendered from the value) leaves no chip to focus, so the focus goes to the input.
  test('returns no index after removing the only chip', async ({ page, mode }) => {
    const fixture = await open(page, mode, { values: 'apple', fromValue: true, input: 'inside' });

    await page.getByTestId('chip-apple').focus();
    await page.keyboard.press('Backspace');

    await expect(fixture).toHaveAttribute('data-value-changes', ':none');
    await expect(page.getByTestId('chip-apple')).toHaveCount(0);
    await expect(page.getByTestId('input')).toBeFocused();
  });
});

// The reviews of 2026-12-23. Blazor skips an application's own chip while the text it is given stays the same, so nothing told the
// chip of the new value the application had loaded for it: its remove button and its keys then did nothing, or, taken by the
// place C# knew, removed another chip. The chip now asks for a render of its own.
test.describe("port: an application's own chips, whose values it loads again", () => {
  /** The circuit's delay each way. */
  const DELAY = 50;
  const names = (page: Page): Promise<string[]> =>
    page.locator('[aria-label^="Remove "]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')!.slice('Remove '.length)));

  /** Opens the page and presses the button that loads the values again. */
  async function reload(page: Page, mode: RenderMode, order: string): Promise<void> {
    if (mode === 'server') {
      await delayCircuit(page, DELAY);
    }
    await gotoCombobox(page, mode, 'combobox-root-b', { case: 'chips', defaultValues: 'Bern,Oslo,Lima,Elis', reload: order });
    // The chips' first renders and the page's report of their order.
    await page.waitForTimeout(8 * DELAY);
    await page.getByTestId('reload').click();
  }

  for (const order of ['same', 'reversed'] as const) {
    test(`port: the remove button and Backspace remove the chip they are on after a load in the ${order} order`, { tag: '@coverage' }, async ({ page, mode }) => {
      await reload(page, mode, order);
      await expect(page.getByTestId('reload')).toHaveAttribute('data-loads', '2');
      await page.waitForTimeout(6 * DELAY);

      await page.getByLabel('Remove Oslo').click();
      const left = order === 'same' ? ['Bern', 'Lima', 'Elis'] : ['Elis', 'Lima', 'Bern'];
      await expect.poll(() => names(page)).toEqual(left);
      await page.waitForTimeout(6 * DELAY);
      await page.getByTestId('input').focus();
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Backspace');

      await expect.poll(() => names(page)).toEqual(left.slice(0, 2));
    });

    for (const wait of [0, 60, 110, 160]) {
      test(`port: a remove button pressed ${wait} ms after a load in the ${order} order removes no other chip`, { tag: order === 'same' ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
        await reload(page, mode, order);
        await page.waitForTimeout(wait);
        // At once: between a mouse's aim and its press the chips may move.
        await page.getByLabel('Remove Oslo').evaluate((button: HTMLButtonElement) => button.click());
        await page.waitForTimeout(8 * DELAY);

        // WebAssembly removes Oslo. On Server the button may still be about the value the application replaced, and does nothing.
        expect((await names(page)).filter((name) => name !== 'Oslo' || mode === 'wasm').sort()).toEqual(['Bern', 'Elis', 'Lima']);
      });
    }
  }
});

// ADR 04 Amendments 2026-12-25, "chips without a key": Blazor then gives a removed chip's element to the next value and takes the last
// element away. A React child without a `key` in a list is an error to Base UI's consumer; in Blazor it is allowed.
test.describe('port: the keys and presses on chips with and without a @key', () => {
  const names = (page: Page): Promise<string[]> =>
    page.locator('[aria-label^="Remove "]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')!.slice('Remove '.length)));

  async function open(page: Page, mode: RenderMode, delay: number, keyed: boolean, query: Record<string, string> = {}): Promise<void> {
    if (mode === 'server') {
      await delayCircuit(page, delay);
    }
    await gotoCombobox(page, mode, 'combobox-root-b', { case: 'chips', defaultValues: 'Bern,Oslo,Lima,Elis', ...(keyed ? {} : { keyed: 'false' }), ...query });
    // The chips' first renders and the page's report of their order.
    await page.waitForTimeout(8 * delay);
  }

  for (const keyed of [true, false]) {
    const withKey = keyed ? 'with' : 'without';
    for (const [pace, delay] of [[20, 50], [120, 50], [400, 50]] as const) {
      for (const [lefts, left, focused] of [[2, ['Bern', 'Oslo'], 'Oslo'], [4, ['Lima', 'Elis'], 'Lima']] as const) {
        const title = `port: two Deletes behind ${lefts} ArrowLefts remove that chip and the next one ${withKey} a @key: ${pace} ms a key, ${delay} ms each way`;
        test(title, { tag: markOf(title, keyed || lefts === 2 ? '@coverage-wasm' : []) }, async ({ page, mode }) => {
          await open(page, mode, delay, keyed);
          await page.getByTestId('input').focus();
          for (const key of [...Array.from({ length: lefts }, () => 'ArrowLeft'), 'Delete', 'Delete']) {
            await page.keyboard.press(key);
            await page.waitForTimeout(pace);
          }

          await expect.poll(() => names(page)).toEqual(left);
          await page.waitForTimeout(4 * delay);
          expect(await names(page)).toEqual(left);
          await expect(page.getByLabel(focused, { exact: true })).toBeFocused();
        });
      }
    }

    for (const [pace, delay] of [[30, 100], [120, 100]] as const) {
      test(`port: the remove buttons of three chips ${withKey} a @key, pressed one after the other, remove those chips: ${pace} ms a press, ${delay} ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        await open(page, mode, delay, keyed);
        for (const name of ['Bern', 'Oslo', 'Lima']) {
          // In one step: between a mouse's aim and its press the chips may move, and without a @key a button found before can be the next chip's.
          await page.evaluate((label) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click(), `Remove ${name}`);
          await page.waitForTimeout(pace);
        }

        await expect.poll(() => names(page)).toEqual(['Elis']);
        await page.waitForTimeout(4 * delay);
        expect(await names(page)).toEqual(['Elis']);
      });
    }

    // Two changes of the application's on their way: the page shows the first one, and C# is two renders ahead of what it has heard of.
    // The page shows the second 550 ms after the first, so a press right behind the first, or 40 ms later, is between them.
    for (const by of ['remove button', 'Delete'] as const) {
      for (const wait of [0, 40]) {
        test(`port: a chip's ${by} ${wait} ms after the page shows the first of two new orders removes that chip ${withKey} a @key`, { tag: keyed ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
          await open(page, mode, 300, keyed, { turns: 'true' });

          const pressed = await page.evaluate(async ([way, ms, awaits]) => {
            const pause = (time: number): Promise<void> => new Promise((done) => setTimeout(done, time));
            const turn = document.querySelector<HTMLButtonElement>('[data-testid=turn]')!;
            // The page's own change, not a timer: on a busy machine both orders can come between two looks.
            const turned = new Promise<void>((done) => {
              const observer = new MutationObserver(() => {
                if (document.querySelector('[aria-label="Remove Bern"], [aria-label="Remove Elis"]')?.getAttribute('aria-label') === 'Remove Elis') {
                  observer.disconnect();
                  done();
                }
              });
              observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
            });
            turn.click();
            await pause(550);
            turn.click();
            if (awaits) {
              await turned;
            }
            if (!awaits || ms > 0) {
              await pause(ms);
            }
            const button = document.querySelector<HTMLButtonElement>('[aria-label^="Remove "]')!;
            const name = button.getAttribute('aria-label')!.slice('Remove '.length);
            if (way === 'Delete') {
              const chip = document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
              chip.focus();
              chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
            } else {
              button.click();
            }
            return name;
          }, [by, wait, mode === 'server'] as const);

          expect(pressed).toBe(mode === 'server' ? 'Elis' : 'Bern');
          const left = ['Bern', 'Oslo', 'Lima', 'Elis'].filter((name) => name !== pressed);
          await expect.poll(() => names(page)).toEqual(left);
          await page.waitForTimeout(600);
          expect(await names(page)).toEqual(left);
        });
      }
    }
  }
});
