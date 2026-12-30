using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;

namespace Iodine.Headless.Blazor;

// combobox/list/ComboboxList.tsx (CMB §3.19, STR-05, STR-06): tabindex="-1", id = the floating id, role listbox or grid,
// aria-multiselectable, aria-readonly (not grid), data-empty. The `composite` floating list handle (the registry, the items'
// listeners by delegation, the highlight's writes), attached after PopupPortalContext.WhenMoved (M4 track 1's design point
// 3). Without Items the module reports the rendered order, which the store joins to the items' values. Its `combobox`
// handle: the items' pointerdown/mousedown default, the drag-select release, the scroll reset (CMB-PTR-03..05, PTR-12).
/// <summary>The behavior of a combobox-family list.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxListBehavior<TValue> : IAsyncDisposable
{
    private readonly ComboboxPartServices services;

    private readonly CompositeRootBehavior composite;

    private readonly Action onOpenChanged;

    private ComboboxStore<TValue>? store;

    private PopupPortalContext? portal;

    private ComboboxTwin? twin;

    private readonly ComboboxHandleSync<ComboboxTwin, ComboboxOptions> sync = new();

    private RenderFragment? cascadedContent;

    private RenderFragment? cascade;

    private string? id;

    private SelectorSubscription<ComboboxStoreState>? openSubscription;

    private ElementReference? lastElement;

    // The membership revision of the list's last render (the store's ItemsRenderPending).
    private int renderedMembership = -1;

    // Whether a render of the list has reached the page.
    private bool rendered;

    private ReceivedDataReader? data;

    private bool readsData;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="ComboboxListBehavior{TValue}"/> class.</summary>
    /// <param name="services">The part's services.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler.</param>
    public ComboboxListBehavior(ComboboxPartServices services, EventCallback onKeyDown)
    {
        this.services = services;
        composite = new CompositeRootBehavior(services.JSRuntime, services.Ids, services.RequestRender, services.DispatchException, onKeyDown);
        composite.ItemsChanged += OnItemsChanged;
        onOpenChanged = () => _ = Observe(SyncTwinAsync(lastElement));
    }

    /// <summary>Gets the root's store.</summary>
    public ComboboxStore<TValue> Store => store ?? throw new InvalidOperationException($"Iodine: `{services.Family}List` is used before its first render.");

    /// <summary>Gets the composite context the items register in.</summary>
    public CompositeRootContext Composite => composite.Context;

    /// <summary>Gets a value indicating whether the filtered list is empty.</summary>
    public bool Empty => Store.State.FilteredCount == 0;

    /// <summary>Gets the id the list renders.</summary>
    public string? Id => id;

    /// <summary>Gets a task that completes once the list's handles have attached.</summary>
    public Task TwinAttached => composite.TwinAttached;

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        openSubscription?.Dispose();
        data?.Dispose();
        composite.ItemsChanged -= OnItemsChanged;
        store?.ClearRenderedList(composite);
        store?.UnregisterListPart(this);
        composite.Dispose();
        if (store is not null && id is not null)
        {
            string own = id;
            store.SetElementIds(ids => ids.List == own ? ids with { List = null } : ids);
        }

        if (twin is not null)
        {
            await twin.DisposeAsync();
        }
    }

    /// <summary>Reads the root and the portal and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="portalContext">The cascaded portal context, or <see langword="null"/>.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, PopupPortalContext? portalContext, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        ComboboxStore<TValue> cascadedRoot = ComboboxParts.RequireRoot<TValue>(cascaded, services.Family, "List");
        if (store is not null && !ReferenceEquals(store, cascadedRoot))
        {
            store.UnregisterListPart(this);
        }

        store = cascadedRoot;
        store.RegisterListPart(this);
        portal = portalContext;
        SelectorSubscription<ComboboxStoreState> subscription = subscribe(store);

        // Decision 11 (CMB-API-55, EDGE-10): the membership, not the query, renders the list's items.
        subscription.Select(ComboboxStoreState.Membership);
        subscription.Select(ComboboxStoreState.ListEmpty);
        subscription.Select(static state => state.SelectionMode);
        subscription.Select(static state => state.ReadOnly);
        subscription.Select(static state => state.Grid);

        data = new ReceivedDataReader(store.Data, services.RequestRender);

        // The open state, and an input that mounts or goes after the list did, reach the list's sync.Handle with no render of
        // the list (decision 11: its items render only on a membership change).
        openSubscription = new SelectorSubscription<ComboboxStoreState>(store, onOpenChanged);
        openSubscription.Select(ComboboxStoreState.Open);
        openSubscription.Select(ComboboxStoreState.InsidePopup);
        composite.SetList(store.ListNavigation, CompositeListRole.Floating);
        composite.ReportItems = !store.State.HasItems;
        twin = new ComboboxTwin(services.JSRuntime);
        ComboboxStore<TValue> root = store;
        twin.ItemLinkPressed += root.SetLinkPress;

        // ComboboxList.tsx:83-99: the list's own Enter clicks the highlighted item for the keydown, as the input's does.
        twin.SelectionEventReported += root.SetSelectionEvent;

        // CMB-EVT-11's rendered-label fallback reads this list's items' labels (audit F1, 2026-12-01).
        root.SetRenderedList(composite);
    }

    /// <summary>Applies the id the part renders (the consumer's, else the floating id), the consumer's attributes and the content.</summary>
    /// <param name="consumerAttributes">The consumer's attributes, for its <c>id</c>.</param>
    /// <param name="floatingNode">The nearest cascaded floating node, or <see langword="null"/>.</param>
    /// <param name="childContent">The part's <c>ChildContent</c>.</param>
    /// <param name="template">The part's template fragment, which renders <c>ItemContent</c> or <c>GroupContent</c>.</param>
    /// <param name="hasTemplate">Whether the consumer gave <c>ItemContent</c> or <c>GroupContent</c>.</param>
    /// <returns>The content the part renders: the template or the children, inside the list's cascade.</returns>
    public RenderFragment Apply(IReadOnlyDictionary<string, object>? consumerAttributes, IFloatingNodeContext? floatingNode, RenderFragment? childContent, RenderFragment template, bool hasTemplate)
    {
        ComboboxStore<TValue> root = Store;

        // CMB-DOM-08 (ComboboxList.tsx:94): the floating id, which the input's aria-controls names.
        string? consumerId = consumerAttributes is not null && consumerAttributes.TryGetValue("id", out object? supplied) ? supplied as string : null;
        id = consumerId ?? root.Lifecycle.FloatingId;
        string? own = id;
        root.SetElementIds(ids => ids with { List = own });
        composite.ReportItems = !root.State.HasItems;
        composite.SetConsumerAttributes(consumerAttributes);

        // CMB-STA-26's dated note: another popup's floating node between the root and the list (a Dialog's, a Popover's)
        // stands for Base UI's closest `[role="dialog"]`.
        root.ListInsideOtherPopup = floatingNode is not null && !ReferenceEquals(floatingNode, root);
        readsData = hasTemplate;
        return Cascade(hasTemplate ? template : childContent);
    }

    /// <summary>Adds the list's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes)
    {
        ComboboxStoreState state = Store.State;
        renderedMembership = state.MembershipRevision;
        data!.Rendered(readsData);

        // CMB-DOM-08, ARIA-08 (ComboboxList.tsx:94-111): no aria-orientation, aria-readonly only as a listbox.
        attributes.Set("tabindex", "-1");
        attributes.Set("id", id);
        attributes.Set("role", state.Grid ? "grid" : "listbox");
        if (state.SelectionMode == ComboboxSelectionMode.Multiple)
        {
            attributes.Set("aria-multiselectable", "true");
        }

        if (state.ReadOnly && !state.Grid)
        {
            attributes.Set("aria-readonly", "true");
        }

        composite.AddAttributes(attributes, id);
    }

    /// <summary>Determines whether the consumer's handler for an event renders on the element.</summary>
    /// <param name="eventName">The event's attribute name.</param>
    /// <returns><see langword="false"/> for a handler the part declines and runs itself.</returns>
    public bool ForwardsConsumerHandler(string eventName) => composite.ForwardsConsumerHandler(eventName);

    /// <summary>Wraps the list's content in the composite context the items read.</summary>
    /// <param name="content">The list's content.</param>
    /// <returns>The content inside the cascade, cached while the content is the same.</returns>
    public RenderFragment Cascade(RenderFragment? content)
    {
        if (cascade is null || !ReferenceEquals(cascadedContent, content))
        {
            cascadedContent = content;
            cascade = composite.Context.Cascade(content);
        }

        return cascade;
    }

    // The implicit Collection (ComboboxList.tsx:52-61): one template call per filtered item or group. Here rather than in the
    // part, so Autocomplete's List shell renders the same (review B1 of the final review). Every call writes into one region,
    // so the templates' keys are siblings and an item that survives a filter keeps its element and id, as under Base UI's
    // keyed map; a region per call matched the items by position, so a filter recreated every item and the list's registry
    // held only removed elements until its next update (M6 track 0, issue 261: a key typed meanwhile was lost on Server).
    /// <summary>Renders the group template once per filtered group, else the item template once per filtered item.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    /// <param name="itemContent">The part's <c>ItemContent</c>.</param>
    /// <param name="groupContent">The part's <c>GroupContent</c>.</param>
    public void BuildTemplate(RenderTreeBuilder builder, RenderFragment<ComboboxListItem<TValue>>? itemContent, RenderFragment<ComboboxItemGroup<TValue>>? groupContent)
    {
        ComboboxStore<TValue> root = Store;
        if (groupContent is not null && root.FilteredGroups is { } groups)
        {
            builder.OpenRegion(0);
            for (int i = 0; i < groups.Count; i++)
            {
                groupContent(groups[i])(builder);
            }

            builder.CloseRegion();
            return;
        }

        if (itemContent is not null)
        {
            IReadOnlyList<TValue> values = root.FilteredValues;
            builder.OpenRegion(1);
            for (int i = 0; i < values.Count; i++)
            {
                itemContent(new ComboboxListItem<TValue>(values[i], i))(builder);
            }

            builder.CloseRegion();
        }
    }

    /// <summary>Attaches the handles after the portal moved, and sends their changed options.</summary>
    /// <param name="element">The list's element.</param>
    /// <returns>A task that completes when the handles have their options.</returns>
    public async Task AfterRenderAsync(ElementReference? element)
    {
        if (disposed)
        {
            return;
        }

        // The render that carried these items is on the page (the store's ItemsRenderPending). The input's acknowledgement, which
        // runs the keys typed behind the text, waited for it, so the list sends its items first: those keys met the items of the
        // text before, and Enter took the first of them (the review of the release-readiness work, 2026-12-17). The first render's
        // items go with the attach, and the module holds the keys until then.
        int membership = renderedMembership;
        bool firstRender = !rendered;
        rendered = true;
        if (!composite.TwinAttached.IsCompleted)
        {
            if (firstRender)
            {
                Store.NoteListRendered(this, membership);
            }

            // A portaled part's sync.Handle attaches once the portal has moved its node (M4 track 1's design point 3): in place
            // the node is `display: none`, where every item is invisible.
            await PopupPortalContext.WhenMoved(portal);

            // Issue 149's class (design point 10-353a (a), chosen by the user 2026-11-25): on Server a close inside the move's
            // round trip disposes the list first; its handles would attach to the removed element.
            if (disposed)
            {
                return;
            }
        }

        Task compositeSync = composite.AfterRenderAsync(true, element, id);
        if (composite.TwinAttached.IsCompleted)
        {
            Store.NoteListRendered(this, membership);
        }
        else if (!firstRender)
        {
            _ = NoteOnceAttachedAsync(membership);
        }

        lastElement = element;
        Task twinSync = SyncTwinAsync(element);
        await Task.WhenAll(compositeSync, twinSync);
    }

    // A render whose items came while the attach was under way: they go to the list right behind it. An attach that fails reports
    // itself, and the input waits no longer than its bound.
    private async Task NoteOnceAttachedAsync(int membership)
    {
        await composite.TwinAttached;
        if (disposed)
        {
            return;
        }

        Task flush = composite.FlushAsync();
        Store.NoteListRendered(this, membership);
        try
        {
            await flush;
        }
        catch (Exception exception) when (!flush.IsCanceled)
        {
            await services.DispatchException(exception);
        }
    }

    private async Task SyncTwinAsync(ElementReference? element)
    {
        if (twin is null || element is not { } target)
        {
            return;
        }

        ComboboxStoreState state = Store.State;
        ComboboxOptions options = new()
        {
            Part = ComboboxTwin.ListPart,
            Inline = state.Inline,
            Disabled = state.Disabled,
            ReadOnly = state.ReadOnly,
            Virtualized = state.Virtualized,
            InsidePopup = state.InputInsidePopup,
            Open = state.Lifecycle.EffectiveOpen,
        };
        await sync.SyncAsync(twin, target, options);
    }

    // CMB-STA-25 (ComboboxItem.tsx:92-121): without Items the rendered items' values, in the reported order, are the registry
    // the selected index and the highlight read.
    private void OnItemsChanged()
    {
        if (store is null)
        {
            return;
        }

        store.SetRenderedValues(composite.OrderedItems);
    }

    private async Task Observe(Task task)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await services.DispatchException(exception);
        }
    }
}

