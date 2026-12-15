---
title: Toast
subtitle: Generates toast notifications.
description: An unstyled, accessible Blazor toast component to generate notifications.
---

<demo name="toast/hero"></demo>

## Anatomy

Assemble the parts:

```razor title="Anatomy"
<ToastProvider TData="NoPayload">
    <ToastPortal>
        <ToastViewport>
            <ToastsContent Context="toasts">
                @foreach (ToastObject<NoPayload> toast in toasts)
                {
                    @* Stacked toasts *@
                    <ToastRoot @key="toast.Id" Toast="toast">
                        <ToastContent>
                            <ToastTitle />
                            <ToastDescription />
                            <ToastAction />
                            <ToastClose />
                        </ToastContent>
                    </ToastRoot>

                    @* Anchored toasts *@
                    <ToastPositioner @key="toast.Id" Toast="toast">
                        <ToastRoot Toast="toast">
                            <ToastArrow />
                            <ToastContent>
                                <ToastTitle />
                                <ToastDescription />
                                <ToastAction />
                                <ToastClose />
                            </ToastContent>
                        </ToastRoot>
                    </ToastPositioner>
                }
            </ToastsContent>
        </ToastViewport>
    </ToastPortal>
</ToastProvider>
```

`TData` is the type of the custom data the toasts carry. Write `NoPayload` when they carry none. The viewport's `ToastsContent` template receives the toasts, newest first, and renders again whenever they change.

## General usage

- `ToastProvider` can be wrapped around your entire app, in its layout, so that all toasts are rendered in the same viewport.
- <kbd>F6</kbd> lets users jump into the toast viewport landmark region to navigate toasts with keyboard focus.
- The `data-base-ui-swipe-ignore` attribute can be added to elements inside a toast to prevent swipe-to-dismiss gestures on them. Interactive elements are prevented automatically.

## Toast managers

A toast is shown, updated and closed through a `ToastManager<TData>`. There are two ways to reach one.

`ToastProvider` cascades a manager of its own to its content. Its calls act on that provider's toasts only, so a component inside the provider takes it as a cascading parameter:

```razor title="AddToastButton.razor"
<button type="button" @onclick="Add">Add toast</button>

@code {
    [CascadingParameter]
    public ToastManager<NoPayload> Toasts { get; set; } = null!;

    private void Add() => Toasts.Add(new ToastObject { Description = "Hello, world!" });
}
```

A manager can also live outside the component tree, so that a toast can be queued from anywhere in the app (a service, a handler, a background task) while the same provider renders it. `AddIodineHeadlessBlazor` registers a `ToastManager` (a `ToastManager<NoPayload>`) for the app, which you can inject anywhere; every provider without a manager of its own acts on its calls. To give a provider a manager of its own, create one with `new` and pass it to the provider's `Manager` parameter:

```csharp title="Creating a manager instance"
private readonly ToastManager toastManager = new();
```

```razor title="Using the instance"
<ToastProvider TData="NoPayload" Manager="@toastManager">
    ...
</ToastProvider>
```

The examples on this page each give their provider a manager this way, since the site has no provider around its pages. The methods can be called from any thread; a call made while no provider is rendered interactively, including during prerendering, has no effect.

## Stacking and animations

The `--toast-index` CSS variable can be used to determine the stacking order of the toasts. The 0th index toast appears at the front.

```css title="z-index stacking"
.Toast {
  z-index: calc(1000 - var(--toast-index));
  transform: scale(calc(max(0, 1 - (var(--toast-index) * 0.1))));
}
```

The `--toast-offset-y` CSS variable can be used to determine the vertical offset of the toasts when positioned absolutely with a translation offset. This is usually used with the `data-expanded` attribute, present when the toast viewport is being hovered or has focus.

```css title="Expanded offset"
.Toast[data-expanded] {
  transform: translateY(var(--toast-offset-y));
}
```

While the stack is collapsed, each toast's height can be clamped to the frontmost toast's height using the `--toast-frontmost-height` CSS variable, and `ToastContent` is used to hide the content of the toasts behind it. The `data-behind` attribute marks content that sits behind the frontmost toast and pairs with the `data-expanded` attribute, so the content fades back in when the viewport expands:

```css title="Collapsed content"
.Toast {
  height: var(--toast-frontmost-height, var(--toast-height));
}

.ToastContent {
  transition: opacity 0.25s;
}

.ToastContent[data-behind] {
  opacity: 0;
}

.ToastContent[data-expanded] {
  opacity: 1;
}
```

