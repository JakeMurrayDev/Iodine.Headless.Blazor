---
title: Known limitations
subtitle: What behaves differently from Base UI, or depends on how your app is hosted.
description: The known limitations of Iodine Headless Blazor - static rendering, prerendering, Blazor Server latency, events, shadow DOM, globalization, browsers and hosting - each with its consequence and, where there is one, a workaround.
---

The components aim to behave as Base UI v1.9.0's do. This page lists where they can't, and what Blazor's hosting models add. Each entry says what you notice, and what to do about it where you can do something. If you meet a difference that isn't listed here or on the component's page, [report it](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues).

## Static server rendering

Without an interactive render mode, the components are HTML:

- **Nothing responds.** Popups don't open, and checkboxes, switches, selects, tabs and sliders don't change. Give the component, or the page, an interactive render mode.
- **Native form elements keep working.** An `Input`, a `FieldControl` and a `Button` work as plain HTML does. A checkbox, radio group or select posts its initial value, because the user can't change it.
- **A Blazor page can't receive a post from the library's `Form`.** Blazor answers 400, because the form has no name, and `@formname` is only accepted on a `<form>` element. Use Blazor's `EditForm` with a `FormName` around the same fields, or post the `Form` to an endpoint of your own: see [Forms in static pages](/handbook/forms#forms-in-static-pages).
- **What starts hidden stays hidden.** An open dialog or popover is rendered inside a hidden portal element until JavaScript moves it to the `<body>`, and an avatar keeps its fallback, because only JavaScript can tell that the image loaded.

## Prerendering

Prerendering is on by default in a Blazor Web App. The page arrives as HTML, and Blazor replaces that HTML when the component becomes interactive.

