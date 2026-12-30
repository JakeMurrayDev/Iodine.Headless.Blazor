---
title: Dialog
subtitle: A popup that opens on top of the entire page.
description: An unstyled, accessible Blazor dialog component that opens on top of the entire page.
---

<demo name="dialog/hero"></demo>

## Usage guidelines

- **Dialog doesn't support gestures:** use [Drawer](/components/drawer) when you need gesture support or snap points. A panel that slides in from the edge of the screen and doesn't need gesture support is a positioned Dialog.

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<DialogRoot TPayload="NoPayload">
    <DialogTrigger />
    <DialogPortal>
        <DialogBackdrop />
        <DialogViewport>
            <DialogPopup>
                <DialogTitle />
                <DialogDescription />
                <DialogClose />
            </DialogPopup>
        </DialogViewport>
    </DialogPortal>
</DialogRoot>
```

`TPayload` is the type of the data a trigger can pass to the popup. Write `NoPayload` when the dialog takes none.

## Examples

### State

By default, the dialog is uncontrolled: it manages its own open state.

```razor title="Uncontrolled dialog"
<DialogRoot TPayload="NoPayload">
    <DialogTrigger>Open</DialogTrigger>
    <DialogPortal>
        <DialogPopup>
            <DialogTitle>Example dialog</DialogTitle>
            <DialogClose>Close</DialogClose>
        </DialogPopup>
    </DialogPortal>
</DialogRoot>
```

Bind `Open` with `@bind-Open` when you need to read or control the open state, for example to open the dialog from another place in your app or to close it from code.

```razor title="Controlled dialog"
<DialogRoot TPayload="NoPayload" @bind-Open="open">
    <DialogTrigger>Open</DialogTrigger>
    <DialogPortal>
        <DialogPopup>
            @* Close the dialog once the form data is submitted. *@
            <form @onsubmit="SubmitAsync">
                ...
            </form>
        </DialogPopup>
    </DialogPortal>
</DialogRoot>

@code {
    private bool open;

    private async Task SubmitAsync()
    {
        await SubmitDataAsync();
        open = false;
    }
}
```

To run code when the dialog opens or closes, use `OnOpenChange`. It is called before the change is applied, with the requested state in `args.Value` and the reason in `args.Details.Reason`; `args.Details.Cancel()` keeps the dialog as it is.

```razor title="Running code when the dialog state changes"
<DialogRoot TPayload="NoPayload" Open="@open" OnOpenChange="OnOpenChange">
    ...
</DialogRoot>

@code {
    private bool open;

    private void OnOpenChange(ValueChangeEventArgs<bool> args)
    {
        // Do stuff when the dialog is closed.
        if (!args.Value)
        {
            DoStuff();
        }

        // Set the new state.
        open = args.Value;
    }
}
```

`OnOpenChangeComplete` is called once the open or close animation has finished.

### Open from a menu

To open a dialog from a [Menu](/components/menu), control the dialog's open state and set it from the menu item's `@onclick` handler.

<demo name="dialog/open-from-menu"></demo>

### Nested dialogs

Dialogs nest: place a `DialogRoot` inside another dialog's popup.

Style the parent dialog with the `[data-nested-dialog-open]` selector and the `--nested-dialogs` CSS variable, the number of dialogs open inside it. The backdrops of nested dialogs are not rendered, so the parent stays visible behind the one on top of it.

<demo name="dialog/nested"></demo>

### Close confirmation

This example opens a nested confirmation, an [Alert Dialog](/components/alert-dialog), when the text typed in the parent dialog would be discarded.

Both dialogs are controlled. When the parent's `OnOpenChange` receives a request to close while the text is not empty, it cancels the request with `args.Details.Cancel()` and opens the confirmation instead. The confirmation then appears whether the user clicks the backdrop, presses Esc or clicks a close button.

<demo name="dialog/close-confirmation"></demo>

### Custom focus management

Choose where focus goes when the dialog opens and closes with `InitialFocus` and `FinalFocus` on `DialogPopup`. Each takes the id of an element, an `ElementReference`, `true` for the default target, or `false` to leave focus where it is. An element that the popup's own content creates does not exist yet when the popup's parameters are set, so name it by its id.

To decide from how the dialog was opened or closed, use `InitialFocusResolver` and `FinalFocusResolver`: functions that receive the `InteractionType` (`Mouse`, `Touch`, `Pen`, `Keyboard` or `Unknown`) and return the target. `InitialFocusResolver` runs after the popup's content has rendered, so it can return an element through its `@ref` field.

An action in the dialog can remove its trigger, for example when it deletes the row whose menu opened it. The focus then has nowhere to return to and goes to the page. Return the id of another element from `FinalFocusResolver` in that case, and `true` otherwise.

<demo name="dialog/focus-management"></demo>

### Outside scroll dialog

The dialog can scroll as a whole: `DialogViewport` is the scrollable outer container of `DialogPopup`, and the popup can extend past the bottom edge of the screen. The scrollable area is a Scroll Area, for custom scrollbars.

<demo name="dialog/outside-scroll"></demo>

### Inside scroll dialog

The dialog can also stay fully on screen while an inner container scrolls. `DialogViewport` positions `DialogPopup`, and a Scroll Area inside the popup holds the long content.

<demo name="dialog/inside-scroll"></demo>

### Placing elements outside the popup

To show elements that appear outside the visible popup, keep them inside `DialogPopup`, and give the popup's look to a child element instead. They then stay in the dialog's tab order and are announced with it by screen readers.

In this example `DialogPopup` has `pointer-events: none`, and its inner content (the visible panel and the close button) has `pointer-events: auto`, so presses on the backdrop still close the dialog.

<demo name="dialog/uncontained"></demo>

### Detached triggers

A dialog can be opened by a trigger inside or outside `DialogRoot`. For one-off interactions, put `DialogTrigger` inside `DialogRoot`, as in the example at the top of this page.

When it is not practical to define the dialog's content next to its trigger, use a detached trigger: place the `DialogTrigger` outside `DialogRoot` and link them with a handle, a `DialogHandle<TPayload>` created with `new`.

The handle's methods, such as `OpenAsync` and `OpenWithPayloadAsync`, need a `DialogRoot` with the same handle to be rendered. Calls made while no root is attached, before one renders or after it is removed, are ignored. Each time a root is rendered it starts from a fresh state: a call made while no root was attached is not replayed, and no open state carries over from a previous root.

```razor title="Detached triggers"
<DialogTrigger TPayload="NoPayload" Handle="@demoDialog">Open</DialogTrigger>

