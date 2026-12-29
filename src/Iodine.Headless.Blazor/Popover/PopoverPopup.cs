using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// POP-STA-13, §3.5 state object (popover/popup/PopoverPopup.tsx:76-82, 128-149). Side and Align are C#-rendered from the
// Positioner's mirror (POP-DOM-27; ADR 08 Amendments 2026-10-27), a round trip behind the Positioner's on Server;
// TransitionStatus is the `transitions` module's (ADR 04 §2): mirrored.
/// <summary>Represents the state of a popover popup, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Open">A value indicating whether the popover is open; projected as <c>data-open</c> or <c>data-closed</c>.</param>
/// <param name="Side">The side of the anchor the popover is placed on; projected as <c>data-side</c>.</param>
/// <param name="Align">The alignment against the anchor; projected as <c>data-align</c>.</param>
/// <param name="Instant">Why the next transition is skipped, or <see langword="null"/>; projected as <c>data-instant</c>.</param>
/// <param name="TransitionStatus">
/// The phase of the popup's enter or exit transition, or <see langword="null"/>; its <c>data-starting-style</c> and
/// <c>data-ending-style</c> are written by the browser-side behavior.
/// </param>
[PartState]
public sealed partial record PopoverPopupState(
    bool Open,
    Side? Side,
    Align? Align,
    PopoverInstantType? Instant,
    [property: MirroredField] TransitionStatus? TransitionStatus);

// popover/popup/PopoverPopupDataAttributes.ts (POP-DOM-25..28).
/// <summary>Provides the names of the data attributes a popover popup renders.</summary>
public static class PopoverPopupDataAttributes
{
    /// <summary>Represents the attribute present while the popover is open: <c>data-open</c>.</summary>
    public const string Open = PopupDataAttributes.Open;

    /// <summary>Represents the attribute present while the popover is closed: <c>data-closed</c>.</summary>
    public const string Closed = PopupDataAttributes.Closed;

    /// <summary>Represents the attribute present while the popup is animating in: <c>data-starting-style</c>.</summary>
    public const string StartingStyle = PopupDataAttributes.StartingStyle;

    /// <summary>Represents the attribute present while the popup is animating out: <c>data-ending-style</c>.</summary>
    public const string EndingStyle = PopupDataAttributes.EndingStyle;

    /// <summary>Represents the attribute whose value is the side of the anchor: <c>data-side</c>.</summary>
    public const string Side = PopupDataAttributes.Side;

    /// <summary>Represents the attribute whose value is the alignment against the anchor: <c>data-align</c>.</summary>
    public const string Align = PopupDataAttributes.Align;

    /// <summary>Represents the attribute whose value says why the next transition is skipped: <c>data-instant</c>.</summary>
    public const string Instant = "data-instant";
}

// popover/popup/PopoverPopupCssVars.ts (POP-DOM-30).
/// <summary>Provides the names of the CSS variables a popover popup sets.</summary>
public static class PopoverPopupCssVars
{
    /// <summary>Represents the popup's width while a viewport animates a content change: <c>--popup-width</c>.</summary>
    public const string PopupWidth = PopupCssVars.PopupWidth;

    /// <summary>Represents the popup's height while a viewport animates a content change: <c>--popup-height</c>.</summary>
    public const string PopupHeight = PopupCssVars.PopupHeight;
}

