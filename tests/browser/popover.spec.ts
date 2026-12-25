import { type Locator, type Route } from '@playwright/test';
import { delayCircuit, expect, Fixture, fixtureUrl, focusWhenExpanded, holdCircuit, isScrollLocked, pointOf, pressWhenOpened, pressWhenShown, readDiagnostics, stallModule, test, testWithTouch, throttleCpu, touchDrag, waitForPositioned, type Page, type RenderMode } from './helpers';
import { finishSwitchTransitions, recordSwitchTransitions, switchTransitions } from './helpers/switchTransitions';
import { detachedTriggersConformanceTests } from './suites/detachedTriggersConformanceTests';
import { popupConformanceTests } from './suites/popupConformanceTests';
import { gotoPopupFixture, openChangeCompletes, openChanges, pressControl, recordTransitionStates, settle, type PopupFixtureOptions } from './suites/popupFixture';
import { popupFocusPropsTests } from './suites/popupFocusPropsTests';
import { positionerConformanceTests } from './suites/positioner-conformance';
import { viewportConformanceTests } from './suites/viewportConformanceTests';
import { expectEscapeTwiceClosesBoth } from './suites/nestedEscape';

// Touch titles: Playwright taps only in a context made with `hasTouch`, and the worker's shared context is not, so each
// touch title opens its own (on `wasm` it downloads the runtime again).
const touchTest = test.extend<{ touchPage: Page }>({
  touchPage: async ({ browser }, use) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    await page.clock.install();
    await use(page);
    await context.close();
  },
});

// The [L4] rows of docs/components/popover.md (M4 track 5, issue 125) on the `popover-*` fixtures, every title on both
// render modes. The shared suites run with Popover's values (PopoverRoot.test.tsx and
// PopoverRoot.detached-triggers.test.tsx): a trigger pressed by click through the `interactions` module's `press`, role
// and aria-haspopup `dialog`, a positioner, a viewport and a close.

popupConformanceTests({
  fixture: 'popover-conformance',
  triggerMouseAction: 'click',
  expectedPopupRole: 'dialog',
});

detachedTriggersConformanceTests({
  fixture: 'popover-triggers',
  openInteractions: ['click'],
  ariaExpanded: true,
  throwOnMissingTrigger: true,
  close: true,
  positioner: true,
  viewport: true,
});

// The first run of viewportConformanceTests (track 1 wrote it for the families): PopoverViewport.test.tsx's config.
viewportConformanceTests({
  fixture: 'popover-viewport',
  openOn: 'click',
});

// PopoverPositioner.test.tsx's positionerConformanceTests, with Popover's Viewport (POP-POS rows; FLT's suite on a family).
positionerConformanceTests({
  fixture: 'popover-positioner',
  viewport: true,
});

// The first run of popupFocusPropsTests (track 1 wrote it for the families): PopoverPopup.test.tsx's config.
popupFocusPropsTests({
  fixture: 'popover-focus',
});

// PSH-FOC-02/03's port notes of 2026-12-01 (the Dialog audit's F2): a popup the open creates calls InitialFocusResolver at
// its first after-render, when the popup's children and their `@ref` fields exist, as Base UI calls the function after the
// open's commit (FloatingFocusManager.tsx:680-725); the value form holds what the page passed when it rendered the popup.
test.describe('<Popover.Popup /> initial focus on an element the popup renders', () => {
  test('port: a resolver returning an element the popup renders focuses it on the first and on a later open', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true, initialFocus: 'fn-element' });
    const trigger = page.getByRole('button', { name: 'Open', exact: true });
    const inside2 = page.getByTestId('inside-2');
    const close = page.getByText('Close', { exact: true });

    await trigger.click();
    await expect(inside2).toBeFocused();
    await close.click();
    await expect(close).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(inside2).toBeFocused();
    await settle(fixture);
    expect((await fixture.getAttribute('data-initial-focus-calls'))?.split(' ')).toEqual(['mouse', 'mouse']);
  });

  test('port: an InitialFocus value naming an element the popup renders is not captured yet: the default target takes focus and a development warning names InitialFocusResolver', { tag: '@development' }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true, initialFocus: 'value-ref' });

    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByTestId('inside-1')).toBeFocused();
    await settle(fixture);

    const warnings = (await readDiagnostics(page, mode, fixture)).filter((d) => d.message.includes('`InitialFocus` names an element that was not rendered yet'));
    expect(warnings.map((d) => d.message)).toEqual([expect.stringContaining('`InitialFocusResolver`')]);
  });
});

// POP-KEY-12 (PopoverPopup.tsx:95-99), PopoverPopup.test.tsx's two titles verbatim on `toolbar-popover` with `inside`: the
// portal's container is inside the toolbar root, so a keydown in the popup bubbles to the toolbar's composite as React's
// portaled events do in Base UI's test (a popup portaled to the body would pass without the stop).
test.describe('<Popover.Popup /> inside a toolbar', () => {
  test('does not relay composite keys from the popup to the toolbar', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'toolbar-popover', { inside: 'button' });

    // The toolbar itself still navigates with the same key, so a passing assertion below can't come from an inert toolbar.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'First' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    const trigger = page.getByTestId('trigger');
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    const insideButton = page.getByRole('button', { name: 'Inside' });
    await expect(insideButton).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));

    await expect(insideButton).toBeFocused();
    await expect(page.getByRole('button', { name: 'Last' })).not.toBeFocused();
  });

  // Issue 381 (design point 10m-1 (a), chosen by the user 2026-11-27; the ADR rule on two handles' attach order): with
  // `js/popup.js` stalled, the popup module's key stop attaches late, and the popup must not take focus before it.
  test('port: a popover popup inside the toolbar takes focus only once its composite keydowns are stopped', async ({ page, mode }) => {
    let hits = 0;
    await page.route(/\/js\/popup(\.[0-9a-z]+)?\.js/, async (route) => {
      hits++;
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await gotoPopupFixture(page, mode, 'toolbar-popover', { inside: 'button' });

    await page.getByTestId('trigger').click();
    const insideButton = page.getByRole('button', { name: 'Inside' });
    await expect(insideButton).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('End');

    await expect(insideButton).toBeFocused();
    await expect(page.getByRole('button', { name: 'Last' })).not.toBeFocused();
    expect(hits).toBeGreaterThanOrEqual(1);
  });

  test('keeps composite keys working inside the popup content', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'toolbar-popover', { inside: 'input' });

    await page.getByTestId('trigger').click();

    const input = page.getByRole('textbox');
    await expect(input).toBeFocused();

    await input.evaluate((element) => (element as HTMLInputElement).setSelectionRange(0, 0));
    await page.keyboard.press('ArrowRight');

    expect(await input.evaluate((element) => (element as HTMLInputElement).selectionStart)).toBe(1);
    await expect(page.getByRole('button', { name: 'Last' })).not.toBeFocused();
  });
});

