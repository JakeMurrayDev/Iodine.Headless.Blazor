using Iodine.Headless.Blazor.Store;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// MNU §11 (MenuRootContext); menu/root/MenuRootContext.ts. The Root's behaviour cascades it fixed (ADR 16 rule 9) beside its
// store. Only the Root and the Trigger are generic (ADR 08 Amendments 2026-10-27, issue 116's finding), so every other part
// reads this non-generic base (the PopoverRootContext precedent): the state through IMenuState, a selector subscription,
// the writes the parts make, and the tree's C# work (the `item-press` and `cancel-open` closes, the parent-close cascade).
// A submenu's parent is its enclosing menu's context (MenuParent.Menu).
/// <summary>The state a menu root shares with the parts in its subtree, independent of its payload type.</summary>
internal abstract class MenuRootContext
{
    /// <summary>Gets the menu's current state.</summary>
    public abstract IMenuState State { get; }

    /// <summary>Gets the session token of the menu, which its browser-side behaviors join; never rendered.</summary>
    public abstract string? SessionToken { get; }

    /// <summary>Gets the root's logger, or <see langword="null"/>.</summary>
    public abstract ILogger? Logger { get; }

    /// <summary>Gets the name of the family whose root created the context, such as <c>Menu</c> or <c>ContextMenu</c>.</summary>
    public abstract string FamilyName { get; }

    // ADR 05 Amendments 2026-12-30.
    /// <summary>Gets the root's store, which takes the failure of a part that has left the page with the popup.</summary>
    public abstract IConsumerTaskOwner FailureOwner { get; }

    /// <summary>Gets the menu's resolved parent.</summary>
    public abstract MenuParent Parent { get; }

    /// <summary>Gets a value indicating whether the menu keeps real focus on an element of its own and highlights by <c>aria-activedescendant</c>.</summary>
    /// <value><see langword="false"/> for a plain menu; <see langword="true"/> for a filterable menu's.</value>
    public abstract bool Virtual { get; }

    /// <summary>Gets a value indicating whether the root was given a handle.</summary>
    public abstract bool HasHandle { get; }

    /// <summary>Gets the list navigation's context, which the trigger and the popup's list handles join.</summary>
    public abstract ListNavigationContext List { get; }

    /// <summary>Gets the rendered id of the highlighted item, the list handle's mirror.</summary>
    public abstract string? HighlightedItemId { get; }

    /// <summary>Gets the root's <c>Orientation</c>.</summary>
    public abstract Orientation Orientation { get; }

    /// <summary>Gets the menu's items, by rendered id.</summary>
    public MenuItemRegistry Items { get; } = new();

    // MNU §4.4 (M5 track 12): set once by a root that consumed a MenuFilterProvider (MNU-STR-14); a plain menu keeps null,
    // so its parts keep their plain path.
    /// <summary>Gets the filter of a filterable menu, or <see langword="null"/> for a plain menu.</summary>
    public MenuFilterRootContext? Filter { get; internal set; }

    // ADR 04 Amendments 2026-12-03: the popup's transitions handle stamps its completions with it.
    /// <summary>Gets the number of times the popup's effective open state has changed.</summary>
    public abstract int OpenRevision { get; }

    /// <summary>Gets the registered submenus, for the tree's closes.</summary>
    internal IReadOnlyList<MenuRootContext> ChildMenus => Children;

    /// <summary>Gets the outermost menu of the tree: this menu, or the menu its chain of submenu parents starts from.</summary>
    internal MenuRootContext TreeRoot
    {
        get
        {
            MenuRootContext root = this;
            while (root.Parent is { Kind: MenuParentKind.Menu, Menu: { } parent })
            {
                root = parent;
            }

            return root;
        }
    }

