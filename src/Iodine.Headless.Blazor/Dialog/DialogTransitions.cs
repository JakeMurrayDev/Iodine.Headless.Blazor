using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// DLG §9, TRN-ALG-01 (ADR 04 §2): the `transitions` handle of the Backdrop, the Viewport and the Popup, which write their
// own data-starting-style and data-ending-style from attach on (C# renders the initial status under the handover). Each
// reads its open state from `[data-open]` after every render (TRN, OpenSelector), with no idle state and no deferred
// ending. Only the Popup's exit is awaited (DLG-ANI-03): the Backdrop and the Viewport end theirs when the store's unmount
// moves UnmountRequests (ExternalExit, the Collapsible Root and Trigger shape). The Popup reports its finished enter and
// exit, and mirrors its status into the store. A portaled part attaches once the portal has moved its node. The options
// are built only for the attach and for what the page cannot see in a render (`HasUnseen`; ADR 16 rule 7).
// The handover at attach (ADR 04 Amendments 2026-10-18 and 2026-10-21): until the handle attaches, C# renders the status
// attributes itself, so the opening render already carries data-starting-style; the attach sends the status the element was
// rendered with, and from then on the part renders the values it rendered last (frozen), so a diff never fights the module
// (the CollapsiblePanelBehavior precedent).
/// <summary>The <c>transitions</c> handle of one dialog part.</summary>
internal sealed class DialogTransitions : IAsyncDisposable
{
    private const string OpenSelector = TransitionsOpenMarker.DataOpenSelector;
    private const string StartingStyle = "data-starting-style";
    private const string EndingStyle = "data-ending-style";

    private readonly IJSRuntime jsRuntime;
    private readonly bool externalExit;
    private readonly Action<TransitionStatus?>? statusChanged;
    private readonly Func<bool, Task>? completed;
    private readonly Func<Exception, Task>? dispatchException;
    private readonly Func<Func<Task>, Task> invokeAsync;
    private LazySignal attachedSignal;
    private TransitionsTwin? twin;
    private TwinHandle<TransitionsOptions>? handle;
    private Task? attaching;
    private int generation;
    private int sentUnmountRequests;
    private bool sentRetainExit;

    // The open count of the last render with a handle, and whether the element was closing in it.
    private int syncedRevision;
    private bool syncedClosing;
    private bool frozen;
    private bool renderedStarting;
    private bool renderedEnding;
    private TransitionStatus? renderedStatus;
    private ElementReference? element;
    private bool announcedRetain;
    private UnseenOpen unseenOpen;

    // ADR 04 Amendments 2026-12-04: the root's open count at the first render that showed the element since the handle last
    // detached; -1 before it.
    private int shownRevision = -1;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="DialogTransitions"/> class.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="externalExit">Whether the store's unmount ends this element's exit, as for the Backdrop and the Viewport.</param>
    /// <param name="invokeAsync">Runs work on the part's renderer, as <c>ComponentBase.InvokeAsync</c>.</param>
    /// <param name="statusChanged">Mirrors a reported status into the store, or <see langword="null"/>.</param>
    /// <param name="completed">Applies a finished enter or exit, or <see langword="null"/> for a part that reports none.</param>
    /// <param name="dispatchException">Routes a failure of <paramref name="completed"/> to the part; required with it.</param>
    public DialogTransitions(IJSRuntime jsRuntime, bool externalExit, Func<Func<Task>, Task> invokeAsync, Action<TransitionStatus?>? statusChanged = null, Func<bool, Task>? completed = null, Func<Exception, Task>? dispatchException = null)
    {
        if (completed is not null)
        {
            ArgumentNullException.ThrowIfNull(dispatchException);
        }

        this.jsRuntime = jsRuntime;
        this.externalExit = externalExit;
        this.invokeAsync = invokeAsync;
        this.statusChanged = statusChanged;
        this.completed = completed;
        this.dispatchException = dispatchException;
    }

