namespace Iodine.Headless.Blazor.Rendering;

// The scenario suite, 2026-12-15 (the render backlog). Blazor Server stops rendering while ten batches wait for the client's
// acknowledgement (CircuitOptions.MaxBufferedUnacknowledgedRenderBatches) and queues what components ask for meanwhile: a
// screen a timer renders, or plain typing, on a slow connection. A consumer's callback has then stored the new value, and
// the render that brings it back as a parameter comes a round trip later, where on a quiet circuit and on WebAssembly it
// runs inside the callback. A part that compares its parameter with the value it asked for waits for its turn first;
// otherwise it reads the consumer's acceptance as a refusal and takes the user's edit back.
/// <summary>Tells a part when the renders asked for before a point have run, which a busy circuit holds back.</summary>
/// <param name="stateHasChanged">The part's <c>StateHasChanged</c>.</param>
internal sealed class RenderTurn(Action stateHasChanged)
{
    private TaskCompletionSource? waiting;
    private TaskCompletionSource? held;
    private int renders;
    private bool ended;

    /// <summary>Reports that the part rendered, or that it will not render again.</summary>
    public void Rendered()
    {
        renders++;
        if (waiting is { } turn)
        {
            waiting = null;
            turn.SetResult();
        }
    }

    // A question from the page can come after the part has gone: its twin lives until the page has let go of the part's handle. A part that
    // has gone renders nothing, so what waited for its render from then on waited for ever.
    /// <summary>Reports that the part has gone: what waits goes on, and nothing waits any more.</summary>
    public void End()
    {
        ended = true;
        Rendered();
    }

    // ADR 04 Amendments 2026-12-25, "the application's event behind edits that wait for a render". The work goes on inside this call, not
    // after it: Blazor's dispatch of the event is the circuit's next message.
    /// <summary>Lets the work that waits in <see cref="ReachOrGoAheadAsync"/> go on without the render.</summary>
    public void GoAhead()
    {
        if (held is { } work)
        {
            held = null;
            work.SetResult();
        }
    }

    /// <summary>Renders the part, behind every render asked for before it.</summary>
    /// <returns>A completed task when the renderer ran the render at once, or the part has gone; otherwise a task that completes after it.</returns>
    public Task ReachAsync()
    {
        if (ended)
        {
            return Task.CompletedTask;
        }

        int before = renders;
        stateHasChanged();
        if (renders != before)
        {
            return Task.CompletedTask;
        }

        // The waiting work resumes after the batch, not inside the part's render.
        waiting ??= new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        return waiting.Task;
    }

    /// <summary>Renders the part as <see cref="ReachAsync"/> does, for work that <see cref="GoAhead"/> can let go on before the render.</summary>
    /// <returns>A completed task when the renderer ran the render at once; otherwise a task that completes after it, or with <see cref="GoAhead"/>.</returns>
    public Task ReachOrGoAheadAsync()
    {
        Task reached = ReachAsync();
        if (reached.IsCompleted)
        {
            return reached;
        }

        if (held is null)
        {
            held = new TaskCompletionSource();
            _ = GoAheadAfterAsync(reached, held);
        }

        return held.Task;
    }

    // The render lets the work go on behind its batch, as work of its own. GoAhead can come before that, and then runs it at once.
    private async Task GoAheadAfterAsync(Task reached, TaskCompletionSource work)
    {
        await reached;
        if (ReferenceEquals(held, work))
        {
            GoAhead();
        }
    }
}
