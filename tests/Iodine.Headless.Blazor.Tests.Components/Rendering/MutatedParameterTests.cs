using AngleSharp.Dom;
using Bunit;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// ADR 16 rule 11 skips a render only when nothing the part receives changed. Blazor compares only parameter types it knows
/// to be immutable and counts every other object as changed, so a list, a template or an attribute value that the consumer
/// changes in place and passes again reaches the part's output. Each title changes one such object and renders the consumer.
/// </summary>
public sealed class MutatedParameterTests : BunitContext
{
    public MutatedParameterTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    [Theory(DisplayName = "port: a part renders again for an object its consumer changed in place, as Blazor does")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("unmatched attribute", "title", "before", "after")]
    [InlineData("CheckboxGroup.Value", "aria-checked", "false", "true")]
    [InlineData("CheckboxGroup.AllValues", "aria-checked", "true", "mixed")]
    [InlineData("ToggleGroup.Value", "aria-pressed", "false", "true")]
    [InlineData("AccordionRoot.Value", "data-open", null, "")]
    [InlineData("SliderRoot.Values", null, "10 – 20", "10 – 90", Traits = ["Coverage", "release-readiness"])]
    [InlineData("ProgressValue.ValueContent", null, "before", "after")]
    [InlineData("MeterValue.ValueContent", null, "before", "after")]
    [InlineData("SliderValue.ValueContent", null, "before", "after")]
    [InlineData("SelectValue.ValueContent", null, "before", "after")]
    public void A_part_renders_again_for_an_object_changed_in_place(string part, string? attribute, string? before, string after)
    {
        IRenderedComponent<Consumers.MutatedParameterConsumer> cut = Render<Consumers.MutatedParameterConsumer>(p => p.Add(x => x.Part, part));
        Assert.Equal(before, Read(cut, attribute));

        cut.InvokeAsync(cut.Instance.Mutate);

        Assert.Equal(after, Read(cut, attribute));
    }

    private static string? Read(IRenderedComponent<Consumers.MutatedParameterConsumer> cut, string? attribute)
    {
        IElement element = cut.Find("[data-testid='part']");
        return attribute is null ? element.TextContent : element.GetAttribute(attribute);
    }
}
