# tests/comparison

The comparison of Blazor Server with WebAssembly, key by key. On WebAssembly C# answers inside the key's own event, as React does in Base UI. On Server the next key, press or submission can come before the answer to the one before it. The tool runs the same sequences on both and names each run that ends on something WebAssembly never ends on. The specs in `tests/browser/` hold the sequences that were faults once; this tool looks for the next one. It is started by hand: CI doesn't run it.

## Inputs

- `lists/*.json`: the sequences, by the page they run on. `lists.ts` documents the format, `cell.ts` the steps (`act`) and the letters for the keys (`KEYS`): `l D N @click:submit` types an l, presses ArrowDown and Enter and clicks the element with the test id `submit`.
- Two pages of the fixture host: `combobox-comparison` and `form-comparison`. The head of each file documents its query.
- `artifacts/comparison/<build>/<list>.jsonl`: the runs of earlier builds, for `--with`.

## Job

- `run.mjs` is the driver, and its header documents the arguments. It runs each cell on WebAssembly, twice at each pace, then on Server at each of the list's speeds: the time between two steps, the delay each way, and the time for which the server's messages are joined into one, as a busy server sends them.
- `comparison.spec.ts` runs a cell on a page of its own and writes down what the page and C# hold once nothing more comes: the texts, the values the application was told, the submitted data, the open popups and the focus.
- `compare.ts` sorts the runs. Where WebAssembly ends in several ways, each of them is right.

| To | Run, from the repository root after `npm ci` |
|---|---|
| compare one list on the working tree | `node tests/comparison/run.mjs combobox-returns` |
| look at one sequence, with what happened on the page | `node tests/comparison/run.mjs combobox-returns --only 'one value: l D N T' --log` |
| try a page's first open, whose scripts can come after its keys | `node tests/comparison/run.mjs first-open --late popup`; the other scripts are `portal`, `positioning`, `focus-manager`, `transitions`, `composite`, `combobox`, `select` and `button`, and `--late "(popup\|portal)"` holds back several. A run ends once the page's scripts have come |
| sort the runs of the last time again, after a change to `compare.ts` | `node tests/comparison/run.mjs combobox-typed --again` |
| compare with an older build | start that build's fixture host on a port of its own, run once with `--host http://127.0.0.1:<port> --name before --keep-wasm`, then once on the working tree with `--with before` |

Two runs at a time need two values of `--name`, and `--keep-wasm` on one of them.

## Outputs

- A table of the runs by kind, then the sequences of each fault with the speeds they fail at. The exit code is 1 when a run ended on another choice, submission or text, lost one, or left a popup open.
- A run ends on what the page shows, what C# was told, what each form sent and what it would send at the end (`holds`): a Select's value stands in a hidden input.
- *A popup closed* and *only the focus or a callback* don't count as faults. `--all` lists them too.
- *Of these, a press that met something else* counts the runs above it whose press didn't meet what the step names: the tool aims at an item or a button and presses a moment later, and the page can have moved it or changed it since, as it can for a person. Their end decides what they are, as for every run, and the row of the sequence says what the press met.

## Human check

- Every sequence that counts as a fault is fixed, or stands with its reason in `site/content/overview/known-limitations.md`.
- Look at the counts of `the run failed` and `a step with nothing to act on` before the others. A page that doesn't start proves nothing. Neither does a press on something that isn't there on WebAssembly either. `compare.test.ts` checks that the pages have every option and test id the lists name.
- A computer busy with other work makes WebAssembly late too, and its ends are what counts as right. Run the tool alone, and repeat a surprising row with `--only`.
- A new sequence that shows a fault gets a row in `tests/browser/`, which fails before the fix.
- A change to `compare.ts` keeps `compare.test.ts` (vitest) right: a wrong kind hides a fault.
