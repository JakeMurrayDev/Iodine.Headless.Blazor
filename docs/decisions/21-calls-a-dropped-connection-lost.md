# ADR 21 — Calls a dropped connection lost are sent again

| | |
|---|---|
| Status | proposed (2026-12-20) |
| Project | Iodine.Headless.Blazor |
| Decides | how a Server circuit learns that a call to the page, or its answer, was lost with a connection that dropped and came back; which calls are sent again, and how the page takes a call it may already have taken; how a part's report that was lost is sent again, and how C# takes it once |
| Affects | no requirement IDs (port notes in FLD-API-15, SLD-EVT-01, DRW-PTR-11 and CMB-API-09); ADR 04 (amends its Amendments 2026-12-17, "a twin imports again what it lost" and "an answer that doesn't come"; the attach and update contracts gain a last argument); ADR 16 (a Server call passes its own token instead of the interop's time limit) |

Everything below was settled by the fixes of issues 549 and 550, not by the owner, who may overturn it. The owner accepts the record by changing its status. Issue 549 asked for a decision record: the mechanism is new and crosses every module, so it is not an amendment of ADR 04 alone. ADR 04 gains a dated amendment that points here.

## Context

Blazor Server sends no message again after a connection that dropped and came back, and tells neither side what was lost. Messages keep their order on each side of one connection. A call lost on the way, or whose answer was lost, waits for the interop's time limit, a minute by default, and then throws.

1. **Issue 549.** A popup that opens in the half second the connection drops can stay open and answer neither Escape nor its own buttons, or not open again, until the page is loaded again. Measured with 100 ms each way and a drop 350 ms after the key, the attach of the popup's portal, the import of `popup.js` and an update were lost: no list showed, and the key did not open it. At 500 ms the calls arrived and the page made the handles, but every answer was lost: C# never got the references, so the popup showed without its script. ADR 04 Amendments 2026-12-17 had made a lost import be made again after the time limit, and left the attach and the update: "it may have arrived although its answer did not".
2. **Issue 550.** An edit whose report the connection took, or the answer to that call, left a text field, a Slider or a Drawer's snap point with a value the app never had. A value the app set afterwards was older than the edit, and ADR 04's revision rule kept it off the page until the next edit. A Combobox whose text was lost asked C# whether its text arrived (ADR 04 Amendments 2026-12-17), but an item chosen with the mouse before that answer left the lost text in the input.

The page's twins already asked C# whether a message was lost (`TwinChannel.whenUnanswered`): an answered question proves a message sent before it lost. C# had nothing of the kind.

## Decision

1. **C# asks the page (`InteropWatch`, Server only).** The interop calls of a circuit that can be sent again (an import, an attach, an update, a dispose) pass a token of the circuit's watch instead of the interop's time limit, and are grouped in rounds. Each second the open round closes. A round closed at an earlier tick that still has an unanswered call makes the watch call `Object.is` on the page, with a limit of two seconds. The page answers a synchronous call before it reads the next one, so when that question is answered every call of the rounds closed before it that is still open was lost, or its answer was. Those calls are cancelled as lost. A question that is not answered judges nothing; the next tick asks another. A page that is only slow answers the question after the calls, and nothing is sent again. WebAssembly loses nothing and has no watch. A circuit whose page answers nothing for five minutes, or whose runtime is gone, is given up: its open calls end, and its later calls have the interop's minute again.
2. **C# sends a lost call again, at most ten times.** An import is made again. An import is the one call the page answers later than the calls behind it, once the module has loaded, so a module that takes more than a second to load is imported again at each question until it has loaded (past ten times, as the twin then imports again, ADR 04 Amendments 2026-12-17); each import returns the same module. An attach is sent again with `true` after the arguments of the first, absent references and capture ids as `null` (`TwinBase.AttachWatchedAsync`); a part that left meanwhile gets the handle that does nothing. An update is sent again in the same way while it is still the handle's last; a later update carries newer options (`TwinHandle.SendWatchedAsync`). A dispose is sent again. Reads, `resync` and the calls of a module's other exports are not.
3. **The page takes each call once (`keyedAttach` in `twin.ts`).** Every module exports `attach` through it. A first attach makes a handle, as before, and lists it by its twin's reference, its element (the capture id, the element id, or none for the token form) and its options. An attach sent again returns the handle listed for the same twin, element and options, or makes it when the first never arrived. An update sent again does nothing when it carries the options and references the handle applied last, and is applied otherwise. A disposed handle leaves the list. The lint `twin-lost.lint.test.ts` holds every module to it.
4. **A part sends its last edit again, and C# makes it once.** `TwinChannel.whenLost` watches a report: from five seconds on, while its call has not settled, the channel asks C# a question every two seconds; an answer proves the report lost, or the answer to its call. The `form` module's `input` report, the `slider` module's value request and the `drawer` module's snap point request are then sent again, the last one only, with its number. C# drops a report whose number is not newer than the last it received (`FieldControlBehavior`, `SliderRoot`, `DrawerViewport`); a report without a number is not the module's. A server that is only slow takes the report and answers the question after it, so nothing is sent again. The answer to the report is an update, which C# sends again by decision 1.
5. **A Combobox writes the value it held back.** The value C# committed while a text of the person's was unanswered is held back, as it may answer that text (ADR 04's revision rule). Once the text is known lost, the held value is written, as the app's, unless the person has typed since, or the keys behind an Enter are written instead.
6. **The rule "a value older than the newest edit is never written over it" stays** for a server that is only behind. Nothing above decides by time alone.

## Consequences

- A popup whose attach, update or import the connection took works after the reconnect, or is closed and opens again, within some three seconds of the reconnect. An edit the connection took reaches the app, once.
- A call whose answer was lost leaves one JavaScript object reference that nothing releases, on the page, until the page unloads.
- The first attach and update keep their arguments; only a call sent again has one more. The contract tests of the twins still see the first.
- On Server a watched call passes the round's token, so the interop creates no time-limit timer for it, and adds its argument array and an entry in the round's list. That cost is not measured: the allocation budgets run in process, where there is no watch (ADR 16). A busy circuit makes a round per second.
- An app's handler that runs long does not make the page send its edit again: the report's call settles as soon as C# takes it.
- A dispose or an update the page receives after its handle has gone is dropped, as before.

## Considered options

| Option | Why not |
|---|---|
| Ask the page, after a reconnect, which handles it has, and attach those it lacks | Blazor tells a library nothing of a reconnect (`circuitHandlers` has no such hook, and the reconnection handler is Blazor's private object), and the page cannot know of an attach it never received |
| Make every attach and update safe to receive twice by its own module | Twenty-four modules, each with its own idea of "the same"; the generic wrapper keys by what C# already keys by |
| Send again after a fixed time without an answer | A server that is seconds behind looks the same; ADR 04 Amendments 2026-12-17 records the damage two such versions did |
| A `CircuitHandler` on the server | The library references only `Microsoft.AspNetCore.Components.Web` (ADR 10) |
| Show the app's value after a lost edit instead of sending the edit again | Kept only for the Combobox (decision 5), whose text the keys behind it may have overtaken; elsewhere the edit is the person's and safe to send |

## Verification items

- [L2] `InteropWatchTests`: an attach sent again with `true` after its arguments, an update sent again while it is the last, an import made again, and a slow page not sent anything again (red with the watch off: each call waited past the test's bound); a module that loads slowly imported again until it has loaded.
- [L2] `FormTwinWiringTests` "port: an edit the module sends again is made once", `SliderRootTests` "port: a request the module sends again is made once", `DrawerViewportGestureTests` "port: a snap point request the module sends again is made once".
- [L3] `twin.test.ts` ("keyedAttach", "whenLost"), `twin-lost.lint.test.ts`, and the titles with "the connection took" in `form.test.ts`, `slider.test.ts` and `drawer.snap.test.ts`; `combobox.test.ts` "port: a value committed after the text was lost with the connection is written, and one before the loss is known is written once it is known".
- [L4] `lost-message.spec.ts`: "port: the menu works after the connection dropped … ms into its opening", the same for the select and a dialog at 150, 350, 500 and 800 ms; "port: the text typed into an Input reaches the app after the connection took it", "port: the step of a slider reaches the app after the connection took it", "port: the snap point a swipe chose reaches the app after the connection took it", "port: the item a click chose shows in the input of a Combobox whose text the connection took".
