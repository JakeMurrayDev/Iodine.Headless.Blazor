using System.Globalization;
using System.Runtime.InteropServices;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// CMB §4 (combobox/store.ts; AriaCombobox.tsx's commands setOpen, setInputValue, setSelectedValue, setIndices,
// handleSelection, forceMount). ADR 05 Amendments 2026-11-03: the store derives from the open lifecycle; RunConsumerStepAsync
// carries setOpen's extras (AriaCombobox.tsx:759-852) and the relay follows the commit (FLT-EVT-02's note). It implements
// IFloatingNodeContext (M5 track 2's design point 5, settled by the orchestrator 2026-11-04), so the store's fixed cascade
// carries the floating node to a popup nested inside. The non-generic base is what every part that does not handle a value
// reads (the TabsRootContext / RadioGroup R7 precedent, ADR 08 Amendments 2026-10-26); CascadingValue<ComboboxStore<TValue>>
// supplies it by assignability.
/// <summary>The store of a combobox-family root, independent of the type of its values.</summary>
internal abstract class ComboboxStore : PopupLifecycleStore<ComboboxStoreState>, IFloatingNodeContext
{
    // NotifyInputValueCommitted's deferral during a typed change (DeferInputValueCommitted).
    private int inputCommitDeferrals;

    private bool inputCommitDeferred;

    private int emptyParts;

    // The F6 follow-up (ADR 04 Amendments 2026-12-02): each mounted List part with the membership revision it last rendered,
    // and the revision the newest typed report that changed the filtered items left (-1 for none waited for).
    private readonly Dictionary<object, int> renderedLists = [];

    private int typedMembership = -1;

    // The review of issues 541, 544 and 545 (2026-12-21): whether the last List part unmounted and none has mounted since. A typed
    // change that opens the popup again renders the input before the Portal's content, so the acknowledgement waits for the List
    // the open mounts, as it waits for a mounted one's render.
    private bool listUnmounted;

    private int popupParts;

    // The newest Enter the page keeps, and the newest of those that are older than a value the application set on its own.
    private int keptEnter;

    private int overtakenEnter;

    // The removals of the chips whose remove button was pressed behind keys that have still to run, by the page's number.
    private readonly SortedDictionary<int, Func<Task>> heldRemovals = [];

    // The unmount's cleanups that have started and not given the input its text (UnmountCleanupPending).
    private int unmountCleanups;

    private bool inputFocusPending;

    private int highlightCallbacks;

    /// <summary>Occurs when a part that the session's options read registered or left, such as an empty state.</summary>
    public event Action? SessionInputsChanged;

    /// <summary>Occurs when the committed input text changed, for the input's <c>value</c> writer.</summary>
    public event Action? InputValueCommitted;

    /// <summary>Occurs when the mounted lists have rendered the filtered items, or the last list left, after they had not.</summary>
    public event Action? ItemsRendered;

    /// <summary>Occurs after a close by focus-out or an outside press while the input is inside the popup, for the field's touched state.</summary>
    public event Action? ClosedFromInsidePopup;

    // The review of the issue 541, 544 and 545 fixes (2026-12-21): the input sends the highlighted index with the text a highlight
    // writes (ComboboxOptions.Highlighted); while a highlight's callbacks run, the text may not be written yet.
    /// <summary>Occurs when the callbacks of the highlights reported last have run, and the label a highlight fills the input with is written.</summary>
    public event Action? HighlightAnswered;

    /// <summary>Occurs when the unmount's cleanup has given the input its text, for the input's update.</summary>
    public event Action? UnmountCleanupEnded;

    /// <summary>Initializes a new instance of the <see cref="ComboboxStore"/> class.</summary>
    /// <param name="state">The initial state.</param>
    /// <param name="family">The family whose parts the diagnostics name.</param>
    /// <param name="sessionToken">The interactions session's token.</param>
    /// <param name="logger">The root's logger.</param>
    protected ComboboxStore(ComboboxStoreState state, string family, string sessionToken, ILogger? logger)
        : base(state, family, sessionToken, inert: false, logger)
    {
        Family = family;
    }

    /// <summary>Gets the family whose parts the diagnostics name: <c>Combobox</c> or <c>Autocomplete</c>.</summary>
    public string Family { get; }

    // CMB-API-52, FLT-FOC-10: Base UI records the close type of what closes through the floating root: the trigger's press, the
    // dismissals and focus leaving. An item press, Enter without a highlight and the popup's own dismiss buttons call the root's
    // setOpen, which skips the event that records it (Select's known gap, SEL-EVT-17), so they have none here either.
    /// <summary>Gets the event that closed the popup, or <see langword="null"/> while open and after a close without one.</summary>
    public EventSnapshot? CloseEvent { get; private set; }

    /// <inheritdoc />
    protected override bool RecordsBoundRequests => true;

    /// <summary>Gets the list navigation context the list's handles join.</summary>
    public abstract ListNavigationContext ListNavigation { get; }

    /// <summary>Gets the labels of the filtered items, for the closed trigger's typeahead.</summary>
    public abstract IReadOnlyList<string?> FilteredLabels { get; }

    /// <summary>Gets the typeahead the trigger runs on the closed list, or <see langword="null"/> while it is off.</summary>
    public abstract CompositeTypeaheadOptions? TriggerTypeahead { get; }

    /// <summary>
    /// Gets the number of the last input report C# had received when it last committed the input text, which the input's
    /// writer compares with its newest report (the Combobox audit's F4, 2026-12-01).
    /// </summary>
    public abstract int InputAck { get; }

    // The F6 follow-up (ADR 04 Amendments 2026-12-02; `menu-filter`'s acknowledged-edit rule of 2026-12-01): Base UI filters in
    // the change's handler, so a key after a query meets the query's items. The input's handle replays the keys pressed while
    // a report was on its way once C# acknowledges it, so the acknowledgement must reach the page after the List's render of
    // the items the report left; on Server an interop call goes at once while a render can wait for the acknowledgements of
    // earlier batches (just after an open, many are in flight).
    /// <summary>Gets a value indicating whether a mounted list, or the list an open mounts again, has not rendered the filtered items a typed report left yet.</summary>
    public bool ItemsRenderPending
    {
        get
        {
            if (typedMembership < 0)
            {
                return false;
            }

            if (renderedLists.Count == 0)
            {
                return listUnmounted && State.Lifecycle.EffectiveOpen;
            }

            foreach (int rendered in renderedLists.Values)
            {
                if (rendered < typedMembership)
                {
                    return true;
                }
            }

            return false;
        }
    }

    // The review of issues 541, 544 and 545 (2026-12-21; settled by that fix, not by the owner, who may overturn it): Base UI
    // writes an Autocomplete's inline completion in the commit of the typed text (AriaCombobox.tsx:1104-1113, AutocompleteRoot.tsx:
    // 90-105), so the key after a letter edits the completion. Here the completion follows the list's answer to the highlight,
    // a round trip after the typed report on Server, so the input's acknowledgement, which releases the keys typed behind the
    // text, waits for it as it waits for the items (ItemsRenderPending), within the same bound.
    /// <summary>Gets a value indicating whether the inline completion a typed text's first match brings has still to be written.</summary>
    public abstract bool CompletionPending { get; }

    // ADR 04 Amendments 2026-12-23: Base UI highlights the first match in the commit of the typed text, so the key behind the text
    // meets it. Where the text changes the items of a list that is mounted, C# highlights at the root's next boundary, which on
    // Server comes a round trip after the render, so the answer to the keys that wait at the input waits for it. The same holds for the
    // chosen item an emptied text highlights again (Amendments 2026-12-24, "the keys behind an emptied text start from the chosen item").
    /// <summary>Gets a value indicating whether the highlight a typed text leaves, on its first match or on the chosen item, has still to be asked for.</summary>
    public abstract bool QueryHighlightPending { get; }

    /// <summary>Gets or sets the chips of the mounted Chips part; <see langword="null"/> without one.</summary>
    public ComboboxChipsContext? Chips { get; set; }

    /// <summary>Gets a value indicating whether a list part is mounted, shown or not.</summary>
    public bool HasListPart => renderedLists.Count > 0;

    /// <summary>Gets the selected values as a chip that renders now shows them.</summary>
    /// <value>The same record until the values change.</value>
    public abstract ComboboxChipValues ChipValues { get; }

    /// <summary>Gets a value indicating whether a mounted list shows items the page renders itself, with neither items nor filtered items on the root.</summary>
    public bool PageRendersListItems => renderedLists.Count > 0 && !KnowsCandidates;

    // CMB-STA-30, ADR 04 Amendments 2026-12-21: Base UI unmounts and gives the input its text in one commit.
    /// <summary>
    /// Gets a value indicating whether the popup has unmounted and the unmount's cleanup has not yet given the input its text;
    /// the input's update says the popup unmounted once both are done.
    /// </summary>
    public bool UnmountCleanupPending => unmountCleanups > 0;

    /// <summary>Gets the number of the last text received from the page.</summary>
    public abstract int ReceivedText { get; }

    /// <summary>Gets a task that completes once the latest input change's handler has run.</summary>
    public abstract Task InputChangeSettled { get; }

    /// <summary>Gets a task that completes once the clicks on items that wait for the page's answer have run or been dropped.</summary>
    public Task ItemPressSettled { get; protected set; } = Task.CompletedTask;

    /// <summary>Gets or sets the input's question to the page, by a press's number, whether the item its click went to still shows what it did.</summary>
    public Func<int, Task<bool>>? AskItemPress { get; set; }

    /// <summary>Gets a value indicating whether the root has the candidates itself, from its items or filtered items.</summary>
    protected abstract bool KnowsCandidates { get; }

    /// <summary>Gets a value indicating whether pressing the input opens the popup.</summary>
    public abstract bool OpenOnInputClick { get; }

    /// <summary>Gets the engine's ARIA autocomplete mode.</summary>
    public abstract ComboboxAriaAutoComplete AriaAutoComplete { get; }

    // AUT-STA-08, KEY-07 (AriaCombobox.tsx:854-877, ComboboxInput.tsx:351-364; design point 1 (ii) of M5 track 11, settled by
    // the orchestrator 2026-11-12): in None mode the engine keeps the last activated item's value, which no part exposes.
    /// <summary>Gets a value indicating whether a selection-less root keeps the value of an item activated since the last closed Escape.</summary>
    public abstract bool HasActivatedValue { get; }

    /// <summary>Gets a value indicating whether the consumer owns the input text.</summary>
    public abstract bool InputControlled { get; }

    /// <summary>Gets when the engine highlights the first item by itself.</summary>
    public abstract ComboboxAutoHighlightMode AutoHighlight { get; }

    /// <summary>Gets a value indicating whether a highlight writes the item's label into the input, an Autocomplete's inline completion.</summary>
    public abstract bool HighlightFillsInput { get; }

    /// <summary>Gets a value indicating whether the callbacks of a highlight run, which may still write its label into the input.</summary>
    public bool HighlightCallbacksRunning => highlightCallbacks > 0;

    /// <summary>Gets the name the value is submitted under, the root's or its field's.</summary>
    public abstract string? Name { get; }

    /// <summary>Gets or sets the root's reaction to a focus loss of its input or trigger: touched, and a commit in onBlur mode.</summary>
    public Action? ControlBlurred { get; set; }

    /// <summary>Gets or sets the route of an exception of work the store starts outside a request, to the root.</summary>
    public Func<Exception, Task>? DispatchException { get; set; }

    /// <summary>Gets or sets what completes once the renders asked for so far have run, at once where they have.</summary>
    public Func<Task>? ReachRenders { get; set; }

    /// <summary>Gets or sets the root's hidden validation input, whose form an item press of a root that submits on item click submits first.</summary>
    public ElementReference? HiddenInput { get; set; }

    /// <summary>Gets or sets a value indicating whether the list sits inside another popup, such as a Dialog's, that hides it on close.</summary>
    public bool ListInsideOtherPopup { get; set; }
    /// <summary>Gets the id of the form that owns the hidden input.</summary>
    public abstract string? Form { get; }

    /// <summary>Gets a value indicating whether a value is required.</summary>
    public bool Required => State.Required;

    /// <summary>Gets a value indicating whether an empty-state part is mounted.</summary>
    public bool EmptyMounted => emptyParts > 0;

    // AUT-PTR-02 (AriaCombobox.tsx:866-868, popupRef.current; design point 1 (iii) of M5 track 11).
    /// <summary>Gets a value indicating whether a popup part is mounted.</summary>
    public bool PopupMounted => popupParts > 0;

    /// <summary>Runs the input's change: the text, then the clears, the open and the highlight it implies.</summary>
    /// <param name="text">The input's text after the change.</param>
    /// <param name="typed">Whether the change is typed input.</param>
    /// <param name="composing">Whether a composition is in progress, so the text is not committed yet.</param>
    /// <param name="event">The <c>input</c> or <c>compositionend</c> event.</param>
    /// <param name="seq">The report's number, which the committed text acknowledges to the input's writer.</param>
    /// <param name="compositionEnd">Whether the change is a composition's end, which only writes the text.</param>
    /// <param name="acted">Whether the person pressed something or cleared since a text that is sent again was typed.</param>
    /// <param name="closed">Whether the person has left the input or pressed Escape since a text that is sent again was typed.</param>
    /// <returns>A task that completes when the change and its follow-ups have run.</returns>
    public abstract Task HandleInputChangeAsync(string text, bool typed, bool composing, EventSnapshot @event, int seq = 0, bool compositionEnd = false, bool acted = false, bool closed = false);

    /// <summary>Records the keydown the next item press is attributed to, as Enter's synthetic click is, or ends the attribution.</summary>
    /// <param name="event">The keydown, or <see langword="null"/> once the synthetic click was dispatched.</param>
    /// <param name="kept">The number of an Enter the page kept (<see cref="KeepEnter"/>), or <c>0</c>.</param>
    public abstract void SetSelectionEvent(EventSnapshot? @event, int kept);

    /// <summary>Records a press on an item as the button goes down, with the value the page shows there.</summary>
    /// <param name="id">The id of the item's element.</param>
    /// <param name="number">The page's number for the press.</param>
    public abstract void StartItemPress(string id, int number);

    /// <summary>Records what the page tells of the click a press on an item ends with, ahead of it.</summary>
    /// <param name="clickedId">The id of the element the page clicks for the press, or <see langword="null"/> where the browser's click follows.</param>
    /// <param name="number">The page's number for the press.</param>
    /// <param name="changed">Whether the element shows another text than at the press.</param>
    public abstract void EndItemPress(string? clickedId, int number, bool changed);

    /// <summary>Records that the page keeps an Enter for the keys before it, whose choice comes later.</summary>
    /// <param name="number">The page's number for the Enter.</param>
    public void KeepEnter(int number) => keptEnter = number;

    /// <summary>Records a value the application set on its own, which is newer than the Enters the page keeps by then.</summary>
    protected void OvertakeKeptEnters() => overtakenEnter = keptEnter;

    /// <summary>Determines whether the application changed the value after an Enter that chooses only now.</summary>
    /// <param name="kept">The Enter's number, or <c>0</c> for one the page did not keep.</param>
    /// <returns><see langword="true"/> when the choice is older than the value.</returns>
    protected bool IsOvertaken(int kept) => kept != 0 && kept <= overtakenEnter;

    /// <summary>Clears the input text and the selection for an Escape on the closed popup's input.</summary>
    /// <param name="event">The keydown.</param>
    /// <returns>A task that completes with the details both changes share, whose <see cref="ChangeEventDetails.IsPropagationAllowed"/> the module reads.</returns>
    public abstract Task<ChangeEventDetails> ClearByEscapeAsync(EventSnapshot @event);

    /// <summary>Takes the text a browser autofilled into the hidden input.</summary>
    /// <param name="text">The autofilled text.</param>
    /// <param name="event">The input's <c>change</c>.</param>
    /// <returns>A task that completes when the matching value was requested.</returns>
    public abstract Task HandleAutofillAsync(string text, EventSnapshot @event);

    /// <summary>Removes the last selected value, as Backspace in an empty input does.</summary>
    /// <param name="event">The native event.</param>
    /// <returns>A task that completes when the request has run.</returns>
    public abstract Task RemoveLastAsync(EventSnapshot @event);

    /// <summary>Removes the value the page shows in a chip, as the chip's remove button or key does.</summary>
    /// <param name="chip">The chip.</param>
    /// <param name="reason">The request's reason.</param>
    /// <param name="event">The native event.</param>
    /// <returns>A task that completes with the request's details.</returns>
    public abstract Task<ChangeEventDetails?> RemoveChipAsync(ComboboxChipContext chip, EventReason reason, EventSnapshot @event);

    /// <summary>Keeps the removal a press on a chip's remove button asks for until the keys pressed before it have run.</summary>
    /// <param name="number">The page's number for the press.</param>
    /// <param name="remove">The removal.</param>
    public void HoldRemoval(int number, Func<Task> remove) => heldRemovals[number] = remove;

    /// <summary>Runs a removal that waited, and forgets the ones before it, whose keys were dropped.</summary>
    /// <param name="number">The page's number for the press.</param>
    /// <returns>A task that completes when the removal has run.</returns>
    public Task RunHeldRemovalAsync(int number)
    {
        Task removing = heldRemovals.TryGetValue(number, out Func<Task>? remove) ? remove() : Task.CompletedTask;
        foreach (int past in heldRemovals.Keys.TakeWhile(held => held <= number).ToArray())
        {
            heldRemovals.Remove(past);
        }

        return removing;
    }

    /// <summary>Gets what the page showed in a chip as it asked for the chip's removal.</summary>
    /// <param name="chip">The chip, or <see langword="null"/> when it is no longer rendered.</param>
    /// <param name="request">The page's request.</param>
    /// <returns>A chip that keeps that value; <see langword="null"/> when nothing is known of the chip.</returns>
    public abstract ComboboxChipContext? ShownOnPage(ComboboxChipContext? chip, ComboboxRequest request);

    /// <summary>Records the value the page shows in a chip, once it has acknowledged the chip's last render.</summary>
    /// <param name="chips">The chips.</param>
    /// <param name="chip">The chip.</param>
    public abstract void RecordShownValue(ComboboxChipsContext chips, ComboboxChipContext chip);

    /// <summary>Selects the item the closed trigger's typeahead matched, as Base UI's <c>onMatch</c> does.</summary>
    /// <param name="index">The matched index.</param>
    /// <param name="event">The keydown that matched.</param>
    /// <returns>A task that completes when the selection and its callbacks have run.</returns>
    public abstract Task SelectTypeaheadMatchAsync(int index, EventSnapshot @event);

    /// <summary>Takes the highlight the list handle reported.</summary>
    /// <param name="index">The highlighted index, or <see langword="null"/> for none.</param>
    /// <param name="event">The event that moved the highlight, or <see langword="null"/>.</param>
    /// <returns>A task that completes when the highlight callback has run.</returns>
    public abstract Task OnHighlightReportedAsync(int? index, EventSnapshot? @event);

    /// <summary>Clears the highlight, as typing and the clear button do.</summary>
    /// <param name="event">The event that cleared it.</param>
    /// <returns>A task that completes when the request and the callback have run.</returns>
    public abstract Task ClearHighlightAsync(EventSnapshot? @event);

    /// <summary>Clears the text, the selection and the highlight for a press of the clear button.</summary>
    /// <param name="event">The click.</param>
    /// <returns>A task that completes when the clear and its callbacks have run.</returns>
    public abstract Task ClearByPressAsync(EventSnapshot @event);

    /// <summary>Clears an inline list's highlight as its input loses the focus, and restores it as the input regains the focus within the same open cycle.</summary>
    /// <param name="focused">Whether the input received or lost the focus.</param>
    /// <returns>A task that completes when the highlight was handled.</returns>
    public abstract Task OnInlineInputFocusAsync(bool focused);

