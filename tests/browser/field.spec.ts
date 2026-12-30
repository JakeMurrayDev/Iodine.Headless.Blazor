import { type Locator } from '@playwright/test';
import { test, expect, fixtureUrl, Fixture, gateCircuit, gotoFixture, type Page, type RenderMode } from './helpers';
import { gotoPopupFixture, openChanges, settle as settlePopup } from './suites/popupFixture';

// The [L4] rows of docs/architecture/field-and-form-infrastructure.md (FFI) and docs/components/field.md (FLD): the titles
// that render only Field parts (PR 1a, the landing rule of issue 77) and those that render Form, Field.Error or
// Field.Validity (PR 1c). Titles are Base UI's (FieldRoot.test.tsx, FieldControl.test.tsx, FieldLabel.test.tsx,
// FieldDescription.test.tsx, FieldError.test.tsx, useLabel.test.tsx) except the port's own, which name their row. Every
// test runs on both render modes; the label, description, legend and error-id rows are met on both (ADR 01 Amendments
// 2026-10-22). Readiness markers and the sync barrier, no sleeps; a transient attribute is asserted from the mutation
// records the page keeps (the transitions hand-over of M1).

type FixtureName =
  | 'field-basic'
  | 'field-validation'
  | 'field-label-non-native'
  | 'field-autofocus'
  | 'field-edit-form'
  | 'field-error'
  | 'field-custom-validity'
  | 'field-form'
  | 'field-null-dirty'
  | 'field-long-text';

