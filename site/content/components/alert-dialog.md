---
title: Alert Dialog
subtitle: A dialog that requires a user response to proceed.
description: An unstyled, accessible Blazor alert dialog component that requires a user response to proceed.
---

<demo name="alert-dialog/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<AlertDialogRoot TPayload="NoPayload">
    <AlertDialogTrigger />
    <AlertDialogPortal>
        <AlertDialogBackdrop />
        <AlertDialogViewport>
            <AlertDialogPopup>
                <AlertDialogTitle />
                <AlertDialogDescription />
                <AlertDialogClose />
            </AlertDialogPopup>
        </AlertDialogViewport>
    </AlertDialogPortal>
</AlertDialogRoot>
```

`TPayload` is the type of the data a trigger can pass to the popup. Write `NoPayload` when the alert dialog takes none.

An alert dialog is always modal, and a press outside it never closes it: it has no `Modal` and no `DisablePointerDismissal` parameters. Escape, a close button and its trigger close it.

## Examples

### Open from a menu

To open an alert dialog from a [Menu](/components/menu), control the alert dialog's open state and set it from the menu item's `@onclick` handler.

<demo name="alert-dialog/open-from-menu"></demo>

The action you confirm can remove the dialog's trigger, for example when it deletes the row whose menu opened the dialog. The focus then has nowhere to return to and goes to the page. Return the id of another element from `FinalFocusResolver` in that case, and `true` otherwise.

### Close confirmation

This example opens a nested confirmation when the text typed in the parent [Dialog](/components/dialog) would be discarded.

Both dialogs are controlled. When the parent's `OnOpenChange` receives a request to close while the text is not empty, it cancels the request with `args.Details.Cancel()` and opens the confirmation instead. The confirmation then appears whether the user clicks the backdrop, presses Esc or clicks a close button.

Style the parent dialog with the `[data-nested-dialog-open]` selector and the `--nested-dialogs` CSS variable, the number of dialogs open inside it. The backdrops of nested dialogs are not rendered, so the parent stays visible behind the one on top of it.

<demo name="dialog/close-confirmation"></demo>

### Detached triggers

An alert dialog can be opened by a trigger inside or outside `AlertDialogRoot`. For one-off interactions, put `AlertDialogTrigger` inside `AlertDialogRoot`, as in the example at the top of this page.

When it is not practical to define the alert dialog's content next to its trigger, use a detached trigger: place the `AlertDialogTrigger` outside `AlertDialogRoot` and link them with a handle, an `AlertDialogHandle<TPayload>` created with `new`.

The handle's methods, such as `OpenAsync` and `OpenWithPayloadAsync`, need an `AlertDialogRoot` with the same handle to be rendered. Calls made while no root is attached, before one renders or after it is removed, are ignored. Each time a root is rendered it starts from a fresh state: a call made while no root was attached is not replayed, and no open state carries over from a previous root.

```razor title="Detached triggers"
<AlertDialogTrigger TPayload="NoPayload" Handle="@demoAlertDialog">Open</AlertDialogTrigger>

<AlertDialogRoot TPayload="NoPayload" Handle="@demoAlertDialog">
    ...
</AlertDialogRoot>

@code {
    private readonly AlertDialogHandle<NoPayload> demoAlertDialog = new();
}
```

<demo name="alert-dialog/detached-triggers-simple"></demo>

### Multiple triggers

One alert dialog can be opened by several triggers: give several detached triggers the same handle, or put several `AlertDialogTrigger` parts inside one `AlertDialogRoot`.

```razor title="Multiple triggers within the root"
<AlertDialogRoot TPayload="NoPayload">
    <AlertDialogTrigger>Trigger 1</AlertDialogTrigger>
    <AlertDialogTrigger>Trigger 2</AlertDialogTrigger>
    ...
</AlertDialogRoot>
```

```razor title="Multiple detached triggers"
<AlertDialogTrigger TPayload="NoPayload" Handle="@demoAlertDialog">Trigger 1</AlertDialogTrigger>
<AlertDialogTrigger TPayload="NoPayload" Handle="@demoAlertDialog">Trigger 2</AlertDialogTrigger>

<AlertDialogRoot TPayload="NoPayload" Handle="@demoAlertDialog">
    ...
</AlertDialogRoot>

@code {
    private readonly AlertDialogHandle<NoPayload> demoAlertDialog = new();
}
```

The alert dialog can show different content depending on the trigger that opened it. Pass a `Payload` to each trigger and read it in the root's `PayloadContent`, whose context is the payload of the active trigger. The handle's type argument is the payload's type:

```razor title="Detached triggers with a payload"
<AlertDialogTrigger TPayload="string" Handle="@demoAlertDialog" Payload="@("Trigger 1")">Trigger 1</AlertDialogTrigger>
<AlertDialogTrigger TPayload="string" Handle="@demoAlertDialog" Payload="@("Trigger 2")">Trigger 2</AlertDialogTrigger>

<AlertDialogRoot TPayload="string" Handle="@demoAlertDialog">
    <PayloadContent Context="payload">
        <AlertDialogPortal>
            <AlertDialogPopup>
                <AlertDialogTitle>Alert dialog</AlertDialogTitle>
                @if (payload is not null)
                {
                    <AlertDialogDescription>Confirming @payload</AlertDialogDescription>
                }
            </AlertDialogPopup>
        </AlertDialogPortal>
    </PayloadContent>
</AlertDialogRoot>

@code {
    private readonly AlertDialogHandle<string> demoAlertDialog = new();
}
```

### Controlled mode with multiple triggers

Control the open state from your own code with `Open` and `OnOpenChange` on `AlertDialogRoot` (or `@bind-Open`). With several triggers, track which one is active with the root's `TriggerId` and each trigger's `id`.

There is no separate callback for the trigger: `OnOpenChange` receives the event details, whose `Trigger` is the trigger that started the change.

<demo name="alert-dialog/detached-triggers-controlled"></demo>

## API reference

### Root

<api part="AlertDialogRoot"></api>

### Trigger

<api part="AlertDialogTrigger"></api>

### Portal

<api part="AlertDialogPortal"></api>

### Backdrop

<api part="AlertDialogBackdrop"></api>

### Viewport

<api part="AlertDialogViewport"></api>

### Popup

<api part="AlertDialogPopup"></api>

### Title

<api part="AlertDialogTitle"></api>

### Description

<api part="AlertDialogDescription"></api>

### Close

<api part="AlertDialogClose"></api>

## Handle

`AlertDialogHandle<TPayload>` connects a root with detached triggers and opens and closes the alert dialog from code. Create it with `new` and pass it to `AlertDialogRoot` and to each `AlertDialogTrigger` as `Handle`.

| Member | Description |
|---|---|
| `IsOpen` | Whether the alert dialog is open. |
| `OpenAsync(string? triggerId = null)` | Opens the alert dialog, associated with the trigger that has this id. With an id that no trigger of this handle has, the alert dialog opens without a trigger. |
| `OpenWithPayloadAsync(TPayload payload)` | Sets the payload the root's `PayloadContent` receives, then opens the alert dialog without a trigger. |
| `CloseAsync()` | Closes the alert dialog. |
