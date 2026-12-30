---
title: Context Menu
subtitle: A menu that appears at the pointer on right click or long press.
description: An unstyled, accessible Blazor context menu component that appears at the pointer on right click or long press.
---

<demo name="context-menu/hero"></demo>

## Usage guidelines

- **Use context menus as an enhancement**: do not make a context menu the only way to perform an action. Users may not discover it or be able to open it, especially on touch devices or with assistive technology. Always provide visible controls for the actions that the context menu offers.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<ContextMenuRoot>
    <ContextMenuTrigger />
    <ContextMenuPortal>
        <ContextMenuBackdrop />
        <ContextMenuPositioner>
            <ContextMenuPopup>
                <ContextMenuArrow />
                <ContextMenuItem />
                <ContextMenuLinkItem />
                <ContextMenuSeparator />

                <ContextMenuSubmenuRoot>
                    <ContextMenuSubmenuTrigger />
                </ContextMenuSubmenuRoot>

                <ContextMenuGroup>
                    <ContextMenuGroupLabel />
                </ContextMenuGroup>

                <ContextMenuRadioGroup TValue="string">
                    <ContextMenuRadioItem Value="@("list")">
                        <ContextMenuRadioItemIndicator />
                    </ContextMenuRadioItem>
                </ContextMenuRadioGroup>

                <ContextMenuCheckboxItem>
                    <ContextMenuCheckboxItemIndicator />
                </ContextMenuCheckboxItem>
            </ContextMenuPopup>
        </ContextMenuPositioner>
    </ContextMenuPortal>
</ContextMenuRoot>
```

`ContextMenuTrigger` renders a `div`: the area that opens the menu on right click or long press. Unlike `MenuRoot`, `ContextMenuRoot` takes no payload type.

## Examples

[Menu](/components/menu) has more examples, many of which apply to the context menu as well.

### Using with Menu

A context menu should supplement a primary way to perform the same actions. This image card offers its actions through a visible menu button, and the same actions in a context menu for right-click and long-press users.

<demo name="context-menu/with-menu"></demo>

### Nested menu

To create a submenu, put a `ContextMenuSubmenuRoot` inside the parent context menu. Use `ContextMenuSubmenuTrigger` for the item that opens it.

<demo name="context-menu/submenu"></demo>

## API reference

### Root

<api part="ContextMenuRoot"></api>

### Trigger

<api part="ContextMenuTrigger"></api>

### Portal

<api part="ContextMenuPortal"></api>

### Backdrop

<api part="ContextMenuBackdrop"></api>

### Positioner

<api part="ContextMenuPositioner"></api>

### Popup

<api part="ContextMenuPopup"></api>

### Arrow

<api part="ContextMenuArrow"></api>

### Item

<api part="ContextMenuItem"></api>

### LinkItem

<api part="ContextMenuLinkItem"></api>

### SubmenuRoot

<api part="ContextMenuSubmenuRoot"></api>

### SubmenuTrigger

<api part="ContextMenuSubmenuTrigger"></api>

### Group

<api part="ContextMenuGroup"></api>

### GroupLabel

<api part="ContextMenuGroupLabel"></api>

### RadioGroup

<api part="ContextMenuRadioGroup"></api>

### RadioItem

<api part="ContextMenuRadioItem"></api>

### RadioItemIndicator

<api part="ContextMenuRadioItemIndicator"></api>

### CheckboxItem

<api part="ContextMenuCheckboxItem"></api>

### CheckboxItemIndicator

<api part="ContextMenuCheckboxItemIndicator"></api>

### Separator

<api part="ContextMenuSeparator"></api>
