using System.Runtime.ExceptionServices;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// ADR 04 §3 applied to consumer change callbacks (orchestrator decision under the owner's delegation, 2026-12-01; ADR 05
// Amendments 2026-12-01): Base UI's onValueChange and onOpenChange are synchronous, so the library reads cancel() after
// the synchronous part of the consumer's callback, commits at once, and only observes the rest.
/// <summary>
/// Collects the asynchronous rests of consumer callbacks the library does not wait for, so their failures still reach the
/// renderer through the component that owns the request.
/// </summary>
/// <remarks>
/// <para>
/// A scope is opened with <see cref="Open"/> and closed with <see cref="Close"/> around a synchronous call on one
/// dispatcher: a part's event dispatch (<c>PartBase</c>) or <see cref="Run{TArg}"/>. <see cref="Defer(Task, IConsumerTaskOwner)"/> hands a pending
/// task to the innermost open scope; <see cref="Close"/> returns the tasks handed to that scope as one task, which the
/// opener awaits after its own work, so a failure surfaces in its dispatch. A scope belongs to the synchronization context
/// that was current when it opened (review item 1, 2026-12-01): a renderer's dispatcher runs work inline on the calling
/// thread when it is idle, so another circuit's work can run on the thread inside the scope, and it must neither see the
/// scope nor hand it a rest.
/// </para>
/// <para>
/// Outside a scope (a module's decision or report, a timer), a rest goes to the owner of the request: the part that created
/// the <see cref="Controlled{T}"/>, captured at its construction from <see cref="CurrentOwner"/>, which a part sets while its
/// parameters are set (<see cref="EnterOwner"/>, review item 2), or the store or root that passed itself. Its failure is
/// dispatched through the owner's <c>DispatchExceptionAsync</c>, so its error boundary or the renderer receives it on both
/// render modes. An owner that can no longer dispatch (gone with its subtree or its circuit) has the failure logged as an
/// unhandled error through its logger, as Base UI's unhandled rejection is reported (re-review item 3). A request whose
/// state has no owner at all (a <see cref="Controlled{T}"/> a consumer created) posts the failure to the synchronization
/// context current at the call, and with none leaves it to <see cref="TaskScheduler.UnobservedTaskException"/>.
/// </para>
/// <para>The scopes cost nothing until a task is deferred: the list is allocated once per thread, at the first deferral.</para>
/// </remarks>
internal static partial class ConsumerTasks
{
    [ThreadStatic]
    private static List<Task>? s_deferred;

    [ThreadStatic]
    private static int s_depth;

    [ThreadStatic]
    private static SynchronizationContext? s_scopeContext;

    [ThreadStatic]
    private static IConsumerTaskOwner? s_scopeOwner;

    [ThreadStatic]
    private static IConsumerTaskOwner? s_owner;

    [ThreadStatic]
    private static SynchronizationContext? s_ownerContext;

    /// <summary>Gets a value indicating whether a scope of the current synchronization context is open on this thread.</summary>
    /// <value><see langword="true"/> while such a scope is open; otherwise, <see langword="false"/>.</value>
    public static bool InScope => s_depth > 0 && ReferenceEquals(s_scopeContext, SynchronizationContext.Current);

    /// <summary>Gets the part whose event the innermost open scope belongs to, for the current synchronization context.</summary>
    /// <value>The owner <see cref="Open"/> was given, or <see langword="null"/> outside a scope.</value>
    public static IConsumerTaskOwner? ScopeOwner => InScope ? s_scopeOwner : null;

    /// <summary>Gets the part whose parameters are being set on this thread, for the current synchronization context.</summary>
    /// <value>The owner a <see cref="Controlled{T}"/> created now routes its rests' failures to, or <see langword="null"/>.</value>
    public static IConsumerTaskOwner? CurrentOwner =>
        s_owner is { } owner && ReferenceEquals(s_ownerContext, SynchronizationContext.Current) ? owner : null;

