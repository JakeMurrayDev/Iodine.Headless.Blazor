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

Call `AddIodineHeadlessBlazor()` in `Program.cs`, **in every project whose process renders the components**:

```csharp title="Program.cs"
builder.Services.AddIodineHeadlessBlazor();
```

An app with one project has one `Program.cs`. A Blazor Web App with WebAssembly or Auto interactivity has two, and needs the call in both: the server project prerenders the components before the browser takes over, and prerendering is on by default. Without it there, every prerendered page that uses a component answers with a [500 error](/overview/troubleshooting#there-is-no-registered-service-of-type).

### Import the namespace

Every component is in one namespace. Add it to the `_Imports.razor` of each project whose `.razor` files use the components:

```razor title="_Imports.razor"
@using Iodine.Headless.Blazor
```

### Use an interactive render mode

The components respond to input only when the page or component runs in an interactive render mode: Server, WebAssembly or Auto. Under [static server rendering](#static-server-rendering) they render their markup and nothing else.

In a Blazor Web App created with `dotnet new blazor`, pages are static unless they name a render mode, so add one to each page that uses the components. This is a whole page for the default template:

```razor title="Components/Pages/Notifications.razor"
@page "/notifications"
@rendermode InteractiveServer

<PopoverRoot TPayload="NoPayload">
    <PopoverTrigger>Notifications</PopoverTrigger>
    <PopoverPortal>
        <PopoverPositioner SideOffset="8">
            <PopoverPopup>
                <PopoverTitle>Notifications</PopoverTitle>
                <PopoverDescription>You are all caught up. Good job!</PopoverDescription>
            </PopoverPopup>
        </PopoverPositioner>
    </PopoverPortal>
</PopoverRoot>
```

With `--interactivity WebAssembly` or `--interactivity Auto`, put the page in the client project's `Pages` folder and write `InteractiveWebAssembly` or `InteractiveAuto`. An app created with `--all-interactive` has the render mode on `<Routes>` in `App.razor`, and a standalone WebAssembly app is always interactive: leave the `@rendermode` line out in both.

### Set up your hosting model

Where each step goes depends on how the app is hosted:

| App | Package reference | `AddIodineHeadlessBlazor()` | `@using` in `_Imports.razor` |
|---|---|---|---|
| [Blazor Web App, Server](#blazor-server) | the app | the app | the app |
| [Standalone WebAssembly](#standalone-blazor-webassembly) | the app | the app | the app |
| [Blazor Web App, WebAssembly](#blazor-web-app-with-webassembly-interactivity) | the client project | both projects | the client project |
| [Blazor Web App, Auto](#blazor-web-app-with-auto-interactivity) | the client project | both projects | the client project |

The server project references the client project, so it receives the package through it. Add the `@using` to the server project too if its own pages or layouts use the components.

#### Blazor Server

A Blazor Web App whose components run on the server has one project. Register the library beside the render mode:

```csharp title="Program.cs"
builder.Services.AddIodineHeadlessBlazor();

builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents();
```

Every event handled in C# crosses the network. [Known limitations](/overview/known-limitations#blazor-server-and-latency) says what that changes and which circuit option helps.

#### Standalone Blazor WebAssembly

The app runs in the browser and nothing is prerendered, so its one `Program.cs` is the only place. This is the template's file with one line added; replace `MyApp` with your project's namespace:

```csharp title="Program.cs"
using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using MyApp;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#app");
builder.RootComponents.Add<HeadOutlet>("head::after");

builder.Services.AddScoped(sp => new HttpClient { BaseAddress = new Uri(builder.HostEnvironment.BaseAddress) });
builder.Services.AddIodineHeadlessBlazor();

await builder.Build().RunAsync();
```

#### Blazor Web App with WebAssembly interactivity

The components run in the browser from the client project, and the server project prerenders them. Register the library in both:

```csharp title="MyApp.Client/Program.cs"
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;

var builder = WebAssemblyHostBuilder.CreateDefault(args);

builder.Services.AddIodineHeadlessBlazor();

await builder.Build().RunAsync();
```

```csharp title="MyApp/Program.cs"
builder.Services.AddIodineHeadlessBlazor();

builder.Services.AddRazorComponents()
    .AddInteractiveWebAssemblyComponents();
```

The server project needs the call only because it prerenders. If you turn prerendering off everywhere the components are used, the client's registration is enough. Keep the call anyway: it costs nothing, and the first prerendered or static page that uses a component fails without it.

```razor title="Without prerendering"
<Routes @rendermode="@(new InteractiveWebAssemblyRenderMode(prerender: false))" />
```

#### Blazor Web App with Auto interactivity

Auto runs a component on the server until the WebAssembly runtime is downloaded, and in the browser on later visits. The server project both prerenders the components and runs them, so it always needs the registration, as does the client project:

```csharp title="MyApp/Program.cs"
builder.Services.AddIodineHeadlessBlazor();

builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents()
    .AddInteractiveWebAssemblyComponents();
```

The client's `Program.cs` is the one shown for WebAssembly interactivity. Put every component that uses Auto in the client project, as Blazor requires. Such a component behaves as on Blazor Server during a first visit, network latency included.

#### Several render modes in one app

The registration is the same as for Auto: both projects. Two rules follow from how Blazor isolates components with different render modes:

- Keep the parts of one component together. A root, its triggers and its popup must be in the same interactive component, because a cascading value or a handle does not cross into a component with another render mode.
- If one page shows both Server and WebAssembly components, wrap every component of one of the two modes in a `PartIdScope`. Each runtime numbers the ids it generates from one, so without the scope two elements can get the same id:

```razor title="A WebAssembly component on a page that also has Server components"
<PartIdScope Prefix="wasm">
    <CollapsibleRoot>…</CollapsibleRoot>
</PartIdScope>
```

#### Static server rendering

A page without a render mode needs the registration in the server project. The components render their HTML, attributes and styles there, but no component opens, closes, toggles, moves focus or answers the keyboard. The parts that are native elements keep working as the browser's: a `Button`, an `Input` and a `FieldControl`. To receive a form in a static page, see [Forms in static pages](/handbook/forms#forms-in-static-pages).

#### An app at a sub-path

An app served from `/app/` instead of the root needs no setting in the library. Its modules are loaded relative to the page's `<base href>`, which a Blazor app at a sub-path must set anyway: `<BasePath />` or `<base href="/app/" />`, together with `UsePathBase` or the reverse proxy's equivalent.

#### Deploying an update

In a Blazor Web App that uses `MapStaticAssets()`, as the template does, there is nothing to do: after an update, browsers load the new JavaScript.

A standalone WebAssembly app is served by a static file host. There the library's modules keep the same addresses from one version to the next, so a browser that cached them can combine old and new modules for a while after you update the package. Serve `index.html` and everything under `_content/` with `Cache-Control: no-cache`. The browser then asks whether each file changed, and downloads only those that did. If your host sends a `max-age` that you can't change, the mix ends when that time is over; on GitHub Pages it is ten minutes.

### Content Security Policy

The library's JavaScript loads as files from your own origin, so `script-src 'self'` allows it. Two components render an inline `<style>` element, which needs a nonce or can be turned off, and several parts write `style` attributes. [CSP Provider](/utilities/csp-provider) covers both. Blazor has requirements of its own, such as `'wasm-unsafe-eval'` for WebAssembly: see [Microsoft's guide](https://learn.microsoft.com/aspnet/core/blazor/security/content-security-policy).

### Portals

Components that render popups, such as Dialog and Popover, move them to the end of the `<body>` with a portal. To make portaled popups always appear above the page, give your application's root element its own stacking context. Put the wrapper around what your layout already has:

```razor title="MainLayout.razor"
@inherits LayoutComponentBase

<div class="root">
    @* What your layout already has, with its @Body *@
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

Two files describe this documentation for AI assistants: [llms.txt](/llms.txt) lists every page, and [llms-full.txt](/llms-full.txt) contains all of them in one file. That file is about 2 MB, more than most assistants can read at once, so start with the first. The NuGet package also includes a README and the [Base UI translation guide](/overview/coming-from-base-ui), which agents that read installed packages pick up.

## Before you ship

[Known limitations](/overview/known-limitations) lists what differs from Base UI and what Blazor's hosting models impose, each with its workaround. [Troubleshooting](/overview/troubleshooting) explains the library's error messages, and [Support policy](/overview/support-policy) says what stays stable through 1.x.

## Next steps

If you know Base UI, read [Coming from Base UI](/overview/coming-from-base-ui). Then continue with the [Styling](/handbook/styling) handbook, the [Forms](/handbook/forms) handbook if your page has a form, or explore the components, starting with [Popover](/components/popover).
