---
title: Animation
subtitle: A guide to animating the components.
description: Animate Iodine Headless Blazor components with CSS transitions and CSS animations, keep popups mounted while closed, and run code when an animation finishes.
---

The components can be animated with CSS transitions or CSS animations. Each component provides a number of data attributes to target its states, as well as a few attributes specifically for animation. These are the same attributes as Base UI's, with the same names and the same timing.

## CSS transitions

Use the following attributes for creating transitions when a component becomes visible or hidden:

- `[data-starting-style]` corresponds to the initial style to transition from.
- `[data-ending-style]` corresponds to the final style to transition to.

Transitions are recommended over CSS animations, because a transition can be smoothly cancelled midway. For example, if the user closes a popup before it finishes opening, with CSS transitions it will smoothly animate to its closed state without any abrupt changes.

```css title="popover.css"
.Popup {
  box-sizing: border-box;
  padding: 1rem 1.5rem;
  background-color: canvas;
  transform-origin: var(--transform-origin);
  transition:
    transform 150ms,
    opacity 150ms;

  &[data-starting-style],
  &[data-ending-style] {
    opacity: 0;
    transform: scale(0.9);
  }
}
```

With Tailwind, the same attributes are the `data-starting-style:` and `data-ending-style:` variants:

```razor title="Popover.razor"
<PopoverPopup class="origin-(--transform-origin) transition-[opacity,scale] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-90 data-ending-style:opacity-0">
    Popup
</PopoverPopup>
```

## CSS animations

Use the following attributes for creating CSS animations when a component becomes visible or hidden:

- `[data-open]` corresponds to the style applied when a component becomes visible.
- `[data-closed]` corresponds to the style applied before a component becomes hidden.

```css title="popover.css"
@keyframes scaleIn {
  from {
    opacity: 0;
    transform: scale(0.9);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes scaleOut {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.9);
  }
}

.Popup[data-open] {
  animation: scaleIn 250ms ease-out;
}

.Popup[data-closed] {
  animation: scaleOut 250ms ease-in;
}
```

## How closing works

When a popup closes, its open state becomes `false` right away, but the popup stays rendered in a closing phase, with `data-ending-style`, until its closing animation finishes. The components read the animations running on the popup element itself: CSS transitions and CSS animations are always detected, and so is an animation your own JavaScript starts on that element with the Web Animations API (`element.animate()`). Animations that never end, such as an infinite loop, are not waited for.

Once the animation ends, the popup is removed from the DOM, or hidden if its Portal has `KeepMounted` or it is the popup of a `Select` or of a `Combobox` without `Items`, once its trigger has had the focus, and the Root's `OnOpenChangeComplete` fires with `false`.

The port has no integration with a JavaScript animation library such as Base UI's examples with [Motion](https://motion.dev), which compose the popup with a React component. In Blazor, animate with CSS, or with your own JavaScript on the element; for an exit the components cannot detect, use [manual unmounting](#manual-unmounting).

## Keeping a popup mounted

Most popups, such as [Popover](/components/popover), [Dialog](/components/dialog), [Tooltip](/components/tooltip) and [Menu](/components/menu), are removed from the DOM when they are closed. Set `KeepMounted` on the Portal to keep the popup in the DOM while it is closed, hidden. A kept popup goes through the same starting and ending phases on every opening and closing, so the same CSS animates it, and it reuses the same element each time.

<demo name="animation/keep-mounted"></demo>

```razor title="KeptPopover.razor"
<PopoverRoot TPayload="NoPayload" OnOpenChangeComplete="OnOpenChangeComplete">
    <PopoverTrigger>Trigger</PopoverTrigger>
    <PopoverPortal KeepMounted="true">
        <PopoverPositioner SideOffset="8">
            <PopoverPopup class="Popup">Popup</PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>

@code {
    private void OnOpenChangeComplete(bool open)
    {
        // Runs once the enter (true) or exit (false) animation has finished.
    }
}
```

The [Select](/components/select) popup has no `KeepMounted`: it is not in the DOM until the select is first opened, and stays in the DOM after that.

Other parts that appear and disappear follow the same lifecycle, with the same attributes. `KeepMounted` is also on the panels of [Collapsible](/components/collapsible), [Accordion](/components/accordion) and [Tabs](/components/tabs), and on indicators such as the [Checkbox](/components/checkbox) indicator; each component's API reference lists it where it applies.

## Running code when an animation finishes

`OnOpenChangeComplete` is on the Root of every popup that animates open and closed, such as Dialog, Popover, Menu, Tooltip and Select. It receives the open state whose phase has completed: `true` once the opening animation has finished, `false` once the closing animation has finished and the popup has been removed or hidden. It fires once per opening and once per closing, and right away when there is no animation.

```razor title="Dialog.razor"
<DialogRoot TPayload="NoPayload" OnOpenChangeComplete="@(open => { if (!open) ResetForm(); })">
    ...
</DialogRoot>
```

## Manual unmounting

Use this when the components can't detect your closing animation, for example when your JavaScript animates the popup through its inline style rather than with an animation on the element, or when the popup should stay in its closing phase until something other than an animation completes.

Call `PreventUnmountOnClose()` on the event details in `OnOpenChange` when the component closes, then call `Unmount()` on the Root once the animation finishes. `OnOpenChange`'s details are an `OpenChangeEventDetails`; cast them to reach the method. `Unmount()` ends the closing phase, and `OnOpenChangeComplete` fires with `false`. Whether the popup leaves the DOM is still decided by `KeepMounted`.

```razor title="ManualUnmount.razor"
<PopoverRoot TPayload="NoPayload" @ref="root" @bind-Open="open" OnOpenChange="OnOpenChange">
    <PopoverTrigger>Trigger</PopoverTrigger>
    <PopoverPortal>
        <PopoverPositioner>
            <PopoverPopup>Popup</PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>

@code {
    private PopoverRoot<NoPayload>? root;
    private bool open;

    private void OnOpenChange(ValueChangeEventArgs<bool> args)
    {
        if (!args.Value)
        {
            ((OpenChangeEventDetails)args.Details).PreventUnmountOnClose();
        }
    }

    // Call this once your closing animation has finished, for example from your
    // JavaScript through a [JSInvokable] method.
    private void OnClosingAnimationFinished() => root?.Unmount();
}
```

Call `PreventUnmountOnClose()` before the handler's first `await`; it applies to that one closing. `Unmount()` is on the Roots of Dialog, Alert Dialog, Drawer, Popover, Menu, Context Menu, Tooltip, Preview Card, Select, Combobox, Autocomplete and Navigation Menu.

## Blazor Server

The attributes appear and the animations run in the browser on both render modes. On Blazor Server, removing a closed popup from the DOM, and `OnOpenChangeComplete(false)`, wait for the round trip to the server after the exit animation ends; the popup is hidden as soon as the animation ends, so nothing is visible in the meantime. [Known limitations](/overview/known-limitations#blazor-server-and-latency) lists the other effects of latency.