// Base UI's Popover.Popup (popover/popup/PopoverPopup.tsx); the contract is docs/components/popover.md §3.5, §5.4, §6.3, §9.
// - role="dialog", the floating id unless the consumer's (POP-DOM-23), tabindex="-1" and data-base-ui-focusable, never
//   managed (POP-DOM-24; §16 Q3 mirrored, settled by the orchestrator 2026-10-27), aria-labelledby and aria-describedby
//   from the Title and Description (POP-ARIA-05/06; the consumer's wins).
// - Its TransitionsTwin: the completion watcher, OpenSelector [data-open], ReportOpenComplete, UnmountRequests (the
//   Collapsible precedent); its style is handed over at attach (ADR 04 Amendments 2026-10-18), so the `transitions` and
//   `popup` modules write `transition: none` and the auto-resize variables over the consumer's style.
// - The close-part count, cascaded fixed: FocusManagerModal = Modal is not off and a PopoverClose is inside (POP-STA-10).
// - It selects the open and mounted state, so it registers as a boundary part (ADR 16 Amendments 2026-10-27).
// - The focus manager (PopoverPopup.tsx:108-122; FLT §4.8, FocusManagerBehavior): trapped only when FocusManagerModal,
//   disabled while unmounted or hover-opened, restoring to the popup, anchored at the active trigger whose guards count as
//   Tab's way out; the inputs are set before each render and again after it, for a target that render created.
/// <summary>Represents the container of a popover's content, Base UI's <c>Popover.Popup</c>, rendered as a <c>div</c>.</summary>
public sealed partial class PopoverPopup : PartBase<PopoverPopupState>
{
    private const string OpenSelector = TransitionsOpenMarker.DataOpenSelector;
    private const string StartingStyle = "transition: none";

    private static readonly StateAttributesMapping<PopoverPopupState> s_mapping = PopupStateMapping.CreateOpen<PopoverPopupState>();
    private static readonly PopupOptions s_freeKeys = new() { Popup = new PopupElementOptions() };
    private static readonly PopupOptions s_stoppedKeys = new() { Popup = new PopupElementOptions { StopCompositeKeys = true } };

    private readonly TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly PopoverClosePartCount closeParts;
    private readonly Action positionerChanged;
    private readonly RenderFragment cascadedContent;
    private readonly PopupTransitionAttributes transitionAttributes = new();
    private PopoverSubscription? subscription;
    private PopoverSelection<bool>? open;
    private PopoverSelection<bool>? mounted;
    private PopoverSelection<TransitionStatus?>? status;
    private PopoverSelection<PopoverInstantType?>? instant;
    private PopoverSelection<string?>? titleId;
    private PopoverSelection<string?>? descriptionId;
    private PopoverSelection<PopoverModalKind>? modal;
    private PopoverSelection<int>? unmountRequests;
    private IDisposable? boundaryPart;
    private PopoverPopupState? state;
    private PopupModuleAttachment? module;
    private TransitionsTwin? transitions;
    private TwinHandle<TransitionsOptions>? transitionsHandle;
    private TransitionsOptions? sentTransitions;
    private Task? attaching;

    // ADR 04 Amendments 2026-12-04: the store's open count at the first render that showed the element; -1 before it.
    private int shownRevision = -1;
    private string? frozenStyle;
    private string? renderedStyle;
    private string? consumerStyle;
    private RenderFragment? consumerContent;
    private FocusManagerBehavior? focus;
    private PopoverSelection<bool>? hoverOpened;
    private PopoverSelection<InteractionType?>? openMethod;
    private PopoverSelection<string?>? activeTriggerId;
    private PopoverSelection<PopupTriggerElement?>? activeTrigger;
    private PopoverSelection<EventSnapshot?>? closeEvent;
    private PopoverSelection<OpenChangeRelay?>? relay;
    private PopoverSelection<bool>? retainExit;
    private IDisposable? retainRegistration;
    private bool announcedRetain;
    private bool disposed;
    private bool initialResolved;
    // Whether the popup has rendered once, and so its children's element references are captured (the Dialog audit's F2).
    private bool rendered;
    private bool renderedOpen;
    private bool warnedUncaptured;
    private FocusTargetValue? resolvedInitial;
    private FinalFocusAnswer finalAnswer;
    private bool warnedInitialFocus;
    private bool warnedFinalFocus;

    /// <summary>Initializes a new instance of the <see cref="PopoverPopup"/> class.</summary>
    public PopoverPopup()
    {
        closeParts = new PopoverClosePartCount(OnClosePartsChanged);
        positionerChanged = OnPositionerChanged;
        cascadedContent = RenderCascade;
    }

    // RND-DOM-32, POP-DOM-23 (issue 344, issue 250's shape): an `id` Razor writes as `@null` is a removed id, so the popup
    // falls back to the generated one and the owner's IDREFs follow it.
    private bool HasConsumerId => Rendering.RenderedId.ConsumerId(AdditionalAttributes) is not null;

