using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// ADR 09: the twin-attachment helper every popup family's parts share (tracks 6, 7 and 8), in Interop/ beside its twin
// (settled by the orchestrator 2026-10-28, track 5's early review item 7).
// ADR 04 Amendments 2026-10-27 (the `popup` row): one PopupTwin per part, attached after the render that created the part's
// element and, under a portal, after the portal's move (design point 3 of M4 track 1); an unchanged options record sends
// nothing (ADR 16 rule 7). A render during the pending first attach awaits it, as TwinBase hands a repeated attach the
// pending handle; "attached" is signalled only by the attach that started it (issue 132). The newest render's options win
// (ADR 04 Amendments 2026-12-17): the renders that wait for one attach resume in no set order, newest first but
// for one on WebAssembly, so a render older than the one whose options the module has sends nothing.
/// <summary>Attaches a part's <c>popup</c> handle and sends its options when they changed.</summary>
internal sealed class PopupModuleAttachment : IAsyncDisposable
{
    private LazySignal attachedSignal;
    private TwinHandle<PopupOptions>? handle;
    private string? attachedId;
    private string? targetId;
    private PopupOptions? sent;
    private int calls;
    private int sentCall;
    private Task? attaching;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="PopupModuleAttachment"/> class.</summary>
    /// <param name="jsRuntime">The JavaScript runtime.</param>
    public PopupModuleAttachment(IJSRuntime jsRuntime)
    {
        Twin = new PopupTwin(jsRuntime) { FollowsElement = true };
    }

    /// <summary>Gets the part's twin, whose reports the part subscribes to.</summary>
    public PopupTwin Twin { get; }

    /// <summary>Gets a task that completes when the handle has attached the first time.</summary>
    public Task Attached => attachedSignal.Task;

    /// <summary>Gets the number of option records sent after the attach.</summary>
    public int Updates { get; private set; }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        await Twin.DisposeAsync();
    }

    // The infrastructure audit's F11 (2026-12-01): Base UI's popup effects take the element as a dependency, so a part whose
    // element is re-created (a Render substitute that switches tag, a keyed re-creation) re-attaches to the new one; and a
    // failed attach is reported to the render that started it, the next render attaching again (issue 375's pattern).
    /// <summary>
    /// Attaches the handle to <paramref name="element"/>, re-attaching when the element was replaced, or sends
    /// <paramref name="options"/> when they changed.
    /// </summary>
    /// <param name="element">The part's element.</param>
    /// <param name="options">The options of this render.</param>
    /// <param name="movedFrom">
    /// The trigger a positioner's open popup moved from, which its handle attaches with before it hears the current one;
    /// <see langword="null"/>, the default, when the popup has not moved.
    /// </param>
    /// <returns>A task that completes when the attach or the update was sent; it fails when this render's attach failed.</returns>
    public async Task SyncAsync(ElementReference element, PopupOptions options, string? movedFrom = null)
    {
        int call = ++calls;
        targetId = element.Id;
        while (!disposed && (handle is null || !string.Equals(attachedId, element.Id, StringComparison.Ordinal)))
        {
            if (!string.Equals(targetId, element.Id, StringComparison.Ordinal))
            {
                // A later render brought another element; its call owns the attachment now.
                return;
            }

            if (handle is { } previous)
            {
                // The old handle drives a detached element: it goes, and the module attaches to the new one.
                handle = null;
                attachedId = null;
                sent = null;
                await previous.DisposeAsync();
                continue;
            }

            // One attach however many renders come before it completes; it is cleared once it completed, a failed one
            // included, so the next render attaches again (an attach that completes inside the call is cleared here too).
            Task pending = attaching ??= AttachAsync(element, movedFrom is null ? options : options with { Positioner = options.Positioner! with { ActiveTriggerId = movedFrom } }, call);
            try
            {
                await pending;
            }
            finally
            {
                if (ReferenceEquals(attaching, pending))
                {
                    attaching = null;
                }
            }
        }

        if (!disposed && handle is not null && string.Equals(attachedId, element.Id, StringComparison.Ordinal))
        {
            await SendAsync(handle, options, call);
        }
    }

    // The final review of 2026-12-03 (ADR 04 Amendments 2026-12-03): a trigger with no element when it answers a guard close
    // still tells the role it attached, so the role releases the session close it claimed.
    /// <summary>Sends changed options to the handle already attached, whatever element the part renders now.</summary>
    /// <param name="options">The options.</param>
    /// <returns>A task that completes when the update was sent; at once when no handle is attached or nothing changed.</returns>
    public async Task UpdateAttachedAsync(PopupOptions options)
    {
        int call = ++calls;
        if (!disposed && handle is not null)
        {
            await SendAsync(handle, options, call);
        }
    }

    // Equal options count as the call's own: an older render that still waits must not send over them.
    private ValueTask SendAsync(TwinHandle<PopupOptions> attached, PopupOptions options, int call)
    {
        if (call < sentCall)
        {
            return ValueTask.CompletedTask;
        }

        sentCall = call;
        if (options == sent)
        {
            return ValueTask.CompletedTask;
        }

        sent = options;
        Updates++;
        return attached.UpdateAsync(options);
    }

    // A part that leaves while its first attach is in flight gets a no-op handle from TwinBase (ADR 04 Amendments
    // 2026-10-29, gap 17 of M4 track 5).
    private async Task AttachAsync(ElementReference element, PopupOptions options, int call)
    {
        TwinHandle<PopupOptions> attachedHandle = await Twin.AttachAsync(element, options);
        sent = options;
        sentCall = call;
        handle = attachedHandle;
        attachedId = element.Id;
        attachedSignal.Complete();
    }
}
