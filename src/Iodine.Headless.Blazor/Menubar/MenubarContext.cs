using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

// MBR §3.1, §4 (menubar/MenubarContext.ts:19-30, Menubar.tsx:46-128), M5 track 8: the bar's values as Menu's parent
// context (decision 12 of the M5 plan; ADR 08 Amendments 2026-11-03 (3)), cascaded fixed with a subscription (ADR 16
// rule 9).
// - The flag (MBR-STA-02, STA-03; Menubar.tsx:102-118): a bar menu's open sets it; its close clears it unless the reason
//   is `sibling-open` or `list-navigation`. Only a menu whose parent is the bar reports, so submenus never touch it.
// - The sibling close (MenuPositioner.tsx:134-154): on an open, every other bar menu the bar heard open is asked to close
//   with `sibling-open` and no event; a consumer's veto leaves two open.
// - Issue 239 (chosen by the user 2026-11-28): the flag has subscribers of its own. It changes only the triggers'
//   interactions options, so the bar's menus and the value subscribers do not hear it.
// - The cut-out is the bar's own element, by its id (Base UI's `contentElement`); the relay target is the bar's element.
//   No backdrop is kept: a consumer Backdrop finds a context menu past the bar with `MenuParent.Find`.
// It is also the bar's floating node: a detached Root held by a bar trigger names its session as its parent.
/// <summary>The values of a menubar that its menus read as their parent.</summary>
internal sealed class MenubarContext : IMenuParentContext, IFloatingNodeContext
{
    // ADR 16 (the listener lists' follow-up, 2026-12-04): one or two subscriptions per bar menu (its root's and its
    // triggers'), removed in O(1) amortized.
    private readonly ListenerList<Action> listeners = new();
    private readonly ListenerList<Action> flagListeners = new();
    private readonly List<MenuRootContext> openMenus = [];
    private readonly Action flagChanged;
    private readonly Func<Exception, Task> dispatchException;

    /// <summary>Initializes a new instance of the <see cref="MenubarContext"/> class.</summary>
    /// <param name="flagChanged">Called after <see cref="HasSubmenuOpen"/> changed, after the flag's subscribers.</param>
    /// <param name="dispatchException">Reports an exception of a sibling's close request to the renderer.</param>
    public MenubarContext(Action flagChanged, Func<Exception, Task> dispatchException)
    {
        this.flagChanged = flagChanged;
        this.dispatchException = dispatchException;
    }

    /// <inheritdoc />
    public MenuParentKind Kind => MenuParentKind.Menubar;

    /// <inheritdoc />
    public IMenuParentContext? Enclosing { get; set; }

    /// <inheritdoc />
    public bool Modal { get; private set; } = true;

    /// <inheritdoc />
    public bool Disabled { get; private set; }

    /// <inheritdoc />
    public string? RootId { get; private set; }

    /// <inheritdoc />
    public Orientation Orientation { get; private set; } = Orientation.Horizontal;

    /// <inheritdoc />
    public bool HasSubmenuOpen { get; private set; }

    /// <inheritdoc />
    public string? CutoutElementId => RootId;

    /// <inheritdoc />
    public ElementReference? RelayTarget { get; private set; }

    /// <inheritdoc />
    public bool KeepOpenOnCrossOrientationKey => false;

    /// <inheritdoc />
    public int OutsidePressGrace => 0;

    /// <inheritdoc />
    public string? SessionToken { get; init; }

    /// <inheritdoc />
    public bool IsNotifying { get; private set; }

    // A deterministic measure of the two listener lists' bookkeeping (the values' subscribers and the flag's, one or two per
    // bar menu), which MenubarListenerTests reads instead of a wall time (the StoreScalingTests precedent, ADR 05 Amendments
    // 2026-12-01).
    /// <summary>Gets the number of list slots the listener lists' bookkeeping has touched since the context was created.</summary>
    /// <value>One per subscription, lookup or unsubscription, plus every slot a scan for a listener, a compaction or a re-indexing passes over.</value>
    internal long ListenerSlots => listeners.TouchedSlots + flagListeners.TouchedSlots;

    // MBR-EDGE-01 (menubar/MenubarContext.ts:24-30): the required read throws Base UI's message in the port's form. Menu's
    // parts read the context optionally and never call it.
    /// <summary>Returns the nearest menubar context, or throws when there is none.</summary>
    /// <param name="parent">The cascaded parent context, or <see langword="null"/>.</param>
    /// <returns>The menubar context.</returns>
    /// <exception cref="InvalidOperationException"><paramref name="parent"/> is not a menubar's context.</exception>
    public static MenubarContext Require(IMenuParentContext? parent) =>
        parent as MenubarContext ?? throw new InvalidOperationException(
            "Iodine: The `Menubar` context is missing. Menubar parts must be placed within `<Menubar>`.");

