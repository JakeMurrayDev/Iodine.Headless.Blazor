---
title: Menu
subtitle: A list of actions in a dropdown, enhanced with keyboard navigation.
description: An unstyled, accessible Blazor menu component that displays a list of actions in a dropdown, enhanced with keyboard navigation.
---

<demo name="menu/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<MenuFilterProvider>
    <MenuRoot TPayload="NoPayload">
        <MenuTrigger />
        <MenuPortal>
            <MenuBackdrop />
            <MenuPositioner>
                <MenuPopup>
                    <MenuArrow />
                    <MenuInput />
                    <MenuClear />
                    <MenuEmpty />

                    <MenuList>
                        <MenuItem />
                        <MenuLinkItem />
                        <MenuSeparator />

                        <MenuSubmenuRoot>
                            <MenuSubmenuTrigger />
                        </MenuSubmenuRoot>

                        <MenuGroup>
                            <MenuGroupLabel />
                        </MenuGroup>

                        <MenuRadioGroup TValue="string">
                            <MenuGroupLabel />
                            <MenuRadioItem Value="@("list")">
                                <MenuRadioItemIndicator />
                            </MenuRadioItem>
                        </MenuRadioGroup>

                        <MenuCheckboxItem>
                            <MenuCheckboxItemIndicator />
                        </MenuCheckboxItem>
                    </MenuList>

                    <MenuViewport />
                </MenuPopup>
            </MenuPositioner>
        </MenuPortal>
    </MenuRoot>
</MenuFilterProvider>
```

`TPayload` is the type of the data a trigger can pass to the menu. Write `NoPayload` when the menu takes none. `MenuFilterProvider`, `MenuInput`, `MenuClear`, `MenuEmpty` and `MenuList` are only for a [filterable menu](#filtering).

## Examples

### Open on hover

To open the menu on hover, set `OpenOnHover` on `MenuTrigger`. `Delay` sets how long to wait, in milliseconds, before it opens.

<demo name="menu/open-on-hover"></demo>

### Checkbox items

Use `MenuCheckboxItem` for an item that turns a setting on or off. Bind its state with `@bind-Checked`, or set `DefaultChecked` and let the item keep it.

<demo name="menu/checkbox-items"></demo>

### Radio items

Use `MenuRadioGroup` and `MenuRadioItem` for items that work like radio buttons. The group is generic over the type of its value: bind it with `@bind-Value`, and give each item its `Value`.

<demo name="menu/radio-items"></demo>

### Close on click

`CloseOnClick` sets whether the menu closes when an item is clicked. It is `true` by default on `MenuItem` and `false` on checkbox, radio and link items.

```razor title="Control whether the menu closes on click"
@* Close the menu when a checkbox item is clicked *@
<MenuCheckboxItem CloseOnClick="true" />

@* Keep the menu open when an item is clicked *@
<MenuItem CloseOnClick="false" />
```

### Group labels

Use `MenuGroupLabel` to label a `MenuGroup` or a `MenuRadioGroup`.

<demo name="menu/group-labels"></demo>

### Nested menu

To create a submenu, nest another menu inside the parent's popup with `MenuSubmenuRoot`. Use `MenuSubmenuTrigger` for the item that opens it.

```razor title="Adding a submenu"
<MenuRoot TPayload="NoPayload">
    <MenuTrigger />
    <MenuPortal>
        <MenuPositioner>
            <MenuPopup>
                <MenuItem />

                @* Submenu *@
                <MenuSubmenuRoot>
                    <MenuSubmenuTrigger />
                    <MenuPortal>
                        <MenuPositioner>
                            <MenuPopup>
                                @* Submenu items *@
                            </MenuPopup>
                        </MenuPositioner>
                    </MenuPortal>
                </MenuSubmenuRoot>
            </MenuPopup>
        </MenuPositioner>
    </MenuPortal>