// combobox/collection/ComboboxCollection.tsx (CMB §3.20, STR-06): maps the enclosing Group's items, else the root's filtered
// items, subscribed to the membership only (decision 11; CMB-API-55, EDGE-10: an unchanged membership renders no item).
/// <summary>The behavior of a combobox-family collection, and of a list's item template.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxCollectionBehavior<TValue> : IDisposable
{
    private readonly string family;

    private readonly Action requestRender;

    private ComboboxStore<TValue>? store;

    private ComboboxGroupContext<TValue>? group;

    private SelectorSubscription<ComboboxStoreState>? subscription;

    private ReceivedDataReader? data;

    /// <summary>Initializes a new instance of the <see cref="ComboboxCollectionBehavior{TValue}"/> class.</summary>
    /// <param name="family">The family whose parts the diagnostics name.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    public ComboboxCollectionBehavior(string family, Action requestRender)
    {
        this.family = family;
        this.requestRender = requestRender;
    }

    /// <summary>Gets the items the collection maps, or <see langword="null"/> for none.</summary>
    /// <remarks>A group without items maps nothing.</remarks>
    public IReadOnlyList<TValue>? Items => group is not null ? group.Items : store?.FilteredValues;

    /// <summary>Gets the root's filtered groups, for a list's group template.</summary>
    public IReadOnlyList<ComboboxItemGroup<TValue>>? Groups => store?.FilteredGroups;

    /// <inheritdoc />
    public void Dispose()
    {
        subscription?.Dispose();
        subscription = null;
        data?.Dispose();
    }

    /// <summary>Reads the root and the enclosing group and subscribes to the membership.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="groupContext">The cascaded group context, or <see langword="null"/>.</param>
    public void Subscribe(ComboboxStore? cascaded, ComboboxGroupContext<TValue>? groupContext)
    {
        store = ComboboxParts.RequireRoot<TValue>(cascaded, family, "Collection");
        group = groupContext;
        subscription = new SelectorSubscription<ComboboxStoreState>(store, requestRender);
        subscription.Select(ComboboxStoreState.Membership);
        data = new ReceivedDataReader(store.Data, requestRender);
    }

    // ComboboxCollection.tsx: one template call per item, keyed by position. Here rather than in the part, so Autocomplete's
    // Collection shell renders the same (review B1 of the final review).
    /// <summary>Renders the item template once per item of the group, else of the filtered items.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    /// <param name="itemContent">The part's <c>ItemContent</c>.</param>
    public void BuildItems(RenderTreeBuilder builder, RenderFragment<ComboboxListItem<TValue>>? itemContent)
    {
        data!.Rendered(itemContent is not null);
        if (itemContent is null || Items is not { } items)
        {
            return;
        }

        for (int i = 0; i < items.Count; i++)
        {
            builder.AddContent(0, itemContent(new ComboboxListItem<TValue>(items[i], i)));
        }
    }
}

