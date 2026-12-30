---
title: Radio Group
subtitle: Provides shared state to a series of radio buttons.
description: An unstyled, accessible Blazor radio group component that provides shared state to a series of radio buttons.
---

<demo name="radio-group/hero"></demo>

## Usage guidelines

- **Form controls must have an accessible name**: give it one with `<label>` elements, or the `Field` and `Fieldset` components. See [Labeling a radio group](#labeling-a-radio-group).

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<RadioGroup TValue="string">
    <RadioRoot Value="@("ssd")">
        <RadioIndicator />
    </RadioRoot>
</RadioGroup>
```

`RadioGroup` and `RadioRoot` are generic over the type of the value, `TValue`. Razor infers it from the group's `Value`, `@bind-Value` or `DefaultValue`, and each `RadioRoot` takes it from its group; a string value written in markup needs the `@("…")` form so that Razor reads it as C#. Write `TValue` when nothing determines it, for example `TValue="int?"` on each radio to let `null` clear the selection.

## Examples

### Labeling a radio group

Label the group with `aria-labelledby` and a sibling label element:

```razor title="Using aria-labelledby to label a radio group"
<div id="storage-type-label">Storage type</div>
<RadioGroup TValue="string" aria-labelledby="storage-type-label">...</RadioGroup>
```

An enclosing `<label>` is the simplest labeling pattern for each radio:

```razor title="Using an enclosing label to label a radio button"
<label>
    <RadioRoot Value="@("ssd")" />
    SSD
</label>
```

### Rendering as a native button

By default, `RadioRoot` renders a `<span>` element, so that an enclosing label works. Render each radio as a native button when you use sibling labels (`for` and `id`):

```razor title="Sibling label pattern with a native button"
<div id="storage-type">Storage type</div>
<RadioGroup DefaultValue="@("ssd")" aria-labelledby="storage-type">
    <div>
        <label for="storage-type-ssd">SSD</label>
        <RadioRoot Value="@("ssd")" id="storage-type-ssd" NativeButton="true">
            <Render><button></button></Render>
            <ChildContent><RadioIndicator /></ChildContent>
        </RadioRoot>
    </div>
</RadioGroup>
```

A native button inside a wrapping label also works with `RenderFunction`, which places the hidden input outside the label and so keeps the HTML valid:

```razor title="Render function"
<div id="storage-type">Storage type</div>
<RadioGroup DefaultValue="@("ssd")" aria-labelledby="storage-type">
    <RadioRoot Value="@("ssd")" NativeButton="true">
        <RenderFunction Context="props">
            <label>
                <button @attributes="props.Attributes"></button>
                SSD
            </label>
        </RenderFunction>
    </RadioRoot>
</RadioGroup>
```

### Form integration

Use [Field](/components/field) and [Fieldset](/components/fieldset) to label the group and integrate it with a form. The fieldset renders as the group through `RenderFunction`, so its legend labels the group:

```razor title="Using a radio group in a form"
<Form>
    <FieldRoot Name="storageType">
        <FieldsetRoot>
            <RenderFunction Context="fieldset">
                <RadioGroup TValue="string" @attributes="fieldset.Attributes">@fieldset.ChildContent</RadioGroup>
            </RenderFunction>
            <ChildContent>
                <FieldsetLegend>Storage type</FieldsetLegend>
                <FieldItem>
                    <FieldLabel>
                        <RadioRoot TValue="string" Value="@("ssd")" />
                        SSD
                    </FieldLabel>
                </FieldItem>
                <FieldItem>
                    <FieldLabel>
                        <RadioRoot TValue="string" Value="@("hdd")" />
                        HDD
                    </FieldLabel>
                </FieldItem>
            </ChildContent>
        </FieldsetRoot>
    </FieldRoot>
</Form>
```

Inside an `EditForm`, `@bind-Value` on the group also connects it to Blazor's `EditContext`, so `DataAnnotationsValidator` and `ValidationMessage` work with it.

## API reference

### RadioGroup

<api part="RadioGroup"></api>

### Root

<api part="RadioRoot"></api>

### Indicator

<api part="RadioIndicator"></api>