/** Opens a Field fixture and waits until every control and label has the form module attached. */
async function gotoField(page: Page, mode: RenderMode, name: FixtureName, query = ''): Promise<Locator> {
  await page.goto(`${fixtureUrl(mode, name)}${query}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.container(name));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  return fixture;
}

/**
 * A barrier: clicks the fixture's sync button and waits for C# to count it. Server processes one circuit's events and
 * the form module's reports in order (ADR-04/1) and WebAssembly synchronously, so everything dispatched before has
 * reached C# afterwards.
 */
async function settle(fixture: Locator): Promise<void> {
  const before = Number(await fixture.getAttribute('data-sync'));
  await fixture.locator('[data-sync-button]').evaluate((element) => (element as HTMLElement).click());
  await expect(fixture).toHaveAttribute('data-sync', String(before + 1));
}

/** Sets a custom validity message on a control from outside the field, as Base UI's tests call setCustomValidity(). */
async function setCustomValidity(control: Locator, message: string): Promise<void> {
  await control.evaluate((input, text) => (input as HTMLInputElement).setCustomValidity(text), message);
}

/** The control's validationMessage. */
function validationMessage(control: Locator): Promise<string> {
  return control.evaluate((input) => (input as HTMLInputElement).validationMessage);
}

/** Changes a control's value as a script does: the value, then an input event (a read-only control takes no typing). */
async function changeValue(control: Locator, value: string): Promise<void> {
  await control.evaluate((input, text) => {
    (input as HTMLInputElement).value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

interface ErrorSnapshot {
  scope: string;
  present: boolean;
  hidden: boolean;
  starting: boolean;
  ending: boolean;
}

declare global {
  interface Window {
    errorRecords: ErrorSnapshot[];
    errorTransitionEnds: string[];
  }
}

// Installed before the page's scripts: a snapshot of each case's error after every mutation that changes it, and the
// transitionend events of the errors, by case.
function installErrorRecorder(): void {
  window.errorRecords = [];
  window.errorTransitionEnds = [];
  const last = new Map<string, string>();
  const take = () => {
    document.querySelectorAll('[data-case]').forEach((scope) => {
      const error = scope.querySelector('[data-testid=error]');
      const snapshot: ErrorSnapshot = {
        scope: scope.getAttribute('data-case') ?? '',
        present: error !== null,
        hidden: error?.hasAttribute('hidden') ?? false,
        starting: error?.hasAttribute('data-starting-style') ?? false,
        ending: error?.hasAttribute('data-ending-style') ?? false,
      };
      const key = JSON.stringify(snapshot);
      if (last.get(snapshot.scope) !== key) {
        last.set(snapshot.scope, key);
        window.errorRecords.push(snapshot);
      }
    });
  };
  new MutationObserver(take).observe(document, { subtree: true, childList: true, attributes: true });
  document.addEventListener(
    'transitionend',
    (event) => {
      const target = event.target as Element;
      if (target.matches?.('[data-testid=error]')) {
        window.errorTransitionEnds.push(target.closest('[data-case]')?.getAttribute('data-case') ?? '');
      }
    },
    true,
  );
}

/** The recorded snapshots of one case's error, from the first that matches `from` on. */
async function errorRecords(page: Page, scope: string, from: (snapshot: ErrorSnapshot) => boolean): Promise<ErrorSnapshot[]> {
  const records = (await page.evaluate(() => window.errorRecords)).filter((snapshot) => snapshot.scope === scope);
  const index = records.findIndex(from);
  return index < 0 ? [] : records.slice(index);
}

test.describe('Field', () => {
  test.describe('Field.Label', () => {
    // FFI-PTR-01, FLD-PTR-03: the click-to-focus runs in the form module inside the dispatch, on both modes.
    test('when nativeLabel={false}, clicking focuses the associated control', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-label-non-native');
      const scope = fixture.locator('[data-case="non-native"]');

      await expect(scope.locator('[data-testid="label"]')).not.toHaveAttribute('for');
      await scope.locator('[data-testid="label"]').click();

      await expect(scope.locator('[data-testid="control"]')).toBeFocused();
    });

    // FFI-PTR-02. Blazor renders into the document, so the spec moves the rendered field into a shadow root first: the
    // native label keeps its `for` association inside the shadow tree, and the module does not interfere.
    test('preserves native label activation inside a shadow root', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-label-non-native');
      const source = fixture.locator('[data-case="shadow"] [data-shadow-source]');
      await source.evaluate((element) => {
        const host = document.createElement('div');
        host.setAttribute('data-shadow-host-of', 'shadow');
        element.parentElement!.appendChild(host);
        host.attachShadow({ mode: 'open' }).appendChild(element);
      });

      await page.locator('[data-shadow-host-of="shadow"]').getByText('Name').click();

      const focused = await page.locator('[data-shadow-host-of="shadow"]').evaluate((host) => {
        const active = host.shadowRoot!.activeElement;
        return active?.getAttribute('data-testid') ?? null;
      });
      expect(focused).toBe('control');
    });

    // FFI-PTR-03: the nested-control guard walks out of the shadow root the click came from.
    test('does not focus the control when a composed click originates inside a nested button', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-label-non-native');
      const scope = fixture.locator('[data-case="nested"]');

      await scope.locator('[data-shadow-host]').evaluate((host) => {
        const target = document.createElement('span');
        target.setAttribute('data-testid', 'shadow-target');
        host.attachShadow({ mode: 'open' }).appendChild(target);
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      });

      await expect(scope.locator('[data-testid="control"]')).not.toBeFocused();
    });
  });

  test.describe('Field.Description', () => {
    // FLD-ARIA-04: published while the description initializes, so the attribute lands with it on both modes.
    test('should set aria-describedby on the control automatically', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="description"]');

      const id = await scope.locator('[data-testid="description"]').getAttribute('id');
      expect(id).toBeTruthy();
      await expect(scope.locator('[data-testid="control"]')).toHaveAttribute('aria-describedby', id!);
    });
  });

  test.describe('prop: validationMode', () => {
    // FFI-ALG-02, FFI-FRM-06: the browser's own ValidityState, read by the module at the blur.
    test('should not mark invalid if `valueMissing` is the only error and not yet dirtied', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const control = fixture.locator('[data-case="required"] [data-testid="control"]');

      await control.focus();
      await control.blur();
      await settle(fixture);

      await expect(control).not.toHaveAttribute('data-invalid');
      await expect(control).not.toHaveAttribute('aria-invalid');
    });

    test('should not mark field as invalid for valueMissing if not dirty', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const control = fixture.locator('[data-case="required"] [data-testid="control"]');

      await control.focus();
      await control.blur();
      await settle(fixture);

      await expect(control).not.toHaveAttribute('data-invalid');
      await expect(control).not.toHaveAttribute('aria-invalid');
    });

    test('should mark invalid if `valueMissing` is the only error and dirtied', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const control = fixture.locator('[data-case="required"] [data-testid="control"]');

      await control.focus();
      await control.fill('a');
      await control.fill('');
      await control.blur();

      await expect(control).toHaveAttribute('data-invalid', '');
      await expect(control).toHaveAttribute('aria-invalid', 'true');
    });

    test('should mark field as invalid for other errors (e.g., typeMismatch) even if not dirty', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const control = fixture.locator('[data-case="type-mismatch"] [data-testid="control"]');

      await control.focus();
      await control.blur();

      await expect(control).toHaveAttribute('data-invalid', '');
      await expect(control).toHaveAttribute('aria-invalid', 'true');
    });

    // FLD-EVT-06, FFI-FRM-03 (ADR 05 Amendments 2026-12-03): Base UI validates a controlled value's change after its commit,
    // before a later blur, and commits in the blur, so the commit's verdict stands. The port validates the change after the
    // render that shows the consumer's value, a round trip after the input on Server, so a blur inside that round trip
    // committed first and the late change's revalidate pass cleared the commit's error. Server-only bug: on WebAssembly the
    // consumer's render and its after-render run inside the input event.
    test('port: a controlled edit and a blur right after it keep the blur commit\'s error', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const scope = fixture.locator('[data-case="controlled-blur"]');
      const control = scope.locator('[data-testid="control"]');
      await control.focus();

      await scope.evaluate((element) => {
        const typed = element.querySelector<HTMLInputElement>('[data-testid="control"]')!;
        typed.value = 'bad';
        typed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'bad' }));
        element.querySelector<HTMLElement>('[data-after]')!.focus();
      });

      await expect(control).toHaveValue('bad');
      await expect(control).toHaveAttribute('aria-invalid', 'true');
      await expect(scope.locator('[data-testid="error"]')).toHaveText('custom error');
    });
  });

  // FLD-FRM-17 with FLD-EVT-06 (ADR 05 Amendments 2026-12-03): the consumer's blur handler trims the typed " ab " while the
  // typed value's change validation is still on its way (on Server it starts after the render that shows the value, a round
  // trip after the input). Base UI validates " ab " in the input, commits " ab " at the blur, then validates the trimmed
  // "ab" once more, so the verdict is the trimmed value's: "too short". Coverage: green on the base and with the commit's wait
  // removed, on both modes, since the trimmed value's recommit runs last either way; the title guards that the wait (which
  // here runs the recommit at once) keeps it so.
  test('port: a controlled edit the blur handler normalizes right after it ends on the normalized value\'s verdict', { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await gotoField(page, mode, 'field-validation');
    const scope = fixture.locator('[data-case="controlled-normalize"]');
    const control = scope.locator('[data-testid="control"]');
    await control.focus();

    await scope.evaluate((element) => {
      const typed = element.querySelector<HTMLInputElement>('[data-testid="control"]')!;
      typed.value = ' ab ';
      typed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ab ' }));
      element.querySelector<HTMLElement>('[data-after]')!.focus();
    });

    await expect(control).toHaveValue('ab');
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await expect(scope.locator('[data-testid="error"]')).toHaveText('too short');
  });

  // FLD-FRM-17, FFI-FRM-05 (the final review of ADR 05 Amendments 2026-12-03, items 2 and 4; ADR 04 Amendments 2026-12-03):
  // the user types "a", the consumer stores "A", which fails pattern [a-z]*, and the user blurs before the rewrite reaches
  // the input, so the blur's commit waits for the state of "A". The circuit delivers the rewrite (whose own sync reports the
  // input showing "A"), then holds the blur's refresh while the user refocuses and clears the input; when the refresh
  // arrives the input shows "", so the module also reads the state of "A" from a detached copy. Base UI: commit("A") fails
  // the pattern; the clear finds the field invalid and the value missing, so it commits "": required.
  // Server-only: on WebAssembly C# renders the rewrite before the blur, so the title passes there on the base as well.
  test('port: a rewrite that fails the pattern, a blur, a refocus and a clear before the blur\'s refresh end required', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const gate = await gateCircuit(page);
    const fixture = await gotoField(page, mode, 'field-validation');
    const scope = fixture.locator('[data-case="controlled-rewrite"]');
    const control = scope.locator('[data-testid="control"]');
    await control.focus();

    if (mode === 'server') {
      gate.hold();
    }
    await control.press('a');
    await scope.locator('[data-after]').focus();
    if (mode === 'server') {
      // The control's two updates: the rewrite's (a rollback of the edit, which writes "A") and the blur's refresh. The
      // rewrite and everything before the refresh reach the page; the refresh stays held.
      const update = (text: string) => text.includes('reportEvents');
      await gate.held(update, 2);
      await gate.release(update, 2);
      await expect(control).toHaveValue('A');
    }
    await control.focus();
    await control.press('End');
    await control.press('Backspace');
    if (mode === 'server') {
      await gate.release();
    }

    await expect(control).toHaveValue('');
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await expect(scope.locator('[data-testid="missing"]')).toHaveText('required');
    await expect(scope.locator('[data-testid="pattern"]')).toHaveCount(0);
  });

  // FLD-FRM-17, FFI-FRM-32 (the gap found with the final review of ADR 05 Amendments 2026-12-03, fixed by the coordinator's
  // decision): the user types "abc" and blurs; the consumer's blur handler stores "ABC", which fails pattern [a-z]*. The
  // circuit holds everything the server sends from the blur, so the user refocuses and clears the input before the render
  // of "ABC" comes back; that render's update then asks the module for the state of "ABC", which the input no longer shows,
  // and the module reads it from a detached copy. Base UI: commit("abc") passes; the microtask's commit("ABC") fails the
  // pattern; the clear finds the field invalid and the value missing, so it commits "": required.
  // Server-only: on WebAssembly the normalization renders before the user's next event, so the title passes there on the
  // base as well.
  test('port: a blur handler\'s normalization, a refocus and a clear inside the blur\'s round trip end required', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const gate = await gateCircuit(page);
    const fixture = await gotoField(page, mode, 'field-validation');
    const scope = fixture.locator('[data-case="controlled-blur-upper"]');
    const control = scope.locator('[data-testid="control"]');
    await control.focus();
    await control.pressSequentially('abc');
    await settle(fixture);

    if (mode === 'server') {
      gate.hold();
    }
    await scope.locator('[data-after]').focus();
    if (mode === 'server') {
      // The server answered the blur (its render of "ABC" among the held messages).
      await gate.held(() => true);
    }
    // One edit clears it, as Base UI's input would have been cleared from "ABC" (removing a character at a time would pass
    // through values whose revalidate pass publishes valid, FFI-FRM-05).
    await control.focus();
    await control.press('ControlOrMeta+a');
    await control.press('Backspace');
    if (mode === 'server') {
      await gate.release();
    }

    await expect(control).toHaveValue('');
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await expect(scope.locator('[data-testid="missing"]')).toHaveText('required');
    await expect(scope.locator('[data-testid="pattern"]')).toHaveCount(0);
  });

  // The title above failed once in a full run (the 1.0.0 readiness work, 2026-12-16): the server had ten render batches the
  // page had not acknowledged, where Blazor holds back the next, so the consumer's render of the cleared value came late. The
  // field took the clear for an edit the consumer refused, judged it by the state of "ABC" and ended valid. Three more renders
  // while the page is held bring that about every time. Server-only: WebAssembly acknowledges no batch.
  test('port: the same clear ends required when the circuit holds back the consumer\'s render', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const gate = await gateCircuit(page);
    const fixture = await gotoField(page, mode, 'field-validation');
    const scope = fixture.locator('[data-case="controlled-blur-upper"]');
    const control = scope.locator('[data-testid="control"]');
    await control.focus();
    await control.pressSequentially('abc');
    await settle(fixture);

    if (mode === 'server') {
      gate.hold();
      for (let render = 0; render < 3; render++) {
        await fixture.locator('[data-sync-button]').dispatchEvent('click');
      }
    }
    await scope.locator('[data-after]').focus();
    await control.focus();
    await control.press('ControlOrMeta+a');
    await control.press('Backspace');
    if (mode === 'server') {
      await gate.held((text) => text.includes('JS.RenderBatch'), 10);
      await gate.release();
    }

    await expect(control).toHaveValue('');
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await expect(scope.locator('[data-testid="missing"]')).toHaveText('required');
    await expect(scope.locator('[data-testid="pattern"]')).toHaveCount(0);
  });

  test.describe('custom validity ownership', () => {
    // FFI-FRM-09: the field withdraws its own message from an input that became disabled (barred from validation).
    test('clears its own message on an input that became disabled', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const scope = fixture.locator('[data-case="disabled-message"]');
      const control = scope.locator('[data-testid="control"]');

      await scope.locator('[data-validate]').click();
      await expect.poll(() => control.evaluate((input) => (input as HTMLInputElement).validationMessage)).toBe('custom error');

      await scope.locator('[data-toggle-disabled]').click();
      await scope.locator('[data-pass]').click();
      await scope.locator('[data-validate]').click();
      await scope.locator('[data-toggle-disabled]').click();
      await settle(fixture);

      await expect.poll(() => control.evaluate((input) => (input as HTMLInputElement).validationMessage)).toBe('');
    });

    test('does not adopt a native message as the message it displaced', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-validation');
      const control = fixture.locator('[data-case="native-message"] [data-testid="control"]');

      await control.fill('bad');
      await expect.poll(() => control.evaluate((input) => (input as HTMLInputElement).validationMessage)).toBe('custom error');

      await control.fill('a@b.co');
      await settle(fixture);

      expect(await control.evaluate((input) => (input as HTMLInputElement).validity.customError)).toBe(false);
      await expect.poll(() => control.evaluate((input) => (input as HTMLInputElement).validationMessage)).toBe('');
    });

    // FFI-FRM-09 (PR 1c): a message the field did not set is the field's error, and it survives the field's own passes.
    test('keeps a message set outside the field when submitting', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="submitting"]');
      const control = scope.locator('[data-testid="control"]');
      await setCustomValidity(control, 'external error');

      await scope.getByRole('button', { name: 'submit' }).click();

      await expect(scope.locator('[data-testid="error"]')).toHaveText('external error');
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-form-submits', '0');
      expect(await validationMessage(control)).toBe('external error');
    });

    test('keeps a message set outside the field when validating on change', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="on-change"]');
      const control = scope.locator('[data-testid="control"]');
      await setCustomValidity(control, 'external error');

      await control.fill('abc');

      await expect(scope.locator('[data-testid="error"]')).toHaveText('external error');
      await expect(control).toHaveAttribute('data-invalid', '');
      expect(await validationMessage(control)).toBe('external error');
    });

    test('keeps a message set outside the field when revalidating on change', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="revalidating"]');
      const control = scope.locator('[data-testid="control"]');
      await control.focus();
      await control.fill('a');
      await control.fill('');
      await control.blur();
      await expect(control).toHaveAttribute('data-invalid', '');

      await setCustomValidity(control, 'external error');
      await control.fill('abc');

      await expect(scope.locator('[data-testid="error"]')).toHaveText('external error');
      await expect(control).toHaveAttribute('data-invalid', '');
      expect(await validationMessage(control)).toBe('external error');
    });

    test('keeps other native errors deferred while a message set outside the field survives', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="deferred"]');
      const control = scope.locator('[data-testid="control"]');
      await control.focus();
      await control.fill('a');
      await control.fill('');
      await control.blur();
      await expect(control).toHaveAttribute('data-invalid', '');

      await setCustomValidity(control, 'external error');
      await control.fill('abc');

      await expect(scope).toHaveAttribute('data-errors', 'external error');
      await expect(scope).toHaveAttribute('data-custom-error', 'true');
      await expect(scope).toHaveAttribute('data-type-mismatch', 'false');
      await expect(scope).toHaveAttribute('data-valid', 'false');
      await expect(scope.locator('[data-testid="type-mismatch"]')).toHaveCount(0);
    });

    // FFI-FRM-10: the module writes the field's own message, with the line break normalized by the browser.
    test('clears the message it set itself', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="clears-own"]');
      const control = scope.locator('[data-testid="control"]');

      await control.fill('bad');
      await expect.poll(() => validationMessage(control)).toBe('custom error\nmore');

      await control.fill('good');
      await expect.poll(() => validationMessage(control)).toBe('');
      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);
    });

    // FFI-FRM-08..10 (useFieldValidation.ts:167-173, the field and form audit's F15): a failing commit installs the field's own
    // message, so a message a script put in its place is displaced again by the next failing change.
    test('port: installs its own message again over one set outside the field when it fails again', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="reinstalls"]');
      const control = scope.locator('[data-testid="control"]');

      await control.fill('a');
      await expect.poll(() => validationMessage(control)).toBe('custom error');
      await setCustomValidity(control, 'external error');

      await control.fill('ab');
      await expect(scope.locator('[data-testid="error"]')).toHaveText('custom error');
      await settle(fixture);

      expect(await validationMessage(control)).toBe('custom error');
    });

    test('restores a message its own one displaced', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="restores"]');
      const control = scope.locator('[data-testid="control"]');
      await setCustomValidity(control, 'external error');

      await control.fill('bad');
      await expect.poll(() => validationMessage(control)).toBe('custom error');

      await control.fill('good');
      await expect.poll(() => validationMessage(control)).toBe('external error');
      await expect(scope.locator('[data-testid="error"]')).toHaveText('external error');
    });

    test('does not restore a message that was withdrawn while its own one was installed', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="withdrawn"]');
      const control = scope.locator('[data-testid="control"]');
      await setCustomValidity(control, 'external error');

      await control.fill('bad');
      await expect.poll(() => validationMessage(control)).toBe('custom error');
      await setCustomValidity(control, '');

      await control.fill('good');
      await expect.poll(() => validationMessage(control)).toBe('');
      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);
    });

    // FFI-FRM-08: a read-only control is barred from constraint validation (willValidate is false).
    test('ignores a message set outside the field on a control barred from validation', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="barred"]');
      const control = scope.locator('[data-testid="control"]');
      expect(await control.evaluate((input) => (input as HTMLInputElement).willValidate)).toBe(false);
      await setCustomValidity(control, 'external error');

      await changeValue(control, 'abc');
      await settle(fixture);

      await expect(control).not.toHaveAttribute('data-invalid');
      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);

      await scope.getByRole('button', { name: 'submit' }).click();
      await expect(scope).toHaveAttribute('data-form-submits', '1');
    });

    // FFI-FRM-09 (2026-12-02): the field's own message moves off the first radio when another input of the field holds a
    // message set outside it, and that message is the field's error.
    test('keeps a message set outside the field on another input of the same field', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="radio-other-input"]');
      const cats = scope.locator('input[type="radio"]').nth(0);
      const dogs = scope.locator('input[type="radio"]').nth(1);

      await scope.getByRole('button', { name: 'validate' }).click();
      await expect.poll(() => validationMessage(cats)).toBe('custom error');

      await setCustomValidity(dogs, 'external error');
      await scope.locator('[data-testid="dogs"]').click();

      await expect.poll(() => validationMessage(cats)).toBe('');
      expect(await validationMessage(dogs)).toBe('external error');
      await expect(scope).toHaveAttribute('data-custom-error', 'true');
      await expect(scope).toHaveAttribute('data-errors', 'external error');
    });

    test('does not write its own message to a barred control', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-custom-validity');
      const scope = fixture.locator('[data-case="barred-own"]');
      const control = scope.locator('[data-testid="control"]');
      await setCustomValidity(control, 'external error');

      await changeValue(control, 'abc');
      await expect(scope.locator('[data-testid="error"]')).toHaveText('custom error');

      await scope.locator('[data-make-editable]').click();
      await expect(control).not.toHaveAttribute('readonly');
      await settle(fixture);

      expect(await validationMessage(control)).toBe('external error');
    });
  });

  test.describe('defaultValue behavior', () => {
    // FFI-EDGE-07, FLD-EDGE-12: the module owns the value from attach and never re-applies the default on focus.
    test('should not reset to defaultValue when input value is programmatically changed and then focused', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const input = fixture.locator('[data-case="default-value"] [data-testid="input"]');

      await expect(input).toHaveValue('foo');
      await input.evaluate((element) => {
        (element as HTMLInputElement).value = '';
      });
      await expect(input).toHaveValue('');

      await input.focus();
      await settle(fixture);

      await expect(input).toHaveValue('');
    });

    test('should not reset to defaultValue when input value is programmatically changed to non-empty value and then focused', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const input = fixture.locator('[data-case="default-value"] [data-testid="input"]');

      await expect(input).toHaveValue('foo');
      await input.evaluate((element) => {
        (element as HTMLInputElement).value = 'abc';
      });
      await expect(input).toHaveValue('abc');

      await input.focus();
      await settle(fixture);

      await expect(input).toHaveValue('abc');
    });

    // FFI-EDGE-06, FLD-API-16 (the port's title): a changed DefaultValue becomes the element's default and keeps the
    // user's text, which Blazor's renderer, writing only the `value` property, could not do.
    test('keeps the user\'s text when the default value changes', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="default-change"]');
      const control = scope.locator('[data-testid="control"]');
      await expect(control).toHaveValue('first');

      await control.fill('edited');
      await scope.locator('[data-change-default]').click();
      await settle(fixture);

      await expect(control).toHaveValue('edited');
      expect(await control.evaluate((input) => (input as HTMLInputElement).defaultValue)).toBe('second');
    });
  });

  // The two platform facts behind FLD-DOM-11's `C# → JS` writer (ADR 04 Amendments 2026-10-22, chosen by the user):
  // Blazor's renderer writes `value` only as a property and only when the rendered frame changed. A change here fails
  // these titles before it reaches the form module's value ownership.
  test.describe('platform: the value Blazor renders', () => {
    test('is not re-applied over the user\'s text when the frame is unchanged', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const plain = fixture.locator('[data-case="plain"] [data-testid="plain"]');
      await expect(plain).toHaveValue('first');

      await plain.fill('typed');
      await settle(fixture);

      await expect(plain).toHaveValue('typed');
    });

    test('overwrites the user\'s text when it changes, and never sets defaultValue', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const plain = fixture.locator('[data-case="plain"] [data-testid="plain"]');
      expect(await plain.evaluate((input) => (input as HTMLInputElement).defaultValue)).toBe('');

      await plain.fill('edited');
      await fixture.locator('[data-case="plain"] [data-set-plain]').click();

      await expect(plain).toHaveValue('second');
      expect(await plain.evaluate((input) => (input as HTMLInputElement).defaultValue)).toBe('');
    });
  });

  // FFI-STA-04, FFI-STA-05 (FieldRoot.test.tsx; the field and form audit's F9): a control whose initial value is null is
  // pristine again when it returns to null.
  test.describe('[data-dirty] with a null initial value', () => {
    test('should clear [data-dirty] when a null-valued control returns to its empty initial value', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-null-dirty');
      const scope = fixture.locator('[data-case="number"]');
      const root = scope.getByTestId('root');
      const control = scope.getByTestId('control');
      await expect(root).not.toHaveAttribute('data-dirty');

      await control.fill('5');
      await expect(root).toHaveAttribute('data-dirty', '');

      await control.fill('');
      await expect(root).not.toHaveAttribute('data-dirty');
    });

    test('should clear [data-dirty] when a Select returns to its null initial value', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-null-dirty');
      const scope = fixture.locator('[data-case="select"]');
      const root = scope.getByTestId('root');
      await expect(root).not.toHaveAttribute('data-dirty');

      await scope.getByText('set', { exact: true }).click();
      await expect(root).toHaveAttribute('data-dirty', '');

      await scope.getByText('clear', { exact: true }).click();
      await expect(root).not.toHaveAttribute('data-dirty');
    });
  });

  test.describe('controlled value', () => {
    // FLD-API-15 (the port's title): the module re-applies the consumer's value after an edit it did not take, on Server
    // one round trip later (ADR 01 relaxation row added 2026-10-22).
    test('reverts an edit the consumer does not apply', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="ignored"]');
      const control = scope.locator('[data-testid="control"]');
      await expect(control).toHaveValue('kept');

      await control.pressSequentially('x');

      await expect(scope).toHaveAttribute('data-changes', '1');
      await expect(control).toHaveValue('kept');
    });

    // The handover at attach (ADR 04 Amendments 2026-10-22, settled by the orchestrator): an edit made before the form
    // module attached is the user's, so the module reports it instead of showing the stale value C# rendered.
    test('keeps and reports an edit made before the control attached', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="early"]');
      await scope.evaluate((container) => {
        const observer = new MutationObserver(() => {
          const control = container.querySelector<HTMLInputElement>('[data-testid="control"]');
          if (control) {
            observer.disconnect();
            control.value = 'early';
            control.dispatchEvent(new Event('input', { bubbles: true }));
          }
        });
        observer.observe(container, { childList: true, subtree: true });
      });

      await scope.locator('[data-mount]').click();

      await expect(scope).toHaveAttribute('data-attaches', '1');
      await expect(scope).toHaveAttribute('data-value', 'early');
      await expect(scope.locator('[data-testid="control"]')).toHaveValue('early');
      await expect(scope.locator('[data-testid="root"]')).toHaveAttribute('data-dirty', '');
    });

    // FLD-FRM-01 (registration latency on Server): the remounted control registers after its render, and the field keeps
    // the baseline it took at the first registration.
    test('keeps the original baseline when a controlled control remounts', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="remount"]');
      const root = scope.locator('[data-testid="root"]');

      await expect(scope).toHaveAttribute('data-attaches', '1');
      await scope.locator('[data-testid="control"]').fill('b');
      await expect(root).toHaveAttribute('data-dirty', '');

      await scope.locator('[data-toggle]').click();
      await scope.locator('[data-toggle]').click();
      await expect(scope.locator('[data-testid="control"]')).toHaveValue('b');
      await expect(scope).toHaveAttribute('data-attaches', '2');

      await expect(root).toHaveAttribute('data-dirty', '');

      await scope.locator('[data-testid="control"]').fill('a');
      await expect(root).not.toHaveAttribute('data-dirty');
    });
  });

  test.describe('[data-focused]', () => {
    // FLD-FOC-04: the module reports a control that is already focused when it becomes enabled again only if it still
    // has focus; browsers move focus off a disabled control.
    test('can be re-acquired after the control is re-enabled', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="focus"]');
      const root = scope.locator('[data-testid="root"]');
      const control = scope.locator('[data-testid="first"]');

      await control.focus();
      await expect(root).toHaveAttribute('data-focused', '');

      await scope.locator('[data-toggle-disabled]').click();
      await expect(root).not.toHaveAttribute('data-focused');

      await scope.locator('[data-testid="outside"]').focus();
      await scope.locator('[data-toggle-disabled]').click();
      await settle(fixture);
      await expect(root).not.toHaveAttribute('data-focused');

      await control.focus();
      await expect(root).toHaveAttribute('data-focused', '');
    });

    // FLD-FRM-01: the unregistration of a removed control clears the focused state it owned.
    test('is removed when the focused control unmounts', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="focus"]');
      const root = scope.locator('[data-testid="root"]');

      await scope.locator('[data-testid="first"]').focus();
      await expect(root).toHaveAttribute('data-focused', '');

      await scope.locator('[data-toggle-mounted]').evaluate((element) => (element as HTMLElement).click());

      await expect(scope.locator('[data-testid="first"]')).toHaveCount(0);
      await expect(root).not.toHaveAttribute('data-focused');
      await expect(scope.locator('[data-testid="label"]')).not.toHaveAttribute('data-focused');
    });

    // FLD-FOC-04: the browser focuses the prerendered autofocus control before the runtime starts; the module reports it
    // focused when it attaches.
    test('should sync focused state when autoFocus is used with SSR', async ({ page, mode }) => {
      const html = await (await page.request.get(fixtureUrl(mode, 'field-autofocus'))).text();
      expect(html).toMatch(/<input[^>]*autofocus/);

      const fixture = await gotoField(page, mode, 'field-autofocus');
      const control = fixture.locator('[data-testid="control"]');

      await expect(control).toHaveAttribute('autofocus', '');
      await expect(control).toBeFocused();
      await expect(fixture.locator('[data-testid="root"]')).toHaveAttribute('data-focused', '');
      await expect(control).toHaveAttribute('data-focused', '');
      await expect(fixture.getByText('Name')).toHaveAttribute('data-focused', '');
    });
  });

  test.describe('keyboard', () => {
    // FFI-KEY-01, FLD-KEY-01: outside a form the Enter commit runs at the keydown.
    test('validates when Enter is pressed outside a form', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-basic');
      const scope = fixture.locator('[data-case="enter"]');
      const control = scope.locator('[data-testid="control"]');

      await control.focus();
      await control.press('Enter');

      await expect(scope).toHaveAttribute('data-validations', '1');
    });
  });

  test.describe('Field.Error', () => {
    // FLD-API-31, FLD-ARIA-05 (met on both modes: the id is published in the render that mounts the error).
    test('should set aria-describedby on the control automatically', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-error');
      const scope = fixture.locator('[data-case="describedby"]');
      const errorId = await scope.locator('[data-testid="error"]').getAttribute('id');

      expect(errorId).toBeTruthy();
      await expect(scope.locator('[data-testid="control"]')).toHaveAttribute('aria-describedby', errorId!);
    });

    // FFI-FRM-06: the browser's own valueMissing, deferred until the submission.
    test('should show error messages by default', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-error');
      const scope = fixture.locator('[data-case="default"]');
      const control = scope.locator('[data-testid="control"]');
      const error = scope.locator('[data-testid="error"]');
      await expect(error).toHaveCount(0);

      await control.focus();
      await control.fill('a');
      await control.fill('');
      await control.blur();
      await settle(fixture);
      await expect(error).toHaveCount(0);

      await scope.getByRole('button', { name: 'submit' }).click();
      await expect(error).toHaveText('Message');
    });

    // FLD-ANI-02, FLD-DOM-18: C# creates the element with data-starting-style; the module removes it on the next frame,
    // so the transition from the starting style runs.
    test('triggers enter animation via data-starting-style when mounting', async ({ page, mode }) => {
      await page.addInitScript(installErrorRecorder);
      const fixture = await gotoField(page, mode, 'field-error', '?animations=1');
      const scope = fixture.locator('[data-case="enter"]');
      const error = scope.locator('[data-testid="error"]');
      await expect(error).toHaveCount(0);

      await scope.locator('[data-show]').click();

      await expect.poll(() => page.evaluate(() => window.errorTransitionEnds.filter((name) => name === 'enter').length)).toBeGreaterThan(0);
      await expect(error).toBeVisible();
      await expect(error).not.toHaveAttribute('data-starting-style');
      expect((await errorRecords(page, 'enter', (snapshot) => snapshot.present))[0]?.starting).toBe(true);
    });

    // FLD-STA-06, FLD-DOM-14, FLD-DOM-18, FLD-ANI-03: data-ending-style while the exit runs, then the element is removed.
    test('applies data-ending-style before unmount', async ({ page, mode }) => {
      await page.addInitScript(installErrorRecorder);
      const fixture = await gotoField(page, mode, 'field-error', '?animations=1');
      const scope = fixture.locator('[data-case="exit"]');
      const error = scope.locator('[data-testid="error"]');
      await expect(error).toBeVisible();

      await scope.locator('[data-hide]').click();

      await expect(error).toHaveCount(0);
      const exit = await errorRecords(page, 'exit', (snapshot) => snapshot.ending);
      expect(exit.length).toBeGreaterThan(0);
      expect(exit[0]!.present).toBe(true);
      if (mode === 'server') {
        // ADR 01's TRN-ANI-03 row (FLD-ANI-03's Server relaxation): the module hides the error at exit end; the removal
        // follows the completion message.
        expect(exit.some((snapshot) => snapshot.hidden)).toBe(true);
      }
    });
  });

  test.describe('in a Form or with Field.Validity', () => {
    // FFI-FRM-06: the browser reports valueMissing at the blur; an untouched value is not an error yet.
    test('does not publish errors while `valueMissing` is suppressed', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="suppressed"]');
      const control = scope.locator('[data-testid="control"]');

      await control.focus();
      await control.blur();
      await settle(fixture);

      await expect(scope).toHaveAttribute('data-valid', 'true');
      await expect(scope).toHaveAttribute('data-errors', '');
      await expect(scope).toHaveAttribute('data-error', '');
    });

    // FLD-EDGE-12: a value written by a script and then blurred is validated from the element.
    test('should apply [data-field] style hooks to field components', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="style-hooks"]');
      const control = scope.locator('[data-testid="control"]');
      const parts = ['control', 'label', 'description'].map((part) => scope.locator(`[data-testid="${part}"]`));
      for (const part of parts) {
        await expect(part).not.toHaveAttribute('data-valid');
      }
      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);

      await control.focus();
      await control.fill('a');
      await control.fill('');
      await control.blur();

      for (const part of [...parts, scope.locator('[data-testid="error"]')]) {
        await expect(part).toHaveAttribute('data-invalid', '');
      }

      await control.evaluate((input) => {
        (input as HTMLInputElement).value = 'value';
        (input as HTMLInputElement).focus();
        (input as HTMLInputElement).blur();
      });

      for (const part of parts) {
        await expect(part).toHaveAttribute('data-valid', '');
      }
      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);
    });

    // FLD-FRM-01: the values a validator receives come from the registered fields of the moment.
    test('unmounted fields are excluded from the validate fn', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="unmounted"]');

      await scope.getByRole('button', { name: 'submit' }).click();
      await expect(scope).toHaveAttribute('data-calls', 'input1=one&input2=two');

      await scope.getByRole('checkbox').click();
      await scope.getByRole('button', { name: 'submit' }).click();

      await expect(scope).toHaveAttribute('data-calls', 'input1=one&input2=two|input2=two');
      await expect(scope).toHaveAttribute('data-submits', '2');
    });

    // FFI-FRM-17 (2026-12-02): a CheckboxGroup's boxes register through their Field.Items; once the field's name is
    // removed the group's value has no key, so the submission is empty. The clicks follow each other with no barrier.
    test('excludes registration-gated controls from onFormSubmit when their field name is removed', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="registration-gated"]');

      await scope.getByRole('button', { name: 'submit' }).click();

      await expect(scope).toHaveAttribute('data-submits', '1');
      await expect(scope).toHaveAttribute('data-values', 'fruits=apple');

      await scope.getByRole('button', { name: 'Clear name' }).click();
      await scope.getByRole('button', { name: 'submit' }).click();

      await expect(scope).toHaveAttribute('data-submits', '2');
      await expect(scope).toHaveAttribute('data-values', '');
    });

    test('uses the Field.Control name for form submission and form validation values', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="control-name"]');

      await scope.getByRole('button', { name: 'submit' }).click();

      await expect(scope).toHaveAttribute('data-values', 'email=one@example.com&confirmEmail=one@example.com');
      await expect(scope).toHaveAttribute('data-calls', /(^|\|)email=one@example\.com&confirmEmail=one@example\.com$/);
    });
  });

  test.describe('Field.Control in a Form', () => {
    // FLD-FRM-17, FFI-FRM-32 (Server: the re-commit runs after the render, a round trip later; ADR 01's FLD-FRM-17 row).
    test('validates the final controlled value when it is normalized on blur', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="normalized"]');
      const control = scope.locator('[data-testid="control"]');

      await control.fill('foo ');
      await control.blur();

      await expect(scope).toHaveAttribute('data-calls', /\|foo$/);
      await expect(scope.locator('[data-testid="error"]')).toHaveText('Invalid email');
    });

    test('keeps the final async validation when a controlled value is normalized on blur', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="normalized-async"]');
      const control = scope.locator('[data-testid="control"]');

      await control.fill('foo ');
      await control.blur();
      await expect(scope).toHaveAttribute('data-calls', 'foo |foo');

      await scope.locator('[data-resolve-final]').click();
      await expect(scope.locator('[data-testid="error"]')).toHaveText('Invalid email');

      await scope.locator('[data-resolve-stale]').click();
      await settle(fixture);
      await expect(scope.locator('[data-testid="error"]')).toHaveText('Invalid email');
    });

    test('does not validate when a controlled value is reset to the initial value on blur', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="reset-initial"]');
      const control = scope.locator('[data-testid="control"]');

      await control.fill('foo');
      await control.blur();
      await expect(control).toHaveValue('');
      await settle(fixture);

      await expect(scope.locator('[data-testid="error"]')).toHaveCount(0);
    });

    // FLD-KEY-01, FFI-KEY-01, FRM-DOM-03, FRM-KEY-01: the browser's implicit submission validates once.
    test('validates once when Enter implicitly submits a form', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="enter-submits"]');

      await scope.locator('[data-testid="control"]').press('Enter');

      await expect(scope).toHaveAttribute('data-submits', '1');
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-calls', '1');
    });

    test('validates when Enter does not implicitly submit the form', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="enter-no-submit"]');

      await scope.locator('[data-testid="control"]').press('Enter');

      await expect(scope).toHaveAttribute('data-calls', '1');
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-submits', '0');
    });

    test('validates when a disabled submit button blocks implicit submission', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="enter-disabled-submit"]');

      await scope.locator('[data-testid="control"]').press('Enter');

      await expect(scope).toHaveAttribute('data-calls', '1');
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-submits', '0');
    });

    // FLD-KEY-04: the deferred commit reads the value the form's own keydown handler set.
    test('validates the latest value when Enter does not submit the form', async ({ page, mode }) => {
      const fixture = await gotoField(page, mode, 'field-form');
      const scope = fixture.locator('[data-case="enter-latest"]');
      const control = scope.locator('[data-testid="control"]');

      await control.focus();
      await control.press('Enter');

      await expect(scope).toHaveAttribute('data-count', '1');
      await expect(scope).toHaveAttribute('data-last', '');
    });
  });

  // ADR 05 Amendments 2026-10-22, verification item 5: inside Blazor's EditForm the control notifies the EditContext,
  // takes the property's name, and the field shows the DataAnnotations messages as its invalid state.
  test('@verifies ADR-05/5 participates in a cascaded EditContext', async ({ page, mode }) => {
    const fixture = await gotoField(page, mode, 'field-edit-form');
    const control = fixture.locator('[data-testid="control"]');
    const root = fixture.locator('[data-testid="root"]');

    await expect(control).toHaveAttribute('name', 'Email');

    await fixture.getByRole('button', { name: 'Submit' }).click();
    await expect(fixture).toHaveAttribute('data-invalid-submits', '1');
    await expect(fixture.getByText('The email is required.')).toBeVisible();
    await expect(root).toHaveAttribute('data-invalid', '');
    await expect(control).toHaveAttribute('aria-invalid', 'true');

    await control.fill('not an email');
    await expect(fixture.getByText('The email is not valid.')).toBeVisible();
    await expect(root).toHaveAttribute('data-invalid', '');

    await control.fill('a@b.co');
    await expect(fixture.getByText('The email is not valid.')).toHaveCount(0);
    await expect(root).not.toHaveAttribute('data-invalid');

    await fixture.getByRole('button', { name: 'Submit' }).click();
    await expect(fixture).toHaveAttribute('data-valid-submits', '1');
  });
});