The `--toast-swipe-movement-x` and `--toast-swipe-movement-y` CSS variables are used to determine the swipe movement of the toasts, in order to add a translation offset.

```css title="Swipe offset"
.Toast {
  transform: scale(calc(max(0, 1 - (var(--toast-index) * 0.1))))
    translateX(var(--toast-swipe-movement-x))
    translateY(calc(var(--toast-swipe-movement-y) + (var(--toast-index) * -20%)));
}
```

The `data-swipe-direction` attribute can be used to determine the swipe direction of the toasts, to add a translation offset upon dismissal.

```css title="Swipe direction"
&[data-ending-style] {
  opacity: 0;

  &[data-swipe-direction='up'] {
    transform: translateY(calc(var(--toast-swipe-movement-y) - 150%));
  }
  &[data-swipe-direction='down'] {
    transform: translateY(calc(var(--toast-swipe-movement-y) + 150%));
  }
  /* Note: --offset-y is defined locally in these examples and derives from
   --toast-offset-y, --toast-index, and swipe movement values */
  &[data-swipe-direction='left'] {
    transform: translateX(calc(var(--toast-swipe-movement-x) - 150%)) translateY(var(--offset-y));
  }
  &[data-swipe-direction='right'] {
    transform: translateX(calc(var(--toast-swipe-movement-x) + 150%)) translateY(var(--offset-y));
  }
}
```

The `data-limited` attribute indicates that the toast exceeded the provider's `Limit`. Limited toasts remain rendered with the HTML `inert` attribute, so this is useful for hiding them or animating them differently.

A toast's `UpdateKey` increments when it is updated or upserted. It can be used to replay attention-grabbing styles by switching animation names or, when re-creating the element is acceptable, by including it in the root's `@key`.

## Examples

### Anchored toasts

Toasts can be anchored to a specific element using `ToastPositioner` and the toast's `Positioner` settings when adding it. This is useful for showing contextual feedback, like transient "Copied" toasts that appear near the button that triggered the action.

Anchored toasts should be rendered in a separate `ToastProvider` from stacked toasts. A manager can be created for each to manage them separately throughout your app:

```razor title="Mixing stacked and anchored toasts"
<ToastProvider TData="NoPayload" Manager="@anchoredToasts">
    <ToastPortal>
        <ToastViewport>
            <ToastsContent Context="toasts">
                @foreach (ToastObject<NoPayload> toast in toasts)
                {
                    <ToastPositioner @key="toast.Id" Toast="toast">
                        <ToastRoot Toast="toast">...</ToastRoot>
                    </ToastPositioner>
                }
            </ToastsContent>
        </ToastViewport>
    </ToastPortal>
</ToastProvider>

<ToastProvider TData="NoPayload" Manager="@stackedToasts">
    <ToastPortal>
        <ToastViewport>
            <ToastsContent Context="toasts">
                @foreach (ToastObject<NoPayload> toast in toasts)
                {
                    <ToastRoot @key="toast.Id" Toast="toast">...</ToastRoot>
                }
            </ToastsContent>
        </ToastViewport>
    </ToastPortal>
</ToastProvider>

@* App content *@

@code {
    private readonly ToastManager anchoredToasts = new();
    private readonly ToastManager stackedToasts = new();
}
```

The anchor is an element: take a `@ref` to the part that renders it and read its `Element` after the first render.

```csharp title="Adding an anchored toast"
anchoredToasts.Add(new ToastObject
{
    Description = "Copied",
    Positioner = new ToastPositionerSettings { Anchor = button, SideOffset = 10 },
    Timeout = 1500,
});
```

<demo name="toast/anchored"></demo>

### Custom position

The position of the toasts is controlled by your own CSS. To change the toasts' position, you can modify the viewport's and the root's styles. A more general component could accept a `data-position` attribute, which the CSS handles for each variation. The following shows a top-center position, where a swipe up dismisses a toast (`SwipeDirections` on `ToastRoot`):

<demo name="toast/position"></demo>

### Undo action

When adding a toast, its `ActionContent` and `ActionAttributes` define the content and the attributes of the `ToastAction` button inside it, its handlers included. This enables the ability to undo an action associated with the toast.

