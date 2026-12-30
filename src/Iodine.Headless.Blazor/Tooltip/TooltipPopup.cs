using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// TIP §3.6 (tooltip/popup/TooltipPopup.tsx:55-61, 78-99); ADR 08 Amendments 2026-10-27 ("State records"). The placement
// is the positioner's mirror, rendered by C# (TIP-STA-13's relaxation); the transition status is the `transitions`
// module's (TRN-DOM-01/02).
/// <summary>Represents the state of a tooltip popup, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Open">Whether the tooltip is open; rendered as <c>data-open</c> or <c>data-closed</c>.</param>
/// <param name="Side">The side of the anchor the popup is placed on; rendered as <c>data-side</c>.</param>
/// <param name="Align">The alignment of the popup against the anchor; rendered as <c>data-align</c>.</param>
/// <param name="Instant">Why transitions are skipped, or <see langword="null"/> when they play; rendered as <c>data-instant</c>.</param>
/// <param name="TransitionStatus">The transition status, whose attributes the browser-side behavior writes.</param>
[PartState]
public sealed partial record TooltipPopupState(
    bool Open,
    Side? Side,
    Align? Align,
    TooltipInstantType? Instant,
    [property: MirroredField] TransitionStatus? TransitionStatus);

// TIP §3.6; tooltip/popup/TooltipPopupDataAttributes.ts, in its order.
/// <summary>Provides the names of the data attributes a tooltip popup renders.</summary>
public static class TooltipPopupDataAttributes
{
    /// <summary>Represents the attribute present while the tooltip is open: <c>data-open</c>.</summary>
    public const string Open = PopupDataAttributes.Open;

    /// <summary>Represents the attribute present while the tooltip is closed: <c>data-closed</c>.</summary>
    public const string Closed = PopupDataAttributes.Closed;

    /// <summary>Represents the attribute present while the popup is animating in: <c>data-starting-style</c>.</summary>
    public const string StartingStyle = PopupDataAttributes.StartingStyle;

    /// <summary>Represents the attribute present while the popup is animating out: <c>data-ending-style</c>.</summary>
    public const string EndingStyle = PopupDataAttributes.EndingStyle;

    /// <summary>Represents the attribute whose value is the side the popup is placed on: <c>data-side</c>.</summary>
    public const string Side = PopupDataAttributes.Side;

    /// <summary>Represents the attribute whose value is the popup's alignment: <c>data-align</c>.</summary>
    public const string Align = PopupDataAttributes.Align;

    /// <summary>Represents the attribute whose value says why transitions are skipped: <c>data-instant</c>.</summary>
    public const string Instant = "data-instant";
}

// Base UI's Tooltip.Popup (tooltip/popup/TooltipPopup.tsx); the contract is docs/components/tooltip.md §3.6, §5.4.
// - `tabindex="-1"` and data-base-ui-focusable (TIP-DOM-11), no role (TIP-ARIA-01; TIP §16 Q1 resolved as written).
// - The popup's `transitions` handle (OpenSelector "[data-open]", ReportOpenComplete): the status mirrored into the store,
//   the completion running onOpenChangeComplete and the unmount (TIP-EVT-05, TIP-ANI-01). It selects the open and mounted
//   state, so it brings the render-batch boundary (ADR 16 Amendments 2026-10-27).
// - The hover and dismiss listeners are the session's floating element's, the Positioner (TIP-DOM-14; M4 track 3).
/// <summary>
/// The container of the tooltip's content: Base UI's <c>Tooltip.Popup</c>, rendered as a <c>div</c>.
/// </summary>
/// <remarks>The part must be placed within a <see cref="TooltipPositioner"/>.</remarks>
public sealed partial class TooltipPopup : PartBase<TooltipPopupState>
{
    private const string TransitionNone = "transition: none";

    private static readonly StateAttributesMapping<TooltipPopupState> s_mapping = PopupStateMapping.CreateOpen<TooltipPopupState>();

    private readonly Action mirrorChanged;
    private readonly PopupTransitionAttributes transitionAttributes = new();
    private TooltipStoreView? view;
    private IDisposable? retainRegistration;
    private bool announcedRetain;
    private TooltipPositionerContext? positioner;
    private TooltipPortalContext? portalContext;
    private TooltipPopupState? state;
    private TransitionsTwin? transitions;
    private TwinHandle<TransitionsOptions>? transitionsHandle;
    private TransitionsOptions? sentTransitions;
    private Task? attaching;

    // ADR 04 Amendments 2026-12-04: the store's open count at the first render that showed the element; -1 before it.
    private int shownRevision = -1;
    private string? consumerStyle;
    private string? frozenStyle;
    private string? renderedStyle;

