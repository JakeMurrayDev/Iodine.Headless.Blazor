using System.Globalization;
using ConsumerApp.Support;
using Iodine.Headless.Blazor;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp;

/// <summary>
/// Records the markup every part renders by default, which a consumer's CSS, tests and assistive technology depend on: the
/// element, its <c>data-*</c>, ARIA and style attributes, and the nesting. One reviewable file per family; what the browser
/// modules add after the first render is the browser specs' to check.
/// </summary>
/// <remarks>
/// A part formats its numbers in the current culture, so the files record them in one culture, en-US. CI's Linux runner has
/// the C locale, whose invariant culture writes "24 %" where en-US writes "24%".
/// </remarks>
public sealed class MarkupTests : IDisposable
{
    // Rendered only once the browser has measured an overflow or is scrubbing under pointer lock.
    private static readonly string[] s_needBrowser = [nameof(NumberFieldScrubAreaCursor), nameof(ScrollAreaCorner)];

    private readonly CultureInfo previous = CultureInfo.CurrentCulture;

    public MarkupTests()
    {
        CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("en-US");
    }

    public static TheoryData<string> Families { get; } =
        [.. typeof(MarkupTests).Assembly.GetTypes()
            .Where(type => type.Name.EndsWith("Markup", StringComparison.Ordinal) && typeof(IComponent).IsAssignableFrom(type))
            .Select(type => type.Name)
            .Order(StringComparer.Ordinal)];

    [Theory]
    [MemberData(nameof(Families))]
    public async Task Default_markup_is_unchanged(string family)
    {
        await using ConsumerContext context = new();

        string markup = MarkupText.Write(await context.RenderPageAsync("Markup." + family));

        Baseline.Verify(BaselineFile(family), markup);
    }

    [Fact]
    public void Every_part_that_renders_an_element_is_recorded()
    {
        HashSet<string> recorded = [.. Families
            .SelectMany(family => Baseline.Read(BaselineFile(family.Data)).Split('\n'))
            .Select(line => line.TrimStart().Split(": <")[0])];

        string[] missing = [.. typeof(Button).Assembly.GetExportedTypes()
            .Where(type => !type.IsAbstract && IsPart(type))
            .Select(type => type.Name.Split('`')[0])
            .Where(name => !recorded.Contains(name))
            .Except(s_needBrowser)
            .Order(StringComparer.Ordinal)];

        Assert.True(missing.Length == 0, "No file in Markup/ renders: " + string.Join(", ", missing));
    }

    /// <inheritdoc />
    public void Dispose() => CultureInfo.CurrentCulture = previous;

    private static string BaselineFile(string family) => Path.Combine("Markup", family[..^"Markup".Length] + ".txt");

    private static bool IsPart(Type type) =>
        type.BaseType is { } parent && ((parent.IsGenericType && parent.GetGenericTypeDefinition() == typeof(PartBase<>)) || IsPart(parent));
}
