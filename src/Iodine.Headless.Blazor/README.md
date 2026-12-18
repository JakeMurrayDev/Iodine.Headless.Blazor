# Iodine.Headless.Blazor

Headless, accessible UI primitives for Blazor Server and Blazor WebAssembly. An unofficial port of [MUI Base UI](https://base-ui.com/) v1.9.0: the same components, behaviour, keyboard handling, ARIA, `data-*` attributes and CSS variables, written for Razor. Parts ship unstyled; you bring the CSS (a global stylesheet or Tailwind).

Requires the .NET 11 SDK (`11.0.100` or later).

**Documentation, live demos and API reference:** <https://jakemurraydev.github.io/Iodine.Headless.Blazor/>

**Release candidate.** The versions on NuGet are release candidates of `1.0.0`, and the API may still change before it. Please report bugs, and any difference from Base UI v1.9.0's behaviour, in the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues).

## Get started

1. Install the package. While only release candidates are on NuGet, add `--prerelease`:

   ```bash
   dotnet add package Iodine.Headless.Blazor --prerelease
   ```

2. Register the services in `Program.cs`, in every project whose process renders the components:

   ```csharp
   builder.Services.AddIodineHeadlessBlazor();
   ```

   - Blazor Web App with Server interactivity, or static pages that use the components: the app's `Program.cs`.
   - Standalone Blazor WebAssembly: the app's `Program.cs`.
   - Blazor Web App with WebAssembly or Auto interactivity: **both** the server project's and the client project's `Program.cs`. The server prerenders the components, which is on by default, and without the call those pages answer 500 with "There is no registered service of type 'Iodine.Headless.Blazor.Rendering.PartIdGenerator'".

3. Import the namespace in the `_Imports.razor` of each project that uses the components:

   ```razor
   @using Iodine.Headless.Blazor
   ```

No `<script>` tag is needed: the JavaScript ships as static web assets under `_content/Iodine.Headless.Blazor/` and loads through Blazor's JavaScript initializer. Parts need an interactive render mode (Server, WebAssembly or Auto): under static server rendering they render their markup and nothing else.

Parts ship with no styles: style them in a global stylesheet or with Tailwind, keyed on the `data-*` state attributes and CSS variables each part exposes. See [Styling](https://jakemurraydev.github.io/Iodine.Headless.Blazor/handbook/styling/).

The [quick start](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/quick-start/) has the full setup for each hosting model. Before you ship, read [Known limitations](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/known-limitations/), which covers Blazor Server latency, prerendering, static rendering, browsers and hosting.

## Example

```razor
<CollapsibleRoot @bind-Open="open">
    <CollapsibleTrigger class="trigger">Recovery keys</CollapsibleTrigger>
    <CollapsiblePanel class="panel">
        <p>alien-bean-pasta</p>
    </CollapsiblePanel>
</CollapsibleRoot>

<PopoverRoot TPayload="NoPayload">
    <PopoverTrigger>Notifications</PopoverTrigger>
    <PopoverPortal>
        <PopoverPositioner SideOffset="8">
            <PopoverPopup class="popup">
                <PopoverArrow />
                <PopoverTitle>Notifications</PopoverTitle>
                <PopoverDescription>You are all caught up.</PopoverDescription>
            </PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>

@code {
    private bool open;
}
```

## Coming from Base UI

Base UI's documentation applies to behaviour, anatomy and styling. The translation to Razor follows a few fixed rules:

- `<Popover.Trigger>` is `<PopoverTrigger>`; props are PascalCase parameters (`sideOffset` → `SideOffset`).
- `checked` / `onCheckedChange` / `defaultChecked` are `@bind-Checked`, `OnCheckedChange` and `DefaultChecked`; the change callback receives `ValueChangeEventArgs<T>` with `Value` and `Details` (`Details.Cancel()`, `Details.Reason`).
- `className` is `class`, or `ClassValue` for the function form; `render` is the `Render` or `RenderFunction` parameter.
- Popup Roots and Triggers take a `TPayload` type parameter: write `TPayload="NoPayload"` when you pass no payload.

The full guide, with every mapping and examples, is in this package at `docs/base-ui-to-iodine.md` and online: [From Base UI to Iodine.Headless.Blazor](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/blob/main/docs/guides/base-ui-to-iodine.md).

## Components

Accordion, Alert Dialog, Autocomplete, Avatar, Button, Checkbox, Checkbox Group, Collapsible, Combobox, Context Menu, Dialog, Drawer, Field, Fieldset, Form, Input, Menu, Menubar, Meter, Navigation Menu, Number Field, OTP Field, Popover, Preview Card, Progress, Radio, Radio Group, Scroll Area, Select, Separator, Slider, Switch, Tabs, Toast, Toggle, Toggle Group, Toolbar, Tooltip; plus `DirectionProvider`, `CspProvider` and `RenderElement<TState>` (Base UI's `useRender`).

## Links

- [Documentation site](https://jakemurraydev.github.io/Iodine.Headless.Blazor/): every component with demos and its API reference
- [Troubleshooting](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/troubleshooting/): error messages and their causes
- [Support policy](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/support-policy/): what stays stable in 1.x, .NET versions, browsers, and how to report bugs and security problems
- [Repository and sample application](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor)
- [Component behaviour contracts](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/tree/main/docs/components)
- Licence: MIT. Third-party notices are in `THIRD-PARTY-NOTICES.md` in this package.

This project is not affiliated with or endorsed by MUI.
