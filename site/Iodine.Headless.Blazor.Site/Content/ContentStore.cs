using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Markdig;
using Markdig.Extensions.AutoIdentifiers;
using Markdig.Renderers;
using Markdig.Renderers.Html;
using Markdig.Syntax;
using Markdig.Syntax.Inlines;

namespace Iodine.Headless.Blazor.Site.Content;

/// <summary>
/// Loads the site's pages from the Markdown embedded in this assembly (<c>site/content</c> and the translation guide),
/// renders them once, and answers the routes, the navigation and the demo sources.
/// </summary>
/// <remarks>
/// Markdown conventions: an optional front matter block (<c>title</c>, <c>subtitle</c>, <c>description</c>); the first
/// level-one heading is the title when the front matter has none, and is removed from the body; a line
/// <c>&lt;demo name="switch/hero"&gt;&lt;/demo&gt;</c> mounts a demo; a line <c>&lt;api part="SwitchRoot"&gt;&lt;/api&gt;</c>
/// renders a part's API tables; a link starting with <c>/</c> is a site route; a relative link from a file outside
/// <c>site/content</c> resolves to the repository on GitHub.
/// </remarks>
public sealed partial class ContentStore
{
    /// <summary>The repository the "edit" links and repository-relative links point at.</summary>
    public const string RepositoryUrl = "https://github.com/JakeMurrayDev/Iodine.Headless.Blazor";

    private static readonly MarkdownPipeline s_pipeline = new MarkdownPipelineBuilder()
        .UseAutoIdentifiers(AutoIdentifierOptions.GitHub)
        .UsePipeTables()
        .UseEmphasisExtras()
        .Build();

    private readonly Dictionary<string, DocPage> pages = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> demoSources = new(StringComparer.Ordinal);

    /// <summary>Initializes a new instance of the <see cref="ContentStore"/> class from the embedded resources.</summary>
    public ContentStore()
    {
        var assembly = typeof(ContentStore).Assembly;
        foreach (var name in assembly.GetManifestResourceNames())
        {
            var normalized = name.Replace('\\', '/');
            if (normalized.StartsWith("content/", StringComparison.Ordinal) && normalized.EndsWith(".md", StringComparison.Ordinal))
            {
                var relative = normalized["content/".Length..^".md".Length];
                var slug = relative == "index" ? "" : relative;
                AddPage(slug, Read(assembly, name), $"site/content/{relative}.md");
            }
            else if (normalized.StartsWith("demos/", StringComparison.Ordinal))
            {
                demoSources[normalized["demos/".Length..]] = Read(assembly, name);
            }
        }

        // The guide also ships in the NuGet package, so its description is here and not in front matter of its own.
        const string guide = "---\ndescription: How Base UI's React API maps to Razor - setup, part names, props and parameters, events, render, and styling hooks, with the same example in both.\n---\n\n";
        AddPage("overview/coming-from-base-ui", guide + Read(assembly, "guides/base-ui-to-iodine.md"), "docs/guides/base-ui-to-iodine.md");

        var navigation = JsonSerializer.Deserialize<NavigationFile>(Read(assembly, "content/navigation.json"), JsonSerializerOptions.Web)
            ?? throw new InvalidOperationException("site/content/navigation.json is empty.");
        Navigation = navigation.Sections.Select(s => new NavSection(s.Title, s.Items.Select(i => new NavItem(i.Title, i.Slug)).ToList())).ToList();
    }

    /// <summary>Gets the side navigation.</summary>
    public IReadOnlyList<NavSection> Navigation { get; }

    /// <summary>Gets every page, by route.</summary>
    public IReadOnlyDictionary<string, DocPage> Pages => pages;

    /// <summary>Gets the demo source files, keyed by path under <c>Demos/</c>, for example <c>Switch/Hero/Css/Demo.razor</c>.</summary>
    public IReadOnlyDictionary<string, string> DemoSources => demoSources;

    /// <summary>Finds a page by route.</summary>
    /// <param name="slug">The route without its leading or trailing slash.</param>
    /// <returns>The page, or <see langword="null"/>.</returns>
    public DocPage? Find(string? slug) => pages.GetValueOrDefault((slug ?? "").Trim('/'));

    /// <summary>Gets the source files of one flavour of a demo: the flavour's own files, then the family's shared stylesheets.</summary>
    /// <param name="demo">The demo's key without its flavour, for example <c>popover/hero</c>.</param>
    /// <param name="flavour"><c>css</c> or <c>tailwind</c>.</param>
    /// <returns>The files, as (file name, language, source) in display order.</returns>
    public IReadOnlyList<(string Name, string Language, string Source)> SourcesOf(string demo, string flavour)
    {
        var parts = demo.Split('/');
        var family = ToPascal(parts[0]);
        var folder = $"{family}/{string.Join('/', parts.Skip(1).Select(ToPascal))}/{ToPascal(flavour)}/";
        var files = demoSources
            .Where(kv => kv.Key.StartsWith(folder, StringComparison.Ordinal))
            .OrderBy(kv => kv.Key.EndsWith(".razor", StringComparison.Ordinal) ? 0 : 1)
            .ThenBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => (kv.Key[folder.Length..], Language(kv.Key), kv.Value))
            .ToList();
        if (flavour == "css")
        {
            files.AddRange(demoSources
                .Where(kv => kv.Key.StartsWith(family + "/", StringComparison.Ordinal) && kv.Key.Count(c => c == '/') == 1)
                .OrderBy(kv => kv.Key, StringComparer.Ordinal)
                .Select(kv => (kv.Key[(family.Length + 1)..], Language(kv.Key), kv.Value)));
        }

