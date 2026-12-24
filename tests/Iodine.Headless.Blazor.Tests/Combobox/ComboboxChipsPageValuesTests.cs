using Iodine.Headless.Blazor.Rendering;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests;

// ADR 04 Amendments 2026-12-25, "chips without a key". On Server the page acknowledges a render round trips after C# made it, in the order
// they were made; a removal names a place among the chips the page shows, so C# has to know which of its lists that is.
/// <summary>What a chips container knows of the values the page shows.</summary>
public sealed class ComboboxChipsPageValuesTests
{
    private readonly ComboboxChipsContext chips = new(new CompositeListBehavior(null!, new PartIdGenerator(), static () => { }).Context, static () => { });

    [Fact(DisplayName = "port: with two changes on their way the chips' values are those of the last render the page has acknowledged")]
    [Trait("Requirement", "CMB-KEY-09")]
    [Trait("Requirement", "CMB-PTR-10")]
    public void The_values_are_those_of_the_last_acknowledged_render()
    {
        ComboboxChipContext chip = Add();
        List<int?> shown = [];
        chip.StartRender(Values(1));
        chips.AcknowledgeRender(chip);
        chip.StartRender(Values(2));
        chip.StartRender(Values(3));
        shown.Add(chips.PageValues?.Number);
        chips.AcknowledgeRender(chip);
        shown.Add(chips.PageValues?.Number);
        chips.AcknowledgeRender(chip);
        shown.Add(chips.PageValues?.Number);

        Assert.Equal([1, 2, 3], shown);
    }

    [Theory(DisplayName = "port: a chip that goes before the page has its render leaves the values unknown unless another chip tells of them")]
    [Trait("Requirement", "CMB-KEY-09")]
    [InlineData(true)]
    [InlineData(false)]
    public void A_chip_that_goes_leaves_the_values_unknown_unless_another_tells(bool other)
    {
        ComboboxChipContext first = Add();
        ComboboxChipContext last = Add();
        foreach (ComboboxChipContext chip in (ComboboxChipContext[])[first, last])
        {
            chip.StartRender(Values(1));
            chips.AcknowledgeRender(chip);
        }

        last.StartRender(Values(2));
        if (other)
        {
            first.StartRender(Values(2));
        }

        chips.Remove(last);
        int? afterRemoval = chips.PageValues?.Number;
        first.StartRender(Values(3));
        chips.AcknowledgeRender(first);

        Assert.Equal(other ? 1 : null, afterRemoval);
        Assert.Equal(other ? 2 : 3, chips.PageValues?.Number);
    }

    [Fact(DisplayName = "port: while a chip Blazor passed over has its own render on the way, the values aren't known")]
    [Trait("Requirement", "CMB-KEY-09")]
    [Trait("Requirement", "CMB-PTR-10")]
    public void While_a_passed_over_chip_renders_the_values_are_unknown()
    {
        ComboboxChipContext chip = Add();
        ComboboxChipContext rendered = Add();
        foreach (ComboboxChipContext each in (ComboboxChipContext[])[chip, rendered])
        {
            each.StartRender(Values(1));
            chips.AcknowledgeRender(each);
        }

        rendered.StartRender(Values(2));
        chip.Behind = true;
        chip.Render = () => chip.StartRender(Values(2));
        chips.RenderPassedOver(Values(2));
        List<int?> shown = [chips.PageValues?.Number];
        // The render of the change reaches the page first; the chips that were passed over have moved with it already.
        chips.AcknowledgeRender(rendered);
        shown.Add(chips.PageValues?.Number);
        bool changing = chip.IsChanging;
        chips.AcknowledgeRender(chip);
        shown.Add(chips.PageValues?.Number);

        Assert.Equal([null, null, 2], shown);
        Assert.False(changing);
    }

    private static ComboboxChipValues Values(int number) => new(number, new object());

    private ComboboxChipContext Add()
    {
        ComboboxChipContext chip = new() { Id = "chip-" + chips.Count, Index = chips.Count };
        chips.Add(chip);
        return chip;
    }
}
