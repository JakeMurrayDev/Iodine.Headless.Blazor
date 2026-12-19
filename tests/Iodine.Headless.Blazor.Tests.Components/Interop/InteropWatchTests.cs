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

    // A page on a Server connection: it answers each call in the order it came, unless the connection takes the next call of the
    // kind named by `Losing` (once), or `Holding` keeps every call and the questions behind it until `Release`, or
    // `HoldingImports` keeps the imports, whose module is loading, until `ReleaseImports`.
    private sealed class PageRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly Queue<Action> held = new();
        private readonly List<Action> loading = [];
        private int imports;

        public string? Losing { get; set; }

        public bool Holding { get; set; }

        public List<string> Calls { get; } = [];

        public List<object?[]> Arguments { get; } = [];

        public bool HoldingImports { get; set; }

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
            if (kind == "question" && !Holding)
            {
                Calls.Add("question");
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
            return Answer("attach", args, cancellationToken, (TValue)(object)new Handle(this));
        }

        private sealed class Handle(PageRuntime page) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                bool again = args is { Length: 4 } && args[3] is true;
                page.Calls.Add($"{identifier} {args?.Length}{(again ? " again" : string.Empty)}");
                page.Arguments.Add(args ?? []);
                return page.Answer(identifier, args, cancellationToken, default(TValue)!);
            }

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}

#pragma warning restore BL0016