```csharp title="An action that undoes"
string id = string.Empty;
id = toastManager.Add(new ToastObject
{
    Title = "Action performed",
    ActionContent = builder => builder.AddContent(0, "Undo"),
    ActionAttributes = new Dictionary<string, object>
    {
        ["onclick"] = EventCallback.Factory.Create<MouseEventArgs>(this, () => toastManager.Close(id)),
    },
});
```

<demo name="toast/undo"></demo>

### Promise

An asynchronous toast can be created with three possible states: loading, success and error. The toast's `Type` matches these states (`"loading"`, `"success"`, `"error"`) to change the styling. Each of the states also accepts a toast whose initializer sets the properties to change, for more granular control (see the `Promise` method below).

<demo name="toast/promise"></demo>

### Custom

A toast with custom data can be created by giving the provider's `TData` any type and passing a value of it to the toast's `Data`. This enables you to pass any data (including delegates) you need to the toast and read it in the toast's markup.

<demo name="toast/custom"></demo>

### Deduplicated toast

When you add a toast again with the `Id` of a toast that is shown, it is updated in place and its `UpdateKey` increments, so the markup can replay a visual animation. This demo alternates CSS animation names from `UpdateKey`, which keeps the same toast rendered while replaying the pulse.

<demo name="toast/deduplicate"></demo>

### Varying heights

Toasts with varying heights are stacked by clamping every toast's height to the frontmost toast at index 0 using the `--toast-frontmost-height` CSS variable, while the `data-behind` attribute hides the content of the toasts behind it. Avoid sizing `ToastContent` to the root's height (such as `height: 100%`), as resizing it alongside the root cancels the root's height transition.

<demo name="toast/varying-heights"></demo>

## API reference

### Provider

<api part="ToastProvider"></api>

### Portal

<api part="ToastPortal"></api>

### Viewport

<api part="ToastViewport"></api>

### Root

<api part="ToastRoot"></api>

### Content

<api part="ToastContent"></api>

### Title

<api part="ToastTitle"></api>

### Description

<api part="ToastDescription"></api>

### Action

<api part="ToastAction"></api>

### Close

<api part="ToastClose"></api>

### Positioner

<api part="ToastPositioner"></api>

### Arrow

<api part="ToastArrow"></api>

## ToastManager

Shows, updates and closes toasts, and tracks the toasts shown. Inside a `ToastProvider`, take the provider's own as a cascading parameter:

```csharp title="Usage"
[CascadingParameter]
public ToastManager<NoPayload> Toasts { get; set; } = null!;
```

| Member | Description |
|---|---|
| `Add(toast)` | Shows a toast, or updates the toast shown under the same id. Returns the toast's id. |
| `Update(id, update)` | Changes a toast. |
| `Close(id)` | Closes a toast, or every toast when `id` is `null`. |
| `Promise(task, options)` | Shows a toast that follows a task. |
| `Toasts` | The toasts shown, newest first. |
| `Changed` | Occurs after the toasts change. |

### `Add` method

Creates a toast by adding it to the toast list.

If you pass an `Id` that already exists, the existing toast is updated in place instead of creating a duplicate.

Returns the toast's id, which can be used to update or close the toast later.

```csharp title="Usage"
string toastId = toastManager.Add(new ToastObject
{
    Description = "Hello, world!",
});
```

```razor title="Example"
<button type="button" @onclick="Add">Add toast</button>

@code {
    [CascadingParameter]
    public ToastManager<NoPayload> Toasts { get; set; } = null!;

    private void Add() => Toasts.Add(new ToastObject
    {
        Description = "Hello, world!",
    });
}
```

For high priority toasts (`Priority = ToastPriority.High`), the `Title` and `Description` strings are what are used to announce the toast to screen readers. Screen readers do not announce any extra content rendered inside `ToastRoot`, including the `ToastTitle` or `ToastDescription` parts, unless they intentionally navigate to the toast viewport.

### `Update` method

Updates the toast with new values. The function receives the current toast and returns the change, typically a `with` expression that assigns the properties to change.

```csharp title="Usage"
toastManager.Update(toastId, toast => toast with
{
    Description = "New description",
});
```

The properties the expression assigns replace the corresponding values of the toast, including custom `Data`, which is replaced as a whole. To derive the update from the current state of the toast, read the toast the function receives. Its `Data` is the type's default when the toast has none yet:

