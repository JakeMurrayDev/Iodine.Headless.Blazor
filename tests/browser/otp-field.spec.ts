import type { Route } from '@playwright/test';
import { test, expect, holdCircuit, Fixture, type Page } from './helpers';
import { change, gotoOtp, paste, slotValues } from './otp-field.helpers';

// Holds one module's script until `release()` (the attach-order rule; the dialog.spec.ts precedent): the title asserts the
// route was hit, then releases it and asserts the full outcome. Fingerprinted names (`otp-field.<hash>.js`) match too.
async function stall(page: Page, module: string): Promise<{ hits: () => number; release: () => Promise<void> }> {
  const held: Route[] = [];
  let hits = 0;
  let released = false;
  await page.route(new RegExp(`/js/${module}(\\.[\\w-]+)?\\.js(\\?.*)?$`), (route) => {
    hits += 1;
    return released ? route.continue() : void held.push(route);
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

test.describe('OtpField', () => {
  // The family's first red L4 title (decision 6 (a)): the second digit is typed while the first edit's update is held,
  // and nothing snaps back when it is let go. The edit report marks the arm; the module's update opens the gate.
  test('port: a held circuit does not snap the slots back after a second digit is typed', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'Only the Server circuit can be held.');
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      // The otp-field module's update only: the form module's update also carries a revision.
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode);
    await field.slot(0).focus();

    hold.arm();
    await page.keyboard.type('1');
    await expect(field.slot(1)).toBeFocused();
    // The form module's update of the hidden input comes just before the held otp-field update of the first edit.
    await expect(field.hidden).toHaveValue('1');
    await page.keyboard.type('2');
    await expect(field.slot(2)).toBeFocused();
    // Every write of slot 1's value from here on: a stale update would write it back to empty before the next one.
    await field.slot(1).evaluate((input) => {
      const log: string[] = [];
      (window as unknown as { slotWrites: string[] }).slotWrites = log;
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
      Object.defineProperty(input, 'value', {
        configurable: true,
        get() {
          return value.get!.call(this);
        },
        set(next: string) {
          log.push(next);
          value.set!.call(this, next);
        },
      });
    });
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '1:input-change 12:input-change');
    await expect(field.slot(2)).toBeFocused();
    expect(await slotValues(field)).toBe('12____');
    await expect(field.hidden).toHaveValue('12');
    expect(await page.evaluate(() => (window as unknown as { slotWrites: string[] }).slotWrites)).not.toContain('');
  });

  // OTP-KEY-10 under the revision rule (decision 6 (a), variant (ii); the Tabs, ScrollArea and OtpField audit of 2026-12-01,
  // F1): on a built-in field Backspace is the module's act, as typing is, so a press inside the round trip deletes the
  // character the user sees. The first press's update is held; the second press acts on slot 2. On WebAssembly nothing is
  // held and the same presses run inside their dispatches.
  test('port: Backspace pressed twice under a held circuit deletes two characters', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode, 'value=123');
    await field.slot(3).focus();

    hold.arm();
    await page.keyboard.press('Backspace');
    // The form module's update of the hidden input comes just before the held otp-field update of the first edit.
    await expect(field.hidden).toHaveValue('12');
    await page.keyboard.press('Backspace');
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '12:keyboard 1:keyboard');
    await expect(field.slot(1)).toBeFocused();
    await expect.poll(() => slotValues(field)).toBe('1_____');
    await expect(field.hidden).toHaveValue('1');
  });

  test('port: holding Backspace under a held circuit clears every character', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode, 'value=123456');
    await field.slot(5).focus();

    hold.arm();
    await page.keyboard.press('Backspace');
    await expect(field.hidden).toHaveValue('12345');
    // Key auto-repeat: five more presses before any answer of the field's module arrives.
    for (let press = 0; press < 5; press++) {
      await page.keyboard.press('Backspace');
    }
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '12345:keyboard 1234:keyboard 123:keyboard 12:keyboard 1:keyboard _:keyboard');
    await expect(field.slot(0)).toBeFocused();
    await expect.poll(() => slotValues(field)).toBe('______');
  });

  // OTP-KEY-10 on a controlled field (audit F1, the half the optimistic act cannot cover): its slots follow the committed
  // value, so every press inside the round trip comes from slot 5, where focus still is. Since 2026-12-16 each is made at the
  // slot the press before it moves focus to, so none is lost and focus ends where it does on WebAssembly. A controlled value
  // reaches the root through its parent's render, which Blazor Server stops after 10 unacknowledged render batches
  // (MaxBufferedUnacknowledgedRenderBatches) and the held circuit acknowledges none: three presses stay under that limit.
  test('port: on a controlled field Backspace presses inside the round trip are not lost', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode, 'mode=mirror&value=123456', 'otp-field-controlled');
    await field.slot(5).focus();

    hold.arm();
    await page.keyboard.press('Backspace');
    await expect(field.fixture).toHaveAttribute('data-changes', '12345:keyboard');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '12345:keyboard 1234:keyboard 123:keyboard');
    await expect.poll(() => slotValues(field)).toBe('123___');
    await expect(field.slot(2)).toBeFocused();
  });

  // OTP-STA-01, OTP-EVT-01 with an asynchronous OnValueChange (audit F2): Base UI's onValueChange is synchronous, so every
  // keystroke reads the value the one before it committed. Each edit waits for the one before it, so a consumer's awaited
  // work after the change neither drops a digit nor moves one to another slot.
  test('port: typing quickly with an asynchronous OnValueChange keeps every digit', async ({ page, mode }) => {
    const field = await gotoOtp(page, mode, 'asyncChange');
    await field.slot(0).focus();

    await page.keyboard.type('1234');

    await expect(field.fixture).toHaveAttribute('data-changes', '1:input-change 12:input-change 123:input-change 1234:input-change');
    await expect.poll(() => slotValues(field)).toBe('1234__');
    await expect(field.hidden).toHaveValue('1234');
    await expect(field.slot(4)).toBeFocused();
  });

  // OTP-FOC-10 under the revision rule (audit F3): a focus request answers one edit. The paste's answer is held while a digit
  // is typed into the slot that still has focus. Since 2026-12-16 the digit goes to the slot the paste moves focus to, and
  // once let go only the digit's own focus move is performed: both modes end with the same slots and focus.
  test('port: a focus request answering a paste is not performed after a digit typed inside the round trip', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode);
    await field.slot(0).focus();

    hold.arm();
    await paste(field.slot(0), '123');
    await expect(field.hidden).toHaveValue('123');
    await page.keyboard.type('9');
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '123:input-paste 1239:input-change');
    await expect.poll(() => slotValues(field)).toBe('1239__');
    await expect(field.slot(4)).toBeFocused();
  });

  // OTP-KEY-15 on a controlled field (audit F7): Base UI focuses and selects the last slot after its commit, so a second
  // key typed there replaces the first. The module selects the last slot's text once it reported the edit.
  test('port: on a controlled field a second character typed into the last slot inside the round trip replaces the first', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode, 'mode=mirror&value=12345', 'otp-field-controlled');
    await field.slot(5).focus();

    hold.arm();
    await page.keyboard.type('6');
    await expect(field.fixture).toHaveAttribute('data-changes', '123456:input-change');
    await page.keyboard.type('7');
    await hold.release();

    await expect(field.fixture).toHaveAttribute('data-changes', '123456:input-change 123457:input-change');
    await expect.poll(() => slotValues(field)).toBe('123457');
    await expect(field.slot(5)).toBeFocused();
  });

  test('fires `input-change` when typing', async ({ page, mode }) => {
    const field = await gotoOtp(page, mode);
    await field.slot(0).focus();

    await page.keyboard.type('1');

    await expect(field.fixture).toHaveAttribute('data-changes', '1:input-change');
    await expect(field.slot(1)).toBeFocused();
  });

  test('fires when typing completes the OTP', async ({ page, mode }) => {
    const field = await gotoOtp(page, mode, 'value=12345');
    await field.slot(5).focus();

    await page.keyboard.type('6');

    await expect(field.fixture).toHaveAttribute('data-completes', '123456:input-change');
    await expect(field.slot(5)).toBeFocused();
    await expect(field.root).toHaveAttribute('data-complete', '');
  });

  // FOC-10 as written for a controlled field: no optimistic advance, so focus moves only with the committed value's
  // update. Held, the slot keeps focus; let go, focus follows.
  test('port: on a controlled field focus follows the committed value, a round trip after the key (OTP-FOC-10)', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'Only the Server circuit can be held.');
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnEdit'),
      from: (text) => text.includes('update') && text.includes('slotPattern'),
    });
    const field = await gotoOtp(page, mode, 'mode=mirror', 'otp-field-controlled');
    await field.slot(0).focus();

    hold.arm();
    await page.keyboard.type('1');
    await expect(field.fixture).toHaveAttribute('data-changes', '1:input-change');
    await expect(field.slot(0)).toBeFocused();
    await hold.release();

    await expect(field.slot(1)).toBeFocused();
    expect(await slotValues(field)).toBe('1_____');
  });

  // Two handles on the root element (the attach-order rule of the standing rules): the composite list's and the
  // otp-field module's. Either module may load late; the field attaches once both have, with the slots' ids and values.
  for (const module of ['otp-field', 'composite'] as const) {
    test(`port: the field attaches and edits when the ${module} module loads late (two handles on the root)`, async ({ page, mode }) => {
      const held = await stall(page, module);
      await page.goto(`/${mode}/otp-field-basic`, { waitUntil: 'commit' });
      await page.locator(Fixture.started).waitFor({ state: 'attached' });
      const fixture = page.locator(Fixture.interactive('otp-field-basic')).first();
      await fixture.waitFor({ state: 'attached' });
      await expect.poll(held.hits).toBeGreaterThan(0);
      const slot = (index: number) => fixture.getByTestId(`slot-${index}`);
      await expect(slot(1)).toHaveAttribute('id', 'otp-2');

      await held.release();
      await expect(fixture).toHaveAttribute('data-attached', 'true');
      await slot(0).focus();
      await page.keyboard.type('12');

      await expect(fixture).toHaveAttribute('data-changes', '1:input-change 12:input-change');
      await expect(slot(2)).toBeFocused();
    });
  }

  // OTP-KEY-22, OTP-KEY-23 (OTPFieldInput.android.test.tsx): Android commits each change during a composition. The
  // platform is pinned by an init script, as context-menu.spec.ts pins `navigator.platform`; the events are dispatched as
  // Base UI fires them, since a real IME would follow the focus move.
  test('commits each change during an IME composition (Android)', async ({ page, mode }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'userAgent', {
        configurable: true,
        get: () => 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
      });
      Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'Linux armv8l' });
    });
    const field = await gotoOtp(page, mode, 'length=3&type=alphanumeric');
    await field.slot(0).focus();

    await field.slot(0).dispatchEvent('compositionstart');
    await change(field.slot(0), 'a');
    await expect(field.fixture).toHaveAttribute('data-changes', 'a:input-change');
    await expect(field.slot(1)).toBeFocused();
    await field.slot(0).dispatchEvent('compositionend');

    await expect(field.fixture).toHaveAttribute('data-changes', 'a:input-change');
    expect(await slotValues(field)).toBe('a__');
  });

  // OTP-EDGE-10: prerender and the first interactive render carry each slot's id, value, tabindex and maxlength.
  test('port: the prerendered slots carry the ids, values, tab stop and maxlength of the first interactive render (OTP-EDGE-10)', async ({ page, mode }) => {
    const html = await (await page.request.get(`/${mode}/otp-field-prerender`)).text();
    const tags = [...html.matchAll(/<input[^>]*data-testid="slot-\d"[^>]*>/g)].map((match) => match[0]);
    const read = (tag: string, name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? null;
    const prerendered = tags.map((tag) => [read(tag, 'id'), read(tag, 'value') || null, read(tag, 'tabindex'), read(tag, 'maxlength')]);
    expect(prerendered).toEqual([
      ['code', '1', '-1', '6'],
      ['code-2', '2', '-1', null],
      ['code-3', null, '0', null],
      ['code-4', null, '-1', null],
      ['code-5', null, '-1', null],
      ['code-6', null, '-1', null],
    ]);

    await page.goto(`/${mode}/otp-field-prerender`, { waitUntil: 'commit' });
    const fixture = page.locator(Fixture.container('otp-field-prerender'));
    await expect(fixture).toHaveAttribute('data-attached', 'true');
    const interactive = await fixture.locator('[data-testid^="slot-"]').evaluateAll((inputs) =>
      inputs.map((input) => [input.id, (input as HTMLInputElement).value || null, input.getAttribute('tabindex'), input.getAttribute('maxlength')]),
    );
    expect(interactive).toEqual(prerendered);
  });

  // ADR 05 Amendments 2026-11-18 item 2: @bind-Value inside an EditForm notifies the EditContext, takes the property's
  // name and shows the validator's messages as the field's invalid state.
  test('port: @bind-Value inside an EditForm validates the code and submits once it is valid @verifies ADR-05/5', async ({ page, mode }) => {
    const field = await gotoOtp(page, mode, '', 'otp-field-editcontext');
    await expect(field.hidden).toHaveAttribute('name', 'Code');
    await field.slot(0).focus();
    await page.keyboard.type('123');

    await field.fixture.getByRole('button', { name: 'Submit' }).click();
    await expect(field.fixture).toHaveAttribute('data-invalid-submits', '1');
    await expect(field.fixture.getByTestId('message')).toHaveText('The code has six digits.');
    await expect(field.root).toHaveAttribute('data-invalid', '');

    await field.slot(3).focus();
    await page.keyboard.type('456');
    await field.fixture.getByRole('button', { name: 'Submit' }).click();

    await expect(field.fixture).toHaveAttribute('data-valid-submits', '1');
    await expect(field.fixture.getByTestId('message')).toHaveCount(0);
    await expect(field.root).not.toHaveAttribute('data-invalid');
  });

  // OTP-FRM-14 (a `none` row; §16 item 9, an explicit re-sync): a native reset puts inputs back to their default values;
  // the module writes the slots and the hidden input back from the field's value one task later.
  test('port: a native form reset leaves the slots and the hidden input showing the field value (OTP-FRM-14)', async ({ page, mode }) => {
    const field = await gotoOtp(page, mode, 'form&name=otp&value=123');
    await field.slot(3).focus();
    await page.keyboard.type('4');
    await expect(field.fixture).toHaveAttribute('data-changes', '1234:input-change');

    await field.fixture.getByTestId('reset').click();

    await expect.poll(() => slotValues(field)).toBe('1234__');
    await expect(field.hidden).toHaveValue('1234');
  });
});
