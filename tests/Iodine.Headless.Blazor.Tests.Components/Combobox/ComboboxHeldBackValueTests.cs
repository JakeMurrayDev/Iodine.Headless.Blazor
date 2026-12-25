using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;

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

        Assert.Equal(["highlight", "answer"], await SentWhileEmptiedAsync(screen, "", "l", ""));
    }

    // ADR 04 Amendments 2026-12-24, "the keys behind an emptied text start from the chosen item": the arrow behind it started from no item and
    // reached the chosen one, which the Enter then removed. The row is in combobox.keys.spec.ts.
    [Theory(DisplayName = "port: the keys behind an emptied text are answered behind the highlight of the chosen item")]
    [Trait("Requirement", "CMB-STA-26")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_keys_behind_an_emptied_text_are_answered_behind_the_highlight(bool multiple)
    {
        IRenderedComponent<BusyScreen<string?>> screen = Screen("Bern", refuses: true, multiple);

        Assert.Equal(["highlight", "answer"], await SentWhileEmptiedAsync(screen, ""));
    }

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render"; the other parts are in Rendering/HeldAnswerTests.razor.
    [Theory(DisplayName = "port: every choice and removal behind another one starts from the values that one asked for, also where its render is held back")]
    [Trait("Requirement", "CMB-PTR-05")]
    [InlineData("Oslo Lima", "Bern+Oslo Bern+Oslo+Lima")]
    [InlineData("Oslo Bern Oslo", "Bern+Oslo Oslo ")]
    [InlineData("Oslo Backspace", "Bern+Oslo Bern")]
    public async Task Every_choice_and_removal_starts_from_the_values_the_last_one_asked_for(string acts, string expected)
    {
        List<string> asked = [];
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = test.Context.Render<BusyScreen<IReadOnlyList<string>>>(p => p
            .Add(x => x.Value, (IReadOnlyList<string>)["Bern"])
            .Add(x => x.ChildContent, busy => Cities(busy, asked)));
        ComboboxStore<string> store = (ComboboxStore<string>)(object)screen.FindComponent<ComboboxHarness>().Instance.Root!.Store;

        await screen.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            foreach (string act in acts.Split(' '))
            {
                _ = act == "Backspace" ? store.RemoveLastAsync(new EventSnapshot()) : store.SelectAsync(act, new EventSnapshot());
            }
        });

        Assert.Equal(expected, string.Join(' ', asked));
        Assert.Equal(expected.Split(' ')[^1], string.Join('+', screen.Instance.Value));
    }

    /// <summary>Types while the renders are held back, with a key that waits behind it, and names what the page is sent for them, in order.</summary>
    private async Task<IEnumerable<string>> SentWhileEmptiedAsync(IRenderedComponent<BusyScreen<string?>> screen, params string[] texts)
    {
        await test.InputAsync(screen, "l");
        int before = test.AllInvocations().Length;
        int last = 49 + texts.Length;

        await screen.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            for (int i = 0; i < texts.Length; i++)
            {
                Type(texts[i], 50 + i);
            }

            test.TwinOf(ComboboxTwin.InputPart).OnKeysWait($$"""{"number":{{last + 1}},"text":{{last}}}""");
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
            else if (options.Contains($"\"keyAck\":{last + 1}", StringComparison.Ordinal))
            {
                sent.Add("answer");
            }
        }

        return sent.Distinct();
    }

    private void Type(string text, int number) => test.TwinOf(ComboboxTwin.InputPart).OnInputChange(
        $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{number}},"event":{{ComboboxTestContext.InputEvent}}}""");

    /// <summary>A Combobox whose values a screen holds, with what it asked the screen for.</summary>
    private static RenderFragment Cities(BusyScreen<IReadOnlyList<string>> screen, List<string> asked) => builder =>
    {
        builder.OpenComponent<ComboboxHarness>(0);
        builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
        {
            ["Items"] = s_cities,
            ["Multiple"] = true,
            ["Values"] = screen.Value,
            ["ValuesChanged"] = EventCallback.Factory.Create<IReadOnlyList<string>>(new object(), values =>
            {
                asked.Add(string.Join('+', values));
                return screen.ValueChanged.InvokeAsync(values);
            }),
        });
        builder.CloseComponent();
    };

    /// <summary>A Combobox whose value a screen holds.</summary>
    private IRenderedComponent<BusyScreen<string?>> Screen(string value, bool refuses, bool multiple = false) =>
        test.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.Value, value)
            .Add(x => x.Refuses, refuses)
            .Add(x => x.ChildContent, screen => builder =>
            {
                builder.OpenComponent<ComboboxHarness>(0);
                builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), multiple
                    ? new Dictionary<string, object?> { ["Items"] = s_cities, ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)[value] }
                    : new() { ["Items"] = s_cities, ["Value"] = screen.Value, ["ValueChanged"] = screen.ValueChanged });
                builder.CloseComponent();
            }));
}
