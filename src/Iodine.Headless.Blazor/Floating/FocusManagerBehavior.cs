using System.Runtime.ExceptionServices;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The C# half of FloatingFocusManager a family's Popup part composes (FLT §4.8; design point 6 of the focus-manager track,
// settled by the orchestrator 2026-10-27: Floating/, composed into the part as ButtonBehavior is, never a nested
// component, ADR 16 rule 10). The `focus-manager` module does the focusing; this behavior:
// - takes the part's inputs on every parameter set and, once attached, sends changed options at once, before the render
//   that applies them (design point 1 (d), chosen by the user 2026-10-27; ADR 01 Amendments 2026-10-27, the commit-path
//   update), so the batch finds this change's Disabled, targets and relay;
// - sends element targets through TwinReferences (ADR 04 Amendments 2026-10-27, element-typed option values); an element
//   the render has not captured yet names nothing, so the module takes the default, and it is sent by the next SetInputs
//   that carries it captured (a family whose target the opening render creates sets its inputs again after that render);
// - builds the options at attach and when an input, the answered count or the close type changed, never for a render
//   that changed nothing (ADR 16 rule 7, the PopupPortalBehavior precedent);
// - renders the inside guards beside the popup while enabled and modal or inside a portal (FLT-DOM-15, FLT-DOM-13; the
//   untrapped typeable combobox's clause is M5's);
// - publishes the manager's state to the enclosing portal while enabled (FLT-FOC-18), from which the portal renders its
//   outside guards (FLT-DOM-14);
// - attaches after the first render that shows the popup, inside a portal once the portal has moved its node (an
//   undisplayed popup cannot take focus; PopupPortalContext.WhenMoved, the Toolbar first-attach precedent);
// - on Server, sends the options of a close made while its attach is in flight at once, by element, to the module's
//   `updateByElement`, which follows the attach in the circuit's order (issue 189, design point 10-189a (a), chosen by the
//   user 2026-11-30); other changes, and every change on WebAssembly, follow the attach's answer, as before;
// - routes the module's focus-out close request to the part and raises Answered for every request, closed or not, so a
//   canceled close re-arms the module (ADR 04 Amendments 2026-10-27);
// - classifies the close type when a close commits, from its snapshot and the type the module last recorded (FLT-FOC-10).
/// <summary>
/// The focus manager of one popup part: its <see cref="FocusManagerTwin"/>, the inside focus guards, the publication to
/// an enclosing portal and the routing of the module's focus-out close.
/// </summary>
internal sealed class FocusManagerBehavior : IAsyncDisposable
{
    private readonly IJSRuntime jsRuntime;
    private readonly Func<Func<Task>, Task> invokeAsync;
    private readonly Func<EventSnapshot, Task<bool>> requestClose;
    private readonly Func<Exception, Task> dispatchException;
    private LazySignal attachedSignal;
    private FocusManagerInputs inputs = new();
    private PopupPortalContext? portal;
    private PortalFocusPublication? published;
    private FocusManagerTwin? twin;
    private TwinHandle<FocusManagerOptions>? handle;
    private FocusManagerOptions? sentOptions;
    private ElementReference[] sentElements = [];
    private string? closeInteractionType;
    private bool attaching;
    // Issue 189: the target of an attach sent and not yet answered, to which changed options go by element.
    private bool attachSent;
    private ElementReference? attachElement;
    private string? attachId;
    // Whether an input, the answered count or the close type changed since the options were last built (ADR 16 rule 7,
    // the PopupPortalBehavior precedent): a render that changed nothing builds and sends nothing.
    private bool changed = true;
    private bool answeredClose;
    // Whether a render of the part has reached a page, which a prerender's never does.
    private bool rendered;
    private bool shownUnattached;
    private bool closedUnattached;
    // The trigger of that close: a part names it only while its popup is mounted, and the request can go out after that.
    private string? closedReferenceId;
    private ElementReference? shownElement;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="FocusManagerBehavior"/> class.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="invokeAsync">Runs work on the part's renderer, as <c>ComponentBase.InvokeAsync</c>.</param>
    /// <param name="requestClose">
    /// Asks the popup to close with the reason <c>focus-out</c> and the snapshot of the event; its result says whether the
    /// close committed (the store's <c>RequestOpenAsync</c>), sent to the module with the answer.
    /// </param>
    /// <param name="dispatchException">Routes a failure of the close request to the part, as its <c>DispatchExceptionAsync</c>.</param>
    public FocusManagerBehavior(IJSRuntime jsRuntime, Func<Func<Task>, Task> invokeAsync, Func<EventSnapshot, Task<bool>> requestClose, Func<Exception, Task> dispatchException)
    {
        ArgumentNullException.ThrowIfNull(jsRuntime);
        ArgumentNullException.ThrowIfNull(invokeAsync);
        ArgumentNullException.ThrowIfNull(requestClose);
        ArgumentNullException.ThrowIfNull(dispatchException);
        this.jsRuntime = jsRuntime;
        this.invokeAsync = invokeAsync;
        this.requestClose = requestClose;
        this.dispatchException = dispatchException;
    }