// Design point 2 of M4 track 5 (settled by the orchestrator 2026-10-28): JavaScript inserts `[data-previous]` before C#'s
// keyed `[data-current]`. The issue-8-style proof on both modes: mid-switch, a C# re-render keeps the inserted container
// and Blazor's own nodes in place, and disposing the popup removes it with nothing left behind (the suite's lagging-payload
// title is the C# remount).
test.describe('<Popover.Viewport /> mid-switch', () => {
  test('port: a C# re-render keeps [data-previous] before [data-current], and a dispose removes both', async ({ page, mode }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const fixture = await gotoPopupFixture(page, mode, 'popover-viewport', { animations: 1 });
    await page.addStyleTag({
      content: '@keyframes popover-hold { from { opacity: 0.5; } } [data-testid="viewport"] [data-current] { animation: popover-hold 10s; }',
    });
    const viewport = page.getByTestId('viewport');

    await page.getByTestId('trigger-1').click();
    await expect(viewport.locator('[data-current]')).toHaveText('Content 1');
    // The switch comes once the page's first popup has its script, which writes this size: before that nothing morphs.
    await expect(page.getByTestId('popup')).toHaveAttribute('style', /--popup-width/);
    await page.getByTestId('trigger-2').click();
    await expect(viewport.locator('[data-previous]')).toHaveText('Content 1');

    await settle(fixture);

    await expect(viewport.locator(':scope > [data-previous] + [data-current]')).toHaveText('Content 2');
    await expect(viewport.locator('[data-previous]')).toHaveCount(1);

    await pressControl(fixture.locator('[data-unmount]'));

    await expect(page.locator('[data-previous]')).toHaveCount(0);
    await expect(page.getByTestId('viewport')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

// The attach-order rule (ADR 04 Amendments 2026-10-27, the portal's move; settled for Popover by the orchestrator
// 2026-10-28): where a handle depends on another's attach, it awaits it, pinned by a title that stalls the module that must
// go first. Three orders on Popover: (1) the trigger's button, interactions and popup handles; (2) the Positioner's session
// join before its positioning handle reads the session's reference (FLT-STA-08); (3) every portaled handle after the
// portal's move. Each title holds one module's script back (the regular-expression route and its hit assertion of issue
// 133), asserts what the page already does without it, then releases it and asserts the full outcome (PR 143's shape).
test.describe('attach order', () => {
  async function stall(page: Page, module: string): Promise<{ hits: () => number; release: () => Promise<void> }> {
    const held: Route[] = [];
    let hits = 0;
    let released = false;
    await page.route(new RegExp(`/_content/Iodine\\.Headless\\.Blazor/js/${module}(\\.[0-9a-z]+)?\\.js$`), (route) => {
      hits += 1;
      return released ? route.continue() : held.push(route);
    });
    return {
      hits: () => hits,
      release: async () => {
        released = true;
        for (const route of held.splice(0)) {
          await route.continue();
        }
      },
    };
  }

  async function gotoUnready(page: Page, mode: RenderMode, options: PopupFixtureOptions): Promise<Locator> {
    const query = new URLSearchParams(Object.entries(options).map(([key, value]) => [key, String(value)]));
    await page.goto(`${fixtureUrl(mode, 'popover-conformance')}?${query}`, { waitUntil: 'commit' });
    await page.locator(Fixture.started).waitFor({ state: 'attached' });
    await page.locator(Fixture.interactive('popover-conformance')).first().waitFor({ state: 'attached' });
    return page.locator(Fixture.container('popover-conformance'));
  }

  const inside = (page: Page) => () => page.getByRole('dialog').evaluate((element) => element.contains(document.activeElement));

  for (const module of ['button', 'interactions']) {
    test(`port: with js/${module}.js stalled the trigger attaches its other handles first, and opens the popover once when the module arrives`, module === 'button' ? { tag: '@development' } : {}, async ({ page, mode }) => {
      const stalled = await stall(page, module);
      const fixture = await gotoUnready(page, mode, {});
      await expect.poll(stalled.hits).toBeGreaterThan(0);

      await stalled.release();
      await expect(fixture).toHaveAttribute('data-attached', 'true');
      await page.getByTestId('trigger').click();

      await expect(page.getByTestId('popup')).toBeVisible();
      await settle(fixture);
      expect(await openChanges(fixture)).toEqual(['true:trigger-press']);
    });
  }

  // The popup module loads with the first popup handle (the open popover's, and the trigger's once its guards render), so
  // it is held back from the first open.
  test('port: with js/popup.js stalled the popover opens and closes, and its handles attach once the module arrives', async ({ page, mode }) => {
    const popupModule = await stall(page, 'popup');
    const fixture = await gotoPopupFixture(page, mode, 'popover-conformance');
    const trigger = page.getByTestId('trigger');

    await trigger.click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect.poll(popupModule.hits).toBeGreaterThan(0);

    await popupModule.release();
    await expect.poll(inside(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:escape-key']);
  });

  test('port: with js/interactions.js stalled a default-open popover positions at its trigger once the session joins (FLT-STA-08)', async ({ page, mode }) => {
    const interactions = await stall(page, 'interactions');
    const fixture = await gotoUnready(page, mode, { defaultOpen: true });
    await expect.poll(interactions.hits).toBeGreaterThan(0);
    await expect(fixture).toHaveAttribute('data-attached', 'false');

    await interactions.release();
    await expect(fixture).toHaveAttribute('data-attached', 'true');
    const trigger = (await page.getByTestId('trigger').boundingBox())!;
    await expect
      .poll(async () => (await page.getByTestId('positioner').boundingBox())?.y ?? -1)
      .toBeGreaterThanOrEqual(Math.floor(trigger.y + trigger.height));
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);
    expect(await openChanges(fixture)).toEqual(['false:escape-key']);
  });

  test('port: with js/focus-manager.js stalled a default-open popover attaches its other handles first, and focus moves in and returns once the module arrives', async ({ page, mode }) => {
    const focusManager = await stall(page, 'focus-manager');
    const fixture = await gotoPopupFixture(page, mode, 'popover-conformance', { defaultOpen: true });
    await expect.poll(focusManager.hits).toBeGreaterThan(0);
    await expect(page.getByTestId('popup')).toBeVisible();
    expect(await inside(page)()).toBe(false);

    await focusManager.release();
    await expect.poll(inside(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);

    const trigger = page.getByTestId('trigger');
    await trigger.click();
    await expect.poll(inside(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await openChanges(fixture)).toEqual(['false:escape-key', 'true:trigger-press', 'false:escape-key']);
  });

  test('port: with js/portal.js stalled the portaled handles wait for the move, and focus moves in once the popup is in place', async ({ page, mode }) => {
    const portal = await stall(page, 'portal');
    const fixture = await gotoUnready(page, mode, { defaultOpen: true });
    await expect.poll(portal.hits).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role=dialog]') == null)).toBe(true);

    await portal.release();
    await expect(fixture).toHaveAttribute('data-attached', 'true');
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect.poll(inside(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);
  });
});

// POP-DOM-29 (TRN-DOM-05; ADR 04 Amendments 2026-10-28): from the handover on, the transitions module writes
// `transition: none` on the popup's starting frame and drops it with data-starting-style. Witnessed by a mutation record
// on a reopen, after the handle attached and C#'s style froze.
// The review of 2026-12-03 (ADR 04 Amendments 2026-12-03): the `transitions` module read the popup's open state from
// `[data-open]`, which a consumer's `data-open` overrides (RND-DOM-10): the closed popup read as open, its exit never ran,
// and it never unmounted. The module reads a marker only the part writes.
test.describe('<Popover.Popup /> with a consumer data-open', () => {
  test('port: a popup whose consumer passes data-open unmounts once closed', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { consumerOpen: true });
    await page.getByTestId('trigger').click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();

    await page.keyboard.press('Escape');

    await expect(fixture).toHaveAttribute('data-open-changes', 'true:trigger-press false:escape-key');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await expect(fixture).toHaveAttribute('data-open-change-completes', 'true false');
  });
});

test.describe('<Popover.Popup /> a close ahead of the open\'s completion', () => {
  // PR 502's CI (2026-12-04): the title above failed on Server 3 of 40 under load, and with no consumer data-open too. Its
  // Escape reached C# before the transitions handle's completion of the open (the handle attaches a round trip after the
  // open's batch), so C# dropped the completion as one of an open state the popup had left, and onOpenChangeComplete(true)
  // never came. Base UI completes the open in its commit when nothing animates, before any Escape. At 150 ms one way the
  // Escape always overtakes the completion.
  test('port: an Escape that reaches C# before the open\'s completion still completes the open first, under circuit latency on Server @coverage-wasm', async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    const fixture = await gotoPopupFixture(page, mode, 'popover-root');
    await page.getByTestId('trigger').click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();

    await page.keyboard.press('Escape');

    await expect(fixture).toHaveAttribute('data-open-changes', 'true:trigger-press false:escape-key');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await expect(fixture).toHaveAttribute('data-open-change-completes', 'true false');
  });

  // The title above still failed now and then after PR 502 (2 of 40 on Server beside a looping spec; once on WebAssembly in
  // a full run): the Escape's close reached C# while the transitions module was still being imported, so the popup's first
  // attach carried the closed state (issue 147's options, read once the module is imported), the module never saw the open,
  // and only onOpenChangeComplete(false) came. Holding the module's script puts the close there on both render modes.
  test('port: an Escape while js/transitions.js is held still completes the open first, once the module arrives', async ({ page, mode }) => {
    const stalled = await stallModule(page, 'transitions');
    const fixture = await gotoPopupFixture(page, mode, 'popover-root');
    await page.getByTestId('trigger').click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await expect.poll(stalled.hits).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(fixture).toHaveAttribute('data-open-changes', 'true:trigger-press false:escape-key');
    await expect(page.getByTestId('popover-popup')).toHaveAttribute('data-closed', '');
    await stalled.release();

    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await expect(fixture).toHaveAttribute('data-open-change-completes', 'true false');
  });
});

test.describe('<Popover.Popup /> starting frame', () => {
  test('port: a reopened popup carries transition: none with data-starting-style and drops both on the clearing frame', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-conformance');
    const trigger = page.getByTestId('trigger');
    await trigger.click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);

    await page.evaluate(() => {
      const records: { starting: boolean; transition: string }[] = [];
      (window as unknown as { startingRecords: typeof records }).startingRecords = records;
      new MutationObserver(() => {
        const popup = document.querySelector<HTMLElement>('[data-testid="popup"]');
        if (popup !== null) {
          records.push({ starting: popup.hasAttribute('data-starting-style'), transition: popup.style.getPropertyValue('transition-property') });
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-starting-style'] });
    });
    await trigger.click();
    await expect(page.getByTestId('popup')).toBeVisible();

    // The popup shows from C#'s render before its transitions handle attaches (on WebAssembly the visible check can pass
    // first), so the title waits for the module's starting record and then for the settled style.
    const read = () => page.evaluate(() => (window as unknown as { startingRecords: { starting: boolean; transition: string }[] }).startingRecords);
    await expect.poll(async () => (await read()).some((record) => record.starting)).toBe(true);
    await expect(page.getByTestId('popup')).not.toHaveAttribute('data-starting-style');
    await expect.poll(() => page.getByTestId('popup').evaluate((element) => (element as HTMLElement).style.getPropertyValue('transition-property'))).toBe('');

    const records = await read();
    // Before the handle attaches C# renders the declaration alone (data-starting-style is the module's attribute); from the
    // module's first starting record the two arrive and leave together.
    const from = records.findIndex((record) => record.starting);
    expect(from).toBeGreaterThanOrEqual(0);
    const owned = records.slice(from);
    expect(owned.filter((record) => record.starting).every((record) => record.transition === 'none')).toBe(true);
    expect(owned.filter((record) => !record.starting).every((record) => record.transition === '')).toBe(true);
    expect(owned.at(-1)).toEqual({ starting: false, transition: '' });
  });
});

// POP-DOM-22's clip-path clause (L4; PSH-DOM-14, PSH-ALG-21): a modal popover's internal backdrop, rendered by track 8's
// shared writer before the positioner, has the active trigger cut out of it by the popup module.
test.describe('<Popover.Positioner /> internal backdrop', () => {
  test('port: a modal popover cuts its trigger out of the internal backdrop', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-conformance', { modal: true });
    const trigger = page.getByTestId('trigger');
    await trigger.click();
    const backdrop = page.getByTestId('positioner').locator('xpath=preceding-sibling::*[1]');
    await expect(backdrop).toHaveAttribute('role', 'presentation');

    // The polygon's hole: the four pixel corners after the five percentage points of the outer rectangle.
    const box = (await trigger.boundingBox())!;
    const hole = async () => {
      const clipPath = await backdrop.evaluate((element) => (element as HTMLElement).style.clipPath);
      return [...clipPath.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].slice(0, 4).map((match) => [Number(match[1]), Number(match[2])]);
    };
    await expect.poll(async () => (await hole()).length).toBe(4);
    const expected = [[box.x, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height], [box.x + box.width, box.y]];
    (await hole()).forEach(([x, y], index) => {
      expect(x).toBeCloseTo(expected[index]![0]!, 0);
      expect(y).toBeCloseTo(expected[index]![1]!, 0);
    });

    // The cut-out lets a press reach the trigger, which closes the popover.
    await trigger.click();
    await expect(page.getByTestId('popup')).toHaveCount(0);
  });
});

// The pointer and hover titles of PopoverRoot.test.tsx and PopoverTrigger.test.tsx on `popover-hover` (POP-PTR rows): real
// mouse input, the interactions module's hover timers driven by a paused page clock (Base UI's fake timers), which every
// title resumes after itself (the worker context's clock, tests/browser/CONTEXT.md).
test.describe('<Popover.Trigger /> hover', () => {
  test.afterEach(async ({ page }) => {
    await page.clock.resume().catch(() => undefined);
  });

  async function pausedClock(page: Page): Promise<void> {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
  }

  test('should open after delay with rest type by default', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 100 });
    await pausedClock(page);
    const content = page.getByText('Content', { exact: true });

    await page.getByTestId('trigger-1').hover();
    await page.mouse.move(110, 110, { steps: 2 });
    await page.getByTestId('trigger-1').hover();
    await expect(content).toHaveCount(0);

    await page.clock.runFor(100);
    await expect(content).toBeVisible();
  });

  // PATIENT_CLICK_THRESHOLD (utils/constants.ts): a press within 500 ms of a hover open keeps the popover open (sticks).
  const patientClickThreshold = 500;

  test('does not open on hover when disabled', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { disabled: true, delay: 0, nativeButton: false });
    const trigger = page.getByTestId('trigger-1');
    await expect(trigger).toHaveAttribute('data-disabled');

    await trigger.hover();
    await page.mouse.move(110, 110);

    await expect(page.getByText('Content', { exact: true })).toHaveCount(0);
    await expect(trigger).not.toHaveAttribute('data-popup-open');
  });

  // PopoverTrigger.tsx merges getButtonProps last, and useButton drops a disabled button's click. A native button gets none
  // from the browser; a custom element does.
  test('port: a disabled trigger that is no native button does not open on a press', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { disabled: true, openOnHover: false, nativeButton: false });
    const trigger = page.getByTestId('trigger-1');
    await expect(trigger).toHaveAttribute('aria-disabled', 'true');
    await trigger.click({ force: true });
    await trigger.dispatchEvent('click');

    await settle(fixture);
    expect(await openChanges(fixture)).toEqual([]);
    await expect(page.getByText('Content', { exact: true })).toHaveCount(0);
  });

  test('closes the popover if the user clicks patiently', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();
    await expect(trigger).toHaveAttribute('data-popup-open');
    await page.clock.runFor(patientClickThreshold);
    await trigger.click();
    await expect(trigger).not.toHaveAttribute('data-popup-open');

    await page.getByTestId('outside').hover();
    await settle(fixture);
    await expect(trigger).not.toHaveAttribute('data-popup-open');
  });

  test('sticks if the user clicks impatiently', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();
    await expect(trigger).toHaveAttribute('data-popup-open');
    await page.clock.runFor(patientClickThreshold - 1);
    await trigger.click();
    await settle(fixture);
    await expect(trigger).toHaveAttribute('data-popup-open');

    await page.getByTestId('outside').hover();
    await settle(fixture);
    await expect(trigger).toHaveAttribute('data-popup-open');
    await page.clock.runFor(1);
    await settle(fixture);
    await expect(trigger).toHaveAttribute('data-popup-open');
  });

  test('sticks when clicked before the hover delay completes', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 300 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();
    await page.clock.runFor(100);
    await trigger.click();
    await expect(trigger).toHaveAttribute('data-popup-open');

    await page.getByTestId('outside').hover();
    await settle(fixture);
    await expect(trigger).toHaveAttribute('data-popup-open');
  });

  test('should keep the popover open when re-hovered and clicked within the patient threshold', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 100 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');
    const content = page.getByText('Content', { exact: true });

    await trigger.hover();
    await page.clock.runFor(100);
    await expect(content).toBeVisible();
    await page.clock.runFor(patientClickThreshold);

    await page.mouse.move(5, 5);
    await trigger.hover();
    await trigger.click();
    await expect(content).toBeVisible();
  });

  test('reopens on hover after an impatient click is followed by a close button press', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 100 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');
    const dialog = page.getByRole('dialog');

    await trigger.hover();
    await page.clock.runFor(100);
    await expect(dialog).toBeVisible();
    await page.clock.runFor(patientClickThreshold - 1);
    await trigger.click();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    await page.mouse.move(5, 5);
    await trigger.hover();
    await page.clock.runFor(100);
    await expect(dialog).toBeVisible();
  });

  test('closes after hovering out of a popup opened by its trigger', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { open: false, delay: 0 });
    await page.getByTestId('trigger-1').hover();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByTestId('popup').hover();
    await page.mouse.move(5, 5);

    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('does not close after hovering out of a popup opened externally', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { open: false, delay: 0 });
    await pressControl(fixture.locator('[data-set-open="true"]'));
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByTestId('popup').hover();
    await page.mouse.move(5, 5);
    await settle(fixture);

    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('does not close after hovering out of a popup opened without trigger hover', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { defaultOpen: true });
    await expect(page.getByText('Content', { exact: true })).toBeVisible();

    await page.getByTestId('popup').hover();
    await page.mouse.move(5, 5);
    await settle(fixture);

    await expect(page.getByText('Content', { exact: true })).toBeVisible();
  });

  test('should have the data-popup-open but not the data-pressed attribute when open by hover', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0 });
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();

    await expect(trigger).toHaveAttribute('data-popup-open');
    await expect(trigger).not.toHaveAttribute('data-pressed');
  });

  // Audit 2026-12-01 (popover-tooltip F8): POP-DOM-01, POP-PTR-04 (popover.md §16 item 8: the title is historical; it
  // asserts that `data-popup-open` is present). With `delay=0` the hover opens on the entry, and Base UI's `trigger.click()`
  // is a click with no press before it, inside the patient-click window, so the popover sticks.
  // 2026-12-05 (PR 472's WebAssembly run of 2026-12-04): the patient-click window (500 ms from the relayed hover open,
  // POP-STA-11) runs on the page's clock. Left running, it ran in host time, and on a slow host the click came after it, so
  // the press toggled the popover closed. Base UI's click follows its `user.hover` at once, so the clock is held from
  // before the hover, as the describe's other patient-click titles hold it, and the click lands inside the window however
  // long the host takes. The recorded changes show the click met the hover's open and kept it.
  test('should not have the data-popup-open and data-pressed attributes when open by click when `openOnHover=true` and `delay=0`', { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0 });
    await pausedClock(page);
    // Issue 154: a slow host, as a CI runner's WebAssembly page is; throttled once the page is ready, so the boot is not slowed.
    await throttleCpu(page, 6);
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();
    await trigger.evaluate((element) => (element as HTMLElement).click());
    await settle(fixture);

    await expect(trigger).toHaveAttribute('data-popup-open');
    expect(await openChanges(fixture)).toEqual(['true:trigger-hover', 'true:trigger-press']);
  });

  test('should toggle closed with Enter or Space when rendering a <div>', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { openOnHover: false, nativeButton: false });
    const trigger = page.getByTestId('trigger-1');
    const content = page.getByText('Content', { exact: true });

    // Each Shift+Tab leaves the popup, so it waits for the open's initial focus to land there first.
    const focusInPopup = () => expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-testid="popup"]') != null)).toBe(true);

    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(content).toBeVisible();

    await focusInPopup();
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(content).toHaveCount(0);

    await page.keyboard.press('Enter');
    await expect(content).toBeVisible();
    await focusInPopup();
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();
    await page.keyboard.press(' ');
    await expect(content).toHaveCount(0);

    await page.keyboard.press(' ');
    await expect(content).toBeVisible();
    await focusInPopup();
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();
    await page.keyboard.press(' ');
    await expect(content).toHaveCount(0);
  });

  // PopoverTrigger.test.tsx's MultiTriggerPopover: two hover triggers (delay and closeDelay 0) whose payload the popup shows.
  // A real mouse reaches the trigger before pressing it, so the mouse case's press lands on a hover-opened popup.
  test('hands ownership to a hovered sibling trigger when opened by mouse', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 2, delay: 0, closeDelay: 0 });

    await page.getByTestId('trigger-1').click();
    await expect(page.getByTestId('payload')).toHaveText('1');

    await page.getByTestId('trigger-2').hover();

    await expect(page.getByTestId('payload')).toHaveText('2');
    await expect(page.getByTestId('trigger-2')).toHaveAttribute('aria-expanded', 'true');
  });

  touchTest('keeps ownership on the tapped trigger when a sibling trigger is hovered', async ({ touchPage: page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 2, delay: 0, closeDelay: 0 });

    await page.getByTestId('trigger-1').tap();
    await expect(page.getByTestId('payload')).toHaveText('1');

    await page.getByTestId('trigger-2').hover();
    await settle(fixture);

    await expect(page.getByTestId('payload')).toHaveText('1');
    await expect(page.getByTestId('trigger-2')).toHaveAttribute('aria-expanded', 'false');
  });

  test('does not move focus to the popover when opened with hover', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0 });
    const trigger = page.getByTestId('trigger-1');

    await trigger.focus();
    await trigger.hover();
    await settle(fixture);

    const close = page.getByRole('button', { name: 'Close' });
    await expect(close).toBeVisible();
    await expect(close).not.toBeFocused();
  });

  test('does not change focus when opened with hover and closed', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 0, closeDelay: 0, inputs: true, popupClass: 'fade' });
    const lastInput = page.getByTestId('last-input');

    await lastInput.focus();
    await page.getByTestId('trigger-1').hover();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByTestId('first-input').hover();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(lastInput).toBeFocused();
  });

  test('returns focus to the trigger if opened by click before the hover delay completes', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { delay: 300 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');

    await trigger.hover();
    await page.clock.runFor(100);
    await trigger.click();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();

    await page.clock.runFor(1000);
    await page.clock.resume();
    await page.getByRole('button', { name: 'Close' }).click();

    await expect(trigger).toBeFocused();
  });

  test('enables modal behavior after a hover-open is clicked', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { modal: true, delay: 0 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');
    const backdrop = page.getByTestId('positioner').locator('xpath=preceding-sibling::*[1]');

    await trigger.hover();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(backdrop).toHaveCount(0);

    await page.clock.runFor(patientClickThreshold - 1);
    await trigger.click();

    await expect(backdrop).toHaveAttribute('role', 'presentation');
  });

  // Base UI clicks the trigger while the pointer is in the positioner; a real pointer cannot, so the click comes from Enter on
  // the focused trigger, which leaves the pointer where it is.
  test('cleans up the safe polygon handler after a hover-opened popup becomes click-sticky', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { modal: false, delay: 0, closeDelay: 0 });
    await pausedClock(page);
    await page.evaluate(() => {
      const moves: { added: unknown[]; removed: unknown[] } = { added: [], removed: [] };
      (window as unknown as { moves: typeof moves }).moves = moves;
      const add = document.addEventListener.bind(document);
      const remove = document.removeEventListener.bind(document);
      document.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === 'mousemove') moves.added.push(listener);
        add(type, listener, options);
      };
      document.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        if (type === 'mousemove') moves.removed.push(listener);
        remove(type, listener, options);
      };
    });
    const trigger = page.getByTestId('trigger-1');
    const moves = () => page.evaluate(() => {
      const { added, removed } = (window as unknown as { moves: { added: unknown[]; removed: unknown[] } }).moves;
      return { added: added.length, lastRemoved: added.length > 0 && removed.includes(added.at(-1)) };
    });

    await trigger.focus();
    await trigger.hover();
    await expect(page.getByRole('dialog')).toBeVisible();
    // The paused clock holds the positioner's first frame: let it place the popup, well inside the patient-click window.
    await page.clock.runFor(100);
    await expect(page.getByTestId('positioner')).toHaveAttribute('style', /translate/);
    const box = (await page.getByTestId('popup').boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10, { steps: 4 });
    await expect.poll(async () => (await moves()).added).toBeGreaterThan(0);
    expect((await moves()).lastRemoved).toBe(false);

    await page.keyboard.press('Enter');
    await settle(fixture);
    await page.mouse.move(5, 5);
    await settle(fixture);

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect.poll(async () => (await moves()).lastRemoved).toBe(true);
  });

  test('reopens immediately when re-hovering the trigger during a hover close transition', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { keepMounted: true, delay: 1, popupClass: 'reopen', animations: 1 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');
    const popup = page.getByTestId('popup');

    await trigger.hover();
    await page.clock.runFor(1);
    await expect(popup).toHaveAttribute('data-open');

    await page.mouse.move(5, 5);
    await page.clock.runFor(50);
    await expect(popup).toHaveAttribute('data-ending-style');

    // The clock stays paused, so the rest delay cannot reopen it: only the close-transition fast path on mouseenter can.
    await trigger.hover();

    await expect(popup).toHaveAttribute('data-open');
    await expect(popup).not.toHaveAttribute('data-closed');
  });

  test('keeps the popup open when the last hovered trigger is pressed', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { open: false, triggerCount: 2, hoverTriggers: 1, delay: 0 });
    await pausedClock(page);
    const trigger = page.getByTestId('trigger-1');
    const popup = page.getByTestId('popup');

    await trigger.hover();
    await expect(popup).toBeVisible();
    // The hover's patient-click window ends, so only the close-time reset keeps the click sticky.
    await page.clock.runFor(patientClickThreshold);

    await pressControl(fixture.locator('[data-set-open="false"]'));
    await expect(popup).toHaveCount(0);
    await pressControl(fixture.locator('[data-set-open="true"]'));
    await expect(popup).toBeVisible();

    await trigger.click();
    await settle(fixture);
    await expect(popup).toBeVisible();
  });

  // popover.md §16 Q12, resolved by FLT §10 item 12 (ADR 04 Amendments 2026-10-27): Base UI's leave on a closed trigger
  // cancels the pending open and fires onOpenChange(false); the port cancels the open and requests no close.
  test('port: a trigger mouseleave before the hover delay ends cancels the open and requests no close', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { delay: 100 });
    await pausedClock(page);

    await page.getByTestId('trigger-1').hover();
    await page.clock.runFor(50);
    await page.mouse.move(5, 5);
    await page.clock.runFor(100);
    await settle(fixture);

    await expect(page.getByTestId('popup')).toHaveCount(0);
    expect(await openChanges(fixture)).toEqual([]);
  });

  // popover.md §16 Q7, resolved by FLT §10 item 11 (ADR 04 Amendments 2026-10-27): an Escape whose close lets the keydown
  // propagate requests one close, not a second from the document listener.
  test('port: an Escape close that allows propagation calls onOpenChange once', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { openOnHover: false, allowPropagation: true });

    await page.getByTestId('trigger-1').click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-testid="popup"]') != null)).toBe(true);
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('popup')).toHaveCount(0);
    await settle(fixture);
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:escape-key']);
  });

  test('should close after delay', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { closeDelay: 100 });
    await pausedClock(page);
    const content = page.getByText('Content', { exact: true });

    await page.getByTestId('trigger-1').hover();
    await page.clock.runFor(300);
    await expect(content).toBeVisible();

    await page.getByTestId('outside').hover();
    await page.clock.runFor(50);
    await settle(fixture);
    await expect(content).toBeVisible();

    await page.clock.runFor(50);
    await expect(content).toHaveCount(0);
  });
});


