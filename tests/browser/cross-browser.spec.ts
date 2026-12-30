import { devices, type Browser, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { delayCircuit, expect, Fixture, isScrollLocked, test, waitForPositioned, type RenderMode } from './helpers';
import { gotoOtp } from './otp-field.helpers';
import { gotoPopupFixture, openChanges, settle, type PopupFixtureOptions } from './suites/popupFixture';

// What the families' specs leave to the engine (the release-readiness work of 2026-12-15): CSS transitions run to their end,
// device pixel ratios (what a browser's zoom changes), a transformed and scrolled container, a phone's width, a phone's touch, a composition's
// keys in each engine's order, and Safari's own Tab. The titles are port titles, on the families' existing fixtures. They run
// on every engine: on Chromium with the rest of L4, on Firefox and WebKit in the cross-browser projects (cross-browser.ts).

const trigger = (page: Page) => page.getByTestId('trigger');
const popup = (page: Page) => page.getByTestId('popup');

/** The families whose conformance fixture the titles below share, with the input that opens each. */
const POPUPS = [
  { name: 'Dialog', fixture: 'dialog-conformance', open: 'click' },
  { name: 'AlertDialog', fixture: 'alert-dialog-conformance', open: 'click' },
  { name: 'Popover', fixture: 'popover-conformance', open: 'click' },
  { name: 'Menu', fixture: 'menu-conformance', open: 'click' },
  { name: 'Select', fixture: 'select-conformance', open: 'click' },
  { name: 'Tooltip', fixture: 'tooltip-conformance', open: 'hover' },
  { name: 'PreviewCard', fixture: 'preview-card-conformance', open: 'hover' },
] as const;

/** The dialog where applications put it: in the fixture it is in the flow, at the end of the page, so its focus scrolls there. */
const FIXED_DIALOG = '[data-base-ui-portal] [data-testid="popup"] { position: fixed !important; inset: 20px auto auto 20px; width: 200px; }';

async function openPopup(page: Page, input: 'click' | 'hover'): Promise<void> {
  await (input === 'click' ? trigger(page).click() : trigger(page).hover());
  await expect(popup(page)).toBeVisible();
}

/** Opens a page in a context of its own, as the specs' touch titles do; the context closes with the title. */
async function withPage(browser: Browser, options: BrowserContextOptions, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    await page.clock.install();
    await run(page);
  } finally {
    await context.close();
  }
}

test.describe('CSS transitions', () => {
  // The conformance suite's exits are keyframe animations; most applications style `data-starting-style` and
  // `data-ending-style` with a transition. The popup must leave the document (or hide, Select's) once its exit ended.
  for (const { name, fixture: fixtureName, open } of POPUPS) {
    test(`port: ${name} runs its enter and exit transitions to their end, then unmounts`, { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, fixtureName, { animations: 1 });
      await page.addStyleTag({
        content: `[data-testid="popup"] { transition: opacity 120ms linear, translate 120ms linear; }
          [data-testid="popup"][data-starting-style], [data-testid="popup"][data-ending-style] { opacity: 0; translate: 0 8px; }`,
      });
      // A transition's own promise, not its `transitionend`: on WebAssembly the module removes the popup as the promise settles,
      // before the browser sends the event. A transition cut short rejects and is not counted.
      await page.evaluate(() => {
        const ended: string[] = [];
        (window as unknown as { ended: string[] }).ended = ended;
        document.addEventListener('transitionrun', (event) => {
          const target = event.target as HTMLElement;
          if (target.dataset['testid'] !== 'popup' || event.propertyName !== 'opacity') {
            return;
          }
          const name = target.hasAttribute('data-ending-style') ? 'exit' : 'enter';
          const transition = target.getAnimations().find((animation) => (animation as CSSTransition).transitionProperty === 'opacity');
          transition?.finished.then(() => ended.push(name), () => {});
        }, true);
      });
      const ended = () => page.evaluate(() => (window as unknown as { ended: string[] }).ended);

      await openPopup(page, open);
      await expect.poll(ended).toEqual(['enter']);

      await page.keyboard.press('Escape');
      await (name === 'Select' ? expect(popup(page)).toBeHidden() : expect(popup(page)).toHaveCount(0));
      expect(await ended()).toEqual(['enter', 'exit']);
      await settle(fixture);
      expect((await openChanges(fixture)).at(-1)).toBe('false:escape-key');
    });
  }
});