- **Register the services in the server project too**, or prerendering fails. See [Register the services](/overview/quick-start#register-the-services).
- **Early input is lost.** Text typed into a field and clicks made before the component is interactive are not kept. This is Blazor's behaviour for every interactive component, a plain `<input @bind>` included. It matters most on the first WebAssembly visit, while the runtime downloads. To avoid it, turn prerendering off for that form, or disable the controls until `RendererInfo.IsInteractive` is `true`.
- **An early submit is stopped.** A `Form` in an interactive component does not post to the server before it is interactive; the submission is dropped, not queued. If the form must work before that, or without JavaScript, put it in a [static page](/handbook/forms#forms-in-static-pages).
- **Focus set by `autofocus` is restored by the library, other focus isn't.** Use the `AutoFocus` parameter of `Input` or `FieldControl`.
- **The HTML differs slightly before interactivity.** A control inside a `FieldRoot` has a generated `id` instead of yours until it is interactive, as in Base UI, so don't rely on that `id` in a script or stylesheet that runs earlier. Elements that need measuring, such as the tabs indicator and the thumbs of a slider with `SliderThumbAlignment.Edge`, stay hidden until then.
- **Toasts added while prerendering are dropped.** Add them from an event handler or from `OnAfterRenderAsync`.

## Blazor Server and latency

On Blazor Server your C# runs at the other end of a network connection. The library keeps what must follow the pointer or the keyboard in JavaScript: dragging, swiping, scrolling, positioning and moving the highlight through a list have no added delay. Anything that C# renders, opening and closing included, takes at least one round trip.

| What you notice | What to do |
|---|---|
| A popup, panel or selection appears one round trip after the click. | Host the server near your users. Use WebAssembly or Auto where that isn't enough. |
| When a modal dialog opens for the first time, focus moves into it after a few round trips. Measured locally, the median was 13 ms with no network delay, 0.18 s with a 50 ms round trip and 0.44 s with 150 ms. Hiding the rest of the page from assistive technology and locking the scroll lag in the same way. | Set `KeepMounted="true"` on the portal. The popup is then already in the page, and the median was 12 ms even with a 150 ms round trip. |
| A page loads a popup's scripts when its first popup opens. If that popup closes before they have arrived, the focus doesn't return to its trigger, and `FinalFocus` isn't used. If the user presses Tab before then, the focus moves on and the popup stays open. Both can also happen in WebAssembly. | Nothing for most apps: later popups aren't affected. |
| A closed popup leaves the DOM, and `OnOpenChangeComplete` runs, one to two round trips after its exit animation ends. The popup is already hidden by then. | Don't time other work by the popup's removal. |
| `ClassValue` and `StyleValue` for a value that JavaScript measures, such as the popup's `Side` or the transition status, are applied one round trip late. The matching `data-*` attributes are applied at once. | Style these states with the data attributes, as the [Styling](/handbook/styling) page does. |
| When your code changes the value of a `Select` and opens it in the same step, its popup first lines up with the old item's text, and moves a round trip later. | Open it after the new value has rendered. |
| A typed character that a controlled `Input` rejects shows for a round trip, then disappears. | Accept the text and show a validation message instead, or use `type`, `maxlength` and `pattern`. |
| A digit typed right after a step in a `NumberField`, or after another edit in an `OtpField` whose value you control, first appears after the old number or in the old slot. The answer puts it in place a round trip later. The browser's undo doesn't take such a digit back. | Host the server near your users, or use WebAssembly. |
| If the connection drops for a moment while someone types, a digit of an `OtpField` can be missing. The page shows the gap. Other edits made in that time are sent again. | Nothing for most apps: the person types the digit again. |
| If the connection drops for a moment, a press or a key made just then can be lost, and the same part may ignore the next ones until a few seconds after the connection is back (some twenty at most). A field can show text that the app never received, until the next key. A popup that was opening just then can stay open and answer nothing, or not open again. | Nothing for most apps: the person presses again. If a popup stays stuck, the page has to be loaded again. |
| `AutoSubmit` submits the library's `Form`, or an `EditForm`, with the code C# has by then. A key typed right behind the last digit can change it. A plain form always sends the completed code. | Read the code in `OnValueComplete`. |
| A form submitted within a round trip of a press on a `NumberField`'s increment or decrement button sends the number from before the press. | Nothing for most apps: it takes a submit within a fraction of a second. |
| When you cancel a checkbox, switch or radio change, or don't apply it, what the user sees never changes, but the hidden form input keeps the rejected value for about two round trips. A form submitted in that window sends it. | Check the value again when you handle the form, as with any input. |
| While the server is too busy to answer, two items pressed in a `ToggleGroup`, a `CheckboxGroup` or an `Accordion` with `Multiple` can keep only the last press. | Raise `MaxBufferedUnacknowledgedRenderBatches`, as shown below. |
| `PreventPartHandler()` in a C# handler can't stop what JavaScript already did: opening a list with a key, starting a drag, stepping a number field. | Cancel the resulting change in `OnOpenChange` or `OnValueChange`, or call `preventDefault()` in a JavaScript listener on the element. |
| `Cancel()` in a context menu's `OnOpenChange` keeps the menu closed, but the browser's own menu doesn't appear instead. | Disable the trigger where you want the browser's menu. |

### Keys and clicks that come early

Keys pressed while a list is still opening wait for it, and then act on the list in the order they were pressed. If the connection lost the press that opens the list, the keys after it do nothing. A press on the trigger of a popup waits in the same way until the trigger's script has loaded. Some early input is still lost or acts on something else. Most of it needs a connection with a delay of about 100 ms each way and someone who presses keys without a pause.

| What you do | What happens |
|---|---|
| Use a component in the first moment after it becomes interactive, before its script has loaded. This can also happen in WebAssembly, on the first use. | Arrow keys on tabs or a slider, a press on a number field's step button, a click on a tab, a checkbox, a radio or a switch, and a right click for a context menu do nothing. Text typed in a `Combobox` stays, but its list opens with the next change. |
| Type right after the press that opens a dialog. | The text is lost until the dialog has the focus. |
| Press <kbd>Home</kbd> or <kbd>End</kbd> in a page's first popup before its scripts have loaded. This can also happen in WebAssembly. | The key is lost, and the next arrow key starts from the old item. |
| Open a `Select` or `Menu` again while it is closing. | The keys go to the list that is closing, as in Base UI, and the old value stays. A short closing animation makes this rare. |
| Press <kbd>Escape</kbd> before a list has appeared. | The list doesn't open, and the keys before <kbd>Escape</kbd> choose nothing. In a submenu, the whole menu closes. |
| Press <kbd>Tab</kbd> right after the arrow key that opens a `Combobox`. | The focus moves on, but the list opens and stays open until <kbd>Escape</kbd> or a press outside. |
| Press <kbd>Tab</kbd> right after the <kbd>Enter</kbd> that chooses an item in a `Menubar`, in a submenu, or in a list at the end of a dialog. | The focus returns to the list's button instead of moving on. In a submenu the item may not run. |
| Press <kbd>Tab</kbd> right after <kbd>Enter</kbd> in a menu whose trigger is connected through a `Handle`. | The item doesn't run. If <kbd>Tab</kbd> follows the key that opened the menu, the menu stays open. |
| Click elsewhere, or go back to the button of a `Select`, right after the <kbd>Enter</kbd> that chooses an item. | The click only closes the list, and the choice can be lost. Letters typed next go to the `Select`, where they can choose another item. |
| Choose two items of a `Combobox` with chips and press <kbd>Tab</kbd>, all without a pause. | Only the first item is added. |
| Open, close and open a submenu without a pause. | The next keys act on the parent menu, and can choose one of its items. |
| Press <kbd>Enter</kbd> right after a letter typed in the filter of a `Menu`. | It runs the item that is highlighted on the page, which can still be the one from before that letter. With nothing highlighted, nothing runs. |
| Type in a `Combobox` or an `Autocomplete` and press <kbd>Enter</kbd> at once, where your page filters the items itself without `Items` or `FilteredItems`, or sets `FilteredItems` after a search. The search also has this effect in WebAssembly. | With `AutoHighlight`, <kbd>Enter</kbd> can choose the first item of the list before the new text, or do nothing. |
| Press <kbd>Enter</kbd> right after the <kbd>Escape</kbd> that closes a `Combobox` or an `Autocomplete`. | It can still choose the highlighted item, and the form isn't submitted. |
| Type a letter within about two round trips of the <kbd>Enter</kbd> or <kbd>Escape</kbd> that closes a `Combobox` without a choice. | The letter joins the old text, so the next choice can find no item. |
| Press <kbd>Backspace</kbd> in an `Autocomplete` that completes the text in its field (`Mode` `Both` or `Inline`), right after the <kbd>Escape</kbd> that closes its list. | It shortens the completed text, not the text you typed. |
| Delete the last letter of a `Combobox` or an `Autocomplete` with `AutoHighlight` and press an arrow key or <kbd>Enter</kbd> at once. | The key can start from the wrong item or from none, so another item is chosen, or the form is submitted without a choice. The field shows the item it chose. |
| Type a letter right after the <kbd>Enter</kbd> that chooses an item of an `Autocomplete`, then press <kbd>Tab</kbd> or click elsewhere. | The letter joins the text you typed, and the chosen text is lost. |
| Move the focus from your own code while a list opens. | The list still opens and takes the focus. |
| Close a `Menu`, a `Select` or a `Combobox` with chips with <kbd>Escape</kbd> and choose again, or switch between the menus of a `Menubar`, all without a pause. | Another item can be chosen or run. A field shows the item it chose; a menu doesn't show which command ran. |

Some interactions send many small updates. Blazor Server stops sending render batches once 10 are waiting for the browser's acknowledgement, and one press on a slider makes ten. A render of your own caused by the same press then waits for another round trip. Raising the limit removes that wait, at the cost of some server memory for each slow connection:

```csharp title="Program.cs"
builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents(options => options.MaxBufferedUnacknowledgedRenderBatches = 32);
```

### Long text

Blazor Server accepts messages of up to 32 KB from the browser and closes the connection when one is larger. A form control sends its whole text with each change, so about 30,000 plain characters is the most it can hold, and fewer with accents, emoji or line breaks. Beyond that, the connection closes and comes back, and your app doesn't receive the text. A plain `<input @bind>` behaves the same way.

Two events send the text without a change. Leaving a control that holds such a text closes the connection once. An `@onfocus` handler on the control closes it again and again, because Blazor sends the text with every focus event; on a plain `<input>` it does the same.

Set a `maxlength` on the control, or raise the limit:

```csharp title="Program.cs"
builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents()
    .AddHubOptions(options => options.MaximumReceiveMessageSize = 256 * 1024);
```

With Auto, a first visit runs on the server, so all of this applies to it.

## Events and callbacks

- **`@onclick:preventDefault` and the other event directives are not supported on parts.** You get a compiler error, an exception when the part renders, or no message at all: [Troubleshooting](/overview/troubleshooting#an-event-directive-on-a-part) says when. Use `PreventPartHandler()` in C#, or a JavaScript listener. See [Customization](/handbook/customization#stopping-a-parts-own-handler).
- **Decide before the first `await`.** `Cancel()`, `AllowPropagation()`, `PreventUnmountOnClose()` and the assignment of a controlled value are read when your handler first yields. A controlled `Input` whose `ValueChanged` handler awaits before it stores the value puts the old text back. Store the value first, then await.
- **A text edit can't be canceled on an uncontrolled field.** The browser has already changed the text, so `Cancel()` on a typed change doesn't restore it. To limit what can be typed, control the value.
- **Events in a popup don't reach the component that declares it.** React sends events through its component tree; in the browser's DOM a portaled popup is at the end of the `<body>`. A `@onclick` or `@onkeydown` on an element around a `DialogRoot` doesn't see what happens in the dialog. Put the handler on the popup.

## Popups and animations

- **An element stays where the portal was declared.** It has `display: contents`, so it takes no space, but it counts for selectors such as `:last-child` and `* + *`.
- **A `Select` with an input, a link or a button before its options** can open from the keyboard with the focus on that element or on the highlighted option. It varies from one opening to the next. In a menu with `KeepMounted`, the focus always goes to that element, as in Base UI. Put such elements after the list.
- **JavaScript animation libraries aren't integrated.** CSS transitions and animations are detected. For anything else, keep the popup mounted yourself and tell the Root when you are done: see [Manual unmounting](/handbook/animation#manual-unmounting).
- **`SliderThumbAlignment.Edge` behaves as `SliderThumbAlignment.EdgeClientOnly`.** Base UI places the thumbs with an inline script in the server's HTML; the port has no inline scripts, so the thumbs appear once the component is interactive.

## Content that reads static data

A part doesn't render again when only a static field or property that its content reads has changed. The same goes for your own component inside that content, when it shows data from a service without subscribing to it. A change of the culture is followed, so resource strings are not affected. [Content that reads static data](/handbook/csharp#content-that-reads-static-data) explains the rule and the switch that turns it off.

## Changes while a part is shown

- **A list changed in place while the user filters it.** `Combobox` and `Autocomplete` show a change you make to the list you passed as `Items` the next time your component renders. While typed text filters the list, the change shows with the next character instead. To show it at once, pass a new list: `items = [.. items, added];`.
- **A part that gets another element can lose some behaviour.** This happens when `Render` starts to return a different element, or `Enabled` is turned off and on again, while the part is on the page. Pressing a button keeps working, but list navigation, animations, hover and typed input may stay attached to the old element. Give the part a `@key` that changes with the element, so Blazor creates a new part. With `RenderFunction`, this includes a button whose new element keeps the old `id`.

## Shadow DOM and iframes

These are limits of how Blazor listens for events, not of the components:

- **In an open shadow root**, clicks, keys, pointer events and `input` reach your C# handlers. Events the browser doesn't let out of a shadow root don't: `change`, `submit`, `reset`, `scroll`, `toggle`, and an image's `load` and `error`. Use `@bind:event="oninput"`, and keep forms and avatars outside the shadow root. [dotnet/aspnetcore#60885](https://github.com/dotnet/aspnetcore/issues/60885) tracks this.
- **In a closed shadow root** no C# handler runs at all.
- **A popup whose portal `Container` is in an iframe's document** is placed and styled there, but its C# handlers don't run.

## Several render modes on one page

- **Server and WebAssembly components generate the same ids** when both are on one page, which breaks labels and popups. Wrap the components of one mode in a `PartIdScope`: see [Several render modes in one app](/overview/quick-start#several-render-modes-in-one-app).
- **Nothing is shared between the two.** Each has its own services, so a toast added through `ToastManager` in a WebAssembly component doesn't show in a `ToastProvider` that runs on the server.

## Cultures and text

- **Numbers are formatted by .NET**, not by the browser's `Intl`. The output is equivalent, but not always the same character for character: a space or a currency symbol can differ.
- **The default culture depends on the part.** Slider, Meter and Progress use `CultureInfo.CurrentCulture`, which on Blazor Server is the server's unless you set it for the request. Number Field and the filters of Combobox and Autocomplete use the browser's language once interactive. Set `Culture` when the two must agree.
- **WebAssembly loads part of the culture data.** The runtime picks a set by the browser's language, and other languages fall back to general rules, so a Turkish or Japanese list can be matched differently than on the server. Set `<BlazorWebAssemblyLoadAllGlobalizationData>true</BlazorWebAssemblyLoadAllGlobalizationData>` in the client project to load all of it.
- **.NET's WebAssembly data has no search rules at all**, whichever set is loaded. The default filters then compare as for sorting: typing `cesko` finds `Česko` on the server but not in WebAssembly. Pass your own `Filter` if your items need this.
- **With invariant globalization the default filters ignore case only.** Accents and punctuation must match exactly. The official Alpine and chiseled .NET images use this mode unless you install ICU. Turn it off, or pass your own `Filter`.

## Browsers

- The current versions of Chrome, Edge, Firefox and Safari are supported, as for Blazor itself. The [support policy](/overview/support-policy#browsers) has the oldest versions that have the features the library needs; these are not tested.
- The automated browser tests don't cover Safari itself, iPhones or iPads. The [support policy](/overview/support-policy#browsers) says what runs where.
- In Firefox and Safari, focus can fall back to the page when your app removes the focused element inside an open popup. These browsers report no loss of focus for a removed element. <kbd>Escape</kbd> and <kbd>Tab</kbd> still work. Move the focus yourself before you remove the element.
- In Safari, <kbd>Shift</kbd>+<kbd>Tab</kbd> doesn't leave a button that was clicked with the mouse. <kbd>Tab</kbd> does.
- In Safari, opening a `Select` by clicking its `FieldLabel` highlights the first option, as if the list had been opened from the keyboard.
- In Firefox, pressing the mouse in a `ComboboxInput`, dragging to an option and releasing doesn't select it. A click does.
- In Safari, an accessibility checker such as axe-core reports unnamed buttons inside an open popup. They are Base UI's focus guards, which VoiceOver needs as buttons there.
- In Safari, the elements inside a `ScrollArea` inherit its `--scroll-area-overflow-*` variables. Set them to `0px` on a nested element that must not read them.
- In iOS 26 and later, Safari needs [a global style](/overview/quick-start#ios-26-safari) for backdrops to cover the page.
- Dragging a `NumberFieldScrubArea` doesn't lock the pointer in Safari or on touch screens, so a long drag can reach the edge of the screen.
- In Safari, a text field inside a closing popup loses focus as soon as the close starts, so keys typed during the closing animation are lost.
- In Safari, on a page zoomed by pinching, a `Select` opens beside its trigger instead of over it.
- In Firefox and Safari, a `Checkbox` or `Switch` that gets its name from a label keeps the old name when the `id` of its input changes while it is on the page. Keep the `id` stable, or set `aria-labelledby`.
- In every browser, the CSS `zoom` property on an element around a popup puts the popup in the wrong place. Use `transform: scale()` instead. The browser's own zoom works.
- The system back gesture closes a drawer only in Chromium on Android.
- The browser's find-in-page opens a closed panel (`HiddenUntilFound`) only in browsers that support `hidden="until-found"`.

## Hosting and deployment

- **Sub-paths** need a correct `<base href>`: see [An app at a sub-path](/overview/quick-start#an-app-at-a-sub-path).
- **After an update, a standalone WebAssembly app can run old JavaScript for a while**, unless its host tells browsers to check the files: see [Deploying an update](/overview/quick-start#deploying-an-update).
- **Several Blazor Server instances need sticky sessions**, because a circuit lives in one process. This is [Blazor's requirement](https://learn.microsoft.com/aspnet/core/blazor/host-and-deploy/server/), not the library's.
- **Trimming and ahead-of-time compilation** are supported: the assembly is marked trimmable and AOT-compatible, and its build treats the analyzers' warnings as errors. An automated test runs a selection of the components in Chromium, in a standalone WebAssembly app compiled with `RunAOTCompilation`.
- **A Content Security Policy** needs a nonce for two inline `<style>` elements, or to have them turned off: see [CSP Provider](/utilities/csp-provider).

## Not ported

Every component of Base UI v1.9.0 is ported. These smaller pieces are not:

| Base UI | Here |
|---|---|
| `useMediaQuery` (exported as unstable) | Not available. Use CSS media queries, or `matchMedia` through JavaScript interop. |
| `useDirection` | Not available. Cascade your own value beside `DirectionProvider`. |
| `useFilteredItems` | The list's `ItemContent` receives the filtered items. |
| `inputRef` on Checkbox, Radio, Switch, Select, Combobox, Number Field and Slider | The hidden input isn't exposed. Use the part's `Element`, and `@bind-…` for the value. |
| `Intl.NumberFormat` options | Number Field's `Format` takes the subset in `NumberFormatOptions`; Slider, Meter and Progress take a .NET format string. |

## What your app provides

The components ship no styles. Your CSS has to show focus, highlighted and selected items, disabled and invalid states, and keep enough contrast. Some accessible names only you can supply. [Accessibility](/overview/accessibility) lists both.