        return files;
    }

    private static string Language(string path) => path.EndsWith(".css", StringComparison.Ordinal) ? "css" : "razor";

    private static string ToPascal(string kebab) =>
        string.Concat(kebab.Split('-').Select(p => p.Length == 0 ? p : char.ToUpperInvariant(p[0]) + p[1..]));

    private static string Read(Assembly assembly, string name)
    {
        var resource = assembly.GetManifestResourceNames().FirstOrDefault(n => n.Replace('\\', '/') == name)
            ?? throw new InvalidOperationException($"The embedded resource '{name}' is missing.");
        using var stream = assembly.GetManifestResourceStream(resource)!;
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd().Replace("\r\n", "\n");
    }

    private void AddPage(string slug, string text, string sourcePath)
    {
        var (front, body) = SplitFrontMatter(text);
        var document = Markdown.Parse(body, s_pipeline);

        string? title = front.GetValueOrDefault("title");
        var firstHeading = document.Descendants<HeadingBlock>().FirstOrDefault(h => h.Level == 1);
        if (firstHeading is not null)
        {
            title ??= InlineText(firstHeading.Inline);
            body = body.Remove(firstHeading.Span.Start, firstHeading.Span.Length).TrimStart('\n');
            document.Remove(firstHeading);
        }

        var headings = new List<PageHeading>();
        foreach (var heading in document.Descendants<HeadingBlock>())
        {
            if (heading.Level is 2 or 3 && heading.GetAttributes().Id is { } id)
            {
                headings.Add(new PageHeading(heading.Level, id, InlineText(heading.Inline)));
            }
        }

        var links = new List<string>();
        var fromContent = sourcePath.StartsWith("site/content/", StringComparison.Ordinal);
        foreach (var link in document.Descendants<LinkInline>())
        {
            if (link.Url is not { Length: > 0 } url || link.IsImage)
            {
                continue;
            }

            if (url.StartsWith('/'))
            {
                var route = url.TrimStart('/');
                var anchor = route.IndexOf('#', StringComparison.Ordinal);
                var target = (anchor >= 0 ? route[..anchor] : route).TrimEnd('/');

                // A page has no extension; a file such as llms.txt is checked against the export instead.
                if (!Path.HasExtension(target))
                {
                    links.Add(target);
                }
                link.Url = route.Length == 0 ? "./" : route;
            }
            else if (!fromContent && !url.Contains("://", StringComparison.Ordinal) && !url.StartsWith('#') && !url.StartsWith("mailto:", StringComparison.Ordinal))
            {
                var directory = Path.GetDirectoryName(sourcePath)!.Replace('\\', '/');
                var resolved = Path.GetFullPath(Path.Combine("/", directory, url)).Replace('\\', '/').TrimStart('/');
                link.Url = $"{RepositoryUrl}/blob/main/{resolved}";
            }
        }

        using var writer = new StringWriter();
        var renderer = new HtmlRenderer(writer);
        s_pipeline.Setup(renderer);
        renderer.ObjectRenderers.ReplaceOrAdd<CodeBlockRenderer>(new SiteCodeBlockRenderer());
        renderer.Render(document);
        writer.Flush();

        pages[slug] = new DocPage(
            slug,
            title ?? throw new InvalidOperationException($"{sourcePath} has no title."),
            front.GetValueOrDefault("subtitle"),
            front.GetValueOrDefault("description") ?? front.GetValueOrDefault("subtitle"),
            body,
            Split(writer.ToString()),
            headings,
            links,
            sourcePath);
    }

    private static List<PageSegment> Split(string html)
    {
        var segments = new List<PageSegment>();
        var last = 0;
        foreach (Match match in Placeholder().Matches(html))
        {
            if (match.Index > last)
            {
                segments.Add(new HtmlSegment(html[last..match.Index]));
            }

            segments.Add(match.Groups["demo"].Success
                ? new DemoSegment(match.Groups["demo"].Value)
                : new ApiSegment(match.Groups["api"].Value));
            last = match.Index + match.Length;
        }

        if (last < html.Length)
        {
            segments.Add(new HtmlSegment(html[last..]));
        }

        return segments;
    }

    private static (Dictionary<string, string> Front, string Body) SplitFrontMatter(string text)
    {
        var front = new Dictionary<string, string>(StringComparer.Ordinal);
        if (!text.StartsWith("---\n", StringComparison.Ordinal))
        {
            return (front, text);
        }

        var end = text.IndexOf("\n---\n", 4, StringComparison.Ordinal);
        foreach (var line in text[4..end].Split('\n'))
        {
            var colon = line.IndexOf(':', StringComparison.Ordinal);
            if (colon > 0)
            {
                front[line[..colon].Trim()] = line[(colon + 1)..].Trim().Trim('"');
            }
        }

        return (front, text[(end + 5)..]);
    }

    private static string InlineText(ContainerInline? inline)
    {
        var builder = new StringBuilder();
        foreach (var child in inline?.Descendants<Inline>() ?? [])
        {
            switch (child)
            {
                case LiteralInline literal:
                    builder.Append(literal.Content);
                    break;
                case CodeInline code:
                    builder.Append(code.Content);
                    break;
            }
        }

        return builder.ToString();
    }

    // A placeholder line is a paragraph of inline HTML to CommonMark, so the paragraph tags go with it.
    [GeneratedRegex("""(?:<p>)?(?:<demo name="(?<demo>[^"]+)"></demo>|<api part="(?<api>[^"]+)"></api>)(?:</p>)?\s*""")]
    private static partial Regex Placeholder();

    private sealed record NavigationFile(IReadOnlyList<NavigationSection> Sections);

    private sealed record NavigationSection(string Title, IReadOnlyList<NavigationItem> Items);

    private sealed record NavigationItem(string Title, string Slug);
}
