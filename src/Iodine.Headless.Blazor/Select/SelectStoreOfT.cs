using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// SEL §4, §7 for a select whose values are TValue. The value is the store's non-reactive context (ADR 05 Amendments
// 2026-10-27's payload rule): two Controlled<T> (the single triple and the multiple triple, ADR 08 Amendments 2026-11-03 (1)),
// with ValueVersion in the record so a part that reads the value selects the counter, never the value.
// - Equality (ADR 08 Amendments 2026-11-03 (2); track 4's ItemEquality): Equality.Is by default, IsItemEqualToValue for two
//   non-null operands, item first; the item values in rendered order as ItemSlot<TValue>, joined by id to the floating
//   handle's order report (ADR 04 Amendments 2026-11-03 (1)); no HashSet<TValue>, no LINQ.
// - "No value" (Base UI's `null` default, SEL-API-02) for a value type: an uncontrolled root without DefaultValue holds
//   none until its first commit (the RadioGroup R1 precedent); a nullable TValue holds null.
// - The selected index (SEL-STA-04..06): recomputed from the value while closed (syncSelectedIndex, SelectRoot.tsx:264-279,
//   which re-runs when the popup closes); while open only the items' claims move it, which the port runs when an item's
//   index or value changed (an order report or a registration), in rendered order (SelectItem.tsx:80-115).
// - Reconciliation (SEL-STA-12..14; SelectPositioner.tsx:141-207) on an order report whose item set differs from the last,
//   never on the first one nor while no item has a value.
/// <summary>Holds the state of one select whose values are <typeparamref name="TValue"/>.</summary>
/// <typeparam name="TValue">The type of the select's values.</typeparam>
internal sealed class SelectStore<TValue> : SelectStore, IControlledValueOwner
{
    private static readonly IReadOnlyList<TValue> s_empty = [];
    private static readonly bool s_nullableValue = ValueNull.IsNull(default(TValue));

    private readonly Dictionary<string, SelectItemRegistration<TValue>> items = new(StringComparer.Ordinal);
    private readonly RegistrationOrder<SelectItemRegistration<TValue>> registrationOrder = new();
    private string[] orderedIds = [];
    private ItemSlot<TValue>[] slots = [];
    private int publishedCount;
    private bool defaultSupplied;
    private bool committedOnce;
    private bool initialCaptured;
    private TValue initialValue = default!;
    private bool initialPresent;
    private IReadOnlyList<TValue> initialValues = s_empty;
    private string? selectedTextId;

    // Issue 311: the index of the item whose text aligned placement measures, the value's match (Base UI's
    // selectedItemTextRef: SelectItem.tsx:108-114 sets it for the claiming item, SelectRoot.tsx:264-270 clears it when the
    // value matches nothing), recomputed when the value, the order or an item's value changes, whether or not open.
    private int? textIndex;
    private string? firstTextId;
    private int? closingIndex;
    private bool closingTextsChanged;

    /// <summary>Occurs when the root received its labels or its label converter again.</summary>
    public event Action? InputsApplied;

    /// <summary>Initializes a new instance of the <see cref="SelectStore{TValue}"/> class.</summary>
    /// <param name="floatingId">The generated id of the popup.</param>
    /// <param name="sessionToken">The session token the root drew.</param>
    /// <param name="logger">The root's logger, or <see langword="null"/>.</param>
    public SelectStore(string floatingId, string sessionToken, ILogger? logger)
        : base(floatingId, sessionToken, logger)
    {
        ValueState = new Controlled<TValue>("Select", "value", logger, this);
        ValuesState = new Controlled<IReadOnlyList<TValue>>("Select", "value", logger, this);
    }

    /// <summary>Gets the single-mode value's controlled-or-uncontrolled state.</summary>
    public Controlled<TValue> ValueState { get; }

    /// <summary>Gets the multiple-mode value's controlled-or-uncontrolled state.</summary>
    public Controlled<IReadOnlyList<TValue>> ValuesState { get; }

    /// <summary>Gets the notification of the parts whose template reads the root's selection.</summary>
    public ReceivedData Data { get; } = new();

