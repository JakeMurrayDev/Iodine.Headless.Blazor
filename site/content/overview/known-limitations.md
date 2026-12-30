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
| When a modal dialog opens, focus moves into it one to two round trips after it shows. Measured locally, the median was 13 ms with no network delay, 0.09 s with a 50 ms round trip and 0.29 s with 150 ms. The first dialog of a page took 0.24 s and 0.64 s. Hiding the rest of the page from assistive technology and locking the scroll lag in the same way. | Set `KeepMounted="true"` on the portal. The popup is then already in the page, and the median was 10 ms even with a 150 ms round trip. |
| The scripts of a page's first popup load as soon as the page shows its trigger. In a `NavigationMenu`, or in a popover that opened on hover, a Tab pressed before the `popup` script has arrived can leave the focus on an invisible guard beside the trigger until the next Tab. | Nothing for most apps: it takes a popup opened right after the page has loaded. |
| In a popup with a `Viewport`, moving on to another trigger before that script has arrived changes the content without the animation. This can also happen in WebAssembly. | Nothing for most apps, for the same reason. |
| A closed popup leaves the DOM, or is hidden where it stays mounted, and `OnOpenChangeComplete` runs, one to two round trips after its exit animation ends. The popup is already hidden by then. | Don't time other work by the popup's removal. |
| `ClassValue` and `StyleValue` for a value that JavaScript measures, such as the popup's `Side` or the transition status, are applied one round trip late. The matching `data-*` attributes are applied at once. | Style these states with the data attributes, as the [Styling](/handbook/styling) page does. |
| A typed character that a controlled `Input` rejects shows for a round trip, then disappears. | Accept the text and show a validation message instead, or use `type`, `maxlength` and `pattern`. |
| A digit typed right after a step in a `NumberField`, or after another edit in an `OtpField` whose value you control, first appears after the old number or in the old slot. The answer puts it in place a round trip later. The browser's undo doesn't take such a digit back. | Host the server near your users, or use WebAssembly. |
| If the connection drops for a moment while someone types, a digit of an `OtpField` can be missing. The page shows the gap. Other edits made in that time are sent again. | Nothing for most apps: the person types the digit again. |
| If the connection drops for a moment, a press or a key made just then can be lost, and the same part may ignore the next ones until a few seconds after the connection is back (some twenty at most). An edit of a field, the text of a `Combobox`, an `Autocomplete` or a menu's filter, a slider or a drawer made just then reaches the app a few seconds after the connection is back. A list for that text opens then, and a popup that was opening gets its script. | Nothing for most apps: the person presses again. |
| `AutoSubmit` submits the library's `Form`, or an `EditForm`, with the code C# has by then. A key typed right behind the last digit can change it. A plain form always sends the completed code. | Read the code in `OnValueComplete`. |
| When you cancel a checkbox, switch, radio or slider change, or don't apply it, the hidden form input keeps the rejected value for up to two round trips. Only a slider also shows it, and a submitted form waits for the right value, but your own JavaScript can read the rejected one. | Read the value in C#. |
| `PreventPartHandler()` in a C# handler can't stop what JavaScript already did: opening a list with a key, starting a drag, or the first step of a press on a `NumberFieldIncrement` or `NumberFieldDecrement`. The step of an arrow key in a number field it does stop. | Cancel the resulting change in `OnOpenChange` or `OnValueChange`, or call `preventDefault()` in a JavaScript listener on the element. |
| `Cancel()` in a context menu's `OnOpenChange` keeps the menu closed, but the browser's own menu doesn't appear instead. | Disable the trigger where you want the browser's menu. |

### Keys and clicks that come early

Keys pressed while a list is still opening wait for it, and then act on the list in the order they were pressed. If the connection lost the press that opens the list, or the list closed while the connection was away, the keys after it do nothing. Keys pressed right behind an <kbd>Escape</kbd>, a click outside the popup or on its trigger that closes it, a click on a `Close` part, or the choice of an item in a `Select` or a `Menu` wait for the popup to close, and then act where the focus has gone. On Blazor Server that includes the popup's closing animation; in WebAssembly a key pressed during the animation goes to the popup that is fading out, as in Base UI. A letter typed into a field goes at once, except in a `Combobox` or an `Autocomplete`: there it waits for the text that the close gives back. A press on the trigger of a popup waits in the same way until the trigger's script has loaded. Some early input is still lost or acts on something else. Most of it needs a connection with a delay of about 100 ms each way and someone who presses keys without a pause.

