---
title: C#
subtitle: A guide to the C# types the components use.
description: The C# types of Iodine Headless Blazor, the Blazor port of Base UI - parameters, state records, generic type parameters, event arguments and details, attribute constants, nullable annotations and content that reads static data.
---

Base UI describes its types in TypeScript namespaces, such as `Tooltip.Root.Props` and `Tooltip.Root.State`. Here every part is a C# class, and its types are ordinary C# types beside it. They are all in the `Iodine.Headless.Blazor` namespace, except the render pipeline's own types (`RenderProps<TState>`, `RenderElement<TState>`, `MergeProps`, `EmptyState`), which are in `Iodine.Headless.Blazor.Rendering`.

## Parameters

Base UI's `Props` type is the set of `[Parameter]` properties on the part's class: `SwitchRoot.Checked`, `PopoverPositioner.SideOffset`. Plain HTML attributes (`id`, `aria-*`, `data-*`, `title`) are not parameters. Every part that renders an element collects them in its `AdditionalAttributes` dictionary and puts them on that element.

To wrap a part in your own component and forward everything the caller writes, capture the unmatched attributes and splat them onto the part. Blazor hands each entry whose name matches one of the part's parameters to that parameter, and the rest to the part's element:

```razor title="MySwitch.razor"
<SwitchRoot class="MySwitch" @attributes="AdditionalAttributes">
    <SwitchThumb class="MySwitch-Thumb" />
</SwitchRoot>

@code {
    [Parameter(CaptureUnmatchedValues = true)]
    public IReadOnlyDictionary<string, object>? AdditionalAttributes { get; set; }
}
```

```razor title="Usage"
<MySwitch aria-label="Notifications" Disabled="@locked" />
```

Blazor does not merge a splatted attribute with an explicit one of the same name: the one written last wins. Above, a `class` from the caller replaces `MySwitch`. Write `@attributes` first if your own attributes should win.

To expose a two-way value such as `@bind-Checked` on your wrapper, declare its `Checked` and `CheckedChanged` parameters yourself and pass them on.

## State

Each part has a state record, named after the part: `SwitchRootState`, `PopoverPositionerState`. It is what Base UI calls `State`, and it reaches you in three places:

- `ClassValue` and `StyleValue`, the function forms of `class` and `style`;
- `RenderFunction`, as `State`;
- the part's data attributes, which are projected from it.

A positioner's state, for example, describes where the popup sits against its anchor:

```razor title="Positioner state"
<PopoverPositioner>
    <RenderFunction Context="positioner">
        <div @attributes="positioner.Attributes">
            <ul>
                <li>The popover is @(positioner.State.Open ? "open" : "closed")</li>
                <li>I am on the @positioner.State.Side side of the anchor</li>
                <li>I am aligned at the @positioner.State.Align of the side</li>
                <li>The anchor is @(positioner.State.AnchorHidden ? "hidden" : "visible")</li>
            </ul>
            @positioner.ChildContent
        </div>
    </RenderFunction>
    <ChildContent>
        <PopoverPopup>…</PopoverPopup>
    </ChildContent>
</PopoverPositioner>
```

State records are immutable and compared by value. A part builds a new one when its state changes.

## Generic type parameters

Some parts are generic. Razor infers the type argument where it can; where it cannot, write it as an attribute.

- **`TValue`**, the type of a value: `SelectRoot<TValue>`, `ComboboxRoot<TValue>`, `AutocompleteRoot<TValue>`, `RadioGroup<TValue>`, `TabsRoot<TValue>`, `AccordionRoot<TValue>`, `NavigationMenuRoot<TValue>` and their items. Razor usually infers it from `@bind-Value`, `Value`, `DefaultValue` or `Items`, and the parts inside the root receive it from the root. Write `TValue="…"` when the root sets none of those, or when its change handler is a method group.
- **`TPayload`**, the type of the data a trigger hands its popup: Dialog, Alert Dialog, Drawer, Popover, Tooltip, Preview Card, Menu and Context Menu roots, triggers and handles. Write `TPayload="NoPayload"` when you pass none.
- **`TData`**, the type of a toast's custom data: `ToastProvider<TData>`, `ToastManager<TData>`, `ToastObject<TData>`. `ToastManager` and `ToastObject` without a type argument use `NoPayload`.

```razor title="TValue and TPayload"
<SelectRoot TValue="string" OnValueChange="OnValueChange">…</SelectRoot>

<PopoverRoot TPayload="NoPayload">…</PopoverRoot>
```

## Events

Base UI passes a change handler the new value and an `eventDetails` object. Here the `On…Change` parameters receive one argument that holds both:

- `ValueChangeEventArgs<T>` (Base UI's `(value, eventDetails)`) has `Value` and `Details`. `OnCheckedChange` receives a `ValueChangeEventArgs<bool>`, and `SelectRoot<string>`'s `OnValueChange` a `ValueChangeEventArgs<string>`.
- `ChangeEventDetails` (Base UI's `ChangeEventDetails`) is the type of `Details`: the `Reason`, a snapshot of the browser `Event`, the `Trigger`, and `Cancel()` and `AllowPropagation()`.
- `OpenChangeEventDetails` (Base UI's `OpenChangeEventDetails`) is what `OnOpenChange` receives as `Details` at run time. It adds `PreventUnmountOnClose()`; cast `Details` to call it.
- `EventReason` (Base UI's `ChangeEventReason` union of strings) is an enum: `EventReason.TriggerPress`, `EventReason.EscapeKey`, `EventReason.OutsidePress`, `EventReason.ItemPress` and the rest.

```csharp title="Change event types"
private void OnValueChange(ValueChangeEventArgs<string> args)
{
    Console.WriteLine($"{args.Value} ({args.Details.Reason})");
}

private void OnOpenChange(ValueChangeEventArgs<bool> args)
{
    if (!args.Value && args.Details is OpenChangeEventDetails details)
    {
        details.PreventUnmountOnClose();
    }
}
```

A few families add their own details, as subclasses to cast to: `SliderChangeEventDetails.ActiveThumbIndex`, `TabsChangeEventDetails.ActivationDirection` and `NumberFieldChangeEventDetails.Direction`. Slider's `OnValueCommitted` receives a `ValueCommittedEventArgs<T>`, whose `Details` is a `GenericEventDetails`: a reason and an event, with nothing to cancel.

Each value also has a plain `…Changed` callback, `EventCallback<T>`, which is the other half of `@bind-…`. See [Customization](/handbook/customization) for cancelling a change.

## Data attributes and CSS variables

Base UI exports its data attributes and CSS variables as enums. Here each part that has them has two static classes of string constants, named after the part: `<Part>DataAttributes` and `<Part>CssVars`.

```csharp title="Styles.cs"
var selector = $".Item[{MenuItemDataAttributes.Highlighted}]";
var maxHeight = $"max-height: var({MenuPositionerCssVars.AvailableHeight})";
```

Each component's API reference lists them.

## Nullable annotations

The library is compiled with nullable reference types enabled, and its annotations mean something:

- **A nullable parameter is optional.** `null` stands for "not set", and the part uses its default: `PopoverPositioner.Side` is a `Side?`, and `null` places the popup at the bottom. A list such as `SelectRoot<TValue>.Values` is `IReadOnlyList<TValue>?` for the same reason.
- **Slots are `RenderFragment?`.** `ChildContent`, `Render` and the template parameters can be left out.
- **A part's `Element` is `ElementReference?`.** It is `null` before the first render, while the part is disabled with `Enabled="false"`, and under a `RenderFunction`.
- **A `TValue` that can be empty is yours to make nullable.** A select with nothing selected holds `default(TValue)`; bind a `string?` field to make that `null` explicit in your code.

## Content that reads static data

A part renders again when something it receives changes. When its parent renders and nothing changed, a part skips that render if its content captures nothing. Content that reads only literals and static members compiles to one cached delegate, the same on every render, so skipping it saves most of the cost of a parent render. Content that reads static data that changes keeps its last render instead:

```razor title="Tabs.razor"
<TabsTab Value="@("overview")">@Inbox.Title</TabsTab>
```

After a change of the static property `Inbox.Title`, the tab above keeps its old label until it renders for another reason. A culture change is not such a case: when `CurrentCulture` or `CurrentUICulture` has changed, the next render reaches every part, so resource strings and formatted values follow it. Content that reads a field, a parameter or an injected service, such as an `IStringLocalizer`, captures its component, and a part always renders it again.

The skip covers everything inside such content, your own components too. Blazor renders a component that has child content again whenever its parent renders, and a component can come to depend on that to show a service that changed:

```razor title="Account.razor"
<DialogPopup>
    <UserCard>Signed in</UserCard>
</DialogPopup>
```

The content of this popup reads nothing, so a render of the page stops at the popup and no longer reaches `UserCard`. A component that shows data that changes must subscribe to it and ask for its own render:

```razor title="UserCard.razor"
@implements IDisposable
@inject UserSession Session

<section>@Session.Name: @ChildContent</section>

@code {
    [Parameter]
    public RenderFragment? ChildContent { get; set; }

    protected override void OnInitialized() => Session.Changed += OnChanged;

    public void Dispose() => Session.Changed -= OnChanged;

    private void OnChanged() => _ = InvokeAsync(StateHasChanged);
}
```

To turn the skip off for the whole app, set the runtime switch in the project file:

```xml title="MyApp.csproj"
<ItemGroup>
  <RuntimeHostConfigurationOption Include="Iodine.Headless.Blazor.SkipStaticContentRenders" Value="false" />
</ItemGroup>
```

Or call `AppContext.SetSwitch("Iodine.Headless.Blazor.SkipStaticContentRenders", false)` at startup, before the first render. Every part that has content then renders with its parent. A part without content still skips a render in which nothing it receives changed: it has no content of yours that could be out of date.

## Other types

Depending on the component, a few more types are public. The following list is not exhaustive:

- **Handles.** Base UI's `Menu.createHandle()` is `new MenuHandle<TPayload>()`, and likewise for each popup family. A handle has `IsOpen`, `OpenAsync(triggerId)` and `CloseAsync()`.
- **Imperative actions.** Base UI's `actionsRef` (`Menu.Root.Actions`) has no separate type: take a `@ref` to the root and call its `CloseAsync()` and `Unmount()` methods.
- **Toasts.** Base UI's `Toast.Root.ToastObject` is `ToastObject<TData>`, a record whose properties are the toast's title, description, type, timeout, priority, data and the rest.
- **Render props.** Base UI's `useRender.ComponentProps` describes what a `render` function receives. Here a `RenderFunction` receives a `RenderProps<TState>`: `Attributes`, `State` and `ChildContent`. See [Render function](/utilities/render-function).