    /// <summary>Opens a scope that belongs to the current synchronization context.</summary>
    /// <param name="owner">The part whose event it is, which is told what fails after the first failure, or <see langword="null"/> to wait for every task.</param>
    /// <returns>The mark to pass to <see cref="Close"/>.</returns>
    public static ScopeMark Open(IConsumerTaskOwner? owner = null)
    {
        SynchronizationContext? context = SynchronizationContext.Current;
        ScopeMark mark = new(s_deferred?.Count ?? 0, s_depth, s_scopeContext, s_scopeOwner);
        s_depth = s_depth > 0 && ReferenceEquals(s_scopeContext, context) ? s_depth + 1 : 1;
        s_scopeContext = context;
        s_scopeOwner = owner;
        return mark;
    }

    /// <summary>Closes the scope <see cref="Open"/> returned <paramref name="mark"/> for, restoring the scope around it.</summary>
    /// <param name="mark">The mark <see cref="Open"/> returned.</param>
    /// <returns>
    /// <see langword="null"/> when no task was deferred in the scope; otherwise, a task that completes when every deferred
    /// task has, or, in a scope with an owner, at the first failure, surfacing their failures (several as one
    /// <see cref="ConsumerFailures"/>).
    /// </returns>
    public static Task? Close(ScopeMark mark)
    {
        IConsumerTaskOwner? owner = s_scopeOwner;
        s_depth = mark.Depth;
        s_scopeContext = mark.Context;
        s_scopeOwner = mark.Owner;
        List<Task>? deferred = s_deferred;
        if (deferred is null || deferred.Count <= mark.Count)
        {
            return null;
        }

        int count = deferred.Count - mark.Count;
        Task joined = count == 1 ? deferred[mark.Count] : JoinAsync(deferred.GetRange(mark.Count, count), owner);
        deferred.RemoveRange(mark.Count, count);
        return joined;
    }

    /// <summary>Makes <paramref name="owner"/> the owner that state created on this thread captures, until <see cref="ExitOwner"/>.</summary>
    /// <param name="owner">The part whose parameters are being set.</param>
    /// <returns>The mark to pass to <see cref="ExitOwner"/>.</returns>
    public static OwnerMark EnterOwner(IConsumerTaskOwner owner)
    {
        OwnerMark mark = new(s_owner, s_ownerContext);
        s_owner = owner;
        s_ownerContext = SynchronizationContext.Current;
        return mark;
    }

    /// <summary>Restores the owner <see cref="EnterOwner"/> replaced.</summary>
    /// <param name="mark">The mark <see cref="EnterOwner"/> returned.</param>
    public static void ExitOwner(OwnerMark mark)
    {
        s_owner = mark.Owner;
        s_ownerContext = mark.Context;
    }

    /// <summary>Ends <paramref name="owner"/>'s turn as the current owner when it starts rendering.</summary>
    /// <param name="owner">The part that renders.</param>
    /// <remarks>The components its render creates are not its own: their state must not capture it.</remarks>
    public static void SuspendOwner(IConsumerTaskOwner owner)
    {
        if (ReferenceEquals(s_owner, owner))
        {
            s_owner = null;
        }
    }

    /// <summary>Hands the rest of a consumer callback to the innermost open scope, or to the request's owner.</summary>
    /// <param name="rest">The task the consumer's callback returned, still running.</param>
    /// <param name="owner">The owner of the request's state, or <see langword="null"/> for none.</param>
    /// <remarks>A task that completed successfully is dropped.</remarks>
    public static void Defer(Task rest, IConsumerTaskOwner? owner = null)
    {
        if (rest.IsCompletedSuccessfully)
        {
            return;
        }

        if (InScope)
        {
            (s_deferred ??= []).Add(rest);
            return;
        }

        SynchronizationContext? context = SynchronizationContext.Current;
        _ = owner is null ? ObserveUnownedAsync(rest, context) : ObserveOwnedAsync(rest, owner);
    }

