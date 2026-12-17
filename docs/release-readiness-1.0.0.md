# 1.0.0 release readiness

Date: 2026-12-18. Compared with `v1.0.0-rc.2`, whose files are those of `f94dd56f`. The result is in this working tree, not committed.

## 1. Verdict

**1.0.0: NO-GO until the open issues are fixed. A release candidate: GO after the actions in section 6.**

Eighteen findings are open. I had rated them P2, and you decided that they must be fixed before 1.0.0, in a session of their own. They are filed as issues [540](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/540) to [557](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/557); section 2, "P2 not fixed", links each one. Three of them, 540, 549 and 550, I should have rated P1 or asked you about: by the brief's wording they are reproducible faults.

Four more things stand before 1.0.0, and only you can clear them:

1. Three decisions can't be undone once 1.0.0 is out (section 6, 1 to 3).
2. The workflows that build, check and publish the package are changed, and they have never run on GitHub.
3. rc.2 could end a Server connection in several ways, and a lot has changed to fix that. I recommend one more release candidate, so that somebody uses this code before it becomes stable.
4. Nobody has used the library in Safari, on an iPhone or iPad, or with a screen reader. You can ship without that if the release notes say so. The draft does.

What the verdict rests on:

- Every finding rated P0 or P1 is fixed, and its test fails without the fix (section 2).
- The whole suite ran on the final combined library code. One Firefox test failed, because of a limit in the test host (section 4).
- Every workstream was reviewed by an agent that had not written it. Their P0 and P1 findings were fixed and reviewed again; the last review found none. A reviewer also checked an earlier version of this report against the logs.

Nothing was tagged, published, deployed or pushed, and no repository setting was changed.

## 2. Findings

Severity as the brief defines it. "Public" means the fault is in the published 1.0.0-rc.2. Each row's test failed before its fix.
Commits are those of the working branch; your working tree holds the result without them.

### P0: ended the Server connection

| Component | What a user saw | Cause | Fix | Guard |
|---|---|---|---|---|
| Checkbox, Switch, Radio, Combobox and Autocomplete clear button, 42 parts whose element is replaced. Public | The page stopped answering when one of them left the page while its script was loading | The part used its script connection after it had been disposed, or disposed two in turn | `6235ae39`, `63771fa8`, `461a488a`, `fc8b9f83` | `RemovedTreeTests`: 57 trees, each removed after every single answer of the browser (2,089 positions) |
| Every part with a script, when the Server connection drops for a moment. Public | The page reconnected, and about a minute later it stopped answering | A part removed while offline waited for the browser; the timeout ended the connection | `09ee8a71` | `TwinTeardownTests` |

### P1

