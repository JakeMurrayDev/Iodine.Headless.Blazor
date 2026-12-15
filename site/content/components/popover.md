---
title: Popover
subtitle: An accessible popup anchored to a button.
description: An unstyled, accessible Blazor popover component that displays a popup anchored to a button.
---

<demo name="popover/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<PopoverRoot TPayload="NoPayload">
    <PopoverTrigger />
    <PopoverPortal>
        <PopoverBackdrop />
        <PopoverPositioner>
            <PopoverPopup>
                <PopoverArrow />
                <PopoverViewport>
                    <PopoverTitle />
                    <PopoverDescription />
                    <PopoverClose />
                </PopoverViewport>
            </PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>
```

`TPayload` is the type of the data a trigger can pass to the popup. Write `NoPayload` when the popover takes none.

## Examples

### Opening on hover

Set `OpenOnHover` on the trigger to open the popover on hover. `Delay` sets how long to wait, in milliseconds, before it opens.

```razor title="Open on hover"
<PopoverTrigger TPayload="NoPayload" OpenOnHover="true" Delay="200">Notifications</PopoverTrigger>
```

### Detached triggers

A popover can be opened by a trigger inside or outside `PopoverRoot`. For one-off interactions, put `PopoverTrigger` inside `PopoverRoot`, as in the example at the top of this page.

When it is not practical to define the popover's content next to its trigger, use a detached trigger: place the `PopoverTrigger` outside `PopoverRoot` and link them with a handle, a `PopoverHandle<TPayload>` created with `new`.

The handle's methods, `OpenAsync` and `CloseAsync`, need a `PopoverRoot` with the same handle to be rendered. Calls made while no root is attached are ignored; a root that renders again starts from a fresh state.

```razor title="Detached triggers"
<PopoverTrigger Handle="@demoPopover">Trigger</PopoverTrigger>

<PopoverRoot Handle="@demoPopover">
    ...
</PopoverRoot>

@code {
    private readonly PopoverHandle<NoPayload> demoPopover = new();
}
```

### Multiple triggers

One popover can be opened by several triggers: give several detached triggers the same handle, or put several `PopoverTrigger` parts inside one `PopoverRoot`.

```razor title="Multiple triggers within the root"
<PopoverRoot TPayload="NoPayload">
    <PopoverTrigger>Trigger 1</PopoverTrigger>
    <PopoverTrigger>Trigger 2</PopoverTrigger>
    ...
</PopoverRoot>
```

The popover can show different content depending on the trigger that opened it. Pass a `Payload` to each trigger and read it in the root's `PayloadContent`, whose context is the payload of the active trigger:

```razor title="Detached triggers with a payload"
<PopoverTrigger Handle="@demoPopover" Payload="@("Trigger 1")">Trigger 1</PopoverTrigger>
<PopoverTrigger Handle="@demoPopover" Payload="@("Trigger 2")">Trigger 2</PopoverTrigger>

<PopoverRoot Handle="@demoPopover">
    <PayloadContent Context="payload">
        <PopoverPortal>
            <PopoverPositioner SideOffset="8">
                <PopoverPopup class="Popover-Popup">
                    <PopoverArrow class="Popover-Arrow" />
                    <PopoverTitle class="Popover-Title">Popover</PopoverTitle>
                    @if (payload is not null)
                    {
                        <PopoverDescription class="Popover-Description">
                            This has been opened by @payload
                        </PopoverDescription>
                    }
                </PopoverPopup>
            </PopoverPositioner>
        </PopoverPortal>
    </PayloadContent>
</PopoverRoot>

@code {
    private readonly PopoverHandle<string> demoPopover = new();
}
```

### Controlled mode with multiple triggers

Control the open state from your own code with `@bind-Open` (or `Open` and `OnOpenChange`) on `PopoverRoot`. With several triggers, track which one is active with the root's `TriggerId` and each trigger's `id`. There is no separate callback for the trigger: `OnOpenChange` receives the event details, whose `Trigger` is the trigger that started the change.

### Animating the popover

A popover can animate as it moves between triggers: its position, its size and its content.

To animate the position, put CSS transitions on the `left`, `right`, `top` and `bottom` properties of the positioner. To animate the size, transition the popup's `width` and `height`.

For content transitions, wrap the content in `PopoverViewport`. It renders a `div` with a `data-activation-direction` attribute giving the new trigger's position relative to the previous one: up to two space-separated tokens, `left` or `right` and `up` or `down` (for example `right down`). Match one token with the `~=` selector, such as `[data-activation-direction~='right']`. Inside it, the content is wrapped in `div` elements marked `data-current` (the visible or incoming content) and `data-previous` (the outgoing content during a transition), for the enter and exit animations.

## API reference

### Root

<api part="PopoverRoot"></api>

### Trigger

<api part="PopoverTrigger"></api>

### Backdrop

<api part="PopoverBackdrop"></api>

### Portal

<api part="PopoverPortal"></api>

### Positioner

<api part="PopoverPositioner"></api>

### Popup

<api part="PopoverPopup"></api>

### Arrow

<api part="PopoverArrow"></api>

### Title

<api part="PopoverTitle"></api>

### Description

<api part="PopoverDescription"></api>

### Close

<api part="PopoverClose"></api>

### Viewport

<api part="PopoverViewport"></api>

`PopoverViewport` is optional. Use it only when one popup is opened by several triggers, its content differs per trigger, and the switch between them is animated. Then set `width: var(--positioner-width)` and `height: var(--positioner-height)` on the positioner, so its size stays fixed during the transition.
