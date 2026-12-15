using System.Globalization;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// TAB-STA-20, TAB-STA-22; tabs/panel/TabsPanel.tsx:55-60,117-126. ADR 04 §2: the transition status is mirrored (the
// `transitions` module writes data-starting-style and data-ending-style); ADR 04 Amendments 2026-10-26: so is the direction.
/// <summary>Represents the state of a tab panel, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Hidden">A value indicating whether the panel is closed and its exit transition has finished; projected as <c>data-hidden</c>.</param>
/// <param name="Orientation">The axis along which the tabs are laid out; projected as <c>data-orientation</c>.</param>
/// <param name="TabActivationDirection">The direction from the previously active tab to the active one, rendered as <c>data-activation-direction</c> by the browser-side behavior.</param>
/// <param name="TransitionStatus">
/// The phase of the panel's enter or exit transition, or <see langword="null"/> when it is not transitioning; never
/// <see cref="Blazor.TransitionStatus.Idle"/>.
/// </param>
[PartState]
public sealed partial record TabsPanelState(
    bool Hidden,
    Orientation Orientation,
    [property: MirroredField] TabsActivationDirection TabActivationDirection,
    [property: MirroredField] TransitionStatus? TransitionStatus);

// TAB §3.5; tabs/panel/TabsPanelDataAttributes.ts, in its order.
/// <summary>Provides the names of the data attributes a tab panel renders.</summary>
public static class TabsPanelDataAttributes
{
    /// <summary>Represents the attribute whose value is the panel's index among the root's rendered panels: <c>data-index</c>.</summary>
    public const string Index = "data-index";

    /// <summary>Represents the attribute whose value is the activation direction, <c>left</c>, <c>right</c>, <c>up</c>, <c>down</c> or <c>none</c>: <c>data-activation-direction</c>.</summary>
    public const string ActivationDirection = "data-activation-direction";

    /// <summary>Represents the attribute whose value is the orientation, <c>horizontal</c> or <c>vertical</c>: <c>data-orientation</c>.</summary>
    public const string Orientation = "data-orientation";

    /// <summary>Represents the attribute present, with an empty value, while the panel is hidden: <c>data-hidden</c>.</summary>
    public const string Hidden = "data-hidden";

    /// <summary>Represents the attribute present, with an empty value, while the panel plays its enter transition: <c>data-starting-style</c>.</summary>
    public const string StartingStyle = "data-starting-style";

    /// <summary>Represents the attribute present, with an empty value, while the panel plays its exit transition: <c>data-ending-style</c>.</summary>
    public const string EndingStyle = "data-ending-style";
}

// Base UI's Tabs.Panel (tabs/panel/TabsPanel.tsx); the contract is docs/components/tabs.md §9.
// - Open is `value === root value` (TAB-STA-22); the element is rendered while KeepMounted || mounted (TAB-DOM-12),
//   with role="tabpanel", a generated id (a consumer id overrides the attribute only, TAB-EDGE-12, §16 Q1 as 1.9.0:
//   design point 9 of the Tabs track, settled by the orchestrator 2026-10-26), hidden and data-hidden while not
//   mounted, inert while not open, tabindex 0 or -1 (TAB-DOM-13..16).
// - The default machine (TRN-ALG-01 with no idle state, no deferred ending, no initial-open animation): the handover of
//   the Checkbox and Radio indicators (ADR 04 Amendments 2026-10-18) for an element C# creates open; from attach the
//   `transitions` module writes the two transition attributes, reads the open input from the applied batch through
//   OpenSelector (design point 1 of the Tabs track, ":not([inert])", settled by the orchestrator 2026-10-26; from
//   2026-12-03 guarded by the open markers the pipeline writes when a consumer's `inert` changes the panel's) and
//   reports its status, which C# mirrors; its completion message unmounts the element (ADR 01's TRN-ANI-03/09/10 row,
//   with the convergent `hidden`).
// - The Root's mounted-panel registry holds the generated id for every render that renders the element (TAB-STA-21,
//   TAB-ANI-05). The id is published in the render that creates the element (ADR 01 Amendments 2026-10-22), so the Tab's
//   aria-controls lands in the same batch.
// - aria-labelledby is the id of the first Tab in the Root's registry with the panel's value (TAB-ARIA-08, track 1's E2).
// - data-index is the Panel's index among the Root's rendered Panels (TAB-DOM-17, §16 Q5 as transcribed; track 1's E1):
//   an item of the Root's registration-only list while it renders an element, "-1" before the first report.
/// <summary>
/// Represents the content shown while its tab is active: Base UI's <c>Tabs.Panel</c>, rendered as a <c>div</c> with
/// <c>role="tabpanel"</c> while its tab is active and through its exit transition, or always with <see cref="KeepMounted"/>.
/// </summary>
/// <typeparam name="TValue">The type of the panel's value, which is the type of its root's value.</typeparam>
/// <remarks>
/// The part must be placed within a <see cref="TabsRoot{TValue}"/>. The panel renders <c>inert</c> while its tab is not
/// active; an <c>inert</c> attribute supplied by the consumer replaces it on the element, while the browser-side behavior
/// still plays the enter and exit transitions from the panel's own open state.
/// </remarks>
public sealed partial class TabsPanel<TValue> : PartBase<TabsPanelState>
{
    private const string DefaultTag = "div";
    private const string UnpublishedIndex = "-1";

