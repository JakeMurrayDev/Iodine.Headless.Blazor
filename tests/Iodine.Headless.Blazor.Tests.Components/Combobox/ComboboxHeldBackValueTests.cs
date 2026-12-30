using System.Globalization;
using System.Text.RegularExpressions;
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

    // ADR 04 Amendments 2026-12-26, "a typed text is answered with the application's text": the page took the text before the last letter as
    // the application's answer to it and wrote it over the newer one, so the caret jumped and a next letter joined the wrong text.
    [Theory(DisplayName = "port: a typed text whose render is held back is acknowledged with the text the application gives it, never with the one before")]
    [Trait("Requirement", "CMB-API-09")]
    [InlineData("accepts", false, "50:abc 51:abcd")]
    [InlineData("accepts", true, "51:abcd")]
    [InlineData("refuses", true, "51:ab")]
    [InlineData("cancels", false, "50:abc 51:abc")]
    [InlineData("cancels", true, "51:abc")]
    public async Task A_typed_text_is_acknowledged_with_the_text_the_application_gives_it(string answer, bool together, string expected)
    {
        IRenderedComponent<BusyScreen<string>> screen = test.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, "ab")
            .Add(x => x.Refuses, answer == "refuses")
            .Add(x => x.ChildContent, busy => Text(busy, answer == "cancels" ? "abcd" : null)));
        await test.InputAsync(screen, "ab");
        int before = test.AllInvocations().Length;

        if (together)
        {
            await screen.Instance.WhileRendersAreHeldBackAsync(() =>
            {
                Type("abc", 50);
                Type("abcd", 51);
            });
        }
        else
        {
            await screen.Instance.WhileRendersAreHeldBackAsync(() => Type("abc", 50));
            await screen.Instance.WhileRendersAreHeldBackAsync(() => Type("abcd", 51));
        }

        await test.EchoAsync(screen);

        Assert.Equal(expected, string.Join(' ', Acknowledged(before)));
    }

    // The keys behind the text wait for the acknowledgement, so it comes also from an application whose handler renders nothing.
    [Theory(DisplayName = "port: a typed text an application answers with no render is acknowledged all the same")]
    [Trait("Requirement", "CMB-API-09")]
    [Trait("Coverage", "release-readiness")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_typed_text_without_a_render_is_acknowledged(bool heldBack)
    {
        IRenderedComponent<BusyScreen<string>> screen = test.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, "ab")
            .Add(x => x.ChildContent, _ => builder =>
            {
                builder.OpenComponent<ComboboxHarness>(0);
                builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
                {
                    ["Items"] = s_cities,
                    ["InputValue"] = "ab",
                    ["InputValueChanged"] = EventCallback.Factory.Create<string>(new object(), static _ => { }),
                });
                builder.CloseComponent();
            }));
        await test.InputAsync(screen, "ab");
        int before = test.AllInvocations().Length;

        if (heldBack)
        {
            await screen.Instance.WhileRendersAreHeldBackAsync(() => Type("abc", 50));
        }
        else
        {
            await screen.InvokeAsync(() => Type("abc", 50));
        }

        await test.EchoAsync(screen);

        Assert.Equal(["50:ab"], Acknowledged(before));
    }

    // ADR 04 Amendments 2026-12-30: the change callback's render took the last of the ten batches and went out with the text before the letter,
    // and the binding's was held back. The first one counted as the application's answer to the letter.
    [Theory(DisplayName = "port: a typed text is acknowledged with the text the application gives it, also where only the render of its binding is held back")]
    [Trait("Requirement", "CMB-API-09")]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public async Task A_typed_text_is_acknowledged_with_the_text_its_binding_gives_it(bool autocomplete, bool accepts)
    {
        using ComboboxTestContext context = AutocompleteTesting.CreateContext();
        string text = "a";
        bool held = false;
        TaskCompletionSource render = new();
        Action supply = static () => { };
        Action<Action> eventually;
        ComboboxStore store;
        if (autocomplete)
        {
            IRenderedComponent<AutocompleteHarness> cut = context.Context.Render<AutocompleteHarness>(p => p.Add(x => x.RootParameters, Parameters("Value")));
            supply = () => cut.Render(p => p.Add(x => x.RootParameters, Parameters("Value")));
            eventually = assertion => cut.WaitForAssertion(assertion, TimeSpan.FromSeconds(5));
            store = cut.Instance.Root!.Store;
        }
        else
        {
            IRenderedComponent<ComboboxHarness> cut = context.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, Parameters("InputValue")));
            supply = () => cut.Render(p => p.Add(x => x.RootParameters, Parameters("InputValue")));
            eventually = assertion => cut.WaitForAssertion(assertion, TimeSpan.FromSeconds(5));
            store = cut.Instance.Root!.Store;
        }

        Func<Task> reach = store.ReachRenders!;
        store.ReachRenders = () => held ? render.Task : reach();
        int before = context.AllInvocations().Length;

        await context.Context.Renderer.Dispatcher.InvokeAsync(() => context.TwinOf(ComboboxTwin.InputPart).OnInputChange(
            $$"""{"text":"ab","typed":true,"composing":false,"seq":50,"event":{{ComboboxTestContext.InputEvent}}}"""));
        Assert.Empty(Acknowledged(context, before));
        held = false;
        supply();
        await context.Context.Renderer.Dispatcher.InvokeAsync(render.SetResult);

        eventually(() => Assert.Equal([accepts ? "50:ab" : "50:a"], Acknowledged(context, before)));

        Dictionary<string, object?> Parameters(string name) => new()
        {
            ["Items"] = s_cities,
            ["DefaultOpen"] = true,
            [name] = text,
            [$"On{name}Change"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(new object(), _ => supply()),
            [$"{name}Changed"] = EventCallback.Factory.Create<string>(new object(), value =>
            {
                text = accepts ? value : text;
                held = true;
            }),
        };
    }

    // A component round the root that hands its text on is not rendered behind a refusal, as its own parameters are the same: no parameters reach the
    // root, and the refused letter stayed. One with a change callback of its own renders ahead of the application's answer.
    [Theory(DisplayName = "port: a typed text the application refuses is taken back on the page, also where the root gets no parameters behind it")]
    [Trait("Requirement", "CMB-API-09")]
    [InlineData(true, true, false)]
    [InlineData(true, false, false)]
    [InlineData(false, true, false)]
    [InlineData(false, false, false)]
    [InlineData(true, false, true)]
    [InlineData(false, false, true)]
    public async Task A_refused_text_is_taken_back(bool autocomplete, bool looks, bool heldBack)
    {
        using ComboboxTestContext context = AutocompleteTesting.CreateContext();
        Action supply = static () => { };
        string name = autocomplete ? "Value" : "InputValue";
        Dictionary<string, object?> parameters = new()
        {
            ["Items"] = s_cities,
            [name] = "abc",
            [$"On{name}Change"] = looks ? EventCallback.Factory.Create<ValueChangeEventArgs<string>>(new object(), _ => supply()) : default,
            [$"{name}Changed"] = EventCallback.Factory.Create<string>(new object(), static _ => { }),
        };
        ComboboxStore store;
        if (autocomplete)
        {
            IRenderedComponent<AutocompleteHarness> cut = context.Context.Render<AutocompleteHarness>(p => p.Add(x => x.RootParameters, parameters));
            supply = () => cut.Render(p => p.Add(x => x.RootParameters, parameters));
            store = cut.Instance.Root!.Store;
        }
        else
        {
            IRenderedComponent<ComboboxHarness> cut = context.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, parameters));
            supply = () => cut.Render(p => p.Add(x => x.RootParameters, parameters));
            store = cut.Instance.Root!.Store;
        }

        if (heldBack)
        {
            store.ReachRenders = static async () => await Task.Yield();
        }

        string page = "abc";
        List<string> shown = [];
        for (int number = 50; number < 53; number++)
        {
            page = await TypedAsync(context, page + "d", number);
            shown.Add(page);
        }

        Assert.Equal(["abc", "abc", "abc"], shown);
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

    /// <summary>Types a text and returns what the page shows behind C#'s answer: it writes a text that comes with a new revision (`writeValue`).</summary>
    private static async Task<string> TypedAsync(ComboboxTestContext context, string text, int number)
    {
        string before = Revision(context.LastInputOptions());
        await context.Context.Renderer.Dispatcher.InvokeAsync(() => context.TwinOf(ComboboxTwin.InputPart).OnInputChange(
            $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{number}},"event":{{ComboboxTestContext.InputEvent}}}"""));
        Assert.True(await context.InputSentAsync(options => options.Contains($"\"inputAck\":{number}", StringComparison.Ordinal)));
        string options = context.LastInputOptions();
        return Revision(options) == before ? text : Regex.Match(options, "\"value\":\"([^\"]*)\"").Groups[1].Value;

        static string Revision(string options) => Regex.Match(options, "\"valueRevision\":([0-9]+)").Value;
    }

    /// <summary>Lists the text the page was sent with each new acknowledgement of a typed text.</summary>
    private List<string> Acknowledged(int before) => Acknowledged(test, before);

    private static List<string> Acknowledged(ComboboxTestContext context, int before)
    {
        List<string> sent = [];
        foreach (JSRuntimeInvocation call in context.AllInvocations()[before..])
        {
            string options = call.Arguments.OfType<string>().FirstOrDefault() ?? string.Empty;
            Match value = Regex.Match(options, "\"value\":\"([^\"]*)\"");
            Match number = Regex.Match(options, "\"inputAck\":([0-9]+)");
            string both = $"{number.Groups[1].Value}:{value.Groups[1].Value}";
            if (value.Success && number.Success && int.Parse(number.Groups[1].Value, CultureInfo.InvariantCulture) >= 50 && !sent.Contains(both))
            {
                sent.Add(both);
            }
        }

        return sent;
    }

    /// <summary>A Combobox whose text a screen holds, which cancels one text.</summary>
    private static RenderFragment Text(BusyScreen<string> screen, string? canceled) => builder =>
    {
        builder.OpenComponent<ComboboxHarness>(0);
        builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
        {
            ["Items"] = s_cities,
            ["InputValue"] = screen.Value,
            ["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(new object(), args =>
            {
                if (args.Value == canceled)
                {
                    args.Details.Cancel();
                }
            }),
            ["InputValueChanged"] = screen.ValueChanged,
        });
        builder.CloseComponent();
    };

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