| What you do | What happens |
|---|---|
| Use a component in the first moment after it becomes interactive, before its script has loaded. This can also happen in WebAssembly, on the first use. | Arrow keys on tabs or a slider, a press on a number field's step button, a click on a tab, a checkbox, a radio or a switch, and a right click for a context menu do nothing. An arrow key in a `Select`, a `Menu`, a `Combobox` or an `Autocomplete` can be lost, and <kbd>Enter</kbd> in the text field of the last two can submit the form. Text typed there stays, and opens the list once the script is there. |
| Type right after a button of your own that opens a dialog from your code. | The text is lost until the dialog has the focus. A `DialogTrigger` and a `PopoverTrigger` keep the keys for their popup. |
| Click a button or a field of the page right after the click or key that opens a modal dialog, before the dialog shows, on Blazor Server. | It acts, since you still see it, and the dialog closes as soon as it has opened. Once the dialog shows, and in WebAssembly, the same click only closes the dialog. |
| Press a key right after a button of your own that closes a popup from your code, on Blazor Server. | The key goes to the popup that is still shown, so <kbd>Enter</kbd> can press your button again. A `Close` part keeps the keys until the popup has closed. |
| Press a key on a native `<select>`, or an arrow key on a date or time input, right after the <kbd>Escape</kbd> or the click that closes a popup, on Blazor Server. | The key does nothing. Radio buttons, number and range inputs and `<summary>` answer it. |
| Press <kbd>Space</kbd>, an arrow key, <kbd>Home</kbd> or <kbd>End</kbd> to scroll the page right after such a key or click, on Blazor Server. | The page doesn't scroll. <kbd>Page Up</kbd> and <kbd>Page Down</kbd> scroll it at once. |
| Submit a form from your own JavaScript with `requestSubmit()`, outside a click, right after the user filled in a required field, on Blazor Server. | The browser can refuse the submission as if the field were empty, because the value is still on its way to the server. A submit button and <kbd>Enter</kbd> wait for it. |
| Submit a form right after a button of your own that sets a value from your code, on Blazor Server. | The form sends the value the page still shows, as with any Blazor field. |
| Open a `Select` or `Menu` again while it is closing. | The keys go to the list that is closing, as in Base UI, and the old value stays. A short closing animation makes this rare. |
| Press <kbd>Escape</kbd> before a list has appeared. | The list doesn't open, and the keys before <kbd>Escape</kbd> choose nothing. In a submenu, the whole menu closes. |
| Move the focus out of a `Combobox` or an `Autocomplete` from a script or a timer right after the <kbd>Enter</kbd> that chooses an item, on Blazor Server. | The item isn't chosen if the server hadn't answered the text yet: the page can't tell such a move from your code's answer to that text. |
| Press <kbd>Tab</kbd> right after the <kbd>Enter</kbd> that chooses an item of a `Combobox` whose `OnValueChange` disables the field or moves the focus, on Blazor Server. | The item is chosen. The <kbd>Tab</kbd> leaves the field before your code has answered, so the focus can end on another control than in WebAssembly, and the keys after it act there. |
| Type letters quickly on a closed `Select` or `ComboboxTrigger` whose `OnValueChange` cancels the choice, on Blazor Server. | A second search typed before the server has answered the first starts behind the canceled item, so it can choose another item than in WebAssembly. |
| Press an item of a `Combobox` or an `Autocomplete` right behind a letter that changes the list, where your items have no `@key`, on Blazor Server. | Nothing is chosen, and the list stays open: the server has already put another item in that element. Set a `@key` that stays with the item (`<ComboboxItem @key="item.Id" Value="item">`): the press then chooses the item if the new list still has it. The same goes for a list of commands, whose items have no `Value`: without a `@key` no command runs. A command whose own text changes at that moment, by a hint for the highlighted item for instance, doesn't run either, also with a `@key`; a second click runs it. Put `aria-hidden="true"` on the hint, or give the item a `Value`, which the press then chooses. |
| Press an item of a `Combobox` or an `Autocomplete` while your page loads the items again as new objects, on Blazor Server. | The item is chosen if the new object equals the old one. A class without its own `Equals`, or a record with a list in it or a changed field, doesn't. Then nothing is chosen while the new object is on its way, if the item's text has changed, or if a record itself is the `@key`. Once the new object is there, the press chooses the item that shows the same text. Without a `@key` that can be another item with that text. Keep the objects, or give them an `Equals` that compares their id. On a `Combobox`, `IsItemEqualToValue` does the same. |
| Type in a `Combobox` or an `Autocomplete` whose page sets `FilteredItems` after an awaited search, and press <kbd>Enter</kbd> before the results arrive. This also happens in WebAssembly. | With `AutoHighlight`, <kbd>Enter</kbd> chooses the first item of the results before the new text, as Base UI does. |
| Open a `Combobox` with `FilteredItems` again with an arrow key while its list is still closing, in WebAssembly. | The list can open with no highlighted item, and <kbd>Enter</kbd> then submits the form. |
| Press <kbd>Escape</kbd> right after the arrow key or press that opens a `Combobox` whose `OnOpenChange` cancels the open. | The value stays. In WebAssembly, <kbd>Escape</kbd> clears it, as on a closed field. |
| Move the focus from your own code while a list opens. | The list still opens and takes the focus. |
| Click beside an open `Menu`, `Menubar` or `Select` to close it. | On Blazor Server the focus goes back to its button, as after <kbd>Escape</kbd>. In WebAssembly it stays on the page, as in Base UI. |
| Type on with an Android keyboard right after the <kbd>Enter</kbd> that chooses an item of a `Combobox` or an `Autocomplete`, on Blazor Server. | The text goes in, but the item isn't chosen if the server hadn't answered yet. |
| Press <kbd>Tab</kbd> in Safari right after the <kbd>Enter</kbd> that chooses an item, on Blazor Server. | The focus goes to the next control of the page, also to a button or a link that Safari's own <kbd>Tab</kbd> passes over by default. |
| Remove a chip right after your code replaces the values of a `Combobox`, where the chip is in a component of your own, on Blazor Server. | For about two round trips the chip's remove button and the <kbd>Delete</kbd> key do nothing. |
| Listen with your own JavaScript to a click or a key that waited, on Blazor Server. | It arrives when the library makes it again, with `isTrusted` set to `false`. |
| Submit a form twice in a row with the same button and the same values, before the server has answered the last edit, on Blazor Server. | It is sent once. In WebAssembly it is sent twice. |
| Submit a form right after typing in a number or code field, press a button of your own that clears another field, and type into that field again, all before the server has answered, on Blazor Server. | Your button runs once the form has been sent, and clears what was typed since. The same goes for a choice in a native `<select>`. |
| Click right after choosing with <kbd>Enter</kbd> on Blazor Server, while the connection drops or the server is busy for more than five seconds, or right after keys that need more than five seconds on a slow connection. | The click and the keys typed right after it do nothing. A list that those keys opened again stays open. From five seconds later on, clicks act again. The buttons of Blazor's dialog about the lost connection always work. |
| Press a native range input or an option of a native list box (a `<select>` with `multiple` or a `size`), or draw on a canvas, right after another click that still waits for a choice made with <kbd>Enter</kbd>, on Blazor Server. | The press does nothing. Press again. |
| Click a native `<select>` or a colour input right after keys that wait for such a choice, on Blazor Server. | It gets the focus and doesn't open. Click again. |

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
- **Decide before the first `await`.** `Cancel()`, `PreventPartHandler()`, `AllowPropagation()`, `PreventUnmountOnClose()` and the assignment of a controlled value are read when your handler first yields. This holds for every callback and event handler. A controlled `Input` whose `ValueChanged` handler awaits before it stores the value puts the old text back. Store the value first, then await.
- **Callbacks can overlap.** The library doesn't wait for an `OnValueCommitted` or `OnValueChange` that awaits, so a second call can start before the first has ended. Where the order of your saves matters, queue them or cancel the older one.
- **The completed text of an `Autocomplete` waits for `OnItemHighlighted`.** With `Mode` `Both` or `Inline`, the highlighted item's label is written when your handler has ended. Start slow work there without awaiting it.
- **A text edit can't be canceled on an uncontrolled field.** The browser has already changed the text, so `Cancel()` on a typed change doesn't restore it. To limit what can be typed, control the value.
- **Events in a popup don't reach the component that declares it.** React sends events through its component tree; in the browser's DOM a portaled popup is at the end of the `<body>`. A `@onclick` or `@onkeydown` on an element around a `DialogRoot` doesn't see what happens in the dialog. Put the handler on the popup.

