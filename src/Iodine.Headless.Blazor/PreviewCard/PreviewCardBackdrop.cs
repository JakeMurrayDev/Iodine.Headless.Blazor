using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// PRV-STA-08 (preview-card/backdrop/PreviewCardBackdrop.tsx:26-29). TransitionStatus is the `transitions` module's (ADR 04
// §2): mirrored.
/// <summary>Represents the state of a preview card backdrop, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Open">A value indicating whether the preview card is open; projected as <c>data-open</c> or <c>data-closed</c>.</param>
/// <param name="TransitionStatus">
/// The phase of the preview card's enter or exit transition, or <see langword="null"/>; its <c>data-starting-style</c> and
/// <c>data-ending-style</c> are written by the browser-side behavior.
/// </param>
[PartState]
public sealed partial record PreviewCardBackdropState(bool Open, [property: MirroredField] TransitionStatus? TransitionStatus);

// preview-card/backdrop/PreviewCardBackdropDataAttributes.ts (PRV-DOM-19).
/// <summary>Provides the names of the data attributes a preview card backdrop renders.</summary>
public static class PreviewCardBackdropDataAttributes
{
    /// <summary>Represents the attribute present while the preview card is open: <c>data-open</c>.</summary>
    public const string Open = PopupDataAttributes.Open;

    /// <summary>Represents the attribute present while the preview card is closed: <c>data-closed</c>.</summary>
    public const string Closed = PopupDataAttributes.Closed;

    /// <summary>Represents the attribute present while the backdrop is animating in: <c>data-starting-style</c>.</summary>
    public const string StartingStyle = PopupDataAttributes.StartingStyle;

    /// <summary>Represents the attribute present while the backdrop is animating out: <c>data-ending-style</c>.</summary>
    public const string EndingStyle = PopupDataAttributes.EndingStyle;
}

// Base UI's PreviewCard.Backdrop (preview-card/backdrop/PreviewCardBackdrop.tsx); the contract is
// docs/components/preview-card.md §3.4, §5.6, in PreviewCardBackdrop's shape (M4 track 5): role="presentation", hidden while
// unmounted, and pointer-events: none, user-select: none and -webkit-user-select: none always, under the consumer's
// style (PRV-DOM-18); its own TransitionsTwin writes the status attributes and ends its exit as the PreviewCard's does
// (PreviewCardBackdrop's landed precedent, in place of the brief's ExternalExit). It may render inside or outside the Portal,
// anywhere under the Root (PRV-STR-07, PRV §16 Q9).
/// <summary>Represents an overlay beneath a preview card, Base UI's <c>PreviewCard.Backdrop</c>, rendered as a <c>div</c>.</summary>
public sealed partial class PreviewCardBackdrop : PartBase<PreviewCardBackdropState>
{
    private const string InertStyle = "pointer-events: none; user-select: none; -webkit-user-select: none";
    private const string OpenSelector = TransitionsOpenMarker.DataOpenSelector;

    private static readonly StateAttributesMapping<PreviewCardBackdropState> s_mapping = PopupStateMapping.CreateOpen<PreviewCardBackdropState>();

    private readonly TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly PopupTransitionAttributes transitionAttributes = new();
    private PreviewCardStoreView? view;
    private PreviewCardBackdropState? state;
    private TransitionsTwin? transitions;
    private TwinHandle<TransitionsOptions>? transitionsHandle;
    private TransitionsOptions? sentTransitions;
    private Task? attaching;
    private IDisposable? retainRegistration;
    private bool announcedRetain;
    private UnseenOpen unseenOpen;
    private bool disposed;

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private PreviewCardRootContext? RootContext { get; set; }

