---
title: Troubleshooting
subtitle: Error messages and common problems, with their causes.
description: The error messages of Iodine Headless Blazor and the most common setup problems, with their causes and fixes - missing services, missing contexts, type parameters, handles, JavaScript that does not load, and development warnings.
---

The library's own messages start with `Iodine:`. Some mistakes throw in every build; others are only reported when [development warnings](#turn-on-development-warnings) are on, so turn those on first.

## Setup

### There is no registered service of type

```text
System.InvalidOperationException: Cannot provide a value for property 'IdGenerator' on type 'Iodine.Headless.Blazor.CollapsibleRoot'. There is no registered service of type 'Iodine.Headless.Blazor.Rendering.PartIdGenerator'.
```

The process that rendered the component didn't register the library. The component's name varies with the page, and the message can name another of the library's services.

- **The page answers 500**, and the message is in the server's log. The server project is missing the registration. A Blazor Web App with WebAssembly or Auto interactivity has two `Program.cs` files, and the server's needs the call as well as the client's, because the server prerenders the components.
- **The page appears, then shows Blazor's error bar.** The process that makes the component interactive is missing it. For WebAssembly that is the client project, and the message is in the browser's console. For Blazor Server without prerendering it is the server project, and the message is only in the server's log.

Add the call to the `Program.cs` of every project that renders the components:

```csharp title="Program.cs"
builder.Services.AddIodineHeadlessBlazor();
```

