using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (composite row), §3 (decision points: the consumer's onKeyDown veto against composite key handling, EVD-EVT-26,
// and the focus-driven selection, ADR 04 Amendments 2026-10-20, both with fallback run; their names navigate and select were
// chosen by the user 2026-10-22, ADR 04 Amendments 2026-10-22) and Amendments 2026-10-22 (the module owns the items' tabindex); ADR 01
// relaxation table (EVD-EVT-26 against composite key handling, CMP-STA-10); composite-and-list-navigation.md (CMP). One twin
// per part: the callbacks carry no element key.
/// <summary>
/// The C# half of the <c>composite</c> module: the roving group of one root element. The module keeps the items in
/// document order, writes their <c>tabindex</c>, moves the highlight and the focus with the arrow keys, and reports the
/// highlighted index and focus leaving the root.
/// </summary>
/// <param name="jsRuntime">The runtime of the part's circuit or WebAssembly application.</param>
internal sealed class CompositeTwin(IJSRuntime jsRuntime)
    : TwinBase<CompositeTwin, CompositeOptions>(jsRuntime, LibraryModule("composite"), IodineJsonContext.Default.CompositeOptions)
{
    /// <summary>Represents the name of the decision point the module asks about before it handles a navigation key.</summary>
    public const string NavigatePoint = "navigate";

    /// <summary>Represents the name of the decision point the module asks about before it selects a focused item.</summary>
    public const string SelectPoint = "select";

    // ADR 04 Amendments 2026-11-03 (3), chosen by the user: the Shift+Tab close of a list (CMP-KEY-24, CMP-EVT-08).
    /// <summary>Represents the name of the decision point the module asks about before it returns the focus after a list's Shift+Tab close.</summary>
    public const string LeavePoint = "leave";

    private readonly List<string> orderParts = [];
    private int orderPublication = -1;
    private int orderNextPart;

    /// <summary>Occurs when the highlighted index changed, if the options ask for it, once per change.</summary>
    public event Action<int>? HighlightChanged;

    /// <summary>Occurs when focus left the root, if the options ask for it, with the <c>focusout</c> event.</summary>
    public event Action<EventSnapshot>? FocusLeft;

    /// <summary>
    /// Occurs when the module handled a key and stopped its propagation without running the navigation chain inside the
    /// dispatch, if the options ask for it, with the <c>keydown</c> event.
    /// </summary>
    public event Action<EventSnapshot>? KeyHandled;

    /// <summary>
    /// Occurs when a publication changed the items' order or membership, if the options ask for it, with the ids of the
    /// items in index order.
    /// </summary>
    public event Action<IReadOnlyList<string>>? ItemsChanged;

    // ADR 04 Amendments 2026-11-03 (1)-(3), chosen by the user: the list handle's reports (M5 track 1).
    /// <summary>Occurs when a list handle wrote a new highlight, once per change, with the C# request it had applied.</summary>
    public event Action<CompositeListHighlight>? ListHighlightChanged;

    /// <summary>Occurs when a list handle asks to open or close its popup, from a navigation key or Shift+Tab.</summary>
    public event Action<CompositeListOpenRequest>? ListOpenRequested;

    /// <summary>Occurs when a list handle's typeahead matched an item while the list was closed.</summary>
    public event Action<CompositeListMatch>? ListMatched;

    /// <summary>Gets or sets the C# handler chain of the navigation decision point.</summary>
    /// <value>
    /// A function that receives the <c>keydown</c> the module is about to handle and returns
    /// <see cref="DecisionPolicy.Run"/> to let it, or <see cref="DecisionPolicy.Stop"/> when a consumer called
    /// <c>PreventPartHandler()</c>; <see langword="null"/> always lets it. It runs only on WebAssembly, synchronously inside
    /// the dispatch, and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? NavigationDecider { get; set; }

    /// <summary>Gets or sets the C# handler chain of the selection decision point.</summary>
    /// <value>
    /// A function that receives the <c>focusin</c> of the item the module is about to select and returns
    /// <see cref="DecisionPolicy.Run"/> to let it, or <see cref="DecisionPolicy.Stop"/> when a consumer called
    /// <c>PreventPartHandler()</c>; <see langword="null"/> always lets it. It runs only on WebAssembly, synchronously inside
    /// the dispatch, and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? SelectionDecider { get; set; }

    /// <summary>Gets or sets the C# handler chain of the decision point asked before a list's Shift+Tab close returns the focus.</summary>
    /// <value>
    /// A function that receives the <c>keydown</c>, runs the popup's close and returns <see cref="DecisionPolicy.Run"/>
    /// when the close was not canceled, so the module returns the focus, or <see cref="DecisionPolicy.Stop"/> when it was;
    /// <see langword="null"/> always returns the focus. It runs only on WebAssembly, synchronously inside the dispatch,
    /// and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? LeaveDecider { get; set; }

    /// <summary>Gets or sets what answers a key or a click that closes the list's popup, and a letter that chooses on the closed list.</summary>
    /// <value>
    /// A function whose task completes once the renders the close or the choice made are on their way to the page;
    /// <see langword="null"/> answers at once.
    /// </value>
    public Func<Task>? CloseSettler { get; set; }

    /// <summary>Receives a change of the highlighted index.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeHighlightChange"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnHighlightChange(string payloadJson)
    {
        CompositeHighlightChange change = Deserialize(payloadJson, IodineJsonContext.Default.CompositeHighlightChange);
        HighlightChanged?.Invoke(change.Index);
    }

    /// <summary>Receives focus leaving the root.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeFocusLeave"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnFocusLeave(string payloadJson)
    {
        CompositeFocusLeave leave = Deserialize(payloadJson, IodineJsonContext.Default.CompositeFocusLeave);
        FocusLeft?.Invoke(leave.Event);
    }

    /// <summary>Receives a key the module handled and stopped without running the navigation chain inside the dispatch.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeKeyHandled"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnKeyHandled(string payloadJson)
    {
        CompositeKeyHandled handled = Deserialize(payloadJson, IodineJsonContext.Default.CompositeKeyHandled);
        KeyHandled?.Invoke(handled.Event);
    }

    /// <summary>Receives the items' ids in index order.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeItemsChange"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnItemsChange(string payloadJson)
    {
        CompositeItemsChange change = Deserialize(payloadJson, IodineJsonContext.Default.CompositeItemsChange);
        if (change.Parts is not { } parts)
        {
            ItemsChanged?.Invoke(change.Ids);
            return;
        }

        // The parts of one publication arrive in order on the twin's channel; a newer publication's first part drops an
        // older one that is incomplete, and a part out of sequence is ignored.
        if (change.Part == 0)
        {
            orderParts.Clear();
            orderPublication = change.Publication ?? -1;
            orderNextPart = 0;
        }

        if (change.Publication != orderPublication || change.Part != orderNextPart)
        {
            return;
        }

        orderParts.AddRange(change.Ids);
        orderNextPart++;
        if (orderNextPart == parts)
        {
            string[] ids = [.. orderParts];
            orderParts.Clear();
            orderPublication = -1;
            ItemsChanged?.Invoke(ids);
        }
    }

    // ADR 04 Amendments 2026-12-03.
    /// <summary>Receives a list's highlight, or the several moves the list made while its registry was stale.</summary>
    /// <remarks>
    /// The moves committed while the registry was stale come in one message, as their array in order, and each is raised in
    /// that order, as Base UI calls <c>onItemHighlighted</c> on every keyboard move.
    /// </remarks>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeListHighlight"/>, or of an array of them.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnListHighlight(string payloadJson)
    {
        if (payloadJson.AsSpan().TrimStart() is ['[', ..])
        {
            CompositeListHighlight[] moves = Deserialize(payloadJson, IodineJsonContext.Default.CompositeListHighlightArray);
            foreach (CompositeListHighlight move in moves)
            {
                ListHighlightChanged?.Invoke(move);
            }

            return;
        }

        CompositeListHighlight highlight = Deserialize(payloadJson, IodineJsonContext.Default.CompositeListHighlight);
        ListHighlightChanged?.Invoke(highlight);
    }

    /// <summary>Receives a list's request to open or close its popup.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeListOpenRequest"/>.</param>
    /// <returns>A task that completes, for a close, once the renders it made are on their way to the page.</returns>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public Task OnListOpenRequest(string payloadJson)
    {
        CompositeListOpenRequest request = Deserialize(payloadJson, IodineJsonContext.Default.CompositeListOpenRequest);
        ListOpenRequested?.Invoke(request);
        return request.Open ? Task.CompletedTask : CloseSettler?.Invoke() ?? Task.CompletedTask;
    }

    /// <summary>Receives a typeahead match of a closed list.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="CompositeListMatch"/>.</param>
    /// <returns>A task that completes once the renders the match made are on their way to the page.</returns>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public Task OnListMatch(string payloadJson)
    {
        CompositeListMatch match = Deserialize(payloadJson, IodineJsonContext.Default.CompositeListMatch);
        ListMatched?.Invoke(match);
        return CloseSettler?.Invoke() ?? Task.CompletedTask;
    }

    /// <summary>Receives the question behind a click on an item that closes the list's popup, which C# hears of from Blazor.</summary>
    /// <param name="payloadJson">An empty JSON object.</param>
    /// <returns>A task that completes once the renders the click made are on their way to the page.</returns>
    [JSInvokable]
    public Task OnItemPress(string payloadJson) => CloseSettler?.Invoke() ?? Task.CompletedTask;

    /// <inheritdoc />
    /// <remarks>
    /// The module has three decision points, <see cref="NavigatePoint"/>, <see cref="SelectPoint"/> and
    /// <see cref="LeavePoint"/>; any other point, or a point without a decider, answers <see cref="DecisionPolicy.Run"/>.
    /// </remarks>
    protected override DecisionPolicy OnDecide(string point, EventSnapshot snapshot)
    {
        Func<EventSnapshot, DecisionPolicy>? decider = point switch
        {
            NavigatePoint => NavigationDecider,
            SelectPoint => SelectionDecider,
            LeavePoint => LeaveDecider,
            _ => null,
        };
        return decider is null ? DecisionPolicy.Run : decider(snapshot);
    }
}
