using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;

namespace Iodine.Headless.Blazor;

// combobox/chips/ComboboxChips.tsx (CMB §3.4, STR-09, STA-33): role="toolbar" while a value exists, a second registry
// (CompositeListBehavior in registration-only mode: the composite module reports the chips' document order); its `combobox`
// handle owns the chip keys and focus moves (KEY-07..10), with the chips' ids in that order, and the input press (PTR-08).
// Its id, which Base UI does not render, is the input's and the dismissal's way to the container. Combobox only.
/// <summary>The behavior of a combobox chips container.</summary>
internal sealed class ComboboxChipsBehavior : IAsyncDisposable
{
    private readonly ComboboxPartServices services;

    private readonly CompositeListBehavior list;

    private readonly ComboboxChipsContext context;

    private readonly ComboboxPressVeto press;

    private ComboboxStore? store;

    private ComboboxTwin? twin;

    private readonly ComboboxHandleSync<ComboboxTwin, ComboboxOptions> sync = new();

    private string[] chipIds = [];

    // The element the handle is attached to, or being attached to.
    private ElementReference? attachedTo;

    private bool idsOnTheWay;

    // For the renders Blazor holds back; made at the first change that needs it.
    private RenderTurn? turn;

    private string? id;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="ComboboxChipsBehavior"/> class.</summary>
    /// <param name="services">The part's services.</param>
    public ComboboxChipsBehavior(ComboboxPartServices services)
    {
        this.services = services;
        list = new CompositeListBehavior(services.JSRuntime, services.Ids, services.RequestRender);
        context = new ComboboxChipsContext(list.Context, OnChipsChanged);
        press = new ComboboxPressVeto(services.DispatchException);
    }

    private ComboboxStore Store => store ?? throw new InvalidOperationException($"Iodine: `{services.Family}Chips` is used before its first render.");

    /// <summary>Gets a task that completes once the chips' handles have attached.</summary>
    public Task TwinAttached => Task.WhenAll(sync.Attached, list.TwinAttached);

    /// <summary>Gets the context the chips register through.</summary>
    public ComboboxChipsContext Context => context;

    /// <summary>Gets the consumer's <c>onmousedown</c> veto of the press.</summary>
    public ComboboxPressVeto Press => press;

    /// <summary>Gets a value indicating whether the reading direction is right to left, for the chip keys.</summary>
    public bool Rtl { get; private set; }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        turn?.Rendered();
        if (store is not null && id is not null)
        {
            string own = id;
            store.SetElementIds(ids => ids.Chips == own ? ids with { Chips = null } : ids);
        }

        if (store?.Chips == context)
        {
            store.Chips = null;
        }

