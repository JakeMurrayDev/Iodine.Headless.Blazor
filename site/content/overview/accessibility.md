---
title: Accessibility
subtitle: Learn how to make the most of the components' accessibility features and guidelines.
description: The accessibility features Iodine Headless Blazor handles for you, and what your application still needs to provide.
---

Accessibility is a top priority. The components handle many complex accessibility details, including ARIA attributes, roles, pointer interactions, keyboard navigation and focus management, as Base UI does. Parameters let you change the defaults where you need to.

This page highlights some of the key accessibility features, and the parts of accessibility your application still has to provide.

## Keyboard navigation

The components have Base UI's keyboard behavior, which is based on the [WAI-ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/) and differs from them in a few places. Keyboard access is critical for people who have difficulty using a pointer device, and it also matters to people who prefer the keyboard or another input mode.

Many components support the arrow keys, typing to jump to an item, <kbd>Home</kbd>, <kbd>End</kbd>, <kbd>Enter</kbd> and <kbd>Esc</kbd>. The keyboard, pointer, focus and dismissal handling runs in JavaScript in the browser, under both the Server and WebAssembly render modes.

## Focus management

The components move focus automatically after a user interaction, for example into a dialog when it opens and back to its trigger when it closes. Popups such as [Dialog](/components/dialog), [Popover](/components/popover) and [Drawer](/components/drawer) take `InitialFocus` and `FinalFocus` parameters to choose where focus goes instead.

While the components manage focus, it's your responsibility to show it visually. Style the `:focus` or `:focus-visible` CSS pseudo-classes for that. WCAG provides [guidelines on focus appearance](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance).

## Color contrast

When styling elements, meet the minimum requirements for color contrast between each foreground element and its background. Unless your application has strict requirements around compliance with current standards, consider following [APCA](https://apcacontrast.com/).

## Accessible labels

[Form](/components/form), [Field](/components/field), [Fieldset](/components/fieldset) and [Input](/components/input) associate labels, descriptions and error messages with their form controls automatically. You can also use the native HTML `<label>` element to give context to an input, except for a [Combobox](/components/combobox) or an [Autocomplete](/components/autocomplete): see the table below.

Most applications also present custom controls that need accessible names from markup such as `alt`, `aria-label` or `aria-labelledby`. Parts pass these attributes through to the element they render. WAI-ARIA provides guidelines on [providing accessible names](https://www.w3.org/TR/wai-aria-1.2/#namecalculation) to custom controls.

## What your app provides

The components render roles, states and relations, handle the keyboard and move the focus. The rest depends on your markup, your styles and your content:

| Area | The library | Your app |
|---|---|---|
| Names | The label and title parts (`FieldLabel`, `FieldsetLegend`, `SelectLabel`, `SliderLabel`, `MeterLabel`, `ProgressLabel`, `DialogTitle` and so on) name what they belong to. | Use the label part where there is one. Give an `aria-label` to everything without visible text: icon buttons and triggers, `ToolbarRoot`, `Menubar`, `NavigationMenuRoot`, `ToggleGroup`, `ToastClose`, every `OtpFieldInput` after the first, and a popup without a title part, such as a [Context Menu](/components/context-menu)'s. |
| Combobox and Autocomplete inputs | While the list is open, the rest of the page is hidden from screen readers, a separate `<label for>` included. | Use a `FieldLabel`, or point the input's `aria-labelledby` at your label. |
| Tooltips and preview cards | They open on hover and on keyboard focus, and are not announced from the trigger. | Give the trigger its own name, and never make the popup the only source of information. |
| Focus | It moves into a popup, stays inside a modal one, and goes back to the trigger when the exit transition has ended. | A visible focus style, short exit transitions, and no sticky header or banner over the focused element. |
| Modal popups | The rest of the page is hidden from screen readers until the popup closes. | Put what must stay reachable inside the popup. Don't set `aria-hidden` on an element that contains the popup's container. |
| Errors | `FieldError` describes its control, and a failed submission of a `Form` moves the focus to the first invalid control. The messages are not live regions. | Write messages that say how to fix the problem. In an `EditForm`, [move the focus yourself](/handbook/forms#moving-the-focus-to-the-first-invalid-control). If a message appears while the focus is elsewhere, announce it, for example with `role="alert"` on the part. |
| Status messages | Toasts are announced politely, or as an alert with `High` priority. `ComboboxStatus` and `ComboboxEmpty` are polite status regions. | Keep `ComboboxStatus` and `ComboboxEmpty` rendered and change their content. Use `High` only for what can't wait, and offer a toast's action in a permanent place too. |
| Dragging | Sliders, number fields, drawers, toasts and scroll areas can all be used without dragging. | Render the close button of a drawer and a toast, and the step buttons of a number field. |
| Keyboard | Each component has its keys. | Instructions for uncommon ones, such as those that reach and remove the chips of a [Combobox](/components/combobox), and a keyboard way to use what you add yourself. |
| Contrast and size | None: the components have no styles. | Enough [contrast](#color-contrast), targets of at least 24 by 24 CSS pixels, and focus, highlighted, checked, disabled and invalid states that don't rely on color alone. |
| High contrast modes | The library writes no colors. | A border or an outline on parts you draw with a background, such as a switch, a slider or a checkbox, because these modes replace backgrounds. |
| Reduced motion | No part waits for an animation that is turned off. | `@media (prefers-reduced-motion: reduce)` around your transitions. |
| Zoom and small screens | Popups stay in the viewport and have `--available-width` and `--available-height`. | Use them: `max-height: var(--available-height); overflow: auto`. Don't give a fixed height to anything that holds text. |
| Right to left | Arrow keys and alignment follow [Direction Provider](/utilities/direction-provider). | `dir` on the document, and logical CSS properties. |

### English texts to translate

A few parts have an English text for screen readers:

| Part | Text | To replace it |
|---|---|---|
| `NumberFieldIncrement`, `NumberFieldDecrement` | "Increase", "Decrease" | `aria-label` |
| `NumberFieldInput` | "Number field" | `aria-roledescription` |
| `ToastViewport` | "Notifications" | `aria-label` |
| `SliderThumb`, with two thumbs | "20 start range", "80 end range" | `GetAriaValueText` |
| `ProgressRoot` without a value | "indeterminate progress" | `GetAriaValueText` |
| The hidden button that closes a Combobox popup | "Dismiss" | Can't be replaced, as in Base UI |

Using accessible components doesn't make a page accessible by itself. Test your pages with a keyboard and a screen reader.

## Testing

Roles, names, states, keyboard behavior and focus follow Base UI v1.9.0's implementation and its tests. This is how they are checked:

| Check | How |
|---|---|
| The attributes that each part renders | Automated component tests |
| Keyboard, focus, dismissal and positioning | Automated browser tests, under both the Server and the WebAssembly render mode |
| The rules of [axe-core](https://github.com/dequelabs/axe-core) for WCAG 2.2 level A and AA, and its best practices | Automated browser tests, on every component, in 41 states, in Chromium, under the Server render mode |
| The names, descriptions and states that the browser gives to assistive technology | Automated browser tests in Chromium |
| Screen readers | Not tested yet, with any of them |

axe-core still reports a few things that the components do as Base UI does; [Known limitations](/overview/known-limitations#browsers) lists them.

All automated browser tests run in Chromium. The ones whose result depends on the browser, keyboard and focus among them, also run in [Firefox and in a build of WebKit](/overview/support-policy#browsers), which is not Safari.

Automated checks find only some accessibility problems, so this is not a claim of WCAG conformance. If something doesn't work with your assistive technology, [report it](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues).
