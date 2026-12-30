using System.Reflection;
using System.Text.RegularExpressions;
using ConsumerApp.Support;
using Iodine.Headless.Blazor;

namespace ConsumerApp;

/// <summary>
/// Ties the recorded markup to the <c>&lt;Part&gt;DataAttributes</c> constants. The constants are the attributes the library
/// promises, and <c>PublicAPI.Shipped.txt</c> holds their values; an attribute that is rendered without one is either a
/// constant that was forgotten or a marker a consumer must not use, and this test makes that choice explicit.
/// </summary>
public sealed partial class DataAttributeTests
{
    // Markers the parts and the browser modules find elements by. They are no API.
    private static readonly string[] s_markers =
    [
        "data-composite-item-active", "data-drawer-content", "data-id", "data-parent", "data-rootownerid", "data-type",
    ];

    // State attributes Base UI renders and declares no constant for; the port follows it in both.
    private static readonly string[] s_undeclaredUpstream =
    [
        "AccordionHeader data-closed", "AccordionHeader data-hidden", "AccordionHeader data-orientation",
        "AccordionItem data-closed", "AccordionItem data-hidden", "AccordionItem data-orientation",
        "AccordionPanel data-closed", "AccordionPanel data-hidden",
        "AccordionTrigger data-hidden", "AccordionTrigger data-orientation",
        "CollapsiblePanel data-disabled", "CollapsibleRoot data-disabled", "CollapsibleTrigger data-disabled",
        "ComboboxItemIndicator data-selected",
        "DrawerIndentBackground data-active",
        "FieldsetRoot data-disabled",
        "NavigationMenuList data-open", "NavigationMenuRoot data-open",
        "SliderLabel data-orientation",
    ];

    [Fact]
    public void Every_rendered_data_attribute_has_a_constant()
    {
        Dictionary<string, HashSet<string>> constants = typeof(Button).Assembly.GetExportedTypes()
            .Where(type => type.Name.EndsWith("DataAttributes", StringComparison.Ordinal))
            .ToDictionary(
                type => type.Name[..^"DataAttributes".Length],
                type => type.GetFields(BindingFlags.Public | BindingFlags.Static).Select(field => (string)field.GetRawConstantValue()!).ToHashSet());

        SortedSet<string> undeclared = new(StringComparer.Ordinal);
        foreach (string family in MarkupTests.Families.Select(row => row.Data[..^"Markup".Length]))
        {
            foreach (string line in Baseline.Read(Path.Combine("Markup", family + ".txt")).Split('\n'))
            {
                Match element = Element().Match(line);
                string part = element.Groups["part"].Value;
                foreach (Match attribute in DataAttribute().Matches(AttributeValue().Replace(element.Groups["attributes"].Value, string.Empty)))
                {
                    // An element a part renders beside its own is the family's: which part it belongs to is not recorded.
                    bool declared = part.Length > 0
                        ? constants.TryGetValue(part, out HashSet<string>? own) && own.Contains(attribute.Value)
                        : constants.Any(entry => entry.Key.StartsWith(family, StringComparison.Ordinal) && entry.Value.Contains(attribute.Value));
                    if (!declared && !IsMarker(attribute.Value))
                    {
                        undeclared.Add($"{(part.Length > 0 ? part : family)} {attribute.Value}");
                    }
                }
            }
        }

        Assert.Equal(s_undeclaredUpstream, undeclared);
    }

    private static bool IsMarker(string name) =>
        name.StartsWith("data-base-ui-", StringComparison.Ordinal) || name.StartsWith("data-iodine-", StringComparison.Ordinal) || s_markers.Contains(name);

    [GeneratedRegex(@"^\s*(?:(?<part>\w+): )?<[\w-]+(?<attributes>.*)>$")]
    private static partial Regex Element();

    [GeneratedRegex("=\"[^\"]*\"")]
    private static partial Regex AttributeValue();

    [GeneratedRegex("data-[a-z-]+")]
    private static partial Regex DataAttribute();
}
