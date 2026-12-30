using Bunit;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// A controlled selection its consumer changes from one value to another: the rows, the value parts, the field's state and
/// its validator follow, also when every fragment below the root is static and no part receives a changed parameter.
/// </summary>
public sealed class ControlledSelectionTests : IDisposable
{
    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: the parts below a root and its field follow a selection the consumer changed")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("Select", Traits = ["Coverage", "release-readiness"])]
    [InlineData("Select multiple", Traits = ["Coverage", "release-readiness"])]
    [InlineData("Combobox")]
    [InlineData("Combobox multiple")]
    public void Parts_and_field_follow_a_controlled_selection(string family)
    {
        IRenderedComponent<ControlledSelectionConsumer> cut = test.Context.Render<ControlledSelectionConsumer>(p => p.Add(x => x.Family, family));
        Assert.Equal("a a [a]", Read(cut));

        cut.Render(p => p.Add(x => x.Current, "d").Add(x => x.Chosen, ["d"]));

        cut.WaitForAssertion(() => Assert.Equal("d d [d] dirty", Read(cut)));
    }

    // Select's field validates after the form module reported the control's native state, which this context does not answer;
    // the browser specs cover it.
    [Theory(DisplayName = "port: a combobox's field validates the selection the consumer changed, once")]
    [Trait("Requirement", "CMB-FRM-03")]
    [InlineData("Combobox")]
    [InlineData("Combobox multiple")]
    public void Field_validates_a_controlled_selection(string family)
    {
        IRenderedComponent<ControlledSelectionConsumer> cut = test.Context.Render<ControlledSelectionConsumer>(p => p.Add(x => x.Family, family));

        cut.Render(p => p.Add(x => x.Current, "d").Add(x => x.Chosen, ["d"]));
        cut.Render(p => p.Add(x => x.Current, "d").Add(x => x.Chosen, ["d"]));

        cut.WaitForAssertion(() => Assert.Equal(["d"], cut.Instance.Validated));
    }

    // The press asks for the value, and its consumer gives the root the new one a moment later, or keeps the old one.
    [Theory(DisplayName = "port: a combobox's field validates a pressed item once, when the consumer took its value")]
    [Trait("Requirement", "CMB-FRM-03")]
    [InlineData("Combobox", true, "d")]
    [InlineData("Combobox multiple", true, "a,d")]
    [InlineData("Combobox", false, "")]
    [InlineData("Combobox multiple", false, "")]
    public async Task Field_validates_a_pressed_item_once(string family, bool takes, string expected)
    {
        IRenderedComponent<ControlledSelectionConsumer> cut = test.Context.Render<ControlledSelectionConsumer>(p => p.Add(x => x.Family, family).Add(x => x.Takes, takes));

        await cut.InvokeAsync(() => cut.FindAll("[data-testid='row']")[1].Click());
        await cut.InvokeAsync(static () => { });

        Assert.Equal(expected, string.Join(" | ", cut.Instance.Validated));
    }

    private static string Read(IRenderedComponent<ControlledSelectionConsumer> cut)
    {
        string selected = string.Join(",", cut.FindAll("[data-testid='row'][aria-selected='true']").Select(static row => row.TextContent));
        string dirty = cut.Find("[data-testid='field']").HasAttribute("data-dirty") ? " dirty" : "";
        return $"{cut.Find("[data-testid='label']").TextContent} {cut.Find("[data-testid='template']").TextContent} [{selected}]{dirty}";
    }
}