    private bool IsUntrappedTypeableCombobox => inputs.TypeableComboboxAnchor && inputs.InitialFocus is { } focus && focus.TryGetValue(out bool move) && !move;

    private bool PortalIsThere => portal is not null && PopupPortalContext.WhenMoveSent(portal).IsCompleted;

    private bool ReturnsBeforeImport => PortalIsThere && twin is { IsImported: false };

    /// <summary>Gets or sets the context of the portal the popup is rendered inside.</summary>
    /// <value>The cascaded context, or <see langword="null"/> outside any portal. Set it before <see cref="SetInputs"/>.</value>
    public PopupPortalContext? Portal
    {
        get => portal;
        set
        {
            if (ReferenceEquals(value, portal))
            {
                return;
            }

            if (published is not null)
            {
                published = null;
                portal?.Publish(null);
            }

            portal = value;
            Publish();
        }
    }

    // FLT-DOM-15 (FloatingFocusManager.tsx:1003-1004): an untrapped typeable combobox (its anchor typeable with initialFocus
    // off, M5 track 2) renders no inside guards when modal.
    /// <summary>Gets a value indicating whether the inside focus guards render beside the popup.</summary>
    /// <value><see langword="true"/> while the manager is enabled and modal or inside a portal, unless a modal manager's anchor is an untrapped typeable combobox.</value>
    public bool RendersInsideGuards => !inputs.Disabled && (!inputs.Modal || !IsUntrappedTypeableCombobox) && (inputs.Modal || portal is not null);

    /// <summary>Gets the interaction type the module last recorded while the popup was open.</summary>
    /// <value>The type; <see cref="InteractionType.Unknown"/> after an open reset it; <see langword="null"/> before any report.</value>
    public InteractionType? RecordedInteractionType { get; private set; }

    /// <summary>Gets how many focus-out close requests the behavior has routed, closed or not.</summary>
    /// <value>The count; the module asks again for a focus-out close once it moves.</value>
    public int Answered { get; private set; }

    /// <summary>Gets a task that completes when the behavior is first attached to the popup's element.</summary>
    /// <value>A task that completes after the first interactive render that showed the popup, inside a portal once it moved.</value>
    public Task TwinAttached => attachedSignal.Task;

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        if (published is not null)
        {
            published = null;
            portal?.Publish(null);
        }

        // Issue 552 (ADR 04 Amendments 2026-12-20): the popup was shown, closed and leaves with no handle attached. The
        // request waits for the module, so it runs apart from this disposal, on a twin of its own: the part's would send its
        // attach first, for an element that has gone. A popup the application removes while it is open returns the focus too,
        // as Base UI's effect does when it is cleaned up (2026-12-30). In a prerender no page has shown it, and a script call fails.
        bool returns = handle is null && rendered && (closedUnattached || (shownUnattached && inputs is { Open: true, Disabled: false }));
        handle = null;
        FocusManagerTwin? current = twin;
        twin = null;
        if (returns)
        {
            closedUnattached = false;
            shownUnattached = false;
            (FocusManagerOptions options, TwinReferences? references, _) = Build();
            _ = ReturnFocusThenDisposeAsync(CreateReturnTwin(), shownElement, options, references);
        }

