# tests/consumers

The consumer tests: applications built from the packed `.nupkg` outside this repository, as an application developer builds them, run and driven in a browser. They test what no other layer can see, because every other project references the library as a project: what the package holds, how NuGet restores it, how its static web assets reach a published application, and whether the documented setup works in each hosting configuration.

## Inputs

- The package: packed by the driver, taken from a directory (`--package`, the artifact CI built and `release.yml` publishes), or from nuget.org (`--published`).
- `src/Iodine.Headless.Blazor/README.md`, read from inside the package: the quick-start applications take the registration, the `@using` line and the page (`## Example`) from its text, and the driver fails when a step of "Get started" is gone.
- The .NET SDK of the root `global.json` with its templates (`dotnet new blazor`, `dotnet new blazorwasm`), and the root `node_modules` with Playwright's Chromium.
- nuget.org, for the framework's packages.

## Job

- `run.mjs` is the driver; its header documents the arguments. It makes a work directory in the system's temporary folder, puts the package in a local feed there, and writes a `nuget.config` that maps the id `Iodine.Headless.Blazor` to that feed alone, an isolated packages folder (`NUGET_PACKAGES`), and empty `Directory.*` files, so nothing of this repository or of the machine reaches the applications. After the restore it checks that the restored package came from that feed and has the same SHA-512; after the publish, that the application holds the package's own assembly and static web assets. It starts the applications on free ports, runs `specs/`, and then fails on any `fail:` or `crit:` line a server logged, and on any file the package adds to the projects that reference it.
- `apps/` holds the applications, as close to the SDK's templates as their purpose allows:
  - `Showcase/`: a Razor class library, and the one project that references the package (`[$(IodineVersion)]`, which the driver sets). `Gallery.razor` renders the representative families as the documentation writes them; `Rating` is a consumer's own part, with a `[PartState]` record for the packaged source generator.
  - `Web/` and `Web.Client/`: one Web App with a page per render mode. Started three times: at the root, under a base path (`PathBase=/app`, with 404 for everything outside it), and without the registration in the server project.
  - `Standalone/`: a standalone WebAssembly application, served by `static-host.mjs` as a static file host serves it, at the root and in a subfolder.
- The quick-start applications are not checked in: the driver creates them with `dotnet new` and follows the README, so a template or a README that drifts shows here. They run as a Debug build in the Development environment; everything else is a Release publish.
- `specs/`: `families.spec.ts` (each family on each hosting configuration, the `surfaces` of `apps.ts`), `hosting.spec.ts` (static rendering, mixed islands, Auto, leaving a page, the missing registration), `delivery.spec.ts` (the static web assets, the initializer, the modules), `quick-start.spec.ts`. The `problems` fixture of `test.ts` fails a title on a console error, an unhandled exception or a response of 400 or more. `moduleListens` waits for the library's own listeners: a press between the interactive render and a module's arrival does nothing, and no public state shows when that ends.

| To | Run, from the repository root after `npm ci` |
|---|---|
| test the working tree | `node tests/consumers/run.mjs` |
| test a package already built | `node tests/consumers/run.mjs --package artifacts/packages` |
| test what nuget.org serves | `node tests/consumers/run.mjs --published 1.0.0` |
| run the subset a pull request runs | add `--quick` |
| work on the specs | add `--serve`, then in another shell export the two variables it prints and run `npx playwright test -c tests/consumers/playwright.config.ts` |

## Outputs

- The exit code, the counts, the time of each step. Traces of failed titles are in `artifacts/consumers/test-results/`; a failed run keeps its work directory and prints its path.
- Nothing is packed, and none of these projects is in `Iodine.Headless.Blazor.slnx`.

## Human check

- No project here references the library as a project, and nothing here imports a file of the repository's build.
- A title belongs here only when it needs the package or a hosting configuration the fixture host lacks; a family's behaviour belongs in `tests/browser/`.
- A change to the README's setup steps changes `readSetup` and `createFromTemplate` in `run.mjs`, which read and follow them.
- `--quick` keeps one page per runtime and every title of `hosting.spec.ts` and `delivery.spec.ts`; a new configuration goes into the full run unless it guards a defect that shipped.