    /// <summary>Gets or sets the consumer's single-mode change callback.</summary>
    public EventCallback<ValueChangeEventArgs<TValue>> OnValueChange { get; set; }

    /// <summary>Gets or sets the <c>@bind-Value</c> callback.</summary>
    public EventCallback<TValue> ValueChanged { get; set; }

    /// <summary>Gets or sets the consumer's multiple-mode change callback.</summary>
    public EventCallback<ValueChangeEventArgs<IReadOnlyList<TValue>>> OnValuesChange { get; set; }

    /// <summary>Gets or sets the <c>@bind-Values</c> callback.</summary>
    public EventCallback<IReadOnlyList<TValue>> ValuesChanged { get; set; }

    /// <summary>Gets or sets the item comparer, or <see langword="null"/> for the default.</summary>
    public Func<TValue, TValue, bool>? Comparer { get; set; }

    /// <summary>Gets or sets the function that converts a value to its label.</summary>
    public Func<TValue, string>? ItemToStringLabel { get; set; }

    /// <summary>Gets or sets the function that converts a value to its form string.</summary>
    public Func<TValue, string>? ItemToStringValue { get; set; }

    /// <summary>Gets or sets the label lookup of the root's items.</summary>
    public LabeledItems<TValue> Labels { get; set; }

    /// <summary>Gets the single-mode value.</summary>
    public TValue Value => ValueState.Value;

    /// <summary>Gets the multiple-mode values; the shared empty list when nothing is selected.</summary>
    public IReadOnlyList<TValue> Values => ValuesState.Value ?? s_empty;

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
    /// <summary>Gets or sets the wait for the renders asked for so far, which the hidden inputs supply.</summary>
    public Func<Task>? ReachRenders { get; set; }

    /// <summary>Gets a value indicating whether the single-mode value is a value, rather than Base UI's <c>null</c>.</summary>
    public bool HasValue => ValueState.IsControlled || defaultSupplied || committedOnce;

    /// <summary>Gets the value present on the root's first render.</summary>
    public TValue InitialValue => initialValue;

    /// <summary>Gets the values present on the root's first render.</summary>
    public IReadOnlyList<TValue> InitialValues => initialValues;

    /// <inheritdoc />
    public override string? SelectedTextId => selectedTextId;

    /// <inheritdoc />
    public override string? FirstTextId => firstTextId;

    /// <inheritdoc />
    public override string? FirstItemId => orderedIds.Length > 0 ? orderedIds[0] : null;

    /// <inheritdoc />
    public override int ItemCount => orderedIds.Length;

    /// <summary>Gets the item values in rendered order.</summary>
    public ReadOnlySpan<ItemSlot<TValue>> Slots => slots;

    // A deterministic measure of the registration order's bookkeeping, which SelectRegistryScalingTests reads instead of a
    // wall time (the StoreScalingTests precedent, ADR 05 Amendments 2026-12-01).
    /// <summary>Gets the number of list slots the registration order's bookkeeping has touched since the store was created.</summary>
    /// <value>One per membership test, registration and removal, plus every slot a compaction passes over.</value>
    internal long RegistrySlots => registrationOrder.TouchedSlots;

    /// <summary>Records whether the root's default value was supplied at its first parameter set.</summary>
    /// <param name="supplied">Whether <c>DefaultValue</c> was supplied.</param>
    public void SetDefaultSupplied(bool supplied)
    {
        if (!initialCaptured)
        {
            defaultSupplied = supplied;
        }
    }

    // SEL-STA-31: the value of the first render, never changed afterwards.
    /// <summary>Captures the initial value once, at the root's first parameter set.</summary>
    public void CaptureInitial()
    {
        if (initialCaptured)
        {
            return;
        }

        initialCaptured = true;
        initialValue = Value;
        initialPresent = HasValue && !ValueNull.IsNull(initialValue);
        initialValues = Values;
    }

