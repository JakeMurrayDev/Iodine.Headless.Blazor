# Iodine.Headless.Blazor — entry file

Blazor port of MUI Base UI v1.9.0, built documentation-first. This file routes; it holds no content. The root `CONTEXT.md` is the project glossary; a `CONTEXT.md` inside a working folder is that folder's contract (inputs, job, outputs, human check).

## Where things live

| Need | Go to |
|---|---|
| What the port must do (requirements, one document per component or mechanism) | `docs/README.md` (status table, reading order) → `docs/architecture/*.md`, `docs/components/*.md` |
| How to read or write a requirement, IDs, citations, status values, amendment rule | `docs/conventions.md` (§3 IDs, §3.4 implementation marks, §3.5 amendments, §6 statuses) |
| How Base UI maps onto Blazor (settled decisions) | `docs/decisions/01..16-*.md`; index in `docs/README.md` §Decisions |
| Vocabulary the port adds on top of Base UI | `CONTEXT.md` |
| The pinned Base UI source and vendored packages (ignored by git) | `reference/base-ui/` (tag `v1.9.0`), `reference/vendor/`; re-create per `docs/conventions.md` §1 |
| Lint of the documents | `python3 docs/_tools/check_docs.py` from the root; `python3 docs/_tools/test_rows.py` (every cited title resolves to a port test, a dated note or a listed gap in `test_rows.allow`); `docs/_tools/test_titles.py`, `apply_layers.py` |
| QA history and open gaps | `docs/_qa-notes.md` |
| Milestones and what is next | `docs/decisions/12-implementation-order-and-milestones.md` |
| Verification items and their schedule | `docs/decisions/14-verification-plan.md` (one GitHub issue each, label `verification`) |
| Consumer documentation (shipped in the package): the NuGet README and the Base UI → Razor translation guide | `src/Iodine.Headless.Blazor/README.md`, `docs/guides/base-ui-to-iodine.md`; a public API change that alters a mapping updates the guide |
| Compile the code blocks of the consumer documentation | `node site/snippets/check.mjs` from the root (CI: the `site` job) |
| Release a version: the steps, each with its evidence | `.github/RELEASING.md`; the notes of a version are `RELEASE_NOTES/<version>.md` |
| How a vulnerability is reported | `SECURITY.md` |
| Try the ported families by hand | `samples/README.md` (`dotnet run --project samples/Iodine.Headless.Blazor.Demo`) |
| Upstream Base UI releases | `docs/upstream/` (triage notes, policy in decision record 15) |

## Where code goes (from milestone M0, decision record 09)

| Path | Role |
|---|---|
| `src/Iodine.Headless.Blazor/<Family>/` | the parts of one Base UI family; contract = `docs/components/<family>.md`; browser specs = `tests/browser/<family>.spec.ts` |
| `src/Iodine.Headless.Blazor/{Rendering,Store,Events,Interop}/` | pipeline, store, event details, twins |
| `src/Iodine.Headless.Blazor/Composite/` | the C# half of the composite mechanism (root and item behaviours); contract = `docs/architecture/composite-and-list-navigation.md` (decision record 09, amended 2026-10-22) |
| `src/Iodine.Headless.Blazor/Popup/` | the C# half of the popup store and handles (the store record, the trigger registry, the handles, `ModalValue`, `InteractionType`, `PortalContainerValue`); contract = `docs/architecture/popup-store-and-handles.md` (decision record 09, amended 2026-10-22 and 2026-10-27) |
| `src/Iodine.Headless.Blazor/Floating/` | the C# half of floating positioning (the Positioner and Arrow behaviours, `Side`, `Align`, `AnchorValue`, the collision and offset types); contract = `docs/architecture/floating-and-positioning.md` (decision record 09, amended 2026-10-27) |
| `src/Iodine.Headless.Blazor/Utilities/` | cross-family helpers and the value-typed list families' shared internals (item equality, label resolution, the collator filter, the item-indicator and listbox-separator behaviours); contract = `docs/architecture/shared-utilities.md`, with `rendering-and-composition.md` §4.10 for the shared parts (decision record 09, amended 2026-10-21 and 2026-11-04) |
| `src/Iodine.Headless.Blazor/js/` | TypeScript modules (one per decision-record-04 module) with their vitest tests beside them |
| `src/Iodine.Headless.Blazor.Generators/`, `src/Iodine.Headless.Blazor.Analyzers/` | shipped generator; internal convention analyzers |
| `tests/Iodine.Headless.Blazor.Tests*`, `tests/Iodine.Headless.Blazor.Fixtures*`, `tests/browser/` | L1, L2, generator tests; the fixture host; L4 specs |
| `tests/Iodine.Headless.Blazor.Tests.SourceCompatibility/` | consumer Razor code of every family, with the recorded contract (defaults, required parameters, default markup, constants); a change of a baseline is a change of what 1.x promises; contract = its `CONTEXT.md` |
| `tests/consumers/` | the consumer tests: applications built outside the repository from the packed `.nupkg`, per hosting configuration (`node tests/consumers/run.mjs`); contract = `tests/consumers/CONTEXT.md` |
| `site/` | the documentation website (Blazor Web App exported to static HTML, WebAssembly demo islands, Markdown content), deployed to GitHub Pages on release tags; contract = `site/CONTEXT.md`, decision record 18 |
| `samples/Iodine.Headless.Blazor.Demo*` | the sample application: one page per ported family, `/server/<family>` and `/wasm/<family>`, for trying a milestone by hand; never packed; contract = `samples/CONTEXT.md`, decision record 09 (amended 2026-10-22) |
| `.github/` | CI: workflows, composite actions, the scripts they run (with their tests); contract = `.github/CONTEXT.md`, decision record 11 |
| `spikes/` | throwaway verification probes, excluded from the solution |

## How to work here

- Decisions are made with the user by grilling (one question at a time, options with costs, a recommendation); a settled cross-cutting decision becomes a record in `docs/decisions/`.
- A requirement document is amended only under `docs/conventions.md` §3.5: IDs are never renumbered, every change is dated, a port decision cites its record.
- A component is `implemented` only when every `Test:` row is green at its layer, L4 on both render modes (decision record 13).
- Run the docs lint after every edit under `docs/`; it must report only the seven accepted React-term mentions.
- Naming, member order and field rules: decision record 08. Performance rules: decision record 16.