    // Design point 1 of the Tabs track (settled by the orchestrator 2026-10-26): the panel renders `inert` exactly
    // while it is not open. ADR 04 Amendments 2026-12-03: when a consumer's `inert` changes it, the module reads the open
    // marker the pipeline writes from the panel's own `inert` instead.
    private const string OpenSelector = TransitionsOpenMarker.NotInertSelector;

    private readonly Action rootChanged;
    private Action<TransitionStatusChange>? onTransitionStatus;
    private Action<bool>? onTransitionCompleted;
    private LazySignal attachedSignal;
    private TabsRootContext<TValue>? root;
    private TabsPanelState? state;
    private bool open;
    private bool mounted;
    private TransitionStatus? transitionStatus;
    private TransitionStatus? renderedTransition;
    private string? renderedDirection;
    private string? labelledBy;
    private CompositeListItemBehavior? listItem;
    private bool registered;
    private TValue registeredValue = default!;
    private TransitionsTwin? transitionsTwin;
    private TwinHandle<TransitionsOptions>? transitionsHandle;
    private TransitionsOptions? sentOptions;
    private bool disposed;

    // ADR 04 Amendments 2026-12-03: how many times the panel's open state changed.
    private int openRevision;

    /// <summary>Initializes a new instance of the <see cref="TabsPanel{TValue}"/> class.</summary>
    public TabsPanel()
    {
        rootChanged = OnRootChanged;
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    private bool Rendered => KeepMounted || mounted;

    [CascadingParameter]
    private TabsRootContext? AnyRootContext { get; set; }

    [CascadingParameter]
    private TabsRootContext<TValue>? RootContext { get; set; }


    // TAB-API-12
    /// <summary>Gets or sets the value of the tab whose activation shows the panel.</summary>
    /// <value>The value, compared with the root's as a tab's is. <see langword="null"/> never shows the panel.</value>
    [Parameter, EditorRequired]
    public TValue Value { get; set; } = default!;

    // TAB-API-13
    /// <summary>Gets or sets a value indicating whether the panel stays in the document while its tab is not active.</summary>
    /// <value>
    /// <see langword="true"/> to keep the closed panel, hidden with the <c>hidden</c> attribute once its exit transition has
    /// finished; <see langword="false"/>, the default, to remove it then.
    /// </value>
    [Parameter]
    public bool KeepMounted { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => DefaultTag;

    /// <inheritdoc />
    protected override TabsPanelState State => state!;

    // TAB-DOM-13: the generated id is the one the registry holds.
    /// <inheritdoc />
    protected override bool UsesGeneratedId => true;

    // For the fixtures (tests/Iodine.Headless.Blazor.Fixtures.Client): a browser test waits for the module before it selects.
    /// <summary>Gets a task that completes when the panel's transitions behavior is first attached to its element.</summary>
    /// <value>A task that completes after the first interactive render that showed the element.</value>
    internal Task TwinAttached => attachedSignal.Task;

    /// <inheritdoc />
    private protected override Func<AttributeList, bool>? TransitionsOpen => TransitionsOpenMarker.NotInert;

    /// <inheritdoc />
    private protected override bool IsUnmounted => !Rendered;

    /// <inheritdoc />
    /// <exception cref="InvalidOperationException">
    /// The panel is not placed within a <see cref="TabsRoot{TValue}"/>, or its <typeparamref name="TValue"/> differs from
    /// the root's.
    /// </exception>
    protected override void OnInitialized()
    {
        TabsRootContext.Require(AnyRootContext);
        if (RootContext is null)
        {
            // Design point R7 of M2 (ADR 02 Amendments 2026-10-20, part-misuse errors are always on).
            throw new InvalidOperationException(
                "Iodine: A `TabsPanel` must have the `TValue` of its `TabsRoot`. Set `TValue` on the panel, or give `Value` the root's type, for example `Value=\"(int?)1\"` in a `TabsRoot` of `int?`.");
        }

        root = RootContext;
        root.AddListener(rootChanged);
        base.OnInitialized();

        // TAB-ANI-02, TRN-STA-13: open at mount means mounted, without a 'starting' phase.
        open = root.IsActive(Value);
        openRevision = OpenRevisions.Next(openRevision, open);
        (mounted, transitionStatus) = TransitionStatusRules.Initial(open, enableIdleState: false, animateInitialOpen: false);
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        ApplyOpenState();
        SyncRegistration();
        labelledBy = root!.TabIdFor(Value);
        UpdateState();
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        if (!Rendered)
        {
            // The element is gone: a later one is created with the direction of its own first render.
            renderedDirection = null;
            MarkUnmountedRender();
            return;
        }

        base.BuildRenderTree(builder);
    }

    /// <inheritdoc />
    protected override Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed || (!Rendered && transitionsHandle is null && listItem is null))
        {
            return Task.CompletedTask;
        }

        return FinishAfterRenderAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            root?.RemoveListener(rootChanged);
            listItem?.Dispose();
            listItem = null;
            if (registered)
            {
                registered = false;
                root!.UnregisterPanel(registeredValue, GeneratedId!);
            }

            if (transitionsTwin is not null)
            {
                if (onTransitionStatus is not null)
                {
                    transitionsTwin.StatusChanged -= onTransitionStatus;
                }

                if (onTransitionCompleted is not null)
                {
                    transitionsTwin.TransitionCompleted -= onTransitionCompleted;
                }

                _ = transitionsTwin.DisposeAsync().AsTask();
                transitionsTwin = null;
            }

            transitionsHandle = null;
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        // TAB-ARIA-07, TAB-DOM-14..17: the consumer's role, hidden, inert and tabindex still win at the merge.
        attributes.Set("role", "tabpanel");
        if (!mounted)
        {
            attributes.Set("hidden", true);
        }

        if (!open)
        {
            attributes.Set("inert", true);
        }

        attributes.Set("tabindex", open ? "0" : "-1");

        // TAB-ARIA-08: the first registered Tab with the panel's value; absent when none is registered.
        if (labelledBy is not null)
        {
            attributes.Set("aria-labelledby", labelledBy);
        }

        attributes.Set(TabsPanelDataAttributes.Index, listItem is { Index: >= 0 } item ? item.Index.ToString(CultureInfo.InvariantCulture) : UnpublishedIndex);

        // ADR 04 Amendments 2026-10-18 and 2026-10-26 (the handover): the direction the element is created with, and the
        // starting style of an element C# creates open (TAB-ANI-01).
        renderedDirection ??= TabsLiterals.ToLiteral(root!.Direction);
        attributes.Set(TabsPanelDataAttributes.ActivationDirection, renderedDirection);
        if (renderedTransition == TransitionStatus.Starting)
        {
            attributes.Set(TabsPanelDataAttributes.StartingStyle, string.Empty);
        }
    }

