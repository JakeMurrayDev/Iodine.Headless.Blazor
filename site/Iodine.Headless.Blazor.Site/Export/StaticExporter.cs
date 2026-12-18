using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using Iodine.Headless.Blazor.Site.Api;
using Iodine.Headless.Blazor.Site.Client;
using Iodine.Headless.Blazor.Site.Content;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;

namespace Iodine.Headless.Blazor.Site.Export;

/// <summary>Reads the export's command-line options.</summary>
public static class ExportOptions
{
    /// <summary>Gets the value after an option, for example the folder after <c>--export</c>.</summary>
    /// <param name="args">The command line.</param>
    /// <param name="option">The option.</param>
    /// <returns>The value, or <see langword="null"/> when the option is absent.</returns>
    public static string? ValueOf(string[] args, string option)
    {
        var index = Array.IndexOf(args, option);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
    }
}

/// <summary>
/// Writes the static site GitHub Pages serves (ADR 18 decisions 5 and 8): checks the content, then requests every page
/// and every static asset from the running app and writes them to a folder, then checks every link of the written
/// pages and writes <c>llms.txt</c> and <c>llms-full.txt</c>. Any problem fails the export with a list.
/// </summary>
public sealed partial class StaticExporter(WebApplication app, string folder, string basePath)
{
    private readonly List<string> problems = [];
    private readonly string basePath = basePath.EndsWith('/') ? basePath : basePath + "/";

    /// <summary>Runs the export.</summary>
    /// <returns>0 when the site was written without problems, 1 otherwise.</returns>
    public async Task<int> RunAsync()
    {
        var content = app.Services.GetRequiredService<ContentStore>();
        var api = app.Services.GetRequiredService<ApiReference>();
        var options = app.Services.GetRequiredService<SiteOptions>();

        CheckContent(content, api);
        if (problems.Count > 0)
        {
            return Report();
        }

        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        using var client = new HttpClient { BaseAddress = new Uri(address.TrimEnd('/') + basePath) };

        if (Directory.Exists(folder))
        {
            Directory.Delete(folder, recursive: true);
        }

        Directory.CreateDirectory(folder);

        var written = new HashSet<string>(StringComparer.Ordinal);
        foreach (var page in content.Pages.Values)
        {
            await WriteAsync(client, page.Slug, page.Slug.Length == 0 ? "index.html" : $"{page.Slug}/index.html", written);
        }

        await WriteAsync(client, "__not-found__", "404.html", written);

        foreach (var route in AssetRoutes())
        {
            await WriteAsync(client, route, route, written);
        }

        await File.WriteAllTextAsync(Path.Combine(folder, ".nojekyll"), "");
        await File.WriteAllTextAsync(Path.Combine(folder, "llms.txt"), LlmsIndex(content, options));
        await File.WriteAllTextAsync(Path.Combine(folder, "llms-full.txt"), LlmsFull(content, api, options));
        written.Add("llms.txt");
        written.Add("llms-full.txt");

        CheckLinks(content, written, options.SiteUrl);

        Console.WriteLine($"Exported {content.Pages.Count} pages and {written.Count - content.Pages.Count - 3} assets to {Path.GetFullPath(folder)}.");
        return Report();
    }

    private void CheckContent(ContentStore content, ApiReference api)
    {
        foreach (var item in content.Navigation.SelectMany(s => s.Items))
        {
            if (content.Find(item.Slug) is null)
            {
                problems.Add($"navigation.json: '{item.Title}' links to '{item.Slug}', which has no page.");
            }
        }

        foreach (var page in content.Pages.Values)
        {
            foreach (var link in page.InternalLinks)
            {
                if (content.Find(link) is null)
                {
                    problems.Add($"{page.SourcePath}: the link to '/{link}' has no page.");
                }
            }

            foreach (var segment in page.Segments)
            {
                switch (segment)
                {
                    case DemoSegment demo:
                        foreach (var flavour in (ReadOnlySpan<string>)["css", "tailwind"])
                        {
                            if (!DemoRegistry.Demos.ContainsKey($"{demo.Name}/{flavour}"))
                            {
                                problems.Add($"{page.SourcePath}: the demo '{demo.Name}' has no {flavour} version (Demos/…/{flavour}/Demo.razor).");
                            }
                        }

                        break;
                    case ApiSegment part when api.Find(part.Part) is null:
                        problems.Add($"{page.SourcePath}: the API table names '{part.Part}', which the library does not declare.");
                        break;
                }
            }
        }
    }