        list.Dispose();
        if (twin is not null)
        {
            await twin.DisposeAsync();
        }
    }

    /// <summary>Reads the root and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        store = ComboboxParts.RequireRoot(cascaded, services.Family);
        store.Chips = context;
        context.RenderBehind = () => ConsumerTasks.Observe(services.InvokeAsync, RenderBehindAsync, services.DispatchException);
        SelectorSubscription<ComboboxStoreState> subscription = subscribe(store);
        subscription.Select(static state => state.HasSelectedValue);
        subscription.Select(static state => state.Disabled);
        subscription.Select(static state => state.ReadOnly);
        subscription.Select(static state => state.ElementIds.Input);
        list.ItemsChanged += OnOrderReported;
        twin = new ComboboxTwin(services.JSRuntime) { Decider = press.Decide };
        twin.InputPressed += snapshot => ConsumerTasks.Observe(services.InvokeAsync, () => OnInputPressAsync(snapshot), services.DispatchException);
        twin.RemoveRequested += request => ConsumerTasks.Observe(services.InvokeAsync, () => RemoveAsync(request), services.DispatchException);
        twin.OpenRequested += snapshot => ConsumerTasks.Observe(services.InvokeAsync, () =>
        {
            // The module's focus found no input: a conditional one mounts with this open and takes the focus then.
            if (Store.State.ElementIds.Input is null)
            {
                Store.RequestInputFocus();
            }

            return Store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.ListNavigation, snapshot));
        }, services.DispatchException);
    }

    /// <summary>Applies the id the part renders and publishes it, and the reading direction.</summary>
    /// <param name="id">The consumer's id or a generated one.</param>
    /// <param name="consumerAttributes">The consumer's attributes, for the declined <c>onmousedown</c>.</param>
    /// <param name="direction">The cascaded direction provider, or <see langword="null"/>.</param>
    public void Apply(string? id, IReadOnlyDictionary<string, object>? consumerAttributes, DirectionProviderContext? direction)
    {
        Rtl = ComboboxParts.IsRtl(direction);
        press.Set(consumerAttributes);
        this.id = id;
        string? own = id;
        Store.SetElementIds(ids => ids with { Chips = own });
    }

    /// <summary>Notes a render of the container.</summary>
    public void BeforeRender() => turn?.Rendered();

    /// <summary>Adds the container's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="onMouseDown">The part's own <c>onmousedown</c>, for the consumer's declined one.</param>
    public void AddPartAttributes(AttributeList attributes, EventCallback onMouseDown)
    {
        press.AddAttributes(attributes, onMouseDown);
        // ComboboxChips.tsx:30-31: NVDA stays in focus mode inside a toolbar.
        if (Store.State.HasSelectedValue)
        {
            attributes.Set("role", "toolbar");
        }

        list.AddAttributes(attributes, id);
        attributes.Set("id", id);
    }

    /// <summary>Renders the chips context around the container's content.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    /// <param name="content">The container's content.</param>
    public void BuildContent(RenderTreeBuilder builder, RenderFragment? content)
    {
        builder.OpenComponent<CascadingValue<ComboboxChipsContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<ComboboxChipsContext>.Value), context);
        builder.AddComponentParameter(2, nameof(CascadingValue<ComboboxChipsContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<ComboboxChipsContext>.ChildContent), content);
        builder.CloseComponent();
    }

    /// <summary>Attaches the registry and the container's handle and sends their changed options.</summary>
    /// <param name="element">The container's element.</param>
    /// <returns>A task that completes when the handles have their options.</returns>
    public async Task AfterRenderAsync(ElementReference? element)
    {
        if (disposed)
        {
            return;
        }

        Task listed = list.AfterRenderAsync(true, element, id);
        await Task.WhenAll(listed, SyncTwinAsync(element));
    }

    // The page moves the focus to a chip by these ids, so they go out right behind the render that shows the chips: a render of the
    // container's own would send them once the page has acknowledged it, a round trip later. Many chips share one update.
    private void OnChipsChanged()
    {
        if (attachedTo is not null && !idsOnTheWay)
        {
            idsOnTheWay = true;
            ConsumerTasks.Observe(services.InvokeAsync, SendIdsAsync, services.DispatchException);
        }
    }

    private async Task SendIdsAsync()
    {
        await Task.Yield();
        idsOnTheWay = false;
        await SyncTwinAsync(attachedTo);
    }

    // The renders of the values' change have mostly run after the yield. On Server they wait while ten batches have no answer from the page,
    // and a chip that is about to render isn't one Blazor passed over: a render of the container's own, behind them, tells.
    private async Task RenderBehindAsync()
    {
        await Task.Yield();
        if (!disposed && context.HasChipBehind)
        {
            await (turn ??= new RenderTurn(services.RequestRender)).ReachAsync();
        }

        if (!disposed)
        {
            context.RenderPassedOver(Store.ChipValues);
        }
    }

    private void OnOrderReported()
    {
        foreach (ComboboxChipContext chip in context.InOrder)
        {
            Store.RecordShownValue(context, chip);
        }

        ConsumerTasks.Observe(services.InvokeAsync, () => SyncTwinAsync(attachedTo), services.DispatchException);
    }

    private async Task SyncTwinAsync(ElementReference? element)
    {
        if (disposed || twin is null || element is not { } target)
        {
            return;
        }

        attachedTo = target;
        string[] ids = context.OrderedIds();
        if (!ids.AsSpan().SequenceEqual(chipIds))
        {
            chipIds = ids;
        }

        ComboboxStoreState state = Store.State;
        ComboboxOptions options = new()
        {
            Part = ComboboxTwin.ChipsPart,
            Disabled = state.Disabled,
            ReadOnly = state.ReadOnly,
            Rtl = Rtl,
            InputId = state.ElementIds.Input,
            ChipIds = chipIds,
            DecidesPress = press.Decides,
        };
        await sync.SyncAsync(twin, target, options);
    }

    // combobox/utils/handleInputPress.ts:35-37.
    private Task OnInputPressAsync(EventSnapshot snapshot)
    {
        ComboboxStore root = Store;
        return root.State.Disabled || !root.OpenOnInputClick
            ? Task.CompletedTask
            : root.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.InputPress, snapshot));
    }

    // ComboboxChip.tsx:62-80: Backspace or Delete on a chip clears the highlight, then removes its value with the reason none.
    private async Task RemoveAsync(ComboboxRequest request)
    {
        ComboboxStore root = Store;
        // ComboboxChip.tsx:113, asked again here: on Server the page learns of a change of either later than a key can come.
        if (root.State is { Disabled: false, ReadOnly: false } && root.ShownOnPage(context.Find(request.ChipId), request) is { } chip)
        {
            Task cleared = root.ClearHighlightAsync(request.Event);
            try
            {
                await root.RemoveChipAsync(chip, EventReason.None, request.Event);
            }
            finally
            {
                await cleared;
            }
        }
    }
}