// combobox/group/ComboboxGroup.tsx (CMB §3.21): role group (rowgroup in a grid), aria-labelledby its label's id (a
// LabelIdSlot), and its items for a Collection inside.
/// <summary>The behavior of a combobox-family group.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxGroupBehavior<TValue> : IDisposable
{
    private readonly ComboboxPartServices services;

    private readonly ComboboxGroupContext<TValue> context;

    private ComboboxStore? store;

    private RenderFragment? cascadedContent;

    private RenderFragment? cascade;

    /// <summary>Initializes a new instance of the <see cref="ComboboxGroupBehavior{TValue}"/> class.</summary>
    /// <param name="services">The part's services.</param>
    public ComboboxGroupBehavior(ComboboxPartServices services)
    {
        this.services = services;
        context = new ComboboxGroupContext<TValue>(services.RequestRender);
    }

    /// <summary>Gets the group context the label and a collection read.</summary>
    public ComboboxGroupContext<TValue> Context => context;

    /// <inheritdoc />
    public void Dispose()
    {
    }

    /// <summary>Reads the root and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        store = ComboboxParts.RequireRoot(cascaded, services.Family);
        subscribe(store).Select(static state => state.Grid);
    }

    /// <summary>Applies the group's items.</summary>
    /// <param name="items">The part's <c>Items</c>, or <see langword="null"/>.</param>
    public void Apply(IReadOnlyList<TValue>? items) => context.Items = items;

    /// <summary>Adds the group's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes)
    {
        attributes.Set("role", store!.State.Grid ? "rowgroup" : "group");
        if (context.LabelId.Id is { } labelId)
        {
            attributes.Set("aria-labelledby", labelId);
        }
    }

    /// <summary>Wraps the group's content in the group context.</summary>
    /// <param name="content">The group's content.</param>
    /// <returns>The content inside the cascade, cached while the content is the same.</returns>
    public RenderFragment Cascade(RenderFragment? content)
    {
        if (cascade is null || !ReferenceEquals(cascadedContent, content))
        {
            cascadedContent = content;
            RenderFragment? inner = content;
            ComboboxGroupContext<TValue> value = context;
            cascade = builder =>
            {
                builder.OpenComponent<CascadingValue<ComboboxGroupContext<TValue>>>(0);
                builder.AddComponentParameter(1, nameof(CascadingValue<ComboboxGroupContext<TValue>>.Value), value);
                builder.AddComponentParameter(2, nameof(CascadingValue<ComboboxGroupContext<TValue>>.IsFixed), true);
                builder.AddComponentParameter(3, nameof(CascadingValue<ComboboxGroupContext<TValue>>.ChildContent), inner);
                builder.CloseComponent();
            };
        }

        return cascade;
    }
}