    /// <summary>Initializes a new instance of the <see cref="TooltipPopup"/> class.</summary>
    public TooltipPopup()
    {
        mirrorChanged = OnMirrorChanged;
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private TooltipRootContext? RootContext { get; set; }

    [CascadingParameter]
    private TooltipPositionerContext? PositionerContext { get; set; }

    [CascadingParameter]
    private TooltipPortalContext? PortalContext { get; set; }

    [CascadingParameter]
    private PopupPortalContext? Portal { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "div";

    // The pipeline reads the state before the part's attributes, so the record follows the store and the mirror here.
    /// <inheritdoc />
    protected override TooltipPopupState State
    {
        get
        {
            PositionerMirror mirror = positioner!.Mirror;
            TooltipStoreView current = view!;
            if (state is null
                || state.Open != current.Open
                || state.Side != mirror.Side
                || state.Align != mirror.Align
                || state.Instant != current.InstantType
                || state.TransitionStatus != current.TransitionStatus)
            {
                state = new TooltipPopupState(current.Open, mirror.Side, mirror.Align, current.InstantType, current.TransitionStatus);
            }

            return state;
        }
    }

    /// <inheritdoc />
    protected override StateAttributesMapping<TooltipPopupState>? StateAttributesMapping => s_mapping;

    // ADR 02 decision 1: under a substitute callback the twin finds the element by id.
    /// <inheritdoc />
    protected override bool UsesGeneratedId => RenderFunction is not null;

    /// <inheritdoc />
    private protected override IConsumerTaskOwner? OutlivingOwner => RootContext?.FailureOwner;

    /// <inheritdoc />
    private protected override Func<AttributeList, bool>? TransitionsOpen => TransitionsOpenMarker.DataOpen;

    /// <inheritdoc />
    /// <exception cref="InvalidOperationException">The popup is placed outside a <see cref="TooltipRoot{TPayload}"/> or a <see cref="TooltipPositioner"/>.</exception>
    protected override void OnInitialized()
    {
        // TIP-EDGE-02, then TIP-EDGE-04.
        TooltipRootContext root = TooltipRootContext.Require(RootContext);
        positioner = TooltipPositionerContext.Require(PositionerContext);
        positioner.Positioner.AddListener(mirrorChanged);
        view = root.CreateView(StateHasChanged, TooltipSelection.Open | TooltipSelection.Mounted | TooltipSelection.TransitionStatus | TooltipSelection.InstantType | TooltipSelection.UnmountRequests);

        // Issue 147 ((B1) with issue 148, chosen by the user 2026-10-29, ADR 04 Amendments 2026-10-29): the store tells the
        // part at the PreventUnmountOnClose() call, at a canceled close's reset and before each write that changes the
        // opt-out, and the part announces it through the transitions module's export, addressed by its element, ahead of any
        // render of the close: on Server the call lands before the close's batch, and after an attach already sent.
        retainRegistration = root.OnUnmountPreventionChanging(AnnounceRetainExit);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet() => portalContext = PortalContext;

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        TooltipStoreView current = view!;
        if (Element is { } element)
        {
            current.SetPopupElement(element);
            await SyncTransitionsAsync(element, current);
        }

        await current.AtBatchBoundaryAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            positioner?.Positioner.RemoveListener(mirrorChanged);
            view?.ClearPopupElement();
            view?.Dispose();
            view = null;
            retainRegistration?.Dispose();
            retainRegistration = null;
            if (transitions is not null)
            {
                _ = transitions.DisposeAsync().AsTask();
                transitions = null;
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        // D11 (TRN-STA-03): the status attributes are C#'s until the transitions handle attaches (PopupTransitionAttributes).
        // ADR 04 Amendments 2026-12-04: every open from this render to the attach is one the module never sees.
        if (shownRevision < 0)
        {
            shownRevision = view!.OpenRevision;
        }

        transitionAttributes.Add(attributes, view!.TransitionStatus);

        // TIP-DOM-11 (FOCUSABLE_POPUP_PROPS, popupStoreUtils.ts:27-30).
        attributes.Set("tabindex", "-1");
        attributes.Set(PopupMarkerAttributes.Focusable, string.Empty);
    }

    // TIP-ANI-02's TRN-DOM-05 clause (ADR 04 Amendments 2026-10-18, handover at attach; Amendments 2026-10-28, gap 13 of
    // M4 track 5): before attach C# renders `transition: none` while starting, ahead of the consumer's style; from attach the
    // style is frozen and the transitions module writes `transition: none` on each starting frame in its own band, under
    // the consumer's style, which it applies as its writer's consumer band.
    /// <inheritdoc />
    protected override void FinishAttributes(AttributeList attributes)
    {
        consumerStyle = attributes.TryGetValue(MergeProps.StyleAttribute, out AttributeValue merged) && merged.TryGetValue(out string text) && text.Length > 0 ? text : null;
        // The handover at attach (ADR 04 Amendments 2026-10-18): from the first render after the attach the part renders the
        // style it rendered before it, never a newly computed one, so Blazor never writes the attribute the modules own. Issue
        // 417: freezing the first post-attach render's own value removed the attribute when the status had left `starting`
        // by then, which wiped the modules' styles.
        if (frozenStyle is null)
        {
            if (transitionsHandle is null && attaching is null)
            {
                string? own = view!.TransitionStatus == TransitionStatus.Starting ? TransitionNone : null;
                string? style = own is null ? consumerStyle : consumerStyle is null ? own : own + "; " + consumerStyle;
                renderedStyle = style;
                if (style is null)
                {
                    attributes.Remove(MergeProps.StyleAttribute);
                }
                else
                {
                    attributes.Set(MergeProps.StyleAttribute, style);
                }

                return;
            }

            frozenStyle = renderedStyle ?? string.Empty;
        }

        if (frozenStyle.Length == 0)
        {
            attributes.Remove(MergeProps.StyleAttribute);
        }
        else
        {
            attributes.Set(MergeProps.StyleAttribute, frozenStyle);
        }
    }

    private void OnMirrorChanged()
    {
        PositionerMirror mirror = positioner!.Mirror;
        if (state is not null && (state.Side != mirror.Side || state.Align != mirror.Align))
        {
            StateHasChanged();
        }
    }

    private async Task SyncTransitionsAsync(ElementReference element, TooltipStoreView current)
    {
        if (transitions is null)
        {
            transitions = new TransitionsTwin(JSRuntime);
            transitions.StatusChanged += change => view?.MirrorStatus(change.Status);
            // The sweep of 2026-12-02: an OnOpenChangeComplete that fails reaches the part (ADR 05 Amendments 2026-12-02).
            transitions.TransitionCompleted += opened => InvokeObserved(() => view?.CompleteTransitionAsync(opened) ?? Task.CompletedTask);
            // ADR 04 Amendments 2026-12-03: a completion of an open state the popup has left is dropped.
            transitions.OpenRevision = () => view?.OpenRevision ?? 0;
        }

        if (transitionsHandle is null)
        {
            // A render during the pending first attach awaits it: TwinBase hands a repeated attach the pending handle.
            attaching ??= AttachTransitionsAsync(element, current);
            await attaching;
        }

        // Issue 213 (as Menu's item indicator, PR 183): a render during the attach sends what the attach did not carry.
        if (transitionsHandle is not null && transitions is not null && TransitionsOptions(current) is { } options && options != sentTransitions)
        {
            sentTransitions = options;
            await transitionsHandle.UpdateAsync(options);
        }
    }

    private TransitionsOptions TransitionsOptions(TooltipStoreView current) => new()
    {
        Open = current.Open,
        Mounted = current.Mounted,
        Status = current.TransitionStatus,
        KeepMounted = portalContext?.KeepMounted ?? false,
        ReportOpenComplete = true,
        OpenSelector = TransitionsOpenMarker.DataOpenSelector,
        UnmountRequests = current.UnmountRequests,
        RetainExit = current.PreventUnmountingOnClose,
        OpenRevision = current.OpenRevision,
        DisableTransitionWhileStarting = true,
        Style = consumerStyle ?? string.Empty,
    };

    // A twin not created yet (the portal's move pending) has nothing to address: its attach sends the store's value then.
    private void AnnounceRetainExit(bool retain)
    {
        if (transitions is null || Element is not { } element || announcedRetain == retain)
        {
            return;
        }

        announcedRetain = retain;
        _ = transitions.RetainExitAsync(element, retain).AsTask();
    }

    // Design point 3 of M4 track 1: the portal node is `display: none` in place until the portal module moves it, so the
    // first attach waits for the move, or the module reads no animation on an element not rendered yet.
    // On Server the move can complete after the close that unmounts this popup: the portal detaches from its own
    // after-render, a round trip after the render that disposed this part, so a disposed popup attaches nothing.
    // Issue 147 ((B1), ADR 04 Amendments 2026-10-29, as built): the options are read once the module is imported, right before
    // the attach is sent, so a close the store retained during the move or the import is in them, and a later one's
    // announcement follows the attach on the circuit.
    private async Task AttachTransitionsAsync(ElementReference element, TooltipStoreView current)
    {
        await PopupPortalContext.WhenMoved(Portal);
        if (transitions is not { } twin)
        {
            return;
        }

        await twin.PrepareAsync();
        if (transitions != twin)
        {
            return;
        }

        TransitionsOptions options = TransitionsOptions(current);
        sentTransitions = options;

        // ADR 04 Amendments 2026-12-04: an open whose close committed during the move or the import is completed ahead of
        // anything the module reports.
        if (OpenRevisions.OpenBefore(shownRevision, options.OpenRevision))
        {
            // Copied inside the block, so a closure is built only for a missed open (ADR 16 rule 7).
            TooltipStoreView store = current;
            int shown = shownRevision;
            int attach = options.OpenRevision;
            InvokeObserved(() => store.CompleteOpensBeforeAttachAsync(shown, attach));
        }

        transitionAttributes.HandOver();
        transitionsHandle = await twin.AttachAsync(element, options);
        attaching = null;
    }
}
