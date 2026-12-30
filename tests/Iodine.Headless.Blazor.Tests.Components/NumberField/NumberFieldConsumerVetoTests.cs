using System.Globalization;
using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;

// The namespace is the project's root: a namespace named after the family would hide the parts' types.
namespace Iodine.Headless.Blazor.Tests.Components;

// The input's consumer handlers through the decision points on WebAssembly (issue 277, 6b; design point 1 (a); NUM-KEY-11,
// NUM-EVT-14, NUM-API-25). The module decides a keydown at the input's root node and a blur in the target phase, while
// Blazor dispatches onkeydown (document, bubble) and onblur (document, capture) first: the part's own handler then runs the
// consumer and the decision reuses its verdict, so the consumer runs once and its PreventPartHandler() still vetoes. A
// paste or an edit the module decides first, and Blazor's dispatch skips it (the one-shot marker).
/// <summary>A consumer handler on the input runs once per event, whichever of Blazor's dispatch and the decision comes first.</summary>
public sealed class NumberFieldConsumerVetoTests : IDisposable
{
    private const string KeyJson = """{"kind":"KeyboardEvent","type":"keydown","key":"ArrowUp"}""";
    private const string BlurJson = """{"kind":"FocusEvent","type":"blur"}""";
    private const string PasteJson = """{"kind":"ClipboardEvent","type":"paste"}""";