    // ADR 16 rule 7: a caller awaits this instead of holding the callback's task in a local, which a Debug build hoists into its
    // state machine (16 B per keystroke in combobox.virtualize.spec.ts's budget on Server).
    /// <summary>Returns what the library waits for of a consumer callback: its synchronous part only.</summary>
    /// <param name="callback">The task the consumer's callback returned.</param>
    /// <param name="owner">The owner of the request, or <see langword="null"/> for none.</param>
    /// <returns>
    /// <paramref name="callback"/> when it has completed, so a failure of its synchronous part fails the caller; otherwise, a
    /// completed task, after handing the rest to <see cref="Defer(Task, IConsumerTaskOwner)"/>.
    /// </returns>
    public static Task SynchronousPart(Task callback, IConsumerTaskOwner? owner)
    {
        if (callback.IsCompleted)
        {
            return callback;
        }

        Defer(callback, owner);
        return Task.CompletedTask;
    }

    /// <summary>Runs <paramref name="start"/> inside a scope.</summary>
    /// <typeparam name="TArg">The type of the argument.</typeparam>
    /// <param name="start">The call that may run consumer callbacks, such as a popup store's open change for a request.</param>
    /// <param name="arg">The argument passed to <paramref name="start"/>.</param>
    /// <returns>
    /// A task that completes when the task <paramref name="start"/> returned and every rest deferred during the call have
    /// completed, surfacing their failures; the caller observes it as it observed the task before.
    /// </returns>
    public static Task Run<TArg>(Func<TArg, Task> start, TArg arg)
    {
        ScopeMark mark = Open();
        Task task;
        Task? rests;
        try
        {
            task = start(arg);
        }
        catch (Exception exception)
        {
            task = Task.FromException(exception);
        }
        finally
        {
            rests = Close(mark);
        }

        return rests is null ? task : JoinAsync(new[] { task, rests });
    }

    /// <summary>Observes a task the caller does not await, dispatching its failure to the part.</summary>
    /// <param name="task">The task to observe.</param>
    /// <param name="dispatchException">The part's <c>DispatchExceptionAsync</c>, which routes a failure to its error boundary or the renderer.</param>
    /// <remarks>
    /// The shared form of the <c>Observe</c> helpers parts and behaviors write for a call they start and do not await: a task
    /// that already failed is dispatched at once and a running one when it fails (several failures as one
    /// <see cref="ConsumerFailures"/>, since an error boundary disposes its subtree at the first exception it receives); a
    /// canceled task is ignored.
    /// </remarks>
    public static void Observe(Task task, Func<Exception, Task> dispatchException)
    {
        if (task.IsCompletedSuccessfully || task.IsCanceled)
        {
            return;
        }

        _ = ObserveAsync(task, dispatchException);
    }

    // The sweep of the families' fire-and-forget calls (2026-12-02; ADR 05 Amendments 2026-12-02): a part's report of a
    // module, a twin's event or an imperative call it does not await goes to the part as the owner of the work, the path a
    // change callback's rest takes, so a part that is gone has the failure logged instead of losing it, and the steady state
    // (a completed task) allocates nothing: the part passes itself, not a delegate.
    /// <summary>Observes a task the caller does not await, dispatching its failure to <paramref name="owner"/>.</summary>
    /// <param name="task">The task to observe.</param>
    /// <param name="owner">The component the work belongs to.</param>
    /// <remarks>
    /// A task that completed successfully or was canceled is ignored. A failure goes to the owner's
    /// <see cref="IConsumerTaskOwner.DispatchConsumerFailureAsync"/>; when the owner can no longer dispatch, it is logged as an
    /// unhandled error through the owner's <see cref="IConsumerTaskOwner.ConsumerFailureLogger"/>.
    /// </remarks>
    public static void Observe(Task task, IConsumerTaskOwner owner)
    {
        if (task.IsCompletedSuccessfully || task.IsCanceled)
        {
            return;
        }

        _ = ObserveOwnedAsync(task, owner);
    }

