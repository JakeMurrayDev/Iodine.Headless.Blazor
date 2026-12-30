---
title: Drawer
subtitle: A panel that slides in from the edge of the screen.
description: An unstyled, accessible Blazor drawer component with swipe-to-dismiss gestures, snap points and nested drawers.
---

<demo name="drawer/hero"></demo>

## Usage guidelines

- **Drawer extends [Dialog](/components/dialog):** it adds gesture support, snap points and the indent effect. If you need none of these, use Dialog instead. A panel that slides in from the edge of the screen and needs no gestures is a positioned Dialog.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<DrawerProvider>
    <DrawerIndentBackground />
    <DrawerIndent>
        <DrawerRoot TPayload="NoPayload">
            <DrawerTrigger />
            <DrawerSwipeArea />
            <DrawerPortal>
                <DrawerBackdrop />
                <DrawerViewport>
                    <DrawerPopup>
                        <DrawerContent>
                            <DrawerTitle />
                            <DrawerDescription />
                            <DrawerClose />
                        </DrawerContent>
                    </DrawerPopup>
                </DrawerViewport>
            </DrawerPortal>
        </DrawerRoot>
    </DrawerIndent>
</DrawerProvider>
```

`TPayload` is the type of the data a trigger can pass to the drawer. Write `NoPayload` when the drawer takes none.

A drawer can be swiped to dismiss. Set `SwipeDirection` on `DrawerRoot` to choose the direction that dismisses it. Inside `DrawerContent`, text can be selected with a mouse without starting a swipe.

Add the attribute `data-base-ui-swipe-ignore` to a descendant to keep it from starting a swipe, whatever the input. If the element only handles touch drags along one axis, such as a carousel, set the attribute's value to `x` or `y`: touch drags along the other axis still swipe the drawer.

Use `DrawerVirtualKeyboardProvider` when a bottom sheet holds form fields and you want the drawer to keep the focused field in view above a software keyboard. Drawers without it are unaffected.

## Examples

### State

By default, the drawer manages its own open state.

```razor title="Uncontrolled drawer"
<DrawerRoot TPayload="NoPayload">
    <DrawerTrigger>Open</DrawerTrigger>
    <DrawerPortal>
        <DrawerViewport>
            <DrawerPopup>
                <DrawerContent>
                    <DrawerTitle>Example drawer</DrawerTitle>
                    <DrawerClose>Close</DrawerClose>
                </DrawerContent>
            </DrawerPopup>
        </DrawerViewport>
    </DrawerPortal>
</DrawerRoot>
```

Bind `Open` with `@bind-Open` (or set `Open` and handle `OnOpenChange`) to read or control the state from your own code.

```razor title="Controlled drawer"
<DrawerRoot TPayload="NoPayload" @bind-Open="open">
    <DrawerTrigger>Open</DrawerTrigger>
    <DrawerPortal>
        <DrawerViewport>
            <DrawerPopup>
                <DrawerContent>
                    <DrawerTitle>Example drawer</DrawerTitle>
                    <DrawerClose>Close</DrawerClose>
                </DrawerContent>
            </DrawerPopup>
        </DrawerViewport>
    </DrawerPortal>
</DrawerRoot>

@code {
    private bool open;
}
```

### Position

Your styles place the drawer. `SwipeDirection` is `SwipeDirection.Down` by default, for bottom sheets; use `SwipeDirection.Up`, `SwipeDirection.Left` or `SwipeDirection.Right` for drawers at the other edges.

```razor title="Swipe direction"
<DrawerRoot TPayload="NoPayload" SwipeDirection="SwipeDirection.Right">
    ...
</DrawerRoot>
```

<demo name="drawer/position"></demo>

### Nested drawers

Style a drawer while a drawer nested in it is open with the `[data-nested-drawer-open]` selector and the `--nested-drawers` CSS variable.

This demo stacks nested drawers with a constant peek: the frontmost drawer stays at the bottom while the drawers behind it are scaled down and lifted. It uses the `--drawer-height` and `--drawer-frontmost-height` CSS variables to handle drawers of different heights.

<demo name="drawer/nested"></demo>

### Snap points

Set `SnapPoints` to snap a bottom sheet to preset heights. A number from 0 to 1 is a fraction of the viewport's height, and a number greater than 1 is a height in pixels. A string takes `px` or `rem` units, such as `"148px"` or `"30rem"`. Each snap point is a `SnapPointValue`, which converts from a number or a string.

```razor title="Snap points"
<DrawerRoot TPayload="NoPayload" SnapPoints="@snapPoints" @bind-SnapPoint="snapPoint">
    ...
</DrawerRoot>

