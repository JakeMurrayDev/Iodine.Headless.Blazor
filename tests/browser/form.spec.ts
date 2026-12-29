import { type Locator, type Route } from '@playwright/test';
import { test, expect, fixtureUrl, Fixture, holdCircuit, type Page, type RenderMode } from './helpers';

// The [L4] rows of docs/components/form.md that render only Form and Field parts (PR 2 of M2, issue 78), those that
// render Field.Error (PR 1c), and the relaxation of FRM-EVT-01 asserted on both render modes: the form module prevents
// every native submit and re-issues it with requestSubmit(submitter) once C# answers. Titles are Base UI's
// (Form.test.tsx) except the port's own, which name their row. A submission is observed through a submit listener the spec
// adds to the form, after the module's: it records the submitter, defaultPrevented and the native form data of every
// submit event and stops the navigation of a re-issued one itself.

type FixtureName =
  | 'form-submit'
  | 'form-blocked'
  | 'form-validators'
  | 'form-native-validation'
  | 'form-external-errors'
  | 'form-errors'
  | 'form-registration'
  | 'form-actions'
  | 'form-reset'
  | 'form-switch';

interface RecordedSubmit {
  prevented: boolean;
  submitter: string | null;
}

interface RecordedFormData {
  prevented: boolean;
  entries: [string, string][];
}