    // The Menu audit's F1 (2026-12-01): kept on the tree's root, so an item press anywhere in the tree runs after the one
    // before it (MenuItemBehavior.HandleClickAsync).
    /// <summary>Gets or sets the last item activation started in the tree, which the next one waits for.</summary>
    internal Task ItemActivation { get; set; } = Task.CompletedTask;

    // The Menu audit's F4 (2026-12-01): while a tree close runs, each of its menus is closed by it, with its event, so the
    // parent-close cascade leaves them alone (MenuPopup.tsx:109-116 runs before MenuPositioner.tsx:161-167).
    /// <summary>Gets or sets the number of tree closes in progress that close this menu themselves.</summary>
    internal int ClosingWithTree { get; set; }

    // MBR-ARIA-04 (MenuPortal.tsx:29-32): the Portal's owner role is decided by where the Root sits, not by the parent a
    // detached trigger forwards to the store, which Parent reports.
    /// <summary>Gets the parent the root resolved from its position.</summary>
    internal abstract MenuParent PositionParent { get; }

    /// <summary>Gets the registered submenus.</summary>
    private protected abstract IReadOnlyList<MenuRootContext> Children { get; }

    /// <summary>Throws the error of a menu part rendered outside a menu root.</summary>
    /// <param name="context">The cascaded context, or <see langword="null"/>.</param>
    /// <param name="familyName">The part's family, which names the root in the message.</param>
    /// <returns>The context.</returns>
    /// <exception cref="InvalidOperationException"><paramref name="context"/> is <see langword="null"/>.</exception>
    public static MenuRootContext Require(MenuRootContext? context, string familyName) =>
        context ?? throw MenuParts.MissingRoot(familyName);

    /// <summary>Subscribes a part to the menu's state.</summary>
    /// <param name="changed">Called when one of the subscription's selections changed, the part's <c>StateHasChanged</c>.</param>
    /// <returns>The subscription; the part disposes it with itself.</returns>
    public abstract MenuSubscription Subscribe(Action changed);

    /// <summary>Asks the menu's list to highlight an item, or nothing.</summary>
    /// <param name="index">The item's index, or <see langword="null"/> for no highlight.</param>
    /// <param name="yields">Whether a later highlight of the user counts, although its report comes before the list has the request.</param>
    /// <returns>A task that completes when the list has the request.</returns>
    public abstract Task RequestHighlightAsync(int? index, bool yields = false);

    /// <summary>Registers a part that selects the open or mounted state and brings the render-batch boundary.</summary>
    /// <returns>The registration; disposing it unregisters the part.</returns>
    public abstract IDisposable RegisterBoundaryPart();

    /// <summary>Registers a listener for a change of whether the current close keeps the popup mounted, called before the write is published.</summary>
    /// <param name="listener">The listener, called with the new value.</param>
    /// <returns>The registration; disposing it unregisters the listener.</returns>
    public abstract IDisposable OnUnmountPreventionChanging(Action<bool> listener);

    /// <summary>Runs the store's render-batch boundary work.</summary>
    /// <returns>A task that completes when it has run.</returns>
    public abstract Task AtBatchBoundaryAsync();

    /// <summary>Runs the menu's open-change sequence.</summary>
    /// <param name="open">The requested open state.</param>
    /// <param name="details">The request's details.</param>
    /// <returns><see langword="true"/> if the change was applied.</returns>
    public abstract Task<bool> RequestOpenAsync(bool open, OpenChangeEventDetails details);

    // MNU-PTR-15, MNU-DIS-07 (useMenuItemCommonProps.ts:100-106; MenuPopup.tsx:104-120; MenuTrigger.tsx:156): the tree's
    // `close` event, which closes every menu of the tree, as C# store work (plan §Settled).
    /// <summary>Closes every open menu of the tree, from its root down.</summary>
    /// <param name="reason">The reason, <see cref="EventReason.ItemPress"/> or <see cref="EventReason.CancelOpen"/>.</param>
    /// <param name="snapshot">The snapshot of the event that caused the close, or <see langword="null"/>.</param>
    /// <returns>A task that completes when every close request has run.</returns>
    public abstract Task CloseTreeAsync(EventReason reason, EventSnapshot? snapshot);

