# tests/Iodine.Headless.Blazor.Tests.SourceCompatibility

What a consumer's Razor code and CSS rely on that no assembly check sees. `PublicAPI.Shipped.txt` and package validation (`../../src/Iodine.Headless.Blazor/CONTEXT.md`, "Public API") hold the assembly's side of the same promise.

## Inputs

- `../../src/Iodine.Headless.Blazor` through its public surface only: the library must not name this project in `InternalsVisibleTo`, and `RootNamespace` is `ConsumerApp`, so the code here compiles as a consumer's does. The generators come as an analyzer, as they do in the package.
- `Consumer/<Family>Consumer.razor`: code a consumer would write, one file per family. Together the files write every public parameter at least once, infer type arguments and spell them out, and use `@bind-*` with `:get`, `:set` and `:after`, slots with `Context=`, `<Render>` and `<RenderFunction>`, splatting, handles, forms and toasts.
- `Markup/<Family>Markup.razor`: each family's anatomy in its representative states, without consumer attributes.
- `Defaults/DefaultsPage.razor`: one case per part whose defaults `EffectiveDefaultTests` checks, with nothing set but what the part needs to render.
- `Baselines/`: `Components.txt` (per component: parameters with their defaults, required ones, cascaded type parameters, whether unknown attributes throw), `RequiredMembers.txt` (the members of public types that C# `required` makes every `new` set) and `Markup/<Family>.txt` (the rendered markup, one element per line with the part that rendered it).

## Job

- Compiling `Consumer/` proves that the code still compiles.
- `ParameterBindingTests` reads the C# the Razor compiler generated for it. A part takes unmatched attributes, so an attribute whose parameter was renamed or removed still compiles and lands on the element; the test fails on it, and fails when a public parameter appears in no consumer file.
- `ConsumerRenderTests` renders the consumer files.
- `EffectiveDefaultTests` holds the defaults a part works out when it renders, which `Components.txt` shows as no default. Its table writes out each value: a part with the parameter left out must render the same markup and give the browser modules the same options as one that sets the value. A parameter that starts as null and has no row must be in the list that says why.
- `ComponentContractTests` and `MarkupTests` compare with `Baselines/`; `DataAttributeTests` requires a `<Part>DataAttributes` constant for every `data-*` attribute in the recorded markup, or a line in one of its two lists.

## Outputs

- A pass or fail per test through `dotnet test --project tests/Iodine.Headless.Blazor.Tests.SourceCompatibility`.
- With `UPDATE_BASELINES=1` in the environment, the same command rewrites `Baselines/` (never when `CI` is set).

## Human check

- In 1.x the diff of `Baselines/Components.txt` has added lines only: a changed default, a parameter that became required and a removed type-parameter cascade break consumers.
- In 1.x a row of `EffectiveDefaultTests` does not change; a new parameter adds one.
- In 1.x `Baselines/RequiredMembers.txt` gains a line only for a type that is new in the same release.
- In `Baselines/Markup/` the promise is a part's element and the `data-*` attributes and CSS variables that have a constant: such a line does not change in 1.x. The rest is recorded so that a change to it is seen and meant: an ARIA attribute (a fix may change it, and the release notes name it), an inline style, a generated id, a marker attribute, and an element without a part name (a hidden input, a focus guard, a wrapper).
- An edit to a file in `Consumer/` that makes it compile again is the sign of a source break. Files grow; a line that consumers may have written is not rewritten.
- `CS8917` ("The delegate type could not be inferred") on a lambda in `Consumer/` means that the part lost the callback parameter it is written for, such as `CheckedChanged`.
- A new parameter is written in the family's consumer file in the same pull request, and a new part in `Markup/`.
- `Baselines/Markup/` holds the first settled render and nothing later: no click, key, hover or closing part is in it, so an attribute that only an interaction brings is not either. The tests of the library and `tests/browser` hold those.
- bUnit has no DOM, focus or JavaScript: what the browser modules add after the first render (a resolved side, a scroll lock, focus, `--anchor-width`) is recorded nowhere here and belongs to `tests/browser`.
- Ids are numbered by first appearance in a file, so a new id renumbers the ones after it.
