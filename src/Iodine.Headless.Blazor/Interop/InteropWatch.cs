using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// Issue 549 (decision record 21, settled by the fix of issue 549, not by the owner, who may overturn it). Blazor Server sends no
// message again after a connection that dropped and came back, and tells neither side what was lost: the import of a module, the
// attach of a part's script, an update or a dispose, or the answer to one of them. The call then waited for the interop's time
// limit, a minute by default, and many parts never attached at all. The connection keeps its messages in order each way, and the
// page answers a synchronous call before it reads the next one, so a call sent after the others proves them lost once its answer
// comes back without theirs: the mirror of the page's own question (`TwinChannel.whenUnanswered` in twin.ts). The calls of a
// circuit are grouped in rounds; a round still open one tick after it closed is judged by such a question, and its calls that are
// still unanswered when the answer comes are cancelled as lost, so the twin sends them again. The page takes each once
// (`keyedAttach` in twin.ts). WebAssembly loses nothing and has no watch.
/// <summary>Watches the interop calls of one Server circuit for those a dropped connection lost, with their answers.</summary>
internal sealed class InteropWatch
{
    /// <summary>How many times a call is sent again; a circuit whose page never comes back is given up on before.</summary>
    internal const int MaxResends = 10;

    // A cheap synchronous function of the page, which every browser has; its answer is all that matters.
    private const string Question = "Object.is";

    // The interop's own default limit, which a call with a token of its own no longer has. A circuit whose page answers nothing
    // for this long is treated as gone, and its calls get that limit back until the page answers one of them. The review of the
    // issue 549 fixes, 2026-12-20, finding 2: the silence is measured from the first question the page left unanswered since its
    // last answer. Measured from the last answered question, which a healthy circuit never asks, the first question a slow
    // reconnect left unanswered gave up on any circuit older than five minutes, for good.
    private static readonly TimeSpan s_givenUpAfter = TimeSpan.FromMinutes(5);

    private static readonly ConditionalWeakTable<IJSRuntime, InteropWatch> s_watches = new();

#pragma warning disable IOD2005 // Boxed once, at type initialization: the last argument of a call sent again.
    private static readonly object s_again = true;
#pragma warning restore IOD2005

    private static readonly object?[] s_questionArguments = [];

    private readonly IJSRuntime jsRuntime;
    private readonly TimeSpan tick;
    private readonly TimeProvider clock;
    private readonly Lock gate = new();
    private readonly List<InteropRound> closed = [];
    private InteropRound current;
    private DateTimeOffset? silentSince;
    private bool ticking;
    private bool asking;
    private bool gone;
    private bool disconnected;

    private InteropWatch(IJSRuntime jsRuntime, TimeSpan tick, TimeProvider clock)
    {
        this.jsRuntime = jsRuntime;
        this.tick = tick;
        this.clock = clock;
        current = new InteropRound();
    }

    /// <summary>The time between two looks at the open calls; a call is judged between one and two ticks after it was sent.</summary>
    internal static TimeSpan Tick { get; } = TimeSpan.FromSeconds(1);

    /// <summary>The last argument of a call sent again, which tells the page that it may have taken the first.</summary>
    internal static object Again => s_again;

    /// <summary>Gets a value indicating whether the watch gave up on the circuit, whose calls then have the interop's time limit.</summary>
    internal bool HasGivenUp
    {
        get
        {
            lock (gate)
            {
                return gone;
            }
        }
    }

    /// <summary>Gets the watch of a Server circuit's runtime, or <see langword="null"/> where nothing is lost (WebAssembly).</summary>
    /// <param name="jsRuntime">The runtime.</param>
    /// <returns>The watch, created at the first call.</returns>
    internal static InteropWatch? For(IJSRuntime jsRuntime) =>
        TwinModuleCache.IsShared(jsRuntime) ? s_watches.GetValue(jsRuntime, static runtime => new InteropWatch(runtime, Tick, TimeProvider.System)) : null;

    /// <summary>Starts the watch of a runtime with another tick, and another clock, for a test that drives a lost call.</summary>
    /// <param name="jsRuntime">The runtime.</param>
    /// <param name="tick">The tick.</param>
    /// <param name="clock">The clock that measures how long the page answered nothing; the system's by default.</param>
    internal static void StartForTest(IJSRuntime jsRuntime, TimeSpan tick, TimeProvider? clock = null) =>
        s_watches.AddOrUpdate(jsRuntime, new InteropWatch(jsRuntime, tick, clock ?? TimeProvider.System));

