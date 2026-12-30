using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// CMB-STA-26 at L2 (ComboboxRoot.test.tsx, describe "highlight restoration when clearing the query"): clearing a typed query
// returns the highlight to the selected item, by the items' registry with or without `items`, and leaves none without a
// selection. The highlight is the store's active index (ComboboxRootBatchCSteps); the highlight the module shows on open is
// the store's selected index it sends.
/// <summary>ComboboxRoot's highlight restoration when the query is cleared, at L2.</summary>
public sealed class ComboboxRootHighlightRestorationTests : IDisposable
{
    private static readonly string[] s_fruits = ["apple", "banana", "cherry"];

    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "returns the highlight to the selected item when the input is cleared")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task Returns_the_highlight_to_the_selected_item_when_the_input_is_cleared()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderInside(new() { ["Items"] = (IReadOnlyList<string>)s_fruits, ["DefaultValue"] = "cherry" });
        await test.PressAsync(cut, "[data-testid=trigger]", "trigger-press");
        Assert.NotEmpty(cut.FindAll("[role=listbox]"));

        await test.TypeEachAsync(cut, "ap");
        Assert.NotNull(cut.OptionNamed("apple"));
        await test.InputAsync(cut, string.Empty);

        Assert.NotNull(cut.OptionNamed("cherry"));
        Assert.Equal("cherry", cut.HighlightedText(cut.Instance.Root!.Store));
    }

    // ComboboxRoot.test.tsx (2026-11-30, M6 lane B, issue 467): the root is controlled with no handler, so the input's clear
    // leaves the selection, and clearing the query returns the highlight to it (the module writes aria-activedescendant from
    // the index C# sends).
    [Fact(DisplayName = "restores the selected item with the input outside the popup")]
    [Trait("Requirement", "CMB-STA-26")]
    [Trait("Coverage", "issue-467")]
    public async Task Restores_the_selected_item_with_the_input_outside_the_popup()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = (IReadOnlyList<string>)s_fruits, ["Value"] = "banana", ["DefaultOpen"] = true }));

        await test.TypeEachAsync(cut, "cherry", "banana");
        Assert.DoesNotContain("banana", cut.OptionTexts());

        await test.InputAsync(cut, string.Empty);

        Assert.Equal("banana", cut.HighlightedText(cut.Instance.Root!.Store));
        Assert.Equal(1, test.HighlightRequestIndexes()[^1]);
    }

    // combobox.root-a.spec.ts, the virtualized restore while the page answers late (2026-12-21): on Server the emptied text can
    // reach C# while the typed change before it still waits for the page to take its highlight clear. The restore must not be
    // skipped as the highlight the page last reported, and the typed change, superseded, must not clear it again.
    [Fact(DisplayName = "port: the emptied text restores the selected item while the typed change's clear still waits for the page")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task The_emptied_text_restores_the_selected_item_while_the_typed_changes_clear_still_waits_for_the_page()
    {
        List<ComboboxItemHighlightedEventArgs<string>> highlights = [];
        IRenderedComponent<ComboboxHarness> cut = RenderInside(new()
        {
            ["Items"] = (IReadOnlyList<string>)s_fruits,
            ["DefaultValue"] = "cherry",
            ["OnItemHighlighted"] = EventCallback.Factory.Create<ComboboxItemHighlightedEventArgs<string>>(this, highlights.Add),
        });
        ComboboxStore store = cut.Instance.Root!.Store;
        await test.PressAsync(cut, "[data-testid=trigger]", "trigger-press");

        // The module highlights the selected item the open sent it, and reports it with no event.
        await test.HighlightAsync(cut, 2, "null");
        Assert.Equal("cherry", cut.HighlightedText(store));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);

        // From here on the page answers no update until the emptied text has reached C# (on Server a round trip away).
        JSRuntimeInvocationHandler pending = test.CompositeHandle.SetupVoid("update", _ => true);
        await cut.InvokeAsync(() => twin.OnInputChange(Report("b", 1)));
        Assert.Null(test.HighlightRequestIndexes()[^1]);
        await cut.InvokeAsync(() => twin.OnInputChange(Report(string.Empty, 2)));
        await cut.InvokeAsync(pending.SetVoidResult);
        await test.EchoAsync(cut);

        Assert.Equal("cherry", cut.HighlightedText(store));
        Assert.Equal(2, test.HighlightRequestIndexes()[^1]);
        Assert.Equal("cherry", highlights[^1].Value);

        static string Report(string text, int seq) => $$"""{"text":{{System.Text.Json.JsonSerializer.Serialize(text)}},"typed":true,"composing":false,"seq":{{seq}},"event":{{ComboboxTestContext.InputEvent}}}""";
    }

    [Fact(DisplayName = "returns the highlight to the selected item without the items prop")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task Returns_the_highlight_to_the_selected_item_without_the_items_prop()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderInside(new() { ["DefaultValue"] = "cherry" }, staticItems: s_fruits);
        await test.PressAsync(cut, "[data-testid=trigger]", "trigger-press");
        Assert.NotEmpty(cut.FindAll("[role=listbox]"));
        await test.ReportItemsAsync(cut);

        await test.TypeEachAsync(cut, "ap");
        await test.ReportItemsAsync(cut);
        Assert.NotNull(cut.OptionNamed("apple"));
        await test.InputAsync(cut, string.Empty);
        await test.ReportItemsAsync(cut);

        Assert.NotNull(cut.OptionNamed("cherry"));
        Assert.Equal("cherry", cut.HighlightedText(cut.Instance.Root!.Store));
    }

    // The array is a single selection, compared by reference as Object.is does; the module highlights the selected index the
    // store sends when the popup opens.
    [Fact(DisplayName = "restores an array-valued single selection when the query is cleared")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task Restores_an_array_valued_single_selection_when_the_query_is_cleared()
    {
        int[][] items = [[1, 2], [3, 4], [5, 6]];
        Func<int[], string> join = item => string.Join("-", item);
        IRenderedComponent<ComboboxPopupInputHost<int[]>> cut = test.Context.Render<ComboboxPopupInputHost<int[]>>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?>
            {
                ["Items"] = (IReadOnlyList<int[]>)items,
                ["DefaultValue"] = items[1],
                ["ItemToStringLabel"] = join,
            })
            .Add(x => x.ItemText, join));
        ComboboxStore store = cut.Instance.Root!.Store;
        await test.PressAsync(cut, "[data-testid=trigger]", "trigger-press");
        Assert.NotEmpty(cut.FindAll("[role=listbox]"));
        Assert.Equal(1, store.State.SelectedIndex);
        Assert.Equal("3-4", cut.OptionTexts()[1]);

        await test.TypeEachAsync(cut, "1");
        Assert.NotNull(cut.OptionNamed("1-2"));
        await test.InputAsync(cut, string.Empty);

        Assert.NotNull(cut.OptionNamed("3-4"));
        Assert.Equal("3-4", cut.HighlightedText(store));
    }

    [Fact(DisplayName = "does not highlight anything when there is no selected item")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task Does_not_highlight_anything_when_there_is_no_selected_item()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = (IReadOnlyList<string>)s_fruits }));
        await test.PressAsync(cut, "[data-testid=input]", "input-press");
        Assert.NotEmpty(cut.FindAll("[role=listbox]"));

        await test.TypeEachAsync(cut, "ap");
        Assert.NotNull(cut.OptionNamed("apple"));
        await test.InputAsync(cut, string.Empty);

        Assert.NotNull(cut.OptionNamed("cherry"));
        Assert.Null(cut.Instance.Root!.Store.State.ActiveIndex);
    }

    private static RenderFragment Trigger => builder =>
    {
        builder.OpenComponent<ComboboxTrigger>(0);
        builder.AddComponentParameter(1, "data-testid", "trigger");
        builder.CloseComponent();
    };

    private IRenderedComponent<ComboboxHarness> RenderInside(Dictionary<string, object?> root, IReadOnlyList<string>? staticItems = null) =>
        test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, root)
            .Add(x => x.StaticItems, staticItems)
            .Add(x => x.InputInsidePopup, true)
            .Add(x => x.Extra, Trigger));
}
