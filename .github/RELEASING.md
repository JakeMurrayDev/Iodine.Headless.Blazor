# Releasing `Iodine.Headless.Blazor`

The steps of one release, in order, each with the evidence that it is done. The decisions behind them are decision record 10 (packaging, versioning, publishing), 11 (CI) and 18 (the documentation site). Tagging, approving the publish and creating the GitHub Release are the owner's acts; nothing here runs by itself.

The version, for every command below:

```bash
export VERSION=1.0.0
```

## 0. Once, before the first stable release

Settings of the repository, which no file holds ([ADR 20](../docs/decisions/20-stable-release-compatibility-and-verification.md), "Open for the owner"):

- Protect `main`: require a pull request and the check `gate`.
- Add a ruleset for tags `v*` that only the owner may create, move or delete.
- Turn on private vulnerability reporting (Settings, Advanced Security). `SECURITY.md` sends reporters there.
- Accept ADR 20 or change it, set its status, and correct the count of accepted decision records in `README.md` (after `.github/stable-wording.patch` is applied, which has that line as context).

## 1. Before the tag

### 1.1 The last changes

| # | Action | Evidence |
|---|---|---|
| 1 | Every other pull request of the release is merged. | `git log v<previous>..origin/main` holds what the release notes say, nothing more |
| 2 | The public API baseline is moved: every line of `PublicAPI.Unshipped.txt` goes to `PublicAPI.Shipped.txt` (stable versions only; `src/Iodine.Headless.Blazor/CONTEXT.md` has the rule). | `PublicAPI.Unshipped.txt` holds only its `#nullable enable` line; the build is green |
| 3 | The release notes `RELEASE_NOTES/<version>.md` are final, and the READMEs and the site say nothing the published package contradicts. For 1.0.0, fill in or remove every `TODO` of the notes, run `git apply .github/stable-wording.patch` (it takes "release candidate" and `--prerelease` out of the READMEs and the quick start) and delete the patch. Until the publish, `main` then gives an install command that does not work yet. The README inside the package and the site of the tag are built from the tagged commit, so a correction after the tag needs a new version or a manual `pages` run. | The notes name the version, the breaking changes since the previous one and the known limitations. The two searches below the table print nothing, and `node site/snippets/check.mjs` passes |

The searches of step 3, on the merged `main`; the second one is for a stable version:

```bash
grep -n TODO "RELEASE_NOTES/$VERSION.md"
```

```bash
grep -rniE "release candidate|--prerelease" README.md src/Iodine.Headless.Blazor/README.md site/content/overview/quick-start.md
```

Merge all of this some days before the tag, and let two scheduled nights of `nightly.yml` and `cross-browser.yml` run on `main`. GitHub starts a workflow only once its file is on `main`, so `cross-browser.yml` has its first run ever after that merge, and a failure found on the release's own commit starts section 1.2 over.

### 1.2 The commit

From here on, nothing is merged until step 12. Set the commit **now**, not earlier: steps 2 and 3 moved `main`, and the tag must carry their changes.

```bash
export SHA=$(git fetch -q origin main && git rev-parse origin/main)
```

| # | Action | Evidence |
|---|---|---|
| 4 | CI is green on `$SHA`: the push run on `main`, `gate` included. | `gh run list --workflow ci.yml --branch main --event push --commit $SHA` shows one run, `success` |
| 5 | The nightly suites are green **on `$SHA`**: `gh workflow run nightly.yml --ref main`, then read the summary. A failure is investigated, never re-run until green. | The run's conclusion is `success` and its `headSha` is `$SHA`; failed 0, flaky 0, quarantined 0. The three zeros alone prove nothing: a cancelled run reports them too, for the shards that finished |
| 5a | Firefox and WebKit are green **on `$SHA`**: `gh workflow run cross-browser.yml --ref main`, then read the summary as for step 5. | As for step 5. The summary counts the titles `tests/browser/cross-browser.ts` excludes; it is not a test of Safari |
| 6 | The library packs without Node from the prebuilt JavaScript: `gh workflow run skip-js-build.yml`. | The run is `success` and its summary names the `ci` run of `$SHA` |
| 7 | The manual assistive-technology flows of `tests/accessibility/manual-matrix.md` are run and filled in, or the release notes say which are not. | The matrix carries versions, dates and results |

