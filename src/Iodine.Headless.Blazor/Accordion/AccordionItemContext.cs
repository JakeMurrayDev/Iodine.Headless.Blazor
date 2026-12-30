using Iodine.Headless.Blazor.Store;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

/// <summary>Receives notifications from an <see cref="AccordionItemContext"/> without allocating per-part delegate wrappers.</summary>
internal interface IAccordionItemListener
{
    /// <summary>Gets a value indicating whether the listener reads the accordion value from the item's state record.</summary>
    bool ReadsState { get; }

    /// <summary>Notifies the listener that the item's state or trigger id changed.</summary>
    /// <param name="valueOnly"><see langword="true"/> if only the root's open-value list changed and all item flags are unchanged.</param>
    void OnItemChanged(bool valueOnly);
}

// Base UI's AccordionItemContext (accordion/item/AccordionItemContext.ts): the default trigger id and its three-state
// registration (ACC-STA-11; accordion/item/AccordionItem.tsx:98-102: undefined = the generated id, null = a trigger registered
// and then unmounted), the index (ACC-STA-13) and the item's state. A plain listener list cascaded fixed (ADR 16 rule 9). The
// non-generic base lets a part whose TValue differs from its item's report the mismatch (design point R7's pattern).
/// <summary>The part of an accordion item's shared state that does not depend on the type of its value.</summary>
internal abstract class AccordionItemContext
{
    private IAccordionItemListener? listener0;
    private IAccordionItemListener? listener1;
    private IAccordionItemListener? listener2;
    private IAccordionItemListener? listener3;
    private List<IAccordionItemListener>? overflowListeners;
    private string? registeredTriggerId;
    private bool triggerUnregistered;

    /// <summary>Initializes a new instance of the <see cref="AccordionItemContext"/> class.</summary>
    /// <param name="defaultTriggerId">The generated id a trigger without an id of its own renders.</param>
    protected AccordionItemContext(string defaultTriggerId)
    {
        DefaultTriggerId = defaultTriggerId;
    }

    /// <summary>Gets the generated id a trigger without an id of its own renders.</summary>
    /// <value>The item's default trigger id.</value>
    public string DefaultTriggerId { get; }

    /// <summary>Gets the id the panel's <c>aria-labelledby</c> references.</summary>
    /// <value>
    /// The registered trigger's id, the default trigger id while no trigger registered one, or <see langword="null"/> once a
    /// trigger unregistered.
    /// </value>
    public string? TriggerId => triggerUnregistered ? null : registeredTriggerId ?? DefaultTriggerId;

    /// <summary>Adds a listener that runs after every change of the item's state or trigger id.</summary>
    /// <param name="listener">The listener.</param>
    public void AddListener(IAccordionItemListener listener)
    {
        if (listener0 is null)
        {
            listener0 = listener;
        }
        else if (listener1 is null)
        {
            listener1 = listener;
        }
        else if (listener2 is null)
        {
            listener2 = listener;
        }
        else if (listener3 is null)
        {
            listener3 = listener;
        }
        else
        {
            (overflowListeners ??= []).Add(listener);
        }
    }

    /// <summary>Removes a listener.</summary>
    /// <param name="listener">The listener.</param>
    public void RemoveListener(IAccordionItemListener listener)
    {
        if (ReferenceEquals(listener0, listener))
        {
            listener0 = null;
        }
        else if (ReferenceEquals(listener1, listener))
        {
            listener1 = null;
        }
        else if (ReferenceEquals(listener2, listener))
        {
            listener2 = null;
        }
        else if (ReferenceEquals(listener3, listener))
        {
            listener3 = null;
        }
        else
        {
            overflowListeners?.Remove(listener);
        }
    }

    // AccordionTrigger.tsx:53-58: register (registeredId ?? (current === null ? undefined : current)).
    /// <summary>Registers a trigger and its id.</summary>
    /// <param name="registeredId">The trigger's non-empty id, or <see langword="null"/> for a trigger that uses the default id.</param>
    public void RegisterTrigger(string? registeredId)
    {
        string? before = TriggerId;
        if (registeredId is not null)
        {
            registeredTriggerId = registeredId;
            triggerUnregistered = false;
        }
        else if (triggerUnregistered)
        {
            triggerUnregistered = false;
        }

        PublishIfChanged(before);
    }

