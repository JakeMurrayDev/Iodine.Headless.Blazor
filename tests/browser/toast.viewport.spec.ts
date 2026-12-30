import { test, expect, advanceTime, delayCircuit, testWithTouch, touchDrag, type Page } from './helpers';
import type { Locator } from '@playwright/test';
import { addToast, centreOf, openToast, recorded } from './toast.helpers';

// Toast.Viewport's [L4] rows and the re-tagged hover rows (docs/components/toast.md §6.1, §6.2, §6.3; issue 280, M6 track
// 9b): F6, the guards, Tab and Shift+Tab, the focus hand-off, hover, touch and the timers, on the `toast-basic` fixture.
// Titles are Base UI's from ToastViewport.test.tsx; the jsdom-only titles run here with real focus (the brief's
// Deliverable 7). The timers are C#'s, moved by `advanceTime` (never `page.clock`). Base UI's `fireEvent.mouseEnter` and
// `mouseLeave` are the real mouse; its `fireEvent.focus(guard, { relatedTarget: viewport })` is a real Tab from the
// focused viewport, and its `fireEvent.pointerDown(..., { pointerType: 'touch' })` real CDP touch.

/** Whether the toast with the id is still in the list; a sync round trip first, so C#'s timers have been applied. */
async function present(page: Page, fixture: Locator, id = 't1'): Promise<boolean> {
  const sync = Number(await fixture.getAttribute('data-sync'));
  await page.locator('[data-sync-button]').dispatchEvent('click');
  await expect(fixture).toHaveAttribute('data-sync', String(sync + 1));
  return (await page.locator(`[data-toast-id="${id}"]`).count()) === 1;
}

async function hover(page: Page, locator: Locator): Promise<void> {
  const { x, y } = await centreOf(locator);
  await page.mouse.move(x, y, { steps: 2 });
}

async function leave(page: Page): Promise<void> {
  await page.mouse.move(2, 2, { steps: 2 });
}