// combobox/group-label/ComboboxGroupLabel.tsx (CMB §3.22): aria-hidden, its id written into the group's slot.
/// <summary>The behavior of a combobox-family group label.</summary>
internal sealed class ComboboxGroupLabelBehavior : IDisposable
{
    private readonly string family;

    private IComboboxGroupContext? group;

    private string? id;

    private bool published;

    /// <summary>Initializes a new instance of the <see cref="ComboboxGroupLabelBehavior"/> class.</summary>
    /// <param name="family">The family whose parts the diagnostics name.</param>
    public ComboboxGroupLabelBehavior(string family)
    {
        this.family = family;
    }

    /// <inheritdoc />
    public void Dispose()
    {
        if (group is not null && id is not null)
        {
            group.LabelId.Withdraw(id);
        }
    }

    /// <summary>Reads the enclosing group, throwing the missing-group error outside one.</summary>
    /// <param name="cascaded">The cascaded group context, or <see langword="null"/>.</param>
    public void Subscribe(IComboboxGroupContext? cascaded) => group = cascaded ?? throw ComboboxParts.MissingGroup(family);

    /// <summary>Writes the label's id into the group's slot.</summary>
    /// <param name="labelId">The id the label renders.</param>
    public void Apply(string? labelId)
    {
        // ComboboxGroupLabel.tsx:24-34 (useIsoLayoutEffect on the id): the id is published when it changes, not at every render,
        // so a newer label keeps the slot while an older one is still mounted (CMB-STA-16).
        if (published && string.Equals(id, labelId, StringComparison.Ordinal))
        {
            return;
        }

        if (id is not null)
        {
            group!.LabelId.Withdraw(id);
        }

        published = true;
        id = labelId;
        if (labelId is not null)
        {
            group!.LabelId.Publish(labelId);
        }
    }

    /// <summary>Adds the label's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes)
    {
        attributes.Set("id", id);
        attributes.Set("aria-hidden", "true");
    }
}

// combobox/item/ComboboxItem.tsx (CMB §3.24): role option (gridcell), a stable generated id (the {rootId}-{index} deviation
// of ADR 04 Amendments 2026-11-03 (2)), no tabindex (SetRegistration(…, omitTabIndex: true)), aria-selected, aria-disabled;
// the button mechanism non-native, composite, focusable when disabled; the `item-press` request after the consumer's onclick,
// which PreventPartHandler() skips (CMB-API-60), reached by a press and the module's synthetic click (issue 146's deviation).
// Issue 554 (ADR 16 rule 6; CMB-STA-33's note of 2026-12-20): the item's button activation and disabled-press suppression
// are the list's `composite` handle's (a delegated button, as Select's and Menu's items have it), so an opening's calls do
// not grow with its items. An item attaches a `button` handle of its own only for what the list cannot do for it: the
// development check of its element (development warnings on) and the consumer's key handlers.
/// <summary>The behavior of a combobox-family item.</summary>
/// <typeparam name="TValue">The type of the item's value.</typeparam>
internal sealed class ComboboxItemBehavior<TValue> : IAsyncDisposable
{
    private const string ClickEvent = "onclick";

    private readonly ComboboxPartServices services;

    private readonly ButtonDevelopmentLog developmentLog;

    private readonly FieldConsumerHandlers clickHandlers = new(ClickEvent);

    private readonly EventCallback onKeyDown;

    private readonly EventCallback onKeyUp;

    private readonly ComboboxItemContext context;

    private ComboboxCompositeItem<TValue>? item;

    // Null while the list's composite handle does the item's button work (issue 554).
    private ButtonBehavior? button;

    private ComboboxStore<TValue>? store;

    private StoreSelection<ComboboxStoreState, (ComboboxItemBehavior<TValue> Owner, TValue Value, bool NullItem), bool>? selected;

    private RenderFragment? cascadedContent;

    private RenderFragment? cascade;

    private TValue value = default!;

    private bool valueSupplied;

    private bool disabledParameter;

    private bool nativeButton;

    private bool isRow;

    private string? id;

    private string? partId;

    private int? explicitIndex;

    // The filtered membership the virtualized fallback index was resolved against, -1 before it was.
    private int resolvedMembership = -1;