// combobox/chip/ComboboxChip.tsx (CMB §3.5): tabindex="-1", aria-disabled, aria-readonly, registered in the chips' list by
// its id (a generated one, which Base UI does not render); a Chip outside Chips throws a missing-context error (§16 Q7).
// Its keys are the chips container's handle's. Combobox only.
/// <summary>The behavior of a combobox chip.</summary>
internal sealed class ComboboxChipBehavior : IDisposable
{
    private static readonly ComboboxOptions s_chipOptions = new() { Part = ComboboxTwin.ChipPart };

    private readonly ComboboxPartServices services;

    private readonly ComboboxChipContext context = new();

    // CMB-KEY-10, PTR-08 (ComboboxChip.tsx:100-127 with mergeProps; ADR 04 Amendments 2026-11-11, option (a) settled by the
    // orchestrator 2026-11-11): the consumer's onKeyDown and onMouseDown run before the chip's own key handling and the Chips'
    // press, and its PreventPartHandler() skips them. The chips module stops those keys and decides the press before Blazor's
    // document-level dispatch, so the chip declines the two handlers and runs them in its own handle's `navigate` and `press`
    // points; on Server the handle reports the event and they run a round trip late.
    private readonly FieldConsumerHandlers consumerHandlers = new("onkeydown", "onmousedown");

    private readonly ComboboxHandleSync<ComboboxTwin, ComboboxOptions> sync = new();

    private ComboboxTwin? twin;

    private ComboboxStore? store;

    private ComboboxChipsContext? chips;

    private CompositeListItemBehavior? item;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="ComboboxChipBehavior"/> class.</summary>
    /// <param name="services">The part's services.</param>
    public ComboboxChipBehavior(ComboboxPartServices services)
    {
        this.services = services;
    }

    private ComboboxStore Store => store ?? throw new InvalidOperationException($"Iodine: `{services.Family}Chip` is used before its first render.");

    /// <summary>Gets the chip context its remove button reads.</summary>
    public ComboboxChipContext Context => context;

    /// <summary>Gets a value indicating whether the chip is disabled.</summary>
    public bool Disabled => Store.State.Disabled;