| Component | What a user saw | Cause | Fix | Guard |
|---|---|---|---|---|
| Any part turned off, or given another element, while loading. Public | Server: the connection ended. WebAssembly: an unhandled exception | The script found no element and nobody caught its error | `bfbe92c1`, `ace6923b`, `1c0d524b` | `RemovedTreeTests`: 128 parts by reference, 168 and 182 by id |
| `Input`, `FieldControl` on Server. Public | Pasting more than about 32,000 characters reconnected the page without end | Blazor sends the whole text with the focus event, over the 32 KB message limit | `2fe94ace` | `field.spec.ts` |
| Setup documentation. Public | HTTP 500 on the first page of a Web App with WebAssembly or Auto | The docs registered the services in the client project only; prerendering needs both | README, NuGet README, quick start, guide, samples, XML docs | Consumer applications built from the packed library, per hosting model |
| Package. Public | A test file appeared in every project that references the package | The Razor SDK packs `.json` files as content | `82b626d5` | `assert-package.mjs` fails on any file nobody listed |
| Popups, Release build on Server. Public | Focus returned to the wrong element | The Release script lacked an export that C# calls | `1391ca4c`, `b395f8f8` | Build-time export check; the browser suite on the published Release build |
| Dialog, Menu, Select and other modal popups, on a Server page that resumes in a new circuit. Public | The page stayed locked, with the old popups still on it | Nothing disposed the old circuit's scripts | `162c366a`, `b395f8f8` | `initializer.test.ts`, `scenarios.lifecycle.spec.ts` |
| Popup triggers. Public | The first press on a page that had just become interactive did nothing | The trigger's script attached a round trip after the render | `043bdb19`, `37b7ffab`, `cd515ce8` | L3, `scenarios.lifecycle.spec.ts` |
| Popover, Select and Menu on Server with delay. Public | Escape right after opening did nothing, or closed the dialog around the list and lost its form | The open had not reached the part that handles Escape | `6e913263`, `b7a8665f`, `e478ec2e` | L2, L3, `scenarios.overlays.spec.ts` |
| Dialogs and menus opened from one another. Public | After closing, the focus was on the page instead of the button that opened them | The return target was an element that had been hidden or removed with its popup | `7f8b7be3`, `fd27a614`, `43ffb97a`, `09767791`, `ac2a4da0`, `62ac6b28`, `ba5981e4` | `focus-manager.test.ts`, `scenarios.data.spec.ts`, `scenarios.overlays.spec.ts` |
| Menu or Select whose row is deleted while it is open. Public | A script error in the page | A positioning pass measured an element that had gone | `6d05f137` | L3 |
| `Button` that has just become enabled, Server. Public | It looked enabled and ignored a click | The script learned of it a round trip later | `914c61c0` | `button.test.ts`, `scenarios.settings.spec.ts` |
| `Input` on Server. Public | Text typed while the field was loading went back to an earlier version | The render of the first letters came after the next ones | `2ef610f4` | `InputHandoverTests` |
| Every part below unchanged content. Public | Changed settings, objects changed in place, requested renders and a disabled field did not show | The render skip of 11 December asked too little before it skipped | `054ddedc`, `45367206`, `9616ed46`, `f43aca25`, `dadb71fd`, `fa6791dd`, `fdfeaab9` | `StaticContentEquivalenceTests`: the skip on and off must give the same markup and options |
| Every part. Public | A removed page stayed in memory until another part rendered | A pooled workspace kept the last rendered part | `54314385` | `RemovedTreeTests`, `soak.spec.ts` |
| `FieldLabel` inside `NumberField`. Public | Clicking the label did nothing | Same render skip | `1fb02ebc` | `accessibility` specs |
| Combobox opened with its trigger | The page hid the focused input from screen readers (`aria-hidden`) | The port left the trigger as the reference after the press | `c68877ff` | `accessibility` specs |
| Combobox | The first character typed after Escape was erased | A label update was still pending | `5629cff0` | L2, L4 |
| `MenuRadioGroup` disabled at run time | The page marked its items as available | An item kept the state of its last parameter set | `b2756eb0` | `StaticContentEquivalenceTests` |
| Disabled `PopoverTrigger` that is no native button. Public | It opened on click | Its click options were sent while disabled | `a77750df` | L2, L4 |
| Forms on a busy Server connection | A submission judged the value before the last edit, and sent the new one | Blazor queues renders while ten are unacknowledged | `705b9cfb`, `c428fd44` | `HeldBackRenderTests`, forced-state titles in `field.spec.ts` |
| `Input` whose app changes the text (upper case, a mask), Server | Letters were lost at normal typing speed | The answer to one key was written over the next ones | `bdbf6d3b`, `5ac677cf` | L3, `scenarios.pace.spec.ts` |
| Select, Menu, Combobox on Server with delay | The first keys after opening acted on the wrong item | Keys arrived before the list knew its selection | `6a2904e0`, `9b0352ca`, `43666ec3`, `09c30ab1`, `f53677dc`, `ab8d4f40`, `b6e3111b`, `56fdbbbb`, `d04577a9`, `96053ab5`, `fb406a09`, `93103875`, `cdbbbf33`, `bb2138c3`, `266435e4`, `57aec5aa` | L3, `scenarios.keys.spec.ts`, `scenarios.pace.spec.ts` |
| Combobox with chips, Autocomplete, on Server with delay | Keys typed on after Enter stored a value nobody chose | C# runs the Enter a round trip later, and the next keys ran before it | `6e3e1048`, `f057f4b5`, `c629d7ed`, `1c284682` | L2, L3, `scenarios.keys.spec.ts` |
| Select, Menu, Menubar, Combobox on Server with delay. Public | Tab, Shift+Tab or a press elsewhere right after Enter lost the choice; the list then took the focus from the next field | The list dropped every key it held once the focus left, the Enter too; on a page's first open the popup's focus manager, which attaches last, closed the list before the Enter ran | `e670f816`, `18967aed`, `10fff074`, `0b50aeae` | L3, `scenarios.keys.spec.ts` |
| Combobox and Autocomplete with `AutoHighlight`, on Server with delay. Public | Enter within about 120 ms of the last letter (at 100 ms there and back) chose nothing and emptied the field; after Backspace it chose the first match of the text before. All 72 tries within that time were wrong before the fix, and none after. After a wrong letter and Backspace, or with `KeepMounted`, the keys after the next letter were lost too | The Enter ran before C# had highlighted the first match, the answer to the text reached the page before the list's new items, and the close of the emptied field took the next keys with it | `2a38f804`, `f073c7ee`, `755e69b1` | L2, L3, `combobox.root-b.spec.ts`, `autocomplete.spec.ts` |
| Select, every open after the first, on Server with delay. Public | The popup showed 28 px left and 68 px low for a round trip, then jumped over its trigger. At 100 ms there and back that is a tenth of a second on every open. An Enter within a round trip of the close opened nothing | The popup stays mounted after its first open. Its script waited for C#'s message to place it, while the general positioning script had already shown it under the trigger | `28ead47a`, `f81c1291` | L3, `select-aligned.spec.ts` (red 5 of 5 on rc.2; the title that opens again at once, 12 of 12). What each frame shows, at 50 ms each way: `probes/sel4-*.log` |
| Select, Menu and Toast on WebAssembly, while the library's scripts still load. Public | The first open of a modal Select or Menu left the page behind it scrolling. A toast with an exit animation that closed in that time stayed on the page. With the script held back it happens every time on rc.2; on a busy processor 4 of 900 loads went wrong on rc.2 | Several renders wait for one script. On WebAssembly .NET resumes them newest first, and each sent its own options, so an old render had the last word | `e6aab726`, `d0668657` | L2, `popup-attach-order.spec.ts`, `toast.root.spec.ts` |
| Combobox opened again within a moment of a choice, on Server with delay. Public | The list started from another item than the chosen one, and the next Enter chose it: after `l`, Enter, an arrow and Enter the field held "Lima" or "Bern" and not "Oslo" | The chosen item kept the place it had in the filtered list | `f073c7ee` | L2, `combobox.root-b.spec.ts` |
| Combobox opened right after its text was deleted, on Server with delay. The wrong item is public, the wrong choice is from this branch | After Backspace over "Paris" and an arrow key, the list opened on Paris. In rc.2 a quick Enter then did nothing; in this branch it chose the deleted Paris again. WebAssembly chooses the first item, and Server now does too | The list read the chosen item's place a round trip after the text was deleted, so behind the key that opened it. This branch made it worse by keeping the keys typed while a list opens | `38d22091` | L2, `combobox.root-b.spec.ts` (red on rc.2) |
| Menu with a link or a button before its items, both modes. Public | Opened from the keyboard, the focus stayed on that element and not on the highlighted item: 127 of 160 openings in rc.2, 0 of 160 now. With `KeepMounted` it still stays there; from its code, Base UI does the same | The popup's first focus and the list's highlight each moved the focus, in no fixed order | `4531b990`, `6a8a0daa` | L3, `menu` specs |
| NumberField, OTP Field on Server with delay | 5, arrow up, 3 gave 53, not 63; OTP digits went to the wrong slot | An edit was read against text the server had already changed | `915abaec`, `ed31fedb`, `f9dd1ec1`, `8788a0bb`, `895909e5`, `c3789770`, `07d26064`, `eb888b74` | L2, L3, `*.latency.spec.ts` |
| NumberField in a plain form, OTP Field with `AutoSubmit`, when the Server connection drops for a moment | The form posted the number from before the last key although the page showed the right one; a complete code was never submitted | Blazor does not send lost messages again, and the next answer did not name the hidden value | `6cba15a3` | L2, L3, `number-field.latency.spec.ts` with a connection that really drops |
| A form with a NumberField or OTP Field, on Server with delay | Submitting right after the last key posted the value from before it, or an incomplete code | The form took the hidden input before C# had answered | `8788a0bb`, `7069969f`, `7b7995a9` | `held-submit.test.ts`, `number-field.latency.spec.ts`, `otp-field.latency.spec.ts` |
| Combobox in Firefox | An emoji or dictated text did not open the list | Firefox sends the last input event after the composition ends | `2af21619` | L3, Firefox suite |
| Public API | Nothing stopped a later 1.x from breaking apps by accident | No comparison with anything | `af010572` and the source-compatibility project | 8,932 recorded symbols, package validation, component contracts |
| Release checklist and CI | The checklist tagged the wrong commit; the red check passed on code it could not judge; compatibility tests never ran | | `bab8342d`, `91e723c0`, `18dcf848` | `.github/scripts` tests |
| Tabs, when the Server connection drops for a moment. Public | A tab whose click was lost could not be chosen again; only another tab freed it | Its script waited without limit for an answer that Blazor does not send again | `089401e0`, `3a34a323` | L3, `lost-message.spec.ts` (red on rc.2) |
| Every popup, when the Server connection drops for a moment. Public | A popup whose Escape was lost no longer closed on Escape | As above | `089401e0`, `3a34a323` | L3, `lost-message.spec.ts` (red on rc.2) |
| Menu, Select, Combobox, when the Server connection drops for a moment. **This branch only: I introduced it** | After a lost press, no key opened the list again until the page was loaded again. In rc.2 the third press did | This version holds the keys pressed while a list opens, and the lost opening never ended. I found it on 17 December with a probe that cuts the connection at chosen moments; no test had done that | `089401e0`, `3a34a323` | L3, `lost-message.spec.ts` (its first 15 titles all failed on the branch before the fix) |
| Text fields, Slider, Combobox, Tabs and every popup, on a Server that is more than five seconds behind. **This branch only: I introduced it, twice** | Old text was written over newer text. After that was fixed: a Combobox chose an item nobody had picked, a popup the person had closed opened, and a click back on the first tab was ignored | My first two fixes for lost messages took five seconds of silence for a loss, and a slow server looks the same. The reviewer found both. The page now asks the server a question and goes by the answer. A third and a fourth review found smaller faults in that, fixed as well: for example, a press outside from before the loss still closed a list the person had gone back to | `e4b9397a`, `3a34a323`, `c183b906`, `38d22091`, `0989e468` | L3, `lost-message.spec.ts` with a server that stops for seven seconds |
| Every part with a script, when the Server connection drops while that script loads. Public | The part never got its script, however often it rendered; of a popup, most parts were left without one. Now the script is asked for again once Blazor's limit of a minute has passed | The lost import was kept as failed. My first fix let the next attach ask again, but most parts attach only once; the reviewer of that fix found it | `66e2fb3d`, `99dc2eab`, `dfad8035` | `RemovedTreeTests`, every family with every script lost once; `TwinModuleCacheTests`, `FocusManagerBehaviorTests` |
| Drawer opened by a swipe, when the Server connection drops for a moment. Public | After a slow swipe whose open was lost, no swipe opened the drawer again | Its script waited without limit for an answer that Blazor does not send again | `8c4f3419`, `3a34a323` | L3, `lost-message.spec.ts` (red on rc.2) |

