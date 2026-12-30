using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Rendering;

// RND-ALG-04 as settled by ADR 02 decision 3; ADR 04 §3 (only the synchronous part of a handler can veto), applied to the
// chain by the infrastructure audit's F1 (2026-12-01): mergeEventHandlers calls its own handler right after the
// consumer's returns and never awaits the promise (merge-props/mergeProps.ts:218-237).
/// <summary>Provides the chain that runs attribute handlers in precedence order, stopping when a handler vetoes the rest.</summary>
/// <remarks>
/// <para>
/// Each handler is invoked as Blazor's renderer would invoke it, and the next one runs as soon as the call returns: the
/// chain never waits for a handler's task before the next handler. After each call, if the argument is an
/// <see cref="EventArgs"/> on which <see cref="EventArgsVetoExtensions.PreventPartHandler"/> was called, the rest of the
/// chain is skipped, so only the synchronous part of a handler can veto. A handler that throws, or whose task has already
/// failed when the call returns, stops the chain the same way: the port reads a task faulted inside the call as a
/// synchronous throw (an <see langword="async"/> handler that throws before its first <see langword="await"/>), where
/// Base UI's handler would return a rejected promise and the next handler would still run. The
/// chain's task completes when every handler's task has, or, in a part's event, at the first failure; no failure is lost.
/// </para>
/// <para>
/// When the argument is the shared <see cref="EventArgs.Empty"/> instance, which Blazor delivers for every handler typed
/// <see cref="EventArgs"/> on an argument-less event, the chain passes each handler a fresh <see cref="EventArgs"/> in its
/// place, so a veto stays in this dispatch (audit F7). Shared by <see cref="MergeProps"/> (which closes over two handlers)
/// and the render pipeline (substitute, consumer and part handlers). Every continuation resumes on the caller's context,
/// which is the renderer's.
/// </para>
/// </remarks>
internal static class HandlerChain
{
    /// <summary>Runs up to three handlers in order, stopping at a veto.</summary>
    /// <param name="arg">The event argument passed to each handler.</param>
    /// <param name="first">The handler that runs first, or a value that is not a handler.</param>
    /// <param name="second">The handler that runs second, or a value that is not a handler.</param>
    /// <param name="third">The handler that runs third, or a value that is not a handler.</param>
    /// <returns>A task that completes when every handler that ran has completed, or, in a part's event, at the first failure.</returns>
    public static Task InvokeAsync(object? arg, AttributeValue first, AttributeValue second, AttributeValue third = default)
    {
        if (ReferenceEquals(arg, EventArgs.Empty))
        {
            arg = new EventArgs();
        }

        EventArgs? e = arg as EventArgs;
        Task firstTask = Task.CompletedTask;
        Task secondTask = Task.CompletedTask;
        Task thirdTask = Task.CompletedTask;
        try
        {
            if (first.IsHandler)
            {
                firstTask = first.InvokeAsync(arg);
                if (Stops(firstTask, e))
                {
                    return firstTask;
                }
            }

            if (second.IsHandler)
            {
                secondTask = second.InvokeAsync(arg);
                if (Stops(secondTask, e))
                {
                    return Join(firstTask, secondTask, thirdTask);
                }
            }

            if (third.IsHandler)
            {
                thirdTask = third.InvokeAsync(arg);
            }
        }
        catch (Exception exception)
        {
            return Join(firstTask, secondTask, Task.FromException(exception));
        }

        return Join(firstTask, secondTask, thirdTask);
    }

    // RND-EVT-02
    /// <summary>
    /// Runs a part's chain: the substitute's handler, then the consumer's, then the part's typed handler, stopping at a veto.
    /// </summary>
    /// <typeparam name="TArgs">The type of the event arguments.</typeparam>
    /// <param name="args">The event argument passed to each handler.</param>
    /// <param name="substitute">The substitute element's handler, or a value that is not a handler.</param>
    /// <param name="consumer">The consumer's handler, or a value that is not a handler.</param>
    /// <param name="part">The part's typed handler, which runs last.</param>
    /// <returns>A task that completes when every handler that ran has completed, or, in a part's event, at the first failure.</returns>
    /// <remarks>
    /// The part's handler runs as soon as the consumer's handler returns, before the rest of an asynchronous consumer
    /// handler, as Base UI's own handler does; a veto called after the consumer's first <see langword="await"/> is too late.
    /// </remarks>
    public static Task InvokeAsync<TArgs>(TArgs args, AttributeValue substitute, AttributeValue consumer, Func<TArgs, Task> part)
        where TArgs : EventArgs
    {
        if (ReferenceEquals(args, EventArgs.Empty))
        {
            // The shared instance's type is EventArgs, so TArgs is EventArgs here.
            args = (TArgs)new EventArgs();
        }

        Task substituteTask = Task.CompletedTask;
        Task consumerTask = Task.CompletedTask;
        Task partTask;
        try
        {
            if (substitute.IsHandler)
            {
                substituteTask = substitute.InvokeAsync(args);
                if (Stops(substituteTask, args))
                {
                    return substituteTask;
                }
            }

            if (consumer.IsHandler)
            {
                consumerTask = consumer.InvokeAsync(args);
                if (Stops(consumerTask, args))
                {
                    return Join(substituteTask, consumerTask, Task.CompletedTask);
                }
            }

            partTask = part(args);
        }
        catch (Exception exception)
        {
            return Join(substituteTask, consumerTask, Task.FromException(exception));
        }

        return Join(substituteTask, consumerTask, partTask);
    }

    // RND-EVT-02
    /// <summary>
    /// Combines <paramref name="first"/> and <paramref name="second"/> into one callback value that runs them in that order;
    /// this is the public merge's chain.
    /// </summary>
    /// <param name="first">The handler that runs first.</param>
    /// <param name="second">The handler that runs second.</param>
    /// <returns>
    /// <paramref name="first"/> when <paramref name="second"/> is not a handler; <paramref name="second"/> when
    /// <paramref name="first"/> is not a handler; otherwise, a new callback that runs both, stopping at a veto.
    /// </returns>
    public static AttributeValue Chain(AttributeValue first, AttributeValue second)
    {
        if (!second.IsHandler)
        {
            return first;
        }

        if (!first.IsHandler)
        {
            return second;
        }

        return new AttributeValue(new EventCallback(null, new Func<EventArgs?, Task>(e => InvokeAsync(e, first, second))));
    }

    // A task that failed or was canceled inside the call is a synchronous failure: it stops the chain as a throw does.
    private static bool Stops(Task task, EventArgs? e) => task.IsFaulted || task.IsCanceled || (e is not null && e.PartHandlerPrevented());

    private static Task Join(Task first, Task second, Task third)
    {
        if (first.IsCompletedSuccessfully && second.IsCompletedSuccessfully)
        {
            return third;
        }

        return JoinAsync(first, second, third);
    }

    // Every task is awaited in chain order or observed, and every failure surfaces: one as itself, several
    // as one ConsumerFailures that PartBase dispatches once (review item 4; an error boundary disposes the part at the first
    // exception it receives, so a second dispatch would find it gone). In a part's event a failure waits for no handler that
    // still runs (ADR 05 Amendments 2026-12-30). The awaits keep the caller's context (audit F2): on Server that is the
    // renderer's, which the handlers' state writes need.
    private static Task JoinAsync(Task first, Task second, Task third) => ConsumerTasks.JoinAsync([first, second, third], ConsumerTasks.ScopeOwner);
}