    // AccordionTrigger.tsx:56: unregister only the id that is registered (current === registeredId ? null : current).
    /// <summary>Unregisters a trigger.</summary>
    /// <param name="registeredId">The id the trigger registered, or <see langword="null"/> for one that used the default id.</param>
    public void UnregisterTrigger(string? registeredId)
    {
        bool registered = registeredId is null
            ? registeredTriggerId is null && !triggerUnregistered
            : !triggerUnregistered && string.Equals(registeredTriggerId, registeredId, StringComparison.Ordinal);
        if (registered)
        {
            string? before = TriggerId;
            registeredTriggerId = null;
            triggerUnregistered = true;
            PublishIfChanged(before);
        }
    }

    /// <summary>Determines whether any registered listener reads the accordion value from the item's state record.</summary>
    /// <returns><see langword="true"/> if at least one listener reads the state; otherwise, <see langword="false"/>.</returns>
    protected bool HasStateReader()
    {
        if ((listener0 is not null && listener0.ReadsState)
            || (listener1 is not null && listener1.ReadsState)
            || (listener2 is not null && listener2.ReadsState)
            || (listener3 is not null && listener3.ReadsState))
        {
            return true;
        }

        if (overflowListeners is not null)
        {
            for (int i = 0; i < overflowListeners.Count; i++)
            {
                if (overflowListeners[i].ReadsState)
                {
                    return true;
                }
            }
        }

        return false;
    }

    /// <summary>Runs every eligible listener, in the order they were added.</summary>
    /// <param name="valueOnly"><see langword="true"/> when only the root's open-value list changed.</param>
    protected void Publish(bool valueOnly)
    {
        NotifySlot(listener0, valueOnly);
        NotifySlot(listener1, valueOnly);
        NotifySlot(listener2, valueOnly);
        NotifySlot(listener3, valueOnly);
        if (overflowListeners is not null)
        {
            for (int i = 0; i < overflowListeners.Count; i++)
            {
                NotifySlot(overflowListeners[i], valueOnly);
            }
        }
    }

    private static void NotifySlot(IAccordionItemListener? listener, bool valueOnly)
    {
        if (listener is not null && (!valueOnly || listener.ReadsState))
        {
            listener.OnItemChanged(valueOnly);
        }
    }

    private void PublishIfChanged(string? before)
    {
        if (!string.Equals(before, TriggerId, StringComparison.Ordinal))
        {
            Publish(valueOnly: false);
        }
    }
}

