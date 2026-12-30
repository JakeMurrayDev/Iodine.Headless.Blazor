# src/Iodine.Headless.Blazor

The library: every part of the port and the machinery the parts share. It is the only project that ships code to consumers.

## Inputs

- `docs/components/<family>.md` for each family folder; `docs/architecture/*.md` for `Rendering/`, `Store/`, `Events/`, `Interop/` and `js/`.
- Decision records 02 (pipeline), 04 (interop boundary), 05 (state store, event details), 08 (naming, member order), 16 (performance).
- The generator (`../Iodine.Headless.Blazor.Generators`) and the analyzers (`../Iodine.Headless.Blazor.Analyzers`), consumed as analyzers at compile time.
- `node_modules` at the repository root for the TypeScript build (esbuild, `@floating-ui/dom` 1.8.0); `node` at build time only (`IodineSkipJsBuild=true` with prebuilt outputs skips it).

## Job

Implements the parts as C# classes in the namespace `Iodine.Headless.Blazor` (flat `FamilyPart` names, ADR 08), one folder per family (`<Family>/`, no contract file of their own: the component document is their contract), plus `Rendering/`, `Store/`, `Events/` and `Interop/` for the pipeline, the state store, event details and the twins. A mechanism's C# half with no owning family has a folder named after it, with its own `CONTEXT.md` and its architecture document as contract (ADR 09 Amendments 2026-10-22): `Composite/` holds the composite root and item behaviours (CMP); `Floating/` holds floating positioning's public types and the Positioner and Arrow behaviours (FLT; ADR 09 Amendments 2026-10-27), with the interaction and focus-manager behaviours of M4 tracks 3 and 4 beside them. `DirectionProvider/` is a family folder whose contract is shared-utilities.md §4.15.1. `js/<module>.ts` holds the TypeScript modules with their vitest tests (`js/<module>.test.ts`) beside them. `IodineHeadlessBlazorServiceCollectionExtensions.AddIodineHeadlessBlazor()` registers seven scoped services, which `tests/Iodine.Headless.Blazor.Tests/Rendering/ServiceRegistrationTests.cs` counts. The seventh, `ToastManager`, is the library's first registered stateful service: scoped, never a singleton, because on the server a singleton would span circuits (ADR 05 Amendments 2026-11-18 item 3, chosen by the user 2026-11-18). A toast provider without a manager of its own uses it. The project sets `IsTrimmable` and `IsAotCompatible` (warnings as errors), so reflection fails the build. No `.razor` part files (ADR 02 decision 4).

## Outputs