    /// <summary>Writes the bar's values from its parameters, notifying the subscribers when one changed.</summary>
    /// <param name="modal">The bar's <c>Modal</c>.</param>
    /// <param name="disabled">The bar's <c>Disabled</c>.</param>
    /// <param name="orientation">The bar's <c>Orientation</c>.</param>
    /// <param name="rootId">The bar's resolved id.</param>
    /// <returns><see langword="true"/> if a value changed.</returns>
    public bool SetValues(bool modal, bool disabled, Orientation orientation, string? rootId)
    {
        if (Modal == modal && Disabled == disabled && Orientation == orientation && string.Equals(RootId, rootId, StringComparison.Ordinal))
        {
            return false;
        }

        Modal = modal;
        Disabled = disabled;
        Orientation = orientation;
        RootId = rootId;
        NotifyValues();
        return true;
    }

    /// <summary>Writes the bar's element, notifying the subscribers when it changed.</summary>
    /// <param name="element">The bar's element, or <see langword="null"/>.</param>
    public void SetElement(ElementReference? element)
    {
        if (RelayTarget?.Id == element?.Id)
        {
            return;
        }

        RelayTarget = element;
        NotifyValues();
    }

    /// <inheritdoc />
    public void SetBackdropElement(ElementReference? element)
    {
    }

    /// <inheritdoc />
    public void SetInternalBackdropElement(ElementReference? element)
    {
    }

    /// <inheritdoc />
    public void OnMenuOpenChange(MenuRootContext menu, bool open, EventReason reason)
    {
        if (open)
        {
            if (!openMenus.Contains(menu))
            {
                openMenus.Add(menu);
            }

            SetFlag(menu, true);
            foreach (MenuRootContext other in openMenus.ToArray())
            {
                if (!ReferenceEquals(other, menu))
                {
                    _ = CloseSiblingAsync(other);
                }
            }
        }
        else
        {
            openMenus.Remove(menu);

            // Menubar.tsx:112-117 (MBR-STA-03): any other reason, an absent one (reported as `none`) included, leaves menu mode.
            if (reason is not (EventReason.SiblingOpen or EventReason.ListNavigation))
            {
                SetFlag(menu, false);
            }
        }
    }

    /// <inheritdoc />
    public IDisposable Subscribe(Action changed)
    {
        listeners.Add(changed);
        return new Subscription(listeners, changed);
    }

    /// <inheritdoc />
    public IDisposable SubscribeToFlag(Action changed)
    {
        flagListeners.Add(changed);
        return new Subscription(flagListeners, changed);
    }

    private void SetFlag(MenuRootContext menu, bool value)
    {
        if (HasSubmenuOpen == value)
        {
            return;
        }

        // The triggers hear the flag before the bar renders it, so their hover and focus options are on their way before
        // `data-has-submenu-open` shows (Base UI commits both together).
        HasSubmenuOpen = value;
        Notify(flagListeners);

        // The flag flips inside a listener of the menu's commit, and the bar's render can run at once and re-render the
        // menu's parts through its child content. The menu's own listeners hear the commit first, so its session sends the
        // commit before its popup sends what it read from it (Base UI commits them in one batch). The bar's other menus
        // did not change and are not notified.
        menu.NotifyListeners();
        flagChanged();
    }

    private async Task CloseSiblingAsync(MenuRootContext menu)
    {
        try
        {
            await menu.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.SiblingOpen));
        }
        catch (Exception exception)
        {
            await dispatchException(exception);
        }
    }

    // DP 10-426b (chosen by the user 2026-11-30, issue 426): the subscribers, the menus' stores among them, hear the change
    // while the bar reports it is notifying, so a trigger can tell a render its store requests for the bar's change.
    private void NotifyValues()
    {
        bool outer = IsNotifying;
        IsNotifying = true;
        try
        {
            Notify(listeners);
        }
        finally
        {
            IsNotifying = outer;
        }
    }

    // The pass runs a copy of the list: a subscriber added during it waits for the next change, and one removed during it
    // still runs.
    private static void Notify(ListenerList<Action> subscribers)
    {
        foreach (Action listener in subscribers.ToArray())
        {
            listener();
        }
    }

    private sealed class Subscription(ListenerList<Action> listeners, Action listener) : IDisposable
    {
        /// <inheritdoc />
        public void Dispose() => listeners.Remove(listener);
    }
}
