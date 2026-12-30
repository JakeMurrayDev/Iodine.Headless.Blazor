using AngleSharp.Dom;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// CMB §3.7 at L2: the input's own handlers. The `composite` list handle declines the consumer's onkeydown and runs it from the
// part's own handler, once per event (a decision on WebAssembly runs it inside the dispatch instead).
/// <summary>Combobox's Input at L2.</summary>
public sealed class ComboboxInputTests : IDisposable
{
    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the consumer's onkeydown on the input runs once per keydown")]
    [Trait("Requirement", "RND-API-04")]
    public async Task The_consumers_onkeydown_runs_once_per_keydown()
    {
        List<string> keys = [];
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxInput>(0);
            builder.AddComponentParameter(1, "data-testid", "input");
            builder.AddComponentParameter(2, "onkeydown", EventCallback.Factory.Create<KeyboardEventArgs>(this, e => keys.Add(e.Key)));
            builder.CloseComponent();
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.WithInput, false)
            .Add(x => x.Extra, (RenderFragment)Extra));

        await cut.InvokeAsync(() => cut.Find("[data-testid=input]").KeyDown(new KeyboardEventArgs { Key = "a" }));

        Assert.Equal(["a"], keys);
    }

    // ADR 04 Amendments 2026-11-10 (design point 6, chosen by the user): one keydown reaches the `combobox` input handle's
    // `navigate` and the `composite` reference handle's; C# runs the consumer's onkeydown once for that event and answers
    // both, and Blazor's later dispatch of the key skips it. On Server a key the module stopped arrives as OnKeyHandled.
    [Fact(DisplayName = "port: the input's onkeydown runs once for both handles' navigate, and its PreventPartHandler() vetoes both")]
    [Trait("Requirement", "CMB-KEY-04")]
    [Trait("Requirement", "CMB-KEY-06")]
    public async Task The_inputs_onkeydown_runs_once_for_both_navigate_points()
    {
        List<string> keys = [];
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxInput>(0);
            builder.AddComponentParameter(1, "data-testid", "input");
            builder.AddComponentParameter(2, "onkeydown", EventCallback.Factory.Create<KeyboardEventArgs>(this, e =>
            {
                keys.Add(e.Key);
                if (e.Key == "Home")
                {
                    e.PreventPartHandler();
                }
            }));
            builder.CloseComponent();
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.WithInput, false)
            .Add(x => x.Extra, (RenderFragment)Extra));
        Assert.Contains("\"decidesKeyDown\":true", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        ComboboxTwin input = test.TwinOf(ComboboxTwin.InputPart);
        JSRuntimeInvocation attach = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string json && json.Contains("\"reference\":{}", StringComparison.Ordinal));
        CompositeTwin reference = ((DotNetObjectReference<CompositeTwin>)attach.Arguments[2]!).Value;
        string home = ComboboxTestContext.Event(ComboboxTestContext.Key("Home"), "keydown", 2);
        string end = ComboboxTestContext.Event(ComboboxTestContext.Key("End"), "keydown", 3);

        Assert.Equal("stop", await cut.InvokeAsync(() => input.Decide(ComboboxTwin.NavigatePoint, home)));
        Assert.Equal("stop", await cut.InvokeAsync(() => reference.Decide(CompositeTwin.NavigatePoint, home)));
        await cut.InvokeAsync(() => cut.Find("[data-testid=input]").KeyDown(new KeyboardEventArgs { Key = "Home", Code = "Home" }));
        Assert.Equal(["Home"], keys);

        await cut.InvokeAsync(() => input.OnKeyHandled(end));
        await cut.InvokeAsync(() => input.OnKeyHandled(end));
        await cut.InvokeAsync(() => cut.Find("[data-testid=input]").KeyDown(new KeyboardEventArgs { Key = "a" }));

        Assert.Equal(["Home", "End", "a"], keys);
    }

    [Fact(DisplayName = "should not open popup when disabled")]
    [Trait("Requirement", "CMB-API-38")]
    public async Task Should_not_open_popup_when_disabled()
    {
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxInput>(0);
            builder.AddComponentParameter(1, "data-testid", "input");
            builder.AddComponentParameter(2, nameof(ComboboxInput.Disabled), true);
            builder.CloseComponent();
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.WithInput, false)
            .Add(x => x.StaticItems, ["a", "b"])
            .Add(x => x.Extra, (RenderFragment)Extra));

        // Issue 87: a disabled input adds no click handler, so a press reaches no C#.
        Assert.False(cut.Find("[data-testid=input]").HasAttribute("blazor:onclick"));
        await cut.InvokeAsync(static () => { });

        Assert.False(cut.Instance.Root!.Store.IsOpen);
        Assert.Empty(cut.FindAll("[role=listbox]"));
    }

    [Fact(DisplayName = "should render aria-readonly and readonly attributes when readOnly")]
    [Trait("Requirement", "CMB-DOM-02")]
    [Trait("Requirement", "CMB-ARIA-17")]
    public void Should_render_aria_readonly_and_readonly_when_readOnly()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?> { ["ReadOnly"] = true }));

        IElement input = cut.Find("[data-testid=input]");
        Assert.Equal("true", input.GetAttribute("aria-readonly"));
        Assert.True(input.HasAttribute("readonly"));
    }

    [Fact(DisplayName = "toggles data-list-empty when the filtered list is empty")]
    [Trait("Requirement", "CMB-STA-12")]
    [Trait("Requirement", "CMB-DOM-02")]
    public async Task Toggles_data_list_empty_when_the_filtered_list_is_empty()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["DefaultOpen"] = true,
        }));
        Assert.False(cut.Find("[data-testid=input]").HasAttribute("data-list-empty"));

        await test.TypeAsync(cut, "zzz");
        Assert.True(cut.Find("[data-testid=input]").HasAttribute("data-list-empty"));
        await test.TypeAsync(cut, string.Empty);

        Assert.False(cut.Find("[data-testid=input]").HasAttribute("data-list-empty"));
    }

    [Fact(DisplayName = "port: the consumer's onclick and onmousedown on the input run once per event")]
    [Trait("Requirement", "RND-API-04")]
    public async Task The_consumers_onclick_and_onmousedown_run_once()
    {
        List<string> events = [];
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxInput>(0);
            builder.AddComponentParameter(1, "data-testid", "input");
            builder.AddComponentParameter(2, "onclick", EventCallback.Factory.Create<MouseEventArgs>(this, _ => events.Add("click")));
            builder.AddComponentParameter(3, "onmousedown", EventCallback.Factory.Create<MouseEventArgs>(this, _ => events.Add("mousedown")));
            builder.CloseComponent();
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.WithInput, false)
            .Add(x => x.Extra, (RenderFragment)Extra));

        await cut.InvokeAsync(() => cut.Find("[data-testid=input]").MouseDown());
        await cut.InvokeAsync(() => cut.Find("[data-testid=input]").Click());

        Assert.Equal(["mousedown", "click"], events);
    }

    [Fact(DisplayName = "port: an input inside another family's positioner stays outside the combobox's own popup")]
    [Trait("Requirement", "CMB-STR-03")]
    public void An_input_inside_another_familys_positioner_stays_outside()
    {
        PositionerBehavior foreign = new(test.Context.JSInterop.JSRuntime, () => { }, action => { action(); return Task.CompletedTask; });
        RenderFragment harness = builder =>
        {
            builder.OpenComponent<ComboboxHarness>(0);
            builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?> { ["Id"] = "fruit" });
            builder.CloseComponent();
        };

        IRenderedComponent<IComponent> cut = test.Context.Render(foreign.Context.Cascade(harness));
        IElement input = cut.Find("[data-testid=input]");

        Assert.Equal("combobox", input.GetAttribute("role"));
        Assert.Equal("fruit", input.Id);
        Assert.False(cut.FindComponent<ComboboxHarness>().Instance.Root!.Store.State.InputInsidePopup);
    }

    [Fact(DisplayName = "port: a combobox popup inside another family's positioner but outside its own throws the missing positioner error")]
    [Trait("Requirement", "CMB-STR-02")]
    public void A_popup_outside_its_own_positioner_throws()
    {
        PositionerBehavior foreign = new(test.Context.JSInterop.JSRuntime, () => { }, action => { action(); return Task.CompletedTask; });
        RenderFragment harness = builder =>
        {
            builder.OpenComponent<ComboboxHarness>(0);
            builder.AddComponentParameter(1, nameof(ComboboxHarness.Extra), (RenderFragment)(extra =>
            {
                extra.OpenComponent<ComboboxPopup>(0);
                extra.CloseComponent();
            }));
            builder.CloseComponent();
        };

        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => test.Context.Render(foreign.Context.Cascade(harness)));

        Assert.Equal("Iodine: `<ComboboxPopup>` and `<ComboboxArrow>` must be used within the `<ComboboxPositioner>` component.", error.Message);
    }

    // The Combobox audit's F7 (2026-12-01; CMB-KEY-14): Base UI's composition end only writes the text
    // (ComboboxInput.tsx:230-238, `setInputValue` with input-change); on Chromium the composition's last `input` arrives while
    // still composing, so a composition cancelled to empty never runs onChange's clear of the single selection.
    [Fact(DisplayName = "port: a composition that ends empty writes the text and keeps the single selection")]
    [Trait("Requirement", "CMB-KEY-14")]
    public async Task A_composition_that_ends_empty_writes_the_text_and_keeps_the_single_selection()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = (IReadOnlyList<string>)["Apple", "Banana"], ["DefaultValue"] = "Apple" }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        string composing = $$"""{"text":"","typed":true,"composing":true,"seq":0,"event":{{ComboboxTestContext.InputEvent}}}""";
        string end = $$"""{"text":"","typed":true,"composing":false,"compositionEnd":true,"seq":1,"event":{{ComboboxTestContext.InputEvent}}}""";

        await cut.InvokeAsync(() => twin.OnInputChange(composing));
        await cut.InvokeAsync(() => twin.OnInputChange(end));

        Assert.Empty(cut.Instance.ValueChanges);
        Assert.Equal("Apple", cut.Instance.Root!.Store.SelectedValue);
        Assert.Equal(string.Empty, cut.Instance.Root!.Store.State.InputValue);
    }

    // ADR 04 Amendments 2026-12-25, "a composition that ends as it began": the keys behind a text wait until C# has acknowledged it, and one that
    // changed nothing was not. Every later key was held.
    [Theory(DisplayName = "port: a composition that ends on the text there was is acknowledged")]
    [Trait("Requirement", "CMB-KEY-14")]
    [InlineData("")]
    [InlineData("ap")]
    public async Task A_composition_that_ends_on_the_text_there_was_is_acknowledged(string text)
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = (IReadOnlyList<string>)["apple", "banana"], ["DefaultInputValue"] = text }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        string end = $$"""{"text":"{{text}}","typed":true,"composing":false,"compositionEnd":true,"seq":4,"event":{{ComboboxTestContext.InputEvent}}}""";

        await cut.InvokeAsync(() => twin.OnInputChange(end));

        Assert.Equal((text, 4), (cut.Instance.Root!.Store.State.InputValue, cut.Instance.Root.Store.InputAck));
        Assert.Contains("\"inputAck\":4", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
    }

    // The independent review of the audit's F4 (2026-12-01): a typed report whose consumer callback is still awaiting when a
    // newer report arrives is superseded; it commits nothing after the await, so neither C#'s text nor the module's writer goes
    // back to the older text (Base UI handles each change synchronously, so the older one can never land after the newer).
    [Fact(DisplayName = "port: a typed report whose consumer callback a newer report overtakes commits nothing")]
    [Trait("Requirement", "CMB-API-09")]
    public async Task A_typed_report_a_newer_report_overtakes_commits_nothing()
    {
        TaskCompletionSource gate = new();
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, async (ValueChangeEventArgs<string> args) =>
            {
                if (args.Value == "a")
                {
                    await gate.Task;
                }
            }),
        }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        static string Report(string text, int seq) => $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{seq}},"event":{{ComboboxTestContext.InputEvent}}}""";

        await cut.InvokeAsync(() => twin.OnInputChange(Report("a", 1)));
        await cut.InvokeAsync(() => twin.OnInputChange(Report("ab", 2)));
        Assert.Equal("ab", cut.Instance.Root!.Store.State.InputValue);
        int updates = test.Snap(test.ComboboxHandle, "update").Length;

        await cut.InvokeAsync(gate.SetResult);

        Assert.Equal("ab", cut.Instance.Root!.Store.State.InputValue);
        Assert.DoesNotContain(test.Snap(test.ComboboxHandle, "update").Skip(updates), update => update.Arguments[0] is string json && json.Contains("\"value\":\"a\"", StringComparison.Ordinal));
    }

    // The second review of the fixes, 2026-12-16: the module holds the keys pressed after an Enter until C# has run it, so the
    // answer must not come before the close or the selection.
    [Fact(DisplayName = "port: an Enter that closes the popup is acknowledged with the closed popup, also while the consumer's handler runs")]
    [Trait("Requirement", "CMB-KEY-05")]
    public async Task An_enter_that_closes_the_popup_is_acknowledged_with_the_closed_popup()
    {
        TaskCompletionSource gate = new();
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["DefaultOpen"] = true,
            ["OnOpenChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, (ValueChangeEventArgs<bool> _) => gate.Task),
        }));
        await test.EchoAsync(cut);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);

        Assert.DoesNotContain("\"keyAck\"", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);

        await cut.InvokeAsync(() => twin.OnEnterClose($$"""{"event":{{ComboboxTestContext.Key("Enter")}},"number":1}"""));
        Assert.Contains("\"keyAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        Assert.Contains("\"open\":false", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        await cut.InvokeAsync(gate.SetResult);
    }

    [Fact(DisplayName = "port: an Enter that chooses an item is acknowledged with its last report, after the selection")]
    [Trait("Requirement", "CMB-KEY-04")]
    public async Task An_enter_that_chooses_an_item_is_acknowledged_after_the_selection()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["DefaultOpen"] = true,
        }));
        await test.EchoAsync(cut);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);

        await cut.InvokeAsync(() => twin.OnSelectionEvent($$"""{"event":{{ComboboxTestContext.Key("Enter")}}}"""));
        await cut.InvokeAsync(() => cut.FindAll("[role=option]")[1].Click());
        Assert.DoesNotContain("\"keyAck\"", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);

        await cut.InvokeAsync(() => twin.OnSelectionEvent("""{"event":null,"number":1}"""));
        Assert.Contains("\"keyAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        Assert.Contains("\"hasValue\":true", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        Assert.Contains("\"open\":false", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
    }

    // The independent review of the Autocomplete audit's F3 (2026-12-01): the Escape a module reports while a typed open is in
    // flight is decided after that typed change's handler, so a consumer callback awaiting inside it cannot let the Escape clear
    // the text before the open lands.
    [Fact(DisplayName = "port: an Escape reported during a typed open is decided after the typed change, so it closes and keeps the text")]
    [Trait("Requirement", "CMB-DIS-02")]
    public async Task An_escape_reported_during_a_typed_open_is_decided_after_the_typed_change()
    {
        TaskCompletionSource gate = new();
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, async (ValueChangeEventArgs<string> args) =>
            {
                if (args.Value == "ap")
                {
                    await gate.Task;
                }
            }),
        }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);

        await cut.InvokeAsync(() => twin.OnInputChange($$"""{"text":"ap","typed":true,"composing":false,"seq":1,"event":{{ComboboxTestContext.InputEvent}}}"""));
        await cut.InvokeAsync(() => twin.OnClear($$"""{"pendingOpen":true,"event":{{ComboboxTestContext.Key("Escape")}}}"""));
        await cut.InvokeAsync(gate.SetResult);

        ComboboxStore store = cut.Instance.Root!.Store;
        cut.WaitForAssertion(() => Assert.False(store.IsOpen));
        Assert.Equal("ap", store.State.InputValue);
        Assert.Equal([(true, EventReason.InputChange), (false, EventReason.EscapeKey)], cut.Instance.OpenChanges);
    }

    private static string LostText(string text, int seq, string extra = "") =>
        $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{seq}}{{extra}},"event":{{ComboboxTestContext.InputEvent}}}""";

    private IRenderedComponent<ComboboxHarness> RenderLostText(string? defaultValue = null, bool multiple = false)
    {
        Dictionary<string, object?> parameters = new() { ["Items"] = (IReadOnlyList<string>)["apple", "banana"] };
        if (multiple)
        {
            parameters["Multiple"] = true;
        }

        if (defaultValue is not null)
        {
            parameters["DefaultValue"] = defaultValue;
        }

        return test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, parameters));
    }

    // ADR 21 Amendments 2026-12-23, "a Combobox sends its lost text again": the page knows a text lost by an answered question, not
    // by an error, so the text can have arrived while the answer to its call was lost.
    [Fact(DisplayName = "port: a text the module sends again is made once")]
    [Trait("Requirement", "CMB-API-09")]
    public async Task A_text_sent_again_is_made_once()
    {
        List<string> texts = [];
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args => texts.Add(args.Value)),
        }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => twin.OnInputChange(LostText("a", 1)));
        await cut.InvokeAsync(() => twin.OnInputChange(LostText("ap", 3)));
        await cut.InvokeAsync(() => twin.OnInputChange(LostText("ap", 3)));
        await cut.InvokeAsync(() => twin.OnInputChange(LostText("b", 2)));

        Assert.Equal(["a", "ap"], texts);
        Assert.Equal("ap", cut.Instance.Root!.Store.State.InputValue);
    }

    [Theory(DisplayName = "port: a text sent again after the person chose an item gives way to the choice")]
    [Trait("Requirement", "CMB-API-09")]
    [InlineData(false, "banana")]
    [InlineData(true, "")]
    public async Task A_text_sent_again_gives_way_to_a_choice(bool multiple, string text)
    {
        IRenderedComponent<ComboboxHarness> cut = RenderLostText(multiple: multiple);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        ComboboxStore<string> store = (ComboboxStore<string>)cut.Instance.Root!.Store;
        await cut.InvokeAsync(() => store.SelectAsync("banana", EventSnapshot.CreatePlaceholder()));
        int revision = store.State.InputRevision;

        await cut.InvokeAsync(() => twin.OnInputChange(LostText("a", 1, ",\"acted\":true")));

        Assert.Equal((text, 1), (store.State.InputValue, store.InputAck));
        Assert.True(store.State.InputRevision > revision);
        Assert.False(store.IsOpen);

        // Typed after the choice, the text is the newer act.
        await cut.InvokeAsync(() => twin.OnInputChange(LostText("bananas", 2)));
        Assert.Equal("bananas", store.State.InputValue);
    }

    [Fact(DisplayName = "port: a text sent again after a press that chose nothing is made")]
    [Trait("Requirement", "CMB-API-09")]
    public async Task A_text_sent_again_after_another_press_is_made()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderLostText();

        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnInputChange(LostText("b", 1, ",\"acted\":true")));

        Assert.Equal(("b", true), (cut.Instance.Root!.Store.State.InputValue, cut.Instance.Root.Store.IsOpen));
    }

    // Base UI's popup, which the text opened, is closed by the focus that leaves or by Escape, and gives a single input its label.
    [Fact(DisplayName = "port: a text sent again after the person left the input gives it its value's label back and opens nothing")]
    [Trait("Requirement", "CMB-API-09")]
    public async Task A_text_sent_again_after_the_person_left_gives_the_label_back()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderLostText("apple");
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        ComboboxStore<string> store = (ComboboxStore<string>)cut.Instance.Root!.Store;
        int revision = store.State.InputRevision;

        await cut.InvokeAsync(() => twin.OnInputChange(LostText("applex", 1, ",\"closed\":true")));

        Assert.Equal(("apple", 1, false), (store.State.InputValue, store.InputAck, store.IsOpen));
        Assert.True(store.State.InputRevision > revision);

        // An emptied text opens no popup whose close gives the label back: it clears the value, as in Base UI.
        await cut.InvokeAsync(() => twin.OnInputChange(LostText(string.Empty, 2, ",\"closed\":true")));
        Assert.Equal((string.Empty, false), (store.State.InputValue, store.State.HasSelectedValue));
    }

    // The probe of the resend, 2026-12-23: C# had never heard of the text whose popup this Escape closes in Base UI, took the
    // Escape for the closed input's and cleared the value the person had chosen.
    [Fact(DisplayName = "port: an Escape behind a text the connection took clears nothing")]
    [Trait("Requirement", "CMB-KEY-05")]
    public async Task An_escape_behind_a_lost_text_clears_nothing()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderLostText("apple");
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        ComboboxStore<string> store = (ComboboxStore<string>)cut.Instance.Root!.Store;

        await cut.InvokeAsync(() => twin.OnClear($$"""{"pendingOpen":true,"event":{{ComboboxTestContext.Key("Escape")}},"number":1,"text":2}"""));
        Assert.Equal(("apple", true), (store.State.InputValue, store.State.HasSelectedValue));

        await cut.InvokeAsync(() => twin.OnInputChange(LostText("applex", 2, ",\"closed\":true")));
        Assert.Equal(("apple", true), (store.State.InputValue, store.State.HasSelectedValue));

        await cut.InvokeAsync(() => twin.OnClear($$"""{"event":{{ComboboxTestContext.Key("Escape")}},"text":2}"""));
        Assert.Equal((string.Empty, false), (store.State.InputValue, store.State.HasSelectedValue));
    }

    // The keys behind that Escape (ADR 04 Amendments 2026-12-21): the module holds them until C# has run it, so the answer comes
    // with the close, as an Enter's does.
    [Fact(DisplayName = "port: an Escape reported during a typed open is acknowledged with the closed popup, also while the consumer's handler runs")]
    [Trait("Requirement", "CMB-DIS-02")]
    public async Task An_escape_reported_during_a_typed_open_is_acknowledged_with_the_closed_popup()
    {
        TaskCompletionSource gate = new();
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnOpenChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, (ValueChangeEventArgs<bool> args) => args.Value ? Task.CompletedTask : gate.Task),
        }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => twin.OnInputChange($$"""{"text":"ap","typed":true,"composing":false,"seq":1,"event":{{ComboboxTestContext.InputEvent}}}"""));
        await test.EchoAsync(cut);
        Assert.DoesNotContain("\"keyAck\"", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);

        await cut.InvokeAsync(() => twin.OnClear($$"""{"pendingOpen":true,"event":{{ComboboxTestContext.Key("Escape")}},"number":1}"""));

        cut.WaitForAssertion(() => Assert.Contains("\"keyAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal));
        Assert.Contains("\"open\":false", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        await cut.InvokeAsync(gate.SetResult);
    }

    // The keys that wait at the input (ADR 04 Amendments 2026-12-23): the module asks whether C# is done with all it reported, and
    // runs the next key at the answer, which has to follow the open that a text before it asks for.
    [Fact(DisplayName = "port: the question of the keys that wait at the input is answered with the popup the text before it opened, also while the consumer's handlers run")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task The_question_of_the_keys_that_wait_is_answered_with_the_popup_the_text_before_it_opened()
    {
        TaskCompletionSource gate = new();
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, (ValueChangeEventArgs<string> _) => gate.Task),
            ["OnOpenChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, (ValueChangeEventArgs<bool> _) => gate.Task),
        }));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => twin.OnInputChange($$"""{"text":"ap","typed":true,"composing":false,"seq":1,"event":{{ComboboxTestContext.InputEvent}}}"""));
        await test.EchoAsync(cut);
        Assert.DoesNotContain("\"keyAck\"", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);

        await cut.InvokeAsync(() => twin.OnKeysWait("""{"event":null,"number":1}"""));

        cut.WaitForAssertion(() => Assert.Contains("\"keyAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal));
        Assert.Contains("\"inputAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        Assert.Contains("\"open\":true", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        await cut.InvokeAsync(gate.SetResult);
    }

    // ADR 04 Amendments 2026-12-24, "the keys behind a press that changes the value wait for C#": a letter waits only for the text the press
    // leaves, which goes to the page ahead of the renders the other keys wait for.
    [Fact(DisplayName = "port: the question behind a press that changes the value is answered with the text the press leaves first, then once its renders are done")]
    [Trait("Requirement", "CMB-PTR-07")]
    public async Task The_question_behind_a_press_is_answered_with_the_text_first()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
        }));
        await test.EchoAsync(cut);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);

        await cut.InvokeAsync(() => twin.OnKeysWait("""{"event":null,"number":2,"text":1}"""));

        cut.WaitForAssertion(() => Assert.Contains("\"keyAck\":2", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal));
        Assert.Single(test.Updates(ComboboxTwin.InputPart), static options => options.Contains("\"keyAck\":1", StringComparison.Ordinal));
    }

    // The clear of a highlight that a typed text asks for is a round trip to the list's module, and the key behind the text meets the
    // cleared list in Base UI.
    [Fact(DisplayName = "port: the question of the keys that wait behind a text is answered once the text's handler has cleared the highlight")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task The_question_of_the_keys_that_wait_is_answered_once_the_highlight_is_cleared()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
        }));
        await test.EchoAsync(cut);
        await test.TypeAsync(cut, "a");
        string bananaId = cut.FindAll("[role=option]").Single(option => option.TextContent.Contains("banana", StringComparison.Ordinal)).Id!;
        JSRuntimeInvocation list = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"virtual\":true", StringComparison.Ordinal));
        CompositeTwin listTwin = ((DotNetObjectReference<CompositeTwin>)list.Arguments[2]!).Value;
        await cut.InvokeAsync(() => listTwin.OnListHighlight($$"""{"index":1,"itemId":"{{bananaId}}","event":{{ComboboxTestContext.Key("ArrowDown")}},"revision":1000}"""));
        JSRuntimeInvocationHandler clear = test.CompositeHandle.SetupVoid("update", invocation => invocation.Arguments[0] is string json && json.Contains("\"highlight\":{\"revision\":", StringComparison.Ordinal));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => twin.OnInputChange($$"""{"text":"an","typed":true,"composing":false,"seq":90,"event":{{ComboboxTestContext.InputEvent}}}"""));

        await cut.InvokeAsync(() => twin.OnKeysWait("""{"event":null,"number":1}"""));
        string whileCleared = test.LastOptions(ComboboxTwin.InputPart);
        await cut.InvokeAsync(clear.SetVoidResult);
        // The update goes from the handler's continuation, which no render of the harness follows.
        DateTime deadline = DateTime.UtcNow.AddSeconds(5);
        while (!test.LastOptions(ComboboxTwin.InputPart).Contains("\"keyAck\":1", StringComparison.Ordinal) && DateTime.UtcNow < deadline)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.DoesNotContain("\"keyAck\"", whileCleared, StringComparison.Ordinal);
        Assert.Contains("\"keyAck\":1", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
    }

    // ADR 04 Amendments 2026-12-26, "an arrow behind the clear of a typed text": Base UI clears the highlight within the change, so an arrow
    // behind the text always meets the cleared list. Here the clear waits for the page, and an arrow of that time cleared it again.
    [Theory(DisplayName = "port: an item highlighted while a typed text's clear still waits for the page stays highlighted")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task An_item_highlighted_while_the_clear_of_a_typed_text_waits_stays_highlighted(bool composing)
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
        }));
        await test.EchoAsync(cut);
        await test.TypeAsync(cut, "a");
        ComboboxStore store = cut.Instance.Root!.Store;
        JSRuntimeInvocation list = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"virtual\":true", StringComparison.Ordinal));
        CompositeTwin listTwin = ((DotNetObjectReference<CompositeTwin>)list.Arguments[2]!).Value;
        await cut.InvokeAsync(() => listTwin.OnListHighlight(Arrow(1000, 1)));
        JSRuntimeInvocationHandler clear = test.CompositeHandle.SetupVoid("update", invocation => invocation.Arguments[0] is string json && json.Contains("\"highlight\":{\"revision\":", StringComparison.Ordinal));
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        await cut.InvokeAsync(() => twin.OnInputChange($$"""{"text":"a ","typed":true,"composing":{{(composing ? "true" : "false")}},"seq":90,"event":{{ComboboxTestContext.InputEvent}}}"""));
        int? cleared = store.State.ActiveIndex;

        await cut.InvokeAsync(() => listTwin.OnListHighlight(Arrow(1001, 2)));
        await cut.InvokeAsync(() => twin.OnKeysWait("""{"event":null,"number":1}"""));
        await cut.InvokeAsync(clear.SetVoidResult);

        // The handler goes on behind the page's answer, and the question about the keys that wait is answered at its end.
        Assert.True(await test.InputSentAsync(options => options.Contains("\"keyAck\":1", StringComparison.Ordinal)));
        Assert.Null(cleared);
        Assert.Equal(0, store.State.ActiveIndex);

        string Arrow(int revision, int act) =>
            $$"""{"index":0,"itemId":"{{cut.FindAll("[role=option]")[0].Id}}","event":{{ComboboxTestContext.Key("ArrowDown")}},"revision":{{revision}},"act":{{act}}}""";
    }

    // The keys behind an Escape (ADR 04 Amendments 2026-12-21): Base UI unmounts the popup and gives a single input its value's
    // label in one commit. Here the unmount's cleanup awaits the list's handles for the highlight it clears, and the input's
    // update said unmounted with the typed text in that time: the keys the page held behind the Escape ran onto it, and a
    // Backspace emptied it and cleared the value.
    [Fact(DisplayName = "port: the input's update says the popup unmounted only once the unmount's cleanup has given it its value's label")]
    [Trait("Requirement", "CMB-STA-30")]
    public async Task The_input_update_says_unmounted_once_the_cleanup_gave_it_its_label()
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["DefaultValue"] = "apple",
        }));
        await test.EchoAsync(cut);
        await test.TypeAsync(cut, "b");
        string bananaId = cut.FindAll("[role=option]").Single(option => option.TextContent.Contains("banana", StringComparison.Ordinal)).Id!;
        JSRuntimeInvocation list = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"virtual\":true", StringComparison.Ordinal));
        CompositeTwin listTwin = ((DotNetObjectReference<CompositeTwin>)list.Arguments[2]!).Value;
        await cut.InvokeAsync(() => listTwin.OnListHighlight($$"""{"index":1,"itemId":"{{bananaId}}","event":{{ComboboxTestContext.Key("ArrowDown")}},"revision":1000}"""));
        await test.DismissAsync(cut, "escape-key");
        // The highlight's clear reaches the list's handles a round trip later.
        JSRuntimeInvocationHandler clear = test.CompositeHandle.SetupVoid("update", invocation => invocation.Arguments[0] is string json && json.Contains("\"highlight\":{\"revision\":", StringComparison.Ordinal));

        await cut.InvokeAsync(() => cut.Instance.Root!.Store.CompleteTransitionAsync(false));
        string whileCleared = test.LastOptions(ComboboxTwin.InputPart);
        await cut.InvokeAsync(clear.SetVoidResult);
        // The update goes from the cleanup's continuation, with no render of its own.
        DateTime deadline = DateTime.UtcNow.AddSeconds(5);
        while (!test.LastOptions(ComboboxTwin.InputPart).Contains("\"mounted\":false", StringComparison.Ordinal) && DateTime.UtcNow < deadline)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.Contains("\"mounted\":true", whileCleared, StringComparison.Ordinal);
        Assert.Contains("\"mounted\":false", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
        Assert.Contains("\"value\":\"apple\"", test.LastOptions(ComboboxTwin.InputPart), StringComparison.Ordinal);
    }

    // AriaCombobox.tsx:952-992 clears the highlight and gives the input its text in one step. The text came behind the page's answer to the
    // clear, and behind the application's whole OnItemHighlighted, over what the person had typed meanwhile.
    [Theory(DisplayName = "port: a text typed right behind the popup's unmount stays")]
    [Trait("Requirement", "CMB-STA-30")]
    [InlineData(false, "page")]
    [InlineData(true, "page")]
    [InlineData(false, "handler")]
    [InlineData(true, "handler")]
    public async Task A_text_typed_right_behind_the_unmount_stays(bool multiple, string waitsFor)
    {
        TaskCompletionSource handler = new();
        bool holds = false;
        Dictionary<string, object?> root = new()
        {
            ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
            ["OnItemHighlighted"] = EventCallback.Factory.Create<ComboboxItemHighlightedEventArgs<string>>(this, _ => holds && waitsFor == "handler" ? handler.Task : Task.CompletedTask),
        };
        if (multiple)
        {
            root["Multiple"] = true;
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, root));
        ComboboxStore store = cut.Instance.Root!.Store;
        await test.EchoAsync(cut);
        await test.TypeAsync(cut, "b");
        JSRuntimeInvocation list = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"virtual\":true", StringComparison.Ordinal));
        CompositeTwin listTwin = ((DotNetObjectReference<CompositeTwin>)list.Arguments[2]!).Value;
        await cut.InvokeAsync(() => listTwin.OnListHighlight($$"""{"index":0,"itemId":"{{cut.FindAll("[role=option]")[0].Id}}","event":{{ComboboxTestContext.Key("ArrowDown")}},"revision":1000}"""));
        await test.DismissAsync(cut, "escape-key");
        holds = true;
        JSRuntimeInvocationHandler? clear = waitsFor == "page"
            ? test.CompositeHandle.SetupVoid("update", invocation => invocation.Arguments[0] is string json && json.Contains("\"highlight\":{\"revision\":", StringComparison.Ordinal))
            : null;

        await cut.InvokeAsync(() => store.CompleteTransitionAsync(false));
        string left = store.State.InputValue;
        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnInputChange($$"""{"text":"ba","typed":true,"composing":false,"seq":90,"event":{{ComboboxTestContext.InputEvent}}}"""));
        await cut.InvokeAsync(() =>
        {
            handler.SetResult();
            clear?.SetVoidResult();
        });
        DateTime deadline = DateTime.UtcNow.AddSeconds(5);
        while (store.UnmountCleanupPending && DateTime.UtcNow < deadline)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.False(store.UnmountCleanupPending);
        Assert.Equal("ba", store.State.InputValue);
        Assert.True(store.IsOpen);
        Assert.Equal(string.Empty, left);
    }

    [Fact(DisplayName = "port: an inline input keeps its field's state")]
    [Trait("Requirement", "CMB-STA-05")]
    public void An_inline_input_keeps_its_fields_state()
    {
        RenderFragment content = builder =>
        {
            builder.OpenComponent<ComboboxHarness>(0);
            builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?> { ["Inline"] = true });
            builder.CloseComponent();
        };

        IRenderedComponent<FieldRoot> cut = test.Context.Render<FieldRoot>(p => p.Add(x => x.Touched, true).AddChildContent(content));

        Assert.True(cut.Find("[data-testid=input]").HasAttribute("data-touched"));
    }

    // ADR 04 Amendments 2026-12-24, "a submission waits for the value a Combobox posts": the hidden input tells which form that is. An
    // input inside the popup stands in the portal, and one of a root with `Form` in any other form or in none.
    [Theory(DisplayName = "port: the attach carries the root's hidden input where the input's own form can be another one")]
    [Trait("Requirement", "CMB-FRM-02")]
    [InlineData(true, false, true)]
    [InlineData(false, true, true)]
    [InlineData(false, false, false)]
    public async Task The_attach_carries_the_roots_hidden_input_where_the_forms_can_differ(bool inside, bool form, bool carried)
    {
        Dictionary<string, object?> root = new() { ["Name"] = "fruit", ["Items"] = (IReadOnlyList<string>)["apple"] };
        if (form)
        {
            root["Form"] = "order";
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, root).Add(x => x.InputInsidePopup, inside));
        if (inside)
        {
            await cut.InvokeAsync(() => cut.Instance.Root!.Store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.TriggerPress)));
        }

        JSRuntimeInvocation attach = test.Snap(test.Combobox, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"part\":\"input\"", StringComparison.Ordinal));

        Assert.Equal(carried, ((string)attach.Arguments[1]!).Contains("\"submitFormElement\":0", StringComparison.Ordinal));
        Assert.Equal(carried ? 1 : 0, (attach.Arguments[3] as object[])?.Length ?? 0);
    }
}