```csharp title="Deriving the update from the current toast"
// exports is a ToastManager<ExportStatus>, and ExportStatus a record with a Progress property.
exports.Update(toastId, toast => toast with
{
    Data = toast.Data is { } data ? data with { Progress = 100 } : null,
});
```

### `Close` method

Closes the toast, removing it from the toast list after any animations complete.

```csharp title="Usage"
toastManager.Close(toastId);
```

Or you can close all toasts at once by not passing an id:

```csharp title="Close all toasts"
toastManager.Close();
```

### `Promise` method

Creates an asynchronous toast with three possible states: loading, success and error. It returns a task that completes with the result after the success state is applied, or fails with the same exception after the error state is applied.

```csharp title="Description configuration"
string result = await toastManager.Promise(
    LoadAsync(),
    new ToastPromiseOptions<string>
    {
        // Each is a shortcut for the toast's Description
        Loading = "Loading…",
        Success = new ToastPromiseState<string, NoPayload>(data => $"Hello {data}"),
        Error = new ToastPromiseState<Exception, NoPayload>(error => $"Error: {error.Message}"),
    });
```

Each state also accepts a toast whose initializer sets the properties to change, to granularly control the toast for each state:

```csharp title="Toast configuration"
string result = await toastManager.Promise(
    LoadAsync(),
    new ToastPromiseOptions<string>
    {
        Loading = new ToastObject
        {
            Title = "Loading…",
            Description = "The task is running.",
        },
        Success = new ToastObject
        {
            Title = "Success",
            Description = "The task completed successfully.",
        },
        Error = new ToastObject
        {
            Title = "Error",
            Description = "The task failed.",
            ActionContent = builder => builder.AddContent(0, "Contact support"),
            ActionAttributes = new Dictionary<string, object>
            {
                // Redirect to the support page
                ["onclick"] = EventCallback.Factory.Create<MouseEventArgs>(this, () => Navigation.NavigateTo("/support")),
            },
        },
    });
```

`ToastPromiseOptions<TValue>` is the options of toasts without custom data; with custom data, write `ToastPromiseOptions<TValue, TData>`. A task with no result uses `ToastPromiseOptions<NoPayload>`.

## Additional types

### ToastObject

A toast: what `Add` takes, what `Update` changes and what `ToastsContent` receives. `ToastObject` is `ToastObject<NoPayload>`; with custom data, write `ToastObject<TData>`.

| Property | Type | Description |
|---|---|---|
| `Id` | `string` | The toast's id; generated when not given. |
| `Title` | `string?` | The title, which `ToastTitle` renders and a high-priority toast announces. |
| `TitleContent` | `RenderFragment?` | Markup for the title, used by `ToastTitle` in place of `Title`. |
| `Description` | `string?` | The description, which `ToastDescription` renders and a high-priority toast announces. |
| `DescriptionContent` | `RenderFragment?` | Markup for the description, used by `ToastDescription` in place of `Description`. |
| `Type` | `string?` | The toast's type, rendered as `data-type` on the root and its parts. A `"loading"` toast is never dismissed automatically. |
| `Timeout` | `Duration?` | How long the toast stays before it is dismissed automatically; zero keeps it until it is closed. Defaults to the provider's `Timeout`. |
| `Priority` | `ToastPriority?` | `High` announces the toast urgently, through a hidden alert, and gives its root the `alertdialog` role; the default, `Low`, announces it politely. |
| `OnClose` | `Action?` | Called when the toast starts closing. |
| `OnRemove` | `Action?` | Called when the toast is removed, after its exit animation. |
| `ActionAttributes` | `IReadOnlyDictionary<string, object>?` | Attributes of the `ToastAction` button, handlers included. |
| `ActionContent` | `RenderFragment?` | Content of the `ToastAction` button. |
| `Positioner` | `ToastPositionerSettings?` | The positioning of an anchored toast: the defaults `ToastPositioner` uses for every parameter it is not given, such as `Anchor`, `Side` and `SideOffset`. |
| `Data` | `TData?` | The toast's custom data. |
| `TransitionStatus` | `TransitionStatus?` | Read only: whether the toast is entering or leaving. |
| `Limited` | `bool` | Read only: whether the toast exceeds the provider's `Limit`. |
| `Height` | `double?` | Read only: the toast's measured height, in pixels. |
| `UpdateKey` | `int` | Read only: incremented each time the toast is updated or upserted. |