[Set up your hosting model](/overview/quick-start#set-up-your-hosting-model) shows each configuration.

### Found markup element with unexpected name

```text
warning RZ10012: Found markup element with unexpected name 'PopoverRoot'. If this is intended to be a component, add a @using directive for its namespace.
```

`_Imports.razor` has no `@using Iodine.Headless.Blazor`. In an app with two projects, each has its own `_Imports.razor`. This is only a warning: the app builds, and the page contains a `<PopoverRoot>` element that does nothing.

### The components appear but nothing responds

- The page or component has no interactive render mode. Check `RendererInfo.IsInteractive`, and see [Static server rendering](/overview/known-limitations#static-server-rendering).
- The component is in a layout. A layout is rendered statically unless the whole app is interactive, with the render mode on `<Routes>` in `App.razor`.
- The JavaScript didn't load. Look in the browser's network panel for files under `_content/Iodine.Headless.Blazor/`:
  - **404 at a sub-path:** the `<base href>` doesn't match the address the app is served from.
  - **404 everywhere:** the app doesn't serve static web assets. Call `app.MapStaticAssets()`.
  - **200 with an empty body, or 500:** the app was started from its build output outside the Development environment, so it can't find the files of its packages. The server's log says "The application is not running against the published output and Static Web Assets are not enabled", or has a `FileNotFoundException` for each file. Run the output of `dotnet publish`.
  - **Blocked:** the Content Security Policy doesn't allow scripts from your own origin.

On Blazor Server, a JavaScript file that can't be loaded ends the connection (a popup's script is fetched a second time first): the page shows Blazor's error bar, and the server's log has a `JSException` with "Failed to fetch dynamically imported module" and the file's address. The causes are the ones above. Reloading the page tries again.

### The page reconnects when a user pastes a long text

On Blazor Server, a very long text in a form control exceeds the size of a message the server accepts. Raise the limit or set a `maxlength`. If the page reconnects without end, the control also has an `@onfocus` handler, which sends the text at every focus: remove it. See [Long text](/overview/known-limitations#long-text).

### A popup is behind the page, or unstyled

A popup is rendered at the end of the `<body>`. Give your app's root element [its own stacking context](/overview/quick-start#portals). A CSS isolation file (`.razor.css`) doesn't reach a part, because the part renders the element, not your component: use a global stylesheet, or `::deep` below an element of your own. `::deep` doesn't reach a portaled popup, which is outside that element.

### An automated browser test clicks too early

A component's script loads after the page becomes interactive. On Blazor Server that takes a few round trips. A test that acts before then can find that a click or a key did nothing: [Keys and clicks that come early](/overview/known-limitations#keys-and-clicks-that-come-early) lists which. Wait for the effect of the first action, and repeat the action if nothing happened.

## Compiler messages

### The type of component cannot be inferred

```text
error RZ10001: The type of component 'PopoverTrigger' cannot be inferred based on the values provided. Consider specifying the type arguments directly using the following attributes: 'TPayload'.
```

The part is generic and nothing in your markup says which type to use. For popups without data, write `TPayload="NoPayload"`. For lists and groups, set `Value`, `DefaultValue` or `@bind-Value`, or write `TValue="string"`. An item with `Value="null"` needs its `TValue` too; without it the compiler reports CS0411. See [Generic type parameters](/handbook/csharp#generic-type-parameters).

### A component parameter is used two or more times

```text
error RZ10010: The component parameter 'onclick' is used two or more times for this component. Parameters must be unique (case-insensitive). The component parameter 'onclick' is generated by the '@onclick:stopPropagation' directive attribute.
```

A part has an event handler and an event directive for the same event. Parts don't support the directive: see [An event directive on a part](#an-event-directive-on-a-part).

### A handle of another popup family

Each popup family has its own handle type. A `PopoverHandle` on a `MenuTrigger` gives error CS0411, "The type arguments for method … cannot be inferred from the usage", or CS1503 if the trigger has a `TPayload`. `AlertDialogHandle` and `DrawerHandle` derive from `DialogHandle`, so the compiler accepts them on a `DialogRoot` and a `DialogTrigger`: there, check the type yourself.

## Runtime messages

### The context is missing

```text
Iodine: The `TabsList` context is missing. `TabsTab` and `TabsIndicator` must be placed within `<TabsList>`.
Iodine: `<DialogPortal>` is missing.
Iodine: `<PopoverTrigger>` must be either used within a `<PopoverRoot>` component or provided with a handle.
```

The part is outside the part it belongs to. The message names the one to add. Check the page's **Anatomy** section for the order. If your markup looks right, there are two other causes:

- **A render mode in between.** A cascading value doesn't cross into a component that has its own `@rendermode`, so a root and its parts must be in the same interactive component.
- **A part with another type.** `<SelectItem Value="1">` in a `SelectRoot` of `int?` is an item of `int`, and finds no root of its own type. Select items, and the radio items of Menu and Context Menu, report it with this message. Other families have [a message of their own](#a-part-must-have-the-type-of-its-root), which says how to set the type.

### A part must have the type of its root

```text
Iodine: A `TabsTab` must have the `TValue` of its `TabsRoot`. Set `TValue` on the tab, or give `Value` the root's type, for example `Value="(int?)1"` in a `TabsRoot` of `int?`.
```

The types must be equal, not only convertible. Accordion, Radio Group, Combobox, Autocomplete and Navigation Menu have the same rule and a similar message. Select items and the radio items of a Menu have the rule too, but report [a missing context](#the-context-is-missing).

### Single and multiple values

```text
Iodine: `SelectRoot` received `Value` while `Multiple` is true. In multiple mode, use `Values`, `ValuesChanged` (or `@bind-Values`), `DefaultValues` and `OnValuesChange`.
Iodine: `SelectValue` received `ValueContent` while the root's `Multiple` is true. Use `ValuesContent` in multiple mode.
```

One value and a list of values have separate parameters. Use the plural ones together with `Multiple="true"`, and the singular ones without it.

### Render and RenderFunction

```text
Iodine: `Render` and `RenderFunction` are mutually exclusive. Supply the substitute element in `Render` or the substitute callback in `RenderFunction`, not both.
Iodine: the `Render` fragment must have exactly one root that is an element or a component, because that root is re-emitted with the part's merged attributes in place of the default element.
```

`Render` takes one element or component, with no text beside it. Use `RenderFunction` when you need more than that. See [Composition](/handbook/composition).

### An event directive on a part

```text
Iodine: `@onclick:preventDefault` is not supported on the part. Blazor applies event directives after the library's JavaScript listeners have run, so they cannot take part in its dispatch. Call `e.PreventPartHandler()` from a C# handler to stop the part's handler, or call `preventDefault()` from a JavaScript listener on the element to cancel the browser default.
```

`@onclick:preventDefault`, `@onclick:stopPropagation` and the same directives of other events don't work on parts. What you see depends on the markup:

- **This exception**, if the part isn't generic, such as `Button`, or has its type argument written, such as `<PopoverTrigger TPayload="NoPayload">`.
- **[Compiler error RZ10010](#a-component-parameter-is-used-two-or-more-times)**, if the part also has a handler for the event, `@onclick="…"`.
- **Nothing**, if the part takes its type from the root around it, such as a `PopoverTrigger` without `TPayload` or a `SelectTrigger`. The directive is ignored.

Remove the directive in all three cases. The message names both replacements.

### A handle and its trigger

```text
Iodine: `PopoverHandle.OpenAsync()` was called with the trigger id "help", but no matching trigger is registered with this handle.
```

An anchored popup needs a trigger to be placed against. Pass the `id` of a trigger that is on the page and has the same handle in its `Handle` parameter.

### OpenAsync does nothing

```text
Iodine: `PopoverHandle.OpenAsync()` was called while no root using this handle is mounted. The call was ignored; mount a root with this handle before opening it imperatively.
```

A handle opens the root it is given to. While no root with that `Handle` is on the page, `OpenAsync()` and `CloseAsync()` are ignored. Place the root where it stays rendered, for example in the layout's interactive part, rather than inside the content that calls the handle.

With [development warnings](#turn-on-development-warnings) on, each ignored call is reported. The message goes to the logger of the root the handle last had, or else of a trigger with that `Handle`. When nothing on the page uses the handle, it goes to the standard error stream: the browser's console for WebAssembly, the server's console for Blazor Server.

## Development warnings

### Turn on development warnings

Some mistakes don't stop the app: a label on the wrong element, a duplicate id, a parameter that has no effect. The library reports them only when a runtime switch is on, so that a production app doesn't pay for the checks. Add it to each project that renders the components:

```xml title="MyApp.csproj"
<ItemGroup Condition="'$(Configuration)' == 'Debug'">
  <RuntimeHostConfigurationOption Include="Iodine.Headless.Blazor.DevelopmentWarnings" Value="true" />
</ItemGroup>
```

The messages go to the app's logger at the `Error` level: the server's log for Blazor Server and prerendering, the browser's console for WebAssembly. A few come from JavaScript and are always in the browser's console.

### Parts from two runtimes on one page

```text
Iodine: this page has parts from a Server and a WebAssembly runtime that both draw their ids as `base-ui-<n>`, so their ids and their popup sessions collide. Wrap every island of one runtime in `<PartIdScope Prefix="...">`.
```

See [Several render modes in one app](/overview/quick-start#several-render-modes-in-one-app).

### The default filter cannot use the search collation

```text
Iodine: The default filter cannot use the search collation of the culture 'fr-FR', because the runtime has no ICU collation data for it (invariant globalization).
```

The app, or its container image, runs with invariant globalization. Filtering then ignores case only. Set `<InvariantGlobalization>false</InvariantGlobalization>` and install ICU in the image, or pass your own `Filter`.

### The Render element is not what the part expects

```text
Iodine: A component that acts as a button expected a native `<button>` because the `NativeButton` parameter is `true`. Rendering a non-`<button>` removes native button semantics, which can impact forms and accessibility. Use a real `<button>` in the `Render` parameter, or set `NativeButton` to `false`.
```

When you replace a button part's element with a link or a `<div>`, set `NativeButton="false"`, and the part adds the role and the keyboard handling that the element lacks. `FieldLabel` has the same rule with `NativeLabel`.

## Still stuck

Search the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues), or open an issue with the component, the render mode, the browser and the smallest markup that shows the problem.
