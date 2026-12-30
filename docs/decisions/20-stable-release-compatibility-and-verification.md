# ADR 20 — Stable releases: compatibility and verification

| | |
|---|---|
| Status | proposed (2026-12-16) |
| Project | Iodine.Headless.Blazor |
| Decides | what 1.x promises and what enforces each promise; how the package itself is tested, as opposed to the project; what is verified in browsers other than Chromium and how that is stated; what is verified about accessibility and who states the rest; the order of a release |
| Affects | no requirement IDs; ADR 06 (a fifth kind of test, the consumer applications; the cross-browser projects; the axe specs), ADR 08 (`AttributeValue.FromFrameValue` is internal; four parameters are editor-required), ADR 09 (the new test folders), ADR 10 (versioning: what a minor and a patch may contain; the publish), ADR 11 (the jobs), ADR 18 (the documentation's code blocks are compiled) |

Everything below was settled by the release-readiness work of 2026-12-15 and 2026-12-16, not by the owner. The owner accepts the record by changing its status, and may overturn any part of it first; "Open for the owner" lists the parts that bind the project from 1.0.0 on.

## Context

`1.0.0-rc.2` is on nuget.org and every component document is `implemented`. The test layers of ADR 06 reference the library as a project and, in a browser, run Chromium. Five things followed that no layer could see:

1. **The documented setup failed for the default Web App.** The README told a WebAssembly consumer to register the services in the client project. `dotnet new blazor -int WebAssembly` prerenders on the server, so the page answered HTTP 500. Every fixture host registers in both projects, so nothing showed it.
2. **The package held a file nobody meant to ship.** The Razor SDK takes any `.json` for content, so rc.2 copies `js/test-support/transition-evaluation.cases.json` into the projects that reference it. The content check named files that must be there, not files that must not.
3. **Nothing recorded the public surface.** A renamed parameter still compiles: parts capture unmatched attributes, so the old name becomes an HTML attribute without an error.
4. **Nothing said what had been tested.** Firefox, WebKit and screen readers had never been run, and no document said so.
5. **The browser suite tested a build nobody installs.** The Release bundle lacked two exports that C# and Blazor call; the Debug bundle the suite drives keeps them all.

## Decision

1. **1.x keeps source and binary compatibility.** The consumer's statement is the site's `overview/support-policy`; this record holds what enforces it. Three checks, each for what the others cannot see:
   - `Microsoft.CodeAnalysis.PublicApiAnalyzers` in every build: signatures, nullability, parameter names and defaults of methods, constants, enum values, against `src/Iodine.Headless.Blazor/PublicAPI.Shipped.txt`.
   - The SDK's package validation in every pack: binary compatibility, parameter names, attributes. It compares with the last stable package once `PackageValidationBaselineVersion` names one; until `1.0.0` is on nuget.org it is empty.
   - `tests/Iodine.Headless.Blazor.Tests.SourceCompatibility` in every pull request: consumer Razor code of every family compiles, every parameter it writes binds, and the defaults, the required parameters and the default markup equal the recorded baselines.
   The rules for growing the surface (a new overload, not a new optional argument; a body property on a record, not a positional one; a default implementation for a new interface member) are in `src/Iodine.Headless.Blazor/CONTEXT.md`, "Public API". Forbidden in 1.x: changing or removing a line of `PublicAPI.Shipped.txt`, adding `[EditorRequired]` to a shipped parameter, changing a parameter's default, a `CompatibilitySuppressions.xml`.
2. **The package is tested as a consumer installs it.** `tests/consumers/` builds applications outside the repository from the `.nupkg`, with the SDK's own templates and the README's own steps, and drives them in a browser: Server, WebAssembly with and without prerendering, Auto, both kinds of island on one page, static rendering, standalone, each at the root and under a base path, published in Release. One title pins finding 1 from the other side: without the registration in the server project, the page fails and names the missing service. The driver takes the registration, the `@using` line and the example from the README inside the package, and fails when a step is gone. The content check lists every file the package may hold and fails on any other. Every night the standalone application is also compiled ahead of time, and the browser suite runs on a Release build (ADR 06 Amendments 2026-12-16).
3. **What is published is what was tested.** `release.yml` has three jobs. `verify` holds no credential and runs the checks and the consumer applications on the tag's CI artifact; `publish` can mint a key and pushes only files whose SHA-256 `verify` recorded; `confirm` compares the package nuget.org serves with the verified one, entry by entry, and installs it in the same applications. The `gate` job of `ci.yml` is the one check a branch protection rule has to name: it fails when any job it stands for failed, was cancelled, or was skipped although its paths changed.
4. **The release is a checklist with evidence**, `.github/RELEASING.md`. The owner tags, approves and creates the GitHub Release.
5. **Accessibility is stated by what was run.** axe-core scans every family in 41 states, the names, descriptions and states Chromium computes are pinned, and what crosses families is checked in both render modes (ADR 06 Amendments 2026-12-16). None of this is a screen reader test. `tests/accessibility/manual-matrix.md` holds fourteen flows for a person to run, each with its platform, date and result, and every cell says "not run" until someone has run it. Until then no document, release note or package description may claim screen reader support or WCAG conformance.
6. **Firefox and WebKit run a part of the browser suite every night, and each is named for what it is.** The specs whose behaviour the engine decides run in both render modes on Playwright's Firefox and WebKit (ADR 06 and ADR 11 Amendments 2026-12-16). A title an engine does not run is named with its reason, and a difference a user meets is in the site's `overview/known-limitations`. The run is evidence for a release, not a gate for a pull request. Playwright's WebKit is never called Safari or an iPhone: both stay untested until someone runs the flows there by hand.

## Open for the owner

Each item binds the project from 1.0.0 on, or needs a right only the owner has.

| Item | Why it cannot be settled here | What was done meanwhile |
|---|---|---|
| The promises of the site's `overview/support-policy`, binary compatibility included | They cost the owner's time for as long as 1.x lives | Written so that each is enforced by a check or marked as an intention |
| Protection of `main` that requires `gate`, and a rule for `v*` tags | Repository settings | `gate` exists; `.github/RELEASING.md` names both |
| Private vulnerability reporting | Repository setting; `SECURITY.md` sends reporters there | `SECURITY.md` names the fallback |
| Whether 1.0.0 waits for a hand check in Safari on macOS and on an iPhone | Needs the devices; Playwright's WebKit covers neither | The support policy and the release notes say what was run |
| Who runs the manual accessibility matrix, on which platforms, and whether 1.0.0 waits for it | Needs people and assistive technology | The matrix is written; the release notes say it has not been run |

## Considered options

* Consumer applications that reference the project with `ProjectReference` and a packaging test beside them: cheaper, and blind to every finding of Context 1 and 2.
* A committed copy of the API as a reference assembly: what package validation downloads anyway, and unreadable in a diff.
* Claiming screen reader support from axe and the accessibility tree: both check the markup, and neither hears what a screen reader says.
* Source compatibility alone: a component library built on this package would force its users to move in lockstep.

## Amendments

**2026-12-25, only the library derives from `PartBase<TState>` (decided by the owner the same day).** It was the second item of "Open for the owner" until then. Closing the class after 1.0.0 would break every consumer who derives from it, and leaving it open would have made its 24 protected members part of 1.x. Opening it later breaks nobody.
- *The rule.* Its constructor is `private protected`, so a class outside the library can't derive from it. The class stays public, because the parts' public members are declared on it. Every part is sealed already.
- *What a consumer uses.* `RenderElement<TState>`: the same pipeline, with `Render`, `RenderFunction`, a state record and `Props`.
- *The surface.* `PublicAPI.Shipped.txt` loses the 24 protected members, the constructor among them. rc.2 was published with them, so the release notes name the change among those that can break a build.

Tests: [L1] `AssemblyContractTests` "No_component_can_be_a_base_class_outside_the_library", red before; the consumer application's `Rating`, built on `RenderElement` from the packed library (`tests/consumers/`).
