# site

The documentation website: a Blazor Web App whose pages are static HTML and whose live demos are WebAssembly islands, exported to plain files and served by GitHub Pages at `https://jakemurraydev.github.io/Iodine.Headless.Blazor/`. Decision record 18 is the contract; this file says how it is built.

## Inputs

- `../src/Iodine.Headless.Blazor`, by project reference: the demos use it, and the API tables are read from it (its `[Parameter]` properties by reflection, its `<Part>DataAttributes` and `<Part>CssVars` classes, its XML documentation file, which the host embeds).
- Base UI's documentation in the pinned checkout, `reference/base-ui/docs/src/app/(docs)/react/**/page.mdx` and its `demos/` folders: the text and demos each page translates (MIT; the site credits Base UI on every page).
- `../docs/guides/base-ui-to-iodine.md`, published as the page `overview/coming-from-base-ui`.
- The root `node_modules` (`npm ci`): the Tailwind CLI and the Geist fonts (`@fontsource-variable/geist`, `geist-mono`, OFL; their licence is copied beside the font files).

## Job

- `content/`: one Markdown file per page, at its route (`components/switch.md` is `/components/switch`; `index.md` is the home page), with front matter `title`, `subtitle`, `description`. `navigation.json` is the side navigation; a page missing from it fails the export. In a page:
  - `<demo name="family/name"></demo>` on its own line mounts that demo in both flavours, with its source files;
  - `<api part="SwitchRoot"></api>` on its own line renders that part's parameter, data-attribute and CSS-variable tables;
  - a link starting with `/` is a site route (written base-relative); a fenced block may carry `title="File.razor"`.
- `Iodine.Headless.Blazor.Site/` (the host): `Content/` (Markdig pipeline, highlighter, `ContentStore`), `Api/ApiReference.cs`, `Components/` (layout, side navigation, `Pages/DocRoute.razor` the one route, `Docs/DemoBox.razor`, `Docs/ApiTables.razor`), `Export/StaticExporter.cs`, `wwwroot/site.css` (the design tokens in two `:root` blocks, light and dark: palette, vapour gradient, radii, easings; then the layout and the motion, all of it off under `prefers-reduced-motion`) and `wwwroot/site.js` (theme and flavour switches, file tabs, copy buttons). `Site:Url` and `Site:HubUrl` (configuration) set the canonical address and the logo's link to the Iodine hub site, when there is one.
- `Iodine.Headless.Blazor.Site.Client/` (the demos): `Demos/<Family>/<Name>/{Css,Tailwind}/Demo.razor` is one demo in one flavour (namespace `…Client.Demos.<Family>.<Name>.<Flavour>`, class `Demo`; its key is `family/name/flavour` in kebab case); `Demos/<Family>/**/*.css` are the CSS flavour's global stylesheets, class names prefixed by the family (`.Popover-Popup`) and dark styles under `[data-theme='dark']`; the build concatenates them into `wwwroot/demos.css` and runs Tailwind on `Styles/tailwind.css` into `wwwroot/tailwind.css` (both ignored by git).
- `snippets/`: `check.mjs` compiles every Razor and C# code block of the consumer documentation (the two READMEs, the translation guide and `content/`) against the library, compares each attribute they write on a component with its parameters, and finds every quoted `Iodine: …` message in the source. Its header says what it does not see. `Context.cs` supplies the names a block takes from the reader's own code; a block that can't compile is listed in `check.mjs` with the reason. `Snippets.csproj` is not in the solution.
- `content/overview/known-limitations.md`, `troubleshooting.md` and `support-policy.md` are the port's own pages, with no Base UI original. A change that adds, removes or alters a limitation, a message they quote or a supported platform updates them, in consumer terms: no decision record, requirement ID or issue of this repository is needed to understand them. `../RELEASE_NOTES/<version>.md` holds each stable release's notes.
- To translate a page: write `content/<section>/<page>.md` from Base UI's MDX (React names become the port's, per the translation guide), add it to `navigation.json`, and add each demo it shows in both flavours.

## Outputs

- A local site: `dotnet run --project site/Iodine.Headless.Blazor.Site`.
- The export, from a published host (the development server looks static assets up in the source tree):

  ```bash
  dotnet publish site/Iodine.Headless.Blazor.Site -c Release -o artifacts/site-host
  (cd artifacts/site-host && dotnet Iodine.Headless.Blazor.Site.dll --export ../site --base-path /Iodine.Headless.Blazor/)
  npm run test:site
  ```

  It writes every page as `index.html`, `404.html`, every static asset, `.nojekyll`, `llms.txt` and `llms-full.txt`, and fails on a page that does not answer 200, an internal link to no page or to no heading of it, an unknown demo or API part, or a page missing from the navigation. `npm run test:site` (`site/playwright.config.ts`, `site/tests/smoke.spec.ts`) serves `artifacts/site` under the base path and smoke-tests it.
- The code blocks: `node site/snippets/check.mjs [Release|Debug]` from the repository root builds them and reports each error at its line in the Markdown file.
- In CI: the `site` job of `ci.yml` for a change to what the site is built from; `pages.yml` deploys on a `v*` tag and on a manual run (`.github/CONTEXT.md`). Neither project is packed.

## Human check

- No page can pass for base-ui.com: Iodine's palette, crystal gradient, squircle logo and fonts, and the credit to Base UI in the footer. A demo shows what Base UI's shows in Iodine's look (the muted `iodine` and `ink` scales, squircle corners, spring easing), never Base UI's black-and-white styling.
- Colour stays muted: no saturated violet or pink, no gradient-filled text, no coloured glows; a gradient belongs on a small surface. Motion stays calm and stops entirely with reduced motion turned on in the system settings.
- A translated page says what the port does, not what React does: parameter names, `@bind-`, `RenderFragment` slots, and the Server relaxations where they apply.
- Every demo works in both flavours and both themes, and its popups are styled (a stylesheet that does not reach a portaled popup is the usual fault).
- Nothing under `src/` references this folder, and `samples/` is not used by it.