    /// <inheritdoc />
    public void Dispose()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        item?.Dispose();
        chips?.Remove(context);
        if (twin is not null)
        {
            twin.Decider = null;
            _ = Observe(twin.DisposeAsync().AsTask());
        }
    }

    /// <summary>Reads the root and the chips and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="chipsContext">The cascaded chips context, or <see langword="null"/>.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, ComboboxChipsContext? chipsContext, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        store = ComboboxParts.RequireRoot(cascaded, services.Family);
        chips = chipsContext ?? throw ComboboxParts.MissingChips(services.Family);
        item = new CompositeListItemBehavior(chips.List, OnIndexChanged);
        SelectorSubscription<ComboboxStoreState> subscription = subscribe(store);
        subscription.Select(static state => state.Disabled);
        subscription.Select(static state => state.ReadOnly);
        context.Render = services.RequestRender;
        chips.Add(context);
    }

    /// <summary>Applies the id the part renders and registers it.</summary>
    /// <param name="id">The consumer's id or a generated one.</param>
    /// <param name="consumerAttributes">The consumer's attributes, for the declined <c>onkeydown</c> and <c>onmousedown</c>.</param>
    public void Apply(string? id, IReadOnlyDictionary<string, object>? consumerAttributes)
    {
        consumerHandlers.Set(consumerAttributes);
        item!.SetRegistration(id);
        if (!string.Equals(context.Id, item.Id, StringComparison.Ordinal))
        {
            context.Id = item.Id;
            chips!.Changed();
        }
    }

    // Every render, also one of a chip that is not enabled, which adds no attributes: the page acknowledges it all the same.
    /// <summary>Notes a render of the chip.</summary>
    public void BeforeRender() => context.StartRender(Store.ChipValues);

    /// <summary>Adds the chip's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    public void AddPartAttributes(AttributeList attributes)
    {
        ComboboxStoreState state = Store.State;
        attributes.Set("tabindex", "-1");
        if (state.Disabled)
        {
            attributes.Set("aria-disabled", "true");
        }

        if (state.ReadOnly)
        {
            attributes.Set("aria-readonly", "true");
        }

        attributes.Set("id", context.Id);
    }

    /// <summary>Renders the chip context around the chip's content.</summary>
    /// <param name="builder">The part's render tree builder.</param>
    /// <param name="content">The chip's content.</param>
    public void BuildContent(RenderTreeBuilder builder, RenderFragment? content)
    {
        builder.OpenComponent<CascadingValue<ComboboxChipContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<ComboboxChipContext>.Value), context);
        builder.AddComponentParameter(2, nameof(CascadingValue<ComboboxChipContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<ComboboxChipContext>.ChildContent), content);
        builder.CloseComponent();
    }

    /// <summary>Sends the chip's element to the registry.</summary>
    /// <param name="element">The chip's element.</param>
    /// <returns>A task that completes when the registry has it.</returns>
    public Task AfterRenderAsync(ElementReference? element)
    {
        if (disposed || item is null)
        {
            return Task.CompletedTask;
        }

        chips!.AcknowledgeRender(context);
        Store.RecordShownValue(chips, context);
        return Task.WhenAll(item.AfterRenderAsync(element), SyncTwinAsync(element));
    }

    /// <summary>Determines whether the consumer's handler for an event renders on the element.</summary>
    /// <param name="eventName">The event's attribute name.</param>
    /// <returns><see langword="false"/> for the <c>onkeydown</c> and <c>onmousedown</c> the chip runs itself.</returns>
    public bool ForwardsConsumerHandler(string eventName) => !consumerHandlers.Declines(eventName);

    // A chip whose consumer gave neither handler attaches no handle (ADR 16 rule 7).
    private Task SyncTwinAsync(ElementReference? element)
    {
        if (!consumerHandlers.Any || element is not { } target)
        {
            return Task.CompletedTask;
        }

        if (twin is null)
        {
            twin = new ComboboxTwin(services.JSRuntime) { Decider = Decide };
            twin.ChipEventReported += snapshot => ConsumerTasks.Observe(services.InvokeAsync, () => RunReportedAsync(snapshot), services.DispatchException);
        }

        return sync.SyncAsync(twin, target, s_chipOptions);
    }

    // On WebAssembly, inside the dispatch: a PreventPartHandler() stops the chip's own key handling or the Chips' press.
    private DecisionPolicy Decide(string point, EventSnapshot snapshot)
    {
        bool prevented = point switch
        {
            ComboboxTwin.NavigatePoint => consumerHandlers.RunSynchronously("onkeydown", snapshot.ToKeyboardEventArgs(), services.DispatchException),
            ComboboxTwin.PressPoint => consumerHandlers.RunSynchronously("onmousedown", FieldConsumerHandlers.ToMouseEventArgs(snapshot), services.DispatchException),
            _ => false,
        };
        return prevented ? DecisionPolicy.Stop : DecisionPolicy.Run;
    }

    // On Server the module's handling has run; the handler runs a round trip late and can no longer veto it.
    private Task RunReportedAsync(EventSnapshot snapshot) => string.Equals(snapshot.Type, "mousedown", StringComparison.Ordinal)
        ? consumerHandlers.RunAsync("onmousedown", FieldConsumerHandlers.ToMouseEventArgs(snapshot))
        : consumerHandlers.RunAsync("onkeydown", snapshot.ToKeyboardEventArgs());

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

    private void OnIndexChanged()
    {
        context.Index = item!.Index;
        chips!.Changed();
    }
}