</MenuRoot>
```

The positioner's `SideOffset` and `AlignOffset` take a number of pixels or an `Offset`, which is evaluated again on every positioning pass. This demo moves the submenu 4px back over its parent beside it, and 4px away from it when it flips above or below:

```csharp
private static readonly Offset s_submenuOffset = new(-4)
{
    Overrides = [new OffsetOverride(Side.Top, null, 4), new OffsetOverride(Side.Bottom, null, 4)],
};
```

<demo name="menu/submenu"></demo>

### Navigate to another page

Use `MenuLinkItem` to create a link. It renders an `<a>` element, so `href` and the other link attributes pass through.

```razor title="A menu item that opens a link"
<MenuLinkItem href="/projects">Go to Projects</MenuLinkItem>
```

### Open a dialog

To open a dialog from a menu, control the dialog's open state and set it from the item's `@onclick` handler. See [Dialog](/components/dialog).

```razor title="Connecting a dialog to a menu"
<MenuRoot TPayload="NoPayload">
    <MenuTrigger>Open menu</MenuTrigger>
    <MenuPortal>
        <MenuPositioner>
            <MenuPopup>
                @* Open the dialog when the menu item is clicked *@
                <MenuItem @onclick="() => dialogOpen = true">Open dialog</MenuItem>
            </MenuPopup>
        </MenuPositioner>
    </MenuPortal>
</MenuRoot>

@* Control the dialog state *@
<DialogRoot TPayload="NoPayload" @bind-Open="dialogOpen">
    <DialogPortal>
        <DialogBackdrop />
        <DialogPopup>
            @* Rest of the dialog *@
        </DialogPopup>
    </DialogPortal>
</DialogRoot>

@code {
    private bool dialogOpen;
}
```

### Detached triggers

A menu can be opened by a trigger inside or outside `MenuRoot`. Keep the trigger inside `MenuRoot` for simple, tightly coupled layouts, like the example at the top of this page.

When the trigger and the menu belong in different parts of the page (for example, a list of cards that each control a menu rendered elsewhere), link them with a handle: a `MenuHandle<TPayload>` created with `new`, passed as `Handle` to the trigger and to the root.

Only top-level menus can have detached triggers. A submenu's trigger must be inside its `MenuSubmenuRoot`.

The handle's methods, `OpenAsync` and `CloseAsync`, need a `MenuRoot` with the same handle to be rendered. Calls made while no root is attached, before one renders or after it is removed, are ignored. A root that renders again starts from a fresh state: an ignored call is not replayed, and no open state carries over.

```razor title="Detached triggers"
<MenuTrigger TPayload="NoPayload" Handle="@demoMenu">Actions</MenuTrigger>

<MenuRoot TPayload="NoPayload" Handle="@demoMenu">
    <MenuPortal>
        <MenuPositioner>
            <MenuPopup>
                <MenuItem>Edit</MenuItem>
                <MenuItem>Share</MenuItem>
            </MenuPopup>
        </MenuPositioner>
    </MenuPortal>
</MenuRoot>

@code {
    private readonly MenuHandle<NoPayload> demoMenu = new();
}
```

<demo name="menu/detached-triggers-simple"></demo>

### Multiple triggers

One menu can be opened by several triggers: put several `MenuTrigger` parts inside one `MenuRoot`, or give several detached triggers the same handle.

```razor title="Multiple triggers within the root"
<MenuRoot TPayload="NoPayload">
    <MenuTrigger>Row actions</MenuTrigger>
    <MenuTrigger>Quick actions</MenuTrigger>
    ...
</MenuRoot>
```

```razor title="Multiple detached triggers"
<MenuTrigger TPayload="NoPayload" Handle="@projectMenu">Row actions</MenuTrigger>
<MenuTrigger TPayload="NoPayload" Handle="@projectMenu">Quick actions</MenuTrigger>

<MenuRoot TPayload="NoPayload" Handle="@projectMenu">
    ...
</MenuRoot>

@code {
    private readonly MenuHandle<NoPayload> projectMenu = new();
}
```

The menu can show different content depending on the trigger that opened it. Pass a `Payload` to each trigger and read it in the root's `PayloadContent`, whose context is the payload of the active trigger. The handle's type argument is the payload's type.

```razor title="Detached triggers with a payload"
<MenuTrigger Handle="@demoMenu" Payload="@s_file">File</MenuTrigger>
<MenuTrigger Handle="@demoMenu" Payload="@s_edit">Edit</MenuTrigger>

<MenuRoot Handle="@demoMenu">
    <PayloadContent Context="payload">
        <MenuPortal>
            <MenuPositioner>
                <MenuPopup>
                    <MenuViewport>
                        @foreach (string item in payload ?? [])
                        {
                            <MenuItem>@item</MenuItem>
                        }
                    </MenuViewport>
                </MenuPopup>
            </MenuPositioner>
        </MenuPortal>
    </PayloadContent>
