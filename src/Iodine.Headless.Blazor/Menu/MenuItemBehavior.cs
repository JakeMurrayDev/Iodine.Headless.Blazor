using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// useMenuItem.ts:11 and MenuSubmenuTrigger.tsx:152 (`itemMetadata.type`): which item a behaviour serves.
/// <summary>Specifies the kind of a menu item.</summary>
internal enum MenuItemKind
{
    /// <summary>A <c>MenuItem</c>.</summary>
    Item,

    /// <summary>A <c>MenuLinkItem</c>, rendered as an anchor.</summary>
    LinkItem,

    /// <summary>A <c>MenuCheckboxItem</c>.</summary>
    CheckboxItem,

    /// <summary>A <c>MenuRadioItem</c>.</summary>
    RadioItem,

    /// <summary>A <c>MenuSubmenuTrigger</c>, an item of its parent's list.</summary>
    SubmenuTrigger,
}

// MNU §3.9-§3.13 (menu/item/useMenuItem.ts, useMenuItemCommonProps.ts): the parameters an item hands its behaviour.
/// <summary>Holds the parameters of a menu item, as its behavior applies them.</summary>
/// <param name="Disabled">The item's <c>Disabled</c>.</param>
/// <param name="Label">The item's <c>Label</c>, the typeahead text.</param>
/// <param name="NativeButton">The item's <c>NativeButton</c>.</param>
/// <param name="CloseOnClick">The item's <c>CloseOnClick</c>.</param>
internal readonly record struct MenuItemParameters(bool Disabled, string? Label, bool NativeButton, bool CloseOnClick);

// Base UI's useMenuItem and useMenuItemCommonProps as one internal behaviour, composed by every item part and by ContextMenu's
// item shells (track 7):
// - a composite item of the menu's list (track 1's CompositeItemBehavior; SetRegistration(..., focusableWhenDisabled: true,
//   label: Label)); C# renders tabindex="-1" and no data-highlighted (ADR 04 Amendments 2026-11-03 (2), chosen by the
//   user); Highlighted is the mirror, a mirrored field of each item's state record;
// - ButtonBehavior in composite mode (Enter and Space; a typed Space is prevented and skipped, button.ts:516-523), native
//   only with NativeButton, focusable when disabled; a LinkItem's button is never native (MenuLinkItem.tsx:41-44);
// - activation: a C# onclick per item (plan §Settled; the Popover and Dialog Close precedent) runs the consumer's handler
//   (PreventBaseUIHandler() keeps the menu open), the part's toggle (a checkbox or radio item's) and, with CloseOnClick, the
//   tree's `item-press` close (MenuRootContext.CloseTreeAsync). It does not fire inside a shadow-root container (ADR 04
//   Amendments 2026-10-29, issue 146), a documented deviation.
/// <summary>The behavior of a menu item: its registration in the list, its button and its activation.</summary>
internal sealed class MenuItemBehavior : IDisposable
{
    private readonly string familyName;
    private readonly string partName;
    private readonly IJSRuntime jsRuntime;
    private readonly ILogger logger;
    private readonly ButtonDevelopmentLog developmentLog;
    private readonly PartIdGenerator idGenerator;
    private readonly Action requestRender;
    private readonly Func<Exception, Task> dispatchException;
    private readonly EventCallback onClick;
    private readonly bool linkItem;
    private ButtonBehavior? button;
    private EventCallback onKeyDown;
    private EventCallback onKeyUp;
    private AttributeValue consumerClick;
    private CompositeItemBehavior? item;
    private MenuRootContext? root;
    private MenuSubscription? rootSubscription;
    private MenuSelection<bool>? rootDisabled;
    private MenuItemParameters parameters;
    private string? id;
    private IReadOnlyDictionary<string, object>? attributes;
    private MenuFilterItemSlot? filterSlot;

