using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// CMB §3.9 at L2 (ComboboxTrigger.test.tsx's titles whose assertions are what C# renders and sends): the button, the ARIA of
// both layouts, the state attributes, the id with the input inside the popup, and the requests the trigger's handles route.
// The press itself, the typeahead and the drag selection are L4 rows (the `interactions`, `composite` and `combobox`
// modules); the cancel-open release is the module's (L3), so its title here is the routing of the report.
/// <summary>Combobox's Trigger at L2.</summary>
public sealed class ComboboxTriggerTests : IDisposable
{
    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "sets tabIndex to -1 when not used as the main anchor")]
    [Trait("Requirement", "CMB-DOM-05")]
    public void Sets_tabIndex_to_minus_one_when_not_used_as_the_main_anchor()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new(), Layout.InputOutside);

        Assert.Equal("-1", Trigger(cut).GetAttribute("tabindex"));
    }

    [Fact(DisplayName = "should render aria-disabled attribute when disabled")]
    [Trait("Requirement", "CMB-API-44")]
    public void Should_render_the_disabled_attribute_when_disabled()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new(), Layout.NoInput, ("Disabled", true));

        Assert.True(Trigger(cut).HasAttribute("disabled"));
    }

    [Fact(DisplayName = "should inherit disabled state from ComboboxRoot")]
    [Trait("Requirement", "CMB-API-44")]
    public void Should_inherit_disabled_state_from_ComboboxRoot()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Disabled"] = true }, Layout.NoInput);

        Assert.True(Trigger(cut).HasAttribute("disabled"));
        Assert.True(Trigger(cut).HasAttribute("data-disabled"));
    }

    [Fact(DisplayName = "should prioritize local disabled over root disabled")]
    [Trait("Requirement", "CMB-API-44")]
    public void Should_prioritize_local_disabled_over_root_disabled()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Disabled"] = false }, Layout.NoInput, ("Disabled", true));

        Assert.True(Trigger(cut).HasAttribute("disabled"));
    }

    [Fact(DisplayName = "port: a disabled trigger asks the interactions module for no press")]
    [Trait("Requirement", "CMB-API-44")]
    public void A_disabled_trigger_asks_for_no_press()
    {
        IRenderedComponent<ComboboxHarness> enabled = Render(new() { ["Id"] = "enabled" }, Layout.NoInput);
        Assert.Contains("\"event\":\"mousedown\"", TriggerOptions("enabled"), StringComparison.Ordinal);

        IRenderedComponent<ComboboxHarness> disabled = Render(new() { ["Id"] = "disabled" }, Layout.NoInput, ("Disabled", true));
        Assert.DoesNotContain("\"click\"", TriggerOptions("disabled"), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "sets aria-required attribute when required (input inside popup)")]
    [Trait("Requirement", "CMB-ARIA-07")]
    [Trait("Requirement", "CMB-API-28")]
    public void Sets_aria_required_when_required_with_the_input_inside()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Required"] = true }, Layout.NoInput);

        Assert.Equal("true", Trigger(cut).GetAttribute("aria-required"));
    }

    [Fact(DisplayName = "does not set aria-required attribute when the input is outside the popup")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void Does_not_set_aria_required_with_the_input_outside()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Required"] = true }, Layout.InputOutside);

        Assert.Equal("true", cut.Find("[data-testid=input]").GetAttribute("aria-required"));
        Assert.False(Trigger(cut).HasAttribute("aria-required"));
    }

    [Fact(DisplayName = "sets aria-readonly attribute when readOnly (input inside popup)")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void Sets_aria_readonly_when_readOnly_with_the_input_inside()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["ReadOnly"] = true }, Layout.NoInput);

        Assert.Equal("combobox", Trigger(cut).GetAttribute("role"));
        Assert.Equal("true", Trigger(cut).GetAttribute("aria-readonly"));
    }

    [Fact(DisplayName = "does not set aria-readonly attribute when the input is outside the popup")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void Does_not_set_aria_readonly_with_the_input_outside()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["ReadOnly"] = true }, Layout.InputOutside);

        Assert.Equal("true", cut.Find("[data-testid=input]").GetAttribute("aria-readonly"));
        Assert.False(Trigger(cut).HasAttribute("role"));
        Assert.False(Trigger(cut).HasAttribute("aria-readonly"));
    }

    [Fact(DisplayName = "sets all aria attributes on the input when closed")]
    [Trait("Requirement", "CMB-ARIA-07")]
    [Trait("Requirement", "CMB-DOM-05")]
    public void Sets_all_aria_attributes_on_the_trigger_when_closed()
    {
        IElement trigger = Trigger(Render(new(), Layout.InputInside));

        Assert.Equal("combobox", trigger.GetAttribute("role"));
        Assert.Equal("0", trigger.GetAttribute("tabindex"));
        Assert.Equal("false", trigger.GetAttribute("aria-expanded"));
        Assert.Equal("dialog", trigger.GetAttribute("aria-haspopup"));
        Assert.False(trigger.HasAttribute("aria-controls"));
    }

    [Fact(DisplayName = "sets all aria attributes on the trigger when open")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void Sets_all_aria_attributes_on_the_trigger_when_open()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultOpen"] = true }, Layout.InputInside);
        IElement trigger = Trigger(cut);
        string popupId = cut.Find("[data-testid=popup]").Id!;

        Assert.Equal("0", trigger.GetAttribute("tabindex"));
        Assert.Equal("true", trigger.GetAttribute("aria-expanded"));
        Assert.Equal("dialog", trigger.GetAttribute("aria-haspopup"));
        Assert.NotEqual(string.Empty, popupId);
        Assert.Equal(popupId, trigger.GetAttribute("aria-controls"));
    }

    [Fact(DisplayName = "port: with the input outside, an open trigger controls the list")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void With_the_input_outside_an_open_trigger_controls_the_list()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultOpen"] = true }, Layout.InputOutside);

        Assert.Equal("listbox", Trigger(cut).GetAttribute("aria-haspopup"));
        Assert.Equal(cut.Find("[data-testid=list]").Id, Trigger(cut).GetAttribute("aria-controls"));
    }

    [Fact(DisplayName = "sets the id on the trigger when the input is inside the popup")]
    [Trait("Requirement", "CMB-API-45")]
    [Trait("Requirement", "CMB-API-27")]
    public void Sets_the_id_on_the_trigger_when_the_input_is_inside_the_popup()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Id"] = "fruit" }, Layout.InputInside);

        Assert.Equal("fruit", Trigger(cut).Id);
    }

    [Fact(DisplayName = "applies the data-readonly style hook only when readOnly")]
    [Trait("Requirement", "CMB-DOM-04")]
    public void Applies_the_data_readonly_style_hook_only_when_readOnly()
    {
        Assert.True(Trigger(Render(new() { ["ReadOnly"] = true }, Layout.NoInput)).HasAttribute("data-readonly"));
        Assert.False(Trigger(Render(new(), Layout.NoInput)).HasAttribute("data-readonly"));
    }

    [Fact(DisplayName = "has data-placeholder when no value is selected")]
    [Trait("Requirement", "CMB-STA-07")]
    public void Has_data_placeholder_when_no_value_is_selected()
    {
        Assert.True(Trigger(Render(new(), Layout.NoInput)).HasAttribute("data-placeholder"));
    }

    [Fact(DisplayName = "does not have data-placeholder when value is selected")]
    [Trait("Requirement", "CMB-STA-07")]
    public void Does_not_have_data_placeholder_when_value_is_selected()
    {
        IElement trigger = Trigger(Render(new() { ["DefaultValue"] = "apple" }, Layout.NoInput));

        Assert.Equal("button", trigger.TagName.ToLowerInvariant());
        Assert.False(trigger.HasAttribute("data-placeholder"));
    }

    [Fact(DisplayName = "has data-placeholder when multiple mode has empty array")]
    [Trait("Requirement", "CMB-STA-07")]
    public void Has_data_placeholder_when_multiple_mode_has_empty_array()
    {
        IElement trigger = Trigger(Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)[] }, Layout.NoInput));

        Assert.True(trigger.HasAttribute("data-placeholder"));
    }

    [Fact(DisplayName = "does not have data-placeholder when multiple mode has a default value")]
    [Trait("Requirement", "CMB-STA-07")]
    public void Does_not_have_data_placeholder_when_multiple_mode_has_a_default_value()
    {
        IElement trigger = Trigger(Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)["apple"] }, Layout.NoInput));

        Assert.Equal("button", trigger.TagName.ToLowerInvariant());
        Assert.False(trigger.HasAttribute("data-placeholder"));
    }

    [Fact(DisplayName = "fires with reason trigger-press when Trigger is clicked")]
    [Trait("Requirement", "CMB-PTR-02")]
    [Trait("Requirement", "CMB-EVT-04")]
    public async Task Fires_with_reason_trigger_press_when_Trigger_is_clicked()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Id"] = "fruit" }, Layout.InputInside);
        InteractionsTwin twin = TriggerTwin("fruit");

        await cut.InvokeAsync(() => twin.OnRequest($$"""{"open":true,"reason":"trigger-press","event":{{ComboboxTestContext.Click}},"triggerId":"fruit"}"""));

        (bool open, EventReason reason) = Assert.Single(cut.Instance.OpenChanges);
        Assert.True(open);
        Assert.Equal(EventReason.TriggerPress, reason);
    }

    [Fact(DisplayName = "port: the module's cancel-open report closes the popup with reason cancel-open")]
    [Trait("Requirement", "CMB-PTR-03")]
    public async Task The_cancel_open_report_closes_the_popup()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultOpen"] = true }, Layout.InputInside);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.TriggerPart);

        await cut.InvokeAsync(() => twin.OnCancelOpen(ComboboxTestContext.Click));

        (bool open, EventReason reason) = Assert.Single(cut.Instance.OpenChanges);
        Assert.False(open);
        Assert.Equal(EventReason.CancelOpen, reason);
    }

    [Fact(DisplayName = "port: a trigger rendered before an outside input gives up the root's id and the combobox role")]
    [Trait("Requirement", "CMB-API-45")]
    [Trait("Requirement", "CMB-ARIA-07")]
    public void A_trigger_before_an_outside_input_gives_up_the_roots_id()
    {
        RenderFragment extra = builder =>
        {
            builder.OpenComponent<ComboboxTrigger>(0);
            builder.AddComponentParameter(1, "data-testid", "trigger");
            builder.CloseComponent();
            builder.OpenComponent<ComboboxInput>(2);
            builder.AddComponentParameter(3, "data-testid", "input");
            builder.CloseComponent();
        };

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Id"] = "fruit" })
            .Add(x => x.WithInput, false)
            .Add(x => x.Extra, extra));

        Assert.Equal("fruit", cut.Find("[data-testid=input]").Id);
        Assert.NotEqual("fruit", Trigger(cut).Id);
        Assert.False(Trigger(cut).HasAttribute("role"));
        Assert.Equal("-1", Trigger(cut).GetAttribute("tabindex"));
    }

    [Fact(DisplayName = "port: with the input inside the popup, the input is the combobox (ComboboxRoot.test.tsx:711's findByRole)")]
    [Trait("Requirement", "CMB-ARIA-01")]
    [Trait("Requirement", "CMB-ARIA-03")]
    public void With_the_input_inside_the_popup_the_input_is_the_combobox()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultOpen"] = true }, Layout.InputInside);
        IElement input = cut.Find("[data-testid=input]");

        Assert.Equal("combobox", input.GetAttribute("role"));
        Assert.Equal("true", input.GetAttribute("aria-expanded"));
        Assert.Equal("listbox", input.GetAttribute("aria-haspopup"));
        Assert.Equal(cut.Find("[data-testid=list]").Id, input.GetAttribute("aria-controls"));
        Assert.Equal("list", input.GetAttribute("aria-autocomplete"));
        Assert.Equal("combobox", Trigger(cut).GetAttribute("role"));
    }

    [Fact(DisplayName = "port: the input is the list's reference in both layouts, and the trigger joins the list only for its typeahead")]
    [Trait("Requirement", "CMB-ARIA-03")]
    [Trait("Requirement", "CMB-KEY-12")]
    public void The_input_is_the_lists_reference_and_the_trigger_joins_only_for_its_typeahead()
    {
        foreach (Layout layout in new[] { Layout.InputInside, Layout.InputOutside })
        {
            using ComboboxTestContext context = new();
            IRenderedComponent<ComboboxHarness> cut = context.Context.Render<ComboboxHarness>(p => p
                .Add(x => x.RootParameters, new Dictionary<string, object?> { ["DefaultOpen"] = true })
                .Add(x => x.InputInsidePopup, layout == Layout.InputInside)
                .Add(x => x.Extra, (RenderFragment)(builder =>
                {
                    builder.OpenComponent<ComboboxTrigger>(0);
                    builder.AddComponentParameter(1, "data-testid", "trigger");
                    builder.CloseComponent();
                })));

            // One list handle with the reference role (the input), one floating (the list), and the trigger's only in the
            // trigger role with the typeahead alone (CMB-KEY-12, option (a) of 2026-11-11): it navigates nothing.
            List<string> options = context.Snap(context.Composite, "attach").Select(attach => attach.Arguments[1] as string ?? string.Empty).ToList();
            Assert.Single(options, json => json.Contains("\"reference\":{}", StringComparison.Ordinal));
            string trigger = Assert.Single(options, json => json.Contains("\"trigger\":{}", StringComparison.Ordinal));
            Assert.Contains("\"typeaheadOnly\":true", trigger, StringComparison.Ordinal);
            Assert.Equal(3, options.Count(json => !json.Contains("\"registrationOnly\":true", StringComparison.Ordinal)));
        }
    }

    [Fact(DisplayName = "port: the module's ArrowDown on the trigger opens the popup with list-navigation")]
    [Trait("Requirement", "CMB-KEY-01")]
    public async Task ArrowDown_on_the_trigger_opens_with_list_navigation()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new(), Layout.InputInside);

        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.TriggerPart).OnOpenRequest(ComboboxTestContext.Key("ArrowDown")));

        (bool open, EventReason reason) = Assert.Single(cut.Instance.OpenChanges);
        Assert.True(open);
        Assert.Equal(EventReason.ListNavigation, reason);
    }

    // AriaCombobox.tsx:1336-1338: the floating root's reference is the trigger while the input is inside the popup or there is
    // none, else the input. ComboboxTrigger.tsx:196-199: a press takes the reference for its own toggle, which the module
    // decides; the open puts the input back (useFloatingRootContext.ts:54-72), so the session never keeps the trigger.
    [Theory(DisplayName = "port: a trigger press takes the session's reference for the press only while the input is outside the popup")]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("Requirement", "CMB-PTR-02")]
    [Trait("Requirement", "CMB-POS-01")]
    [Trait("Requirement", "CMB-ARIA-15")]
    public async Task A_trigger_press_takes_the_reference_for_the_press_only(bool withInput)
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new(), withInput ? Layout.InputOutside : Layout.NoInput);
        string id = Trigger(cut).Id!;

        await cut.InvokeAsync(() => Trigger(cut).MouseDownAsync(new MouseEventArgs { Button = 0, Type = "mousedown" }));

        Assert.Contains("\"takesReference\":true", TriggerOptions(id), StringComparison.Ordinal);
        Assert.Equal(!withInput, LastSessionOptions().Contains("\"activeTriggerId\":\"" + id + "\"", StringComparison.Ordinal));
    }

    // AriaCombobox.tsx:1614-1622: the hidden input hands its focus to the trigger while the input is inside the popup, else to
    // the input, else to the trigger; the `form` module's control role moves it (FFI-FOC-05).
    [Theory(DisplayName = "port: the hidden control hands its focus to the input outside the popup, else to the trigger")]
    [InlineData("outside")]
    [InlineData("inside")]
    [InlineData("none")]
    [Trait("Requirement", "CMB-FOC-05")]
    public void The_hidden_control_hands_its_focus_to_the_input_else_to_the_trigger(string layout)
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new(), layout switch { "outside" => Layout.InputOutside, "inside" => Layout.InputInside, _ => Layout.NoInput });
        string expected = layout == "outside" ? cut.Find("input[role=combobox]").Id! : Trigger(cut).Id!;

        Assert.Contains("\"focusTarget\":\"" + expected + "\"", LastHiddenControlOptions(), StringComparison.Ordinal);
    }

    // ComboboxTrigger.tsx:107-122 (CMB-KEY-12; option (a), settled by the orchestrator 2026-11-11): the trigger runs the list's
    // typeahead while closed, single, not read-only and not disabled, over the root's labels (`labelsRef`, the derived labels
    // with `items`), and a match selects `valuesRef[index]` with the reason none.
    [Fact(DisplayName = "port: the trigger's typeahead-only list handle matches the derived labels, and a closed match selects the value with reason none")]
    [Trait("Requirement", "CMB-KEY-12")]
    public async Task The_triggers_typeahead_selects_the_matched_value()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Items"] = (IReadOnlyList<string>)["apple", "banana", "cherry"] }, Layout.InputInside);

        string options = TypeaheadOptions();
        Assert.Contains("\"typeaheadOnly\":true", options, StringComparison.Ordinal);
        Assert.Contains("\"trigger\":{}", options, StringComparison.Ordinal);
        Assert.Contains("\"labels\":[\"apple\",\"banana\",\"cherry\"]", options, StringComparison.Ordinal);

        await cut.InvokeAsync(() => TypeaheadTwin().OnListMatch($$"""{"index":1,"event":{{ComboboxTestContext.Key("b")}}}"""));

        (string? value, EventReason reason) = Assert.Single(cut.Instance.ValueChanges);
        Assert.Equal("banana", value);
        Assert.Equal(EventReason.None, reason);
        Assert.Empty(cut.Instance.OpenChanges);
    }

    // Issue 470: AriaCombobox.tsx derives the labels on every render, so a new itemToStringLabel relabels the filtered items
    // even when the filter keeps the same items in the same order (CMB-API-32, CMB-KEY-12; DP 10-467a (a) keeps them lazy).
    [Fact(DisplayName = "port: the trigger's typeahead follows a changed itemToStringLabel while the filtered items stay the same")]
    [Trait("Requirement", "CMB-API-32")]
    [Trait("Requirement", "CMB-KEY-12")]
    public async Task The_triggers_typeahead_follows_a_changed_itemToStringLabel()
    {
        IReadOnlyList<string> items = ["apple", "banana", "cherry"];
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Items"] = items, ["ItemToStringLabel"] = (Func<string, string>)(item => item) }, Layout.InputInside);
        Assert.Contains("\"labels\":[\"apple\",\"banana\",\"cherry\"]", TypeaheadOptions(), StringComparison.Ordinal);

        cut.Render(p => p.Add(x => x.RootParameters, new Dictionary<string, object?>
        {
            ["Items"] = items,
            ["ItemToStringLabel"] = (Func<string, string>)(item => item.ToUpperInvariant()),
        }));

        Assert.Equal(["APPLE", "BANANA", "CHERRY"], cut.Instance.Root!.Store.FilteredLabels);
        Assert.Contains("\"labels\":[\"APPLE\",\"BANANA\",\"CHERRY\"]", TypeaheadOptions(), StringComparison.Ordinal);

        await cut.InvokeAsync(() => TypeaheadTwin().OnListMatch($$"""{"index":2,"event":{{ComboboxTestContext.Key("c")}}}"""));

        (string? value, EventReason reason) = Assert.Single(cut.Instance.ValueChanges);
        Assert.Equal("cherry", value);
        Assert.Equal(EventReason.None, reason);
    }

    // ADR 04 Amendments 2026-12-24, "a letter behind the Escape that closes the popup around its input": the labels of a search that
    // the close keeps until the unmount are not those the closed trigger ends with.
    [Theory(DisplayName = "port: the trigger's typeahead says that its labels are still to come from the open of a searched list to its unmount")]
    [InlineData(null)]
    [InlineData("b")]
    [Trait("Requirement", "CMB-KEY-12")]
    public async Task The_triggers_typeahead_says_that_its_labels_are_still_to_come(string? controlledText)
    {
        BunitJSModuleInterop transitions = ReportFailureProbes.RecordTransitions(test.Context.JSInterop);
        Dictionary<string, object?> root = new() { ["Items"] = (IReadOnlyList<string>)["apple", "banana", "cherry"] };
        if (controlledText is not null)
        {
            root["InputValue"] = controlledText;
        }

        IRenderedComponent<ComboboxHarness> cut = Render(root, Layout.InputInside);
        Assert.DoesNotContain("\"awaited\":", TypeaheadOptions(), StringComparison.Ordinal);

        await test.SessionRequestAsync(cut, true, "trigger-press");
        cut.WaitForAssertion(() => Assert.Contains("\"awaited\":true", TypeaheadOptions(), StringComparison.Ordinal));
        Assert.DoesNotContain("\"labels\":[", TypeaheadOptions(), StringComparison.Ordinal);

        await test.TypeAsync(cut, "b");
        await test.SessionRequestAsync(cut, false, "escape-key", ComboboxTestContext.Key("Escape"));
        cut.WaitForAssertion(() => Assert.Contains("\"labels\":[\"banana\"]", TypeaheadOptions(), StringComparison.Ordinal));
        Assert.Contains("\"awaited\":true", TypeaheadOptions(), StringComparison.Ordinal);

        TransitionsTwin twin = await cut.InvokeAsync(() => TransitionsProbes.TwinWhere(transitions, json => json.Contains("\"reportOpenComplete\":true", StringComparison.Ordinal)));
        await cut.InvokeAsync(() => twin.ReportCompletion(false));
        cut.WaitForAssertion(() => Assert.DoesNotContain("\"awaited\":", TypeaheadOptions(), StringComparison.Ordinal));
        if (controlledText is null)
        {
            // Never the search's labels as if they were the closed list's.
            Assert.DoesNotContain(test.Snap(test.CompositeHandle, "update"), update => update.Arguments[0] is string json && json.Contains("\"labels\":[\"banana\"]}", StringComparison.Ordinal));
        }

        Assert.Contains(controlledText is null ? "\"labels\":[\"apple\",\"banana\",\"cherry\"]" : "\"labels\":[\"banana\"]", TypeaheadOptions(), StringComparison.Ordinal);
    }

    [Theory(DisplayName = "port: the trigger's typeahead is off while multiple, read-only or disabled")]
    [InlineData("Multiple")]
    [InlineData("ReadOnly")]
    [InlineData("Disabled")]
    [Trait("Requirement", "CMB-KEY-12")]
    public void The_triggers_typeahead_is_off_while_multiple_read_only_or_disabled(string flag)
    {
        Render(new() { ["Items"] = (IReadOnlyList<string>)["apple", "banana"], [flag] = true }, Layout.InputInside);

        // The handle is there, with no typeahead.
        string options = TypeaheadOptions();
        Assert.Contains("\"trigger\":{}", options, StringComparison.Ordinal);
        Assert.DoesNotContain("\"typeahead\":", options, StringComparison.Ordinal);
    }

    // ADR 04 Amendments 2026-12-24, "a submission waits for a letter that chooses on a closed ComboboxTrigger": on a busy circuit the render that
    // brings the value the application took comes a round trip after its callback, and the form posts the hidden input's.
    [Fact(DisplayName = "port: the letter that chooses on the closed trigger is answered once the hidden input has its value")]
    [Trait("Requirement", "CMB-KEY-12")]
    public async Task The_letter_that_chooses_is_answered_once_the_hidden_input_has_its_value()
    {
        IRenderedComponent<BusyScreen<string?>> screen = test.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.Value, "apple")
            .Add(x => x.ChildContent, screen => builder =>
            {
                builder.OpenComponent<ComboboxHarness>(0);
                builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
                {
                    ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
                    ["Value"] = screen.Value,
                    ["ValueChanged"] = screen.ValueChanged,
                });
                builder.AddComponentParameter(2, nameof(ComboboxHarness.InputInsidePopup), true);
                builder.AddComponentParameter(3, nameof(ComboboxHarness.Extra), (RenderFragment)(extra =>
                {
                    extra.OpenComponent<ComboboxTrigger>(0);
                    extra.CloseComponent();
                }));
                builder.CloseComponent();
            }));
        List<string?> answered = [];
        Task answer = Task.CompletedTask;

        await screen.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            answer = AnswerAsync();
            answered.Add(answer.IsCompleted ? "at once" : "later");
        });
        await answer;

        Assert.Equal(["later", "banana"], answered);

        async Task AnswerAsync()
        {
            await TypeaheadTwin().OnListMatch($$"""{"index":1,"event":{{ComboboxTestContext.Key("b")}}}""");
            // A single value reaches the hidden input through the form module.
            string sent = test.Snap(test.FormHandle, "update").Select(update => (string)update.Arguments[0]!).LastOrDefault(options => options.Contains("\"value\":", StringComparison.Ordinal)) ?? string.Empty;
            answered.Add(sent.Contains("\"value\":\"banana\"", StringComparison.Ordinal) ? "banana" : sent);
        }
    }

    // ADR 04 Amendments 2026-12-29, "a new search behind a choice on a closed list": the page takes the answer for the news that the
    // selected index it has is the current one.
    [Theory(DisplayName = "port: the letter that chooses on the closed trigger is answered once the page has the selected index")]
    [InlineData(false, 1)]
    [InlineData(true, 0)]
    [Trait("Requirement", "CMB-KEY-12")]
    [Trait("Coverage", "release-readiness")]
    public async Task The_letter_that_chooses_is_answered_once_the_page_has_the_selected_index(bool refuses, int expected)
    {
        IRenderedComponent<BusyScreen<string?>> screen = test.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.Value, "apple")
            .Add(x => x.Refuses, refuses)
            .Add(x => x.ChildContent, screen => builder =>
            {
                builder.OpenComponent<ComboboxHarness>(0);
                builder.AddComponentParameter(1, nameof(ComboboxHarness.RootParameters), new Dictionary<string, object?>
                {
                    ["Items"] = (IReadOnlyList<string>)["apple", "banana"],
                    ["DefaultInputValue"] = string.Empty,
                    ["Value"] = screen.Value,
                    ["ValueChanged"] = screen.ValueChanged,
                });
                builder.AddComponentParameter(2, nameof(ComboboxHarness.InputInsidePopup), true);
                builder.AddComponentParameter(3, nameof(ComboboxHarness.Extra), (RenderFragment)(extra =>
                {
                    extra.OpenComponent<ComboboxTrigger>(0);
                    extra.CloseComponent();
                }));
                builder.CloseComponent();
            }));
        List<string> answered = [];
        Task answer = Task.CompletedTask;

        await screen.Instance.WhileRendersAreHeldBackAsync(() => answer = AnswerAsync());
        await answer;

        Assert.Equal([$"\"selectedIndex\":{expected}"], answered);

        async Task AnswerAsync()
        {
            await TypeaheadTwin().OnListMatch($$"""{"index":1,"event":{{ComboboxTestContext.Key("b")}}}""");
            answered.Add(Regex.Match(TypeaheadOptions(), "\"selectedIndex\":[0-9]+").Value);
        }
    }

    [Theory(DisplayName = "port: the trigger names the root's hidden input to its module where the root names a form")]
    [InlineData(null, false)]
    [InlineData("elsewhere", true)]
    [Trait("Requirement", "CMB-KEY-12")]
    public void The_trigger_names_the_hidden_input_where_the_root_names_a_form(string? form, bool named)
    {
        Render(new() { ["Items"] = (IReadOnlyList<string>)["apple", "banana"], ["Form"] = form }, Layout.InputInside);

        JSRuntimeInvocation attach = test.Snap(test.Combobox, "attach").Last(attach => attach.Arguments[1] is string json && json.Contains("\"part\":\"trigger\"", StringComparison.Ordinal));
        Assert.Equal(named, ((string)attach.Arguments[1]!).Contains("\"submitFormElement\":0", StringComparison.Ordinal));
    }

    private static IElement Trigger(IRenderedComponent<ComboboxHarness> cut) => cut.Find("[data-testid=trigger]");

    private string TypeaheadOptions()
    {
        string last = string.Empty;
        foreach (JSRuntimeInvocation attach in test.Snap(test.Composite, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains("\"typeaheadOnly\":true", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        foreach (JSRuntimeInvocation update in test.Snap(test.CompositeHandle, "update"))
        {
            if (update.Arguments[0] is string json && json.Contains("\"typeaheadOnly\":true", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        return last;
    }

    private CompositeTwin TypeaheadTwin() =>
        ((DotNetObjectReference<CompositeTwin>)test.Snap(test.Composite, "attach").Last(attach => attach.Arguments[1] is string json && json.Contains("\"typeaheadOnly\":true", StringComparison.Ordinal)).Arguments[2]!).Value;

    private string LastHiddenControlOptions()
    {
        string last = string.Empty;
        foreach (JSRuntimeInvocation attach in test.Snap(test.Form, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains("\"reportAutofill\":true", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        foreach (JSRuntimeInvocation update in test.Snap(test.FormHandle, "update"))
        {
            if (update.Arguments[0] is string json && json.Contains("\"reportAutofill\":true", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        return last;
    }

    private string LastSessionOptions()
    {
        string last = string.Empty;
        foreach (JSRuntimeInvocation attach in test.Snap(test.Interactions, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains("\"session\":", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        foreach (JSRuntimeInvocation update in test.Snap(test.InteractionsHandle, "update"))
        {
            if (update.Arguments[0] is string json && json.Contains("\"session\":", StringComparison.Ordinal))
            {
                last = json;
            }
        }

        return last;
    }

    private string TriggerOptions(string id) =>
        (string)test.Snap(test.Interactions, "attach").Last(attach => attach.Arguments[1] is string json && json.Contains("\"triggerId\":\"" + id + "\"", StringComparison.Ordinal)).Arguments[1]!;

    private InteractionsTwin TriggerTwin(string id) =>
        ((DotNetObjectReference<InteractionsTwin>)test.Snap(test.Interactions, "attach").Last(attach => attach.Arguments[1] is string json && json.Contains("\"triggerId\":\"" + id + "\"", StringComparison.Ordinal)).Arguments[2]!).Value;

    private IRenderedComponent<ComboboxHarness> Render(Dictionary<string, object?> root, Layout layout, params (string Name, object? Value)[] trigger)
    {
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxTrigger>(0);
            builder.AddComponentParameter(1, "data-testid", "trigger");
            foreach ((string name, object? parameter) in trigger)
            {
                builder.AddComponentParameter(2, name, parameter);
            }

            builder.CloseComponent();
        }

        return test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, root)
            .Add(x => x.WithInput, layout != Layout.NoInput)
            .Add(x => x.InputInsidePopup, layout == Layout.InputInside)
            .Add(x => x.Extra, (RenderFragment)Extra));
    }

    private enum Layout
    {
        NoInput,
        InputOutside,
        InputInside,
    }
}
