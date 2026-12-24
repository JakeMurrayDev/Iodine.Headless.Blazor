using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (the interactions row), §3 (decision points) and Amendments 2026-10-27 (decision 3: the token form, the
// session, press and Prevent at escape; chosen by the user 2026-10-27). One twin per attaching part (Interop/CONTEXT.md, a
// part owns its twin): a popup root's session (token form), a trigger, the floating element, a tooltip provider (token
// form). ADR 01 relaxation table: "C#-origin consumer vetoes" (press), "EVD-EVT-11, EVD-DIS-01, FLT-KEY-01" (escape),
// "EVD-EVT-18, PSH-ANI-03" (the hover timers' requests).
/// <summary>
/// The C# half of the <c>interactions</c> module: press-to-toggle, dismissal, focus-to-open, cursor anchoring, hover and
/// the tooltip delay group, attached to a popup's root (without an element), its triggers and its floating element.
/// </summary>
/// <param name="jsRuntime">The runtime of the part's circuit or WebAssembly application.</param>
internal sealed class InteractionsTwin(IJSRuntime jsRuntime)
    : TwinBase<InteractionsTwin, InteractionsOptions>(jsRuntime, LibraryModule("interactions"), IodineJsonContext.Default.InteractionsOptions)
{
    /// <summary>Represents the name of the decision point a trigger asks about before it requests the open state a press computed.</summary>
    public const string PressPoint = "press";

    /// <summary>Represents the name of the decision point a popup's session asks about before it closes on Escape.</summary>
    public const string EscapePoint = "escape";

    private InteractionsPressing? pendingPress;

    /// <summary>Occurs when a press was not decided inside its dispatch.</summary>
    /// <remarks>The argument carries the open state the press computed, the trigger's id, how it happened and the event.</remarks>
    public event Action<InteractionsPress>? PressReported;

    // ADR 04 Amendments 2026-12-04 (gap 14's last case): the request's answer is the store's result, which tells the module
    // whether the close it had in flight committed (CollapsibleTwin.RevealRequestHandler's shape). It is returned, not a
    // task: Blazor's dispatcher sends a returned value inside the call, after the updates the request sent, and continues a
    // returned task in a later turn (on WebAssembly a timer, which a frozen page clock never fires).
    /// <summary>Gets or sets the C# handler of an open-state change the module decided without a decision point.</summary>
    /// <value>
    /// A function that receives the request (the requested state, the reason's literal, the event and the trigger's id), runs
    /// it through the popup's store, and returns whether the store applied the change: <see langword="false"/> for one the
    /// consumer canceled, a gate declined, the store did not run or that failed. <see langword="null"/> answers
    /// <see langword="false"/>.
    /// </value>
    public Func<InteractionsRequest, ValueTask<bool>>? RequestHandler { get; set; }

    /// <summary>Gets or sets what answers a click on a close part of the popup.</summary>
    /// <value>A function whose task completes once the renders asked for before it have run; <see langword="null"/> answers at once.</value>
    public Func<Task>? CloseSettler { get; set; }

    /// <summary>Gets or sets the C# chain of the press decision point.</summary>
    /// <value>
    /// A function that receives the click about to request the state named by <see cref="PendingPress"/>, runs the
    /// consumer's handler and then the request, and returns <see cref="DecisionPolicy.Stop"/> when the consumer called
    /// <c>PreventPartHandler()</c>; <see langword="null"/> lets every press. It runs only on WebAssembly, synchronously
    /// inside the dispatch, and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? PressDecider { get; set; }

    /// <summary>Gets or sets the C# chain of the Escape decision point.</summary>
    /// <value>
    /// A function that receives the Escape <c>keydown</c>, runs the popup's open-change request with the reason
    /// <see cref="EventReason.EscapeKey"/>, and returns <see cref="DecisionPolicy.PreventAndStop"/> when the close was
    /// accepted, <see cref="DecisionPolicy.Prevent"/> when it was accepted and propagation allowed,
    /// <see cref="DecisionPolicy.Stop"/> when it was canceled, or <see cref="DecisionPolicy.Run"/> when it was canceled and
    /// propagation allowed; <see langword="null"/> answers <see cref="DecisionPolicy.PreventAndStop"/>. It runs only on
    /// WebAssembly, synchronously inside the dispatch, and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? EscapeDecider { get; set; }

    /// <summary>Gets the press the module handed over for the press decision in progress.</summary>
    /// <value>The press, or <see langword="null"/> outside a press decision.</value>
    public InteractionsPressing? PendingPress => pendingPress;

    /// <summary>Receives an open-state change the module requests and answers with the store's result.</summary>
    /// <param name="payloadJson">The JSON of an <see cref="InteractionsRequest"/>.</param>
    /// <returns>
    /// The answer of <see cref="RequestHandler"/> when the request ran inside the call, <see langword="null"/> while it is still
    /// running (its outcome then unknown to the module), or <see langword="false"/> without a handler.
    /// </returns>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public bool? OnRequest(string payloadJson)
    {
        InteractionsRequest request = Deserialize(payloadJson, IodineJsonContext.Default.InteractionsRequest);
        if (RequestHandler is not { } handler)
        {
            return false;
        }

        ValueTask<bool> answer = handler(request);
        if (answer.IsCompleted)
        {
            // A handler that failed inside the call (a route that threw before its store ran) fails the invocation, as
            // before the answer existed; a failure of the store's run is answered by the handler.
            return answer.Result;
        }

        // A request still running is consumed here; its handler dispatches its exceptions to the part.
        _ = answer.AsTask();
        return null;
    }

    /// <summary>Receives a press that was not decided inside its dispatch.</summary>
    /// <param name="payloadJson">The JSON of an <see cref="InteractionsPress"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnPress(string payloadJson)
    {
        InteractionsPress press = Deserialize(payloadJson, IodineJsonContext.Default.InteractionsPress);
        PressReported?.Invoke(press);
    }

    /// <summary>Receives the question behind a click on a close part, which C# hears of from Blazor.</summary>
    /// <param name="payloadJson">An empty JSON object.</param>
    /// <returns>A task that completes once the renders the click made are on their way to the page.</returns>
    [JSInvokable]
    public Task OnClosePress(string payloadJson) => CloseSettler?.Invoke() ?? Task.CompletedTask;

    /// <summary>Receives the press the next press decision is about, inside the dispatch, on WebAssembly only.</summary>
    /// <param name="payloadJson">The JSON of an <see cref="InteractionsPressing"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnPressing(string payloadJson)
    {
        pendingPress = Deserialize(payloadJson, IodineJsonContext.Default.InteractionsPressing);
    }

    /// <inheritdoc />
    /// <remarks>
    /// The module has two decision points. <see cref="PressPoint"/> is answered by <see cref="PressDecider"/> while a
    /// press was handed over, and the hand-over is consumed; without a decider or a hand-over it answers
    /// <see cref="DecisionPolicy.Run"/>. <see cref="EscapePoint"/> is answered by <see cref="EscapeDecider"/>, and without
    /// one by <see cref="DecisionPolicy.PreventAndStop"/>, the module's fallback. Any other point answers
    /// <see cref="DecisionPolicy.Run"/>.
    /// </remarks>
    protected override DecisionPolicy OnDecide(string point, EventSnapshot snapshot)
    {
        switch (point)
        {
            case PressPoint:
                try
                {
                    return pendingPress is not null && PressDecider is { } press ? press(snapshot) : DecisionPolicy.Run;
                }
                finally
                {
                    pendingPress = null;
                }

            case EscapePoint:
                return EscapeDecider is { } escape ? escape(snapshot) : DecisionPolicy.PreventAndStop;

            default:
                return DecisionPolicy.Run;
        }
    }
}
