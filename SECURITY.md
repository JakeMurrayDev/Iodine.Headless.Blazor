# Security policy

## Supported versions

Security fixes are released for the latest version of `Iodine.Headless.Blazor` on [NuGet](https://www.nuget.org/packages/Iodine.Headless.Blazor). Earlier versions do not receive them.

## Reporting a vulnerability

Do not describe a vulnerability in a public issue, pull request or discussion.

1. Open the repository's [Security tab](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/security) and choose **Report a vulnerability**, if the button is there. The report is visible to the maintainer only.
2. If the button is not there, open an [issue](https://github.com/JakeMurrayDev/Iodine.Headless.Blazor/issues/new) that says only that you want to report a security problem and need a private channel. Leave out the component, the effect and any example. The maintainer will answer with one.

Include in the private report: the package version, the hosting model and render mode, the steps or markup that show the problem, and what an attacker gains.

There is no guaranteed response time and no bug bounty. Please allow a fix to be released before you publish details.

## Scope

In scope: the library's C# and JavaScript, its source generator, and the published package.

Out of scope: vulnerabilities in .NET, ASP.NET Core or a browser (report those to their vendors), and the sample application, the documentation website and the test fixtures in this repository, which are not meant to be deployed.

Values that a user types or selects reach your application as they are. Validate them on the server, whatever the component allowed.
