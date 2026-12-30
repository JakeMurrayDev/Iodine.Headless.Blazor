using Iodine.Headless.Blazor.Interop;
using Bunit;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// M5 track 11 (issue 196): Autocomplete's text at L2 (AUT-STA-04..09). The Root owns the committed text and gives the engine
// the displayed text at every parameter set (design point 1 (i), settled by the orchestrator 2026-11-12: the engine always
// considers the text given, AutocompleteRoot.tsx:107-125).
/// <summary>Autocomplete's text at L2.</summary>
public sealed class AutocompleteTextTests : IDisposable
{
    private static readonly IReadOnlyList<string> s_items = ["apple", "banana", "cherry"];

    private readonly ComboboxTestContext test = AutocompleteTesting.CreateContext();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: an Input mounted inside the popup keeps the typed text of an autocomplete given no value")]
    [Trait("Requirement", "AUT-STA-09")]
    [Trait("Requirement", "AUT-FOC-01")]
    public async Task An_input_mounted_inside_the_popup_keeps_the_typed_text()
    {
        IRenderedComponent<AutocompletePopupInputHost> cut = test.Context.Render<AutocompletePopupInputHost>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = s_items, ["DefaultOpen"] = true }));
        await TypeAsync(cut, "ap");
        Assert.Equal("ap", cut.Find("[data-testid=trigger]").TextContent);

        cut.Render(p => p.Add(x => x.ShowInput, false));
        cut.Render(p => p.Add(x => x.ShowInput, true));

        Assert.Equal("ap", cut.Find("[data-testid=trigger]").TextContent);
        Assert.Equal("ap", cut.Instance.Root!.Store.State.InputValue);
    }

    // ADR 21 Amendments 2026-12-23: Base UI's popup, which the text opened, is closed by the focus that leaves or by Escape, and an
    // Autocomplete keeps the text.
    [Fact(DisplayName = "port: a text sent again after the person left an autocomplete's input reaches the application and opens nothing")]
    [Trait("Requirement", "CMB-API-09")]
    public async Task A_text_sent_again_after_the_person_left_opens_nothing()
    {
        List<string> texts = [];
        List<bool> opens = [];
        IRenderedComponent<AutocompleteHarness> cut = test.Context.Render<AutocompleteHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = s_items,
            ["OnValueChange"] = Microsoft.AspNetCore.Components.EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args => texts.Add(args.Value)),
            ["OnOpenChange"] = Microsoft.AspNetCore.Components.EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args => opens.Add(args.Value)),
        }));

        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnInputChange($$"""{"text":"an","typed":true,"composing":false,"seq":1,"closed":true,"event":{{ComboboxTestContext.InputEvent}}}"""));

        Assert.Equal(["an"], texts);
        Assert.Empty(opens);
        Assert.Equal(("an", 1), (cut.Instance.Root!.Store.State.InputValue, cut.Instance.Root.Store.InputAck));
    }

    [Fact(DisplayName = "port: with an inline list and no Popup, an item press does not fill the input")]
    [Trait("Requirement", "AUT-PTR-02")]
    [Trait("Requirement", "AUT-API-16")]
    public async Task An_inline_list_without_a_popup_does_not_fill_the_input()
    {
        List<string> texts = [];
        IRenderedComponent<AutocompleteInlineHost> cut = test.Context.Render<AutocompleteInlineHost>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = s_items,
            ["Inline"] = true,
            ["Open"] = true,
            ["OnValueChange"] = Microsoft.AspNetCore.Components.EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args => texts.Add(args.Value)),
        }));
        await TypeAsync(cut, "an");

        await cut.InvokeAsync(() => cut.Find("[data-testid=item-banana]").Click());

        Assert.Equal("an", cut.Instance.Root!.Store.State.InputValue);
        Assert.Equal(["an"], texts);
        Assert.True(cut.Instance.Root!.Store.HasActivatedValue);
    }

    // AUT-EVT-02 (Test: none; design point 3 (a), settled by the orchestrator 2026-11-12): every write stores an uncontrolled
    // text before OnValueChange runs, and Cancel() skips only the engine's follow-ups, as Base UI's value handler
    // (AutocompleteRoot.tsx:82-88). One title per write.
    [Fact(DisplayName = "port: a canceled write still stores the text of an uncontrolled autocomplete: typing, an item press, Clear and the closed Escape")]
    [Trait("Requirement", "AUT-EVT-02")]
    [Trait("Requirement", "AUT-API-03")]
    public async Task A_canceled_write_still_stores_the_text()
    {
        List<(string Text, EventReason Reason)> changes = [];
        IRenderedComponent<AutocompleteHarness> cut = test.Context.Render<AutocompleteHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = s_items,
            ["DefaultOpen"] = true,
            ["OnValueChange"] = Microsoft.AspNetCore.Components.EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args =>
            {
                changes.Add((args.Value, args.Details.Reason));
                args.Details.Cancel();
            }),
        }));

        await TypeAsync(cut, "ch");
        Assert.Equal("ch", cut.Instance.Root!.Store.State.InputValue);

        await cut.InvokeAsync(() => cut.Find("[data-testid=item-cherry]").Click());
        Assert.Equal("cherry", cut.Instance.Root!.Store.State.InputValue);

        await cut.InvokeAsync(() => cut.Find("[data-testid=clear]").Click());
        Assert.Equal(string.Empty, cut.Instance.Root!.Store.State.InputValue);

        await TypeAsync(cut, "ba");
        ComboboxTwin input = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => input.Decide(ComboboxTwin.ClearPoint, ComboboxTestContext.Key("Escape")));
        Assert.Equal(string.Empty, cut.Instance.Root!.Store.State.InputValue);

        Assert.Equal(
            [("ch", EventReason.InputChange), ("cherry", EventReason.ItemPress), (string.Empty, EventReason.ClearPress), ("ba", EventReason.InputChange), (string.Empty, EventReason.EscapeKey)],
            changes);
    }

    // ADR 05 Amendments 2026-12-01: AutocompleteRoot.tsx:82-88 calls onValueChange and goes on, so the text is stored in the change's own
    // event. The binding used to wait for the whole handler: its first await rendered the page with the text from before the letter.
    [Theory(DisplayName = "port: a text typed while an asynchronous OnValueChange runs stays in an autocomplete bound with @bind-Value")]
    [Trait("Requirement", "AUT-EVT-02")]
    [Trait("Requirement", "EVD-ALG-03")]
    [InlineData(AutocompleteMode.List)]
    [InlineData(AutocompleteMode.Both)]
    public async Task A_text_typed_while_an_asynchronous_OnValueChange_runs_stays(AutocompleteMode mode)
    {
        Dictionary<string, TaskCompletionSource> searches = new() { ["a"] = new(), ["ap"] = new() };
        IRenderedComponent<AutocompleteBoundHost> cut = test.Context.Render<AutocompleteBoundHost>(p => p
            .Add(x => x.Mode, mode)
            .Add(x => x.Search, args => searches[args.Value].Task));

        await TypeAsync(cut, "a");
        Assert.Equal(("a", "a"), (cut.Instance.Text, cut.Instance.Root!.Store.State.InputValue));

        // The second search ends before the first.
        await TypeAsync(cut, "ap");
        await cut.InvokeAsync(searches["ap"].SetResult);
        Assert.Equal(("ap", "ap"), (cut.Instance.Text, cut.Instance.Root.Store.State.InputValue));

        await cut.InvokeAsync(searches["a"].SetResult);
        Assert.Equal(("ap", "ap"), (cut.Instance.Text, cut.Instance.Root.Store.State.InputValue));
        Assert.Contains("\"value\":\"ap\"", test.LastInputOptions(), StringComparison.Ordinal);
    }

    [Theory(DisplayName = "port: the failure of an autocomplete's change callback reaches its error boundary, before its first await and behind it")]
    [Trait("Requirement", "ADR16-8")]
    [Trait("Requirement", "AUT-EVT-02")]
    [Trait("Coverage", "release-readiness")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task The_failure_of_an_autocompletes_change_callback_reaches_its_error_boundary(bool behindAnAwait)
    {
        TaskCompletionSource search = new();
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(p => p.AddChildContent<AutocompleteBoundHost>(host => host
            .Add(x => x.Search, async _ =>
            {
                if (behindAnAwait)
                {
                    await search.Task;
                }

                throw new InvalidOperationException("The search failed on purpose.");
            })));

        await TypeAsync(cut, "a");
        await cut.InvokeAsync(search.SetResult);

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The search failed on purpose.", cut.Instance.Errors[0].Message);
    }

    private Task TypeAsync<TComponent>(IRenderedComponent<TComponent> cut, string text)
        where TComponent : Microsoft.AspNetCore.Components.IComponent
    {
        string json = $$"""{"text":{{System.Text.Json.JsonSerializer.Serialize(text)}},"typed":true,"composing":false,"event":{{ComboboxTestContext.InputEvent}}}""";
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        return cut.InvokeAsync(() => twin.OnInputChange(json));
    }
}
