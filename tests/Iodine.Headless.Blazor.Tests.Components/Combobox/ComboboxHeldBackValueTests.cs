using Bunit;
using Iodine.Headless.Blazor.Interop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// ADR 04 Amendments 2026-12-24, "the restored highlight waits for the application's value": on a busy circuit the render that brings the value
// the application took comes a round trip after its callback. The highlight an emptied text restores was the old value's until then, and the
// next arrow key started from it. The rows are in combobox.submit.spec.ts.
/// <summary>What a Combobox restores the highlight to while the application's new value has still to render, at L2.</summary>
public sealed class ComboboxHeldBackValueTests : IDisposable
{
    private static readonly string[] s_cities = ["Bern", "Oslo", "Lima"];

    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: an emptied text restores the highlight to the value the application keeps, not to the one before")]
    [Trait("Requirement", "CMB-STA-26")]
    [InlineData(false, null)]
    [InlineData(true, 0)]
    public async Task An_emptied_text_restores_the_highlight_to_the_value_the_application_keeps(bool refuses, int? expected)
    {
        IRenderedComponent<BusyScreen<string?>> screen = Screen("Bern", refuses);
        await test.InputAsync(screen, "l");
        ComboboxStore store = screen.FindComponent<ComboboxHarness>().Instance.Root!.Store;
        Assert.True(store.IsOpen);
        int before = test.HighlightRequestIndexes().Count;

        await screen.Instance.WhileRendersAreHeldBackAsync(() => Type(string.Empty, 50));
        await test.EchoAsync(screen);

        Assert.Equal(refuses ? "Bern" : null, screen.Instance.Value);
        Assert.Equal(expected, store.State.ActiveIndex);
        Assert.Equal(expected is null ? [] : [expected], test.HighlightRequestIndexes()[before..]);
    }

    [Fact(DisplayName = "port: the keys behind a text emptied twice meanwhile are answered behind the restored highlight")]
    [Trait("Requirement", "CMB-STA-26")]
    public async Task The_keys_behind_a_text_emptied_twice_are_answered_behind_the_highlight()
    {
        IRenderedComponent<BusyScreen<string?>> screen = Screen("Bern", refuses: true);
        await test.InputAsync(screen, "l");
        int before = test.AllInvocations().Length;

        await screen.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Type(string.Empty, 50);
            Type("l", 51);
            Type(string.Empty, 52);
            test.TwinOf(ComboboxTwin.InputPart).OnKeysWait("""{"number":53,"text":52}""");
        });
        await test.EchoAsync(screen);

        List<string> sent = [];
        foreach (JSRuntimeInvocation call in test.AllInvocations()[before..])
        {
            string options = call.Arguments.OfType<string>().FirstOrDefault() ?? string.Empty;
            if (options.Contains("\"highlight\":{\"index\":0,", StringComparison.Ordinal))
            {
                sent.Add("highlight");
            }
            else if (options.Contains("\"keyAck\":53", StringComparison.Ordinal))
            {
                sent.Add("answer");
            }
        }

        Assert.Equal(["highlight", "answer"], sent.Distinct());
    }

    private void Type(string text, int number) => test.TwinOf(ComboboxTwin.InputPart).OnInputChange(
        $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{number}},"event":{{ComboboxTestContext.InputEvent}}}""");

    /// <summary>A Combobox whose value a screen holds.</summary>
    private IRenderedComponent<BusyScreen<string?>> Screen(string value, bool refuses) =>
        test.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.Value, value)
            .Add(x => x.Refuses, refuses)
            .Add(x => x.ChildContent, screen => builder =>
            {
                builder.OpenComponent<ComboboxHarness>(0);
                builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
                {
                    ["Items"] = s_cities,
                    ["Value"] = screen.Value,
                    ["ValueChanged"] = screen.ValueChanged,
                });
                builder.CloseComponent();
            }));
}