@code {
    private static readonly IReadOnlyList<SnapPointValue> snapPoints = [new SnapPointValue("148px"), new SnapPointValue(1)];

    private SnapPointValue? snapPoint = snapPoints[0];
}
```

Apply the snap point's offset in your styles for vertical drawers:

```css title="Snap point offset"
.DrawerPopup {
  transform: translateY(calc(var(--drawer-snap-point-offset) + var(--drawer-swipe-movement-y)));
}
```

<demo name="drawer/snap-points"></demo>

By default, a fast swipe can skip snap points. Set `SnapToSequentialPoints` to turn off the velocity-based skipping, so the target snap point depends on the distance dragged (a long drag can still pass several points).

### Virtual keyboard aware

Wrap a bottom sheet that holds form controls in `DrawerVirtualKeyboardProvider` to make it react to software keyboards. When the keyboard opens, the provider scrolls the sheet's body to keep the focused field visible.

- **Keep the popup's frame still:** put the header and the footer outside a plain scrolling body.
- **Lift a pinned footer input:** if the footer holds its own input, reserve a footer slot below the scrolling area and offset it by `var(--drawer-keyboard-inset, 0px)`. The demo switches the focused footer to `position: fixed` (positioned against the popup, since its `transform` contains fixed descendants) and adds the inset to its bottom padding.
- **Always include the `0px` fallback:** the provider sets `--drawer-keyboard-inset` only while the keyboard is aligned, so a bare `var(--drawer-keyboard-inset)` is invalid before the first alignment and after cleanup.

```razor title="Virtual keyboard aware drawer"
<DrawerRoot TPayload="NoPayload">
    <DrawerVirtualKeyboardProvider>
        ...
    </DrawerVirtualKeyboardProvider>
</DrawerRoot>
```

<demo name="drawer/virtual-keyboard-aware"></demo>

### Indent effect

To scale the page down while any drawer is open, wrap your app in `DrawerProvider`, and put `DrawerIndentBackground` and `DrawerIndent` at the top of your tree. Every `DrawerRoot` inside the provider tells it when it opens and closes, and the indent parts follow with the `[data-active]` attribute.

<demo name="drawer/indent-provider"></demo>

### Non-modal

Set `Modal="false"` so that focus is not trapped in the drawer, and `DisablePointerDismissal` to keep it open when the user clicks outside it.

<demo name="drawer/non-modal"></demo>

### Mobile navigation

A full-screen mobile navigation sheet can be built from the Drawer parts, with a flick down from the top to dismiss it.

<demo name="drawer/mobile-nav"></demo>

### Swipe to open

Place `DrawerSwipeArea` along an edge of the viewport to let a swipe from that edge open the drawer.

<demo name="drawer/swipe-area"></demo>

### Close confirmation

This example opens a nested confirmation dialog when the text typed in the drawer would be discarded.

Both the drawer and the confirmation dialog are controlled. The drawer's `OnOpenChange` handler receives every request to close it, so when the text area holds text it opens the confirmation instead: the confirmation shows whether the user clicks the backdrop, presses <kbd>Esc</kbd>, clicks a close button or swipes the drawer away.

Call `args.Details.Cancel()` in `OnOpenChange` to keep the drawer open while the confirmation shows.

<demo name="drawer/close-confirmation"></demo>

### Action sheet with a separate destructive action

This demo builds an action sheet from a grouped list of actions and a separate destructive action.

<demo name="drawer/uncontained"></demo>

### Detached triggers

A drawer can be opened by a trigger inside or outside `DrawerRoot`. For one-off interactions, put `DrawerTrigger` inside `DrawerRoot`.

When it is not practical to define the drawer's content next to its trigger, use a detached trigger: place the `DrawerTrigger` outside `DrawerRoot` and link them with a handle, a `DrawerHandle<TPayload>` created with `new`.

The handle's methods, such as `OpenAsync` and `OpenWithPayloadAsync`, need a `DrawerRoot` with the same handle to be rendered. Calls made while no root is attached (before one renders, or after it is removed) are ignored. A root that renders again starts from a fresh state: a call made while no root was attached is not replayed, and no open state carries over.

```razor title="Detached triggers"
<DrawerTrigger Handle="@demoDrawer">Open</DrawerTrigger>

<DrawerRoot Handle="@demoDrawer">
    ...
</DrawerRoot>

@code {
    private readonly DrawerHandle<NoPayload> demoDrawer = new();
}
```

The drawer can show different content depending on the trigger that opened it. Pass a `Payload` to each trigger and read it in the root's `PayloadContent`, whose context is the payload of the active trigger:

```razor title="Detached triggers with a payload"
<DrawerTrigger Handle="@demoDrawer" Payload="@("Profile")">Profile</DrawerTrigger>
<DrawerTrigger Handle="@demoDrawer" Payload="@("Settings")">Settings</DrawerTrigger>

