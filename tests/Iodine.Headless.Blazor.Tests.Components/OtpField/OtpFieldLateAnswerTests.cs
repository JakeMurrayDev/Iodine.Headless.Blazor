using Bunit;
using Iodine.Headless.Blazor.Interop;
using System.Text.Json;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// The wait for an update is a test helper, not interop.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A one-time code field whose answers reach the page late (the release-readiness work of 2026-12-16, scenario findings 5 and
/// 7): an edit that follows an unanswered one is made at the slot that one moves focus to, and the text typed before the
/// module attached is kept.
/// </summary>
public sealed class OtpFieldLateAnswerTests : IDisposable
{
    private readonly OtpFieldTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    // Each key as the module reports it while no answer arrives: every edit names slot 0, where focus still is. `<` is
    // Backspace, `d` Delete, `c` Ctrl+Backspace, and `l`, `r`, `h` and `e` are ArrowLeft, ArrowRight, Home and End.
    [Theory(DisplayName = "port: the edits before the answer land where the same keys land when focus moves at once")]
    [InlineData("12<9", "19", 2)]
    [InlineData("1234<<56", "1256", 4)]
    [InlineData("123456<9", "12349", 5)]
    [InlineData("12l9", "19", 2)]
    [InlineData("1234lld9", "129", 3)]
    [InlineData("123c45", "45", 2)]
    [InlineData("12h98", "98", 2)]
    [InlineData("12h19", "19", 2)]
    [InlineData("12he3", "123", 3)]
    [InlineData("12hrr3", "123", 3)]
    [InlineData("12hrrrl9", "19", 2)]
    [InlineData("12x3", "123", 3)]
    [InlineData("1<<", "", 0)]
    [InlineData("12x", "12", 2)]
    [Trait("Requirement", "OTP-FOC-10")]
    public async Task The_edits_before_the_answer_land_where_the_same_keys_land_when_focus_moves_at_once(string keys, string expected, int focus)
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        await TypeAsync(cut, keys);