    private IReadOnlyDictionary<string, object>? consumerAttributes;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="ComboboxItemBehavior{TValue}"/> class.</summary>
    /// <param name="services">The part's services.</param>
    /// <param name="developmentLog">The button mechanism's development log.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler.</param>
    public ComboboxItemBehavior(ComboboxPartServices services, ButtonDevelopmentLog developmentLog, EventCallback onKeyDown, EventCallback onKeyUp)
    {
        this.services = services;
        this.developmentLog = developmentLog;
        this.onKeyDown = onKeyDown;
        this.onKeyUp = onKeyUp;
        context = new ComboboxItemContext();
    }

    // Base UI's `null` item: no value, or a null one.
    private bool NullItem => !valueSupplied || ValueNull.IsNull(value);

    private bool Present => valueSupplied || ComboboxStore<TValue>.ValueAcceptsNull;

    /// <summary>Gets the item context the indicator reads.</summary>
    public ComboboxItemContext Context => context;

    /// <summary>Gets a value indicating whether the item is selected.</summary>
    public bool Selected => selected?.Value ?? false;

    /// <summary>Gets a value indicating whether the item is disabled, by the part or the root.</summary>
    public bool Disabled => disabledParameter || (store?.State.Disabled ?? false);

    /// <summary>Gets the mirrored highlight.</summary>
    public bool Highlighted => item?.Highlighted ?? false;

