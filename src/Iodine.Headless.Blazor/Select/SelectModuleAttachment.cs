using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The PopupModuleAttachment shape for the `select` module (ADR 04 §1's `select` row): one SelectTwin per part, attached
// after the render that created the part's element and after the portal's move; an unchanged options record sends nothing
// (ADR 16 rule 7); a part that leaves while its attach is in flight gets TwinBase's no-op handle (issue 132).
// The Select audit's F2 (2026-12-01): a render during the pending first attach awaits it and then sends its own options and
// references when they differ from the attach's, as PopupModuleAttachment does; the positioner's handle is synchronized by
// the Positioner, the Popup and the List, whose after-renders race its first attach on Server. Base UI reads the List, the
// Popup and `open` live (SelectPopup.tsx:217-419, SelectTrigger.tsx:104-129). As the infrastructure audit's F11 settled for
// PopupModuleAttachment, a part whose element is replaced (a Render substitute that switches tag, a keyed re-creation)
// re-attaches to the new element and disposes the old handle, and a failed attach is reported to the renders that waited
// for it, the next render attaching again. The newest render's options win: an older render that resumes after a newer
// one sent its options sends nothing.
/// <summary>Attaches a select part's <c>select</c> handle and sends its options when they changed.</summary>
internal sealed class SelectModuleAttachment : IAsyncDisposable
{
    private TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private TwinHandle<SelectOptions>? handle;
    private string? attachedId;
    private string? targetId;
    private SelectOptions? sent;
    private string?[] sentReferences = [];
    private int calls;
    private int sentCall;
    private Task? attaching;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="SelectModuleAttachment"/> class.</summary>
    /// <param name="jsRuntime">The JavaScript runtime.</param>
    public SelectModuleAttachment(IJSRuntime jsRuntime)
    {
        Twin = new SelectTwin(jsRuntime) { FollowsElement = true };
    }

    /// <summary>Gets the part's twin, whose reports the part subscribes to.</summary>
    public SelectTwin Twin { get; }

    /// <summary>Gets a task that completes when the handle has attached the first time.</summary>
    /// <value>
    /// The task of the first attach: it fails when that attach failed, and the next render's attach starts a fresh one; it
    /// completes when the part was disposed while the attach was in flight.
    /// </value>
    public Task Attached => attached.Task;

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

    /// <summary>Disposes the live handle when the part's element unmounts, keeping the twin ready for a later remount.</summary>
    /// <returns>A task that completes when any live handle has been disposed.</returns>
    public async Task DetachAsync()
    {
        targetId = null;
        if (attaching is { } pending)
        {
            try
            {
                await pending;
            }
            catch
            {
                // A failed attach left no handle to dispose.
            }
        }

        if (targetId is not null || handle is not { } previous)
        {
            return;
        }

        handle = null;
        attachedId = null;
        sent = null;
        sentReferences = [];
        await previous.DisposeAsync();
    }

    /// <summary>
    /// Attaches the handle to <paramref name="element"/>, re-attaching when the element was replaced, or sends
    /// <paramref name="options"/> when they or the elements changed.
    /// </summary>
    /// <param name="element">The part's element.</param>
    /// <param name="options">The options of this render, without element indices.</param>
    /// <param name="trigger">The trigger's element, or <see langword="null"/>.</param>
    /// <param name="popup">The popup's element, or <see langword="null"/>.</param>
    /// <param name="list">The list's element, or <see langword="null"/>.</param>
    /// <param name="value">The value part's element, or <see langword="null"/>.</param>
    /// <param name="positioner">The positioner's element, or <see langword="null"/>.</param>
    /// <returns>A task that completes when the attach or the update was sent; it fails when the attach it waited for failed.</returns>
    public async Task SyncAsync(ElementReference element, SelectOptions options, ElementReference? trigger = null, ElementReference? popup = null, ElementReference? list = null, ElementReference? value = null, ElementReference? positioner = null)
    {
        if (disposed)
        {
            return;
        }

        int call = ++calls;
        TwinReferences? references = null;
        SelectOptions indexed = options with
        {
            Trigger = Add(ref references, trigger),
            Popup = Add(ref references, popup),
            List = Add(ref references, list),
            Value = Add(ref references, value),
            Positioner = Add(ref references, positioner),
        };
        string?[] ids = [trigger?.Id, popup?.Id, list?.Id, value?.Id, positioner?.Id];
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
                sentReferences = [];
                await previous.DisposeAsync();
                continue;
            }

            // One attach however many renders come before it completes; it is cleared once it completed, a failed one
            // included, so the next render attaches again.
            Task pending = attaching ??= AttachAsync(element, indexed, references, ids, call);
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

        if (disposed
            || handle is null
            || !string.Equals(attachedId, element.Id, StringComparison.Ordinal)
            || call < sentCall)
        {
            return;
        }

        // Equal options count as the call's own: an older render that still waits must not send over them.
        sentCall = call;
        if (indexed == sent && Same(ids))
        {
            return;
        }

        sent = indexed;
        sentReferences = ids;
        Updates++;
        await handle.UpdateAsync(indexed, references);
    }

    private static int? Add(ref TwinReferences? references, ElementReference? element) =>
        element is { } reference ? (references ??= new TwinReferences()).Add(reference) : null;

    private bool Same(string?[] ids)
    {
        for (int i = 0; i < ids.Length; i++)
        {
            if (i >= sentReferences.Length || !string.Equals(ids[i], sentReferences[i], StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    // The review of the Select audit's fixes (2026-12-01): a failed attach fails the task the renders before it await, so
    // nothing awaiting Attached hangs, and the next render's attach starts a fresh one; a part disposed while its attach was
    // in flight disposes the handle the attach returns (TwinBase's disposal has disposed it too; disposing is idempotent)
    // and keeps none of it.
    private async Task AttachAsync(ElementReference element, SelectOptions options, TwinReferences? references, string?[] ids, int call)
    {
        TwinHandle<SelectOptions> attachedHandle;
        try
        {
            attachedHandle = await Twin.AttachAsync(element, options, references);
        }
        catch (Exception exception)
        {
            if (!attached.Task.IsCompleted)
            {
                TaskCompletionSource failed = attached;
                attached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                failed.TrySetException(exception);
            }

            throw;
        }

        if (disposed)
        {
            await attachedHandle.DisposeAsync();
            attached.TrySetResult();
            return;
        }

        sent = options;
        sentReferences = ids;
        sentCall = call;
        handle = attachedHandle;
        attachedId = element.Id;
        attached.TrySetResult();
    }
}
