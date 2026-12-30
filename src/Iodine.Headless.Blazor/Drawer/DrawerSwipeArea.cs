using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// DRW §3.6, DRW-STA-01 (drawer/swipe-area/DrawerSwipeArea.tsx:437-442): the swipe area's state object. Swiping is mirrored
// (ADR 04 §2): the `drawer` module writes the area's data-swiping during its gesture (8b).
/// <summary>Represents the state of a drawer's swipe area, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Open">A value indicating whether the drawer is open; projected as <c>data-open</c> or <c>data-closed</c>.</param>
/// <param name="Swiping">
/// A value indicating whether the area's own gesture is active; its <c>data-swiping</c> attribute is written by the
/// browser-side behavior.
/// </param>
/// <param name="SwipeDirection">The direction that opens the drawer; projected as <c>data-swipe-direction</c>.</param>
/// <param name="Disabled">A value indicating whether swiping to open is disabled; projected as <c>data-disabled</c>.</param>
[PartState]
public sealed partial record DrawerSwipeAreaState(bool Open, [property: MirroredField] bool Swiping, SwipeDirection SwipeDirection, bool Disabled);

// DRW-STR-02 (drawer/swipe-area/DrawerSwipeAreaDataAttributes.ts).
/// <summary>Provides the names of the data attributes a drawer's swipe area renders.</summary>
public static class DrawerSwipeAreaDataAttributes
{
    /// <summary>Represents the attribute present while the drawer is open: <c>data-open</c>.</summary>
    public const string Open = "data-open";

    /// <summary>Represents the attribute present while the drawer is closed: <c>data-closed</c>.</summary>
    public const string Closed = "data-closed";

    /// <summary>Represents the attribute present while the area is being swiped: <c>data-swiping</c>.</summary>
    public const string Swiping = "data-swiping";

    /// <summary>Represents the attribute that holds the direction that opens the drawer: <c>data-swipe-direction</c>.</summary>
    public const string SwipeDirection = "data-swipe-direction";

    /// <summary>Represents the attribute present while swiping to open is disabled: <c>data-disabled</c>.</summary>
    public const string Disabled = "data-disabled";
}

// Base UI's Drawer.SwipeArea (drawer/swipe-area/DrawerSwipeArea.tsx:80-490); the contract is docs/components/drawer.md (§3.6,
// §5.5, §6.2.6; DRW-STR-07). Its own type (decision 20 (a) of the M6 plan, chosen by the user 2026-11-18). C# renders the
// state attributes, role and aria-hidden, the id and the inline pointer-events and touch-action, and registers the element in
// the root's trigger registry after each render whose id or element changed (Base UI's layout effect over
// useTriggerRegistration); the gesture, the open movement and the outside-press guard are the `drawer` module's, attached
// after each render (M6 track 8b slice 4, 2026-11-21): its open and close requests come back as OnOpenRequest, answered in
// the next update, and its swiping report keeps the area enabled over the drawer it is opening (DRW-PTR-26).
/// <summary>
/// Represents an invisible area that opens the drawer when swiped, Base UI's <c>Drawer.SwipeArea</c>, rendered as a
/// <c>div</c>.
/// </summary>
/// <remarks>
/// Place it along the edge the drawer opens from. It is hidden from assistive technology and takes no pointer events while
/// the drawer is open or the area is disabled.
/// </remarks>
public sealed partial class DrawerSwipeArea : PartBase<DrawerSwipeAreaState>
{
    private const string PanX = "touch-action: pan-x";
    private const string PanY = "touch-action: pan-y";
    private const string DisabledPanX = "pointer-events: none; " + PanX;
    private const string DisabledPanY = "pointer-events: none; " + PanY;

    private static readonly StateAttributesMapping<DrawerSwipeAreaState> s_mapping = PopupStateMapping.CreateOpen<DrawerSwipeAreaState>()
        .Map<SwipeDirection>(nameof(DrawerSwipeAreaState.SwipeDirection), DrawerSwipeDirections.Project);

