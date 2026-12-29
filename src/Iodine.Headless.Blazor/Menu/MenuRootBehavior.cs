using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// MNU §3.1, §3.17 (MenuRoot.tsx, MenuSubmenuRoot.tsx): what MenuRoot<TPayload>, MenuSubmenuRoot and ContextMenuRoot (track
// 7) hand their behaviour after their parameters are assigned. Open and TriggerId are read from the ParameterView by
// PopupRootBehavior, since whether they were supplied decides control.
/// <summary>Holds the parameters of a menu root, as its behavior applies them.</summary>
/// <typeparam name="TPayload">The type of the payload the menu's triggers carry.</typeparam>
/// <param name="Popup">The shared popup root parameters.</param>
/// <param name="Modal">The root's <c>Modal</c> as supplied (a submenu passes <see langword="null"/>).</param>
/// <param name="Disabled">The root's <c>Disabled</c>.</param>
/// <param name="LoopFocus">The root's <c>LoopFocus</c>.</param>
/// <param name="HighlightItemOnHover">The root's <c>HighlightItemOnHover</c>.</param>
/// <param name="Orientation">The root's <c>Orientation</c>.</param>
/// <param name="CloseParentOnEsc">The root's <c>CloseParentOnEsc</c>.</param>
/// <param name="OnItemHighlighted">The root's <c>OnItemHighlighted</c>.</param>
internal readonly record struct MenuRootParameters<TPayload>(
    PopupRootParameters<TPayload> Popup,
    bool? Modal,
    bool Disabled,
    bool LoopFocus,
    bool HighlightItemOnHover,
    Orientation Orientation,
    bool CloseParentOnEsc,
    EventCallback<MenuItemHighlightedEventArgs> OnItemHighlighted);

// Base UI's MenuRootInternal (menu/root/MenuRoot.tsx:57-783) as one internal behaviour (decision 12 of the M5 plan; ADR 08
// Amendments 2026-11-03 (3), chosen by the user): MenuRoot<TPayload>, MenuSubmenuRoot (NoPayload, a submenu) and
// ContextMenuRoot (track 7, NoPayload, its parent passed in) compose it and render nothing of their own.
// - The store: PopupRootBehavior over MenuStore (the popup id and the session token from PartIdGenerator), the handle, the
//   render-batch boundary; CloseOnActiveTriggerUnmount (MNU-DIS-13).
// - The `interactions` session by token: Escape through `escape` (PreventAndStop innermost), BubblesEscapeKey =
//   CloseParentOnEsc under a menu parent (MenuRoot.tsx:503), outside press `sloppy` (useDismiss's default), the grace of a
//   context-menu parent (MNU-DIS-10); ParentToken from the family-agnostic cascade (IFloatingNodeContext).
// - The list: ListNavigationBehavior (track 1), its options per parameter set (MenuRoot.tsx:516-568), FlushAsync from
//   OnAfterRenderAsync; OnItemHighlighted from its HighlightChanged (MNU-EVT-10/11; MenuHighlightReporter).
// - PlatformFlags.EnsureAsync from the first interactive OnAfterRenderAsync (ADR 04 Amendments 2026-11-04).
// - It cascades, fixed, MenuRootContext and the ListNavigationContext above the store's own cascade.
/// <summary>The behavior of a menu root: the store, the session, the list navigation and the cascades.</summary>
/// <typeparam name="TPayload">The type of the payload the menu's triggers carry.</typeparam>
internal sealed class MenuRootBehavior<TPayload> : IAsyncDisposable
{
    // internals/constants.ts:3 (TYPEAHEAD_RESET_MS); plan §Settled.
    private const int TypeaheadResetMs = 500;

    private static readonly IReadOnlyList<int> s_noDisabledIndices = [];
    private static readonly InteractionsDismissOptions s_dismiss = new();

