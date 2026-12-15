---
title: Support policy
subtitle: What stays stable in 1.x, what is supported, and how to report a problem.
description: The compatibility and support policy of Iodine Headless Blazor 1.x - versioning, .NET versions, hosting models, browsers, the public API, styling hooks, accessibility, Base UI updates, deprecation, and how to report bugs and security problems.
---

This policy applies to the stable 1.x releases, from `1.0.0`. Release candidates are covered by none of it: anything can still change between them.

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

The library is written for the browsers Base UI v1.9.0 supports: the features that were [widely available](https://web.dev/baseline) when Base UI 1.0 was released. In versions:

| Browser | From version |
|---|---|
| Chrome, Edge | 111 |
| Firefox | 113 |
| Safari, on macOS and iOS | 16.4 |

Every change is tested automatically in Chromium, under both Server and WebAssembly. A bug in any of the browsers above is a bug in the library; report it with the browser's version. A minor release can raise these versions when it moves to a Base UI release that does.

## What stays stable

Within 1.x, these don't change in a way that breaks working code:

- **The public C# API**: the components, their parameters, type parameters, methods and templates, and the public types and members of the package.
- **Razor source**: markup that compiles without warnings against one 1.x version compiles against later ones. Two additions are not counted as breaking. A new parameter can have the same name as an attribute you already pass through, and a new value can appear in an enum, so give a `switch` over `EventReason` a default case.
- **The styling hooks**: the `data-*` attributes, CSS variables and generated class name that the component pages document, and which part renders which element by default.
- **The runtime switches** documented on this site.

The promise is for source code. Rebuild your app, and any component library that uses this one, when you update.

These are details of the implementation and can change in any release:

- the JavaScript files under `_content/Iodine.Headless.Blazor/`, their names, exports and the calls between C# and JavaScript;
- generated ids (`base-ui-…`) and `data-*` attributes that aren't documented;
- elements that a part adds around or beside its own, such as hidden inputs, focus guards and portal wrappers, and the inline styles the parts write;
- the number and timing of renders, and the texts of error messages and warnings;
- anything reached by reflection.

## Behaviour

The reference for behaviour is the Base UI release that the package ports. Where a component differs from it, and the difference isn't documented, that is a bug. A fix can ship in a patch release even if an app came to depend on the wrong behaviour; the release notes say so.

## Accessibility

The library is responsible for the roles, states, relations, keyboard handling and focus management of its parts. Corrections to them ship as fixes, so an ARIA attribute can change in a patch release. Don't select on ARIA attributes in styles or tests where a `data-*` attribute exists.

Your app is responsible for accessible names, visible focus, contrast and the content it puts in the parts. Using the library doesn't make an app conform to WCAG by itself. See [Accessibility](/overview/accessibility).

## Base UI updates

Each release ports exactly one Base UI release, which the [Releases](/overview/releases#the-base-ui-version) page names. A newer Base UI release is adopted as a whole in a minor release, not automatically and not on a fixed schedule. A severe fix can be taken over earlier, in a patch. If a Base UI release contains a change that would break this policy, the change waits for the next major version or ships as an option.

## Deprecation

An API that is going to be removed is first marked `[Obsolete]` in a minor release, with a message that names its replacement. It keeps working for the rest of 1.x and is removed in the next major version at the earliest.

## Reporting a bug

Open an issue in the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues). Include the package version, the hosting model and render mode, the browser, and the smallest markup that shows the problem. If Base UI behaves differently in the same situation, say so.

## Reporting a security problem

Follow the [security policy](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/security/policy) of the repository. Don't put the details of a vulnerability in a public issue.
