using System.Text;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp.Support;

/// <summary>Writes rendered markup one element per line, each with the part that rendered it, so that a change reads as a diff.</summary>
internal static partial class MarkupText
{
    /// <summary>The attribute bUnit writes on an element a part captured; its value is the reference's id, or empty after a later render.</summary>
    private const string ReferenceAttribute = "blazor:elementreference";

    public static string Write(IRenderedComponent<IComponent> page)
    {
        Dictionary<INode, string> partNames = NameElements(page);
        Dictionary<string, string> ids = [];
        StringBuilder text = new();
        foreach (INode node in page.Nodes)
        {
            Append(text, node, partNames, ids, depth: 0);
        }

        return text.ToString();
    }

    // bUnit parses each component's markup into nodes of its own, so a part's element is found in the page by its text
    // without bUnit's own attributes: equal elements are told apart by their order, which is the document's in both.
    private static Dictionary<INode, string> NameElements(IRenderedComponent<IComponent> page)
    {
        List<(IElement Element, string Text)> unnamed = [.. page.Nodes
            .SelectMany(node => node.DescendantsAndSelf<IElement>())
            .Select(element => (element, WithoutBunitAttributes(element.OuterHtml)))];
        Dictionary<INode, string> names = [];
        foreach (IRenderedComponent<IComponent> part in page.FindComponents<IComponent>())
        {
            if (part.Instance.GetType().GetProperty("Element")?.GetValue(part.Instance) is not ElementReference { Id: { } id })
            {
                continue;
            }

            IElement? element = part.Nodes.SelectMany(node => node.DescendantsAndSelf<IElement>())
                .FirstOrDefault(candidate => candidate.GetAttribute(ReferenceAttribute) is { } reference && (reference == id || reference.Length == 0));
            int index = element is null ? -1 : unnamed.FindIndex(candidate => candidate.Text == WithoutBunitAttributes(element.OuterHtml));
            if (index >= 0)
            {
                names[unnamed[index].Element] = part.Instance.GetType().Name.Split('`')[0];
                unnamed.RemoveAt(index);
            }
        }

        return names;
    }

    /// <summary>Removes the attributes bUnit adds, whose values differ from one run to the next.</summary>
    /// <param name="markup">The markup bUnit wrote.</param>
    /// <returns>The markup the library rendered.</returns>
    public static string WithoutBunitAttributes(string markup) => BunitAttribute().Replace(markup, string.Empty);

    private static void Append(StringBuilder text, INode node, Dictionary<INode, string> partNames, Dictionary<string, string> ids, int depth)
    {
        string indent = new(' ', depth * 2);
        if (node is IText { Data: var data } && !string.IsNullOrWhiteSpace(data))
        {
            text.Append(indent).Append('"').Append(data.Trim()).Append("\"\n");
        }

        if (node is not IElement element)
        {
            return;
        }

        text.Append(indent);
        if (partNames.TryGetValue(element, out string? part))
        {
            text.Append(part).Append(": ");
        }

        text.Append('<').Append(element.LocalName);
        foreach (IAttr attribute in element.Attributes
            .Where(attribute => !attribute.Name.StartsWith("blazor:", StringComparison.Ordinal))
            .OrderBy(attribute => attribute.Name, StringComparer.Ordinal))
        {
            text.Append(' ').Append(attribute.Name);
            if (attribute.Value.Length > 0)
            {
                text.Append("=\"").Append(Generated().Replace(attribute.Value, match => Renumber(ids, match.Value))).Append('"');
            }
        }

        text.Append(">\n");
        foreach (INode child in element.ChildNodes)
        {
            Append(text, child, partNames, ids, depth + 1);
        }
    }

    // Generated ids are numbered by first appearance, so a part that draws one more does not change every line after it.
    private static string Renumber(Dictionary<string, string> ids, string id)
    {
        if (!ids.TryGetValue(id, out string? number))
        {
            ids[id] = number = $"id{ids.Count + 1}";
        }

        return number;
    }

    [GeneratedRegex(" blazor:[a-z:]+=\"[^\"]*\"", RegexOptions.IgnoreCase)]
    private static partial Regex BunitAttribute();

    [GeneratedRegex("base-ui-[0-9]+")]
    private static partial Regex Generated();
}