        Assert.Equal(expected, cut.Instance.Value);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal((expected, focus), (options.Value, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: an edit that follows keeps its slot when the app refuses the edit before it")]
    [Trait("Requirement", "OTP-FOC-10")]
    public async Task An_edit_that_follows_keeps_its_slot_when_the_app_refuses_the_edit_before_it()
    {
        List<string> requests = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.Value, "12")
            .Add(x => x.ValueChanged, (string value) => requests.Add(value)));

        await test.EditAsync(cut, 1, "input", "3", 1);
        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(1, "input", "4", 2, follows: true)));

        Assert.Equal(["13", "14"], requests);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 2, 1), (options.Value, options.Revision, options.Focus!.Index));
    }

    // A press can come from a slot past the value, which is shorter than the one the page shows (OTP-STA-12).
    [Fact(DisplayName = "port: a digit typed in a slot past the value goes behind it, and focus after it")]
    [Trait("Requirement", "OTP-STA-12")]
    public async Task A_digit_typed_in_a_slot_past_the_value_goes_behind_it_and_focus_after_it()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        await TypeAsync(cut, "12");

        await test.EditAsync(cut.FindComponent<OtpFieldRoot>(), 4, "input", "3", 3);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("123", 3), (options.Value, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: Backspace takes back a digit whose render is held back")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Backspace_takes_back_a_digit_whose_render_is_held_back()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        await cut.Instance.WhileRendersAreHeldBackAsync(() => _ = TypeAsync(cut, "1<"));

        Assert.Equal((string.Empty, string.Empty), (cut.Instance.Value, test.OtpOptions[^1].Value));
    }

    // An edit that waits for a held back render has nothing to wait for once its field is gone.
    [Fact(DisplayName = "port: an edit that waits for a held back render ends when the field is removed")]
    [Trait("Requirement", "OTP-STA-01")]
    [Trait("Coverage", "release-readiness")]
    public async Task An_edit_that_waits_for_a_held_back_render_ends_when_the_field_is_removed()
    {
        bool shown = true;
        IRenderedComponent<BusyScreen<string>> cut = Render();
        RenderFragment<BusyScreen<string>> field = cut.Instance.ChildContent!;
        cut.Render(p => p.Add(x => x.ChildContent, screen => shown ? field(screen) : _ => { }));
        await TypeAsync(cut, "12345");
        OtpFieldRoot root = cut.FindComponent<OtpFieldRoot>().Instance;
        Task waiting = Task.CompletedTask;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            // The app's render, which takes the field off the screen, comes before the field's own.
            shown = false;
            _ = cut.Instance.ValueChanged.InvokeAsync("12345");
            _ = root.HandleEditAsync(Edit(5, "6", 6));
            waiting = root.HandleEditAsync(Edit(5, "7", 7));
            Assert.False(waiting.IsCompleted);
        });

        await waiting.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);

        static OtpFieldEditReport Edit(int index, string digit, int revision) =>
            JsonSerializer.Deserialize(OtpFieldTestContext.EditJson(index, "input", digit, revision), IodineJsonContext.Default.OtpFieldEditReport)!;
    }

    // A connection that drops takes the report, or its answer, with it, and the module sends the report again (the second round
    // of the review, R2-3).
    [Fact(DisplayName = "port: an edit sent again is made once, and answered again")]
    [Trait("Requirement", "OTP-FRM-01")]
    public async Task An_edit_sent_again_is_made_once_and_answered_again()
    {
        List<string> requests = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.DefaultValue, "12")
            .Add(x => x.ValueChanged, (string value) => requests.Add(value)));
        await test.EditAsync(cut, 1, "backspace", string.Empty, 1);
        int answers = test.OtpOptions.Count;

        await test.EditAsync(cut, 1, "backspace", string.Empty, 1);

        Assert.Equal(["1"], requests);
        Assert.Equal(answers + 1, test.OtpOptions.Count);
        Assert.Equal(("1", 1), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));

        await test.EditAsync(cut, 1, "input", "3", 2);
        Assert.Equal(["1", "13"], requests);
    }

    [Fact(DisplayName = "port: keeps the digits when the consumer's renders are held back")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Keeps_the_digits_when_the_consumers_renders_are_held_back()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        string? submitted = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = TypeAsync(cut, "123");
            submitted = cut.Instance.Value;
        });

        // A submit that reaches C# right after the digits finds them all.
        Assert.Equal("123", submitted);
        Assert.Equal("123", cut.Instance.Value);
        Assert.Equal("123", test.OtpOptions[^1].Value);
    }

    // A circuit runs the after-render of a batch once the page acknowledges it. That can come after a later edit was handled,
    // while the render that brings the edit's value still waits: here the acknowledgement of the batch before the digits.
    [Fact(DisplayName = "port: answers an edit once its value rendered, not from the after-render of an earlier batch")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Answers_an_edit_once_its_value_rendered_not_from_the_after_render_of_an_earlier_batch()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        IHandleAfterRender field = cut.FindComponent<OtpFieldRoot>().Instance;
        int before = test.OtpOptions.Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = TypeAsync(cut, "1");
            _ = field.OnAfterRenderAsync();
        });

        Assert.Equal("1", cut.Instance.Value);
        OtpFieldOptions answer = Assert.Single(test.OtpOptions.Skip(before), options => options.Revision == 1);
        Assert.Equal(("1", 1), (answer.Value, answer.Focus!.Index));
    }

    // AutoSubmit submits what the hidden input holds, so the render of the digit before must not let the last one's go ahead.
    [Fact(DisplayName = "port: a code completes once the hidden input has it, not with the answer to the digit before")]
    [Trait("Requirement", "OTP-EVT-13")]
    public async Task A_code_completes_once_the_hidden_input_has_it_not_with_the_answer_to_the_digit_before()
    {
        List<string> log = [];
        HeldUpdatesRuntime runtime = new(test.Context.JSInterop.JSRuntime, OtpFieldTestContext.FormModulePath, log);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.DefaultValue, "1234")
            .Add(x => x.AutoSubmit, true)
            .Add(x => x.OnValueComplete, (OtpFieldCompleteEventArgs args) => log.Add($"complete {args.Value}")));
        runtime.Holds = true;
        await test.EditAsync(cut, 4, "input", "5", 1);
        await test.EditAsync(cut, 5, "input", "6", 2);

        await runtime.AnswerAsync("12345", cut.InvokeAsync);
        await runtime.AnswerAsync("123456", cut.InvokeAsync);

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.OtpFieldHandle, json =>
            System.Text.Json.JsonSerializer.Deserialize(json, IodineJsonContext.Default.OtpFieldOptions) is { Value: "123456", Revision: 2, SubmitRevision: 1 }));
        Assert.Equal(["hidden 12345", "hidden 123456", "complete 123456"], log);
    }

    // Base UI submits inside the last digit's own event, with the code in the hidden input. By the time the page hears of it
    // here, the value can be another: the module submits the code C# names.
    [Theory(DisplayName = "port: AutoSubmit names the code that completed, whatever became of it")]
    [InlineData("<9", false, "12349")]
    [InlineData("9", false, "123459")]
    [InlineData("98", true, "98")]
    [Trait("Requirement", "OTP-EVT-13")]
    public async Task AutoSubmit_names_the_code_that_completed_whatever_became_of_it(string keys, bool clears, string expected)
    {
        string value = "12345";
        IRenderedComponent<OtpFieldRoot> cut = null!;
        cut = test.RenderSix(p => p
            .Add(x => x.Value, value)
            .Add(x => x.ValueChanged, (string next) => Show(next))
            .Add(x => x.AutoSubmit, true)
            .Add(x => x.OnValueComplete, (OtpFieldCompleteEventArgs _) => Show(clears ? string.Empty : value)));

        await test.EditAsync(cut, 5, "input", "6", 1);
        await TypeAsync(cut, keys, 1);

        OtpFieldOptions last = test.OtpOptions[^1];
        Assert.Equal((expected, 1, "123456"), (last.Value, last.SubmitRevision, last.SubmitValue));

        void Show(string next)
        {
            value = next;
            cut.Render(p => p.Add(x => x.Value, next));
        }
    }

    // Base UI raises onValueComplete inside the last digit's own event, so no later key can come before it.
    [Theory(DisplayName = "port: a key right behind the last digit leaves the code its completion")]
    [InlineData("<9", "12349")]
    [InlineData("9", "123459")]
    [InlineData("<", "12345")]
    [Trait("Requirement", "OTP-EVT-10")]
    public async Task A_key_right_behind_the_last_digit_leaves_the_code_its_completion(string keys, string expected)
    {
        List<string> log = [];
        HeldUpdatesRuntime runtime = new(test.Context.JSInterop.JSRuntime, OtpFieldTestContext.FormModulePath, log);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        string value = "12345";
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.DefaultValue, value)
            .Add(x => x.ValueChanged, (string next) => value = next)
            .Add(x => x.OnValueComplete, (OtpFieldCompleteEventArgs args) => log.Add($"complete {args.Value} at {value}")));
        runtime.Holds = true;

        await test.EditAsync(cut, 5, "input", "6", 1);
        await TypeAsync(cut, keys, 1);

        Assert.Equal(expected, value);
        Assert.Equal(["complete 123456 at 123456"], log);
    }

    // The app sees the code before the next key, so what it does with the value then comes first too.
    [Fact(DisplayName = "port: a key right behind the last digit is made on the value the app sets when the code is complete, its renders held back")]
    [Trait("Requirement", "OTP-EVT-10")]
    public async Task A_key_right_behind_the_last_digit_is_made_on_the_value_the_app_sets_when_the_code_is_complete()
    {
        List<string> completed = [];
        IRenderedComponent<BusyScreen<string>> cut = Render((screen, root) => root.Add(x => x.OnValueComplete, EventCallback.Factory.Create<OtpFieldCompleteEventArgs>(this, async args =>
        {
            completed.Add(args.Value);
            await screen.ValueChanged.InvokeAsync(string.Empty);
        })));

        await cut.Instance.WhileRendersAreHeldBackAsync(() => _ = TypeAsync(cut, "12345698"));

        Assert.Equal(["123456"], completed);
        Assert.Equal("98", cut.Instance.Value);
    }

    [Fact(DisplayName = "port: a digit typed after a press outside the field is made on the value that press left, its render held back")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task A_digit_typed_after_a_press_outside_the_field_is_made_on_the_value_that_press_left()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = TypeAsync(cut, "1234");
            _ = test.BlurAsync(cut, 0);
            _ = cut.Instance.ValueChanged.InvokeAsync(string.Empty);
            _ = cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(0, "input", "9", 5, open: true)));
            _ = cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(0, "input", "8", 6, follows: true)));
        });

        Assert.Equal("98", cut.Instance.Value);
    }

    // OTP-KEY-09: the module judges the slot's own character by the value it shows, so while an edit is open C# does.
    [Fact(DisplayName = "port: the slot's own character, typed on a slot chosen before the answer, moves focus on")]
    [Trait("Requirement", "OTP-KEY-09")]
    public async Task The_slots_own_character_typed_on_a_slot_chosen_before_the_answer_moves_focus_on()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        await test.EditAsync(cut, 0, "paste", "1234", 1);

        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(1, "input", "2", 2, open: true)));
        Assert.Equal(2, test.OtpOptions[^1].Focus!.Index);
        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(1, "input", "9", 3, follows: true)));

        Assert.Equal("1294", cut.Instance.Value);
    }

    // On WebAssembly the app goes on after a handler's exception, and so must the field.
    [Theory(DisplayName = "port: an edit whose OnValueChange throws is answered, with the value and the slot it left")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task An_edit_whose_OnValueChange_throws_is_answered_with_the_value_and_the_slot_it_left(bool advanced)
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.DefaultValue, "12")
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => throw new InvalidOperationException("the app's")));

        await Assert.ThrowsAsync<InvalidOperationException>(() => cut.InvokeAsync(() => cut.Instance.HandleEditAsync(
            JsonSerializer.Deserialize(OtpFieldTestContext.EditJson(2, "input", "7", 1, advanced), IodineJsonContext.Default.OtpFieldEditReport)!)));

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 1, advanced ? true : null), (options.Value, options.Revision, options.Rollback));
        Assert.Equal(advanced ? 2 : null, options.Focus?.Index);
    }

    [Fact(DisplayName = "port: shows the value the consumer kept once its held back render ran")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Shows_the_value_the_consumer_kept_once_its_held_back_render_ran()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        await TypeAsync(cut, "12");
        cut.Render(p => p.Add(x => x.Refuses, true));

        await cut.Instance.WhileRendersAreHeldBackAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(2, "backspace", string.Empty, 3)));
        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(2, "input", "9", 4, follows: true)));

        // The Backspace would have moved focus to slot 1; refused, it leaves the next digit, and focus, at slot 2.
        Assert.Equal("12", cut.Instance.Value);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 4, 2), (options.Value, options.Revision, options.Focus!.Index));
    }

    // The after-render of an earlier batch runs while the render of the Backspace is held back; the app then refuses it.
    [Fact(DisplayName = "port: focus waits for the app's word on an edit whose render is held back")]
    [Trait("Requirement", "OTP-FOC-10")]
    public async Task Focus_waits_for_the_apps_word_on_an_edit_whose_render_is_held_back()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        await TypeAsync(cut, "12");
        cut.Render(p => p.Add(x => x.Refuses, true));
        IHandleAfterRender field = cut.FindComponent<OtpFieldRoot>().Instance;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(1, "backspace", string.Empty, 3, follows: true));
            _ = field.OnAfterRenderAsync();
        });

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 3, 2), (options.Value, options.Revision, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: focus leaving the field validates the digits whose render is held back")]
    [Trait("Requirement", "OTP-FRM-10")]
    public async Task Focus_leaving_the_field_validates_the_digits_whose_render_is_held_back()
    {
        using FieldTestContext host = new();
        BunitJSModuleInterop module = host.Context.JSInterop.SetupModule(OtpFieldTestContext.OtpFieldModulePath);
        module.SetupModule("attach", _ => true).SetupVoid("update", _ => true).SetVoidResult();
        List<object?> validated = [];
        IRenderedComponent<BusyScreen<string>> cut = host.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, string.Empty)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<FieldRoot>(field => field
                .Add(x => x.ValidationMode, ValidationMode.OnBlur)
                .Add(x => x.Validate, arguments =>
                {
                    validated.Add(arguments.Value);
                    return ValueTask.FromResult<FieldValidationResult?>(null);
                })
                .Add(x => x.ChildContent, SliderTestContext.Part<OtpFieldRoot>(root => root
                    .Add(x => x.Length, 6)
                    .Add(x => x.Value, screen.Value)
                    .Add(x => x.ValueChanged, screen.ValueChanged)
                    .Add(x => x.ChildContent, OtpFieldTestContext.Slots(6)))))));
        OtpFieldTwin twin = ((DotNetObjectReference<OtpFieldTwin>)module.Invocations["attach"][^1].Arguments[2]!).Value;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnEdit(OtpFieldTestContext.EditJson(0, "input", "1", 1));
            twin.OnEdit(OtpFieldTestContext.EditJson(0, "input", "2", 2, follows: true));
            twin.OnBlur("""{"index":0,"outside":true,"event":{"kind":"FocusEvent","type":"focusout"}}""");
        });
        host.Module.Settle(cut);
        await cut.InvokeAsync(() => { });

        Assert.Equal("12", validated[^1]);
    }

    // A blur alone (a phone keyboard's "Done", FocusAsync, a script): no event the page tells C# of comes before it, and the
    // Backspace behind the last digit still waits for the render that shows the code.
    [Fact(DisplayName = "port: focus leaving the field validates the value an edit that still waits for a held back render leaves")]
    [Trait("Requirement", "OTP-FRM-10")]
    public async Task Focus_leaving_the_field_validates_the_value_an_edit_that_still_waits_leaves()
    {
        using FieldTestContext host = new();
        BunitJSModuleInterop module = host.Context.JSInterop.SetupModule(OtpFieldTestContext.OtpFieldModulePath);
        module.SetupModule("attach", _ => true).SetupVoid("update", _ => true).SetVoidResult();
        List<string> log = [];
        IRenderedComponent<BusyScreen<string>> cut = host.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, "12345")
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<FieldRoot>(field => field
                .Add(x => x.ValidationMode, ValidationMode.OnBlur)
                .Add(x => x.Validate, arguments =>
                {
                    log.Add($"validate {arguments.Value}");
                    return ValueTask.FromResult<FieldValidationResult?>(((string)arguments.Value!).Length == 6 ? null : "Six digits.");
                })
                .Add(x => x.ChildContent, SliderTestContext.Part<OtpFieldRoot>(root => root
                    .Add(x => x.Length, 6)
                    .Add(x => x.Value, screen.Value)
                    .Add(x => x.ValueChanged, screen.ValueChanged)
                    .Add(x => x.OnValueComplete, EventCallback.Factory.Create<OtpFieldCompleteEventArgs>(this, args => log.Add($"complete {args.Value}")))
                    .Add(x => x.ChildContent, OtpFieldTestContext.Slots(6)))))));
        OtpFieldTwin twin = ((DotNetObjectReference<OtpFieldTwin>)module.Invocations["attach"][^1].Arguments[2]!).Value;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnEdit(OtpFieldTestContext.EditJson(5, "input", "6", 1));
            twin.OnEdit(OtpFieldTestContext.EditJson(5, "backspace", string.Empty, 2, follows: true));
            twin.OnBlur("""{"index":5,"outside":true,"event":{"kind":"FocusEvent","type":"focusout"}}""");
        });
        for (int i = 0; i < 3; i++)
        {
            host.Module.Settle(cut);
            await cut.InvokeAsync(() => { });
        }

        Assert.Equal("12345", cut.Instance.Value);
        Assert.Equal(["complete 123456", "validate 12345"], log);
        Assert.NotNull(cut.FindComponent<OtpFieldRoot>().Find("[data-invalid]"));
    }

    [Fact(DisplayName = "port: text reported by the attach is not rendered over what the user types meanwhile")]
    [Trait("Requirement", "OTP-DOM-08")]
    public async Task Text_reported_by_the_attach_is_not_rendered_over_what_the_user_types_meanwhile()
    {
        EarlyReportRuntime<OtpFieldTwin> runtime = new(test.Context.JSInterop.JSRuntime, OtpFieldTestContext.OtpFieldModulePath, twin =>
            twin.OnEdit(OtpFieldTestContext.EditJson(0, "input", "123", 1)));
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<BusyScreen<string>> cut = Render();

        Assert.Equal("123", cut.Instance.Value);
        Assert.All(cut.FindAll("input:not([aria-hidden])"), slot => Assert.Equal(string.Empty, slot.GetAttribute("value")));

        await cut.InvokeAsync(runtime.Release);

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.OtpFieldHandle, json =>
            System.Text.Json.JsonSerializer.Deserialize(json, IodineJsonContext.Default.OtpFieldOptions) is { Value: "123", Revision: 1, Focus.Index: 3 }));
        Assert.All(cut.FindAll("input:not([aria-hidden])"), slot => Assert.Equal(string.Empty, slot.GetAttribute("value")));
    }

    private async Task TypeAsync<TComponent>(IRenderedComponent<TComponent> cut, string keys, int revision = 0)
        where TComponent : IComponent
    {
        List<string> moves = [];
        foreach (char key in keys)
        {
            if (key switch { 'l' => "previous", 'r' => "next", 'h' => "first", 'e' => "end", _ => null } is { } move)
            {
                moves.Add(move);
                continue;
            }

            string kind = key switch { '<' => "backspace", 'd' => "delete", 'c' => "clear", _ => "input" };
            revision++;
            string json = OtpFieldTestContext.EditJson(0, kind, kind == "input" ? key.ToString() : string.Empty, revision, follows: revision > 1, moves: moves.Count > 0 ? [.. moves] : null);
            moves.Clear();
            await cut.InvokeAsync(() => test.OtpTwin().OnEdit(json));
        }
    }

    private IRenderedComponent<BusyScreen<string>> Render(Action<BusyScreen<string>, FragmentParameters<OtpFieldRoot>>? parameters = null) =>
        test.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, string.Empty)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<OtpFieldRoot>(root =>
            {
                root
                    .Add(x => x.Length, 6)
                    .Add(x => x.Value, screen.Value)
                    .Add(x => x.ValueChanged, screen.ValueChanged)
                    .Add(x => x.ChildContent, OtpFieldTestContext.Slots(6));
                parameters?.Invoke(screen, root);
            })));

    /// <summary>A runtime whose module answers each <c>update</c> that names a value when the test says so.</summary>
    private sealed class HeldUpdatesRuntime(IJSRuntime inner, string module, List<string> log) : IJSRuntime
    {
        private readonly List<(string Options, TaskCompletionSource Answered)> held = [];

        public bool Holds { get; set; }

        /// <summary>Answers the updates that carry a value, off the renderer as a circuit does, and lets what waited for them run.</summary>
        public async Task AnswerAsync(string value, Func<Action, Task> dispatch)
        {
            TaskCompletionSource[] answered = [.. held.Where(update => update.Options.Contains($"\"value\":\"{value}\"", StringComparison.Ordinal)).Select(update => update.Answered)];
            Assert.NotEmpty(answered);
            await dispatch(() => log.Add($"hidden {value}"));
            await Task.Run(() => Array.ForEach(answered, update => update.TrySetResult()));

            // Each await of the calls in between takes a turn of the thread pool, the renderer, or both.
            for (int turn = 0; turn < 20; turn++)
            {
                await Task.Run(static () => { });
                await dispatch(static () => { });
            }
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
            return args is [string path] && path == module ? new ValueTask<TValue>(WrapAsync(invocation)) : invocation;
        }

        private async Task<TValue> WrapAsync<TValue>(ValueTask<TValue> answer) => (TValue)(object)new Reference(this, (IJSObjectReference)(await answer)!);

        private async Task<TValue> HoldAsync<TValue>(ValueTask<TValue> answer, string options)
        {
            TaskCompletionSource answered = new();
            held.Add((options, answered));
            await answered.Task.ConfigureAwait(false);
            return await answer.ConfigureAwait(false);
        }

        // The module, whose `attach` answers another one: its handle.
        private sealed class Reference(HeldUpdatesRuntime runtime, IJSObjectReference inner) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => inner.DisposeAsync();

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
                return identifier switch
                {
                    "attach" => new ValueTask<TValue>(runtime.WrapAsync(invocation)),
                    "update" when runtime.Holds && args is [string options, ..] => new ValueTask<TValue>(runtime.HoldAsync(invocation, options)),
                    _ => invocation,
                };
            }
        }
    }
}

#pragma warning restore BL0016