</MenuRoot>

@code {
    private static readonly string[] s_file = ["New", "Open", "Save"];
    private static readonly string[] s_edit = ["Undo", "Redo", "Cut", "Copy", "Paste"];

    private readonly MenuHandle<string[]> demoMenu = new();
}
```

### Controlled mode with multiple triggers

Control the open state from your own code with `@bind-Open` (or `Open` and `OnOpenChange`) on `MenuRoot`. With several triggers, track the active one with the root's `TriggerId` and each trigger's `id`. `OnOpenChange` receives the new state and the event details, whose `Trigger` is the trigger that started the change, so you can update `TriggerId` when the user opens the menu from another trigger.

<demo name="menu/detached-triggers-controlled"></demo>

### Arrow

Use `MenuArrow` inside the popup to connect the menu to its trigger visually.

<demo name="menu/arrow"></demo>

### Animating the menu

When one menu is opened by several detached triggers, it can animate as it moves between them: its position, its size and its content.

#### Position and size

To animate the position, put CSS transitions on the `left`, `right`, `top` and `bottom` properties of the positioner. To animate the size, transition the popup's `width` and `height`.

#### Content

The menu also supports content transitions, for triggers that show different content in the same menu.

Wrap the content in `MenuViewport`. It renders a `div` with a `data-activation-direction` attribute: up to two space-separated tokens, a horizontal one (`left` or `right`) and a vertical one (`up` or `down`), for animations that follow the direction of the move. Match one token with the `~=` selector, such as `[data-activation-direction~='right']`.

Inside `MenuViewport`, the content is wrapped in `div` elements with these attributes:

- `data-current`: the visible content, or the incoming content during a transition.
- `data-previous`: the outgoing content during a transition.

<demo name="menu/detached-triggers-full"></demo>

### Filtering

Wrap `MenuRoot` in `MenuFilterProvider`, add `MenuInput` to the popup, and put the items inside `MenuList`.

```razor title="Filterable menu"
<MenuFilterProvider>
    <MenuRoot TPayload="NoPayload">
        <MenuTrigger>Actions</MenuTrigger>
        <MenuPortal>
            <MenuPositioner>
                <MenuPopup>
                    <MenuInput aria-label="Filter actions" />
                    <MenuClear>Clear</MenuClear>
                    <MenuEmpty>No results.</MenuEmpty>
                    <MenuList>
                        <MenuItem>Rename</MenuItem>
                        <MenuItem>Delete</MenuItem>
                    </MenuList>
                </MenuPopup>
            </MenuPositioner>
        </MenuPortal>
    </MenuRoot>
</MenuFilterProvider>
```

Label the input with `aria-label`, `aria-labelledby` or a visible `<label>`. Type to narrow the actions, then use the arrow keys to move through the matching items.

<demo name="menu/filter"></demo>

#### Matching items

Items match their text by default. Use `Label` to match on other text.

```razor title="Labels"
<MenuItem Label="Move to folder">Move</MenuItem>
```

Groups with no matching item get the `hidden` attribute and stay rendered. If your styles set `display` on a group, add a `[hidden]` rule so that it still hides.

```css title="Hiding styled groups"
.Group {
  display: flex;
}

.Group[hidden] {
  display: none;
}
```

`MenuEmpty` appears when no item matches. `MenuClear` appears while the query is not empty.

By default, an item matches when its text contains the query, ignoring case, accents and punctuation. Set `Filter` on `MenuFilterProvider` to replace the matching: it receives each item's text and the trimmed query, and keeps the item when it returns `true`. `MenuFilter.Create()` gives you the same comparisons as the default, by the rules of a culture: `Contains`, `StartsWith` and `EndsWith`. `Culture` on the provider sets the culture of the default filter; left unset, it is the browser's.

```razor title="Custom matching"
<MenuFilterProvider Filter="@s_filter.StartsWith">
    <MenuRoot TPayload="NoPayload">...</MenuRoot>
</MenuFilterProvider>

@code {
    private static readonly MenuFilter s_filter = MenuFilter.Create();
}
```

To filter the items yourself, set `Filter` to `null` and render only the results, leaving out empty groups.

```razor title="External filtering"
<MenuFilterProvider Filter="null" @bind-Value="query">
    <MenuRoot TPayload="NoPayload">
        @* render the actions in Results *@
    </MenuRoot>