    /// <summary>Asks for the input text to change, as typing, a clear or a fill does.</summary>
    /// <param name="text">The requested text.</param>
    /// <param name="details">The request's details, which the consumer can cancel.</param>
    /// <param name="typed">Whether the change is typed input rather than autofill-like or programmatic.</param>
    /// <returns>A task that completes with <see langword="true"/> when the text was committed and its follow-ups ran.</returns>
    public abstract Task<bool> SetInputValueAsync(string text, ChangeEventDetails details, bool typed = false);

    /// <summary>Counts a mounted list part, whose renders of the filtered items <see cref="ItemsRenderPending"/> follows; again for the same part, nothing.</summary>
    /// <param name="part">The list part.</param>
    public void RegisterListPart(object part)
    {
        if (renderedLists.TryAdd(part, -1))
        {
            listUnmounted = false;
        }
    }

    /// <summary>Uncounts a list part that unmounted.</summary>
    /// <param name="part">The list part.</param>
    public void UnregisterListPart(object part)
    {
        bool pending = ItemsRenderPending;
        if (!renderedLists.Remove(part))
        {
            return;
        }

        if (renderedLists.Count == 0)
        {
            typedMembership = -1;
            listUnmounted = true;
        }

        if (pending && !ItemsRenderPending)
        {
            ItemsRendered?.Invoke();
        }
    }

    /// <summary>Records the membership revision a list part rendered, after its render reached the page.</summary>
    /// <param name="part">The list part.</param>
    /// <param name="membership">The <see cref="ComboboxStoreState.MembershipRevision"/> of the list's render.</param>
    public void NoteListRendered(object part, int membership)
    {
        if (!renderedLists.TryGetValue(part, out int rendered) || rendered >= membership)
        {
            return;
        }

        bool pending = ItemsRenderPending;
        renderedLists[part] = membership;
        if (pending && !ItemsRenderPending)
        {
            ItemsRendered?.Invoke();
        }
    }

    /// <summary>Stops waiting for the lists' render of the filtered items a typed report left, and for its completion, past the input's bound.</summary>
    public void AbandonItemsRender()
    {
        bool completion = CompletionPending || QueryHighlightPending;
        if (typedMembership < 0 && !completion)
        {
            return;
        }

        typedMembership = -1;
        if (completion)
        {
            AbandonCompletion();
        }

        ItemsRendered?.Invoke();
    }

    /// <summary>Records the side the positioner settled on.</summary>
    /// <param name="side">The side, or <see langword="null"/> when no positioner renders.</param>
    public void SetPopupSide(Side? side)
    {
        if (State.PopupSide != side)
        {
            Write(State with { PopupSide = side });
        }
    }

    /// <summary>Records the rendered id of a part the modules or the dismissal read.</summary>
    /// <param name="update">Returns the ids with the part's id written.</param>
    public void SetElementIds(Func<ComboboxElementIds, ComboboxElementIds> update)
    {
        ArgumentNullException.ThrowIfNull(update);
        ComboboxElementIds next = update(State.ElementIds);
        if (next != State.ElementIds)
        {
            Write(State with { ElementIds = next });
            SessionInputsChanged?.Invoke();
        }
    }

    /// <summary>Records where the input renders.</summary>
    /// <param name="insidePopup">Whether the input has a positioner ancestor, or the root is inline.</param>
    public abstract void SetInputInsidePopup(bool insidePopup);

    /// <summary>Registers a mounted empty-state part.</summary>
    /// <returns>A registration whose disposal records the part's removal.</returns>
    public IDisposable RegisterEmpty()
    {
        emptyParts++;
        Write(State with { EmptyMounted = true });
        SessionInputsChanged?.Invoke();
        return new EmptyRegistration(this);
    }

    /// <summary>Registers a mounted popup part.</summary>
    /// <returns>A registration whose disposal records the part's removal.</returns>
    public IDisposable RegisterPopup()
    {
        popupParts++;
        return new PopupRegistration(this);
    }

    /// <summary>Mounts the list while closed, for typeahead or autofill.</summary>
    public abstract void ForceMount();

    // ComboboxChip.tsx: a chip's ArrowDown or ArrowUp opens the popup and focuses the input, which a conditional input mounts
    // with the open first; the input takes the focus as its handle attaches.
    /// <summary>Asks the next input that mounts to take the focus.</summary>
    public void RequestInputFocus() => inputFocusPending = true;

    /// <summary>Returns whether an input focus was asked for, and clears the request.</summary>
    /// <returns><see langword="true"/> once after <see cref="RequestInputFocus"/>.</returns>
    public bool TakeInputFocus()
    {
        bool pending = inputFocusPending;
        inputFocusPending = false;
        return pending;
    }

    /// <summary>Records the membership revision a typed report's change of the filtered items left, which the lists render next.</summary>
    /// <param name="revision">The <see cref="ComboboxStoreState.MembershipRevision"/> after the report.</param>
    protected void NoteTypedMembership(int revision) => typedMembership = revision;

    /// <summary>Raises <see cref="InputValueCommitted"/>, or keeps it for the end of a typed change that defers it.</summary>
    protected void NotifyInputValueCommitted()
    {
        if (inputCommitDeferrals > 0)
        {
            inputCommitDeferred = true;
            return;
        }

        InputValueCommitted?.Invoke();
    }

    // The independent review of the Autocomplete audit's F3 (2026-12-01): a typed change sends its committed text to the input's
    // handle once it has also decided the open, so the update that acknowledges the report carries the open state that answers
    // it (the module's open in flight ends on an update that acknowledges the report while closed).
    /// <summary>Holds <see cref="InputValueCommitted"/> until the matching <see cref="ResumeInputValueCommitted"/>.</summary>
    protected void DeferInputValueCommitted() => inputCommitDeferrals++;

    /// <summary>Ends a <see cref="DeferInputValueCommitted"/>, raising <see cref="InputValueCommitted"/> if a commit was held.</summary>
    protected void ResumeInputValueCommitted()
    {
        if (--inputCommitDeferrals == 0 && inputCommitDeferred)
        {
            inputCommitDeferred = false;
            InputValueCommitted?.Invoke();
        }
    }

    /// <summary>Raises <see cref="SessionInputsChanged"/>.</summary>
    protected void NotifySessionInputsChanged() => SessionInputsChanged?.Invoke();

    /// <summary>Raises <see cref="ClosedFromInsidePopup"/>.</summary>
    protected void NotifyClosedFromInsidePopup() => ClosedFromInsidePopup?.Invoke();

    /// <summary>Stops waiting for the completion of the latest typed text, past the input's bound (<see cref="CompletionPending"/>).</summary>
    protected abstract void AbandonCompletion();

    /// <summary>
    /// Raises <see cref="ItemsRendered"/> once the completion or the highlight the input's acknowledgements waited for is there
    /// (<see cref="CompletionPending"/>, <see cref="QueryHighlightPending"/>).
    /// </summary>
    protected void NotifyCompletionWritten() => ItemsRendered?.Invoke();

    /// <summary>Counts a highlight whose callbacks run from here, until <see cref="EndHighlightCallbacks"/>.</summary>
    protected void BeginHighlightCallbacks() => highlightCallbacks++;

    /// <summary>Ends what <see cref="BeginHighlightCallbacks"/> began; the last to end raises <see cref="HighlightAnswered"/>.</summary>
    protected void EndHighlightCallbacks()
    {
        if (--highlightCallbacks == 0)
        {
            HighlightAnswered?.Invoke();
        }
    }

    /// <summary>Notes that the unmount's cleanup is to run (<see cref="UnmountCleanupPending"/>), before the unmount's record is written.</summary>
    protected void BeginUnmountCleanup() => unmountCleanups++;

    /// <summary>Notes that the unmount's cleanup has given the input its text, raising <see cref="UnmountCleanupEnded"/>.</summary>
    protected void EndUnmountCleanup()
    {
        unmountCleanups--;
        UnmountCleanupEnded?.Invoke();
    }

    /// <inheritdoc />
    protected override ComboboxStoreState ApplyOpenChange(ComboboxStoreState state, bool open, OpenChangeEventDetails details)
    {
        CloseEvent = !open && details.Reason is EventReason.TriggerPress or EventReason.EscapeKey or EventReason.OutsidePress or EventReason.FocusOut ? details.Event : null;
        return state;
    }

    /// <inheritdoc />
    protected override ComboboxStoreState ForgetClose(ComboboxStoreState state)
    {
        CloseEvent = null;
        return state;
    }

    private sealed class EmptyRegistration(ComboboxStore store) : IDisposable
    {
        private bool disposed;

        /// <inheritdoc />
        public void Dispose()
        {
            if (disposed)
            {
                return;
            }

            disposed = true;
            store.emptyParts--;
            if (store.emptyParts == 0)
            {
                store.Write(store.State with { EmptyMounted = false });
            }

            store.NotifySessionInputsChanged();
        }
    }

    private sealed class PopupRegistration(ComboboxStore store) : IDisposable
    {
        private bool disposed;

        /// <inheritdoc />
        public void Dispose()
        {
            if (!disposed)
            {
                disposed = true;
                store.popupParts--;
            }
        }
    }
}

