using Iodine.Headless.Blazor.Interop;

namespace Iodine.Headless.Blazor.Tests;

/// <summary>What the keys do in a text, which C# does itself while the page does not show the field's text yet (NUM-EVT-15).</summary>
public sealed class NumberFieldEditTests
{
    [Theory(DisplayName = "port: an edit at the caret, or over the selection")]
    [InlineData("3", 0, 0, 1, 1, "1325", 2)]
    [InlineData("3", 0, 0, 0, 2, "35", 1)]
    [InlineData("3", 2, 0, 2, 2, "35", 1)]
    [InlineData("", 1, 0, 2, 2, "15", 1)]
    [InlineData("", 1, 0, 0, 0, "125", 0)]
    [InlineData("", 1, 0, 2, 0, "5", 0)]
    [InlineData("", 0, 1, 2, 2, "12", 2)]
    [InlineData("", 0, 1, 3, 3, "125", 3)]
    [InlineData("", 0, 0, 1, 1, "125", 1)]
    [InlineData("", null, 0, 2, 2, "5", 0)]
    [InlineData("", 0, null, 1, 1, "1", 1)]
    [InlineData("3", 0, 0, 5, 7, "1253", 4)]
    [InlineData("3", 5, 5, 1, 1, "3", 1)]
    [Trait("Requirement", "NUM-EVT-15")]
    public void An_edit_at_the_caret_or_over_the_selection(string insert, int? erase, int? delete, int anchor, int focus, string text, int caret)
    {
        (string made, NumberFieldCaret after) = new NumberFieldEdit(insert, erase, delete).MakeIn("125", new(anchor, focus));

        Assert.Equal(text, made);
        Assert.Equal(new NumberFieldCaret(caret, caret), after);
    }

    [Theory(DisplayName = "port: a move of the caret by one character, with Shift too, and to a place")]
    [InlineData(-1, false, null, null, 2, 2, 1, 1)]
    [InlineData(-1, false, null, null, 0, 0, 0, 0)]
    [InlineData(1, false, null, null, 3, 3, 3, 3)]
    [InlineData(-1, false, null, null, 3, 1, 1, 1)]
    [InlineData(1, false, null, null, 1, 3, 3, 3)]
    [InlineData(-1, true, null, null, 3, 3, 3, 2)]
    [InlineData(1, true, null, null, 3, 2, 3, 3)]
    [InlineData(0, false, null, null, 2, 2, 0, 0)]
    [InlineData(0, false, null, 0, 2, 2, 0, 3)]
    [InlineData(0, false, 2, 1, 0, 0, 1, 2)]
    [InlineData(0, false, 7, 0, 0, 0, 0, 3)]
    [Trait("Requirement", "NUM-EVT-15")]
    public void A_move_of_the_caret(int step, bool extend, int? start, int? end, int anchor, int focus, int expectedAnchor, int expectedFocus)
    {
        (string text, NumberFieldCaret after) = new NumberFieldEdit(Move: new(step, extend, start, end)).MakeIn("125", new(anchor, focus));

        Assert.Equal("125", text);
        Assert.Equal(new NumberFieldCaret(expectedAnchor, expectedFocus), after);
    }
}