    /// <summary>Observes a task as <see cref="Observe(Task, IConsumerTaskOwner)"/> does, for work that comes behind it.</summary>
    /// <param name="task">The task to observe.</param>
    /// <param name="owner">The component the work belongs to.</param>
    /// <returns>A task that completes once the task ended and its failure was dispatched; it never carries that failure.</returns>
    public static Task Observed(Task task, IConsumerTaskOwner owner) =>
        task.IsCompletedSuccessfully || task.IsCanceled ? Task.CompletedTask : ObserveOwnedAsync(task, owner);

    /// <summary>Runs <paramref name="work"/> through <paramref name="invokeAsync"/> without awaiting it, and observes it.</summary>
    /// <param name="invokeAsync">The owner's <c>InvokeAsync</c>.</param>
    /// <param name="work">The work, such as applying a module's report.</param>
    /// <param name="dispatchException">The part's <c>DispatchExceptionAsync</c>.</param>
    /// <remarks>
    /// A renderer's dispatcher runs the work inline when the caller is already on it (every report on Server, every call on
    /// WebAssembly), so a synchronous throw would escape to the caller, the module's interop call; it is the task's failure
    /// instead, dispatched as <see cref="Observe(Task, Func{Exception, Task})"/> dispatches it.
    /// </remarks>
    public static void Observe(Func<Func<Task>, Task> invokeAsync, Func<Task> work, Func<Exception, Task> dispatchException) =>
        Observe(Start(invokeAsync, work), dispatchException);

    /// <summary>Runs <paramref name="work"/> through <paramref name="invokeAsync"/> without awaiting it, and observes it for <paramref name="owner"/>.</summary>
    /// <param name="invokeAsync">The owner's <c>InvokeAsync</c>.</param>
    /// <param name="work">The work, such as applying a module's report.</param>
    /// <param name="owner">The component the work belongs to.</param>
    /// <remarks>A synchronous throw is the task's failure, as in <see cref="Observe(Func{Func{Task}, Task}, Func{Task}, Func{Exception, Task})"/>.</remarks>
    public static void Observe(Func<Func<Task>, Task> invokeAsync, Func<Task> work, IConsumerTaskOwner owner) =>
        Observe(Start(invokeAsync, work), owner);

    /// <summary>Hands the rest of a consumer handler to the innermost open scope, or observes it for the part.</summary>
    /// <param name="rest">The task the consumer's handler returned, still running.</param>
    /// <param name="dispatchException">The part's <c>DispatchExceptionAsync</c>.</param>
    /// <remarks>
    /// The form of <see cref="Defer(Task, IConsumerTaskOwner)"/> for a behavior, which holds its part's dispatch and not the
    /// part: in the part's own event dispatch the rest joins the task the renderer awaits, as the handler of a plain element
    /// does, so its failure finds the error boundary even when the part has left the page by then.
    /// </remarks>
    public static void Defer(Task rest, Func<Exception, Task> dispatchException)
    {
        if (InScope)
        {
            Defer(rest);
            return;
        }

        Observe(rest, dispatchException);
    }

    // Re-review item 3 (ADR 05 Amendments 2026-12-01), for every owner since ADR 05 Amendments 2026-12-30: an owner that is gone
    // (disposed with its subtree or its circuit) has no boundary of its own left; posting to the context would end a live
    // circuit past its other boundaries, and on WebAssembly lose the failure. It is logged as an unhandled error instead.
    /// <summary>Hands a failure to its owner, and logs it as an unhandled error when the owner can no longer dispatch it.</summary>
    /// <param name="owner">The component the work belongs to.</param>
    /// <param name="exception">The failure.</param>
    /// <returns>A task that completes when the failure was dispatched or logged; it never fails.</returns>
    public static async Task DispatchOrLogAsync(IConsumerTaskOwner owner, Exception exception)
    {
        try
        {
            await owner.DispatchConsumerFailureAsync(exception);
        }
        catch (Exception)
        {
            Log(owner.ConsumerFailureLogger, exception);
        }
    }

