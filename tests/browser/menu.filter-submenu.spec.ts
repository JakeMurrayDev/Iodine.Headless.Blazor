import { type Locator } from '@playwright/test';
import { delayCircuit, expect, Fixture, test, waitForPositioned, type Page, type RenderMode } from './helpers';
import { waitForHandle } from './suites/popupFixture';

// MenuFilterSubmenuRoot.test.tsx and the filterable-submenu titles of MenuFilterRoot.test.tsx (M5 track 12, issue 197;
// docs/components/menu.md), on `menu-filter-submenu` (its parameters are in the fixture's header), titles verbatim unless
// marked "port:", every title on both render modes. Base UI's `fireEvent.keyDown` is a dispatched keydown, read back for
// `defaultPrevented`; `user.keyboard` is Playwright's.

type Query = Record<string, string | number | boolean>;

async function render(page: Page, mode: RenderMode, query: Query = {}): Promise<Locator> {
  const search = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)])).toString();
  await page.goto(`/${mode}/menu-filter-submenu${search === '' ? '' : `?${search}`}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.interactive('menu-filter-submenu'));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  // A filterable submenu that starts open: its input relays edits only once its handle attached.
  if (query.childOpen === true && query.child !== 'plain') {
    await expect(fixture).toHaveAttribute('data-child-attached', 'true');
  }
  return fixture;
}

const plain = { parent: 'plain' } as const;

/**
 * One move of the mouse in a filterable submenu, as Base UI's `fireEvent.mouseMove`. A person's mouse goes on moving; the single event comes once
 * the popup listens for it, and behind a hover once the parent's items are locked, which the move ends (FLT-DOM-19).
 * @param input The submenu's input.
 * @param hovered The trigger whose hover opened the submenu.
 */
async function moveInside(input: Locator, hovered?: Locator): Promise<void> {
  await waitForHandle(input.locator('xpath=ancestor::*[@role="dialog"][1]'), 'iodine.menu-filter.handle');
  if (hovered !== undefined) {
    await expect.poll(() => hovered.evaluate((element) => element.style.pointerEvents)).toBe('auto');
  }
  await input.evaluate((element) => element.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true })));
}

function trigger(page: Page): Locator {
  return page.getByTestId('submenu-trigger');
}

function submenuInput(page: Page): Locator {
  return page.getByRole('searchbox', { name: 'Filter folders' });
}

function item(page: Page, name: string): Locator {
  return page.getByRole('menuitem', { name, exact: true });
}

function dispatchKey(locator: Locator, init: { key: string; keyCode?: number }): Promise<boolean> {
  return locator.evaluate((element, options) => element.dispatchEvent(new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })), init);
}

test.describe('<Menu.FilterProvider><Menu.SubmenuRoot/></Menu.FilterProvider>', () => {
  // MenuFilterSubmenuRoot.test.tsx's PlainParentMenu: a filterable submenu whose parent is a plain, roving-focus menu.
  test.describe('inside a plain parent menu', () => {
    // MNU-KEY-33.
    test('closes with Escape and returns focus to the highlighted trigger', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeFocused();

      await page.keyboard.press('Escape');

      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
      await expect(trigger(page)).toHaveAttribute('data-highlighted', '');
      await expect(item(page, 'Rename')).toHaveCount(1);
    });

    // MNU-FOC-15.
    test('opens with the cross-axis key and focuses the submenu input', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();

      await page.keyboard.press('ArrowRight');

      await expect(submenuInput(page)).toBeFocused();
    });

    // MNU-KEY-33.
    test('closes with the cross-axis close key and returns focus to the trigger', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeFocused();

      await page.keyboard.press('ArrowLeft');

      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
    });

    // MNU-I18N-01. Base UI's submenu reads its own direction (MenuFilterSubmenuRoot.tsx:157).
    test('port: right to left, ArrowRight does not open it, ArrowLeft opens it and ArrowRight closes it', async ({ page, mode }) => {
      await render(page, mode, { ...plain, dir: 'rtl' });
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');
      // An opening would have come by now.
      await page.waitForTimeout(500);
      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();

      await page.keyboard.press('ArrowLeft');
      await expect(submenuInput(page)).toBeFocused();

      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
    });

    // MNU-KEY-29, KEY-33, I18N-01. A hover opens it and leaves the focus on the trigger.
    test('port: right to left, ArrowLeft on the trigger of an open one goes into it', async ({ page, mode }) => {
      await render(page, mode, { ...plain, dir: 'rtl', delay: 0 });
      await trigger(page).hover();
      await expect(submenuInput(page)).toBeVisible();
      await expect(trigger(page)).toBeFocused();

      await page.keyboard.press('ArrowLeft');

      await expect(submenuInput(page)).toBeFocused();
    });

    // MNU-KEY-15, KEY-29.
    test('hands the cursor back to the submenu input when the open key repeats', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeFocused();

      // Real focus back on the trigger, then the open key again while the submenu is open: it re-enters, not reopens.
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');

      await expect(submenuInput(page)).toBeFocused();
      await expect(page.getByTestId('submenu-list')).toHaveCount(1);
    });

    // MNU-FOC-15.
    test('keeps the automatic highlight when the keyboard enters a hover-opened submenu', async ({ page, mode }) => {
      await render(page, mode, { ...plain, auto: 'always', delay: 0 });

      await trigger(page).hover();
      const projectsId = (await item(page, 'Projects').getAttribute('id')) ?? 'missing';
      await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', projectsId);
      await expect(trigger(page)).toBeFocused();

      await page.keyboard.press('ArrowRight');

      await expect(submenuInput(page)).toBeFocused();
      await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', projectsId);
    });

    // MNU-KEY-18.
    test('moves along the parent list with the main-axis keys', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();

      await page.keyboard.press('ArrowDown');

      await expect(item(page, 'Delete')).toBeFocused();
    });

    // MNU-KEY-29, KEY-33.
    test('closes when the close key arrives while the trigger holds focus', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeVisible();

      // Real focus back on the trigger, then the close key there rather than in the submenu popup.
      await trigger(page).focus();
      await page.keyboard.press('ArrowLeft');

      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
    });

    // MNU-PTR-22.
    test('keeps focus in the submenu input when the pointer crosses the trigger again', async ({ page, mode }) => {
      await render(page, mode, { ...plain, delay: 0 });
      await trigger(page).hover();
      await expect(submenuInput(page)).toBeVisible();

      // The pointer enters the submenu and typing starts.
      await moveInside(submenuInput(page), trigger(page));
      await expect(submenuInput(page)).toBeFocused();
      await page.keyboard.type('ar');
      await expect(submenuInput(page)).toHaveValue('ar');

      // Crossing the trigger must not interrupt typing in the submenu.
      await trigger(page).evaluate((element) => element.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true })));
      await expect(submenuInput(page)).toBeFocused();
      await page.keyboard.type('c');

      await expect(submenuInput(page)).toHaveValue('arc');
      await expect(item(page, 'Archive')).toBeVisible();
    });

    // MNU-PTR-22: the parent's popup takes the focus as the pointer leaves its item, and is no popup nested in the submenu (useMenuFilterPopup.ts:127-141).
    for (const list of [false, true]) {
      test(`port: a mouse that moves from the trigger into the submenu gives its input the focus${list ? ', the parent with a list' : ''}`, async ({ page, mode }) => {
        await render(page, mode, { ...plain, before: '', label: 'Move to folder', after: '', delay: 0, list });
        // A page's first mouse move has no movement, which opens nothing.
        await page.mouse.move(2, 2);
        const from = (await trigger(page).boundingBox())!;
        await page.mouse.move(from.x + 10, from.y + from.height / 2, { steps: 2 });
        await expect.poll(() => trigger(page).evaluate((element) => element.style.pointerEvents)).toBe('auto');
        await expect(submenuInput(page)).toBeVisible();
        await waitForPositioned(submenuInput(page).locator('xpath=ancestor::*[@data-side][last()]'));

        const to = (await submenuInput(page).boundingBox())!;
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 });

        await expect(submenuInput(page)).toBeFocused();
        await page.keyboard.type('ar');
        await expect(submenuInput(page)).toHaveValue('ar');
      });
    }

    // MNU-KEY-18.
    test('leaves a key that is neither an axis nor an activation key to the parent', async ({ page, mode }) => {
      await render(page, mode, plain);
      await trigger(page).focus();

      await page.keyboard.press('Home');

      // The submenu must not open, and the parent's own Home handling still runs.
      await expect(item(page, 'Rename')).toBeFocused();
      await expect(page.getByTestId('submenu-list')).toHaveCount(0);
    });
  });
});

test.describe('filtered submenu trigger navigation', () => {
  // MNU-KEY-32: the filterable submenu "More" first in a plain parent, then Next.
  test('prevents native scrolling when moving along the parent menu', async ({ page, mode }) => {
    await render(page, mode, { ...plain, before: '', label: 'More', after: 'Next', children: 'Child', hover: false });
    const more = item(page, 'More');
    await more.focus();

    expect(await dispatchKey(more, { key: 'ArrowDown' })).toBe(false);

    await expect(item(page, 'Next')).toBeFocused();
  });
});

// ADR 04 Amendments 2026-12-25, "the key that opens a filterable submenu waits for its script": a page's first filterable submenu loads the
// `menu-filter` script as the parent menu shows, and the arrow that opens the submenu was lost when it came first.
test.describe('opening a filtered submenu before its script has loaded', () => {
  for (const [orientation, along, open] of [['vertical', 'ArrowDown', 'ArrowRight'], ['horizontal', 'ArrowRight', 'ArrowDown']] as const) {
    test(`port: ${open} opens the submenu of a ${orientation} menu`, async ({ page, mode }) => {
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(/\/js\/menu-filter(\.[0-9a-z]+)?\.js/, async (route) => {
        await released;
        await route.continue();
      });
      await render(page, mode, { ...plain, closed: true, orientation, before: 'First', label: 'More', after: 'Last', children: 'Child', hover: false });
      await page.getByRole('button', { name: 'Actions' }).focus();
      await page.keyboard.press('Enter');
      await expect(item(page, 'First')).toBeFocused();
      await page.keyboard.press(along);
      await expect(item(page, 'More')).toBeFocused();

      await page.keyboard.press(open);
      release();

      await expect(submenuInput(page)).toBeFocused();
      await expect(item(page, 'Child')).toBeVisible();
    });
  }
});

// ADR 04 Amendments 2026-12-25, "the keys behind the one that opens a filterable submenu": Base UI's submenu takes the focus into its input
// in the commit that opens it. On Server the next letter met the parent, which filtered by it, and an Enter closed the submenu again.
test.describe('keys right behind the one that opens a filtered submenu', () => {
  async function openAtMore(page: Page, mode: RenderMode, parent: 'plain' | 'filter', oneWayMs: number): Promise<void> {
    await delayCircuit(page, oneWayMs);
    await render(page, mode, { parent, closed: true, before: 'First', label: 'More', after: 'Last', children: 'Child,Other', hover: false });
    await page.getByRole('button', { name: 'Actions' }).focus();
    await page.keyboard.press('Enter');
    await expect(parent === 'filter' ? page.getByRole('searchbox', { name: 'Filter actions' }) : item(page, 'First')).toBeFocused();
    await expect(item(page, 'First')).toHaveAttribute('data-highlighted', '');
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');
  }

  async function pressEach(page: Page, ...keys: string[]): Promise<void> {
    for (const key of keys) {
      await page.keyboard.press(key);
      await page.waitForTimeout(40);
    }
  }

  for (const oneWayMs of [25, 100]) {
    for (const [parent, opener] of [['plain', 'ArrowRight'], ['plain', 'Enter'], ['plain', 'Space'], ['filter', 'ArrowRight'], ['filter', 'Enter']] as const) {
      test(`port: a letter and an arrow behind ${opener} in a ${parent} menu types into the submenu's filter: ${oneWayMs} ms one way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        await openAtMore(page, mode, parent, oneWayMs);

        await pressEach(page, opener, 'o', 'ArrowDown');

        await expect(item(page, 'Other')).toHaveAttribute('data-highlighted', '');
        await expect(submenuInput(page)).toHaveValue('o');
        await expect(submenuInput(page)).toBeFocused();
        await expect(item(page, 'Child')).toHaveCount(0);
        await expect(item(page, 'First')).toBeVisible();
        await expect(page.locator(Fixture.interactive('menu-filter-submenu'))).toHaveAttribute('data-submenu-changes', /^open:[a-z-]+$/);
      });
    }

    for (const parent of ['plain', 'filter'] as const) {
      test(`port: an Escape behind the ArrowRight in a ${parent} menu closes only the submenu: ${oneWayMs} ms one way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        await openAtMore(page, mode, parent, oneWayMs);

        await pressEach(page, 'ArrowRight', 'Escape');

        await expect(page.locator(Fixture.interactive('menu-filter-submenu'))).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:escape-key');
        await expect(submenuInput(page)).toHaveCount(0);
        await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');
        await expect(parent === 'filter' ? page.getByRole('searchbox', { name: 'Filter actions' }) : item(page, 'More')).toBeFocused();
      });
    }
  }
});

test.describe('closing a filtered submenu from the keyboard', () => {
  // MNU-KEY-31.
  test('ignores a close key that composes text in the submenu input', async ({ page, mode }) => {
    await render(page, mode, { ...plain, before: '', label: 'More', after: '', children: 'Child', hover: false });
    await item(page, 'More').focus();
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();

    await dispatchKey(submenuInput(page), { key: 'ArrowLeft', keyCode: 229 });

    // The popup can stay mounted through an exit animation, so check the open state itself.
    await expect(item(page, 'More')).toHaveAttribute('data-popup-open', '');
    await expect(submenuInput(page)).toBeFocused();
  });

  // ADR 04 Amendments 2026-12-25, "an arrow behind the key that closes a filterable submenu": on Server the submenu was still open for its
  // trigger, which took the arrow for the submenu's list.
  for (const oneWayMs of [25, 100]) {
    for (const [arrow, expected] of [['ArrowDown', 'Last'], ['ArrowUp', 'First']] as const) {
      test(`port: ${arrow} right behind the ArrowLeft that closes the submenu moves on in the parent menu: ${oneWayMs} ms one way`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
        await delayCircuit(page, oneWayMs);
        await render(page, mode, { ...plain, before: 'First', label: 'More', after: 'Last', children: 'Child', hover: false });
        await item(page, 'More').focus();
        await page.keyboard.press('ArrowRight');
        await expect(submenuInput(page)).toBeFocused();
        await expect(page.locator(Fixture.interactive('menu-filter-submenu'))).toHaveAttribute('data-child-attached', 'true');

        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press(arrow);

        await expect(item(page, expected)).toBeFocused();
        await expect(item(page, expected)).toHaveAttribute('data-highlighted', '');
        await expect(submenuInput(page)).toHaveCount(0);
        await expect(item(page, expected)).toBeFocused();
      });
    }
  }

  // MNU-KEY-29's note of 2026-12-29: Base UI's trigger reads whether its submenu is open with each key. The page took a submenu for a closing one
  // until C# told it something new, which it does not where the submenu stays open.
  for (const parent of ['plain', 'filter'] as const) {
    test(`port: ArrowRight enters a filtered submenu again whose close the application canceled, in a ${parent} menu`, async ({ page, mode }) => {
      const fixture = await render(page, mode, { parent, before: '', label: 'More', after: '', children: 'Child', hover: false, childStays: true });
      const parentFocus = parent === 'filter' ? page.getByRole('searchbox', { name: 'Filter actions' }) : item(page, 'More');
      await parentFocus.focus();
      if (parent === 'filter') {
        await page.keyboard.press('ArrowDown');
        await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');
      }
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeFocused();
      await expect(fixture).toHaveAttribute('data-child-attached', 'true');
      await page.keyboard.press('ArrowLeft');
      await expect(fixture).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:list-navigation');
      await expect(parentFocus).toBeFocused();

      await page.keyboard.press('ArrowRight');

      await expect(submenuInput(page)).toBeFocused();
      await expect(fixture).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:list-navigation');
    });
  }

  // The options C# has for the trigger are the same before the close and after the open, so it sends none.
  test('port: ArrowRight enters a filtered submenu again that an ArrowLeft and an ArrowRight closed and opened within a round trip, 75 ms each way', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await delayCircuit(page, 75);
    const fixture = await render(page, mode, { ...plain, before: '', label: 'More', after: '', children: 'Child', hover: false });
    await item(page, 'More').focus();
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();
    await expect(fixture).toHaveAttribute('data-child-attached', 'true');
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(fixture).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:list-navigation|open:list-navigation');
    await expect(submenuInput(page)).toBeFocused();
    await page.waitForTimeout(400);
    await item(page, 'More').focus();

    await page.keyboard.press('ArrowRight');

    await expect(submenuInput(page)).toBeFocused();
    await expect(fixture).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:list-navigation|open:list-navigation');
  });

  // ADR 04 Amendments 2026-12-25, "a highlight newer than the clear of a trigger's blur": the parent's highlight was cleared once more
  // behind the arrow, so the next one started from an end of the menu.
  for (const child of ['plain', 'filter'] as const) {
    test(`port: arrows typed behind the one that opens a ${child} submenu, which close it and move on, leave the item they end on highlighted`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await delayCircuit(page, 50);
      await render(page, mode, { ...plain, child, closed: true, before: 'First', label: 'More', after: 'Last', children: 'Child', hover: false });
      await page.getByRole('button', { name: 'Actions' }).focus();
      await page.keyboard.press('Enter');
      await expect(item(page, 'First')).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');

      for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(40);
      }
      await expect(page.locator(Fixture.interactive('menu-filter-submenu'))).toHaveAttribute('data-submenu-changes', 'open:list-navigation|close:list-navigation');
      await expect(page.getByTestId('submenu')).toHaveCount(0);

      await expect(item(page, 'Last')).toBeFocused();
      await expect(item(page, 'Last')).toHaveAttribute('data-highlighted', '');
      await page.keyboard.press('ArrowUp');
      await expect(item(page, 'More')).toBeFocused();
    });
  }

  const cases = [
    { parentFilterable: false, submenuFilterable: true },
    { parentFilterable: true, submenuFilterable: false },
    { parentFilterable: true, submenuFilterable: true },
  ];
  for (const { parentFilterable, submenuFilterable } of cases) {
    // MNU-KEY-16, KEY-32.
    test(`moves a horizontal parent on when a vertical submenu closes on its main-axis key (filterable parent: ${parentFilterable}, filterable submenu: ${submenuFilterable})`, async ({ page, mode }) => {
      await render(page, mode, {
        parent: parentFilterable ? 'filter' : 'plain',
        child: submenuFilterable ? 'filter' : 'plain',
        closed: true,
        orientation: 'horizontal',
        before: 'First',
        label: 'More',
        after: 'Last',
        children: 'Child',
      });

      await page.getByRole('button', { name: 'Actions' }).focus();
      await page.keyboard.press('Enter');
      const initialFocus = parentFilterable ? page.getByRole('searchbox', { name: 'Filter actions' }) : item(page, 'First');
      await expect(initialFocus).toBeFocused();
      await page.keyboard.press('ArrowRight');
      const more = item(page, 'More');
      await expect(more).toHaveAttribute('data-highlighted', '');

      await page.keyboard.press('ArrowDown');
      await expect(page.getByTestId('submenu')).toBeVisible();
      // Base UI's submenu takes focus in the commit that mounts it; the port's focus follows the mount, so the close key
      // waits for it.
      await expect(submenuFilterable ? submenuInput(page) : item(page, 'Child')).toBeFocused();
      await page.keyboard.press('ArrowLeft');

      await expect(page.getByTestId('submenu')).toHaveCount(0);
      await expect(item(page, 'First')).toHaveAttribute('data-highlighted', '');
      await expect(more).not.toHaveAttribute('data-highlighted');
    });
  }

  for (const submenuFilterable of [false, true]) {
    // MNU-KEY-32.
    test(`does not wrap a filterable parent when closing from its first item (filterable submenu: ${submenuFilterable})`, async ({ page, mode }) => {
      await render(page, mode, {
        child: submenuFilterable ? 'filter' : 'plain',
        closed: true,
        orientation: 'horizontal',
        before: '',
        label: 'More',
        after: 'Middle,Last',
        children: 'Child',
      });

      await page.getByRole('button', { name: 'Actions' }).focus();
      await page.keyboard.press('Enter');
      const input = page.getByRole('searchbox', { name: 'Filter actions' });
      const more = item(page, 'More');
      await expect(input).toHaveAttribute('aria-activedescendant', (await more.getAttribute('id')) ?? 'missing');
      // Issue 288: the parent's highlight lands before the opening popup moves focus into its input (the port's focus
      // follows the mount; Base UI's input takes it in the mounting commit), so the key waits for the focus. Pressed on the
      // trigger, it opened nothing.
      await expect(input).toBeFocused();

      await page.keyboard.press('ArrowDown');
      await expect(page.getByTestId('submenu')).toBeVisible();
      await expect(submenuFilterable ? submenuInput(page) : item(page, 'Child')).toBeFocused();
      await page.keyboard.press('ArrowLeft');

      await expect(page.getByTestId('submenu')).toHaveCount(0);
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute('aria-activedescendant', (await more.getAttribute('id')) ?? 'missing');
      await expect(item(page, 'Last')).not.toHaveAttribute('data-highlighted');
    });
  }
});

// MenuFilterRoot.test.tsx's filterable submenus under a filterable parent. Base UI's tree names its submenu input after
// the submenu ("Filter sharing options"); the fixture's reads "Filter folders" (and "Filter second" for a second one).
// Base UI's open menu focuses its input on mount; the port focuses it first.
test.describe('<Menu.FilterProvider><Menu.Root/></Menu.FilterProvider> with a filterable submenu', () => {
  const parentInput = (page: Page): Locator => page.getByRole('searchbox', { name: 'Filter actions' });

  async function idOf(locator: Locator): Promise<string> {
    return (await locator.getAttribute('id')) ?? 'missing';
  }

  // MNU-KEY-29.
  test('uses RTL cross-axis keys to enter and leave a filterable submenu', async ({ page, mode }) => {
    await render(page, mode, { dir: 'rtl', before: '', label: 'Move to folder', after: '', children: 'Documents' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');

    await expect(submenuInput(page)).toBeVisible();
    await moveInside(submenuInput(page));
    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.press('ArrowRight');

    await expect(submenuInput(page)).toHaveCount(0);
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Move to folder')));
  });

  // MNU-KEY-29.
  test('returns virtual focus to the parent input on Escape and resumes filtering', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: 'Rename', children: 'Documents' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeVisible();
    await moveInside(submenuInput(page));
    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.press('Escape');

    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Move to folder')));

    await page.keyboard.type('ren');

    await expect(parentInput(page)).toHaveValue('ren');
    await expect(item(page, 'Rename')).toBeVisible();
    await expect(item(page, 'Move to folder')).toHaveCount(0);
  });

  // MNU-KEY-29.
  test('opens a submenu from a filterable submenu input', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: '', nested: 'More folders' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    const submenuTrigger = item(page, 'Move to folder');
    await expect(submenuInput(page)).toBeVisible();
    await moveInside(submenuInput(page));
    await expect(submenuInput(page)).toBeFocused();
    const nestedTrigger = item(page, 'More folders');
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', await idOf(nestedTrigger));

    await page.keyboard.press('ArrowRight');
    await expect(item(page, 'Archive')).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(submenuInput(page)).toBeFocused();
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', await idOf(nestedTrigger));

    await page.keyboard.press('ArrowLeft');
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));
  });

  // MNU-KEY-29.
  test('opens a virtually focused submenu with Enter from the input', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Share', after: 'Delete', children: 'Email' });
    const submenuTrigger = item(page, 'Share');
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));

    await page.keyboard.press('Enter');

    await expect(submenuInput(page)).toBeFocused();
    await expect(parentInput(page)).not.toHaveAttribute('aria-activedescendant', /.+/);

    await page.keyboard.press('ArrowLeft');
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));

    await page.keyboard.press('ArrowDown');
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Delete')));
  });

  // MNU-KEY-29.
  test('does not reopen a stale submenu with a cross-axis key', async ({ page, mode }) => {
    await render(page, mode, { before: 'Rename', label: 'Share', after: '', children: 'Email', second: 'Export' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Share')));

    await page.keyboard.press('ArrowUp');
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Rename')));

    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toHaveCount(0);

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('searchbox', { name: 'Filter second' })).toBeFocused();
    await expect(submenuInput(page)).toHaveCount(0);
  });

  // MNU-PTR-17.
  test('retains the parent highlight when a submenu opens from a pointer', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', delay: 0 });
    await parentInput(page).focus();
    const submenuTrigger = item(page, 'Move to folder');

    await submenuTrigger.hover();

    await expect(submenuInput(page)).toBeVisible();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));
  });

  // MNU-FOC-15.
  test('moves focus into the submenu input once the pointer enters it', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', delay: 0 });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    const submenuTrigger = item(page, 'Move to folder');
    await submenuTrigger.hover();

    // Hovering only opens the submenu; the parent input keeps focus until the pointer enters.
    await expect(submenuInput(page)).toBeVisible();
    await expect(parentInput(page)).toBeFocused();
    await moveInside(submenuInput(page), submenuTrigger);
    await expect(submenuInput(page)).toBeFocused();
    await expect(submenuInput(page)).toHaveAttribute('data-highlighted', '');
    await expect(submenuInput(page)).not.toHaveAttribute('aria-activedescendant', /.+/);
    // The parent keeps the trigger highlighted as the submenu's origin.
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));
  });

  // MNU-EVT-12, KEY-29. The fixture records each highlight report as `label:reason:key`.
  test('passes the keydown events when entering and leaving a filterable submenu', async ({ page, mode }) => {
    const fixture = await render(page, mode, { before: '', label: 'Share', after: '', children: 'Email' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();

    await expect(fixture).toHaveAttribute('data-highlights', /none:keyboard:ArrowRight$/);

    await page.keyboard.press('ArrowLeft');

    await expect(fixture).toHaveAttribute('data-highlights', /Share:keyboard:ArrowLeft$/);
  });

  // MNU-KEY-29.
  test('reports no keyboard reason when Enter opens a filterable submenu', async ({ page, mode }) => {
    const fixture = await render(page, mode, { before: '', label: 'Share', after: '', children: 'Email' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(submenuInput(page)).toBeFocused();

    await expect(fixture).toHaveAttribute('data-highlights', /none:none:[^|]*$/);
  });
});

// More of MenuFilterRoot.test.tsx's and MenuFilterRoot.scoping.test.tsx's submenu titles, and
// MenuFilterSubmenuRoot.pointerFocus.test.tsx, on the same fixture. Base UI's `firePointer` presses are dispatched pointer,
// mouse and click events here too.
test.describe('filterable submenu navigation, focus and pointer', () => {
  const parentInput = (page: Page): Locator => page.getByRole('searchbox', { name: 'Filter actions' });

  function mouseMove(locator: Locator): Promise<boolean> {
    return locator.evaluate((element) => element.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true })));
  }

  async function idOf(locator: Locator): Promise<string> {
    return (await locator.getAttribute('id')) ?? 'missing';
  }

  // MNU-KEY-32. ParentNavigationMenu: a plain parent whose filterable submenu trigger "Move to folder" is followed by an
  // `aria-disabled` item.
  test('keeps disabled parent items reachable during main-axis navigation', async ({ page, mode }) => {
    await render(page, mode, { ...plain, before: '', label: 'Move to folder', after: 'Disabled,Next', disabled: 'Disabled' });
    await item(page, 'Move to folder').focus();

    await page.keyboard.press('ArrowDown');

    // The parent's own navigation lands on aria-disabled neighbours; arrowing off the trigger must match.
    await expect(item(page, 'Disabled')).toBeFocused();
  });

  // MNU-KEY-32.
  test('wraps parent navigation when loopFocus is enabled', async ({ page, mode }) => {
    await render(page, mode, { ...plain, before: 'Disabled,Next', label: 'Move to folder', after: '', disabled: 'Disabled' });
    await item(page, 'Move to folder').focus();

    await page.keyboard.press('ArrowDown');

    // The trigger is last, so this wraps to the first item, which is the disabled one.
    await expect(item(page, 'Disabled')).toBeFocused();
  });

  // MNU-API-06.
  test('stops parent navigation at the boundary when loopFocus is disabled', async ({ page, mode }) => {
    await render(page, mode, { ...plain, before: 'Disabled,Next', label: 'Move to folder', after: '', disabled: 'Disabled', loop: false });
    const submenuTrigger = item(page, 'Move to folder');
    await submenuTrigger.focus();

    await page.keyboard.press('ArrowDown');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    await expect(submenuTrigger).toBeFocused();
  });

  // PR 427's CI (run 46175183428): the title above failed on Server about 1 in 200 once a re-attach in flight awaits its
  // attach. The fixture's `data-attached` waited only for the root's session, so the title could focus the trigger before
  // the parent list's `composite` handle attached; that handle never saw the focus, and ArrowDown started from no item.
  // Here the module is held so the list attaches last (the standing rule of the attach order of two handles, the Toolbar
  // title's hold): the fixture reports attached only after the module was served.
  // Coverage (PR 427's red-check): the fault is the fixture's, which the red check runs on both sides; under eaddf979's
  // fixture this title failed on both modes, 3 of 3 (`served` false when `data-attached` turned true).
  test('port: with the parent list attaching last, the fixture reports attached only once the list module was served', { tag: '@coverage' }, async ({ page, mode }) => {
    let served = false;
    await page.route(/\/_content\/Iodine\.Headless\.Blazor\/js\/composite(\.[0-9a-z]+)?\.js$/, (route) => {
      setTimeout(() => {
        served = true;
        void route.continue();
      }, 1000);
    });
    const fixture = await render(page, mode, { ...plain, before: 'Disabled,Next', label: 'Move to folder', after: '', disabled: 'Disabled', loop: false });
    expect(served).toBe(true);

    const submenuTrigger = item(page, 'Move to folder');
    await submenuTrigger.focus();
    await page.keyboard.press('ArrowDown');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(submenuTrigger).toBeFocused();
    await expect(fixture).toHaveAttribute('data-attached', 'true');
  });

  // MNU-FOC-15. FilterableSubmenu: a plain parent with Rename and the filterable "Move to folder" (Documents, Downloads).
  // Base UI's open plain menu focuses its popup on mount; the port focuses it first.
  test('focuses the input when a filterable submenu opens with the keyboard', async ({ page, mode }) => {
    await render(page, mode, { ...plain, label: 'Move to folder', after: '', children: 'Documents,Downloads', delay: 0 });
    await page.getByTestId('popup').focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');

    await expect(submenuInput(page)).toBeFocused();
    await expect(submenuInput(page)).not.toHaveAttribute('data-highlighted');
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Documents')));

    await item(page, 'Documents').hover();
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Documents')));
    await expect(submenuInput(page)).toHaveAttribute('data-highlighted', '');

    await submenuInput(page).hover();
    await expect(submenuInput(page)).not.toHaveAttribute('aria-activedescendant', /.+/);
    await expect(submenuInput(page)).toHaveAttribute('data-highlighted', '');

    await page.keyboard.press('ArrowDown');
    await expect(submenuInput(page)).not.toHaveAttribute('data-highlighted');

    await page.keyboard.press('ArrowUp');
    await expect(submenuInput(page)).not.toHaveAttribute('aria-activedescendant', /.+/);
    await expect(submenuInput(page)).toHaveAttribute('data-highlighted', '');
  });

  // MNU-FOC-15.
  test('closes a hover-opened submenu from a virtually focused parent', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', delay: 0 });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    const submenuTrigger = item(page, 'Move to folder');
    await submenuTrigger.hover();
    await expect(submenuInput(page)).toBeVisible();
    await moveInside(submenuInput(page), submenuTrigger);
    await expect(submenuInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));

    await page.keyboard.press('ArrowLeft');

    await expect(submenuInput(page)).toHaveCount(0);
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(submenuTrigger));
  });

  // MNU-FOC-15.
  test('focuses the first item when entering a hover-opened submenu from a filterable menu', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', before: '', label: 'Move to folder', after: '', children: 'Documents', delay: 0 });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await item(page, 'Move to folder').hover();
    const firstItem = item(page, 'Documents');
    await expect(firstItem).toBeVisible();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(parentInput(page)).toBeFocused();

    await page.keyboard.press('ArrowRight');

    await expect(firstItem).toBeFocused();
  });

  // MNU-KEY-30.
  for (const autoHighlight of [false, true]) {
    test(`keeps cross-axis keys as caret keys while the submenu query is not empty (autoHighlight: ${autoHighlight})`, async ({ page, mode }) => {
      const fixture = await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', ...(autoHighlight ? { auto: 'true' } : {}) });
      await parentInput(page).focus();

      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expect(submenuInput(page)).toBeFocused();
      // The input's key router runs once its handle is attached (ADR 06 §2).
      await expect(fixture).toHaveAttribute('data-child-attached', 'true');
      await page.keyboard.type('doc');
      await expect(submenuInput(page)).toHaveValue('doc');

      // Editing the query must not leave the submenu; the caret moves instead.
      await page.keyboard.press('ArrowLeft');

      await expect(submenuInput(page)).toBeFocused();
      expect(await submenuInput(page).evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
      await expect(submenuInput(page)).toHaveValue('doc');
    });
  }

  // MNU-KEY-30. A plain submenu "Share" (Email) in a filterable parent.
  test('does not open a highlighted submenu with a modified cross-axis key from the input', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', before: '', label: 'Share', after: '', children: 'Email' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Share')).toHaveAttribute('data-highlighted', '');
    await dispatchMetaArrowRight(parentInput(page));
    await expect(page.getByTestId('submenu')).toHaveCount(0);

    await page.keyboard.press('ArrowRight');

    await expect(page.getByTestId('submenu')).toBeVisible();
  });

  async function dispatchMetaArrowRight(locator: Locator): Promise<void> {
    await locator.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', metaKey: true, bubbles: true, cancelable: true })));
  }

  // MNU-KEY-31, EVT-19.
  test('does not forward submenu navigation keys while composing text', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', hover: false });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(item(page, 'Move to folder')));
    await dispatchKey(parentInput(page), { key: 'ArrowRight', keyCode: 229 });

    await expect(submenuInput(page)).toHaveCount(0);
  });

  // MNU-KEY-29 (MenuFilterRoot.scoping.test.tsx). A plain submenu "Share" (Email, Copy link) after Rename.
  test('enters and leaves a plain submenu with the cross-axis keys from the input', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', label: 'Share', after: '', children: 'Email,Copy link' });
    await parentInput(page).focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const trigger = item(page, 'Share');
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(trigger));

    // A plain submenu roves real focus, so entering it hands focus to its first item.
    await page.keyboard.press('ArrowRight');
    await expect(item(page, 'Email')).toBeFocused();
    // Only the focused submenu item is highlighted, as when a roving trigger blurs.
    await expect(trigger).not.toHaveAttribute('data-highlighted');

    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Copy link')).toBeFocused();

    // Leaving returns focus to the input and highlights the trigger again.
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('submenu')).toHaveCount(0);
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', await idOf(trigger));
  });

  // MNU-KEY-29, FOC-15.
  for (const filterSubmenu of [false, true]) {
    test.describe(`with a filtered submenu: ${filterSubmenu}`, () => {
      const cases: Array<[string, string]> = [
        ['[ArrowRight]', '[ArrowLeft]'],
        ['[ArrowRight]', '{Shift>}[Tab]{/Shift}'],
        ['[Enter]', '[Escape]'],
      ];
      for (const [openKey, closeKey] of cases) {
        test(`restores input focus after opening with ${openKey} and closing with ${closeKey}`, async ({ page, mode }) => {
          await render(page, mode, { child: filterSubmenu ? 'filter' : 'plain', before: '', label: 'More', after: 'Rename', children: 'Child action', hover: false });
          await parentInput(page).focus();

          await page.keyboard.press('ArrowDown');
          await page.keyboard.press(openKey.slice(1, -1));
          const child = filterSubmenu ? submenuInput(page) : item(page, 'Child action');
          await expect(child).toBeFocused();
          await page.keyboard.press(closeKey.startsWith('{Shift') ? 'Shift+Tab' : closeKey.slice(1, -1));

          await expect(item(page, 'Child action')).toHaveCount(0);
          await expect(parentInput(page)).toBeFocused();
          await page.keyboard.type('ren');
          await expect(parentInput(page)).toHaveValue('ren');
          await expect(item(page, 'Rename')).toBeVisible();
        });
      }
    });
  }

  // MNU-PTR-22.
  test('returns focus to the parent input when a mouse enters the trigger after a tap', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Documents', delay: 0, closeDelay: 1000 });
    const submenuTrigger = item(page, 'Move to folder');
    await submenuTrigger.hover();
    await expect(submenuInput(page)).toBeVisible();
    // The root popup's initial focus runs a frame after mounting; let it land so it can't steal focus from the tap.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    await submenuInput(page).evaluate((element: HTMLInputElement) => {
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true }));
      element.focus();
    });
    await expect(submenuInput(page)).toBeFocused();
    // A mouse entering fires pointerover and mouseover before any pointermove.
    await submenuTrigger.evaluate((element) => {
      element.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
      element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    await expect(parentInput(page)).toBeFocused();
  });

  // MNU-PTR-22. A plain submenu "Share" (Email) first in a filterable parent.
  test('restores the parent input highlight when the pointer returns from a plain submenu', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', before: '', label: 'Share', after: '', children: 'Email' });
    const trigger = item(page, 'Share');
    await trigger.hover();
    const email = item(page, 'Email');
    await expect(email).toBeVisible();
    await mouseMove(email);
    await expect(email).toBeFocused();
    await expect(parentInput(page)).not.toHaveAttribute('data-highlighted');

    await trigger.evaluate((element) => element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));

    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('data-highlighted', '');
  });

  // MNU-FOC-15.
  test('returns focus to the parent input once a pointer-opened submenu unmounts', async ({ page, mode }) => {
    await render(page, mode, { label: 'Move to folder', after: '', children: 'Documents', delay: 0, closeDelay: 0 });
    await item(page, 'Move to folder').hover();
    await expect(submenuInput(page)).toBeVisible();
    await moveInside(submenuInput(page), item(page, 'Move to folder'));
    await expect(submenuInput(page)).toBeFocused();

    await item(page, 'Rename').hover();

    await expect(submenuInput(page)).toHaveCount(0);
    await expect(parentInput(page)).toBeFocused();
    await expect(parentInput(page)).toHaveAttribute('data-highlighted', '');
  });

  // MNU-PTR-22. SiblingSubmenus: two filterable submenus, the second opening only after the first unmounted; the port's
  // inputs read "Filter folders" and "Filter second".
  test('moves focus back to the parent input while the pointer moves between submenu triggers', async ({ page, mode }) => {
    await render(page, mode, { before: '', label: 'Move to folder', after: '', children: 'Option', delay: 0, closeDelay: 10, second: 'Share', secondChildren: 'Option', secondDelay: 50 });
    await item(page, 'Move to folder').hover();
    const firstInput = submenuInput(page);
    await expect(firstInput).toBeVisible();
    await moveInside(firstInput, item(page, 'Move to folder'));
    await expect(firstInput).toBeFocused();

    await item(page, 'Share').hover();
    await expect(parentInput(page)).toBeFocused();
    const secondInput = page.getByRole('searchbox', { name: 'Filter second' });
    await expect(secondInput).toBeVisible();
    // Let the second submenu's open settle without moving focus.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(parentInput(page)).toBeFocused();

    await moveInside(secondInput, item(page, 'Share'));

    await expect(secondInput).toBeFocused();
  });
});

// MenuFilterSubmenuRoot.pointerFocus.test.tsx: a non-modal root, plain or filterable, whose list holds the filterable
// submenu "More" (Share; the port's input reads "Filter folders").
for (const filteredParent of [false, true]) {
  test.describe(`submenu pointer focus with filteredParent=${filteredParent}`, () => {
    const query = (extra: Query = {}): Query => ({ ...(filteredParent ? {} : { parent: 'plain', list: true }), modal: false, before: '', label: 'More', after: '', children: 'Share', delay: 0, ...extra });

    async function waitForParentFocus(page: Page): Promise<void> {
      // Base UI's open menu focuses its owner on mount; the port focuses it first.
      const owner = filteredParent ? page.getByRole('searchbox', { name: 'Filter actions' }) : page.getByTestId('parent-list');
      await owner.focus();
      await expect(owner).toBeFocused();
    }

    async function press(trigger: Locator, pointerType: string): Promise<void> {
      await trigger.evaluate((element, type) => element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: type, isPrimary: true, width: 10, height: 10, pressure: 0.5 })), pointerType);
      await trigger.evaluate((element) => element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 })));
      await trigger.page().evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      await trigger.evaluate((element, type) => {
        element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: type, isPrimary: true }));
        element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, detail: 1 }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      }, pointerType);
    }

    const frame = (page: Page): Promise<unknown> => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

    for (const pointerType of ['mouse', 'touch', 'pen']) {
      // MNU-FOC-15.
      test(`handles a ${pointerType} press without hover opening`, async ({ page, mode }) => {
        await render(page, mode, query({ hover: false }));
        await waitForParentFocus(page);

        await press(item(page, 'More'), pointerType);

        await expect(submenuInput(page)).toBeVisible();
        await frame(page);
        if (pointerType === 'mouse') {
          await expect(submenuInput(page)).toBeFocused();
        } else {
          await expect(submenuInput(page)).not.toBeFocused();
        }
      });
    }

    // MNU-FOC-15.
    test('does not focus the input after a touch press with hover opening enabled', async ({ page, mode }) => {
      await render(page, mode, query());
      await waitForParentFocus(page);

      await press(item(page, 'More'), 'touch');

      await expect(submenuInput(page)).toBeVisible();
      await frame(page);
      await expect(submenuInput(page)).not.toBeFocused();
    });

    for (const pointerType of ['mouse', 'touch', 'pen']) {
      // MNU-FOC-15.
      test(`does not focus a hover-opened input on a ${pointerType} press`, async ({ page, mode }) => {
        await render(page, mode, query());
        await waitForParentFocus(page);
        const trigger = item(page, 'More');
        await trigger.hover();
        await expect(submenuInput(page)).toBeVisible();
        await frame(page);
        await expect(submenuInput(page)).not.toBeFocused();

        await press(trigger, pointerType);

        await frame(page);
        await expect(submenuInput(page)).not.toBeFocused();
      });
    }

    // MNU-FOC-15.
    test('lets keyboard activation enter a hover-opened submenu', async ({ page, mode }) => {
      await render(page, mode, query());
      await waitForParentFocus(page);
      const trigger = item(page, 'More');
      await trigger.hover();
      await expect(submenuInput(page)).toBeVisible();
      await frame(page);
      await expect(submenuInput(page)).not.toBeFocused();

      await trigger.evaluate((element) => element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 })));

      await expect(submenuInput(page)).toBeFocused();
    });
  });
}

// MenuFilterRoot.test.tsx's detached triggers.
test.describe('detached triggers of a filterable menu', () => {
  // MNU-FOC-16. Base UI's menu holds Rename and Delete; the fixture's holds Rename, the submenu trigger "Move to" and
  // Delete, none of which a trigger's focus may highlight.
  test('does not highlight an item when another detached trigger receives focus', async ({ page, mode }) => {
    const fixture = await render(page, mode, { detached: true, closed: true });
    await page.getByRole('button', { name: 'First trigger' }).click();
    const input = page.getByRole('searchbox', { name: 'Filter actions' });
    await expect(input).toBeFocused();
    const before = (await fixture.getAttribute('data-highlights')) ?? '';

    await page.getByRole('button', { name: 'Second trigger' }).focus();

    await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/);
    await expect(item(page, 'Rename')).not.toHaveAttribute('data-highlighted');
    await expect(fixture).toHaveAttribute('data-highlights', before);
  });
});

// MNU-KEY-32 (MenuFilterList.tsx:43-73, moveHighlightFrom.ts; the Menu audit's F9, 2026-12-01): a plain submenu closing on
// its filterable parent's main-axis key hands focus back to the parent's input, and the parent moves on from the trigger in
// the same dispatch: one keyboard report for the item it lands on, and none at all for a step that would escape the list,
// whose trigger gets the highlight back from the submenu's return (useVirtualFocusParentHandoff.ts:30-44, reason none).
test.describe('closing a plain submenu on the filterable parent\'s main-axis key', () => {
  async function openChild(page: Page, mode: RenderMode, before: boolean): Promise<{ fixture: Locator; reported: () => Promise<string[]> }> {
    const fixture = await render(page, mode, { child: 'plain', closed: true, orientation: 'horizontal', before: before ? 'First' : '', label: 'More', after: 'Last', children: 'Child' });
    await page.getByRole('button', { name: 'Actions' }).focus();
    await page.keyboard.press('Enter');
    const parentInput = page.getByRole('searchbox', { name: 'Filter actions' });
    await expect(parentInput).toBeFocused();
    // The keyboard open highlights the first item.
    if (before) {
      await page.keyboard.press('ArrowRight');
    }
    await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Child')).toBeFocused();
    // The submenu's real focus cleared the parent's highlight.
    await expect(parentInput).not.toHaveAttribute('aria-activedescendant', /.+/);
    await expect.poll(async () => ((await fixture.getAttribute('data-highlights')) ?? '').split('|').at(-1)).toBe('none:none:');
    const mark = ((await fixture.getAttribute('data-highlights')) ?? '').split('|').filter(Boolean).length;
    return { fixture, reported: async () => ((await fixture.getAttribute('data-highlights')) ?? '').split('|').filter(Boolean).slice(mark) };
  }

  test('port: the parent moves on from the trigger with one report', async ({ page, mode }) => {
    const { reported } = await openChild(page, mode, true);

    await page.keyboard.press('ArrowLeft');

    await expect(item(page, 'Child')).toHaveCount(0);
    await expect(item(page, 'First')).toHaveAttribute('data-highlighted', '');
    await expect.poll(reported).toEqual(['First:keyboard:ArrowLeft']);
    await page.waitForTimeout(100);
    expect(await reported()).toEqual(['First:keyboard:ArrowLeft']);
  });

  test('port: a step that would escape the list leaves the trigger highlighted with no keyboard report', async ({ page, mode }) => {
    const { reported } = await openChild(page, mode, false);

    await page.keyboard.press('ArrowLeft');

    await expect(item(page, 'Child')).toHaveCount(0);
    await expect(item(page, 'More')).toHaveAttribute('data-highlighted', '');
    await expect.poll(reported).toEqual(['More:none:']);
    await page.waitForTimeout(100);
    expect(await reported()).toEqual(['More:none:']);
  });
});

test.describe('closing a filtered submenu portaled into a shadow root', () => {
  // MNU-KEY-32. Playwright's locators pierce the open shadow root.
  test('moves a filterable parent on when a submenu portaled into a shadow root closes', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', closed: true, orientation: 'horizontal', before: 'First', label: 'More', after: 'Last', children: 'Child', shadow: true });

    await page.getByRole('button', { name: 'Actions' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    const more = item(page, 'More');
    await expect(more).toHaveAttribute('data-highlighted', '');

    await page.keyboard.press('ArrowDown');
    const submenu = page.locator('[data-shadow-host]').getByTestId('submenu');
    await expect(submenu).toBeVisible();
    await expect(item(page, 'Child')).toBeFocused();
    await page.keyboard.press('ArrowLeft');

    await expect(submenu).toHaveCount(0);
    await expect(item(page, 'First')).toHaveAttribute('data-highlighted', '');
  });
});

// MenuFilterRoot.scoping.test.tsx's "leaving a plain submenu while it animates out": a plain submenu "Share" (Email) after
// Rename in a filterable parent, both popups with a 300 ms exit, animations on.
test.describe('leaving a plain submenu while it animates out', () => {
  for (const key of ['ArrowLeft', 'Escape']) {
    // MNU-KEY-29.
    test(`highlights the trigger as soon as ${key} closes the submenu`, async ({ page, mode }) => {
      await render(page, mode, { animations: 1, exiting: true, child: 'plain', label: 'Share', after: '', children: 'Email' });
      const input = page.getByRole('searchbox', { name: 'Filter actions' });
      await input.focus();

      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expect(item(page, 'Email')).toBeFocused();

      await page.keyboard.press(key);

      await expect(page.getByTestId('submenu')).toHaveAttribute('data-ending-style', '');
      await expect(input).toBeFocused();
      await expect(item(page, 'Share')).toHaveAttribute('data-highlighted', '');
      await expect(input).not.toHaveAttribute('data-highlighted');
    });
  }

  // MNU-DIS-06.
  test('keeps focus off the input while an item press closes the whole menu', async ({ page, mode }) => {
    await render(page, mode, { animations: 1, exiting: true, slowExit: true, child: 'plain', label: 'Share', after: '', children: 'Email' });
    const input = page.locator('input[aria-label="Filter actions"]');
    await input.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(item(page, 'Email')).toBeFocused();

    await page.keyboard.press('Enter');

    await expect(page.getByTestId('submenu')).toHaveAttribute('data-ending-style', '');
    await expect(input).toBeAttached();
    await expect(input).not.toBeFocused();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(input).not.toBeFocused();
  });

  // MNU-PTR-22, FOC-15.
  test('returns focus to the input as soon as the pointer closes the submenu', async ({ page, mode }) => {
    await render(page, mode, { animations: 1, exiting: true, slowExit: true, child: 'plain', label: 'Share', after: '', children: 'Email' });

    await item(page, 'Share').hover();
    const email = item(page, 'Email');
    await expect(email).toBeVisible();
    await email.hover();
    await expect(email).toBeFocused();

    await item(page, 'Rename').hover();

    await expect(page.getByTestId('submenu')).toHaveAttribute('data-ending-style', '');
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toBeFocused();
  });
});

// useMenuFilterSubmenuTrigger.test.tsx.
test.describe('<Menu.SubmenuTrigger />', () => {
  // MNU-FOC-15.
  test('keeps real focus on the parent input until the submenu opens', async ({ page, mode }) => {
    await render(page, mode, { label: 'Move to folder', after: '', children: 'Documents', hover: false });
    const input = page.getByRole('searchbox', { name: 'Filter actions' });
    await input.focus();

    // Move virtual focus onto the submenu trigger; real focus stays on the input.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const submenuTrigger = item(page, 'Move to folder');
    await expect(input).toHaveAttribute('aria-activedescendant', (await submenuTrigger.getAttribute('id')) ?? 'missing');
    await expect(submenuTrigger).toHaveAttribute('tabindex', '-1');
    await expect(input).toBeFocused();

    // Opening the submenu hands it ownership of focus.
    await submenuTrigger.click();

    await expect(submenuInput(page)).toBeFocused();
  });
});

// MenuFilterRoot.scoping.test.tsx's FilterableMenu with a submenu (MNU-STR-14, ARIA-13); the row tags them [L2], and their
// press, typing and arrow steps are the browser's (ADR 13 §3 re-tag note on STR-14). The fixture's items before the
// trigger stand for FilterableMenu's Rename, Delete and Duplicate.
test.describe('<Menu.FilterProvider> scoping with a submenu', () => {
  const parentInput = (page: Page): Locator => page.getByRole('searchbox', { name: 'Filter actions' });

  test('does not extend to a plain submenu inside the filterable menu', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', before: 'Rename,Delete,Duplicate', after: '', hover: false });
    const submenuTrigger = item(page, 'Move to');
    await expect(submenuTrigger).toHaveAttribute('aria-haspopup', 'menu');

    await submenuTrigger.click();
    await expect(page.getByRole('menu', { name: 'Move to' })).toBeVisible();
    await expect(page.getByRole('searchbox')).toHaveCount(1);

    // The trigger is still an item of the filterable parent list, so the parent query hides it.
    await parentInput(page).focus();
    await page.keyboard.type('ren');

    await expect(item(page, 'Move to')).toHaveCount(0);
  });

  test('filters a submenu that uses FilterSubmenuRoot', async ({ page, mode }) => {
    await render(page, mode, { before: 'Rename,Delete,Duplicate', after: '', hover: false });
    const submenuTrigger = item(page, 'Move to');
    await expect(submenuTrigger).toHaveAttribute('aria-haspopup', 'dialog');
    await parentInput(page).focus();

    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(parentInput(page)).toHaveAttribute('aria-activedescendant', (await submenuTrigger.getAttribute('id')) ?? 'missing');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();
    await page.keyboard.type('arch');

    await expect(item(page, 'Projects')).toHaveCount(0);
    await expect(item(page, 'Archive')).toBeVisible();
    // The parent list is untouched by the submenu query.
    await expect(item(page, 'Rename')).toBeVisible();
  });
});

// MenuFilterSubmenuRoot.test.tsx's "prop: value" (MNU-API-57, EVT-16): the submenu's own provider, opened at once.
test.describe('<Menu.FilterProvider><Menu.SubmenuRoot/></Menu.FilterProvider> prop: value', () => {
  test('renders the controlled query and reports changes', async ({ page, mode }) => {
    const fixture = await render(page, mode, { childOpen: true, childQuery: 'pro', after: '', hover: false });
    const input = submenuInput(page);
    await expect(input).toHaveValue('pro');
    await expect(item(page, 'Archive')).toHaveCount(0);

    await input.fill('');

    await expect(fixture).toHaveAttribute('data-child-value-changes', /(^|\|):input-clear$/);
    await expect(item(page, 'Archive')).toHaveCount(1);
  });

  test('keeps the uncontrolled query when the change is canceled', async ({ page, mode }) => {
    await render(page, mode, { childOpen: true, childDefault: 'pro', childCancel: true, after: '', hover: false, children: 'Projects' });
    const input = submenuInput(page);
    await input.focus();

    await page.keyboard.type('x');

    await expect(input).toHaveValue('pro');
  });
});

// MenuFilterRoot.test.tsx's "hover-opened submenu ownership" (MNU-PTR-10, EVT-18): HoverMenu is a closed filterable menu
// holding Rename, Duplicate and the filterable submenu "Share" (Email; the port's input reads "Filter folders").
test.describe('hover-opened submenu ownership', () => {
  const hoverMenu = { closed: true, before: 'Rename,Duplicate', label: 'Share', after: '', children: 'Email', delay: 0 } as const;

  async function openAndHoverTrigger(page: Page): Promise<Locator> {
    await page.getByRole('button', { name: 'Actions' }).click();
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toBeVisible();
    await item(page, 'Share').hover();
    const input = submenuInput(page);
    await expect(input).toBeVisible();
    await moveInside(input, item(page, 'Share'));
    return input;
  }

  test('closes when the pointer sweeps off the trigger', async ({ page, mode }) => {
    await render(page, mode, hoverMenu);
    await openAndHoverTrigger(page);

    await item(page, 'Rename').hover();

    await expect(submenuInput(page)).toHaveCount(0);
  });

  test('closes when the pointer leaves the submenu popup', async ({ page, mode }) => {
    await render(page, mode, hoverMenu);
    await openAndHoverTrigger(page);

    await item(page, 'Email').hover();
    await item(page, 'Duplicate').hover();

    await expect(submenuInput(page)).toHaveCount(0);
  });

  test('closes and resets after a query was typed into the hover-opened submenu', async ({ page, mode }) => {
    await render(page, mode, hoverMenu);
    const input = await openAndHoverTrigger(page);
    // The hover hand-off makes the submenu input the typing target.
    await expect(input).toBeFocused();
    await input.fill('em');
    await expect(input).toHaveValue('em');

    await item(page, 'Rename').hover();
    await expect(submenuInput(page)).toHaveCount(0);

    // Reopening starts from an empty query rather than the previous one.
    await item(page, 'Share').hover();
    await expect(submenuInput(page)).toHaveValue('');
  });
});

// MenuFilterRoot.test.tsx's "prop: onItemHighlighted" (MNU-EVT-10) on `menu-filter-submenu`, whose highlight reports are
// recorded as `label:reason:key`; Base UI's list holds Rename and Delete, the fixture's also the submenu trigger.
test.describe('prop: onItemHighlighted', () => {
  for (const orientation of ['vertical', 'horizontal'] as const) {
    test(`passes the keydown event to onItemHighlighted in a ${orientation} menu`, async ({ page, mode }) => {
      const fixture = await render(page, mode, { orientation, hover: false });
      await page.getByRole('searchbox', { name: 'Filter actions' }).focus();

      await page.keyboard.press('ArrowDown');

      await expect(fixture).toHaveAttribute('data-highlights', /(^|\|)Rename:keyboard:ArrowDown$/);
    });
  }
});

// MenuFilterRoot.test.tsx's Tab out of a filterable submenu (MNU-FOC-08): a non-modal filterable menu holding the
// filterable submenu "Share" (Email), then an input after it; Base UI's input before the menu is left out.
test.describe('tabbing out of a filterable submenu', () => {
  const tabMenu = { modal: false, before: '', label: 'Share', after: '', children: 'Email', afterInput: true, hover: false } as const;

  test('closes a filterable submenu and moves focus to the next element when tabbing forward', async ({ page, mode }) => {
    await render(page, mode, tabMenu);
    const parentInput = page.getByRole('searchbox', { name: 'Filter actions' });
    await parentInput.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.press('Tab');

    await expect(page.getByTestId('after-input')).toBeFocused();
    await expect(parentInput).toHaveCount(0);
  });

  // Base UI's tree adds a 50 ms exit transition to both popups; the fixture's `exiting` one is 300 ms.
  test('closes a pointer-opened filterable submenu and moves focus forward when tabbing', async ({ page, mode }) => {
    await render(page, mode, { ...tabMenu, closed: true, exiting: true, animations: 1 });
    await page.getByRole('button', { name: 'Actions' }).click();
    const submenuTrigger = item(page, 'Share');
    await submenuTrigger.click();
    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.press('Tab');

    await expect(page.getByTestId('after-input')).toBeFocused();
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toHaveCount(0);
  });
});

// MenuFilterRoot.test.tsx (MNU-DOM-14, FOC-03): a filterable list holding a plain item and a plain submenu's trigger.
test.describe('the tab order of a filterable list', () => {
  test('keeps plain menu items and submenu triggers out of the tab order in a filterable list', async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', before: 'Plain item', label: 'More folders', after: '', children: 'Archive', delay: 0 });
    const input = page.getByRole('searchbox', { name: 'Filter actions' });
    await input.focus();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');

    // Virtual navigation keeps DOM focus on the input even for highlighted plain items.
    const plainItem = item(page, 'Plain item');
    await expect(plainItem).toHaveAttribute('tabindex', '-1');
    // aria-expanded is only valid on an item that owns a popup.
    await expect(plainItem).not.toHaveAttribute('aria-expanded');
    const submenuTrigger = item(page, 'More folders');
    await expect(submenuTrigger).toHaveAttribute('tabindex', '-1');
    await expect(submenuTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(input).toBeFocused();
  });
});

// MenuFilterRoot.test.tsx (MNU-FOC-14, EVT-07): a controlled filterable submenu "Move to folder" (Documents) in a
// non-modal menu; Base UI's closeSubmenu() is the Outside button's Shift keydown, which moves no focus.
test.describe('a controlled submenu closing after focus moved out', () => {
  test('does not reclaim focus when a controlled submenu closes after focus moves outside', async ({ page, mode }) => {
    await render(page, mode, { modal: false, controlledChild: true, before: '', label: 'Move to folder', after: '', children: 'Documents', hover: false });
    const parentInput = page.getByRole('searchbox', { name: 'Filter actions' });
    await parentInput.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(submenuInput(page)).toBeFocused();

    const outside = page.getByRole('button', { name: 'Outside' });
    await outside.focus();
    await outside.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })));

    await expect(submenuInput(page)).toHaveCount(0);
    await expect(outside).toBeFocused();
  });
});

// MenuFilterRoot.test.tsx's "keeps submenu filtering updated during the exit transition" (MNU-STA-21, ANI-09): a plain root
// whose controlled filterable submenu "Fruit" (Apple, Banana) starts open; both popups exit over 10 s, animations on.
// Base UI's closeSubmenu() and addApricot() are the page's Shift and Alt keydowns on "Outside" (no focus move).
test.describe('a filterable submenu animating out', () => {
  test('keeps submenu filtering updated during the exit transition', async ({ page, mode }) => {
    await render(page, mode, { ...plain, animations: 1, exiting: true, slowExit: true, controlledChild: true, childOpen: true, before: '', label: 'Fruit', after: '', children: 'Apple,Banana', extra: 'Apricot', hover: false });
    const input = submenuInput(page);
    await input.click();
    await page.keyboard.type('ap');
    await expect(input).toHaveValue('ap');
    await expect(item(page, 'Banana')).toHaveCount(0);
    const outside = page.getByRole('button', { name: 'Outside' });

    await dispatchKey(outside, { key: 'Shift' });

    const popup = page.getByTestId('submenu');
    await expect(popup).toHaveAttribute('data-ending-style', '');
    await expect(input).toHaveValue('ap');
    await dispatchKey(outside, { key: 'Alt' });
    await expect(item(page, 'Apricot')).toBeVisible();
    await expect(item(page, 'Banana')).toHaveCount(0);

    await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
    await expect(popup).toHaveCount(0);

    await item(page, 'Fruit').click();
    await expect(submenuInput(page)).toHaveValue('');
    await expect(item(page, 'Banana')).toBeVisible();
  });
});

// MenuFilterRoot.scoping.test.tsx's FocusMenu with a submenu (MNU-EDGE-13): Rename, then a filterable submenu "More" (Share),
// and an input after the menu.
test.describe('modal focus management with a filterable submenu', () => {
  test('leaves a filterable submenu accessible inside its parent', async ({ page, mode }) => {
    await render(page, mode, { label: 'More', after: '', children: 'Share', afterInput: true, hover: false });
    const input = page.getByRole('searchbox', { name: 'Filter actions' });
    await expect(input).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');

    await expect(submenuInput(page)).toBeFocused();
    // The submenu runs no modal focus management of its own.
    expect(await page.getByTestId('submenu').evaluate((element) => element.closest('[aria-hidden="true"], [inert]') !== null)).toBe(false);
  });
});

// menu.md §13's table cites these titles of MenuFilterRoot.test.tsx, MenuFilterRoot.initialHighlight.test.tsx and
// MenuSubmenuTrigger.screenReaderPress.test.tsx, which track 12 did not port (2026-11-30, M6 lane A). The submenu's input
// is the fixture's "Filter folders" where Base UI names it otherwise. Base UI's press sequences are dispatched in the page.
test.describe('§13-cited filterable submenu titles', () => {
  function fire(locator: Locator, type: string, init: Record<string, unknown>): Promise<void> {
    return locator.evaluate(
      (element, { type: name, init: options }) => {
        const Constructor = name.startsWith('pointer') ? PointerEvent : MouseEvent;
        element.dispatchEvent(new Constructor(name, { bubbles: true, cancelable: true, composed: true, ...(options as MouseEventInit) }));
      },
      { type, init },
    );
  }

  // MenuFilterRoot.initialHighlight.test.tsx's pressLikeIOSVoiceOver: a sub-pixel, pressure-free touch press.
  async function pressLikeIOSVoiceOver(locator: Locator): Promise<void> {
    const touch = { pointerType: 'touch', width: 0.333, height: 0.333, pressure: 0, isPrimary: true };
    await fire(locator, 'pointerdown', touch);
    await fire(locator, 'mousedown', { detail: 1 });
    await fire(locator, 'pointerup', touch);
    await fire(locator, 'mouseup', { detail: 1 });
    await fire(locator, 'click', { detail: 1 });
  }

  // MenuSubmenuTrigger.screenReaderPress.test.tsx's fireScreenReaderPress: Chrome's synthetic mouse press.
  async function fireScreenReaderPress(locator: Locator): Promise<void> {
    await fire(locator, 'pointerdown', { pointerType: 'mouse', width: 1, height: 1, pressure: 0, detail: 0, buttons: 0 });
    await fire(locator, 'mousedown', { detail: 0 });
    await fire(locator, 'click', { detail: 0 });
  }

  // MNU-PTR-16, FOC-15, A11Y-03.
  test('focuses a submenu input when a screen reader press opens the submenu', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { ...plain, hover: false, children: 'Documents' });

    await pressLikeIOSVoiceOver(trigger(page));

    await expect(submenuInput(page)).toBeFocused();
  });

  // MNU-STR-14, STA-19.
  test('supports persistent always highlighting inside a filterable submenu', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { ...plain, childOpen: true, auto: 'always', children: 'Documents,Downloads' });
    const firstItem = item(page, 'Documents');
    await expect(firstItem).toHaveAttribute('data-highlighted', '');
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', (await firstItem.getAttribute('id')) ?? '');

    await submenuInput(page).focus();
    await page.keyboard.press('ArrowUp');

    const lastItem = item(page, 'Downloads');
    await expect(lastItem).toHaveAttribute('data-highlighted', '');
    await expect(submenuInput(page)).toHaveAttribute('aria-activedescendant', (await lastItem.getAttribute('id')) ?? '');
  });

  // MNU-PTR-19, FOC-15.
  test('focuses a click-opened filterable submenu input so typing filters the submenu', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { closed: true, before: '', label: 'Share', hover: false, children: 'Email,Link' });

    await page.getByRole('button', { name: 'Actions' }).click();
    await expect(trigger(page)).toBeVisible();
    await trigger(page).click();

    await expect(submenuInput(page)).toBeFocused();

    await page.keyboard.type('em');

    await expect(submenuInput(page)).toHaveValue('em');
    await expect(item(page, 'Link')).toHaveCount(0);
    await expect(item(page, 'Email')).toBeVisible();
    // The parent list did not filter: its own items are all still present.
    await expect(item(page, 'Share')).toBeVisible();
    await expect(item(page, 'Delete')).toBeVisible();
  });

  // MNU-KEY-18, KEY-32. Base UI's FilterableSubmenu: a plain parent holding Rename and "Move to folder" (delay 0).
  test('lets the ordinary parent menu own its main-axis navigation keys', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { ...plain, label: 'Move to folder', delay: 0, after: '', children: 'Documents,Downloads' });
    await trigger(page).focus();

    await page.keyboard.press('ArrowUp');

    await expect(item(page, 'Rename')).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  // MNU-API-36, STA-17.
  test('keeps a submenu trigger visible when the query matches its label', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { child: 'plain', label: 'Move to folder', after: '', children: 'Documents' });

    await page.getByRole('searchbox', { name: 'Filter actions' }).pressSequentially('move');

    await expect(item(page, 'Rename')).toHaveCount(0);
    await expect(item(page, 'Move to folder')).toBeVisible();
  });

  // MNU-FOC-15, A11Y-03.
  test('opens a filterable submenu from a filterable parent and focuses its input', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { before: 'Share', label: 'More', after: '', children: 'Alpha' });
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toBeFocused();

    await fireScreenReaderPress(trigger(page));

    await expect(page.getByTestId('submenu')).toBeVisible();
    await expect(submenuInput(page)).toBeFocused();
  });

  // MNU-FOC-15, A11Y-03.
  test('keeps focus in a kept-mounted filterable submenu opened by a screen reader press', { tag: '@coverage' }, async ({ page, mode }) => {
    await render(page, mode, { before: 'Share', label: 'More', after: '', children: 'Alpha', keepMounted: true });
    await expect(page.getByRole('searchbox', { name: 'Filter actions' })).toBeFocused();

    await fireScreenReaderPress(trigger(page));

    await expect(submenuInput(page)).toBeFocused();
    // The stale return-focus cleanup must not pull focus back to the parent input.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(submenuInput(page)).toBeFocused();
  });
});