// A click on the page itself (Base UI's `document.body`): the viewport's bottom-right corner, which the fixtures leave empty.
// A press before the Positioner's floating handle attaches is judged at the attach (FLT-DIS-01's note of 2026-12-01), so the
// titles press as soon as the popup shows; issue 423's wait for the attach (700696e1) is withdrawn.
async function clickEmptyPage(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  const point = [width - 4, height - 4] as const;
  expect(await page.evaluate(([x, y]) => {
    const element = document.elementFromPoint(x, y);
    return element === document.body || element === document.documentElement;
  }, point)).toBe(true);
  await page.mouse.click(...point);
}

// A press on a backdrop covering the viewport, at the bottom-right corner: pressed first, released after the checks.
async function pressBackdropCorner(page: Page, backdrop: Locator): Promise<() => Promise<void>> {
  const { width, height } = page.viewportSize()!;
  const point = [width - 4, height - 4] as const;
  expect(await backdrop.evaluate((element, [x, y]) => document.elementFromPoint(x, y) === element, point)).toBe(true);
  await page.mouse.move(...point);
  await page.mouse.down();
  return () => page.mouse.up();
}

// The focus guards a key press visits, recorded by a capture `focusin` listener (PopoverRoot.test.tsx's trackFocusedGuards):
// `unique` is false once one guard took focus twice.
async function trackFocusedGuards(page: Page): Promise<() => Promise<{ count: number; unique: boolean }>> {
  await page.evaluate(() => {
    const guards: Element[] = [];
    (window as unknown as { focusedGuards: Element[] }).focusedGuards = guards;
    document.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      if (target.hasAttribute('data-base-ui-focus-guard')) {
        guards.push(target);
      }
    }, true);
  });
  return () => page.evaluate(() => {
    const guards = (window as unknown as { focusedGuards: Element[] }).focusedGuards;
    return { count: guards.length, unique: new Set(guards).size === guards.length };
  });
}