// combobox/chip-remove/ComboboxChipRemove.tsx (CMB §3.6): a native button, tabindex="-1", focusable when disabled (disabled
// while read-only too); its activation is the `combobox` twin's `remove` point (fallback stop; ADR 04 Amendments 2026-11-03
// (3)): on WebAssembly the removal runs inside the dispatch and its details decide the propagation, on Server it runs from
// the report. The removal's reason is chip-remove-press. Combobox only.
/// <summary>The behavior of a combobox chip's remove button.</summary>
internal sealed class ComboboxChipRemoveBehavior : IAsyncDisposable
{
    private readonly ComboboxPartServices services;

    private readonly ButtonBehavior button;

    // ComboboxChipRemove.tsx:100-114: the consumer's onClick runs before the removal, on the element whose click the module
    // stops, so the part declines it and runs it itself; its PreventBaseUIHandler() keeps the chip.
    private readonly FieldConsumerHandlers clickHandlers = new("onclick");

    private ComboboxStore? store;

    private ComboboxChipContext? chip;

    private ComboboxTwin? twin;

    private readonly ComboboxHandleSync<ComboboxTwin, ComboboxOptions> sync = new();

    private bool disabledParameter;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="ComboboxChipRemoveBehavior"/> class.</summary>
    /// <param name="services">The part's services.</param>
    /// <param name="developmentLog">The button mechanism's development log.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler.</param>
    public ComboboxChipRemoveBehavior(ComboboxPartServices services, ButtonDevelopmentLog developmentLog, EventCallback onKeyDown, EventCallback onKeyUp)
    {
        this.services = services;
        button = new ButtonBehavior(services.JSRuntime, services.Logger, developmentLog, services.Ids, services.RequestRender, services.DispatchException, onKeyDown, onKeyUp);
    }

    private ComboboxStore Store => store ?? throw new InvalidOperationException($"Iodine: `{services.Family}ChipRemove` is used before its first render.");

    // ComboboxChipRemove.tsx:42-46: useButton's `disabled || readOnly` keeps the press handlers from running at all.
    private bool Removes => !Disabled && !Store.State.ReadOnly;