/** Opens a Form fixture and waits until every form and control has the form module attached. */
async function gotoForm(page: Page, mode: RenderMode, name: FixtureName, query = ''): Promise<Locator> {
  await page.goto(`${fixtureUrl(mode, name)}${query}`, { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  await page.locator(Fixture.interactive(name)).first().waitFor({ state: 'attached' });
  const fixture = page.locator(Fixture.container(name));
  await expect(fixture).toHaveAttribute('data-attached', 'true');
  return fixture;
}

/** A barrier: clicks the fixture's sync button and waits for C# to count it (one circuit's messages run in order). */
async function settle(fixture: Locator): Promise<void> {
  const before = Number(await fixture.getAttribute('data-sync'));
  await fixture.locator('[data-sync-button]').evaluate((element) => (element as HTMLElement).click());
  await expect(fixture).toHaveAttribute('data-sync', String(before + 1));
}

/** Adds the recording submit listener to a form; returns a reader of what it recorded. */
async function recordSubmits(form: Locator): Promise<() => Promise<RecordedSubmit[]>> {
  await form.evaluate((element) => {
    const records: RecordedSubmit[] = [];
    (element as HTMLElement & { recordedSubmits?: RecordedSubmit[] }).recordedSubmits = records;
    element.addEventListener('submit', (event) => {
      records.push({ prevented: event.defaultPrevented, submitter: (event as SubmitEvent).submitter?.id ?? null });
      event.preventDefault();
    });
  });
  return () => form.evaluate((element) => [...((element as HTMLElement & { recordedSubmits?: RecordedSubmit[] }).recordedSubmits ?? [])]);
}

/** Adds a submit listener that records the native form data of every submit event (FRM-FRM-08); returns its reader. */
async function recordFormData(form: Locator): Promise<() => Promise<RecordedFormData[]>> {
  await form.evaluate((element) => {
    const records: RecordedFormData[] = [];
    (element as HTMLElement & { recordedFormData?: RecordedFormData[] }).recordedFormData = records;
    element.addEventListener('submit', (event) => {
      const entries = [...new FormData(element as HTMLFormElement).entries()].map(([key, value]) => [key, String(value)] as [string, string]);
      records.push({ prevented: event.defaultPrevented, entries });
      event.preventDefault();
    });
  });
  return () => form.evaluate((element) => [...((element as HTMLElement & { recordedFormData?: RecordedFormData[] }).recordedFormData ?? [])]);
}

test.describe('Form', () => {
  // FRM-EVT-01, FRM-EVT-02 (§9: the native submit is always prevented, on both modes): the module prevents the submit,
  // C# validates and runs OnSubmit, then the module re-issues the submission once with the same submitter.
  test('prevents the native submit and re-issues it with the same submitter once C# answers', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="onsubmit"]');
    const recorded = await recordSubmits(scope.locator('[data-testid="form"]'));

    await scope.locator('#second-submitter').click();

    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect.poll(recorded).toEqual([
      { prevented: true, submitter: 'second-submitter' },
      { prevented: false, submitter: 'second-submitter' },
    ]);
  });

  // FRM-EVT-01, FFI-EVT-01 (the field and form audit's F5): Base UI submits inside the submit event, so the browser posts
  // what was validated. C#'s answer is held while the user types into the field; the re-issued submission must then post a
  // value C# validated, so the module asks again instead of re-issuing over a changed control.
  // Server-only bug: on WebAssembly C# answers before the user can type, so the title passes there on the base as well.
  test('port: a re-issued submission posts only values C# validated', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnSubmitRequest'),
      // C#'s answer to the request, the verdict's JSON escaped as `\u0022` inside the invocation's result.
      from: (text) => text.includes('\\u0022verdict\\u0022'),
    });
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="onsubmit"]');
    const email = scope.getByTestId('email');
    const recorded = await recordFormData(scope.locator('[data-testid="form"]'));

    hold.arm();
    await scope.locator('#first-submitter').click();
    if (mode === 'server') {
      await hold.opened();
    }
    await email.press('ControlOrMeta+a');
    await email.press('ArrowRight');
    await email.pressSequentially('!');
    if (mode === 'server') {
      await hold.release();
    }

    await expect.poll(async () => (await recorded()).filter((record) => !record.prevented).length).toBe(1);
    const posted = (await recorded()).find((record) => !record.prevented)!.entries.find(([key]) => key === 'email')![1];
    await expect(scope).toHaveAttribute('data-validated', posted);
  });

  // FRM-EVT-01, FRM-EVT-02 (the review of audit F5): Base UI runs onSubmit once per submission, inside the submit event,
  // with the values the browser then posts. The answer to the submission's request is held while the user types; the
  // controls changed, so the module asks C# again, and OnSubmit must still run once, with the values that are posted.
  // Server-only bug: on WebAssembly C# answers before the user can type, so the title passes there on the base as well.
  test('port: a submission asked again after a change runs OnSubmit once', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnSubmitRequest'),
      from: (text) => text.includes('\\u0022verdict\\u0022'),
    });
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="onsubmit"]');
    const email = scope.getByTestId('email');
    const recorded = await recordFormData(scope.locator('[data-testid="form"]'));

    hold.arm();
    await scope.locator('#first-submitter').click();
    if (mode === 'server') {
      await hold.opened();
    }
    await email.press('ControlOrMeta+a');
    await email.press('ArrowRight');
    await email.pressSequentially('!');
    if (mode === 'server') {
      await hold.release();
    }

    await expect.poll(async () => (await recorded()).filter((record) => !record.prevented).length).toBe(1);
    const posted = (await recorded()).find((record) => !record.prevented)!.entries.find(([key]) => key === 'email')![1];
    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect(scope).toHaveAttribute('data-validated', posted);
  });

  // FRM-EVT-01, FFI-EVT-01 (the review of audit F5): the commit's answer, after OnSubmit ran, is held while the user types.
  // The submission must post the values OnSubmit received, and leave the field with what the user typed.
  // Server-only bug: on WebAssembly C# answers before the user can type, so the title passes there on the base as well.
  test('port: a change made while OnSubmit runs is not posted', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
    const hold = await holdCircuit(page, {
      armOn: (text) => text.includes('OnSubmitCommit'),
      from: (text) => text.includes('\\u0022verdict\\u0022'),
    });
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="onsubmit"]');
    const email = scope.getByTestId('email');
    const recorded = await recordFormData(scope.locator('[data-testid="form"]'));

    hold.arm();
    await scope.locator('#first-submitter').click();
    if (mode === 'server') {
      await hold.opened();
    }
    await email.press('ControlOrMeta+a');
    await email.press('ArrowRight');
    await email.pressSequentially('!');
    if (mode === 'server') {
      await hold.release();
    }

    await expect.poll(async () => (await recorded()).filter((record) => !record.prevented).length).toBe(1);
    const posted = (await recorded()).find((record) => !record.prevented)!.entries.find(([key]) => key === 'email')![1];
    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect(scope).toHaveAttribute('data-validated', posted);
    await expect(email).toHaveValue('a@b.co!');
  });

  // FFI-FRM-04, FLD-EVT-06 (the second review of ADR 05 Amendments 2026-12-03, item B): a submission validates each field's
  // registration, which the after-render work writes. A keystroke the consumer applies and a submission inside one round
  // trip found the element current (it shows the typed value), skipped the read, and validated the registration of the
  // value before the keystroke. The circuit's messages to the page are held from the keystroke's render until the page
  // asks for the submission.
  // Server-only bug: on WebAssembly C# renders before the next event, so the titles pass there on the base as well.
  for (const [title, submitter] of [
    ['port: a controlled edit and Enter inside one round trip submit the edited value', 'enter'],
    ['port: a controlled edit and a press of the submit button inside one round trip submit the edited value', 'button'],
  ] as const) {
    test(title, { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const hold = await holdCircuit(page, {
        from: (text) => text.includes('RenderBatch'),
        until: (text) => text.includes('OnSubmitRequest'),
      });
      const fixture = await gotoForm(page, mode, 'form-submit');
      const scope = fixture.locator('[data-case="controlled"]');
      const code = scope.getByTestId('code');
      await code.click();
      await code.pressSequentially('ab');
      await expect(code).toHaveValue('ab');
      await settle(fixture);

      hold.arm();
      await code.press('c');
      if (mode === 'server') {
        await hold.opened();
      }
      if (submitter === 'enter') {
        await code.press('Enter');
      } else {
        await scope.locator('#controlled-submitter').click();
      }
      if (mode === 'server') {
        await hold.released();
      }

      await expect(scope).toHaveAttribute('data-submits', '1');
      await expect(scope).toHaveAttribute('data-validated', 'abc');
      await expect(code).not.toHaveAttribute('aria-invalid');
    });
  }

  // FRM-EVT-01, FRM-DOM-01 (the field and form audit's F6): before the form module attaches, the prerendered form (with
  // `novalidate`) is live HTML. The runtime is held (the circuit's negotiation on Server, the runtime's WebAssembly binaries
  // on WebAssembly) while blazor.web.js and the initializers load; Enter must not submit the form natively, which would
  // navigate to `?name=Ada` with no validation at all.
  // The review of the field and form audit, item 4: the same with the Form in a component that has no render mode of its
  // own, below the root the route gives one (a page's form), which is where a Form usually sits.
  for (const [title, fixtureName] of [
    ['port: a prerendered form is not submitted natively before the form module attaches', 'form-prerender'],
    ['port: a prerendered form inside a page component is not submitted natively before the form module attaches', 'form-nested-prerender'],
  ] as const) {
    test(title, async ({ page, mode }) => {
      const held: Route[] = [];
      await page.route(mode === 'server' ? /\/_blazor\/negotiate/ : /\/_framework\/.*\.wasm(\?|$)/, (route) => {
        held.push(route);
      });
      await page.addInitScript(() => {
        window.addEventListener('submit', (event) => sessionStorage.setItem('form-prerender-submit', event.defaultPrevented ? 'prevented' : 'submitted'));
      });
      await page.goto(fixtureUrl(mode, fixtureName), { waitUntil: 'commit' });
      await page.locator(Fixture.started).waitFor({ state: 'attached' });
      const url = page.url();
      const name = page.getByTestId('name');

      await name.fill('Ada');
      await name.press('Enter');

      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('form-prerender-submit'))).not.toBeNull();
      expect(await page.evaluate(() => sessionStorage.getItem('form-prerender-submit'))).toBe('prevented');
      expect(page.url()).toBe(url);
      await expect(page.locator(Fixture.interactive(fixtureName))).toHaveCount(0);
      // The hold matched a request. The runtime may ask for its first one after all of the above, so the guard waits for it.
      await expect.poll(() => held.length).toBeGreaterThan(0);
    });
  }

  // FFI-FRM-30 (the field and form audit's F7): React keeps a controlled input's `value` attribute equal to its value, so
  // a native reset changes nothing Base UI owns. Blazor sets only the `value` property, so a reset reverted the inputs
  // whose value C# owns (a Select's hidden input, a bound Input) to their first or empty attribute while C# kept its own.
  test('port: a native reset keeps the values C# owns', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-reset');
    const hidden = fixture.locator('input[name="country"]');
    const input = fixture.getByTestId('input');
    await expect(hidden).toHaveValue('fr');
    await expect(input).toHaveValue('first');

    await input.fill('second');
    await expect(fixture).toHaveAttribute('data-value', 'second');
    await settle(fixture);
    await fixture.getByText('Reset', { exact: true }).click();
    await settle(fixture);

    await expect(hidden).toHaveValue('fr');
    await expect(input).toHaveValue('second');
    await expect(fixture).toHaveAttribute('data-value', 'second');
  });

  test('does not re-issue the submission when OnSubmit calls PreventNativeSubmit', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="vetoed"]');
    const recorded = await recordSubmits(scope.locator('[data-testid="form"]'));

    await scope.locator('#vetoed-submitter').click();
    await expect(scope).toHaveAttribute('data-submits', '1');
    await settle(fixture);

    expect(await recorded()).toEqual([{ prevented: true, submitter: 'vetoed-submitter' }]);
  });

  // FRM-API-03, FRM-EVT-03: OnFormSubmit receives the values, and the browser never submits.
  test('passes the values to OnFormSubmit and never lets the browser submit', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-submit');
    const scope = fixture.locator('[data-case="form-submit"]');
    const recorded = await recordSubmits(scope.locator('[data-testid="form"]'));

    await scope.locator('#form-submitter').click();
    await expect(scope).toHaveAttribute('data-values', 'username=alice132');
    await settle(fixture);

    expect(await recorded()).toEqual([{ prevented: true, submitter: 'form-submitter' }]);
  });

  // FRM-FOC-01 (§9: the focus lands when C# answers, on both modes), FRM-FRM-01, FRM-EVT-05.
  test('blocks submit and focuses the first invalid field across custom and native validation', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-blocked');
    const scope = fixture.locator('[data-case="custom-native"]');
    await page.evaluate(() => {
      const select = HTMLInputElement.prototype.select;
      (window as Window & { selectCalls?: number }).selectCalls = 0;
      HTMLInputElement.prototype.select = function (this: HTMLInputElement) {
        (window as Window & { selectCalls?: number }).selectCalls! += 1;
        select.call(this);
      };
    });

    await scope.getByRole('button', { name: 'Submit' }).click();

    await expect(scope.locator('[data-testid="custom"]')).toBeFocused();
    expect(await page.evaluate(() => (window as Window & { selectCalls?: number }).selectCalls)).toBe(1);
    await settle(fixture);
    await expect(scope).toHaveAttribute('data-form-submits', '0');
    await expect(scope.locator('[data-testid="native"]')).toHaveAttribute('aria-invalid', 'true');
  });

  // FRM-FOC-01's document order (the port's title; Base UI's renders Checkbox): keyed fields reversed keep their
  // registrations, so registration order and document order differ.
  test('focuses the first invalid control by document order after the fields are reordered', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-blocked');
    const scope = fixture.locator('[data-case="reordered"]');

    await scope.locator('[data-reverse]').click();
    await expect(scope.locator('input').first()).toHaveAttribute('data-testid', 'second');
    await scope.getByRole('button', { name: 'Submit' }).click();

    await expect(scope.locator('[data-testid="second"]')).toBeFocused();
  });

  // FRM-API-06, FRM-DOM-01: with NoValidate false the browser validates first, and no submit event reaches the form.
  test('lets the browser validate first when NoValidate is false', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-native-validation');
    const form = fixture.locator('[data-testid="form"]');
    const recorded = await recordSubmits(form);
    await expect(form).not.toHaveAttribute('novalidate');

    await fixture.getByRole('button', { name: 'Submit' }).click();
    await settle(fixture);

    expect(await recorded()).toEqual([]);
    await expect(fixture).toHaveAttribute('data-submits', '0');
    expect(await fixture.locator('[data-testid="control"]').evaluate((input) => (input as HTMLInputElement).validity.valueMissing)).toBe(true);
    await expect(fixture.locator('[data-testid="control"]')).toBeFocused();
  });

  // FRM-FOC-02, FFI-FOC-03 (the port's title; Base UI's render Field.Error and land with PR 1c): after a passed
  // submission, the first change of the errors focuses the first invalid field, once, after the render.
  test('focuses the first invalid field when errors arrive after a passed submission', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-external-errors');
    await recordSubmits(fixture.locator('[data-testid="form"]'));

    await fixture.getByRole('button', { name: 'Submit' }).click();
    await expect(fixture).toHaveAttribute('data-form-submits', '1');
    await fixture.locator('[data-set-errors]').click();

    await expect(fixture.locator('[data-testid="second"]')).toBeFocused();
    await expect(fixture.locator('[data-testid="second"]')).toHaveAttribute('aria-invalid', 'true');
  });

  // FRM-KEY-01: a click on a button with no type submits through the same pipeline.
  test('does not submit if there are errors', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-errors');
    const scope = fixture.locator('[data-case="required"]');

    await scope.getByRole('button', { name: 'Submit' }).click();

    await expect(scope.locator('[data-testid="error"]')).toBeVisible();
    await settle(fixture);
    await expect(scope).toHaveAttribute('data-submits', '0');
  });

  // FRM-FOC-02, FFI-FOC-03: errors set after a passed submission focus the first invalid field once, after the render.
  test('focuses asynchronously replaced external errors and clears only the changed own property', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-errors');
    const scope = fixture.locator('[data-case="async-replaced"]');

    await scope.getByRole('button', { name: 'Submit' }).click();

    await expect(scope.locator('[data-testid="first"]')).toBeFocused();
    await expect(scope.locator('[data-testid="first-error"]')).toHaveText('First error');
    await expect(scope.locator('[data-testid="second-error"]')).toHaveText('Second error');

    await scope.locator('[data-testid="first"]').pressSequentially('a');

    await expect(scope.locator('[data-testid="first-error"]')).toHaveCount(0);
    await expect(scope.locator('[data-testid="second-error"]')).toHaveText('Second error');
  });

  // FRM-FOC-02 (and FRM-FOC-01 for the blocked submission); FRM-FRM-08: the native form data holds the controls' entries.
  test('focuses the first invalid field only on submit', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-errors');
    const scope = fixture.locator('[data-case="app"]');
    const formData = await recordFormData(scope.locator('[data-testid="form"]'));
    const submit = scope.getByRole('button', { name: 'Submit' });
    const name = scope.locator('[data-testid="name"]');
    const age = scope.locator('[data-testid="age"]');

    await submit.click();
    await expect(name).toBeFocused();
    expect((await formData())[0]?.entries).toEqual([['name', ''], ['age', '']]);

    await name.fill('John');
    await settle(fixture);
    await expect(age).not.toBeFocused();

    await submit.click();
    await expect(age).toBeFocused();

    await age.fill('42');
    await submit.click();
    await settle(fixture);
    await expect(scope.locator('[data-testid="age-error"]')).toHaveCount(0);
    await expect(age).not.toBeFocused();
  });

  test('does not swap focus immediately on change after two submissions', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-errors');
    const scope = fixture.locator('[data-case="app"]');
    await recordFormData(scope.locator('[data-testid="form"]'));
    const submit = scope.getByRole('button', { name: 'Submit' });
    const name = scope.locator('[data-testid="name"]');
    const age = scope.locator('[data-testid="age"]');

    await submit.click();
    await expect(name).toBeFocused();

    await submit.click();
    await settle(fixture);
    await name.fill('John');
    await settle(fixture);

    await expect(age).not.toBeFocused();
  });

  // FRM-FRM-06, FRM-STA-03; FRM-FRM-08: the submission's native form data is the typed value.
  test('runs field validation on first change after Form error is set', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-errors');
    const scope = fixture.locator('[data-case="first-change"]');
    const formData = await recordFormData(scope.locator('[data-testid="form"]'));
    const input = scope.locator('[data-testid="name"]');

    await input.click();
    await page.keyboard.type('abcde');
    await scope.getByRole('button', { name: 'Submit' }).click();
    await expect(scope.locator('[data-testid="name-error"]')).toHaveText('submit error');
    expect((await formData())[0]?.entries).toEqual([['name', 'abcde']]);
    const before = Number(await scope.getAttribute('data-calls'));

    await input.click();
    await page.keyboard.press('Backspace');

    await expect(scope.locator('[data-testid="name-error"]')).toHaveText('field error');
    await expect(scope).toHaveAttribute('data-calls', String(before + 1));
  });

  // FFI-FRM-17: the registry follows mounting, a fieldset's disabled state and the control's.
  test('unmounted fields should be removed from the form', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-registration');
    const scope = fixture.locator('[data-case="unmounted"]');
    const submit = scope.getByRole('button', { name: 'Submit' });

    await submit.click();
    await expect(scope.locator('[data-testid="email"]')).toHaveAttribute('aria-invalid', 'true');
    await settle(fixture);
    await expect(scope).toHaveAttribute('data-submits', '0');

    await scope.getByRole('checkbox').click();
    await submit.click();
    await expect(scope).toHaveAttribute('data-submits', '1');
  });

  test('excludes disabled fieldset fields from validation and onFormSubmit values', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-registration');
    const scope = fixture.locator('[data-case="fieldset"]');

    await scope.getByRole('button', { name: 'Submit' }).click();

    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect(scope).toHaveAttribute('data-values', 'enabled=sent');
    await expect(scope.locator('[data-testid="disabled"]')).not.toHaveAttribute('aria-invalid');
  });

  test('clears invalid attributes when a field control becomes disabled', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-registration');
    const scope = fixture.locator('[data-case="control-disabled"]');
    const control = scope.locator('[data-testid="control"]');

    await scope.getByRole('button', { name: 'Submit' }).click();
    await expect(control).toHaveAttribute('aria-invalid', 'true');

    await scope.getByRole('button', { name: 'Disable' }).click();
    await expect(control).toBeDisabled();
    await expect(control).not.toHaveAttribute('aria-invalid');

    await scope.getByRole('button', { name: 'Submit' }).click();
    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect(scope).toHaveAttribute('data-values', '');
  });

  test('re-registers field controls when they become enabled again', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-registration');
    const scope = fixture.locator('[data-case="control-disabled"]');
    const control = scope.locator('[data-testid="control"]');
    const submit = scope.getByRole('button', { name: 'Submit' });

    await submit.click();
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    await settle(fixture);
    await expect(scope).toHaveAttribute('data-submits', '0');

    await scope.getByRole('button', { name: 'Disable' }).click();
    await submit.click();
    await expect(scope).toHaveAttribute('data-submits', '1');
    await expect(scope).toHaveAttribute('data-values', '');

    await scope.getByRole('button', { name: 'Enable' }).click();
    await submit.click();
    await expect(control).toHaveAttribute('aria-invalid', 'true');
    // FRM-FOC-01 (§9): the blocked submission focuses and selects the control when C# answers; typing waits for it.
    await expect(control).toBeFocused();
    await settle(fixture);
    await expect(scope).toHaveAttribute('data-submits', '1');

    await control.pressSequentially('sent');
    await submit.click();
    await expect(scope).toHaveAttribute('data-submits', '2');
    await expect(scope).toHaveAttribute('data-values', 'control=sent');
  });

  // FRM-API-05, FRM-FRM-11 (Form.test.tsx "prop: actionsRef", the App verbatim; audit F2): the validation reads every
  // control's native state, so the untouched required username is valueMissing.
  test.describe('prop: actionsRef', () => {
    test('validates the form when the `validate` method is called', async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-actions');
      await expect(fixture.getByTestId('error')).toHaveCount(0);

      await fixture.getByText('validate', { exact: true }).click();

      await expect(fixture.getByTestId('error')).toHaveCount(2);
    });

    // Coverage: the quantity's validator answers whatever the native state, so the base passes it too.
    test('validates a field when the `validate` method is called with the field name', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-actions', '?name=quantity');
      await expect(fixture.getByTestId('error')).toHaveCount(0);

      await fixture.getByText('validate', { exact: true }).click();

      await expect(fixture.getByTestId('error')).toHaveText('number field error');
    });
  });

  // FRM-EVT-02, FRM-FRM-03, FRM-FRM-04, FRM-STA-05, FFI-FRM-18, FFI-FRM-19, FFI-STR-07 (Form.test.tsx's registry titles over
  // Switch.Root; the field and form audit's F9): an unnamed field still blocks and clears, same-name fields keep their own
  // validity, and a control that takes over a field replaces its registry entry.
  test.describe('registry over Switch.Root', () => {
    test('does not submit if an unnamed registered field control is invalid', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-switch');
      const scope = fixture.locator('[data-case="unnamed"]');

      await scope.getByRole('button', { name: 'Submit' }).click();

      await expect(scope.getByRole('switch')).toHaveAttribute('aria-invalid', 'true');
      await expect(scope.getByTestId('error')).toBeAttached();
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-submits', '0');
    });

    test('clears invalid state for an unnamed registered field control on change', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-switch');
      const scope = fixture.locator('[data-case="unnamed-change"]');
      const submit = scope.getByRole('button', { name: 'Submit' });
      const control = scope.getByRole('switch');

      await submit.click();
      await expect(control).toHaveAttribute('aria-invalid', 'true');
      await expect(scope.getByTestId('error')).toBeAttached();
      await expect(scope).toHaveAttribute('data-submits', '0');

      await control.click();
      await expect(control).not.toHaveAttribute('aria-invalid');
      await expect(scope.getByTestId('error')).toHaveCount(0);

      await submit.click();
      await expect(scope).toHaveAttribute('data-submits', '1');
    });

    test('keeps same-name field validity scoped on submit', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-switch');
      const scope = fixture.locator('[data-case="same-name"]');

      await scope.getByRole('button', { name: 'Submit' }).click();

      await expect(scope.getByTestId('first')).toHaveAttribute('aria-invalid', 'true');
      await expect(scope.getByTestId('first-error')).toBeAttached();
      await settle(fixture);
      await expect(scope).toHaveAttribute('data-submits', '0');
      await expect(scope.getByTestId('second')).not.toHaveAttribute('aria-invalid');
      await expect(scope.getByTestId('second-error')).toHaveCount(0);
    });

    // FRM-FOC-01, FRM-EDGE-07: the checkboxes' toggles re-register their fields; the focus still goes to the first invalid.
    test('keeps focusing the first invalid field after a control value changes', { tag: '@coverage' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-switch');
      const scope = fixture.locator('[data-case="focus"]');
      const checkboxA = scope.getByTestId('a');
      const submit = scope.getByRole('button', { name: 'Submit' });

      await submit.click();
      await expect(checkboxA).toBeFocused();

      await checkboxA.click();
      await checkboxA.click();
      await settle(fixture);

      await submit.click();
      await expect(checkboxA).toBeFocused();
    });

    test('removes the previous registered field id when another control takes over', { tag: '@coverage-wasm' }, async ({ page, mode }) => {
      const fixture = await gotoForm(page, mode, 'form-switch');
      const scope = fixture.locator('[data-case="takeover"]');

      await scope.getByRole('button', { name: 'Submit' }).click();

      await expect(scope).toHaveAttribute('data-submits', '1');
      await expect(scope.getByTestId('error')).toHaveCount(0);
      await expect(scope.getByTestId('first')).not.toHaveAttribute('aria-invalid');
      await expect(scope.getByTestId('second')).not.toHaveAttribute('aria-invalid');
    });
  });
});