    private string? RenderedId => Rendering.RenderedId.ConsumerId(AdditionalAttributes) ?? RootContext!.State.FloatingId;

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private PopoverRootContext? RootContext { get; set; }

    [CascadingParameter]
    private PositionerContext? PositionerContext { get; set; }

    [CascadingParameter]
    private PopupPortalContext? Portal { get; set; }

    [CascadingParameter]
    private ToolbarRootContext? ToolbarContext { get; set; }

    [CascadingParameter]
    private PopoverPortalContext? PortalState { get; set; }

    /// <summary>Gets or sets where focus moves when the popover opens.</summary>
    /// <value>
    /// <see langword="false"/> to move no focus, <see langword="true"/> for the default, an element or an element's id;
    /// <see langword="null"/>, the default, for the popup itself after a touch open, else its first tabbable element. An
    /// element is the reference its <c>@ref</c> field held when this popup was rendered, so name an element inside the popup
    /// by its id or through <see cref="InitialFocusResolver"/>.
    /// </value>
    [Parameter]
    public FocusTargetValue? InitialFocus { get; set; }

    /// <summary>Gets or sets a function that chooses where focus moves when the popover opens, from how it was opened.</summary>
    /// <value>
    /// A function of the open interaction type that returns the target, <see langword="true"/> for the default, or
    /// <see langword="null"/> to move no focus; it wins over <see cref="InitialFocus"/>. It is called once per open, after
    /// the popup's content has rendered, so it can return an element inside the popup through its <c>@ref</c> field. The
    /// default is <see langword="null"/>.
    /// </value>
    [Parameter]
    public Func<InteractionType, FocusTargetValue?>? InitialFocusResolver { get; set; }

    /// <summary>Gets or sets where focus returns when the popover closes.</summary>
    /// <value>
    /// <see langword="false"/> to move no focus, <see langword="true"/> for the default, an element or an element's id;
    /// <see langword="null"/>, the default, for the trigger.
    /// </value>
    [Parameter]
    public FocusTargetValue? FinalFocus { get; set; }