### P2 fixed

| Component | What a user saw | Fix |
|---|---|---|
| Parts below unchanged content | Text stayed in the old language after a culture change; changed delays, `KeepMounted`, comparer, `Virtualized` and nonce did not reach every part | `85d25783`, `beb27843`, `06f57324`, `ed86f657`, `0ea318f7`, `cd6945de`, `fbd8eafc`, `91424f99`, `26a22cdb` |
| 43 parts with a button's behaviour | No answer to Space or Enter after `Render` gave a mounted part another element | `1c0d524b`, `5ac677cf` |
| Select in a Field, Server | Escape and then a quick Tab left the field without its `OnBlur` validation | `72d543a6`, `3cc40b97` |
| Combobox in a Field | A validator ran twice per choice, first with the old value | `4ac68cf9` |
| Autocomplete and Combobox on Server with delay (from this work, not in rc.2) | A letter typed after Enter landed behind a later arrow, paste or select-all | `e670f816` |
| Select's allocation test | Failed now and then by 440 bytes | A garbage collection just before a change costs 880 bytes, on rc.2 too. The test now holds collections back while it measures; the limit is unchanged: `3740d8a0` |
| Menubar | An open submenu did not hand the arrow keys to the bar; pressing the second trigger of a shared menu closed it | `daa4aaad`, `26616111` |
| Menu with a submenu, Server | Closing the submenu lost the place in the parent menu | `784d14f7` |
| Menu with a filter, Server with delay. Public | An arrow key pressed as the menu closes opened it again; a letter typed then stayed as the filter of the next opening; with `KeepMounted`, the first keys typed after opening were lost; keys typed on a trigger that did not open the menu were lost, in both modes. A menu that `OnValueChange` closes kept its filter; on WebAssembly, a kept-mounted one with `@bind-Open` highlighted no item. A text the page refused stayed in the input when the connection dropped at that moment | `da0d9bb3`, `8a4d1fb7`, `50e4fc4f`, `52f65064`, `b2463270`, `8da0aea1` |
| `FinalFocusResolver` in every popup, both modes. Public | With `@bind-Open`, or when the app closed the popup itself, it was skipped, called too late, or told the wrong cause, so the focus could go to the trigger. A `Combobox` called it at every render, with how the popup was opened | `50e4fc4f`, `16a5942d`, `3de48627` |
| Combobox whose items carry an `Index` (a virtualized list), Server. Public | An arrow key right after filtering could move the highlight to the wrong item, and `Enter` chose it. Rare: once in a full run | `83901dc0` |
| Navigation Menu | The menu could switch again on the way from a trigger to its popup | `13017b05` |
| Tooltip, Preview Card on Server | Closed and stayed closed when the focus left and came back at once | `b6fac252` |
| Combobox, menu filter, OTP Field with an input method | Text taken twice or not at all in Firefox | `cf8f03e6` and the Firefox work |
| Select in Firefox on WebAssembly | Tab out of an open list reported two closes | `6b563207` |
| Toast on WebKit | The edge buttons had `aria-hidden`. Not tested with VoiceOver | `44d014e0` |
| Demos and examples that apps copy | Pale placeholders, controls without names, 12 pages with code that did not compile | `f93afe16`, `88503219`; every example is now compiled in CI |
| Documentation | No pages for limitations, troubleshooting, support, performance or security reports | Four new pages and `SECURITY.md` |
| Portals, Navigation Menu and Combobox, found while fixing the Select and Menu fault above. Public | A portal whose container changed twice while its script loaded stayed in the wrong one (WebAssembly). The other two were seen in component tests only: a Navigation Menu part with a replaced element kept older options, and Enter in a Combobox could ask for a submit without naming the form | `d0668657`, `05dcd73f` |
| Drawer and Toast swiped away, when the Server connection drops at that moment. Public | The drawer or toast stayed where the finger left it | `8c4f3419`, `3a34a323` |
| Dialog or Popover whose close was lost with the connection (from this work, not in rc.2) | Five seconds later the focus jumped from the field the person had gone to back into the popup | `c769a0b3` |

