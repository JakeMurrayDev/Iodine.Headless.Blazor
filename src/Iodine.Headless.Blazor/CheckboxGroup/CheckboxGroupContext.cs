using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

// checkbox-group §11 (the CheckboxGroupContext a Checkbox.Root reads); checkbox-group/CheckboxGroupContext.ts. Design point
// G1 of M2 track 6 (settled by the orchestrator 2026-10-23): a plain listener list cascaded fixed (ADR 16 rule 9), the Switch and Checkbox
// pattern. A change of the value, AllValues, the disabled state or the parent's member ids notifies every box, which
// compares what it renders and renders only when that changed.
/// <summary>The state a checkbox group shares with the boxes in its subtree.</summary>
internal sealed class CheckboxGroupContext
{
    private readonly ListenerList<Action> listeners = new();
    private readonly RegistrationOrder<CheckableFieldBehavior> members = new();

    /// <summary>Initializes a new instance of the <see cref="CheckboxGroupContext"/> class.</summary>
    /// <param name="initialValue">The group's value at its first render.</param>
    /// <param name="request">Runs the group's half of a box's request: its change callback, then its commit.</param>
    /// <param name="boxRendered">Runs the group's work that follows a box's render.</param>
    public CheckboxGroupContext(IReadOnlyList<string> initialValue, Func<IReadOnlyList<string>, ChangeEventDetails, Task<bool>> request, Action boxRendered)
    {
        Value = initialValue;
        Request = request;
        BoxRendered = boxRendered;
        Parent = new CheckboxGroupParent(initialValue);
        Parent.ChildIdsChanged += Notify;
    }

    /// <summary>Gets the group's value.</summary>
    /// <value>The identities of the ticked members.</value>
    public IReadOnlyList<string> Value { get; private set; }

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
    /// <summary>Gets the state that holds the group's value, which knows the last request while the render that brings its answer is held back.</summary>
    public Controlled<IReadOnlyList<string>>? ValueState { get; init; }

    /// <summary>Gets the value a box's request starts from.</summary>
    /// <value>What the last request asked for while the render that brings its answer is held back; otherwise, <see cref="Value"/>.</value>
    public IReadOnlyList<string> Latest => ValueState is { AwaitsAnswer: true } state ? state.Latest ?? [] : Value;

    /// <summary>Gets the identities of all members.</summary>
    /// <value>The list, or <see langword="null"/> when the group has no parent behavior.</value>
    public IReadOnlyList<string>? AllValues { get; private set; }

    /// <summary>Gets a value indicating whether every box of the group is disabled.</summary>
    /// <value>The group's effective disabled state.</value>
    public bool Disabled { get; private set; }

    /// <summary>Gets the parent algorithm and the members' registries.</summary>
    /// <value>The group's parent state.</value>
    public CheckboxGroupParent Parent { get; }

    /// <summary>Gets the group's half of a box's request.</summary>
    /// <value>A function that receives the proposed value and the box's details and returns whether the value was committed.</value>
    public Func<IReadOnlyList<string>, ChangeEventDetails, Task<bool>> Request { get; }

    // A commit renders the boxes whose state changed, not the group (design point G1), so the group's value reaction runs
    // after the first of those renders, where the group's own render would have run it.
    /// <summary>Gets the group's work that follows a box's render, which a box runs after each of its renders.</summary>
    /// <value>An action that runs the value reaction when the value changed since it last ran.</value>
    public Action BoxRendered { get; }

    /// <summary>Gets or sets the labelable scope the group renders in.</summary>
    /// <value>The scope, or <see langword="null"/> outside a field; a box that shares it claims no control id.</value>
    public LabelableScope? Scope { get; set; }

    /// <summary>Gets or sets the group's flush of the value reaction it owes.</summary>
    /// <value>The group's work, or <see langword="null"/>.</value>
    public Action? ValueReaction { get; set; }

    /// <summary>Gets a value indicating whether the boxes are notified to send their hidden inputs' states (<see cref="SyncBoxInputs"/>).</summary>
    public bool SyncingInputs { get; private set; }

    // A deterministic measure of the registry's bookkeeping, which CheckboxGroupRegistryScalingTests reads instead of a wall
    // time (the StoreScalingTests precedent, ADR 05 Amendments 2026-12-01).
    /// <summary>Gets the number of list slots the member registry's bookkeeping has touched since the context was created.</summary>
    /// <value>One per membership test, addition and removal, plus every slot a compaction passes over.</value>
    internal long RegistrySlots => members.TouchedSlots;

    // A deterministic measure of the listener list's bookkeeping, which CheckboxGroupListenerTests reads instead of a wall time
    // (the StoreScalingTests precedent, ADR 05 Amendments 2026-12-01).
    /// <summary>Gets the number of list slots the listener list's bookkeeping has touched since the context was created.</summary>
    /// <value>One per listener added, looked up or removed, plus every slot a scan for a listener, a compaction or a re-indexing passes over.</value>
    internal long ListenerSlots => listeners.TouchedSlots;

    // CKG §8 (the validation registry keyed by identity): the members whose hidden inputs are the field's validation inputs,
    // in registration order, with the identity each registered for the form projection (CKG-FRM-03).
    /// <summary>Adds or updates a member whose hidden input is one of its field's validation inputs.</summary>
    /// <param name="behavior">The member's field behavior.</param>
    /// <param name="identity">The member's identity, or <see langword="null"/> when it has none, which the projection never lists.</param>
    public void RegisterMember(CheckableFieldBehavior behavior, string? identity)
    {
        // A registered member keeps its place and takes the new identity.
        behavior.GroupIdentity = identity;
        members.Add(behavior);
    }

