using Bunit;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// A list, or an item or a value that is an object, which the consumer changes in place and renders again: Blazor renders
/// every component that received it, so the list parts and the value parts show its new content although their templates
/// capture nothing and their own parameters are the same.
/// </summary>
public sealed class ReceivedDataTests : BunitContext
{
    public ReceivedDataTests()
    {
        this.UseInteractiveRendererInfo();
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    // The rows that 1.0.0-rc.2 shows too.
    private static readonly HashSet<(string Family, string Change)> s_unchanged =
    [
        ("ComboboxValue values", "clear"), ("ComboboxValue label", "rename"), ("ComboboxValue label", "replace"),
        ("SelectValue template", "replace"), ("SelectValue label", "replace"), ("Combobox rows", "clear"),
    ];

    public static TheoryData<string, string, string> Changes()
    {
        TheoryData<string, string, string> rows = [];
        foreach (string family in (string[])["Combobox", "Autocomplete", "Combobox groups", "Combobox objects", "ComboboxValue values", "SelectValue values"])
        {
            rows.Add(family, "add", "a,b,c,d");
            rows.Add(family, "remove", "b,c");
            rows.Add(family, "clear", "");
            rows.Add(family, "replace", "z,b,c");
        }

        foreach (string family in (string[])["Combobox objects", "Combobox structs", "ComboboxValue values", "SelectValue values"])
        {
            rows.Add(family, "rename", "z,b,c");
        }

        foreach (string family in (string[])["ComboboxValue template", "ComboboxValue label", "SelectValue template", "SelectValue label"])
        {
            rows.Add(family, "rename", "z");
            rows.Add(family, "replace", "z");
        }

        rows.Add("ComboboxValue struct", "rename", "z");
        rows.Add("SelectValue struct", "rename", "z");
        rows.Add("SelectValue items", "replace", "z");
        rows.Add("Select rows", "add", "a,d");
        rows.Add("Select rows", "clear", "");
        rows.Add("Combobox rows", "add", "a,d");
        rows.Add("Combobox rows", "clear", "");
        rows.Add("Toast data", "toast", "z");
        foreach (TheoryDataRow<string, string, string> row in rows)
        {
            if (s_unchanged.Contains((row.Data.Item1, row.Data.Item2)))
            {
                row.Traits["Coverage"] = ["release-readiness"];
            }
        }

        return rows;
    }

    [Theory(DisplayName = "port: a list part or a value part shows data its consumer changed in place")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(Changes))]
    public void A_part_shows_data_changed_in_place(string family, string change, string expected)
    {
        IRenderedComponent<ReceivedDataConsumer> cut = Render<ReceivedDataConsumer>(p => p.Add(x => x.Family, family));
        string before = Read(cut);

        cut.InvokeAsync(() => cut.Instance.Mutate(change));

        Assert.StartsWith("a", before, StringComparison.Ordinal);
        Assert.Equal(expected, Read(cut));
    }

    [Theory(DisplayName = "port: a list renders at most once for a render of its consumer, and not at all when nothing can have changed")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("Combobox", 0, Traits = ["Coverage", "release-readiness"])]
    [InlineData("Combobox objects", 1)]
    [InlineData("Combobox objects, capturing content", 1, Traits = ["Coverage", "release-readiness"])]
    public void A_list_renders_only_for_data_that_can_have_changed(string family, int renders)
    {
        IRenderedComponent<ReceivedDataConsumer> cut = Render<ReceivedDataConsumer>(p => p.Add(x => x.Family, family));
        int Count() => family == "Combobox" ? cut.FindComponent<ComboboxList<string>>().RenderCount : cut.Instance.First.Shown;
        int before = Count();

        cut.InvokeAsync(() => cut.Instance.Mutate("nothing"));

        Assert.Equal(renders, Count() - before);
    }

    private static string Read(IRenderedComponent<ReceivedDataConsumer> cut) =>
        string.Join(",", cut.FindAll("[data-testid='item'], [data-testid='row'][aria-selected='true']").Select(static item => item.TextContent.Trim()));
}