## 2. Tag and publish

| # | Action | Evidence |
|---|---|---|
| 8 | Tag the commit and push the tag. | `git ls-remote --tags origin v$VERSION` |
| 9 | Re-run the `pack` job of `$SHA`'s `ci` run. It ran before the tag existed, so MinVer versioned its package from the previous tag. GitHub allows a re-run for 30 days after the run. | The job's log lists `Iodine.Headless.Blazor.<version>.nupkg` and its `.snupkg`; the jobs that depend on it are green again |
| 10 | Start the release workflow with the tag, not before step 9's log names the new version (`gh run watch` can still see the first attempt and return at once). Its `verify` job finds that run, checks the version, the commit and the content, and runs the consumer applications against the artifact, without any credential. | `verify` is green; its summary shows the two SHA-256 sums |
| 11 | Read `verify`, then approve the `nuget` environment. `publish` requires the recorded sums, logs in to nuget.org for one hour and pushes the package, then its symbols. | The log shows `Your package was pushed` twice; `confirm` then goes green: nuget.org's package holds the verified files, and the consumer applications work with it |
| 12 | Create the GitHub Release from the notes. | The link on the site's Releases page opens it |

Commands for steps 8 to 12:

```bash
git tag -a "v$VERSION" "$SHA" -m "Iodine.Headless.Blazor $VERSION"
```

```bash
git push origin "v$VERSION"
```

```bash
export RUN=$(gh run list --workflow ci.yml --branch main --event push --commit "$SHA" --status success --limit 1 --json databaseId --jq '.[0].databaseId')
```

```bash
gh run rerun "$RUN" --job "$(gh run view "$RUN" --json jobs --jq '.jobs[] | select(.name == "pack") | .databaseId')"
```

```bash
gh run watch "$RUN" --exit-status
```

```bash
gh workflow run release.yml -f tag="v$VERSION"
```

```bash
gh release create "v$VERSION" --verify-tag --title "Iodine.Headless.Blazor $VERSION" --notes-file "RELEASE_NOTES/$VERSION.md"
```

A prerelease also takes `--prerelease` in the last command.

The pushed tag deploys the documentation site at once (`pages.yml`), some minutes before nuget.org serves the package. Do steps 9 to 11 right after step 8, so that the two stay close.

## 3. After the publish

| # | Action | Evidence |
|---|---|---|
| 13 | Read the package page: README, icon, licence, dependencies, the source repository link. | https://www.nuget.org/packages/Iodine.Headless.Blazor |
| 14 | The site shows the release. | The deployed quick start's install command installs `<version>` |
| 15 | After the first stable version only: set `PackageValidationBaselineVersion` to it (`Directory.Build.props`), so that every later pack is compared with it. | The `pack` job is green with the baseline |

## When something is wrong

- **Before the push to nuget.org** (a red `verify`, a wrong version): delete nothing that others may have fetched. Fix it on `main`, and tag the new commit with the next number (`rc.N+1`, or the next patch). A tag that was pushed but never published may be deleted and pushed again by the owner only if no package carries it.
- **After the push**: a version on nuget.org cannot be replaced or deleted. Unlist it (nuget.org, Manage package), fix, and release the next patch. Say in the GitHub Release of the unlisted version which one replaces it.
- **`publish` failed after the `.nupkg` but before the `.snupkg`**: run the workflow again. The two files are pushed separately, so the one that arrived is skipped and the other one is sent; `confirm` compares the skipped one with the verified package.