<DrawerRoot Handle="@demoDrawer">
    <PayloadContent Context="payload">
        <DrawerPortal>
            <DrawerViewport>
                <DrawerPopup>
                    <DrawerContent>
                        <DrawerTitle>@payload</DrawerTitle>
                    </DrawerContent>
                </DrawerPopup>
            </DrawerViewport>
        </DrawerPortal>
    </PayloadContent>
</DrawerRoot>

@code {
    private readonly DrawerHandle<string> demoDrawer = new();
}
```

### Stacking and animations

Animate the drawer's opening, closing, swipes and nested stacking with CSS transitions or animations. The `data-starting-style` attribute is present as a drawer starts to open, and `data-ending-style` as it starts to close.

The `--nested-drawers` CSS variable gives the stack depth. The frontmost drawer's value is `0`.

```css title="Stack depth"
.DrawerPopup {
  --stack-step: 0.05;
  --stack-scale: calc(1 - (var(--nested-drawers) * var(--stack-step)));
  transform: translateY(var(--drawer-swipe-movement-y)) scale(var(--stack-scale));
}
```

When stacked drawers differ in height, use the `--drawer-height` and `--drawer-frontmost-height` variables to keep the drawers behind aligned with the frontmost one.

```css title="Variable-height stacking"
.DrawerPopup {
  --bleed: 3rem;
  --stack-height: max(
    0px,
    calc(var(--drawer-frontmost-height, var(--drawer-height)) - var(--bleed))
  );
  height: var(--drawer-height, auto);
}

.DrawerPopup[data-nested-drawer-open] {
  height: calc(var(--stack-height) + var(--bleed));
  overflow: hidden;
}
```

The `data-nested-drawer-open` attribute marks the drawers behind the frontmost one. Use it with `data-nested-drawer-swiping` to dim or hide a parent drawer's content while keeping it visible as a nested drawer is swiped.

```css title="Nested content visibility"
.DrawerContent {
  transition: opacity 200ms;
}

.DrawerPopup[data-nested-drawer-open] .DrawerContent {
  opacity: 0;
}

.DrawerPopup[data-nested-drawer-open][data-nested-drawer-swiping] .DrawerContent {
  opacity: 1;
}
```

The `--drawer-swipe-movement-x`, `--drawer-swipe-movement-y` and `--drawer-snap-point-offset` CSS variables give smooth drag and snap offsets:

```css title="Swipe and snap offset"
.DrawerPopup[data-swipe-direction='right'] {
  transform: translateX(var(--drawer-swipe-movement-x));
}

.DrawerPopup[data-swipe-direction='down'] {
  transform: translateY(calc(var(--drawer-snap-point-offset) + var(--drawer-swipe-movement-y)));
}
```

Combine the `data-swipe-direction` attribute with `data-ending-style` to animate the dismissal in its direction:

```css title="Swipe dismissal direction"
.DrawerPopup[data-ending-style][data-swipe-direction='right'] {
  transform: translateX(100%);
}

.DrawerPopup[data-ending-style][data-swipe-direction='down'] {
  transform: translateY(100%);
}
```

Use `--drawer-swipe-progress` to fade the backdrop as the drawer is swiped, and `--drawer-swipe-strength` to scale the release transition's duration by the swipe's speed.

```css title="Backdrop and release timing"
.DrawerBackdrop {
  --backdrop-opacity: 0.2;
  opacity: calc(var(--backdrop-opacity) * (1 - var(--drawer-swipe-progress)));
}

.DrawerPopup[data-ending-style],
.DrawerBackdrop[data-ending-style] {
  transition-duration: calc(var(--drawer-swipe-strength) * 250ms);
}

.DrawerPopup[data-swiping],
.DrawerBackdrop[data-swiping] {
  transition-duration: 0ms;
}
```

## API reference

### Provider

<api part="DrawerProvider"></api>

### IndentBackground

<api part="DrawerIndentBackground"></api>

### Indent

<api part="DrawerIndent"></api>

### Root

<api part="DrawerRoot"></api>

### Trigger

<api part="DrawerTrigger"></api>

### SwipeArea

<api part="DrawerSwipeArea"></api>

### VirtualKeyboardProvider

<api part="DrawerVirtualKeyboardProvider"></api>

### Portal

<api part="DrawerPortal"></api>

### Backdrop

<api part="DrawerBackdrop"></api>

### Viewport

<api part="DrawerViewport"></api>

### Popup

<api part="DrawerPopup"></api>

### Content

<api part="DrawerContent"></api>

### Title

<api part="DrawerTitle"></api>

### Description

<api part="DrawerDescription"></api>

### Close

<api part="DrawerClose"></api>

### Handle

`DrawerHandle<TPayload>` connects a root with triggers rendered anywhere on the page, and opens and closes the drawer from code. Create it with `new` and pass it to the root and to each trigger as `Handle`. Its members are `IsOpen`, `OpenAsync(triggerId)`, `OpenWithPayloadAsync(payload)` and `CloseAsync()`.