## Popups and animations

- **An element stays where the portal was declared.** It has `display: contents`, so it takes no space, but it counts for selectors such as `:last-child` and `* + *`.
- **A `Select` with an input, a link or a button before its options**, opened from the keyboard on Blazor Server within a few round trips of its button's first focus, gives the focus to the highlighted option. Later openings give it to that element, as Base UI does.
- **A `Menu` needs its trigger.** If the trigger's own `@onclick` or `@onmousedown` takes the trigger off the page, the menu doesn't open. Base UI opens it without a place on the page. Keep the trigger until the menu has closed.
- **JavaScript animation libraries aren't integrated.** CSS transitions and animations are detected. For anything else, keep the popup mounted yourself and tell the Root when you are done: see [Manual unmounting](/handbook/animation#manual-unmounting).
- **`SliderThumbAlignment.Edge` behaves as `SliderThumbAlignment.EdgeClientOnly`.** Base UI places the thumbs with an inline script in the server's HTML; the port has no inline scripts, so the thumbs appear once the component is interactive.

## Content that reads static data

A part doesn't render again when only a static field or property that its content reads has changed. The same goes for your own component inside that content, when it shows data from a service without subscribing to it. A change of the culture is followed, so resource strings are not affected. [Content that reads static data](/handbook/csharp#content-that-reads-static-data) explains the rule and the switch that turns it off.

