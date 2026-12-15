---
title: Releases
subtitle: How Iodine Headless Blazor is versioned and released.
description: The version scheme of Iodine Headless Blazor, the Base UI release it ports, prerelease labels, and where to find release notes.
---

## Release notes

Release notes are on [GitHub Releases](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/releases), starting with `1.0.0`. Every version, release candidates included, is a tag in the [repository](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/tags), and [NuGet](https://www.nuget.org/packages/Iodine.Headless.Blazor#versions-body-tab) lists the published ones. This site is published from the same tag, so it documents the released package.

## Version numbers

The package has its own [semantic version](https://semver.org), independent of Base UI's. A fix that only concerns the port gets a version of its own. The [Support policy](/overview/support-policy) says what each kind of release can change.

The version comes from the git tag: a release is the tag `v<version>` and nothing else.

## The Base UI version

Each release ports one Base UI release, currently **Base UI v1.9.0**. The version number doesn't say which one; the package does:

- the package description names it;
- the assembly carries it as metadata, `[assembly: AssemblyMetadata("BaseUIVersion", "v1.9.0")]`;
- the package README states it.

The Base UI version stays at v1.9.0 until the port's `1.0.0`. Each new Base UI release is triaged against the port in the meantime, and a severe fix to a component the port already has may be applied without moving to the new Base UI release. Moving to a newer Base UI release later bumps the port's minor version.

## Prerelease labels

Prerelease versions use NuGet's prerelease labels, in this order:

- `preview.N` while components were still being implemented. Each implementation milestone ended with a `v0.<n>.0-preview.1` tag, from `v0.1.0-preview.1` to `v0.6.0-preview.1`. They were not released on NuGet.
- `rc.N` once every component is implemented, so that the first users can report problems before `1.0.0` is fixed. `1.0.0-rc.1` was the first version on NuGet. The API can change from one release candidate to the next.
- the release itself, without a label: `1.0.0`.

NuGet hides prerelease versions unless you ask for them. Install the newest with `--prerelease`, or a specific one with `--version`:

```bash
dotnet add package Iodine.Headless.Blazor --prerelease
```

## Builds of main

Every push to the `main` branch builds the package and attaches it to that workflow run as an artifact, kept for 30 days. Its version is derived from the latest tag and the number of commits since it. These builds aren't published to NuGet and may contain breaking changes; check the pull requests merged since the last tag before using one.

## Reporting a problem

Report bugs and regressions in the [issue tracker](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues). If Base UI behaves differently from the port in the same situation, say so: the port's behaviour is meant to match Base UI v1.9.0. [Known limitations](/overview/known-limitations) lists the differences that are already known. Report security problems as the [Support policy](/overview/support-policy#reporting-a-security-problem) describes.