    // SEL-STA-02 (store.ts:109-119, SelectRoot.tsx:256-258).
    /// <summary>Gets a value indicating whether a value is selected.</summary>
    /// <returns><see langword="false"/> for no value, an empty list in multiple mode, or a value whose form string is empty.</returns>
    public bool ComputeHasSelectedValue()
    {
        if (State.Multiple)
        {
            return Values.Count > 0;
        }

        if (!HasValue || ValueNull.IsNull(Value))
        {
            return false;
        }

        return ValueLabels.StringifyAsValue(Value, ItemToStringValue).Length > 0;
    }

    // SEL-STA-03 (store.ts:135-150).
    /// <summary>Gets a value indicating whether an item's value is the selected value, or one of them.</summary>
    /// <param name="item">The item's value slot.</param>
    /// <returns><see langword="true"/> if the item is selected.</returns>
    public bool IsSelected(in ItemSlot<TValue> item)
    {
        if (!item.Present)
        {
            return false;
        }

        if (State.Multiple)
        {
            return ItemEquality.Includes(Values, item.Value, Comparer);
        }

        if (!HasValue && !s_nullableValue)
        {
            return false;
        }

        return ItemEquality.Compare(item.Value, Value, Comparer);
    }

    /// <summary>Registers an item.</summary>
    /// <param name="registration">The item's registration.</param>
    public void Register(SelectItemRegistration<TValue> registration)
    {
        items[registration.Id] = registration;
        registrationOrder.Add(registration);
    }

    /// <summary>Unregisters an item, unless another registration has since taken its id.</summary>
    /// <param name="registration">The item's registration.</param>
    public void Unregister(SelectItemRegistration<TValue> registration)
    {
        if (items.TryGetValue(registration.Id, out SelectItemRegistration<TValue>? current) && ReferenceEquals(current, registration))
        {
            items.Remove(registration.Id);
        }

        registrationOrder.Remove(registration);
    }

    /// <summary>Gets an item's registration by id.</summary>
    /// <param name="itemId">The item's id.</param>
    /// <returns>The registration, or <see langword="null"/>.</returns>
    public SelectItemRegistration<TValue>? Find(string? itemId) =>
        itemId is not null && items.TryGetValue(itemId, out SelectItemRegistration<TValue>? registration) ? registration : null;

    /// <inheritdoc />
    public override bool IsItemDisabled(string itemId) => State.Disabled || Find(itemId) is { Disabled: true };

    /// <inheritdoc />
    public override void SetItemText(string itemId, string? textId)
    {
        if (Find(itemId) is { } registration && !string.Equals(registration.TextId, textId, StringComparison.Ordinal))
        {
            registration.TextId = textId;
            RefreshTexts();
        }
    }

    // An item's value changed in place (SelectItem.tsx:80-115's claim on a value change): its slot, then the claim. The
    // Select audit's F6 (2026-12-01; ADR 16): a consumer that builds its item values anew on each render re-values every
    // item, so the per-item work is O(1) in single mode, as Base UI's effect is: the item's index is the one the last order
    // report gave it, and the value's match moves with this one item, rescanned only when this item held it and lost it.
    /// <summary>Applies an item's changed value to the rendered-order values and runs its claim.</summary>
    /// <param name="registration">The item's registration.</param>
    public void ItemValueChanged(SelectItemRegistration<TValue> registration)
    {
        int index = registration.Index;
        if (index < 0 || index >= orderedIds.Length || !string.Equals(orderedIds[index], registration.Id, StringComparison.Ordinal))
        {
            return;
        }

        ItemSlot<TValue> slot = registration.Slot;
        slots[index] = slot;
        bool selected = IsSelected(slot);
        Claim(index, slot, selected);

        // Issue 311: a re-valued item may make the value match another item or none (SelectItem.tsx:108-114's claim and
        // SelectRoot.tsx:264-270's clear), whether or not the selected index moved. The match is the first selected item in
        // rendered order (FindSelectionIndex), which every other write keeps current, so only this item can move it.
        if (selected)
        {
            if (textIndex is not int match || index < match)
            {
                textIndex = index;
            }
        }
        else if (textIndex == index)
        {
            textIndex = FindSelectionIndex();
        }

        RefreshTexts();
    }