    /// <summary>Gets or sets a function that chooses where focus returns when the popover closes, from how it was closed.</summary>
    /// <value>
    /// A function of the close interaction type that returns the target, <see langword="true"/> for the default, or
    /// <see langword="null"/> to move no focus; it wins over <see cref="FinalFocus"/>. The default is <see langword="null"/>.
    /// </value>
    [Parameter]
    public Func<InteractionType, FocusTargetValue?>? FinalFocusResolver { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "div";

    // The pipeline reads the state before the part's attributes, so the record follows the store and the mirror here.
    /// <inheritdoc />
    protected override PopoverPopupState State
    {
        get
        {
            PositionerMirror mirror = PositionerContext!.Mirror;
            bool isOpen = open!.Value;
            PopoverInstantType? instantType = instant!.Value;
            TransitionStatus? current = status!.Value;
            if (state is null || state.Open != isOpen || state.Side != mirror.Side || state.Align != mirror.Align || state.Instant != instantType || state.TransitionStatus != current)
            {
                state = new PopoverPopupState(isOpen, mirror.Side, mirror.Align, instantType, current);
            }

            return state;
        }
    }

    /// <inheritdoc />
    protected override StateAttributesMapping<PopoverPopupState>? StateAttributesMapping => s_mapping;

    /// <inheritdoc />
    private protected override IConsumerTaskOwner? OutlivingOwner => RootContext?.FailureOwner;

    /// <summary>Gets a task that completes once the popup's transitions handle has attached the first time.</summary>
    internal Task TwinAttached => attached.Task;

    /// <summary>Gets a value indicating whether a close part is mounted inside the popup.</summary>
    internal bool HasClosePart => closeParts.HasClosePart;

    /// <summary>Gets the popup's <c>popup</c> twin attachment, for the tests.</summary>
    internal PopupModuleAttachment Module => module!;

    /// <inheritdoc />
    private protected override Func<AttributeList, bool>? TransitionsOpen => TransitionsOpenMarker.DataOpen;

    /// <inheritdoc />
    public override Task SetParametersAsync(ParameterView parameters)
    {
        // The part replaces ChildContent with its own cascade, so a parameter set without content must not keep it.
        ChildContent = null;
        return base.SetParametersAsync(parameters);
    }

    /// <inheritdoc />
    /// <exception cref="InvalidOperationException">The popup is not inside a <see cref="PopoverRoot{TPayload}"/> and a <see cref="PopoverPositioner"/>.</exception>
    protected override void OnInitialized()
    {
        PopoverRootContext root = PopoverRootContext.Require(RootContext);
        PopoverArrow.RequirePositioner(PositionerContext);
        subscription = root.Subscribe(StateHasChanged);
        open = subscription.Select(PopoverSelectors.Open);
        mounted = subscription.Select(PopoverSelectors.Mounted);
        status = subscription.Select(PopoverSelectors.TransitionStatus);
        instant = subscription.Select(PopoverSelectors.InstantType);
        titleId = subscription.Select(PopoverSelectors.TitleElementId);
        descriptionId = subscription.Select(PopoverSelectors.DescriptionElementId);
        modal = subscription.Select(PopoverSelectors.Modal);
        unmountRequests = subscription.Select(PopoverSelectors.UnmountRequests);
        hoverOpened = subscription.Select(PopoverSelectors.HoverOpened);
        openMethod = subscription.Select(PopoverSelectors.OpenMethod);
        activeTriggerId = subscription.Select(PopoverSelectors.ActiveTriggerId);
        activeTrigger = subscription.Select(PopoverSelectors.ActiveTriggerElement);
        closeEvent = subscription.Select(PopoverSelectors.CloseEvent);
        relay = subscription.Select(PopoverSelectors.OpenChange);
        retainExit = subscription.Select(PopoverSelectors.PreventUnmountingOnClose);

        // Issue 147 ((B1) with issue 148, chosen by the user 2026-10-29, ADR 04 Amendments 2026-10-29): the store tells the
        // part at the PreventUnmountOnClose() call, at a canceled close's reset and before each write that changes the
        // opt-out, and the part announces it through the transitions module's export, addressed by its element, ahead of any
        // render of the close: on Server the call lands before the close's batch, and after an attach already sent.
        retainRegistration = root.OnUnmountPreventionChanging(AnnounceRetainExit);
        focus = new FocusManagerBehavior(JSRuntime, InvokeAsync, snapshot =>
            root.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.FocusOut) { Event = snapshot }), DispatchExceptionAsync);
        boundaryPart = root.RegisterBoundaryPart();
        PositionerContext!.AddListener(positionerChanged);
        module = new PopupModuleAttachment(JSRuntime);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        consumerContent = ChildContent;
        ChildContent = cascadedContent;
        focus!.Portal = Portal;
        WarnBothFocusForms();
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        // POP-STA-10: written every render, so the Trigger's guards and the trap agree.
        bool trapped = modal!.Value != PopoverModalKind.NonModal && closeParts.HasClosePart;
        RootContext!.SetFocusManagerModal(trapped);
        renderedOpen = open!.Value;
        focus!.SetInputs(FocusInputs(trapped));
        base.BuildRenderTree(builder);
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        PopoverRootContext root = RootContext!;
        if (mounted!.Value || PortalState?.KeepMounted == true)
        {
            rendered = true;
        }