## Changes while a part is shown

- **A list changed in place while the user filters it.** `Combobox` and `Autocomplete` show a change you make to the list you passed as `Items` the next time your component renders. While typed text filters the list, the change shows with the next character instead. To show it at once, pass a new list: `items = [.. items, added];`.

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
- The automated browser tests don't cover Safari itself, iPhones, iPads or Android devices. The [support policy](/overview/support-policy#browsers) says what runs where. Where this list says Safari, it was seen in the WebKit build that comes with Playwright, or follows from the library's code; it was not checked in Safari itself.
- In every browser, axe-core reports `aria-hidden-focus` while a `Combobox` or an `Autocomplete` with its input outside the popup is open, and for a toast with `High` priority. In Chrome, Edge and Firefox it also reports it while a `NavigationMenu` is open. In every browser it reports `region` for popups, which stand at the end of the `<body>`, and `page-has-heading-one` while such a `Combobox` or `Autocomplete` is open. These follow Base UI.
- In Firefox and Safari, focus can fall back to the page when your app removes the focused element inside an open popup. These browsers report no loss of focus for a removed element. <kbd>Escape</kbd> and <kbd>Tab</kbd> still work. Move the focus yourself before you remove the element.
- In Safari, <kbd>Shift</kbd>+<kbd>Tab</kbd> doesn't leave a button that was clicked with the mouse. <kbd>Tab</kbd> does.
- In Safari, opening a `Select` by clicking its `FieldLabel` highlights the first option, as if the list had been opened from the keyboard.
- In Firefox, pressing the mouse in a `ComboboxInput`, dragging to an option and releasing doesn't select it. A click does.
- In Safari, an accessibility checker such as axe-core reports unnamed buttons inside an open popup, and `aria-required-children` for a `Menubar` with an open menu and for a menu with an open submenu. They are Base UI's focus guards, which VoiceOver needs as buttons there.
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
