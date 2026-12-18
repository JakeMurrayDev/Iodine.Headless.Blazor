---
title: Combobox
subtitle: An input combined with a list of predefined items to select.
description: An unstyled, accessible Blazor combobox component for filtering a list of predefined items and selecting one or several.
---

<demo name="combobox/hero"></demo>

## Usage guidelines

- **Combobox is a filterable Select**: use Combobox when the input is restricted to a set of predefined selectable items, like [Select](/components/select), but the items can be filtered by typing in an input. Prefer Combobox over Select when the number of items is large enough to warrant filtering.
- **Avoid for simple search widgets**: Combobox does not allow free-form text input. For search widgets, consider [Autocomplete](/components/autocomplete) instead.
- **Avoid when not rendering an input**: use [Select](/components/select) instead of Combobox if no input is rendered; it carries the accessibility features specific to a listbox without an input.
- **Form controls must have an accessible name**: if `ComboboxInput` is the form control, label it with a [`FieldLabel`](/components/field), or give a visible `<label>` an `id` and point the input's `aria-labelledby` at it. A separate `<label for>` alone is not enough: while the list is open, the rest of the page is hidden from screen readers, and Chromium then drops the label from the input's name. Give it an `aria-label` when no visible label is rendered. `ComboboxLabel` labels `ComboboxTrigger` and is meant for the [input-inside-popup](#input-inside-popup) pattern, where the trigger is the form control. The forms handbook covers labeling in more detail.
- **Closing animations**: the popup stays rendered until its closing animation finishes.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<ComboboxRoot TValue="string">
    <ComboboxLabel />

    <ComboboxInputGroup>
        <ComboboxInput />
        <ComboboxTrigger />
        <ComboboxIcon />
        <ComboboxClear />
        <ComboboxValue />

        <ComboboxChips>
            <ComboboxChip>
                <ComboboxChipRemove />
            </ComboboxChip>
        </ComboboxChips>
    </ComboboxInputGroup>

    <ComboboxPortal>
        <ComboboxBackdrop />
        <ComboboxPositioner>
            <ComboboxPopup>
                <ComboboxArrow />

                <ComboboxStatus />
                <ComboboxEmpty />

                <ComboboxList>
                    <ComboboxRow>
                        <ComboboxItem>
                            <ComboboxItemIndicator />
                        </ComboboxItem>
                    </ComboboxRow>

                    <ComboboxSeparator />

                    <ComboboxGroup>
                        <ComboboxGroupLabel />
                    </ComboboxGroup>

                    <ComboboxCollection>
                        <ItemContent Context="item">
                            <ComboboxItem Value="item" />
                        </ItemContent>
                    </ComboboxCollection>
                </ComboboxList>
            </ComboboxPopup>
        </ComboboxPositioner>
    </ComboboxPortal>
</ComboboxRoot>
```

`TValue` is the type of the values the combobox holds. Razor infers it from `Items`, `@bind-Value` or `DefaultValue` when it can; write it when it cannot. The parts inside the root take it from the root.

## Item values

Each `ComboboxItem` takes a `Value` parameter identifying it. Pass the item being rendered:

```razor title="Using item records as values"
<ComboboxRoot Items="@tags">
    ...
    <ComboboxList>
        <ItemContent Context="item">
            <ComboboxItem @key="item.Value.Id" Value="@item.Value">
                @item.Value.Label
            </ComboboxItem>
        </ItemContent>
    </ComboboxList>
</ComboboxRoot>
```

That item is what `Value`, `DefaultValue` and `OnValueChange` receive. Records compare by reference unless you pass `IsItemEqualToValue`. To store IDs instead, see [Value selection with IDs](#value-selection-with-ids).

## Examples

### Typed wrapper component

A wrapper around Combobox takes the value type as its own type parameter, with `@typeparam`, and passes it on:

```razor title="MyCombobox.razor"
@typeparam TValue

<ComboboxRoot TValue="TValue" @bind-Value="Value" Items="Items">
    ...
</ComboboxRoot>

@code {
    [Parameter] public TValue Value { get; set; } = default!;
    [Parameter] public EventCallback<TValue> ValueChanged { get; set; }
    [Parameter] public IReadOnlyList<TValue>? Items { get; set; }
}
```

A `ComboboxItems.Create` collection is an `IReadOnlyList` of the derived values, so the same wrapper accepts one.

### Value selection with IDs

When your app stores IDs rather than item records, use `ComboboxItems.Create` with a `getValue` and a `getLabel` function to derive each item's selection value and display label.

With static data, create the collection once, in a `static readonly` field. `TValue` is the derived ID, and `ComboboxItem` takes that ID as its `Value`. The template receives the ID too; `Get` looks up the record it came from:

```razor title="Using item IDs as values"
<ComboboxRoot TValue="string" Items="@s_users">
    <ComboboxList>
        <ItemContent Context="item">
            <ComboboxItem @key="item.Value" Value="@item.Value">
                @s_users.Get(item.Value).Name
            </ComboboxItem>
        </ItemContent>
    </ComboboxList>
</ComboboxRoot>

@code {
    private static readonly ComboboxItemCollection<User, string> s_users =
        ComboboxItems.Create(Users, static user => user.Id, static user => user.Name);
}
```

Selection parameters and events use the derived IDs. The derived label is also used for filtering and typeahead.

When the data is loaded or replaced at runtime, create the collection when the data changes (where it is loaded, or in `OnParametersSet` when it arrives as a parameter), not on every render.

<demo name="combobox/create-items"></demo>

As a rule of thumb, use plain values for simple lists, record values when the selected record is useful application state, and `ComboboxItems.Create` when selection should use a stable ID while rendering and filtering still use the records.

Stable IDs keep items matching when a data layer replaces its records during a refetch. With record values, pass `IsItemEqualToValue` to compare their IDs instead.

When results are filtered outside the combobox (for example, by a server-side search), `Items` holds the values the app knows about, while `FilteredItems` holds the current result window the popup displays. Pass values of the same kind as `Items`, and `FilteredItemGroups` instead when the items are grouped:

```razor title="Displaying a window of async results"
<ComboboxRoot TValue="string"
              Items="@knownUsers"
              FilteredItems="@searchResultIds"
              @bind-Value="selectedUserId" />
```

Keep the selected user in `knownUsers` so its label stays available when it is outside the search results. Alternatively, pass `ItemToStringLabel` when the label can be derived from the selected value alone.

### Multiple select

The combobox allows multiple selections when `ComboboxRoot` has `Multiple="true"`. The selection is then `Values`, `DefaultValues` or `@bind-Values`, and `OnValuesChange` reports it.

<demo name="combobox/multiple"></demo>

A `ComboboxChip` takes the focus but has no role, so give it `role="group"` and an `aria-label`. For screen readers to announce how to reach and remove the chips, add `aria-description` to `ComboboxChip` and `ComboboxInput`, alongside the `aria-label` on `ComboboxChips` and `ComboboxChipRemove`. The library does not ship these strings; translate them together with the rest of your interface.

The visible chips can be limited by taking the first few of the selected values rendered in `ComboboxValue`:

```razor title="Limiting visible chips"
<ComboboxValue TValue="string">
    <ValuesContent Context="values">
        @foreach (string value in values.Take(ChipLimit))
        {
            <ComboboxChip @key="value" role="group" aria-label="@value" aria-description="Press Backspace or Delete to remove">
                @value
                <ComboboxChipRemove aria-label="@($"Remove {value}")" />
            </ComboboxChip>
        }
        @if (values.Count > ChipLimit)
        {
            <span>+@(values.Count - ChipLimit) more</span>
        }
        <ComboboxInput aria-description="@(values.Count > 0 ? $"{values.Count} selected. From the start of the input, press Left Arrow to focus the selected items" : null)" />
    </ValuesContent>
</ComboboxValue>

@code {
    private const int ChipLimit = 3;
}
```

#### Keeping the filter after selection

With `Multiple="true"`, selecting an item clears the typed filter, and closes the popup when the input is rendered outside it. To let users pick several results from one query, cancel the matching change request.

Which request to cancel depends on where the input is. When the input is outside the popup, cancel the item-press close request in `OnOpenChange`. When it is inside, cancel the clear request in `OnInputValueChange`; its details are a `ComboboxChangeEventDetails` with `IsItemPress` set.

```razor title="Input outside the popup"
<ComboboxRoot TValue="string" Multiple="true" OnOpenChange="KeepOpenOnItemPress">
    ...
</ComboboxRoot>

@code {
    private void KeepOpenOnItemPress(ValueChangeEventArgs<bool> args)
    {
        if (!args.Value && args.Details.Reason == EventReason.ItemPress)
        {
            args.Details.Cancel();
        }
    }
}
```

```razor title="Input inside the popup"
<ComboboxRoot TValue="string" Multiple="true" OnInputValueChange="KeepQueryOnItemPress">
    ...
</ComboboxRoot>

@code {
    private void KeepQueryOnItemPress(ValueChangeEventArgs<string> args)
    {
        if (args.Details is ComboboxChangeEventDetails { IsItemPress: true })
        {
            args.Details.Cancel();
        }
    }
}
```

The typed filter still resets once the popup closes.

### Input inside popup

`ComboboxInput` can be rendered inside the popup, so the trigger looks like a select button that opens a searchable list.

<demo name="combobox/input-inside-popup"></demo>

Use `ComboboxLabel` to give the combobox trigger a visible label in this pattern:

```razor title="Using ComboboxLabel to label a combobox"
<ComboboxRoot TValue="string">
    <ComboboxLabel>Favorite fruit</ComboboxLabel>
    ...
</ComboboxRoot>
```

`ComboboxLabel` renders a `<div>`, so clicking it focuses the combobox trigger without opening the popup.

### Grouped

Organize related options with `ComboboxGroup` and `ComboboxGroupLabel` to add section headings inside the popup.

Groups are passed as `ItemGroups`, a list of `ComboboxItemGroup<TValue>`: each holds a `Value`, which can serve as the heading text, and its own `Items`. `ComboboxList` renders each group through `GroupContent`, and `ComboboxCollection` renders the group's filtered items:

```razor title="Example"
<ComboboxRoot TValue="string" ItemGroups="@s_groups">
    ...
    <ComboboxList>
        <GroupContent Context="group">
            <ComboboxGroup @key="group.Value" Items="@group.Items">
                <ComboboxGroupLabel>@group.Value</ComboboxGroupLabel>
                <ComboboxCollection>
                    <ItemContent Context="item">
                        <ComboboxItem @key="item.Value" Value="@item.Value">@item.Value</ComboboxItem>
                    </ItemContent>
                </ComboboxCollection>
            </ComboboxGroup>
        </GroupContent>
    </ComboboxList>
</ComboboxRoot>

@code {
    private static readonly ComboboxItemGroup<string>[] s_groups =
    [
        new("Fruits", ["Apple", "Banana", "Orange"]),
        new("Vegetables", ["Carrot", "Lettuce", "Spinach"]),
    ];
}
```

<demo name="combobox/grouped"></demo>

### Async search (single)

Load items from a remote source by searching on input changes. `Filter="null"` turns the built-in filtering off, so the list shows what the search returned. Keep the selected item in `Items` so it stays available while new results come in. This pattern avoids loading every item up front.

<demo name="combobox/async-single"></demo>

### Async search (multiple)

Load items from a remote source by searching on input changes while allowing multiple selections. The selected items stay in the list while new matches come in. This pattern avoids loading every item up front.

<demo name="combobox/async-multiple"></demo>

### Creatable

Create a new item when the filter matches no items, opening a creation [Dialog](/components/dialog).

<demo name="combobox/creatable"></demo>

### Virtualized

Handle large lists efficiently with Blazor's `Virtualize` component. Set `Virtualized="true"` on the root, render the filtered values with `Virtualize` inside `ComboboxList`, and pass the same list as `FilteredItems`. `OnItemHighlighted` reports the highlighted index, so the keyboard highlight can be scrolled into view with `ScrollToItemAsync`. Only a window of the items is in the page, so give each one `aria-setsize` (the number of filtered items) and `aria-posinset` (its position, from 1), or a screen reader counts only the rendered ones.

<demo name="combobox/virtualized"></demo>

## API reference

### Root

<api part="ComboboxRoot"></api>

### Label

<api part="ComboboxLabel"></api>

### Value

<api part="ComboboxValue"></api>

### Icon

<api part="ComboboxIcon"></api>

### Input

<api part="ComboboxInput"></api>

### InputGroup

<api part="ComboboxInputGroup"></api>

### Clear

<api part="ComboboxClear"></api>

### Trigger

<api part="ComboboxTrigger"></api>

### Chips

<api part="ComboboxChips"></api>

### Chip

<api part="ComboboxChip"></api>

### ChipRemove

<api part="ComboboxChipRemove"></api>

### List

<api part="ComboboxList"></api>

### Portal

<api part="ComboboxPortal"></api>

### Backdrop

<api part="ComboboxBackdrop"></api>

### Positioner

<api part="ComboboxPositioner"></api>

### Popup

<api part="ComboboxPopup"></api>

### Arrow

<api part="ComboboxArrow"></api>

### Status

<api part="ComboboxStatus"></api>

### Empty

<api part="ComboboxEmpty"></api>

### Collection

<api part="ComboboxCollection"></api>

### Row

<api part="ComboboxRow"></api>

### Item

<api part="ComboboxItem"></api>

### ItemIndicator

<api part="ComboboxItemIndicator"></api>

### Group

<api part="ComboboxGroup"></api>

### GroupLabel

<api part="ComboboxGroupLabel"></api>

### Separator

<api part="ComboboxSeparator"></api>

## ComboboxFilter

Matches items against a query with culture-aware comparison (the port of Base UI's `useFilter`). Use it when filtering items yourself, for example in an `OnInputValueChange` handler that sets `FilteredItems`, or inside a custom `Filter`. Create it once and reuse it:

```csharp title="Creating a filter"
private static readonly ComboboxFilter<string> s_filter = ComboboxFilter.Create<string>();

// s_filter.Contains(item, query), s_filter.StartsWith(item, query), s_filter.EndsWith(item, query)
```

`ComboboxFilter.Create` takes `multiple`, a `CultureInfo` and `CompareOptions`; each match method takes an optional function that turns an item into its text.

## ComboboxItems.Create

Turns records into a collection for the `Items` parameter of `ComboboxRoot`, deriving each item's selection value and label (the port of Base UI's `createItems`). `ComboboxItems.CreateGrouped` does the same for groups. See [Value selection with IDs](#value-selection-with-ids).