// PopoverRoot.test.tsx's focus, modal and non-modal focus titles on `popover-root`, once per trigger layout as Base UI's
// describe.for runs them (POP-KEY, POP-FOC and POP-DIS rows).
for (const [variant, name] of [['contained', 'contained triggers'], ['detached', 'detached triggers'], ['multiple', 'multiple detached triggers']] as const) {
  test.describe(`<Popover.Root /> when using ${name}`, () => {
    const goto = (page: Page, mode: RenderMode, options: PopupFixtureOptions = {}) =>
      gotoPopupFixture(page, mode, 'popover-root', { variant, ...options });
    // Base UI's titles focus an element inside a default-open popup with act(), after the open's initial focus has landed
    // on it; here the titles wait for that initial focus instead, so it cannot land after the test's own keys.

    test('should close when the anchor is clicked twice', async ({ page, mode }) => {
      await goto(page, mode);
      const anchor = page.getByTestId('trigger');

      await anchor.click();
      await expect(page.getByText('Content', { exact: true })).toBeVisible();

      await anchor.click();
      await expect(page.getByText('Content', { exact: true })).toHaveCount(0);
    });

    test('rewires dismiss interactions after closing and reopening', async ({ page, mode }) => {
      await goto(page, mode, { modal: false, inside: 'close' });
      const trigger = page.getByTestId('trigger');

      await trigger.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await trigger.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await clickEmptyPage(page);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test('remains uncontrolled, so a trigger click closes it', async ({ page, mode }) => {
      await goto(page, mode, { defaultOpen: true });
      await expect(page.getByText('Content', { exact: true })).toBeVisible();

      await page.getByTestId('trigger').click();

      await expect(page.getByText('Content', { exact: true })).toHaveCount(0);
    });

    test.describe('outside press event with backdrops', () => {
      test('uses intentional outside press with user backdrop (mouse): closes on click, not on mousedown', async ({ page, mode }) => {
        const fixture = await goto(page, mode, { defaultOpen: true, backdrop: true });
        await expect(page.getByRole('dialog')).toBeVisible();

        const release = await pressBackdropCorner(page, page.getByTestId('backdrop'));
        await settle(fixture);
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(await openChanges(fixture)).toEqual([]);

        await release();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await openChanges(fixture)).toHaveLength(1);
      });

      test('uses intentional outside press with internal backdrop (modal=true): closes on click, not on mousedown', async ({ page, mode }) => {
        const fixture = await goto(page, mode, { defaultOpen: true, modal: true });
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        // Base UI's document.querySelector('[role="presentation"]'): the backdrop, before the positioner (which has the role too).
        const internalBackdrop = page.locator('[role="presentation"]').first();

        const release = await pressBackdropCorner(page, internalBackdrop);
        await settle(fixture);
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        expect(await openChanges(fixture)).toEqual([]);

        await release();
        await expect(page.getByTestId('popover-popup')).toHaveCount(0);
        expect(await openChanges(fixture)).toHaveLength(1);
      });

      test('closing via outside press: works when clicking another element inside the same shadow root', async ({ page, mode }) => {
        const fixture = await goto(page, mode, { defaultOpen: true, container: 'shadow' });
        await expect(page.getByRole('dialog')).toBeVisible();
        // Base UI renders its own outside button into the shadow root; Blazor renders into the document, so the spec adds it.
        // Base UI's fireEvent.click moves no focus, so the button's mousedown keeps focus where it is: a real press that
        // moved focus out of the popup would close it with focus-out first (and, on Server, twice: gap 14 below).
        await page.locator('[data-shadow-host]').evaluate((host) => {
          const outside = Object.assign(document.createElement('button'), { textContent: 'Outside' });
          outside.setAttribute('data-testid', 'outside');
          outside.style.cssText = 'position: fixed; left: 0; bottom: 0';
          outside.addEventListener('mousedown', (event) => event.preventDefault());
          host.shadowRoot!.append(outside);
        });

        await page.getByTestId('outside').click();

        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await openChanges(fixture)).toEqual(['false:outside-press']);
      });

      test('closing via outside press: works when clicking outside the shadow root', async ({ page, mode }) => {
        const fixture = await goto(page, mode, { defaultOpen: true, container: 'shadow' });
        await expect(page.getByRole('dialog')).toBeVisible();

        await clickEmptyPage(page);

        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await openChanges(fixture)).toEqual(['false:outside-press']);
      });

      // Issue 146 (DP 10-146 (b), chosen by the user 2026-11-30; ADR 04 Amendments 2026-11-30): Blazor's delegation walks
      // the event's composedPath(), which from the document reaches into an open shadow root, so a composed event (a click)
      // runs the C# handlers inside one: the library's Close part and a consumer's @onclick. A closed root, or an event that
      // is not composed (change, submit), reaches none.
      test('port: a Close part inside an open shadow-root portal runs its C# click handler (issue 146)', { tag: '@coverage' }, async ({ page, mode }) => {
        const fixture = await goto(page, mode, { defaultOpen: true, container: 'shadow', inside: 'close' });
        await expect(page.getByRole('dialog')).toBeVisible();

        await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await openChanges(fixture)).toEqual(['false:close-press']);
      });

      test('port: a consumer @onclick inside an open shadow-root portal runs (issue 146)', { tag: '@coverage' }, async ({ page, mode }) => {
        await goto(page, mode, { defaultOpen: true, container: 'shadow', inside: 'hide' });
        await expect(page.getByRole('dialog')).toBeVisible();

        await page.getByTestId('hide-button').click();

        await expect(page.getByTestId('hide-button')).toBeHidden();
        await expect(page.getByRole('dialog')).toBeVisible();
      });
    });

    test('does not repeat closing completion when `unmount` is called after the automatic unmount', async ({ page, mode }) => {
      const fixture = await goto(page, mode);
      const trigger = page.getByTestId('trigger');
      const closings = async () => (await openChangeCompletes(fixture)).filter((open) => open === 'false');

      await trigger.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await trigger.click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect.poll(closings).toHaveLength(1);

      await pressControl(fixture.locator('[data-unmount]'));
      await settle(fixture);
      expect(await closings()).toHaveLength(1);
    });

    test('should render an internal backdrop when `true`', async ({ page, mode }) => {
      await goto(page, mode, { modal: true, outside: 'after' });

      await page.getByTestId('trigger').click();
      await expect(page.getByTestId('popover-popup')).toBeVisible();

      await expect(page.getByTestId('positioner').locator('xpath=preceding-sibling::*[1]')).toHaveAttribute('role', 'presentation');
    });

    test('should close child popover when clicking parent popover', async ({ page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, 'popover-nested', { case: 'child', variant });
      await expect(page.getByTestId('parent-popup')).toHaveCount(0);
      await expect(page.getByTestId('child-popup')).toHaveCount(0);

      await page.getByTestId('parent-trigger').click();
      const parentPopup = page.getByTestId('parent-popup');
      await expect(parentPopup).toBeVisible();
      await expect(page.getByTestId('child-popup')).toHaveCount(0);

      await expect(fixture).toHaveAttribute('data-child-attached', 'true');
      await page.getByTestId('child-trigger').click();
      await expect(parentPopup).toBeVisible();
      await expect(page.getByTestId('child-popup')).toHaveCount(1);

      await parentPopup.click({ position: { x: 4, y: 4 } });
      await settle(fixture);

      await expect(parentPopup).toBeVisible();
      await expect(page.getByTestId('child-popup')).toHaveCount(0);
    });

    test('focuses the trigger after the popover is closed but not unmounted', async ({ page, mode }) => {
      await goto(page, mode, { before: 'plain', after: 'plain', keepMounted: true, inside: 'close' });
      const toggle = page.getByTestId('trigger');

      await toggle.click();
      await page.getByRole('button', { name: 'Close' }).click();

      await expect(toggle).toBeFocused({ timeout: 1500 });
    });

    test('restores temporarily disabled focus before focusing a reopened keepMounted popover', async ({ page, mode }) => {
      await goto(page, mode, { before: 'plain', keepMounted: true, inside: 'button', afterTrigger: 'after' });
      const trigger = page.getByTestId('trigger');
      const inside = page.getByTestId('inside');

      await trigger.click();
      await expect(inside).toBeFocused();

      await page.keyboard.press('Tab');
      await expect(page.getByTestId('after')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).not.toHaveAttribute('data-open');

      await trigger.click();
      await expect(inside).toBeFocused();
    });

    test('moves focus to the element following the trigger, excluding the popup, when tabbing forward from the open popup', async ({ page, mode }) => {
      await goto(page, mode, { before: 'plain', after: 'plain', defaultOpen: true, inside: 'input', afterTrigger: 'focus-target' });
      await expect(page.getByTestId('input-inside')).toBeFocused();

      await page.keyboard.press('Tab');

      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    // Issue 552 (ADR 04 Amendments 2026-12-23): the trigger's guards render with the open popup, before js/popup.js has loaded
    // on a page's first popup. The Tab stood on the guard, and the popup stayed open.
    test('port: a Tab out of the open popup before the trigger\'s focus guards are listened to closes it and moves the focus past the trigger', async ({ page, mode }) => {
      const stalled = await stallModule(page, 'popup');
      await goto(page, mode, { before: 'plain', after: 'plain', defaultOpen: true, inside: 'input', afterTrigger: 'focus-target' });
      await expect(page.getByTestId('input-inside')).toBeFocused();
      await expect.poll(stalled.hits).toBeGreaterThan(0);

      await page.keyboard.press('Tab');
      await expect(page.locator('[data-base-ui-focus-guard]:focus')).toHaveCount(1);
      await stalled.release();

      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    // The second review of the same fix: the trigger's guard had run, but the portal still hid the popup, so the focus stayed on it.
    test('port: a Tab out of the trigger before the portal has loaded ends in the open popup', { tag: '@coverage' }, async ({ page, mode }) => {
      const stalled = await stallModule(page, 'portal');
      await goto(page, mode, { before: 'plain', after: 'plain', defaultOpen: true, inside: 'input', afterTrigger: 'focus-target' });
      await page.getByTestId('trigger').focus();
      await expect(page.getByTestId('trigger')).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(stalled.hits).toBeGreaterThan(0);
      await page.keyboard.press('Tab');
      await expect(page.locator('[data-base-ui-focus-guard]:focus')).toHaveCount(1);
      await stalled.release();

      await expect(page.getByTestId('input-inside')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    // ADR 04 Amendments 2026-12-24, "the keys behind a press that opens a dialog": in Base UI the focus is in the popup by the Tab, which
    // leaves it again. Until then the Tab went to the guard and ended in the popup.
    test('port: a Tab right behind the press that opens the popup, before the portal has loaded, goes on past the trigger', async ({ page, mode }) => {
      const stalled = await stallModule(page, 'portal');
      await goto(page, mode, { before: 'plain', after: 'plain', inside: 'input', afterTrigger: 'focus-target' });
      await page.getByTestId('trigger').click();
      await expect(page.getByTestId('trigger')).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(stalled.hits).toBeGreaterThan(0);
      await page.keyboard.press('Tab');
      await stalled.release();

      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    test('moves focus to the trigger when tabbing backward from the open popup then to the popup when tabbing forward', async ({ page, mode }) => {
      await goto(page, mode, { before: 'plain', after: 'plain', defaultOpen: true, inside: 'input' });
      await expect(page.getByTestId('input-inside')).toBeFocused();

      await page.waitForTimeout(50);
      await page.keyboard.press('Shift+Tab');
      await expect(page.getByTestId('trigger')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toBeVisible();

      await page.waitForTimeout(50);
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('input-inside')).toBeFocused();
    });

    test('closes and moves focus before the trigger when tabbing backward from the focused trigger', async ({ page, mode }) => {
      await goto(page, mode, { before: 'before', after: 'plain', defaultOpen: true, inside: 'input' });
      // The open's initial focus lands first, as Base UI's act() flushes it before the test focuses the trigger.
      await expect(page.getByTestId('input-inside')).toBeFocused();
      await page.getByTestId('trigger').focus();

      await page.keyboard.press('Shift+Tab');

      await expect(page.getByTestId('before')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    test('moves focus to the element following the trigger when tabbing forward from the open popup', async ({ page, mode }) => {
      await goto(page, mode, { before: 'plain', after: 'plain', defaultOpen: true, inside: 'input', afterTrigger: 'focus-target' });
      await expect(page.getByTestId('input-inside')).toBeFocused();

      await page.keyboard.press('Tab');

      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    test('moves focus to the element preceding the trigger when tabbing backward from the trigger while open', async ({ page, mode }) => {
      await goto(page, mode, { before: 'focus-target', afterTrigger: 'plain', after: 'plain', defaultOpen: true, inside: 'input', animations: 1 });
      await expect(page.getByTestId('input-inside')).toBeFocused();

      await page.keyboard.press('Shift+Tab');
      await expect(page.getByTestId('trigger')).toBeFocused();

      await page.keyboard.press('Shift+Tab');
      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    });

    test('moves focus to the element following the trigger when tabbing forward from the trigger', async ({ page, mode }) => {
      await goto(page, mode, { afterTrigger: 'focus-target', inside: 'input', popupClass: 'fade', animations: 1 });
      const trigger = page.getByTestId('trigger');
      const popup = page.getByTestId('popover-popup');

      await trigger.click();
      await expect(popup).toBeVisible();
      // The open has ended, as Base UI's act() leaves it: a page's first popup closed before js/transitions.js has come has no exit transition.
      await expect(popup).not.toHaveAttribute('data-starting-style');
      // The exit's transition waits for the test: its 500 ms could pass on a busy computer before the Tab.
      await popup.evaluate((element) => {
        new MutationObserver(() => {
          if (element.hasAttribute('data-ending-style')) {
            element.getAnimations().forEach((animation) => animation.pause());
          }
        }).observe(element, { attributes: true, attributeFilter: ['data-ending-style'] });
      });
      await trigger.click();
      await expect(popup).toHaveAttribute('data-ending-style');
      await expect(trigger).toBeFocused();
      expect(await popup.evaluate((element) => element.getAnimations().map((animation) => animation.playState))).toEqual(['paused']);

      await page.keyboard.press('Tab');

      await expect(page.getByTestId('focus-target')).toBeFocused();
      await expect(popup).toHaveAttribute('data-ending-style');
      await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
      await expect(popup).toHaveCount(0);
      await expect(page.getByTestId('focus-target')).toBeFocused();
    });

    // Base UI's 'with no other tabbable element on the page' (skipped for multiple detached triggers, whose second trigger
    // is one): a Tab out of the popup has nowhere to go but the trigger.
    test.describe('with no other tabbable element on the page', () => {
      test.skip(variant === 'multiple', 'Base UI skips it for multiple detached triggers');

      test('does not loop focus between guards when tabbing out of the popup', async ({ page, mode }) => {
        await goto(page, mode, { animations: 1 });
        await page.getByTestId('trigger').click();
        await expect(page.getByRole('dialog')).toBeFocused();

        const focusedGuards = await trackFocusedGuards(page);
        await page.keyboard.press('Tab');

        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect((await focusedGuards()).unique).toBe(true);
        await expect(page.getByTestId('trigger')).toBeFocused();
      });

      test('does not loop focus between guards when shift-tabbing out of the trigger', async ({ page, mode }) => {
        await goto(page, mode, { animations: 1 });
        const trigger = page.getByTestId('trigger');
        await trigger.click();
        await expect(page.getByRole('dialog')).toBeFocused();
        await trigger.focus();

        const focusedGuards = await trackFocusedGuards(page);
        await page.keyboard.press('Shift+Tab');

        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect((await focusedGuards()).unique).toBe(true);
        await expect(trigger).toBeFocused();
      });
    });

    test('closes as soon as focus leaves the popup on pointer down outside', async ({ page, mode }) => {
      await goto(page, mode, { defaultOpen: true, inside: 'button', outside: 'after' });
      await expect(page.getByTestId('inside')).toBeFocused();

      await page.getByTestId('outside').hover();
      await page.mouse.down();

      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.mouse.up();
    });

    test('moves focus to the popup when a focused child is removed on pointerdown and outside press still dismisses', async ({ page, mode }) => {
      await goto(page, mode, { defaultOpen: true, modal: 'trap-focus', inside: 'remove' });
      await expect(page.getByTestId('remove')).toBeFocused();

      await page.getByTestId('remove').hover();
      await page.mouse.down();
      await expect(page.getByTestId('popover-popup')).toBeFocused();
      await page.mouse.up();

      await page.mouse.click(5, 5);

      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test.describe('prop: modal', () => {
      test('should only render focus guards inside the popup when `true`', async ({ page, mode }) => {
        await goto(page, mode, { modal: true, inside: 'close' });
        const trigger = page.getByTestId('trigger');

        await trigger.click();
        await expect(page.getByRole('dialog')).toBeVisible();

        const siblings = await trigger.evaluate((element) => [element.previousElementSibling, element.nextElementSibling]
          .map((sibling) => sibling?.hasAttribute('data-base-ui-focus-guard') ?? false));
        expect(siblings).toEqual([false, false]);
        await expect(page.locator('[data-base-ui-focus-guard][data-type="inside"]')).toHaveCount(2);
      });

      test('should keep trigger focus guards when `true` without a close part', async ({ page, mode }) => {
        await goto(page, mode, { defaultOpen: true, modal: true, inside: 'input', afterTrigger: 'focus-target' });
        const trigger = page.getByTestId('trigger');
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        const siblings = await trigger.evaluate((element) => [element.previousElementSibling, element.nextElementSibling]
          .map((sibling) => sibling?.hasAttribute('data-base-ui-focus-guard') ?? false));
        expect(siblings).toEqual([true, true]);

        await expect(page.getByTestId('input-inside')).toBeFocused();
        await page.keyboard.press('Tab');

        await expect(page.getByTestId('focus-target')).toBeFocused();
        await expect(page.getByTestId('popover-popup')).toHaveCount(0);
      });
    });
  });
}

// PopoverClose.test.tsx's modal titles and PopoverPopup.test.tsx's display:none title, on `popover-root`'s contained layout.
test.describe('<Popover.Close /> modal focus management', () => {
  const isElementOrAncestorInert = (locator: Locator) => locator.evaluate((element) => {
    for (let current: Element | null = element; current; current = current.parentElement) {
      if (current.getAttribute('aria-hidden') === 'true' || current.hasAttribute('inert')) {
        return true;
      }
    }
    return false;
  });

  for (const modal of [true, 'trap-focus'] as const) {
    test(`enables modal focus management when \`modal=${modal}\` and close is rendered`, async ({ page, mode }) => {
      await gotoPopupFixture(page, mode, 'popover-root', { outside: 'before', defaultOpen: true, modal, inside: 'close-labeled' });

      await expect.poll(() => isElementOrAncestorInert(page.getByTestId('outside'))).toBe(true);
    });
  }

  test('does not enable modal focus management when close is not rendered', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { outside: 'before', defaultOpen: true, modal: true });
    await expect(page.getByText('Content', { exact: true })).toBeVisible();
    await settle(fixture);

    expect(await isElementOrAncestorInert(page.getByTestId('outside'))).toBe(false);
  });
});

// Issue 251 (ADR 04's dismissal line of 2026-11-24): the dismissal marks Escape instead of stopping it, so a consumer
// onkeydown on the popup hears it once, as Base UI's merged onKeyDown does, and the popup still closes.
test.describe('<Popover.Popup /> consumer key handler', () => {
  test("port: a popup's consumer onkeydown hears Escape once and the popup still dismisses", async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { defaultOpen: true, inside: 'button', count: true });
    await page.getByTestId('inside').focus();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-popup-keydowns', '1');
    expect(await openChanges(fixture)).toEqual(['false:escape-key']);
  });

  // The listener order the close rests on (ADR 04 Amendments 2026-11-24): a click-opened popover, whose session installs its
  // document listener at the open, after Blazor's document listener for keydown, which the trigger's key handler added.
  test("port: a click-opened popover's consumer onkeydown hears Escape once and the popup still dismisses", async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { inside: 'button', count: true });
    await page.getByTestId('trigger').click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await page.getByTestId('inside').focus();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-popup-keydowns', '1');
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:escape-key']);
  });

  // The worst order: the popup's consumer onkeydown is the page's first C# key handler, rendered with the open, so Blazor
  // adds its document listener for keydown only then; the popover is opened programmatically (`keyless=true`).
  test("port: a popup whose consumer onkeydown is the page's first C# key handler hears Escape once and still dismisses", async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { inside: 'button', count: true, keyless: true });
    await page.getByTestId('open-plain').click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await page.getByTestId('inside').focus();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-popup-keydowns', '1');
  });
});

// Issue 268 (design point 3 (a) of M6 track 10, chosen by the user 2026-11-24; ADR 01's row of 2026-11-24): outside press
// arms only once the popup's floating handle has attached, which comes after the open's render on both modes (measured in
// popover.relaxations.spec.ts). A press inside the popup in that window used to read as outside and closed a non-modal
// popover. The page dispatches the press from a MutationObserver as the open popup enters the document (the positioner
// has not placed it yet); on Server the circuit is also held from the floating handle's attach until the press is in.
test.describe('<Popover.Popup /> before the floating attach', () => {
  test('port: a press inside a non-modal popover before its floating handle attaches leaves it open', async ({ page, mode }) => {
    const hold = await holdCircuit(page, { from: (text) => text.includes('attach') && text.includes('\\u0022floating\\u0022') });
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { inside: 'button' });

    hold.arm();
    const pressed = page.evaluate(() => new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        const element = document.querySelector('[data-testid="inside"]');
        if (element === null) {
          return;
        }
        observer.disconnect();
        const init = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
        element.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }));
        element.dispatchEvent(new MouseEvent('mousedown', init));
        element.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }));
        element.dispatchEvent(new MouseEvent('mouseup', init));
        element.dispatchEvent(new MouseEvent('click', init));
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }));
    await page.getByTestId('trigger').click();
    await pressed;
    if (mode === 'server') {
      await hold.release();
    }
    await settle(fixture);

    await expect(page.getByTestId('popover-popup')).toBeVisible();
    expect(await openChanges(fixture)).toEqual(['true:trigger-press']);
  });

  // FLT-DIS-01, FLT-DIS-08 (audit 2026-12-01, popup-floating F1 and popover-tooltip F5): Base UI arms the dismissal in the
  // open's commit; the session records a press made before the floating handle attaches and judges it at the attach (ADR
  // 01's row of 2026-11-24, withdrawn 2026-12-01). The press comes the moment the popup shows, before any attach on both
  // modes.
  test('port: a press outside a non-modal popover as it shows closes it with outside-press', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { outside: 'after' });

    const pressed = pressWhenShown(page, '[data-testid="popover-popup"]', '[data-testid="outside"]');
    await page.getByTestId('trigger').click();
    await pressed;

    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:outside-press']);
  });

  // A user who clicks away before the popover appears: Base UI's popup shows in the trigger press's commit, so the next
  // press is outside an open popup. On Server the open's relay reaches the session a round trip after the trigger press;
  // the session records a press made while that press's open is pending and judges it once the popup attaches. On
  // WebAssembly the open commits inside the trigger press, and the dispatched press above covers the window after it.
  test('port: a press outside right after the trigger press closes the popover with outside-press once it opens, under circuit latency on Server', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'circuit latency exists on Server only; the title above presses before the attach on both modes');
    await delayCircuit(page, 50);
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { outside: 'after' });

    await page.getByTestId('trigger').click();
    await page.getByTestId('outside').click();

    await expect(fixture).toHaveAttribute('data-open-changes', 'true:trigger-press false:outside-press');
    await expect(page.getByTestId('popover-popup')).toHaveCount(0);
  });
});

