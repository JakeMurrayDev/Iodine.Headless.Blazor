---
title: Form
subtitle: A native form element with consolidated error handling.
description: An unstyled, accessible Blazor form component with consolidated error handling.
---

<demo name="form/hero"></demo>

## Anatomy

Form is composed together with [Field](/components/field). Place them together:

```razor title="Anatomy"
<Form>
    <FieldRoot>
        <FieldLabel />
        <FieldControl />
        <FieldError />
    </FieldRoot>
</Form>
```

## Examples

### Returning errors from a server

A submission that passed validation runs `OnFormSubmit`, which can send the values to a server and wait for its answer. On Blazor Server the callback already runs on the server; on WebAssembly, send the values to an API with `HttpClient`. Give the errors the server returns to the form's `Errors` as a new `FormErrors` instance, keyed by field name: each field shows its own, and a field's error goes away as soon as its value changes.

<demo name="form/server-errors"></demo>

Give a field whose errors can come from the server a `<FieldError />` without `Match`. One with a `Match` shows only while that check fails.

### Submit form values as an object

`OnFormSubmit` receives the values of the form's named fields as `args.Values`, a read-only dictionary by field name. Read them with `TryGetValue<T>`: a `FieldControl` gives a `string`, a number field a `double`, a switch or a checkbox a `bool`. This is useful when you need to transform the values before submission, or send them to another API.

```razor title="Submission using OnFormSubmit"
<Form OnFormSubmit="SubmitAsync">
    ...
</Form>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async Task SubmitAsync(FormSubmitEventArgs args)
    {
        args.Values.TryGetValue("id", out string? id);
        args.Values.TryGetValue("quantity", out double quantity);

        var payload = new { product_id = id, order_quantity = quantity };
        await Http.PostAsJsonAsync("https://api.example.com", payload);
    }
}
```

When `OnFormSubmit` is set, the browser does not submit the form. `OnSubmit` runs first, with the same argument; call `args.PreventNativeSubmit()` in it to handle the submission yourself without `OnFormSubmit`.

### Validating with DataAnnotations

Blazor's own schema validation is DataAnnotations, through an `EditForm`. Fields work inside one: a control bound with `@bind-Value` joins the `EditForm`'s `EditContext`, so its field turns invalid on the validator's messages and `FieldError` shows them. Use `EditForm` in place of `Form`, as HTML does not nest forms.

<demo name="form/validation"></demo>

Unlike `Form`, an `EditForm` does not move the focus to the first invalid control when a submission fails. See [Moving the focus to the first invalid control](/handbook/forms#moving-the-focus-to-the-first-invalid-control).

To validate a model inside a `Form` instead, place a validator component inside it that registers an `IFormValidator` with the form's `IFormValidationHost`; the form waits for it on submission, and `FormErrorSummary` shows the messages no field shows. See [Validating with a validator component](/handbook/forms#validating-with-a-validator-component). For a one-off check, validate the values in `OnFormSubmit` and return the messages as a `FormErrors` instance mapped to each field's `Name`, as in [Returning errors from a server](#returning-errors-from-a-server).

### Fields in a hidden panel

A field in a tab or accordion panel that is hidden but still mounted takes part in validation, so an invalid one stops the submission with nothing to see. Give such fields `ValidationMode.OnBlur` or `ValidationMode.OnChange`, so the user sees the error before leaving the panel. `FormErrorSummary` doesn't help here: it shows only the messages that no field shows.

## API reference

<api part="Form"></api>

<api part="FormErrorSummary"></api>
