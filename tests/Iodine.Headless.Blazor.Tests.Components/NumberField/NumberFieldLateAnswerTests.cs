using System.Globalization;
using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// The wait for an update is a test helper, not interop.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A number field whose answers reach the page late (the release-readiness work of 2026-12-16, scenario findings 5, 7 and 8):
/// an edit made on a text that a step has replaced since is made again on C#'s own text, and the text typed before the
/// module attached is kept.
/// </summary>
public sealed class NumberFieldLateAnswerTests : IDisposable
{
    private readonly NumberFieldTestContext test = new();
    private readonly List<(double? Value, EventReason Reason)> changes = [];
    private readonly List<double?> commits = [];

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the keys pressed before a step's answer do in the stepped text what they do in one the page shows")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_keys_pressed_before_a_steps_answer_do_in_the_stepped_text_what_they_do_in_one_the_page_shows()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(9);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = "3", erase = 0, start = 1, end = 1 });
        Assert.Equal(("103", (3, 3)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { move = new { step = -1 } });
        await test.EditAsync(cut, new { erase = 1 });
        Assert.Equal(("13", (1, 1)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { delete = 1 });
        Assert.Equal(("1", (1, 1)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { move = new { start = (int?)null, end = 0 } });
        Assert.Equal(("1", (0, 1)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { erase = 1 });
        Assert.Equal((string.Empty, (0, 0)), (test.Text, test.Caret));

        // The page has the text now, and the next edit is its own.
        await test.EditAsync(cut, new { insert = "7", erase = 0, start = 0, end = 0 }, text: "7", seen: null);

        Assert.Equal("7", test.Text);
        Assert.Equal([10, 103, 13, 1, null, 7], changes.Select(change => change.Value));
        Assert.Equal(EventReason.InputClear, changes[4].Reason);
    }

    [Fact(DisplayName = "port: a key behind a step that changed nothing is the edit the page shows")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_key_behind_a_step_that_changed_nothing_is_the_edit_the_page_shows()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(15, max: 15);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { move = new { step = -1 } }, text: "15");
        await test.EditAsync(cut, new { start = 0, end = 0, erase = 1 }, text: "15");
        Assert.Empty(changes);
        await test.EditAsync(cut, new { start = 1, end = 1, delete = 1 }, text: "1");

        Assert.Equal("1", test.Text);
        Assert.Equal([(1, EventReason.InputChange)], changes);
        Assert.DoesNotContain("\"version\"", test.NumberFieldOptions[^1], StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: the answer to steps that end at the text they started from puts the caret at its end")]
    [Trait("Requirement", "NUM-KEY-01")]
    public async Task The_answer_to_steps_that_end_at_the_text_they_started_from_puts_the_caret_at_its_end()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        int first = test.SentVersion;
        await test.KeyAsync(cut, "ArrowDown");

        Assert.Equal(("5", (1, 1)), (test.Text, test.Caret));
        Assert.True(test.SentVersion > first);
    }

    [Theory(DisplayName = "port: the step can come from a key, a stepper, the wheel or a scrub")]
    [InlineData("key")]
    [InlineData("stepper")]
    [InlineData("wheel")]
    [InlineData("scrub")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_step_can_come_from_a_key_a_stepper_the_wheel_or_a_scrub(string step)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await (step switch
        {
            "key" => test.KeyAsync(cut, "ArrowUp"),
            "stepper" => test.ClickAsync(cut, cut.FindComponent<NumberFieldIncrement>().Instance),
            "wheel" => test.WheelAsync(cut, 1),
            _ => ScrubAsync(cut),
        });
        await test.EditAsync(cut, new { insert = "3", start = 1, end = 1 });

        Assert.Equal("63", test.Text);
        Assert.Equal((63, EventReason.InputChange), changes[^1]);
    }

    [Theory(DisplayName = "port: an edit of the whole text stands when only the app changed the text since")]
    [InlineData("7", 7.0)]
    [InlineData("", null)]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task An_edit_of_the_whole_text_stands_when_only_the_app_changed_the_text_since(string typed, double? expected)
    {
        IRenderedComponent<NumberFieldRoot> cut = RenderControlled(5);

        await SetAsync(cut, 10);
        Assert.Equal("10", test.Text);
        await test.EditAsync(cut, new { insert = typed, start = 0, end = 1 }, text: typed);

        Assert.Equal(typed, test.Text);
        Assert.Equal(expected, Assert.Single(changes).Value);
    }

    // The second round of the review (2026-12-16): the edit that replaces the whole text is the one that left nothing of the
    // text the page showed, and only while no step came between.
    [Fact(DisplayName = "port: an edit of a part of the text is made in the one the app changed it to, and the next one follows it")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task An_edit_of_a_part_of_the_text_is_made_in_the_one_the_app_changed_it_to()
    {
        IRenderedComponent<NumberFieldRoot> cut = RenderControlled(15);

        await SetAsync(cut, 20);
        await test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "175");
        Assert.Equal(("207", (3, 3)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { insert = "8", start = 2, end = 2 }, text: "1785");

        Assert.Equal("2078", test.Text);
        Assert.Equal([207, 2078], changes.Select(change => change.Value));
    }

    [Theory(DisplayName = "port: a digit behind one that replaced the whole text follows it")]
    [InlineData(10.0)]
    [InlineData(null)]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_digit_behind_one_that_replaced_the_whole_text_follows_it(double? set)
    {
        IRenderedComponent<NumberFieldRoot> cut = RenderControlled(5);

        await SetAsync(cut, set);
        await test.EditAsync(cut, new { insert = "7", start = 0, end = 1 }, text: "7");
        await test.EditAsync(cut, new { insert = "8", start = 1, end = 1 }, text: "78");

        Assert.Equal(("78", (2, 2)), (test.Text, test.Caret));
        Assert.Equal(78, changes[^1].Value);
    }

    [Fact(DisplayName = "port: a move of the caret in an empty field keeps the text the app gave it since")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_move_of_the_caret_in_an_empty_field_keeps_the_text_the_app_gave_it_since()
    {
        IRenderedComponent<NumberFieldRoot> cut = RenderControlled(null);

        await SetAsync(cut, 10);
        await test.EditAsync(cut, new { move = new { step = -1 } }, text: string.Empty);

        Assert.Equal(("10", (1, 1)), (test.Text, test.Caret));
        Assert.Empty(changes);
    }

    [Theory(DisplayName = "port: a number typed over the whole text stands after a step the app refused, and after typing the app answered with another value")]
    [InlineData(true, "7", 7.0)]
    [InlineData(false, "8", 8.0)]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_number_typed_over_the_whole_text_stands_when_only_the_app_changed_the_text(bool step, string typed, double expected)
    {
        IRenderedComponent<NumberFieldRoot> cut = RenderControlled(5, next => next == 57 ? 100 : next, refusesSteps: step);

        if (step)
        {
            await test.KeyAsync(cut, "ArrowUp");
            await SetAsync(cut, 100);
        }
        else
        {
            await test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "57");
            await test.BlurAsync(cut, "57");
        }

        Assert.Equal("100", test.Text);
        await test.EditAsync(cut, new { insert = typed, start = 0, end = step ? 1 : 2 }, text: typed);

        Assert.Equal(typed, test.Text);
        Assert.Equal(expected, changes[^1].Value);
    }

    [Fact(DisplayName = "port: a digit behind a paste over the whole text follows it")]
    [Trait("Requirement", "NUM-EVT-16")]
    public async Task A_digit_behind_a_paste_over_the_whole_text_follows_it()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(25);

        await test.EditAsync(cut, new { insert = "8", start = 0, end = 2 }, text: "8", paste: true);
        await test.EditAsync(cut, new { insert = "3", start = 0, end = 2 }, text: "3");

        Assert.Equal("83", test.Text);
    }

    [Fact(DisplayName = "port: a text a script wrote before a step's answer is the one the next digit follows")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_text_a_script_wrote_before_a_steps_answer_is_the_one_the_next_digit_follows()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, null, text: "77");
        await test.EditAsync(cut, new { insert = "1", start = 2, end = 2 }, text: "771");

        Assert.Equal("771", test.Text);
    }

    // A connection that drops takes the report, or its answer, with it, and the module sends the report again (R2-3).
    [Theory(DisplayName = "port: a report sent again is made once, and answered again with all the page can have lost")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task A_report_sent_again_is_made_once_and_answered_again(bool step)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);
        await (step ? test.KeyAsync(cut, "ArrowUp") : test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "57"));
        int answers = test.NumberFieldOptions.Count;

        await test.ReportAgainAsync();

        string expected = step ? "6" : "57";
        Assert.Single(changes);
        Assert.Equal(answers + 1, test.NumberFieldOptions.Count);
        JsonElement answer = JsonDocument.Parse(test.NumberFieldOptions[^1]).RootElement;
        Assert.Equal((expected, 1, expected), (answer.GetProperty("value").GetString(), answer.GetProperty("revision").GetInt32(), answer.GetProperty("hidden").GetString()));
        Assert.Equal(step ? 1 : 0, answer.GetProperty("version").GetInt32());
        Assert.True(answer.TryGetProperty("input", out _));
    }