    /// <summary>Records the popup element and the id it renders.</summary>
    /// <param name="element">The popup element.</param>
    /// <param name="id">The id it renders.</param>
    public abstract void SetPopupElement(ElementReference? element, string? id);

    /// <summary>Forgets the popup element.</summary>
    public abstract void ClearPopupElement();

    /// <summary>Records the positioner element.</summary>
    /// <param name="element">The positioner element, or <see langword="null"/>.</param>
    public abstract void SetPositionerElement(ElementReference? element);

    /// <summary>Records whether the menu's positioner is rendered, so a menubar or context menu parent hears the menu.</summary>
    /// <param name="registered"><see langword="true"/> once the positioner is created, and after each of its renders while it renders an
    /// element; <see langword="false"/> when it renders none or is disposed.</param>
    public abstract void SetPositionerRegistered(bool registered);

    /// <summary>Mirrors the popup's reported transition status.</summary>
    /// <param name="status">The status.</param>
    public abstract void MirrorStatus(TransitionStatus? status);

    /// <summary>Applies a finished enter or exit transition of the popup.</summary>
    /// <param name="opened">Whether the enter finished.</param>
    /// <returns>A task that completes when the callbacks have run.</returns>
    public abstract Task CompleteTransitionAsync(bool opened);

    /// <summary>Completes the opens the popup showed before its transitions handle attached, which the module never sees.</summary>
    /// <param name="shownRevision">The <see cref="OpenRevision"/> at the render that first showed the popup.</param>
    /// <param name="attachRevision">The <see cref="OpenRevision"/> the handle's attach carries.</param>
    /// <returns>A task that completes when the callbacks have run.</returns>
    public abstract Task CompleteOpensBeforeAttachAsync(int shownRevision, int attachRevision);

    /// <summary>Writes the id of a mounted list.</summary>
    /// <param name="id">The list's id, or <see langword="null"/> when it went away.</param>
    public abstract void SetListElementId(string? id);

    /// <summary>Writes whether a viewport is mounted.</summary>
    /// <param name="adaptiveOrigin">Whether a viewport is mounted.</param>
    public abstract void SetAdaptiveOrigin(bool adaptiveOrigin);

    /// <summary>Writes the trigger-change instant type once the move has finished, if still open.</summary>
    public abstract void CompleteTriggerChange();

    /// <summary>Drops a stored trigger-change instant type once closed.</summary>
    public abstract void ClearTriggerChangeWhenClosed();

    /// <summary>Notifies the menu's listeners again with its current state.</summary>
    /// <remarks>
    /// Called from a listener of the menu's own write, it notifies the listeners that write has not reached yet, before
    /// the caller goes on.
    /// </remarks>
    public abstract void NotifyListeners();

    /// <summary>Gets the element of a registered trigger.</summary>
    /// <param name="triggerId">The trigger's id.</param>
    /// <returns>The trigger's element, or <see langword="null"/> when no rendered trigger has that id.</returns>
    public abstract ElementReference? TriggerElement(string? triggerId);

    // MNU-DIS-04, MNU-DIS-05 (MenuPositioner.tsx:134-175): a submenu registers with its parent for the parent-close cascade
    // and the sibling close; Base UI's `menuopenchange` listeners as C# subscriptions.
    /// <summary>Registers a submenu of this menu.</summary>
    /// <param name="child">The submenu's context.</param>
    /// <returns>The registration; disposing it unregisters the submenu.</returns>
    public abstract IDisposable RegisterChild(MenuRootContext child);

    /// <summary>Tells the menu that one of its submenus opened, which closes its other open submenus.</summary>
    /// <param name="opened">The submenu that opened.</param>
    internal void ChildOpened(MenuRootContext opened) => OnSiblingOpened(opened);