// FLT-FOC-06, FLT-FOC-11 (the review of 2026-12-03; ADR 04 Amendments 2026-12-03). Base UI's focus manager listens on the
// anchor and queues the initial focus in the open's commit, and a close commits before the initial focus's frame.
test.describe('<Popover.Popup /> before its focus manager acts', () => {
  // Item 3: with js/focus-manager.js held, the focus manager attaches late on both modes; a focus move out of the trigger
  // in the open's batch met no listener, and the attach's initial focus pulled the focus back into a popover left open.
  test('port: a focus move out of the trigger before the focus manager attaches closes the popover with focus-out and leaves the focus there', async ({ page, mode }) => {
    const stalled = await stallModule(page, 'focus-manager');
    const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true });
    const moved = focusWhenExpanded(page, '[data-fixture="popover-focus"] [aria-haspopup]', '[data-testid="outside-target"]');

    await page.getByRole('button', { name: 'Open' }).click();
    await moved;
    await expect.poll(stalled.hits).toBeGreaterThan(0);
    await stalled.release();

    await expect(page.getByTestId('popup')).toHaveCount(0);
    await expect(page.getByTestId('outside-target')).toBeFocused();
    await settle(fixture);
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:focus-out']);
  });

  // Issue 552: a page's first popup loads js/focus-manager.js when it opens. Base UI's return focus is armed in the open's
  // commit; a popover closed before its focus manager attached returned no focus and ignored FinalFocus.
  test('port: a popover closed before its focus manager attaches returns the focus to the trigger', async ({ page, mode }) => {
    const stalled = await stallModule(page, 'focus-manager');
    const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true });

    await page.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect.poll(stalled.hits).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('popup')).toHaveCount(0);
    await stalled.release();

    await expect(page.getByRole('button', { name: 'Open' })).toBeFocused();
    await settle(fixture);
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:close-press']);
  });

  for (const keepMounted of [false, true]) {
    test(`port: a${keepMounted ? ' kept-mounted' : ''} popover closed before its focus manager attaches moves the focus to FinalFocus`, { tag: keepMounted ? '@coverage-server' : [] }, async ({ page, mode }) => {
      const stalled = await stallModule(page, 'focus-manager');
      const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true, finalFocus: 'ref', keepMounted });

      await page.getByRole('button', { name: 'Open' }).click();
      await expect(page.getByTestId('popup')).toBeVisible();
      await expect.poll(stalled.hits).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('popup')).toBeHidden();
      await stalled.release();

      await expect(page.getByTestId('outside-target')).toBeFocused();
      await settle(fixture);
      expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:escape-key']);
    });
  }

  // Item 1: a press on a focusable control outside a kept-mounted popover in the open's batch, before the initial focus's
  // frame. The dismissal's close is in flight at that frame on Server (150 ms one way); Base UI's commits before it, the
  // initial focus skips the closed popup and an outside press returns no focus while the pressed control has it.
  test('port: a press on an outside control before the initial focus\'s frame keeps the focus on it as the popover closes', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    const fixture = await gotoPopupFixture(page, mode, 'popover-focus', { popupInputs: true, keepMounted: true });
    const pressed = pressWhenOpened(page, '[data-testid="popup"]', '[data-testid="outside-target"]');

    await page.getByRole('button', { name: 'Open' }).click();
    await pressed;

    await expect(fixture).toHaveAttribute('data-open-changes', /^true:trigger-press false:/);
    await expect(page.getByTestId('popup')).not.toHaveAttribute('data-open');
    await settle(fixture);
    await expect(page.getByTestId('outside-target')).toBeFocused();
  });
});

test.describe('<Popover.Popup /> focus', () => {
  test('focuses the popup when the active element becomes display:none', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', { defaultOpen: true, inside: 'hide' });
    await expect(page.getByTestId('hide-button')).toBeFocused();

    await page.getByTestId('hide-button').click();

    await expect(page.getByTestId('popover-popup')).toBeFocused();
  });
});

// PopoverRoot.test.tsx's touch scroll-lock titles (POP-PTR-14/19, POP-EDGE-14): a modal root of their own, here
// `popover-root`'s contained layout, opened by a real tap in a context with touch.
test.describe('<Popover.Root /> prop: modal, touch', () => {
  touchTest('applies scroll lock when a touch-opened popup covers the viewport width', async ({ touchPage: page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', { modal: true, positionerWidth: 'full' });

    await page.getByTestId('trigger').tap();
    await expect(page.getByTestId('popover-popup')).toBeVisible();

    await expect.poll(() => isScrollLocked(page)).toBe(true);
  });

  touchTest('does not apply scroll lock when a touch-opened popup is narrower than the viewport', async ({ touchPage: page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { modal: true, positionerWidth: '240px' });

    await page.getByTestId('trigger').tap();
    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await settle(fixture);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

    expect(await isScrollLocked(page)).toBe(false);
  });
});

// Gap 14 (M4 track 5, raised 2026-10-29): with focus in a non-modal popup, a real press on a focusable outside element
// moves focus first, so the focus manager closes with focus-out and the press's outside-press finds the popup closed, one
// OnOpenChange as in Base UI (WebAssembly). On Server both close requests leave before the first commit returns, and
// OnOpenChange runs again, with outside-press, for a popover already closed. Settled 2026-10-29 (ADR 04 Amendments
// 2026-10-29): 13.9's one-close-in-flight rule widens to the session, written by track 6 at PR 137's re-merge (the focus
// manager's close claims the session's close in flight, as the press's does).
test.describe('<Popover.Root /> a press outside that moves focus', () => {
  test('port: a real press on a focusable outside element closes once, with focus-out', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { defaultOpen: true, inside: 'button', outside: 'after' });
    await expect(page.getByTestId('inside')).toBeFocused();

    await page.getByTestId('outside').click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await settle(fixture);
    expect(await openChanges(fixture)).toEqual(['false:focus-out']);
  });
});

// PopoverRoot.test.tsx's nested popup interactions that render their own roots, on `popover-nested`.
test.describe('<Popover.Root /> nested popup interactions', () => {
  test('returns focus through nested programmatic popovers in close order', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-nested', { case: 'programmatic' });
    const parentTrigger = page.getByRole('button', { name: 'Parent trigger' });

    await parentTrigger.click();
    await expect(page.getByTestId('parent-popup')).toBeVisible();

    const childOpener = page.getByRole('button', { name: 'Open child programmatically' });
    await childOpener.click();
    await expect(page.getByTestId('child-popup')).toBeVisible();

    await page.getByRole('button', { name: 'Close child' }).click();
    await expect(page.getByTestId('child-popup')).toHaveCount(0);
    await expect(childOpener).toBeFocused();
    await expect(page.getByTestId('parent-popup')).toBeVisible();

    await page.getByRole('button', { name: 'Close parent' }).click();
    await expect(page.getByTestId('parent-popup')).toHaveCount(0);
    await expect(parentTrigger).toBeFocused();
  });

  test('keeps the parent popover open when press starts in nested popover and ends outside', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-nested', { case: 'press' });
    await expect(page.getByTestId('parent-popup')).toBeVisible();
    await expect(fixture).toHaveAttribute('data-child-attached', 'true');

    await page.getByRole('button', { name: 'Child', exact: true }).click();
    const childPopup = page.getByTestId('child-popup');
    await expect(childPopup).toBeVisible();
    await settle(fixture);

    // Base UI counts only presses inside a popup's own floating DOM subtree as starting inside, on purpose
    // (useDismiss.ts:239-258); its title passes because the child's pointerdown reaches the parent's capture handlers,
    // whose inside mark lasts 0 ms, and the outside click arrives in the same tick. A real drag outlasts that window (and
    // closes the parent in Base UI as in the port), so the same-tick sequence is dispatched as Base UI fires it: an
    // exception to the real-input rule, like the touch session's virtual click (gap 15, withdrawn 2026-10-29).
    await page.evaluate(() => {
      const child = document.querySelector('[data-testid="child-popup"]')!;
      const outside = document.querySelector('[data-testid="outside"]')!;
      child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', button: 0 }));
      outside.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 }));
    });
    await settle(fixture);

    await expect(page.getByTestId('parent-popup')).toBeVisible();
    await expect(childPopup).toBeVisible();
  });
});

