---
title: Autocomplete
subtitle: An input that suggests options as you type.
description: An unstyled, accessible Blazor autocomplete component that renders an input with a list of filtered options.
---

<demo name="autocomplete/hero"></demo>

## Usage guidelines

- **Avoid when selection state is needed**: use [Combobox](/components/combobox) instead of Autocomplete if the selection should be remembered and the input value cannot be custom. Unlike Combobox, Autocomplete's input can contain free-form text, as its suggestions only _optionally_ autocomplete the text.
- **Can be used for filterable command pickers**: the input can filter command items that perform an action when clicked, rendered inside the popup.
- **Form controls must have an accessible name**: label `AutocompleteInput` with a [`FieldLabel`](/components/field), or give a visible `<label>` an `id` and point the input's `aria-labelledby` at it. A separate `<label for>` alone is not enough: while the list is open, the rest of the page is hidden from screen readers, and Chromium then drops the label from the input's name.
- **Closing animations**: the popup stays rendered until its closing animation finishes.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<AutocompleteRoot TValue="string">
    <AutocompleteInputGroup>
        <AutocompleteInput />
        <AutocompleteTrigger />
        <AutocompleteIcon />
        <AutocompleteClear />
        <AutocompleteValue />
    </AutocompleteInputGroup>

    <AutocompletePortal>
        <AutocompleteBackdrop />
        <AutocompletePositioner>
            <AutocompletePopup>
                <AutocompleteArrow />

                <AutocompleteStatus />
                <AutocompleteEmpty />

                <AutocompleteList>
                    <AutocompleteRow>
                        <AutocompleteItem />
                    </AutocompleteRow>

                    <AutocompleteSeparator />

                    <AutocompleteGroup>
                        <AutocompleteGroupLabel />
                    </AutocompleteGroup>

                    <AutocompleteCollection>
                        <ItemContent Context="item">
                            <AutocompleteItem Value="item" />
                        </ItemContent>
                    </AutocompleteCollection>
                </AutocompleteList>
            </AutocompletePopup>
        </AutocompletePositioner>
    </AutocompletePortal>
</AutocompleteRoot>
```

`TValue` is the type of the items. Razor infers it from `Items`; write it when it cannot. The text in the input is the autocomplete's value, a `string`: bind it with `@bind-Value`, or set `Value` and `OnValueChange`, or start it with `DefaultValue`.

## Item values

Each `AutocompleteItem` takes a `Value` parameter identifying it. Pass the item being rendered, so that parameters like `ItemToStringValue` receive it:

```razor title="Rendering the items"
<AutocompleteRoot TValue="Tag" Items="@tags" ItemToStringValue="@(tag => tag.Label)">
    ...
    <AutocompleteList TValue="Tag">
        <ItemContent Context="item">
            <AutocompleteItem Value="@item.Value" @key="item.Value.Id">@item.Value.Label</AutocompleteItem>
        </ItemContent>
    </AutocompleteList>
