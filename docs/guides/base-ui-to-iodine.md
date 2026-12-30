# From Base UI to Iodine.Headless.Blazor

Iodine.Headless.Blazor is an unofficial Blazor port of MUI Base UI v1.9.0. The behaviour, the DOM, the ARIA, the `data-*` attributes and the CSS variables match Base UI's. What changes is how you write it: Razor instead of JSX, parameters instead of props, `EventCallback`s instead of functions. If you know Base UI, this page is the whole translation; every rule below holds for every component.

Base UI's own documentation for the component still applies to behaviour, anatomy and styling hooks. Use this page to turn its examples into Razor.

## Setup

```csharp
// Program.cs of every project whose process renders the parts. A Blazor Web App with WebAssembly or Auto
// interactivity needs it in both the server and the client project: the server prerenders the parts.
builder.Services.AddIodineHeadlessBlazor();
```

```razor
@* _Imports.razor *@
@using Iodine.Headless.Blazor
```

No `<script>` tag is needed: the JavaScript ships as static web assets under `_content/Iodine.Headless.Blazor/` and loads through Blazor's JavaScript initializer. Parts need an interactive render mode (Server, WebAssembly or Auto); under static server rendering they render their markup but do not respond to input. The [quick start](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/quick-start/) has the setup for each hosting model.

## Quick reference

| Base UI (React) | Iodine.Headless.Blazor (Razor) |
|---|---|
| `import { Switch } from '@base-ui/react/switch'` | `@using Iodine.Headless.Blazor` (one namespace for every part) |
| `<Switch.Root>`, `<Switch.Thumb>` | `<SwitchRoot>`, `<SwitchThumb>` (the dot is removed) |
| `<Button>`, `<Input>`, `<Separator>`, `<Toggle>`, `<Form>` | same names |
| prop `nativeButton` | parameter `NativeButton` (PascalCase) |
| `children` | child content (`ChildContent`) |
| `className="x"` | `class="x"` |
| `className={(state) => …}` | `ClassValue="@(state => …)"` |
| `style={{ … }}` / `style={(state) => …}` | `style="…"` / `StyleValue="@(state => …)"` |
| `render={<a href="/x" />}` | `<Render><a href="/x"></a></Render>` |
| `render={(props, state) => <a {...props} />}` | `<RenderFunction Context="p"><a @attributes="p.Attributes">@p.ChildContent</a></RenderFunction>` |
| `ref={myRef}` | `@ref` on the part, then `part.Element` (`ElementReference?`) |
| `checked` + `onCheckedChange` (controlled) | `@bind-Checked="value"` |
| `defaultChecked` (uncontrolled) | `DefaultChecked="true"` |
| `onCheckedChange={(checked, eventDetails) => …}` | `OnCheckedChange="@(args => …)"`, with `args.Value` and `args.Details` |
| `eventDetails.cancel()` | `args.Details.Cancel()` |
| `eventDetails.reason === 'escape-key'` | `args.Details.Reason == EventReason.EscapeKey` |
| `event.preventBaseUIHandler()` | `e.PreventPartHandler()` |
| `Dialog.createHandle()` for detached triggers | `new DialogHandle<TPayload>()` passed as `Handle` |
| `useRender` | `RenderElement<TState>` (namespace `Iodine.Headless.Blazor.Rendering`) |
| `mergeProps` | `MergeProps` (namespace `Iodine.Headless.Blazor.Rendering`) |
| `Switch.Root.State` type | `SwitchRootState` (a record) |
| exported `DataAttributes` / `CssVars` enums | `SwitchRootDataAttributes`, `PopoverPositionerCssVars` (string constants) |

## Names