    // A change of the root's value, orientation, mirrored direction or panel registry.
    private void OnRootChanged()
    {
        if (disposed)
        {
            return;
        }

        bool changed = ApplyOpenState();
        SyncRegistration();
        string? nextLabel = root!.TabIdFor(Value);
        changed |= !string.Equals(nextLabel, labelledBy, StringComparison.Ordinal);
        labelledBy = nextLabel;
        if (UpdateState() || changed)
        {
            StateHasChanged();
        }
    }

    // The C# half of the transition machine for this render (TransitionStatusRules): an element created open starts in
    // 'starting'; an element with no transitions twin to animate it leaves at once. Returns whether anything changed.
    private bool ApplyOpenState()
    {
        bool nextOpen = root!.IsActive(Value);
        if (nextOpen == open && !(nextOpen && !mounted))
        {
            return false;
        }

        if (nextOpen != open)
        {
            openRevision = OpenRevisions.Next(openRevision, nextOpen);
        }

        open = nextOpen;
        bool creating = open && !mounted && (!KeepMounted || transitionsHandle is null);
        (bool nextMounted, TransitionStatus? nextStatus) = TransitionStatusRules.Evaluate(open, mounted, transitionStatus, deferEndingState: false);
        if (creating)
        {
            renderedTransition = nextStatus;
        }
        else if (!open && mounted && transitionsHandle is null && Element is null)
        {
            // Nothing can play the exit: a substitute callback leaves no element to watch.
            nextMounted = false;
            nextStatus = null;
            renderedTransition = null;
        }

        mounted = nextMounted;
        transitionStatus = nextStatus;
        return true;
    }

