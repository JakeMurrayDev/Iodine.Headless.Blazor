---
title: Support policy
subtitle: What stays stable in 1.x, what is supported, and how to report a problem.
description: The compatibility and support policy of Iodine Headless Blazor 1.x - versioning, .NET versions, hosting models, browsers, the public API, styling hooks, accessibility, Base UI updates, deprecation, and how to report bugs and security problems.
---

This is the policy planned for the stable 1.x releases, from `1.0.0`. It isn't final yet. Release candidates are covered by none of it: anything can still change between them.

## Versions

The package follows [semantic versioning](https://semver.org):

| Release | Contains |
|---|---|
| Patch, `1.0.x` | Fixes. |
| Minor, `1.x.0` | New components, parameters and types, deprecations, updates to a newer Base UI release, and fixes. |
| Major, `2.0.0` | Changes that can break your code or your styles. |

Fixes are released for the latest 1.x version only. They are not backported to earlier minor versions, so stay on the latest one.

The library is open source under the MIT licence and is provided without a warranty or a guaranteed response time.

## .NET versions

The package targets `net11.0` and needs the .NET 11 SDK, `11.0.100` or later. .NET 11 is a standard-term release that [Microsoft supports](https://dotnet.microsoft.com/platform/support/policy/dotnet-core) until November 2028. 1.x doesn't drop `net11.0` while Microsoft supports it. Support for a newer .NET version is added in a minor release.

## Hosting models

| Hosting model | Supported |
|---|---|
| Blazor Web App with Server, WebAssembly or Auto interactivity, with or without prerendering | Yes |
| Standalone Blazor WebAssembly | Yes |
| Static server rendering | The HTML only; see [Static server rendering](/overview/known-limitations#static-server-rendering) |
| Blazor Hybrid (.NET MAUI, WPF, Windows Forms) | Not tested, and not covered by this policy |

Differences between the hosting models that are listed under [Known limitations](/overview/known-limitations) are not bugs.

## Browsers

The current versions of Chrome, Edge, Firefox and Safari are supported, on desktop and mobile, [as for Blazor itself](https://learn.microsoft.com/aspnet/core/blazor/supported-platforms). A bug in one of them is a bug in the library; report it with the browser's version.

This is what the project tests, under both Server and WebAssembly:

| Browser | Tested |
|---|---|
| Chromium, the engine of Chrome and Edge | All automated browser tests |
| Firefox | The automated tests whose result depends on the browser: focus, keyboard, text input, pointers, positioning, scrolling and forms |
| Safari | Not tested. The same tests as for Firefox run in the WebKit build that comes with Playwright. WebKit is Safari's engine, but this is not Safari itself, and not an iPhone or iPad |
| Phones and tablets | Not tested on devices. A few automated tests imitate a touch screen |

[Known limitations](/overview/known-limitations#browsers) lists what differs between the browsers.

The CSS and JavaScript features the library uses need at least the versions below. They are Base UI v1.9.0's: it uses what was [widely available](https://web.dev/baseline) when Base UI 1.0 was released. These older versions are not tested.

| Browser | Has the features from version |
|---|---|
| Chrome, Edge | 111 |
| Firefox | 113 |
| Safari, on macOS and iOS | 16.4 |

A minor release can raise these versions when it moves to a Base UI release that does.

## What stays stable

Your app, or a component library built on this package, can move from one 1.x version to a later one without changes and without a rebuild. Within 1.x, these don't change in a way that breaks you:

- **The public C# API.** Types, members, signatures, parameter names, default values, constants and enum values stay, in source and in the compiled assembly.
- **Razor markup.** What compiles keeps compiling, type inference and `@bind-…` included. No parameter gets another default, and no existing parameter becomes required.
- **The default markup.** Each part keeps rendering the same element in the same place.
- **The styling hooks.** The `data-*` attributes and CSS variables that the component pages document keep their names and values, and so does the class `base-ui-disable-scrollbar`.
- **The runtime switches** `Iodine.Headless.Blazor.DevelopmentWarnings` and `Iodine.Headless.Blazor.SkipStaticContentRenders` keep their names and their effect.
- **Behaviour.** This covers keyboard handling, focus, dismissal, portals, controlled and uncontrolled values, the order and cancelation of events, and the reasons they carry. Fixes are the exception: see [Behaviour](#behaviour).

Two kinds of addition can still affect you. A new parameter can have the same name as an HTML attribute you already pass through. An enum can gain a value, so give a `switch` over `EventReason` a default case.

These can change in any release:

- ARIA attributes and roles, when a correction needs it: see [Accessibility](#accessibility);
- the JavaScript files under `_content/Iodine.Headless.Blazor/`, their exports, and the calls between C# and JavaScript;
- generated ids, and `data-*` attributes that aren't documented;
- inline styles, and the elements a part adds around its own, such as hidden inputs, focus guards and wrappers;
- the number and timing of renders, memory use, and the texts of errors and warnings.

## Behaviour

The reference for behaviour is the Base UI release that the package ports. Where a component differs from it, and the difference isn't documented, that is a bug. A fix can ship in a patch release even if an app came to depend on the wrong behaviour; the release notes say so.

## Accessibility

The library is responsible for the roles, states, relations, keyboard handling and focus management of its parts. Corrections to them ship as fixes, so a role or an ARIA attribute can change in a patch release; the release notes say so. Don't select on ARIA attributes in styles or tests where a `data-*` attribute exists.

Your app is responsible for accessible names, visible focus, contrast and the content it puts in the parts. Using the library doesn't make an app conform to WCAG by itself, and the library makes no such claim: its accessibility checks are automated, and no test with a screen reader has been run yet. See [Accessibility](/overview/accessibility#testing).

## Base UI updates

Each release ports exactly one Base UI release, which the [Releases](/overview/releases#the-base-ui-version) page names. A newer Base UI release is adopted as a whole in a minor release, not automatically and not on a fixed schedule. A severe fix can be taken over earlier, in a patch. If a Base UI release contains a change that would break this policy, the change waits for the next major version or ships as an option.

## Deprecation

An API that is going to be removed is first marked `[Obsolete]` in a minor release, with a message that names its replacement. It keeps working for the rest of 1.x and is removed in the next major version at the earliest.

## Reporting a bug

Open an issue in the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues). Include the package version, the hosting model and render mode, the browser, and the smallest markup that shows the problem. If Base UI behaves differently in the same situation, say so.

## Reporting a security problem

Follow the [security policy](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/security/policy) of the repository. Don't put the details of a vulnerability in a public issue.