// PopoverRoot.detached-triggers.test.tsx's "does not re-render inactive triggers": the render counts are L2 (POP-EDGE-09);
// here the DOM each title asserts, on `popover-hover`'s three detached triggers.
test.describe('<Popover.Root /> detached triggers, the active trigger', () => {
  const expectOpenedBy = async (page: Page, trigger: Locator) => {
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  };
  const expectClosed = async (page: Page, trigger: Locator) => {
    await expect(page.getByTestId('popup')).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  };

  touchTest('when a touch press opens and closes the popup', async ({ touchPage: page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 3, openOnHover: false });
    const trigger = page.getByTestId('trigger-1');

    for (let round = 0; round < 2; round += 1) {
      await trigger.tap();
      await expectOpenedBy(page, trigger);
      await trigger.tap();
      await expectClosed(page, trigger);
    }
  });

  test('when a modal popup closes from Popover.Close', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 3, openOnHover: false, modal: true });
    const trigger = page.getByTestId('trigger-1');

    for (let round = 0; round < 2; round += 1) {
      await trigger.click();
      await expectOpenedBy(page, trigger);
      await page.getByRole('button', { name: 'Close', exact: true, includeHidden: true } as never).click();
      await expectClosed(page, trigger);
    }
  });

  test('when the popup moves to another trigger', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 3, openOnHover: false });
    const trigger = page.getByTestId('trigger-1');
    const trigger2 = page.getByTestId('trigger-2');
    const isGuard = (locator: Locator, side: 'previous' | 'next') => locator.evaluate((element, which) => {
      const sibling = which === 'previous' ? element.previousElementSibling : element.nextElementSibling;
      return sibling === null ? null : sibling.hasAttribute('data-base-ui-focus-guard');
    }, side);

    await trigger.click();
    await expectOpenedBy(page, trigger);
    await trigger2.click();
    await expectOpenedBy(page, trigger2);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).not.toHaveAttribute('data-pressed');
    await expect(trigger2).toHaveAttribute('data-pressed');
    expect(await isGuard(trigger, 'previous')).toBe(null);
    expect(await isGuard(trigger2, 'previous')).toBe(true);
    expect(await isGuard(trigger2, 'next')).toBe(true);

    await trigger2.click();
    await expectClosed(page, trigger2);
  });

  test('when a press takes over a hover-opened popup', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-hover', { triggerCount: 3, delay: 0, closeDelay: 0 });
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    try {
      const trigger = page.getByTestId('trigger-1');

      await trigger.hover();
      await expect(page.getByTestId('popup')).toBeVisible();

      // A press inside the patient-click window keeps it open and changes the open reason.
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-pressed');

      await page.mouse.move(5, 5);
      await pressControl(fixture.locator('[data-handle-close]'));
      await expect(page.getByTestId('popup')).toHaveCount(0);
    } finally {
      await page.clock.resume();
    }
  });
});

// The popup's `data-instant` while it ends (and, for a late commit, while the close is pending), recorded by a
// MutationObserver on every popup attribute change: Base UI records the popup state of every closing render, and the port
// renders that state onto the popup.
async function recordInstants(page: Page): Promise<void> {
  await page.evaluate(() => {
    const instants = { ending: [] as (string | null)[], pending: [] as (string | null)[] };
    (window as unknown as { instants: typeof instants }).instants = instants;
    const snapshot = (popup: Element) => {
      const instant = popup.getAttribute('data-instant');
      if (popup.hasAttribute('data-ending-style')) {
        instants.ending.push(instant);
      } else if (document.querySelector('[data-close-requested="true"]')) {
        instants.pending.push(instant);
      }
    };
    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as Element;
        if (target.getAttribute('data-testid') === 'popup') {
          snapshot(target);
        } else if (record.attributeName === 'data-close-requested') {
          const popup = document.querySelector('[data-testid="popup"]');
          if (popup) {
            snapshot(popup);
          }
        }
      }
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-ending-style', 'data-instant', 'data-close-requested'] });
  });
}

const instants = (page: Page) => page.evaluate(() => (window as unknown as { instants: { ending: (string | null)[]; pending: (string | null)[] } }).instants);
const clearInstants = (page: Page) => page.evaluate(() => {
  const recorded = (window as unknown as { instants: { ending: unknown[]; pending: unknown[] } }).instants;
  recorded.ending.length = 0;
  recorded.pending.length = 0;
});

// PopoverRoot.detached-triggers.test.tsx's multiple detached triggers and multiple triggers within Root, on
// `popover-detached` (POP-ANI-07/09, DOM-18/28, EVT-02/05/09, FOC-05, POS-03, DIS-01, PTR-16).
test.describe('<Popover.Root /> multiple detached triggers', () => {
  async function renderHoverDetachedTriggers(
    page: Page,
    mode: RenderMode,
    options: { close?: boolean; settleTriggerChange?: boolean; switchDuration?: number; exitDuration?: number; beforeSwitch?: () => Promise<void> } = {},
  ) {
    const { close = false, settleTriggerChange = true, switchDuration = 120, exitDuration = 250, beforeSwitch } = options;
    const fixture = await gotoPopupFixture(page, mode, 'popover-detached', { case: 'hover-switch', animations: 1, close, switch: switchDuration, exit: exitDuration });
    await recordInstants(page);
    const trigger1 = page.getByRole('button', { name: 'Trigger 1' });
    const trigger2 = page.getByRole('button', { name: 'Trigger 2' });

    await trigger1.hover();
    await expect(page.getByTestId('content')).toHaveText('1');
    // Before its first placement the positioner has nowhere to move from, and the switch would run no transition.
    await waitForPositioned(page.getByTestId('positioner'));
    await beforeSwitch?.();
    await trigger2.hover();
    await expect(page.getByTestId('content')).toHaveText('2');
    if (settleTriggerChange) {
      await expect(page.getByTestId('popup')).toHaveAttribute('data-instant', 'trigger-change');
    }

    // The handoff itself legitimately renders `trigger-change` while closing the previous trigger's popup.
    await clearInstants(page);
    return { fixture, trigger1, trigger2, popup: page.getByTestId('popup') };
  }

  test('does not apply the trigger-change instant to a hover close after switching triggers', async ({ page, mode }) => {
    const { popup } = await renderHoverDetachedTriggers(page, mode);

    await page.mouse.move(390, 190);
    await expect(popup).toHaveAttribute('data-ending-style');

    // The recorder saw the closing render (Base UI's render callback always does).
    expect((await instants(page)).ending.length).toBeGreaterThan(0);
    expect((await instants(page)).ending).not.toContain('trigger-change');
  });

  test('does not apply the trigger-change instant to a non-hover close after switching triggers', async ({ page, mode }) => {
    const { popup } = await renderHoverDetachedTriggers(page, mode, { close: true });

    await page.getByRole('button', { name: 'Close' }).click();
    await expect(popup).toHaveAttribute('data-ending-style');

    // The recorder saw the closing render (Base UI's render callback always does).
    expect((await instants(page)).ending.length).toBeGreaterThan(0);
    expect((await instants(page)).ending).not.toContain('trigger-change');
  });

  test('does not apply the trigger-change instant after switching back to the original trigger', async ({ page, mode }) => {
    const { trigger1 } = await renderHoverDetachedTriggers(page, mode);

    await trigger1.hover();
    await expect(page.getByTestId('content')).toHaveText('1');
    await expect(page.getByTestId('popup')).toHaveAttribute('data-instant', 'trigger-change');
    await clearInstants(page);

    await page.mouse.move(390, 190);
    await expect(page.getByTestId('popup')).toHaveAttribute('data-ending-style');

    // The recorder saw the closing render (Base UI's render callback always does).
    expect((await instants(page)).ending.length).toBeGreaterThan(0);
    expect((await instants(page)).ending).not.toContain('trigger-change');
  });

  test('does not restore the trigger-change instant after a reopen on the same trigger', async ({ page, mode }) => {
    // Leaving and returning mid-exit keeps the positioner mounted and the trigger unchanged; a slow switch keeps the
    // pending switch callback across the reopen.
    const { trigger2 } = await renderHoverDetachedTriggers(page, mode, { settleTriggerChange: false, switchDuration: 500, exitDuration: 400 });

    await page.mouse.move(390, 190);
    await expect(page.getByTestId('popup')).toHaveAttribute('data-ending-style');

    await trigger2.hover();
    await expect(page.getByTestId('popup')).not.toHaveAttribute('data-ending-style');

    await page.waitForTimeout(650);
    await expect(page.getByTestId('popup')).not.toHaveAttribute('data-instant');
  });

  // Issue 175: the switch was a 120 ms transition read by polling the positioner's live animations, which a slow host
  // (the CPU throttled from the switch on) let end before the first sample; the close then also started after the switch,
  // so the title asserted nothing. The switch's transitions are now the ones recorded at their `transitionrun`, and the switch
  // and the exit last long enough that the close starts mid-switch and the popup is still mid-exit when the title ends the
  // switch itself; the sync barrier then lets a stale report's render land before the asserts.
  test('does not restore the trigger-change instant after a hover close has started', async ({ page, mode }) => {
    const { fixture, popup } = await renderHoverDetachedTriggers(page, mode, {
      settleTriggerChange: false,
      switchDuration: 10_000,
      exitDuration: 20_000,
      beforeSwitch: async () => {
        await recordSwitchTransitions(page);
        await throttleCpu(page, 20);
      },
    });
    await expect.poll(() => switchTransitions(page)).toBeGreaterThan(0);
    // A second positioning pass mid-switch replaces the switch's transition and cancels the one recorded (nightly 44245814569,
    // WebAssembly: the new content's size on a slow page; issue 261). The title cancels it itself, on both modes.
    await page.evaluate(() => (window as unknown as { switchTransitions: Animation[] }).switchTransitions[0]!.cancel());
    const popupHandle = await popup.elementHandle();

    await page.mouse.move(390, 190);
    await expect(popup).toHaveAttribute('data-ending-style');
    // End the switch: a callback still waiting on it reports the trigger change now.
    await finishSwitchTransitions(page);
    await settle(fixture);

    // Still mid-exit: the stale callback must not have marked it instant and collapsed the transition.
    expect(await popupHandle!.evaluate((element) => element.isConnected)).toBe(true);
    await expect(popup).toHaveAttribute('data-ending-style');
    await expect(popup).not.toHaveAttribute('data-instant');
    expect((await instants(page)).ending).not.toContain('trigger-change');
  });

  test('does not apply the trigger-change instant to a prop-driven close after a switch', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-detached', { case: 'controlled-switch', animations: 1 });
    await recordInstants(page);

    await page.getByRole('button', { name: 'Trigger 1' }).click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await page.waitForTimeout(100);

    await pressControl(fixture.locator('[data-set-trigger="t2"]'));
    await expect(page.getByTestId('popup')).toHaveAttribute('data-instant', 'trigger-change');

    await clearInstants(page);
    await pressControl(fixture.locator('[data-set-open="false"]'));
    await expect.poll(async () => (await instants(page)).ending.length, { timeout: 2000 }).toBeGreaterThan(0);
    expect((await instants(page)).ending).not.toContain('trigger-change');

    // Reopening on the same trigger, again purely through props, must not inherit the stored trigger-change.
    await expect(page.getByTestId('popup')).toHaveCount(0);
    await pressControl(fixture.locator('[data-set-open="true"]'));
    await expect(page.getByTestId('popup')).toBeVisible();
    await expect(page.getByTestId('popup')).not.toHaveAttribute('data-instant');
  });

  test('does not restore the trigger-change instant when a controlled close commits late', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-detached', { case: 'late-commit', animations: 1 });
    await recordInstants(page);

    await page.getByRole('button', { name: 'Trigger 1' }).hover();
    await expect(page.getByTestId('popup')).toBeVisible();
    // Let the first open settle so moving to trigger 2 is a real switch.
    await page.waitForTimeout(100);

    await page.getByRole('button', { name: 'Trigger 2' }).hover();
    // Request the close while the switch is still animating.
    await page.mouse.move(390, 190);

    await expect.poll(async () => (await instants(page)).ending.length, { timeout: 2000 }).toBeGreaterThan(0);
    await expect(fixture).toHaveAttribute('data-opened-triggers', 'trigger-1 trigger-2');
    const recorded = await instants(page);
    expect(recorded.pending).toContain('trigger-change');
    expect(recorded.ending).not.toContain('trigger-change');
  });

  test('renders focus guards around the active detached trigger and reports it on close', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-detached', { case: 'guards' });
    const trigger2 = page.getByRole('button', { name: 'Trigger 2' });
    const guards = () => trigger2.evaluate((element) => [element.previousElementSibling, element.nextElementSibling]
      .map((sibling) => sibling?.hasAttribute('data-base-ui-focus-guard') ?? false));

    await trigger2.click();
    await expect(page.getByTestId('popup')).toBeVisible();
    expect(await guards()).toEqual([true, true]);

    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('popup')).toHaveCount(0);
    expect(await guards()).toEqual([false, false]);
    // Closing with Popover.Close reports the active trigger.
    expect(await openChanges(fixture)).toHaveLength(2);
    expect((await openChanges(fixture))[1]).toMatch(/^false:/);
    await expect(fixture).toHaveAttribute('data-close-trigger', 'trigger-2');
  });

  test('keeps positioning correct when conditional triggers unmount and the tree remounts', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-detached', { case: 'remount' });
    const aligned = () => page.evaluate(() => {
      const positioner = document.querySelector('[data-testid="positioner"]')!.getBoundingClientRect();
      const trigger = document.getElementById('trigger-0')!.getBoundingClientRect();
      return Math.abs(positioner.left - trigger.left);
    });

    await expect.poll(aligned).toBeLessThanOrEqual(1);

    await page.getByRole('button', { name: 'Toggle' }).click();
    await expect(page.getByRole('button', { name: 'Trigger 1' })).toHaveCount(0);
    await expect.poll(aligned).toBeLessThanOrEqual(1);
  });

  test.describe('multiple triggers within Root', () => {
    test('returns focus to the active trigger when opening programmatically from body focus', async ({ page, mode }) => {
      await gotoPopupFixture(page, mode, 'popover-detached', { case: 'programmatic-body' });
      const trigger1 = page.getByRole('button', { name: 'Trigger 1', exact: true });
      const trigger2 = page.getByRole('button', { name: 'Trigger 2', exact: true });

      await trigger1.click();
      await page.getByRole('button', { name: 'Close' }).click();
      await expect(trigger1).toBeFocused();

      await trigger1.evaluate((element) => (element as HTMLElement).blur());
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

      await page.getByRole('button', { name: 'Open Trigger 2 without focus' }).click();
      await expect(page.getByTestId('content')).toBeVisible();

      await page.getByRole('button', { name: 'Close' }).click();
      await expect(trigger2).toBeFocused();
    });

    test('returns focus to the previous element when the trigger unmounts while open', async ({ page, mode }) => {
      await gotoPopupFixture(page, mode, 'popover-detached', { case: 'disappearing' });
      // Base UI's trigger default-prevents its mousedown (an onMouseDown prop); a Razor directive cannot sit on a
      // component, so the page adds the listener.
      await page.getByRole('button', { name: 'Disappearing trigger' }).evaluate((element) => {
        element.addEventListener('mousedown', (event) => event.preventDefault());
      });
      const fallback = page.getByRole('button', { name: 'Focus fallback' });

      await fallback.click();
      await expect(fallback).toBeFocused();

      await page.getByRole('button', { name: 'Disappearing trigger' }).click();
      await expect(page.getByTestId('content')).toBeVisible();

      await page.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByTestId('content')).toHaveCount(0);
      await expect(fallback).toBeFocused();
    });
  });

  touchTest('dismisses a keyboard-reopened popup on a virtual outside click after a touch session', async ({ touchPage: page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-detached', { case: 'touch-session' });
    const trigger = page.getByRole('button', { name: 'Trigger' });

    await trigger.click();
    await expect(page.getByTestId('popup')).toBeVisible();
    await page.getByTestId('popup').tap();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popup')).toHaveCount(0);

    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('popup')).toBeVisible();

    // A virtual click (assistive technology's, or element.click()) has no pointer events, so no pointerdown replaces the
    // touch session's pointer type. Playwright has no real input that makes one, so it is dispatched as Base UI fires it.
    await page.getByRole('button', { name: 'Outside' }).dispatchEvent('click', { detail: 0 });
    await expect(page.getByTestId('popup')).toHaveCount(0);
  });
});