// useLabel.test.tsx's cases that render a Select (M5 track 9, final review B2), on the `select-use-label` fixture: the
// Select.Label and the non-native Field.Label of a Field holding a Select; and its Combobox.Label case (M6 track 11, issue
// 265), on the `combobox-use-label` fixture.
test.describe('useLabel', () => {
  for (const [labelType, fixtureName, label] of [
    ['Select.Label', 'select-use-label', 'select'],
    ['Combobox.Label', 'combobox-use-label', undefined],
    ['Field.Label', 'select-use-label', 'field'],
  ] as const) {
    test.describe(labelType, () => {
      // FFI-PTR-01
      test('focuses the trigger without opening the popup in the document', async ({ page, mode }) => {
        // Combobox.Label: red on both modes from 2026-11-19 until issue 310 (2026-11-26), when the trigger began claiming its
        // id as the field's control while the input is inside the popup (ComboboxTrigger.tsx:89).
        const fixture = await gotoPopupFixture(page, mode, fixtureName, label ? { label } : {});
        const trigger = page.getByRole('combobox', { name: 'Country' });

        await page.getByText('Country', { exact: true }).click();

        await expect(trigger).toBeFocused();
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await settlePopup(fixture);
        expect(await openChanges(fixture)).toEqual([]);
      });

      // FFI-PTR-04 (2026-12-02, untested citations): Blazor renders into the document, so the spec moves the field into an
      // open shadow root first, as "preserves native label activation inside a shadow root" does; with an outer matching
      // id an unrelated input in the document carries the trigger's id.
      for (const outerMatchingId of [false, true]) {
        test(`focuses the trigger in its shadow root without opening the popup (outer matching ID: ${outerMatchingId})`, { tag: '@coverage' }, async ({ page, mode }) => {
          const fixture = await gotoPopupFixture(page, mode, fixtureName, label ? { label } : {});
          await settlePopup(fixture);
          const host = await moveIntoShadowRoot(fixture, outerMatchingId);

          await host.getByText('Country', { exact: true }).click();

          const state = await host.evaluate((element) => {
            const trigger = element.shadowRoot!.querySelector('[role="combobox"]');
            return {
              shadowActive: element.shadowRoot!.activeElement === trigger,
              documentActive: document.activeElement === element,
              expanded: trigger?.getAttribute('aria-expanded') ?? null,
            };
          });
          expect(state).toEqual({ shadowActive: true, documentActive: true, expanded: 'false' });
          await settlePopup(fixture);
          expect(await openChanges(fixture)).toEqual([]);
        });
      }
    });
  }

  // FFI-PTR-04, FFI-ALG-08 (2026-12-02): a Combobox without a Field (`?field=none`), its label moved into a shadow root.
  test('focuses a control in the light DOM from a label in a shadow root', { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'combobox-use-label', { field: 'none' });
    // Every attach of the first render lands before the spec moves the parts.
    await settlePopup(fixture);
    await fixture.getByText('Country', { exact: true }).evaluate((label) => {
      const host = document.createElement('div');
      host.setAttribute('data-label-host', '');
      label.parentElement!.appendChild(host);
      const container = document.createElement('div');
      const shadowRoot = host.attachShadow({ mode: 'open' });
      shadowRoot.appendChild(container);
      // Registered as the portal module registers a shadow root it moves nodes into (ADR 04 Amendments 2026-10-28).
      (((globalThis as unknown as Record<symbol, Map<Node, number> | undefined>)[Symbol.for('iodine.shadowRoots')] ??= new Map()).set(shadowRoot, 1));
      container.appendChild(label);
    });

    await page.locator('[data-label-host]').getByText('Country', { exact: true }).click();

    await expect(page.getByRole('combobox')).toBeFocused();
  });

  test('focuses a control in an ancestor shadow root from a label in a nested shadow root', { tag: '@coverage' }, async ({ page, mode }) => {
    const fixture = await gotoPopupFixture(page, mode, 'combobox-use-label', { field: 'none' });
    // Every attach of the first render lands before the spec moves the parts.
    await settlePopup(fixture);
    const trigger = page.getByRole('combobox');
    await fixture.getByText('Country', { exact: true }).evaluate((label, triggerId) => {
      const trigger = document.getElementById(triggerId)!;
      const outerHost = document.createElement('div');
      outerHost.setAttribute('data-outer-host', '');
      const outerShadowRoot = outerHost.attachShadow({ mode: 'open' });
      const outerContainer = document.createElement('div');
      const innerHost = document.createElement('div');
      const innerContainer = document.createElement('div');
      const innerShadowRoot = innerHost.attachShadow({ mode: 'open' });
      innerShadowRoot.appendChild(innerContainer);
      outerShadowRoot.append(outerContainer, innerHost);
      // Registered as the portal module registers a shadow root it moves nodes into (ADR 04 Amendments 2026-10-28).
      const roots = (globalThis as unknown as Record<symbol, Map<Node, number> | undefined>)[Symbol.for('iodine.shadowRoots')] ??= new Map();
      roots.set(outerShadowRoot, 1);
      roots.set(innerShadowRoot, 1);
      label.parentElement!.appendChild(outerHost);
      innerContainer.appendChild(label);
      outerContainer.appendChild(trigger);
    }, await trigger.getAttribute('id') ?? 'country');

    await page.locator('[data-outer-host]').getByText('Country', { exact: true }).click();

    const focused = await page.locator('[data-outer-host]').evaluate((host) => {
      const active = host.shadowRoot!.activeElement;
      return active?.getAttribute('role') === 'combobox' && active === host.shadowRoot!.querySelector('[role="combobox"]');
    });
    expect(focused).toBe(true);
  });

  // FFI-PTR-01 (2026-12-02): Base UI renders into a container that is not in the document. A Blazor root renders into
  // the document, so the spec takes the rendered field out of it before the label's click.
  test('does not throw when a label is clicked in a detached React root', { tag: '@coverage' }, async ({ page, mode }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const fixture = await gotoPopupFixture(page, mode, 'select-use-label', { label: 'field' });
    // Every attach of the first render lands before the spec moves the parts.
    await settlePopup(fixture);

    const windowErrors = await fixture.getByText('Country', { exact: true }).evaluate(async (label) => {
      const trigger = document.querySelector('[role="combobox"]')!;
      let root: Element = label;
      while (!root.contains(trigger)) {
        root = root.parentElement!;
      }
      root.remove();
      const caught: string[] = [];
      const handleError = (event: ErrorEvent) => {
        event.preventDefault();
        caught.push(event.message);
      };
      window.addEventListener('error', handleError);
      try {
        (label as HTMLElement).click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        window.removeEventListener('error', handleError);
      }
      return caught;
    });
    await settlePopup(fixture);

    expect(windowErrors).toEqual([]);
    expect(errors).toEqual([]);
  });
});

