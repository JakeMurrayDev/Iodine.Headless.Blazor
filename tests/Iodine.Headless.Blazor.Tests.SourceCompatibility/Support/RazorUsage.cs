using System.Text.RegularExpressions;

namespace ConsumerApp.Support;

/// <summary>An attribute or slot written on a library component in a consumer's Razor file, as the Razor compiler emitted it.</summary>
/// <param name="Component">The full name of the component, without type arguments.</param>
/// <param name="Name">The attribute or slot name as written.</param>
/// <param name="IsBound">Whether the compiler found a parameter of that name: it then names it with <c>nameof</c>, and otherwise passes the text on.</param>
internal sealed partial record RazorUsage(string Component, string Name, bool IsBound)
{
    /// <summary>Reads the usages in one file the Razor compiler generated.</summary>
    /// <remarks>
    /// Two forms matter: <c>b.OpenComponent&lt;global::C&lt;T&gt;&gt;(n)</c> … <c>b.CloseComponent()</c>, and the frames added on
    /// the same builder between them, <c>b.AddComponentParameter(n, nameof(global::C&lt;T&gt;.P), …)</c> for a parameter and
    /// <c>b.AddComponentParameter(n, "P", …)</c> or <c>b.AddAttribute(n, "P", …)</c> for a slot or a name no parameter has.
    /// A nested fragment uses another builder variable, so one stack per variable is enough.
    /// </remarks>
    public static List<RazorUsage> Read(string generatedCode)
    {
        string code = Whitespace().Replace(Directives().Replace(generatedCode, string.Empty), " ");
        Dictionary<string, Stack<string>> open = [];
        List<RazorUsage> usages = [];
        foreach (Match match in Frames().Matches(code))
        {
            string builder = match.Groups["builder"].Value;
            if (!open.TryGetValue(builder, out Stack<string>? components))
            {
                open[builder] = components = new Stack<string>();
            }

            if (match.Groups["open"].Success)
            {
                components.Push(match.Groups["open"].Value);
            }
            else if (match.Groups["close"].Success)
            {
                components.Pop();
            }
            else if (match.Groups["bound"].Success)
            {
                usages.Add(new RazorUsage(components.Peek(), match.Groups["bound"].Value, IsBound: true));
            }
            else if (components.Count > 0)
            {
                usages.Add(new RazorUsage(components.Peek(), match.Groups["literal"].Value, IsBound: false));
            }
        }

        return usages;
    }

    [GeneratedRegex(@"^[ \t]*#.*$", RegexOptions.Multiline)]
    private static partial Regex Directives();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    // An element's frames are skipped: OpenElement pushes nothing, and an attribute of an element inside a component's
    // fragment is on the fragment's own builder, whose stack is then empty or holds a sibling already closed.
    [GeneratedRegex(
        """
        \b(?<builder>__builder\d*)\.(?:
            OpenComponent<\s*global::(?<open>[\w.]+)[^;]*?>\s*\(
          | (?<close>CloseComponent)\(
          | AddComponentParameter\(\s*\w+,\s*nameof\(\s*[^)]*\.\s*(?<bound>\w+)\s*\)
          | (?:AddComponentParameter|AddAttribute)(?:<[^(]*>)?\(\s*\w+,\s*"(?<literal>[^"]+)"
        )
        """,
        RegexOptions.IgnorePatternWhitespace)]
    private static partial Regex Frames();
}