    private readonly string familyName;
    private readonly bool isSubmenu;
    private readonly IJSRuntime jsRuntime;
    private readonly PlatformFlags platform;
    private readonly Func<Func<Task>, Task> invokeAsync;
    private readonly Func<Exception, Task> dispatchException;
    private readonly PopupRootBehavior<MenuStore<TPayload>, MenuStoreState<TPayload>, TPayload> root;
    private readonly RenderFragment contextCascade;
    private readonly RenderFragment listCascade;
    private readonly RenderFragment storeCascade;
    private readonly MenuHighlightReporter reporter = new();
    private MenuRootContext<TPayload>? context;
    private InteractionsSessionBehavior? session;
    private ListNavigationBehavior? list;
    private SelectorSubscription<MenuStoreState<TPayload>>? committed;
    private IDisposable? childRegistration;
    private MenuSubscription? parentMenuSubscription;
    private IDisposable? parentContextSubscription;
    private MenuFilterRootContext? parentFilter;
    private IMenuParentContext? subscribedContext;
    private IDisposable? parentObservation;
    private string? positionParentToken;
    private MenuParent parent;
    private EventCallback<MenuItemHighlightedEventArgs> onItemHighlighted;
    private string? rootId;
    private bool closeParentOnEsc;
    private bool rendered;
    private bool committedOpen;
    private MenuSettings settings;
    private PartIdGenerator? ids;
    private bool applied;
    private bool flagsRequested;
    private bool filterApplied;
    private bool cultureRequested;
    private bool disposed;
    private BrowserCulture? filterCulture;

    /// <summary>Initializes a new instance of the <see cref="MenuRootBehavior{TPayload}"/> class.</summary>
    /// <param name="familyName">The root's family, such as <c>Menu</c>, which names its parts in warnings and messages.</param>
    /// <param name="isSubmenu">Whether the root is a submenu's.</param>
    /// <param name="jsRuntime">The runtime the twins import their modules through.</param>
    /// <param name="platform">The platform hints the submenu triggers render with.</param>
    /// <param name="requestRender">Asks the root to render.</param>
    /// <param name="invokeAsync">Runs work on the root's renderer.</param>
    /// <param name="dispatchException">Routes an exception to the root.</param>
    /// <param name="timeProvider">The clock of the store's touch guard, or <see langword="null"/> for the system's.</param>
    public MenuRootBehavior(string familyName, bool isSubmenu, IJSRuntime jsRuntime, PlatformFlags platform, Action requestRender, Func<Func<Task>, Task> invokeAsync, Func<Exception, Task> dispatchException, TimeProvider? timeProvider = null)
    {
        this.familyName = familyName;
        this.isSubmenu = isSubmenu;
        this.jsRuntime = jsRuntime;
        this.platform = platform;
        this.invokeAsync = invokeAsync;
        this.dispatchException = dispatchException;
        root = new((popupId, token, logger) => new MenuStore<TPayload>(popupId, token, logger: logger, timeProvider: timeProvider), requestRender, dispatchException);
        contextCascade = RenderContextCascade;
        listCascade = RenderListCascade;
        storeCascade = root.BuildRenderTree;
    }

    /// <summary>Gets the root's store, created at the first parameter set.</summary>
    public MenuStore<TPayload> Store => root.Store;

    /// <summary>Gets the context the root cascades to its parts.</summary>
    public MenuRootContext Context => context!;

    /// <summary>Gets the root's list navigation.</summary>
    public ListNavigationBehavior List => list!;

    /// <summary>Gets a task that completes when the menu's session is attached in the browser.</summary>
    public Task SessionAttached => session?.TwinAttached ?? Task.CompletedTask;

