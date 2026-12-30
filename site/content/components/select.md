---
title: Select
subtitle: A common form component for choosing a predefined value in a dropdown menu.
description: An unstyled, accessible Blazor select component for choosing a predefined value in a dropdown menu.
---

<demo name="select/hero"></demo>

## Usage guidelines

- **Prefer Combobox for large lists**: Select is not filterable, aside from basic keyboard typeahead to find items by focusing and highlighting them. Prefer [Combobox](/components/combobox) instead of Select when the number of items is large enough to warrant filtering.
- **Special positioning behavior**: by default the select popup overlaps its trigger, so the selected item's text is aligned with the trigger's value text. This behavior [can be turned off or customized](#positioning).
- **Form controls must have an accessible name**: prefer `SelectLabel`, or give `SelectTrigger` an `aria-label` when no visible label is rendered. See [Labeling a select](#labeling-a-select).
- **Closing animations**: the popup stays rendered until its closing animation finishes.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<SelectRoot TValue="string">
    <SelectLabel />
    <SelectTrigger>
        <SelectValue />
        <SelectIcon />
    </SelectTrigger>

    <SelectPortal>
        <SelectBackdrop />
        <SelectPositioner>
            <SelectPopup>
                <SelectScrollUpArrow />
                <SelectArrow />
                <SelectList>
                    <SelectItem>
                        <SelectItemText />
                        <SelectItemIndicator />
                    </SelectItem>
                    <SelectSeparator />
                    <SelectGroup>
                        <SelectGroupLabel />
                    </SelectGroup>
                </SelectList>
                <SelectScrollDownArrow />
            </SelectPopup>
        </SelectPositioner>
    </SelectPortal>
</SelectRoot>
```

`TValue` is the type of the values the select holds. Razor infers it from `Items`, `@bind-Value` or `DefaultValue` when it can; write it when it cannot. The parts inside the root take it from the root.

## Positioning

`SelectPositioner` has a parameter called `AlignItemWithTrigger`, which makes it position the popup differently from other positioners by default. It makes the select popup overlap the trigger, so the selected item's text is aligned with the trigger's value text.

For styling, `data-side` is `"none"` on the popup and the positioner while this mode is active.

To keep the select popup from overlapping its trigger, set `AlignItemWithTrigger="false"`. While it is `true` (the default), note how it behaves:

- **Depends on the interaction type**: for usability, the aligned mode is turned off when touch was the pointer type that opened the popup.
- **Depends on the viewport space**: there must be enough room in the viewport to align the selected item's text with the trigger's value text without making the popup too short; otherwise it falls back to the default positioning. Setting `min-height` on the positioner element customizes this: a smaller value falls back less often. The trigger must also be at least 20px from the top and bottom edges of the viewport, or it falls back as well.
- **Other positioning parameters are ignored**: parameters such as `Side` or `Align` have no effect unless `AlignItemWithTrigger` is `false`, or while in fallback mode.

## Examples

### Typed wrapper component

A wrapper around Select takes the value type as its own type parameter, with `@typeparam`, and passes it on:

```razor title="MySelect.razor"
@typeparam TValue

<SelectRoot TValue="TValue" @bind-Value="Value" Items="Items">
    ...
</SelectRoot>

@code {
    [Parameter] public TValue Value { get; set; } = default!;
    [Parameter] public EventCallback<TValue> ValueChanged { get; set; }
    [Parameter] public IReadOnlyList<LabeledValue<TValue>>? Items { get; set; }
}
```

### Formatting the value

By default, `SelectValue` renders the value as text.

Passing the `Items` parameter to `SelectRoot` renders the matching label for the selected value instead. Each item is a `LabeledValue<TValue>`, a value with its label:

```razor title="Items"
<SelectRoot Items="@items">
    <SelectValue />
</SelectRoot>

@code {
    private static readonly LabeledValue<string?>[] items =
    [
        new(null, "Select theme"),
        new("system", "System default"),
        new("light", "Light"),
        new("dark", "Dark"),
    ];
}
```

`ItemGroups` takes the same labels in groups, and `ItemLabels` takes them as a dictionary from each value's text to its label.

The `ValueContent` template of `SelectValue` renders a formatted value. Its context is the selected value:

```razor title="Lookup map"
<SelectRoot TValue="string" DefaultValue="@("serif")">
    <SelectValue>
        <ValueContent Context="value">
            <span style="font-family: @value">@fonts[value]</span>
        </ValueContent>
    </SelectValue>
    ...
</SelectRoot>

@code {
    private static readonly Dictionary<string, string> fonts = new()
    {
        ["monospace"] = "Monospace",
        ["serif"] = "Serif",
        ["sans-serif"] = "Sans-serif",
    };
}
```

To avoid the lookup, use [object values](#object-values) for the items.

### Labeling a select

Use `SelectLabel` to give the select trigger a visible label:

```razor title="Using SelectLabel to label a select"
<SelectRoot TValue="string">
    <SelectLabel>Theme</SelectLabel>
    ...
</SelectRoot>
```

`SelectLabel` renders a `<div>`, so pressing it focuses the select trigger without opening the popup.

### Placeholder values

To show a placeholder, use the `Placeholder` content of `SelectValue`:

```razor title="Placeholder"
<SelectRoot TValue="string" Items="@items">
    <SelectValue>
        <Placeholder>Select theme</Placeholder>
    </SelectValue>
</SelectRoot>

@code {
    private static readonly LabeledValue<string>[] items =
    [
        new("system", "System default"),
        new("light", "Light"),
        new("dark", "Dark"),
    ];
}
```

With a placeholder, the user cannot clear the selected value from the select itself. If the value should be clearable from the popup (rather than with a separate "reset" button), render a `null` item in the list itself, and give it a label in `Items`:

```razor title="Clearable item"
<SelectRoot Items="@items">
    <SelectValue />
    ...
    <SelectItem Value="@((string?)null)">
        <SelectItemText>Select theme</SelectItemText>
    </SelectItem>
</SelectRoot>

@code {
    private static readonly LabeledValue<string?>[] items =
    [
        new(null, "Select theme"),
        new("system", "System default"),
        new("light", "Light"),
        new("dark", "Dark"),
    ];
}
```

### Multiple selection

Set `Multiple="true"` on `SelectRoot` to allow several selections. The values are then `Values` (`@bind-Values`, `DefaultValues`, `OnValuesChange`), an `IReadOnlyList<TValue>`, and `SelectValue` takes a `ValuesContent` template.

<demo name="select/multiple"></demo>

### Object values

Select items can use objects as values instead of primitives. This gives the `ValueContent` template the whole object, and can avoid having to supply `Items` for the labels. `ItemToStringValue` gives the text a form submits for each value.

<demo name="select/object-values"></demo>

### Grouped

Organize related options with `SelectGroup` and `SelectGroupLabel` to add section headings inside the popup.

Give the labels to the root as groups with `ItemGroups`: each `LabeledValueGroup<TValue>` is a heading and its items.

```csharp title="Example"
private static readonly LabeledValueGroup<string>[] groups =
[
    new("Fruits", [new("apple", "Apple"), new("banana", "Banana"), new("orange", "Orange")]),
    new("Vegetables", [new("carrot", "Carrot"), new("lettuce", "Lettuce"), new("spinach", "Spinach")]),
];
```

<demo name="select/grouped"></demo>

## API reference

### Root

<api part="SelectRoot"></api>

### Label

<api part="SelectLabel"></api>

### Trigger

<api part="SelectTrigger"></api>

### Value

<api part="SelectValue"></api>

### Icon

<api part="SelectIcon"></api>

### Backdrop

<api part="SelectBackdrop"></api>

### Portal

<api part="SelectPortal"></api>

### Positioner

<api part="SelectPositioner"></api>

### Popup

<api part="SelectPopup"></api>

### List

<api part="SelectList"></api>

### Arrow

<api part="SelectArrow"></api>

### Item

<api part="SelectItem"></api>

### ItemText

<api part="SelectItemText"></api>

### ItemIndicator

<api part="SelectItemIndicator"></api>

### Group

<api part="SelectGroup"></api>

### GroupLabel

<api part="SelectGroupLabel"></api>

### ScrollUpArrow

<api part="SelectScrollUpArrow"></api>

### ScrollDownArrow

<api part="SelectScrollDownArrow"></api>

### Separator

<api part="SelectSeparator"></api>