// PopoverPopupTransitionState.test.tsx (POP-ANI-02, EVT-07, KEY-02): Base UI tracks the popup's (open, transitionStatus)
// from its render prop; the port renders them as data-open and data-starting-style/data-ending-style, recorded on every
// change and deduplicated as Base UI's onState does.
test.describe('Popover popup transition state', () => {
  test('starts each opening once when the popup is kept mounted', async ({ page, mode }) => {
    // Issue 153: the recorder observes from the page's first script on, so its observer always runs before the
    // `transitions` module's, which the popup's handle creates at its attach. A recorder added after the fixture was ready
    // ran first only when that attach landed after it (on Server under latency: 10 of 12 runs with 75 ms each way). On
    // Server the module writes the status from its own observer of the batch that opened the popup (TRN-STA-03; the
    // `update` follows a round trip later), in the same microtask checkpoint, before anything can paint. So each record
    // is read in a microtask queued after the checkpoint's observers, as the frame that follows sees the element.
    await page.addInitScript(() => {
      const states: { open: boolean; transitionStatus: string | undefined }[] = [];
      (window as unknown as { popupStates: typeof states }).popupStates = states;
      const record = (popup: Element) => {
        const state = {
          open: popup.hasAttribute('data-open'),
          transitionStatus: popup.hasAttribute('data-starting-style') ? 'starting' : popup.hasAttribute('data-ending-style') ? 'ending' : undefined,
        };
        const previous = states.at(-1);
        if (previous?.open !== state.open || previous?.transitionStatus !== state.transitionStatus) {
          states.push(state);
        }
      };
      new MutationObserver((records) => {
        for (const entry of records) {
          if ((entry.target as Element).getAttribute('data-testid') === 'popover-popup') {
            const popup = entry.target as Element;
            queueMicrotask(() => record(popup));
          }
        }
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-open', 'data-closed', 'data-starting-style', 'data-ending-style'] });
    });
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { keepMounted: true, popupClass: 'transition-state', animations: 1 });
    const states = () => page.evaluate(() => (window as unknown as { popupStates: { open: boolean; transitionStatus?: string }[] }).popupStates);
    const clearStates = () => page.evaluate(() => {
      (window as unknown as { popupStates: unknown[] }).popupStates.length = 0;
    });
    const trigger = page.getByTestId('trigger');
    const popup = page.getByTestId('popover-popup');

    // The transition outlasts every phase, so each phase is finished explicitly instead of waited out.
    const finishPhase = async (completesBefore: number) => {
      await expect.poll(() => popup.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
      expect(await openChangeCompletes(fixture)).toHaveLength(completesBefore);
      await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
    };

    const openPopover = async () => {
      await clearStates();
      const before = (await openChangeCompletes(fixture)).length;
      await trigger.click();
      await expect(popup).toBeVisible();
      await finishPhase(before);
      await expect.poll(async () => (await openChangeCompletes(fixture)).slice(before)).toEqual(['true']);
      expect((await states()).filter((state) => state.open)).toEqual([
        { open: true, transitionStatus: 'starting' },
        { open: true },
      ]);
    };

    await openPopover();
    const popupHandle = await popup.elementHandle();

    const before = (await openChangeCompletes(fixture)).length;
    await page.keyboard.press('Escape');
    await finishPhase(before);
    await expect.poll(async () => (await openChangeCompletes(fixture)).slice(before)).toEqual(['false']);
    // keepMounted retains the element, so the next opening reuses it.
    expect(await popupHandle!.evaluate((element) => element.isConnected)).toBe(true);

    await openPopover();
    expect(await popupHandle!.evaluate((element) => element === document.querySelector('[data-testid="popover-popup"]'))).toBe(true);
  });

  // D11 (TRN-STA-03; ADR 04 Amendments 2026-10-21, the handover for a newly rendered element): a popup that is not kept
  // mounted is a new element at each opening, whose `transitions` handle attaches only after the portal's move, so its
  // first render must already carry data-starting-style. Base UI's title with keepMounted off.
  test('port: starts each opening once when the popup is not kept mounted', async ({ page, mode }) => {
    const recorder = await recordTransitionStates(page, 'popover-popup');
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', { popupClass: 'transition-state', animations: 1 });
    const trigger = page.getByTestId('trigger');
    const popup = page.getByTestId('popover-popup');

    // The transition outlasts every phase, so each phase is finished explicitly instead of waited out.
    const finishPhase = async (completesBefore: number) => {
      await expect.poll(() => popup.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
      expect(await openChangeCompletes(fixture)).toHaveLength(completesBefore);
      await popup.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
    };

    const openPopover = async () => {
      await recorder.clear();
      const before = (await openChangeCompletes(fixture)).length;
      await trigger.click();
      await expect(popup).toBeVisible();
      await finishPhase(before);
      await expect.poll(async () => (await openChangeCompletes(fixture)).slice(before)).toEqual(['true']);
      expect((await recorder.states()).filter((state) => state.open)).toEqual([
        { open: true, transitionStatus: 'starting' },
        { open: true },
      ]);
    };

    await openPopover();

    const before = (await openChangeCompletes(fixture)).length;
    await page.keyboard.press('Escape');
    await finishPhase(before);
    await expect.poll(async () => (await openChangeCompletes(fixture)).slice(before)).toEqual(['false']);
    // Not kept mounted: the element leaves the document, and the next opening renders a new one.
    await expect(popup).toHaveCount(0);

    await openPopover();
  });
});

// PopoverPositioner.test.tsx's own titles (POP-POS-04/05) on `popover-positioner`.
test.describe('<Popover.Positioner /> anchoring', () => {
  for (const keepMounted of [false, true]) {
    test(`remains anchored if keepMounted=${keepMounted}`, async ({ page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, 'popover-positioner', { case: 'anchored', keepMounted });
      const positioner = page.getByTestId('positioner');
      const rect = () => positioner.evaluate((element) => {
        const { x, y } = element.getBoundingClientRect();
        return { x, y };
      });

      await expect.poll(rect).toEqual({ x: 5, y: 100 });

      await pressControl(fixture.locator('[data-move]'));

      await expect.poll(rect).not.toEqual({ x: 5, y: 100 });
      expect(await rect()).toEqual({ x: 5, y: 200 });
    });
  }

  test('observes a custom anchor for keepMounted auto-updates', async ({ page, mode }) => {
    // Base UI swaps in a ResizeObserver that records what it observes; this one also observes it.
    await page.addInitScript(() => {
      const Original = window.ResizeObserver;
      const observed: Element[] = [];
      (window as unknown as { observedElements: Element[] }).observedElements = observed;
      window.ResizeObserver = class extends Original {
        override observe(target: Element, options?: ResizeObserverOptions): void {
          observed.push(target);
          super.observe(target, options);
        }
      };
    });
    await gotoPopupFixture(page, mode, 'popover-positioner', { case: 'custom-anchor' });

    await expect.poll(() => page.evaluate(() => (window as unknown as { observedElements: Element[] }).observedElements
      .includes(document.querySelector('[data-testid="custom-anchor"]')!))).toBe(true);
  });

  test('does not follow the anchor when its ancestor scrolls', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-positioner', { case: 'ancestor-scroll' });
    const y = (testId: string) => page.getByTestId(testId).evaluate((element) => element.getBoundingClientRect().y);
    await expect(page.getByTestId('positioner')).toHaveAttribute('style', /translate/);
    const initialTriggerY = await y('trigger');
    const initialPositionerY = await y('positioner');

    await page.getByTestId('scroller').evaluate(async (element) => {
      element.scrollTop = 20;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });

    expect(await y('trigger')).toBe(initialTriggerY - 20);
    expect(await y('positioner')).toBe(initialPositionerY);
  });
});

// PopoverClose.test.tsx's and PopoverPositioner.test.tsx's titles whose close renders a Tooltip.Trigger through its
// callback (M4 track 6, written at PR 137's re-merge), on `popover-tooltip-close`.
test.describe('<Popover.Close /> rendering a tooltip trigger', () => {
  test('keeps the trigger when closing with a tooltip trigger close button', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-tooltip-close', { case: 'close' });
    await expect(page.getByRole('dialog')).toContainText('Content');

    await page.getByTestId('close').click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await openChanges(fixture)).toEqual(['false:close-press']);
    await expect(fixture).toHaveAttribute('data-close-trigger', 'trigger-1');
  });

  test('remains anchored to the trigger when closing from a tooltip trigger close', async ({ page, mode }) => {
    // Issue 147 (gap 18, settled by the orchestrator 2026-10-29): a retained close keeps its ending phase, so the
    // positioner keeps its size and anchor through the exit.
    await gotoPopupFixture(page, mode, 'popover-tooltip-close', { case: 'anchored' });
    const positioner = page.getByTestId('positioner');
    const rect = () => positioner.evaluate((element) => {
      const { x, y } = element.getBoundingClientRect();
      return { x, y };
    });
    const triggerBottom = await page.locator('#trigger-1').evaluate((element) => element.getBoundingClientRect().bottom);
    await expect.poll(async () => Math.abs((await rect()).y - triggerBottom)).toBeLessThanOrEqual(1);
    const initial = await rect();

    await page.getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

    await expect(page.getByTestId('popup')).toHaveAttribute('data-ending-style');
    const closing = await rect();
    expect(Math.abs(closing.x - initial.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(closing.y - initial.y)).toBeLessThanOrEqual(1);
  });
});

// Issue 147 (POP-ANI-06, TRN-ANI-23; ADR 04 Amendments 2026-10-29, (B1) with issue 148, chosen by the user 2026-10-29): a
// close kept mounted by PreventUnmountOnClose keeps its ending phase until Unmount(). The popup announces it through the
// transitions module's export at the call, ahead of any render of the close, so it holds on Server under the circuit's
// latency, for a close inside the popup's first attach round trip, and for a controlled close whose callback renders the
// new value and then awaits (issue 148).
test.describe('<Popover.Root /> a retained close', () => {
  const expectRetainedUntilUnmount = async (page: Page, fixture: Locator, popup: Locator) => {
    await expect(popup).toHaveAttribute('data-ending-style');
    await settle(fixture);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(popup).toHaveAttribute('data-ending-style');
    await expect(popup).not.toHaveAttribute('hidden');

    await pressControl(fixture.locator('[data-unmount]'));
    await expect(popup).toHaveCount(0);
  };

  for (const latency of [0, 250]) {
    const suffix = latency === 0 ? '' : ', within the first attach round trip under circuit latency on Server';
    test(`port: a close kept mounted by PreventUnmountOnClose keeps data-ending-style until Unmount()${suffix}`, async ({ page, mode }) => {
      if (latency > 0 && mode === 'server') {
        await delayCircuit(page, latency);
      }
      const fixture = await gotoPopupFixture(page, mode, 'popover-root', { retainEveryClose: true });
      const trigger = page.getByTestId('trigger');
      const popup = page.getByTestId('popover-popup');
      await trigger.click();
      await expect(popup).toBeVisible();

      // At once: under latency the popup's transitions attach is still answering.
      await trigger.click();

      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expectRetainedUntilUnmount(page, fixture, popup);
    });

    test(`port: a controlled close whose callback renders and then awaits keeps data-ending-style until Unmount()${latency === 0 ? '' : ', under circuit latency on Server'}`, async ({ page, mode }) => {
      if (latency > 0 && mode === 'server') {
        await delayCircuit(page, latency);
      }
      const fixture = await gotoPopupFixture(page, mode, 'popover-root', { open: false, retainEveryClose: true, awaitInCallback: true });
      const trigger = page.getByTestId('trigger');
      const popup = page.getByTestId('popover-popup');
      await trigger.click();
      await expect(popup).toBeVisible();
      await settle(fixture);

      await trigger.click();

      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expectRetainedUntilUnmount(page, fixture, popup);
    });
  }
});

// Port titles for rows Base UI tests only in its floating modules (POP-DOM-11, DOM-17, KEY-04, PTR-15, ARIA-10).
test.describe('<Popover.Root /> port: floating mechanics on Popover', () => {
  test('port: an open non-modal popover renders the outside guards and the aria-owns owner at the portal\'s position', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', {});
    await page.getByTestId('trigger').click();
    await expect(page.getByRole('dialog')).toBeVisible();

    const portal = await page.evaluate(() => {
      const node = document.querySelector('[data-base-ui-portal]')!;
      const owner = document.querySelector(`[aria-owns="${node.id}"]`);
      const outside = [...document.querySelectorAll('[data-base-ui-focus-guard][data-type="outside"]')];
      return {
        owner: owner !== null && !node.contains(owner),
        ownerRole: owner?.getAttribute('role') ?? null,
        outside: outside.length,
        outsideInNode: outside.some((guard) => node.contains(guard)),
        aroundOwner: outside.every((guard) => guard.parentElement === owner?.parentElement),
      };
    });
    expect(portal).toEqual({ owner: true, ownerRole: null, outside: 2, outsideInNode: false, aroundOwner: true });
  });

  test('port: every focus guard of an open popover is aria-hidden', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', {});
    await page.getByTestId('trigger').click();
    await expect(page.getByRole('dialog')).toBeVisible();

    const guards = await page.evaluate(() => [...document.querySelectorAll('[data-base-ui-focus-guard]')].map((guard) => guard.getAttribute('aria-hidden')));
    expect(guards.length).toBeGreaterThanOrEqual(4);
    expect(guards.every((value) => value === 'true')).toBe(true);
  });

  test('port: a right press neither toggles the popover nor counts as an outside press inside it', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', {});
    const trigger = page.getByTestId('trigger');

    await trigger.click({ button: 'right' });
    await settle(fixture);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await trigger.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByTestId('popover-popup').click({ button: 'right' });
    await settle(fixture);
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('port: Escape closes one nesting level at a time', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-nested', { case: 'press' });
    await expect(page.getByTestId('parent-popup')).toBeVisible();
    await expect(fixture).toHaveAttribute('data-child-attached', 'true');
    await page.getByRole('button', { name: 'Child', exact: true }).click();
    await expect(page.getByTestId('child-popup')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('child-popup')).toHaveCount(0);
    await settle(fixture);
    await expect(page.getByTestId('parent-popup')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('parent-popup')).toHaveCount(0);
  });

  test('port: a kept-mounted positioner takes pointer-events none while closed, and drops it when opened', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', { keepMounted: true });
    const positioner = page.getByTestId('positioner');
    const pointerEvents = () => positioner.evaluate((element) => (element as HTMLElement).style.pointerEvents);

    await page.getByTestId('trigger').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect.poll(pointerEvents).not.toBe('none');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('popover-popup')).toBeHidden();
    await expect.poll(pointerEvents).toBe('none');
  });

  test('port: the popup carries the positioner\'s data-side and data-align', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-root', {});
    await page.getByTestId('trigger').click();
    const positioner = page.getByTestId('positioner');
    const popup = page.getByTestId('popover-popup');
    await expect(positioner).toHaveAttribute('data-side', /.+/);

    await expect(popup).toHaveAttribute('data-side', (await positioner.getAttribute('data-side'))!);
    await expect(popup).toHaveAttribute('data-align', (await positioner.getAttribute('data-align'))!);
  });

  test('port: the positioner is marked anchor-hidden once its anchor scrolls out of view', async ({ page, mode }) => {
    await gotoPopupFixture(page, mode, 'popover-positioner', { case: 'anchor-hidden' });
    const positioner = page.getByTestId('positioner');
    await expect(positioner).toHaveAttribute('style', /translate/);
    await expect(positioner).not.toHaveAttribute('data-anchor-hidden');

    await page.getByTestId('scroller').evaluate((element) => {
      element.scrollTop = 120;
    });

    await expect(positioner).toHaveAttribute('data-anchor-hidden', '');
  });
});