    /// <summary>Renders the cascades and the root's content.</summary>
    /// <param name="builder">The root's render tree builder.</param>
    public void BuildRenderTree(RenderTreeBuilder builder)
    {
        if (context?.Filter is null)
        {
            contextCascade(builder);
            return;
        }

        // MNU-STR-14 (MenuRoot.tsx:776-781): the root consumes its provider, so a plain submenu inside does not inherit it.
        builder.OpenComponent<CascadingValue<MenuFilterProviderContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<MenuFilterProviderContext>.Value), MenuFilterProviderContext.Consumed);
        builder.AddComponentParameter(2, nameof(CascadingValue<MenuFilterProviderContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<MenuFilterProviderContext>.ChildContent), contextCascade);
        builder.CloseComponent();
    }

    /// <summary>Syncs the session and the list after the render and runs the batch boundary.</summary>
    /// <param name="firstRender">Whether this is the root's first render.</param>
    /// <returns>A task that completes when the modules have their options.</returns>
    public async Task OnAfterRenderAsync(bool firstRender)
    {
        _ = firstRender;
        rendered = true;
        if (!flagsRequested)
        {
            // ADR 04 Amendments 2026-11-04: the platform hints the submenu triggers render with, read once per scope from the
            // first after-render, which a prerender never runs.
            flagsRequested = true;
            // The flags are hints: a read that fails leaves the defaults (ADR 01's row of 2026-11-04), so its fault is
            // observed and not routed to the root.
            _ = platform.EnsureAsync(jsRuntime).ContinueWith(static t => _ = t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
        }

        if (!cultureRequested && filterCulture is { Reported: null } && context?.Filter is not null)
        {
            cultureRequested = true;
            RequestCulture();
        }

        CopySessionInputs();
        Task sync = session!.AfterRenderAsync();
        await root.OnAfterRenderAsync();
        await sync;
        await list!.FlushAsync();
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        disposed = true;
        root.Dispose();
        committed?.Dispose();
        childRegistration?.Dispose();
        parentMenuSubscription?.Dispose();
        parentContextSubscription?.Dispose();
        parentFilter?.InputElementChanged -= OnParentInputChanged;
        parentObservation?.Dispose();
        context?.Release();
        if (list is not null)
        {
            list.HighlightChanged -= OnHighlightChanged;
            list.Dispose();
        }

        if (session is not null)
        {
            await session.DisposeAsync();
        }
    }

    /// <summary>Reads the controlled parameters and creates the store at the first parameter set.</summary>
    /// <param name="parameters">The root's parameters.</param>
    /// <param name="ids">The id generator the store's ids come from.</param>
    /// <param name="logger">The root's logger.</param>
    public void SetParameters(ParameterView parameters, PartIdGenerator ids, ILogger? logger)
    {
        this.ids = ids;
        root.SetParameters(parameters, ids, logger);
        if (session is not null)
        {
            return;
        }

        MenuStore<TPayload> store = root.Store;
        rootId = ids.Next();
        context = (MenuRootContext<TPayload>)store.CreateContext(familyName);
        context.DispatchException = dispatchException;
        session = new InteractionsSessionBehavior(jsRuntime, store.SessionToken!, RouteAsync, dispatchException);
        list = new ListNavigationBehavior(store.SessionToken!, session.TwinAttached, RouteAsync, dispatchException);
        list.HighlightChanged += OnHighlightChanged;
        context.ListNavigation = list;
        committed = new SelectorSubscription<MenuStoreState<TPayload>>(store, OnCommitted);
        committed.Select(MenuSelectors.Open);
        committed.Select(MenuSelectors.Mounted);
        committed.Select(MenuSelectors.ActiveTriggerId);
        committed.Select(MenuSelectors.OpenChange);
        committed.Select(MenuSelectors.TransitionStatus);
        committed.Select(MenuSelectors.PopupId);
        committed.Select(MenuSelectors.Disabled);
    }

    // MNU-STR-14 (MenuRoot.tsx:768-783, MenuSubmenuRoot.tsx:22-32; M5 track 12): a root directly inside an unconsumed
    // MenuFilterProvider becomes filterable, fixed for its lifetime as Base UI's (a filter root cannot appear above a mounted
    // part without remounting it). MenuRoot and MenuSubmenuRoot call it; ContextMenu's and Menubar's shells do not.
    // The audit's AUT F10 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)"): the
    // default filter's culture falls back to the browser's, read from the first after-render (OnAfterRenderAsync), and
    // the degraded-filter warning is written once per session.
    /// <summary>Makes the menu filterable when the cascaded provider is one no root has consumed; only the first call counts.</summary>
    /// <param name="provider">The cascaded provider, <see cref="MenuFilterProviderContext.Consumed"/>, or <see langword="null"/>.</param>
    /// <param name="services">The root's services, which hold the browser's culture; <see langword="null"/> for none.</param>
    /// <param name="logger">The root's logger, for the degraded-filter warning; <see langword="null"/> for none.</param>
    public void ApplyFilter(MenuFilterProviderContext? provider, IServiceProvider? services = null, ILogger? logger = null)
    {
        if (filterApplied)
        {
            return;
        }

        filterApplied = true;
        if (provider is { IsConsumed: false })
        {
            filterCulture = services?.GetService(typeof(BrowserCulture)) as BrowserCulture;
            MenuFilterRootContext filter = new(provider, context!, filterCulture);
            context!.Filter = filter;
            if (!provider.FilterSupplied && logger is not null)
            {
                filterCulture?.ReportDegradedFilter(logger, filter.DefaultCulture);
            }
        }
    }

    /// <summary>Applies the root's parameters and its resolved surroundings.</summary>
    /// <param name="parameters">The root's parameters.</param>
    /// <param name="parent">The menu's resolved parent.</param>
    /// <param name="floatingParent">The enclosing popup of any family, from the cascade, or <see langword="null"/>.</param>
    /// <param name="direction">The enclosing direction provider's context, or <see langword="null"/>.</param>
    public void ApplyParameters(in MenuRootParameters<TPayload> parameters, MenuParent parent, IFloatingNodeContext? floatingParent, DirectionProviderContext? direction)
    {
        MenuStore<TPayload> store = root.Store;
        MenuRootContext<TPayload> rootContext = context!;
        PopupStoreState<TPayload> before = store.State.Popup;
        root.ApplyParameters(parameters.Popup);

        // TRN-ANI-28 (useTriggerSwitchTransition.ts), Popover's step: a controlled `TriggerId` that moves the open menu to
        // another trigger clears the instant type in this parameter set, before the parts render.
        PopupStoreState<TPayload> after = store.State.Popup;
        if (before.EffectiveOpen && after.EffectiveOpen && before.EffectiveActiveTriggerId is { } previous
            && after.EffectiveActiveTriggerId is { } next && !string.Equals(previous, next, StringComparison.Ordinal))
        {
            store.BeginTriggerChange();
        }

        rootContext.Handled = parameters.Popup.Handle is not null;
        rootContext.RootOrientation = parameters.Orientation;
        onItemHighlighted = parameters.OnItemHighlighted;
        closeParentOnEsc = parameters.CloseParentOnEsc;
        MenuSettings received = new(parameters.Modal, parameters.Disabled, parameters.LoopFocus, parameters.HighlightItemOnHover, parameters.Orientation, parameters.CloseParentOnEsc);
        if (!applied)
        {
            applied = true;
            Attach(parent, store);
        }
        else if (received != settings)
        {
            ids!.ConfigurationChanged();
        }

        settings = received;

        store.SetParent(parent);
        store.SetRootFields(parameters.Disabled, parameters.Modal, rootId, parameters.HighlightItemOnHover);
        WarnNestedModal(parameters.Modal, store.Logger);
        positionParentToken = floatingParent?.SessionToken;
        session!.ParentToken = ParentTokenOf(store.State.Parent);
        SetListOptions(parameters, direction);

        // MenuRoot.tsx:193: the root reads the store's parent, which the trigger holding the popup may have forwarded
        // (design point 2 (i) of M5 track 8, settled by the orchestrator 2026-11-11); the list and the subscription follow it.
        parentObservation ??= store.Observe(static state => state.Parent, (effective, _, _) => OnEffectiveParentChanged(effective));
    }

    // MNU-API-12 (actionsRef.close).
    /// <summary>Closes the menu, with the reason <see cref="EventReason.ImperativeAction"/> and no trigger.</summary>
    /// <returns>A task that completes when the close request has run.</returns>
    public Task CloseAsync() => root.Store.CloseAsync();

    // MNU-API-12 (actionsRef.unmount), MNU-ANI-10.
    /// <summary>Ends the closing phase of a menu whose close called <c>PreventUnmountOnClose()</c>.</summary>
    /// <returns>A task that completes when the unmount has run.</returns>
    public Task UnmountAsync() => root.Store.UnmountAsync();

    // MenuStore.ts:132-148: the relay is the parent's, through the parent chain.
    private static ElementReference? RelayTargetOf(MenuParent menuParent)
    {
        MenuParent current = menuParent;
        while (current is { Kind: MenuParentKind.Menu, Menu: { } menu })
        {
            current = menu.Parent;
        }

        return current.Context?.RelayTarget;
    }

    // The audit's AUT F10: the closure lives here, so the after-render allocates nothing on the renders that do not read
    // the culture (ADR 16 rule 7).
    private void RequestCulture()
    {
        MenuFilterRootContext filter = context!.Filter!;
        _ = ObserveCultureAsync(filterCulture!.ApplyWhenReportedAsync(jsRuntime, apply => invokeAsync(() =>
        {
            apply();
            return Task.CompletedTask;
        }), _ =>
        {
            if (!disposed)
            {
                filter.RefreshCulture();
            }
        }));
    }

    // A re-filter that throws (a consumer's text or highlight callback) reaches the root, as a render's exception does.
    private async Task ObserveCultureAsync(Task applying)
    {
        try
        {
            await applying;
        }
        catch (Exception exception) when (!applying.IsCanceled)
        {
            await dispatchException(exception);
        }
    }

    // MNU-STA-08 (MenuStore.ts:190-218), MNU-STR-11: a submenu registers with its parent for the tree's closes and reads
    // the tree's values through it; the subscription is released with the submenu.
    private void Attach(MenuParent resolved, MenuStore<TPayload> store)
    {
        parent = resolved;
        if (resolved is { Kind: MenuParentKind.Menu, Menu: { } menu })
        {
            childRegistration = menu.RegisterChild(context!);
            parentMenuSubscription = menu.Subscribe(OnParentValuesChanged);
            parentMenuSubscription.Select(MenuSelectors.RootId);
            parentMenuSubscription.Select(static state => RelayTargetOf(state.Parent)?.Id);
            parentFilter = menu.Filter;
            parentFilter?.InputElementChanged += OnParentInputChanged;

            // MNU-ANI-03, MNU-ANI-04 (MenuRoot.tsx:139-160): an initially open submenu that mounts during its parent's enter
            // plays its own and mirrors the parent's instant type.
            if (isSubmenu && store.State.Popup.EffectiveOpen && menu.State.TransitionStatus == TransitionStatus.Starting)
            {
                store.BeginInitialEnter();
                store.SeedInstantType(menu.State.InstantType);
            }
        }
        else if (resolved.Context is { } parentContext)
        {
            parentContextSubscription = parentContext.Subscribe(OnParentValuesChanged);
            subscribedContext = parentContext;
        }
    }

    // MenuRoot.tsx:207-213 (MNU-EDGE-02): a nested menu ignores a supplied modal, warning in development on every render.
    private void WarnNestedModal(bool? modal, ILogger? logger)
    {
        if (modal is not null && parent.Kind is not null && logger is not null && DevelopmentWarnings.IsEnabled)
        {
            DevelopmentWarnings.Write(logger, "Iodine: The `Modal` parameter is not supported on nested menus. It will be ignored.");
        }
    }

    // MenuRoot.tsx:516-568: the list's options (CMP §6.8, §6.9).
    private void SetListOptions(in MenuRootParameters<TPayload> parameters, DirectionProviderContext? direction)
    {
        ListNavigationBehavior navigation = list!;
        IMenuState state = root.Store.State;
        bool disabled = state.Disabled;
        string orientation = parameters.Orientation == Orientation.Horizontal ? "horizontal" : "vertical";
        navigation.Enabled = !disabled;
        navigation.LoopFocus = parameters.LoopFocus;
        navigation.Orientation = orientation;
        navigation.TriggerOrientation = orientation;
        navigation.Rtl = DirectionProviderContext.Read(direction) == TextDirection.Rtl;
        ApplyParentToList(navigation, state.Parent);
        navigation.FocusItemOnHover = parameters.HighlightItemOnHover;
        navigation.ResetOnPointerLeave = true;
        navigation.DisabledIndices = s_noDisabledIndices;
        navigation.SetTypeahead(!disabled, TypeaheadResetMs, "element");

        // MenuRoot.tsx:543 (M5 track 12, the filter list options granted 2026-11-12): under a filterable parent, a submenu's
        // nested close returns focus to the parent's input, which holds the parent's virtual focus, not to the trigger.
        navigation.NestedReturnFocusTarget = parent.Kind == MenuParentKind.Menu ? parent.Menu?.Filter?.InputElement : null;
        ApplyFilterListOptions(navigation, parameters);
    }

    // MenuRoot.tsx:516-557 (M5 track 12, granted by the orchestrator 2026-11-11): a filterable menu's list runs under virtual
    // focus, the Input its reference. allowEscape follows loopFocus without an automatic highlight, the trigger opens on the
    // vertical axis, a submenu leaves its arrow-key opening to the filter's key router, the pointer's leave keeps an
    // "always" highlight, and the input owns typing, so typeahead is off. focusItemOnOpen (the keyboard open) comes with the
    // open-time highlight.
    private void ApplyFilterListOptions(ListNavigationBehavior navigation, in MenuRootParameters<TPayload> parameters)
    {
        if (context?.Filter is not { } filter)
        {
            return;
        }

        AutoHighlightValue autoHighlight = filter.AutoHighlight;
        navigation.Virtual = true;
        ApplyFilterParentOptions(navigation, root.Store.State.Parent);
        navigation.AllowEscape = parameters.LoopFocus && !autoHighlight.IsEnabled;
        navigation.TriggerOrientation = "vertical";
        navigation.ResetOnPointerLeave = !autoHighlight.IsAlways;
        navigation.SetTypeahead(false, TypeaheadResetMs, "element");

        // MNU-STA-20 (FilterDropdownRoot.tsx:109-125): an item change does not hand the highlight to another item. With
        // autoHighlight "always" it goes to the first item, with true to the first item while the input holds a query (the
        // module reads it, since C# learns the query a round trip later), and otherwise it is cleared.
        navigation.ItemsChangeHighlight = autoHighlight.IsAlways ? "first" : autoHighlight.IsEnabled ? "auto" : "clear";

        // MNU-ARIA-06 (useMenuFilterPopup.ts:97-101; the orchestrator's 2026-11-12 grant): the popup is a dialog, which
        // carries no aria-activedescendant; the Input does.
        navigation.FloatingActiveDescendant = false;
    }

    // The list's parent-dependent options, from the store's parent (MenuRoot.tsx:516-568). A filterable menu's two that
    // depend on its virtual focus come last, on this path too: the parent observation that starts at the first parameter
    // set runs it after SetListOptions (the Menu audit's F5, 2026-12-01).
    private void ApplyParentToList(ListNavigationBehavior navigation, MenuParent effective)
    {
        navigation.Nested = effective.Kind is not null;
        navigation.ParentOrientation = effective.Kind == MenuParentKind.Menubar
            ? (effective.Context!.Orientation == Orientation.Horizontal ? "horizontal" : "vertical")
            : null;
        navigation.OpenOnArrowKeyDown = effective.Kind != MenuParentKind.ContextMenu;
        navigation.KeepOpenOnCrossOrientationKey = effective.Context?.KeepOpenOnCrossOrientationKey ?? false;
        navigation.RelayTarget = RelayTargetOf(effective);
        if (context?.Filter is not null)
        {
            ApplyFilterParentOptions(navigation, effective);
        }
    }

    // MenuRoot.tsx:521 (`nested: parent.type === 'menubar' || (!virtualFocus && parent.type !== undefined)`) and :540
    // (`openOnArrowKeyDown: parent.type !== 'context-menu' && !(virtualFocus && isSubmenu)`) under virtual focus.
    private static void ApplyFilterParentOptions(ListNavigationBehavior navigation, MenuParent effective)
    {
        navigation.Nested = effective.Kind == MenuParentKind.Menubar;
        navigation.OpenOnArrowKeyDown = effective.Kind is not (MenuParentKind.ContextMenu or MenuParentKind.Menu);
    }

    // MenuTrigger.tsx:95-108: a menubar parent forwarded by the trigger holding the popup brings the bar's floating node, so
    // a detached Root names the bar's session as its parent; otherwise the enclosing popup's, from the Root's position.
    private string? ParentTokenOf(MenuParent effective) =>
        effective is { Kind: MenuParentKind.Menubar, Context: IFloatingNodeContext bar } ? bar.SessionToken : positionParentToken;

    // A forwarded parent: the list's options, the parent token and the subscription to the menubar's or context menu's
    // values follow it.
    private void OnEffectiveParentChanged(MenuParent effective)
    {
        if (list is { } navigation)
        {
            ApplyParentToList(navigation, effective);
        }

        if (session is { } current)
        {
            current.ParentToken = ParentTokenOf(effective);

            // A forward after the Root's render (the trigger's own after-render) reaches the module now, as OnCommitted does.
            if (rendered)
            {
                _ = current.AfterRenderAsync();
            }
        }

        if (effective.Kind != MenuParentKind.Menu && !ReferenceEquals(subscribedContext, effective.Context))
        {
            parentContextSubscription?.Dispose();
            subscribedContext = effective.Context;
            parentContextSubscription = subscribedContext?.Subscribe(OnParentValuesChanged);
        }
    }

    // The menubar's or the context menu's own values changed, or a parent menu passes them on to its submenus. The bar's
    // element, the list's relay, is known only after the bar's first render: a menu that is already open sends it now, a closed
    // one as it opens.
    private void OnParentValuesChanged()
    {
        root.Store.NotifyParentChanged();
        if (list is { } navigation)
        {
            ApplyParentToList(navigation, root.Store.State.Parent);
            FlushOpenList(navigation);
        }
    }

    // The filterable parent's input rendered or went: an open submenu sends its new return target now, a closed one as it
    // opens.
    private void OnParentInputChanged()
    {
        if (list is { } navigation)
        {
            navigation.NestedReturnFocusTarget = parentFilter!.InputElement;
            FlushOpenList(navigation);
        }
    }

    private void FlushOpenList(ListNavigationBehavior navigation)
    {
        if (rendered && root.Store.State.Popup.EffectiveOpen)
        {
            ConsumerTasks.Observe(navigation.FlushAsync(), dispatchException);
        }
    }

    // An interactions or list request (a press, a hover, Escape, an outside press, a focus-out, a navigation key): a
    // press's interaction type is the open method (PSH-PTR-01/02), written only while closed.
    private Task<bool> RouteAsync(OpenChangeRequest request)
    {
        MenuStore<TPayload> store = root.Store;
        if (request.InteractionType is { } type)
        {
            store.SetOpenInteractionType(type);
        }

        return store.RequestOpenAsync(request.Open, request.Details);
    }

    private void OnCommitted()
    {
        // MenuRoot.tsx:524-527 (M5 track 12): under virtual focus, a keyboard open highlights an item as an ordinary menu's
        // does, and a pointer open highlights none.
        if (context?.Filter is not null)
        {
            // MNU-STA-03 (MenuFilterDropdown.tsx:84-90): a filterable menu forgets a keyboard open on every close; not while it is
            // closed still, as an open whose render the application holds back is under way then.
            bool wasOpen = committedOpen;
            committedOpen = root.Store.State.Popup.EffectiveOpen;
            if (wasOpen && !committedOpen)
            {
                root.Store.ClearKeyboardOpen();
            }

            list!.FocusItemOnOpen = root.Store.State.KeyboardOpen;
        }

        if (rendered)
        {
            CopySessionInputs();
            _ = session!.AfterRenderAsync();
        }
    }

    private void CopySessionInputs()
    {
        MenuStoreState<TPayload> state = root.Store.State;
        PopupStoreState<TPayload> popup = state.Popup;
        session!.Open = popup.EffectiveOpen;
        session.ActiveTriggerId = popup.Mounted || popup.EffectiveOpen ? popup.EffectiveActiveTriggerId : null;
        session.FloatingId = popup.PopupId;
        session.Ending = popup.DerivedTransitionStatus == TransitionStatus.Ending;
        session.Relay = popup.OpenChange;
        session.Dismiss = ((IMenuState)state).Disabled ? null : DismissOptions();
    }

    // MenuRoot.tsx:500-512.
    private InteractionsDismissOptions DismissOptions()
    {
        bool bubbles = closeParentOnEsc && parent.Kind == MenuParentKind.Menu;
        int grace = parent.Kind == MenuParentKind.ContextMenu ? parent.Context!.OutsidePressGrace : 0;
        return bubbles || grace > 0 ? new InteractionsDismissOptions { BubblesEscapeKey = bubbles ? true : null, OutsidePressGrace = grace } : s_dismiss;
    }

    // MNU-EVT-10/11: a highlight report of the list's mirror becomes an OnItemHighlighted notification. Design point 9 (a)
    // (settled by the orchestrator 2026-11-04): the label is the composite module's, the registry's label else the item's
    // text, as Base UI's `itemLabels` (MenuRoot.tsx:605-613); an item with no text reports the empty string, as there.
    private void OnHighlightChanged(CompositeListHighlight report)
    {
        string? label = report.ItemId is null ? null : report.Label;
        if (reporter.Report(report.Index, report.ItemId, report.Event, label) is { } args && onItemHighlighted.HasDelegate)
        {
            // The sweep of 2026-12-02: an OnItemHighlighted that fails reaches the root (ADR 05 Amendments 2026-12-02).
            ConsumerTasks.Observe(invokeAsync, () => onItemHighlighted.InvokeAsync(args), dispatchException);
        }
    }

    private void RenderContextCascade(RenderTreeBuilder builder)
    {
        builder.OpenComponent<CascadingValue<MenuRootContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<MenuRootContext>.Value), context);
        builder.AddComponentParameter(2, nameof(CascadingValue<MenuRootContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<MenuRootContext>.ChildContent), listCascade);
        builder.CloseComponent();
    }

    private void RenderListCascade(RenderTreeBuilder builder)
    {
        builder.OpenComponent<CascadingValue<ListNavigationContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<ListNavigationContext>.Value), list!.Context);
        builder.AddComponentParameter(2, nameof(CascadingValue<ListNavigationContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<ListNavigationContext>.ChildContent), storeCascade);
        builder.CloseComponent();
    }

    // The settings the parts read while their parameters are set (PartIdGenerator.Configuration).
    private readonly record struct MenuSettings(bool? Modal, bool Disabled, bool LoopFocus, bool HighlightItemOnHover, Orientation Orientation, bool CloseParentOnEsc);
}