// The value half (store.ts's selectedValue, items, isItemEqualToValue, itemToStringLabel; AriaCombobox.tsx's derivations):
// values never cross to JavaScript, only ids, indices and labels (Composite/CONTEXT.md). Items are kept in rendered order as
// ItemSlot<TValue> (UTL's equality over spans; never a HashSet<T>, the lesson of track 4 on the WebAssembly interpreter).
/// <summary>The store of a combobox-family root, with its values and items.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxStore<TValue> : ComboboxStore, IControlledValueOwner
{
    // AriaCombobox.tsx's INITIAL_LAST_HIGHLIGHT: nothing emitted yet.
    private static readonly bool s_nullable = default(TValue) is null || Nullable.GetUnderlyingType(typeof(TValue)) is not null;

    // The mounted items' labels: the module matches the labels the force-mounted list registers.
    private static readonly CompositeTypeaheadOptions s_renderedTypeahead = new();
    private static readonly CompositeTypeaheadOptions s_awaitedTypeahead = new() { Awaited = true };

    private readonly Controlled<TValue> valueState;

    private readonly Controlled<IReadOnlyList<TValue>> valuesState;

    private readonly Controlled<string> inputValueState;

    private ComboboxRootInputs<TValue> inputs = new();

    private ListNavigationContext? listNavigation;

    private ListNavigationBehavior? listBehavior;

    private Func<int?, Task>? requestHighlight;

    private CollatorFilter collator;

    private CultureInfo? collatorCulture;

    private bool collatorCreated;

    // The audit's AUT F10 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)"): the culture
    // a root with no Culture filters under, the browser's once BrowserCulture reports it; null for CultureInfo.CurrentCulture.
    private CultureInfo? defaultCulture;

    private bool singlePresent;

    private ComboboxFilteredItems<TValue> filtered = new([], null);

    private ItemSlot<TValue>[] filteredSlots = [];

    private readonly ItemEquality.IndexMap<TValue> filteredIndex = new();

    private ItemSlot<TValue>[]? filteredIndexBuiltFor;

    // CMB-API-32 (createItems.ts's lazy normalization; DP 10-467a (a), chosen by the user 2026-11-30): the filtered items'
    // labels exist only for the trigger's closed typeahead (CMB-KEY-12), so they are built when it first asks, once per
    // membership, and a combobox without a trigger never calls a collection's getLabel for a value it does not show.
    private string?[]? filteredLabels;

    private CompositeTypeaheadOptions? derivedTypeahead;

    private readonly Dictionary<CompositeItemBehavior, TValue> itemValues = new(ReferenceEqualityComparer.Instance);

    private readonly Dictionary<CompositeItemBehavior, int> renderedPositions = new(ReferenceEqualityComparer.Instance);

    private ItemSlot<TValue>[] renderedValues = [];

    private string? closeQuery;

    // The close's query when the query and the open state were last observed.
    private string? observedCloseQuery;

    private bool queryChangedAfterOpen;

    // Whether the unmount of a searched list has begun and its cleanup has not given the list all its items back.
    private bool searchEnding;

    private string initialDefaultInputValue = string.Empty;

    private bool observing;

    private string observedQuery = string.Empty;

    private bool observedOpen;

    private string? derivedQuery;

    private DerivationKey? derivedKey;

    private bool derivedQueryChanged;

    private PendingHighlight? pendingHighlight;

    private HighlightDependencies? resolvedFor;

    private string? linkPress;

    // The last press on an item whose click has still to come; its number is 0 where there is none.
    private ItemPress itemPress;

    private object? duplicatesReportedFor;

    private bool hadInputClear;

    private bool openSeenByDiscard;

    // The rendered registry a query-clear restore found without the selection, waiting for the module's next order report.
    private ItemSlot<TValue>[]? restoreWaitedOn;

    // A typed text a controlled consumer did not apply by its commit, re-asserted once the consumer's render applies the root's
    // parameters: on Server that render can reach the root after the commit, carrying the typed text.
    private string? keptTypedText;

    private bool inputParametersApplied;

    private bool handlingEvent;

    private string? handlerQuery;

    private int? savedActiveIndex;

    // The inline input's last reported focus; null until it reports one (CMB-STA-26, design point 9 of M5 track 11).
    private bool? inlineInputFocused;

    private (string Text, ChangeEventDetails Details)? pendingAutofill;

    // The number of the last input report received, which every committed text acknowledges (InputAck; audit F4).
    private int inputSeq;

    // The number of the last text received that no composition was changing: the page sends a text again that the connection took,
    // or the answer to it, and it is made once (ADR 21 Amendments 2026-12-23).
    private int receivedText;

    // Whether a choice or a clear of the person's has run since that text.
    private bool decidedSinceText;

    // inputSeq when the input text was last committed (a new InputRevision).
    private int inputAck;

    // An item's value moved at its rendered position since the selection's index was last re-asserted (audit F9).
    private bool selectedIndexStale;

    // CMB-EVT-11's rendered-label fallback (audit F1, 2026-12-01): the List's composite root, whose handle reads the items'
    // rendered labels (ADR 04 Amendments 2026-11-26); null while no List is rendered.
    private CompositeRootBehavior? renderedList;

    // The last rendered-label autofill read (AutofillReadSettled).
    private Task autofillRead = Task.CompletedTask;

    // The latest input change's handler (InputChangeSettled).
    private Task inputChangeHandling = Task.CompletedTask;

    // Raised by every browser autofill; a rendered-label read answered after a newer one is stale.
    private int autofillRevision;

    private TValue? observedValue;

    private bool observedPresent;

    private TValue[]? observedValues;

    private bool highlightDeferred;

    // CompletionPending: the typed report whose handler runs, the typed query's first item taken and its completion not yet
    // written, and whether the input's bound gave up waiting for the latest typed text's completion.
    private int completionReport;

    private bool completionSettling;

    private bool completionAbandoned;

    // Whether the chips that show a value show the ones at their positions, for one order of the chips and one selection.
    private (ComboboxChipContext[]? Order, IReadOnlyList<TValue>? Values, bool Matches) checkedOrder;

    private (bool Emitted, TValue? Value, int Index) lastHighlight;

    private string syncedLabel = string.Empty;

    private bool labelSynced;

    private bool labelSyncPending;

    private bool itemsLabelSyncPending;

    private EventSnapshot? selectionEvent;

    // The number of that Enter where the page kept it (KeepEnter).
    private int selectionKept;

    // Whether a change of the value was asked for and no other value has been supplied since, and what was asked for.
    private bool valueRequested;

    private TValue? requestedValue;

    private IReadOnlyList<TValue>? requestedValues;

    // The changes asked for whose callback still runs, oldest first, a single value as a list of one: an application that stores a value
    // once it is saved answers each then, and the saves end in any order.
    private List<OpenRequest>? openRequests;

    // The values as the chips' renders keep them, and whether they are the ones selected now.
    private ComboboxChipValues? chipValues;

    private bool chipValuesChecked;

    // Whether the application's answer to a change of the value has still to render: a busy circuit holds that render back.
    private bool selectionAwaited;

    // The restored highlight that waits for that render, for whoever asks for it meanwhile.
    private TaskCompletionSource? restoring;

    private IReadOnlyList<TValue>? lastItems;

    private IReadOnlyList<ComboboxItemGroup<TValue>>? lastGroups;

    private string lastSelectedLabel = string.Empty;

    private bool initialized;

    private Func<TValue, string>? collectionLabel;

    private bool inputNullControlled;

    /// <summary>Occurs when the selected value or values changed, for the hidden inputs and the field.</summary>
    public event Action? SelectionCommitted;

    /// <summary>Occurs after the root's parameters changed, for the parts that show a label the consumer's accessors compute.</summary>
    public event Action? InputsApplied;

    /// <summary>Initializes a new instance of the <see cref="ComboboxStore{TValue}"/> class.</summary>
    /// <param name="state">The initial state.</param>
    /// <param name="family">The family whose parts the diagnostics name.</param>
    /// <param name="sessionToken">The interactions session's token.</param>
    /// <param name="logger">The root's logger.</param>
    public ComboboxStore(ComboboxStoreState state, string family, string sessionToken, ILogger? logger)
        : base(state, family, sessionToken, logger)
    {
        // CMB-STA-18: the three controlled values under the name `Combobox` (UTL-STA-01..04).
        valueState = new Controlled<TValue>("Combobox", "selectedValue", logger, this);
        valuesState = new Controlled<IReadOnlyList<TValue>>("Combobox", "selectedValue", logger, this);
        inputValueState = new Controlled<string>("Combobox", "inputValue", logger, this);
    }

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
    /// <summary>Gets the values the next choice or removal starts from.</summary>
    /// <value>What the last one asked for while the render that brings its answer is held back; otherwise, <see cref="SelectedValues"/>.</value>
    private IReadOnlyList<TValue> LatestValues => valuesState.Latest ?? [];

    private bool Single => State.SelectionMode == ComboboxSelectionMode.Single;

    // The user's last act on the highlight that C# has heard of, for a clear that awaits the page before it looks again.
    private int LastHighlightAct => listBehavior?.LastAct ?? 0;

    private bool Multiple => State.SelectionMode == ComboboxSelectionMode.Multiple;

    // AriaCombobox.tsx:285 (hasFilteredItemsProp): filtered items in either shape.
    private bool HasFilteredItemsInput => inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null;

    // Whether the store knows the candidates itself; otherwise the rendered items register them.
    private bool HasStoreCandidates => State.HasItems || HasFilteredItemsInput;

    // AriaCombobox.tsx:231-239: with an item collection the filter reads the items' collection labels; otherwise the converter.
    private Func<TValue, string>? FilterItemToString =>
        inputs.Items is IComboboxItemLabels<TValue> || inputs.ItemGroups is IComboboxItemLabels<TValue> ? collectionLabel ??= value => LabelOf(value) : inputs.ItemToStringLabel;

    private bool HasInputValueParameter { get; set; }

    // The candidates are the filtered collection with items or filtered items given, else the rendered items.
    private bool UsesCollection => State.HasItems || inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null;

    /// <inheritdoc />
    public override ListNavigationContext ListNavigation => listNavigation ?? throw new InvalidOperationException($"Iodine: the list navigation of `<{Family}Root>` is created at its first parameter set.");

    /// <inheritdoc />
    public override IReadOnlyList<string?> FilteredLabels => Labels();

    // ComboboxTrigger.tsx:107-115 (CMB-KEY-12): enabled while single, not read-only and not disabled; the module checks the
    // closed state. With items the labels are the filtered values' (AriaCombobox.tsx:593-600, forceMount), else the mounted
    // items' text (ComboboxList.tsx:109-112), filtered items given or not (audit F2, 2026-12-01).
    /// <inheritdoc />
    public override CompositeTypeaheadOptions? TriggerTypeahead
    {
        get
        {
            if (!Single || State.ReadOnly || State.Disabled)
            {
                return null;
            }

            if (!State.HasItems)
            {
                return s_renderedTypeahead;
            }

            // Audit F5 (2026-12-01; ADR 16): the typeahead is enabled only while closed (ComboboxTrigger.tsx:112, `!open`), and
            // Base UI builds the derived labels at the trigger's focus or press, never while filtering. So no labels are built
            // or sent while open, and the close's flush sends the current ones once.
            // The page hears that they are to come, also behind a close that keeps its search until the unmount: the keys that wait for
            // the close wait for them too.
            if (IsOpen)
            {
                return s_awaitedTypeahead;
            }

            string?[] labels = Labels();
            bool? awaited = searchEnding || (Lifecycle.Mounted && queryChangedAfterOpen) ? true : null;
            if (derivedTypeahead is null || !ReferenceEquals(derivedTypeahead.Labels, labels) || derivedTypeahead.Awaited != awaited)
            {
                derivedTypeahead = new CompositeTypeaheadOptions { Labels = labels, Awaited = awaited };
            }

            return derivedTypeahead;
        }
    }

    /// <inheritdoc />
    public override int InputAck => inputAck;

    /// <inheritdoc />
    public override bool CompletionPending =>
        inputs.HighlightFillsInput && inputs.AutoHighlight != ComboboxAutoHighlightMode.Off && !completionAbandoned
        && ((completionReport != 0 && completionReport == inputSeq) || completionSettling || QueryAwaitsHighlight());

    /// <inheritdoc />
    public override bool QueryHighlightPending =>
        !completionAbandoned && ((inputs.AutoHighlight != ComboboxAutoHighlightMode.Off && QueryAwaitsHighlight()) || RestoreAwaitsHighlight());

    /// <inheritdoc />
    public override int ReceivedText => receivedText;

    /// <inheritdoc />
    public override Task InputChangeSettled => inputChangeHandling;

    /// <inheritdoc />
    public override bool OpenOnInputClick => inputs.OpenOnInputClick;

    /// <inheritdoc />
    protected override bool KnowsCandidates => HasStoreCandidates;

    /// <inheritdoc />
    public override ComboboxAriaAutoComplete AriaAutoComplete => inputs.AriaAutoComplete;

    /// <inheritdoc />
    public override bool HasActivatedValue => State.SelectionMode == ComboboxSelectionMode.None && singlePresent;

    /// <inheritdoc />
    public override ComboboxAutoHighlightMode AutoHighlight => inputs.AutoHighlight;

    /// <inheritdoc />
    public override bool HighlightFillsInput => inputs.HighlightFillsInput;

    /// <inheritdoc />
    public override bool InputControlled => inputValueState.IsControlled;

    /// <inheritdoc />
    public override string? Name => NameResolver is { } resolve ? resolve(inputs.Name) : inputs.Name;

    /// <summary>Gets or sets the resolution of the submitted name from the root's own: the field's name wins.</summary>
    public Func<string?, string?>? NameResolver { get; set; }

    /// <inheritdoc />
    public override string? Form => inputs.Form;

    /// <summary>Gets the single-mode value.</summary>
    public Controlled<TValue> ValueState => valueState;

    /// <summary>Gets the multiple-mode values.</summary>
    public Controlled<IReadOnlyList<TValue>> ValuesState => valuesState;

    /// <summary>Gets the input text.</summary>
    public Controlled<string> InputValueState => inputValueState;

    /// <summary>Gets the filtered items, flat, in rendered order.</summary>
    public IReadOnlyList<TValue> FilteredValues => filtered.Flat;

    /// <summary>Gets the filtered groups, or <see langword="null"/> when the items are flat.</summary>
    public IReadOnlyList<ComboboxItemGroup<TValue>>? FilteredGroups => filtered.Groups;

    /// <summary>Gets a value indicating whether an item collection labels the <see langword="null"/> value, which then wins over a placeholder.</summary>
    public bool HasNullItemLabel => TryCollectionLabel(default!, out _);

    /// <summary>Gets the inputs of the root's latest parameter set.</summary>
    public ComboboxRootInputs<TValue> Inputs => inputs;

    /// <summary>Gets the single selected value; meaningful while <see cref="ComboboxStoreState.HasSelectedValue"/> in single mode.</summary>
    public TValue SelectedValue => valueState.Value;

    /// <summary>Gets the selected values in multiple mode, never <see langword="null"/>.</summary>
    public IReadOnlyList<TValue> SelectedValues => valuesState.Value ?? [];

    // A copy: an application can change its own list in place, and renders its component then, which hands the list over again.
    /// <inheritdoc />
    public override ComboboxChipValues ChipValues
    {
        get
        {
            if (!chipValuesChecked)
            {
                IReadOnlyList<TValue> values = SelectedValues;
                if (chipValues is not { Values: TValue[] known } || !known.SequenceEqual(values))
                {
                    chipValues = new((chipValues?.Number ?? 0) + 1, (TValue[])[.. values]);
                }

                chipValuesChecked = true;
            }

            return chipValues!;
        }
    }

    /// <summary>Gets the query the filter would use: the trimmed input text, or the frozen close query while closed.</summary>
    public string Query => !IsOpen && closeQuery is not null ? closeQuery : State.InputValue.Trim();

    /// <summary>Gets the list navigation's <c>focusItemOnOpen</c> (AriaCombobox.tsx:1425-1426).</summary>
    /// <value><see langword="false"/> once a query was typed since the open, and in None mode without AutoHighlight; otherwise <see langword="null"/>, <c>auto</c>.</value>
    public bool? FocusItemOnOpen =>
        queryChangedAfterOpen || (State.SelectionMode == ComboboxSelectionMode.None && inputs.AutoHighlight == ComboboxAutoHighlightMode.Off) ? false : null;

    /// <summary>Gets the notification of the parts whose template reads the root's items or selection.</summary>
    public ReceivedData Data { get; } = new();

    /// <summary>Gets a value indicating whether the last parameter set brought another selection than the one observed before it.</summary>
    public bool SelectionMoved { get; private set; }

    /// <summary>Gets a value indicating whether the root was given an input value or a default input value at its first render.</summary>
    public bool HasInputValue => HasInputValueParameter;

    /// <summary>Gets a value indicating whether the values can be <see langword="null"/>: a reference or nullable value type.</summary>
    internal static bool ValueAcceptsNull => s_nullable;

    // For the tests: completes once the last rendered-label autofill read has been answered and handled.
    internal Task AutofillReadSettled => autofillRead;

    /// <inheritdoc />
    public override void SetSelectionEvent(EventSnapshot? @event, int kept)
    {
        selectionEvent = @event;
        selectionKept = kept;
    }

    /// <summary>Asks the input's handle to submit its form after this render, as an item press of a root that submits on item click does.</summary>
    public void RequestSubmit() => Write(State with { SubmitRevision = State.SubmitRevision + 1 });

    // Final review N1: an item takes these before its consumer's onclick, which may yield on Server while their end reports
    // arrive.
    /// <summary>Takes the keydown Enter's click is attributed to and the <c>href</c> of a link press, clearing both.</summary>
    /// <returns>The values the click's selection reads.</returns>
    public ComboboxClickContext TakeClickContext()
    {
        ComboboxClickContext taken = new(selectionEvent, linkPress, selectionKept);
        selectionEvent = null;
        selectionKept = 0;
        linkPress = null;
        return taken;
    }

    /// <summary>Records the <c>href</c> of a press inside a link of an item, before its click, and clears it after.</summary>
    /// <param name="href">The link's <c>href</c>, or <see langword="null"/> once the click was dispatched.</param>
    public void SetLinkPress(string? href) => linkPress = href;

    /// <inheritdoc />
    public override void StartItemPress(string id, int number)
    {
        ComboboxCompositeItem<TValue>? item = ShownItem(id, out ItemSlot<TValue> shown);
        itemPress = new ItemPress(number, id, item, shown);
    }

    /// <inheritdoc />
    public override void EndItemPress(string? clickedId, int number, bool changed) =>
        itemPress = (itemPress.Number == number ? itemPress : new ItemPress(number, null, null, default)) with { Clicked = ShownItem(clickedId, out _), Changed = changed };

    // ADR 04 Amendments 2026-12-29, "C# has the last word on a press on an item": Base UI's item is the one the person pressed, since its element
    // never stands for another one between the press and the click.
    /// <summary>Takes the press a click on an item ends, and says whether the click chooses the item.</summary>
    /// <param name="item">The item.</param>
    /// <param name="click">The click.</param>
    /// <param name="context">What was reported ahead of the click.</param>
    /// <param name="question">The number to ask the page about first (<see cref="RunItemClickAsync"/>), or <c>0</c>.</param>
    /// <returns><see langword="false"/> when the page showed another item as the button went down, or when the press was lost.</returns>
    public bool TakeItemPress(ComboboxCompositeItem<TValue> item, MouseEventArgs click, ComboboxClickContext context, out int question)
    {
        question = 0;
        ItemPress press = itemPress;
        bool pages = ReferenceEquals(press.Clicked, item);
        bool pressed = ReferenceEquals(press.Item, item);

        // Enter's click, and one the application makes, end no press of the person's.
        if (press.Number == 0 || context.SelectionEvent is not null || (click.Detail == 0 && !pages))
        {
            return true;
        }

        itemPress = default;
        if (press.Id is null)
        {
            return false;
        }

        ItemSlot<TValue> own = RenderedValueOf(item);
        bool has = own.Present && !ValueNull.IsNull(own.Value);
        bool takes;
        if (press.Item is null || (!pages && !pressed))
        {
            // A finger that moved on to another item, or an item that had left the list by then: its text led the page to this element.
            takes = item.ShowsOwnValue && (pages || !string.Equals(press.Id, item.Registration.Id, StringComparison.Ordinal));
        }
        else
        {
            bool had = press.Shown.Present && !ValueNull.IsNull(press.Shown.Value);
            takes = has && had
                ? IsSameItem(own.Value, press.Shown.Value) || (!press.Changed && item.ShowsOwnValue && IsMadeAnew(press.Shown.Value, pressed))
                : has == had && !press.Changed;
        }

        // Items without a value, as commands are, are told apart by their text alone, which only the page knows, once it has the item's last render.
        if (takes && !has && item.AwaitsParameters)
        {
            question = press.Number;
        }

        return takes;
    }

    // ADR 04 Amendments 2026-12-30, "C# asks the page about a command". The question goes out at once, right behind the render it is about.
    /// <summary>Runs a click on an item behind those that wait for the page, and behind its own answer.</summary>
    /// <param name="question">The number of the press to ask the page about, or <c>0</c>.</param>
    /// <param name="run">The click's work, which runs unless the page says no or can't answer.</param>
    /// <returns>A task that completes when the work has.</returns>
    public async Task RunItemClickAsync(int question, Func<Task> run)
    {
        Task<bool>? answer = question == 0 ? null : AskItemPress?.Invoke(question) ?? Task.FromResult(false);
        bool open = IsOpen;
        Task before = ItemPressSettled;
        TaskCompletionSource settled = new();
        ItemPressSettled = settled.Task;
        Task running = Task.CompletedTask;
        try
        {
            await before;

            // Where the command ahead of this one has closed the popup, WebAssembly has no item left to press.
            if ((!open || IsOpen || inputs.Inline) && (answer is null || await answer))
            {
                running = run();
            }
        }
        finally
        {
            settled.SetResult();
        }

        await running;
    }

    /// <summary>Selects or toggles an item, as an item press does.</summary>
    /// <param name="value">The item's value.</param>
    /// <param name="event">The press, or the keydown that started it.</param>
    /// <param name="present"><see langword="false"/> for the null item, whose press selects nothing.</param>
    /// <param name="context">The values taken before the consumer's <c>onclick</c>, or <see langword="null"/> to take them now.</param>
    /// <returns>A task that completes when the selection and its follow-ups have run.</returns>
    public async Task SelectAsync(TValue value, EventSnapshot @event, bool present = true, ComboboxClickContext? context = null)
    {
        // AriaCombobox.tsx:880-950 (handleSelection): Enter's synthetic click is attributed to its keydown.
        ComboboxClickContext taken = context ?? TakeClickContext();
        EventSnapshot source = taken.SelectionEvent ?? @event;
        ChangeEventDetails details = CreateDetails(EventReason.ItemPress, source);

        // CMB-PTR-05 (AriaCombobox.tsx:885-892): a press inside an `<a href>` is the link's; a `#` link closes the popup.
        if (taken.LinkPress is { } href)
        {
            if (href.StartsWith('#'))
            {
                await RequestOpenAsync(false, ToOpenDetails(details));
            }

            return;
        }

        // ADR 04 Amendments 2026-12-24, "a kept Enter is as old as its keydown": in Base UI this choice came first and the application's
        // value after it, so of the Enter only the close is left.
        if (IsOvertaken(taken.Kept))
        {
            if (!Multiple || (State.InputValue.Trim().Length != 0 && !State.InputInsidePopup))
            {
                await RequestOpenAsync(false, ToOpenDetails(details));
            }

            return;
        }

        if (Multiple)
        {
            IReadOnlyList<TValue> current = LatestValues;
            bool wasSelected = ItemEquality.Includes(current, value, inputs.IsItemEqualToValue);
            IReadOnlyList<TValue> next = wasSelected ? ItemEquality.RemoveItem(current, value, inputs.IsItemEqualToValue) : [.. current, value];
            if (!await SetSelectedValuesAsync(next, details))
            {
                return;
            }

            decidedSinceText = true;
            bool wasFiltering = State.InputValue.Trim().Length != 0;
            if (!wasFiltering)
            {
                return;
            }

            if (State.InputInsidePopup)
            {
                await SetInputValueAsync(string.Empty, CreateDetails(EventReason.InputClear, details.Event, isItemPress: true));
                if (pendingHighlight is { } pending && !wasSelected)
                {
                    pendingHighlight = pending with { ToggledValue = value, HasToggledValue = true };
                }
            }
            else
            {
                await RequestOpenAsync(false, ToOpenDetails(details));
            }

            return;
        }

        // AriaCombobox.tsx:940: setOpen reads the query the press's render had, not the label the selection filled since, so a
        // deferred controlled close keeps filtering by it while it exits (CMB-ANI-02).
        handlerQuery = Query;
        try
        {
            if (!await SetSelectedValueAsync(value, details, present))
            {
                return;
            }

            decidedSinceText = true;
            await RequestOpenAsync(false, ToOpenDetails(details));
        }
        finally
        {
            handlerQuery = null;
        }

        await SettleLabelSyncAsync();
    }

    /// <inheritdoc />
    public override Task HandleInputChangeAsync(string text, bool typed, bool composing, EventSnapshot @event, int seq = 0, bool compositionEnd = false, bool acted = false, bool closed = false)
    {
        if (!composing && seq != 0)
        {
            if (seq <= receivedText)
            {
                return Task.CompletedTask;
            }

            bool decided = decidedSinceText;
            receivedText = seq;
            decidedSinceText = false;

            // ADR 21 Amendments 2026-12-23: a text sent again seconds later yields to what the person did since. A choice or a clear is
            // the newer act. And in Base UI the popup the text opened was closed by the focus that left, or by Escape: a Combobox's
            // input has its value's label back, and an Autocomplete's keeps the text.
            closed = closed && !IsOpen && !State.Inline && text.AsSpan().Trim().Length != 0;
            if ((acted && decided) || (closed && State.SelectionMode != ComboboxSelectionMode.None))
            {
                inputSeq = seq;
                inputAck = seq;
                Write(State with { InputRevision = State.InputRevision + 1 });
                NotifyInputValueCommitted();
                return Task.CompletedTask;
            }
        }

        // The Combobox audit's F4 (2026-12-01): the newest report received; a handler whose report is older after an await is
        // superseded (the independent review, 2026-12-01), and a commit acknowledges its own report.
        inputSeq = seq;
        completionAbandoned = false;
        completionReport = (typed || compositionEnd) && !composing && !closed && inputs.HighlightFillsInput && text.AsSpan().Trim().Length != 0 ? seq : 0;

        // The independent review of the audit's F1 (2026-12-01): an autofill still waiting for the items is the browser's change
        // of that moment; any later change of the input supersedes it.
        pendingAutofill = null;

        // ComboboxInput.tsx:230-238 (the Combobox audit's F7, 2026-12-01): a composition's end only writes the text, as typed
        // input; onChange's follow-ups (the single clear, the open, the highlight's clear) belong to the `input` events.
        // Base UI's post-commit effects run after the whole handler, its highlight clear included (ComboboxInput.tsx:311-316).
        // Issue 541: Base UI highlights a typed text's first item in that change's commit (AriaCombobox.tsx:1104-1113), and a
        // text emptied after it keeps the place (:1123-1189), so the next arrow moves on from it and Enter chooses it. Here the
        // highlight waits for the batch boundary, a round trip after the render on Server, and an emptied text typed within
        // that time took the request over. The earlier text's highlight is placed first, as its commit placed it; where the
        // emptied text leaves the popup open (ComboboxInput.tsx:296-306), the reconciliation after it reports the item there.
        // Where the emptied text closes the popup, Base UI keeps the index through the close, so an arrow during the exit opens
        // the list on it, and Enter chooses it (the review of issues 541, 544 and 545, 2026-12-21; settled by that fix, not by the
        // owner, who may overturn it).
        Task earlier = (typed || compositionEnd) && !composing && !handlingEvent && text.AsSpan().Trim().Length == 0 ? PlaceQueryHighlightAsync() : Task.CompletedTask;
        Task handling = RunInputChangeAsync(text, typed, composing, @event, seq, compositionEnd, opens: typed && !closed);
        if (!earlier.IsCompleted)
        {
            handling = Task.WhenAll(earlier, handling);
        }

        inputChangeHandling = handling;
        return handling;
    }

    // ComboboxClear.tsx:100-128: the text and the value, each with its own details, then no highlight with the click, all in
    // the handler, whose post-commit effects follow it.
    /// <inheritdoc />
    public override Task ClearByPressAsync(EventSnapshot @event) => RunHandlerAsync(async () =>
    {
        await ClearAsync(EventReason.ClearPress, @event, shareDetails: false);
        await ClearHighlightAsync(@event);
    });

    // ComboboxInput.tsx:347-362: the text and the value, with one details object. The label's sync follows in the same commit
    // (AriaCombobox.tsx:1291-1308); left for a later event, it would write the cleared label over the next typed text.
    /// <inheritdoc />
    public override async Task<ChangeEventDetails> ClearByEscapeAsync(EventSnapshot @event)
    {
        ChangeEventDetails? details = null;
        await RunHandlerAsync(async () => details = await ClearAsync(EventReason.EscapeKey, @event, shareDetails: true));
        return details!;
    }

    // CMB-EVT-11 (AriaCombobox.tsx:1627-1689): multiple mode ignores the text; no-selection mode writes it; single mode
    // requests the first value whose serialized text or label matches it case-insensitively, with the reason none (a
    // canceled request leaves the field untouched, the field's reaction following the committed value only).
    /// <inheritdoc />
    public override async Task HandleAutofillAsync(string text, EventSnapshot @event)
    {
        ComboboxStoreState state = State;
        if (state.Disabled || state.ReadOnly || Multiple)
        {
            return;
        }

        // A newer autofill supersedes a pending one and a read still out (the independent review, 2026-12-01).
        autofillRevision++;
        pendingAutofill = null;

        ChangeEventDetails details = CreateDetails(EventReason.None, @event);
        if (state.SelectionMode == ComboboxSelectionMode.None)
        {
            await SetInputValueAsync(text, details);
            return;
        }

        ForceMount();
        bool serializedMiss = state.HasItems && FirstSerializedMatch(text) < 0;
        if (serializedMiss && !State.ForceMounted)
        {
            // AriaCombobox.tsx:1679-1687: with items a serialized miss also mounts the list, so the items' rendered labels
            // (which can differ from the serialized values) can be matched.
            Write(State with { ForceMounted = true });
        }

        if (state.HasItems ? serializedMiss && renderedList is null : renderedValues.Length == 0)
        {
            // AriaCombobox.tsx:1677-1689: the match runs once the forced mount has committed (a microtask there); here once
            // the mounted items have reported their order (SetRenderedValues asks for the boundary), or, with items, once the
            // forced List has rendered (SetRenderedList asks for it).
            pendingAutofill = (text, details);
            return;
        }

        await MatchAutofillAsync(text, details);
    }

    /// <summary>Records the rendered List's composite root, whose handle reads the items' rendered labels for autofill.</summary>
    /// <param name="list">The List's composite root.</param>
    public void SetRenderedList(CompositeRootBehavior list)
    {
        renderedList = list;
        if (pendingAutofill is not null)
        {
            RequestBoundary();
        }
    }

    /// <summary>Forgets the List's composite root when that List leaves.</summary>
    /// <param name="list">The leaving List's composite root.</param>
    public void ClearRenderedList(CompositeRootBehavior list)
    {
        if (ReferenceEquals(renderedList, list))
        {
            renderedList = null;
        }
    }

    /// <inheritdoc />
    public override async Task RemoveLastAsync(EventSnapshot @event)
    {
        // ComboboxInput.tsx:369-391: Backspace into an empty input removes the last rendered chip's value. The chips are the ones
        // C# has rendered: the page learns of a chip a round trip after it shows (ADR 04 Amendments 2026-12-23).
        IReadOnlyList<TValue> current = LatestValues;
        if (!Multiple || current.Count == 0)
        {
            return;
        }

        // The chips show the values before the last request while its answer is held back.
        int renderedChips = valuesState.AwaitsAnswer ? 0 : Chips?.Count ?? 0;
        int removal = renderedChips > 0 ? renderedChips - 1 : current.Count - 1;

        // An application that renders more chips than values removes nothing, as Base UI's filter does.
        TValue[] next = new TValue[removal < current.Count ? current.Count - 1 : current.Count];
        for (int i = 0, j = 0; i < current.Count; i++)
        {
            if (i != removal)
            {
                next[j++] = current[i];
            }
        }

        await SetValuesBehindAsync(ClearHighlightAsync(@event), next, CreateDetails(EventReason.None, @event));
    }

    /// <inheritdoc />
    public override async Task<ChangeEventDetails?> RemoveChipAsync(ComboboxChipContext chip, EventReason reason, EventSnapshot @event)
    {
        IReadOnlyList<TValue> current = LatestValues;
        if (!Multiple)
        {
            return null;
        }

        int index = PlaceOf(chip, current);
        ChangeEventDetails details = CreateDetails(reason, @event);

        // ComboboxChipRemove.tsx:76-90: the selection is filtered by the chip's index and set whatever the index holds, so a chip
        // whose value is already gone reports the unchanged selection (and its allowPropagation() still counts).
        if (index < 0)
        {
            await SetSelectedValuesAsync([.. current], details);
            return details;
        }

        TValue removed = current[index];
        TValue[] next = [.. current.Take(index), .. current.Skip(index + 1)];

        // ComboboxChipRemove.tsx: the highlight clears when the removed value was the highlighted item.
        bool highlighted = State.ActiveIndex is int active && active < filtered.Flat.Count && ItemEquality.Compare(filtered.Flat[active], removed, inputs.IsItemEqualToValue);
        await SetValuesBehindAsync(highlighted ? ClearHighlightAsync(@event) : Task.CompletedTask, next, details);
        return details;
    }

    // Base UI removes the value at the chip's index in its last commit (ComboboxChip.tsx:62-80, ComboboxChipRemove.tsx:76-90). On
    // Server the page shows an older render until it acknowledges the last one, and reports a new order later still, so a key or
    // press right behind another removal removed the next chip's value. The chip therefore keeps the value the page shows in it.
    /// <inheritdoc />
    public override void RecordShownValue(ComboboxChipsContext chips, ComboboxChipContext chip)
    {
        if (chip.RendersOnTheWay > 0 || chip.Behind)
        {
            return;
        }

        ComboboxChipContext[] order = chips.InOrder;
        IReadOnlyList<TValue> values = SelectedValues;
        bool known = chip.Position < values.Count && order[chip.Position] == chip;

        // A chip the list has not reported yet may stand anywhere. Behind the others, where a choice adds it, those still show the
        // values at their positions; otherwise no chip's value is known until the report.
        if (known && order[^1].Index < 0 && !ShowTheirValues(order, values))
        {
            known = chip.ShowsValue && ItemEquality.Compare(values[chip.Position], (TValue)chip.ShownValue!, inputs.IsItemEqualToValue);
        }

        chip.ShowsValue = known;
        chip.ShownValue = known ? values[chip.Position] : null;
    }

    // ADR 04 Amendments 2026-12-25, "chips without a key": the values the page showed, and the chip's place among them, are of one render, as
    // the index and the values are in Base UI (ComboboxChip.tsx:62-80). While one of them isn't known the value the chip itself is known to
    // show counts, unless a render that can have changed it is on its way.
    /// <inheritdoc />
    public override ComboboxChipContext? ShownOnPage(ComboboxChipContext? chip, ComboboxRequest request)
    {
        if (request.Place >= 0 && Chips?.PageValues?.Values is TValue[] values)
        {
            bool shows = request.Place < values.Length;
            return new ComboboxChipContext { Position = request.Place, ShowsValue = shows, ShownValue = shows ? values[request.Place] : null };
        }

        return chip is null ? null : new ComboboxChipContext { Position = chip.Position, ShowsValue = chip.ShowsValue && !chip.IsChanging, ShownValue = chip.ShownValue };
    }

    // ComboboxTrigger.tsx:116-121: valuesRef[index] with the reason none; an index without a value selects nothing. valuesRef
    // is the filtered values with items, else the mounted items' (AriaCombobox.tsx:1073-1078, ComboboxItem.tsx:98-109).
    /// <inheritdoc />
    public override Task SelectTypeaheadMatchAsync(int index, EventSnapshot @event)
    {
        if (TriggerTypeahead is null || IsOpen || !TryTypeaheadValueAt(index, out TValue value))
        {
            return Task.CompletedTask;
        }

        return RunHandlerAsync(() => SetSelectedValueAsync(value, CreateDetails(EventReason.None, @event)));
    }

    /// <inheritdoc />
    public override async Task OnHighlightReportedAsync(int? index, EventSnapshot? @event)
    {
        // AriaCombobox.tsx:1433-1448 (onNavigate): automatic navigation while closed is ignored, except an inline clear, and
        // nothing is taken while the popup is exiting.
        if ((@event is null && !IsOpen && !(State.Inline && index is null)) || Lifecycle.DerivedTransitionStatus == TransitionStatus.Ending)
        {
            return;
        }

        // Base UI's onNavigate cannot run inside a DOM event handler: an eventless report that reaches C# while the store runs one
        // (the module's reset after the handler's own text change, received at one of its awaits) yields to the handler's highlight.
        if (@event is null && handlingEvent)
        {
            return;
        }

        // The module's answer to the store's own request, an eventless report of the index the store holds and has reported,
        // changes nothing: Base UI's list navigation does not call onNavigate for an index set from outside, so the post-commit
        // highlight is emitted once (AriaCombobox.tsx:1210-1225).
        if (@event is null && index is int at && State.ActiveIndex == at && lastHighlight.Emitted && lastHighlight.Index == at)
        {
            return;
        }

        await SetIndicesAsync(index, @event, fromModule: true);
    }

    /// <inheritdoc />
    public override Task ClearHighlightAsync(EventSnapshot? @event) => SetIndicesAsync(null, @event, fromModule: false, clearSelectedIndex: true);

    // ComboboxInput.tsx:188-216: unless the highlight is always on, an inline input clears the highlight it loses with the
    // focus and restores it on refocus, while its slot still exists; the saved index lasts one open cycle (:104-109).
    /// <inheritdoc />
    public override async Task OnInlineInputFocusAsync(bool focused)
    {
        if (!State.Inline)
        {
            return;
        }

        inlineInputFocused = focused;
        if (focused)
        {
            int? saved = savedActiveIndex;
            savedActiveIndex = null;
            if (saved is int at && at < CandidateValues().Count)
            {
                await SetIndicesAsync(at, null, fromModule: false);
            }

            return;
        }

        if (State.ActiveIndex is int active && inputs.AutoHighlight != ComboboxAutoHighlightMode.Always)
        {
            savedActiveIndex = active;
            await SetIndicesAsync(null, null, fromModule: false);
        }
    }

    /// <summary>Wires the store to the root's list navigation.</summary>
    /// <param name="behavior">The list navigation behavior.</param>
    /// <param name="request">Sends a C#-origin highlight to the list's handles.</param>
    public void AttachListNavigation(ListNavigationBehavior behavior, Func<int?, Task> request)
    {
        listBehavior = behavior;
        listNavigation = behavior.Context;
        requestHighlight = request;
    }

    /// <summary>Reads the three controlled values at a parameter set.</summary>
    /// <param name="parameters">The root's parameters.</param>
    /// <param name="names">The parameter names.</param>
    public void ReadControlled(Microsoft.AspNetCore.Components.ParameterView parameters, ComboboxValueNames names)
    {
        bool firstSet = !initialized;
        if (names.Value is { } valueName && names.DefaultValue is { } defaultName)
        {
            bool valueSupplied = parameters.TryGetValue(valueName, out TValue? value);
            bool defaultSupplied = parameters.TryGetValue(defaultName, out TValue? defaultValue);
            TValue before = valueState.Value;
            bool answered = valueState.Answered;
            valueState.Update(valueSupplied, value!, defaultSupplied, defaultValue!);
            if (!firstSet && ItemEquality.IsDirty(valueState.Value, before) && !ItemEquality.Compare(valueState.Value, before, inputs.IsItemEqualToValue))
            {
                NoteSuppliedValue(answered, multiple: false);
            }

            openRequests?.RemoveAll(OpenRequest.HasEnded);

            if (firstSet)
            {
                singlePresent = valueSupplied ? !ValueNull.IsNull(value) || !s_nullable : defaultSupplied && (!ValueNull.IsNull(defaultValue) || !s_nullable);
            }
            else if (valueState.IsControlled)
            {
                singlePresent = !ValueNull.IsNull(value) || !s_nullable;
            }
        }

        if (names.Values is { } valuesName && names.DefaultValues is { } defaultValuesName)
        {
            // CMB-EDGE-11: a controlled null is [] for every read.
            bool valuesSupplied = parameters.TryGetValue(valuesName, out IReadOnlyList<TValue>? values);
            bool defaultsSupplied = parameters.TryGetValue(defaultValuesName, out IReadOnlyList<TValue>? defaults);
            IReadOnlyList<TValue> before = SelectedValues;
            bool answered = valuesState.Answered;
            valuesState.Update(valuesSupplied, values ?? [], true, defaults ?? []);
            chipValuesChecked = false;
            if (!firstSet && ItemEquality.IsDirty(SelectedValues, before, inputs.IsItemEqualToValue))
            {
                NoteSuppliedValue(answered, multiple: true);
            }

            openRequests?.RemoveAll(OpenRequest.HasEnded);
        }

        // A root that gives its text as InputText names no input parameters (ApplyInputs reads it).
        if (names.InputValue is not { } inputName || names.DefaultInputValue is not { } defaultInputName)
        {
            return;
        }

        bool inputSupplied = parameters.TryGetValue(inputName, out string? inputValue);
        bool defaultInputSupplied = parameters.TryGetValue(defaultInputName, out string? defaultInputValue);

        // CMB-STA-19 (AriaCombobox.tsx:283, read at every render): hasInputValue is a given text, InputValue or
        // DefaultInputValue. InputValue is controlled iff supplied at the first parameter set, and a supplied null shows the
        // text derived from the selection, so `@bind-InputValue` on a field that starts null both derives and binds.
        HasInputValueParameter = (inputSupplied && inputValue is not null) || (defaultInputSupplied && defaultInputValue is not null);
        inputNullControlled = inputSupplied && inputValue is null;
        // The default is passed only when supplied: Controlled<T> compares it with the first set's, which it stored as default.
        bool defaultInputGiven = defaultInputSupplied && defaultInputValue is not null;
        inputValueState.Update(inputSupplied, inputValue ?? string.Empty, defaultInputGiven, defaultInputGiven ? defaultInputValue! : default!);
    }

    /// <summary>Applies the root's inputs: the flags, the filtered items, the labels and the input's derived label.</summary>
    /// <param name="next">The inputs of the parameter set.</param>
    /// <param name="fieldDisabled">Whether the enclosing field is disabled.</param>
    /// <param name="fieldControlId">The enclosing field's control id, the root's id when it has none of its own.</param>
    public void ApplyInputs(ComboboxRootInputs<TValue> next, bool fieldDisabled, string? fieldControlId = null)
    {
        ArgumentNullException.ThrowIfNull(next);
        bool firstSet = !initialized;
        inputs = next;

        // AUT-STA-09 (AutocompleteRoot.tsx:107-125, AriaCombobox.tsx:283; design point 1 (i) of M5 track 11, settled by the
        // orchestrator 2026-11-12): a given text is a controlled input value at every set, so a popup input never blanks it.
        if (next.InputText is { } given)
        {
            HasInputValueParameter = true;
            inputNullControlled = false;
            inputValueState.Update(true, given, false, default!);
        }
        CultureInfo? culture = next.Culture ?? defaultCulture;
        if (!collatorCreated || !Equals(collatorCulture, culture))
        {
            collatorCreated = true;
            collatorCulture = culture;
            collator = CollatorFilter.Create(culture);
        }

        ComboboxStoreState state = State;
        bool textChanged = false;
        bool disabled = fieldDisabled || next.Disabled;
        bool hasItems = next.Items is not null || next.ItemGroups is not null;
        string id = next.Id ?? fieldControlId ?? state.Id;
        state = state with
        {
            Id = id,
            SelectionMode = next.SelectionMode,
            Inline = next.Inline,
            Disabled = disabled,
            ReadOnly = next.ReadOnly,
            Required = next.Required,
            Grid = next.Grid,
            Virtualized = next.Virtualized,
            Modal = next.Modal,
            HasItems = hasItems,
        };

        if (firstSet)
        {
            initialized = true;

            // CMB-STA-19 (AriaCombobox.tsx:313-330): the uncontrolled initial text.
            if (HasInputValueParameter)
            {
                initialDefaultInputValue = next.DefaultInputValue ?? string.Empty;
            }
            else if (next.SelectionMode == ComboboxSelectionMode.Single)
            {
                initialDefaultInputValue = singlePresent ? LabelOf(valueState.Value) : string.Empty;
            }

            if (!inputValueState.IsControlled)
            {
                inputValueState.SetValueIfUncontrolled(initialDefaultInputValue);
            }

            state = state with
            {
                InputValue = inputNullControlled ? initialDefaultInputValue : inputValueState.Value,
                HasSelectedValue = ComputeHasSelectedValue(next.SelectionMode),
            };
        }
        else
        {
            // ADR 04 Amendments 2026-11-03 (6): a controlled text the consumer changed reaches the input's handle with a new
            // revision, as a commit does.
            string text = !inputValueState.IsControlled ? state.InputValue : inputNullControlled ? DerivedInputText() : inputValueState.Value;
            textChanged = inputValueState.IsControlled && !string.Equals(text, state.InputValue, StringComparison.Ordinal);

            // A typed text the consumer's render did not apply is written over the edit, as React re-asserts a controlled value.
            textChanged |= inputValueState.IsControlled && keptTypedText is not null && !string.Equals(keptTypedText, text, StringComparison.Ordinal);
            state = state with
            {
                InputValue = text,
                InputRevision = textChanged ? state.InputRevision + 1 : state.InputRevision,
                HasSelectedValue = ComputeHasSelectedValue(next.SelectionMode),
            };
        }

        keptTypedText = null;
        inputParametersApplied = true;
        if (textChanged)
        {
            inputAck = inputSeq;
        }

        Write(state);
        RefreshDerivation(State, contentMoved: !firstSet && ContentMoved());
        if (textChanged)
        {
            NotifyInputValueCommitted();
        }

        DiscardClosedQueryHighlight();

        // CMB-STA-28 (AriaCombobox.tsx:454-470): an inline list open on the first render never runs the closed sync, so the
        // selection's index is seeded once, for the list navigation to highlight and scroll to on mount.
        if (firstSet && next.Inline && OpenState.Value && hasItems && next.SelectionMode != ComboboxSelectionMode.None)
        {
            Write(State with { SelectedIndex = FindSelectedIndex() });
        }

        // AriaCombobox.tsx:1295-1308 (handleSelectedValueChanged): a controlled value the consumer changed outside a commit
        // resyncs the input to its label, whether or not the query changed since the open.
        SelectionMoved = ObserveSelection() && !firstSet;
        if (SelectionMoved && Single && !HasInputValueParameter && !State.InputInsidePopup)
        {
            labelSynced = false;
            labelSyncPending = true;
        }

        // CMB-STA-20 (AriaCombobox.tsx:1280-1331): a selection or label change resyncs the input's derived label.
        string selectedLabel = Single && singlePresent ? LabelOf(valueState.Value) : string.Empty;
        bool itemsChanged = !ReferenceEquals(lastItems, next.Items) || !ReferenceEquals(lastGroups, next.ItemGroups);
        bool labelChanged = !string.Equals(lastSelectedLabel, selectedLabel, StringComparison.Ordinal);
        lastItems = next.Items;
        lastGroups = next.ItemGroups;
        lastSelectedLabel = selectedLabel;
        // An accessor change is seen through the selected label it computes (`useValueChanged(selectedLabelString)`); the
        // roots pass one mutable inputs object, so a comparison of its delegates with the previous set's never differed, and
        // the filtered labels' own source check is DerivationKey's (issue 470). The Autocomplete audit's observation, 2026-12-01.
        if (!firstSet && (itemsChanged || labelChanged))
        {
            itemsLabelSyncPending = true;
        }

        if (!firstSet)
        {
            InputsApplied?.Invoke();
            if (ParameterChange.InPlace<TValue>() && (hasItems || next.FilteredItems is not null || next.FilteredItemGroups is not null || State.HasSelectedValue))
            {
                Data.Receive();
            }
        }
    }

    // The audit's AUT F10 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)"): the browser's
    // culture arrives a round trip after the first render on Server. A root with no Culture filters again under it; the text,
    // the highlight request and the selection stay as they are, as a new Culture parameter leaves them.
    /// <summary>Sets the culture the default filter uses while the root has no <c>Culture</c>, and filters again under it.</summary>
    /// <param name="culture">The browser's culture, or <see langword="null"/> for <see cref="CultureInfo.CurrentCulture"/>.</param>
    public void SetDefaultCulture(CultureInfo? culture)
    {
        defaultCulture = culture;
        CultureInfo? effective = inputs.Culture ?? culture;
        if (!initialized || !collatorCreated || Equals(collatorCulture, effective))
        {
            return;
        }

        collatorCulture = effective;
        collator = CollatorFilter.Create(effective);
        RefreshDerivation(State);
    }

    // The field's disabled state is the combobox's too, and the field can change with no parameter set of the root.
    /// <summary>Applies the enclosing field's disabled state after it changed.</summary>
    /// <param name="disabled">Whether the enclosing field is disabled.</param>
    /// <returns><see langword="true"/> if the combobox's own disabled state changed with it.</returns>
    public bool SetFieldDisabled(bool disabled)
    {
        bool next = disabled || inputs.Disabled;
        if (!initialized || State.Disabled == next)
        {
            return false;
        }

        Write(State with { Disabled = next });
        return true;
    }

    /// <summary>Records the value an item part renders, which the list joins to the reported order.</summary>
    /// <param name="item">The item's composite behavior.</param>
    /// <param name="value">The item's value.</param>
    /// <param name="present"><see langword="false"/> for an item without a value under a root of a non-nullable value type.</param>
    public void RegisterRenderedValue(CompositeItemBehavior item, TValue value, bool present = true)
    {
        // ComboboxItem.tsx:98-109: an item writes its value at its index whenever the value changes, so a positional
        // template that hands an item another value under the same id keeps the registry current. An item without a value
        // of a value-type root holds an absent slot, which matches no value.
        bool had = itemValues.TryGetValue(item, out TValue? previous);
        bool changed = present ? !had || !Equality.Is(previous, value) : had;
        if (present)
        {
            itemValues[item] = value;
        }
        else
        {
            itemValues.Remove(item);
        }

        if (changed && renderedPositions.TryGetValue(item, out int position))
        {
            // Audit F9 (2026-12-01; ADR 16): each item compares only its own value there; one scan after the items of a
            // render have written theirs (ReassertStaleSelectedIndex) stands for all of them, so a positional list whose
            // values all moved costs O(n), not n scans.
            renderedValues[position] = new ItemSlot<TValue>(present ? value : default!, present);
            selectedIndexStale = true;
        }
    }

    /// <summary>
    /// Re-asserts the selection's index once after rendered items changed their values (ComboboxItem.tsx:111-135); called from
    /// an item's after-render, so the items of one render share one scan.
    /// </summary>
    public void ReassertStaleSelectedIndex()
    {
        if (selectedIndexStale)
        {
            selectedIndexStale = false;
            ReassertSelectedIndex();
        }
    }

    /// <summary>Removes an item part's value.</summary>
    /// <param name="item">The item's composite behavior.</param>
    public void UnregisterRenderedValue(CompositeItemBehavior item)
    {
        itemValues.Remove(item);
        renderedPositions.Remove(item);
    }

    /// <summary>Gets an item part's value as a slot of the rendered registry.</summary>
    /// <param name="item">The item's composite behavior.</param>
    /// <returns>The value, present, or an absent slot for an item without one.</returns>
    public ItemSlot<TValue> RenderedValueOf(CompositeItemBehavior item) =>
        itemValues.TryGetValue(item, out TValue? value) ? new ItemSlot<TValue>(value, true) : new ItemSlot<TValue>(default!, false);

    /// <summary>Finds an item's position among the filtered values, the index of a virtualized item that gives none.</summary>
    /// <param name="value">The item's value.</param>
    /// <param name="nullItem">Whether the item stands for <c>null</c>: it has no value, or a <see langword="null"/> one.</param>
    /// <returns>The index, or -1 when the filtered values do not hold the item.</returns>
    public int FilteredIndexOf(TValue value, bool nullItem)
    {
        // ComboboxItem.tsx:227-246 (ComboboxItemVirtualizedIndex): findItemIndex over flatFilteredValues.
        if (!UsesCollection)
        {
            return -1;
        }

        ReadOnlySpan<ItemSlot<TValue>> slots = filteredSlots;
        if (!nullItem)
        {
            // Design point 1 (a): in constant time under the default comparer, the map built once per filtered derivation.
            if (inputs.IsItemEqualToValue is not null)
            {
                return ItemEquality.FindItemIndex(slots, value, inputs.IsItemEqualToValue);
            }

            if (!ReferenceEquals(filteredIndexBuiltFor, filteredSlots))
            {
                filteredIndex.Build(slots);
                filteredIndexBuiltFor = filteredSlots;
            }

            return filteredIndex.IndexOf(value);
        }

        for (int i = 0; i < slots.Length; i++)
        {
            if (slots[i].Present && ValueNull.IsNull(slots[i].Value))
            {
                return i;
            }
        }

        return -1;
    }

    // ComboboxItem.tsx:98-109 (useCompositeListItem's index): an item given an explicit index writes its value at that index,
    // as the module's registry places it, so the registry has holes where an indexed item is not mounted; an unregistered item
    // (a negative index, ComboboxItem.tsx:74) writes none.
    /// <summary>Records the values of the items that rendered, for a list without <c>Items</c>.</summary>
    /// <param name="order">The items, in the reported order; an item with an explicit index holds that position.</param>
    public void SetRenderedValues(IReadOnlyList<CompositeItemBehavior> order)
    {
        int length = order.Count;
        for (int i = 0; i < order.Count; i++)
        {
            if (order[i].Registration.Index is int explicitIndex && explicitIndex >= length)
            {
                length = explicitIndex + 1;
            }
        }

        ItemSlot<TValue>[] values = new ItemSlot<TValue>[length];
        renderedPositions.Clear();
        for (int i = 0; i < order.Count; i++)
        {
            if (order[i].Registration.Index is < 0)
            {
                continue;
            }

            int position = order[i].Registration.Index is int explicitIndex ? explicitIndex : i;
            renderedPositions[order[i]] = position;
            values[position] = RenderedValueOf(order[i]);
        }

        renderedValues = values;

        SyncSelectedIndex();
        selectedIndexStale = false;
        ReassertSelectedIndex();
        if (pendingAutofill is not null || pendingHighlight is not null)
        {
            RequestBoundary();
        }
    }

    /// <summary>Determines whether <paramref name="value"/> is selected, Base UI's <c>isSelected</c> selector.</summary>
    /// <param name="value">An item's value.</param>
    /// <param name="nullItem">Whether the item stands for <c>null</c>: it has no value, or a <see langword="null"/> one.</param>
    /// <returns><see langword="true"/> if the item is selected.</returns>
    public bool IsSelected(TValue value, bool nullItem)
    {
        // itemEquality.ts:17-19: a null operand matches only a null one, so the null item is selected while nothing is.
        return State.SelectionMode switch
        {
            ComboboxSelectionMode.Single => singlePresent ? !nullItem && ItemEquality.Compare(value, valueState.Value, inputs.IsItemEqualToValue) : nullItem,
            ComboboxSelectionMode.Multiple => ItemEquality.Includes(SelectedValues, value, inputs.IsItemEqualToValue),
            _ => false,
        };
    }

    /// <summary>Gets the label of a value, by the root's label converter.</summary>
    /// <param name="value">The value.</param>
    /// <returns>The value's label.</returns>
    public string LabelOf(TValue? value) =>
        TryCollectionLabel(value!, out string label) ? label : ValueLabels.StringifyAsLabel<TValue>(value!, inputs.ItemToStringLabel);


    /// <summary>Gets the form value of a value, by the root's value converter.</summary>
    /// <param name="value">The value.</param>
    /// <returns>The value's serialized text.</returns>
    public string ValueTextOf(TValue? value) => ValueLabels.StringifyAsValue<TValue>(value!, inputs.ItemToStringValue);

    /// <summary>Gets the index of the first selected item among the rendered items, or <see langword="null"/>.</summary>
    /// <returns>The index.</returns>
    public int? FindSelectedIndex()
    {
        ReadOnlySpan<ItemSlot<TValue>> registry = State.HasItems ? filteredSlots : renderedValues;
        return State.SelectionMode switch
        {
            ComboboxSelectionMode.Single when singlePresent => ItemEquality.FindSelectionIndex(registry, valueState.Value, inputs.IsItemEqualToValue),
            ComboboxSelectionMode.Multiple => ItemEquality.FindSelectionIndex(registry, SelectedValues, inputs.IsItemEqualToValue),

            // AUT-STA-08, §16 Q3 (ComboboxItem.tsx:110-135; design point 1 (ii) of M5 track 11, settled by the orchestrator
            // 2026-11-12): without Items, the rendered item equal to the activated value is the selected index.
            ComboboxSelectionMode.None when singlePresent && !State.HasItems => ItemEquality.FindSelectionIndex(registry, valueState.Value, inputs.IsItemEqualToValue),
            _ => null,
        };
    }

    /// <inheritdoc />
    public override Task<bool> SetInputValueAsync(string text, ChangeEventDetails details, bool typed = false) => SetInputValueCoreAsync(text, details, typed, report: null);

    /// <inheritdoc />
    public override void SetInputInsidePopup(bool insidePopup)
    {
        bool inside = insidePopup || State.Inline;
        if (State.InputInsidePopup != inside)
        {
            Write(State with { InputInsidePopup = inside });
        }

        // CMB-STA-19: an input inside the popup starts blank when no input value was given.
        if (inside && !HasInputValueParameter && State.InputValue.Length != 0)
        {
            _ = ObserveAsync(SetInputValueAsync(string.Empty, CreateDetails(EventReason.None, null)));
        }
    }

    /// <summary>
    /// Notes that a binding callback for the text begins, whose render brings the application's answer: that of the change callback before
    /// it can still have the text from before.
    /// </summary>
    public void ExpectInputAnswer() => inputParametersApplied = false;

    /// <inheritdoc />
    public override void ForceMount()
    {
        if (!State.HasItems && !State.ForceMounted)
        {
            Write(State with { ForceMounted = true });
        }
    }

    /// <inheritdoc />
    public override async Task<bool> RequestOpenAsync(bool open, OpenChangeEventDetails details)
    {
        ArgumentNullException.ThrowIfNull(details);

        // CMB-STA-18: setOpen returns at once when the requested state is the current one.
        if (IsOpen == open)
        {
            return FindsClosed(open, details);
        }

        // CMB-DIS-02 (AriaCombobox.tsx:765-775): with items, nothing filtered and no empty state, Escape may close a parent.
        if (details.Reason == EventReason.EscapeKey && State.HasItems && filtered.Flat.Count == 0 && !EmptyMounted)
        {
            details.AllowPropagation();
        }

        // AriaCombobox.tsx:994-1040: a selection that changed while the popup was closed is indexed in that change's commit. The
        // boundary comes a round trip after it on Server, so behind an open the user asked for meanwhile: the list then opened
        // with a value the user had deleted highlighted, and Enter chose it again (2026-12-17).
        if (open && !IsOpen)
        {
            SyncSelectedIndex();
        }

        bool applied = await base.RequestOpenAsync(open, details);

        // The independent review of the audit's F1 (2026-12-01): an autofill still waiting for the items when the user opens or
        // closes the popup is dropped, so items that render for the open never select its stale text.
        if (applied)
        {
            pendingAutofill = null;
        }
        if (applied && !open && State.InputInsidePopup && (details.Reason == EventReason.FocusOut || details.Reason == EventReason.OutsidePress))
        {
            NotifyClosedFromInsidePopup();
        }

        return applied;
    }

    /// <inheritdoc />
    public override async Task AtBatchBoundaryAsync()
    {
        await base.AtBatchBoundaryAsync();
        await ObserveQueryAndOpenAsync();
        if (pendingAutofill is { } autofill && (State.HasItems ? renderedList is not null : renderedValues.Length != 0))
        {
            pendingAutofill = null;

            // A rendered-label read waits for the List's handle; the rest of the boundary does not wait for it.
            await MatchAutofillAsync(autofill.Text, autofill.Details, awaitRead: false);
        }

        await SettleLabelSyncAsync();

        SyncSelectedIndex();
        await ResolvePendingHighlightAsync();
    }

    /// <inheritdoc />
    protected override async Task<bool> RunConsumerStepAsync(bool open, OpenChangeEventDetails details)
    {
        bool applied = await base.RunConsumerStepAsync(open, details);

        // AriaCombobox.tsx:779-788: a typed request must not highlight a later open.
        if (pendingHighlight is { HasQuery: true } && (details.Reason == EventReason.InputChange) == details.IsCanceled)
        {
            pendingHighlight = null;
        }

        if (!applied)
        {
            return false;
        }

        if (open && closeQuery is not null)
        {
            await HandleInterruptedReopenAsync(details.Reason == EventReason.InputChange);
        }

        if (!open && queryChangedAfterOpen)
        {
            string query = handlerQuery ?? Query;
            if (Single)
            {
                if (!State.Inline)
                {
                    closeQuery = query;
                }

                if (query.Length == 0)
                {
                    queryChangedAfterOpen = false;
                }
            }
            else if (Multiple)
            {
                if (!State.Inline)
                {
                    closeQuery = query;
                }

                Task cleared = State.InputInsidePopup ? SetIndicesAsync(null, null, fromModule: false) : Task.CompletedTask;
                if (!State.InputInsidePopup || State.Inline)
                {
                    await SetInputValueAsync(string.Empty, CreateDetails(EventReason.InputClear, details.Event, isItemPress: details.Reason == EventReason.ItemPress));
                }

                await cleared;
            }
        }

        await ObserveQueryAndOpenAsync();
        return true;
    }

    /// <inheritdoc />
    protected override void AbandonCompletion() => completionAbandoned = true;

    /// <inheritdoc />
    protected override void OnUnmount()
    {
        base.OnUnmount();
        _ = ObserveAsync(HandleUnmountCleanupAsync());
    }

    /// <summary>Applies a controlled value the consumer changed between parameter sets.</summary>
    public void OnControlledSelectionChanged() => OnSelectionCommitted();

    /// <inheritdoc />
    Task IControlledValueOwner.ReachAnswerAsync(object state) => ReferenceEquals(state, valuesState) ? ReachRenders?.Invoke() ?? Task.CompletedTask : Task.CompletedTask;

    /// <inheritdoc />
    /// <remarks>
    /// The record is written, and rendered, before <see cref="OnUnmount"/> runs the cleanup; the cleanup is noted first, so no
    /// update of the input says the popup unmounted before the cleanup has given it its text.
    /// </remarks>
    private protected override ComboboxStoreState WithUnmounted(ComboboxStoreState state, in PopupLifecycleState lifecycle)
    {
        BeginUnmountCleanup();
        searchEnding |= queryChangedAfterOpen;
        return base.WithUnmounted(state, lifecycle);
    }

    // ComboboxChipRemove.tsx:85 filters by the chip's index, so of two equal values only the pressed chip's goes. A removal the page does not
    // show yet has moved the values behind it forward, so the search goes from the chip's place to the front first. The value itself counts
    // before one that is only equal to it.
    private int PlaceOf(ComboboxChipContext chip, IReadOnlyList<TValue> values)
    {
        if (!chip.ShowsValue)
        {
            return -1;
        }

        TValue shown = (TValue)chip.ShownValue!;
        int place = Math.Min(chip.Position, values.Count - 1);
        int equal = -1;
        for (int i = 0; i < values.Count; i++)
        {
            int at = i <= place ? place - i : i;
            if (!ItemEquality.IsDirty(values[at], shown))
            {
                return at;
            }

            if (equal < 0 && ItemEquality.Compare(values[at], shown, inputs.IsItemEqualToValue))
            {
                equal = at;
            }
        }

        return equal;
    }

    // Base UI clears the highlight and sets the values in one handler. The page answers a clear a round trip later on Server: values stored
    // behind that answer wrote over what the person had done meanwhile, and a submission let go by then missed the removal.
    private async Task SetValuesBehindAsync(Task cleared, IReadOnlyList<TValue> values, ChangeEventDetails details)
    {
        try
        {
            await SetSelectedValuesAsync(values, details);
        }
        finally
        {
            await cleared;
        }
    }

    // By the root's comparison, or by what the values hold where an application's render makes them anew.
    private bool IsSameItem(TValue item, TValue pressed) =>
        ItemEquality.Compare(item, pressed, inputs.IsItemEqualToValue) || EqualityComparer<TValue>.Default.Equals(item, pressed);

    // Whether the value is an object no item has any more, so that only the text can tell the one made in its place. A record or a value type that holds
    // something else is another item where it is in another element than the pressed one, and another string, number or Guid always is.
    private bool IsMadeAnew(TValue pressed, bool isInItsElement) =>
        inputs.IsItemEqualToValue is null
        && pressed is { } value
        && Type.GetTypeCode(value.GetType()) == TypeCode.Object
        && value is not Guid
        && (isInItsElement || (!typeof(TValue).IsValueType && value is not IEquatable<TValue>))
        && !itemValues.ContainsValue(pressed);

    // The item the page shows under an id, which a render on its way can have given to another one.
    private ComboboxCompositeItem<TValue>? ShownItem(string? id, out ItemSlot<TValue> shown)
    {
        shown = default;
        if (id is null)
        {
            return null;
        }

        if (renderedList?.FindItem(id) is ComboboxCompositeItem<TValue> present && present.TryGetShownValue(id, RenderedValueOf(present), out shown))
        {
            return present;
        }

        foreach ((CompositeItemBehavior other, TValue value) in itemValues)
        {
            if (other is ComboboxCompositeItem<TValue> item && item.TryGetShownValue(id, new ItemSlot<TValue>(value, true), out shown))
            {
                return item;
            }
        }

        shown = default;
        return null;
    }

    private async Task MaybeOpenOnInputAsync(string trimmed, bool opens, bool autoHighlight, EventSnapshot @event)
    {
        if (State.ReadOnly || State.Disabled || trimmed.Length == 0 || !opens)
        {
            return;
        }

        await RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.InputChange, @event));
        if (!autoHighlight)
        {
            await ClearHighlightAsync(@event);
        }
    }

    private async Task SetIndicesAsync(int? activeIndex, EventSnapshot? @event, bool fromModule, bool clearSelectedIndex = false)
    {
        // The review of the issue 541, 544 and 545 fixes (2026-12-21): where the highlight fills the input, the index the input
        // sends waits from the write on for the label the emission writes (ComboboxOptions.Highlighted).
        bool fills = inputs.HighlightFillsInput;
        if (fills)
        {
            BeginHighlightCallbacks();
        }

        try
        {
            ComboboxStoreState state = State;
            if (state.ActiveIndex != activeIndex || (clearSelectedIndex && state.SelectedIndex is not null))
            {
                Write(state with { ActiveIndex = activeIndex, SelectedIndex = clearSelectedIndex ? null : state.SelectedIndex });
            }

            // A request equal to the module's mirror is not sent: on Server a typed change's clear, answered a round trip late,
            // would otherwise overwrite a highlight the user moved since (the mirror already shows none for the typing). The mirror
            // counts a request still on its way, which the module applies after the report it last sent (the root-a race, 2026-12-21).
            Task asked = !fromModule && requestHighlight is not null && listBehavior?.ExpectedHighlightedIndex != activeIndex ? requestHighlight(activeIndex) : Task.CompletedTask;

            // Base UI's setIndices reports the highlight in its own call: what a caller does next follows it, not the page's answer.
            try
            {
                await EmitHighlightAsync(activeIndex, @event);
            }
            finally
            {
                await asked;
            }
        }
        finally
        {
            if (fills)
            {
                EndHighlightCallbacks();
            }
        }
    }

    // Base UI's `store.set('activeIndex', …)` in the post-commit highlight (AriaCombobox.tsx:1104-1202): the index moves, and
    // the module is asked for it, with no emission; ResolvePendingHighlightAsync's reconciliation emits when the highlighted
    // item changed (the Autocomplete audit's F4, 2026-12-01).
    private Task MoveActiveIndexAsync(int? activeIndex)
    {
        if (State.ActiveIndex != activeIndex)
        {
            Write(State with { ActiveIndex = activeIndex });
        }

        // No state machine of its own (ADR 16): the request's task is the caller's to await.
        return requestHighlight is not null && listBehavior?.ExpectedHighlightedIndex != activeIndex ? requestHighlight(activeIndex) : Task.CompletedTask;
    }

    private async Task EmitHighlightAsync(int? index, EventSnapshot? @event)
    {
        // AriaCombobox.tsx:606-624 (emitHighlight): a clear of a clear highlight is not reported.
        if (index is not int at || at < 0)
        {
            if (!lastHighlight.Emitted)
            {
                return;
            }

            lastHighlight = default;
            lastHighlight = default;
            await InvokeHighlightedAsync(default, -1, @event);
            return;
        }

        // The candidate at the index, read without copying the rendered registry (final review N2).
        TValue value = CandidateAt(at);
        lastHighlight = (true, value, at);
        await InvokeHighlightedAsync(value, at, @event);
    }

    private Task InvokeHighlightedAsync(TValue? value, int index, EventSnapshot? @event)
    {
        if (inputs.ItemHighlighted is not { } callback)
        {
            return Task.CompletedTask;
        }

        HighlightEventDetails details = new(HighlightReason.From(@event), index, @event);
        return inputs.HighlightFillsInput ? InvokeFillingHighlightedAsync(callback, value, details) : callback(value, details);
    }

    // The review of the issue 541, 544 and 545 fixes (2026-12-21): counted from before the callback, whose synchronous part can
    // write the label.
    private async Task InvokeFillingHighlightedAsync(Func<TValue?, HighlightEventDetails, Task> callback, TValue? value, HighlightEventDetails details)
    {
        BeginHighlightCallbacks();
        try
        {
            await callback(value, details);
        }
        finally
        {
            EndHighlightCallbacks();
        }
    }

    private ChangeEventDetails CreateDetails(EventReason reason, EventSnapshot? @event, bool? isItemPress = null) =>
        inputs.CreateChangeDetails(reason, @event, null, isItemPress);

    private async Task HandleUnmountCleanupAsync()
    {
        // AriaCombobox.tsx:952-992 (handleUnmountCleanup); onOpenChangeComplete(false) is the lifecycle's.
        bool queryChanged = queryChangedAfterOpen;
        queryChangedAfterOpen = false;
        closeQuery = null;

        // Issue 544: Base UI's list navigation takes a focusItemOnOpen that changes while closed (useListNavigation.ts:378-387), so
        // the next open by a key highlights the selected item. Where the cleanup changes no state of the root, as with
        // FilteredItems, the root's options went with its next render, which on Server reaches the page after an open the user
        // asked for meanwhile: the list then opened on no item. They go now; the rest of the cleanup does not wait for them, as
        // keys typed within that round trip would otherwise reach C# before it.
        Task focusSent = Task.CompletedTask;

        // The keys behind an Escape (ADR 04 Amendments 2026-12-21): the highlight's clear waits for the list's handles, and an Autocomplete's
        // for its label, so the input's update says the popup unmounted only from the end of both (UnmountCleanupPending, begun in
        // WithUnmounted). The text waits for neither: the person can type the next one meanwhile.
        try
        {
            if (queryChanged && listBehavior is not null)
            {
                listBehavior.FocusItemOnOpen = FocusItemOnOpen;
                focusSent = listBehavior.FlushAsync();
            }

            Task cleared = SetIndicesAsync(null, null, fromModule: false, clearSelectedIndex: State.SelectionMode == ComboboxSelectionMode.None);
            if (Multiple && State.InputValue.Length != 0 && !hadInputClear)
            {
                await SetInputValueAsync(string.Empty, CreateDetails(EventReason.InputClear, null));
            }

            if (Single)
            {
                if (State.InputInsidePopup)
                {
                    if (State.InputValue.Length != 0)
                    {
                        await SetInputValueAsync(string.Empty, CreateDetails(EventReason.InputClear, null));
                    }
                }
                else
                {
                    string label = singlePresent ? LabelOf(valueState.Value) : string.Empty;
                    if (!string.Equals(State.InputValue, label, StringComparison.Ordinal))
                    {
                        await SetInputValueAsync(label, CreateDetails(label.Length == 0 ? EventReason.InputClear : EventReason.None, null));
                    }
                }
            }

            RefreshDerivation(State);
            await cleared;
        }
        finally
        {
            searchEnding = false;
            EndUnmountCleanup();
        }

        await focusSent;
    }

    private async Task HandleInterruptedReopenAsync(bool isInputChange)
    {
        // AriaCombobox.tsx:735-755.
        string inputValue = State.InputValue;
        string selectedLabel = Single && singlePresent ? LabelOf(valueState.Value) : string.Empty;
        bool inputMatchesSelected = Single && !State.InputInsidePopup && string.Equals(inputValue, selectedLabel, StringComparison.Ordinal);
        bool clearsPendingInput = !isInputChange
            && State.InputInsidePopup
            && !State.Inline
            && inputValue.Length != 0
            && (string.Equals(inputValue.Trim(), closeQuery, StringComparison.Ordinal) || string.Equals(inputValue, selectedLabel, StringComparison.Ordinal));
        if (!isInputChange && (clearsPendingInput || inputValue.Length == 0 || inputMatchesSelected))
        {
            queryChangedAfterOpen = false;
        }

        closeQuery = null;
        if (clearsPendingInput)
        {
            await SetInputValueAsync(string.Empty, CreateDetails(EventReason.InputClear, null));
        }
    }

    // `shareDetails`: one details object for the text and the value, so canceling the text's change cancels the value's too.
    private async Task<ChangeEventDetails> ClearAsync(EventReason reason, EventSnapshot @event, bool shareDetails)
    {
        // ComboboxInput.tsx:347-362 (the closed Escape, one details object) and ComboboxClear.tsx:108-117 (the clear button,
        // one for the text and one for the value): the text, then the value.
        decidedSinceText = true;
        ChangeEventDetails textDetails = CreateDetails(reason, @event);
        await SetInputValueAsync(string.Empty, textDetails);
        ChangeEventDetails details = shareDetails ? textDetails : CreateDetails(reason, @event);
        if (Multiple)
        {
            await SetSelectedValuesAsync([], details);
        }
        else if (Single)
        {
            await SetSelectedValueAsync(default!, details, present: false);
        }
        else
        {
            // AUT-STA-08 (design point 1 (ii)): the internal value resets to null, which no callback reports.
            singlePresent = false;
            valueState.SetValueIfUncontrolled(default!);
            Write(State with { SelectionRevision = State.SelectionRevision + 1 });
        }

        return details;
    }

    private async Task<bool> SetSelectedValueAsync(TValue value, ChangeEventDetails details, bool present = true)
    {
        // AriaCombobox.tsx:854-877 (setSelectedValue, single).
        valueRequested = true;
        requestedValue = value;
        Task<bool> notified = valueState.NotifyTrackedAsync(value, details, inputs.OnValueChange, out Task change);
        if (!change.IsCompleted)
        {
            KeepOpen([value], change);
        }

        if (!await notified)
        {
            return false;
        }

        Task committed = valueState.CommitTrackedAsync(value, inputs.ValueChanged, out Task binding);
        if (!binding.IsCompleted)
        {
            KeepOpen([value], binding);
        }

        await committed;
        selectionAwaited = valueRequested && valueState.IsControlled;
        if (!valueState.IsControlled)
        {
            singlePresent = present && (!ValueNull.IsNull(value) || !s_nullable);
        }

        // useValueChanged(selectedValue) (AriaCombobox.tsx:1328): what follows a selection runs once, when the value changed. A
        // controlled value the consumer has not taken yet, or refuses, changes nothing here: the root's next parameter set
        // brings the new one and runs it, or has already.
        if (ObserveSelection())
        {
            OnSelectionCommitted();
        }

        // AUT-PTR-02, §16 Q7 (AriaCombobox.tsx:866-868; design point 1 (iii) of M5 track 11, settled by the orchestrator
        // 2026-11-12): None mode fills only while a Popup part is mounted (popupRef.current), so an inline list without one never fills.
        bool fillInput = (State.SelectionMode == ComboboxSelectionMode.None && PopupMounted && inputs.FillInputOnItemPress) || (Single && !State.InputInsidePopup);
        if (fillInput)
        {
            await SetInputValueAsync(present ? LabelOf(value) : string.Empty, CreateDetails(details.Reason, details.Event));
        }

        return true;
    }

    private async Task<bool> SetSelectedValuesAsync(IReadOnlyList<TValue> values, ChangeEventDetails details)
    {
        valueRequested = true;
        requestedValues = values;
        Task<bool> notified = valuesState.NotifyTrackedAsync(values, details, inputs.OnValuesChange, out Task change);
        if (!change.IsCompleted)
        {
            KeepOpen(values, change);
        }

        if (!await notified)
        {
            return false;
        }

        // The commit tells the application of the values, whose render is then for them.
        chipValuesChecked = false;
        Task committed = valuesState.CommitTrackedAsync(values, inputs.ValuesChanged, out Task binding);
        if (!binding.IsCompleted)
        {
            KeepOpen(values, binding);
        }

        await committed;
        chipValuesChecked = false;
        selectionAwaited = valueRequested && valuesState.IsControlled;

        // As in single mode; uncontrolled values are a new list at each commit.
        if (!valuesState.IsControlled || ObserveSelection())
        {
            OnSelectionCommitted();
        }

        return true;
    }

    // The render behind a request brings the consumer's answer to it, whatever that is. One that brings a value asked for is the answer however
    // late it comes, to an earlier request too while its callback runs; any other value is a change of the consumer's own.
    private void NoteSuppliedValue(bool answered, bool multiple)
    {
        bool last = valueRequested && (multiple ? Supplies(requestedValues) : ItemEquality.Compare(valueState.Value, requestedValue!, inputs.IsItemEqualToValue));
        bool open = TakeOpenRequest(multiple);
        if (open && !last)
        {
            // The answer to an earlier request; the last one still waits for its own.
            return;
        }

        if (!last && (answered || !valueRequested))
        {
            OvertakeKeptEnters();
        }

        valueRequested = false;
        requestedValue = default;
        requestedValues = null;
        selectionAwaited = false;
    }

    private void KeepOpen(IReadOnlyList<TValue> values, Task callback)
    {
        if (valueState.IsControlled || valuesState.IsControlled)
        {
            (openRequests ??= []).Add(new OpenRequest(values, callback));
        }
    }

    // Whether the value supplied is one an open request asked for, which is then answered.
    private bool TakeOpenRequest(bool multiple)
    {
        for (int i = 0; i < openRequests?.Count; i++)
        {
            IReadOnlyList<TValue> asked = openRequests[i].Values;
            if (multiple ? Supplies(asked) : ItemEquality.Compare(valueState.Value, asked[0], inputs.IsItemEqualToValue))
            {
                openRequests.RemoveAt(i);
                return true;
            }
        }

        return false;
    }

    private bool Supplies(IReadOnlyList<TValue>? asked) => !ItemEquality.IsDirty(SelectedValues, asked, inputs.IsItemEqualToValue);

    // Blazor skips an application's own chip while the text it is given stays the same. Such a chip shows another value after the
    // change, and only a render of its own tells when the page has it, so it asks for one.
    private void MarkChipsBehind()
    {
        if (!Multiple || Chips is not { } chips)
        {
            return;
        }

        bool any = false;
        IReadOnlyList<TValue> values = SelectedValues;
        foreach (ComboboxChipContext chip in chips.InOrder)
        {
            if (!chip.ShowsValue || chip.Position >= values.Count || !ItemEquality.Compare(values[chip.Position], (TValue)chip.ShownValue!, inputs.IsItemEqualToValue))
            {
                chip.Behind = true;
                any = true;
            }
        }

        if (any)
        {
            chips.RenderBehind?.Invoke();
        }
    }

    private void OnSelectionCommitted()
    {
        MarkChipsBehind();
        Write(State with { HasSelectedValue = ComputeHasSelectedValue(State.SelectionMode), SelectionRevision = State.SelectionRevision + 1 });
        SelectionCommitted?.Invoke();

        // CMB-STA-20: in single mode with the input outside the popup and no input value given, the input follows the label,
        // after the commit (Base UI's useValueChanged, a layout effect: after the selection's own fill).
        if (Single && !HasInputValueParameter && !State.InputInsidePopup)
        {
            labelSynced = false;
            labelSyncPending = true;
        }

        RefreshDerivation(State);
    }

    // AriaCombobox.tsx:1295-1318: the selection's change syncs the input's label; an items or label change syncs it unless the
    // query changed since the open, read when the sync runs (syncInputAfterItemsOrLabelChange).
    private async Task RunLabelSyncAsync()
    {
        if (labelSyncPending)
        {
            labelSyncPending = false;
            itemsLabelSyncPending = false;
            await SyncInputToSelectedLabelAsync();
        }

        if (itemsLabelSyncPending)
        {
            itemsLabelSyncPending = false;
            if (!queryChangedAfterOpen)
            {
                labelSynced = false;
                await SyncInputToSelectedLabelAsync();
            }
        }
    }

    // The sync of a selection that no RunHandlerAsync wraps. A handler's own sync runs after it: on Server a render inside the
    // handler reaches the batch boundary before the handler's open request, which a typed reopen needs first.
    private Task SettleLabelSyncAsync() => handlingEvent ? Task.CompletedTask : RunLabelSyncAsync();

    private async Task SyncInputToSelectedLabelAsync()
    {
        if (!Single || HasInputValueParameter || State.InputInsidePopup)
        {
            return;
        }

        string label = singlePresent ? LabelOf(valueState.Value) : string.Empty;
        if (labelSynced && string.Equals(syncedLabel, label, StringComparison.Ordinal))
        {
            return;
        }

        if (!string.Equals(State.InputValue, label, StringComparison.Ordinal))
        {
            labelSynced = true;
            syncedLabel = label;
            if (!await SetInputValueAsync(label, CreateDetails(EventReason.None, null)))
            {
                // A canceled sync is retried by the next trigger.
                labelSynced = false;
            }
        }
    }

    // `report`: the number of the typed report this change answers, or null for a C#-origin change, which acknowledges the
    // newest report received.
    private async Task<bool> SetInputValueCoreAsync(string text, ChangeEventDetails details, bool typed, int? report)
    {
        // AriaCombobox.tsx:655-733 (setInputValue).
        ArgumentNullException.ThrowIfNull(text);
        ArgumentNullException.ThrowIfNull(details);
        inputParametersApplied = false;
        bool applied = await inputValueState.NotifyAsync(text, details, inputs.OnInputValueChange);

        // The independent review (2026-12-01): a newer report arrived while the consumer's callback awaited, so this change is
        // superseded and commits nothing (Base UI handles each change synchronously, so an older one never lands last).
        if (report is int seq && seq != inputSeq)
        {
            return false;
        }

        if (!applied)
        {
            // ADR 05 Amendments 2026-10-18 item 2: an uncontrolled typed edit the browser already shows is committed; its
            // follow-ups are skipped (CMB-EVT-07's note).
            if (typed && !inputValueState.IsControlled)
            {
                await CommitInputValueAsync(text, typed, report);
            }
            else if (typed && keptTypedText is not null && AwaitsConsumerRender() is not null)
            {
                // The text the consumer kept is the one of the edit before, which its render has still to bring.
                keptTypedText = text;
            }
            else if (typed)
            {
                // A controlled text the consumer kept: the input's handle writes it over the typed edit.
                inputAck = report ?? inputSeq;
                Write(State with { InputRevision = State.InputRevision + 1 });
                NotifyInputValueCommitted();
            }

            return false;
        }

        hadInputClear = details.Reason == EventReason.InputClear;
        int membership = State.MembershipRevision;
        if (details.Reason == EventReason.InputChange)
        {
            if (IsOpen && closeQuery is not null)
            {
                closeQuery = null;
            }

            if (typed)
            {
                bool hasQuery = text.Trim().Length != 0;
                if (hasQuery)
                {
                    queryChangedAfterOpen = true;
                }

                pendingHighlight = new PendingHighlight(hasQuery, false);
                restoreWaitedOn = null;
                if (hasQuery && inputs.AutoHighlight != ComboboxAutoHighlightMode.Off && State.ActiveIndex is null && (IsOpen || State.Inline))
                {
                    Write(State with { ActiveIndex = 0 });
                }
            }
        }
        else if (details.Reason == EventReason.InputClear && text.Length == 0 && State.InputInsidePopup)
        {
            pendingHighlight = new PendingHighlight(false, true);
            restoreWaitedOn = null;
        }

        await CommitInputValueAsync(text, typed, report);

        // AriaCombobox.tsx:1087-1242 run after every commit. A change that leaves the store's filtered membership as it was
        // while the list is navigable renders no part, and its candidates are already the rendered items, so the pending
        // highlight resolves here: a Root render would render all of its content again (CMB-EDGE-10). Any other change asks
        // for the boundary, after the items it mounts have rendered.
        if (pendingHighlight is not null)
        {
            if (HasStoreCandidates && State.MembershipRevision == membership && (IsOpen || State.Inline))
            {
                await ResolvePendingHighlightAsync();
            }
            else
            {
                RequestBoundary();
            }
        }

        return true;
    }

    private async Task CommitInputValueAsync(string text, bool typed, int? report = null)
    {
        if (inputs.InputValueChanged.HasDelegate)
        {
            ExpectInputAnswer();
        }

        await inputValueState.CommitAsync(text, inputs.InputValueChanged);
        string committed = inputValueState.Value;
        bool controlledTyped = typed && inputValueState.IsControlled;
        if (!string.Equals(committed, State.InputValue, StringComparison.Ordinal) || inputValueState.IsControlled && !controlledTyped)
        {
            inputAck = report ?? inputSeq;
            Write(State with { InputValue = committed, InputRevision = State.InputRevision + 1 });
            RefreshDerivation(State);
        }
        else if (controlledTyped && !string.Equals(committed, text, StringComparison.Ordinal))
        {
            // The consumer kept its text, or its render has not reached the root yet: without a render to wait for, the kept text
            // is written over the edit now; otherwise the render decides (ApplyInputs).
            if (inputParametersApplied || !inputs.OnInputValueChange.HasDelegate && !inputs.InputValueChanged.HasDelegate)
            {
                inputAck = report ?? inputSeq;
                Write(State with { InputRevision = State.InputRevision + 1 });
            }
            else
            {
                keptTypedText = text;
            }
        }

        NotifyInputValueCommitted();
        await ObserveQueryAndOpenAsync();
    }

    // AriaCombobox.tsx:1262-1278, 1326-1327 (useValueChanged(query) and useValueChanged(open), in that order): run after the
    // commits that can move the query or the open state, an input commit, an open change and the batch boundary (a
    // controlled Open or InputValue). A query that changes while open, by the consumer or an autofill as well as by
    // typing, counts as changed since the open unless it is the initial text or mirrors the selection; a controlled open
    // that interrupts the close runs the interrupted reopen, which no setOpen call ran. The list is derived again when the
    // query or the flag it reads moved since the last derivation.
    private async Task ObserveQueryAndOpenAsync()
    {
        string query = Query;
        bool open = IsOpen;
        if (!open)
        {
            savedActiveIndex = null;
        }

        if (!observing)
        {
            observing = true;
            observedQuery = query;
            observedOpen = open;
            return;
        }

        if (!string.Equals(query, observedQuery, StringComparison.Ordinal))
        {
            observedQuery = query;
            bool mirrorsSelection = Single
                && !State.InputInsidePopup
                && string.Equals(State.InputValue, singlePresent ? LabelOf(valueState.Value) : string.Empty, StringComparison.Ordinal);
            if (open && query.Length != 0 && !string.Equals(query, initialDefaultInputValue, StringComparison.Ordinal) && !mirrorsSelection)
            {
                queryChangedAfterOpen = true;
            }
        }

        if (open != observedOpen)
        {
            observedOpen = open;
            if (open && closeQuery is not null)
            {
                await HandleInterruptedReopenAsync(false);
            }
        }

        if (!string.Equals(Query, derivedQuery, StringComparison.Ordinal) || queryChangedAfterOpen != derivedQueryChanged)
        {
            RefreshDerivation(State);
        }

        FollowCloseQuery();
    }

    // AriaCombobox.tsx:1028-1035 (closeQueryReleased): an open that interrupts the close, or the close's end, releases its query,
    // and the selected item has another index in the whole list than in the filtered one the close kept. Indexed here rather
    // than at the boundary, which on Server comes after an open the user asked for meanwhile (2026-12-17).
    private void FollowCloseQuery()
    {
        bool released = observedCloseQuery is not null && closeQuery is null;
        observedCloseQuery = closeQuery;
        if (released && State.HasItems)
        {
            SyncSelectedIndex(released: true);
        }
    }

    // createItems.ts:116-124: a value two items derive resolves to the first; the development error names it, once per collection.
    private void ReportDuplicates(IComboboxItemLabels<TValue> collection)
    {
        if (Logger is not { } logger || !DevelopmentWarnings.IsEnabled || ReferenceEquals(duplicatesReportedFor, collection))
        {
            return;
        }

        duplicatesReportedFor = collection;
        foreach (TValue duplicate in collection.DuplicateValues)
        {
            DevelopmentWarnings.Write(logger, string.Create(
                CultureInfo.InvariantCulture,
                $"Iodine: Two items passed to `ComboboxItems.Create()` derived the value {duplicate}, so selection and label resolution cannot tell them apart: the first item wins the label and every item carrying the value renders as selected. Return a unique value from `getValue`."));
        }
    }

    private TValue CandidateAt(int index)
    {
        if (State.HasItems || inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null)
        {
            return index < filtered.Flat.Count ? filtered.Flat[index] : default!;
        }

        return index < renderedValues.Length ? renderedValues[index].Value : default!;
    }

    private bool TryTypeaheadValueAt(int index, out TValue value)
    {
        if (State.HasItems ? index >= 0 && index < filtered.Flat.Count : index >= 0 && index < renderedValues.Length && renderedValues[index].Present)
        {
            value = State.HasItems ? filtered.Flat[index] : renderedValues[index].Value;
            return true;
        }

        value = default!;
        return false;
    }

    private IReadOnlyList<TValue> CandidateValues()
    {
        if (State.HasItems || inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null)
        {
            return filtered.Flat;
        }

        TValue[] values = new TValue[renderedValues.Length];
        for (int i = 0; i < values.Length; i++)
        {
            values[i] = renderedValues[i].Value;
        }

        return values;
    }

    // A DOM event handler's own writes, then Base UI's post-commit effects: the selection's label sync (AriaCombobox.tsx:
    // 1295-1308), then the highlight (:1089-1235). A commit here renders synchronously, so the highlight waits for the handler,
    // and the sync runs before it returns, not at a later event's boundary.
    private async Task RunHandlerAsync(Func<Task> handler)
    {
        handlingEvent = true;
        try
        {
            await handler();
        }
        finally
        {
            handlingEvent = false;
        }

        await RunLabelSyncAsync();

        if (highlightDeferred)
        {
            highlightDeferred = false;
            await ResolvePendingHighlightAsync();
        }
    }

    // RunHandlerAsync for a typed change, with its arguments in the state machine rather than in a closure and its delegate: every
    // keystroke runs it, and the field issue 541 added to the input's options is paid for here (decision record 16; the
    // per-keystroke budget of combobox.virtualize.spec.ts).
    private async Task RunInputChangeAsync(string text, bool typed, bool composing, EventSnapshot @event, int seq, bool compositionEnd, bool opens)
    {
        handlingEvent = true;
        try
        {
            if (compositionEnd)
            {
                try
                {
                    await SetInputValueCoreAsync(text, CreateDetails(EventReason.InputChange, @event), typed: true, seq);
                }
                finally
                {
                    AcknowledgeReport(seq);
                }
            }
            else
            {
                await HandleInputChangeCoreAsync(text, typed, composing, @event, seq, opens);
            }
        }
        finally
        {
            handlingEvent = false;
        }

        await RunLabelSyncAsync();

        if (highlightDeferred)
        {
            highlightDeferred = false;
            await ResolvePendingHighlightAsync();
        }

        // CompletionPending: the handler and the highlight it resolved ran; a query whose list has still to render waits on.
        if (seq != 0 && completionReport == seq)
        {
            completionReport = 0;
            if (!CompletionPending)
            {
                NotifyCompletionWritten();
            }
        }
    }

    private async Task HandleInputChangeCoreAsync(string text, bool typed, bool composing, EventSnapshot @event, int report, bool opens)
    {
        // ComboboxInput.tsx:240-317 (onChange; the composition branch keeps the text uncommitted).
        bool autoHighlight = inputs.AutoHighlight != ComboboxAutoHighlightMode.Off;
        if (composing)
        {
            if (text.Length == 0 && !inputs.OpenOnInputClick && !State.InputInsidePopup)
            {
                await RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.InputClear, @event));
            }

            string trimmedComposing = text.Trim();
            int composedAt = LastHighlightAct;
            await MaybeOpenOnInputAsync(trimmedComposing, opens: true, autoHighlight, @event);
            if (IsOpen && State.ActiveIndex is not null && LastHighlightAct == composedAt && !(autoHighlight && trimmedComposing.Length != 0))
            {
                await ClearHighlightAsync(@event);
            }

            return;
        }

        int membership = State.MembershipRevision;
        DeferInputValueCommitted();
        try
        {
            await HandleTypedChangeAsync(text, typed, autoHighlight, @event, report, opens);

            // As SetInputValueCoreAsync does for an open list: a kept-mounted one this change opened shows its candidates already,
            // so the highlight goes with the open. At the boundary it came a round trip after the popup, and an Enter pressed
            // between them chose nothing (the review of the release-readiness work, 2026-12-17).
            if (pendingHighlight is not null && !highlightDeferred && report == inputSeq && IsOpen && HasListPart && HasStoreCandidates && State.MembershipRevision == membership)
            {
                await ResolvePendingHighlightAsync();
            }
        }
        finally
        {
            if (State.MembershipRevision != membership)
            {
                NoteTypedMembership(State.MembershipRevision);
            }

            AcknowledgeReport(report);
            ResumeInputValueCommitted();
        }
    }

    // The F6 follow-up (ADR 04 Amendments 2026-12-02): every report C# ran is acknowledged, one that committed no new text included (the
    // input's handle holds the keys typed after a report until it is), as the newest report only. ADR 04 Amendments 2026-12-26, "a typed text
    // is answered with the application's text": acknowledged ahead of the consumer's render, the text before it was written over the edit.
    private void AcknowledgeReport(int report)
    {
        if (report == 0 || report != inputSeq || inputAck >= report)
        {
            return;
        }

        if (keptTypedText is not null && AwaitsConsumerRender() is { } render)
        {
            _ = AcknowledgeBehindAsync(render, report);
            return;
        }

        inputAck = report;
        WriteKeptText();
        NotifyInputValueCommitted();
    }

    // ADR 04 Amendments 2026-12-30, "a refused text is taken back without parameters": none reached the root behind the change, so the
    // application kept its text, which is written over the edit, as React re-asserts it.
    private void WriteKeptText()
    {
        if (keptTypedText is null)
        {
            return;
        }

        if (inputs.GiveInputText is { } give)
        {
            give();
            return;
        }

        keptTypedText = null;
        Write(State with { InputRevision = State.InputRevision + 1 });
    }

    // The render acknowledges a text it changes (ApplyInputs); this is for a consumer that renders nothing for it.
    private async Task AcknowledgeBehindAsync(Task render, int report)
    {
        await render;
        if (report == inputSeq && inputAck < report)
        {
            inputAck = report;
            WriteKeptText();
            NotifyInputValueCommitted();
        }
    }

    /// <summary>Returns the render that brings the consumer's answer to a typed text, where the circuit holds it back.</summary>
    /// <returns>A task that completes after that render, or <see langword="null"/> when nothing holds it back.</returns>
    private Task? AwaitsConsumerRender() => ReachRenders?.Invoke() is { IsCompleted: false } render ? render : null;

    // ComboboxInput.tsx:289-317 (onChange outside a composition).
    private async Task HandleTypedChangeAsync(string text, bool typed, bool autoHighlight, EventSnapshot @event, int report, bool opens)
    {
        ChangeEventDetails changeDetails = CreateDetails(EventReason.InputChange, @event);
        await SetInputValueCoreAsync(text, changeDetails, typed, report);

        // A change superseded during its consumer's callback runs none of its follow-ups (the independent review, 2026-12-01).
        if (changeDetails.IsCanceled || report != inputSeq)
        {
            return;
        }

        bool empty = text.Length == 0;
        if (empty && !State.InputInsidePopup)
        {
            ChangeEventDetails clearDetails = CreateDetails(EventReason.InputClear, @event);
            if (Single)
            {
                await SetSelectedValueAsync(default!, clearDetails, present: false);
            }

            if (!inputs.OpenOnInputClick)
            {
                await RequestOpenAsync(false, ToOpenDetails(clearDetails));
            }
        }

        int typedAt = LastHighlightAct;
        await MaybeOpenOnInputAsync(text.Trim(), opens, autoHighlight, @event);

        // The root-a race (2026-12-21): a change overtaken while its open or highlight clear waited for the page leaves the
        // highlight to the newer change, which may have restored the selected item.
        if (report != inputSeq)
        {
            return;
        }

        // ADR 04 Amendments 2026-12-26, "an arrow behind the clear of a typed text": an item the user has highlighted since is newer than the text.
        if (IsOpen && State.ActiveIndex is not null && LastHighlightAct == typedAt && !autoHighlight)
        {
            await ClearHighlightAsync(@event);
        }
    }

    // Issue 541: the typed query's highlight, placed ahead of the emptied text that follows it (HandleInputChangeAsync). The module
    // is asked for the place at once; the reconciliation after the emptied text reports the item there.
    private Task PlaceQueryHighlightAsync() =>
        pendingHighlight is { HasQuery: true } && TakeQueryHighlight(CandidateValues()) ? MoveActiveIndexAsync(0) : Task.CompletedTask;

    // AriaCombobox.tsx:1104-1113: whether a typed query's pending highlight resolves to the first item now; a request that resolves
    // either way is consumed, one waiting for its results or for a controlled open stays.
    private bool TakeQueryHighlight(IReadOnlyList<TValue> candidates)
    {
        // Design point 9 of M5 track 11 (settled by the orchestrator 2026-11-12): nor is an inline highlight restored after the
        // focus left the input, unless the highlight is always on.
        bool blurredInline = State.Inline && inputs.AutoHighlight != ComboboxAutoHighlightMode.Always && inlineInputFocused == false;
        if (inputs.AutoHighlight == ComboboxAutoHighlightMode.Off || State.InputValue.Trim().Length == 0 || blurredInline)
        {
            pendingHighlight = null;
            return false;
        }

        if ((IsOpen || State.Inline) && (candidates.Count > 0 || (!State.HasItems && !HasFilteredItemsInput)))
        {
            pendingHighlight = null;
            return true;
        }

        return false;
    }

    private bool ShowTheirValues(ComboboxChipContext[] order, IReadOnlyList<TValue> values)
    {
        if (!ReferenceEquals(checkedOrder.Order, order) || !ReferenceEquals(checkedOrder.Values, values))
        {
            bool matches = true;
            for (int i = 0; matches && i < order.Length; i++)
            {
                matches = !order[i].ShowsValue || (i < values.Count && ItemEquality.Compare(values[i], (TValue)order[i].ShownValue!, inputs.IsItemEqualToValue));
            }

            checkedOrder = (order, values, matches);
        }

        return checkedOrder.Matches;
    }

    // Whether a typed query's pending highlight resolves at the next boundary: its list is there and has a match.
    private bool QueryAwaitsHighlight() =>
        pendingHighlight is { HasQuery: true } && (IsOpen || State.Inline) && (HasStoreCandidates ? filtered.Flat.Count : renderedValues.Length) > 0;

    // Whether an emptied text highlights an item at the next boundary: the chosen one, or the first under `Always`. A chosen item the list
    // has still to register waits for the list's next report, which may never come.
    private bool RestoreAwaitsHighlight() =>
        pendingHighlight is { HasQuery: false } && restoreWaitedOn is null && (IsOpen || State.Inline) && State.InputValue.Trim().Length == 0
        && ((Multiple ? SelectedValues.Count > 0 : Single && singlePresent) || inputs.AutoHighlight == ComboboxAutoHighlightMode.Always);

    // ADR 04 Amendments 2026-12-24, "the restored highlight waits for the application's value": Base UI's effect runs after the commit that
    // brings the new selection, or keeps the old one. A root that renders at once meets its boundary on the way, which leaves this to it.
    private async Task RestoreHighlightOnceRenderedAsync(Func<Task> reach)
    {
        TaskCompletionSource restored = restoring = new();
        selectionAwaited = false;
        try
        {
            await reach();
            restoring = null;
            await ResolvePendingHighlightAsync();
        }
        finally
        {
            restored.SetResult();
        }
    }

    private async Task ResolvePendingHighlightAsync()
    {
        if (handlingEvent)
        {
            highlightDeferred = true;
            return;
        }

        if ((selectionAwaited || restoring is not null) && pendingHighlight is { HasQuery: false } && ReachRenders is { } reach)
        {
            await (restoring?.Task ?? RestoreHighlightOnceRenderedAsync(reach));
            return;
        }

        // CompletionPending, QueryHighlightPending: the input's acknowledgements held for the completion and for the highlight go
        // once they are there, or once none comes.
        bool completing = CompletionPending;
        bool highlighting = QueryHighlightPending;
        bool restores = pendingHighlight is { HasQuery: false };
        try
        {
            DiscardClosedQueryHighlight();

            // AriaCombobox.tsx:1088-1093: a kept-mounted dialog hides its inline list on close, so a pending query-clear restore is
            // discarded before it can overwrite the cleared highlight or report an item of the unfiltered list.
            if (!IsOpen && State.Inline && ListInsideOtherPopup)
            {
                pendingHighlight = null;
                return;
            }

            // AriaCombobox.tsx:1089-1235, the post-commit highlight: the typed query's first item, the clear's restore, and the
            // reconciliation of an index the filtered list no longer holds. The microtask of :1138 maps to this boundary (ADR 01
            // decision 3: no C# microtasks; its purpose is "after every write of this commit"). Base UI's effect runs when its
            // dependencies change (:1229-1241), so this runs when they moved since the last run; the rendered registry stands
            // for the items that register in Base UI's commit and reach C# with the module's order report here.
            HighlightDependencies dependencies = new(
                State.ActiveIndex,
                inputs.AutoHighlight,
                State.HasItems,
                HasFilteredItemsInput,
                State.MembershipRevision,
                State.Inline,
                IsOpen,
                State.InputValue,
                renderedValues,
                pendingHighlight is not null);
            if (resolvedFor == dependencies)
            {
                return;
            }

            resolvedFor = dependencies;
            IReadOnlyList<TValue> candidates = CandidateValues();
            if (pendingHighlight is { } pending)
            {
                bool navigable = IsOpen || State.Inline;
                if (pending.HasQuery)
                {
                    if (TakeQueryHighlight(candidates))
                    {
                        // The reconciliation below emits the item, which an Autocomplete writes into the input.
                        completionSettling = inputs.HighlightFillsInput;
                        Task moved = MoveActiveIndexAsync(0);
                        if (highlighting && !completionSettling)
                        {
                            // The module has been asked for the highlight, and hears the acknowledgement after it.
                            highlighting = false;
                            NotifyCompletionWritten();
                        }

                        await moved;
                    }
                }
                else if (State.InputValue.Trim().Length == 0)
                {
                    // Base UI's restore runs after the commit in which the items registered (AriaCombobox.tsx:1089-1235); the
                    // rendered registry reaches C# with the module's order report, which can follow this boundary. A selection
                    // the registry does not hold yet waits for the next report, once, and nothing is reconciled against the old
                    // order; after that report the restore resolves, consumed when the selection is still absent.
                    bool selectionPresent = Multiple ? SelectedValues.Count > 0 : Single && singlePresent;
                    if (navigable && selectionPresent && !State.HasItems && !HasFilteredItemsInput && !pending.HasToggledValue && restoreWaitedOn is null
                        && FindSelectedIndexIn(candidates) is null)
                    {
                        restoreWaitedOn = renderedValues;
                        return;
                    }

                    if (ReferenceEquals(restoreWaitedOn, renderedValues))
                    {
                        return;
                    }

                    restoreWaitedOn = null;
                    pendingHighlight = null;

                    // AriaCombobox.tsx:1129-1137 (design point 11 of M5 track 11, settled by the orchestrator 2026-11-12): the first-item
                    // reset of an always-highlighted Autocomplete is synchronous in Base UI, before a directly rendered list closes,
                    // so a list with no Popup part, which stays visible after the clear's close, takes it too.
                    if ((navigable || !PopupMounted) && inputs.AutoHighlight == ComboboxAutoHighlightMode.Always && !pending.Selection
                        && State.SelectionMode == ComboboxSelectionMode.None)
                    {
                        await MoveActiveIndexAsync(0);
                    }

                    if (navigable)
                    {
                        Task moved = Task.CompletedTask;
                        if (selectionPresent)
                        {
                            int toggled = pending.HasToggledValue ? ItemEquality.FindItemIndex(Slots(candidates), pending.ToggledValue!, inputs.IsItemEqualToValue) : -1;
                            moved = MoveActiveIndexAsync(toggled != -1 ? toggled : FindSelectedIndexIn(candidates));
                        }
                        else if (pending.Selection)
                        {
                            moved = MoveActiveIndexAsync(null);
                        }
                        else if (inputs.AutoHighlight == ComboboxAutoHighlightMode.Always)
                        {
                            moved = MoveActiveIndexAsync(0);
                        }

                        // As above: the acknowledgement follows the request, not its answer.
                        if (highlighting)
                        {
                            highlighting = false;
                            restores = false;
                            NotifyCompletionWritten();
                        }

                        await moved;
                    }
                }
            }

            if (!IsOpen && !State.Inline)
            {
                return;
            }

            // AriaCombobox.tsx:1192-1227 (the Autocomplete audit's F4, 2026-12-01): the paths above write the index only, as Base
            // UI's `store.set('activeIndex', …)` does; this reconciliation emits once, when the highlighted item changed.
            if (State.ActiveIndex is not int active)
            {
                if (inputs.AutoHighlight == ComboboxAutoHighlightMode.Always && candidates.Count > 0)
                {
                    await MoveActiveIndexAsync(0);
                    active = 0;
                }
                else
                {
                    // Base UI's emitHighlight(undefined, -1) is a no-op when nothing was emitted; checked here, so the common
                    // path calls no async method (ADR 16).
                    if (lastHighlight.Emitted)
                    {
                        await EmitHighlightAsync(null, null);
                    }

                    return;
                }
            }

            if (active >= candidates.Count && (State.HasItems || HasFilteredItemsInput))
            {
                await SetIndicesAsync(null, null, fromModule: false);
                return;
            }

            if (active < candidates.Count && (!lastHighlight.Emitted || lastHighlight.Index != active || !ItemEquality.Compare(candidates[active], lastHighlight.Value!, inputs.IsItemEqualToValue)))
            {
                await EmitHighlightAsync(active, null);
            }
        }
        finally
        {
            completionSettling = false;
            if ((completing && !CompletionPending) || ((highlighting || restores) && !QueryHighlightPending))
            {
                NotifyCompletionWritten();
            }
        }
    }

    // AriaCombobox.tsx:1080-1085 (an effect on `open`): a controlled close can bypass the open request, and its exit animation
    // may be interrupted, so a typed query's pending highlight is discarded when the popup closes. A typed request made while
    // closed waits for its open, as the effect does not run again until `open` changes.
    private void DiscardClosedQueryHighlight()
    {
        bool open = IsOpen;
        if (openSeenByDiscard && !open && pendingHighlight is { HasQuery: true })
        {
            pendingHighlight = null;
        }

        openSeenByDiscard = open;
    }

    private int? FindSelectedIndexIn(IReadOnlyList<TValue> candidates)
    {
        ItemSlot<TValue>[] slots = Slots(candidates);
        return Multiple
            ? ItemEquality.FindSelectionIndex(slots, SelectedValues, inputs.IsItemEqualToValue)
            : ItemEquality.FindSelectionIndex(slots, valueState.Value, inputs.IsItemEqualToValue);
    }

    private static ItemSlot<TValue>[] Slots(IReadOnlyList<TValue> values)
    {
        ItemSlot<TValue>[] slots = new ItemSlot<TValue>[values.Count];
        for (int i = 0; i < slots.Length; i++)
        {
            slots[i] = new ItemSlot<TValue>(values[i], true);
        }

        return slots;
    }

    private void SyncSelectedIndex(bool released = false)
    {
        // AriaCombobox.tsx:994-1040 (syncSelectedIndex): while closed, and once the close's query is released, the
        // selection's index in the rendered list.
        if ((IsOpen && !released) || State.SelectionMode == ComboboxSelectionMode.None)
        {
            return;
        }

        int? index = FindSelectedIndex();
        if (State.SelectedIndex != index)
        {
            Write(State with { SelectedIndex = index });
        }

        if (listBehavior is not null)
        {
            listBehavior.SelectedIndex = index;
        }
    }

    // ComboboxItem.tsx:111-135: without items, a rendered item re-asserts the selection's index as it registers or its value
    // changes, open as well as closed; a selection that changes while open moves it only at the close (syncSelectedIndex).
    // The items' effects in rendered order leave the first matching index (resolveSelectedIndex anchors the first selected
    // item); with no match a single root keeps its index.
    private void ReassertSelectedIndex()
    {
        if (!IsOpen || State.HasItems || FindSelectedIndex() is not int index)
        {
            return;
        }

        if (State.SelectedIndex != index)
        {
            Write(State with { SelectedIndex = index });
        }

        if (listBehavior is not null)
        {
            listBehavior.SelectedIndex = index;
        }
    }

    // useValueChanged(selectedValue): whether the selection moved since it was last observed, which records it. Controlled
    // values compare by content with a copy, so a list the consumer changed in place moves the selection and an equal new
    // list does not (ADR 16 rule 11).
    private bool ObserveSelection()
    {
        if (Multiple)
        {
            if (!valuesState.IsControlled || (observedValues is { } seen && !ItemEquality.IsDirty(SelectedValues, seen, null)))
            {
                return false;
            }

            observedValues = [.. SelectedValues];
            return true;
        }

        TValue? value = singlePresent ? valueState.Value : default;
        if (observedPresent == singlePresent && Equality.Is(observedValue, value))
        {
            return false;
        }

        observedPresent = singlePresent;
        observedValue = value;
        return true;
    }

    // CMB-EVT-11 (AriaCombobox.tsx:1655-1673): the first value whose serialized text or label matches decides; with none, the
    // first rendered label that matches decides, read from the List's handle (audit F1, 2026-12-01; ADR 04 Amendments
    // 2026-11-26). Either way a null value, or a position with no item, selects nothing (`matchingValue != null`).
    private Task MatchAutofillAsync(string text, ChangeEventDetails details, bool awaitRead = true)
    {
        int index = FirstSerializedMatch(text);
        if (index >= 0)
        {
            ItemSlot<TValue> slot = State.HasItems ? filteredSlots[index] : renderedValues[index];
            return slot.Present && !ValueNull.IsNull(slot.Value) ? SelectAutofilledAsync(slot.Value, details) : Task.CompletedTask;
        }

        Task read = MatchRenderedLabelAsync(text, details);
        autofillRead = read;
        if (awaitRead)
        {
            return read;
        }

        _ = ObserveAsync(read);
        return Task.CompletedTask;
    }

    private async Task MatchRenderedLabelAsync(string text, ChangeEventDetails details)
    {
        // The independent review of the audit's F1 (2026-12-01): Base UI matches in a microtask, before any user input; the read
        // is a round trip, so an answer that comes after the user typed, after a selection changed, or after a newer autofill is
        // stale and selects nothing.
        int autofill = autofillRevision;
        int selection = State.SelectionRevision;
        int input = State.InputRevision;
        if (renderedList is not { } list || await list.ReadLabelsAsync() is not { } rendered)
        {
            return;
        }

        if (autofill != autofillRevision || selection != State.SelectionRevision || input != State.InputRevision)
        {
            return;
        }

        if (TryMatchRenderedLabel(text, rendered, out TValue value))
        {
            await SelectAutofilledAsync(value, details);
        }
    }

    private async Task SelectAutofilledAsync(TValue value, ChangeEventDetails details)
    {
        await SetSelectedValueAsync(value, details);
        await SettleLabelSyncAsync();
    }

    // findSerializedMatchIndex (AriaCombobox.tsx:1637-1642) over valuesRef: the filtered values with items, else the mounted
    // items' in rendered order; a position with no item stringifies as the empty text, as `undefined` does there.
    private int FirstSerializedMatch(string text)
    {
        ReadOnlySpan<ItemSlot<TValue>> registry = State.HasItems ? filteredSlots : renderedValues;
        for (int i = 0; i < registry.Length; i++)
        {
            ItemSlot<TValue> slot = registry[i];
            if (slot.Present
                ? string.Equals(ValueTextOf(slot.Value), text, StringComparison.OrdinalIgnoreCase) || string.Equals(LabelOf(slot.Value), text, StringComparison.OrdinalIgnoreCase)
                : text.Length == 0)
            {
                return i;
            }
        }

        return -1;
    }

    // AriaCombobox.tsx:1659-1664: the first rendered label equal to the text case-insensitively decides. Its item's own value
    // stands for valuesRef at that index (the same value when the List renders its values in order); an item that is gone, has
    // no value or has a null one selects nothing, as SelectStore.MatchRenderedLabel does.
    private bool TryMatchRenderedLabel(string text, CompositeListLabels rendered, out TValue value)
    {
        int count = Math.Min(rendered.Ids.Count, rendered.Labels.Count);
        for (int i = 0; i < count; i++)
        {
            if (rendered.Labels[i] is not { } label || !string.Equals(label, text, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            // The registered items by id: a List over Items reports no order (ComboboxListBehavior's ReportItems).
            foreach ((CompositeItemBehavior item, TValue found) in itemValues)
            {
                if (string.Equals(item.Registration.Id, rendered.Ids[i], StringComparison.Ordinal))
                {
                    if (!ValueNull.IsNull(found))
                    {
                        value = found;
                        return true;
                    }

                    break;
                }
            }

            break;
        }

        value = default!;
        return false;
    }

    private async Task ObserveAsync(Task task)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled && DispatchException is not null)
        {
            await DispatchException(exception);
        }
    }

    // STA-19's derived text, which a supplied null InputValue shows: the selected label in single mode, else empty.
    private string DerivedInputText() => Single && singlePresent ? LabelOf(valueState.Value) : string.Empty;

    // The filtered items' labels, built on first use after a membership change (DP 10-467a (a)).
    private string?[] Labels()
    {
        if (filteredLabels is null)
        {
            IReadOnlyList<TValue> flat = filtered.Flat;
            string?[] labels = new string?[flat.Count];
            for (int i = 0; i < labels.Length; i++)
            {
                labels[i] = LabelOf(flat[i]);
            }

            filteredLabels = labels;
        }

        return filteredLabels;
    }

    // CMB-API-32, EDGE-12 (AriaCombobox.tsx:216-229): the collection given as the items first, then a collection given as the
    // current filtered items (the external window); nothing from a past window is remembered.
    private bool TryCollectionLabel(TValue value, out string label)
    {
        Func<TValue, TValue, bool>? comparer = inputs.IsItemEqualToValue;
        if ((inputs.Items as IComboboxItemLabels<TValue> ?? inputs.ItemGroups as IComboboxItemLabels<TValue>) is { } items)
        {
            ReportDuplicates(items);
            if (items.TryGetLabel(value, comparer, out label))
            {
                return true;
            }
        }

        if ((inputs.FilteredItems as IComboboxItemLabels<TValue> ?? inputs.FilteredItemGroups as IComboboxItemLabels<TValue>) is { } window && window.TryGetLabel(value, comparer, out label))
        {
            return true;
        }

        label = string.Empty;
        return false;
    }

    // ADR 16 rule 11: the app may have changed a list it gives again in place, which the references below cannot show. Without
    // a query the result is made of the source's items in their order, and filteredSlots is a copy of them, so one pass over
    // the source tells, with no allocation. With a query the next derivation reads the changed list.
    private bool ContentMoved()
    {
        if (derivedKey is not { } key)
        {
            return false;
        }

        bool external = !key.IgnoreExternal && (inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null);
        if (!external && key.FilterQuery.Length != 0)
        {
            return false;
        }

        int limit = external ? -1 : inputs.Limit;
        int at = 0;
        if ((external ? inputs.FilteredItemGroups : inputs.ItemGroups) is not { } groups)
        {
            return (external ? inputs.FilteredItems : inputs.Items) is { } items && (Moved(items, limit, ref at) || at != filteredSlots.Length);
        }

        int kept = 0;
        for (int g = 0; g < groups.Count && (limit < 0 || at < limit); g++)
        {
            ComboboxItemGroup<TValue> group = groups[g];
            int start = at;
            if (Moved(group.Items, limit, ref at))
            {
                return true;
            }

            // A derived result keeps only the groups that gave an item; an external one is the app's own list.
            if (!external && at != start)
            {
                if (filtered.Groups is not { } shown || kept >= shown.Count || shown[kept].Items.Count != at - start
                    || !string.Equals(shown[kept].Value, group.Value, StringComparison.Ordinal) || !string.Equals(shown[kept].Label, group.Label, StringComparison.Ordinal))
                {
                    return true;
                }

                kept++;
            }
        }

        return at != filteredSlots.Length;
    }

    private bool Moved(IReadOnlyList<TValue> source, int limit, ref int at)
    {
        // An array or a List, which nearly every app passes, is read as memory: this runs on every parameter set of the root,
        // closed as well as open, and a call through the interface per item made that set five times slower at 1,000 items.
        ReadOnlySpan<TValue> items = source switch
        {
            TValue[] array => array,
            List<TValue> list => CollectionsMarshal.AsSpan(list),
            _ => default,
        };
        bool memory = items.Length == source.Count;
        ReadOnlySpan<ItemSlot<TValue>> slots = filteredSlots;
        int count = limit < 0 ? source.Count : Math.Min(source.Count, limit - at);
        if (count > slots.Length - at)
        {
            return true;
        }

        for (int i = 0; i < count; i++, at++)
        {
            TValue item = memory ? items[i] : source[i];
            TValue known = slots[at].Value;
            if (!typeof(TValue).IsValueType && ReferenceEquals(known, item))
            {
                continue;
            }

            if (!Equality.Is(known, item))
            {
                return true;
            }
        }

        return false;
    }

    private void RefreshDerivation(ComboboxStoreState state, bool contentMoved = false)
    {
        // CMB-STA-21..23: the query, the bypass and the filtered items; the membership revision only when it changed.
        string query = !state.Lifecycle.EffectiveOpen && closeQuery is not null ? closeQuery : state.InputValue.Trim();
        derivedQuery = query;
        derivedQueryChanged = queryChangedAfterOpen;
        string selectedLabel = Single && singlePresent ? LabelOf(valueState.Value) : string.Empty;
        bool bypass = ComboboxItemFiltering.ShouldBypassFiltering(Single, queryChangedAfterOpen, query, selectedLabel, collator);
        string filterQuery = bypass ? string.Empty : inputs.FilterQuery ?? query;
        bool hasItems = inputs.Items is not null || inputs.ItemGroups is not null;

        // AriaCombobox.tsx:352-356: the bypass keeps the external result while the known data lacks the selected item.
        bool ignoreExternal = hasItems && (inputs.FilteredItems is not null || inputs.FilteredItemGroups is not null) && bypass
            && ((inputs.Items as IComboboxItemLabels<TValue> ?? inputs.ItemGroups as IComboboxItemLabels<TValue>) is not { } known || known.HasValue(valueState.Value, inputs.IsItemEqualToValue));

        // AriaCombobox.tsx:358-438 memoizes the filtered items on their inputs (ADR 16 decision 11): unchanged inputs, by
        // reference for the lists and the delegates, filter nothing again.
        DerivationKey key = new(
            inputs.Items,
            inputs.ItemGroups,
            inputs.FilteredItems,
            inputs.FilteredItemGroups,
            ignoreExternal,
            filterQuery,
            inputs.Limit,
            inputs.FilterSupplied,
            inputs.Filter,
            inputs.ItemToStringLabel,
            collator);
        if (!contentMoved && derivedKey is { } previous && previous.Matches(key))
        {
            return;
        }

        // Issue 470 (AriaCombobox.tsx derives the labels on every render): a new label source drops the cached labels even
        // when the membership stays, and they are rebuilt on the typeahead's next ask (still lazy, DP 10-467a (a)).
        if (contentMoved || derivedKey is not { } last || !last.SameLabelSources(key))
        {
            filteredLabels = null;
        }

        derivedKey = key;
        ComboboxItemPredicate<TValue> predicate = inputs.FilterSupplied
            ? inputs.Filter is { } custom ? ComboboxItemPredicate<TValue>.Custom(custom, FilterItemToString) : ComboboxItemPredicate<TValue>.Off
            : ComboboxItemPredicate<TValue>.Collator(collator, FilterItemToString);
        ComboboxFilteredItems<TValue> next = ComboboxItemFiltering.Derive(new ComboboxFilterInputs<TValue>(
            inputs.Items,
            inputs.ItemGroups,
            inputs.FilteredItems,
            inputs.FilteredItemGroups,
            ignoreExternal,
            filterQuery,
            inputs.Limit,
            predicate));
        if (!contentMoved && SameMembership(filtered, next))
        {
            return;
        }

        filtered = next;
        filteredSlots = Slots(next.Flat);
        filteredLabels = null;

        Write(State with { FilteredCount = next.Flat.Count, MembershipRevision = State.MembershipRevision + 1 });
        NotifySessionInputsChanged();
    }

    private bool SameMembership(ComboboxFilteredItems<TValue> current, ComboboxFilteredItems<TValue> next)
    {
        if (ReferenceEquals(current.Flat, next.Flat) && ReferenceEquals(current.Groups, next.Groups))
        {
            return true;
        }

        if (current.Flat.Count != next.Flat.Count || (current.Groups is null) != (next.Groups is null))
        {
            return false;
        }

        for (int i = 0; i < next.Flat.Count; i++)
        {
            if (!Equality.Is(current.Flat[i], next.Flat[i]))
            {
                return false;
            }
        }

        if (next.Groups is { } groups)
        {
            if (groups.Count != current.Groups!.Count)
            {
                return false;
            }

            for (int g = 0; g < groups.Count; g++)
            {
                if (!string.Equals(groups[g].Value, current.Groups[g].Value, StringComparison.Ordinal) || groups[g].Items.Count != current.Groups[g].Items.Count)
                {
                    return false;
                }
            }
        }

        return true;
    }

    private bool ComputeHasSelectedValue(ComboboxSelectionMode mode) => mode switch
    {
        ComboboxSelectionMode.Single => singlePresent,
        ComboboxSelectionMode.Multiple => SelectedValues.Count > 0,
        _ => false,
    };

    private static OpenChangeEventDetails ToOpenDetails(ChangeEventDetails details) => new(details.Reason, details.Event, details.Trigger);

    // Compared by Matches: the lists and the delegates by reference, as Base UI's memo compares its dependencies; a filter's
    // method over a value-type filter (ComboboxFilter<TValue>, AutocompleteFilter<TValue>: `Filter="@filter.Contains"` boxes
    // the filter into a new delegate on every render) also matches an equal filter's same method, as Base UI's cached
    // `useFilter()` object keeps `contains` stable (the Autocomplete audit's F11, 2026-12-01).
    private readonly record struct DerivationKey(
        object? Items,
        object? ItemGroups,
        object? FilteredItems,
        object? FilteredItemGroups,
        bool IgnoreExternal,
        string FilterQuery,
        int Limit,
        bool FilterSupplied,
        object? Filter,
        object? ItemToStringLabel,
        CollatorFilter Collator)
    {
        public bool Matches(in DerivationKey other) =>
            ReferenceEquals(Items, other.Items)
            && ReferenceEquals(ItemGroups, other.ItemGroups)
            && ReferenceEquals(FilteredItems, other.FilteredItems)
            && ReferenceEquals(FilteredItemGroups, other.FilteredItemGroups)
            && IgnoreExternal == other.IgnoreExternal
            && string.Equals(FilterQuery, other.FilterQuery, StringComparison.Ordinal)
            && Limit == other.Limit
            && FilterSupplied == other.FilterSupplied
            && SameFilter(Filter, other.Filter)
            && ReferenceEquals(ItemToStringLabel, other.ItemToStringLabel)
            && Collator == other.Collator;

        // What LabelOf reads: the converter, and the collections given as the items or as the filtered items.
        public bool SameLabelSources(in DerivationKey other) =>
            ReferenceEquals(ItemToStringLabel, other.ItemToStringLabel)
            && ReferenceEquals(Items, other.Items)
            && ReferenceEquals(ItemGroups, other.ItemGroups)
            && ReferenceEquals(FilteredItems, other.FilteredItems)
            && ReferenceEquals(FilteredItemGroups, other.FilteredItemGroups);

        private static bool SameFilter(object? filter, object? other) =>
            ReferenceEquals(filter, other)
            || (filter is Delegate { Target: ValueType target } a
                && other is Delegate b
                && a.GetType() == b.GetType()
                && a.Method == b.Method
                && target.Equals(b.Target));
    }

    private readonly record struct HighlightDependencies(
        int? ActiveIndex,
        ComboboxAutoHighlightMode AutoHighlight,
        bool HasItems,
        bool HasFilteredItems,
        int MembershipRevision,
        bool Inline,
        bool Open,
        string InputValue,
        ItemSlot<TValue>[] Rendered,
        bool Pending);

    // A press on an item: the item and the value the page showed there, where C# knows it. One the connection lost has no id.
    private readonly record struct ItemPress(int Number, string? Id, ComboboxCompositeItem<TValue>? Item, ItemSlot<TValue> Shown)
    {
        // The item the page clicks itself.
        public ComboboxCompositeItem<TValue>? Clicked { get; init; }

        public bool Changed { get; init; }
    }

    private readonly record struct OpenRequest(IReadOnlyList<TValue> Values, Task Callback)
    {
        public static bool HasEnded(OpenRequest request) => request.Callback.IsCompleted;
    }

    private readonly record struct PendingHighlight(bool HasQuery, bool Selection)
    {
        public bool HasToggledValue { get; init; }

        public TValue? ToggledValue { get; init; }
}
}

/// <summary>What an item press reads that a report set before its click: Enter's keydown and a link press.</summary>
/// <param name="SelectionEvent">The keydown Enter's synthetic click is attributed to, or <see langword="null"/>.</param>
/// <param name="LinkPress">The <c>href</c> of a press inside a link of the item, or <see langword="null"/>.</param>
/// <param name="Kept">The number of the Enter where the page kept it for the keys before it, or <c>0</c>.</param>
internal readonly record struct ComboboxClickContext(EventSnapshot? SelectionEvent, string? LinkPress, int Kept = 0);