<DialogRoot TPayload="NoPayload" Handle="@demoDialog">
    ...
</DialogRoot>

@code {
    private readonly DialogHandle<NoPayload> demoDialog = new();
}
```

<demo name="dialog/detached-triggers-simple"></demo>

### Multiple triggers

One dialog can be opened by several triggers: give several detached triggers the same handle, or put several `DialogTrigger` parts inside one `DialogRoot`.

```razor title="Multiple triggers within the root"
<DialogRoot TPayload="NoPayload">
    <DialogTrigger>Trigger 1</DialogTrigger>
    <DialogTrigger>Trigger 2</DialogTrigger>
    ...
</DialogRoot>
```

```razor title="Multiple detached triggers"
<DialogTrigger TPayload="NoPayload" Handle="@demoDialog">Trigger 1</DialogTrigger>
<DialogTrigger TPayload="NoPayload" Handle="@demoDialog">Trigger 2</DialogTrigger>

<DialogRoot TPayload="NoPayload" Handle="@demoDialog">
    ...
</DialogRoot>

@code {
    private readonly DialogHandle<NoPayload> demoDialog = new();
}
```

The dialog can show different content depending on the trigger that opened it. Pass a `Payload` to each trigger and read it in the root's `PayloadContent`, whose context is the payload of the active trigger. The handle's type argument is the payload's type:

```razor title="Detached triggers with a payload"
<DialogTrigger TPayload="string" Handle="@demoDialog" Payload="@("Trigger 1")">Trigger 1</DialogTrigger>
<DialogTrigger TPayload="string" Handle="@demoDialog" Payload="@("Trigger 2")">Trigger 2</DialogTrigger>

<DialogRoot TPayload="string" Handle="@demoDialog">
    <PayloadContent Context="payload">
        <DialogPortal>
            <DialogPopup>
                <DialogTitle>Dialog</DialogTitle>
                @if (payload is not null)
                {
                    <DialogDescription>This has been opened by @payload</DialogDescription>
                }
            </DialogPopup>
        </DialogPortal>
    </PayloadContent>
</DialogRoot>

@code {
    private readonly DialogHandle<string> demoDialog = new();
}
```

### Controlled mode with multiple triggers

Control the open state from your own code with `Open` and `OnOpenChange` on `DialogRoot` (or `@bind-Open`). With several triggers, track which one is active with the root's `TriggerId` and each trigger's `id`.

There is no separate callback for the trigger: `OnOpenChange` receives the event details, whose `Trigger` is the trigger that started the change.

<demo name="dialog/detached-triggers-controlled"></demo>

## API reference

### Root

<api part="DialogRoot"></api>

### Trigger

<api part="DialogTrigger"></api>

### Portal

<api part="DialogPortal"></api>

### Backdrop

<api part="DialogBackdrop"></api>

### Viewport

<api part="DialogViewport"></api>

### Popup

<api part="DialogPopup"></api>

### Title

<api part="DialogTitle"></api>

### Description

<api part="DialogDescription"></api>

### Close

<api part="DialogClose"></api>

## Handle

`DialogHandle<TPayload>` connects a root with detached triggers and opens and closes the dialog from code. Create it with `new` and pass it to `DialogRoot` and to each `DialogTrigger` as `Handle`.

| Member | Description |
|---|---|
| `IsOpen` | Whether the dialog is open. |
| `OpenAsync(string? triggerId = null)` | Opens the dialog, associated with the trigger that has this id. With an id that no trigger of this handle has, the dialog opens without a trigger. |
| `OpenWithPayloadAsync(TPayload payload)` | Sets the payload the root's `PayloadContent` receives, then opens the dialog without a trigger. |
| `CloseAsync()` | Closes the dialog. |