    /// <summary>Tells the submenu that its parent's popup finished its starting phase.</summary>
    internal void ParentStarted() => OnParentStarted();

    /// <summary>Closes the open submenus other than the one that opened.</summary>
    /// <param name="opened">The submenu that opened.</param>
    private protected abstract void OnSiblingOpened(MenuRootContext opened);

    /// <summary>Clears the instant type the submenu inherited when it has no popup element to reveal.</summary>
    private protected abstract void OnParentStarted();
}

/// <summary>A part's subscription to a menu's state, independent of its payload type.</summary>
internal abstract class MenuSubscription : IDisposable
{
    /// <inheritdoc />
    public abstract void Dispose();

    /// <summary>Adds a selection.</summary>
    /// <typeparam name="TValue">The type of the selected value.</typeparam>
    /// <param name="selector">The selector.</param>
    /// <returns>The selection, whose value follows the state.</returns>
    public abstract MenuSelection<TValue> Select<TValue>(Func<IMenuState, TValue> selector);

    /// <summary>Adds a selection with an argument.</summary>
    /// <typeparam name="TArg">The type of the argument.</typeparam>
    /// <typeparam name="TValue">The type of the selected value.</typeparam>
    /// <param name="selector">The selector.</param>
    /// <param name="arg">The argument.</param>
    /// <returns>The selection.</returns>
    public abstract MenuSelection<TArg, TValue> Select<TArg, TValue>(Func<IMenuState, TArg, TValue> selector, TArg arg);
}

/// <summary>A selected value of a menu's state.</summary>
/// <typeparam name="TValue">The type of the value.</typeparam>
internal abstract class MenuSelection<TValue>
{
    /// <summary>Gets the value for the current state.</summary>
    public abstract TValue Value { get; }
}

/// <summary>A selected value of a menu's state whose selector takes an argument.</summary>
/// <typeparam name="TArg">The type of the argument.</typeparam>
/// <typeparam name="TValue">The type of the value.</typeparam>
internal abstract class MenuSelection<TArg, TValue> : MenuSelection<TValue>
{
    /// <summary>Gets or sets the selector's argument.</summary>
    public abstract TArg Arg { get; set; }
}

// The context of a menu root whose triggers carry TPayload (the PopoverRootContext<TPayload> form), with the tree's C#
// work (plan §Settled; sheet B Q9 (c)):
// - CloseTreeAsync closes the tree's root and every open descendant, root first, with the reason (Base UI's `close` event,
//   which every mounted popup of the tree hears, MenuPopup.tsx:104-120);
// - when the menu's open state changes, by any path (a request, a controlled parameter), it closes its open children with
//   its last reason, else `sibling-open` (MenuPositioner.tsx:155-175, `menuopenchange`'s parent branch), and, on an open,
//   asks its parent menu to close its other open children with `sibling-open` (MenuPositioner.tsx:134-153); a menubar or
//   context menu parent hears the change through OnMenuOpenChange (Menubar.tsx:120).
// - the instant type a submenu inherited (MNU-ANI-04, MenuRoot.tsx:237-283) is cleared when the submenu closes, when its
//   popup's enter completes, or, with no popup element, when its parent's popup leaves its starting status: a submenu
//   status here comes from its popup's transitions handle, so one without a popup never settles on its own.
/// <summary>The context of a menu root whose triggers carry <typeparamref name="TPayload"/>.</summary>
/// <typeparam name="TPayload">The type of the payload.</typeparam>
internal sealed class MenuRootContext<TPayload> : MenuRootContext
{
    private readonly MenuStore<TPayload> store;
    private readonly List<MenuRootContext> children = [];
    private readonly IDisposable openObservation;
    private readonly IDisposable parentObservation;
    private bool positionerRegistered;