    /// <summary>Gets a value indicating whether the button is disabled, by the part or the root.</summary>
    public bool Disabled => disabledParameter || Store.State.Disabled;

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        button.Dispose();
        if (twin is not null)
        {
            twin.Decider = null;
            await twin.DisposeAsync();
        }
    }

    /// <summary>Reads the root and the chip and subscribes the part.</summary>
    /// <param name="cascaded">The cascaded store, or <see langword="null"/> outside a root.</param>
    /// <param name="chipContext">The cascaded chip context, or <see langword="null"/>.</param>
    /// <param name="subscribe">The part's subscription factory over the store.</param>
    public void Subscribe(ComboboxStore? cascaded, ComboboxChipContext? chipContext, Func<ComboboxStore, SelectorSubscription<ComboboxStoreState>> subscribe)
    {
        store = ComboboxParts.RequireRoot(cascaded, services.Family);
        chip = chipContext ?? throw ComboboxParts.MissingChip(services.Family);
        SelectorSubscription<ComboboxStoreState> subscription = subscribe(store);
        subscription.Select(static state => state.Disabled);
        subscription.Select(static state => state.ReadOnly);
        subscription.Select(static state => state.ElementIds.Input);
        twin = new ComboboxTwin(services.JSRuntime) { Decider = Decide };
        twin.RemoveRequested += request => ConsumerTasks.Observe(services.InvokeAsync, () => RemoveReportedAsync(request), services.DispatchException);
    }

    /// <summary>Applies the part's parameters.</summary>
    /// <param name="nativeButton">The part's <c>NativeButton</c>.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <param name="consumerAttributes">The consumer's attributes.</param>
    public void Apply(bool nativeButton, bool disabled, IReadOnlyDictionary<string, object>? consumerAttributes)
    {
        disabledParameter = disabled;
        button.Native = nativeButton;
        button.FocusableWhenDisabled = true;
        button.Disabled = Disabled || Store.State.ReadOnly;
        button.SetConsumerAttributes(consumerAttributes);
        clickHandlers.Set(consumerAttributes);
    }

    /// <summary>Adds the button's attributes.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="id">The id the part renders, or <see langword="null"/>.</param>
    public void AddPartAttributes(AttributeList attributes, string? id)
    {
        button.Disabled = Disabled || Store.State.ReadOnly;
        button.AddAttributes(attributes, id, composite: false);
        attributes.Set("tabindex", "-1");
    }

    /// <summary>Determines whether the consumer's handler for an event renders on the element.</summary>
    /// <param name="eventName">The event's attribute name.</param>
    /// <returns><see langword="false"/> for a handler the part declines and runs itself.</returns>
    public bool ForwardsConsumerHandler(string eventName) => button.ForwardsConsumerHandler(eventName) && !clickHandlers.Declines(eventName);

    /// <summary>Runs the declined consumer <c>onkeydown</c>.</summary>
    /// <param name="args">The keydown.</param>
    /// <returns>A task that completes when the handler has run.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs args) => button.HandleKeyDownAsync(args);

    /// <summary>Runs the declined consumer <c>onkeyup</c>.</summary>
    /// <param name="args">The keyup.</param>
    /// <returns>A task that completes when the handler has run.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs args) => button.HandleKeyUpAsync(args);

    /// <summary>Attaches the button and the remove sync.Handle and sends their changed options.</summary>
    /// <param name="element">The button's element.</param>
    /// <param name="id">The id the part renders, or <see langword="null"/>.</param>
    /// <returns>A task that completes when the handles have their options.</returns>
    public async Task AfterRenderAsync(ElementReference? element, string? id)
    {
        if (disposed)
        {
            return;
        }

        button.Disabled = Disabled || Store.State.ReadOnly;
        await Task.WhenAll(button.AfterRenderAsync(true, element, id, composite: false), SyncTwinAsync(element));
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
            Part = ComboboxTwin.ChipRemovePart,
            Disabled = Disabled,
            ReadOnly = state.ReadOnly,
            InputId = state.ElementIds.Input,
        };
        await sync.SyncAsync(twin, target, options);
    }

    // CMB-PTR-10, KEY-10 (ComboboxChipRemove.tsx:100-114): on WebAssembly the removal runs inside the dispatch; the event stops unless
    // the change callback allowed its propagation.
    private DecisionPolicy Decide(string point, EventSnapshot snapshot)
    {
        if (!string.Equals(point, ComboboxTwin.RemovePoint, StringComparison.Ordinal) || !Removes)
        {
            return DecisionPolicy.Run;
        }

        if (IsClick(snapshot) && clickHandlers.RunSynchronously("onclick", FieldConsumerHandlers.ToMouseEventArgs(snapshot), services.DispatchException))
        {
            return DecisionPolicy.Run;
        }

        Task<ChangeEventDetails?> removing = Store.RemoveChipAsync(chip!, EventReason.ChipRemovePress, snapshot);
        if (!removing.IsCompleted)
        {
            _ = Observe(removing);
            return DecisionPolicy.Stop;
        }

        return removing.Result is { IsPropagationAllowed: true } ? DecisionPolicy.Run : DecisionPolicy.Stop;
    }

    // On Server the decision falls back to the module's stop and the removal is reported: the consumer's onClick runs first,
    // a round trip late, and its PreventBaseUIHandler() still keeps the chip (ADR 04 Amendments 2026-11-10).
    // Behind keys that have still to run the press is only noted, with the value the page shows in the chip now: those keys can take
    // the chip out or put another value into it (ADR 04 Amendments 2026-12-24, "a chip's remove button waits for the keys before it").
    private Task RemoveReportedAsync(ComboboxRequest request)
    {
        ComboboxChipContext pressed = Store.ShownOnPage(chip, request)!;
        if (request.Number == 0)
        {
            return RemoveReportedAsync(request.Event, pressed);
        }

        Store.HoldRemoval(request.Number, () => RemoveReportedAsync(request.Event, pressed));
        return Task.CompletedTask;
    }

    private async Task RemoveReportedAsync(EventSnapshot @event, ComboboxChipContext pressed)
    {
        if (!Removes || (IsClick(@event) && clickHandlers.RunSynchronousPart("onclick", FieldConsumerHandlers.ToMouseEventArgs(@event), services.DispatchException)))
        {
            return;
        }

        await Store.RemoveChipAsync(pressed, EventReason.ChipRemovePress, @event);
    }

    private static bool IsClick(EventSnapshot snapshot) => string.Equals(snapshot.Type, "click", StringComparison.Ordinal);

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