        if (current is not null)
        {
            await current.DisposeAsync();
        }
    }

    /// <summary>Sets the inputs of this parameter set; changed options are sent at once to an attached module.</summary>
    /// <param name="next">The inputs.</param>
    /// <remarks>Call it from the part's <c>OnParametersSet</c>, after <see cref="Portal"/>.</remarks>
    public void SetInputs(FocusManagerInputs next)
    {
        ArgumentNullException.ThrowIfNull(next);
        if (disposed || next.Equals(inputs))
        {
            return;
        }

        if (!Equals(next.CloseEvent, inputs.CloseEvent))
        {
            // FLT-FOC-10: classified when the close commits, with the type recorded until then.
            closeInteractionType = next.CloseEvent is null
                ? null
                : InteractionTypeLiterals.ToLiteral(CloseTypeClassifier.Classify(next.CloseEvent, RecordedInteractionType));
        }

        // Issue 552 (ADR 04 Amendments 2026-12-20): a close that commits while the popup was shown and no handle holds it yet.
        if (next.Open)
        {
            shownUnattached |= handle is null;
            closedUnattached = false;
            closedReferenceId = null;
        }
        else if (inputs.Open && shownUnattached && handle is null)
        {
            closedUnattached = ReturnsFocusAfter(next.CloseEvent);
            closedReferenceId = next.DomReferenceId ?? inputs.DomReferenceId;
        }

        inputs = next;
        changed = true;
        Publish();
        ReturnFocusBeforeImport();
        if (handle is not null)
        {
            _ = PushAsync();
        }
        else if (attachSent && !next.Open && twin is { SendsByElement: true } && !ReturnsBeforeImport)
        {
            // Only a close needs it: its removal can overtake the attach's answer. A change while the popup stays open
            // follows the answer, as before (the Select list's open focus relies on that order). Where the focus is back already, the
            // close would reach the handle in the popup's next open.
            _ = PushByElementAsync();
        }
    }

    /// <summary>Renders the inside guard before the popup while the guards render.</summary>
    /// <param name="builder">The part's render tree builder, inside the pipeline's region.</param>
    public void BuildBeforeElement(RenderTreeBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        if (RendersInsideGuards)
        {
            RenderGuard(builder);
        }
    }

    /// <summary>Renders the inside guard after the popup while the guards render.</summary>
    /// <param name="builder">The part's render tree builder, inside the pipeline's region.</param>
    public void BuildAfterElement(RenderTreeBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        if (RendersInsideGuards)
        {
            RenderGuard(builder);
        }
    }

    // ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came": asked for only once the portal had moved, the module of a
    // page's first popup came a round trip after the page showed the popup.
    /// <summary>Imports the module ahead of the first attach, so that it follows the portal's move at once.</summary>
    /// <param name="element">The popup's element, or <see langword="null"/> under a substitute callback.</param>
    /// <param name="id">The id the part attaches by under a substitute callback, or <see langword="null"/> when it does not attach then.</param>
    /// <remarks>Call it from every <c>OnAfterRenderAsync</c> of the part, before it waits for the portal.</remarks>
    public void Prepare(ElementReference? element, string? id)
    {
        rendered = true;
        shownElement = element;
        if (!disposed && twin is null && (element is not null || id is not null))
        {
            twin = CreateTwin();
            _ = ImportAsync(twin);
        }
    }

    /// <summary>Attaches the module after the first render that showed the popup, then sends options that changed.</summary>
    /// <param name="element">The popup's element, or <see langword="null"/> under a substitute callback.</param>
    /// <param name="id">The popup's id, which the twin attaches by under a substitute callback.</param>
    /// <returns>A task that completes when the module has the options.</returns>
    /// <remarks>Call it from the part's <c>OnAfterRenderAsync</c>.</remarks>
    public async Task AfterRenderAsync(ElementReference? element, string? id)
    {
        string? key = element?.Id ?? id;
        if (disposed || key is null)
        {
            return;
        }

        if (handle is not null && !string.Equals(handle.Key, key, StringComparison.Ordinal))
        {
            // The element was replaced: the module let go of the old one.
            TwinHandle<FocusManagerOptions> previous = handle;
            handle = null;
            sentOptions = null;
            sentElements = [];
            await previous.DisposeAsync();
        }

        if (handle is not null)
        {
            // SetInputs sent every change already; only what changed since (none for an unchanged render) is sent.
            await PushAsync();
            return;
        }

        if (attaching)
        {
            return;
        }

        attaching = true;
        await PopupPortalContext.WhenMoved(portal);
        if (disposed)
        {
            return;
        }

        twin ??= CreateTwin();
        changed = false;
        (FocusManagerOptions options, TwinReferences? references, ElementReference[] elements) = Build();
        // What the module holds from the attach on, so a change while it is in flight is compared with it.
        sentOptions = options;
        sentElements = elements;
        attachElement = element;
        attachId = id;
        attachSent = true;
        TwinHandle<FocusManagerOptions> attached;
        try
        {
            attached = element is { } reference
                ? await twin.AttachOrThrowAsync(reference, options, references)
                : await twin.AttachOrThrowAsync(id!, options, references);
        }
        catch (JSException)
        {
            // The popup left the document before the attach arrived (closed while the module loaded): nothing to manage;
            // a later render that shows it attaches again (the CollapsiblePanelBehavior precedent). Its close still returns
            // the focus (issue 552).
            attaching = false;
            attachSent = false;
            sentOptions = null;
            sentElements = [];
            await ReturnFocusAfterUnattachedCloseAsync();
            return;
        }

        attaching = false;
        attachSent = false;
        if (disposed)
        {
            return;
        }

        // A close before this attach reaches the handle as ClosedBeforeAttach; a handle that saw the popup open ignores it.
        shownUnattached = false;
        handle = attached;
        attachedSignal.Complete();
        await PushAsync();
    }

    // Issue 552: Base UI returns no focus after a close on the anchor's hover (`mouseleave`) or through a focus guard, which
    // moved the focus itself (FloatingFocusManager.tsx:880-889).
    private static bool ReturnsFocusAfter(EventSnapshot? closeEvent) =>
        closeEvent?.Type is not ("mouseleave" or "focus" or "focusin");

    // FLT-DOM-13: the guard renders in a region of its own, so both guards share its sequence numbers.
    private static void RenderGuard(RenderTreeBuilder builder)
    {
        builder.OpenRegion(0);
        builder.OpenElement(0, "span");
        builder.AddAttribute(1, "tabindex", "0");
        builder.AddAttribute(2, PopupMarkerAttributes.FocusGuard, string.Empty);
        builder.AddAttribute(3, "data-type", "inside");
        builder.AddAttribute(4, "aria-hidden", "true");
        builder.AddAttribute(5, "style", VisuallyHidden.Style);
        builder.CloseElement();
        builder.CloseRegion();
    }

    // An element reference is captured by the render that creates the element; before that it names nothing.
    private static bool IsCaptured(ElementReference element) => element.Id is not null;

    private static bool SameElements(ElementReference[] left, ElementReference[] right)
    {
        if (left.Length != right.Length)
        {
            return false;
        }

        for (int i = 0; i < left.Length; i++)
        {
            if (!FocusManagerInputs.SameElement(left[i], right[i]))
            {
                return false;
            }
        }

        return true;
    }

    private static async Task ImportAsync(FocusManagerTwin owner)
    {
        try
        {
            await owner.PrepareAsync();
        }
        catch (JSException)
        {
            // The attach imports it again, and handles its failure.
        }
    }

    private FocusManagerTwin CreateTwin()
    {
        FocusManagerTwin created = new(jsRuntime);
        // The sweep of 2026-12-02 (ADR 05 Amendments 2026-12-02): a failure of the close, the consumer's OnOpenChange
        // among it, reaches the part instead of the discarded task.
        created.FocusOutCloseRequested += request => ConsumerTasks.Observe(invokeAsync, () => RouteFocusOutCloseAsync(request), dispatchException);
        created.InteractionTypeChanged += type => RecordedInteractionType = InteractionTypeLiterals.FromLiteral(type);
        return created;
    }

    // FLT-FOC-18: { modal, open, closeOnFocusOut } while enabled; nothing while disabled.
    private void Publish()
    {
        if (portal is null)
        {
            return;
        }

        if (disposed || inputs.Disabled)
        {
            if (published is not null)
            {
                published = null;
                portal.Publish(null);
            }

            return;
        }

        if (published is { } current && current.Modal == inputs.Modal && current.Open == inputs.Open && current.CloseOnFocusOut == inputs.CloseOnFocusOut)
        {
            return;
        }

        published = new PortalFocusPublication(inputs.Modal, inputs.Open, inputs.CloseOnFocusOut);
        portal.Publish(published);
    }

    private async Task RouteFocusOutCloseAsync(FocusOutCloseRequest request)
    {
        if (disposed)
        {
            return;
        }

        // FLT-FOC-11: the request is answered whatever its outcome, so the module re-arms; a failed close is answered first
        // and fails after, since the error boundary it reaches may remove the part (the Drawer audit's rule, 2026-12-01).
        ExceptionDispatchInfo? failure = null;
        bool closed = false;
        try
        {
            closed = await requestClose(request.Event);
        }
        catch (Exception exception)
        {
            failure = ExceptionDispatchInfo.Capture(exception);
        }

        // FLT-FOC-06's port note of 2026-12-03 (ADR 04 Amendments 2026-12-03): answered after the close's render, so the
        // update the render sends from the parameter set does not carry the answer, and on Server the answer follows the
        // batch that closes the popup. The module reads a held initial focus against the popup's open state at the answer.
        // The review of 2026-12-03, item 4: under render back-pressure on Server (MaxBufferedUnacknowledgedRenderBatches) the
        // close's render can be deferred, so the answer can reach the page before the closing batch; it says whether the
        // close committed.
        Answered++;
        answeredClose = closed;
        changed = true;
        await PushAsync();
        failure?.Throw();
    }

    // Issue 552 (ADR 04 Amendments 2026-12-20): the popup was shown and closed again before its attach arrived, and left the
    // document, so no handle returns the focus: the module does it from the close's options once it has loaded.
    private async Task ReturnFocusAfterUnattachedCloseAsync()
    {
        if (!closedUnattached || inputs.Open || twin is null || disposed)
        {
            return;
        }

        closedUnattached = false;
        shownUnattached = false;
        (FocusManagerOptions options, TwinReferences? references, _) = Build();
        try
        {
            await twin.ReturnFocusAsync(shownElement, options, references);
        }
        catch (JSException)
        {
            // The module could not load: the attach failed with it, and nothing in the page manages the focus.
        }
    }

    // ADR 04 Amendments 2026-12-30, "the focus a popup gives back before its focus manager's script has come": Base UI returns the focus in the close's
    // commit. A popup that stays mounted has no other moment for it.
    private void ReturnFocusBeforeImport()
    {
        if (closedUnattached && ReturnsBeforeImport)
        {
            closedUnattached = false;
            (FocusManagerOptions options, TwinReferences? references, _) = Build();
            _ = ReturnFocusThenDisposeAsync(CreateReturnTwin(), shownElement, options, references);
        }
    }

    // The portal's script brings the focus manager's code along, and a popup is seen only once it has moved the portal. The module of its own name can
    // come later, and the keys pressed until then went to the page's body.
    private FocusManagerTwin CreateReturnTwin() => PortalIsThere ? new(jsRuntime, FocusManagerTwin.PortalModule) : new(jsRuntime);

    private static async Task ReturnFocusThenDisposeAsync(FocusManagerTwin owner, ElementReference? popup, FocusManagerOptions options, TwinReferences? references)
    {
        try
        {
            await owner.ReturnFocusAsync(popup, options, references);
        }
        catch (JSException)
        {
            // The module could not load, and nothing in the page manages the focus.
        }
        finally
        {
            await owner.DisposeAsync();
        }
    }

    // Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): a close while the attach is in flight (with its
    // resolved return target) goes to the module at once by element. Waiting for the attach's answer lost it when the
    // popup's removal reached the page first: the module then returned focus by the attach's options.
    private async Task PushByElementAsync()
    {
        if (twin is null || disposed || !changed)
        {
            return;
        }

        changed = false;
        (FocusManagerOptions options, TwinReferences? references, ElementReference[] elements) = Build();
        if (options.Equals(sentOptions) && SameElements(elements, sentElements))
        {
            return;
        }

        sentOptions = options;
        sentElements = elements;
        await twin.UpdateByElementAsync(attachElement, attachId, options, references);
    }

    private async Task PushAsync()
    {
        if (handle is null || disposed || !changed)
        {
            return;
        }

        changed = false;
        (FocusManagerOptions options, TwinReferences? references, ElementReference[] elements) = Build();
        if (options.Equals(sentOptions) && SameElements(elements, sentElements))
        {
            return;
        }

        sentOptions = options;
        sentElements = elements;
        await handle.UpdateAsync(options, references);
    }

    // The options of an attach or an update, the references they name by index, and those elements for comparison.
    private (FocusManagerOptions Options, TwinReferences? References, ElementReference[] Elements) Build()
    {
        List<ElementReference>? elements = null;
        int? Add(ElementReference? element)
        {
            if (element is not { } captured || !IsCaptured(captured))
            {
                return null;
            }

            elements ??= [];
            elements.Add(captured);
            return elements.Count - 1;
        }

        (bool initialFocus, int? initialElement, string? initialId) = Target(inputs.InitialFocus, Add);
        (bool returnFocus, int? returnElement, string? returnId) = Target(inputs.ReturnFocus, Add);
        int? previous = Add(inputs.PreviousFocusableElement);
        int? next = Add(inputs.NextFocusableElement);
        List<int>? inside = null;
        if (inputs.InsideElements is { Count: > 0 } insideElements)
        {
            foreach (ElementReference element in insideElements)
            {
                if (Add(element) is int index)
                {
                    (inside ??= []).Add(index);
                }
            }
        }

        FocusManagerOptions options = new()
        {
            Modal = inputs.Modal,
            Disabled = inputs.Disabled,
            InitialFocus = initialFocus,
            InitialFocusElement = initialElement,
            InitialFocusId = initialId,
            ReturnFocus = returnFocus,
            ReturnFocusElement = returnElement,
            ReturnFocusId = returnId,
            ExplicitReturnFocus = inputs.ExplicitReturnFocus,
            CloseInteractionType = closeInteractionType,
            RestoreFocus = inputs.RestoreFocus,
            CloseOnFocusOut = inputs.CloseOnFocusOut,
            OpenInteractionType = inputs.OpenInteractionType is { } type ? InteractionTypeLiterals.ToLiteral(type) : null,
            OpenSelector = inputs.OpenSelector,
            TreatPopupAsFloatingElement = inputs.TreatPopupAsFloatingElement,
            DomReferenceId = inputs.DomReferenceId ?? closedReferenceId,
            TriggerFocusGuards = inputs.TriggerFocusGuards,
            PreviousFocusableElement = previous,
            NextFocusableElement = next,
            InsideElements = inside,
            InsideElementIds = inputs.InsideElementIds,
            Relay = inputs.Relay,
            SessionToken = inputs.SessionToken,
            Answered = Answered,
            AnsweredClose = answeredClose,
            InitialFocusAwaitsList = inputs.InitialFocusAwaitsList,
            ClosedBeforeAttach = closedUnattached,
        };
        if (elements is null)
        {
            return (options, null, []);
        }

        TwinReferences references = new();
        foreach (ElementReference element in elements)
        {
            references.Add(element);
        }

        return (options, references, [.. elements]);
    }

    // FLT-API-05: false moves no focus; true, an uncaptured element or no value takes the default target.
    private static (bool Focus, int? Element, string? Id) Target(FocusTargetValue? value, Func<ElementReference?, int?> add)
    {
        if (value is not { } target)
        {
            return (true, null, null);
        }

        if (target.TryGetValue(out bool focus))
        {
            return (focus, null, null);
        }

        if (target.TryGetValue(out ElementReference element))
        {
            return (true, add(element), null);
        }

        return target.TryGetValue(out string? id) ? (true, null, id) : (true, null, null);
    }
}