// ADR 19 verification items 3 and 4, a port addition (Base UI has no external validators): a submission waits for an
// IFormValidator the form cascades its host to. The fixture's validator holds every Submit pass until the spec presses a
// release button outside the form; OnSubmit prevents the native submission and records the email it received.
test.describe('Form external validators', () => {
  test('@verifies ADR-19/3 port: a submission waits for a pending validator and is blocked by its error', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-validators');
    const form = fixture.getByTestId('form');

    await fixture.locator('#submitter').click();
    await expect(fixture).toHaveAttribute('data-passes', '1');
    await expect(form).toHaveAttribute('data-validating', '');
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-submits', '0');

    await fixture.locator('#release-block').click();

    await expect(form).not.toHaveAttribute('data-validating');
    await expect(fixture.getByTestId('email-error')).toHaveText('Email is taken');
    await expect(fixture.getByTestId('email')).toHaveAttribute('aria-invalid', 'true');
    await expect(fixture.getByTestId('email')).toBeFocused();
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-submits', '0');
  });

  test('@verifies ADR-19/3 port: a submission whose validator passes runs OnSubmit once', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-validators');

    await fixture.locator('#submitter').click();
    await expect(fixture).toHaveAttribute('data-passes', '1');
    await fixture.locator('#release-pass').click();

    await expect(fixture).toHaveAttribute('data-submits', '1');
    await expect(fixture).toHaveAttribute('data-validated', 'a@b.co');
    await expect(fixture.getByTestId('form')).not.toHaveAttribute('data-validating');
  });

  // The commit asks again: the user typed while the pass waited, so the module's commit finds a changed control.
  test('@verifies ADR-19/3 port: a change during the await makes the commit ask again', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-validators');
    const email = fixture.getByTestId('email');

    await fixture.locator('#submitter').click();
    await expect(fixture).toHaveAttribute('data-passes', '1');
    await email.press('ControlOrMeta+a');
    await email.press('ArrowRight');
    await email.pressSequentially('m');
    await settle(fixture);
    await fixture.locator('#release-pass').click();

    // The request asked again starts a second pass, which the spec releases too.
    await expect(fixture).toHaveAttribute('data-passes', '2');
    await fixture.locator('#release-pass').click();
    await expect(fixture).toHaveAttribute('data-submits', '1');
    await expect(fixture).toHaveAttribute('data-validated', 'a@b.com');
  });

  test('@verifies ADR-19/4 port: a second submission during the await runs the callbacks once, with its own values', async ({ page, mode }) => {
    const fixture = await gotoForm(page, mode, 'form-validators');
    const email = fixture.getByTestId('email');

    await fixture.locator('#submitter').click();
    await expect(fixture).toHaveAttribute('data-passes', '1');
    await email.press('ControlOrMeta+a');
    await email.press('ArrowRight');
    await email.pressSequentially('m');
    await fixture.locator('#submitter').click();
    await expect(fixture).toHaveAttribute('data-passes', '2');
    await expect(fixture).toHaveAttribute('data-cancelled', '1');

    await fixture.locator('#release-pass').click();

    await expect(fixture).toHaveAttribute('data-submits', '1');
    await expect(fixture).toHaveAttribute('data-validated', 'a@b.com');
    await settle(fixture);
    await expect(fixture).toHaveAttribute('data-submits', '1');
  });
});
