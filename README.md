# Iodine.Headless.Blazor

[![CI](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/actions/workflows/ci.yml?query=branch%3Amain)
[![NuGet](https://img.shields.io/nuget/vpre/Iodine.Headless.Blazor?logo=nuget&label=nuget)](https://www.nuget.org/packages/Iodine.Headless.Blazor)
[![NuGet downloads](https://img.shields.io/nuget/dt/Iodine.Headless.Blazor?logo=nuget&label=downloads)](https://www.nuget.org/packages/Iodine.Headless.Blazor)
[![Docs](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/actions/workflows/pages.yml/badge.svg)](https://jakemurraydev.github.io/Iodine.Headless.Blazor/)
[![.NET 11](https://img.shields.io/badge/.NET-11-512BD4?logo=dotnet)](https://dotnet.microsoft.com/download/dotnet/11.0)
[![Base UI v1.9.0](https://img.shields.io/badge/Base%20UI-v1.9.0-blue)](https://github.com/mui/base-ui/releases/tag/v1.9.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

An unofficial Blazor (C#) port of [MUI Base UI](https://base-ui.com/) v1.9.0: headless, accessible UI primitives for Blazor Server and Blazor WebAssembly. Both interactive render modes are first-class targets.

**Documentation:** <https://jakemurraydev.github.io/Iodine.Headless.Blazor/> (every component with live CSS and Tailwind demos, the handbook, and the API reference).

> [!NOTE]
> **Release candidate.** The versions on NuGet are release candidates of `1.0.0`, and the API may still change before it. Please report bugs, and any difference from Base UI v1.9.0's behaviour, in the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues).

All 38 component families of Base UI v1.9.0 are implemented and verified across four test layers (xUnit, bUnit, vitest, and Playwright on both Server and WebAssembly). The port is built documentation-first against 47 requirement documents (6,040 traceable requirements) and 19 accepted decision records; start at [docs/README.md](docs/README.md).

| | |
|---|---|
| Base UI pin | v1.9.0 (`ad7ecda`), see [docs/conventions.md](docs/conventions.md) §1 |
| Target | .NET 11 / C# 15 (`net11.0`), trimmable and AOT-compatible |
| Render modes | Blazor Server and Blazor WebAssembly |
| Documentation | [jakemurraydev.github.io/Iodine.Headless.Blazor](https://jakemurraydev.github.io/Iodine.Headless.Blazor/) |
| Package | `Iodine.Headless.Blazor` (library, source generator, and bundled JS static web assets) |
| Specification | [docs/README.md](docs/README.md) — 9 architecture docs, 38 implemented component docs |
| Decisions | [docs/decisions/](docs/decisions/) — 19 accepted records |
| Glossary | [CONTEXT.md](CONTEXT.md) |

## Getting started

Consumers need the .NET 11 SDK (`11.0.100` or later).

1. Install the package. While only release candidates are on NuGet, add `--prerelease` (without it, `dotnet add package` looks for a stable version and finds none):

   ```bash
   dotnet add package Iodine.Headless.Blazor --prerelease
   ```

2. Register the services in `Program.cs`, in every project whose process renders the components:

   ```csharp
   builder.Services.AddIodineHeadlessBlazor();
   ```

   | App | Where to call it |
   |---|---|
   | Blazor Web App with Server interactivity, or static pages that use the components | the app's `Program.cs` |
   | Standalone Blazor WebAssembly | the app's `Program.cs` |
   | Blazor Web App with WebAssembly or Auto interactivity | **both** the server project's and the client project's `Program.cs` |

   The server project needs it because it prerenders the components, which is on by default. Without it those pages answer 500 with "There is no registered service of type 'Iodine.Headless.Blazor.Rendering.PartIdGenerator'". The [quick start](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/quick-start/) has the full setup for each hosting model.

   No manual `<script>` tags are needed: the bundled ES modules ship as static web assets under `_content/Iodine.Headless.Blazor/` and load on demand through Blazor's JavaScript initializer.

3. Import the namespace in the `_Imports.razor` of each project that uses the components:

   ```razor
   @using Iodine.Headless.Blazor
   ```

4. Compose parts using flat `FamilyPart` names. Parts are unstyled by default, expose `data-*` state attributes and CSS custom properties, support `@bind-*` two-way binding and `Render` / `RenderFunction` element substitution, and participate in Blazor's cascaded `EditContext` for form controls. The components need an interactive render mode (Server, WebAssembly or Auto): under static server rendering they render their markup and nothing else.

   ```razor
   <CollapsibleRoot @bind-Open="open">
       <CollapsibleTrigger class="trigger">Recovery keys</CollapsibleTrigger>
       <CollapsiblePanel class="panel">
           <p>alien-bean-pasta</p>
       </CollapsiblePanel>
   </CollapsibleRoot>

   @code {
       private bool open;
   }
   ```

Parts ship with no styles. Style them with a global stylesheet or Tailwind, keyed on the `data-*` state attributes (`data-open`, `data-checked`, `data-disabled`, …) and CSS variables each part exposes; see [Styling](https://jakemurraydev.github.io/Iodine.Headless.Blazor/handbook/styling/) in the documentation.

Before you ship, read [Known limitations](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/known-limitations/) (Blazor Server latency, prerendering, static rendering, browsers, hosting), [Troubleshooting](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/troubleshooting/) and the [Support policy](https://jakemurraydev.github.io/Iodine.Headless.Blazor/overview/support-policy/) for 1.x.

## Components

All 38 component families from Base UI v1.9.0 are implemented:

- **Inputs and forms:** Button, Checkbox, Checkbox Group, Field, Fieldset, Form, Input, Number Field, OTP Field, Radio, Radio Group, Slider, Switch, Toggle, Toggle Group
- **Selection and comboboxes:** Autocomplete, Combobox, Select
- **Menus and navigation:** Context Menu, Menu, Menubar, Navigation Menu, Tabs, Toolbar
- **Overlays and popups:** Alert Dialog, Dialog, Drawer, Popover, Preview Card, Toast, Tooltip
- **Disclosure, layout, and feedback:** Accordion, Avatar, Collapsible, Meter, Progress, Scroll Area, Separator
- **Providers and primitives:** `DirectionProvider`, `CspProvider`, `RenderElement<TState>` (`Iodine.Headless.Blazor.Rendering`, Base UI's `useRender`), and `ToastManager`

Each family's contract lives in `docs/components/<family>.md`. `useMediaQuery` is deferred from v1; `filter-dropdown` is not exported by Base UI v1.9.0, and `internals/temporal*` is internal and used by no public component.

## Sample application

The repository includes a sample Blazor Web App with an interactive page for every family in both render modes (`/server/<family>` and `/wasm/<family>`). See [samples/README.md](samples/README.md).

```bash
npm ci
dotnet run --project samples/Iodine.Headless.Blazor.Demo
```

Open <http://localhost:5290> to browse every family on Server and WebAssembly.

## Building and testing

You need the .NET 11 SDK (`11.0.100`, pinned in [global.json](global.json) with `rollForward: latestFeature`, so later feature bands flow in without an edit) and Node 24 ([.node-version](.node-version)).

```bash
npm ci                                                        # install the Node toolchain (esbuild, vitest, Playwright, Tailwind)
dotnet build -c Release                                       # whole solution; warnings are errors
dotnet test --solution Iodine.Headless.Blazor.slnx -c Release # L1 (xUnit), L2 (bUnit), and generator tests (Microsoft.Testing.Platform)
npm run typecheck                                             # TypeScript check across JS modules, L3, and L4 specs
npm run test:js                                               # L3 (vitest) and CI/docs script unit tests
npx playwright install chromium                               # once per machine, before the first L4 run
npm run test:browser                                          # L4 (Playwright) on both Blazor Server and WebAssembly
```

`dotnet test` runs on Microsoft.Testing.Platform (`test.runner` in [global.json](global.json)), so a single project is selected with `dotnet test --project tests/Iodine.Headless.Blazor.Tests`, not as a positional argument. Playwright's `webServer` starts the fixture host (`tests/Iodine.Headless.Blazor.Fixtures`) automatically for L4. See [.github/workflows/ci.yml](.github/workflows/ci.yml) for the full CI pipeline (including invariant globalization, allocation budgets, ownership lint, and red-check).

## Reporting problems

Bugs go to the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues). For a security problem, follow [SECURITY.md](SECURITY.md) and do not describe it in a public issue.

## Working in this repository

Read [AGENTS.md](AGENTS.md) first: it says where everything lives and how documents are amended. After any edit under `docs/`, run the document checks from the repository root:

```bash
python3 docs/_tools/check_docs.py
python3 docs/_tools/test_rows.py
```

## Licence and acknowledgements

MIT, see [LICENSE](LICENSE). Base UI is © Material-UI SAS (MIT) and Floating UI is © Floating UI contributors (MIT); their notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). This project is not affiliated with or endorsed by MUI.