        focus!.Prepare(Element, null);
        if (Element is { } element)
        {
            root.SetPopupElement(element, RenderedId);

            // Issue 381 (design point 10m-1 (a), chosen by the user 2026-11-27; the rule and its cost in ADR 04 Amendments
            // 2026-11-27): inside a toolbar the key stop's attach is sent before the focus manager's below.
            ValueTask prepared = ToolbarContext is not null && !module!.Attached.IsCompleted ? module.Twin.PrepareAsync() : ValueTask.CompletedTask;
            await PopupPortalContext.WhenMoved(Portal);
            Task transitionsSync = SyncTransitionsAsync(element);
            await prepared;

            // POP-KEY-12 (PopoverPopup.tsx:96-100): inside a toolbar the composite keys stop at the popup.
            Task moduleSync = module!.SyncAsync(element, ToolbarContext is null ? s_freeKeys : s_stoppedKeys);

            // The inputs again after the render, for a target it created (the popup itself after a touch open, an element
            // InitialFocusResolver returns from the popup's children).
            // ADR 04 Amendments 2026-12-30, "a FinalFocusResolver that renders the page": a close this popup has not rendered yet waits for its render.
            if (open!.Value || !renderedOpen)
            {
                focus!.SetInputs(FocusInputs(modal!.Value != PopoverModalKind.NonModal && closeParts.HasClosePart));
            }

            await focus!.AfterRenderAsync(element, Id);
            await moduleSync;
            await transitionsSync;
        }

        await root.AtBatchBoundaryAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            disposed = true;
            PositionerContext?.RemoveListener(positionerChanged);
            subscription?.Dispose();
            subscription = null;
            retainRegistration?.Dispose();
            retainRegistration = null;
            boundaryPart?.Dispose();
            boundaryPart = null;
            if (RootContext is not null)
            {
                RootContext.ClearPopupElement();
                RootContext.SetFocusManagerModal(false);
            }

            if (transitions is not null)
            {
                _ = transitions.DisposeAsync().AsTask();
                transitions = null;
                transitionsHandle = null;
            }

            if (module is not null)
            {
                _ = module.DisposeAsync().AsTask();
            }

            if (focus is not null)
            {
                _ = focus.DisposeAsync().AsTask();
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void BuildBeforeElement(RenderTreeBuilder builder) => focus!.BuildBeforeElement(builder);

    /// <inheritdoc />
    protected override void BuildAfterElement(RenderTreeBuilder builder) => focus!.BuildAfterElement(builder);

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        if (!HasConsumerId)
        {
            attributes.Set("id", RootContext!.State.FloatingId);
        }

        attributes.Set("role", "dialog");
        attributes.Set("tabindex", "-1");
        attributes.Set(PopupMarkerAttributes.Focusable, string.Empty);

        // D11 (TRN-STA-03): the status attributes are C#'s until the transitions handle attaches (PopupTransitionAttributes).
        // ADR 04 Amendments 2026-12-04: every open from this render to the attach is one the module never sees.
        if (shownRevision < 0)
        {
            shownRevision = RootContext!.OpenRevision;
        }

        transitionAttributes.Add(attributes, status!.Value);
        if (titleId!.Value is { } labelledBy)
        {
            attributes.Set("aria-labelledby", labelledBy);
        }

        if (descriptionId!.Value is { } describedBy)
        {
            attributes.Set("aria-describedby", describedBy);
        }
    }

    // ADR 04 Amendments 2026-10-18 (handover at attach): before attach C# renders `transition: none` while starting
    // (TRN-DOM-05, POP-DOM-29) before the consumer's style; from attach the style is frozen and the modules own it: the
    // transitions module writes `transition: none` on each starting frame and the consumer's style through its writer
    // (ADR 04 Amendments 2026-10-28).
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
                string? own = status!.Value == TransitionStatus.Starting ? StartingStyle : null;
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

    private async Task SyncTransitionsAsync(ElementReference element)
    {
        // Issue 149's residual: the portal's move can complete after the part was disposed, which must create no twin.
        if (disposed)
        {
            return;
        }

        if (transitions is null)
        {
            transitions = new TransitionsTwin(JSRuntime);
            transitions.StatusChanged += change => RootContext?.MirrorStatus(change.Status);
            // The sweep of 2026-12-02: an OnOpenChangeComplete that fails reaches the part (ADR 05 Amendments 2026-12-02).
            transitions.TransitionCompleted += opened => InvokeObserved(() => RootContext!.CompleteTransitionAsync(opened));
            // ADR 04 Amendments 2026-12-03: a completion of an open state the popup has left is dropped.
            transitions.OpenRevision = () => RootContext!.OpenRevision;
        }

        if (transitionsHandle is null)
        {
            // A render during the pending first attach awaits it: TwinBase hands a repeated attach the pending handle.
            attaching ??= AttachTransitionsAsync(element, transitions);
            await attaching;
        }

        // Issue 213 (as Menu's item indicator, PR 183): a render during the attach sends what the attach did not carry.
        if (transitionsHandle is not null && !disposed && TransitionsOptions() is { } options && options != sentTransitions)
        {
            sentTransitions = options;
            await transitionsHandle.UpdateAsync(options);
        }
    }

