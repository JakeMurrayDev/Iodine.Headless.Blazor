namespace Iodine.Headless.Blazor.Interop;

// ADR 04 Amendments 2026-12-29, "the answer to a list's close comes behind its renders". A part's render ends the wait for it in the middle of
// its batch, and the interop of Blazor Server answers a task as soon as it ends, on another thread. Where that render was due ahead of the
// application's, the answer could pass the change it answers for. Awaited on the renderer's own context, it goes on behind the batch.
/// <summary>Holds a twin's answer to the page back until the renders it answers for are on their way.</summary>
internal static class TwinAnswer
{
    /// <summary>Asks for the renders and answers behind their batch.</summary>
    /// <param name="settler">Completes with the renders, or <see langword="null"/> where nothing waits.</param>
    /// <returns>The task the twin's method returns.</returns>
    public static Task BehindRendersAsync(Func<Task>? settler)
    {
        Task settled = settler?.Invoke() ?? Task.CompletedTask;
        return settled.IsCompleted ? settled : BehindBatchAsync(settled);
    }

    private static async Task BehindBatchAsync(Task settled) => await settled;
}
