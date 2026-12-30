---
title: OTP Field
subtitle: A one-time password input composed of individual character slots.
description: An unstyled, accessible Blazor OTP field component for one-time password and verification code entry.
---

<demo name="otp-field/hero"></demo>

## Usage guidelines

- **Form controls must have an accessible name**: give it one with a `<label>` element or the `Field` component. See [Labeling an OTP field](#labeling-an-otp-field) and [Form integration](#form-integration).

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<OtpFieldRoot Length="6">
    <OtpFieldInput />
    <OtpFieldSeparator />
</OtpFieldRoot>
```

`Length` is required: it is the number of characters in the code. Render that many `OtpFieldInput` parts.

## Examples

### Labeling an OTP field

Pass an `Id` to `OtpFieldRoot` and use a native `<label>` with a matching `for`. The id goes on the first slot, so the label names it; add `aria-label` to the remaining slots so assistive technology can announce which slot is focused.

Optionally, add `aria-describedby` when supporting text should be announced with the field.

```razor title="OTP Field with a native label and description"
<div>
    <label for="verification-code">Verification code</label>
    <OtpFieldRoot Id="verification-code" Length="6" aria-describedby="verification-code-description">
        <OtpFieldInput />
        <OtpFieldInput aria-label="Character 2 of 6" />
        <OtpFieldInput aria-label="Character 3 of 6" />
        <OtpFieldInput aria-label="Character 4 of 6" />
        <OtpFieldInput aria-label="Character 5 of 6" />
        <OtpFieldInput aria-label="Character 6 of 6" />
    </OtpFieldRoot>
    <p id="verification-code-description">Enter the 6-character code we sent to your device.</p>
</div>
```

### Form integration

Use [Field](/components/field) to handle label associations and form integration:

```razor title="Using OTP Field in a form"
<Form>
    <FieldRoot Name="verificationCode">
        <FieldLabel>Verification code</FieldLabel>
        <FieldDescription>Enter the 6-character code we sent to your device.</FieldDescription>
        <OtpFieldRoot Length="6">
            <OtpFieldInput />
            <OtpFieldInput aria-label="Character 2 of 6" />
            <OtpFieldInput aria-label="Character 3 of 6" />
            <OtpFieldInput aria-label="Character 4 of 6" />
            <OtpFieldInput aria-label="Character 5 of 6" />
            <OtpFieldInput aria-label="Character 6 of 6" />
        </OtpFieldRoot>
    </FieldRoot>
</Form>
```

Set `AutoSubmit="true"` to submit the owning form automatically when all slots are filled, or use `OnValueComplete` to react to completion without submitting. The form is submitted right after `OnValueComplete` is called; it does not wait for work you await there. A user who also presses Enter after the last digit submits the form a second time, as in Base UI, so make sure your server accepts a code that arrives twice, or ignore submissions while one is being checked. The library's `Form` submits it once.

Bind the code with `@bind-Value`, or set `DefaultValue` and leave the field to keep its own value. Inside an `EditForm`, `@bind-Value` also connects the field to Blazor's `EditContext`, so `DataAnnotationsValidator` and `ValidationMessage` work with it.

### Alphanumeric verification codes

Use `ValidationType="OtpFieldValidationType.Alphanumeric"` for recovery, backup, or invite codes that mix letters and numbers.

<demo name="otp-field/alphanumeric"></demo>

### Grouped layouts

Wrap subsets of inputs in your own layout elements and use `OtpFieldSeparator` when you want the code presented in smaller visual chunks such as `123-456`.

<demo name="otp-field/grouped"></demo>

### Placeholder hints

`OtpFieldInput` is a real input, so the native `placeholder` attribute and CSS work as usual. This example keeps placeholder hints visible until the active slot receives focus.

<demo name="otp-field/focused-placeholder"></demo>

### Custom normalization

Use `NormalizeValue`, a `Func<string, string>`, to normalize accepted values before state updates, such as converting alphanumeric codes to uppercase. It runs after `ValidationType` filtering, and the result is filtered against `ValidationType` again. Use `ValidationType="OtpFieldValidationType.None"` when the normalizer should provide the full validation rule.

Pair custom rules with `InputMode` for keyboard hints and `OnValueInvalid` for rejected characters.

<demo name="otp-field/custom-sanitize"></demo>

### Masked entry

Set `Mask="true"` when the code should be obscured while it is being typed.

<demo name="otp-field/password"></demo>

## API reference

### Root

<api part="OtpFieldRoot"></api>

### Input

<api part="OtpFieldInput"></api>

### Separator

<api part="OtpFieldSeparator"></api>
