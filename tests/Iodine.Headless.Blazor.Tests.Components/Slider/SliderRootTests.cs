using System.Globalization;
using System.Text.Json;
using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using static Iodine.Headless.Blazor.Tests.Components.SliderTestContext;

// The namespace is the project's root: a namespace named after the family would hide the parts' types.
namespace Iodine.Headless.Blazor.Tests.Components;

// SliderRoot.test.tsx, the [L2] rows (docs/components/slider.md): what C# renders, and the C# half of every request the
// `slider` module reports (ADR 06 §1: the module's reports are driven by hand). The keys, the pointer arithmetic and the
// positions are the module's, at L3 and L4.
/// <summary>The slider root: its element, its value and its requests.</summary>
public sealed class SliderRootTests : IDisposable
{
    private readonly SliderTestContext test = new();

    private BunitContext Context => test.Context;

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "throws a descriptive error when rendered outside <Slider.Root>")]
    [Trait("Requirement", "SLD-STR-01")]
    [Trait("Requirement", "SLD-EDGE-01")]
    public void Throws_a_descriptive_error_when_rendered_outside_Slider_Root()
    {
        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => Context.Render<SliderControl>());

        Assert.Equal("Iodine: `SliderRootContext` is missing. Slider parts must be placed within `<SliderRoot>`.", error.Message);
    }

    [Fact(DisplayName = "port: rejects a value of each triple")]
    [Trait("Requirement", "SLD-API-02")]
    public void Port_rejects_a_value_of_each_triple()
    {
        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() =>
            Context.Render<SliderRoot>(p => p.Add(x => x.Value, 10).Add(x => x.Values, new double[] { 10, 20 })));

        Assert.StartsWith("Iodine: `SliderRoot` received `Value` and `Values`.", error.Message, StringComparison.Ordinal);
        Assert.EndsWith("`OnValuesChange` for a list.", error.Message, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: no part renders touch-action or user-select")]
    [Trait("Requirement", "SLD-PTR-22")]
    public void No_part_renders_touch_action_or_user_select()
    {
        // The consumer styles the Control with them (the SHOULD of the row); the parts render an inline style of their own.
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 30).AddChildContent(Anatomy(Thumb())));

        Assert.NotEmpty(cut.FindAll("[style]"));
        Assert.All(cut.FindAll("[style]"), element =>
        {
            string style = element.GetAttribute("style")!;
            Assert.DoesNotContain("touch-action", style, StringComparison.Ordinal);
            Assert.DoesNotContain("user-select", style, StringComparison.Ordinal);
        });
    }

    [Fact(DisplayName = "sets the data-orientation attribute")]
    [Trait("Requirement", "SLD-DOM-01")]
    [Trait("Requirement", "SLD-DOM-02")]
    [Trait("Requirement", "SLD-ARIA-10")]
    public void Sets_the_data_orientation_attribute()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.Orientation, Blazor.Orientation.Vertical).AddChildContent(Anatomy()));

        IElement root = cut.Find("[role=group]");
        Assert.Equal("vertical", root.GetAttribute("data-orientation"));
        foreach (string part in new[] { "value", "control", "track", "indicator", "thumb" })
        {
            Assert.Equal("vertical", cut.Find($"[data-testid={part}]").GetAttribute("data-orientation"));
        }

        Assert.Null(root.GetAttribute("tabindex"));
        Assert.False(string.IsNullOrEmpty(root.Id));
    }

    [Fact(DisplayName = "should render data-disabled on all subcomponents")]
    [Trait("Requirement", "SLD-DOM-02")]
    [Trait("Requirement", "SLD-API-05")]
    [Trait("Requirement", "SLD-STA-05")]
    public void Should_render_data_disabled_on_all_subcomponents()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.Disabled, true)
            .AddChildContent(Fragments(Part<SliderLabel>(l => l.AddUnmatched("data-testid", "label")), Anatomy())));

        Assert.True(cut.Find("[role=group]").HasAttribute("data-disabled"));
        foreach (string part in new[] { "label", "value", "control", "track", "indicator", "thumb" })
        {
            Assert.True(cut.Find($"[data-testid={part}]").HasAttribute("data-disabled"), part);
        }

        Assert.True(Inputs(cut)[0].HasAttribute("disabled"));
        Assert.Null(Inputs(cut)[0].GetAttribute("aria-disabled"));
    }

    [Fact(DisplayName = "has the correct aria attributes")]
    [Trait("Requirement", "SLD-ARIA-01")]
    [Trait("Requirement", "SLD-ARIA-02")]
    [Trait("Requirement", "SLD-ARIA-03")]
    [Trait("Requirement", "SLD-ARIA-06")]
    [Trait("Requirement", "SLD-ARIA-07")]
    [Trait("Requirement", "SLD-API-14")]
    [Trait("Requirement", "SLD-DOM-14")]
    public void Has_the_correct_aria_attributes()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 30)
            .AddUnmatched("aria-labelledby", "a-label")
            .AddChildContent(Anatomy()));

        IElement root = cut.Find("[role=group]");
        IElement input = Inputs(cut)[0];
        Assert.Equal("a-label", root.GetAttribute("aria-labelledby"));
        Assert.Equal("INPUT", input.TagName);
        Assert.Null(input.GetAttribute("role"));
        Assert.Null(input.GetAttribute("aria-hidden"));
        Assert.Equal("range", input.GetAttribute("type"));
        Assert.Equal("30", input.GetAttribute("aria-valuenow"));
        Assert.Equal("horizontal", input.GetAttribute("aria-orientation"));
        Assert.Equal("1", input.GetAttribute("step"));
        Assert.Equal("a-label", input.GetAttribute("aria-labelledby"));
        Assert.Null(cut.Find("[data-testid=thumb]").GetAttribute("role"));
    }

    [Fact(DisplayName = "sets the max attribute on the input")]
    [Trait("Requirement", "SLD-API-06")]
    [Trait("Requirement", "SLD-DOM-14")]
    public void Sets_the_max_attribute_on_the_input()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 150).Add(x => x.Step, 100).Add(x => x.Max, 750).AddChildContent(Anatomy()));

        Assert.Equal("750", Inputs(cut)[0].GetAttribute("max"));
    }

    [Fact(DisplayName = "sets the min attribute on the input")]
    [Trait("Requirement", "SLD-API-06")]
    [Trait("Requirement", "SLD-DOM-14")]
    public void Sets_the_min_attribute_on_the_input()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 150).Add(x => x.Step, 100).Add(x => x.Min, 150).AddChildContent(Anatomy()));

        Assert.Equal("150", Inputs(cut)[0].GetAttribute("min"));
    }

    [Fact(DisplayName = "sets the `aria-orientation` attribute")]
    [Trait("Requirement", "SLD-ARIA-03")]
    [Trait("Requirement", "SLD-API-08")]
    public void Sets_the_aria_orientation_attribute()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.Orientation, Blazor.Orientation.Vertical).AddChildContent(Anatomy()));

        Assert.Equal("vertical", Inputs(cut)[0].GetAttribute("aria-orientation"));
    }

    // SLD-I18N-03, SLD-EDGE-16: `writing-mode` only, never `appearance`.
    [Fact(DisplayName = "port: does not set the orientation via appearance for WebKit browsers")]
    [Trait("Requirement", "SLD-EDGE-16")]
    [Trait("Requirement", "SLD-I18N-03")]
    public void Port_does_not_set_the_orientation_via_appearance()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.Orientation, Blazor.Orientation.Vertical).AddChildContent(Anatomy()));

        string style = Inputs(cut)[0].GetAttribute("style")!;
        Assert.Contains("writing-mode: vertical-lr", style, StringComparison.Ordinal);
        Assert.DoesNotContain("appearance", style, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "should set default aria-valuetext on range slider thumbs")]
    [Trait("Requirement", "SLD-ARIA-04")]
    public void Should_set_default_aria_valuetext_on_range_slider_thumbs()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValues, new double[] { 44, 50 })
            .Add(x => x.Culture, EnUs)
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));

        Assert.Equal("44 start range", Inputs(cut)[0].GetAttribute("aria-valuetext"));
        Assert.Equal("50 end range", Inputs(cut)[1].GetAttribute("aria-valuetext"));
    }

    // SLD-API-09, SLD-I18N-02; ADR 08 Amendments 2026-11-18 (decision 10): Base UI's USD_NUMBER_FORMAT becomes `C2` under en-US.
    [Fact(DisplayName = "port: formats the value")]
    [Trait("Requirement", "SLD-API-09")]
    [Trait("Requirement", "SLD-ARIA-04")]
    [Trait("Requirement", "SLD-DOM-18")]
    public void Port_formats_the_value()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 50)
            .Add(x => x.Format, "C2")
            .Add(x => x.Culture, EnUs)
            .AddChildContent(Anatomy()));

        Assert.Equal("$50.00", cut.Find("[data-testid=value]").TextContent);
        Assert.Equal("$50.00", Inputs(cut)[0].GetAttribute("aria-valuetext"));
    }

    [Fact(DisplayName = "port: formats range values")]
    [Trait("Requirement", "SLD-API-09")]
    [Trait("Requirement", "SLD-DOM-18")]
    public void Port_formats_range_values()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValues, new double[] { 1234.5, 5678.9 })
            .Add(x => x.Max, 10000)
            .Add(x => x.Culture, EnUs)
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));

        Assert.Equal("1,234.5 – 5,678.9", cut.Find("[data-testid=value]").TextContent);
        Assert.Equal("1,234.5 start range", Inputs(cut)[0].GetAttribute("aria-valuetext"));
    }

    // SLD-I18N-02: Base UI's `de-DE` with two fraction digits becomes `N2` under de-DE.
    [Fact(DisplayName = "port: sets the locale when formatting a single value")]
    [Trait("Requirement", "SLD-I18N-02")]
    public void Port_sets_the_locale_when_formatting_a_single_value()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 70.51)
            .Add(x => x.Format, "N2")
            .Add(x => x.Culture, CultureInfo.GetCultureInfo("de-DE"))
            .AddChildContent(Anatomy()));

        Assert.Equal("70,51", cut.Find("[data-testid=value]").TextContent);
    }

    // SLD-API-09; ADR 08 Amendments 2026-11-18: no Format is grouping and at most three fraction digits, and no aria-valuetext.
    [Fact(DisplayName = "port: formats with grouping and three fraction digits without a format")]
    [Trait("Requirement", "SLD-API-09")]
    [Trait("Requirement", "SLD-ARIA-04")]
    public void Port_formats_with_grouping_and_three_fraction_digits_without_a_format()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 1234.56789)
            .Add(x => x.Max, 10000)
            .Add(x => x.Culture, EnUs)
            .AddChildContent(Anatomy()));

        Assert.Equal("1,234.568", cut.Find("[data-testid=value]").TextContent);
        Assert.False(Inputs(cut)[0].HasAttribute("aria-valuetext"));
    }

    [Fact(DisplayName = "recomputes the thumb aria text when the format option changes")]
    [Trait("Requirement", "SLD-EDGE-17")]
    [Trait("Requirement", "SLD-ARIA-04")]
    public void Recomputes_the_thumb_aria_text_when_the_format_option_changes()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 50).Add(x => x.Format, "N0").Add(x => x.Culture, EnUs).AddChildContent(Anatomy()));
        Assert.Equal("50", Inputs(cut)[0].GetAttribute("aria-valuetext"));

        cut.Render(p => p.Add(x => x.DefaultValue, 50).Add(x => x.Format, "P0").Add(x => x.Culture, EnUs).AddChildContent(Anatomy()));

        Assert.Equal("5,000%", Inputs(cut)[0].GetAttribute("aria-valuetext"));
    }

    // F6 of the slider audit (2026-12-01): Base UI's "should not break when initial value is out of range" drags a controlled
    // range from its out-of-range value; it runs at L4 (slider.root.spec.ts). This title is the static clamp only.
    [Fact(DisplayName = "port: displays an out-of-range controlled value clamped to the bounds")]
    [Trait("Requirement", "SLD-EDGE-04")]
    [Trait("Requirement", "SLD-STA-03")]
    [Trait("Coverage", "audit-slider-F6")]
    public void Port_displays_an_out_of_range_controlled_value_clamped_to_the_bounds()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.Value, 150).AddChildContent(Anatomy()));

        Assert.Equal("100", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal("100", Inputs(cut)[0].GetAttribute("value"));
    }

    [Fact(DisplayName = "clamps range values that fall outside the min and max bounds")]
    [Trait("Requirement", "SLD-EDGE-04")]
    [Trait("Requirement", "SLD-STA-03")]
    public void Clamps_range_values_that_fall_outside_the_min_and_max_bounds()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.Values, new double[] { 120, -20 })
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));

        Assert.Equal("0", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal("100", Inputs(cut)[1].GetAttribute("aria-valuenow"));
    }

    // Issue 550: the module sends its last request again when the connection took it or the answer to its call; the request is
    // made once, and one older than a request made is not made either.
    [Fact(DisplayName = "port: a request the module sends again is made once")]
    [Trait("Requirement", "SLD-EVT-01")]
    public async Task A_request_the_module_sends_again_is_made_once()
    {
        List<double> changes = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 10)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) => changes.Add(e.Value))
            .AddChildContent(Anatomy()));
        Iodine.Headless.Blazor.Interop.SliderTwin twin = test.SliderTwin();

        foreach ((double value, int revision) in new[] { (11.0, 1), (12.0, 2), (12.0, 2), (11.0, 1), (13.0, 3) })
        {
            string json = $$"""{"reason":"keyboard","activeThumbIndex":0,"values":[{{value}}],"event":{{SliderTestContext.KeyJson()}},"revision":{{revision}},"baseRevision":0}""";
            await cut.InvokeAsync(() => twin.OnValueRequest(json));
        }

        cut.WaitForAssertion(() => Assert.Equal([11.0, 12.0, 13.0], changes));
    }

    [Fact(DisplayName = "should call handlers")]
    [Trait("Requirement", "SLD-EVT-01")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "SLD-EVT-11")]
    [Trait("Requirement", "SLD-API-03")]
    [Trait("Requirement", "SLD-API-04")]
    public async Task Should_call_handlers()
    {
        List<ValueChangeEventArgs<double>> changes = [];
        List<ValueCommittedEventArgs<double>> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 10)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) => changes.Add(e))
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> e) => commits.Add(e))
            .AddChildContent(Anatomy()));

        await test.RequestAsync(cut, "keyboard", 0, [11]);

        ValueChangeEventArgs<double> change = Assert.Single(changes);
        Assert.Equal(11, change.Value);
        Assert.Equal(EventReason.Keyboard, change.Details.Reason);
        Assert.Equal(0, Assert.IsType<SliderChangeEventDetails>(change.Details).ActiveThumbIndex);
        Assert.Equal("keydown", change.Details.Event.Type);
        ValueCommittedEventArgs<double> commit = Assert.Single(commits);
        Assert.Equal(11, commit.Value);
        Assert.Equal(EventReason.Keyboard, commit.Details.Reason);
        Assert.Equal("11", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal("11", cut.Find("[data-testid=value]").TextContent);
    }

    [Fact(DisplayName = "provides the change reason for input events")]
    [Trait("Requirement", "SLD-EVT-02")]
    [Trait("Requirement", "SLD-EVT-11")]
    public async Task Provides_the_change_reason_for_input_events()
    {
        List<ValueChangeEventArgs<IReadOnlyList<double>>> changes = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValues, new double[] { 20, 50 })
            .Add(x => x.OnValuesChange, (ValueChangeEventArgs<IReadOnlyList<double>> e) => changes.Add(e))
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));

        await test.RequestAsync(cut, "input-change", 1, [20, 60]);

        ValueChangeEventArgs<IReadOnlyList<double>> change = Assert.Single(changes);
        Assert.Equal([20, 60], change.Value);
        Assert.Equal(EventReason.InputChange, change.Details.Reason);
        Assert.Equal(1, ((SliderChangeEventDetails)change.Details).ActiveThumbIndex);
    }

    [Fact(DisplayName = "should update aria-valuenow")]
    [Trait("Requirement", "SLD-ARIA-02")]
    [Trait("Requirement", "SLD-DOM-16")]
    [Trait("Requirement", "SLD-STA-10")]
    [Trait("Requirement", "SLD-API-01")]
    public async Task Should_update_aria_valuenow()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.AddChildContent(Anatomy()));
        Assert.Equal("0", Inputs(cut)[0].GetAttribute("aria-valuenow"));

        await test.RequestAsync(cut, "input-change", 0, [51]);

        Assert.Equal("51", Inputs(cut)[0].GetAttribute("aria-valuenow"));
    }

    // F6: Base UI's "does not commit a canceled change" presses a key in the browser (L4, slider.root.spec.ts); this title is
    // C#'s half, the request and its rollback.
    [Fact(DisplayName = "port: a canceled keyboard request commits nothing and rolls the module back")]
    [Trait("Requirement", "SLD-EVT-03")]
    [Trait("Requirement", "SLD-FRM-16")]
    [Trait("Coverage", "audit-slider-F6")]
    public async Task Port_a_canceled_keyboard_request_commits_nothing_and_rolls_the_module_back()
    {
        int commits = 0;
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 50)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) => e.Details.Cancel())
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> _) => commits++)
            .AddChildContent(Anatomy()));

        int revision = await test.RequestAsync(cut, "keyboard", 0, [51]);

        Assert.Equal(0, commits);
        Assert.Equal("50", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        JsonElement options = test.LastOptions;
        Assert.True(options.GetProperty("rollback").GetBoolean());
        Assert.Equal(revision, options.GetProperty("revision").GetInt32());
        Assert.Equal(50, options.GetProperty("values")[0].GetDouble());
    }

    // ADR 04 Amendments 2026-11-18 (the revision rule): a controlled value the consumer does not change rolls the module back.
    [Fact(DisplayName = "port: a controlled value the consumer keeps rolls the module back")]
    [Trait("Requirement", "SLD-STA-11")]
    [Trait("Requirement", "SLD-EVT-03")]
    public async Task Port_a_controlled_value_the_consumer_keeps_rolls_the_module_back()
    {
        int changes = 0;
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.Value, 50)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> _) => changes++)
            .AddChildContent(Anatomy()));

        int revision = await test.RequestAsync(cut, "keyboard", 0, [51]);

        Assert.Equal(1, changes);
        Assert.Equal("50", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.True(test.LastOptions.GetProperty("rollback").GetBoolean());
        Assert.Equal(revision, test.LastOptions.GetProperty("revision").GetInt32());
    }

    [Fact(DisplayName = "port: an applied request is answered with its revision and no rollback")]
    [Trait("Requirement", "SLD-STA-10")]
    public async Task Port_an_applied_request_is_answered_with_its_revision_and_no_rollback()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 50).AddChildContent(Anatomy()));

        int revision = await test.RequestAsync(cut, "keyboard", 0, [51]);

        JsonElement options = test.LastOptions;
        Assert.False(options.GetProperty("rollback").GetBoolean());
        Assert.Equal(revision, options.GetProperty("revision").GetInt32());
        Assert.Equal(51, options.GetProperty("values")[0].GetDouble());
    }

    // F1 of the slider audit (2026-12-01): on Server the module computes the next key on the optimistic value of one C# has
    // not answered yet. Base UI computes both keys from 25, so a consumer that cancels 26 sees 26 twice and the value stays
    // 25; a 27 computed on the refused 26 is dropped with no callback, and the update tells the module so.
    [Fact(DisplayName = "port: a request computed on a value C# refused is dropped without a callback")]
    [Trait("Requirement", "SLD-EVT-03")]
    [Trait("Requirement", "SLD-PTR-10")]
    public async Task Port_a_request_computed_on_a_value_csharp_refused_is_dropped_without_a_callback()
    {
        List<double> changes = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 25)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) =>
            {
                changes.Add(e.Value);
                if (e.Value == 26)
                {
                    e.Details.Cancel();
                }
            })
            .AddChildContent(Anatomy()));

        await test.RequestAsync(cut, "keyboard", 0, [26], baseRevision: 0);
        int dropped = await test.RequestAsync(cut, "keyboard", 0, [27], baseRevision: 0);

        Assert.Equal([26], changes);
        Assert.Equal("25", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        JsonElement options = test.LastOptions;
        Assert.Equal(dropped, options.GetProperty("revision").GetInt32());
        Assert.False(options.GetProperty("rollback").GetBoolean());
        Assert.True(options.GetProperty("stale").GetBoolean());
        Assert.Equal(25, options.GetProperty("values")[0].GetDouble());
    }

    [Fact(DisplayName = "port: a request computed after the module applied the rollback is handled")]
    [Trait("Requirement", "SLD-EVT-03")]
    [Trait("Coverage", "audit-slider-F1")]
    public async Task Port_a_request_computed_after_the_module_applied_the_rollback_is_handled()
    {
        List<double> changes = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 25)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) =>
            {
                changes.Add(e.Value);
                if (e.Value == 26)
                {
                    e.Details.Cancel();
                }
            })
            .AddChildContent(Anatomy()));

        int refused = await test.RequestAsync(cut, "keyboard", 0, [26], baseRevision: 0);
        await test.RequestAsync(cut, "keyboard", 0, [24], baseRevision: refused);

        Assert.Equal([26, 24], changes);
        Assert.Equal("24", Inputs(cut)[0].GetAttribute("aria-valuenow"));
    }

    // F3 of the slider audit: on Server a move or a release the module sent before the disabling render reached it arrives
    // after C# disabled the slider. Base UI's disable effect stops listening, so no change and no commit follow a disable.
    [Fact(DisplayName = "port: a request and a release that reach C# after the slider was disabled change and commit nothing")]
    [Trait("Requirement", "SLD-PTR-17")]
    [Trait("Requirement", "SLD-EDGE-15")]
    public async Task Port_a_request_and_a_release_that_reach_csharp_after_the_slider_was_disabled_change_and_commit_nothing()
    {
        List<double> changes = [];
        List<double> commits = [];
        RenderFragment anatomy = Anatomy();
        void Parameters(ComponentParameterCollectionBuilder<SliderRoot> p, bool disabled) => p
            .Add(x => x.DefaultValue, 0)
            .Add(x => x.Disabled, disabled)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) => changes.Add(e.Value))
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> e) => commits.Add(e.Value))
            .AddChildContent(anatomy);
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => Parameters(p, disabled: false));
        await test.GestureAsync(cut, active: true, dragging: true);
        await test.RequestAsync(cut, "track-press", 0, [21]);

        cut.Render(p => Parameters(p, disabled: true));
        int dropped = await test.RequestAsync(cut, "drag", 0, [30], baseRevision: 1);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal([21], changes);
        Assert.Empty(commits);
        Assert.Equal("21", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Contains(test.SliderUpdates, json =>
        {
            JsonElement update = JsonDocument.Parse(json).RootElement;
            return update.GetProperty("rollback").GetBoolean() && update.GetProperty("revision").GetInt32() == dropped && update.GetProperty("values")[0].GetDouble() == 21;
        });
    }

    // F7 of the slider audit: Base UI's release commits the last value of the pointer interaction
    // (`currentInteractionValueRef`, set only by `setValueFromPointer`), with the reason of the last applied change.
    [Fact(DisplayName = "port: a key pressed during a pointer gesture leaves the release to commit the last pointer value")]
    [Trait("Requirement", "SLD-PTR-11")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "SLD-STA-23")]
    public async Task Port_a_key_pressed_during_a_pointer_gesture_leaves_the_release_to_commit_the_last_pointer_value()
    {
        List<string> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 0)
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> e) => commits.Add($"{e.Value}:{e.Details.Reason.ToLiteral()}"))
            .AddChildContent(Anatomy()));

        await test.GestureAsync(cut, active: true, dragging: true);
        await test.RequestAsync(cut, "drag", 0, [20]);
        await test.RequestAsync(cut, "keyboard", 0, [21]);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal(["21:keyboard", "20:keyboard"], commits);
    }

    // F8 of the slider audit: on WebAssembly the `press` decision runs the Control's consumer onpointerdown inside the
    // dispatch, and Blazor's own dispatch of that event is skipped. A listener between the Control and the document that stops
    // the event keeps Blazor from dispatching it at all; the next pointerdown Blazor dispatches is another event and runs the
    // consumer's handler.
    [Fact(DisplayName = "port: a decided press that Blazor never dispatched does not swallow the next pointerdown")]
    [Trait("Requirement", "SLD-API-28")]
    [Trait("Requirement", "SLD-EVT-09")]
    public async Task Port_a_decided_press_that_Blazor_never_dispatched_does_not_swallow_the_next_pointerdown()
    {
        List<long> buttons = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 0).AddChildContent(
            Part<SliderControl>(c => c
                .AddUnmatched("data-testid", "control")
                .AddUnmatched("onpointerdown", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.PointerEventArgs>(this, e => buttons.Add(e.Button)))
                .AddChildContent(Thumb()))));
        Assert.True(test.LastOptions.GetProperty("pressHandler").GetBoolean());

        await cut.InvokeAsync(() => test.SliderTwin().Decide(Iodine.Headless.Blazor.Interop.SliderTwin.PressPoint, PointerJson()));
        await cut.Find("[data-testid=control]").PointerDownAsync(new Microsoft.AspNetCore.Components.Web.PointerEventArgs { Type = "pointerdown", Button = 2, PointerType = "mouse" });

        Assert.Equal([0L, 2L], buttons);
    }

    // F8 of the slider audit: on WebAssembly the module hands the press over through the twin's [JSInvokable] method just
    // before it asks the `press` point (invoked by name here, as the module does), so the Control's consumer onpointerdown
    // receives the coordinates, the button and the pointer; Blazor's own dispatch of the same press is then skipped.
    [Fact(DisplayName = "port: the press decision gives the Control's consumer onpointerdown the press the module handed over")]
    [Trait("Requirement", "SLD-API-28")]
    [Trait("Requirement", "SLD-EVT-09")]
    public async Task Port_the_press_decision_gives_the_Controls_consumer_onpointerdown_the_press_the_module_handed_over()
    {
        List<string> downs = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.Add(x => x.DefaultValue, 0).AddChildContent(
            Part<SliderControl>(c => c
                .AddUnmatched("data-testid", "control")
                .AddUnmatched("onpointerdown", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.PointerEventArgs>(this, e =>
                    downs.Add(string.Create(CultureInfo.InvariantCulture, $"{e.ClientX}:{e.ClientY}:{e.Button}:{e.PointerId}:{e.IsPrimary}"))))
                .AddChildContent(Thumb()))));
        object twin = test.SliderTwin();
        const string press = """{"detail":0,"screenX":110,"screenY":220,"clientX":68.5,"clientY":58,"offsetX":60,"offsetY":5,"pageX":68.5,"pageY":58,"movementX":0,"movementY":0,"button":0,"pointerId":7,"width":1,"height":1,"pressure":0.5,"tiltX":0,"tiltY":0,"isPrimary":true}""";

        await cut.InvokeAsync(() =>
        {
            twin.GetType().GetMethod("OnPressHandover")!.Invoke(twin, [press]);
            test.SliderTwin().Decide(Iodine.Headless.Blazor.Interop.SliderTwin.PressPoint, PointerJson());
        });
        await cut.Find("[data-testid=control]").PointerDownAsync(new Microsoft.AspNetCore.Components.Web.PointerEventArgs
        {
            Type = "pointerdown",
            ClientX = 68.5,
            ClientY = 58,
            Button = 0,
            PointerId = 7,
            PointerType = "mouse",
            IsPrimary = true,
        });

        Assert.Equal(["68.5:58:0:7:True"], downs);
    }

    // The rest of ADR 05 Amendments 2026-12-01 (2026-12-29): Base UI calls these handlers and goes on (SliderRoot.tsx:193-247,
    // SliderThumb.tsx:351-366), so work that takes a second, or never ends, holds no later request.
    [Theory(DisplayName = "port: a step behind one whose callback still runs is made")]
    [InlineData("OnValueChange")]
    [InlineData("OnValueCommitted")]
    [InlineData("onfocus")]
    [InlineData("onblur")]
    [InlineData("onkeydown")]
    [InlineData("Validate")]
    [Trait("Requirement", "SLD-EVT-01")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task Port_a_step_behind_one_whose_callback_still_runs_is_made(string slow)
    {
        TaskCompletionSource work = new();
        List<string> log = [];
        Task Slow(string name) => name == slow ? work.Task : Task.CompletedTask;
        IRenderedComponent<FieldRoot> cut = Context.Render<FieldRoot>(p => p
            .Add(x => x.ValidationMode, ValidationMode.OnBlur)
            .Add(x => x.Validate, async _ =>
            {
                await Slow("Validate");
                return null;
            })
            .AddChildContent(Part<SliderRoot>(r => r
                .Add(x => x.DefaultValue, 5)
                .Add(x => x.OnValueChange, EventCallback.Factory.Create<ValueChangeEventArgs<double>>(this, args =>
                {
                    log.Add($"change {args.Value}");
                    return Slow("OnValueChange");
                }))
                .Add(x => x.OnValueCommitted, EventCallback.Factory.Create<ValueCommittedEventArgs<double>>(this, args =>
                {
                    log.Add($"save {args.Value}");
                    return Slow("OnValueCommitted");
                }))
                .AddChildContent(Part<SliderControl>(c => c.AddChildContent(Thumb(null, t => t
                    .AddUnmatched("onfocus", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.FocusEventArgs>(this, () => Slow("onfocus")))
                    .AddUnmatched("onblur", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.FocusEventArgs>(this, () => Slow("onblur")))
                    .AddUnmatched("onkeydown", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.KeyboardEventArgs>(this, () => Slow("onkeydown"))))))))));

        await test.FocusAsync(cut, 0, focused: true);
        await test.RequestAsync(cut, "keyboard", 0, [6]);
        await cut.InvokeAsync(() => test.SliderTwin().OnKeyDown($$"""{"index":0,"event":{{KeyJson()}}}"""));
        await test.FocusAsync(cut, 0, focused: false);
        await test.RequestAsync(cut, "keyboard", 0, [7]);

        Assert.Equal(["change 6", "save 6", "change 7", "save 7"], log);
        Assert.Equal("7", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal((7, 2), (test.LastOptions.GetProperty("values")[0].GetDouble(), test.LastOptions.GetProperty("revision").GetInt32()));
        await cut.InvokeAsync(work.SetResult);
    }

    [Theory(DisplayName = "port: a list's step behind one whose callback still runs is made")]
    [InlineData("OnValuesChange")]
    [InlineData("OnValuesCommitted")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task Port_a_lists_step_behind_one_whose_callback_still_runs_is_made(string slow)
    {
        TaskCompletionSource work = new();
        List<string> log = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValues, new double[] { 20, 50 })
            .Add(x => x.OnValuesChange, (ValueChangeEventArgs<IReadOnlyList<double>> args) =>
            {
                log.Add($"change {string.Join('-', args.Value)}");
                return slow == "OnValuesChange" ? work.Task : Task.CompletedTask;
            })
            .Add(x => x.OnValuesCommitted, (ValueCommittedEventArgs<IReadOnlyList<double>> args) =>
            {
                log.Add($"save {string.Join('-', args.Value)}");
                return slow == "OnValuesCommitted" ? work.Task : Task.CompletedTask;
            })
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));

        await test.RequestAsync(cut, "keyboard", 0, [21, 50]);
        await test.RequestAsync(cut, "keyboard", 0, [22, 50]);

        Assert.Equal(["change 21-50", "save 21-50", "change 22-50", "save 22-50"], log);
        await cut.InvokeAsync(work.SetResult);
    }

    [Fact(DisplayName = "port: a Cancel() before the first await of an asynchronous OnValueChange stops a slider's step, one behind it does not")]
    [Trait("Requirement", "SLD-EVT-03")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task Port_a_Cancel_before_the_first_await_of_an_asynchronous_OnValueChange_stops_a_sliders_step()
    {
        TaskCompletionSource work = new();
        List<string> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.OnValueChange, async (ValueChangeEventArgs<double> args) =>
            {
                if (args.Value == 6)
                {
                    args.Details.Cancel();
                }

                await work.Task;
                args.Details.Cancel();
            })
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> args) => commits.Add($"{args.Value}"))
            .AddChildContent(Anatomy()));

        await test.RequestAsync(cut, "keyboard", 0, [6]);
        Assert.Equal("5", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        await test.RequestAsync(cut, "keyboard", 0, [7]);
        await cut.InvokeAsync(work.SetResult);

        Assert.Equal("7", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal(["7"], commits);
    }

    [Theory(DisplayName = "port: the failure of a slider's callback reaches its error boundary, before its first await and behind it")]
    [InlineData("OnValueChange", false)]
    [InlineData("OnValueChange", true)]
    [InlineData("OnValueCommitted", false)]
    [InlineData("OnValueCommitted", true)]
    [InlineData("onblur", false)]
    [InlineData("onblur", true)]
    [Trait("Requirement", "SLD-EVT-01")]
    [Trait("Requirement", "ADR16-8")]
    [Trait("Coverage", "release-readiness")]
    public async Task Port_the_failure_of_a_sliders_callback_reaches_its_error_boundary(string failing, bool behind)
    {
        Task Run(string name) => name != failing ? Task.CompletedTask
            : behind ? ReportFailureProbes.FailAfterAwait("The callback failed on purpose.")
            : throw new InvalidOperationException("The callback failed on purpose.");
        IRenderedComponent<RecordingErrorBoundary> cut = Context.Render<RecordingErrorBoundary>(b => b.AddChildContent<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> _) => Run("OnValueChange"))
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> _) => Run("OnValueCommitted"))
            .AddChildContent(Part<SliderControl>(c => c.AddChildContent(Thumb(null, t => t
                .AddUnmatched("onblur", EventCallback.Factory.Create<Microsoft.AspNetCore.Components.Web.FocusEventArgs>(this, () => Run("onblur")))))))));

        await test.RequestAsync(cut, "keyboard", 0, [6]);
        if (failing == "onblur")
        {
            await test.FocusAsync(cut, 0, focused: false);
        }

        cut.WaitForAssertion(() => Assert.Equal("The callback failed on purpose.", Assert.Single(cut.Instance.Errors).Message), TimeSpan.FromSeconds(5));
    }

    [Fact(DisplayName = "positions the thumb when the controlled value changes externally")]
    [Trait("Requirement", "SLD-STA-11")]
    [Trait("Requirement", "SLD-EVT-07")]
    public void Positions_the_thumb_when_the_controlled_value_changes_externally()
    {
        int changes = 0;
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.Value, 20)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> _) => changes++)
            .AddChildContent(Anatomy()));

        cut.Render(p => p.Add(x => x.Value, 60).Add(x => x.OnValueChange, (ValueChangeEventArgs<double> _) => changes++).AddChildContent(Anatomy()));

        Assert.Equal("60", Inputs(cut)[0].GetAttribute("aria-valuenow"));
        Assert.Equal(60, test.LastOptions.GetProperty("values")[0].GetDouble());
        Assert.Equal(0, changes);
    }

    [Fact(DisplayName = "is called even if the range did not change")]
    [Trait("Requirement", "SLD-EVT-10")]
    [Trait("Requirement", "SLD-STA-09")]
    public async Task Is_called_even_if_the_range_did_not_change()
    {
        double[] consumer = [50, 20];
        List<IReadOnlyList<double>> changes = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.Values, consumer)
            .Add(x => x.OnValuesChange, (ValueChangeEventArgs<IReadOnlyList<double>> e) => changes.Add(e.Value))
            .AddChildContent(Anatomy(Thumb(0), Thumb(1))));
        Assert.True(test.LastOptions.GetProperty("rawDiffers").GetBoolean());

        await test.RequestAsync(cut, "input-change", 0, [20, 50]);

        IReadOnlyList<double> change = Assert.Single(changes);
        Assert.Equal([20, 50], change);
        Assert.NotSame(consumer, change);
    }

    // F6: Base UI's "should fire only when the value changes" moves the pointer twice to one position (L4); this title is
    // C#'s equality guard on a request equal to the raw value.
    [Fact(DisplayName = "port: a request equal to the value is dropped without a callback")]
    [Trait("Requirement", "SLD-STA-09")]
    [Trait("Requirement", "SLD-EVT-06")]
    [Trait("Coverage", "audit-slider-F6")]
    public async Task Port_a_request_equal_to_the_value_is_dropped_without_a_callback()
    {
        int changes = 0;
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 30)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> _) => changes++)
            .AddChildContent(Anatomy()));

        await test.RequestAsync(cut, "input-change", 0, [30]);

        Assert.Equal(0, changes);
    }

    // F6: Base UI's title of that name releases the pointer elsewhere in the browser (L4); this title is C#'s commit of the
    // last applied request at the gesture's end.
    [Fact(DisplayName = "port: the end of a gesture commits the value of its last applied request with its reason")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "SLD-EVT-12")]
    [Trait("Requirement", "SLD-STA-23")]
    [Trait("Coverage", "audit-slider-F6")]
    public async Task Port_the_end_of_a_gesture_commits_the_value_of_its_last_applied_request_with_its_reason()
    {
        List<string> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 0)
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> e) => commits.Add($"{e.Value}:{e.Details.Reason.ToLiteral()}"))
            .AddChildContent(Anatomy()));

        await test.GestureAsync(cut, active: true, dragging: true);
        await test.RequestAsync(cut, "track-press", 0, [10]);
        await test.RequestAsync(cut, "drag", 0, [20]);
        Assert.Empty(commits);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal(["20:drag"], commits);
    }

    // F6: Base UI's title of that name drags in the browser (L4); this title is C#'s half.
    [Fact(DisplayName = "port: the end of a gesture commits the last applied value when a later request is canceled")]
    [Trait("Requirement", "SLD-EVT-12")]
    [Trait("Requirement", "SLD-EVT-03")]
    [Trait("Coverage", "audit-slider-F6")]
    public async Task Port_the_end_of_a_gesture_commits_the_last_applied_value_when_a_later_request_is_canceled()
    {
        List<double> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 0)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double> e) =>
            {
                if (e.Value > 30)
                {
                    e.Details.Cancel();
                }
            })
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> e) => commits.Add(e.Value))
            .AddChildContent(Anatomy()));

        await test.GestureAsync(cut, active: true, dragging: true);
        await test.RequestAsync(cut, "drag", 0, [20]);
        await test.RequestAsync(cut, "drag", 0, [40]);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal([20], commits);
        Assert.Equal("20", Inputs(cut)[0].GetAttribute("aria-valuenow"));
    }

    // F6: Base UI's title of that name presses the thumb in the browser (L4); this title is C#'s half.
    [Fact(DisplayName = "port: a gesture with no applied request commits nothing")]
    [Trait("Requirement", "SLD-EVT-05")]
    [Trait("Requirement", "SLD-PTR-05")]
    [Trait("Coverage", "audit-slider-F6")]
    public async Task Port_a_gesture_with_no_applied_request_commits_nothing()
    {
        int commits = 0;
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 30)
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double> _) => commits++)
            .AddChildContent(Anatomy()));

        await test.GestureAsync(cut, active: true, dragging: true);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal(0, commits);
    }

    // SLD-STA-08: data-dragging is C#'s, rendered from the gesture report.
    [Fact(DisplayName = "port: renders data-dragging from the gesture report")]
    [Trait("Requirement", "SLD-STA-08")]
    [Trait("Requirement", "SLD-DOM-02")]
    public async Task Port_renders_data_dragging_from_the_gesture_report()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p.AddChildContent(Anatomy()));
        Assert.False(cut.Find("[role=group]").HasAttribute("data-dragging"));

        await test.GestureAsync(cut, active: true, dragging: true);

        Assert.True(cut.Find("[role=group]").HasAttribute("data-dragging"));
        Assert.True(cut.Find("[data-testid=thumb]").HasAttribute("data-dragging"));

        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.False(cut.Find("[role=group]").HasAttribute("data-dragging"));
    }

    [Fact(DisplayName = "preserves single-element array values on track press")]
    [Trait("Requirement", "SLD-STA-04")]
    [Trait("Requirement", "SLD-API-02")]
    public async Task Preserves_single_element_array_values_on_track_press()
    {
        List<IReadOnlyList<double>> changes = [];
        List<IReadOnlyList<double>> commits = [];
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValues, new double[] { 20 })
            .Add(x => x.OnValuesChange, (ValueChangeEventArgs<IReadOnlyList<double>> e) => changes.Add(e.Value))
            .Add(x => x.OnValuesCommitted, (ValueCommittedEventArgs<IReadOnlyList<double>> e) => commits.Add(e.Value))
            .AddChildContent(Anatomy(Thumb(0))));
        Assert.True(test.LastOptions.GetProperty("range").GetBoolean());

        await test.GestureAsync(cut, active: true, dragging: true);
        await test.RequestAsync(cut, "track-press", 0, [60]);
        await test.GestureAsync(cut, active: false, dragging: false, commit: true);

        Assert.Equal([60], Assert.Single(changes));
        Assert.Equal([60], Assert.Single(commits));
    }

    [Fact(DisplayName = "port: the attach carries the values, the bounds, the thumbs and the flags")]
    [Trait("Requirement", "SLD-API-06")]
    [Trait("Requirement", "SLD-API-07")]
    [Trait("Requirement", "SLD-API-12")]
    public void Port_the_attach_carries_the_values_the_bounds_the_thumbs_and_the_flags()
    {
        IRenderedComponent<SliderRoot> cut = Context.Render<SliderRoot>(p => p
            .Add(x => x.DefaultValue, 30)
            .Add(x => x.Min, 10)
            .Add(x => x.Max, 90)
            .Add(x => x.Step, 5)
            .Add(x => x.LargeStep, 20)
            .Add(x => x.ThumbCollisionBehavior, SliderThumbCollisionBehavior.Swap)
            .AddChildContent(Anatomy()));

        JsonElement options = test.LastOptions;
        Assert.Equal(30, options.GetProperty("values")[0].GetDouble());
        Assert.Equal(10, options.GetProperty("min").GetDouble());
        Assert.Equal(90, options.GetProperty("max").GetDouble());
        Assert.Equal(5, options.GetProperty("step").GetDouble());
        Assert.Equal(20, options.GetProperty("largeStep").GetDouble());
        Assert.Equal("swap", options.GetProperty("collision").GetString());
        Assert.False(options.GetProperty("range").GetBoolean());
        Assert.Equal(Inputs(cut)[0].Id, options.GetProperty("thumbs")[0].GetProperty("inputId").GetString());
        Assert.Equal(0, options.GetProperty("controlRef").GetInt32());
    }
}