    /// <summary>Gets a task that completes once the item's button handle has attached, at once when the list does its work.</summary>
    public Task TwinAttached => button?.TwinAttached ?? Task.CompletedTask;

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return ValueTask.CompletedTask;
        }

        disposed = true;
        if (item is not null)
        {
            store?.UnregisterRenderedValue(item);
            item.Dispose();
        }

        button?.Dispose();
        return ValueTask.CompletedTask;
    }

    /// <summary>Reads the root and the list's composite context and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="composite">The list's composite context, or <see langword="null"/>.</param>
    /// <param name="row">Whether the item is inside a row.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, CompositeRootContext? composite, bool row, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        store = ComboboxParts.RequireRoot<TValue>(cascaded, services.Family, "Item");
        isRow = row;
        item = new ComboboxCompositeItem<TValue>(composite, services.Family + "Item", onKeyDown, services.RequestRender);
        SelectorSubscription<ComboboxStoreState> subscription = subscribe(store);
        subscription.Select(static state => state.Disabled);

        // ComboboxItem.tsx:224-286: a virtualized item resolves its index from the filtered values, so it renders again when
        // they change. One selection with the mode, so an item of a plain list holds nothing for it; the root's flag can change.
        subscription.Select(static state => (state.SelectionMode, IndexedMembership(state)));

        // Base UI's `isSelected` selector with the item's value as its argument: re-evaluated on a selection change and when
        // the value changes (the argument compares by value, so the owner alone would never re-evaluate).
        selected = subscription.Select(static (state, arg) => arg.Owner.EvaluateSelected(state.SelectionRevision, arg.Value, arg.NullItem), (Owner: this, Value: value, NullItem: NullItem));
    }

    /// <summary>Applies the part's parameters.</summary>
    /// <param name="itemValue">The part's <c>Value</c>.</param>
    /// <param name="valueSupplied">Whether <paramref name="itemValue"/> was supplied.</param>
    /// <param name="index">The part's <c>Index</c>.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <param name="nativeButton">The part's <c>NativeButton</c>.</param>
    /// <param name="itemId">The id the part renders.</param>
    /// <param name="consumerAttributes">The consumer's attributes.</param>
    public void Apply(TValue itemValue, bool valueSupplied, int? index, bool disabled, bool nativeButton, string? itemId, IReadOnlyDictionary<string, object>? consumerAttributes)
    {
        ComboboxStore<TValue> root = store!;

        // ADR 08 Amendments 2026-11-03 (2): an omitted Value is Base UI's `null` (ComboboxItem.tsx:44), told by the
        // supplied flag, so a value-type root never reads it as default(TValue). A multiple root of a non-nullable value
        // type cannot hold it (the NavigationMenuItem precedent of Amendments 2026-11-04).
        if (!valueSupplied && !ComboboxStore<TValue>.ValueAcceptsNull && root.State.SelectionMode == ComboboxSelectionMode.Multiple)
        {
            throw new InvalidOperationException(
                $"Iodine: A `{services.Family}Item` without a `Value` stands for `null`, which a multiple `{services.Family}Root` of a non-nullable value type cannot hold. "
                + "Give the item a `Value`, or use a nullable `TValue` such as `int?`.");
        }

        bool valueChanged = !Equality.Is(value, itemValue) || this.valueSupplied != valueSupplied;
        if ((valueChanged || !string.Equals(partId, itemId, StringComparison.Ordinal)) && TwinModuleCache.IsShared(services.JSRuntime))
        {
            item!.Change(new ItemSlot<TValue>(value, Present), partId, valueChanged);
        }

        value = itemValue;
        this.valueSupplied = valueSupplied;
        disabledParameter = disabled;
        if (valueChanged && selected is not null)
        {
            selected.Arg = (Owner: this, Value: itemValue, NullItem: NullItem);
        }

        this.nativeButton = nativeButton;

        // SelectItem's rule (issue 554): a `button` handle of the item's own only for the development check of its element
        // and for the consumer's key handlers, which the part declines and runs after the module's decision.
        if (button is null && (DevelopmentWarnings.IsEnabled || ButtonBehavior.HasConsumerKeyHandlers(consumerAttributes)))
        {
            button = new ButtonBehavior(services.JSRuntime, services.Logger, developmentLog, services.Ids, services.RequestRender, services.DispatchException, onKeyDown, onKeyUp);
        }

        if (button is not null)
        {
            button.Disabled = Disabled;
            button.Native = nativeButton;
            button.FocusableWhenDisabled = true;
            button.SetConsumerAttributes(consumerAttributes);
        }

        clickHandlers.Set(consumerAttributes);
        item!.TakeParameters();
        partId = itemId;
        explicitIndex = index;
        this.consumerAttributes = consumerAttributes;
        Register(root);
        item!.SetConsumerAttributes(Disabled ? null : consumerAttributes);
    }

    /// <summary>Adds the item's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes)
    {
        // A filter change renders a virtualized item without a parameter set: its index follows the filtered values.
        // The root's and its field's disabled state can reach the item by its subscription alone as well (a consumer's own
        // component between them, which Blazor does not render again).
        ComboboxStore<TValue> root = store!;
        bool disabled = Disabled;
        bool follows = item!.Registration.Disabled != disabled;
        if (follows)
        {
            if (button is not null)
            {
                button.Disabled = disabled;
            }

            item.SetConsumerAttributes(disabled ? null : consumerAttributes);
        }

        if (follows || (explicitIndex is null && resolvedMembership != IndexedMembership(root.State)))
        {
            Register(root);
        }

        if (button is not null)
        {
            button.AddAttributes(attributes, id, composite: true);
        }
        else
        {
            ButtonAttributeWriter.Write(attributes, nativeButton, disabled, focusableWhenDisabled: true, composite: true);
        }

        attributes.Set("id", id);
        attributes.Set("role", isRow ? "gridcell" : "option");
        if (store!.State.SelectionMode != ComboboxSelectionMode.None)
        {
            attributes.Set("aria-selected", Selected ? "true" : "false");
        }

        item!.AddAttributes(attributes);
    }

    /// <summary>Determines whether the consumer's handler for an event renders on the element.</summary>
    /// <param name="eventName">The event's attribute name.</param>
    /// <returns><see langword="false"/> for a handler the part declines and runs itself.</returns>
    public bool ForwardsConsumerHandler(string eventName) =>
        (button is not null ? button.ForwardsConsumerHandler(eventName) : ButtonBehavior.ForwardsWhenDelegated(eventName, Disabled))
        && item!.ForwardsConsumerHandler(eventName)
        && !clickHandlers.Declines(eventName);

    /// <summary>Runs the selection after the consumer's <c>onclick</c>, unless it called <c>PreventPartHandler()</c>.</summary>
    /// <param name="args">The click.</param>
    /// <returns>A task that completes when the selection has run.</returns>
    public async Task HandleClickAsync(MouseEventArgs args)
    {
        // CMB-EVT-12 (ComboboxItem.tsx:159-165): a disabled item's click never reaches here (the button behavior suppresses
        // it); readOnly runs the consumer's onclick and selects nothing. The part declines the consumer's onclick and runs it
        // here, after taking Enter's attribution and a link press, whose end reports can arrive while it yields on Server
        // (final review N1).
        ComboboxStore<TValue> root = store!;
        if (Disabled)
        {
            return;
        }

        ComboboxClickContext context = root.TakeClickContext();
        if (!root.TakeItemPress(item!, args, context, out int question))
        {
            return;
        }

        // Base UI closes inside the item's click, and the closed Positioner is inert (ComboboxPositioner.tsx:127), so the second click of a double
        // click reaches no item. On Server the page shows the list for a round trip longer. The click of an Enter, which has no count, may choose
        // behind the close (CMB-KEY-04).
        if (args.Detail > 0 && root.PopupMounted && !root.IsOpen && !root.Inputs.Inline)
        {
            return;
        }

        if (question != 0 || !root.ItemPressSettled.IsCompleted)
        {
            await RunBehindAsync(root, question, args, context);
            return;
        }

        await RunClickAsync(root, clickHandlers, value, !NullItem, args, context);
    }

    /// <summary>Forwards a key to the button behavior.</summary>
    /// <param name="args">The key event.</param>
    /// <returns>A task that completes when the handler has run.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs args) => button?.HandleKeyDownAsync(args) ?? Task.CompletedTask;

    /// <summary>Forwards a key release to the button behavior.</summary>
    /// <param name="args">The key event.</param>
    /// <returns>A task that completes when the handler has run.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs args) => button?.HandleKeyUpAsync(args) ?? Task.CompletedTask;

    /// <summary>Wraps the item's content in the item context the indicator reads.</summary>
    /// <param name="content">The item's content.</param>
    /// <returns>The content inside the cascade, cached while the content is the same.</returns>
    public RenderFragment Cascade(RenderFragment? content)
    {
        if (cascade is null || !ReferenceEquals(cascadedContent, content))
        {
            cascadedContent = content;
            RenderFragment? inner = content;
            ComboboxItemContext itemContext = context;
            cascade = builder =>
            {
                builder.OpenComponent<CascadingValue<ComboboxItemContext>>(0);
                builder.AddComponentParameter(1, nameof(CascadingValue<ComboboxItemContext>.Value), itemContext);
                builder.AddComponentParameter(2, nameof(CascadingValue<ComboboxItemContext>.IsFixed), true);
                builder.AddComponentParameter(3, nameof(CascadingValue<ComboboxItemContext>.ChildContent), inner);
                builder.CloseComponent();
            };
        }

        return cascade;
    }

    /// <summary>Records a render, which goes to the page.</summary>
    public void BeforeRender() => item!.StartRender();

    /// <summary>Attaches the button handle and sends the registration.</summary>
    /// <param name="element">The item's element.</param>
    /// <returns>A task that completes when the handle has its options.</returns>
    public async Task AfterRenderAsync(ElementReference? element)
    {
        if (disposed)
        {
            return;
        }

        item!.EndRender();
        store?.ReassertStaleSelectedIndex();
        context.Set(Selected, context.Index);
        if (button is not null)
        {
            await button.AfterRenderAsync(true, element, id, composite: true);
        }

        await item!.AfterRenderAsync(element);
    }

    private static int IndexedMembership(ComboboxStoreState state) => state.Virtualized ? state.MembershipRevision : -1;

    // ComboboxItem.tsx:73-81: the index is the explicit one, else, under a virtualized root, the item's position among the
    // filtered values, else the module's document order; an index of -1 leaves the item unregistered, with no id unless the
    // consumer gave one, and the module's registry drops it.
    private void Register(ComboboxStore<TValue> root)
    {
        int? index = explicitIndex;
        resolvedMembership = IndexedMembership(root.State);
        if (index is null && root.State.Virtualized)
        {
            index = root.FilteredIndexOf(value, NullItem);
        }

        // CMB-STA-33 (ComboboxItem.tsx:51-56; CompositeList.tsx:77-81): the item registers no label, so the module resolves
        // its text, as Base UI's CompositeList does; the closed trigger's typeahead with `items` sends the derived labels
        // itself (ComboboxStore.TriggerTypeahead). Audit F2, 2026-12-01.
        id = index == -1 ? RenderedId.ConsumerId(consumerAttributes) : partId;
        item!.SetRegistration(id, consumerAttributes, Disabled, focusableWhenDisabled: true, omitTabIndex: true, index: index, delegateButton: button is null, buttonNative: nativeButton);
        root.RegisterRenderedValue(item, value, Present);
        context.Set(Selected, index ?? -1);
    }

    // By the page's answer a render can have given this item another command, so what the click runs is taken now.
    private Task RunBehindAsync(ComboboxStore<TValue> root, int question, MouseEventArgs args, ComboboxClickContext context)
    {
        FieldConsumerHandlers handlers = new(ClickEvent);
        handlers.Set(consumerAttributes);
        (TValue own, bool present) = (value, !NullItem);
        return root.RunItemClickAsync(question, () => RunClickAsync(root, handlers, own, present, args, context));
    }

    // ComboboxItem.tsx:150-161 (commitSelection): with submitOnItemClick the selection is flushed, then the form submitted,
    // whatever the selection did.
    private async Task RunClickAsync(ComboboxStore<TValue> root, FieldConsumerHandlers handlers, TValue own, bool present, MouseEventArgs args, ComboboxClickContext context)
    {
        if (handlers.RunSynchronousPart(ClickEvent, args, services.DispatchException) || root.State.ReadOnly)
        {
            return;
        }

        await root.SelectAsync(own, EventSnapshot.FromEventArgs(args), present, context);
        if (root.Inputs.SubmitOnItemClick)
        {
            root.RequestSubmit();
        }
    }

    private bool EvaluateSelected(int revision, TValue candidate, bool nullItem)
    {
        _ = revision;
        return store is not null && store.State.SelectionMode != ComboboxSelectionMode.None && store.IsSelected(candidate, nullItem);
    }
}