- **Parts.** `Family.Part` becomes `FamilyPart`: `Menu.CheckboxItemIndicator` → `MenuCheckboxItemIndicator`, `AlertDialog.Root` → `AlertDialogRoot`.
- **Parameters.** PascalCase of the prop: `sideOffset` → `SideOffset`, `openOnHover` → `OpenOnHover`, `loopFocus` → `LoopFocus`.
- **Plain HTML attributes** (`id`, `aria-*`, `data-*`, `type`, `title`, …) are not parameters: write them as ordinary attributes and the part passes them to its element.
- **Literal-string props become enums.** Members are the PascalCase literal: `side="inline-start"` → `Side="Side.InlineStart"`, `orientation="vertical"` → `Orientation="Orientation.Vertical"`.
- **Boolean-or-literal props** take either: `Modal="true"`, `Modal="false"` or `Modal="ModalValue.TrapFocus"`.
- **Names that contain "Base UI" drop it**: `preventBaseUIHandler()` → `PreventPartHandler()`, `BaseUIEventReason` → `EventReason`. DOM-level names keep Base UI's form: generated ids are `base-ui-<n>`.

## Controlled and uncontrolled values

Every value Base UI controls with a `value` / `onValueChange` / `defaultValue` triple has four parameters here. For a value named `X`:

| Parameter | Type | Use |
|---|---|---|
| `X` | the value | controlled value |
| `XChanged` | `EventCallback<T>` | the other half of `@bind-X` |
| `DefaultX` | the value | uncontrolled initial value |
| `OnXChange` | `EventCallback<ValueChangeEventArgs<T>>` | Base UI's `onXChange`: the value and the event details |

```razor
@* uncontrolled *@
<SwitchRoot DefaultChecked="true" />

@* controlled, two-way *@
<SwitchRoot @bind-Checked="enabled" />

@* controlled, inspecting or cancelling the change *@
<DialogRoot TPayload="NoPayload" @bind-Open="open" OnOpenChange="OnOpenChange">…</DialogRoot>

@code {
    private bool enabled;
    private bool open;

    private void OnOpenChange(ValueChangeEventArgs<bool> args)
    {
        if (!args.Value && args.Details.Reason == EventReason.OutsidePress)
        {
            args.Details.Cancel(); // keeps the dialog open; @bind is not updated
        }
    }
}
```

The rules:

- A part is controlled when `X` (or `@bind-X`) is supplied at its first render, and stays so for its lifetime, as in Base UI. Do not switch between the two.
- On a change the part calls `OnXChange` first. If the handler calls `args.Details.Cancel()`, nothing else happens, except for typing in an uncontrolled text field, whose text the browser has already changed. Otherwise `XChanged` runs (so `@bind` updates), then the part commits the value if it is uncontrolled.
- `XChanged` fires only for changes the part makes, never when you set `X` yourself.
- Open state uses `Open` / `OpenChanged` / `DefaultOpen` / `OnOpenChange`; there `args.Details` is an `OpenChangeEventDetails` (cast it to call `PreventUnmountOnClose()`).
- Base UI's `onOpenChangeComplete` is `OnOpenChangeComplete` (`EventCallback<bool>`).
- Slider has `ValueCommittedEventArgs<T>` for `onValueCommitted`; a range slider uses `Values` / `OnValuesChange`, typed `IReadOnlyList<double>`.

### Event details

`ChangeEventDetails` matches Base UI's `eventDetails`:

| Base UI | Here |
|---|---|
| `reason` (a string) | `Reason` (`EventReason` enum: `EventReason.TriggerPress`, `EventReason.EscapeKey`, `EventReason.ItemPress`, …) |
| `event` | `Event` (a snapshot of the browser event: the DOM event is gone by the time C# runs on Blazor Server) |
| `trigger` | `Trigger` (the trigger's id and `ElementReference`) |
| `cancel()` / `isCanceled` | `Cancel()` / `IsCanceled` |
| `allowPropagation()` / `isPropagationAllowed` | `AllowPropagation()` / `IsPropagationAllowed` |

Family-specific details are subclasses (`TabsChangeEventDetails.ActivationDirection`, `SliderChangeEventDetails.ActiveThumbIndex`); cast `args.Details` to read them. A cancel only takes effect from the synchronous part of the handler: decide before the first `await`.

## Styling

Every part is unstyled. Style it with the same hooks as Base UI:

- **Data attributes**, identical names and values: `data-checked`, `data-open`, `data-side="top"`, `data-highlighted`, `data-starting-style`, `data-ending-style`, … The constants are in `<Part>DataAttributes` classes if you want them in C#.
- **CSS variables**, identical names: `--anchor-width`, `--available-height`, `--transform-origin`, `--accordion-panel-height`, … Constants in `<Part>CssVars`.
- **`class` and `style`** as ordinary attributes, as on any element.
- **`ClassValue` / `StyleValue`**: the function forms of Base UI's `className` / `style`, receiving the part's state record.

```razor
<SwitchRoot class="switch" ClassValue="@(s => s.Checked ? "switch-on" : null)">
    <SwitchThumb class="thumb" />
</SwitchRoot>
```

When both are given, the `class` string comes first, then the `ClassValue` result. Tailwind's `data-checked:` and `data-[side=top]:` variants work unchanged.

## Changing the rendered element (`render`)

Base UI's `render` prop has two forms; here they are two parameters. Supplying both is an error.

**Element form.** `Render` takes a fragment with one root element; the part renders that element in place of its own, with its attributes and handlers merged in (yours win, your class first, your handlers run first).

```razor
<MenuItem>
    <Render><a href="/settings"></a></Render>
    <ChildContent>Settings</ChildContent>
</MenuItem>
```

Once you use `<Render>`, wrap the rest in `<ChildContent>`. A part that renders a `<button>` by default and is given a non-button element, or the reverse, needs `NativeButton` set to match, as in Base UI.

**Function form.** `RenderFunction` receives `RenderProps<TState>`: `Attributes` (everything the part would put on its element), `State` and `ChildContent`. You must spread `Attributes` onto your root element.

```razor
<SwitchRoot>
    <RenderFunction Context="p">
        <span @attributes="p.Attributes" class="@(p.State.Checked ? "on" : "off")">@p.ChildContent</span>
    </RenderFunction>
</SwitchRoot>
```

A component as the root works if it accepts unmatched attributes (`[Parameter(CaptureUnmatchedValues = true)]`) and puts them on its element.

## Event handlers and the veto

Put handlers on parts the usual Razor way (`@onclick`, `@onkeydown`, …). Your handler runs before the part's own, as in Base UI. To stop the part's own handling of that one event, call the veto from your handler:

```razor
<MenuItem @onclick="e => { if (locked) e.PreventPartHandler(); }">Delete</MenuItem>
```

Only the synchronous part of the handler counts: veto before any `await`. The part does not wait for your `Task` before running its own handler.

## Element references

Base UI's `ref` gives you the DOM element. Here, take a `@ref` to the part and read its `Element` property (`ElementReference?`) after the first render. It is `null` before then, while the part is disabled, and when you use `RenderFunction`.

```razor
<PopoverTrigger TPayload="NoPayload" @ref="trigger">Open</PopoverTrigger>

@code {
    private PopoverTrigger<NoPayload>? trigger;
    // trigger?.Element is the <button>
}
```

## Popups: Dialog, Popover, Menu, Select and the rest

The anatomy is Base UI's: Root, Trigger, Portal, Positioner (for anchored popups), Popup, and the optional Backdrop, Arrow, Title, Description and Close.

```razor
<PopoverRoot TPayload="NoPayload">
    <PopoverTrigger>Notifications</PopoverTrigger>
    <PopoverPortal>
        <PopoverPositioner SideOffset="8">
            <PopoverPopup>
                <PopoverArrow />
                <PopoverTitle>Notifications</PopoverTitle>
                <PopoverDescription>You are all caught up.</PopoverDescription>
            </PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>
```

Things that differ:

- **`TPayload` is a type parameter on popup Roots and Triggers.** Razor cannot always infer it. Write `TPayload="NoPayload"` when you do not pass payloads.
- **Payloads.** Base UI's function-as-children on the Root is the `PayloadContent` parameter. Give it `Context="payload"` (two nested Roots each using the default `context` name fail to compile).

  ```razor
  <PopoverRoot TPayload="string" Handle="handle">
      <PayloadContent Context="payload">
          <PopoverPortal>…<PopoverPopup>@payload</PopoverPopup>…</PopoverPortal>
      </PayloadContent>
  </PopoverRoot>
  ```

- **Handles.** Base UI's `Popover.createHandle()` is `new PopoverHandle<TPayload>()`. Pass it as `Handle` to the Root and to detached Triggers anywhere on the page. The handle has `IsOpen`, `OpenAsync(triggerId)` and `CloseAsync()`.

  ```razor
  <DialogTrigger TPayload="NoPayload" Handle="@dialog">Open</DialogTrigger>
  …
  <DialogRoot TPayload="NoPayload" Handle="@dialog">…</DialogRoot>

  @code {
      private readonly DialogHandle<NoPayload> dialog = new();
  }
  ```

- **Exit animations.** Same as Base UI: the popup stays mounted with `data-ending-style` until its CSS transition or animation finishes. `KeepMounted` keeps it in the DOM while closed.

## Collections: Select, Combobox, Autocomplete

The Roots are generic over the item type: `SelectRoot<TValue>`, `ComboboxRoot<TValue>`. Razor usually infers `TValue` from `@bind-Value` or `Items`; write `TValue="…"` when it cannot.

- The value parameters follow the four-parameter rule above. A multiple selection uses `Values` / `@bind-Values` / `DefaultValues` / `OnValuesChange`, typed `IReadOnlyList<TValue>`, with `Multiple="true"`.
- Base UI's item props keep their names: `Items`, `ItemToStringLabel`, `ItemToStringValue`, `IsItemEqualToValue`, and on Combobox `Filter`, `FilteredItems`, `FilteredItemGroups`. Select's `items` with labels is `Items` (a list of `LabeledValue<TValue>`) or `ItemGroups`.
- Base UI's function-as-children on `Combobox.List` is the `ItemContent` (and `GroupContent`) template parameter. Name its context to avoid clashes: `<ItemContent Context="item">`.

## Forms

- `Field`, `Fieldset` and `Form` work as in Base UI (validation, `data-invalid`, `data-dirty`, `data-touched`, error messages).
- Inside an `EditForm`, form controls also join Blazor's cascaded `EditContext`: `@bind-Checked` / `@bind-Value` supply the `…Expression` parameter, so `DataAnnotationsValidator` and `ValidationMessage` work.
- `Name`, `Form`, `Required`, `Disabled` and `ReadOnly` are parameters, as in Base UI; native form submission sends the same values.
- A validator component inside `Form` can register an `IFormValidator` through the cascaded `IFormValidationHost`; the form awaits it on submission and `FormErrorSummary` shows the messages no field shows. Base UI has no counterpart: there, validation is each field's `validate` prop and the form's `errors`.

## Blazor Server

Both render modes are supported. On Server, C# runs across a network connection, so a few Base UI timings that depend on running before the browser paints are met slightly later; the JavaScript side covers every frame-rate interaction (dragging, scrolling, positioning) so these are not visible as lag. What you can notice, and what to do about it, is under [Known limitations](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/known-limitations/#blazor-server-and-latency); the timing of each requirement is in the relaxation table of [decision record 01](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/blob/main/docs/decisions/01-hosting-model-and-timing.md).

## Not ported

Everything Base UI v1.9.0 exports as a component is ported. `useMediaQuery` and `useDirection` are not, and the `inputRef` prop of the form controls has no counterpart. The whole list, with what to use instead, is under [Known limitations](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/known-limitations/#not-ported).

## Further reading

On GitHub:

- [The behaviour contract of each component](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/tree/main/docs/components), with every requirement.
- [The sample application](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/blob/main/samples/README.md), with a page per family in both render modes.
- [The glossary](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/blob/main/CONTEXT.md) of the port's own terms.