    /// <summary>Gets a task that completes once the handle has attached the first time.</summary>
    public Task Attached => attachedSignal.Task;

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return ValueTask.CompletedTask;
        }

        disposed = true;
        if (handle is null && twin is null)
        {
            generation++;
            attaching = null;
            frozen = false;
            shownRevision = -1;
            return ValueTask.CompletedTask;
        }

        return DisposeSlowAsync();
    }

    /// <summary>Hides the element while the dialog is unmounted, and through a close whose open no render has shown.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="context">The root's context.</param>
    public void AddHidden(AttributeList attributes, IDialogRootContext context)
    {
        if (unseenOpen.Hides(context.Open, context.Mounted, context.PreventUnmountingOnClose))
        {
            attributes.Set("hidden", true);
        }
    }

    /// <summary>Adds the status attributes the part renders: its own until the handle attaches, then the frozen ones.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="status">The derived transition status of this render.</param>
    /// <param name="openRevision">
    /// The root's <see cref="IDialogRootContext.OpenRevision"/> at this render, which a part that reports its completions
    /// passes: the opens from the first render before the attach to the attach are completed there; -1 for none.
    /// </param>
    public void AddStatusAttributes(AttributeList attributes, TransitionStatus? status, int openRevision = -1)
    {
        if (!frozen)
        {
            // The open of a close no render has shown is not completed at the attach.
            if (shownRevision < 0 || unseenOpen.IsCurrent)
            {
                shownRevision = openRevision;
            }

            renderedStarting = status == TransitionStatus.Starting;
            renderedEnding = status == TransitionStatus.Ending;
            renderedStatus = status;
        }

        if (renderedStarting)
        {
            attributes.Set(StartingStyle, string.Empty);
        }

        if (renderedEnding)
        {
            attributes.Set(EndingStyle, string.Empty);
        }
    }

    /// <summary>Attaches after the first render that showed the element, sends what the page cannot see in a render, or detaches.</summary>
    /// <param name="element">The element, or <see langword="null"/> when none was rendered.</param>
    /// <param name="context">The root's context.</param>
    /// <param name="keepMounted">Whether the element stays in the document while not mounted.</param>
    /// <param name="ready">The task the first attach awaits, such as the portal's move.</param>
    /// <returns>A task that completes when the module has the options.</returns>
    public Task SyncAsync(ElementReference? element, IDialogRootContext context, bool keepMounted, Task ready)
    {
        if (disposed)
        {
            return Task.CompletedTask;
        }

        if (element is not { } target)
        {
            return handle is null ? ResetDetached() : DetachAsync();
        }

        this.element = target;
        if (unseenOpen.IsCurrent && completed is not null)
        {
            // There is no exit to wait for.
            ConsumerTasks.Observe(invokeAsync, () => completed(false), dispatchException!);
        }

        if (handle is not null)
        {
            return HasUnseen(context) ? handle.UpdateAsync(OptionsToSend(context, keepMounted)).AsTask() : Task.CompletedTask;
        }

        return SyncAttachAsync(target, context, keepMounted, ready);
    }

    // Issue 147 ((B1) with issue 148, chosen by the user 2026-10-29, ADR 04 Amendments 2026-10-29): the Popup announces a
    // retained close through the module's export, addressed by its element, ahead of any render of the close; a twin not
    // created yet (the portal's move pending) has nothing to address, and its attach sends the store's value instead.
    /// <summary>Announces whether the current close keeps the element's ending phase until the unmount is requested.</summary>
    /// <param name="retain"><see langword="true"/> for a retained close; <see langword="false"/> for its reset.</param>
    public void AnnounceRetainExit(bool retain)
    {
        if (disposed || twin is null || element is not { } target || announcedRetain == retain)
        {
            return;
        }

        announcedRetain = retain;
        _ = twin.RetainExitAsync(target, retain).AsTask();
    }

    // ADR 04 Amendments 2026-12-30, "a Dialog tells the page of what no render shows it": an unmount requested, a close kept or no longer kept, and
    // an open and a close in one render behind a close the application kept, which leaves the element mounted and closed as it was.
    private bool HasUnseen(IDialogRootContext context)
    {
        bool closing = !context.Open && context.Mounted;
        bool unseen = closing && syncedClosing && context.OpenRevision != syncedRevision;
        syncedClosing = closing;
        syncedRevision = context.OpenRevision;
        return unseen || context.UnmountRequests != sentUnmountRequests || context.PreventUnmountingOnClose != sentRetainExit;
    }

    private TransitionsOptions OptionsToSend(IDialogRootContext context, bool keepMounted)
    {
        sentUnmountRequests = context.UnmountRequests;
        sentRetainExit = context.PreventUnmountingOnClose;
        return Options(context, keepMounted);
    }

    private TransitionsOptions Options(IDialogRootContext context, bool keepMounted) => new()
    {
        Open = context.Open,
        // The page would take `hidden` off a mounted element.
        Mounted = context.Mounted && !unseenOpen.IsCurrent,
        Status = renderedStatus,
        KeepMounted = keepMounted,
        HiddenWhenUnmounted = keepMounted,
        ReportOpenComplete = completed is not null,
        ExternalExit = externalExit,
        UnmountRequests = context.UnmountRequests,
        OpenSelector = OpenSelector,
        RetainExit = context.PreventUnmountingOnClose,
        OpenRevision = context.OpenRevision,
    };

    private async Task AttachAsync(ElementReference element, IDialogRootContext context, bool keepMounted, Task ready)
    {
        int attachedGeneration = generation;
        if (!ready.IsCompleted)
        {
            await ready;
        }

        // Issue 149's residual: the portal's move can complete after the part was disposed, which must create no twin.
        if (disposed)
        {
            return;
        }

        if (twin is null)
        {
            twin = new TransitionsTwin(jsRuntime);
            if (statusChanged is not null)
            {
                twin.StatusChanged += change => statusChanged(change.Status);
            }

            if (completed is not null)
            {
                // The sweep of 2026-12-02: an OnOpenChangeComplete that fails reaches the part (ADR 05 Amendments 2026-12-02).
                twin.TransitionCompleted += opened => ConsumerTasks.Observe(invokeAsync, () => completed(opened), dispatchException!);
                // ADR 04 Amendments 2026-12-03: a completion of an open state the dialog has left is dropped.
                twin.OpenRevision = () => context.OpenRevision;
            }
        }

        // Issue 147 ((B1), ADR 04 Amendments 2026-10-29, as built): the options are read once the module is imported, right
        // before the attach is sent, so a close the store retained during the move or the import is in them.
        await twin.PrepareAsync();
        if (disposed || attachedGeneration != generation)
        {
            return;
        }

        // The handover: the element was rendered with these values; the module owns them from this attach on.
        frozen = true;
        _ = HasUnseen(context);
        TransitionsOptions options = OptionsToSend(context, keepMounted);

        // ADR 04 Amendments 2026-12-04: an open whose close committed during the move or the import is completed ahead of
        // anything the module reports.
        if (completed is not null && OpenRevisions.OpenBefore(shownRevision, options.OpenRevision))
        {
            // Copied inside the block, so a closure is built only for a missed open (ADR 16 rule 7).
            IDialogRootContext root = context;
            int shown = shownRevision;
            int attach = options.OpenRevision;
            ConsumerTasks.Observe(invokeAsync, () => root.CompleteOpensBeforeAttachAsync(shown, attach), dispatchException!);
        }

        TwinHandle<TransitionsOptions> attached;
        try
        {
            attached = await twin.AttachOrThrowAsync(element, options);
        }
        catch (JSException)
        {
            // Issue 134: the element left the document while the module loaded (closed during a cold attach); dropped, and
            // a later render that shows it attaches again.
            attaching = null;
            frozen = false;
            return;
        }

        if (disposed || attachedGeneration != generation)
        {
            await attached.DisposeAsync();
            return;
        }

        handle = attached;
        attaching = null;
        attachedSignal.Complete();
    }

    private async ValueTask DisposeSlowAsync()
    {
        await DetachAsync();
        if (twin is not null)
        {
            await twin.DisposeAsync();
        }
    }

    private Task ResetDetached()
    {
        generation++;
        attaching = null;
        frozen = false;
        shownRevision = -1;
        return Task.CompletedTask;
    }

    private async Task SyncAttachAsync(ElementReference target, IDialogRootContext context, bool keepMounted, Task ready)
    {
        // A render during the pending first attach awaits it: TwinBase hands a repeated attach the pending handle.
        attaching ??= AttachAsync(target, context, keepMounted, ready);
        await attaching;

        // Issue 213 (as Menu's item indicator, PR 183): an unmount requested during the attach is sent once it returns.
        if (handle is null || disposed)
        {
            return;
        }

        if (HasUnseen(context))
        {
            await handle.UpdateAsync(OptionsToSend(context, keepMounted));
        }
    }

    private async Task DetachAsync()
    {
        generation++;
        attaching = null;
        frozen = false;
        shownRevision = -1;
        if (handle is { } released)
        {
            handle = null;
            await released.DisposeAsync();
        }
    }
}