// combobox/item-indicator/ComboboxItemIndicator.tsx (CMB §3.25) over ItemIndicatorBehavior (Utilities/, the
// TestItemIndicator composition). Combobox only.
/// <summary>The behavior of a combobox item indicator.</summary>
internal sealed class ComboboxItemIndicatorBehavior : IAsyncDisposable
{
    private readonly ComboboxPartServices services;

    private readonly ItemIndicatorBehavior indicator;

    private readonly Action changed;

    private ComboboxItemContext? item;

    private bool keepMounted;

    /// <summary>Initializes a new instance of the <see cref="ComboboxItemIndicatorBehavior"/> class.</summary>
    /// <param name="services">The part's services.</param>
    public ComboboxItemIndicatorBehavior(ComboboxPartServices services)
    {
        this.services = services;
        indicator = new ItemIndicatorBehavior(services.JSRuntime, action => services.InvokeAsync(() => { action(); return Task.CompletedTask; }), services.RequestRender);
        changed = OnItemChanged;
    }

    /// <summary>Gets a value indicating whether the item is selected.</summary>
    public bool Selected => item?.Selected ?? false;

    /// <summary>Gets a value indicating whether the indicator renders.</summary>
    public bool Shown => indicator.Shown;

    /// <summary>Gets the mirrored transition status.</summary>
    public TransitionStatus? TransitionStatus => indicator.TransitionStatus;

    /// <summary>Gets the indicator's default content, <c>✔️</c>.</summary>
    public static RenderFragment DefaultContent => ItemIndicatorBehavior.DefaultContent;

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        item?.RemoveListener(changed);
        indicator.Dispose();
        return ValueTask.CompletedTask;
    }

    /// <summary>Reads the enclosing item, throwing the missing-item error outside one.</summary>
    /// <param name="cascaded">The cascaded item context, or <see langword="null"/>.</param>
    public void Subscribe(ComboboxItemContext? cascaded)
    {
        item = cascaded ?? throw ComboboxParts.MissingItem(services.Family);
        item.AddListener(changed);
    }

    /// <summary>Applies the part's <c>KeepMounted</c>, at the first parameter set and later.</summary>
    /// <param name="mounted">Whether the indicator stays mounted while not selected.</param>
    /// <param name="first">Whether this is the first parameter set.</param>
    public void Apply(bool mounted, bool first)
    {
        keepMounted = mounted;
        if (first)
        {
            indicator.Initialize(Selected, mounted);
        }
        else
        {
            indicator.Update(Selected, mounted);
        }
    }

    /// <summary>Adds the indicator's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes) => indicator.AddPartAttributes(attributes);

    /// <summary>Attaches the transitions handle.</summary>
    /// <param name="element">The indicator's element.</param>
    /// <returns>A task that completes when the handle has its options.</returns>
    public Task AfterRenderAsync(ElementReference? element) => indicator.AfterRenderAsync(element);

    private void OnItemChanged()
    {
        if (indicator.Update(Selected, keepMounted))
        {
            services.RequestRender();
        }
    }
}