    /// <summary>Hands a failure to a component's error handling, and logs it as an unhandled error once the component is gone.</summary>
    /// <param name="dispatchException">The <c>DispatchExceptionAsync</c> the component inherits from <c>ComponentBase</c>.</param>
    /// <param name="exception">The failure.</param>
    /// <param name="logger">The component's logger, or <see langword="null"/> for none.</param>
    /// <returns>A task that completes when the failure was dispatched or logged.</returns>
    /// <remarks>
    /// The renderer refuses a component it no longer has with an exception of its own, which would replace the failure. The
    /// failure itself, which the renderer of a static page throws back, stays the caller's.
    /// </remarks>
    public static async Task DispatchOrLogAsync(Func<Exception, Task> dispatchException, Exception exception, ILogger? logger)
    {
        try
        {
            await dispatchException(exception);
        }
        catch (Exception refusal) when (!ReferenceEquals(refusal, exception))
        {
            Log(logger, exception);
        }
    }

    /// <summary>Logs a failure no component is left to take, as an unhandled error.</summary>
    /// <param name="logger">The logger, or <see langword="null"/> for none.</param>
    /// <param name="exception">The failure.</param>
    public static void Log(ILogger? logger, Exception exception)
    {
        if (logger is not null)
        {
            LogUnhandledFailure(logger, exception);
        }
    }

    /// <summary>Awaits <paramref name="tasks"/> in order and surfaces their failures.</summary>
    /// <param name="tasks">The tasks.</param>
    /// <returns>
    /// A task that completes when every task has: faulted with the one failure, or with a <see cref="ConsumerFailures"/> when
    /// several failed; canceled when the only unsuccessful ones were canceled.
    /// </returns>
    internal static async Task JoinAsync(IReadOnlyList<Task> tasks)
    {
        List<Exception>? failures = null;
        ExceptionDispatchInfo? cancellation = null;
        ExceptionDispatchInfo? single = null;
        for (int index = 0; index < tasks.Count; index++)
        {
            Task task = tasks[index];
            try
            {
                await task;
            }
            catch (Exception exception) when (task.IsCanceled)
            {
                cancellation ??= ExceptionDispatchInfo.Capture(exception);
            }
            catch (Exception exception)
            {
                single ??= ExceptionDispatchInfo.Capture(exception);
                failures ??= [];
                if (exception is ConsumerFailures nested)
                {
                    failures.AddRange(nested.InnerExceptions);
                }
                else
                {
                    failures.Add(exception);
                }
            }
        }

        if (failures is { Count: > 1 })
        {
            throw new ConsumerFailures(failures);
        }

        single?.Throw();
        cancellation?.Throw();
    }

    // The fourth review of 2026-12-29, E5: a handler that awaits an answer runs for as long as nobody gives it, so the failure of
    // the callback beside it does not wait for it (ADR 05 Amendments 2026-12-30).
    /// <summary>Awaits <paramref name="tasks"/> until every one has completed or one has failed, and surfaces their failures.</summary>
    /// <param name="tasks">The tasks.</param>
    /// <param name="late">The owner that is told what fails after the first failure, or <see langword="null"/> to wait for every task.</param>
    /// <returns>A task that ends as that of <see cref="JoinAsync(IReadOnlyList{Task})"/>, for the tasks that have completed by then.</returns>
    internal static async Task JoinAsync(List<Task> tasks, IConsumerTaskOwner? late)
    {
        if (late is not null)
        {
            while (!tasks.Exists(static task => task.IsFaulted) && tasks.FindAll(static task => !task.IsCompleted) is { Count: > 0 } pending)
            {
                await Task.WhenAny(pending);
            }

            if (tasks.Exists(static task => !task.IsCompleted))
            {
                // What fails in the same turn joins this failure: an error boundary disposes the part at the first exception.
                await Task.Yield();
                List<Task> running = tasks.FindAll(static task => !task.IsCompleted);
                tasks.RemoveAll(running.Contains);
                running.ForEach(task => Observe(task, late));
            }
        }

        await JoinAsync(tasks);
    }