    /// <summary>Sends a call in the open round, with the round's token, and tracks it there.</summary>
    /// <remarks>
    /// The call is sent under the watch's lock, so it goes out before the question that judges its round: a call sent after it
    /// would be judged lost by its answer. The interop sends a call when it is made, in the order the calls are made.
    /// </remarks>
    /// <typeparam name="TResult">The call's result.</typeparam>
    /// <param name="target">The module or the handle whose function is called; <see langword="null"/> for the page's own.</param>
    /// <param name="identifier">The function.</param>
    /// <param name="arguments">The arguments.</param>
    /// <returns>The round the call joined and the call, which fails as the interop's call does.</returns>
    internal (InteropRound Round, Task<TResult> Call) Send<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicConstructors | DynamicallyAccessedMemberTypes.PublicFields | DynamicallyAccessedMemberTypes.PublicProperties)] TResult>(IJSObjectReference? target, string identifier, object?[]? arguments)
    {
        lock (gate)
        {
            // A circuit the watch gave up on: its calls have the interop's default time limit again, as before the watch.
            InteropRound round = gone ? InteropRound.Expiring() : current;
            Task<TResult> call;
            try
            {
                call = target is null
                    ? jsRuntime.InvokeAsync<TResult>(identifier, round.Token, arguments).AsTask()
                    : target.InvokeAsync<TResult>(identifier, round.Token, arguments).AsTask();
            }
            catch (Exception exception)
            {
                call = Task.FromException<TResult>(exception);
            }

            if (!gone)
            {
                round.Add(call);
                if (!ticking)
                {
                    ticking = true;
                    _ = RunAsync();
                }
            }
            else if (!disconnected)
            {
                // A page that answers one of these calls is back: the calls after it are watched again.
                _ = call.ContinueWith(static (answered, watch) => ((InteropWatch)watch!).Answered(), this, CancellationToken.None, TaskContinuationOptions.OnlyOnRanToCompletion | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            }

            return (round, call);
        }
    }

    private async Task RunAsync()
    {
        while (true)
        {
            await Task.Delay(tick);
            InteropRound[]? judged = null;
            lock (gate)
            {
                // A round closed at an earlier tick and still open holds a call unanswered for more than a tick.
                closed.RemoveAll(static round => !round.IsOpen);
                bool suspect = closed.Count > 0;
                if (current.IsOpen)
                {
                    closed.Add(current);
                    current = new InteropRound();
                }
                else
                {
                    current.Clear();
                }

                if (closed.Count == 0)
                {
                    ticking = false;
                    return;
                }

                if (suspect && !asking)
                {
                    asking = true;
                    judged = [.. closed];
                }
            }

            if (judged is not null)
            {
                _ = AskAsync(judged);
            }
        }
    }

    private async Task AskAsync(InteropRound[] judged)
    {
        bool answered = false;
        bool runtimeGone = false;
        DateTimeOffset asked = clock.GetUtcNow();
        // A question asked while the connection is down is lost as well; it is given two ticks, and the next tick asks another.
        using (CancellationTokenSource limit = new(tick * 2))
        {
            try
            {
                await jsRuntime.InvokeVoidAsync(Question, limit.Token, s_questionArguments);
                answered = true;
            }
            catch (JSDisconnectedException)
            {
                runtimeGone = true;
            }
            catch (JSException)
            {
                // An answer as well: the page read the question.
                answered = true;
            }
            catch (Exception)
            {
                // The question was lost too, or the runtime cannot ask (a test's): nothing is judged.
            }
        }

        List<InteropRound>? lost = null;
        lock (gate)
        {
            asking = false;
            if (answered)
            {
                silentSince = null;
                foreach (InteropRound round in judged)
                {
                    if (round.IsOpen)
                    {
                        (lost ??= []).Add(round);
                        closed.Remove(round);
                    }
                }
            }
            else if (runtimeGone || clock.GetUtcNow() - (silentSince ??= asked) > s_givenUpAfter)
            {
                gone = true;
                disconnected |= runtimeGone;
                lost = [.. closed, current];
                closed.Clear();
                current = new InteropRound();
            }
        }

        // Outside the lock: the cancellations run the twins' continuations, which send their calls again.
        if (lost is not null)
        {
            foreach (InteropRound round in lost)
            {
                round.Lose(proven: answered);
            }
        }
    }

    // A call of a circuit the watch gave up on was answered: the page is back.
    private void Answered()
    {
        lock (gate)
        {
            if (!disconnected)
            {
                gone = false;
                silentSince = null;
            }
        }
    }
}

/// <summary>The calls of a circuit sent between two ticks of its <see cref="InteropWatch"/>; read and changed under the watch's lock.</summary>
internal sealed class InteropRound
{
    private readonly CancellationTokenSource source;
    private readonly List<Task> calls = [];
    private bool lost;

    internal InteropRound()
        : this(new CancellationTokenSource())
    {
    }

    private InteropRound(CancellationTokenSource source)
    {
        this.source = source;
    }

    /// <summary>The token the round's calls pass to the interop, which the watch cancels when they are lost.</summary>
    internal CancellationToken Token => source.Token;

    /// <summary>Whether the watch proved the round's open calls lost, rather than the interop's time limit ending them.</summary>
    internal bool IsLost => Volatile.Read(ref lost);

    /// <summary>Whether a call of the round still waits for its answer.</summary>
    internal bool IsOpen
    {
        get
        {
            foreach (Task call in calls)
            {
                if (!call.IsCompleted)
                {
                    return true;
                }
            }

            return false;
        }
    }

    /// <summary>A round of a circuit the watch gave up on: its calls have the interop's default time limit, as before the watch.</summary>
    /// <returns>The round.</returns>
    internal static InteropRound Expiring() => new(new CancellationTokenSource(TimeSpan.FromMinutes(1)));

    internal void Add(Task call) => calls.Add(call);

    internal void Clear() => calls.Clear();

    internal void Lose(bool proven)
    {
        Volatile.Write(ref lost, proven);
        source.Cancel();
    }
}
