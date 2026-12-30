using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render"; the other parts are in Rendering/HeldAnswerTests.razor.
/// <summary>A tab pressed while the render that brings the application's answer to the press before is held back, at L2.</summary>
public sealed class TabsHeldAnswerTests : IDisposable
{
    private readonly TabsTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the tab that was left is the choice again when it is pressed behind another one, also where that one's render is held back")]
    [Trait("Requirement", "TAB-STA-03")]
    public async Task The_tab_that_was_left_is_the_choice_again()
    {
        List<string?> asked = [];
        IRenderedComponent<BusyScreen<string?>> cut = test.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.Value, "one")
            .Add(x => x.ChildContent, screen => TabsTestContext.Part<TabsRoot<string?>>(root => root
                .Add(x => x.Value, screen.Value)
                .Add(x => x.OnValueChange, EventCallback.Factory.Create<ValueChangeEventArgs<string?>>(new object(), args => asked.Add(args.Value)))
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .AddChildContent(TabsTestContext.List(TabsTestContext.Tab<string?>("one"), TabsTestContext.Tab<string?>("two"))))));
        TabsTwin list = test.ListTwin();
        string[] ids = [.. TabsTestContext.Tabs(cut).Select(tab => tab.Id!)];

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            foreach (int index in new[] { 1, 0, 0 })
            {
                list.OnSelect($$"""{"tabId":"{{ids[index]}}","direction":"none","event":{{TabsTestContext.ClickJson(ids[index])}}}""");
            }
        });

        Assert.Equal(["two", "one"], asked);
        Assert.Equal("one", cut.Instance.Value);
        Assert.Equal(["true", "false"], TabsTestContext.Tabs(cut).Select(tab => tab.GetAttribute("aria-selected")));
    }
}