    private IDisposable? openSubscription;
    private IDisposable? settingsSubscription;
    private IDisposable? twinRootSubscription;
    private IDisposable? twinDrawerSubscription;
    private DrawerTwin? twin;
    private TwinHandle<DrawerOptions>? handle;
    private Task<TwinHandle<DrawerOptions>>? attaching;
    private DrawerOptions? sentOptions;
    private ElementReference? sentPopup;
    private ElementReference? sentBackdrop;
    private int answeredOpen;
    private bool rendered;
    private bool swiping;
    private string? registeredId;
    private PopupTriggerElement registeredElement;
    private DrawerSwipeAreaState state = new(false, false, Blazor.SwipeDirection.Up, false);

    private SwipeDirection OpeningDirection => SwipeDirection ?? DrawerSwipeDirections.Opposite(Drawer!.SwipeDirection);

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private IDialogRootContext? Context { get; set; }

    [CascadingParameter]
    private DrawerRootContext? Drawer { get; set; }

    // DRW-API-08
    /// <summary>Gets or sets a value indicating whether swiping to open is disabled.</summary>
    /// <value>The default is <see langword="false"/>.</value>
    [Parameter]
    public bool Disabled { get; set; }

    // DRW-API-09
    /// <summary>Gets or sets the direction that opens the drawer.</summary>
    /// <value>
    /// <see langword="null"/>, the default, for the opposite of the root's <see cref="DrawerRoot{TPayload}.SwipeDirection"/>:
    /// up for a drawer dismissed downward.
    /// </value>
    [Parameter]
    public SwipeDirection? SwipeDirection { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "div";

    /// <inheritdoc />
    protected override DrawerSwipeAreaState State
    {
        get
        {
            bool open = Context!.Open;
            SwipeDirection direction = OpeningDirection;
            if (state.Open != open || state.Swiping != swiping || state.SwipeDirection != direction || state.Disabled != Disabled)
            {
                state = new DrawerSwipeAreaState(open, swiping, direction, Disabled);
            }

            return state;
        }
    }

    /// <inheritdoc />
    protected override StateAttributesMapping<DrawerSwipeAreaState>? StateAttributesMapping => s_mapping;

    /// <inheritdoc />
    protected override bool UsesGeneratedId => true;

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        if (Context is null || Drawer is null)
        {
            throw DialogParts.MissingRoot("Drawer");
        }

        twin = new DrawerTwin(JSRuntime);
        twin.SwipingChanged += next => _ = InvokeAsync(() =>
        {
            swiping = next;
            StateHasChanged();
        });
        twin.OpenRequested += request => _ = InvokeAsync(() => OpenAsync(request));
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        rendered = true;
        Register();
        await SyncTwinAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            openSubscription?.Dispose();
            settingsSubscription?.Dispose();
            twinRootSubscription?.Dispose();
            twinDrawerSubscription?.Dispose();
            Unregister(disposing: true);
            if (twin is not null)
            {
                _ = twin.DisposeAsync().AsTask();
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void SubscribeSelectors()
    {
        openSubscription = Context!.Subscribe(DialogFields.Open, StateHasChanged);
        settingsSubscription = Drawer!.Subscribe(DrawerFields.Settings, StateHasChanged);

        // The handle's options reach the module without a render of the area.
        twinRootSubscription = Context.Subscribe(DialogFields.Mounted, SyncTwinLater);
        twinDrawerSubscription = Drawer.Subscribe(DrawerFields.Elements | DrawerFields.FrontmostHeight, SyncTwinLater);
    }

    // DRW-DOM-29, DRW-PTR-26: enabled iff not disabled and (closed or its own gesture active); the gesture is the module's, so
    // C# renders the resting value of an open drawer.
    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        bool enabled = !Disabled && (!Context!.Open || swiping);
        bool horizontal = DrawerSwipeDirections.IsHorizontal(OpeningDirection);
        attributes.Set("role", "presentation");
        attributes.Set("aria-hidden", "true");
        attributes.Set("style", enabled ? (horizontal ? PanY : PanX) : (horizontal ? DisabledPanY : DisabledPanX));
    }

    // Slice 4: attaches the area's handle once it renders, then sends each change of its options or of the elements it
    // writes on. ADR 16: an unchanged render compares scalars and sends nothing. A change can come before the first render has
    // reached a page, and a prerender's never does: a script call fails there.
    private async Task SyncTwinAsync()
    {
        if (!rendered || Element is not { } element || twin is null)
        {
            return;
        }

        IDialogRootContext root = Context!;
        DrawerRootContext drawer = Drawer!;
        string direction = SwipeDirectionLiterals.ToLiteral(OpeningDirection);
        if (handle is not null && sentOptions is { } sent
            && sent.Open == root.Open && sent.Mounted == root.Mounted && sent.Disabled == Disabled
            && string.Equals(sent.SwipeDirection, direction, StringComparison.Ordinal) && sent.AnsweredOpen == answeredOpen
            && ReferenceEquals(sent.Provider, drawer.Provider?.Token) && sent.FrontmostHeight == drawer.FrontmostHeight
            && string.Equals(sent.PopupId, root.FloatingId, StringComparison.Ordinal) && SameElements())
        {
            return;
        }

        TwinReferences references = new();
        int? popup = drawer.PopupElement is { } popupElement ? references.Add(popupElement) : null;
        int? backdrop = drawer.BackdropElement is { } backdropElement ? references.Add(backdropElement) : null;
        DrawerOptions options = new()
        {
            Role = DrawerTwin.SwipeAreaRole,
            Open = root.Open,
            Mounted = root.Mounted,
            Disabled = Disabled,
            SwipeDirection = direction,
            Provider = drawer.Provider?.Token,
            FrontmostHeight = drawer.FrontmostHeight,
            SessionToken = root.SessionToken,
            PopupId = root.FloatingId,
            AnsweredOpen = answeredOpen,
            Popup = popup,
            Backdrop = backdrop,
        };
        sentOptions = options;
        sentPopup = drawer.PopupElement;
        sentBackdrop = drawer.BackdropElement;
        if (handle is null)
        {
            if (attaching is not null)
            {
                return;
            }

            attaching = twin.AttachAsync(element, options, references).AsTask();
            handle = await attaching;

            // A change made while the attach was in flight.
            sentOptions = null;
            await SyncTwinAsync();
            return;
        }

        await handle.UpdateAsync(options, references);
    }

    // DRW-PTR-28, PTR-30: the gesture's open or close, with the area as the trigger; answered whatever its outcome. An
    // exception of the consumer's callbacks answers it too, so the module ends a release's wait for it, and then reaches
    // the part's error boundary (the audit of 2026-12-01, F4); the answer goes first, as the boundary may remove the part.
    private async Task OpenAsync(DrawerOpenRequest request)
    {
        OpenChangeEventDetails details = new(EventReason.Swipe, request.Event, new EventTrigger(Id, Element));
        Exception? fault = null;
        try
        {
            await Context!.RequestOpenAsync(request.Open, details);
        }
        catch (Exception exception)
        {
            fault = exception;
        }

        answeredOpen = Math.Max(answeredOpen, request.Request);
        try
        {
            await SyncTwinAsync();
        }
        finally
        {
            if (fault is not null)
            {
                await DispatchExceptionAsync(fault);
            }
        }
    }

    private void SyncTwinLater() => _ = InvokeAsync(SyncTwinAsync);

    private bool SameElements() =>
        string.Equals(sentPopup?.Id, Drawer!.PopupElement?.Id, StringComparison.Ordinal)
        && string.Equals(sentBackdrop?.Id, Drawer.BackdropElement?.Id, StringComparison.Ordinal);

    // DRW-API-10: a registration is the pair (id, element); a change of either unregisters, then registers again.
    private void Register()
    {
        string? id = Id;
        PopupTriggerElement next = new(this, Element);
        if (registeredId is not null && string.Equals(registeredId, id, StringComparison.Ordinal) && registeredElement == next)
        {
            return;
        }

        Unregister(disposing: false);
        if (string.IsNullOrEmpty(id))
        {
            return;
        }

        registeredId = id;
        registeredElement = next;
        Drawer!.RegisterTrigger(id, next);
    }

    private void Unregister(bool disposing)
    {
        if (registeredId is null)
        {
            return;
        }

        string previous = registeredId;
        registeredId = null;
        Drawer!.UnregisterTrigger(previous, registeredElement, disposing);
    }
}
