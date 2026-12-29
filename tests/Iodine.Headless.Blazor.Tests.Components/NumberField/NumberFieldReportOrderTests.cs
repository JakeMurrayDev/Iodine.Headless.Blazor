using System.Globalization;
using System.Text.Json;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

// The namespace is the project's root: a namespace named after the family would hide the parts' types.
namespace Iodine.Headless.Blazor.Tests.Components;

// Audit findings F5 and F6 (2026-12-01). Base UI runs every handler synchronously, so one interaction's effects end before
// the next event's begin, and an exception thrown by a consumer callback surfaces as an uncaught error. The port's handlers
// are reports from the `number-field` and `button` modules, and a handler can await: the onBlur validation reads the hidden
// input's native state from a `form` report first, and a consumer's OnValueChange can be async. The reports of one root
// run one at a time in arrival order, and a handler's exception reaches the renderer.
/// <summary>The order of a number field's reports and the fate of an exception a report's handler throws.</summary>
public sealed class NumberFieldReportOrderTests : IDisposable
{
    private static readonly CultureInfo s_enUs = CultureInfo.GetCultureInfo("en-US");

    private readonly FieldTestContext host = new();
    private readonly BunitJSModuleInterop numberFieldModule;
    private readonly BunitJSModuleInterop numberFieldHandle;
    private int revision;

    /// <summary>Initializes a new instance of the <see cref="NumberFieldReportOrderTests"/> class.</summary>
    public NumberFieldReportOrderTests()
    {
        host.Context.JSInterop.SetupModule(NumberFieldTestContext.InteractionsModulePath)
            .Setup<string>("readPlatformFlags")
            .SetResult("""{"voiceOver":false,"mac":false,"ios":false}""");
        numberFieldModule = host.Context.JSInterop.SetupModule(NumberFieldTestContext.NumberFieldModulePath);
        numberFieldHandle = numberFieldModule.SetupModule("attach", _ => true);
        numberFieldHandle.SetupVoid("update", _ => true).SetVoidResult();
        numberFieldHandle.SetupVoid("dispose", _ => true).SetVoidResult();
    }

    // The text the visible input shows: the last text sent to the `number-field` module.
    private string Text => JsonDocument.Parse(
        numberFieldHandle.Invocations["update"].Count > 0
            ? (string)numberFieldHandle.Invocations["update"][^1].Arguments[0]!
            : (string)numberFieldModule.Invocations["attach"][^1].Arguments[1]!).RootElement.GetProperty("value").GetString()!;

    /// <inheritdoc />
    public void Dispose() => host.Dispose();

    // Failure scenario A of F5: in onBlur mode the blur waits a round trip for the hidden input's report before it commits and
    // normalizes the text; a keystroke reported meanwhile must not run on the half-done blur, whose normalization would then
    // overwrite the newer text under the newer revision.
    [Fact(DisplayName = "port: a keystroke reported while the onBlur validation waits runs after the blur (F5, NUM-EVT-06)")]
    [Trait("Requirement", "NUM-EVT-06")]
    [Trait("Requirement", "NUM-FRM-09")]
    [Trait("Requirement", "NUM-STA-06")]
    public async Task A_keystroke_reported_while_the_onBlur_validation_waits_runs_after_the_blur()
    {
        IRenderedComponent<OnBlurHost> cut = host.Context.Render<OnBlurHost>();
        await SettleAsync(cut);
        await ReportAsync(cut, t => t.OnInputFocus("""{"event":{"kind":"FocusEvent","type":"focus"}}"""));
        await ReportAsync(cut, t => t.OnInputChange(Json(new { text = "1234.5", revision = ++revision, @event = new { kind = "InputEvent", type = "input" } })));
        await SettleAsync(cut);

        // The blur waits for the `form` module's answer; the keystroke arrives before it.
        await ReportAsync(cut, t => t.OnInputBlur(Json(new { text = "1234.5", revision = ++revision, @event = new { kind = "FocusEvent", type = "blur" } })));
        await ReportAsync(cut, t => t.OnInputChange(Json(new { text = "1234.56", revision = ++revision, @event = new { kind = "InputEvent", type = "input" } })));
        await SettleAsync(cut);

        Assert.Equal([1234.5], cut.Instance.Commits);
        Assert.Equal(1234.56, cut.FindComponent<NumberFieldRoot>().Instance.CurrentValue);
        Assert.Equal("1234.56", Text);
    }