    private readonly NumberFieldTestContext test = new();
    private int calls;

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: a keydown Blazor dispatched first runs the consumer once, and the decision keeps its veto")]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Requirement", "NUM-API-25")]
    public void A_keydown_Blazor_dispatched_first_runs_the_consumer_once()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true);

        cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
        string verdict = test.NumberFieldTwin().Decide("input-key", KeyJson);

        Assert.Equal(1, calls);
        Assert.Equal("stop", verdict);
    }

    [Fact(DisplayName = "port: a blur Blazor dispatched first runs the consumer once, and the decision runs when it did not veto")]
    [Trait("Requirement", "NUM-EVT-14")]
    public void A_blur_Blazor_dispatched_first_runs_the_consumer_once()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render("onblur", veto: false);

        cut.Find("input[type=text]").Blur();
        string verdict = test.NumberFieldTwin().Decide("input-blur", BlurJson);

        Assert.Equal(1, calls);
        Assert.Equal("run", verdict);
    }

    [Fact(DisplayName = "port: a paste the decision runs first is not run again by Blazor's dispatch")]
    [Trait("Requirement", "NUM-EVT-16")]
    public void A_paste_the_decision_runs_first_is_not_run_again()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render("onpaste", veto: true);

        string verdict = test.NumberFieldTwin().Decide("input-paste", PasteJson);
        cut.Find("input[type=text]").TriggerEvent("onpaste", new ClipboardEventArgs { Type = "paste" });
        // A later paste whose decision came first runs the consumer again: no stale verdict.
        string second = test.NumberFieldTwin().Decide("input-paste", PasteJson);

        Assert.Equal("stop", verdict);
        Assert.Equal("stop", second);
        Assert.Equal(2, calls);
    }

    // Audit finding F9 (2026-12-01): on Server no decision is asked, and Blazor's dispatch of the keydown or the blur reaches
    // C# before the module's report on the one circuit, so the report finds the consumer's verdict and applies nothing.
    [Fact(DisplayName = "port: on Server a keydown Blazor dispatched before the module's report keeps the report from stepping (F9, NUM-KEY-11)")]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_a_keydown_Blazor_dispatched_first_keeps_the_report_from_stepping()
    {
        List<double?> changes = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true, changes);

        await cut.InvokeAsync(() => cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" }));
        await test.KeyAsync(cut, "ArrowUp");

        Assert.Equal(1, calls);
        Assert.Empty(changes);
        Assert.Equal(5, cut.Instance.CurrentValue);
        // The report's revision is echoed with the unchanged text, so the module takes C#'s next text.
        Assert.Equal("""{"value":"5","revision":1,"hidden":"5"}""", test.NumberFieldOptions[^1]);
    }

    [Fact(DisplayName = "port: on Server a blur Blazor dispatched before the module's report keeps the report from committing (F9, NUM-EVT-14)")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_a_blur_Blazor_dispatched_first_keeps_the_report_from_committing()
    {
        List<double?> commits = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onblur", veto: true, commits: commits);
        await test.ChangeAsync(cut, "7");

        await cut.InvokeAsync(() => cut.Find("input[type=text]").Blur());
        await test.BlurAsync(cut, "7");

        Assert.Equal(1, calls);
        Assert.Empty(commits);
        Assert.Equal("7", test.Text);
    }

    // The module sends a step report after the keydown's dispatch has ended (the review of the audit fixes, 2026-12-01;
    // js/number-field.test.ts "the step report on Server"), so Blazor's dispatch of a keydown always comes before its report.
    // A keydown that sends no report (a digit) leaves its verdict behind, which must not answer the next step key's report.
    [Fact(DisplayName = "port: on Server a verdict left by a keydown that sent no report does not answer a step key's report (F9, NUM-KEY-11)")]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Coverage", "audit-F9")]
    public async Task On_Server_a_verdict_left_by_a_keydown_that_sent_no_report_does_not_answer_a_step_keys_report()
    {
        List<double?> changes = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true, changes, vetoOnlyFirst: true);
        IElement input = cut.Find("input[type=text]");

        await cut.InvokeAsync(() => input.KeyDown(new KeyboardEventArgs { Key = "5" }));
        await test.KeyAsync(cut, "ArrowUp");

        Assert.Equal(1, calls);
        Assert.Equal([6d], changes);
    }

    // The module sends a report without an answer again, which can come between Blazor's dispatch of the next event and that event's report.
    // The copy took the verdict on the next event, whose report then found none (2026-12-30).
    [Theory(DisplayName = "port: on Server the consumer's veto of a second key or blur holds behind the first report sent again")]
    [InlineData("onkeydown")]
    [InlineData("onblur")]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_the_veto_of_a_second_event_holds_behind_the_first_report_sent_again(string eventName)
    {
        List<double?> changes = [];
        List<double?> commits = [];
        IRenderedComponent<NumberFieldRoot> cut = Render(eventName, veto: true, changes, commits: commits);
        await test.ChangeAsync(cut, "7");
        bool isKey = eventName == "onkeydown";
        Func<Task> dispatch = () => cut.InvokeAsync(() =>
        {
            IElement input = cut.Find("input[type=text]");
            if (isKey)
            {
                input.KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
            }
            else
            {
                input.Blur();
            }
        });
        Func<Task> report = () => isKey ? test.KeyAsync(cut, "ArrowUp") : test.BlurAsync(cut, "7");

        await dispatch();
        await report();
        await dispatch();
        await test.ReportAgainAsync();
        await report();

        Assert.Equal(2, calls);
        Assert.Equal([7d], changes);
        Assert.Empty(commits);
        Assert.Equal("7", test.Text);
    }

    // A connection that drops takes Blazor's event along with the report, and only the report is sent again: a step the application prevents was
    // made, as it had never heard of the key (2026-12-30).
    [Theory(DisplayName = "port: on Server the application is asked about a key or a blur the connection took, once its report is sent again")]
    [InlineData("onkeydown", true)]
    [InlineData("onkeydown", false)]
    [InlineData("onblur", true)]
    [InlineData("onblur", false)]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_the_application_is_asked_about_an_event_the_connection_took(string eventName, bool veto)
    {
        List<double?> changes = [];
        List<double?> commits = [];
        IRenderedComponent<NumberFieldRoot> cut = Render(eventName, veto, changes, commits: commits);
        bool isKey = eventName == "onkeydown";
        if (isKey)
        {
            // The digit's own verdict is not the arrow's.
            await cut.InvokeAsync(() => cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = "7" }));
        }

        await test.ChangeAsync(cut, "7");
        calls = 0;

        await (isKey ? test.KeyAsync(cut, "ArrowUp", again: true) : test.BlurAsync(cut, "7", again: true));
        await test.ReportAgainAsync();

        Assert.Equal(1, calls);
        Assert.Equal(isKey && !veto ? [7d, 8d] : [7d], changes);
        Assert.Equal(veto ? [] : [isKey ? 8d : 7d], commits);

        // The next event is Blazor's to tell of again.
        await cut.InvokeAsync(() =>
        {
            IElement input = cut.Find("input[type=text]");
            if (isKey)
            {
                input.KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
            }
            else
            {
                input.Blur();
            }
        });
        Assert.Equal(2, calls);
    }

    [Fact(DisplayName = "port: on Server the verdict of a key whose report alone was lost holds for the report sent again, and the application hears of it once")]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Coverage", "review-2026-12-29")]
    public async Task On_Server_the_verdict_of_a_key_whose_report_alone_was_lost_holds()
    {
        List<double?> changes = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true, changes);

        await cut.InvokeAsync(() => cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" }));
        await test.KeyAsync(cut, "ArrowUp", again: true);

        Assert.Equal(1, calls);
        Assert.Empty(changes);
    }

    [Fact(DisplayName = "port: on Server the consumer's veto of a key that comes ahead of one the connection took holds for both")]
    [Trait("Requirement", "NUM-KEY-11")]
    public async Task On_Server_the_veto_of_a_key_that_comes_ahead_of_a_lost_one_holds_for_both()
    {
        List<double?> changes = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true, changes);

        await cut.InvokeAsync(() => cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" }));
        await test.KeyAsync(cut, "ArrowUp", revision: 2, after: 1);
        await test.KeyAsync(cut, "ArrowUp", again: true, revision: 1);
        await test.KeyAsync(cut, "ArrowUp", again: true, revision: 2, after: 1);

        Assert.Equal(2, calls);
        Assert.Empty(changes);
    }

    // There was room for one word: each event C# left behind the lost one replaced the word on the one before it. As they came again the
    // application was asked about those a second time, or its word on one was taken for another (2026-12-30).
    [Theory(DisplayName = "port: on Server the application hears once of each event behind one the connection took, and its word on each holds for that one")]
    [InlineData("onkeydown", 2)]
    [InlineData("onkeydown", 8)]
    [InlineData("onblur", 2)]
    [Trait("Requirement", "NUM-KEY-11")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_the_word_on_each_event_behind_a_lost_one_holds_for_that_one(string eventName, int events)
    {
        List<double?> changes = [];
        bool isKey = eventName == "onkeydown";
        IRenderedComponent<NumberFieldRoot> cut = Render(eventName, veto: true, changes, vetoOnlyFirst: true);
        Func<int, int, bool, Task> report = (revision, after, again) => isKey
            ? test.KeyAsync(cut, "ArrowUp", again: again, revision: revision, after: after)
            : test.BlurAsync(cut, "5", again: again, revision: revision, after: after);

        for (int revision = 2; revision < 2 + events; revision++)
        {
            await cut.InvokeAsync(() =>
            {
                IElement input = cut.Find("input[type=text]");
                if (isKey)
                {
                    input.KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
                }
                else
                {
                    input.Blur();
                }
            });
            await report(revision, revision - 1, false);
        }

        Assert.Empty(changes);
        for (int revision = 1; revision < 2 + events; revision++)
        {
            await report(revision, 0, true);
        }

        // The application prevents the first one it hears of, which is not the lost one.
        Assert.Equal(1 + events, calls);
        Assert.Equal(isKey ? Enumerable.Range(6, events).Select(value => (double?)value) : [], changes);
    }

    // The decision answers the browser at the handler's first await; what fails behind it has no dispatch of Blazor's to go to.
    // While a submission waits, Blazor tells C# of each key at once, and the reports of their steps wait behind the submission (2026-12-30).
    [Theory(DisplayName = "port: on Server the application's word on each of several keys holds for that one where their reports come behind all of them")]
    [Trait("Requirement", "NUM-KEY-11")]
    [InlineData("ArrowUp ArrowUp", 5, "ArrowUp")]
    [InlineData("ArrowUp ArrowUp ArrowUp", 5, "ArrowUp")]
    [InlineData("ArrowUp ArrowDown ArrowUp", 4, "ArrowUp")]
    [InlineData("ArrowUp ArrowDown", 6, "ArrowDown")]
    [InlineData("ArrowUp 1 ArrowUp", 5, "ArrowUp")]
    [InlineData("ArrowUp ArrowUp", 7, "none")]
    public async Task On_Server_the_word_on_each_of_several_keys_holds_for_that_one(string keys, int value, string prevented)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render("onkeydown", veto: true, vetoed: e => e is KeyboardEventArgs { Key: var key } && key == prevented);
        string[] pressed = keys.Split(' ');
        foreach (string key in pressed)
        {
            await cut.InvokeAsync(() => cut.Find("input[type=text]").KeyDown(new KeyboardEventArgs { Key = key }));
        }

        for (int i = 0, revision = 0; i < pressed.Length; i++)
        {
            // A digit sends no report of a key.
            if (pressed[i].Length > 1)
            {
                revision++;
                await test.KeyAsync(cut, pressed[i], revision: revision, after: revision - 1, behind: pressed.Length - 1 - i);
            }
        }

        Assert.Equal((value, pressed.Length), (cut.Instance.CurrentValue, calls));
    }

    [Fact(DisplayName = "port: on Server the application's word on each of two blurs holds for that one where their reports come behind both")]
    [Trait("Requirement", "NUM-EVT-14")]
    public async Task On_Server_the_word_on_each_of_two_blurs_holds_for_that_one()
    {
        List<double?> commits = [];
        IRenderedComponent<NumberFieldRoot> cut = Render("onblur", veto: true, commits: commits);
        await test.ChangeAsync(cut, "7");
        for (int i = 0; i < 2; i++)
        {
            await cut.InvokeAsync(() => cut.Find("input[type=text]").Blur());
        }

        await test.BlurAsync(cut, "7", revision: 2, behind: 1);
        await test.BlurAsync(cut, "7", revision: 3, after: 2);

        Assert.Equal((0, 2), (commits.Count, calls));
    }

    [Theory(DisplayName = "port: a handler the decision ran that fails behind its first await reaches the error boundary")]
    [InlineData("onkeydown", "input-key", KeyJson)]
    [InlineData("onblur", "input-blur", BlurJson)]
    [InlineData("onpaste", "input-paste", PasteJson)]
    [InlineData("onpointerdown", "scrub-start", """{"kind":"PointerEvent","type":"pointerdown","pointerType":"mouse"}""")]
    [Trait("Requirement", "NUM-API-25")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_handler_the_decision_ran_that_fails_behind_its_first_await_reaches_the_error_boundary(string eventName, string point, string json)
    {
        bool scrub = eventName == "onpointerdown";
        Func<Task> fail = () => ReportFailureProbes.FailAfterAwait("The handler's rest failed on purpose.");
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(p => p.AddChildContent<NumberFieldRoot>(r => r
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.ChildContent, (RenderFragment)(b =>
            {
                b.OpenComponent<NumberFieldInput>(0);
                AddHandler(b, scrub ? null : eventName, fail);
                b.CloseComponent();
                b.OpenComponent<NumberFieldScrubArea>(2);
                AddHandler(b, scrub ? eventName : null, fail);
                b.CloseComponent();
            }))));

        string verdict = await cut.InvokeAsync(() => scrub ? test.ScrubTwin().Decide(point, json) : test.NumberFieldTwin().Decide(point, json));

        Assert.Equal("run", verdict);
        cut.WaitForAssertion(() => Assert.Equal("The handler's rest failed on purpose.", Assert.Single(cut.Instance.Errors).Message), TimeSpan.FromSeconds(5));
    }

    private void AddHandler(RenderTreeBuilder builder, string? eventName, Func<Task> handler)
    {
        if (eventName is not null)
        {
            builder.AddAttribute(1, eventName, eventName switch
            {
                "onkeydown" => (object)EventCallback.Factory.Create<KeyboardEventArgs>(this, handler),
                "onblur" => EventCallback.Factory.Create<FocusEventArgs>(this, handler),
                "onpaste" => EventCallback.Factory.Create<ClipboardEventArgs>(this, handler),
                _ => EventCallback.Factory.Create<PointerEventArgs>(this, handler),
            });
        }
    }

    private IRenderedComponent<NumberFieldRoot> Render(string eventName, bool veto, List<double?>? changes = null, bool vetoOnlyFirst = false, List<double?>? commits = null, Func<EventArgs, bool>? vetoed = null)
    {
        Action<EventArgs> handler = e =>
        {
            calls++;
            if (veto && (!vetoOnlyFirst || calls == 1) && vetoed?.Invoke(e) != false)
            {
                e.PreventPartHandler();
            }
        };
        RenderFragment parts = b =>
        {
            b.OpenComponent<NumberFieldInput>(0);
            b.AddAttribute(1, eventName, eventName switch
            {
                "onkeydown" => (object)EventCallback.Factory.Create<KeyboardEventArgs>(this, e => handler(e)),
                "onblur" => EventCallback.Factory.Create<FocusEventArgs>(this, e => handler(e)),
                _ => EventCallback.Factory.Create<ClipboardEventArgs>(this, e => handler(e)),
            });
            b.CloseComponent();
        };
        return test.Context.Render<NumberFieldRoot>(p => p
            .Add(x => x.Culture, CultureInfo.GetCultureInfo("en-US"))
            .Add(x => x.DefaultValue, 5)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> e) => changes?.Add(e.Value))
            .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> e) => commits?.Add(e.Value))
            .Add(x => x.ChildContent, parts));
    }
}
