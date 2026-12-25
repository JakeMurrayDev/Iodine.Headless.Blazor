import { type Locator } from '@playwright/test';
import { delayCircuit, delayCircuitMessages, expect, holdCircuit, isScrollLocked, splitMessages, test, writeClipboard, type Page, type RenderMode } from './helpers';
import { center, gotoCombobox, moveTo, recorded, touchTest, type FixtureOptions } from './combobox.helpers';
import { settle } from './suites/popupFixture';

// ComboboxRoot.test.tsx, lines 4000-9999, ported at L4 (M5 track 10, issue 174): Base UI's titles verbatim, on the `combobox-root-b`
// fixture (tests/Iodine.Headless.Blazor.Fixtures.Client/Combobox/L4/ComboboxRootBL4Fixture.razor), every title on both render modes.
// The fixture's `case` and flags pick the test's rendering; its callbacks are recorded as the container's `data-*` attributes.

const FIXTURE = 'combobox-root-b';

function gotoRoot(page: Page, mode: RenderMode, options: FixtureOptions = {}): Promise<Locator> {
  return gotoCombobox(page, mode, FIXTURE, options);
}

function input(page: Page): Locator {
  return page.getByTestId('input');
}

/** Base UI's `user.clear`: select all, then delete. */
async function clearInput(field: Locator): Promise<void> {
  await field.press('ControlOrMeta+a');
  await field.press('Backspace');
}

/** Presses an item with the real pointer once its popup is positioned. */
async function pressOption(option: Locator): Promise<void> {
  const point = await center(option);
  await option.page().mouse.click(point.x, point.y);
}

/** The value of the last `highlights` entry (`value:reason:index`), Base UI's `onItemHighlighted.mock.lastCall?.[0]`. */
async function lastHighlight(fixture: Locator): Promise<string | undefined> {
  return (await recorded(fixture, 'data-highlights')).at(-1)?.split(':')[0];
}

function scrollTopOf(target: Locator): Promise<number> {
  return target.evaluate((element) => element.scrollTop);
}

function setScrollTop(target: Locator, top: number | 'end'): Promise<void> {
  return target.evaluate((element, value) => {
    element.scrollTop = value === 'end' ? element.scrollHeight : value;
  }, top);
}

function selection(field: Locator): Promise<{ start: number | null; end: number | null }> {
  return field.evaluate((element) => ({ start: (element as HTMLInputElement).selectionStart, end: (element as HTMLInputElement).selectionEnd }));
}

/** An IME composition, as the browser reports it: Chrome's composition events and input events, from the DevTools protocol. */
async function composeText(page: Page, steps: readonly string[], commit: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  for (const text of steps) {
    await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  }
  await session.send('Input.insertText', { text: commit });
  await session.detach();
}

const ARROW_ROWS = '1,2,3|4,5,6';
const UNEVEN_ROWS = '1,2,3|4,5|6,7,8,9,10';