    // The owner's list of 2026-12-24, group 2: a stepper's reports carry no revision, so a submission had nothing to wait for. The
    // question behind them is answered after the step, also where the application refused it, with the number the form then posts.
    [Theory(DisplayName = "port: the question behind a stepper's press is answered after the step, with the hidden input's value")]
    [InlineData(false, "6")]
    [InlineData(true, "5")]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task The_question_behind_a_steppers_press_is_answered_after_the_step(bool refused, string expected)
    {
        using NumberFieldTestContext test = new();
        List<int> answersAtStep = [];
        IRenderedComponent<NumberFieldRoot> cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.Culture, s_enUs)
            .Add(x => x.OnValueChange, args =>
            {
                answersAtStep.Add(test.SentRevision);
                if (refused)
                {
                    args.Details.Cancel();
                }
            })
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                b.CloseComponent();
                b.OpenComponent<NumberFieldIncrement>(1);
                b.CloseComponent();
            })));

        await test.PressAsync(cut, cut.FindComponent<NumberFieldIncrement>().Instance);
        await test.AskBehindStepperAsync(cut);

        cut.WaitForAssertion(() => Assert.Equal(1, test.SentRevision));
        Assert.Equal([0], answersAtStep);
        JsonElement answer = JsonDocument.Parse(test.NumberFieldOptions[^1]).RootElement;
        Assert.Equal((expected, expected), (answer.GetProperty("value").GetString(), answer.GetProperty("hidden").GetString()));
    }

    // F6: the typing, key, blur, wheel, paste, autofill and scrub reports dropped a faulted handler's exception.
    [Theory(DisplayName = "port: an exception thrown by OnValueCommitted on a report's path reaches the renderer (F6)")]
    [InlineData("blur")]
    [InlineData("key")]
    [InlineData("wheel")]
    [InlineData("scrub")]
    [Trait("Requirement", "NUM-EVT-05")]
    public async Task An_exception_thrown_by_OnValueCommitted_reaches_the_renderer(string path)
    {
        using NumberFieldTestContext test = new();
        IRenderedComponent<NumberFieldRoot> cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.AllowWheelScrub, true)
            .Add(x => x.Culture, s_enUs)
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> _) => throw new InvalidOperationException("commit failed"))
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                b.CloseComponent();
                b.OpenComponent<NumberFieldScrubArea>(1);
                b.CloseComponent();
            })));
        await test.FocusAsync(cut);

        switch (path)
        {
            case "blur":
                await test.ChangeAsync(cut, "7");
                await test.BlurAsync(cut, "7");
                break;
            case "key":
                await test.KeyAsync(cut, "ArrowUp");
                break;
            case "wheel":
                await test.WheelAsync(cut, 1);
                break;
            default:
                await test.ScrubStartAsync(cut);
                await test.ScrubEndAsync(cut);
                break;
        }

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("commit failed", Assert.IsType<InvalidOperationException>(fault).Message);
    }

    // The review of the audit fixes (2026-12-01): a report whose handler throws (here the consumer's OnValueChange) still
    // echoes its revision, or the module would wait for ever for an answer to it, and with it every submit it holds (F7).
    [Fact(DisplayName = "port: a report whose handler throws still echoes its revision (F5, F7)")]
    [Trait("Requirement", "NUM-EVT-15")]
    [Trait("Requirement", "NUM-FRM-01")]
    public async Task A_report_whose_handler_throws_still_echoes_its_revision()
    {
        using NumberFieldTestContext test = new();
        IRenderedComponent<NumberFieldRoot> cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.Culture, s_enUs)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> _) => throw new InvalidOperationException("change failed"))
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                b.CloseComponent();
            })));

        await test.ChangeAsync(cut, "7");

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("change failed", Assert.IsType<InvalidOperationException>(fault).Message);
        Assert.Equal(1, JsonDocument.Parse(test.NumberFieldOptions[^1]).RootElement.GetProperty("revision").GetInt32());
    }

    // Failure scenario B of F5: an async consumer callback suspends the press's sync of the dirty text; the press's first tick
    // must step from the synced value, not run in the middle of the sync.
    // Since the audit branches were combined (2026-12-01): ADR 05 Amendments 2026-12-01 (the infrastructure audit) reads a
    // change callback's cancel after its synchronous part and commits without waiting for its rest, as Base UI ignores the
    // promise of an async onValueChange. The press's sync ends at the callback's first await, the tick steps from the synced
    // 100 and shows its 101 at once, and the gated rest then writes the value it was handed, 100, as a React consumer's
    // setState after an await would; no request runs again.
    [Fact(DisplayName = "port: a hold's first tick waits for the press's sync when the consumer's callback is async (F5, NUM-PTR-05)")]
    [Trait("Requirement", "NUM-PTR-05")]
    [Trait("Requirement", "NUM-PTR-02")]
    public async Task A_holds_first_tick_waits_for_the_presss_sync_when_the_consumers_callback_is_async()
    {
        using NumberFieldTestContext test = new();
        IRenderedComponent<AsyncConsumerHost> cut = test.Context.Render<AsyncConsumerHost>();
        await test.FocusAsync(cut);
        await test.ChangeAsync(cut, "100");
        Assert.Equal("100", test.Text);

        await test.PressAsync(cut, cut.FindComponent<NumberFieldIncrement>().Instance);

        Assert.Equal([100d, 100d, 101d], cut.Instance.Changes);
        Assert.False(cut.Instance.Gate.Task.IsCompleted);
        Assert.Equal("101", test.Text);

        await cut.InvokeAsync(cut.Instance.Gate.SetResult);

        Assert.Equal([100d, 100d, 101d], cut.Instance.Changes);
        Assert.Equal("100", test.Text);
    }

    // The rest of ADR 05 Amendments 2026-12-01 (2026-12-29): Base UI's setValue calls onValueCommitted and goes on, so a save that
    // takes a second, or never ends, holds no later input.
    [Theory(DisplayName = "port: a step behind one whose OnValueCommitted still runs is made")]
    [InlineData("key")]
    [InlineData("wheel")]
    [InlineData("click")]
    [Trait("Requirement", "NUM-EVT-05")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task A_step_behind_one_whose_OnValueCommitted_still_runs_is_made(string path)
    {
        using NumberFieldTestContext test = new();
        TaskCompletionSource save = new();
        List<string> log = [];
        IRenderedComponent<NumberFieldRoot> cut = test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.AllowWheelScrub, true)
            .Add(x => x.Culture, s_enUs)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> args) => log.Add($"change {args.Value}"))
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> args) =>
            {
                log.Add($"save {args.Value}");
                return save.Task;
            })
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                b.CloseComponent();
                b.OpenComponent<NumberFieldIncrement>(1);
                b.CloseComponent();
            })));
        await test.FocusAsync(cut);

        for (int i = 0; i < 3; i++)
        {
            await (path switch
            {
                "key" => test.KeyAsync(cut, "ArrowUp"),
                "wheel" => test.WheelAsync(cut, 1),
                _ => test.ClickAsync(cut, cut.FindComponent<NumberFieldIncrement>().Instance),
            });
        }

        Assert.Equal(["change 6", "save 6", "change 7", "save 7", "change 8", "save 8"], log);

        // What a submission the page holds waits for: the answer to the last report, with the number the form posts.
        await test.AskBehindStepperAsync(cut);
        Assert.Equal(("8", path == "click" ? 1 : 4), (test.Text, test.SentRevision));
        save.SetResult();
    }

    [Fact(DisplayName = "port: a value the application sets while an OnValueCommitted runs stays")]
    [Trait("Requirement", "NUM-EVT-05")]
    [Trait("Requirement", "NUM-STA-07")]
    public async Task A_value_the_application_sets_while_an_OnValueCommitted_runs_stays()
    {
        using NumberFieldTestContext test = new();
        IRenderedComponent<SlowSaveHost> cut = test.Context.Render<SlowSaveHost>();
        await test.KeyAsync(cut, "ArrowUp");
        await test.KeyAsync(cut, "ArrowUp");

        await cut.InvokeAsync(() => cut.Instance.Set(0));
        await cut.InvokeAsync(cut.Instance.Save.SetResult);

        Assert.Equal((0, "0"), (cut.Instance.Value, test.Text));
    }

    // Base UI's blur calls `validation.commit` and goes on (NumberFieldInput.tsx:196-198).
    [Fact(DisplayName = "port: a blur commits, and a number typed behind it is taken, while the onBlur validator still runs")]
    [Trait("Requirement", "NUM-EVT-06")]
    [Trait("Requirement", "NUM-FRM-09")]
    public async Task A_blur_commits_and_a_number_typed_behind_it_is_taken_while_the_onBlur_validator_still_runs()
    {
        TaskCompletionSource<FieldValidationResult?> check = new();
        List<object?> validated = [];
        IRenderedComponent<OnBlurHost> cut = host.Context.Render<OnBlurHost>(p => p.Add(x => x.Validate, args =>
        {
            validated.Add(args.Value);
            return new ValueTask<FieldValidationResult?>(check.Task);
        }));
        await SettleAsync(cut);
        await ReportAsync(cut, t => t.OnInputChange(Json(new { text = "5", revision = ++revision, @event = new { kind = "InputEvent", type = "input" } })));
        await SettleAsync(cut);
        await ReportAsync(cut, t => t.OnInputBlur(Json(new { text = "5", revision = ++revision, @event = new { kind = "FocusEvent", type = "blur" } })));
        await SettleAsync(cut);

        await ReportAsync(cut, t => t.OnInputChange(Json(new { text = "56", revision = ++revision, @event = new { kind = "InputEvent", type = "input" } })));
        await SettleAsync(cut);

        Assert.Equal([5d], validated);
        Assert.Equal([5], cut.Instance.Commits);
        Assert.Equal(56, cut.FindComponent<NumberFieldRoot>().Instance.CurrentValue);
        await cut.InvokeAsync(() => check.SetResult(null));
    }

    [Fact(DisplayName = "port: the failure of an OnValueCommitted behind its first await reaches the error boundary, and a later step is made")]
    [Trait("Requirement", "NUM-EVT-05")]
    [Trait("Requirement", "ADR16-8")]
    public async Task The_failure_of_an_OnValueCommitted_behind_its_first_await_reaches_the_error_boundary()
    {
        using NumberFieldTestContext test = new();
        TaskCompletionSource save = new();
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(b => b.AddChildContent<NumberFieldRoot>(p => p
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.Culture, s_enUs)
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> args) => args.Value == 6 ? save.Task : Task.CompletedTask)
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                b.CloseComponent();
            }))));
        await test.KeyAsync(cut, "ArrowUp");
        await test.KeyAsync(cut, "ArrowUp");
        Assert.Equal("7", test.Text);
        Assert.Empty(cut.Instance.Errors);

        await cut.InvokeAsync(() => save.SetException(new InvalidOperationException("The save failed on purpose.")));

        cut.WaitForAssertion(() => Assert.Equal("The save failed on purpose.", Assert.Single(cut.Instance.Errors).Message), TimeSpan.FromSeconds(5));
    }

    private static string Json(object value) => JsonSerializer.Serialize(value);

    private NumberFieldTwin Twin() =>
        numberFieldModule.Invocations["attach"].Select(i => i.Arguments[2]).OfType<DotNetObjectReference<NumberFieldTwin>>().Last().Value;

    private async Task ReportAsync<TComponent>(IRenderedComponent<TComponent> cut, Action<NumberFieldTwin> report)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = Twin();
        await cut.InvokeAsync(() => report(twin));
    }

    // The `form` module's answers to the refreshes the reports asked for; a commit that awaited one may ask for the next.
    private async Task SettleAsync<TComponent>(IRenderedComponent<TComponent> cut)
        where TComponent : IComponent
    {
        for (int i = 0; i < 3; i++)
        {
            host.Module.Settle(cut);
            await cut.InvokeAsync(() => { });
        }
    }

    // A field in onBlur mode around an en-US number field whose commits are recorded.
    private sealed class OnBlurHost : ComponentBase
    {
        public List<double?> Commits { get; } = [];

        [Parameter]
        public Func<FieldValidationArguments, ValueTask<FieldValidationResult?>>? Validate { get; set; }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenComponent<FieldRoot>(0);
            builder.AddComponentParameter(1, nameof(FieldRoot.ValidationMode), ValidationMode.OnBlur);
            builder.AddComponentParameter(2, nameof(FieldRoot.Validate), Validate);
            builder.AddComponentParameter(3, nameof(FieldRoot.ChildContent), (RenderFragment)(field =>
            {
                field.OpenComponent<NumberFieldRoot>(0);
                field.AddComponentParameter(1, nameof(NumberFieldRoot.Culture), s_enUs);
                field.AddComponentParameter(2, nameof(NumberFieldRoot.OnValueCommitted), EventCallback.Factory.Create<ValueCommittedEventArgs<double?>>(this, e => Commits.Add(e.Value)));
                field.AddComponentParameter(3, nameof(NumberFieldRoot.ChildContent), (RenderFragment)(parts =>
                {
                    parts.OpenComponent<NumberFieldInput>(0);
                    parts.CloseComponent();
                }));
                field.CloseComponent();
            }));
            builder.CloseComponent();
        }
    }

    // A consumer that binds the value and saves each committed one, which takes until the test ends it.
    private sealed class SlowSaveHost : ComponentBase
    {
        public double? Value { get; private set; } = 5;

        public TaskCompletionSource Save { get; } = new();

        public void Set(double? next)
        {
            Value = next;
            StateHasChanged();
        }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenComponent<NumberFieldRoot>(0);
            builder.AddComponentParameter(1, nameof(NumberFieldRoot.Value), Value);
            builder.AddComponentParameter(2, nameof(NumberFieldRoot.ValueChanged), EventCallback.Factory.Create<double?>(this, next => Value = next));
            builder.AddComponentParameter(3, nameof(NumberFieldRoot.OnValueCommitted), EventCallback.Factory.Create<ValueCommittedEventArgs<double?>>(this, _ => Save.Task));
            builder.AddComponentParameter(4, nameof(NumberFieldRoot.Culture), s_enUs);
            builder.AddComponentParameter(5, nameof(NumberFieldRoot.ChildContent), (RenderFragment)(parts =>
            {
                parts.OpenComponent<NumberFieldInput>(0);
                parts.CloseComponent();
            }));
            builder.CloseComponent();
        }
    }

    // A consumer that owns the value, ignores typed values (so the press syncs the dirty text) and accepts a stepper's
    // changes, the first one only after an awaited gate, as an async @bind-Value:after or OnValueChange does.
    private sealed class AsyncConsumerHost : ComponentBase
    {
        private double? value = 0;
        private bool gated;

        public TaskCompletionSource Gate { get; } = new();

        public List<double?> Changes { get; } = [];

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenComponent<NumberFieldRoot>(0);
            builder.AddComponentParameter(1, nameof(NumberFieldRoot.Value), value);
            builder.AddComponentParameter(2, nameof(NumberFieldRoot.Culture), s_enUs);
            builder.AddComponentParameter(3, nameof(NumberFieldRoot.OnValueChange), EventCallback.Factory.Create<ValueChangeEventArgs<double?>>(this, OnChangeAsync));
            builder.AddComponentParameter(4, nameof(NumberFieldRoot.ChildContent), (RenderFragment)(parts =>
            {
                parts.OpenComponent<NumberFieldIncrement>(0);
                parts.CloseComponent();
                parts.OpenComponent<NumberFieldInput>(1);
                parts.CloseComponent();
            }));
            builder.CloseComponent();
        }

        private async Task OnChangeAsync(ValueChangeEventArgs<double?> args)
        {
            Changes.Add(args.Value);
            if (args.Details.Reason != EventReason.IncrementPress)
            {
                return;
            }

            if (!gated)
            {
                gated = true;
                await Gate.Task;
            }

            value = args.Value;
        }
    }
}