// Gap 17 (M4 track 5; ADR 04 Amendments 2026-10-29): a popover that closes while a part's first attach is in flight
// (Escape right after the open) unmounts the element the attach names, and the module throws "no element for the
// reference"; TwinBase yields a no-op handle for an attach whose twin was disposed in flight, so no renderer exception is
// logged and Blazor's error UI stays hidden.
test.describe('<Popover.Root /> a close during the first attach', () => {
  test('port: a popover closed right after it opens raises no renderer error', async ({ page, mode }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', {});
    const trigger = page.getByTestId('trigger');

    for (let round = 0; round < 5; round += 1) {
      await trigger.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await settle(fixture);

    expect(errors.filter((text) => text.includes('Unhandled exception'))).toEqual([]);
    await expect(page.locator('#blazor-error-ui')).toBeHidden();
  });
});

// The cross-family floating tree (ADR 04 Amendments 2026-11-03 (5), chosen by the user 2026-11-03; M5 track 2): a dialog
// nested in a popover's popup is the popover's child in the tree, so a press inside the dialog's popup is not outside the
// popover (FLT-DIS-08's tree check).
test.describe('a dialog nested in a popover', () => {
  test('port: a press inside the nested dialog\'s popup leaves the enclosing popover open', async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'popover-dialog-nested');
    await expect(page.getByTestId('dialog-popup')).toBeVisible();
    await expect(page.getByTestId('popover-popup')).toBeVisible();

    // A real press at the button, with no actionability wait: on a popover that dismisses it, the press removes the button.
    const box = (await page.getByTestId('dialog-inside').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await settle(fixture);

    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await expect(page.getByTestId('dialog-popup')).toBeVisible();
    await expect(fixture).toHaveAttribute('data-popover-changes', '');
    await expect(fixture).toHaveAttribute('data-dialog-changes', '');
  });
});

// PopoverRoot.test.tsx's nested Menu and Combobox titles (M6 track 11): "nested menu interactions" on `popover-nested-menu`
// (issue 263; a TestPopover in an open `<dialog>` that both portals share as their container), and the nested-combobox
// titles of "with the popup following immediately the only trigger" and "nested popup interactions" on
// `popover-nested-combobox` (issue 264), once per trigger layout as Base UI's describe.for runs them. A nested part
// renders once the popover's popup does: the titles wait for the fixture's `data-child-attached` before pressing it.
for (const [variant, name] of [['contained', 'contained triggers'], ['detached', 'detached triggers'], ['multiple', 'multiple detached triggers']] as const) {
  test.describe(`<Popover.Root /> when using ${name}`, () => {
    test.describe('nested menu interactions', () => {
      // POP-API-20, POP-KEY-01, POP-EDGE-11
      test('keeps the popover open when a nested menu opens via Enter using a shared container', { tag: '@coverage' }, async ({ page, mode }) => {
        const fixture = await gotoPopupFixture(page, mode, 'popover-nested-menu', { variant });
        const popoverTrigger = page.getByRole('button', { name: 'Toggle', exact: true });

        await popoverTrigger.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        await expect(fixture).toHaveAttribute('data-child-attached', 'true');

        const nestedTrigger = page.getByRole('button', { name: 'Open nested' });
        await nestedTrigger.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('menu-popup')).toBeVisible();

        await settle(fixture);
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        expect(await openChanges(fixture)).toEqual(['true:trigger-press']);
      });

      // POP-API-20, POP-DIS-04, POP-EDGE-11
      test('keeps the popover open when a nested menu opens via pointer using a shared container', { tag: '@coverage' }, async ({ page, mode }) => {
        const fixture = await gotoPopupFixture(page, mode, 'popover-nested-menu', { variant, item: true });

        await page.getByRole('button', { name: 'Toggle', exact: true }).click();
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        await expect(fixture).toHaveAttribute('data-child-attached', 'true');

        await page.getByRole('button', { name: 'Open nested' }).click();
        await expect(page.getByTestId('menu-popup')).toBeVisible();

        await page.getByText('Item', { exact: true }).click();

        await settle(fixture);
        await expect(page.getByTestId('popover-popup')).toBeVisible();
        expect(await openChanges(fixture)).toEqual(['true:trigger-press']);
      });
    });

    test.describe('with the popup following immediately the only trigger', () => {
      // POP-DOM-25, POP-KEY-07, POP-FOC-13
      test('closes a nested combobox popup when tabbing out of the popover', { tag: '@coverage' }, async ({ page, mode }) => {
        // Red on Server under latency from 2026-11-19 until issue 326 (2026-11-26): the Tab left the Combobox input before the
        // nested popup's focus-manager handle attached; issue 247's input note (PR 359) closes it now.
        const fixture = await gotoPopupFixture(page, mode, 'popover-nested-combobox', { variant, afterTrigger: true });
        await expect(fixture).toHaveAttribute('data-child-attached', 'true');
        const comboboxInput = page.getByTestId('combobox-input');
        await expect(comboboxInput).toBeFocused();

        await comboboxInput.click();
        await expect(page.getByRole('listbox')).toBeVisible();

        await page.keyboard.press('Tab');

        await expect(page.getByTestId('focus-target')).toBeFocused();
        await expect(page.getByTestId('popover-popup')).toHaveAttribute('data-closed', '');
        await expect(page.getByRole('listbox')).toHaveCount(0);
      });

      // POP-ARIA-09, POP-KEY-06, POP-FOC-13
      test('closes a nested combobox popup when tabbing backward to the trigger', { tag: '@coverage' }, async ({ page, mode }) => {
        // Red on Server under latency from 2026-11-19 until issue 326 (2026-11-26): the Tab left the Combobox input before the
        // nested popup's focus-manager handle attached; issue 247's input note (PR 359) closes it now.
        const fixture = await gotoPopupFixture(page, mode, 'popover-nested-combobox', { variant });
        await expect(fixture).toHaveAttribute('data-child-attached', 'true');
        const comboboxInput = page.getByTestId('combobox-input');
        await expect(comboboxInput).toBeFocused();

        await comboboxInput.click();
        await expect(page.getByRole('listbox')).toBeVisible();

        const trigger = page.getByTestId('trigger');
        await expect(trigger).not.toHaveAttribute('aria-hidden', 'true');

        await page.keyboard.press('Shift+Tab');

        await expect(trigger).toBeFocused();
        await expect(page.getByRole('listbox')).toHaveCount(0);
      });
    });
  });

  test.describe(`<Popover.Root /> when using ${name}, on touch`, () => {
    // POP-DIS-04. Base UI's synthetic touchstart, touchmove and touchend on the combobox popup are a real CDP touch drag.
    testWithTouch('should not close popover when scrolling nested popup on touch', { tag: '@coverage' }, async ({ touchPage: page, mode }) => {
      const fixture = await gotoPopupFixture(page, mode, 'popover-nested-combobox', { variant, case: 'scroll' });
      await expect(fixture).toHaveAttribute('data-child-attached', 'true');
      await expect(page.getByTestId('popover-popup')).toBeVisible();
      const comboboxPopup = page.getByTestId('combobox-popup');
      await expect(comboboxPopup).toBeVisible();
      // Before its place is known the popup stands transparent in the page's corner, and a touch there is one outside.
      await waitForPositioned(page.getByTestId('popover-popup').locator('xpath=..'));
      await waitForPositioned(comboboxPopup.locator('xpath=..'));
      const start = await pointOf(comboboxPopup);

      await touchDrag(page, [[start, { x: start.x, y: start.y - 50 }]], { steps: 5 });

      await settle(fixture);
      await expect(page.getByTestId('popover-popup')).toBeVisible();
      await expect(comboboxPopup).toBeVisible();
      expect(await openChanges(fixture)).toEqual([]);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The effective open state (ADR 04 Amendments 2026-12-01; audit 2026-12-01, composite F1): on Server a press's request
// reaches C# a round trip before its commit comes back. Base UI's next press reads the state the first press set
// (useClick.ts:94-122), so a double click inside the round trip toggles twice.
// ---------------------------------------------------------------------------------------------------------------------

// On WebAssembly each press is decided inside its click, so the base toggles twice as well: those runs are coverage
// (ADR 11 Amendments 2026-12-01, `@coverage-wasm`).
test.describe('<Popover.Trigger /> presses inside the round trip', () => {
  test('port: a double click on the trigger of a closed popover opens and closes it, under circuit latency on Server', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', {});
    const trigger = page.getByTestId('trigger');

    await trigger.dblclick();
    await settle(fixture);

    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:trigger-press']);
  });

  test('port: a double click on the trigger of an open popover closes and reopens it, under circuit latency on Server', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    const fixture = await gotoPopupFixture(page, mode, 'popover-root', {});
    const trigger = page.getByTestId('trigger');
    await trigger.click();
    await expect(page.getByTestId('popover-popup')).toBeVisible();
    await settle(fixture);

    await trigger.dblclick();
    await settle(fixture);

    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await openChanges(fixture)).toEqual(['true:trigger-press', 'false:trigger-press', 'true:trigger-press']);
  });
});

// DLG-KEY-04, FLT-KEY-02 (2026-12-02; ADR 04 Amendments 2026-12-02): Escape pressed twice in a row closes the nested popup,
// then its parent. On Server the second Escape comes inside the round trip of the first one's close: the parent's
// dismissal must not wait for C# to stop counting the nested popup (suites/nestedEscape.ts). WebAssembly closes the nested
// popup inside the first keydown, so its run guards the same flow (`@coverage-wasm`).
test.describe('Escape twice over a nested popup', () => {
  test('port: Escape pressed twice, 20 ms apart, closes the popover nested in a dialog and then the dialog (75 ms one way on Server)', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    await expectEscapeTwiceClosesBoth(page, mode, 'dialog', 'popover');
  });
});