    private TransitionsOptions TransitionsOptions() => new()
    {
        Open = open!.Value,
        Mounted = mounted!.Value,
        Status = status!.Value,
        ReportOpenComplete = true,
        OpenSelector = OpenSelector,
        UnmountRequests = unmountRequests!.Value,
        RetainExit = retainExit!.Value,
        OpenRevision = RootContext!.OpenRevision,

        // TRN-DOM-05, POP-DOM-29 (ADR 04 Amendments 2026-10-28): the module writes transition: none on the starting frame
        // from the handover on, under the consumer's style, which it applies as its writer's consumer band.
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

    // Issue 147 ((B1), ADR 04 Amendments 2026-10-29, as built): the options are read once the module is imported, right before
    // the attach is sent, so a close the store retained while the import was in flight is in them, and a later one's
    // announcement follows the attach on the circuit.
    private async Task AttachTransitionsAsync(ElementReference element, TransitionsTwin twin)
    {
        await twin.PrepareAsync();
        if (disposed || transitions != twin)
        {
            return;
        }

        TransitionsOptions options = TransitionsOptions();
        sentTransitions = options;

        // ADR 04 Amendments 2026-12-04: an open whose close committed while the module was imported is completed ahead of
        // anything the module reports.
        if (OpenRevisions.OpenBefore(shownRevision, options.OpenRevision))
        {
            // Copied inside the block, so a closure is built only for a missed open (ADR 16 rule 7).
            int shown = shownRevision;
            int attach = options.OpenRevision;
            InvokeObserved(() => RootContext!.CompleteOpensBeforeAttachAsync(shown, attach));
        }

        transitionAttributes.HandOver();
        transitionsHandle = await twin.AttachAsync(element, options);
        attaching = null;
        attached.TrySetResult();
    }

    private void RenderCascade(RenderTreeBuilder builder)
    {
        builder.OpenComponent<CascadingValue<PopoverClosePartCount>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<PopoverClosePartCount>.Value), closeParts);
        builder.AddComponentParameter(2, nameof(CascadingValue<PopoverClosePartCount>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<PopoverClosePartCount>.ChildContent), consumerContent);
        builder.CloseComponent();
    }

    private void OnClosePartsChanged() => StateHasChanged();

    // POP-DOM-27: the Popup renders the Positioner's mirrored placement, only when its state record changed.
    private void OnPositionerChanged()
    {
        PopoverPopupState? previous = state;
        if (previous is null || previous != State)
        {
            StateHasChanged();
        }
    }

    // POP-FOC-01..03 (PopoverPopup.tsx:68-71,108-122; createDefaultInitialFocus, popupStoreUtils.ts:37-40).
    private FocusManagerInputs FocusInputs(bool trapped)
    {
        InteractionType? method = openMethod!.Value;
        IPopoverTriggerPart? trigger = activeTrigger!.Value?.Owner as IPopoverTriggerPart;
        ElementReference? preGuard = trigger?.PreGuard;
        return new FocusManagerInputs
        {
            OpenSelector = TransitionsOpenMarker.DataOpenSelector,
            Open = open!.Value,
            Modal = trapped,
            Disabled = !mounted!.Value || hoverOpened!.Value,
            InitialFocus = ResolveInitialFocus(method ?? InteractionType.Unknown),
            ReturnFocus = ResolveFinalFocus(),
            RestoreFocus = FocusManagerTwin.RestorePopup,
            OpenInteractionType = method,
            CloseEvent = closeEvent!.Value,
            DomReferenceId = activeTriggerId!.Value,
            TriggerFocusGuards = true,
            PreviousFocusableElement = activeTrigger.Value?.Element,
            NextFocusableElement = trigger?.FocusTarget,
            InsideElements = preGuard is { } guard ? [guard] : null,
            Relay = relay!.Value,
            SessionToken = RootContext!.SessionToken,
        };
    }

    // ADR 08 Amendments 2026-10-28: the resolver wins; its `null` moves no focus, `true` is the default target. Base UI
    // calls it once per open, as the focus manager opens (FloatingFocusManager's initial focus), so the result is kept
    // until the popover closes. The Dialog audit's F2 (2026-12-01): Base UI calls it after the open's commit, when the
    // popup's children and their references exist (FloatingFocusManager.tsx:680-725), so a popup the open creates calls it
    // at its first after-render, before the focus manager's attach; the render before holds the default, which an
    // unattached focus manager never sends. A popup rendered before the open (kept mounted) calls it in the open's render.
    private FocusTargetValue? ResolveInitialFocus(InteractionType type)
    {
        // A popup that unmounts without KeepMounted drops its children (the portal removes it, and a reopen creates it
        // anew), so its next open waits for them again.
        if (!mounted!.Value && PortalState?.KeepMounted != true)
        {
            rendered = false;
        }

        if (InitialFocusResolver is { } resolver)
        {
            if (!open!.Value)
            {
                initialResolved = false;
                return resolvedInitial;
            }

            if (!initialResolved)
            {
                if (!rendered)
                {
                    return default(FocusTargetValue?);
                }

                initialResolved = true;
                resolvedInitial = WarnUncaptured(resolver(type) ?? new FocusTargetValue(false), nameof(InitialFocusResolver));
            }

            return resolvedInitial;
        }

        if (InitialFocus is { } value)
        {
            return open!.Value && rendered ? WarnUncaptured(value, nameof(InitialFocus)) : value;
        }

        return type == InteractionType.Touch && Element is { } popup ? new FocusTargetValue(popup) : default(FocusTargetValue?);
    }

    // The close interaction type as the focus manager classifies it (FLT-FOC-10), from the event that caused the close.
    private FocusTargetValue? ResolveFinalFocus()
    {
        FocusTargetValue? answer = finalAnswer.Resolve(open!.Value, FinalFocusResolver, closeEvent!.Value, focus!.RecordedInteractionType);
        return FinalFocusResolver is null ? FinalFocus : answer;
    }

    // PSH-FOC-02's port note of 2026-12-01: an element reference names nothing until the render that creates the element has
    // captured it, so the focus manager takes the default target. Its usual cause is an InitialFocus value naming an element
    // inside the popup, read when the parent rendered the popup, before the popup's children existed.
    private FocusTargetValue? WarnUncaptured(FocusTargetValue? target, string parameter)
    {
        if (DevelopmentWarnings.IsEnabled && !warnedUncaptured && RootContext!.Logger is { } logger && target is { } value
            && value.TryGetValue(out ElementReference element) && element.Id is null)
        {
            warnedUncaptured = true;
            DevelopmentWarnings.Write(logger, $"Iodine: `PopoverPopup`'s `{parameter}` names an element that was not rendered yet, so focus moves to the default target. An element reference is set by the render that creates the element: name an element inside the popup through `InitialFocusResolver`, which runs after the popup's children render, or by its id.");
        }

        return target;
    }

    private void WarnBothFocusForms()
    {
        ILogger? logger = RootContext!.Logger;
        if (logger is null || !DevelopmentWarnings.IsEnabled)
        {
            return;
        }

        if (!warnedInitialFocus && InitialFocus is not null && InitialFocusResolver is not null)
        {
            warnedInitialFocus = true;
            DevelopmentWarnings.Write(logger, "Iodine: `PopoverPopup` received both `InitialFocus` and `InitialFocusResolver`; the resolver is used.");
        }

        if (!warnedFinalFocus && FinalFocus is not null && FinalFocusResolver is not null)
        {
            warnedFinalFocus = true;
            DevelopmentWarnings.Write(logger, "Iodine: `PopoverPopup` received both `FinalFocus` and `FinalFocusResolver`; the resolver is used.");
        }
    }
}