    // TAB-STA-21, TAB-ANI-05: registered for every render that renders the element.
    private void SyncRegistration()
    {
        bool shouldRegister = Rendered && !disposed;
        if (registered && (!shouldRegister || !Equality.Is(registeredValue, Value)))
        {
            registered = false;
            root!.UnregisterPanel(registeredValue, GeneratedId!);
        }

        if (shouldRegister && !registered)
        {
            registered = true;
            registeredValue = Value;
            root!.RegisterPanel(Value, GeneratedId!);
        }

        // TAB-DOM-17: only a Panel with an element is in the Root's list, so an unrendered one does not count.
        if (shouldRegister && listItem is null)
        {
            listItem = new CompositeListItemBehavior(root!.PanelList, StateHasChanged);
            listItem.SetRegistration(GeneratedId);
        }
        else if (!shouldRegister && listItem is not null)
        {
            listItem.Dispose();
            listItem = null;
        }
    }

    private void MirrorTransition(TransitionStatus? next, bool nextMounted)
    {
        if (disposed || (next == transitionStatus && nextMounted == mounted))
        {
            return;
        }

        transitionStatus = next;
        mounted = nextMounted;
        SyncRegistration();
        UpdateState();
        StateHasChanged();
    }

    private void CompleteTransition(bool completedOpen)
    {
        if (disposed || completedOpen || root!.IsActive(Value))
        {
            return;
        }

        // TAB-ANI-03: the exit finished: the element is unmounted (removed unless kept) and its status unset.
        mounted = false;
        transitionStatus = null;
        renderedTransition = null;
        SyncRegistration();
        UpdateState();
        StateHasChanged();
    }

    private async Task FinishAfterRenderAsync()
    {
        await SyncTransitionAsync();
        if (listItem is not null)
        {
            await listItem.AfterRenderAsync(Element);
        }
    }

    private async Task SyncTransitionAsync()
    {
        ElementReference? element = Rendered ? Element : null;
        if (element is null || (transitionsHandle is not null && !string.Equals(transitionsHandle.Key, element.Value.Id, StringComparison.Ordinal)))
        {
            if (transitionsHandle is { } released)
            {
                transitionsHandle = null;
                sentOptions = null;
                await released.DisposeAsync();
            }

            // The part can leave while the browser releases the replaced element.
            if (element is null || disposed)
            {
                return;
            }
        }

        if (transitionsHandle is not null)
        {
            // With OpenSelector the module reads the open state from the applied batch; only KeepMounted is sent again.
            if (sentOptions!.KeepMounted != KeepMounted)
            {
                sentOptions = sentOptions with { KeepMounted = KeepMounted, OpenRevision = openRevision };
                await transitionsHandle.UpdateAsync(sentOptions);
            }

            return;
        }

        if (transitionsTwin is null)
        {
            transitionsTwin = new TransitionsTwin(JSRuntime);
            onTransitionStatus ??= change => _ = InvokeAsync(() => MirrorTransition(change.Status, change.Mounted));
            onTransitionCompleted ??= completedOpen => _ = InvokeAsync(() => CompleteTransition(completedOpen));
            transitionsTwin.StatusChanged += onTransitionStatus;
            transitionsTwin.TransitionCompleted += onTransitionCompleted;
            transitionsTwin.OpenRevision = () => openRevision;
        }

        // TAB §9, TRN §6.1: the default machine; Mounted and Status are what the element was rendered with, read on attach
        // only. A kept panel is hidden at exit end (TAB-DOM-14), so the module's convergent write covers it too.
        sentOptions = new TransitionsOptions
        {
            Open = open,
            Mounted = mounted,
            Status = renderedTransition,
            KeepMounted = KeepMounted,
            HiddenWhenUnmounted = true,
            OpenSelector = OpenSelector,
            OpenRevision = openRevision,
        };
        transitionsHandle = await transitionsTwin.AttachAsync(element.Value, sentOptions);
        attachedSignal.Complete();
    }

    // Returns whether the state changed; a new record is made only then (ADR 16 rule 7).
    private bool UpdateState()
    {
        bool hidden = !mounted;
        Orientation orientation = root!.Orientation;
        // ADR 16 rule 8 (the Tabs, ScrollArea and OtpField audit of 2026-12-01, F6; ScrollArea's precedent): the direction is
        // written by the `tabs` module and frozen in this part's render, so the state mirrors it only for a state function
        // that reads it; otherwise a change of the mirror would render this part for nothing.
        bool readsState = ClassValue is not null || StyleValue is not null || RenderFunction is not null;
        TabsActivationDirection direction = readsState ? root.Direction : TabsActivationDirection.None;
        if (state is { } current
            && current.Hidden == hidden
            && current.Orientation == orientation
            && current.TabActivationDirection == direction
            && current.TransitionStatus == transitionStatus)
        {
            return false;
        }

        state = new TabsPanelState(hidden, orientation, direction, transitionStatus);
        return true;
    }
}
