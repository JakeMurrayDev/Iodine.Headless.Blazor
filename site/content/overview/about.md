---
title: About Iodine Headless Blazor
subtitle: An open-source Blazor component library for building accessible user interfaces.
description: An overview of Iodine Headless Blazor, its relation to Base UI, its goals and what it needs to run.
---

Iodine Headless Blazor is an unstyled Blazor component library for building accessible user interfaces. It is a port of [Base UI](https://base-ui.com) v1.9.0 to Razor: the same components and parts, the same behaviour and keyboard handling, the same ARIA, data attributes and CSS variables. Its goal is a complete set of open-source UI components for Blazor Server and Blazor WebAssembly that behave as Base UI's do.

## Features

### Headless

The components are unstyled, ship no CSS and don't prescribe a styling solution. You keep complete control of your application's CSS layer: plain CSS, Tailwind or any other approach works. See [Styling](/handbook/styling).

### Accessible

Accessibility is the primary focus. The components follow the [WAI-ARIA design patterns](https://www.w3.org/WAI/ARIA/apg/patterns/) as Base UI implements them, and automated tests check them in a browser under both interactive render modes. [Accessibility](/overview/accessibility) says what your app provides and what has not been tested yet.

### Composable

Most parts render one element that you place, wrap and style yourself, so you can add or remove parts and arrange them as you need. A part's `Render` or `RenderFunction` parameter replaces the element it renders with your own markup. See [Composition](/handbook/composition).

## Built on Base UI

Base UI is an unstyled React component library from the creators of Radix, Material UI and Floating UI. Iodine Headless Blazor is built on its design, its behaviour and its documentation, which are released under the MIT licence; this site translates Base UI's pages to the port's Razor API. If you know Base UI, [Coming from Base UI](/overview/coming-from-base-ui) shows how its React API maps to Razor.

Iodine Headless Blazor is an unofficial port. It is not affiliated with or endorsed by MUI.

## .NET versions

The package targets .NET 11 and needs the .NET 11 SDK, `11.0.100` or later. [Support policy](/overview/support-policy) covers later .NET versions and the supported browsers.

## Render modes

The components work under the Server, WebAssembly and Auto interactive render modes. Under static server rendering they render their markup but don't respond to input. [Quick start](/overview/quick-start#set-up-your-hosting-model) shows the setup for each, and [Known limitations](/overview/known-limitations) says how they differ.

## JavaScript

The browser-side behaviour (keyboard, pointer, focus, dismissal, positioning and animations) is written in JavaScript that ships inside the package as static web assets and loads on demand. There is no bundler to configure and no `<script>` tag to add.

## Licence

Iodine Headless Blazor is open source under the MIT licence. The package includes the licence and the notices for the third-party code it contains. The source code, the issue tracker and a sample application are in the [repository on GitHub](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor).