test.describe('positioning', () => {
  /** The distances a popup below its trigger shows on the page: from the trigger's bottom edge, and between the centers. */
  const placement = (page: Page) => page.evaluate(() => {
    const anchor = document.querySelector('[data-testid="trigger"]')!.getBoundingClientRect();
    const box = document.querySelector('[data-testid="popup"]')!.getBoundingClientRect();
    return { below: box.top - anchor.bottom, off: box.left + box.width / 2 - (anchor.left + anchor.width / 2) };
  });

  const positioner = (page: Page): Locator => popup(page).locator('xpath=ancestor::*[@data-side][last()]');

  /** Gives the fixture room on every side, so no collision moves the popup. */
  const center = (page: Page, style = '') => page.locator('[data-fixture]').evaluate((element, extra) => {
    element.setAttribute('style', `padding: 60px 0 0 260px; ${extra}`);
  }, style);

  async function expectBelow(page: Page): Promise<void> {
    await waitForPositioned(positioner(page));
    await expect(positioner(page)).toHaveAttribute('data-side', 'bottom');
    await expect.poll(async () => {
      const { below, off } = await placement(page);
      return Math.abs(below) <= 1 && Math.abs(off) <= 1 ? 'placed' : `below ${below}, off ${off}`;
    }).toBe('placed');
  }

  for (const deviceScaleFactor of [1.5, 3]) {
    test(`port: a Popover sits against its trigger at a device pixel ratio of ${deviceScaleFactor}`, { tag: '@coverage' }, async ({ browser, baseURL, mode }) => {
      await withPage(browser, { deviceScaleFactor, ...(baseURL ? { baseURL } : {}) }, async (page) => {
        await gotoPopupFixture(page, mode, 'popover-conformance');
        await center(page);

        await openPopup(page, 'click');

        await expectBelow(page);
      });
    });
  }

  test('port: a Popover follows its trigger in a transformed container that scrolls', { tag: '@coverage' }, async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-conformance');
    await center(page, 'transform: translate(20px, 30px) scale(0.9); transform-origin: 0 0; height: 260px; overflow: auto;');
    await page.locator('[data-fixture]').evaluate((element) => {
      const spacer = document.createElement('div');
      spacer.style.height = '800px';
      element.append(spacer);
    });

    await openPopup(page, 'click');
    await expectBelow(page);
    const before = (await trigger(page).boundingBox())!;

    await page.locator('[data-fixture]').evaluate((element) => {
      element.scrollTop = 40;
    });

    await expect.poll(async () => Math.round(before.y - (await trigger(page).boundingBox())!.y)).toBe(36);
    await expectBelow(page);
  });

  for (const { name, fixture: fixtureName } of POPUPS.filter(({ name: family }) => family === 'Popover' || family === 'Menu' || family === 'Select')) {
    test(`port: ${name} stays inside a 320 px wide viewport`, { tag: '@coverage' }, async ({ browser, baseURL, mode }) => {
      await withPage(browser, { viewport: { width: 320, height: 480 }, ...(baseURL ? { baseURL } : {}) }, async (page) => {
        await gotoPopupFixture(page, mode, fixtureName);
        await page.addStyleTag({ content: '[data-testid="popup"] { box-sizing: border-box; width: 240px; }' });
        // The trigger in the bottom inline-end corner: a centered popup below it leaves the viewport on two sides.
        await trigger(page).evaluate((element) => element.setAttribute('style', 'position: fixed; right: 4px; bottom: 4px; width: 60px;'));

        await openPopup(page, 'click');

        await waitForPositioned(positioner(page));
        await expect.poll(() => popup(page).evaluate((element) => {
          const { left, top, right, bottom } = element.getBoundingClientRect();
          return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
        })).toBe(true);
      });
    });
  }
});

