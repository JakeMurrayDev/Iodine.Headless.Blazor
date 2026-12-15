using System.Net;
using System.Text.RegularExpressions;
using Markdig.Renderers;
using Markdig.Renderers.Html;
using Markdig.Syntax;

namespace Iodine.Headless.Blazor.Site.Content;

/// <summary>
/// Renders a fenced code block as the site's code figure: an optional title from the fence's <c>title="…"</c> argument,
/// the highlighted code (focusable, so the keyboard scrolls a long line), and a copy button. <c>```razor title="Anatomy"</c> becomes a figure captioned "Anatomy".
/// </summary>
public sealed partial class SiteCodeBlockRenderer : HtmlObjectRenderer<CodeBlock>
{
    /// <summary>Renders the figure for a code block.</summary>
    /// <param name="language">The language for highlighting.</param>
    /// <param name="title">The caption, if any.</param>
    /// <param name="code">The code.</param>
    /// <returns>The figure's HTML.</returns>
    public static string RenderFigure(string? language, string? title, string code)
    {
        var caption = string.IsNullOrEmpty(title)
            ? ""
            : $"<figcaption>{WebUtility.HtmlEncode(title)}</figcaption>";
        var lang = string.IsNullOrEmpty(language) ? "text" : WebUtility.HtmlEncode(language);
        return $"<figure class=\"code-block\">{caption}<button type=\"button\" class=\"copy-button\" data-copy aria-label=\"Copy code\">Copy</button><pre tabindex=\"0\"><code class=\"language-{lang}\">{Highlighter.Highlight(code, language)}</code></pre></figure>\n";
    }

    /// <inheritdoc />
    protected override void Write(HtmlRenderer renderer, CodeBlock obj)
    {
        string? language = null;
        string? title = null;
        if (obj is FencedCodeBlock fenced)
        {
            language = fenced.Info;
            var match = TitleArgument().Match(fenced.Arguments ?? "");
            if (match.Success)
            {
                title = match.Groups[1].Value;
            }
        }

        var code = obj.Lines.ToString();
        renderer.Write(RenderFigure(language, title, code));
    }

    [GeneratedRegex("title=\"([^\"]*)\"")]
    private static partial Regex TitleArgument();
}