// combobox/value/ComboboxValue.tsx (CMB §3.10, API-46/47): the selected value's label, or a template, or the placeholder.
// Combobox only (Autocomplete has its own Value). A null item's label in an item collection (ComboboxItems.Create, design
// point 2) is the label of no selection and wins over the placeholder.
// Base UI's Value renders again with its parent, so a label the consumer's accessor now computes differently, or that an
// external window no longer supplies, shows at once (CMB-STA-20, EDGE-12). A part without parameters does not render with
// the root here: after the root's parameters change, the part renders again only when the text it shows changed.
/// <summary>The behavior of a combobox value.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxValueBehavior<TValue> : IDisposable
{
    private readonly Action requestRender;

    private ComboboxStore<TValue>? store;

    private SelectorSubscription<ComboboxStoreState>? subscription;

    private string family = string.Empty;

    private bool showsText;

    private bool placeholderGiven;

    private string? shown;

    private ReceivedDataReader? data;

    /// <summary>Initializes a new instance of the <see cref="ComboboxValueBehavior{TValue}"/> class.</summary>
    /// <param name="requestRender">Asks the part to render.</param>
    public ComboboxValueBehavior(Action requestRender)
    {
        this.requestRender = requestRender;
    }

    /// <summary>Gets the root's store.</summary>
    public ComboboxStore<TValue> Store => store ?? throw new InvalidOperationException($"Iodine: `{family}Value` is used before its first render.");

    /// <summary>Gets a value indicating whether a value is selected.</summary>
    public bool HasValue => Store.State.HasSelectedValue;

    /// <summary>Gets a value indicating whether the root keeps several values.</summary>
    public bool Multiple => Store.State.SelectionMode == ComboboxSelectionMode.Multiple;

    /// <summary>Gets a value indicating whether an item collection labels the <see langword="null"/> value.</summary>
    public bool HasNullItemLabel => Store.HasNullItemLabel;

    /// <summary>Gets the single selected value, or the default value when none is selected.</summary>
    public TValue Value => Store.State.HasSelectedValue ? Store.SelectedValue : default!;

    /// <summary>Gets the selected values, an empty list when none are selected.</summary>
    public IReadOnlyList<TValue> Values => Store.SelectedValues;

    /// <summary>Gets the selected value's label, or the labels joined with <c>", "</c> in multiple mode.</summary>
    public string Label
    {
        get
        {
            ComboboxStore<TValue> root = Store;
            if (root.State.SelectionMode != ComboboxSelectionMode.Multiple)
            {
                return root.State.HasSelectedValue ? root.LabelOf(root.SelectedValue) : root.HasNullItemLabel ? root.LabelOf(default) : string.Empty;
            }

            IReadOnlyList<TValue> values = root.SelectedValues;
            switch (values.Count)
            {
                case 0:
                    return string.Empty;
                case 1:
                    return root.LabelOf(values[0]);
                default:
                    string[] labels = new string[values.Count];
                    for (int i = 0; i < labels.Length; i++)
                    {
                        labels[i] = root.LabelOf(values[i]);
                    }

                    return string.Join(", ", labels);
            }
        }
    }

    /// <inheritdoc />
    public void Dispose()
    {
        subscription?.Dispose();
        subscription = null;
        if (store is not null)
        {
            store.InputsApplied -= OnInputsApplied;
            data!.Dispose();
        }
    }

    /// <summary>Gets the text the part shows when it renders neither a template nor content: the label, or <see langword="null"/> for the placeholder.</summary>
    /// <param name="placeholderGiven">Whether the part has a placeholder.</param>
    /// <returns>The label, or <see langword="null"/> while nothing is selected, no item labels the null value and a placeholder is given.</returns>
    public string? ShowText(bool placeholderGiven)
    {
        showsText = true;
        data!.Rendered(reads: false);
        this.placeholderGiven = placeholderGiven;
        shown = Text();
        return shown;
    }

    /// <summary>Records that the part renders a template or content.</summary>
    /// <param name="template">Whether it is a template, which receives the selection.</param>
    public void ShowContent(bool template)
    {
        showsText = false;
        data!.Rendered(template);
    }

    /// <summary>Reads the root and subscribes to the selection.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="family">The family whose parts the diagnostics name.</param>
    public void Subscribe(ComboboxStore? cascaded, string family)
    {
        this.family = family;
        store = ComboboxParts.RequireRoot<TValue>(cascaded, family, "Value");
        subscription = new SelectorSubscription<ComboboxStoreState>(store, requestRender);
        subscription.Select(ComboboxStoreState.Selection);
        store.InputsApplied += OnInputsApplied;
        data = new ReceivedDataReader(store.Data, requestRender);
    }

    /// <summary>Throws when the template given is the other selection mode's.</summary>
    /// <param name="hasValueContent">Whether the single mode's template is given.</param>
    /// <param name="hasValuesContent">Whether the multiple mode's template is given.</param>
    /// <exception cref="InvalidOperationException">The template does not fit the root's selection mode.</exception>
    public void CheckTemplates(bool hasValueContent, bool hasValuesContent)
    {
        bool multiple = Multiple;
        if (multiple && hasValueContent)
        {
            throw new InvalidOperationException($"Iodine: `<{family}Value>` was given `ValueContent`, but its `<{family}Root>` is multiple. Use `ValuesContent`, which receives the selected values.");
        }

        if (!multiple && hasValuesContent)
        {
            throw new InvalidOperationException($"Iodine: `<{family}Value>` was given `ValuesContent`, but its `<{family}Root>` is not multiple. Use `ValueContent`, which receives the selected value.");
        }
    }

    private string? Text() => !HasValue && placeholderGiven && !HasNullItemLabel ? null : Label;

    private void OnInputsApplied()
    {
        if (showsText && !string.Equals(shown, Text(), StringComparison.Ordinal))
        {
            requestRender();
        }
    }
}
