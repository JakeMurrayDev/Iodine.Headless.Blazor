using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// MNU §3.19 (menu/submenu-trigger/MenuSubmenuTrigger.tsx:37-43, 313-342): the parameters a submenu trigger hands its
// behaviour.
/// <summary>Holds the parameters of a menu submenu trigger, as its behavior applies them.</summary>
/// <param name="OpenOnHover">The trigger's <c>OpenOnHover</c>.</param>
/// <param name="Delay">The trigger's <c>Delay</c> (100 milliseconds when <see langword="null"/>).</param>
/// <param name="CloseDelay">The trigger's <c>CloseDelay</c> (no delay when <see langword="null"/>; published for the sibling close).</param>
/// <param name="Item">The trigger's parameters as an item of the parent's list.</param>
internal readonly record struct MenuSubmenuTriggerParameters(bool OpenOnHover, Duration? Delay, Duration? CloseDelay, MenuItemParameters Item);

// Base UI's Menu.SubmenuTrigger (menu/submenu-trigger/MenuSubmenuTrigger.tsx) as one internal behaviour (ADR 08 Amendments
// 2026-11-03 (3)): an item of the parent's list (MenuItemBehavior, kind SubmenuTrigger, no release dispatch) and its
// submenu's trigger, on one element: PopupTriggerBehavior (aria-haspopup="menu", aria-controls while open), the
// `interactions` trigger handle (click on `mousedown`, IgnoreMouse and StickIfOpen = OpenOnHover; hover Move, GuardStaleOpen,
// SafePolygon with BlockPointerEvents, RequireParentMouseEnter with a delay, RequireHoverEnabled), and the submenu list's
// reference handle (the cross-axis open key). aria-expanded is omitted after a keyboard open under VoiceOver
// (PlatformFlags.VoiceOver; ADR 01 Amendments 2026-11-04; MNU-A11Y-01).
/// <summary>The behavior of a menu submenu trigger: an item of the parent menu and the trigger of its submenu.</summary>
internal sealed class MenuSubmenuTriggerBehavior : IAsyncDisposable
{
    // MenuSubmenuTrigger.tsx:39 (MNU-API-51).
    private const int DefaultDelay = 100;

    // MenuSubmenuTrigger.tsx:108-125, 246-253 (MNU-FOC-06): focus returning through the guard before the popup closes it.
    private static readonly InteractionsMenuTriggerOptions s_menu = new() { CloseOnGuardReturn = true };

