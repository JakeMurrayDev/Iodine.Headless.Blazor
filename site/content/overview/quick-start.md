---
title: Quick start
subtitle: A quick guide to getting started with Iodine Headless Blazor.
description: Install Iodine Headless Blazor, register its services and assemble your first component.
---

## Install the package

Install the package from NuGet. It needs the .NET 11 SDK. While only release candidates are published, add `--prerelease`, or `dotnet add package` looks for a stable version and finds none.

```bash
dotnet add package Iodine.Headless.Blazor --prerelease
```

All components are in this one package. The JavaScript the components use ships inside it as static web assets and loads on demand, so there is no `<script>` tag to add.

## Set up

### Register the services

Register the library's services in `Program.cs`: in the server project for Blazor Server, and in the client project for Blazor WebAssembly.

```csharp title="Program.cs"
builder.Services.AddIodineHeadlessBlazor();
```

### Import the namespace

Every component is in one namespace. Add it to `_Imports.razor`:

```razor title="_Imports.razor"
@using Iodine.Headless.Blazor
```

### Use an interactive render mode

The components respond to input only when the page or component runs in an interactive render mode: Server, WebAssembly or Auto. Under static server rendering they render their markup and nothing else.

### Portals

Components that render popups, such as Dialog and Popover, move them to the end of the `<body>` with a portal. To make portaled popups always appear above the page, give your application's root element its own stacking context:

```razor title="MainLayout.razor"
@inherits LayoutComponentBase

<div class="root">
    @Body
</div>
```

```css title="app.css"
.root {
  isolation: isolate;
}
```

This way, popups always appear above the page contents, and the `z-index` values in your styles don't interfere with them.

### iOS 26+ Safari

Starting with iOS 26, Safari shows content beneath its interface. Backdrops, such as a dialog's, must use `position: absolute` instead of `position: fixed` to cover the whole visual viewport. For this to work after the page scrolls, add this to your global styles:

```css title="app.css"
body {
  position: relative;
}
```

## Assemble a component

This demo assembles a [Popover](/components/popover) from its parts and styles it. Switch between the CSS and Tailwind versions with the control above the demo. The components are unstyled, so any styling approach works.

<demo name="popover/hero"></demo>

## Working with coding agents

Two files describe this documentation for AI assistants: [llms.txt](/llms.txt) lists every page, and [llms-full.txt](/llms-full.txt) contains all of them. The NuGet package also includes a README and the [Base UI translation guide](/overview/coming-from-base-ui), which agents that read installed packages pick up.

## Next steps

If you know Base UI, read [Coming from Base UI](/overview/coming-from-base-ui). Then continue with the [Styling](/handbook/styling) handbook, or explore the components, starting with [Popover](/components/popover).