test.describe('a phone', () => {
  // Firefox has no mobile emulation in Playwright, so its context has a phone's viewport and touch only.
  const phone = (browser: Browser, baseURL: string | undefined): BrowserContextOptions => {
    const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices[browser.browserType().name() === 'webkit' ? 'iPhone 15' : 'Pixel 7']!;
    return {
      ...(browser.browserType().name() === 'firefox' ? { viewport, hasTouch } : { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch }),
      ...(baseURL ? { baseURL } : {}),
    };
  };

  test('port: a tap opens a modal Dialog, which locks the page until a tap outside closes it', { tag: '@coverage' }, async ({ browser, baseURL, mode }) => {
    await withPage(browser, phone(browser, baseURL), async (page) => {
      const fixture = await gotoPopupFixture(page, mode, 'dialog-conformance');
      await page.locator('[data-fixture]').evaluate((element) => {
        element.setAttribute('style', 'height: 2400px;');
      });
      await page.addStyleTag({ content: FIXED_DIALOG });

      await trigger(page).tap();
      await expect(popup(page)).toBeVisible();
      await expect.poll(() => isScrollLocked(page)).toBe(true);

      await page.touchscreen.tap(200, 600);
      await expect(popup(page)).toHaveCount(0);
      await expect.poll(() => isScrollLocked(page)).toBe(false);
      expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:outside-press']);
    });
  });

  for (const { name, fixture: fixtureName } of POPUPS.filter(({ name: family }) => family === 'Popover' || family === 'Menu' || family === 'Select')) {
    test(`port: a tap opens ${name} and a tap outside closes it`, { tag: '@coverage' }, async ({ browser, baseURL, mode }) => {
      await withPage(browser, phone(browser, baseURL), async (page) => {
        const fixture = await gotoPopupFixture(page, mode, fixtureName);

        await trigger(page).tap();
        await expect(popup(page)).toBeVisible();
        await settle(fixture);

        await page.touchscreen.tap(200, 600);
        await (name === 'Select' ? expect(popup(page)).toBeHidden() : expect(popup(page)).toHaveCount(0));
        await settle(fixture);
        // Select asks twice on touch, as Base UI's does: the mouseup it waits for after the opening press (SelectTrigger.tsx's
        // 0 ms timer) is the second tap's, so a `cancel-open` follows the `outside-press`.
        expect((await openChanges(fixture)).slice(0, 2)).toEqual(['true:trigger-press', 'false:outside-press']);
      });
    });
  }
});