    private readonly string familyName;
    private readonly IJSRuntime jsRuntime;
    private readonly Func<Func<Task>, Task> invokeAsync;
    private readonly Func<Exception, Task> dispatchException;
    private readonly PlatformFlags platform;
    private readonly Action requestRender;
    private readonly RenderTurn turn;
    private readonly EventCallback onKeyDown;
    private readonly ButtonBehavior button;
    private readonly InteractionsTriggerBehavior interactions;
    private readonly CompositeRootBehavior reference;
    private PopupTriggerBehavior<MenuStore<NoPayload>, MenuStoreState<NoPayload>, NoPayload>? trigger;
    private CompositeItemBehavior? item;
    private MenuRootContext<NoPayload>? submenu;
    private MenuFilterModuleAttachment? submenuModule;
    private LazySignal filterAttachedSignal;
    private ElementReference? submenuElement;
    private MenuSubscription? parentSubscription;
    private MenuSelection<bool>? parentDisabled;
    private MenuSubmenuTriggerParameters parameters;
    private string? id;
    private IReadOnlyDictionary<string, object>? consumerAttributes;
    private IReadOnlyDictionary<string, object>? openAttributes;
    private IReadOnlyDictionary<string, object>? openAttributesSource;
    private bool registeredOpen;
    private bool registeredDisabled;
    private bool registeredTabStop;
    private bool registeredFilteredOut;
    private MenuFilterItemSlot? filterSlot;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="MenuSubmenuTriggerBehavior"/> class.</summary>
    /// <param name="owner">The trigger part, whose identity registers in the submenu's store.</param>
    /// <param name="familyName">The trigger's family, such as <c>Menu</c>.</param>
    /// <param name="jsRuntime">The runtime the twins import their modules through.</param>
    /// <param name="logger">The part's logger, which receives development warnings.</param>
    /// <param name="developmentLog">The button mechanism's development log.</param>
    /// <param name="idGenerator">The scoped id generator.</param>
    /// <param name="platform">The platform hints.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    /// <param name="invokeAsync">Runs work on the part's renderer.</param>
    /// <param name="dispatchException">Routes an exception to the part.</param>
    /// <param name="onClick">The part's own <c>onclick</c> handler, which calls <see cref="HandleClickAsync"/>.</param>
    /// <param name="onMouseDown">The part's own <c>onmousedown</c> handler, which calls <see cref="HandleMouseDownAsync"/>.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler, which calls <see cref="HandleKeyDownAsync"/>.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler, which calls <see cref="HandleKeyUpAsync"/>.</param>
    public MenuSubmenuTriggerBehavior(
        object owner,
        string familyName,
        IJSRuntime jsRuntime,
        ILogger logger,
        ButtonDevelopmentLog developmentLog,
        PartIdGenerator idGenerator,
        PlatformFlags platform,
        Action requestRender,
        Func<Func<Task>, Task> invokeAsync,
        Func<Exception, Task> dispatchException,
        EventCallback onClick,
        EventCallback onMouseDown,
        EventCallback onKeyDown,
        EventCallback onKeyUp)
    {
        _ = owner;
        this.invokeAsync = invokeAsync;
        this.dispatchException = dispatchException;
        this.jsRuntime = jsRuntime;
        this.familyName = familyName;
        this.platform = platform;
        this.requestRender = requestRender;
        turn = new RenderTurn(requestRender);
        this.onKeyDown = onKeyDown;
        button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp);
        interactions = new InteractionsTriggerBehavior(jsRuntime, RouteAsync, dispatchException, onClick, onMouseDown);
        reference = new CompositeRootBehavior(jsRuntime, idGenerator, requestRender, dispatchException, onKeyDown) { CloseSettler = turn.ReachAsync };
    }

    private int CloseDelayMilliseconds => (int)(parameters.CloseDelay?.ToMilliseconds() ?? 0);

    // Blazor's unmatched-attribute dictionary compares names ignoring case, so `tabIndex` is found too.
    private bool HasConsumerTabIndex => consumerAttributes?.ContainsKey("tabindex") == true;

    // MenuSubmenuTrigger.tsx:244 (`parentVirtualFocus || !(open || highlighted) ? -1 : 0`; MNU-KEY-15, MNU-STA-22): a
    // filterable parent keeps real focus on its input, so its open submenu's trigger stays out of the tab order (the Menu
    // audit's F2, 2026-12-01).
    private bool TabStopWhileOpen => Open && !HasConsumerTabIndex && submenu?.Parent.Menu?.Filter is null;

    /// <summary>Gets a value indicating whether the trigger ignores user interaction.</summary>
    public bool Disabled => parameters.Item.Disabled || (submenu?.State.Disabled ?? false) || (parentDisabled?.Value ?? false);

    // MNU-STA-24 (M5 track 12): the enclosing group's filter context, set by the part before Subscribe.
    /// <summary>Gets or sets the enclosing group's filter context, which counts the trigger as a member, or <see langword="null"/>.</summary>
    public MenuFilterGroupContext? FilterGroup { get; set; }

    // MNU-STA-15, STA-25 (M5 track 12; useMenuFilterSubmenuTrigger.ts:18-45): in a filterable parent menu, a trigger the
    // query filters out renders nothing and leaves the parent's list, but stays while its submenu is mounted.
    /// <summary>Gets a value indicating whether the parent menu's filter hides the trigger, so that its part renders nothing.</summary>
    public bool FilteredOut => filterSlot is { FilteredOut: true } && !(submenu?.State.Mounted ?? false);

    /// <summary>Gets a value indicating whether the trigger is highlighted in its parent's list, the list handle's mirror.</summary>
    public bool Highlighted => item?.Highlighted ?? false;

    /// <summary>Gets a value indicating whether the submenu is open.</summary>
    public bool Open => trigger?.IsOpenedByTrigger ?? false;

    // ADR 06 §2's marker waits, as MenuTriggerBehavior's. A filterable submenu's `menu-filter` handle attaches last: it tells a
    // mouse press from a tap.
    /// <summary>Gets a task that completes when the trigger's handles are attached.</summary>
    public Task TwinsAttached => Task.WhenAll(
        button.TwinAttached,
        interactions.TwinAttached,
        reference.TwinAttached,
        submenu?.Filter is null ? Task.CompletedTask : filterAttachedSignal.Task);

    /// <summary>Attaches the handles after the render, in their pinned order.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The trigger's element.</param>
    /// <param name="id">The id the trigger rendered.</param>
    /// <returns>A task that completes when the handles have their options.</returns>
    public async Task OnAfterRenderAsync(bool enabled, ElementReference? element, string? id)
    {
        if (!enabled)
        {
            // A trigger the filter hides renders no attributes, which tell of its other renders.
            turn.Rendered();
        }

        filterSlot?.Flush();
        await trigger!.OnAfterRenderAsync(element);
        if (trigger.IsMountedByTrigger)
        {
            submenu!.Store.ForwardTriggerState(CloseDelayMilliseconds);
        }

        SyncInteractions();
        Task interactionsSync = interactions.AfterRenderAsync(enabled, element, id);
        Task referenceSync = reference.AfterRenderAsync(enabled, element, id);
        Task itemSync = item!.AfterRenderAsync(element);
        button.Disabled = Disabled;
        await button.AfterRenderAsync(enabled, element, id, composite: true);
        await interactionsSync;
        await referenceSync;
        await itemSync;

        // The part can go while the browser answers: what follows would attach a behavior nothing disposes, to no element.
        if (disposed)
        {
            return;
        }

        await SyncSubmenuModuleAsync(element);
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        turn.End();
        filterSlot?.Dispose();
        submenu?.Parent.Menu?.Items.Remove(this);
        parentSubscription?.Dispose();
        trigger?.Dispose();
        button.Dispose();
        reference.Dispose();
        item?.Dispose();
        // Both at once: a twin that waited its turn would attach to an element that is gone once its module answers.
        ValueTask interactionsDisposed = interactions.DisposeAsync();
        ValueTask submenuDisposed = submenuModule?.DisposeAsync() ?? ValueTask.CompletedTask;
        await interactionsDisposed;
        await submenuDisposed;
    }

    /// <summary>Checks the part's placement and subscribes to both menus, once.</summary>
    /// <param name="submenu">The enclosing submenu root's context, or <see langword="null"/>.</param>
    /// <param name="parentList">The parent list's composite root, or <see langword="null"/>.</param>
    /// <exception cref="InvalidOperationException">The part is outside a submenu root.</exception>
    public void Subscribe(MenuRootContext? submenu, CompositeRootContext? parentList)
    {
        // MNU-EDGE-03 (MenuSubmenuTrigger.tsx:47-50).
        if (submenu is not MenuRootContext<NoPayload> { Parent.Kind: MenuParentKind.Menu } context)
        {
            throw MenuParts.MissingSubmenuRoot(familyName);
        }

        this.submenu = context;

        // MenuSubmenuTrigger.tsx:129-132: the parent menu's disabled state disables the trigger too, and follows it.
        if (context.Parent.Menu is { } parent)
        {
            parentSubscription = parent.Subscribe(requestRender);
            parentDisabled = parentSubscription.Select(MenuSelectors.Disabled);
        }

        trigger = new(this, familyName + "SubmenuTrigger", OnTriggerChanged);
        item = new CompositeItemBehavior(parentList, familyName + "SubmenuTrigger", onKeyDown, requestRender);
        if (context.Parent.Menu?.Filter is { } filter)
        {
            filterSlot = new MenuFilterItemSlot(filter, OnFilterChanged, FilterGroup);
        }
    }

    /// <summary>Applies the trigger's parameters and its registration.</summary>
    /// <param name="id">The trigger's id.</param>
    /// <param name="element">The trigger's element, or <see langword="null"/>.</param>
    /// <param name="parameters">The trigger's parameters.</param>
    /// <param name="attributes">The consumer's attributes.</param>
    /// <param name="children">The part's <c>ChildContent</c>, else its <c>Render</c> fragment, whose text stands in for a filtered-out trigger's.</param>
    public void Apply(string? id, ElementReference? element, in MenuSubmenuTriggerParameters parameters, IReadOnlyDictionary<string, object>? attributes, RenderFragment? children = null)
    {
        this.parameters = parameters;
        this.id = id;
        consumerAttributes = attributes;
        MenuStore<NoPayload> store = submenu!.Store;
        trigger!.Apply(store, null, id, element, false, default, MenuParts.MissingSubmenuRoot(familyName).Message);
        bool disabled = Disabled;
        filterSlot?.ApplyChildren(children);
        filterSlot?.Apply(parameters.Item.Label, id);
        Register();
        item!.SetConsumerAttributes(attributes);
        if (id is not null && !FilteredOut)
        {
            submenu.Parent.Menu?.Items.Set(this, id);
        }

        button.Native = parameters.Item.NativeButton;
        button.Disabled = disabled;
        button.DisabledElementPart = familyName + "SubmenuTrigger";
        button.FocusableWhenDisabled = true;
        button.SetConsumerAttributes(attributes);
        interactions.SetConsumerAttributes(attributes);
        reference.SetConsumerAttributes(attributes);
        // MenuRoot.tsx:604-636 (M5 track 12, the orchestrator's 2026-11-12 grant): a filterable submenu's Input is its list's
        // reference under virtual focus, so the trigger takes the trigger role, as a filterable root's triggers do, and the
        // submenu's aria-activedescendant goes to the Input.
        reference.SetList(submenu.List, submenu.Filter is null ? CompositeListRole.Reference : CompositeListRole.Trigger);
        SyncInteractions();
    }

    /// <summary>Adds the trigger's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="id">The trigger's id.</param>
    public void AddAttributes(AttributeList attributes, string? id)
    {
        turn.Rendered();
        MenuRootContext<NoPayload> menu = submenu!;
        bool open = Open;
        // MNU-ARIA-13 (useMenuFilterSubmenuTrigger.ts:59-62, M5 track 12): a filterable submenu's popup is a dialog.
        trigger!.AddAttributes(attributes, ariaExpanded: true, ariaHasPopup: menu.Filter is not null ? "dialog" : "menu");

        // MNU-A11Y-01 (ADR 01 Amendments 2026-11-04): aria-expanded is left out after a keyboard open under VoiceOver.
        if (open && menu.State.KeyboardOpen && platform.VoiceOver == true)
        {
            attributes.Remove("aria-expanded");
        }

        // MNU-ARIA-13 (MenuSubmenuTrigger.tsx:66, 241): the submenu's popup, list or not; only Menu.Trigger names a list
        // (MenuStore.ts:100-104's `triggerControlsId`). The Menu audit's F6, 2026-12-01.
        if (open && menu.State.PopupId is { } controls)
        {
            attributes.Set("aria-controls", controls);
        }
        else
        {
            attributes.Remove("aria-controls");
        }

        button.Disabled = Disabled;
        button.AddAttributes(attributes, id, composite: true);
        interactions.AddAttributes(attributes);
        reference.AddAttributes(attributes, id);
        item!.AddAttributes(attributes);
        if (registeredTabStop)
        {
            attributes.Set("tabindex", "0");
        }

        attributes.Set("role", "menuitem");
    }

    /// <summary>Determines whether the part forwards a consumer handler of the given event.</summary>
    /// <param name="eventName">The event's attribute name, such as <c>onclick</c>.</param>
    /// <returns><see langword="false"/> for a handler the trigger runs from its own.</returns>
    public bool ForwardsConsumerHandler(string eventName) =>
        button.ForwardsConsumerHandler(eventName) && interactions.ForwardsConsumerHandler(eventName) && reference.ForwardsConsumerHandler(eventName)
        && item!.ForwardsConsumerHandler(eventName);

    /// <summary>Handles the trigger's <c>click</c>.</summary>
    /// <param name="args">The click.</param>
    /// <returns>A task that completes when the press has run.</returns>
    public Task HandleClickAsync(MouseEventArgs args) => interactions.HandleClickAsync(args);

    /// <summary>Handles the trigger's <c>mousedown</c>.</summary>
    /// <param name="args">The <c>mousedown</c>.</param>
    /// <returns>A task that completes when the press has run.</returns>
    public Task HandleMouseDownAsync(MouseEventArgs args) => interactions.HandleMouseDownAsync(args);

    /// <summary>Handles the trigger's <c>blur</c>: a highlighted trigger gives up the parent's highlight.</summary>
    /// <returns>A task that completes when the parent's list has the request.</returns>
    public Task HandleBlurAsync()
    {
        // MenuSubmenuTrigger.tsx:254-258: `if (highlighted) parentMenuStore.setActiveIndex(null, none)`. On Server the focus can be back and
        // on the next item by now: ADR 04 Amendments 2026-12-25, "a highlight newer than the clear of a trigger's blur".
        return Highlighted && submenu?.Parent.Menu is { } parent ? parent.RequestHighlightAsync(null, yields: true) : Task.CompletedTask;
    }

    /// <summary>Handles the trigger's <c>keydown</c>.</summary>
    /// <param name="args">The key.</param>
    /// <returns>A task that completes when the key has run.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs args)
    {
        if (MenuKeys.IsButtonKey(args.Key))
        {
            return button.HandleKeyDownAsync(args);
        }

        return MenuKeys.IsNavigationKey(args.Key) ? item!.HandleKeyDownAsync(args) : reference.HandleKeyDownAsync(args);
    }

    /// <summary>Handles the trigger's <c>keyup</c>.</summary>
    /// <param name="args">The key.</param>
    /// <returns>A task that completes when the key has run.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs args) => button.HandleKeyUpAsync(args);

    // MenuSubmenuTrigger.tsx:176-204.
    private void SyncInteractions()
    {
        MenuStore<NoPayload> store = submenu!.Store;
        interactions.SessionToken = store.SessionToken;
        bool disabled = Disabled;
        bool openOnHover = parameters.OpenOnHover;
        int delay = (int)(parameters.Delay?.ToMilliseconds() ?? DefaultDelay);
        InteractionsHoverOptions? hover = openOnHover && !disabled
            ? new InteractionsHoverOptions
            {
                DelayOpen = delay,
                DelayClose = CloseDelayMilliseconds,
                RestMs = delay,
                Move = true,
                MouseOnly = true,
                SafePolygon = true,
                BlockPointerEvents = true,
                GuardStaleOpen = true,
                RequireParentMouseEnter = delay > 0,
                RequireHoverEnabled = true,
            }
            : null;
        InteractionsClickOptions? click = disabled ? null : new InteractionsClickOptions { Event = "mousedown", IgnoreMouse = openOnHover, StickIfOpen = openOnHover };
        InteractionsTriggerOptions current = interactions.Options;
        if (!string.Equals(current.TriggerId, id, StringComparison.Ordinal) || !Equals(current.Click, click) || !Equals(current.Hover, hover)
            || current.Menu != s_menu)
        {
            interactions.Options = new InteractionsTriggerOptions { TriggerId = id, Click = click, Hover = hover, Menu = s_menu };
        }
    }

    // A press, a hover or a key of this trigger reaches the submenu's store; a press's interaction type is its open method.
    private Task<bool> RouteAsync(OpenChangeRequest request)
    {
        MenuStore<NoPayload> store = submenu!.Store;
        if (trigger!.DeclineIfRemoved(request) is { } declined)
        {
            return declined;
        }

        if (request.InteractionType is { } type)
        {
            store.SetOpenInteractionType(type);
        }

        return store.RequestOpenAsync(request.Open, request.Details);
    }

    // MenuSubmenuTrigger.tsx:244 (MNU-KEY-15): `tabIndex: parentVirtualFocus || !(open || highlighted) ? -1 : 0`. While its
    // submenu is open the trigger of a plain parent owns `tabindex="0"`, registered as a consumer value is so the list's
    // roving write leaves it: the blur that moves focus into the submenu clears the parent's highlight
    // (MenuSubmenuTrigger.tsx:254-258). A filterable parent's trigger keeps the list's -1 (TabStopWhileOpen). A consumer's
    // own `tabindex` wins, as it does on every item.
    private void Register()
    {
        // MNU-STA-15: a filtered-out trigger leaves the parent's composite list and item ids until it matches again.
        registeredFilteredOut = FilteredOut;
        if (registeredFilteredOut)
        {
            item!.Dispose();
            submenu!.Parent.Menu?.Items.Remove(this);
            return;
        }

        registeredOpen = Open;
        registeredDisabled = Disabled;
        registeredTabStop = TabStopWhileOpen;
        IReadOnlyDictionary<string, object>? registered = consumerAttributes;
        if (registeredTabStop)
        {
            if (openAttributes is null || !ReferenceEquals(openAttributesSource, consumerAttributes))
            {
                Dictionary<string, object> withTabIndex = consumerAttributes is null
                    ? new(StringComparer.OrdinalIgnoreCase)
                    : new(consumerAttributes, StringComparer.OrdinalIgnoreCase);
                withTabIndex["tabindex"] = "0";
                openAttributes = withTabIndex;
                openAttributesSource = consumerAttributes;
            }

            registered = openAttributes;
        }

        item!.SetRegistration(id, registered, Disabled, focusableWhenDisabled: true, label: parameters.Item.Label, submenuTrigger: true, ownButton: true);
    }

    private void OnFilterChanged()
    {
        // MNU-STA-25 (useMenuFilterSubmenuTrigger.ts:80-85): the query hiding the trigger closes its open submenu with reason
        // none; a canceled close keeps the trigger and the submenu.
        if (filterSlot is { FilteredOut: true } && submenu is { State.Open: true } open)
        {
            // The sweep of 2026-12-02: a failure of the close, the consumer's OnOpenChange among it, reaches the part.
            ConsumerTasks.Observe(open.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.None)), dispatchException);
        }

        Register();
        if (!FilteredOut && id is not null)
        {
            submenu!.Parent.Menu?.Items.Set(this, id);
        }

        requestRender();
    }

    private void OnTriggerChanged()
    {
        if (item is not null && (Open != registeredOpen || Disabled != registeredDisabled || FilteredOut != registeredFilteredOut))
        {
            Register();
        }

        requestRender();
    }

    // MenuFilterSubmenuRoot.tsx:240-276 (MNU-KEY-29, KEY-31..33; the orchestrator's 2026-11-12 grants): a filterable submenu's
    // trigger carries a `menu-filter` handle, which opens the submenu on the parent's cross-axis open key and closes it on
    // its own close key, through the list-navigation reason; the module moves focus and the parent's highlight itself.
    private async Task SyncSubmenuModuleAsync(ElementReference? element)
    {
        MenuRootContext<NoPayload> menu = submenu!;
        if (element is not { } target || menu.Filter is null)
        {
            return;
        }

        if (submenuModule is null)
        {
            submenuModule = new MenuFilterModuleAttachment(jsRuntime);
            submenuModule.Twin.KeySettler = turn.ReachAsync;
            // The request names this trigger, as Base UI's passes `event.currentTarget`, so the trigger becomes the
            // submenu's active trigger and renders open.
            submenuModule.Twin.SubmenuKey += report => ConsumerTasks.Observe(
                invokeAsync,
                () => RouteAsync(new OpenChangeRequest(report.Open, new OpenChangeEventDetails(EventReason.ListNavigation, report.Event) { Trigger = new EventTrigger(id, submenuElement) }, false, null)),
                dispatchException);
        }

        submenuElement = target;

        MenuRootContext? parent = menu.Parent.Menu;
        await submenuModule.SyncAsync(target, new MenuFilterOptions
        {
            Part = MenuFilterTwin.SubmenuTriggerPart,
            MenuKey = menu.SessionToken,
            ParentKey = parent?.SessionToken,
            Open = menu.State.Open,
            KeyboardOpen = menu.State.Open && menu.State.KeyboardOpen,
            Reason = menu.State.OpenChangeReason?.ToLiteral(),
            Orientation = menu.Orientation == Orientation.Horizontal ? "horizontal" : "vertical",
            ParentOrientation = parent?.Orientation == Orientation.Horizontal ? "horizontal" : "vertical",
            Rtl = menu.List.List.Rtl ? true : null,
        });
        filterAttachedSignal.Complete();
    }
}
