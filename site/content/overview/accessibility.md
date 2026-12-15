---
title: Accessibility
subtitle: Learn how to make the most of the components' accessibility features and guidelines.
description: The accessibility features Iodine Headless Blazor handles for you, and what your application still needs to provide.
---

Accessibility is a top priority. The components handle many complex accessibility details, including ARIA attributes, roles, pointer interactions, keyboard navigation and focus management, as Base UI does. The goal is an accessible user experience out of the box, with parameters to configure it.

This page highlights some of the key accessibility features, and the parts of accessibility your application still has to provide.

## Keyboard navigation

The components follow the [WAI-ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/) to provide keyboard accessibility out of the box. This is critical for people who have difficulty using a pointer device, and it also matters to people who prefer the keyboard or another input mode.

Many components support the arrow keys, typing to jump to an item, <kbd>Home</kbd>, <kbd>End</kbd>, <kbd>Enter</kbd> and <kbd>Esc</kbd>. The keyboard, pointer, focus and dismissal handling runs in JavaScript in the browser, under both the Server and WebAssembly render modes.

## Focus management

The components move focus automatically after a user interaction, for example into a dialog when it opens and back to its trigger when it closes. Popups such as [Dialog](/components/dialog), [Popover](/components/popover) and [Drawer](/components/drawer) take `InitialFocus` and `FinalFocus` parameters to choose where focus goes instead.

While the components manage focus, it's your responsibility to show it visually. Style the `:focus` or `:focus-visible` CSS pseudo-classes for that. WCAG provides [guidelines on focus appearance](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance).

## Color contrast

When styling elements, meet the minimum requirements for color contrast between each foreground element and its background. Unless your application has strict requirements around compliance with current standards, consider following [APCA](https://apcacontrast.com/).

## Accessible labels

[Form](/components/form), [Field](/components/field), [Fieldset](/components/fieldset) and [Input](/components/input) associate labels, descriptions and error messages with their form controls automatically. You can also use the native HTML `<label>` element to give context to an input.

Most applications also present custom controls that need accessible names from markup such as `alt`, `aria-label` or `aria-labelledby`. Parts pass these attributes through to the element they render. WAI-ARIA provides guidelines on [providing accessible names](https://www.w3.org/TR/wai-aria-1.2/#namecalculation) to custom controls.

## What your app provides

The components can't supply these. Check them for each component you use:

- **A name for every control and popup.** Use the label part where there is one (`SelectLabel`, `SliderLabel`, `MeterLabel`, `ProgressLabel`, `FieldsetLegend`, `DialogTitle`), and `aria-label` where there isn't: icon buttons, toolbars, toggle groups, and the popup of a [Context Menu](/components/context-menu).
- **A name for a trigger with a tooltip.** A [Tooltip](/components/tooltip) is visual only and doesn't label its trigger.
- **Translations of the built-in labels.** A few parts have an English `aria-label`: "Increase" and "Decrease" on the Number Field buttons, and "Notifications" on `ToastViewport`. Set your own `aria-label` on the part to replace it. The visually hidden "Dismiss" button that a Combobox popup adds for screen readers can't be translated, as in Base UI.
- **Announcement of errors that appear later.** `FieldError` describes its control, so a screen reader reads it when the control has focus. It isn't a live region. If an error appears while the focus is elsewhere, announce it yourself, for example with `role="alert"` on the part.
- **Instructions for uncommon keys**, such as those that reach and remove the chips of a [Combobox](/components/combobox).
- **Visible states in your CSS**: focus, the highlighted item of a list, checked, disabled and invalid, with enough contrast and not by color alone.

Using accessible components doesn't make a page accessible by itself. Test your pages with a keyboard and a screen reader.

## Testing

The behaviour, including roles, ARIA attributes, keyboard navigation and focus, is specified per component from Base UI's implementation and its tests. The attributes the components render are checked by component tests, and everything that happens in the browser (keyboard, focus, dismissal, positioning) is checked by browser tests that run once under each interactive render mode, Server and WebAssembly.