    /// <summary>Removes a member added with <see cref="RegisterMember"/>.</summary>
    /// <param name="behavior">The member's field behavior.</param>
    public void UnregisterMember(CheckableFieldBehavior behavior) => members.Remove(behavior);

    // ADR 05 Amendments 2026-12-03: a member's onBlur commit runs the group's value reaction first when it is still owed.
    /// <summary>Runs now the value reaction the group owes for its value, when one is owed.</summary>
    public void FlushValueReaction() => ValueReaction?.Invoke();

    /// <summary>Sends every member's hidden input state, as the members' after-renders do.</summary>
    public void SyncMemberInputs()
    {
        foreach (CheckableFieldBehavior member in members)
        {
            member.SyncInput?.Invoke();
        }
    }

    // ADR 04 Amendments 2026-12-24, "a submission waits for a box C# has yet to answer". The member registry has the boxes in a field alone.
    /// <summary>Sends the hidden input state of every box, the parent's and those outside a field as well.</summary>
    public void SyncBoxInputs()
    {
        SyncingInputs = true;
        try
        {
            Notify();
        }
        finally
        {
            SyncingInputs = false;
        }
    }

    // DP6 for a group: a commit reads every member input's native state from a fresh report.
    /// <summary>Brings the native state of every member's hidden input up to date.</summary>
    /// <returns>A task that completes when every member's input has reported.</returns>
    public Task RefreshMembersAsync()
    {
        if (members.Count == 0)
        {
            return Task.CompletedTask;
        }

        Task[]? refreshes = members.Count == 1 ? null : new Task[members.Count];
        int next = 0;
        foreach (CheckableFieldBehavior member in members)
        {
            if (refreshes is null)
            {
                return member.RefreshInputAsync();
            }

            refreshes[next++] = member.RefreshInputAsync();
        }

        return refreshes is null ? Task.CompletedTask : AwaitInTurnAsync(refreshes);
    }

    // CKG-FRM-03; checkbox-group/CheckboxGroup.tsx:100-118 (getFormValue).
    /// <summary>Projects the value onto the members whose hidden inputs are checked and eligible, in value order.</summary>
    /// <param name="value">The group's value.</param>
    /// <returns>The projection.</returns>
    public IReadOnlyList<string> Project(IReadOnlyList<string> value)
    {
        List<string> projected = [];
        foreach (string entry in value)
        {
            foreach (CheckableFieldBehavior member in members)
            {
                if (string.Equals(member.GroupIdentity, entry, StringComparison.Ordinal) && member.Checked && member.ValidationInput.State.Eligible)
                {
                    projected.Add(entry);
                    break;
                }
            }
        }

        return projected;
    }

    /// <summary>Takes the group's state and notifies the boxes when it changed.</summary>
    /// <param name="value">The value.</param>
    /// <param name="allValues">The identities of all members, or <see langword="null"/>.</param>
    /// <param name="disabled">The group's effective disabled state.</param>
    /// <param name="received">
    /// <see langword="true"/> when the group received a list from its consumer again, who may have changed it in place: the
    /// boxes are notified even for the same lists, and each renders only when its own state changed.
    /// </param>
    public void SetState(IReadOnlyList<string> value, IReadOnlyList<string>? allValues, bool disabled, bool received = false)
    {
        if (!received && ReferenceEquals(value, Value) && ReferenceEquals(allValues, AllValues) && disabled == Disabled)
        {
            return;
        }

        Value = value;
        AllValues = allValues;
        Disabled = disabled;
        Notify();
    }

    /// <summary>Adds a listener that runs after every change of the group's state.</summary>
    /// <param name="listener">The listener.</param>
    public void AddListener(Action listener) => listeners.Add(listener);

    /// <summary>Removes a listener added with <see cref="AddListener"/>.</summary>
    /// <param name="listener">The listener.</param>
    public void RemoveListener(Action listener) => listeners.Remove(listener);

    /// <summary>Gets the fragment that cascades this context to <paramref name="content"/>.</summary>
    /// <param name="content">The content that receives the context.</param>
    /// <returns>The fragment.</returns>
    internal RenderFragment Cascade(RenderFragment? content) => builder =>
    {
        builder.OpenComponent<CascadingValue<CheckboxGroupContext>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<CheckboxGroupContext>.Value), this);
        builder.AddComponentParameter(2, nameof(CascadingValue<CheckboxGroupContext>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<CheckboxGroupContext>.ChildContent), content);
        builder.CloseComponent();
    };

    // Every refresh is requested before the first await; awaiting them in turn, rather than with Task.WhenAll, resumes on
    // the renderer's dispatcher after each report instead of on the thread pool.
    private static async Task AwaitInTurnAsync(Task[] refreshes)
    {
        foreach (Task refresh in refreshes)
        {
            await refresh.ConfigureAwait(true);
        }
    }

    private void Notify()
    {
        // A listener may remove itself or another (a box disposed by the render it triggers), or add one: the pass
        // runs, last added first, the listeners added before it began, and skips one removed before its turn
        // (ListenerList, ADR 16).
        foreach (Action listener in listeners.InReverse())
        {
            listener();
        }
    }
}