### P2 not fixed

| Component | What a user meets | Why it stays |
|---|---|---|
| [#553](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/553) 91 parts with `Render`, 49 with `Enabled` | A mounted popup, list or input part that gets another element loses some browser behaviour | Older than the recent performance work; a rewrite of how parts attach. Documented, with `@key` as the way round |
| [#551](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/551) Select with a focusable element before its list | Opened by keyboard, the focus lands sometimes on the option and sometimes on that element, in every browser: on the option in 41 of 160 openings in rc.2, 56 of 160 now | Needs the owner's rule for which one is right. Base UI seems to choose the element; the highlighted option is easier to use. Documented |
| [#540](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/540) Menu, Menubar, Select and Combobox with chips, on Server with delay | Escape or a switch of menus, and choosing again without any pause, can choose another item or run another menu command. A field shows the wrong item; a menu shows nothing | This version applies keys that rc.2 mostly lost, and sometimes to the wrong list. I ran eight sequences known to go wrong, at 120 and 200 ms a key and 100 or 200 ms there and back, 24 cases in all. A wrong item or command: 7 here, 2 on rc.2. The result WebAssembly gives: 8 here, 5 on rc.2. In the rest, nothing was chosen or a choice was missing. The keys belong to a list that is closing. Documented |
| [#542](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/542) Combobox and Autocomplete, on Server with delay | Enter pressed within a round trip of Escape can still choose the highlighted item, and the form isn't submitted | rc.2 does the same. The page learns that the list closed one round trip after the key. Documented |
| [#541](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/541) Combobox and Autocomplete with `AutoHighlight`, on Server with delay | An arrow or Enter right behind the Backspace that empties the field starts from no item. Of three such sequences at 75 ms a key and 100 ms there and back, rc.2 chooses the right item in one and this version in none. The reviewer of Combobox compared 966 key sequences of all kinds, at pauses of 40, 75 and 130 ms: rc.2 ends differently from WebAssembly in 505 of them, this version in 228 (`reports/reviews-2026-12-17.md`, item 12; the reviewer kept no log) | The page would have to keep the list's place for an emptied text, in both halves of the code. I didn't want to change that so late. The field shows the item it chose. Documented |
| [#543](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/543) Autocomplete that completes its text, on Server with delay | Backspace right after Escape shortens the completed text, not the typed one | rc.2 does it too, though not in the same sequences. The typed text comes back a round trip after the list closes. Documented |
| [#548](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/548) Select whose value changes in the step that opens it, on Server with delay | The popup lines up with the old item's text for a round trip, then moves | rc.2 shows every later open in the wrong place. Documented |
| [#557](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/557) One Scroll Area test | "detects a viewport that is already hovered on mount" passes with the code it names removed | The scrollbar shows as it should. The test, which is Base UI's, can't tell which code makes it |
| [#544](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/544) Combobox with `FilteredItems`, opened again within 40 to 300 ms of a choice, on Server with delay | The list can open with no highlighted item, and Enter then submits the form | Smaller than the fault fixed for `Items`, and rc.2 does it too. C# can't match the chosen item before the page has filtered again |
| [#545](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/545) Combobox and Autocomplete with `AutoHighlight` whose page renders and filters the items itself, on Server with delay | Enter right after a correction can choose the first match of the text before | rc.2 does the same. C# can't know that a text will change items it doesn't have. `Items` or `FilteredItems` avoids it. Documented |
| [#546](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/546) Menu whose trigger is connected through a `Handle`, on Server with delay | Tab right after Enter: the item doesn't run, or the menu stays open | rc.2 does the same. The keys meet the trigger before it knows its menu. Documented |
| [#552](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/552) A popup closed before its focus script has attached, both modes | The focus stays on the trigger or ends on the page itself, and `FinalFocus` isn't used | 10 to 50 ms after it shows on WebAssembly, longer for a page's first popup on a slow connection. rc.2 does the same. Documented |
| [#547](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/547) Select, on Server with delay | A click elsewhere, or a return to its button, within the same moment as the Enter that chooses can lose the choice | Seen at 15 ms a key, not at 120. rc.2 loses the choice at both. Documented |
| [#554](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/554) Open Combobox of 1,000 items | About 2,000 JavaScript calls at opening | Performance only; virtualize long lists |
| [#555](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/555) `PopupHandle.OpenAsync()` with no Root | Does nothing, silently | API behaviour, documented in Troubleshooting |
| [#556](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/556) A library script that cannot be loaded | On Server the connection ends, as with any Blazor component | Needs a decision of its own; documented |
| [#549](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/549) Dialog, Menu, Select and other popups, when the Server connection drops in the half second in which they open | The popup can stay open and answer neither Escape nor its own buttons, or not open again, until the page is loaded again | rc.2 does the same (`probes/drop2-*.log`). The server's message that attaches the popup's script is lost, and nothing sends it again. The fix is to attach again after a reconnect, a new mechanism I didn't want to add days before a release. Documented |
| [#550](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/550) Text fields, Combobox, Slider and a Drawer with snap points, when the Server connection drops at the moment of an edit | The control keeps showing the edit the app never received, also when the app sets another value, until the next edit. An item chosen in a Combobox some seconds later does show | rc.2 does the same, and there the chosen item doesn't show either. A Combobox learns that its text was lost; a text field and a slider don't ask yet. I left them as they are this close to the release. Documented |

## 3. What changed

812 files: 320 new and 492 changed, with 51,589 lines added and 2,026 removed. More than half of the added lines are tests. Of the 21,958 lines added under `src/`, 8,932 are the recorded public API, and 6,466 are tests of the scripts.

| Area | What is new | Where |
|---|---|---|
| Library | The fixes of section 2. No new dependency | `src/Iodine.Headless.Blazor/` |
| API protection | 8,932 recorded public symbols, checked at each build; package validation against a baseline version; consumer Razor and C# code that must keep compiling; recorded markup, `data-*` attributes and CSS variables of each family | `PublicAPI.Shipped.txt`, `tests/Iodine.Headless.Blazor.Tests.SourceCompatibility/` |
| Packed library in real apps | Server, WebAssembly, Auto and standalone apps built from the `.nupkg` in an empty folder, opened in a browser; also compiled ahead of time | `tests/consumers/` |
| Real-world scenarios | Account settings, data management, nested overlays and page lifecycle, in both render modes and with network delay | `tests/browser/scenarios.*.spec.ts` |
| Typing at a person's pace on a slow connection | Key sequences in NumberField, OTP Field, Select, Menu, Menubar and Combobox, compared with what WebAssembly gives | `*.latency.spec.ts`, `scenarios.keys.spec.ts`, `scenarios.pace.spec.ts` |
| Firefox and WebKit | A suite of the titles that depend on the browser, with a list of what is left out and why | `tests/browser/cross-browser.ts`, `cross-browser.yml` |
| Accessibility | axe-core over 41 states, behaviour tests, and 14 manual flows for five combinations of browser and screen reader | `tests/browser/accessibility*.spec.ts`, `tests/accessibility/manual-matrix.md` |
| Render skip | One test compares the markup of every component with the skip on and off | `StaticContentEquivalenceTests` |
| Documentation | Known limitations, troubleshooting, performance, support policy, security policy; setup for each hosting model; every example compiled in CI | `site/content/`, `SECURITY.md`, `site/snippets/` |
| Release | A step-by-step checklist, checks of the version and commit of the published file, draft release notes | `.github/RELEASING.md`, `.github/workflows/`, `RELEASE_NOTES/1.0.0.md` |

### Decisions taken without you

All are recorded with the words "settled by the release-readiness work, the owner may overturn it".

- The render skip of rc.2 stays on. It now notices changed settings, changed culture and objects changed in place ([ADR 16](decisions/16-performance-practices.md)).
- On a slow connection the library aims for the result WebAssembly gives, and gets it far more often than rc.2, but not always (section 2). Typed edits are replayed in C# in their order, keys wait for a list that is opening, and a form waits for the values it posts ([ADR 04](decisions/04-js-interop-boundary.md)).
- Focus reports no longer carry the control's text ([ADR 04](decisions/04-js-interop-boundary.md)).
- Firefox and WebKit run in a workflow of their own, which doesn't block a merge yet ([ADR 11](decisions/11-continuous-integration.md)).
- The compatibility promise and how it is checked ([ADR 20](decisions/20-stable-release-compatibility-and-verification.md), still "proposed").

### Public API and compatibility

Compared with rc.2:

- **One binary break:** `AttributeValue.FromFrameValue(object?)` is no longer public. `FromObject` replaces it.
- **Four parameters are required now:** `MenuRadioItem.Value`, `ContextMenuRadioItem.Value`, `ComboboxCollection.ItemContent` and `AutocompleteCollection.ItemContent`. Leaving one out gives a warning.
- **Added:** `Current` and `Previous` in three viewport attribute classes.

The release notes have all of them, with what to change.

## 4. Verification

All figures are from the final library code, commit `5c76cf1a` in the bundle, on one Mac (Apple silicon, .NET SDK 11.0.100). The one commit after it adds this report.

### Suites

| Layer | Passed | Failed | Skipped |
|---|---|---|---|
| Unit tests (.NET) | 1,534 | 0 | 2, run apart under invariant globalization: 3 passed |
| Component tests (bUnit) | 7,687 | 0 | 376 |
| Allocation budgets | 54 of 54 classes | 0 | 0 |
| Source generator | 147 | 0 | 0 |
| Source compatibility of consumer Razor and C# | 284 | 0 | 0 |
| Scripts (vitest) | 3,300 | 0 | 4 |
| The packed library in new Server, WebAssembly, Auto and standalone apps | 97 | 0 | 0 |
| A subset of these again, with the standalone app compiled ahead of time | 48, of which 14 on that app | 0 | 0 |
| Documentation site | 7 | 0 | 0 |
| Chromium 156, Server and WebAssembly, Debug | 11,224 | 0 | 939 |
| Chromium 156, the published Release build, without 56 runs that need the Debug build | 11,170 | 0 | 937 |
| Firefox 157, risk-based suite, Server and WebAssembly | 6,190 | 1 | 284 |
| WebKit 27.2, risk-based suite, Server and WebAssembly | 6,106 | 0 | 369 |

Also without errors: both linters, the type check, every documentation example compiled, the site export, the package with and without Node, the check of the package's content, and the wording patch for the stable release.

**One test failed, and the fault is in the test host, not in the library.** "filters what is typed after a reconnect when the connection dropped as a kept-mounted menu opened" found the menu closed, in Firefox on Server. Blazor keeps at most 100 disconnected sessions, and a long run in Firefox leaves more than that behind. The server then had no session left to come back to, and gave the page a new one, in which the menu is closed. I logged the messages of 300 repeats at high load: 20 failed, and each of those had been given a new session; none of the 280 that passed had. With the limit raised in a copy of the test host, all 300 passed. Run by itself the test passed 100 of 100 times. The test host still has the default limit, so a long Firefox run can fail this way again (section 5).

**Skipped tests.** Each says why. In Chromium, most need the Server connection, which WebAssembly doesn't have (918 of the 939 are on WebAssembly). Of the component tests, 376 cells of a matrix don't apply to parts that aren't buttons. In Firefox and WebKit, many need something those builds lack, such as a pen or a slowed processor. Others are left out because the browser itself behaves differently; the differences a user can meet are on the Known limitations page. `tests/browser/cross-browser.ts` lists them all with reasons. The four script tests need a real browser's layout.

### Do the new tests prove the fixes?

I ran the new tests against the library code of rc.2. Those that prove a fix must fail there. Tests marked as guards hold behaviour that rc.2 has already, so they must pass there.

| Layer | New tests not marked as guards | Failed on rc.2 | Passed there | Not judged |
|---|---|---|---|---|
| Unit tests | 41 | 5 | 0 | 36, for functions that rc.2 doesn't have |
| Component tests | 722 | 328 | 389, see below | 5, not run |
| Scripts | 344 | 344 | 0 | 0 |
| Browser | 646 | 641 | 5 | 0 |

The project's `red-check` job gives a better figure than it should: the unit and component test projects don't compile against rc.2, and it then counts all their tests as failing. An earlier draft of this report did the same. For this table I adapted the few lines that need new code, so that the rest could run. In the same way I judged 107 script tests whose files don't load against rc.2. Up to 27 of the 344 script tests fail there only because they call a function that rc.2 doesn't have.

- 379 of the component tests that pass on rc.2 are rows of three matrices that remove every component in every state and look for leaks. They cover the components that never leaked too.
- The other 10 are Number Field and OTP Field tests that send messages only the new scripts send, so their result on rc.2 proves nothing either way. The browser tests prove those fixes.
- 86 other tests also passed on rc.2 and had no mark. They are now marked as guards of behaviour that rc.2 has. Eight marked as guards failed there, and lost the mark.

All 71 component tests, all 716 browser tests and 114 of the 115 script tests marked as guards pass on rc.2. The last one, "an initial focus held for a close that was lost leaves the focus on the control pressed outside" in `focus-manager.test.ts`, can't run there, because it calls a function that rc.2 doesn't have. Its mark should go (section 5). The five browser tests that passed depend on a fault that rc.2 shows only sometimes:

| Test | In the full run on rc.2 | Alone on rc.2, 12 runs |
|---|---|---|
| `otp-field.latency.spec.ts`, "digits after the field was cleared, 100 ms each way", Server | passed, should fail | failed 1 |
| `scenarios.lifecycle.spec.ts`, "navigation between interactive pages with a popup open", 0 ms, Server | passed, should fail | failed 1 |
| `scenarios.data.spec.ts`, "a row of another page deleted from its menu, and brought back from the toast", 0 ms, WebAssembly | passed, should fail | failed 8 |
| `otp-field.latency.spec.ts`, "AutoSubmit posts a code with a digit too many, 100 ms each way, 120 ms a key", Server | passed, should fail | not run alone; it failed in both earlier full runs |
| `scenarios.overlays.spec.ts`, "the whole project flow by keyboard, one Escape per level", 0 ms, WebAssembly | passed, should fail | not run alone; it failed in one of two earlier full runs |

So the first two show their fault too rarely to prove much. Some 20 other tests also give mixed results on rc.2. `reports/scenarios.md` has them with counts.

`docs` and CI treat this strictly, so the `red-check` job will probably be red on your pull request (section 6, step 10).

### Intermittent failures

I followed each one I saw. None was hidden by a retry, a longer timeout or a skip. A few tests now wait for what they test, where they read the page too early. Two have no known cause.

- **Select's allocation test** failed now and then by 440 bytes. A garbage collection just before the measurement costs 880 bytes, on rc.2 too. The test now holds collections back while it measures. The limit is the same.
- **A menu filter test on the Release build** failed 2 of 6 times in one busy run, and never alone. It was a real defect, in rc.2 too: on Server an arrow key pressed just as the menu closes opened it again. With 30 to 100 ms added each way it failed every time. Fixed, see the findings.
- **Two menu tests and a Combobox test** failed once each in the last full run over the popups. Both causes were real defects, in rc.2 too. In a menu with a link before its items, the focus usually stayed on the link: 127 of 160 openings on rc.2, 0 of 160 now. In a Combobox whose items carry an index, the highlight could move to the wrong item just after filtering. Fixed, see the findings. All three tests then passed 80 times each.
- **A Select test on the Release build, WebAssembly,** failed once in the last complete run but one: its second press on the trigger hit the popup's backdrop. It was a real defect, in rc.2 too: an old render had the last word over a newer one. 18 of 1,800 page loads on a busy processor went wrong before the fix, and 0 of 1,800 after it. The same fault turned up in Menu, Toast and portals. Fixed, see the findings. I then ran everything once more.
- **Three Firefox tests** failed once each in a complete run. Two read the page too early and now wait for what they test. The third showed a real fault: a Select that opens again was drawn beside its place for a frame. Fixed, see the findings.
- **"ScrollArea inside Dialog keeps the focus trapped"** failed once in an earlier complete run. It read the focus before the dialog had taken it, which happens once the script for that has loaded. With that script held back, the old test fails every time, and the corrected one, which waits for the focus, passes. The moment is real, though: until that script has loaded, an open modal dialog doesn't hold the focus. rc.2 does the same, and the Known limitations page says it.
- **Tests that fail on rc.2 only sometimes** show real faults of rc.2 that depend on timing. They pass on the final code.
- **Not explained:** two touch tests on WebAssembly each failed once, in a run on an overloaded machine. "should not close popover when scrolling nested popup on touch" found the popover closed, and "starts the hold once a touch press settles and ignores the compatibility click" found the number field still at 0. Neither failed again in 500 repeats of the two tests and 1,200 of copies written to catch the fault, nearly all with the processor slowed or overloaded. I don't know whether the cause is the library, the test or the machine. If one fails in CI, treat it as a defect and keep the trace.

### Accessibility

| Kind | State |
|---|---|
| Automated | axe-core over 41 states of all families. 15 entries are accepted, each with its reason in the spec: five rule violations, seven results that axe leaves to a person, and three that only WebKit has. Nothing else was found. It reads the page's structure only |
| Behaviour | Keyboard, focus and announced states are tested in Chromium on Server and WebAssembly, and partly in Firefox and WebKit |
| By hand, with a screen reader | **Not done.** `tests/accessibility/manual-matrix.md` has 14 flows for five combinations. All 70 cells say "not run" |

The project can't claim screen reader compatibility from this.

### Performance

Measured with your own benchmark project on the final code (`5c76cf1a`), on this Mac with little else running. The column "Before" is from an earlier run. "Before" is the library before the December performance work.

| | Before | rc.2 | Now |
|---|---|---|---|
| State change, Select of 30 items | 36.0 µs | 4.7 µs | 4.8 µs |
| State change, Accordion of 20 items | 90.1 µs | 7.6 µs | 7.4 µs |
| State change, Tabs of 20 | 19.7 µs | 2.7 µs | 2.6 µs |
| State change, Dialog | 9.1 µs | 3.7 µs | 3.6 µs |
| First render, Select of 30 items | 317 µs, 478 KB | 119 µs, 231 KB | 119 µs, 234 KB |
| First render, Menu of 25 items | 137 µs, 287 KB | 67 µs, 138 KB | 67 µs, 138 KB |
| Parent renders, nothing changed, Accordion | 35.7 µs | 0.25 µs | 0.26 µs |
| JavaScript calls: Accordion, Menu, Select, Tabs, Dialog | 50, 86, 111, 57, 34 | 9, 33, 47, 16, 29 | 9, 33, 48, 16, 29 |
| All scripts together, plain and gzip | | 392 KB, 148 KB | 420 KB, 159 KB |

- The gains of rc.2 are kept. The largest loss against rc.2 is 10%: 77 ns, in merging a part's `class` and `style`; a run the day before had 1% there. The next is 7%, 19 ns, in Tabs when only the parent renders.
- **The scripts grew by 7%.** Most of that handles keys pressed on a slow connection. A page loads only the scripts of the components it uses.
- All 54 allocation budgets pass and none was raised.
- After ten rounds of opening, using and removing a page, the browser holds as many elements and listeners as before.

## 5. What remains

### Not verified

- Safari, iPhone, iPad, Firefox for Android, and Firefox or WebKit on Windows or Linux. The WebKit figures are from Playwright's build on a Mac, which isn't Safari.
- Any screen reader.
- A real input method, a touch keyboard, real autofill and speech input.
- Visual Studio, and building on Windows.
- The workflows on GitHub, and the publish itself. I checked them by parsing them, by the tests of their scripts and by planting faults.
- The last keyboard fixes of Combobox (`2a38f804` to `755e69b1`) with touch, an input method or a `textarea`, and outside Chromium beyond what the suite covers.
- A dropped Server connection over long polling instead of a WebSocket, or through a proxy that delivers an old message after the reconnect. With a test proxy that did this, a press the page had given up still opened its menu nine seconds later.
- Why two touch tests failed once each (section 4, Intermittent failures).
- Two allocation budgets of NumberField were measured on this Mac only. They may need a look on the first Linux run.

### Known limitations

The site's [Known limitations](../site/content/overview/known-limitations.md) page lists what users can meet, with a workaround where there is one. Section 2 has the open findings. A few smaller gaps are only in `docs/_qa-notes.md`, in the entry of 2026-12-15.

Smaller things I left as they are, on Server with delay only:

- A Select's field can be marked as touched a moment early when Tab leaves it while an Enter is still opening the list.
- If the app then cancels that opening, the field validates twice.
- Shift+Home or Shift+End, pressed right behind an Enter that the list still holds, moves the caret and doesn't select. Found by the last review by reading, not tried.

And two in the tests. One script test is marked as passing on rc.2 and can't run there (section 4); it needs the mark taken off. And the test host (`tests/Iodine.Headless.Blazor.Fixtures/Program.cs`) keeps at most 100 disconnected sessions, Blazor's default. In a long Firefox run a test that drops the connection can fail because of that, as one did (section 4). Setting `DisconnectedCircuitMaxRetained` to 5,000 ended it in a copy. I found it after the final run and left it, so that the code you get is the code I tested.

## 6. What you have to do

In this order. `.github/RELEASING.md` has the commands and the evidence for each step.

**Before 1.0.0:** have issues 540 to 557 fixed, then run the whole verification again on that version. Issues 551, 555 and 556 need a decision from you first. A release candidate doesn't have to wait for them.

**Decide before 1.0.0.** The first three can't be undone after it.

1. **Close `PartBase<TState>` or leave it open.** Today an app can derive from it, so its 24 protected members become part of 1.x. Two reviewers recommend closing it, and so do I: you can open it later without breaking anyone. The patch is ready and tested: `artifacts/release-readiness/seal-partbase.patch`.
2. **Accept or change the support policy**, `site/content/overview/support-policy.md`, and ADR 20. They promise that 1.x stays compatible, for source and for compiled code.
3. **Say whether 1.0.0 waits** for a check by hand in Safari, on an iPhone and with a screen reader.
4. **Say whether another release candidate comes first.** I recommend it: the lost connections are in the public rc.2. For a candidate, take `VERSION=1.0.0-rc.3` in RELEASING, write its notes, and leave out step 15's wording patch and API baseline, which are for stable versions.

**Decide any time**

5. Issue 551: which element gets the focus when a Select has an input, a link or a button before its options: the highlighted option or that element. Today it varies from one opening to the next. From its code, Base UI gives it to the element. Try it there and follow what you see; I couldn't, because it means downloading its packages.
6. Whether Firefox and WebKit should block a merge once they have run on GitHub for a while.

**Merge**

7. Commit this work on a new branch from `origin/main` and open a pull request. Add the files by name or review them first, because the folder also holds changes of your own: `CLAUDE.md`, one line of `Directory.Packages.props`, `benchmarks/`, `BenchmarkDotNet.Artifacts/` and `blazor-perf-report.html`. Don't use the current branch: `main` has its content as one commit of its own (`5b3cb5cc`, the same files), so a pull request from here would list all the old commits again.
8. Read the first run of the workflows with care. They are new to GitHub.
9. Apply the decisions of 1 to 4 in the same pull request or the next.
10. Expect `red-check` to be red for the tests named in section 4. It makes `gate` red too. If nothing else is red, merge anyway, as you did with pull request 335, and do it before step 11.

**Repository settings**

11. Protect `main`: require a pull request and the check `gate`.
12. Let only you create, move or delete tags named `v*`.
13. Turn on private vulnerability reporting. `SECURITY.md` sends people there.

**Release**

14. Let `nightly` and `cross-browser` run on `main` for two nights.
15. Fill in the notes, apply `.github/stable-wording.patch`, move the API baseline (RELEASING, 1.1).
16. Check the commit you will tag (RELEASING, 1.2): CI green on it, `nightly` and `cross-browser` started by hand on it, `skip-js-build`, and the screen reader statement. Step 15 moved `main`, so the two nights of step 14 don't cover it.
17. Tag, run the `pack` job of that commit's CI run again so that the package gets the new version, start the release workflow, read `verify`, approve the publish, create the GitHub Release (RELEASING, 2).
18. Set the baseline version for later comparisons (RELEASING, 3).

## 7. After 1.0.0

| Priority | What | Why |
|---|---|---|
| 1 | Screen reader and Safari checks, if 1.0.0 didn't wait for them | The largest gap in what is known |
| 2 | Load a popup's scripts when its trigger appears | Most of the work on early key presses exists because the list's script arrives after the key |
| 3 | A third result for the red check: "fails on the base sometimes" | It is red today for tests that are right |
| 4 | Accessibility scan of the documentation site in CI | The demos had faults that apps copy |
| 5 | A path from the JavaScript file to its package version | A cached page can mix two versions after an update |

## Evidence

`artifacts/release-readiness/` is ignored by Git, so copy it if you want to keep it:

- `release-readiness.bundle`: the 341 commits behind this change, for reading. Section 2 names them by their ids. Many carry a placeholder author. `git fetch artifacts/release-readiness/release-readiness.bundle release-readiness` gets them.
- `results/`: the summary and logs of the final runs, the red check and the benchmarks.
- `reports/`: the reports of each workstream and of its reviewers. `reviews-2026-12-17.md` has the later reviews as they were handed in.
- `seal-partbase.patch`: for step 1.
