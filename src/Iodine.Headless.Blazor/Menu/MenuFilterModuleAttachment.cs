using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The SelectModuleAttachment shape for the `menu-filter` module (ADR 04 §1's `menu-filter` row, M5 track 12's design point
// 1 (a)): one MenuFilterTwin per part, attached after the render that created the part's element and after the portal's
// move; an unchanged options record sends nothing (ADR 16 rule 7); a render during the pending first attach awaits it, then
// sends its own options when they differ and no newer render's are in place; a part that leaves while its attach is in
// flight gets TwinBase's no-op handle (issue 132). A connection that drops takes a call under way with it, and Blazor sends the render again but not the call, so
// a render on Server sends an early update again that opens or closes the menu, that puts another text in place of the typed one,
// or that follows one without an answer yet (the release-readiness work of 2026-12-17). Other early updates, one for each letter
// typed, go once.
/// <summary>Attaches a filter part's <c>menu-filter</c> handle and sends its options when they changed.</summary>
internal sealed class MenuFilterModuleAttachment : IAsyncDisposable
{
    private readonly TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly bool repeatsUnanswered;
    private TwinHandle<MenuFilterOptions>? handle;
    private MenuFilterOptions? sent;
    private int calls;
    private int sentCall;
    private Task? attaching;
    private Task? early;
    private bool repeats;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="MenuFilterModuleAttachment"/> class.</summary>
    /// <param name="jsRuntime">The JavaScript runtime.</param>
    /// <param name="followsElement">Whether the part makes a new attachment for each element it renders, as the Clear does.</param>
    public MenuFilterModuleAttachment(IJSRuntime jsRuntime, bool followsElement = false)
    {
        Twin = new MenuFilterTwin(jsRuntime) { FollowsElement = followsElement };
        repeatsUnanswered = TwinModuleCache.IsShared(jsRuntime);
    }

    /// <summary>Gets the part's twin, whose reports the part subscribes to.</summary>
    public MenuFilterTwin Twin { get; }

    /// <summary>Gets a task that completes when the handle has attached the first time.</summary>
    public Task Attached => attached.Task;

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

    /// <summary>Attaches the handle to <paramref name="element"/>, or sends <paramref name="options"/> when they changed.</summary>
    /// <param name="element">The part's element.</param>
    /// <param name="options">The options of this render.</param>
    /// <returns>A task that completes when the attach or the update was sent.</returns>
    public async Task SyncAsync(ElementReference element, MenuFilterOptions options)
    {
        if (disposed)
        {
            return;
        }

        int call = ++calls;
        if (handle is null)
        {
            attaching ??= AttachAsync(element, options, call);
            await attaching;
        }

        // The renders that wait for one attach resume in no set order.
        if (call < sentCall)
        {
            return;
        }

        sentCall = call;
        if (handle is not null && (options != sent || repeats))
        {
            repeats = false;
            sent = options;
            await handle.UpdateAsync(options);
        }
    }

    // ADR 04 Amendments 2026-12-25, "the keys in a menu's filter before its script": the handle reports the text typed before it ahead of the
    // attach's answer, and the acknowledgement of that text has no render of its own to follow.
    /// <summary>
    /// Sends <paramref name="options"/> when they changed, once the attach under way has ended; before the attach has begun, nothing.
    /// </summary>
    /// <param name="options">The part's current options.</param>
    /// <returns>A task that completes when the update was sent, or at once.</returns>
    public async Task UpdateIfAttachedAsync(MenuFilterOptions options)
    {
        if (disposed || (handle is null && attaching is null))
        {
            return;
        }

        int call = ++calls;
        if (handle is null)
        {
            await attaching!;
            if (disposed || call < sentCall)
            {
                return;
            }
        }

        sentCall = call;
        if (handle is not null && options != sent)
        {
            repeats = repeatsUnanswered && (repeats || options.Open != sent?.Open || options.ValueRevision != sent?.ValueRevision || early is { IsCompleted: false });
            sent = options;
            early = handle.UpdateAsync(options).AsTask();
            await early;
        }
    }

    private async Task AttachAsync(ElementReference element, MenuFilterOptions options, int call)
    {
        sent = options;
        sentCall = call;
        handle = await Twin.AttachAsync(element, options);
        attaching = null;
        attached.TrySetResult();
    }
}