    private IEnumerable<string> AssetRoutes()
    {
        var routes = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var source in ((IEndpointRouteBuilder)app).DataSources)
        {
            foreach (var endpoint in source.Endpoints.OfType<RouteEndpoint>())
            {
                var pattern = endpoint.RoutePattern;
                var raw = pattern.RawText?.TrimStart('/') ?? "";
                if (pattern.Parameters.Count > 0 || raw.Length == 0 || raw.EndsWith(".gz", StringComparison.Ordinal) || raw.EndsWith(".br", StringComparison.Ordinal))
                {
                    continue;
                }

                // Only files: the framework's other endpoints (antiforgery, opaque redirects) have no extension.
                if (Path.HasExtension(raw))
                {
                    routes.Add(raw);
                }
            }
        }

        return routes;
    }

    private async Task WriteAsync(HttpClient client, string route, string file, HashSet<string> written)
    {
        using var response = await client.GetAsync(route);
        if (!response.IsSuccessStatusCode)
        {
            problems.Add($"GET {basePath}{route} returned {(int)response.StatusCode}.");
            return;
        }

        var path = Path.Combine(folder, file);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var output = File.Create(path);
        await response.Content.CopyToAsync(output);
        written.Add(file);
    }

    private void CheckLinks(ContentStore content, HashSet<string> written, string siteUrl)
    {
        var pages = content.Pages.Values.ToDictionary(
            page => page.Slug,
            page => File.ReadAllText(Path.Combine(folder, page.Slug.Length == 0 ? "index.html" : $"{page.Slug}/index.html")));
        foreach (var page in content.Pages.Values)
        {
            foreach (Match match in Reference().Matches(pages[page.Slug]))
            {
                // The translation guide links to this site by its full address, since it also ships in the package.
                var url = WebUtility.HtmlDecode(match.Groups["url"].Value);
                url = url.StartsWith(siteUrl, StringComparison.Ordinal) ? url[siteUrl.Length..] : url;
                if (url.Length == 0 || url.Contains("://", StringComparison.Ordinal) || url.StartsWith("//", StringComparison.Ordinal)
                    || url.StartsWith("mailto:", StringComparison.Ordinal) || url.StartsWith("data:", StringComparison.Ordinal))
                {
                    continue;
                }

                var target = url.Split('#', '?')[0];
                if (target.StartsWith(basePath, StringComparison.Ordinal))
                {
                    target = target[basePath.Length..];
                }

                target = target.TrimStart('.', '/').TrimEnd('/');
                var anchor = url.IndexOf('#', StringComparison.Ordinal);
                if (anchor >= 0 && anchor < url.Length - 1 && pages.TryGetValue(url[0] == '#' ? page.Slug : target, out var html)
                    && !html.Contains($"id=\"{WebUtility.HtmlEncode(url[(anchor + 1)..])}\"", StringComparison.Ordinal))
                {
                    problems.Add($"{page.SourcePath}: the exported page links to '{url}', whose page has no element with that id.");
                }

                if (target.Length == 0 || written.Contains(target) || written.Contains($"{target}/index.html"))
                {
                    continue;
                }

                problems.Add($"{page.SourcePath}: the exported page links to '{url}', which the export did not write.");
            }
        }
    }

    private static string LlmsIndex(ContentStore content, SiteOptions options)
    {
        var builder = new StringBuilder();
        builder.AppendLine("# Iodine.Headless.Blazor");
        builder.AppendLine();
        builder.AppendLine("> Headless, accessible UI components for Blazor Server and WebAssembly: an unofficial port of Base UI v1.9.0 with the same behaviour, ARIA, data attributes and CSS variables, written for Razor. NuGet package: Iodine.Headless.Blazor.");
        builder.AppendLine();
        builder.AppendLine($"The whole documentation as one file: {options.SiteUrl}llms-full.txt");
        foreach (var section in content.Navigation)
        {
            builder.AppendLine();
            builder.AppendLine($"## {section.Title}");
            builder.AppendLine();
            foreach (var item in section.Items)
            {
                var page = content.Find(item.Slug)!;
                builder.Append($"- [{item.Title}]({options.SiteUrl}{item.Slug})");
                builder.AppendLine(page.Description is { } d ? $": {d}" : "");
            }
        }

        return builder.ToString();
    }

    private static string LlmsFull(ContentStore content, ApiReference api, SiteOptions options)
    {
        var builder = new StringBuilder();
        builder.AppendLine("# Iodine.Headless.Blazor documentation");
        builder.AppendLine();
        builder.AppendLine("Every page of the documentation site, in navigation order. Demos are shown as their Razor source (the CSS flavour); API tables are generated from the library.");
        foreach (var item in content.Navigation.SelectMany(s => s.Items))
        {
            var page = content.Find(item.Slug)!;
            builder.AppendLine();
            builder.AppendLine("---");
            builder.AppendLine();
            builder.AppendLine($"# {page.Title}");
            builder.AppendLine();
            builder.AppendLine($"Source: {options.SiteUrl}{page.Slug}");
            if (page.Subtitle is { } subtitle)
            {
                builder.AppendLine();
                builder.AppendLine(subtitle);
            }

            builder.AppendLine();
            var markdown = PlaceholderLine().Replace(page.Markdown, match =>
            {
                if (match.Groups["demo"].Success)
                {
                    var files = content.SourcesOf(match.Groups["demo"].Value, "css");
                    return string.Concat(files.Select(f => $"```{f.Language} title=\"{f.Name}\"\n{f.Source.TrimEnd()}\n```\n"));
                }

                return ApiMarkdown(api.Find(match.Groups["api"].Value));
            });
            builder.AppendLine(markdown.Trim());
        }

        return builder.ToString();
    }

    private static string ApiMarkdown(ApiPart? part)
    {
        if (part is null)
        {
            return "";
        }

        var builder = new StringBuilder();
        builder.AppendLine(PlainText(part.Summary));
        builder.AppendLine();
        builder.AppendLine("| Parameter | Type | Default | Description |");
        builder.AppendLine("|---|---|---|---|");
        foreach (var p in part.Parameters)
        {
            builder.AppendLine($"| {p.Name} | `{p.Type}` | {(p.Default is { } d ? $"`{d}`" : "—")} | {Cell(p.Description)} |");
        }

        foreach (var (title, values) in (ReadOnlySpan<(string, IReadOnlyList<ApiNamedValue>)>)[("Attribute", part.DataAttributes), ("CSS variable", part.CssVariables)])
        {
            if (values.Count == 0)
            {
                continue;
            }

            builder.AppendLine();
            builder.AppendLine($"| {title} | Description |");
            builder.AppendLine("|---|---|");
            foreach (var value in values)
            {
                builder.AppendLine($"| {value.Name} | {Cell(value.Description)} |");
            }
        }

        return builder.ToString();
    }

    private static string Cell(string html) => PlainText(html).Replace("|", "\\|", StringComparison.Ordinal);

    private static string PlainText(string html) =>
        WebUtility.HtmlDecode(Tag().Replace(html.Replace("<code>", "`", StringComparison.Ordinal).Replace("</code>", "`", StringComparison.Ordinal), " ")).Trim();

    private int Report()
    {
        foreach (var problem in problems)
        {
            Console.Error.WriteLine($"error: {problem}");
        }

        return problems.Count == 0 ? 0 : 1;
    }

    [GeneratedRegex("(?:href|src)=\"(?<url>[^\"]*)\"")]
    private static partial Regex Reference();

    [GeneratedRegex("""^<demo name="(?<demo>[^"]+)"></demo>\s*$|^<api part="(?<api>[^"]+)"></api>\s*$""", RegexOptions.Multiline)]
    private static partial Regex PlaceholderLine();

    [GeneratedRegex("<[^>]+>")]
    private static partial Regex Tag();
}