    /// <summary>Initializes a new instance of the <see cref="MenuRootContext{TPayload}"/> class.</summary>
    /// <param name="store">The root's store.</param>
    /// <param name="familyName">The root's family.</param>
    public MenuRootContext(MenuStore<TPayload> store, string familyName)
    {
        this.store = store;
        FamilyName = familyName;
        openObservation = store.Observe(static state => state.Popup.EffectiveOpen, (open, _, _) => OnOpenChanged(open));

        // A parent forwarded after the positioner registered (a detached Root's bar trigger forwards in its own
        // after-render) hears the menu's state then, as a registration does (design points 2 (i) and 3 (b) of M5 track 8).
        parentObservation = store.Observe(static state => state.Parent, (parent, _, _) =>
        {
            if (positionerRegistered)
            {
                parent.Context?.OnMenuOpenChange(this, store.State.Popup.EffectiveOpen, store.State.OpenChangeReason ?? EventReason.None);
            }
        });
    }

    /// <summary>Gets the root's store.</summary>
    public MenuStore<TPayload> Store => store;

    /// <inheritdoc />
    public override IConsumerTaskOwner FailureOwner => store;

    /// <inheritdoc />
    public override IMenuState State => store.State;

    /// <inheritdoc />
    public override string? SessionToken => store.SessionToken;

    /// <inheritdoc />
    public override ILogger? Logger => store.Logger;

    /// <inheritdoc />
    public override string FamilyName { get; }

    /// <inheritdoc />
    public override MenuParent Parent => store.State.Parent;

    /// <inheritdoc />
    public override bool Virtual => false;

    /// <inheritdoc />
    public override bool HasHandle => Handled;

    /// <summary>Gets or sets a value indicating whether the root was given a handle.</summary>
    public bool Handled { get; set; }

    /// <inheritdoc />
    public override ListNavigationContext List => ListNavigation?.Context ?? throw new InvalidOperationException("Iodine: the menu's list is created with its root.");

    /// <summary>Gets or sets the root's list navigation.</summary>
    public ListNavigationBehavior? ListNavigation { get; set; }

    /// <inheritdoc />
    public override string? HighlightedItemId => ListNavigation?.HighlightedItemId;

    /// <inheritdoc />
    public override Orientation Orientation => RootOrientation;

    /// <summary>Gets or sets the root's <c>Orientation</c>.</summary>
    public Orientation RootOrientation { get; set; } = Orientation.Vertical;

    /// <summary>Gets or sets the delegate that routes an exception of a cascaded request to the root.</summary>
    public Func<Exception, Task>? DispatchException { get; set; }

    /// <inheritdoc />
    public override int OpenRevision => store.OpenRevision;

    /// <inheritdoc />
    internal override MenuParent PositionParent => store.PositionParent;

    /// <inheritdoc />
    private protected override IReadOnlyList<MenuRootContext> Children => children;

    /// <inheritdoc />
    public override MenuSubscription Subscribe(Action changed) => new Subscription(store, changed);

    /// <inheritdoc />
    public override Task RequestHighlightAsync(int? index, bool yields = false) => ListNavigation?.RequestHighlightAsync(index, yields) ?? Task.CompletedTask;

    /// <inheritdoc />
    public override IDisposable RegisterBoundaryPart() => store.RegisterBoundaryPart();

    /// <inheritdoc />
    public override IDisposable OnUnmountPreventionChanging(Action<bool> listener) => store.OnUnmountPreventionChanging(listener);

    /// <inheritdoc />
    public override Task AtBatchBoundaryAsync() => store.AtBatchBoundaryAsync();

    /// <inheritdoc />
    public override Task<bool> RequestOpenAsync(bool open, OpenChangeEventDetails details) => store.RequestOpenAsync(open, details);