    private static Task Start(Func<Func<Task>, Task> invokeAsync, Func<Task> work)
    {
        try
        {
            return invokeAsync(work);
        }
        catch (Exception exception)
        {
            return Task.FromException(exception);
        }
    }

    private static async Task ObserveAsync(Task task, Func<Exception, Task> dispatchException)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await dispatchException(exception);
        }
    }

    // The continuation resumes on the context of the call, the owner's dispatcher (none on WebAssembly).
    private static async Task ObserveOwnedAsync(Task rest, IConsumerTaskOwner owner)
    {
        try
        {
            await rest;
        }
        catch (Exception exception) when (!rest.IsCanceled)
        {
            await DispatchOrLogAsync(owner, exception);
        }
    }

    private static async Task ObserveUnownedAsync(Task rest, SynchronizationContext? context)
    {
        try
        {
            await rest;
        }
        catch (Exception exception) when (!rest.IsCanceled && context is not null)
        {
            Post(context, exception);
        }
    }

    [LoggerMessage(EventId = 2, EventName = "ConsumerCallbackFailed", Level = LogLevel.Error,
        Message = "Iodine: a consumer callback failed after the component that owns its request was gone.")]
    private static partial void LogUnhandledFailure(ILogger logger, Exception exception);

    private static void Post(SynchronizationContext context, Exception exception)
    {
        ExceptionDispatchInfo failure = ExceptionDispatchInfo.Capture(exception);
        context.Post(static state => ((ExceptionDispatchInfo)state!).Throw(), failure);
    }

    /// <summary>Where a scope's deferred tasks start, and the scope it was opened inside.</summary>
    /// <param name="Count">The number of deferred tasks when the scope opened.</param>
    /// <param name="Depth">The depth of the scope it was opened inside.</param>
    /// <param name="Context">The synchronization context of the scope it was opened inside.</param>
    /// <param name="Owner">The owner of the scope it was opened inside.</param>
    internal readonly record struct ScopeMark(int Count, int Depth, SynchronizationContext? Context, IConsumerTaskOwner? Owner);

    /// <summary>The owner and its context that <see cref="EnterOwner"/> replaced.</summary>
    /// <param name="Owner">The previous owner.</param>
    /// <param name="Context">The previous owner's synchronization context.</param>
    internal readonly record struct OwnerMark(IConsumerTaskOwner? Owner, SynchronizationContext? Context);
}

/// <summary>The component a request's state belongs to, which takes the failures of its consumer callbacks' rests.</summary>
internal interface IConsumerTaskOwner
{
    /// <summary>Gets the logger that records a failure the owner can no longer dispatch, as an unhandled error.</summary>
    ILogger? ConsumerFailureLogger { get; }

    /// <summary>Routes a failure to the owner's error handling: its error boundary, or the renderer.</summary>
    /// <param name="exception">The failure.</param>
    /// <returns>A task that completes when the failure was dispatched; it fails when the owner can no longer dispatch.</returns>
    Task DispatchConsumerFailureAsync(Exception exception);
}

/// <summary>
/// The failures of several handlers or consumer callbacks of one dispatch, in the order their handlers ran, dispatched as one
/// exception: an error boundary disposes its subtree at the first exception it receives, so a second dispatch from the same
/// part would find it gone.
/// </summary>
internal sealed class ConsumerFailures : AggregateException
{
    /// <summary>Initializes a new instance of the <see cref="ConsumerFailures"/> class.</summary>
    /// <param name="failures">The failures, in the order their handlers ran.</param>
    public ConsumerFailures(IEnumerable<Exception> failures)
        : base("More than one handler or consumer callback of one dispatch failed.", failures)
    {
    }
}
