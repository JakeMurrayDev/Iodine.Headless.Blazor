---
title: Field
subtitle: A component that provides labeling and validation for form controls.
description: An unstyled, accessible Blazor field component that provides labeling and validation for form controls.
---

<demo name="field/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<FieldRoot>
    <FieldLabel />
    <FieldControl />
    <FieldDescription />
    <FieldItem />
    <FieldError />
    <FieldValidity Context="validity">...</FieldValidity>
</FieldRoot>
```

`FieldControl` renders an `input`; native constraints such as `required`, `type` and `pattern` are ordinary attributes and drive the field's validation. `FieldError` shows the field's message, or, with `Match` (for example `Match="ValidityFlag.ValueMissing"`), only while that validity flag is set. `FieldValidity` passes the field's validity state to its child content.

Inside an `EditForm`, a control bound with `@bind-Value` (or `@bind-Checked`) also joins Blazor's `EditContext`: the field becomes invalid on the context's validation messages, and `FieldError` shows them. See [Form](/components/form).

## API reference

### Root

<api part="FieldRoot"></api>

### Label

<api part="FieldLabel"></api>

### Control

<api part="FieldControl"></api>

### Description

<api part="FieldDescription"></api>

### Item

<api part="FieldItem"></api>

### Error

<api part="FieldError"></api>

### Validity

<api part="FieldValidity"></api>