</MenuFilterProvider>

@code {
    private static readonly MenuFilter s_filter = MenuFilter.Create();
    private string query = "";

    private IEnumerable<string> Results => actions.Where(action => s_filter.Contains(action, query));
}
```

#### Controlling the query

`@bind-Value` (or `Value` and `ValueChanged`) on `MenuFilterProvider` controls the query, and `OnValueChange` receives every change with its details. The query resets to an empty string when the menu closes, a change with the reason `EventReason.PopupClose`; cancel that change to keep the query.

#### Highlighting

Set `AutoHighlight="true"` to highlight the first match while filtering, or `AutoHighlight="AutoHighlightValue.Always"` to highlight it even when the query is empty. The highlighted item has the `data-highlighted` attribute, and `OnItemHighlighted` on `MenuRoot` reports each change.

#### Focus and keyboard

Opening the menu with a click or the keyboard focuses the input. Opening it on hover, by touch or with a pen does not, so the on-screen keyboard stays hidden. The arrow keys move the highlight while the input keeps focus. <kbd>Tab</kbd> closes the menu, and <kbd>Shift</kbd>+<kbd>Tab</kbd> returns focus to the trigger. The popup is a `dialog` that holds the `searchbox` input and the `menu` list.

#### Submenus

Wrap each searchable `MenuSubmenuRoot` in its own `MenuFilterProvider`. A submenu without a provider stays unfiltered.

#### Filtering with detached triggers

Give the root and its detached trigger the same handle, and wrap the root in the provider:

```razor title="Detached trigger"
<MenuTrigger TPayload="NoPayload" Handle="@handle">Actions</MenuTrigger>

<MenuFilterProvider>
    <MenuRoot TPayload="NoPayload" Handle="@handle">...</MenuRoot>
</MenuFilterProvider>

@code {
    private readonly MenuHandle<NoPayload> handle = new();
}
```

## API reference

### FilterProvider

<api part="MenuFilterProvider"></api>

### Root

<api part="MenuRoot"></api>

### Trigger

<api part="MenuTrigger"></api>

### Portal

<api part="MenuPortal"></api>

### Backdrop

<api part="MenuBackdrop"></api>

### Positioner

<api part="MenuPositioner"></api>

### Popup

<api part="MenuPopup"></api>

### Viewport

<api part="MenuViewport"></api>

`MenuViewport` is optional. Use it only when one popup is opened by several triggers, its content differs per trigger, and the switch between them is animated. Then set `width: var(--positioner-width)` and `height: var(--positioner-height)` on the positioner, so that its size stays fixed during the transition; otherwise the popup can jump or flip to another side as its content changes size.

### Arrow

<api part="MenuArrow"></api>

### Input

<api part="MenuInput"></api>

### Clear

<api part="MenuClear"></api>

### Empty

<api part="MenuEmpty"></api>

### List

<api part="MenuList"></api>

### Item

<api part="MenuItem"></api>

### LinkItem

<api part="MenuLinkItem"></api>

### SubmenuRoot

<api part="MenuSubmenuRoot"></api>

### SubmenuTrigger

<api part="MenuSubmenuTrigger"></api>

### Group

<api part="MenuGroup"></api>

### GroupLabel

<api part="MenuGroupLabel"></api>

### RadioGroup

<api part="MenuRadioGroup"></api>

### RadioItem

<api part="MenuRadioItem"></api>

### RadioItemIndicator

<api part="MenuRadioItemIndicator"></api>

### CheckboxItem

<api part="MenuCheckboxItem"></api>

### CheckboxItemIndicator

<api part="MenuCheckboxItemIndicator"></api>

### Separator

<api part="MenuSeparator"></api>

## MenuFilter

When you filter the items yourself, `MenuFilter.Create()` matches text by the rules of a culture: pass a `CultureInfo` to choose one, or nothing for the current culture. Its `Contains`, `StartsWith` and `EndsWith` methods take the text and the query.

## MenuHandle

`new MenuHandle<TPayload>()` creates a handle for [detached triggers](#detached-triggers). Pass it as `Handle` to `MenuRoot` and to each `MenuTrigger`. Its members:

- `IsOpen`: whether the menu is open.
- `OpenAsync(triggerId)`: opens the menu, as if the trigger with that `id` had opened it; with no `triggerId`, the menu opens without a trigger.
- `CloseAsync()`: closes the menu.