/**
 * Moves the element that holds both the label "Country" and the trigger into an open shadow root whose host takes its
 * place; with `outerMatchingId`, an unrelated input with the trigger's id goes before the host, in the document.
 */
async function moveIntoShadowRoot(fixture: Locator, outerMatchingId: boolean): Promise<Locator> {
  await fixture.getByText('Country', { exact: true }).evaluate((label, outer) => {
    const trigger = document.querySelector('[role="combobox"]')!;
    let root: Element = label;
    while (!root.contains(trigger)) {
      root = root.parentElement!;
    }
    const host = document.createElement('div');
    host.setAttribute('data-shadow-host-of', 'use-label');
    root.parentElement!.insertBefore(host, root);
    if (outer) {
      const input = document.createElement('input');
      input.id = trigger.id;
      input.setAttribute('aria-label', 'Unrelated control');
      host.parentElement!.insertBefore(input, host);
    }
    const container = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    shadowRoot.appendChild(container);
    // Blazor resolves an element reference in the document only; the port resolves one inside a shadow root the portal
    // module registered (ADR 04 Amendments 2026-10-28), the one way it places parts in a shadow root. The spec's move
    // stands in for Base UI's portal into the shadow root, so it registers the root the same way, and a part that mounts
    // after the move (the Select's popup, on the trigger's first focus) attaches as it would there.
    (((globalThis as unknown as Record<symbol, Map<Node, number> | undefined>)[Symbol.for('iodine.shadowRoots')] ??= new Map()).set(shadowRoot, 1));
    container.appendChild(root);
  }, outerMatchingId);
  return fixture.page().locator('[data-shadow-host-of="use-label"]');
}