- `Iodine.Headless.Blazor.dll` and the `Iodine.Headless.Blazor` NuGet package (library, generator as an analyzer asset, built JavaScript as static web assets, `LICENSE`, `THIRD-PARTY-NOTICES.md`, this folder's consumer `README.md` as the package README, and `docs/base-ui-to-iodine.md` from `docs/guides/`), with `BaseUIVersion` metadata set to the pinned Base UI tag.
- `wwwroot/` is esbuild output (the initializer and `js/<module>.js`): ignored by git, rebuilt by the `IodineBuildJs` target on every build (or `npm run build:js`), never edited; `js/CONTEXT.md` has the toolchain rules.
- Consumed by every project under `tests/`.

## Public API

Every public member, and every protected one of a class a consumer can derive from, is a promise for the whole of 1.x (`PartBase<TState>` has no constructor outside the library for that reason). Two records of it are compared with the code, each for what the other does not see:

- `PublicAPI.Shipped.txt` and `PublicAPI.Unshipped.txt` in this folder (`Microsoft.CodeAnalysis.PublicApiAnalyzers`, build-time only): every public symbol, the members the generators emit included, with its type, nullability, parameter names, parameter defaults, constant values and enum values. A difference fails the build (RS0016 for a symbol the files do not list, RS0017 for a line no symbol matches). The files do not hold generic constraints, `sealed` or attributes: a change to one of those builds.
- The last stable package on nuget.org (the SDK's package validation, in `dotnet pack`), once `PackageValidationBaselineVersion` in `Directory.Build.props` names it. Empty means no comparison and no download, which is how 1.0.0 itself is built; until then only a reviewer sees an added constraint or `sealed`. It reports a constraint that was added (CP0021), a class that became `sealed` (CP0009) and an attribute that was removed or changed (CP0014, CP0015). It does not see a method parameter's default or a constant's value, which the files hold. It leaves out the attributes in `ApiCompatExcludedAttributes.txt`: the compiler's and the generator's own, which an ordinary fix changes. An attribute goes on that list only when no consumer can notice the difference, with the reason beside it.

What neither sees is held by tests:

- `tests/Iodine.Headless.Blazor.Tests.SourceCompatibility`: a parameter's default, whether an initializer sets it or the part works it out when it renders; an added `[EditorRequired]` or C# `required`; a Razor attribute that no longer binds; the rendered markup. Its baselines hold the first settled render only. What an interaction changes afterwards belongs to the component tests and `tests/browser`.
- `EnumAttributeValueTests` in `tests/Iodine.Headless.Blazor.Tests`: the text each enum member renders as in a `data-*` attribute.

**Adding a member (a minor release).** Write it, build, and add the line RS0016 names to `PublicAPI.Unshipped.txt`: the IDE's fix does it, or `dotnet format analyzers src/Iodine.Headless.Blazor --diagnostics RS0016`. Review that diff as the decision it is. A new parameter is also written in the family's `Consumer/<Family>Consumer.razor` of the source-compatibility project, a new part in its `Markup/<Family>Markup.razor` too, and a parameter of an optional value type (`Duration?`, `Side?`) a row in its `EffectiveDefaultTests`; the tests fail until then. Last, run that project with `UPDATE_BASELINES=1` and review the diff of `Baselines/`; that project's `CONTEXT.md` says which lines may change. In the code:

- a new optional argument is a new overload, never a new parameter on a shipped method;
- a new field of a shipped record (a `<Part>State`, an event argument, `RenderProps`) is a `{ get; init; }` property in the record's body, never a positional parameter, which would change the constructor and `Deconstruct`; the `[PartState]` generator projects body properties too;
- a new member of a public interface has a default implementation;
- a new enum member goes last, so no shipped value moves; a consumer's `switch` must already have a default arm;
- a new parameter on a part must not be named like an HTML attribute consumers pass today, because Razor matches names without case and the attribute would stop reaching the element.

**Forbidden in 1.x.** Changing or deleting a line of `PublicAPI.Shipped.txt`; adding `[EditorRequired]` to a shipped parameter, or C# `required`, a generic constraint or `sealed` to anything shipped; changing a parameter's default, or the text an enum member renders as. Deprecate instead, and remove in 2.0.0, where a removed line is recorded in `PublicAPI.Unshipped.txt` with the prefix `*REMOVED*`.

**Deprecating a member.** Mark it `[Obsolete("Use <the replacement>.")]` and keep it working. The library and its tests build with warnings as errors, so the uses that stay need `#pragma warning disable CS0618` (CS0612 without a message); the generated parameter code and the source-compatibility project already allow them. In that project the old line in `Consumer/` stays, and the replacement gets a line of its own.

**Releasing a stable version.** In the commit the tag will name, move every line of `PublicAPI.Unshipped.txt` to `PublicAPI.Shipped.txt` (keep the order: `LC_ALL=C sort`) and leave `#nullable enable` in the first. Once the package is on nuget.org, set `PackageValidationBaselineVersion` to it in the next commit. Never add `CompatibilitySuppressions.xml` in 1.x: it is the record of a break.

## Human check

- A new type sits in the right namespace and follows the member order of ADR 08 §5; private static fields are `s_camelCase`, other private fields carry no prefix.
- Nothing in the library uses reflection; the build is warning-free.
- A family folder changes together with its component document and its `tests/browser/<family>.spec.ts`.
- `BaseUIVersion` and the package description still name the Base UI pin in `docs/conventions.md` §1.
- A diff of `PublicAPI.Shipped.txt` only adds lines, and only in a release commit.