test.describe('text composition', () => {
  // Playwright composes text in Chromium alone (the DevTools protocol, combobox.root-a.spec.ts). These titles dispatch the
  // events an input method editor causes, in the order each engine sends them, so the module's own listeners run in every
  // engine; whether a real editor sends them is not covered.
  type Step = [type: 'compositionstart' | 'compositionend' | 'keydown', key?: string];

  const compose = (field: Locator, steps: Step[], isComposing: boolean) => field.evaluate((element, [all, composing]) => {
    for (const [type, key] of all) {
      element.dispatchEvent(
        type === 'keydown'
          ? new KeyboardEvent(type, { key: key!, code: key!, keyCode: 229, which: 229, isComposing: composing, bubbles: true, cancelable: true })
          : new CompositionEvent(type, { data: 'a', bubbles: true }),
      );
    }
  }, [steps, isComposing] as const);

  const open = async (page: Page, mode: RenderMode, options: PopupFixtureOptions) => {
    const fixture = await gotoPopupFixture(page, mode, 'combobox-root-a', options);
    const field = page.getByTestId('input');
    await field.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'a', exact: true })).toHaveAttribute('data-highlighted', '');
    return { fixture, field };
  };

  test('port: an Enter or an arrow a composition takes neither selects nor moves the highlight', { tag: '@coverage' }, async ({ page, mode }) => {
    const { fixture, field } = await open(page, mode, { items: 'a|b|c' });

    await compose(field, [['compositionstart'], ['keydown', 'ArrowDown'], ['keydown', 'Enter'], ['compositionend']], true);
    await settle(fixture);

    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('option', { name: 'a', exact: true })).toHaveAttribute('data-highlighted', '');
    await expect(fixture).not.toHaveAttribute('data-value-changes', /\S/);
  });

  test('port: an Escape that ends a composition leaves the popup open, the next one closes it', { tag: '@coverage' }, async ({ page, mode, browserName }) => {
    const { fixture, field } = await open(page, mode, { items: 'a|b|c' });

    // Safari sends `compositionend` before the Escape's keydown, which then says it composes nothing.
    await (browserName === 'webkit'
      ? compose(field, [['compositionstart'], ['compositionend'], ['keydown', 'Escape']], false)
      : compose(field, [['compositionstart'], ['keydown', 'Escape'], ['compositionend']], true));
    await settle(fixture);
    await expect(field).toHaveAttribute('aria-expanded', 'true');

    // The module lets go of the composition a moment after its end (5 ms on WebKit), in a timer of the page's clock.
    await page.clock.runFor(10);
    await page.keyboard.press('Escape');
    await expect(field).toHaveAttribute('aria-expanded', 'false');
  });

  // Playwright's Firefox fills a field as an emoji panel or a dictation may, with trusted events: a composition with no `input`
  // in it, then one `input` after `compositionend`. The other engines get one `input`.
  for (const [name, fixtureName, options, text, shown] of [
    ['a Combobox', 'combobox-root-a', { items: 'apple|banana|cherry' }, 'ban', 'banana'],
    ['an Autocomplete', 'autocomplete-root', {}, 'ban', 'banana'],
  ] as const) {
    test(`port: a text an input method commits in one step opens the list of ${name}`, { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, fixtureName, options);
      const field = page.getByTestId('input');

      await field.fill(text);

      await expect(field).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('option', { name: shown, exact: true })).toBeVisible();
      await expect(field).toHaveValue(text);
      expect(await openChanges(fixture)).toEqual(['true:input-change']);
    });
  }

  // The filter's reports all come from the composition's end, so the `input` after it adds nothing.
  test('port: a text an input method commits in one step filters a Menu and highlights its first match', { tag: '@coverage' }, async ({ page, mode }) => {
    await page.goto(`/${mode}/menu-filter-root?auto=true`, { waitUntil: 'commit' });
    await page.locator(Fixture.started).waitFor({ state: 'attached' });
    const fixture = page.locator(Fixture.interactive('menu-filter-root'));
    await expect(fixture).toHaveAttribute('data-attached', 'true');

    await page.getByRole('searchbox', { name: 'Filter actions' }).fill('d');

    await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toHaveAttribute('data-highlighted', '');
    await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveCount(0);
    await expect(fixture).toHaveAttribute('data-value-changes', 'd:input-change');
  });

  test('port: a text an input method commits into a one-time code slot is handled once', { tag: '@coverage' }, async ({ page, mode }) => {
    const { fixture, slot } = await gotoOtp(page, mode);

    await slot(0).fill('1a');

    await expect(slot(1)).toBeFocused();
    await expect(slot(0)).toHaveValue('1');
    await expect(fixture).toHaveAttribute('data-changes', '1:input-change');
    await expect(fixture).toHaveAttribute('data-invalids', '1a:input-change');
  });
});

