using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (form row, Amendments 2026-10-18), §3 (one message per event; the decision point `label`, fallback run, for a
// consumer's C# pointer handler on a label: ADR 01's "C#-origin consumer vetoes" row); ADR 08 §3 (`<Module>Twin`).
// FFI-ALG-02/04/08/10/16, FFI-FRM-09/10, FFI-PTR-01..04, FFI-FOC-05, FFI-STA-09. One twin per part.
/// <summary>
/// The C# half of the <c>form</c> module: a control's events with its value and native validity, its custom validity and
/// its value as the field and the consumer decide them, and a field label's pointer behavior.
/// </summary>
/// <param name="jsRuntime">The runtime of the part's circuit or WebAssembly application.</param>
internal sealed class FormTwin(IJSRuntime jsRuntime)
    : TwinBase<FormTwin, FormOptions>(jsRuntime, LibraryModule("form"), IodineJsonContext.Default.FormOptions)
{
    /// <summary>Represents the name of the decision point a label's pointer handling asks about.</summary>
    public const string LabelPoint = "label";

    /// <summary>Occurs once per event of an attached control.</summary>
    public event Action<FormControlReport>? ControlReported;

    /// <summary>Occurs once per autofilled <c>change</c> of an attached control that reports autofill.</summary>
    public event Action<FormAutofillReport>? Autofilled;

    /// <summary>Occurs when a label's element contradicts its declared mode.</summary>
    /// <remarks>The argument is <see langword="true"/> when a native label's element is not a <c>label</c>.</remarks>
    public event Action<bool>? LabelMismatched;

    /// <summary>Gets or sets the handler of a form element's submissions.</summary>
    /// <value>
    /// A function that runs the submission pipeline and returns the module's next step: given <see langword="false"/>, a
    /// request (the count and the validation, and the callbacks too where the runtime is in-process); given
    /// <see langword="true"/>, the commit of a request answered <see cref="FormSubmitAnswer.ProceedVerdict"/> (the
    /// callbacks). <see langword="null"/> answers <see cref="FormSubmitAnswer.HandledVerdict"/>.
    /// </value>
    public Func<FormSubmitRequest, bool, Task<FormSubmitAnswer>>? SubmitHandler { get; set; }

    /// <summary>Gets or sets the C# handler chain of the label decision point.</summary>
    /// <value>
    /// A function that runs the consumer's pointer handler for the event and returns <see cref="DecisionPolicy.Stop"/>
    /// when it called <c>PreventPartHandler()</c>; <see langword="null"/> always lets the label proceed. It runs only on
    /// WebAssembly, synchronously inside the dispatch, and must not await.
    /// </value>
    public Func<EventSnapshot, DecisionPolicy>? LabelDecider { get; set; }

    // FRM-EVT-01 (design point F1 of M2 track 2: an invocation answered with a result, the OnRevealRequest precedent of ADR
    // 04 Amendments 2026-10-21). The answer is JSON from the source-generated context, so nothing is serialized by reflection.
    /// <summary>Receives a native submission of an attached form element, which the module prevented.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="FormSubmitRequest"/>.</param>
    /// <returns>The JSON of the <see cref="FormSubmitAnswer"/>.</returns>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public Task<string> OnSubmitRequest(string payloadJson) => SubmitAsync(payloadJson, commit: false);

    // FRM-EVT-01, FRM-EVT-02 (the review of the field and form audit, item 1): the second phase on Server, sent by the module
    // when no enrolled control changed since the read of the request C# answered `proceed`. The browser can send it at any
    // time, so the handler trusts it only as the single use of such a request (Form's pending commit).
    /// <summary>Receives the commit of a submission whose request passed validation.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="FormSubmitRequest"/> with the submission's event and no controls.</param>
    /// <returns>The JSON of the <see cref="FormSubmitAnswer"/>.</returns>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public Task<string> OnSubmitCommit(string payloadJson) => SubmitAsync(payloadJson, commit: true);

    /// <summary>Receives one event of an attached control.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="FormControlReport"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnControlReport(string payloadJson)
    {
        FormControlReport report = Deserialize(payloadJson, IodineJsonContext.Default.FormControlReport);
        ControlReported?.Invoke(report);
    }

    /// <summary>Receives one autofilled <c>change</c> of an attached control.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="FormAutofillReport"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnAutofill(string payloadJson)
    {
        FormAutofillReport report = Deserialize(payloadJson, IodineJsonContext.Default.FormAutofillReport);
        Autofilled?.Invoke(report);
    }

    /// <summary>Receives the report of a label element that contradicts its declared mode.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="LabelMismatch"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnLabelMismatch(string payloadJson)
    {
        LabelMismatch mismatch = Deserialize(payloadJson, IodineJsonContext.Default.LabelMismatch);
        LabelMismatched?.Invoke(mismatch.ExpectedNative);
    }

    /// <inheritdoc />
    /// <remarks>The label point runs <see cref="LabelDecider"/>; every other point answers <see cref="DecisionPolicy.Run"/>.</remarks>
    protected override DecisionPolicy OnDecide(string point, EventSnapshot snapshot)
    {
        return string.Equals(point, LabelPoint, StringComparison.Ordinal) && LabelDecider is { } decider ? decider(snapshot) : DecisionPolicy.Run;
    }

    /// <inheritdoc />
    /// <remarks>A control's handle tells the module that its element is the one the part was given (<see cref="FormControlOptions.Moved"/>).</remarks>
    private protected override FormOptions ForMovedElement(FormOptions options) =>
        options.Control is { } control ? options with { Control = control with { Moved = true } } : options;

    private async Task<string> SubmitAsync(string payloadJson, bool commit)
    {
        FormSubmitRequest request = Deserialize(payloadJson, IodineJsonContext.Default.FormSubmitRequest);
        FormSubmitAnswer answer = SubmitHandler is { } handler ? await handler(request, commit).ConfigureAwait(true) : new FormSubmitAnswer();
        return System.Text.Json.JsonSerializer.Serialize(answer, IodineJsonContext.Default.FormSubmitAnswer);
    }
}
