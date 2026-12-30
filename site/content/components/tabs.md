---
title: Tabs
subtitle: A component for toggling between related panels on the same page.
description: An unstyled, accessible Blazor tabs component for toggling between related panels on the same page.
---

<demo name="tabs/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<TabsRoot TValue="string">
    <TabsList>
        <TabsTab Value="@("overview")" />
        <TabsIndicator />
    </TabsList>
    <TabsPanel Value="@("overview")" />
</TabsRoot>
```

`TValue` is the type of the tabs' values. It is inferred from `Value` or `DefaultValue` on the root, and each `TabsTab` and `TabsPanel` takes it from the root.

## Examples

### Animated panels

Animate panels as they activate using the `data-starting-style` and `data-ending-style` attributes.
The `data-activation-direction` attribute indicates which direction the newly active tab is relative to the previously active one, letting panels slide in from the correct side.

<demo name="tabs/animated-panels"></demo>

### Links

Put an `<a>` in the tab's `Render` slot and set `NativeButton="false"` on `TabsTab` to render tabs as anchor elements.

```razor title="Tabs as links"
<TabsRoot DefaultValue="@("overview")">
    <TabsList>
        <TabsTab NativeButton="false" Value="@("overview")">
            <Render><a href="overview"></a></Render>
            <ChildContent>Overview</ChildContent>
        </TabsTab>
    </TabsList>
    ...
</TabsRoot>
```

## API reference

### Root

<api part="TabsRoot"></api>

### List

<api part="TabsList"></api>

### Tab

<api part="TabsTab"></api>

### Indicator

<api part="TabsIndicator"></api>

### Panel

<api part="TabsPanel"></api>