test.describe('<Combobox.Root />', () => {
  test.describe('keyboard interaction', () => {
    test('Escape closes the popup without committing when nothing highlighted', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'a|b', defaultOpen: true });

      await expect(page.getByRole('listbox')).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(input(page)).toHaveValue('');
    });

    test('bubbles Escape key when rendered inline without Positioner/Popup', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', inline: true, defaultOpen: true, outer: true });

      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();

      await page.keyboard.press('Escape');
      await settle(fixture);

      expect(await recorded(fixture, 'data-outer-escapes')).toHaveLength(1);
    });

    test('keeps input value on Enter when inline and no item is highlighted', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'Apple|Banana', inline: true });

      const field = input(page);
      await field.click();
      await field.pressSequentially('Ba');

      await expect(field).toHaveValue('Ba');
      await expect(field).not.toHaveAttribute('aria-activedescendant');

      await field.press('Enter');

      await expect(field).toHaveValue('Ba');
    });

    test('bubbles Escape key when list is empty and popup hidden with CSS', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { emptyItems: true, defaultOpen: true, outer: true });

      const positioner = page.getByTestId('positioner');
      await expect(positioner).toBeAttached();
      await positioner.evaluate((element) => {
        element.style.display = 'none';
      });

      await page.getByRole('combobox').click();
      await page.keyboard.press('Escape');
      await settle(fixture);

      expect(await recorded(fixture, 'data-outer-escapes')).toHaveLength(1);
    });

    test('does not bubble Escape key when Empty component is present', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { emptyItems: true, defaultOpen: true, outer: true, empty: true });

      const positioner = page.getByTestId('positioner');
      await expect(positioner).toBeAttached();
      await positioner.evaluate((element) => {
        element.style.display = 'none';
      });

      await page.getByRole('combobox').click();
      await page.keyboard.press('Escape');
      await settle(fixture);

      expect(await recorded(fixture, 'data-outer-escapes')).toHaveLength(0);
    });
  });

  test.describe('scroll locking', () => {
    test.describe('touch scroll lock', () => {
      touchTest('applies scroll lock when a touch-opened popup covers the viewport width', async ({ touchPage: page, mode }) => {
        await gotoRoot(page, mode, { items: 'Apple', modal: true, trigger: true, positionerWidth: 'full' });

        await page.getByTestId('trigger').tap();
        await expect(page.getByRole('listbox')).toBeVisible();

        await expect.poll(() => isScrollLocked(page)).toBe(true);
      });

      touchTest('does not apply scroll lock when a touch-opened popup is narrower than the viewport', async ({ touchPage: page, mode }) => {
        const fixture = await gotoRoot(page, mode, { items: 'Apple', modal: true, trigger: true, positionerWidth: '240px' });

        await page.getByTestId('trigger').tap();
        await expect(page.getByRole('listbox')).toBeVisible();
        await settle(fixture);
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

        expect(await isScrollLocked(page)).toBe(false);
      });
    });
  });

  test('does not open on programmatic input events', async ({ page, mode }) => {
    const fixture = await gotoRoot(page, mode, { items: 'Darlinghurst|Sydney' });

    // Deviation (2026-11-11): Base UI's `fireEvent.change` sets the value from script and dispatches the event; a real input is never programmatic.
    await input(page).evaluate((element) => {
      const field = element as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Darlinghurst');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(fixture);

    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('opens on paste input events', async ({ page, mode }) => {
    await gotoRoot(page, mode, { items: 'Darlinghurst|Sydney' });

    await writeClipboard(page, 'Darlinghurst');
    await input(page).focus();
    await page.keyboard.press('ControlOrMeta+v');

    await expect(page.getByRole('listbox')).toBeVisible();
  });

  test.describe('prop: disabled', () => {
    test('should prevent keyboard interactions when disabled', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', disabled: true });

      // `user.type` clicks the element and types into whatever has focus; a disabled input takes neither.
      await input(page).click({ force: true });
      await page.keyboard.type('a');
      await settle(fixture);

      await expect(page.getByRole('listbox')).toHaveCount(0);
    });
  });

  test.describe('prop: readOnly', () => {
    test('should render readOnly state on the input', async ({ page, mode }) => {
      await gotoRoot(page, mode, { readOnly: true });

      await expect(input(page)).toHaveAttribute('aria-readonly', 'true');
      await expect(input(page)).toHaveAttribute('readonly');
    });

    test('should expose aria-autocomplete="none" when readOnly', async ({ page, mode }) => {
      await gotoRoot(page, mode, { readOnly: true });

      await expect(input(page)).toHaveAttribute('aria-autocomplete', 'none');
    });

    test('should open the popup from the input and the trigger when readOnly', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'a|b', readOnly: true, trigger: true });

      await input(page).click();
      await expect(page.getByRole('listbox')).toHaveAttribute('aria-readonly', 'true');

      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);

      await page.getByTestId('trigger').click();
      await expect(page.getByRole('listbox')).toBeVisible();
    });

    test('should browse the items with the arrow keys when readOnly', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'a|b', readOnly: true });

      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();

      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'a', exact: true })).toHaveAttribute('data-highlighted', '');

      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'b', exact: true })).toHaveAttribute('data-highlighted', '');
    });

    test('should prevent value changes when readOnly with items', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', readOnly: true, defaultOpen: true });

      await pressOption(page.getByRole('option', { name: 'a', exact: true }));
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
    });

    test('should not submit the form with Enter on a highlighted item when readOnly', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', readOnly: true, form: true });

      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();

      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'a', exact: true })).toHaveAttribute('data-highlighted', '');

      await page.keyboard.press('Enter');
      await settle(fixture);

      expect(await recorded(fixture, 'data-submits')).toEqual([]);
    });

    test('should report arrow-key highlights as keyboard-driven when readOnly', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', readOnly: true });

      // Opening by pointer marks pointer activity, which the arrow key must clear.
      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();
      await settle(fixture);
      const before = (await recorded(fixture, 'data-highlights')).length;

      await page.keyboard.press('ArrowDown');

      await expect
        .poll(async () => (await recorded(fixture, 'data-highlights')).slice(before))
        .toContain('a:keyboard:0');
    });

    test('should not commit a value with Enter on a highlighted item when readOnly', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a|b', readOnly: true });

      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();

      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'a', exact: true })).toHaveAttribute('data-highlighted', '');

      await page.keyboard.press('Enter');
      await settle(fixture);

      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
      await expect(input(page)).toHaveValue('');
    });
  });

  test.describe('prop: grid', () => {
    test('arrow keys navigate across rows and columns in grid mode', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: ARROW_ROWS, defaultOpen: true });

      await input(page).click();
      await expect(page.getByRole('grid')).toBeVisible();

      const steps: [string, string][] = [
        ['ArrowDown', '1'],
        ['ArrowRight', '2'],
        ['ArrowRight', '3'],
        ['ArrowDown', '6'],
        ['ArrowLeft', '5'],
        ['ArrowUp', '2'],
      ];
      for (const [key, expected] of steps) {
        await page.keyboard.press(key);
        await expect.poll(() => lastHighlight(fixture)).toBe(expected);
      }
    });

    test('does not re-report the highlight on keys the grid does not handle', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: '1,2|3,4', defaultOpen: true });

      await input(page).click();
      await expect(page.getByRole('grid')).toBeVisible();

      await page.keyboard.press('ArrowDown');
      await expect.poll(() => lastHighlight(fixture)).toBe('1');
      const before = (await recorded(fixture, 'data-highlights')).length;

      // A modifier alone is not navigation; the grid navigator returns the unchanged index.
      await page.keyboard.press('Shift');
      await settle(fixture);
      expect((await recorded(fixture, 'data-highlights')).length).toBe(before);

      // A horizontal move is handled by the main-orientation path, once.
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => lastHighlight(fixture)).toBe('2');
      expect((await recorded(fixture, 'data-highlights')).length).toBe(before + 1);
    });

    // https://github.com/mui/base-ui/issues/4947
    test('moves the input caret on ArrowLeft when no item is highlighted in grid mode', async ({ page, mode }) => {
      // The grid releases ArrowLeft and ArrowRight to the input only when nothing is highlighted (js/composite.ts, CMB-KEY-13).
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: '1,2', defaultOpen: true });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('grid')).toBeVisible();

      await field.pressSequentially('abc');

      await expect(field).toHaveValue('abc');
      expect((await selection(field)).start).toBe(3);

      await page.keyboard.press('ArrowLeft');
      await settle(fixture);

      expect(await selection(field)).toEqual({ start: 2, end: 2 });
      expect(await recorded(fixture, 'data-highlights')).toEqual([]);
    });

    // https://github.com/mui/base-ui/issues/4947
    test('moves the input caret on ArrowRight when no item is highlighted in grid mode', async ({ page, mode }) => {
      // The grid releases ArrowLeft and ArrowRight to the input only when nothing is highlighted (js/composite.ts, CMB-KEY-13).
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: '1,2', defaultOpen: true });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('grid')).toBeVisible();

      await field.pressSequentially('abc');
      await expect(field).toHaveValue('abc');
      await settle(fixture);
      await field.evaluate((element) => (element as HTMLInputElement).setSelectionRange(1, 1));

      expect((await selection(field)).start).toBe(1);

      await page.keyboard.press('ArrowRight');
      await settle(fixture);

      expect(await selection(field)).toEqual({ start: 2, end: 2 });
      expect(await recorded(fixture, 'data-highlights')).toEqual([]);
    });

    // https://github.com/mui/base-ui/issues/4947
    test('keeps grid navigation when autoHighlight surfaces an item before typing arrow keys', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: '1,2', defaultOpen: true, autoHighlight: true });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('grid')).toBeVisible();

      await field.pressSequentially('a');
      await expect.poll(() => lastHighlight(fixture)).toBe('1');

      await page.keyboard.press('ArrowRight');
      await expect.poll(() => lastHighlight(fixture)).toBe('2');
    });

    test('mirrors horizontal grid navigation in RTL mode', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: ARROW_ROWS, defaultOpen: true, rtl: true });

      await input(page).click();
      await expect(page.getByRole('grid')).toBeVisible();

      const steps: [string, string][] = [
        ['ArrowDown', '1'],
        ['ArrowLeft', '2'],
        ['ArrowLeft', '3'],
        ['ArrowRight', '2'],
      ];
      for (const [key, expected] of steps) {
        await page.keyboard.press(key);
        await expect.poll(() => lastHighlight(fixture)).toBe(expected);
      }
    });

    test('supports uneven rows navigation', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: UNEVEN_ROWS, defaultOpen: true });

      await input(page).click();
      await expect(page.getByRole('grid')).toBeVisible();

      // Down from the last column (3) to a shorter row clamps to its last item (5); up from the clamped item (5) returns to the same column
      // in the previous row (2); from 2, down to 5 (same column), then down to 7 in the longer row; left within the last row goes to 6,
      // then up to the first column in the previous row (4).
      const steps: [string, string][] = [
        ['ArrowDown', '1'],
        ['ArrowRight', '2'],
        ['ArrowRight', '3'],
        ['ArrowDown', '5'],
        ['ArrowUp', '2'],
        ['ArrowDown', '5'],
        ['ArrowDown', '7'],
        ['ArrowLeft', '6'],
        ['ArrowUp', '4'],
      ];
      for (const [key, expected] of steps) {
        await page.keyboard.press(key);
        await expect.poll(() => lastHighlight(fixture)).toBe(expected);
      }
    });

    test('supports uneven rows navigation within groups', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'grid', rows: UNEVEN_ROWS, groups: true, defaultOpen: true });

      await input(page).click();
      await expect(page.getByRole('grid')).toBeVisible();

      const steps: [string, string][] = [
        ['ArrowDown', '1'],
        ['ArrowRight', '2'],
        ['ArrowRight', '3'],
        ['ArrowDown', '5'],
        ['ArrowUp', '2'],
        ['ArrowDown', '5'],
        ['ArrowDown', '7'],
      ];
      for (const [key, expected] of steps) {
        await page.keyboard.press(key);
        await expect.poll(() => lastHighlight(fixture)).toBe(expected);
      }
    });
  });

  test.describe('prop: multiple', () => {
    test('keeps the filter text when a drag-select release commits the selection', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'apple|apricot|banana', multiple: true, defaultOpen: true, popupInput: true, cancelItemPress: true });

      const field = input(page);
      await field.click();
      await field.pressSequentially('app');
      const apple = page.getByRole('option', { name: 'apple' });
      await expect(apple).toBeAttached();

      // Press starts outside the item (drag-select), so the commit happens on mouseup. The popup has no anchor (the input is inside it and
      // no trigger exists), so it is never positioned.
      const from = await center(field, { unanchored: true });
      const to = await center(apple, { unanchored: true });
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await expect(apple).toHaveAttribute('data-highlighted', '');
      await page.mouse.up();
      await settle(fixture);

      await expect(field).toHaveValue('app');
      await expect(apple).toHaveAttribute('aria-selected', 'true');
      expect((await recorded(fixture, 'data-input-item-presses')).at(-1)).toBe('true');
    });

    test('keeps the popup input focused through keyboard selection and restores the last selection', async ({ page, mode }) => {
      // Issue 261: on Server the list's registry update for the filtered items lands a round trip after the batch that
      // filtered them; an arrow pressed meanwhile highlights the surviving item at its old index, and the update re-indexes
      // it. The circuit's messages are held from that update (its one filtered item) until the title has
      // pressed the arrow and checked it (release).
      const hold = await holdCircuit(page, { armOn: (text) => text.includes('OnInputChange') && text.includes('\\"text\\":\\"b\\"'), from: (text) => text.includes('\\u0022items\\u0022:[{') && (text.match(/\\u0022id\\u0022/g) ?? []).length === 1 });
      await gotoRoot(page, mode, { items: 'apple|apricot|banana', multiple: true, trigger: true, triggerValue: true, popupInput: true });

      const trigger = page.getByTestId('trigger');
      await trigger.click();

      const field = input(page);
      await expect(field).toBeVisible();
      hold.arm();
      await field.pressSequentially('ban');
      await expect(page.getByRole('option')).toHaveCount(1);
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'banana' })).toHaveAttribute('data-highlighted', '');
      if (mode === 'server') {
        await hold.release();
      }
      await page.keyboard.press('Enter');

      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('');
      await expect(trigger).toHaveText('banana');
      await expect(page.getByRole('option', { name: 'banana' })).toHaveAttribute('aria-selected', 'true');

      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger).toBeFocused();

      await trigger.click();

      const selectedOption = page.getByRole('option', { name: 'banana' });
      await expect(selectedOption).toBeVisible();
      await expect(input(page)).toHaveValue('');
      await expect(selectedOption).toHaveAttribute('aria-selected', 'true');
      await expect(selectedOption).toHaveAttribute('data-highlighted', '');
    });

    test('keeps filtered popup content stable while closing with input inside popup', async ({ page, mode }) => {
      await gotoRoot(page, mode, {
        items: 'apple|apricot|banana',
        multiple: true,
        trigger: true,
        triggerValue: true,
        popupInput: true,
        empty: true,
        animated: true,
        label: 'Fruits',
        animations: 1,
      });

      const trigger = page.getByTestId('trigger');
      await trigger.click();

      const field = input(page);
      await expect(field).toBeVisible();
      await field.pressSequentially('zz');

      await expect(page.getByRole('status')).toHaveText('No matches');
      await expect(page.getByText('apple')).toHaveCount(0);

      await page.keyboard.press('Escape');

      const popup = page.getByTestId('popup');
      await expect(popup).toHaveAttribute('data-ending-style', '');

      await expect(page.getByRole('status')).toHaveText('No matches');
      await expect(page.getByText('apple')).toHaveCount(0);

      // The close animation is long so a slow run can't finish it before the checks above.
      await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
      await expect(page.getByTestId('popup')).toHaveCount(0);

      await trigger.click();

      await expect(input(page)).toBeVisible();
      await expect(input(page)).toHaveValue('');
      await expect(page.getByText('apple')).toBeVisible();
    });

    test('keeps filtered popup content stable when input changes during the close animation', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'apple|apricot|banana', multiple: true, trigger: true, popupInput: true, animated: true, animations: 1 });

      await page.getByTestId('trigger').click();
      const field = input(page);
      await expect(field).toBeVisible();
      await field.pressSequentially('ap');
      await page.keyboard.press('Escape');

      const popup = page.getByTestId('popup');
      await expect(popup).toHaveAttribute('data-ending-style', '');

      await clearInput(field);

      await expect(page.getByText('apple')).toBeVisible();
      await expect(page.getByText('apricot')).toBeVisible();
      await expect(page.getByText('banana')).toHaveCount(0);
    });

    test('clears the deferred popup input when reopening during close animation', async ({ page, mode }) => {
      await gotoRoot(page, mode, {
        items: 'apple|apricot|banana',
        multiple: true,
        trigger: true,
        triggerValue: true,
        popupInput: true,
        empty: true,
        animated: true,
        label: 'Fruits',
        animations: 1,
      });

      const trigger = page.getByTestId('trigger');
      await trigger.click();

      const field = input(page);
      await expect(field).toBeVisible();
      await field.pressSequentially('zz');

      await expect(page.getByRole('status')).toHaveText('No matches');

      await page.keyboard.press('Escape');

      const popup = page.getByTestId('popup');
      await expect(popup).toHaveAttribute('data-ending-style', '');

      await trigger.click();

      await expect(popup).not.toHaveAttribute('data-ending-style');

      await expect(input(page)).toHaveValue('');
      await expect(page.getByText('apple')).toBeVisible();
      await expect(page.getByText('banana')).toBeVisible();
    });
  });

  test.describe('prop: openOnInputClick', () => {
    test('keeps the popup open on a second input click by default', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'a' });

      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();

      // Click input again should not toggle closed automatically
      await input(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();
    });

    test('does not open on input click when false, but opens on typing', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { items: 'a', openOnInputClick: false });

      await input(page).click();
      await settle(fixture);
      await expect(page.getByRole('listbox')).toHaveCount(0);

      await input(page).pressSequentially('a');
      await expect(page.getByRole('listbox')).toBeVisible();
    });
  });

  test.describe('scroll reset on input value change', () => {
    const manyItems = Array.from({ length: 50 }, (_, index) => `item-${index}`).join('|');
    const filteringItems = Array.from({ length: 50 }, (_, index) => (index < 25 ? `alpha-${index}` : `beta-${index - 25}`)).join('|');
    const SCROLLING_LIST = 'max-height: 100px; overflow-y: auto';

    test('resets the list scroll position to the top when the query changes', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: filteringItems, listStyle: SCROLLING_LIST });

      const field = input(page);
      await field.click();

      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await setScrollTop(list, 40);
      expect(await scrollTopOf(list)).toBeGreaterThan(0);

      // Remove the current first item while keeping enough matches for the list to scroll.
      await field.pressSequentially('b');

      await expect.poll(() => scrollTopOf(list)).toBe(0);
    });

    test('resets manually filtered children without deferring the reset until hover', async ({ page, mode }) => {
      await gotoRoot(page, mode, { case: 'manual', items: filteringItems, listStyle: SCROLLING_LIST });

      const field = input(page);
      await field.click();

      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await setScrollTop(list, 40);
      expect(await scrollTopOf(list)).toBeGreaterThan(0);

      await field.pressSequentially('b');

      await expect.poll(() => scrollTopOf(list)).toBe(0);
      // Base UI's `user.type` resolves inside `act`, after React committed the page's filtered children, so its `waitFor` and
      // the steps after it meet the filtered list. Here the `combobox` module resets the scroll in the typed `input` event and
      // the page renders the filtered children when C# has the text, a round trip later on Server: the title waits for that
      // render, then checks the reset survived it, before it scrolls and hovers. Hovering earlier measured `beta-5` in the
      // unfiltered list, below the list's visible rows, and the pointer never reached it (docs/_qa-notes.md, 2026-12-03).
      await expect(page.getByRole('option', { name: /^alpha-/ })).toHaveCount(0);
      await expect(page.getByRole('option')).toHaveCount(25);
      expect(await scrollTopOf(list)).toBe(0);

      // A later highlight must not consume a typed-input reset that should already be cleared.
      await setScrollTop(list, 40);
      const visibleOption = page.getByRole('option', { name: 'beta-5' });
      await moveTo(page, visibleOption);
      await expect(visibleOption).toHaveAttribute('data-highlighted', '');
      expect(await scrollTopOf(list)).toBe(40);
    });

    test('resets the scroll position of a scrollable wrapper around the list', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: manyItems, viewport: 'scroll', listStyle: 'overflow-y: auto' });

      const field = input(page);
      await field.click();

      const viewport = page.getByTestId('viewport');
      await expect(viewport).toBeVisible();
      await setScrollTop(viewport, 40);
      expect(await scrollTopOf(viewport)).toBeGreaterThan(0);

      await field.pressSequentially('item-1');

      await expect.poll(() => scrollTopOf(viewport)).toBe(0);
    });

    test('skips clipping ancestors when finding the scroll container', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: manyItems, viewport: 'clip' });

      const field = input(page);
      await field.click();

      const viewport = page.getByTestId('viewport');
      await expect(viewport).toBeVisible();
      await setScrollTop(viewport, 40);
      expect(await scrollTopOf(viewport)).toBeGreaterThan(0);

      await field.pressSequentially('item-1');

      await expect.poll(() => scrollTopOf(viewport)).toBe(0);
    });

    test('keeps the auto-highlighted first item in view after the query changes', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: manyItems, autoHighlight: true, listStyle: SCROLLING_LIST });

      const field = input(page);
      await field.click();

      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await setScrollTop(list, 40);

      await field.pressSequentially('item-1');

      await expect.poll(() => scrollTopOf(list)).toBe(0);
    });

    test('resets the scroll container when filtering reorders retained items', async ({ page, mode }) => {
      const items = Array.from({ length: 10 }, (_, index) => `item-${index}`).join('|');
      await gotoRoot(page, mode, { case: 'reorder', items, listStyle: 'max-height: 60px; overflow-y: auto', itemStyle: 'height: 24px' });

      const field = input(page);
      await field.click();

      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await setScrollTop(list, 40);
      expect(await scrollTopOf(list)).toBeGreaterThan(0);

      await field.pressSequentially('x');

      await expect(page.getByRole('option').first()).toHaveText('item-9');
      await expect.poll(() => scrollTopOf(list)).toBe(0);
    });

    test('resets only the nearest scrollable wrapper when composed in a scrollable dialog', async ({ page, mode }) => {
      await gotoRoot(page, mode, { case: 'dialog-inline', items: manyItems });

      const field = input(page);
      const dialog = page.getByTestId('dialog');
      const viewport = page.getByTestId('viewport');
      await field.click();
      await setScrollTop(dialog, 150);
      await setScrollTop(viewport, 40);
      const dialogScrollTop = await scrollTopOf(dialog);
      expect(dialogScrollTop).toBeGreaterThan(0);
      expect(await scrollTopOf(viewport)).toBeGreaterThan(0);

      // Deviation (2026-11-11): Base UI's `user.keyboard` fires synthetic key and input events, which never scroll. Chrome scrolls the caret of a real
      // keystroke into view (here the input sits above the dialog's scrolled viewport: 141 becomes 103 with a plain <input>), so the input events are
      // dispatched as the browser reports typed text, with no scrolling.
      await field.evaluate((element) => {
        const target = element as HTMLInputElement;
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        for (const character of 'item-1') {
          setValue.call(target, target.value + character);
          target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
        }
      });

      await expect(field).toHaveValue('item-1');
      await expect.poll(() => scrollTopOf(viewport)).toBe(0);
      expect(await scrollTopOf(dialog)).toBe(dialogScrollTop);
    });

    test('does not reset a surrounding dialog', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, { case: 'dialog-portal', items: manyItems });

      const field = input(page);
      const dialog = page.getByTestId('dialog');
      await field.click();
      await setScrollTop(dialog, 'end');
      const dialogScrollTop = await scrollTopOf(dialog);
      expect(dialogScrollTop).toBeGreaterThan(0);

      await page.keyboard.type('item-1');
      await expect(field).toHaveValue('item-1');
      await settle(fixture);

      expect(await scrollTopOf(dialog)).toBe(dialogScrollTop);
    });
  });

  test.describe('prop: autoHighlight', () => {
    test('highlights the first matching item after typing (single mode)', async ({ page, mode }) => {
      // Issue 261: on Server the open's render can land before the typed query's, and the item it shows is replaced by the
      // filtered one (a new element with a new id), so its id was read before the query applied (8 of 8 with the input's
      // report held 600 ms).
      if (mode === 'server') {
        await delayCircuitMessages(page, 30, 'OnInputChange', 600);
      }
      await gotoRoot(page, mode, { items: 'apple|banana|cherry', autoHighlight: true });

      const field = page.getByRole('combobox');
      await field.click();
      await field.pressSequentially('ch');

      const cherry = page.getByRole('option', { name: 'cherry' });
      await expect(cherry).toBeVisible();
      // The query has applied once cherry is the only option: the open's cherry, shown before it, is replaced by the
      // filtered one.
      await expect(page.getByRole('option')).toHaveCount(1);
      await expect(field).toHaveAttribute('aria-activedescendant', (await cherry.getAttribute('id'))!);
    });

    // The release-readiness work, 2026-12-17: on Server the Enter ran before C# had highlighted the first item of the query, so it
    // chose nothing and the close emptied the input; after a Backspace it ran before the page knew the items that came back, so it
    // chose the first item of the query before.
    for (const { keys, chosen, opened, delay } of [
      { keys: ['l', 'i', 's'], chosen: 'Lisbon', opened: true, delay: 50 },
      { keys: ['l', 'i', 'Backspace'], chosen: 'Oslo', opened: true, delay: 50 },
      { keys: ['l', 'i', 's', 'Backspace'], chosen: 'Lima', opened: false, delay: 25 },
    ]) {
      const title = `port: Enter right after ${keys.join(', ')} ${opened ? 'in an open popup ' : ''}chooses the first match, ${delay} ms each way`;
      test(title, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, delay);
        }
        await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, animations: '1' });
        const field = page.getByRole('combobox');
        if (opened) {
          await field.click();
          await expect(page.getByRole('option')).toHaveCount(7);
          // Past the attach of the list's handles, which holds the keys itself. The pauses are the network's time, not the page's.
          await page.waitForTimeout(150);
        } else {
          await field.focus();
        }

        for (const [index, key] of keys.entries()) {
          await page.keyboard.press(key);
          if (index < keys.length - 1) {
            await page.waitForTimeout(60);
          }
        }
        await page.keyboard.press('Enter');

        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(field).toHaveValue(chosen);
      });
    }

    // Issue 541: Base UI highlights a typed query's first item in that change's commit, and a text emptied after it keeps the place
    // (AriaCombobox.tsx:1104-1113, 1123-1189), so the keys around the Backspace move on from it. On Server the emptied text reached
    // C# before the query's highlight, and those keys started from no item.
    for (const { keys, chosen, pace } of [
      { keys: ['ArrowDown', 'i', 'Backspace', 'ArrowDown', 'Enter'], chosen: 'Oslo', pace: 40 },
      { keys: ['b', 'Backspace', 'Enter'], chosen: 'Bern', pace: 75 },
      { keys: ['b', 'ArrowDown', 'Backspace', 'Enter'], chosen: 'Oslo', pace: 75 },
    ]) {
      test(`port: ${keys.join(', ')} ${pace} ms apart choose the item the emptied text kept highlighted, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, animations: '1' });
        const field = page.getByRole('combobox');
        await field.focus();
        for (const [index, key] of keys.entries()) {
          await page.keyboard.press(key);
          if (index < keys.length - 1) {
            await page.waitForTimeout(pace);
          }
        }

        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(field).toHaveValue(chosen);
      });
    }

    // Where the page renders the items itself, C# learns them from the page, so its highlight comes after the answer to the text.
    test('port: Enter right after B, e in an open popup whose page renders the items chooses the first one, 50 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      await gotoRoot(page, mode, { case: 'manual', items: 'Bern|Berlin|Beirut', autoHighlight: true, animations: '1' });
      const field = page.getByRole('combobox');
      await field.click();
      await expect(page.getByRole('option')).toHaveCount(3);
      for (const key of ['B', 'e', 'Enter']) {
        await page.waitForTimeout(key === 'B' ? 150 : 60);
        await page.keyboard.press(key);
      }

      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(field).toHaveValue('Bern');
    });

    // Issue 545. Base UI renders the items a page filters itself in the change's commit, so an Enter right after a corrected text meets
    // its items. On Server the input's acknowledgement went before the render of the page's items, and the Enter was lost, closed the
    // list on no item and submitted the form, or took the first item of the text before.
    for (const { keys, uncontrolledText } of [
      { keys: ['B', 'e', 'r', 'Backspace', 'i', 'Enter'], uncontrolledText: false },
      { keys: ['B', 'e', 'x', 'Backspace', 'i', 'Enter'], uncontrolledText: true },
    ]) {
      test(`port: ${keys.join(', ')} 20 ms apart in a popup whose page renders the items ${uncontrolledText ? 'and leaves the text to the root ' : ''}choose a match of the new text, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        const box = await gotoRoot(page, mode, { case: 'manual', items: 'Bern|Berlin|Beirut', autoHighlight: true, form: true, animations: '1', ...(uncontrolledText ? { uncontrolledText: true } : {}) });
        const field = page.getByRole('combobox');
        await field.click();
        await expect(page.getByRole('option')).toHaveCount(3);
        let due = Date.now();
        for (const key of keys) {
          await page.keyboard.press(key);
          due += 20;
          await page.waitForTimeout(Math.max(0, due - Date.now()));
        }

        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(field).toHaveValue('Beirut');
        expect(await box.getAttribute('data-submits')).toBeNull();
      });
    }

    // The review of the fix above, 2026-12-17. On Server the arrow reached C# before the close had ended, and the whole list started
    // from the place the chosen item had in the filtered one (CMB-STA-25).
    test('port: Enter, ArrowDown and Enter keep the item the first Enter chose, 50 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, animations: '1' });
      const field = page.getByRole('combobox');
      await field.focus();
      for (const key of ['l', 'Enter', 'ArrowDown', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(60);
      }

      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(field).toHaveValue('Oslo');
    });

    // Issue 544. With `FilteredItems` no change of the items flushed the list's options after the close's end, so on Server the open
    // of the arrow reached the page before them, with the open's focus off since the text was typed, and the list opened on no item.
    // At 75 ms the arrow of WebAssembly can come while the close still animates, a reopen that Base UI starts on no item.
    for (const pace of [75, 200]) {
      test(`port: with FilteredItems, l, Enter, ArrowDown and Enter ${pace} ms apart choose the first item twice, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        test.skip(pace !== 200 && mode !== 'server', 'WebAssembly has no circuit to delay; its title runs at 200 ms.');
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        const box = await gotoRoot(page, mode, { case: 'filtered', items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, form: true, animations: '1' });
        const field = page.getByRole('combobox');
        await field.focus();
        for (const [index, key] of ['l', 'Enter', 'ArrowDown', 'Enter'].entries()) {
          await page.keyboard.press(key);
          if (index < 3) {
            await page.waitForTimeout(pace);
          }
        }

        await expect.poll(() => recorded(box, 'data-value-changes')).toEqual(['Oslo:item-press', 'Oslo:item-press']);
        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(field).toHaveValue('Oslo');
        expect(await box.getAttribute('data-submits')).toBeNull();
      });
    }

    // A typed change overtaken by the emptied text while its highlight clear waited for the page wrote over the restored item
    // (combobox.root-a.spec.ts, the virtualized restore while the page answers late). Enter then met an open list with nothing
    // highlighted and closed it with no choice; Base UI chooses the selected item again (ComboboxInput.tsx:404-418). The page
    // answers C#'s calls 400 ms late here; WebAssembly has no circuit.
    test('port: Enter after a cleared query chooses the selected item again and submits nothing, while the page answers late', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await delayCircuitMessages(page, 0, 'EndInvokeJSFromDotNet', 400);
      const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima', defaultValue: 'Oslo', popupInput: true, trigger: true, form: true });
      await page.getByTestId('trigger').click();
      const field = input(page);
      await expect(field).toBeFocused();
      const oslo = page.getByRole('option', { name: 'Oslo' });
      await expect(oslo).toHaveAttribute('data-highlighted', '');

      await field.pressSequentially('b');
      await expect(oslo).toHaveCount(0);
      await clearInput(field);

      await expect.poll(() => lastHighlight(box)).toBe('Oslo');
      await expect(oslo).toHaveAttribute('data-highlighted', '');
      await page.keyboard.press('Enter');

      await expect.poll(() => recorded(box, 'data-value-changes')).toEqual(['Oslo:item-press']);
      await expect(page.getByRole('listbox')).toHaveCount(0);
      expect(await box.getAttribute('data-submits')).toBeNull();
    });

    // The fourth review of the lost messages, 2026-12-17. On Server the arrow reached C# behind the Backspace, the list opened on the
    // item whose text was just deleted, and the Enter chose it again (CMB-STA-25).
    test('port: Backspace over the chosen text, ArrowDown and Enter choose the first item and not the deleted one, 50 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon' });
      const field = page.getByRole('combobox');
      await field.focus();
      await page.keyboard.press('ArrowDown');
      await page.getByRole('option', { name: 'Lima' }).click();
      await expect(field).toHaveValue('Lima');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await page.waitForTimeout(500);

      await field.selectText();
      for (const key of ['Backspace', 'ArrowDown', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(60);
      }

      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(field).toHaveValue('Bern');
    });

    // The fix above held an Enter for the items of the query while the page showed the popup closed already.
    test('port: Enter after an Escape that closed the popup submits the form, 50 ms each way', { tag: '@coverage' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, form: true, animations: '1' });
      const field = page.getByRole('combobox');
      await field.focus();
      for (const key of ['l', 'i', 'Escape', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(140);
      }

      await expect(box).toHaveAttribute('data-submits', /./);
      await expect(page.getByRole('listbox')).toHaveCount(0);
    });

    // The third review, 2026-12-17: the letter's own popup was on its way while the page still told of the one Escape closed.
    test('port: Enter after an Escape and a letter chooses an item of the letter\'s popup, 50 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await delayCircuit(page, 50);
      }
      const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, form: true, animations: '1' });
      const field = page.getByRole('combobox');
      await field.focus();
      await page.keyboard.press('l');
      await expect(page.getByRole('option')).toHaveCount(5);
      await page.waitForTimeout(400);
      for (const key of ['Escape', 'l', 'Enter']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(75);
      }

      // The letter joins the text that the close clears a round trip later (Server), or comes after the clear.
      await expect(field).toHaveValue(/^(Oslo|Lille)$/);
      await expect(page.getByRole('listbox')).toHaveCount(0);
      expect(await box.getAttribute('data-submits')).toBeNull();
    });

    // The review of the issue 541, 544 and 545 fixes (2026-12-21): in Base UI the letter after the Backspace opens the popup in
    // its commit, and the Escape right after closes it and gives the input the selected value's text back, none; Enter then
    // submits the form, as on WebAssembly. On Server the second Escape came while the letter's open was on its way and the
    // popup the first Escape closed was still on the page: the letter's open came after the Escape, and Enter chose Oslo.
    // WebAssembly records no value change. On Server the Backspace after the first Escape still empties the typed b, as the
    // Escape before the open (the Autocomplete audit's F3) and the hold of the keys behind an Escape run it before the text the
    // close gives back, and the emptied text clears the value, none here: those two are fixed apart (2026-12-21).
    for (const pace of [35, 75, 130]) {
      test(`port: b, Escape, Backspace, l, Escape and Enter ${pace} ms apart choose nothing and submit the form, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, form: true });
        const field = page.getByRole('combobox');
        await field.focus();
        const keys = ['b', 'Escape', 'Backspace', 'l', 'Escape', 'Enter'];
        for (const [index, key] of keys.entries()) {
          await page.keyboard.press(key);
          if (index < keys.length - 1) {
            await page.waitForTimeout(pace);
          }
        }

        await expect(box).toHaveAttribute('data-submits', /./);
        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(field).toHaveValue('');
        expect(await box.getAttribute('data-value-changes')).toBeNull();
      });
    }

    test('highlights the first matching item after IME composition', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'apple|banana|cherry', autoHighlight: true, openOnInputClick: false });

      const field = page.getByRole('combobox');
      await field.focus();
      await composeText(page, ['c', 'ch'], 'ch');

      await expect(page.getByRole('listbox')).toBeVisible();
      const cherry = page.getByRole('option', { name: 'cherry' });
      await expect(cherry).toBeVisible();
      // The query has applied once cherry is the only option: the open's cherry, shown before it, is replaced by the
      // filtered one.
      await expect(page.getByRole('option')).toHaveCount(1);
      await expect(field).toHaveAttribute('aria-activedescendant', (await cherry.getAttribute('id'))!);
    });

    test('keeps gridcell typeahead active across Space in row mode without selecting', async ({ page, mode }) => {
      const fixture = await gotoRoot(page, mode, {
        case: 'grid',
        rows: 'new-york~new york,new-jersey~new jersey|old-town~old town,other',
        autoHighlight: true,
      });

      const field = page.getByRole('combobox');
      await field.click();
      await field.pressSequentially('new');

      const newYork = page.getByRole('gridcell', { name: 'new york' });
      await expect(newYork).toHaveAttribute('data-highlighted', '');
      await expect(field).toHaveAttribute('aria-activedescendant', (await newYork.getAttribute('id'))!);

      await field.click();
      await field.pressSequentially(' ');
      await expect(field).toHaveValue('new ');
      await expect(newYork).toHaveAttribute('data-highlighted', '');
      await expect(field).toHaveAttribute('aria-activedescendant', (await newYork.getAttribute('id'))!);
      await settle(fixture);
      expect(await recorded(fixture, 'data-value-changes')).toEqual([]);
    });

    test('clears highlight after removing the highlighted chip while filtering (multiple mode)', async ({ page, mode }) => {
      await gotoRoot(page, mode, { case: 'chips', items: 'apple|banana|cherry', autoHighlight: true, defaultOpen: true, defaultValues: 'apple' });

      const field = input(page);
      await expect(page.getByRole('listbox')).toBeVisible();

      await field.click();
      await field.pressSequentially('a');
      await expect(field).toHaveAttribute('aria-activedescendant');

      await page.getByRole('button', { name: 'Remove apple', includeHidden: true }).click();

      await expect(field).not.toHaveAttribute('aria-activedescendant');
    });

    test('keeps the active item highlighted after clearing the last selected value', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'JavaScript|TypeScript|Python|Ruby', multiple: true });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('listbox')).toBeVisible();

      await pressOption(page.getByRole('option', { name: 'JavaScript' }));
      await pressOption(page.getByRole('option', { name: 'TypeScript' }));

      await field.click();
      await field.pressSequentially('pyth');
      await expect(page.getByRole('option')).toHaveCount(1);
      await pressOption(page.getByRole('option', { name: 'Python' }));

      await expect(page.getByRole('listbox')).toHaveCount(0);

      await field.focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('listbox')).toBeVisible();

      const javaScript = page.getByRole('option', { name: 'JavaScript' });
      await moveTo(page, javaScript);
      await pressOption(javaScript);
      const typeScript = page.getByRole('option', { name: 'TypeScript' });
      await moveTo(page, typeScript);
      await pressOption(typeScript);

      const pythonOption = page.getByRole('option', { name: 'Python' });
      await moveTo(page, pythonOption);
      await pressOption(pythonOption);

      await expect(field).toHaveAttribute('aria-activedescendant', (await pythonOption.getAttribute('id'))!);

      await page.keyboard.press('ArrowDown');
      const rubyOption = page.getByRole('option', { name: 'Ruby' });
      await expect(field).toHaveAttribute('aria-activedescendant', (await rubyOption.getAttribute('id'))!);
    });

    test('does not shift highlight to the previous selected item on Enter deselect', async ({ page, mode }) => {
      await gotoRoot(page, mode, { items: 'JavaScript|TypeScript|Python', multiple: true, defaultValues: 'JavaScript,TypeScript' });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('listbox')).toBeVisible();

      const typeScriptOption = page.getByRole('option', { name: 'TypeScript' });
      await moveTo(page, typeScriptOption);
      await expect(field).toHaveAttribute('aria-activedescendant', (await typeScriptOption.getAttribute('id'))!);

      await expect(typeScriptOption).toHaveAttribute('aria-selected', 'true');

      await page.keyboard.press('Enter');

      await expect(typeScriptOption).toHaveAttribute('aria-selected', 'false');
      await expect(field).toHaveAttribute('aria-activedescendant', (await typeScriptOption.getAttribute('id'))!);
    });

    test('continues ArrowDown navigation from the Enter-selected item (multiple mode)', async ({ page, mode }) => {
      await gotoRoot(page, mode, { case: 'chips', items: 'JavaScript|TypeScript|Python' });

      const field = input(page);
      await field.click();
      await expect(page.getByRole('listbox')).toBeVisible();

      const typeScriptOption = page.getByRole('option', { name: 'TypeScript' });
      await moveTo(page, typeScriptOption);
      await expect(field).toHaveAttribute('aria-activedescendant', (await typeScriptOption.getAttribute('id'))!);

      await page.keyboard.press('Enter');
      await expect(field).toHaveAttribute('aria-activedescendant', (await typeScriptOption.getAttribute('id'))!);

      await page.keyboard.press('ArrowDown');

      const pythonOption = page.getByRole('option', { name: 'Python' });
      await expect(field).toHaveAttribute('aria-activedescendant', (await pythonOption.getAttribute('id'))!);
    });

    // The keys behind an Escape before the typed open (ADR 04 Amendments 2026-12-21). Base UI opens the popup in the typed change's
    // handler, so the Escape closes it in its own commit and the next keys meet the closed input with the text of its value. On
    // Server the Escape came before that open and was C#'s to run (the Autocomplete audit's F3), and the typed text stayed until
    // then: a Backspace emptied it, which cleared Bern (`null:input-clear`), a letter joined it, and an Enter chose Oslo. At
    // 130 ms the list has shown before the Escape, which the dismissal closes (the rows below). A letter right behind that
    // Escape types onto the typed text there, as in Base UI during a close animation ("bx" where WebAssembly, with none, gives
    // "x"): listed, not covered.
    for (const { keys, text, defaultValue, paces, form } of [
      { keys: ['ControlOrMeta+a', 'l', 'Escape', 'Backspace'], text: 'Ber', defaultValue: 'Bern', paces: [35, 75, 130], form: false },
      { keys: ['ControlOrMeta+a', 'b', 'Escape', 'Backspace', 'l', 'Escape', 'Enter'], text: 'Bern', defaultValue: 'Bern', paces: [35, 75, 130], form: true },
      { keys: ['b', 'Escape', 'x'], text: 'x', defaultValue: undefined, paces: [35, 75], form: false },
    ]) {
      for (const pace of paces) {
        test(`port: ${keys.join(', ')} ${pace} ms apart ${defaultValue ? `keep ${defaultValue}` : 'type onto the closed input'}${form ? ' and submit the form' : ''}, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
          if (mode === 'server') {
            await delayCircuit(page, 50);
          }
          const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, defaultValue, form, animations: '1' });
          const field = page.getByRole('combobox');
          await field.focus();
          for (const key of keys) {
            await page.keyboard.press(key);
            await page.waitForTimeout(pace);
          }

          await expect(field).toHaveValue(text);
          if (form) {
            await expect(box).toHaveAttribute('data-submits', /./);
          }
          await settle(box);
          await expect(field).toHaveValue(text);
          expect(await recorded(box, 'data-value-changes')).toEqual([]);
        });
      }
    }

    // The same keys slower, the list open before the Escape, which the dismissal closes: a single Combobox's text comes back
    // at the unmount, in the input's own update, which on Server trails the render that removed the popup. The Backspace held
    // behind the Escape ran once the page showed the end, before that update, emptied the typed text and cleared Bern.
    for (const pace of [130, 250]) {
      test(`port: ControlOrMeta+a, b, Escape and Backspace ${pace} ms apart, the list open, keep Bern, 50 ms each way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        if (mode === 'server') {
          await delayCircuit(page, 50);
        }
        const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, defaultValue: 'Bern' });
        const field = page.getByRole('combobox');
        await field.focus();
        for (const key of ['ControlOrMeta+a', 'b', 'Escape', 'Backspace']) {
          await page.keyboard.press(key);
          await page.waitForTimeout(pace);
        }

        await expect(field).toHaveValue('Ber');
        await settle(box);
        await expect(field).toHaveValue('Ber');
        expect(await recorded(box, 'data-value-changes')).toEqual([]);
      });
    }

    // The same with the input's own updates trailing the rest of the circuit by 80 ms, as they can (a busy server, a slow
    // frame): the base ran the Backspace once the session said the popup unmounted, before the input's update gave it Bern
    // back, in every run.
    test('port: ControlOrMeta+a, b, the list open, Escape, Backspace keep Bern when the input\'s updates trail the popup\'s, 50 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      if (mode === 'server') {
        await page.routeWebSocket(/_blazor/, (socket) => {
          const server = socket.connectToServer();
          socket.onMessage((message) => {
            setTimeout(() => server.send(message), 50);
          });
          let inputDue = 0;
          server.onMessage((frame) => {
            // One message at a time: under load the server flushes a render batch in one frame with the input's options, and a
            // batch delayed with them came after the next one, which ends the page's rendering.
            for (const message of typeof frame === 'string' ? [frame] : splitMessages(frame)) {
              const text = typeof message === 'string' ? message : message.toString('latin1');
              // The input's options, a JSON string inside the interop call's arguments, its quotes escaped.
              if (text.includes('\\u0022part\\u0022:\\u0022input\\u0022')) {
                inputDue = Math.max(inputDue, Date.now() + 130);
                setTimeout(() => socket.send(message), inputDue - Date.now());
              } else {
                setTimeout(() => socket.send(message), 50);
              }
            }
          });
        });
      }
      const box = await gotoRoot(page, mode, { items: 'Bern|Oslo|Lima|Lisbon|Bergen|Lille|Elis', autoHighlight: true, defaultValue: 'Bern' });
      const field = page.getByRole('combobox');
      await field.focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('b');
      await expect(page.getByRole('listbox')).toBeVisible();
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(30);
      await page.keyboard.press('Backspace');

      await expect(field).toHaveValue('Ber');
      await settle(box);
      await expect(field).toHaveValue('Ber');
      expect(await recorded(box, 'data-value-changes')).toEqual([]);
    });
  });
});