    /// <summary>Initializes a new instance of the <see cref="MenuItemBehavior"/> class.</summary>
    /// <param name="familyName">The item's family, such as <c>Menu</c>.</param>
    /// <param name="kind">The item's kind.</param>
    /// <param name="jsRuntime">The runtime the twins import their modules through.</param>
    /// <param name="logger">The part's logger.</param>
    /// <param name="developmentLog">The button mechanism's development log.</param>
    /// <param name="idGenerator">The scoped id generator.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    /// <param name="dispatchException">Routes an exception to the part.</param>
    /// <param name="onClick">The part's own <c>onclick</c> handler, which calls <see cref="HandleClickAsync"/>.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler, which calls <see cref="HandleKeyDownAsync"/>.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler, which calls <see cref="HandleKeyUpAsync"/>.</param>
    public MenuItemBehavior(
        string familyName,
        MenuItemKind kind,
        IJSRuntime jsRuntime,
        ILogger logger,
        ButtonDevelopmentLog developmentLog,
        PartIdGenerator idGenerator,
        Action requestRender,
        Func<Exception, Task> dispatchException,
        EventCallback onClick,
        EventCallback onKeyDown,
        EventCallback onKeyUp)
    {
        this.familyName = familyName;
        this.jsRuntime = jsRuntime;
        this.logger = logger;
        this.developmentLog = developmentLog;
        this.idGenerator = idGenerator;
        this.requestRender = requestRender;
        this.dispatchException = dispatchException;
        this.onClick = onClick;
        this.onKeyDown = onKeyDown;
        this.onKeyUp = onKeyUp;
        partName = familyName + kind switch
        {
            MenuItemKind.LinkItem => "LinkItem",
            MenuItemKind.CheckboxItem => "CheckboxItem",
            MenuItemKind.RadioItem => "RadioItem",
            MenuItemKind.SubmenuTrigger => "SubmenuTrigger",
            _ => "Item",
        };

        // MNU-API-40 (MenuLinkItem.tsx:41-44): a link item's button is composite and never native, so Space activates it.
        linkItem = kind == MenuItemKind.LinkItem;
        if (DevelopmentWarnings.IsEnabled)
        {
            button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp);
        }
    }

    /// <summary>Gets or sets the work an activation runs before the close, such as a checkbox item's toggle.</summary>
    /// <value>A function of the click's snapshot, or <see langword="null"/>.</value>
    public Func<EventSnapshot, Task>? Activated { get; set; }

    /// <summary>Gets the root's context.</summary>
    public MenuRootContext Context => root!;

    /// <summary>Gets a value indicating whether the item ignores user interaction: its own <c>Disabled</c>, or its root's.</summary>
    public bool Disabled => parameters.Disabled || (rootDisabled?.Value ?? false);

    /// <summary>Gets a value indicating whether the item is highlighted, the list handle's mirror.</summary>
    public bool Highlighted => item?.Highlighted ?? false;

    // MNU-STA-24 (M5 track 12): the enclosing group's filter context, set by the part before Subscribe.
    /// <summary>Gets or sets the enclosing group's filter context, which counts the item as a member, or <see langword="null"/>.</summary>
    public MenuFilterGroupContext? FilterGroup { get; set; }

    // MNU-STA-15 (M5 track 12): in a filterable menu, an item the query filters out renders nothing and leaves the list.
    /// <summary>Gets a value indicating whether the menu's filter hides the item, so that its part renders nothing.</summary>
    public bool FilteredOut => filterSlot is { FilteredOut: true };

    /// <summary>Gets a task that completes when the item's handles are attached.</summary>
    public Task TwinsAttached => button?.TwinAttached ?? Task.CompletedTask;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeydown</c> handler.</summary>
    public bool HasConsumerKeyDown => button?.HasConsumerKeyDown ?? false;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeyup</c> handler.</summary>
    public bool HasConsumerKeyUp => button?.HasConsumerKeyUp ?? false;

    /// <summary>Attaches the handles after the render.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The item's element.</param>
    /// <param name="id">The id the item rendered.</param>
    /// <returns>A task that completes when the handles have their options.</returns>
    public Task OnAfterRenderAsync(bool enabled, ElementReference? element, string? id)
    {
        filterSlot?.Flush();
        Task itemSync = item!.AfterRenderAsync(element);
        if (button is not null)
        {
            button.Disabled = Disabled;
            Task buttonTask = button.AfterRenderAsync(enabled, element, id, composite: true);
            if (!buttonTask.IsCompletedSuccessfully || !itemSync.IsCompletedSuccessfully)
            {
                return AwaitAfterRenderAsync(buttonTask, itemSync);
            }

            return Task.CompletedTask;
        }

        return itemSync;
    }

    /// <inheritdoc />
    public void Dispose()
    {
        filterSlot?.Dispose();
        root?.Items.Remove(this);
        rootSubscription?.Dispose();
        button?.Dispose();
        item?.Dispose();
    }

    /// <summary>Checks the part's placement, once.</summary>
    /// <param name="root">The enclosing root's context, or <see langword="null"/>.</param>
    /// <param name="list">The enclosing list's composite root, or <see langword="null"/>.</param>
    /// <exception cref="InvalidOperationException">The part is outside a root.</exception>
    public void Subscribe(MenuRootContext? root, CompositeRootContext? list)
    {
        // MNU-EDGE-03: the Root context error, before the composite item's own.
        this.root = MenuRootContext.Require(root, familyName);
        item = new CompositeItemBehavior(list, partName, onKeyDown, requestRender);
        if (this.root.Filter is { } filter)
        {
            filterSlot = new MenuFilterItemSlot(filter, OnFilterChanged, FilterGroup);
        }

        // MenuItem.tsx:32-37, MenuCheckboxItem.tsx:41-46, MenuRadioItem.tsx:47-49: the root's disabled state disables an item
        // too, and follows it. A LinkItem has no disabled state.
        if (!linkItem)
        {
            rootSubscription = this.root.Subscribe(OnRootChanged);
            rootDisabled = rootSubscription.Select(MenuSelectors.Disabled);
        }
    }

    /// <summary>Sets the part's key handlers lazily once a consumer supplies <c>onkeydown</c> or <c>onkeyup</c>.</summary>
    /// <param name="keyDown">The part's <c>onkeydown</c> handler.</param>
    /// <param name="keyUp">The part's <c>onkeyup</c> handler.</param>
    public void SetKeyHandlers(EventCallback keyDown, EventCallback keyUp)
    {
        onKeyDown = keyDown;
        onKeyUp = keyUp;
        button?.SetKeyHandlers(keyDown, keyUp);
        if (item is not null)
        {
            item.SetKeyDownHandler(keyDown);
            item.SetConsumerAttributes(attributes);
        }
    }

    /// <summary>Applies the item's parameters and its registration.</summary>
    /// <param name="id">The item's id.</param>
    /// <param name="parameters">The item's parameters.</param>
    /// <param name="attributes">The consumer's attributes.</param>
    /// <param name="children">The part's <c>ChildContent</c>, else its <c>Render</c> fragment, whose text stands in for a filtered-out item's.</param>
    public void Apply(string? id, in MenuItemParameters parameters, IReadOnlyDictionary<string, object>? attributes, RenderFragment? children = null)
    {
        this.parameters = parameters;
        this.id = id;
        this.attributes = attributes;
        filterSlot?.ApplyChildren(children);
        filterSlot?.Apply(parameters.Label, id);
        Register();
    }

    /// <summary>Follows a disabled state that reached the item without a parameter set, such as its group's.</summary>
    /// <param name="disabled">The item's own disabled state, or its group's.</param>
    public void FollowDisabled(bool disabled)
    {
        if (parameters.Disabled != disabled)
        {
            parameters = parameters with { Disabled = disabled };
            Register();
        }
    }

    /// <summary>Adds the item's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="id">The item's id.</param>
    public void AddAttributes(AttributeList attributes, string? id)
    {
        // The button mechanism writes role="button" on a non-native element; the item's role is written after it, as
        // useMenuItem's props are merged over useButton's.
        attributes.Set("onclick", onClick);
        if (button is not null)
        {
            button.AddAttributes(attributes, id, composite: true);
        }
        else
        {
            ButtonAttributeWriter.Write(attributes, !linkItem && parameters.NativeButton, Disabled, focusableWhenDisabled: true, composite: true);
        }

        attributes.Set("role", "menuitem");
        item!.AddAttributes(attributes);
    }

    /// <summary>Determines whether the part forwards a consumer handler of the given event.</summary>
    /// <param name="eventName">The event's attribute name, such as <c>onclick</c>.</param>
    /// <returns><see langword="false"/> for a handler the item runs from its own: the consumer's <c>onclick</c>, always.</returns>
    public bool ForwardsConsumerHandler(string eventName) =>
        !string.Equals(eventName, "onclick", StringComparison.Ordinal)
        && (button is not null ? button.ForwardsConsumerHandler(eventName) : ButtonBehavior.ForwardsWhenDelegated(eventName, Disabled))
        && item!.ForwardsConsumerHandler(eventName);

    // MNU-PTR-15, MNU-DIS-07 (the Menu audit's F1, 2026-12-01): Base UI's events are serial and its `item-press` close is
    // synchronous (useMenuItemCommonProps.ts:103), and the closed Positioner is inert (MenuPositioner.tsx:261), so no click
    // after an item press reaches an item of the tree. On Server a second click (a double click, a second Enter) the browser
    // sent before C#'s close landed reaches the still-mounted item. Each activation therefore runs after the part's work of
    // the one before it in the tree (its toggle and close; since ADR 05 Amendments 2026-12-01 these complete at their commit,
    // the rest of the Root's OnOpenChange or a toggle's callback observed, not awaited), and does nothing, the
    // consumer's handler included (declined by ForwardsConsumerHandler, run here), once its item is disabled or its menu no
    // longer open. The consumer's handler is called, not awaited: mergeProps never awaits it and only its synchronous part
    // vetoes (ADR 04 §3), so an `onclick` awaiting a dialog neither holds the close nor the tree (the review of 2026-12-01);
    // a fault of its asynchronous part reaches the part's exception dispatch.
    /// <summary>Handles the item's <c>click</c>: the consumer's handler, the activation work and the tree's close.</summary>
    /// <param name="args">The click.</param>
    /// <returns>A task that completes when the activation has run.</returns>
    public Task HandleClickAsync(MouseEventArgs args)
    {
        if (Disabled)
        {
            return Task.CompletedTask;
        }

        MenuRootContext tree = root!.TreeRoot;
        Task activation = ActivateAfterAsync(tree.ItemActivation, args);
        tree.ItemActivation = activation;
        return activation;
    }

    /// <summary>Handles the item's <c>keydown</c>.</summary>
    /// <param name="args">The key.</param>
    /// <returns>A task that completes when the key has run.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs args) =>
        button is not null && MenuKeys.IsButtonKey(args.Key) ? button.HandleKeyDownAsync(args) : item!.HandleKeyDownAsync(args);

    /// <summary>Handles the item's <c>keyup</c>.</summary>
    /// <param name="args">The key.</param>
    /// <returns>A task that completes when the key has run.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs args) => button?.HandleKeyUpAsync(args) ?? Task.CompletedTask;

    private static async Task AwaitAfterRenderAsync(Task buttonTask, Task itemSync)
    {
        await buttonTask;
        await itemSync;
    }

    private async Task ActivateAfterAsync(Task previous, MouseEventArgs args)
    {
        if (!previous.IsCompleted)
        {
            // The earlier activation's fault is its own click's; this one only waits for it to end. WhenAny never throws,
            // and the plain await resumes on the renderer's context, where ItemActivation is read and written.
            await Task.WhenAny(previous);
        }

        if (Disabled || !root!.State.Open)
        {
            return;
        }

        // The consumer's `onclick`, ahead of the part's work as the render pipeline's chain runs it (RND-EVT-02); the veto its
        // synchronous part sets (PreventBaseUIHandler()) keeps the menu open.
        Task consumer = button is not null
            ? button.HandleClickAsync(args)
            : (consumerClick.IsHandler ? consumerClick.InvokeAsync(args) : Task.CompletedTask);
        if (consumer.IsFaulted)
        {
            await consumer;
        }
        else if (!consumer.IsCompleted)
        {
            _ = ObserveConsumerAsync(consumer);
        }

        if (args.PartHandlerPrevented())
        {
            return;
        }

        EventSnapshot snapshot = EventSnapshot.FromEventArgs(args);
        if (Activated is { } activated)
        {
            await activated(snapshot);
        }

        // useMenuItemCommonProps.ts:100-106: the tree's `close` with `item-press` (plan §Settled: C# store work).
        if (parameters.CloseOnClick)
        {
            await root!.CloseTreeAsync(EventReason.ItemPress, snapshot);
        }
    }

    // The asynchronous part of the consumer's `onclick`, which nothing waits for: its fault goes to the part, as the renderer
    // would report it.
    private async Task ObserveConsumerAsync(Task consumer)
    {
        try
        {
            await consumer;
        }
        catch (Exception exception) when (!consumer.IsCanceled)
        {
            await dispatchException(exception);
        }
    }

    // useMenuItem.ts:29-35: focusable when disabled, composite (Space activates on keydown), native only on request.
    private void Register()
    {
        // MNU-STA-15: a filtered-out item leaves the composite list and the menu's item ids until it matches again.
        if (FilteredOut)
        {
            item!.Dispose();
            root!.Items.Remove(this);
            return;
        }

        bool disabled = Disabled;
        bool native = !linkItem && parameters.NativeButton;
        if (button is null && (DevelopmentWarnings.IsEnabled || ButtonBehavior.HasConsumerKeyHandlers(attributes)))
        {
            button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp);
        }

        item!.SetRegistration(id, attributes, disabled, focusableWhenDisabled: true, label: parameters.Label, delegateButton: button is null, buttonNative: native, closesOnClick: parameters.CloseOnClick, ownButton: button is not null);
        item.SetConsumerAttributes(attributes);
        if (id is not null)
        {
            root!.Items.Set(this, id);
        }

        if (button is not null)
        {
            button.Native = native;
            button.Disabled = disabled;
            button.FocusableWhenDisabled = true;
            button.SetConsumerAttributes(attributes);
        }
        else
        {
            consumerClick = ButtonBehavior.FindConsumerClick(attributes);
        }
    }

    private void OnRootChanged()
    {
        Register();
        requestRender();
    }

    private void OnFilterChanged()
    {
        Register();
        requestRender();
    }
}