    [CascadingParameter]
    private PopupPortalContext? Portal { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "div";

    // The pipeline reads the state before the part's attributes, so the record follows the store here.
    /// <inheritdoc />
    protected override PreviewCardBackdropState State
    {
        get
        {
            bool isOpen = view!.Open;
            TransitionStatus? current = view.TransitionStatus;
            if (state is null || state.Open != isOpen || state.TransitionStatus != current)
            {
                state = new PreviewCardBackdropState(isOpen, current);
            }

            return state;
        }
    }

    /// <inheritdoc />
    protected override StateAttributesMapping<PreviewCardBackdropState>? StateAttributesMapping => s_mapping;

    /// <inheritdoc />
    protected override bool UsesGeneratedId => RenderFunction is not null;

    /// <summary>Gets a task that completes once the backdrop's transitions handle has attached the first time.</summary>
    internal Task TwinAttached => attached.Task;

    /// <inheritdoc />
    private protected override Func<AttributeList, bool>? TransitionsOpen => TransitionsOpenMarker.DataOpen;

    /// <inheritdoc />
    /// <exception cref="InvalidOperationException">The backdrop is not inside a <see cref="PreviewCardRoot{TPayload}"/>.</exception>
    protected override void OnInitialized()
    {
        // PRV-EDGE-01.
        PreviewCardRootContext root = PreviewCardRootContext.Require(RootContext);
        view = root.CreateView(StateHasChanged, PreviewCardSelection.Open | PreviewCardSelection.Mounted | PreviewCardSelection.TransitionStatus | PreviewCardSelection.UnmountRequests);

        // Issue 147 ((B1)), as Popover's backdrop: its own handle keeps a retained close's ending phase as the popup's does.
        retainRegistration = root.OnUnmountPreventionChanging(AnnounceRetainExit);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        // Issue 553: a disabled backdrop has no element, and its id names none; the render that brings one back attaches it.
        if (!Enabled || (Element is null && Id is null))
        {
            return;
        }

        // The view is read before the portal's move: a backdrop disposed during the await leaves it null.
        PreviewCardStoreView current = view!;
        await PopupPortalContext.WhenMoved(Portal);

        // Issue 149's class: the portal's move can complete after the part was disposed, which must create no twin.
        if (disposed)
        {
            return;
        }

        transitions ??= new TransitionsTwin(JSRuntime);
        if (transitionsHandle is null)
        {
            // Issue 553: an attach that ended without a handle (`Enabled` took the element while it waited) is made again.
            if (attaching is { IsCompleted: true })
            {
                attaching = null;
            }

            attaching ??= AttachAsync(transitions, current);
            await attaching;
        }

        // Issue 213 (as Menu's item indicator, PR 183): a render during the attach sends what the attach did not carry.
        if (transitionsHandle is not null && !disposed && TransitionsOptions(current) is { } options && options != sentTransitions)
        {
            sentTransitions = options;
            await transitionsHandle.UpdateAsync(options);
        }

        // It selects the mounted state, so it brings the render-batch boundary (ADR 16 Amendments 2026-10-27).
        await current.AtBatchBoundaryAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            disposed = true;
            view?.Dispose();
            view = null;
            retainRegistration?.Dispose();
            retainRegistration = null;
            if (transitions is not null)
            {
                _ = transitions.DisposeAsync().AsTask();
                transitions = null;
                transitionsHandle = null;
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        // D11 (TRN-STA-03): the status attributes are C#'s until the transitions handle attaches (PopupTransitionAttributes).
        transitionAttributes.Add(attributes, view!.TransitionStatus);

        attributes.Set("role", "presentation");
        if (unseenOpen.Hides(view!.Open, view.Mounted, view.PreventUnmountingOnClose))
        {
            attributes.Set("hidden", true);
        }

        attributes.Set(MergeProps.StyleAttribute, InertStyle);
    }

    private TransitionsOptions TransitionsOptions(PreviewCardStoreView current) => new()
    {
        Open = current.Open,
        Mounted = current.Mounted && !unseenOpen.IsCurrent,
        Status = current.TransitionStatus,
        UnmountRequests = current.UnmountRequests,
        OpenSelector = OpenSelector,
        RetainExit = current.PreventUnmountingOnClose,
    };

    // A twin not created yet has nothing to address, nor has a backdrop without an element reference (a render function's):
    // its attach or its next update sends the store's value then.
    private void AnnounceRetainExit(bool retain)
    {
        if (transitions is null || Element is not { } element || announcedRetain == retain)
        {
            return;
        }

        announcedRetain = retain;
        _ = transitions.RetainExitAsync(element, retain).AsTask();
    }

    // As the popup's (issue 147 (B1), as built): the options are read once the module is imported, right before the attach.
    private async Task AttachAsync(TransitionsTwin twin, PreviewCardStoreView current)
    {
        await twin.PrepareAsync();
        if (disposed || transitions != twin || !Enabled || (Element is null && Id is null))
        {
            // `Enabled` can take the element while the module loads; the render that brings one back attaches it.
            attaching = null;
            return;
        }

        TransitionsOptions options = TransitionsOptions(current);
        sentTransitions = options;
        transitionAttributes.HandOver();
        transitionsHandle = Element is { } element
            ? await twin.AttachAsync(element, options)
            : await twin.AttachAsync(Id!, options);
        attaching = null;
        attached.TrySetResult();
    }
}