    /// <inheritdoc />
    public override Task PublishOrderAsync(IReadOnlyList<string> ids)
    {
        string[] previousIds = orderedIds;
        bool changed = !SameIds(previousIds, ids);
        string[] nextIds = new string[ids.Count];
        ItemSlot<TValue>[] nextSlots = new ItemSlot<TValue>[ids.Count];
        for (int i = 0; i < ids.Count; i++)
        {
            nextIds[i] = ids[i];
            nextSlots[i] = Find(ids[i]) is { } registration ? registration.Slot : default;
            if (Find(ids[i]) is { } indexed)
            {
                indexed.Index = i;
            }
        }

        ItemSlot<TValue>[] previousSlots = slots;
        orderedIds = nextIds;
        slots = nextSlots;
        int previousCount = publishedCount;

        // The review of the F5 fix (2026-12-01): an empty report while items are still registered is stale. On Server the
        // module's report of items a batch replaced arrives after C# rendered their successors, and joins to none of them;
        // Base UI's map never holds that state (it changes from the old items to the new ones in one commit). Such a report
        // reconciles nothing, and the map size it would publish is not taken, so the report of the new items is a change
        // from the old, non-empty map.
        bool stale = nextIds.Length == 0 && items.Count > 0;
        publishedCount = stale ? previousCount : nextIds.Length;

        // The items whose index or value changed claim the selected index, in rendered order.
        for (int i = 0; i < nextSlots.Length; i++)
        {
            bool moved = i >= previousIds.Length || !string.Equals(previousIds[i], nextIds[i], StringComparison.Ordinal);
            if (moved || i >= previousSlots.Length || !Equality.Is(previousSlots[i].Value, nextSlots[i].Value))
            {
                Claim(i, nextSlots[i]);
            }
        }

        // PR 403's verifier nit: one scan for the value's match serves the selected-index sync and the texts.
        int? match = FindSelectionIndex();
        SyncSelectedIndex(match);
        textIndex = match;
        RefreshTexts();
        if (changed)
        {
            OrderRevision++;
            TouchText();
        }

        // The Select audit's F5 (2026-12-01; the orchestrator's decision: reproduce Base UI): an emptied list reconciles too.
        // Base UI's value registry keeps its length when its items unmount (`delete values[index]`, SelectItem.tsx:72-78), so
        // a map change to an empty map after a non-empty one finds no value and resets it (SelectPositioner.tsx:141-194).
        Task pending = HighlightFirstItemIfPendingAsync();
        if (!changed || previousCount == 0 || stale)
        {
            return pending;
        }

        return pending.IsCompletedSuccessfully ? ReconcileAsync() : ReconcileAfterAsync(pending);

        async Task ReconcileAfterAsync(Task first)
        {
            await first;
            await ReconcileAsync();
        }
    }

    // The Select audit's F4 (2026-12-01; SEL-PTR-08, SEL-PTR-12, SEL-EVT-04): Base UI's single-mode activation closes inside
    // the click, and its Positioner is inert from that commit (SelectItem.tsx:146-149, SelectPositioner.tsx:132), so no later
    // click reaches an item of the closed popup. On Server the close reaches the browser a round trip later, and a click in
    // that window (the second of a double click) is reported here after the close: it activates nothing, its consumer
    // onclick included, as an inert item hears no click.
    /// <inheritdoc />
    public override Task<bool> ActivateItemAsync(string itemId, EventSnapshot snapshot, bool ignored = false)
    {
        if (!State.Lifecycle.EffectiveOpen || Find(itemId) is not { } registration)
        {
            return Task.FromResult(false);
        }

        if (registration.Activate is { } activate)
        {
            return activate(snapshot, !ignored);
        }

        return ignored ? Task.FromResult(false) : CommitAndRunAsync(registration, snapshot);
    }