    /// <inheritdoc />
    public override async Task CloseTreeAsync(EventReason reason, EventSnapshot? snapshot)
    {
        List<MenuRootContext> tree = [];
        CollectOpen(TreeRoot, tree);

        // MenuPopup.tsx:109-116: every popup of the tree hears the `close` and closes with the reason and the event. A parent's
        // commit would close its open children through the cascade, without the event and, while a child's own request
        // awaits its consumer, a second time; the cascade skips the menus this close requests itself (the Menu audit's F4).
        foreach (MenuRootContext menu in tree)
        {
            menu.ClosingWithTree++;
        }

        try
        {
            foreach (MenuRootContext menu in tree)
            {
                OpenChangeEventDetails details = snapshot is null ? new OpenChangeEventDetails(reason) : new OpenChangeEventDetails(reason, snapshot);
                await menu.RequestOpenAsync(false, details);
            }
        }
        finally
        {
            foreach (MenuRootContext menu in tree)
            {
                menu.ClosingWithTree--;
            }
        }
    }

    /// <inheritdoc />
    public override void SetPopupElement(ElementReference? element, string? id) => store.SetPopupElement(element, id);

    /// <inheritdoc />
    public override void ClearPopupElement() => store.ClearPopupElement();

    /// <inheritdoc />
    public override void SetPositionerElement(ElementReference? element) => store.SetPositionerElement(element);

    // MBR-STA-04 (MenuPositioner.tsx:218-227), design point 3 (b) of M5 track 8 (settled by the orchestrator 2026-11-11):
    // Base UI's Positioner tells the tree of the menu's open state when it mounts and on each change while it is mounted,
    // so a parent menubar or context menu hears a menu only while its positioner is rendered, and a menu open at its first
    // render is heard once the positioner registers (design point 2 (ii)), as it is created (issue 540, 2026-12-20).
    /// <inheritdoc />
    public override void SetPositionerRegistered(bool registered)
    {
        if (registered == positionerRegistered)
        {
            return;
        }

        positionerRegistered = registered;
        if (registered)
        {
            store.State.Parent.Context?.OnMenuOpenChange(this, store.State.Popup.EffectiveOpen, store.State.OpenChangeReason ?? EventReason.None);
        }
    }

    /// <inheritdoc />
    public override void MirrorStatus(TransitionStatus? status)
    {
        TransitionStatus? before = store.State.Popup.TransitionStatus;
        store.MirrorStatus(status);
        if (before == TransitionStatus.Starting && status is null)
        {
            foreach (MenuRootContext child in children.ToArray())
            {
                child.ParentStarted();
            }
        }
    }

    /// <inheritdoc />
    public override Task CompleteTransitionAsync(bool opened)
    {
        if (opened)
        {
            store.ClearSeededInstantType();
        }

        return store.CompleteTransitionAsync(opened);
    }

    /// <inheritdoc />
    public override Task CompleteOpensBeforeAttachAsync(int shownRevision, int attachRevision) => store.CompleteOpensBeforeAttachAsync(shownRevision, attachRevision);

    /// <inheritdoc />
    public override void SetListElementId(string? id) => store.SetListElementId(id);

    /// <inheritdoc />
    public override void SetAdaptiveOrigin(bool adaptiveOrigin) => store.SetAdaptiveOrigin(adaptiveOrigin);

    /// <inheritdoc />
    public override void CompleteTriggerChange() => store.CompleteTriggerChange();

    /// <inheritdoc />
    public override void ClearTriggerChangeWhenClosed() => store.ClearTriggerChangeWhenClosed();

    /// <inheritdoc />
    public override void NotifyListeners() => store.NotifyAll();

    /// <inheritdoc />
    public override ElementReference? TriggerElement(string? triggerId) => store.Triggers.GetById(triggerId)?.Element;

    /// <inheritdoc />
    public override IDisposable RegisterChild(MenuRootContext child)
    {
        children.Add(child);
        return new ChildRegistration(children, child);
    }

    /// <summary>Releases the context's observations of its store.</summary>
    public void Release()
    {
        openObservation.Dispose();
        parentObservation.Dispose();
    }

