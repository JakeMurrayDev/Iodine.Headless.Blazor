---
title: Performance
subtitle: A guide to keeping an interface built from the components fast.
description: Performance guidance for Iodine Headless Blazor - fewer renders, long lists and virtualization, many popups, Blazor Server round trips and WebAssembly builds.
---

Most apps need none of this. Read on if you render hundreds of parts at once, if a page renders often, or if your users are far from a Blazor Server host.

Measure a published Release build. Debug builds are much slower, on WebAssembly above all.

## Render less

Blazor renders a component's children again whenever the component renders. The cost of a parent render is therefore the number of parts below it.

### Keep state close to the parts that use it

A value bound in a page with `@bind-Open` or `@bind-Value` renders the page on every change. If nothing else on the page needs the value, leave the part uncontrolled with `DefaultOpen` or `DefaultValue`, or move the part and its state to a small component of your own.

### Let parts skip renders

When a parent renders and nothing a part receives has changed, the part skips the render if its content captures nothing from your component. These always render again:

- content that reads a field, a property, a parameter or a loop variable;
- a part with `ClassValue`, `StyleValue` or `RenderFunction`.

The skip also ends once for every part when the culture or the reading direction changes, or a setting such as `Disabled` of a Select, Combobox, menu, navigation menu or Field. Changing a value or opening a popup doesn't count as a setting.

Style states with the `data-*` attributes instead of `ClassValue` where you can. The attributes are written without your code running. [Content that reads static data](/handbook/csharp#content-that-reads-static-data) describes the one case where the skip gives a stale result, and how to turn it off.

### Give list items their own component

A lambda that captures a loop variable is a new delegate on every render, so each item receives a changed parameter each time. In a long list that renders often, move the item to a component. Blazor then skips the items whose parameters didn't change, as long as these are simple values such as strings, numbers and enums:

```razor title="FruitItem.razor"
<SelectItem Value="@Value">
    <SelectItemText>@Label</SelectItemText>
</SelectItem>

@code {
    [Parameter, EditorRequired]
    public string Value { get; set; } = "";

    [Parameter, EditorRequired]
    public string Label { get; set; } = "";
}
```

Put `@key` on the items of a list that can be reordered or filtered.

## Long lists

Each item is a component, and its cost adds up. In our measurements, rendering a menu of 500 items took 2 to 4 ms on the server and about 40 ms in WebAssembly.

- **[Combobox](/components/combobox#virtualized) and [Autocomplete](/components/autocomplete#virtualized)** work with Blazor's `Virtualize`: set `Virtualized="true"` on the root. To show only the best matches instead, set `Limit`.
- **Select and Menu** aren't virtualized, as in Base UI. For more than a few hundred choices, use a Combobox, which the user can also filter.

## Many popups

A table with a menu or a dialog in each row doesn't need one root per row. Place one root outside the table, give it a handle, and let each row render only a trigger with its own `Payload`. See [Detached triggers](/components/popover#detached-triggers).

Most popups are removed from the page when they close. A `Select`, and a `Combobox` without `Items`, are the exception: they render their items, hidden, when their button first gets the focus, and keep them, as in Base UI. For long lists, use a `Combobox` with `Items`.

`KeepMounted="true"` on the portal keeps them, which makes the next opening faster and costs the render of the closed popup. It is worth it for one dialog that opens often on Blazor Server, not for a popup in every row.

## Blazor Server

- **Each event handled in C# is a round trip.** The library sends only the events your code or its own state needs. An `OnValueChange` on a [Slider](/components/slider) runs for every step of a drag: do slow work in `OnValueCommitted`, which runs once at the end.
- **Raise the limit on unacknowledged render batches** if your own updates seem to wait during a press or a drag. See [Blazor Server and latency](/overview/known-limitations#blazor-server-and-latency).
- **Every open page keeps its components in the server's memory.** Keep long lists out of popups that stay mounted.

## WebAssembly

- **Ahead-of-time compilation** (`<RunAOTCompilation>true</RunAOTCompilation>`) makes C# faster and the download larger. The library supports it: see [Hosting and deployment](/overview/known-limitations#hosting-and-deployment).
- **Trimming** is on when you publish, and removes the components you don't use.
- **Loading all culture data** makes the download larger. Do it only if you [need the cultures](/overview/known-limitations#cultures-and-text).