// FieldRoot.test.tsx's Select title (M5 track 9, final review B2), on the prerendered `field-select-prerender` fixture. Base
// UI reads the server markup, hydrates and toggles; here the static response is the server markup and the page is the
// hydrated one, whose label keeps the id the server rendered (the generated ids are stable across server and client).
test.describe('<Field.Root />', () => {
  // FFI-FRM-34 as the port reads it (ADR 01 Amendments 2026-10-22, "label and legend ids publish in the creating batch";
  // issue 227, settled 2026-11-11): Field.Label publishes its id while it initializes, so the static response already
  // carries the association, to a label that is present. Base UI asserts its absence only because it registers after
  // hydration (FST-DOM-08's SSR titles read the same way).
  test('keeps `aria-labelledby` valid when toggling from Checkbox.Root to Select.Root after hydration', async ({ page, mode }) => {
    const html = await (await page.request.get(fixtureUrl(mode, 'field-select-prerender'))).text();
    const labelId = html.match(/<div[^>]*data-testid="label"[^>]*>/)?.[0].match(/ id="([^"]+)"/)?.[1];
    const checkboxTag = html.match(/<[a-z]+[^>]*data-testid="checkbox"[^>]*>/)?.[0];
    expect(labelId).toBeTruthy();
    expect(checkboxTag).toBeTruthy();
    expect(checkboxTag).toContain(`aria-labelledby="${labelId}"`);

    const fixture = await gotoFixture(page, mode, 'field-select-prerender');
    await expect(fixture.getByTestId('label')).toHaveAttribute('id', labelId!);
    await expect(fixture.getByTestId('checkbox')).toHaveAttribute('aria-labelledby', labelId!);

    await fixture.getByRole('button', { name: 'Toggle' }).click();
    await expect(fixture.getByTestId('trigger')).toHaveAttribute('aria-labelledby', labelId!);

    await fixture.getByRole('button', { name: 'Toggle' }).click();
    await expect(fixture.getByTestId('checkbox')).toHaveAttribute('aria-labelledby', labelId!);
  });

  // FLD-EDGE-09 (the field and form audit's F9): with no label, the static response carries no association.
  test('does not set `aria-labelledby` during SSR when Field.Label is absent', { tag: '@coverage' }, async ({ page, mode }) => {
    const html = await (await page.request.get(fixtureUrl(mode, 'field-label-prerender'))).text();
    const absent = html.slice(html.indexOf('data-case="absent"'), html.indexOf('data-case="removed"'));
    const triggerTag = absent.match(/<[a-z]+[^>]*data-testid="trigger"[^>]*>/)?.[0];

    expect(triggerTag).toBeTruthy();
    expect(triggerTag).not.toContain('aria-labelledby');
  });

  // FLD-ARIA-01, FLD-ARIA-06 (the field and form audit's F9), read as the title above it (issue 227's deviation): the static
  // response already carries the association to the present label; once the label is removed, so is the reference.
  test('removes `aria-labelledby` when Field.Label is removed after hydration', { tag: '@coverage' }, async ({ page, mode }) => {
    const html = await (await page.request.get(fixtureUrl(mode, 'field-label-prerender'))).text();
    const removed = html.slice(html.indexOf('data-case="removed"'));
    const labelId = removed.match(/<div[^>]*data-testid="label"[^>]*>/)?.[0].match(/ id="([^"]+)"/)?.[1];
    expect(labelId).toBeTruthy();
    expect(removed.match(/<[a-z]+[^>]*data-testid="trigger"[^>]*>/)?.[0]).toContain(`aria-labelledby="${labelId}"`);

    const fixture = await gotoFixture(page, mode, 'field-label-prerender');
    const scope = fixture.locator('[data-case="removed"]');
    await expect(scope.getByTestId('trigger')).toHaveAttribute('aria-labelledby', labelId!);

    await scope.getByRole('button', { name: 'Remove Label' }).click();

    await expect(scope.getByTestId('label')).toHaveCount(0);
    await expect(scope.getByTestId('trigger')).not.toHaveAttribute('aria-labelledby');
  });
});

