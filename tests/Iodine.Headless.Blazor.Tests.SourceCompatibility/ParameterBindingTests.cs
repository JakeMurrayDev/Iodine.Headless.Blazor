using System.Reflection;
using ConsumerApp.Support;
using Iodine.Headless.Blazor;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp;

/// <summary>
/// Closes the silent half of a parameter rename. Every part takes unmatched attributes, so <c>NativeButton="false"</c> on a
/// part whose parameter was renamed still compiles and runs: the value lands on the element as an attribute and the part
/// keeps its default. These tests read what the Razor compiler made of every attribute in <c>Consumer/</c>.
/// </summary>
public sealed class ParameterBindingTests
{
    private static readonly Assembly s_library = typeof(Button).Assembly;

    public static TheoryData<string> Consumers { get; } =
        [.. typeof(ParameterBindingTests).Assembly.GetTypes()
            .Where(type => type.IsPublic && type.Name.EndsWith("Consumer", StringComparison.Ordinal) && typeof(IComponent).IsAssignableFrom(type))
            .Select(type => type.Name)
            .Order(StringComparer.Ordinal)];

    [Theory]
    [MemberData(nameof(Consumers))]
    public void Every_parameter_a_consumer_writes_binds(string consumer)
    {
        List<RazorUsage> usages = Read(consumer);

        Assert.NotEmpty(usages);
        // A PascalCase name is meant as a parameter. A slot (ChildContent, ItemContent) is emitted as text, so it is looked
        // up; a name in lower case is an HTML attribute and belongs to the unmatched ones.
        Assert.All(
            usages.Where(usage => !usage.IsBound && char.IsUpper(usage.Name[0])),
            usage => Assert.True(
                ParameterOf(usage) is not null,
                $"{consumer}.razor: `{usage.Name}` is no parameter of {usage.Component}. It compiles and is rendered as an HTML attribute."));
    }

    [Fact]
    public void Every_public_parameter_is_written_by_a_consumer()
    {
        HashSet<string> written = [.. Consumers
            .SelectMany(consumer => Read(consumer.Data))
            .Select(ParameterOf)
            .OfType<PropertyInfo>()
            .Select(Describe)];

        string[] missing = [.. s_library.GetExportedTypes()
            .Where(type => typeof(IComponent).IsAssignableFrom(type))
            .SelectMany(type => type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            // AdditionalAttributes: never written by name, every @attributes and every HTML attribute goes there.
            .Where(property => property.GetCustomAttribute<ParameterAttribute>() is { CaptureUnmatchedValues: false })
            .Select(Describe)
            .Where(parameter => !written.Contains(parameter))
            .Order(StringComparer.Ordinal)];

        Assert.True(missing.Length == 0, "No file in Consumer/ writes: " + string.Join(", ", missing));
    }

    private static List<RazorUsage> Read(string consumer)
    {
        string file = Directory.EnumerateFiles(ProjectFiles.RazorGenerated, consumer + "_razor.g.cs", SearchOption.AllDirectories).Single();
        return [.. RazorUsage.Read(File.ReadAllText(file)).Where(usage => usage.Component.StartsWith("Iodine.", StringComparison.Ordinal))];
    }

    private static PropertyInfo? ParameterOf(RazorUsage usage)
    {
        Type component = s_library.GetExportedTypes().Single(type => type.FullName!.Split('`')[0] == usage.Component);
        PropertyInfo? property = component.GetProperty(usage.Name, BindingFlags.Public | BindingFlags.Instance);
        return property?.GetCustomAttribute<ParameterAttribute>() is null ? null : property;
    }

    private static string Describe(PropertyInfo property) => $"{property.DeclaringType!.Name.Split('`')[0]}.{property.Name}";
}