// Each engine acts on a key itself in its own way: which events make a click, and whether one a script made does (ADR 04 Amendments 2026-12-29, "a key
// released once the submission has gone" and "an arrow key on a plain radio behind a submission"). 1.0.0-rc.2 holds no submission and has these right; the
// base holds one since pull request 559, and they came with it.
test.describe("the browser's own keys behind a submission that waits", () => {
  /** A form whose number was edited and submitted, with C#'s answer still to come on Server. */
  async function submitted(page: Page, mode: RenderMode): Promise<void> {
    const circuit = mode === 'server' ? await delayCircuit(page, 0) : null;
    await page.goto(`/${mode}/form-comparison?case=number&own=true`);
    await expect(page.locator('[data-fixture="form-comparison"][data-interactive="true"][data-attached="true"]')).toBeAttached();
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<input type="radio" name="plain" id="one" checked><input type="radio" name="plain" id="two">');
      document.addEventListener('click', ({ target }) => target instanceof HTMLButtonElement && (target.dataset['clicks'] = String(Number(target.dataset['clicks'] ?? 0) + 1)));
    });
    await page.waitForTimeout(300);
    if (circuit !== null) {
      circuit.oneWayMs = 150;
    }
    await page.getByTestId('input').focus();
    for (const key of ['End', '7', 'Enter']) {
      await page.keyboard.press(key);
    }
  }

  for (const [released, ms] of [['before', 50], ['after', 900]] as const) {
    test(`port: a Space clicks a button once, released ${released} the submission has gone`, { tag: released === 'before' ? '@coverage' : '@coverage-wasm' }, async ({ page, mode }) => {
      await submitted(page, mode);
      const own = page.getByTestId('set');
      // Safari's Tab passes buttons by.
      await own.focus();

      await page.keyboard.down('Space');
      await page.waitForTimeout(ms);
      await page.keyboard.up('Space');

      await expect(page.getByTestId('input')).toHaveValue('40');
      await expect(own).toHaveAttribute('data-clicks', '1');
    });
  }

  test('port: an arrow key moves the choice of plain radios', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await submitted(page, mode);
    await page.locator('#one').focus();

    await page.keyboard.press('ArrowDown');

    await expect(page.locator('#two')).toBeChecked();
    await expect(page.locator('#two')).toBeFocused();
  });

  // ADR 04 Amendments 2026-12-29, "a script's own click behind a submission". The link is gone before the submission is.
  for (const address of ['data', 'blob']) {
    test(`port: a script saves a file with a link it adds, clicks and removes: a ${address} address`, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      await submitted(page, mode);

      const saved = page.waitForEvent('download', { timeout: 3_000 });
      await page.evaluate((kind) => {
        const link = document.createElement('a');
        link.href = kind === 'data' ? 'data:text/plain,amount' : URL.createObjectURL(new Blob(['amount']));
        link.download = 'amounts.txt';
        document.body.append(link);
        link.click();
        link.remove();
      }, address);

      expect((await saved).suggestedFilename()).toBe('amounts.txt');
      await expect(page.locator('[data-fixture="form-comparison"]')).toHaveAttribute('data-saved', /57/);
    });
  }
});

test.describe('Safari', () => {
  // Safari's default Tab stops at text fields and lists, not at buttons, so a dialog of buttons holds one stop or none. The
  // other titles press Option+Tab there (`tabThroughControls`, helpers/engine.ts); here the key is Tab itself.
  test('port: a plain Tab never leaves a modal dialog of buttons', { tag: '@coverage' }, async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'dialog-conformance');
    await trigger(page).click();
    await expect(page.getByTestId('close')).toBeFocused();

    for (const keys of [['Tab'], ['Tab'], ['Shift', 'Tab'], ['Shift', 'Tab']]) {
      for (const key of keys) {
        await page.keyboard.down(key);
      }
      for (const key of [...keys].reverse()) {
        await page.keyboard.up(key);
      }
      await expect.poll(() => popup(page).evaluate((element) => element.contains(document.activeElement))).toBe(true);
    }
  });

  // The lock's path on iOS (`overflow: hidden` on the page, no gutter), which `navigator.platform` selects.
  test('port: a modal Dialog on iOS locks the page where it is and gives its scroll back', { tag: '@coverage' }, async ({ page, mode }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'iPhone' });
    });
    await gotoPopupFixture(page, mode, 'dialog-conformance');
    await page.addStyleTag({ content: FIXED_DIALOG });
    await page.locator('[data-fixture]').evaluate((element) => {
      element.setAttribute('style', 'padding-top: 300px; height: 3000px;');
      window.scrollTo(0, 200);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(200);

    await trigger(page).click();
    await expect(popup(page)).toBeVisible();
    await expect.poll(() => isScrollLocked(page)).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(200);

    await page.keyboard.press('Escape');
    await expect(popup(page)).toHaveCount(0);
    await expect.poll(() => isScrollLocked(page)).toBe(false);
    expect(await page.evaluate(() => window.scrollY)).toBe(200);
  });
});