test.describe('Toast.Viewport', () => {
  test('sets the measured frontmost toast height CSS variable', async ({ page, mode }) => {
    await openToast(page, mode);
    const root = await addToast(page);

    const height = await root.getAttribute('data-height');
    await expect(page.getByTestId('viewport')).toHaveCSS('--toast-frontmost-height', `${height}px`);
  });

  test('gets focused when F6 is pressed', async ({ page, mode }) => {
    await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');

    await expect(page.getByTestId('viewport')).toBeFocused();
  });

  test('focuses first toast upon tab after viewport is focused', async ({ page, mode }) => {
    await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await page.keyboard.press('Tab');

    await expect(page.getByTestId('root')).toBeFocused();
  });

  test('returns focus to previous element when pressing shift+Tab on first toast', async ({ page, mode }) => {
    await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('root')).toBeFocused();
    await page.keyboard.press('Shift+Tab');

    await expect(page.getByTestId('add')).toBeFocused();
  });

  test('returns focus to previous element when pressing shift+Tab on last toast', async ({ page, mode }) => {
    await openToast(page, mode);
    await addToast(page);
    await addToast(page);

    await page.keyboard.press('F6');
    await page.keyboard.press('Tab'); // first toast
    await expect(page.locator('[data-toast-id="t2"]')).toBeFocused();
    await page.keyboard.press('Tab'); // first toast close button
    await page.keyboard.press('Tab'); // first toast action button
    await page.keyboard.press('Tab'); // last toast
    await expect(page.locator('[data-toast-id="t1"]')).toBeFocused();
    await page.keyboard.press('Tab'); // last toast close button
    await page.keyboard.press('Tab'); // last toast action button
    await page.keyboard.press('Tab');

    await expect(page.getByTestId('add')).toBeFocused();
  });

  // Audit F2 (2026-12-01): Base UI renders the guards in F6's own state update; the port's module makes them tabbable in
  // its F6 handler, so a Tab and a Shift+Tab pressed before the server has answered the `f6` report meet them. Before, C#
  // rendered the guards a round trip after F6 and the issue 318 fix waited for them; under 150 ms of one-way delay the
  // Shift+Tab left the first toast for the element before the viewport.
  test('port: Tab and Shift+Tab right after F6 meet the focus guards, with no wait for the server', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    if (mode === 'server') {
      await delayCircuit(page, 150);
    }
    await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');

    await expect(page.getByTestId('add')).toBeFocused();
  });

  // Audit F8 (2026-12-01): the previous focus is the viewport module's, so a viewport created again under the same provider
  // has none; its guards stay out of the tab order until its own F6, and a Tab from the page never stops on a hidden guard.
  test('port: a viewport created again after F6 keeps its focus guards out of the tab order', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);
    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('f6');

    // The viewport created again is rendered (its generation), with its guards.
    await page.getByTestId('remount-viewport').click();
    await expect(page.getByTestId('viewport')).toHaveAttribute('data-generation', '1');
    await expect(page.locator('[data-base-ui-focus-guard]')).toHaveCount(3);
    await page.locator('[data-sync-button]').focus();
    await page.keyboard.press('Tab');

    await expect(page.getByTestId('root')).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-base-ui-focus-guard'))).toBe(false);
  });

  test('port: a real hover expands the stack and pauses the timers, and leaving collapses and resumes them', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');

    await hover(page, root);
    await expect(viewport).toHaveAttribute('data-expanded', '');
    await expect(root).toHaveAttribute('data-expanded', '');
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);

    await leave(page);
    await expect(viewport).not.toHaveAttribute('data-expanded');
    await advanceTime(page, fixture, 4999);
    expect(await present(page, fixture)).toBe(true);
    await advanceTime(page, fixture, 2);
    expect(await present(page, fixture)).toBe(false);
    expect(await recorded(fixture, 'data-reports')).toEqual(expect.arrayContaining(['enter', 'leave']));
  });

  test('pauses timers when the viewport is focused', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('f6');
    await advanceTime(page, fixture, 5001);

    expect(await present(page, fixture)).toBe(true);
  });

  test('restores focus and resumes timers on shift+Tab out of the focused viewport', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);
    const button = page.getByTestId('add');

    await page.keyboard.press('F6');
    const viewport = page.getByTestId('viewport');
    await expect(viewport).toBeFocused();
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('f6');
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);

    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('blur');
    await advanceTime(page, fixture, 5001);

    expect(await present(page, fixture)).toBe(false);
  });

  test('keeps timers paused when shift+Tab returns focus inside the viewport', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);
    // Pressing F6 from a control inside the toast makes the restore target itself live inside the viewport.
    const close = page.getByLabel('close-press');
    await close.focus();

    await page.keyboard.press('F6');
    const viewport = page.getByTestId('viewport');
    await expect(viewport).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await advanceTime(page, fixture, 5001);

    // Focus never left the viewport, so the toast must stay put.
    expect(await present(page, fixture)).toBe(true);
  });

  // TST-PTR-02, TST-FOC-05, TST-FOC-06 (ToastViewport.test.tsx:517-564, `it.each(['hovering', 'focused'])`): with the
  // viewport both hovered and focus-visibly focused, ending one interaction keeps the timers paused while the other holds,
  // and ending the second resumes them with the time that was left (4 s of 5 after 1 s ran). Base UI's `action.focus()`
  // after F6 is focus-visible in the real browser too, and its `fireEvent.mouseEnter`/`mouseLeave` are the real mouse.
  for (const remaining of ['hovering', 'focused'] as const) {
    test(`keeps timers paused while still ${remaining} after the other interaction ends`, { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await openToast(page, mode);
      const add = page.getByTestId('add');
      await add.focus();
      const root = await addToast(page);
      await advanceTime(page, fixture, 1000);

      await page.keyboard.press('F6');
      await expect(page.getByTestId('viewport')).toBeFocused();
      await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('f6');
      const action = page.getByRole('button', { name: 'action' });
      await action.focus();
      await expect(action).toBeFocused();
      await hover(page, root);
      await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('enter');

      if (remaining === 'hovering') {
        await add.focus();
        await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('blur');
      } else {
        await leave(page);
        await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('leave');
      }
      await expect(remaining === 'hovering' ? add : action).toBeFocused();

      await advanceTime(page, fixture, 5001);
      expect(await present(page, fixture)).toBe(true);

      if (remaining === 'hovering') {
        await leave(page);
        await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('leave');
      } else {
        await add.focus();
        await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('blur');
      }
      await expect(add).toBeFocused();

      await advanceTime(page, fixture, 3999);
      expect(await present(page, fixture)).toBe(true);
      await advanceTime(page, fixture, 2);
      expect(await present(page, fixture)).toBe(false);
    });
  }

  test('keeps the viewport focused when Tab is pressed without shift', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    await page.keyboard.press('Tab');

    // Forward Tab moves into the toasts, so the viewport must not hand focus back.
    await expect(page.getByTestId('root')).toBeFocused();
    await expect(page.getByTestId('add')).not.toBeFocused();
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);
  });

  test('ignores a mouse pointerdown outside the viewport', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    const root = await addToast(page);

    await hover(page, root);
    await expect(page.getByTestId('viewport')).toHaveAttribute('data-expanded', '');
    // Only touch activity ends the paused interaction; a mouse press outside is followed by a `mouseleave`, which handles
    // the collapse instead. The press is a real one, through CDP, with the pointer still over the toast.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 2, y: 2, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 2, y: 2, button: 'left', clickCount: 1 });
    await hover(page, root);

    await expect(page.getByTestId('viewport')).toHaveAttribute('data-expanded', '');
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);
    expect(await recorded(fixture, 'data-reports')).not.toContain('touch-outside');
  });

  test('resumes timers when the viewport is blurred', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);

    await page.keyboard.press('F6');
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('f6');
    await advanceTime(page, fixture, 5001);
    await page.getByTestId('add').focus();
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('blur');
    await advanceTime(page, fixture, 5001);

    expect(await present(page, fixture)).toBe(false);
  });

  // DP7 of the Toast track (chosen by the user 2026-11-19), (a) probed first: in headless Chromium a second page brought to
  // the front fires no `blur` or `focus` on the fixture's window and `document.hasFocus()` stays true on both pages (probe of
  // 2026-11-19, both modes). So (b): the window's own events are dispatched in the page, the dated ADR 06 §1 exception beside
  // the in-page `TouchEvent` one; Base UI's titles call the captured listeners with a `composedPath` of `[window]`, which is
  // what a window-targeted event gives.
  test('resumes timers when the window regains focus', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    await addToast(page);

    await advanceTime(page, fixture, 1000);
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('window-blur');
    await advanceTime(page, fixture, 5000);
    expect(await present(page, fixture)).toBe(true);

    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('window-focused');
    await advanceTime(page, fixture, 3999);
    expect(await present(page, fixture)).toBe(true);
    await advanceTime(page, fixture, 2);
    expect(await present(page, fixture)).toBe(false);
  });

  test('keeps timers paused on mouseleave while the window is blurred', async ({ page, mode }) => {
    const fixture = await openToast(page, mode);
    const root = await addToast(page);

    // Hovering pauses the timer.
    await hover(page, root);
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('enter');
    await advanceTime(page, fixture, 1000);
    // The window loses focus while still hovering.
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('window-blur');
    // Leaving with the pointer must not resume the timer while the window is blurred, otherwise the toast could expire
    // off-screen.
    await leave(page);
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('leave');
    await advanceTime(page, fixture, 10000);
    expect(await present(page, fixture)).toBe(true);
  });

  // TST-STR-13, TST-EDGE-08 (ToastViewport.test.tsx:39): a Viewport portaled into a same-origin iframe binds its global
  // listeners to the iframe's window and document, once per cycle. DP8 of the Toast track (2026-11-19) kept the clauses open
  // because Blazor revives element references only against the host document; issue 316 (design point 5 (a), chosen by the
  // user 2026-11-26, ADR 04 Amendments 2026-11-26) registers the frame's document for the lookups. The fixture's script makes
  // the iframe and records its listener calls; Base UI's `ReactDOM.createPortal` is the ToastPortal's `Container`. C# event
  // handlers do not fire inside the iframe (the ADR's deviation), so the controls stay in the host document.
  test('rebinds owner-document listeners once across empty store cycles', async ({ page, mode }) => {
    const fixture = await openToast(page, mode, { iframe: 'true' }, 'toast-portal');
    await expect(fixture).toHaveAttribute('data-iframe-attached', 'true');
    const frame = page.frameLocator('[data-testid="toast-iframe"]');
    const calls = (key: string) =>
      page.evaluate((call) => (globalThis as unknown as { iodineFixtureDom: { iframeListenerCalls: string[] } }).iodineFixtureDom.iframeListenerCalls.filter((entry) => entry === call).length, key);

    await page.getByTestId('add').click();
    await expect(frame.locator('[data-testid="root"]')).toHaveCount(1);
    await expect.poll(() => calls('+window:keydown')).toBe(1);
    expect(await calls('+window:blur')).toBe(1);
    expect(await calls('+window:focus')).toBe(1);
    expect(await calls('+document:pointerdown')).toBe(1);
    // F6 on the iframe's window focuses the viewport in the iframe's document.
    await page.locator('[data-testid="toast-iframe"]').evaluate((iframe) => {
      const frameWindow = (iframe as HTMLIFrameElement).contentWindow as Window & typeof globalThis;
      frameWindow.dispatchEvent(new frameWindow.KeyboardEvent('keydown', { key: 'F6' }));
    });
    await expect.poll(() =>
      page.locator('[data-testid="toast-iframe"]').evaluate((iframe) => (iframe as HTMLIFrameElement).contentDocument!.activeElement?.getAttribute('data-testid') ?? null)).toBe('viewport');

    await page.getByTestId('close-all').click();
    await expect(frame.locator('[data-testid="root"]')).toHaveCount(0);
    await expect.poll(() => calls('-window:keydown')).toBe(1);
    expect(await calls('-window:blur')).toBe(1);
    expect(await calls('-window:focus')).toBe(1);
    expect(await calls('-document:pointerdown')).toBe(1);

    await page.getByTestId('add').click();
    await expect(frame.locator('[data-testid="root"]')).toHaveCount(1);
    await expect.poll(() => calls('+window:keydown')).toBe(2);
    expect(await calls('+window:blur')).toBe(2);
    expect(await calls('+window:focus')).toBe(2);
    expect(await calls('+document:pointerdown')).toBe(2);
  });

  test('port: binds the window and document listeners while toasts exist, once per cycle', async ({ page, mode }) => {
    await page.addInitScript(() => {
      const calls: string[] = [];
      (window as unknown as { listenerCalls: string[] }).listenerCalls = calls;
      for (const [target, name] of [[window, 'window'], [document, 'document']] as const) {
        const add = target.addEventListener.bind(target);
        const remove = target.removeEventListener.bind(target);
        target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
          calls.push(`+${name}:${type}`);
          add(type, listener, options);
        };
        target.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
          calls.push(`-${name}:${type}`);
          remove(type, listener, options);
        };
      }
    });
    const fixture = await openToast(page, mode);
    const calls = async (sign: '+' | '-', key: string) =>
      (await page.evaluate(() => (window as unknown as { listenerCalls: string[] }).listenerCalls)).filter((call) => call === `${sign}${key}`).length;
    const baseline = await calls('+', 'window:keydown');

    // While the list is empty, F6 does nothing.
    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).not.toBeFocused();

    await addToast(page);
    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    expect(await calls('+', 'window:keydown')).toBe(baseline + 1);
    expect(await calls('+', 'window:blur')).toBeGreaterThanOrEqual(1);
    expect(await calls('+', 'document:pointerdown')).toBeGreaterThanOrEqual(1);

    await page.locator('[data-testid="close-all"]').dispatchEvent('click');
    await expect(page.locator('[data-toast-id]')).toHaveCount(0);
    await expect.poll(() => calls('-', 'window:keydown')).toBeGreaterThanOrEqual(1);
    await page.getByTestId('add').focus();
    await page.keyboard.press('F6');
    await expect(page.getByTestId('add')).toBeFocused();

    await addToast(page);
    await expect.poll(() => calls('+', 'window:keydown')).toBe(baseline + 2);
    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    expect(await recorded(fixture, 'data-reports')).toEqual(expect.arrayContaining(['f6']));
  });

  // TST §16 Q3, answered by track 11's real-browser probe of Base UI (5 of 5): with the previous focus before the viewport,
  // the outer guard sends a forward Tab from it straight back, so the viewport is reachable only by F6. Replicated under the
  // M6 plan's decision 23 (a) (chosen by the user 2026-11-18).
  test('port: a forward Tab from a previous focus before the viewport bounces back to it (TST §16 Q3)', async ({ page, mode }) => {
    await openToast(page, mode, { before: '1' });
    const button = page.getByTestId('add');
    await addToast(page);

    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(page.getByTestId('root')).not.toBeFocused();
  });

  // DP4 (a) of the Toast track (chosen by the user 2026-11-19), useToastManager.test.tsx's "high priority toasts in dialogs
  // have correct accessibility structure" with real focus management: the modal dialog marks the outside, and the viewport
  // (a polite live region) and the alert region stay reachable (TST-EDGE-12, TST-A11Y-01).
  test('high priority toasts in dialogs have correct accessibility structure', async ({ page, mode }) => {
    await openToast(page, mode, {}, 'toast-dialog');
    await expect(page.getByTestId('dialog')).toBeVisible();
    // The dialog's focus script comes after the dialog shows, and marks what is there then, as Base UI's effect does.
    await expect(page.locator('main')).toHaveAttribute('data-base-ui-inert', '');

    await page.getByTestId('add').click();

    const toastRoot = page.getByTestId('toast-root');
    await expect(toastRoot).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('High priority toast');
    await expect(page.getByRole('region', { name: 'Notifications' })).toBeAttached();
    expect(await page.getByTestId('viewport').evaluate((element) => element.closest('[aria-hidden="true"], [inert]') === null)).toBe(true);
  });

  // TST-STR-09, TST-DOM-20, TST-API-17 (the L4 clause, the container append): the lite portal's node is appended to the
  // body, carries a generated id and `data-base-ui-portal`, and the viewport and its module work inside it.
  test('port: the portal appends its node to the body, and the viewport works inside it', async ({ page, mode }) => {
    await openToast(page, mode, {}, 'toast-portal');
    const portal = page.getByTestId('portal');

    expect(await portal.evaluate((element) => element.parentElement === document.body)).toBe(true);
    await expect(portal).toHaveAttribute('data-base-ui-portal', '');
    await expect(portal).toHaveAttribute('id', /.+/);
    await expect(portal).toHaveClass('toast-portal');
    await addToast(page);
    await expect(portal.locator('[data-toast-id="t1"]')).toBeAttached();
    await page.keyboard.press('F6');
    await expect(page.getByTestId('viewport')).toBeFocused();
  });

  test.describe('focus management', () => {
    test('skips toasts animating out when tabbing into the viewport', async ({ page, mode }) => {
      await openToast(page, mode, { animated: '1', animations: '1' });
      await addToast(page); // oldest toast
      await addToast(page); // newest toast (toasts[0])
      const newest = page.locator('[data-toast-id="t2"]');
      const survivor = page.locator('[data-toast-id="t1"]');

      // Close the newest toast: it enters `ending` and stays mounted for its 10 s exit.
      await page.getByTestId('close-newest').click();
      await expect(newest).toHaveAttribute('data-ending-style', '');
      // F6 focuses the viewport and makes the focus guards tabbable; Tab lands on the first inner guard from the viewport.
      await page.keyboard.press('F6');
      await page.keyboard.press('Tab');

      await expect(survivor).toBeFocused();
      await expect(newest).not.toBeFocused();
    });

    test('returns focus when no toast can receive focus', async ({ page, mode }) => {
      await openToast(page, mode, { limit: '0' });
      const button = page.getByTestId('add');
      await addToast(page);

      await page.keyboard.press('F6');
      await expect(page.getByTestId('viewport')).toBeFocused();
      await page.keyboard.press('Tab');

      await expect(button).toBeFocused();
    });

    test('returns focus to the trigger when every toast is closed', async ({ page, mode }) => {
      await openToast(page, mode, { timeout: '0' });
      const button = page.getByTestId('add');
      await addToast(page);

      await page.keyboard.press('F6');
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('root')).toBeFocused();

      // Closing everything leaves no toast to hand focus to. The close is the manager's, from a key the page sends to a
      // control outside the toasts' tab order, so the focus stays on the toast until the close.
      await page.evaluate(() => (document.querySelector('[data-testid="close-all"]') as HTMLButtonElement).click());

      await expect(button).toBeFocused();
    });

    test('moves focus past toasts animating out when one is closed', async ({ page, mode }) => {
      await openToast(page, mode, { timeout: '0', animated: '1', animations: '1', content: '1' });
      await page.getByTestId('add').focus();
      await page.getByTestId('add-two').click();
      await page.getByTestId('add-one').click();
      await addToast(page, 3);
      const [newest, middle, oldest] = [page.locator('[data-toast-id="t1"]'), page.locator('[data-toast-id="one"]'), page.locator('[data-toast-id="two"]')];

      await page.keyboard.press('F6');
      await page.keyboard.press('Tab');
      await expect(newest).toBeFocused();

      // Dismissing both in one go leaves the middle toast animating out while the focused toast closes, so focus has to
      // skip over it.
      await page.evaluate(() => {
        (document.querySelector('[data-testid="close-one"]') as HTMLButtonElement).click();
        (document.querySelector('[data-testid="close-newest"]') as HTMLButtonElement).click();
      });

      await expect(middle).toHaveAttribute('data-ending-style', '');
      await expect(oldest).toBeFocused();
    });

    test('leaves focus alone when it is outside the viewport', async ({ page, mode }) => {
      await openToast(page, mode, { timeout: '0' });
      const button = page.getByTestId('add');
      await addToast(page);
      await addToast(page);
      await expect(button).toBeFocused();

      // Focus never entered the viewport, so closing a toast must not steal it.
      await page.keyboard.press('Tab'); // close newest
      await expect(page.getByTestId('close-newest')).toBeFocused();
      await page.keyboard.press('Tab'); // close all
      await page.keyboard.press('Enter');

      await expect(page.locator('[data-toast-id]')).toHaveCount(0);
      await expect(page.getByTestId('close-all')).toBeFocused();
    });
  });
});

