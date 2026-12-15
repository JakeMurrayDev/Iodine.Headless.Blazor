# tests/Iodine.Headless.Blazor.Fixtures

The fixture host: a Blazor Web App that serves every fixture page in both render modes for the L4 browser tests. The app for trying the port by hand is the sample application under `samples/`.

## Inputs

- `../Iodine.Headless.Blazor.Fixtures.Client` (the fixture components, the catalog and the harness services) and, through it, `../../src/Iodine.Headless.Blazor`.
- Decision records 01 (render modes), 06 §2 (browser harness rules) and 09 §1.
- `tests/browser/*.spec.ts`, which start it with `dotnet run` through Playwright's first `webServer` and poll `/_fixture/ready`; the second `webServer` publishes it with `-c Release` and runs the published host (the production host, decision record 06 Amendments 2026-12-12).

## Job

- `Components/Pages/FixturePage.razor`: the one route, `/{mode}/{fixture}`. The page is static; each root of the catalog entry is an interactive island with `InteractiveServerRenderMode` or `InteractiveWebAssemblyRenderMode` built from the segment, prerendering off unless the entry says otherwise. An unknown mode or fixture answers 404.
- `Components/Pages/ScenarioStaticPage.razor` (2026-12-15): `/scenario-static/{mode}/{topic}`, two static pages with one prerendered island each, linked so enhanced navigation moves between them. `/scenario-app/{mode}/...` renders `ScenarioRoutes` of the client project interactively as a whole (`App.razor` picks it by the path), for navigation between interactive pages. Both are for `scenarios.lifecycle.spec.ts`; the fixture route serves one catalog entry per address and can show neither.
- `Program.cs`: the harness services (`AddFixtureHarness`: one `FixtureSession` per circuit with its `FakeTimeProvider` as `TimeProvider`, the capturing logger provider), the hub options (keep-alive 2 s, client timeout 10 s, mirrored by the initializer), and the test-only endpoints `GET /_fixture/ready` and `GET /_fixture/diagnostics/{token}`.
- `wwwroot/Iodine.Headless.Blazor.Fixtures.lib.module.js`: sets `data-iodine-started` on `<html>` in `afterWebStarted`; sets `BASE_UI_ANIMATIONS_DISABLED` unless `?animations=1`; defines `window.iodineFixture` (`register`, `advanceTime`, `diagnostics`), the per-page channel to the session's `[JSInvokable]` methods. It also defines `iodineFixtureDom` (`createClosedShadowRoot`, `createOpenShadowRoot`): the shadow roots a fixture's portal takes as its container, created after the first render and handed to C# as an IJSObjectReference. M5 track 1 adds `iodineFixtureDom.listenComboboxEnter(input)`: the Combobox family's Enter on its input (Base UI's `ComboboxInput.tsx:404-420`), which no list module owns, for the virtual list host: while the input is expanded and names an active descendant, Enter clicks that item and is stopped.
- `Components/App.razor`: tags prerendered fixture nodes before Blazor starts (ADR-02/1).
- `Iodine.Headless.Blazor.Fixtures.csproj`: turns the library's development warnings on for the Server-rendered fixtures in Debug (`RuntimeHostConfigurationOption`), so their messages reach the captured diagnostics (first used by Collapsible, COL-EDGE-02/03), and off in Release, the production host's build; the client's project file does the same for WebAssembly, with `Trim="true"` so its trimmed publish folds the switch to `false` (2026-12-12).

## Outputs

- A running site on the port Playwright configures (`http://127.0.0.1:5197`); the readiness markers `data-interactive` and `data-iodine-started` are the only thing a test waits for.
- The production host (2026-12-12): the same site published in Release into `artifacts/fixtures-production/` (ignored by git), run from that folder on `http://127.0.0.1:5198` with `ASPNETCORE_ENVIRONMENT=Production`, development warnings off in both modes. `FixtureContainer` renders `data-development-warnings` (`on` or `off`) from its renderer's runtime, which `expectProduction` asserts.
- Not built or run by the `build-and-test` job; the browser jobs build it.

## Human check

- Every fixture container is `FixtureContainer`, so `data-interactive`, `data-renderer` and `data-session` are always there; no fixture needs a sleep.
- Test-only endpoints and hooks exist only in the host and the client, never in the library.
- A fixture is a component in the client project, not copy in the host.

**The list value layer's fixtures (2026-11-04, M5 track 4, issue 162),** in `Iodine.Headless.Blazor.Fixtures.Client/ListValues/`, for `tests/browser/list-values.spec.ts`:
- `list-values-allocation`: the interpreter's bytes per round per type and operation, and for the filter;
- `list-values-collation`: a subset of the L1 collation table in the page's runtime;
- `list-values-indicator`: a kept-mounted test-only indicator over `ItemIndicatorBehavior` with a 150 ms keyframe exit. `FixtureItemIndicator` is internal and rendered through `OpenComponent`, which Razor markup does not resolve for an internal component.
- `list-values-hidden-input`: the `form` module's autofill role on a test-only root over `apple`/`banana`, with `?reject=1`.