</AutocompleteRoot>
```

`ItemContent` is rendered once per filtered item; its context carries the item (`Value`) and its position in the list (`Index`). Without `ItemToStringValue`, an item's text is its invariant text, its `ToString()`.

## Examples

### Async search

Load items asynchronously while typing and render custom status content. The root's `Filter="null"` turns its own filtering off, as the search has already chosen the results; `AutocompleteStatus` announces the status text to screen readers.

<demo name="autocomplete/async"></demo>

### Inline autocomplete

Autofill the input with the highlighted item while navigating with the arrow keys, using the `Mode` parameter. It takes an `AutocompleteMode`, matching the `aria-autocomplete` values: `List` (the default), `Both`, `Inline` or `None`.

<demo name="autocomplete/inline"></demo>

### Grouped

Organize related options with `AutocompleteGroup` and `AutocompleteGroupLabel` to add section headings inside the popup.

Groups are passed to the root's `ItemGroups` as a list of `ComboboxItemGroup<TValue>`: each has a `Value`, used for the heading, and the group's `Items`. The list's `GroupContent` is rendered once per filtered group, and an `AutocompleteCollection` inside the group renders its items.

```csharp title="Example"
private static readonly ComboboxItemGroup<string>[] s_groups =
[
    new("Fruits", ["Apple", "Banana", "Orange"]),
    new("Vegetables", ["Carrot", "Lettuce", "Spinach"]),
];
```

<demo name="autocomplete/grouped"></demo>

### Fuzzy matching

Use fuzzy matching to find relevant results even when the query doesn't exactly match the item text. Pass your own function to the root's `Filter`: it receives the item, the query and the root's `ItemToStringValue`, and returns whether the item matches. `AutocompleteValue` with a `TextContent` template gives each item the typed text, here to mark the matches.

<demo name="autocomplete/fuzzy-matching"></demo>

### Limit results

Limit the number of visible items using the `Limit` parameter and guide users to refine their query using `AutocompleteStatus`.

<demo name="autocomplete/limit"></demo>

### Auto highlight

The first matching item can be highlighted automatically as the user types by setting `AutoHighlight="true"` on `AutocompleteRoot`. Set it to `AutoHighlightValue.Always` if the highlight should always be present, such as when the list is rendered inline within a dialog.

The parameter can be combined with `KeepHighlight` and `HighlightItemOnHover` to configure how the highlight behaves during mouse interactions.

<demo name="autocomplete/auto-highlight"></demo>

### Command palette

Use the autocomplete input to filter a list of command items that perform an action when clicked. Here the list is rendered inline in a [Dialog](/components/dialog): the root has `Inline="true"` and `Open="true"`, and no portal or popup of its own.

<demo name="autocomplete/command-palette"></demo>

### Grid layout

Display items in a grid layout: set `Grid="true"` on the root and wrap each row of items in an `AutocompleteRow`. The arrow keys then move across a row and between rows.

<demo name="autocomplete/grid"></demo>

### Virtualized

Efficiently handle large datasets with Blazor's `Virtualize` component. Set `Virtualized="true"` on the root, filter the items yourself and pass the result to the root's `FilteredItems` and to `Virtualize`. An item outside the rendered window has no element, so reveal a keyboard highlight from `OnItemHighlighted` with `Virtualize.ScrollToItemAsync`. An item without an `Index` takes its position among the filtered items. Only a window of the items is in the page, so give each one `aria-setsize` (the number of filtered items) and `aria-posinset` (its position, from 1), or a screen reader counts only the rendered ones.

<demo name="autocomplete/virtualized"></demo>

## API reference

### Root

<api part="AutocompleteRoot"></api>

### Value

<api part="AutocompleteValue"></api>

### Input

<api part="AutocompleteInput"></api>

### InputGroup

<api part="AutocompleteInputGroup"></api>

### Trigger

<api part="AutocompleteTrigger"></api>

### Icon

<api part="AutocompleteIcon"></api>

### Clear

<api part="AutocompleteClear"></api>

### List

<api part="AutocompleteList"></api>

### Portal

<api part="AutocompletePortal"></api>

### Backdrop

<api part="AutocompleteBackdrop"></api>

### Positioner

<api part="AutocompletePositioner"></api>

### Popup

<api part="AutocompletePopup"></api>

### Arrow

<api part="AutocompleteArrow"></api>

### Status

<api part="AutocompleteStatus"></api>

### Empty

<api part="AutocompleteEmpty"></api>

### Collection

<api part="AutocompleteCollection"></api>

### Row

<api part="AutocompleteRow"></api>

### Item

<api part="AutocompleteItem"></api>

### Group

<api part="AutocompleteGroup"></api>

### GroupLabel

<api part="AutocompleteGroupLabel"></api>

### Separator

<api part="AutocompleteSeparator"></api>

## AutocompleteFilter

Matches items against a query with the culture's search collation, ignoring case, accents and punctuation. Use it when filtering items yourself, for `FilteredItems`, or pass one of its methods as the root's `Filter`.

```razor title="Filtering with AutocompleteFilter"
<AutocompleteRoot Items="@tags" Filter="@s_filter.StartsWith">
    ...
</AutocompleteRoot>

@code {
    private static readonly string[] tags = ["feature", "fix", "docs"];
    private static readonly AutocompleteFilter<string> s_filter = AutocompleteFilter.Create<string>();
}
```

`AutocompleteFilter.Create<TValue>(culture, options)` takes an optional `CultureInfo` (the current culture when omitted) and `CompareOptions`, which replace the default comparison. The result has three methods, each taking the item, the query and an optional item-to-text function: `Contains`, `StartsWith` and `EndsWith`. An empty query matches every item.

## Filtered items

Base UI's `useFilteredItems` has no counterpart: the list's `ItemContent` (or `GroupContent`) already receives the root's filtered items. To render your own list, such as a virtualized one, filter the items yourself and pass them to `FilteredItems`, as in [the virtualized example](#virtualized).