testWithTouch.describe('Toast.Viewport with touch', () => {
  // Base UI fires touch `pointerdown`/`pointermove`/`pointerup` on the root and `mouseLeave` on the viewport; here the touch
  // is real CDP touch on a root with `touch-action: none` (so Chromium does not pan and cancel), and the leave is the real
  // mouse, which entered the viewport first so that it can leave it.
  testWithTouch('keeps expanded during an active touch swipe even if mouseleave fires', async ({ touchPage: page, mode }) => {
    await openToast(page, mode, { directions: 'down', touch: '1' });
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');
    const start = await centreOf(root);
    await hover(page, root);

    await touchDrag(page, [[start, { x: start.x, y: start.y + 20 }]], {
      beforeRelease: async () => {
        await expect(root).toHaveAttribute('data-swiping', '');
        await expect(viewport).toHaveAttribute('data-expanded', '');
        await leave(page);
        await page.locator('[data-sync-button]').dispatchEvent('click');
        await expect(page.locator('[data-fixture]')).toHaveAttribute('data-sync', '1');
        await expect(viewport).toHaveAttribute('data-expanded', '');
      },
    });

    await expect(viewport).not.toHaveAttribute('data-expanded');
  });

  testWithTouch('keeps expanded when a touch swipe is canceled without leaving the viewport', async ({ touchPage: page, mode }) => {
    await openToast(page, mode, { directions: 'down', touch: '1' });
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');
    const start = await centreOf(root);

    await touchDrag(page, [[start, { x: start.x, y: start.y + 20 }]], {
      release: 'cancel',
      beforeRelease: async () => {
        await expect(root).toHaveAttribute('data-swiping', '');
        await expect(viewport).toHaveAttribute('data-expanded', '');
      },
    });

    await expect(root).not.toHaveAttribute('data-swiping');
    await page.locator('[data-sync-button]').dispatchEvent('click');
    await expect(page.locator('[data-fixture]')).toHaveAttribute('data-sync', '1');
    await expect(viewport).toHaveAttribute('data-expanded', '');
  });

  testWithTouch('collapses after a touch swipe is canceled if mouseleave already fired', async ({ touchPage: page, mode }) => {
    await openToast(page, mode, { directions: 'down', touch: '1' });
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');
    const start = await centreOf(root);
    await hover(page, root);

    await touchDrag(page, [[start, { x: start.x, y: start.y + 20 }]], {
      release: 'cancel',
      beforeRelease: async () => {
        await expect(root).toHaveAttribute('data-swiping', '');
        await leave(page);
      },
    });

    await expect(root).not.toHaveAttribute('data-swiping');
    await expect(viewport).not.toHaveAttribute('data-expanded');
  });

  testWithTouch('collapses and resumes timers on a touch outside the viewport', async ({ touchPage: page, mode }) => {
    const fixture = await openToast(page, mode);
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');
    await hover(page, root);
    await expect(viewport).toHaveAttribute('data-expanded', '');
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);

    await page.touchscreen.tap(2, 2);

    await expect(viewport).not.toHaveAttribute('data-expanded');
    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('touch-outside');
    // TST-DIS-01: the touch outside closes nothing; the timer does.
    expect(await recorded(fixture, 'data-closed')).toEqual([]);
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(false);
  });

  testWithTouch('stays expanded on a touch inside the viewport', async ({ touchPage: page, mode }) => {
    const fixture = await openToast(page, mode);
    const root = await addToast(page);
    const viewport = page.getByTestId('viewport');
    await hover(page, root);
    await expect(viewport).toHaveAttribute('data-expanded', '');

    const { x, y } = await centreOf(page.getByTestId('description'));
    await page.touchscreen.tap(x, y);

    await expect.poll(async () => recorded(fixture, 'data-reports')).toContain('touch-press');
    expect(await recorded(fixture, 'data-reports')).not.toContain('touch-outside');
    await expect(viewport).toHaveAttribute('data-expanded', '');
    await advanceTime(page, fixture, 5001);
    expect(await present(page, fixture)).toBe(true);
  });
});

export {};