// Base UI's AccordionItem body (accordion/item/AccordionItem.tsx:39-127):
// - the identity (ACC-API-10) and the derived open flag, tested with SameValueZero (ACC-STA-04);
// - its CollapsibleRootContext, driven through OpenState.Update(true, open, false, false) and ApplyParameters (ACC §4.1: always
//   consumer-owned; ACC-STA-09);
// - the chain the collapsible's OnOpenChange runs (settled by the orchestrator 2026-10-25, the CheckboxGroup C3 precedent): the
//   consumer's Item callback, then, unless it canceled, the Root's request with the same details, whose commit notifies every
//   Item before the chain returns (ACC-EVT-01..04, EVD-EVT-04; design point D2 of track 6, option (a), settled by the orchestrator 2026-10-26);
// - the item's state (ACC-STA-02, ACC-STA-10), rebuilt when the root, the collapsible state or the parameters change.
/// <summary>The state an accordion item shares with its header, trigger and panel.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class AccordionItemContext<TValue> : AccordionItemContext, IAccordionRootListener, IDisposable
{
    private readonly IDisposable collapsibleSubscription;

    // The item, whose parameters are being set, as for a Controlled value.
    private readonly IConsumerTaskOwner? owner = ConsumerTasks.CurrentOwner;
    private AccordionItemState<TValue> state;
    private bool disabled;
    private bool applied;
    private bool inSync;

    /// <summary>Initializes a new instance of the <see cref="AccordionItemContext{TValue}"/> class.</summary>
    /// <param name="root">The shared state of the item's root.</param>
    /// <param name="collapsible">The item's collapsible state, which its trigger and panel run on.</param>
    /// <param name="defaultTriggerId">The generated id a trigger without an id of its own renders.</param>
    public AccordionItemContext(AccordionRootContext<TValue> root, CollapsibleRootContext collapsible, string defaultTriggerId)
        : base(defaultTriggerId)
    {
        Root = root;
        Collapsible = collapsible;
        // ACC-STA-03/09, ACC-EDGE-14 (D5 (a)): no root element mirrors the item's status, so its panel reports it.
        collapsible.PanelReportsStatus = true;
        collapsible.OnOpenChange = new EventCallback<ValueChangeEventArgs<bool>>(null, (Func<ValueChangeEventArgs<bool>, Task>)ChainAsync);
        root.AddListener(this);
        collapsibleSubscription = collapsible.Subscribe(OnCollapsibleChanged);
        state = root.GetDefaultClosedItemState();
    }

    /// <summary>Gets the shared state of the item's root.</summary>
    /// <value>The root's context.</value>
    public AccordionRootContext<TValue> Root { get; }

    /// <summary>Gets the item's collapsible state.</summary>
    /// <value>The context the item cascades to its trigger and panel, and to Collapsible parts inside it.</value>
    public CollapsibleRootContext Collapsible { get; }

    /// <summary>Gets the item's identity in the root's value.</summary>
    /// <value>The item's value, or its generated id.</value>
    public TValue Identity { get; private set; } = default!;

    /// <summary>Gets the item's state, which its header and trigger render and its panel extends.</summary>
    /// <value>The current state; a new record after every change.</value>
    public AccordionItemState<TValue> State
    {
        get
        {
            if (!ReferenceEquals(state.Value, Root.Value))
            {
                state = state with { Value = Root.Value };
            }

            return state;
        }
    }

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
    /// <summary>Gets a value indicating whether the item is open in the value the next request starts from, which the next press turns around.</summary>
    public bool LatestOpen => AccordionValues.Contains(Root.LatestValue, Identity);

    /// <summary>Gets or sets the consumer's callback that the item's request runs first.</summary>
    /// <value>The item's <c>OnOpenChange</c>; the latest one is always the one invoked.</value>
    public EventCallback<ValueChangeEventArgs<bool>> OnOpenChange { get; set; }

    /// <inheritdoc />
    public void Dispose()
    {
        Root.RemoveListener(this);
        collapsibleSubscription.Dispose();
    }

    /// <inheritdoc />
    void IAccordionRootListener.OnRootChanged() => Sync();

    /// <summary>Applies the item's parameters of one parameter set.</summary>
    /// <param name="identity">The item's identity.</param>
    /// <param name="itemDisabled">The item's own <c>Disabled</c>.</param>
    public void ApplyParameters(TValue identity, bool itemDisabled)
    {
        Identity = identity;
        disabled = itemDisabled;
        Sync();
    }

    // ACC-STA-13: the item's position in the order its root's registration-only list reported, -1 before the first report.
    /// <summary>Sets the item's index and publishes the new state when it changed.</summary>
    /// <param name="index">The index the list reported for the item, or -1.</param>
    public void SetIndex(int index)
    {
        if (state.Index != index)
        {
            state = state with { Index = index };
            Publish(valueOnly: false);
        }
    }

    private void OnCollapsibleChanged(CollapsibleRootStoreState _)
    {
        if (!inSync)
        {
            Rebuild();
        }
    }

    private void Sync()
    {
        // ACC-API-11: the effective disabled; ACC-STA-04: the derived open flag.
        bool effectiveDisabled = disabled || Root.Disabled;
        bool open = AccordionValues.Contains(Root.Value, Identity);
        inSync = true;
        try
        {
            Collapsible.OpenState.Update(true, open, false, false);
            Collapsible.ApplyParameters(effectiveDisabled, firstSet: !applied);
            applied = true;
        }
        finally
        {
            inSync = false;
        }

        Rebuild();
    }

    private void Rebuild()
    {
        CollapsibleRootStoreState shared = Collapsible.State;
        bool hidden = !shared.Open && !shared.Mounted;
        AccordionItemState<TValue> current = state;
        bool coreChanged = current.Disabled != shared.Disabled
            || current.Orientation != Root.Orientation
            || current.Hidden != hidden
            || current.Open != shared.Open;
        if (!coreChanged)
        {
            if (ReferenceEquals(current.Value, Root.Value))
            {
                return;
            }

            if (!HasStateReader())
            {
                return;
            }

            state = current with { Value = Root.Value };
            Publish(valueOnly: true);
            return;
        }

        state = current with { Value = Root.Value, Disabled = shared.Disabled, Orientation = Root.Orientation, Hidden = hidden, Open = shared.Open };
        Publish(valueOnly: false);
    }

    private Task ChainAsync(ValueChangeEventArgs<bool> args)
    {
        if (!OnOpenChange.HasDelegate)
        {
            return args.Details.IsCanceled ? Task.CompletedTask : Root.RequestAsync(Identity, args.Value, args.Details);
        }

        return ChainSlowAsync(args);
    }

    private async Task ChainSlowAsync(ValueChangeEventArgs<bool> args)
    {
        // ADR 05 Amendments 2026-12-01: the item opens while its callback loads what it shows, as in Base UI.
        await ConsumerTasks.SynchronousPart(OnOpenChange.InvokeAsync(args), owner);
        if (args.Details.IsCanceled)
        {
            return;
        }

        await Root.RequestAsync(Identity, args.Value, args.Details);
    }
}
