# tests/accessibility

What a person with a screen reader checks. The automated half is `../browser/accessibility*.spec.ts`; this folder has no code.

## Inputs

- The documentation website's demos: `https://jakemurraydev.github.io/Iodine.Headless.Blazor/` for a release, or `dotnet run --project site/Iodine.Headless.Blazor.Site` for a branch.
- The `*-ARIA-*`, `*-KEY-*` and `*-FOC-*` rows of `docs/components/*.md` for what each part must expose.

## Job

- `manual-matrix.md`: fourteen flows, each with its page, its steps, what must be announced and where the focus must be, and one box per screen reader and browser.
- Run it before a release that changes an announcement, a role or focus movement, and after a screen reader's major version. Record the versions in the run's own copy of the header table.
- A cell is `pass`, `fail` (with an issue) or `not run`. An automated result never fills a cell: what a browser puts in its accessibility tree is not what a screen reader says.
- A new flow replaces a weaker one; the matrix stays short enough to run in an afternoon.

## Outputs

- The filled matrix, committed with the release it was run for, and one issue per `fail`.

## Human check

- Every flow's page exists and shows the controls the steps name.
- The expected announcement says what must be conveyed (role, name, state), not one screen reader's exact words.
