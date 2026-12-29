using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The popup every dialog family composes (dialog/popup/DialogPopup.tsx; ADR 08 Amendments 2026-10-27). It configures the
// modules and re-implements none (DLG §11):
// - the focus manager (FocusManagerBehavior, track 4): modal = modal !== false, closeOnFocusOut = !disablePointerDismissal,
//   disabled = !mounted, restoreFocus = popup, the popup as the floating element, the active trigger as the reference,
//   the open type; its options are pushed from the commit path, before the render (ADR 01 Amendments 2026-10-27, design point
//   1 (d) of track 4, chosen by the user 2026-10-27), so the subscription's callback sets them before it renders. The inside
//   guards render through BuildBeforeElement/BuildAfterElement (ADR 02 Amendments 2026-10-27); the module writes their
//   VoiceOver swap. InitialFocus and FinalFocus resolve per open and per close (design point 5 of track 8, settled by the orchestrator 2026-10-28; ADR 08 Amendments 2026-10-28): the
//   resolver wins over the value with a development warning; the default initial target is the popup itself for a touch
//   open (createDefaultInitialFocus, popupStoreUtils.ts:37-40), named by its rendered id so it resolves before the render.
//   A popup the open creates resolves its initial focus at its first after-render, before the focus manager's attach:
//   Base UI calls the function, and reads the ref, after the open's commit (FloatingFocusManager.tsx:680-725), when the
//   popup's children and their references exist (the Dialog audit's F2, 2026-12-01). A popup rendered before the open (kept
//   mounted) still resolves in the commit path, its children rendered.
// - the `interactions` floating handle (track 3): the inside-press marks and the floating keydown, after the portal moved.
// - the page scroll lock (track 1's PopupScrollLockBehavior): enabled while open and modal === true, on the popup's document
//   (DLG-DOM-26/27).
// - its `transitions` handle (no `transition: none`, TRN-DOM-05), whose finished enter and exit drive the store.
// - the `popup` module's Popup role (track 5's PopupTwin), after the portal moved: DLG-KEY-09, the arrow keys, Home and End
//   stopped unconditionally (DialogPopup.tsx:82-86; PopupElementOptions.StopCompositeKeys).
// - `--nested-dialogs`, written by C# in the commit path on both modes (DLG-DOM-19, ADR 04 Amendments 2026-10-27).
/// <summary>The behavior of a dialog-family popup.</summary>
internal sealed class DialogPopupBehavior : IAsyncDisposable
{
    private const string OpenSelector = TransitionsOpenMarker.DataOpenSelector;

    private static readonly InteractionsFloatingOptions s_floating = new();
    private static readonly PopupOptions s_stoppedKeys = new() { Popup = new PopupElementOptions { StopCompositeKeys = true } };

    private readonly string familyName;
    private readonly string partName;
    private readonly ILogger logger;
    private readonly Action requestRender;
    private readonly Action changed;
    private readonly FocusManagerBehavior focus;
    private readonly InteractionsFloatingBehavior floating;
    private readonly RenderTurn turn;
    private readonly PopupScrollLockBehavior scrollLock;
    private readonly DialogTransitions transitions;
    private readonly PopupModuleAttachment keys;
    private LazySignal keyStopSignal;
    private IDialogRootContext? context;
    private PopupPortalContext? portal;
    private IDisposable? subscription;
    private IDisposable? boundaryPart;
    private IDisposable? retainRegistration;
    private FocusTargetValue? initialFocus;
    private Func<InteractionType, FocusTargetValue?>? initialFocusResolver;
    private FocusTargetValue? finalFocus;
    private Func<InteractionType, FocusTargetValue?>? finalFocusResolver;
    private string? renderedId;
    private bool wasOpen;
    private FocusTargetValue? resolvedInitial;
    private FocusTargetValue? resolvedFinal;
    private bool elementRegistered;
    // Whether the popup has rendered once, and so its children's element references are captured.
    private bool rendered;
    // Whether this open's initial focus waits for the popup's first after-render (a popup the open created).
    private bool initialPending;
    private bool warnedUncaptured;
    private bool warnedInitial;
    private bool warnedFinal;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="DialogPopupBehavior"/> class.</summary>
    /// <param name="familyName">The part's family, such as <c>Dialog</c>, which names the part in its warnings and its messages.</param>
    /// <param name="jsRuntime">The runtime the twins import their modules through.</param>
    /// <param name="logger">The part's logger, which receives development warnings.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    /// <param name="invokeAsync">Runs work on the part's renderer.</param>
    /// <param name="dispatchException">Routes an exception to the part.</param>
    public DialogPopupBehavior(string familyName, IJSRuntime jsRuntime, ILogger logger, Action requestRender, Func<Func<Task>, Task> invokeAsync, Func<Exception, Task> dispatchException)
    {
        this.familyName = familyName;
        partName = familyName + "Popup";
        this.logger = logger;
        this.requestRender = requestRender;
        changed = OnChanged;
        focus = new FocusManagerBehavior(jsRuntime, invokeAsync, RequestFocusOutCloseAsync, dispatchException);
        turn = new RenderTurn(requestRender);
        floating = new InteractionsFloatingBehavior(jsRuntime, request => context!.RequestOpenAsync(request.Open, request.Details), dispatchException, turn.ReachAsync);
        scrollLock = new PopupScrollLockBehavior(jsRuntime);
        transitions = new DialogTransitions(jsRuntime, externalExit: false, invokeAsync, status => context!.MirrorStatus(status), opened => context!.CompleteTransitionAsync(opened), dispatchException);
        keys = new PopupModuleAttachment(jsRuntime);
    }

