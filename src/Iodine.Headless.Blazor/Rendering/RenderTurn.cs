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
    private int renders;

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

    /// <summary>Renders the part, behind every render asked for before it.</summary>
    /// <returns>A completed task when the renderer ran the render at once; otherwise a task that completes after it.</returns>
    public Task ReachAsync()
    {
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
}