    /// <inheritdoc />
    private protected override void OnSiblingOpened(MenuRootContext opened)
    {
        foreach (MenuRootContext child in children.ToArray())
        {
            if (!ReferenceEquals(child, opened) && child.State.Open)
            {
                Run(child.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.SiblingOpen)));
            }
        }
    }

    /// <inheritdoc />
    private protected override void OnParentStarted()
    {
        if (!store.State.Popup.PopupElementKnown)
        {
            store.ClearSeededInstantType();
        }
    }

    private static void CollectOpen(MenuRootContext menu, List<MenuRootContext> tree)
    {
        if (menu.State.Open)
        {
            tree.Add(menu);
        }

        foreach (MenuRootContext child in menu.ChildMenus)
        {
            CollectOpen(child, tree);
        }
    }

    private void OnOpenChanged(bool open)
    {
        // MenuPositioner.tsx:166: the child cascade's `lastOpenChangeReason ?? sibling-open`; a menubar or context menu
        // parent hears the stored reason as it is (MenuPositioner.tsx:218-227), an absent one as `none`.
        EventReason? lastReason = store.State.OpenChangeReason;
        EventReason reason = lastReason ?? EventReason.SiblingOpen;
        MenuParent parent = store.State.Parent;
        if (open)
        {
            if (parent is { Kind: MenuParentKind.Menu, Menu: { } menu })
            {
                menu.ChildOpened(this);
            }
        }
        else
        {
            store.ClearSeededInstantType();
            foreach (MenuRootContext child in children.ToArray())
            {
                if (child.State.Open && child.ClosingWithTree == 0)
                {
                    Run(child.RequestOpenAsync(false, new OpenChangeEventDetails(reason)));
                }
            }
        }

        if (positionerRegistered)
        {
            parent.Context?.OnMenuOpenChange(this, open, lastReason ?? EventReason.None);
        }
    }

    private void Run(Task<bool> request)
    {
        if (!request.IsCompleted)
        {
            _ = request.ContinueWith(
                t => DispatchException?.Invoke(t.Exception!.GetBaseException()) ?? Task.CompletedTask,
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted,
                TaskScheduler.Default);
        }
        else if (request.IsFaulted && DispatchException is { } dispatch)
        {
            _ = dispatch(request.Exception!.GetBaseException());
        }
    }

    private sealed class ChildRegistration(List<MenuRootContext> children, MenuRootContext child) : IDisposable
    {
        /// <inheritdoc />
        public void Dispose() => children.Remove(child);
    }

    private sealed class Subscription(MenuStore<TPayload> store, Action changed) : MenuSubscription
    {
        private readonly SelectorSubscription<MenuStoreState<TPayload>> inner = new(store, changed);

        /// <inheritdoc />
        public override void Dispose() => inner.Dispose();

        /// <inheritdoc />
        public override MenuSelection<TValue> Select<TValue>(Func<IMenuState, TValue> selector) => new Selection<TValue>(inner.Select<TValue>(selector));

        /// <inheritdoc />
        public override MenuSelection<TArg, TValue> Select<TArg, TValue>(Func<IMenuState, TArg, TValue> selector, TArg arg) => new ArgSelection<TArg, TValue>(inner.Select<TArg, TValue>(selector, arg));
    }

    private sealed class Selection<TValue>(StoreSelection<MenuStoreState<TPayload>, TValue> inner) : MenuSelection<TValue>
    {
        /// <inheritdoc />
        public override TValue Value => inner.Value;
    }

    private sealed class ArgSelection<TArg, TValue>(StoreSelection<MenuStoreState<TPayload>, TArg, TValue> inner) : MenuSelection<TArg, TValue>
    {
        /// <inheritdoc />
        public override TValue Value => inner.Value;

        /// <inheritdoc />
        public override TArg Arg { get => inner.Arg; set => inner.Arg = value; }
    }
}