    /// <summary>Gets the root's context.</summary>
    public IDialogRootContext Context => context!;

    /// <summary>Gets a task that completes once the transitions, focus, floating and popup handles have attached.</summary>
    public Task TwinAttached => Task.WhenAll(transitions.Attached, focus.TwinAttached, floating.TwinAttached, keys.Attached);

    /// <summary>Attaches the handles after the render, sends their changed options and runs the batch boundary.</summary>
    /// <param name="element">The popup's element.</param>
    /// <param name="id">The id the popup rendered.</param>
    /// <returns>A task that completes when the modules have their options.</returns>
    public Task OnAfterRenderAsync(ElementReference? element, string? id)
    {
        IDialogRootContext root = context!;
        if (element is not null)
        {
            elementRegistered = true;
            root.SetPopupElement(element, renderedId);
        }

        // The Dialog audit's F2: the open's initial focus, now that the children have rendered (under a substitute callback
        // too, whose element C# does not hold), before the focus manager's attach below.
        if (root.Mounted || root.PortalKeepMounted)
        {
            rendered = true;
        }

        if (initialPending)
        {
            initialPending = false;
            resolvedInitial = ResolveInitial(root.OpenMethod);
            PushFocusInputs();
        }

        focus.Prepare(element, id);
        Task moved = PopupPortalContext.WhenMoved(portal);
        Task transitioned = transitions.SyncAsync(element, root, root.PortalKeepMounted, moved);
        Task stopped = StopCompositeKeysAsync(element, moved);
        Task focused = keyStopSignal.IsCompleted ? focus.AfterRenderAsync(element, id) : FocusOnceKeyStopSentAsync(element, id);
        Task pressed = floating.AfterRenderAsync(enabled: true, element, id);
        // Audit 2026-12-01 (dialog F4): a kept-mounted modal popup's lock attaches while closed, so every open is an update.
        bool modal = root.Modality == DialogModality.Modal;
        Task locked = scrollLock.ApplyAsync(element, root.Open && modal, attachWhileDisabled: root.PortalKeepMounted && modal);
        if (transitioned.IsCompletedSuccessfully
            && focused.IsCompletedSuccessfully
            && pressed.IsCompletedSuccessfully
            && locked.IsCompletedSuccessfully
            && stopped.IsCompletedSuccessfully)
        {
            return root.AtBatchBoundaryAsync();
        }

        return FinishAfterRenderAsync(transitioned, focused, pressed, locked, stopped, root);
    }

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return ValueTask.CompletedTask;
        }

        disposed = true;
        turn.End();
        subscription?.Dispose();
        retainRegistration?.Dispose();
        boundaryPart?.Dispose();
        if (elementRegistered && context is not null)
        {
            context.ClearPopupElement();
        }

        // An attach can still be in flight behind its module's import or the portal's move (issue 134's class): every
        // handle's disposal starts with the part, so an attach the close overtook finds its twin disposed and its missing
        // element is dropped, instead of failing a twin that the earlier handles' round trips would keep live.
        ValueTask focusDisposed = focus.DisposeAsync();
        ValueTask floatingDisposed = floating.DisposeAsync();
        ValueTask scrollLockDisposed = scrollLock.DisposeAsync();
        ValueTask transitionsDisposed = transitions.DisposeAsync();
        ValueTask keysDisposed = keys.DisposeAsync();
        if (focusDisposed.IsCompletedSuccessfully
            && floatingDisposed.IsCompletedSuccessfully
            && scrollLockDisposed.IsCompletedSuccessfully
            && transitionsDisposed.IsCompletedSuccessfully
            && keysDisposed.IsCompletedSuccessfully)
        {
            return ValueTask.CompletedTask;
        }

        return FinishDisposeAsync(focusDisposed, floatingDisposed, scrollLockDisposed, transitionsDisposed, keysDisposed);
    }

    /// <summary>Checks the part's placement and subscribes to the root's state, once.</summary>
    /// <param name="rootContext">The enclosing root's context.</param>
    /// <param name="portalContext">The context of the enclosing portal.</param>
    /// <exception cref="InvalidOperationException">The part is not inside its root's portal.</exception>
    public void Subscribe(IDialogRootContext rootContext, PopupPortalContext? portalContext)
    {
        // The part's own family names the portal, whichever family's root encloses it (ADL-STR-04).
        if (portalContext is null || !ReferenceEquals(portalContext, rootContext.Portal))
        {
            throw DialogParts.MissingPortal(familyName);
        }

        context = rootContext;
        portal = portalContext;
        floating.PortalContext = portalContext;
        floating.SessionToken = rootContext.SessionToken;
        floating.Options = s_floating;
        floating.CloseParts = rootContext.CloseParts;
        subscription = rootContext.Subscribe(
            DialogFields.Open | DialogFields.Mounted | DialogFields.TransitionStatus | DialogFields.UnmountRequests | DialogFields.Nested
                | DialogFields.NestedOpenDialogCount | DialogFields.Modality | DialogFields.DisablePointerDismissal | DialogFields.Role
                | DialogFields.Labels | DialogFields.PopupId | DialogFields.ActiveTriggerId | DialogFields.OpenMethod | DialogFields.OpenChange,
            changed);
        boundaryPart = rootContext.RegisterBoundaryPart();

        // Issue 147 ((B1) with issue 148, ADR 04 Amendments 2026-10-29): the store tells the popup at the
        // PreventUnmountOnClose() call, at a canceled close's reset (not under the call-time opt-out) and before each write
        // that changes the opt-out, and the popup announces it to its transitions module ahead of any render of the close.
        retainRegistration = rootContext.OnUnmountPreventionChanging(transitions.AnnounceRetainExit);
    }

    /// <summary>Applies the part's focus parameters and its rendered id, and sends the focus manager's inputs.</summary>
    /// <param name="initial">The part's <c>InitialFocus</c>.</param>
    /// <param name="initialResolver">The part's <c>InitialFocusResolver</c>.</param>
    /// <param name="final">The part's <c>FinalFocus</c>.</param>
    /// <param name="finalResolver">The part's <c>FinalFocusResolver</c>.</param>
    /// <param name="id">The id the popup renders.</param>
    public void Apply(FocusTargetValue? initial, Func<InteractionType, FocusTargetValue?>? initialResolver, FocusTargetValue? final, Func<InteractionType, FocusTargetValue?>? finalResolver, string? id)
    {
        initialFocus = initial;
        initialFocusResolver = initialResolver;
        finalFocus = final;
        finalFocusResolver = finalResolver;
        renderedId = id;
        if (DevelopmentWarnings.IsEnabled)
        {
            WarnBoth(initial is not null && initialResolver is not null, "InitialFocus", ref warnedInitial);
            WarnBoth(final is not null && finalResolver is not null, "FinalFocus", ref warnedFinal);
        }

        PushFocusInputs();
    }

    /// <summary>Adds the popup's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="hasConsumerId">Whether the consumer supplied an <c>id</c>.</param>
    public void AddAttributes(AttributeList attributes, bool hasConsumerId)
    {
        turn.Rendered();
        IDialogRootContext root = context!;
        if (!hasConsumerId && root.FloatingId is { } floatingId)
        {
            attributes.Set("id", floatingId);
        }

        if (root.TitleElementId is { } title)
        {
            attributes.Set("aria-labelledby", title);
        }

        if (root.DescriptionElementId is { } description)
        {
            attributes.Set("aria-describedby", description);
        }

        attributes.Set("role", root.Role);
        attributes.Set("tabindex", "-1");
        attributes.Set(PopupMarkerAttributes.Focusable, string.Empty);
        if (!root.Mounted)
        {
            attributes.Set("hidden", true);
        }

        attributes.Set("style", NestedDialogsStyle(root.NestedOpenDialogCount));
        transitions.AddStatusAttributes(attributes, root.TransitionStatus, root.OpenRevision);
    }

    /// <summary>Renders the inside guard before the popup.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    public void BuildBeforeElement(RenderTreeBuilder builder) => focus.BuildBeforeElement(builder);

    /// <summary>Renders the inside guard after the popup.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    public void BuildAfterElement(RenderTreeBuilder builder) => focus.BuildAfterElement(builder);

    private static async Task FinishAfterRenderAsync(Task transitioned, Task focused, Task pressed, Task locked, Task stopped, IDialogRootContext root)
    {
        await Task.WhenAll(transitioned, focused, pressed, locked, stopped);
        await root.AtBatchBoundaryAsync();
    }

    private static async ValueTask FinishDisposeAsync(ValueTask focusDisposed, ValueTask floatingDisposed, ValueTask scrollLockDisposed, ValueTask transitionsDisposed, ValueTask keysDisposed)
    {
        await focusDisposed;
        await floatingDisposed;
        await scrollLockDisposed;
        await transitionsDisposed;
        await keysDisposed;
    }

    // DLG-DOM-19: the count as a number; the common values are cached so a render allocates nothing.
    private static string NestedDialogsStyle(int count) => count switch
    {
        0 => DialogPopupCssVars.NestedDialogs + ": 0",
        1 => DialogPopupCssVars.NestedDialogs + ": 1",
        2 => DialogPopupCssVars.NestedDialogs + ": 2",
        _ => DialogPopupCssVars.NestedDialogs + ": " + count.ToString(System.Globalization.CultureInfo.InvariantCulture),
    };

    // The commit path: the focus manager's inputs first, then the render that applies them.
    private void OnChanged()
    {
        PushFocusInputs();

        // Audit 2026-12-01 (dialog F4): an attached lock (a kept-mounted popup's) follows the commit, as the focus inputs do,
        // so it lands with the opening batch rather than after the render's after-render pass.
        if (!disposed && context is { } root)
        {
            scrollLock.Commit(root.Open && root.Modality == DialogModality.Modal);
        }

        requestRender();
    }

    private Task<bool> RequestFocusOutCloseAsync(EventSnapshot snapshot) =>
        context!.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.FocusOut, snapshot));

    private void PushFocusInputs()
    {
        if (disposed || context is null)
        {
            return;
        }

        IDialogRootContext root = context;
        bool open = root.Open;

        // A resolver runs once per open (with the open type; Base UI passes `type || ''`) and once per close (with the type
        // the focus manager classifies); a value follows the parameter. A popup the open creates resolves at its first
        // after-render (OnAfterRenderAsync), once the children's element references are captured; until then the focus
        // manager is not attached, so the default it holds is never sent. A popup that unmounts without KeepMounted drops
        // its children (the portal removes it, and a reopen creates it anew), so its next open waits for them again.
        if (!root.Mounted && !root.PortalKeepMounted)
        {
            rendered = false;
        }

        if (open && !wasOpen && !rendered)
        {
            initialPending = true;
            resolvedInitial = null;
        }
        else if (open && !initialPending && (!wasOpen || initialFocusResolver is null))
        {
            resolvedInitial = ResolveInitial(root.OpenMethod);
        }

        if (!open)
        {
            initialPending = false;
        }

        if (finalFocusResolver is null)
        {
            resolvedFinal = finalFocus;
        }
        else if (!open && wasOpen)
        {
            resolvedFinal = finalFocusResolver(CloseTypeClassifier.Classify(root.LastCloseEvent, focus.RecordedInteractionType)) ?? new FocusTargetValue(false);
        }

        wasOpen = open;
        focus.SetInputs(new FocusManagerInputs
        {
            Open = open,
            Modal = root.Modality != DialogModality.NonModal,
            Disabled = !root.Mounted,
            InitialFocus = resolvedInitial,
            ReturnFocus = resolvedFinal,
            CloseOnFocusOut = !root.DisablePointerDismissal,
            OpenInteractionType = root.OpenMethod,
            CloseEvent = root.LastCloseEvent,
            OpenSelector = OpenSelector,
            TreatPopupAsFloatingElement = true,
            DomReferenceId = root.ActiveTriggerId,
            RestoreFocus = FocusManagerTwin.RestorePopup,
            Relay = root.OpenChange,
            SessionToken = root.SessionToken,
        });

        // After the inputs: set before them, the portal would receive the default (enabled) state and render once for it.
        focus.Portal = portal;
    }

    private FocusTargetValue? ResolveInitial(InteractionType? openMethod)
    {
        if (initialFocusResolver is { } resolver)
        {
            // A null result is Base UI's undefined: focus is not moved.
            return WarnUncaptured(resolver(openMethod ?? InteractionType.Unknown) ?? new FocusTargetValue(false), "InitialFocusResolver");
        }

        if (initialFocus is not null)
        {
            return WarnUncaptured(initialFocus, "InitialFocus");
        }

        // createDefaultInitialFocus: the popup itself for a touch open, else the default target.
        return openMethod == InteractionType.Touch && renderedId is { } id ? new FocusTargetValue(id) : default(FocusTargetValue?);
    }

    // PSH-FOC-02's port note of 2026-12-01: an element reference names nothing until the render that creates the element has
    // captured it, so the focus manager takes the default target. Its usual cause is an InitialFocus value naming an element
    // inside the popup, read when the parent rendered the popup, before the popup's children existed.
    private FocusTargetValue? WarnUncaptured(FocusTargetValue? target, string parameter)
    {
        if (DevelopmentWarnings.IsEnabled && !warnedUncaptured && target is { } value && value.TryGetValue(out ElementReference element) && element.Id is null)
        {
            warnedUncaptured = true;
            DevelopmentWarnings.Write(logger, $"Iodine: `{partName}`'s `{parameter}` names an element that was not rendered yet, so focus moves to the default target. An element reference is set by the render that creates the element: name an element inside the popup through `InitialFocusResolver`, which runs after the popup's children render, or by its id.");
        }

        return target;
    }

    private void WarnBoth(bool both, string parameter, ref bool warned)
    {
        if (!both)
        {
            warned = false;
            return;
        }

        if (!warned)
        {
            warned = true;
            DevelopmentWarnings.Write(logger, $"Iodine: `{partName}` received both `{parameter}` and `{parameter}Resolver`. `{parameter}Resolver` is used; set only one of them.");
        }
    }

    // DLG-KEY-09 (DialogPopup.tsx:82-86; issue 381, design point 10m-1 (a), chosen by the user 2026-11-27): Base UI stops the
    // composite keys from the open's commit, so focus never sits in the popup while they reach a toolbar around it. The
    // focus manager's first attach, which applies the initial focus, is sent only after the key stop's attach; later
    // renders send its options at once. PR 401's verifier nits: the gate waits for the send, not for the attach's answer, so
    // a popup attach that throws in JavaScript still lets focus proceed, as before the order. It is one-shot per behavior: a
    // reopen creates the Popup part, and with it this behavior, anew, and a kept-mounted popup keeps its element and its
    // stop, so a behavior that meets a second element before its stop is not known to happen.
    private async Task FocusOnceKeyStopSentAsync(ElementReference? element, string? id)
    {
        await keyStopSignal.Task;
        await focus.AfterRenderAsync(element, id);
    }

    // A portaled part attaches once the portal has moved its node (design point 3 of M4 track 1). Issue 381: the module is
    // imported while the portal moves, so the attach is sent at once after the move (TwinBase.PrepareAsync, issue 147's
    // precedent); calls reach the module in the order they are sent, so the stop is armed before the focus manager's attach
    // runs, at the cost of no round trip of its own.
    private async Task StopCompositeKeysAsync(ElementReference? element, Task moved)
    {
        if (element is not { } target)
        {
            keyStopSignal.Complete();
            return;
        }

        Task synced;
        try
        {
            ValueTask prepared = keys.Attached.IsCompleted ? ValueTask.CompletedTask : keys.Twin.PrepareAsync();
            if (!moved.IsCompleted)
            {
                await moved;
            }

            await prepared;

            // Once imported, the attach is sent before SyncAsync returns.
            synced = keys.SyncAsync(target, s_stoppedKeys);
        }
        finally
        {
            // A failed import leaves no stop to wait for: the focus manager attaches as it did before the order.
            keyStopSignal.Complete();
        }

        await synced;
    }
}
