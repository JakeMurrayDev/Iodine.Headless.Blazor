using System.Text.Json;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (the `focus-manager` row: initial focus, modal trap, focus-out close, focus restoration, return focus,
// outside marking, tabbable queries) and Amendments 2026-10-27 (chosen by the user 2026-10-27): one handle per focus-
// managed popup, attached to the Popup part's element (Interop/CONTEXT.md, a part owns its twin). The module's prevents
// are unconditional and its closes are requests, so it has no decision point (the DomTwin precedent); `press` is the
// interactions twin's and `guard` the popup twin's (ADR 04 Amendments 2026-10-27). ADR 08 §3's own example name.
/// <summary>
/// The C# half of the <c>focus-manager</c> module: a popup's initial focus, its modal focus trap, the close of a non-modal
/// popup when focus leaves it, the restoration of focus inside it, return focus when it closes and the marking of the rest
/// of the page while it is open.
/// </summary>
/// <param name="jsRuntime">The runtime of the part's circuit or WebAssembly application.</param>
/// <param name="module">The module's name; <see cref="PortalModule"/> for a twin that only returns the focus.</param>
internal sealed class FocusManagerTwin(IJSRuntime jsRuntime, string module = "focus-manager")
    : TwinBase<FocusManagerTwin, FocusManagerOptions>(jsRuntime, LibraryModule(module), IodineJsonContext.Default.FocusManagerOptions)
{
    /// <summary>Represents the module that exports <see cref="ReturnFocusAsync"/>'s function too, and is there once a portal has moved.</summary>
    public const string PortalModule = "portal";

    /// <summary>Represents the restoration literal that restores no focus.</summary>
    public const string RestoreNone = "none";

    /// <summary>Represents the restoration literal that restores focus to the nearest tabbable element inside the popup.</summary>
    public const string RestoreTabbable = "tabbable";

    /// <summary>Represents the restoration literal that restores focus to the popup itself.</summary>
    public const string RestorePopup = "popup";

    private const string UpdateByElementExport = "updateByElement";

    private const string ReturnFocusExport = "returnFocus";

    // On WebAssembly the attach is an in-process call, so no removal can overtake it; options changed meanwhile keep going
    // to the handle once the attach answered, as before issue 189 (the Select list's open focus relies on that order).
    private readonly bool sendsByElement = jsRuntime is not IJSInProcessRuntime;

    /// <summary>Occurs when focus left a non-modal popup and the module asks to close it, once per open.</summary>
    /// <remarks>The argument carries the <c>focusout</c> snapshot, the recorded interaction type and the reason <see cref="EventReason.FocusOut"/>.</remarks>
    public event Action<FocusOutCloseRequest>? FocusOutCloseRequested;

    /// <summary>Occurs when the interaction type the module records changed, once per change.</summary>
    /// <remarks>The argument is <c>mouse</c>, <c>touch</c>, <c>pen</c>, <c>keyboard</c> or the empty string after an open reset it.</remarks>
    public event Action<string>? InteractionTypeChanged;

    /// <summary>Gets a value indicating whether options changed while the attach is in flight go to the module by element.</summary>
    /// <value><see langword="true"/> on Server, where the popup's removal can reach the page before the attach's answer; <see langword="false"/> on WebAssembly.</value>
    internal bool SendsByElement => sendsByElement;

    /// <summary>Receives a focus-out close request.</summary>
    /// <param name="payloadJson">The JSON of a <see cref="FocusOutCloseRequest"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnFocusOutClose(string payloadJson)
    {
        FocusOutCloseRequest request = Deserialize(payloadJson, IodineJsonContext.Default.FocusOutCloseRequest);
        FocusOutCloseRequested?.Invoke(request);
    }

    /// <summary>Receives a change of the recorded interaction type.</summary>
    /// <param name="payloadJson">The JSON of an <see cref="InteractionTypeChange"/>.</param>
    /// <exception cref="System.Text.Json.JsonException">The payload is not valid.</exception>
    [JSInvokable]
    public void OnInteractionTypeChange(string payloadJson)
    {
        InteractionTypeChange change = Deserialize(payloadJson, IodineJsonContext.Default.InteractionTypeChange);
        InteractionTypeChanged?.Invoke(change.Type);
    }

    /// <inheritdoc />
    /// <remarks>The module has no decision point; every point answers <see cref="DecisionPolicy.Run"/>.</remarks>
    protected override DecisionPolicy OnDecide(string point, EventSnapshot snapshot) => DecisionPolicy.Run;

    // Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): options that change while the attach is in flight
    // cannot wait for its answer, since on Server the popup's removal can reach the page first. The module export applies
    // them to the handle attached to the element; sent after the attach, it runs after it in the circuit's order.
    /// <summary>Sends options to the module's handle for an element whose attach has been sent and not yet answered.</summary>
    /// <param name="element">The element the attach named, or <see langword="null"/> when it named an id.</param>
    /// <param name="elementId">The id the attach named when <paramref name="element"/> is <see langword="null"/>.</param>
    /// <param name="options">The options record to serialize and send.</param>
    /// <param name="references">The elements and script-held objects the options name by index.</param>
    /// <returns>A task that completes when the module has applied the options, or at once after the twin was disposed.</returns>
    internal ValueTask UpdateByElementAsync(ElementReference? element, string? elementId, FocusManagerOptions options, TwinReferences? references)
    {
        string json = JsonSerializer.Serialize(options, IodineJsonContext.Default.FocusManagerOptions);
        object[]? argument = references?.ToArgument();
        string?[]? captures = TwinReferences.CaptureIds(element?.Id, references);
        return element is { } reference
            ? InvokeModuleVoidAsync(UpdateByElementExport, reference, json, argument, captures)
            : InvokeModuleVoidAsync(UpdateByElementExport, elementId, json, argument, captures);
    }

    // Issue 552 (ADR 04 Amendments 2026-12-20): Base UI arms its return focus in the commit that shows the popup; here a popup
    // closed before its attach arrived has left the document, and no handle returns the focus. On Server a request made as the
    // part goes is ahead of the render that takes the popup, and the focus in it, away (2026-12-30): the page knows it by its element.
    /// <summary>Asks the module to return the focus for a popup that was shown and closed again before its attach arrived.</summary>
    /// <param name="popup">The popup's element, or <see langword="null"/> when C# holds none.</param>
    /// <param name="options">The options of the close, with the return target.</param>
    /// <param name="references">The elements and script-held objects the options name by index.</param>
    /// <returns>A task that completes when the module has run the request, or at once after the twin was disposed.</returns>
    internal ValueTask ReturnFocusAsync(ElementReference? popup, FocusManagerOptions options, TwinReferences? references)
    {
        string json = JsonSerializer.Serialize(options, IodineJsonContext.Default.FocusManagerOptions);
        return InvokeModuleVoidAsync(ReturnFocusExport, json, references?.ToArgument(), TwinReferences.CaptureIds(popup?.Id, references));
    }
}