    // SEL-FRM-18 (SelectRoot.tsx:536-563): the first item, in rendered order (registration order before the list's first
    // report), whose value text or label text equals the filled text case-insensitively, else whose explicit label does;
    // a null value never matches.
    /// <summary>Finds the item value a browser autofill of the hidden input names.</summary>
    /// <param name="text">The text the browser filled in.</param>
    /// <returns>The matching value, or <see langword="null"/> when no item matches.</returns>
    public ItemSlot<TValue>? MatchAutofill(string text)
    {
        ItemSlot<TValue>? byText = null;
        ItemSlot<TValue>? byLabel = null;
        foreach (SelectItemRegistration<TValue> registration in RenderedOrder())
        {
            ItemSlot<TValue> slot = registration.Slot;
            if (!slot.Present || ValueNull.IsNull(slot.Value))
            {
                continue;
            }

            if (byText is null
                && (string.Equals(ValueLabels.StringifyAsValue(slot.Value, ItemToStringValue), text, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(ValueLabels.StringifyAsLabel(slot.Value, ItemToStringLabel), text, StringComparison.OrdinalIgnoreCase)))
            {
                byText = slot;
            }

            if (byLabel is null && registration.Label is { } label && string.Equals(label, text, StringComparison.OrdinalIgnoreCase))
            {
                byLabel = slot;
            }
        }

        return byText ?? byLabel;
    }

    // SEL-FRM-18 (SelectRoot.tsx:551-561; issue 312, ADR 04 Amendments 2026-11-26, chosen by the user 2026-11-26): the third
    // priority, the first item in rendered order whose rendered label equals the filled text case-insensitively, read from
    // the popup's list handle; that item decides, and a null value matches nothing. The first label match decides even when
    // its item is no longer registered or present, as Base UI's `findIndex` stops there and its values array has a hole.
    /// <summary>Finds the item value a browser autofill names by an item's rendered label.</summary>
    /// <param name="text">The text the browser filled in.</param>
    /// <param name="rendered">The items' ids and rendered labels, in rendered order.</param>
    /// <returns>The matching value, or <see langword="null"/> when no item matches.</returns>
    public ItemSlot<TValue>? MatchRenderedLabel(string text, CompositeListLabels rendered)
    {
        int count = Math.Min(rendered.Ids.Count, rendered.Labels.Count);
        for (int i = 0; i < count; i++)
        {
            if (rendered.Labels[i] is not { } label || !string.Equals(label, text, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            return Find(rendered.Ids[i]) is { Slot: { Present: true } slot } && !ValueNull.IsNull(slot.Value) ? slot : null;
        }

        return null;
    }

    // SEL-KEY-04 (SelectRoot.tsx:392-406): the closed trigger's match is a value request with reason `none`.
    /// <inheritdoc />
    public override Task MatchItemAsync(int index, EventSnapshot snapshot)
    {
        if (index < 0 || index >= slots.Length || !slots[index].Present)
        {
            return Task.CompletedTask;
        }

        return RequestValueAsync(slots[index].Value, new ChangeEventDetails(EventReason.None, snapshot));
    }

    // SEL-KEY-08, SEL-PTR-08, SEL-EVT-05, SEL-EVT-12, SEL-EDGE-06 (SelectItem.tsx:133-151): the commit re-checks the
    // root's disabled and read-only flags; single mode requests the value, then the close with its own details, whether or
    // not the value was canceled.
    /// <summary>Commits an item's activation.</summary>
    /// <param name="registration">The item's registration.</param>
    /// <param name="snapshot">The activation's event.</param>
    /// <returns>A task that completes when the requests have run.</returns>
    public async Task CommitSelectionAsync(SelectItemRegistration<TValue> registration, EventSnapshot? snapshot)
    {
        SelectStoreState state = State;
        if (state.Disabled || state.ReadOnly || registration.Disabled)
        {
            return;
        }

        if (state.Multiple)
        {
            IReadOnlyList<TValue> current = ValuesState.Latest ?? s_empty;
            TValue itemValue = registration.Slot.Value;
            bool selected = registration.Slot.Present && ItemEquality.Includes(current, itemValue, Comparer);
            IReadOnlyList<TValue> next = selected ? ItemEquality.RemoveItem(current, itemValue, Comparer) : Append(current, itemValue);
            await RequestValuesAsync(next, new ChangeEventDetails(EventReason.ItemPress, snapshot));
            return;
        }

        await RequestValueAsync(registration.Slot.Value, new ChangeEventDetails(EventReason.ItemPress, snapshot));
        await RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.ItemPress, snapshot));
    }

    // SEL-EVT-01..03 (SelectRoot.tsx:330-340): the consumer's callback first; a cancel stops the commit.
    /// <summary>Runs the single-mode value request.</summary>
    /// <param name="next">The requested value.</param>
    /// <param name="details">The request's details.</param>
    /// <returns><see langword="true"/> if the request was not canceled.</returns>
    public async Task<bool> RequestValueAsync(TValue next, ChangeEventDetails details)
    {
        if (!await ValueState.NotifyAsync(next, details, OnValueChange))
        {
            return false;
        }

        bool had = HasValue;
        TValue previous = Value;
        await ValueState.CommitAsync(next, ValueChanged);
        if (!ValueState.IsControlled)
        {
            committedOnce = true;
        }

        if (had != HasValue || !Equality.Is(previous, Value))
        {
            ValueApplied();
        }

        return true;
    }

    /// <summary>Runs the multiple-mode value request.</summary>
    /// <param name="next">The requested values.</param>
    /// <param name="details">The request's details.</param>
    /// <returns><see langword="true"/> if the request was not canceled.</returns>
    public async Task<bool> RequestValuesAsync(IReadOnlyList<TValue> next, ChangeEventDetails details)
    {
        if (!await ValuesState.NotifyAsync(next, details, OnValuesChange))
        {
            return false;
        }

        IReadOnlyList<TValue>? previous = ValuesState.Value;
        await ValuesState.CommitAsync(next, ValuesChanged);
        if (!ReferenceEquals(previous, ValuesState.Value))
        {
            ValueApplied();
        }

        return true;
    }

    // A controlled value the root received, or a committed one: one write with the new counter, the selected flag and,
    // while closed, the selected index (SEL-EVT-06, SEL-STA-04).
    /// <summary>Reports that the root received its labels or its label converter again, for the label a value part shows.</summary>
    public void NotifyInputsApplied() => InputsApplied?.Invoke();

    /// <summary>Publishes a value that changed, its counter and what depends on it.</summary>
    public void ValueApplied()
    {
        SelectStoreState state = State;
        bool open = state.Lifecycle.EffectiveOpen;
        int? match = FindSelectionIndex();
        int? index = open ? state.SelectedIndex : match;
        Write(state with { ValueVersion = state.ValueVersion + 1, HasSelectedValue = ComputeHasSelectedValue(), SelectedIndex = index });
        textIndex = match;

        // While open the texts move without the counter: placement runs once per open (SelectPopup.tsx:407-419 does not
        // depend on the texts), and the next open's sync sends them; a value change renders no positioner.
        if (open)
        {
            UpdateTexts();
            return;
        }

        RefreshTexts();
    }

    // The root's configuration that changes item equality or the mode re-runs the closed sync (its deps: multiple, value,
    // isItemEqualToValue, open).
    /// <summary>Recomputes the selected index after the comparer, the mode or the open state changed.</summary>
    public void SyncSelectedIndex() => SyncSelectedIndex(FindSelectionIndex());

    // SEL-STA-04: the closed sync runs again once the popup is closed. PR 379's verifier nit: the close's index and texts are
    // resolved here, between the accepted request and its write, so WithCommittedOpen only reads them.
    /// <inheritdoc />
    protected override void BeforeDispatch(bool open, OpenChangeEventDetails details)
    {
        base.BeforeDispatch(open, details);
        if (!open)
        {
            closingIndex = FindSelectionIndex();
            textIndex = closingIndex;
            closingTextsChanged = UpdateTexts();
        }
    }

    /// <inheritdoc />
    Task IControlledValueOwner.ReachAnswerAsync(object state) => ReferenceEquals(state, ValuesState) ? ReachRenders?.Invoke() ?? Task.CompletedTask : Task.CompletedTask;

    // Issue 311: the closed sync moves the selected index a value changed while open left behind, and the text the next
    // aligned placement measures moves with it, in the same write.
    /// <inheritdoc />
    private protected override SelectStoreState WithCommittedOpen(SelectStoreState state, SelectStoreState applied, in PopupLifecycleState lifecycle, bool open, OpenChangeEventDetails details)
    {
        SelectStoreState next = applied with { Lifecycle = lifecycle };
        if (open)
        {
            return next;
        }

        SelectStoreState closed = next with { SelectedIndex = closingIndex };
        return closingTextsChanged ? closed with { TextVersion = closed.TextVersion + 1 } : closed;
    }

    private async Task<bool> CommitAndRunAsync(SelectItemRegistration<TValue> registration, EventSnapshot snapshot)
    {
        await CommitSelectionAsync(registration, snapshot);
        return false;
    }

    private static IReadOnlyList<TValue> Append(IReadOnlyList<TValue> current, TValue value)
    {
        TValue[] next = new TValue[current.Count + 1];
        for (int i = 0; i < current.Count; i++)
        {
            next[i] = current[i];
        }

        next[current.Count] = value;
        return next;
    }

    private static bool SameIds(string[] previous, IReadOnlyList<string> next)
    {
        if (previous.Length != next.Count)
        {
            return false;
        }

        for (int i = 0; i < previous.Length; i++)
        {
            if (!string.Equals(previous[i], next[i], StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    // The sync over the value's match, already found.
    private void SyncSelectedIndex(int? index)
    {
        SelectStoreState state = State;
        if (state.Lifecycle.EffectiveOpen)
        {
            // PR 379's verifier nit: the selected index waits for the close (SEL-STA-04), but the text the next aligned
            // placement measures follows the value's new match while open, as an item's selectedItemTextRef does
            // (SelectItem.tsx:108-114); without the counter, as ValueApplied's open path.
            textIndex = index;
            UpdateTexts();
            return;
        }

        if (state.SelectedIndex != index)
        {
            Write(state with { SelectedIndex = index });
            textIndex = index;
            RefreshTexts();
        }
    }

    private int? FindSelectionIndex()
    {
        if (State.Multiple)
        {
            return ItemEquality.FindSelectionIndex(slots, Values, Comparer);
        }

        if (!HasValue && !s_nullableValue)
        {
            return null;
        }

        return ItemEquality.FindSelectionIndex(slots, Value, Comparer);
    }

    // SEL-STA-05/06 (SelectItem.tsx:80-115): single mode claims for a matching item; multiple mode resolves the anchor.
    private void Claim(int index, in ItemSlot<TValue> slot) => Claim(index, slot, !State.Multiple && IsSelected(slot));

    // `selected` is the item's IsSelected, which single mode's claim reads.
    private void Claim(int index, in ItemSlot<TValue> slot, bool selected)
    {
        SelectStoreState state = State;
        int? next = state.SelectedIndex;
        if (state.Multiple)
        {
            next = slot.Present ? ItemEquality.ResolveSelectedIndex(index, slot.Value, slots, Values, Comparer, state.SelectedIndex) : state.SelectedIndex;
        }
        else if (selected)
        {
            next = index;
        }

        if (next != state.SelectedIndex)
        {
            Write(state with { SelectedIndex = next });
        }
    }

    // SEL-STA-12/13 (SelectPositioner.tsx:141-194). SEL-STA-14's "value registry is empty" is a list whose items all lack a
    // value; an emptied list is not empty there (F5 above).
    private async Task ReconcileAsync()
    {
        if (slots.Length > 0 && !AnyPresent())
        {
            return;
        }

        ChangeEventDetails details = new(EventReason.None);
        SelectStoreState state = State;
        if (!state.Multiple)
        {
            if (!HasValue || ValueNull.IsNull(Value) || ItemEquality.FindItemIndex(slots, Value, Comparer) != -1)
            {
                return;
            }

            bool hasInitial = initialPresent && ItemEquality.FindItemIndex(slots, initialValue, Comparer) != -1;
            TValue next = hasInitial ? initialValue : default!;
            await RequestValueAsync(next, details);
            if (!hasInitial)
            {
                ClearSelectedIndex();
            }

            return;
        }

        IReadOnlyList<TValue>? values = ValuesState.Value;
        if (values is null)
        {
            return;
        }

        int kept = 0;
        for (int i = 0; i < values.Count; i++)
        {
            if (ItemEquality.FindItemIndex(slots, values[i], Comparer) != -1)
            {
                kept++;
            }
        }

        if (kept == values.Count)
        {
            return;
        }

        TValue[] filtered = kept == 0 ? [] : new TValue[kept];
        int at = 0;
        for (int i = 0; i < values.Count; i++)
        {
            if (ItemEquality.FindItemIndex(slots, values[i], Comparer) != -1)
            {
                filtered[at++] = values[i];
            }
        }

        await RequestValuesAsync(filtered, details);
        if (kept == 0)
        {
            ClearSelectedIndex();
        }
    }

    private void ClearSelectedIndex()
    {
        if (State.SelectedIndex is not null)
        {
            Write(State with { SelectedIndex = null });
            textIndex = null;
            RefreshTexts();
        }
    }

    private bool AnyPresent()
    {
        for (int i = 0; i < slots.Length; i++)
        {
            if (slots[i].Present)
            {
                return true;
            }
        }

        return false;
    }

    private IEnumerable<SelectItemRegistration<TValue>> RenderedOrder()
    {
        if (orderedIds.Length > 0)
        {
            for (int i = 0; i < orderedIds.Length; i++)
            {
                if (Find(orderedIds[i]) is { } registration)
                {
                    yield return registration;
                }
            }

            yield break;
        }

        foreach (SelectItemRegistration<TValue> registration in registrationOrder)
        {
            yield return registration;
        }
    }

    // SEL-POS-07 step 2's references: the selected item's text, else the first item's; the counter tells the
    // positioner to send them again.
    private void RefreshTexts()
    {
        SelectStoreState state = State;
        SelectStoreState next = WithTexts(state);
        if (!ReferenceEquals(next, state))
        {
            Write(next);
        }
    }

    // The texts of the value's match and of the first item; a state with the text counter moved when either changed, else
    // `state` itself (issue 311: a write that moves the selected index carries its texts).
    private SelectStoreState WithTexts(SelectStoreState state) =>
        UpdateTexts() ? state with { TextVersion = state.TextVersion + 1 } : state;

    // Resolves the two texts; whether either changed.
    private bool UpdateTexts()
    {
        int? index = textIndex;
        string? selected = index is int at && at >= 0 && at < orderedIds.Length ? Find(orderedIds[at])?.TextId : null;
        string? first = orderedIds.Length > 0 ? Find(orderedIds[0])?.TextId : null;
        if (string.Equals(selected, selectedTextId, StringComparison.Ordinal) && string.Equals(first, firstTextId, StringComparison.Ordinal))
        {
            return false;
        }

        selectedTextId = selected;
        firstTextId = first;
        return true;
    }
}

/// <summary>What a select item registers with its store: its id, its value and what activation and placement read.</summary>
/// <typeparam name="TValue">The type of the select's values.</typeparam>
/// <param name="id">The id the item renders.</param>
internal sealed class SelectItemRegistration<TValue>(string id) : IRegistrationSlot
{
    /// <summary>Gets the id the item renders.</summary>
    public string Id { get; } = id;

    /// <summary>Gets or sets the item's value slot: absent for an omitted value of a non-nullable type.</summary>
    public ItemSlot<TValue> Slot { get; set; }

    /// <summary>Gets or sets the item's explicit label, or <see langword="null"/>.</summary>
    public string? Label { get; set; }

    /// <summary>Gets or sets a value indicating whether the item is disabled, its own flag or the root's.</summary>
    public bool Disabled { get; set; }

    /// <summary>Gets or sets the id of the item's text element, or <see langword="null"/>.</summary>
    public string? TextId { get; set; }

    /// <summary>Gets or sets the item's index in rendered order, or -1 before the list reported it.</summary>
    public int Index { get; set; } = -1;

    /// <inheritdoc />
    public int RegistrationSlot { get; set; } = -1;

    /// <summary>
    /// Gets or sets the item's activation: its consumer <c>onclick</c>, then the commit when the second argument is
    /// <see langword="true"/>; the result is whether the consumer vetoed it.
    /// </summary>
    public Func<EventSnapshot, bool, Task<bool>>? Activate { get; set; }
}