// FLD-FOC-01 on Server (2026-12-16). Blazor sends the value of a form element with every event it dispatches from it
// (`eventFieldInfo.fieldValue`), whatever the event, and the hub closes the connection at a message over 32 KB. A focus
// handler of the part's own therefore made the focus of a long text close it; the reconnect dialog then gave the focus
// back to the control, which closed it again, about 70 times a second until the page was reloaded.
test.describe('<Field.Control /> with a text longer than a hub message', () => {
  /** Counts the connections the page opens from now on. */
  function countConnections(page: Page): () => number {
    let connections = 0;
    page.on('websocket', (socket) => {
      if (socket.url().includes('/_blazor')) connections += 1;
    });
    return () => connections;
  }

  test('keeps the connection when the control receives focus', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'the message limit exists on Server only');
    const connections = countConnections(page);
    const fixture = await gotoField(page, mode, 'field-long-text');

    await fixture.getByTestId('filled').focus();

    await expect(fixture.getByTestId('filled-root')).toHaveAttribute('data-focused', '');
    await settle(fixture);
    expect(connections()).toBe(1);
  });

  test('reconnects once, not in a loop, when the pasted text exceeds the limit', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'the message limit exists on Server only');
    const connections = countConnections(page);
    const fixture = await gotoField(page, mode, 'field-long-text');

    await fixture.getByTestId('empty').fill('x'.repeat(40_000));

    // The edit itself is over the limit, as it is for a plain `<input @bind>`: the connection closes and comes back.
    await expect.poll(connections).toBe(2);
    await settle(fixture);
    await expect(fixture.getByTestId('empty-root')).toHaveAttribute('data-focused', '');
    await settle(fixture);
    expect(connections()).toBe(2);
  });

  // ADR 21 Amendments 2026-12-30, "a message too long to be sent again": a lost edit goes again after five seconds.
  test('port: a text over the limit is not sent again', async ({ page, mode }) => {
    test.skip(mode !== 'server', 'the message limit exists on Server only');
    const connections = countConnections(page);
    const fixture = await gotoField(page, mode, 'field-long-text');

    await fixture.getByTestId('empty').fill('x'.repeat(40_000));
    await expect.poll(connections).toBe(2);
    await page.waitForTimeout(8_000);

    expect(connections()).toBe(2);
  });

  for (const [name, path, slot] of [['NumberField', 'number-field-input?case=basic', 'input'], ['OtpField', 'otp-field-basic', 'slot-0']] as const) {
    test(`port: a text of 40,000 characters pasted into a ${name} leaves the connection open`, async ({ page, mode }) => {
      test.skip(mode !== 'server', 'the message limit exists on Server only');
      const connections = countConnections(page);
      await page.goto(`/server/${path}`);
      await expect(page.locator('[data-interactive="true"][data-attached="true"]')).toBeAttached();

      await page.getByTestId(slot).evaluate((input: HTMLInputElement) => {
        input.focus();
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', { value: { getData: () => '7'.repeat(40_000) } });
        input.dispatchEvent(event);
      });
      await page.waitForTimeout(3_000);

      expect(connections()).toBe(1);
      await expect(page.getByTestId(slot)).toHaveValue(name === 'OtpField' ? '7' : '0');
    });
  }
});