    // The module sends a digit without an answer again ahead of a press on a stepper, also where only the answer is late (2026-12-30).
    [Fact(DisplayName = "port: a step that comes ahead of two the connection took waits for them, and all three are made once")]
    [Trait("Requirement", "NUM-KEY-01")]
    public async Task A_step_that_comes_ahead_of_two_the_connection_took_waits_for_them()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        // The page sends a lost report again after a while; the person's next key can come first.
        await test.KeyAsync(cut, "ArrowUp", revision: 3, after: 2);
        Assert.Empty(changes);
        Assert.Equal(0, test.SentRevision);

        await test.KeyAsync(cut, "ArrowUp", again: true, revision: 1);
        await test.KeyAsync(cut, "ArrowUp", again: true, revision: 2, after: 1);
        await test.KeyAsync(cut, "ArrowUp", again: true, revision: 3, after: 2);

        Assert.Equal([6, 7, 8], changes.Select(change => change.Value));
        Assert.Equal(("8", 3), (test.Text, test.SentRevision));
    }

    [Fact(DisplayName = "port: a digit C# has, sent again ahead of a press on a stepper, is typed once and stepped once")]
    [Trait("Requirement", "NUM-EVT-15")]
    [Trait("Requirement", "NUM-PTR-05")]
    public async Task A_digit_sent_again_ahead_of_a_press_on_a_stepper_is_typed_once()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(4);
        NumberFieldIncrement increment = cut.FindComponent<NumberFieldIncrement>().Instance;
        await test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "47");

        await test.ReportAgainAsync();
        await test.PressAsync(cut, increment);
        await test.AskBehindStepperAsync(cut);
        await test.ReleaseAsync(cut, increment);

        Assert.Equal([47d, 48d], changes.Select(change => change.Value));
        Assert.Equal([48d], commits);
        Assert.Equal("48", test.Text);
    }

    // The answer to the last digit went with a connection that dropped, and the answer to the blur covers both reports (R3-1).
    [Fact(DisplayName = "port: every answer names the hidden input's value, as the one that changed it can be lost")]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task Every_answer_names_the_hidden_value()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);
        await test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "57");
        int answers = test.NumberFieldOptions.Count;

        await test.BlurAsync(cut, "57");

        Assert.True(test.NumberFieldOptions.Count > answers);
        Assert.Equal("57", JsonDocument.Parse(test.NumberFieldOptions[^1]).RootElement.GetProperty("hidden").GetString());
    }

    // The page puts the last hidden value it was told of in place when none was written, and the application's came with another text alone.
    [Fact(DisplayName = "port: a value the application sets behind an edit names the hidden input's value")]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task A_value_the_application_sets_behind_an_edit_names_the_hidden_value()
    {
        IRenderedComponent<BusyScreen<double?>> cut = test.Context.Render<BusyScreen<double?>>(p => p
            .Add(x => x.Value, 40)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<NumberFieldRoot>(root => root
                .Add(x => x.Value, screen.Value)
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .Add(x => x.ChildContent, SliderTestContext.Part<NumberFieldInput>()))));
        await test.EditAsync(cut, new { insert = "3", start = 2, end = 2 }, text: "403");
        await test.BlurAsync(cut, "403");

        await cut.InvokeAsync(() => cut.Instance.ValueChanged.InvokeAsync(40));

        JsonElement update = JsonDocument.Parse(test.NumberFieldOptions[^1]).RootElement;
        Assert.Equal(("40", "40"), (update.GetProperty("value").GetString(), update.TryGetProperty("hidden", out JsonElement hidden) ? hidden.GetString() : "none"));
    }

    [Fact(DisplayName = "port: the reports of an input rendered anew start again")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_reports_of_an_input_rendered_anew_start_again()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);
        await test.EditAsync(cut, new { insert = "7", start = 1, end = 1 }, text: "57");

        cut.Render(p => p.Add(x => x.ChildContent, (RenderFragment)(_ => { })));
        cut.Render(p => p.AddChildContent<NumberFieldInput>());
        // The attaches come before the updates in the list.
        Assert.Equal(0, JsonDocument.Parse(test.NumberFieldOptions[1]).RootElement.GetProperty("revision").GetInt32());
        test.RestartRevisions();
        await test.EditAsync(cut, new { insert = "8", start = 2, end = 2 }, text: "578");

        Assert.Equal([57, 578], changes.Select(change => change.Value));
        Assert.Equal(1, test.SentRevision);
    }

    [Theory(DisplayName = "port: a digit typed over the whole text before a step's answer is behind the number the step leaves, also when the app sets it")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task A_digit_typed_over_the_whole_text_before_a_steps_answer_is_behind_the_number_the_step_leaves(bool controlled)
    {
        IRenderedComponent<NumberFieldRoot> cut = controlled ? RenderControlled(5) : Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = "3", start = 0, end = 1 }, text: "3");

        Assert.Equal("63", test.Text);
        Assert.Equal((63, EventReason.InputChange), changes[^1]);
    }

    [Fact(DisplayName = "port: a paste made before a step's answer is spliced into the stepped text, and the next key follows it")]
    [Trait("Requirement", "NUM-EVT-16")]
    public async Task A_paste_made_before_a_steps_answer_is_spliced_into_the_stepped_text()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = "34", start = 1, end = 1 }, paste: true);

        Assert.Equal("634", test.Text);
        Assert.Equal((634, EventReason.InputPaste), changes[^1]);
        await test.EditAsync(cut, new { insert = "2", start = 1, end = 1 });
        Assert.Equal("6342", test.Text);
    }

    [Fact(DisplayName = "port: a paste puts the caret behind it, also when it pastes the text it replaces")]
    [Trait("Requirement", "NUM-EVT-16")]
    public async Task A_paste_puts_the_caret_behind_it()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(25);

        await test.EditAsync(cut, new { insert = "8", start = 0, end = 0 }, text: "825", paste: true);
        Assert.Equal(("825", (1, 1)), (test.Text, test.Caret));
        await test.EditAsync(cut, new { insert = "825", start = 0, end = 3 }, text: "825", seen: null, paste: true);

        Assert.Equal(("825", (3, 3)), (test.Text, test.Caret));
        Assert.Equal(2, test.SentVersion);
    }

    [Fact(DisplayName = "port: the keys do their edit in the text the field's culture formats")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_keys_do_their_edit_in_the_text_the_fields_culture_formats()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(1234.5, CultureInfo.GetCultureInfo("de-DE"));

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = "2", start = 7, end = 7 });

        Assert.Equal("1.235,52", test.Text);
        Assert.Equal((1235.52, EventReason.InputChange), changes[^1]);
    }

    // The module's key gate cannot judge "one of each symbol" while the page shows the text from before a step.
    [Theory(DisplayName = "port: a symbol typed before a step's answer is judged on the stepped text")]
    [InlineData(2.5, ".", "3.", false)]
    [InlineData(1, ".", "1.5", true)]
    [InlineData(-0.5, "-", "0-", false)]
    [InlineData(-1, "-", "-0.5", true)]
    [Trait("Requirement", "NUM-KEY-08")]
    [Trait("Requirement", "NUM-KEY-09")]
    public async Task A_symbol_typed_before_a_steps_answer_is_judged_on_the_stepped_text(double value, string symbol, string text, bool refused)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(value, step: 0.5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = symbol, unjudged = true });

        Assert.Equal((text, (text.Length, text.Length)), (test.Text, test.Caret));
        Assert.Equal(2, test.SentRevision);

        // A refused symbol did nothing, as a key the module prevents does.
        Assert.Equal(refused, changes.All(change => change.Reason == EventReason.Keyboard));
    }

    [Fact(DisplayName = "port: a second symbol behind a step that changed nothing is refused, and the caret stays")]
    [Trait("Requirement", "NUM-KEY-09")]
    public async Task A_second_symbol_behind_a_step_that_changed_nothing_is_refused()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(1.5, max: 1.5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = ".", start = 1, end = 1, unjudged = true }, text: "1..5");

        Assert.Equal(("1.5", (1, 1)), (test.Text, test.Caret));
        Assert.Empty(changes);
    }

    // The reports still name the text the page showed: what a module sent before this change, and what C# must not use.
    [Fact(DisplayName = "port: a step and a blur before the answer start from the text C# holds, not the one the page shows")]
    [Trait("Requirement", "NUM-KEY-12")]
    [Trait("Requirement", "NUM-EVT-06")]
    public async Task A_step_and_a_blur_before_the_answer_start_from_the_text_CSharp_holds()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, new { insert = "3" });
        await test.KeyAsync(cut, "ArrowUp", text: "53");
        await test.EditAsync(cut, new { insert = "2" });
        await test.BlurAsync(cut, "532");

        Assert.Equal([6, 63, 64, 642], changes.Select(change => change.Value));
        Assert.Equal([6, 64, 642], commits);
        Assert.Equal("642", test.Text);
    }

    [Fact(DisplayName = "port: text reported by the attach is not rendered over what the user types meanwhile")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task Text_reported_by_the_attach_is_not_rendered_over_what_the_user_types_meanwhile()
    {
        EarlyReportRuntime<NumberFieldTwin> runtime = new(test.Context.JSInterop.JSRuntime, NumberFieldTestContext.NumberFieldModulePath, twin =>
            twin.OnInputChange("""{"text":"577","edit":{"insert":"77","start":1,"end":1},"revision":1}"""));
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        Assert.Equal([(577, EventReason.InputChange)], changes);
        Assert.Equal("5", cut.Find("input[type=text]").GetAttribute("value"));

        await cut.InvokeAsync(runtime.Release);

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.NumberFieldHandle, options =>
            JsonDocument.Parse(options).RootElement is var sent && sent.TryGetProperty("value", out JsonElement value) && value.GetString() == "577" && sent.GetProperty("revision").GetInt32() == 1));
        Assert.Equal("5", cut.Find("input[type=text]").GetAttribute("value"));
    }

    // The steppers can attach before the input. The module compares the attach's text with the one the input shows, so a text
    // the page does not have yet would make the old one look typed, and undo the step.
    [Fact(DisplayName = "port: the attach names the text the page has, and a step made before it follows")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_attach_names_the_text_the_page_has_and_a_step_made_before_it_follows()
    {
        // The renders an after-render asks for wait until the batch ends, so the step's comes after the input's attach.
        IRenderedComponent<NumberFieldRoot> cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.Culture, CultureInfo.GetCultureInfo("en-US"))
            .Add(x => x.ChildContent, (RenderFragment)(parts =>
            {
                parts.OpenComponent<StepAfterRender>(0);
                parts.CloseComponent();
                parts.OpenComponent<NumberFieldInput>(1);
                parts.CloseComponent();
            })));
        await cut.InvokeAsync(() => { });

        JsonElement attach = JsonDocument.Parse(test.NumberFieldOptions[0]).RootElement;
        Assert.Equal("5", attach.GetProperty("value").GetString());
        Assert.False(attach.TryGetProperty("version", out _));
        Assert.Equal("6", test.Text);
    }

    private sealed class StepAfterRender : ComponentBase
    {
        [CascadingParameter]
        private NumberFieldRootContext Field { get; set; } = null!;

        protected override Task OnAfterRenderAsync(bool firstRender) =>
            firstRender ? Field.Root.HandleKeyStepAsync("ArrowUp", 0, EventSnapshot.CreatePlaceholder()) : Task.CompletedTask;
    }

    private async Task ScrubAsync(IRenderedComponent<NumberFieldRoot> cut)
    {
        await test.ScrubStartAsync(cut);
        await test.ScrubStepAsync(cut, 1);
    }

    // A circuit runs the after-render of a batch once the page acknowledges it. That can come after a later report was handled,
    // while the render that brings its value still waits. The answer said the field was current, and a form posted the number
    // before, or stopped at the browser's check of an empty one.
    [Theory(DisplayName = "port: answers a report once its value rendered, not from the after-render of an earlier batch")]
    [InlineData("7", "57")]
    [InlineData("ArrowUp", "6")]
    [InlineData("wheel", "6")]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task Answers_a_report_once_its_value_rendered_not_from_the_after_render_of_an_earlier_batch(string act, string expected)
    {
        IRenderedComponent<BusyScreen<double?>> cut = test.Context.Render<BusyScreen<double?>>(p => p
            .Add(x => x.Value, 5)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<NumberFieldRoot>(root => root
                .Add(x => x.Value, screen.Value)
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .Add(x => x.AllowWheelScrub, true)
                .Add(x => x.ChildContent, SliderTestContext.Part<NumberFieldInput>()))));
        IHandleAfterRender input = cut.FindComponent<NumberFieldInput>().Instance;
        int before = test.NumberFieldOptions.Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = act switch
            {
                "wheel" => test.WheelAsync(cut, 1),
                "ArrowUp" => test.KeyAsync(cut, act),
                _ => test.EditAsync(cut, new { insert = act, start = 1, end = 1 }, text: expected),
            };
            _ = input.OnAfterRenderAsync();
        });

        using JsonDocument answer = JsonDocument.Parse(test.NumberFieldOptions[before]);
        Assert.Equal(1, answer.RootElement.GetProperty("revision").GetInt32());
        Assert.Equal(expected, answer.RootElement.TryGetProperty("hidden", out JsonElement hidden) ? hidden.GetString() : "none");
        Assert.Equal(expected, test.Text);
    }

    private static Task SetAsync(IRenderedComponent<NumberFieldRoot> cut, double? value) =>
        cut.InvokeAsync(() => cut.Instance.SetParametersAsync(ParameterView.FromDictionary(new Dictionary<string, object?> { ["Value"] = value })));

    // The app stores each value it is told of, or the one it makes of it, and can set one of its own.
    private IRenderedComponent<NumberFieldRoot> RenderControlled(double? value, Func<double?, double?>? stores = null, bool refusesSteps = false)
    {
        IRenderedComponent<NumberFieldRoot>? cut = null;
        cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.Value, value)
            .Add(x => x.ValueChanged, (double? next) => SetAsync(cut!, stores is null ? next : stores(next)))
            .Add(x => x.Culture, CultureInfo.GetCultureInfo("en-US"))
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> e) =>
            {
                if (refusesSteps && e.Details.Reason == EventReason.Keyboard)
                {
                    e.Details.Cancel();
                    return;
                }

                changes.Add((e.Value, e.Details.Reason));
            })
            .AddChildContent<NumberFieldInput>());
        return cut;
    }

    private IRenderedComponent<NumberFieldRoot> Render(double value, CultureInfo? culture = null, double step = 1, double? max = null) => test.Context.Render<NumberFieldRoot>(p => p
        .Add(x => x.DefaultValue, value)
        .Add(x => x.AllowWheelScrub, true)
        .Add(x => x.Step, step)
        .Add(x => x.Max, max)
        .Add(x => x.Culture, culture ?? CultureInfo.GetCultureInfo("en-US"))
        .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> e) => changes.Add((e.Value, e.Details.Reason)))
        .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> e) => commits.Add(e.Value))
        .Add(x => x.ChildContent, (RenderFragment)(b =>
        {
            b.OpenComponent<NumberFieldScrubArea>(0);
            b.CloseComponent();
            b.OpenComponent<NumberFieldInput>(1);
            b.CloseComponent();
            b.OpenComponent<NumberFieldIncrement>(2);
            b.CloseComponent();
        })));
}

#pragma warning restore BL0016
