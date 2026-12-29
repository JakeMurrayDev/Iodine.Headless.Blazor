using Iodine.Headless.Blazor.Interop;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

// Issue 549 (decision record 21): on Server a dropped connection takes calls under way, or their answers, and Blazor sends
// neither again. The twin's watch asks the page a question after a call stays unanswered for a tick; the page answers in order,
// so an answered question proves the call lost, and the twin sends it again with `true` after its arguments. A page that is
// only slow answers the question after the call, and nothing is sent again. Port titles: Base UI has no counterpart.
public sealed class InteropWatchTests
{
    private static readonly TimeSpan s_tick = TimeSpan.FromMilliseconds(40);
    private static readonly TimeSpan s_bound = TimeSpan.FromSeconds(10);

    [Fact(DisplayName = "port: an attach the connection took is sent again with true after its arguments, and its handle then works")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task An_attach_the_connection_took_is_sent_again_with_true_after_its_arguments_and_its_handle_then_works()
    {
        PageRuntime page = new() { Losing = "attach" };
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);

        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["import", "attach 3", "attach 6 again", "update 1"], page.Calls.Where(call => call != "question"));
        Assert.Equal(new object?[] { null, null, true }, page.Arguments[1][3..]);
    }

    [Fact(DisplayName = "port: an update the connection took is sent again while it is the handle's last, and not once a later one went")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task An_update_the_connection_took_is_sent_again_while_it_is_the_handles_last_and_not_once_a_later_one_went()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        page.Losing = "update";
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        page.Losing = "update";
        Task superseded = handle.UpdateAsync(new TestTwinOptions { Threshold = 3 }).AsTask();
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 4 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await superseded.WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["import", "attach 3", "update 1", "update 4 again", "update 1", "update 1"], page.Calls.Where(call => call != "question"));
        Assert.Equal(["""{"threshold":2}""", """{"threshold":2}""", """{"threshold":3}""", """{"threshold":4}"""], page.Arguments.Skip(1).Select(arguments => arguments[0]));
    }

    // By a second question the page could show what C# did not ask about.
    [Fact(DisplayName = "port: a question the connection took is answered with no and not sent again, and the next one is asked")]
    [Trait("Requirement", "ADR04-handle-reads")]
    public async Task A_question_the_connection_took_is_answered_with_no_and_not_sent_again()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        page.Losing = "asks";
        bool lost = await handle.AskAsync("asks", 7).WaitAsync(s_bound, TestContext.Current.CancellationToken);
        bool next = await handle.AskAsync("asks", 8).WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal((false, true), (lost, next));
        Assert.Equal(["asks 1", "asks 1"], page.Calls.Where(call => call.StartsWith("asks", StringComparison.Ordinal)));
    }

    [Fact(DisplayName = "port: an import the connection took is made again, and the attach follows it")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task An_import_the_connection_took_is_made_again_and_the_attach_follows_it()
    {
        PageRuntime page = new() { Losing = "import" };
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);

        await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["import", "import", "attach 3"], page.Calls.Where(call => call != "question"));
    }

    // An import is the one call the page answers after the calls behind it, once the module has loaded, so the question proves
    // nothing about it: a module that loads slowly is imported again at each question, past the ten of one call (the twin asks
    // again, ADR 04 Amendments 2026-12-17), until it has loaded; each import returns the same module.
    [Fact(DisplayName = "port: a module that loads slowly is imported again while the page answers, until it has loaded")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task A_module_that_loads_slowly_is_imported_again_while_the_page_answers_until_it_has_loaded()
    {
        PageRuntime page = new() { HoldingImports = true };
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);

        Task<TwinHandle<TestTwinOptions>> attach = twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 }).AsTask();
        using (CancellationTokenSource bound = new(s_bound))
        {
            while (page.Imports <= InteropWatch.MaxResends + 2)
            {
                await Task.Delay(s_tick, bound.Token);
            }
        }

        page.ReleaseImports();
        TwinHandle<TestTwinOptions> handle = await attach.WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["attach 3", "update 1"], page.Calls.Where(call => call is not ("question" or "import")));
    }

    [Fact(DisplayName = "port: a call a slow page answers late is waited for and not sent again")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task A_call_a_slow_page_answers_late_is_waited_for_and_not_sent_again()
    {
        PageRuntime page = new() { Holding = true };
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);

        Task<TwinHandle<TestTwinOptions>> attach = twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 }).AsTask();
        await Task.Delay(s_tick * 10, TestContext.Current.CancellationToken);
        Assert.False(attach.IsCompleted);
        page.Release();
        await attach.WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await Task.Delay(s_tick * 5, TestContext.Current.CancellationToken);

        Assert.Equal(["import", "attach 3"], page.Calls.Where(call => call != "question"));
    }

    // A call goes out in the round it joined: one that the watch's question overtook, as its thread was held between joining a
    // round and sending, would be judged lost by that question although the page answers it after.
    [Fact(DisplayName = "port: a call is sent in the round it joins, so a question asked meanwhile does not judge it")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task A_call_is_sent_in_the_round_it_joins_so_a_question_asked_meanwhile_does_not_judge_it()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });
        // A module that is still loading keeps a round open, so the watch asks a question at each tick.
        page.HoldingImports = true;
        Task<TwinHandle<TestTwinOptions>> other = new TestTwin(page, "./other.js").AttachAsync("base-ui-2", new TestTwinOptions { Threshold = 1 }).AsTask();

        page.HoldUpdateUntilAQuestion = true;
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        page.ReleaseImports();
        await other.WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.DoesNotContain(page.Calls, call => call.StartsWith("update", StringComparison.Ordinal) && call.EndsWith("again", StringComparison.Ordinal));
    }

    // An update sent again goes before any later one, or not at all: a later one sent between the two would be overwritten.
    [Fact(DisplayName = "port: an update sent again never lands after a later one")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task An_update_sent_again_never_lands_after_a_later_one()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });
        Task? later = null;
        page.BeforeAgain = () => later = Task.Run(() => handle.UpdateAsync(new TestTwinOptions { Threshold = 3 }).AsTask());

        page.Losing = "update";
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        Assert.NotNull(later);
        await later.WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal("""{"threshold":3}""", page.Applied);
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 2: the watch gives up on a page that answers nothing for five minutes,
    // measured from the start of the silence. It measured from the last answered question, which a healthy circuit never asks, so
    // the first question a slow reconnect left unanswered, on a circuit older than five minutes, gave up on it for good.
    [Fact(DisplayName = "port: a call lost on a circuit older than five minutes is sent again though the page left a question unanswered")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task A_call_lost_on_a_circuit_older_than_five_minutes_is_sent_again_though_the_page_left_a_question_unanswered()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        TestClock clock = new();
        InteropWatch.StartForTest(page, s_tick, clock);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        // Six minutes of a healthy circuit: every call answered within a tick, so no question asked.
        clock.Advance(TimeSpan.FromMinutes(6));
        page.Losing = "update";
        page.LosingQuestions = 1;
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["import", "attach 3", "update 1", "update 4 again"], page.Calls.Where(call => call != "question"));
    }

    // Five minutes of silence end the open calls, and the later ones have the interop's minute; a page that answers one of them
    // again is watched again, so a call it loses after is sent again.
    [Fact(DisplayName = "port: a page that answers nothing for five minutes is given up, and watched again once it answers")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task A_page_that_answers_nothing_for_five_minutes_is_given_up_and_watched_again_once_it_answers()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        TestClock clock = new();
        InteropWatch.StartForTest(page, s_tick, clock);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        page.LosingQuestions = int.MaxValue;
        page.Losing = "update";
        Task silent = handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask();
        await WaitUntilAsync(() => page.LostQuestions >= 1);
        clock.Advance(TimeSpan.FromMinutes(4));
        await WaitUntilAsync(() => page.LostQuestions >= 2);
        Assert.False(silent.IsCompleted);
        clock.Advance(TimeSpan.FromMinutes(1.5));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => silent.WaitAsync(s_bound, TestContext.Current.CancellationToken));

        page.LosingQuestions = 0;
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 3 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await WaitUntilAsync(() => !InteropWatch.For(page)!.HasGivenUp);
        page.Losing = "update";
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 4 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["update 1", "update 1", "update 1", "update 4 again"], page.Calls.Where(call => call.StartsWith("update", StringComparison.Ordinal)));
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 1 (issue 553 with issue 549): an update sent before the part's element
    // changed, and lost with the connection, was sent again to the old element's handle, which the move had released: the
    // reference threw, and the exception ended the circuit; before the release ended, the update went to the old handle. The
    // move's attach carries the newest options, the lost update's among them, so the update is not sent again.
    [Fact(DisplayName = "port: an update the connection took is not sent again once its handle moved to another element, whose attach carries it")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task An_update_the_connection_took_is_not_sent_again_once_its_handle_moved_to_another_element_whose_attach_carries_it()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        page.Losing = "update";
        Task update = handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask();
        ((IElementHandle)handle).MoveTo(null, "base-ui-2");
        await update.WaitAsync(s_bound, TestContext.Current.CancellationToken);
        await Task.Delay(s_tick * 5, TestContext.Current.CancellationToken);
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 3 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["1:update", "1:dispose", "2:update"], page.HandleCalls);
        Assert.Equal("""{"threshold":2}""", Assert.Single(page.Arguments, arguments => arguments is [string target, ..] && target == "base-ui-2")[1]);
    }

    // The move releases the old element's handle with a dispose, which the connection can take as well: it is sent again, and the
    // new element's handle does not wait for the interop's minute.
    [Fact(DisplayName = "port: the release of a moved handle's old element that the connection took is sent again, and the new element's handle works")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task The_release_of_a_moved_handles_old_element_that_the_connection_took_is_sent_again_and_the_new_elements_handle_works()
    {
        PageRuntime page = new();
        TestTwin twin = new(page);
        InteropWatch.StartForTest(page, s_tick);
        TwinHandle<TestTwinOptions> handle = await twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 });

        page.Losing = "dispose";
        ((IElementHandle)handle).MoveTo(null, "base-ui-2");
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 2 }).AsTask().WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal(["1:dispose", "1:dispose", "2:update"], page.HandleCalls);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        using CancellationTokenSource bound = new(s_bound);
        while (!condition())
        {
            await Task.Delay(s_tick / 4, bound.Token);
        }
    }

    // The clock that measures the page's silence, which the test moves on.
    private sealed class TestClock : TimeProvider
    {
        private long ticks = DateTimeOffset.UtcNow.UtcTicks;

        public void Advance(TimeSpan by) => Interlocked.Add(ref ticks, by.Ticks);

        public override DateTimeOffset GetUtcNow() => new(Interlocked.Read(ref ticks), TimeSpan.Zero);
    }

    // A page on a Server connection: it answers each call in the order it came, unless the connection takes the next call of the
    // kind named by `Losing` (once), or the next `LosingQuestions` questions, or `Holding` keeps every call and the questions
    // behind it until `Release`, or `HoldingImports` keeps the imports, whose module is loading, until `ReleaseImports`.
    private sealed class PageRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly Queue<Action> held = new();
        private readonly List<Action> loading = [];
        private int imports;
        private int questions;
        private int lostQuestions;
        private int handles;

        public string? Losing { get; set; }

        public bool Holding { get; set; }

        public int LosingQuestions { get; set; }

        public int LostQuestions => Volatile.Read(ref lostQuestions);

        public List<string> Calls { get; } = [];

        public List<object?[]> Arguments { get; } = [];

        // The calls of the module's handles, each with the number of its handle, in the order the handles were made.
        public List<string> HandleCalls { get; } = [];

        public bool HoldingImports { get; set; }

        // The thread that sends the next update is held until the watch has asked three questions, as a busy server may hold it.
        public bool HoldUpdateUntilAQuestion { get; set; }

        // Runs as an update sent again reaches the page, and waits a moment for what it started.
        public Func<Task>? BeforeAgain { get; set; }

        // The options the module applied last: an update sent again with them is taken once (`keyedAttach` in twin.ts).
        public string? Applied { get; private set; }

        public int Questions => Volatile.Read(ref questions);

        public int Imports => Volatile.Read(ref imports);

        public void ReleaseImports()
        {
            lock (loading)
            {
                HoldingImports = false;
                foreach (Action load in loading)
                {
                    load();
                }
            }
        }

        public void Release()
        {
            lock (held)
            {
                Holding = false;
                while (held.Count > 0)
                {
                    held.Dequeue()();
                }
            }
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            if (identifier == "Object.is")
            {
                return Answer<TValue>("question", null, cancellationToken, default!);
            }

            Calls.Add("import");
            Interlocked.Increment(ref imports);
            lock (loading)
            {
                if (HoldingImports)
                {
                    TaskCompletionSource<TValue> module = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    cancellationToken.Register(() => module.TrySetCanceled(cancellationToken));
                    loading.Add(() => module.TrySetResult((TValue)(object)this));
                    return new ValueTask<TValue>(module.Task);
                }
            }

            return Answer(identifier, null, cancellationToken, (TValue)(object)this);
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        internal ValueTask<TValue> Answer<TValue>(string kind, object?[]? args, CancellationToken cancellationToken, TValue result)
        {
            if (kind == "question" && LosingQuestions > 0)
            {
                LosingQuestions--;
                Interlocked.Increment(ref lostQuestions);
                TaskCompletionSource<TValue> lost = new(TaskCreationOptions.RunContinuationsAsynchronously);
                cancellationToken.Register(() => lost.TrySetCanceled(cancellationToken));
                return new ValueTask<TValue>(lost.Task);
            }

            if (kind == "question" && !Holding)
            {
                Calls.Add("question");
                Interlocked.Increment(ref questions);
                return ValueTask.FromResult(result);
            }

            TaskCompletionSource<TValue> answer = new(TaskCreationOptions.RunContinuationsAsynchronously);
            cancellationToken.Register(() => answer.TrySetCanceled(cancellationToken));
            if (Losing == kind)
            {
                Losing = null;
                return new ValueTask<TValue>(answer.Task);
            }

            lock (held)
            {
                if (Holding)
                {
                    held.Enqueue(() => answer.TrySetResult(result));
                    if (kind == "question")
                    {
                        Calls.Add("question");
                    }

                    return new ValueTask<TValue>(answer.Task);
                }
            }

            answer.TrySetResult(result);
            return new ValueTask<TValue>(answer.Task);
        }

        // The module: `attach` answers with a handle, which records its updates.
        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, object?[]? args) => ModuleCall<TValue>(identifier, CancellationToken.None, args);

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => ModuleCall<TValue>(identifier, cancellationToken, args);

        private ValueTask<TValue> ModuleCall<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            bool again = args is { Length: 6 } && args[5] is true;
            Calls.Add($"attach {args?.Length}{(again ? " again" : string.Empty)}");
            Arguments.Add(args ?? []);
            return Answer("attach", args, cancellationToken, (TValue)(object)new Handle(this, ++handles));
        }

        // A JavaScript object reference: a call through it after its disposal throws, as Microsoft.JSInterop's does.
        private sealed class Handle(PageRuntime page, int number) : IJSObjectReference
        {
            private bool disposed;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                bool again = args is { Length: 4 } && args[3] is true;
                if (identifier == "update" && page.HoldUpdateUntilAQuestion)
                {
                    page.HoldUpdateUntilAQuestion = false;
                    int asked = page.Questions;
                    SpinWait.SpinUntil(() => page.Questions >= asked + 3, TimeSpan.FromSeconds(2));
                }

                if (identifier == "update" && again && page.BeforeAgain is { } before)
                {
                    page.BeforeAgain = null;
                    before().Wait(TimeSpan.FromMilliseconds(500));
                }

                ObjectDisposedException.ThrowIf(disposed, this);
                page.Calls.Add($"{identifier} {args?.Length}{(again ? " again" : string.Empty)}");
                page.HandleCalls.Add($"{number}:{identifier}{(again ? " again" : string.Empty)}");
                page.Arguments.Add(args ?? []);
                if (identifier == "update" && !(again && Equals(args![0], page.Applied)))
                {
                    page.Applied = (string?)args![0];
                }

                return page.Answer(identifier, args, cancellationToken, identifier == "asks" ? (TValue)(object)"yes" : default!);
            }

            public ValueTask DisposeAsync()
            {
                disposed = true;
                return ValueTask.CompletedTask;
            }
        }
    }
}

#pragma warning restore BL0016
