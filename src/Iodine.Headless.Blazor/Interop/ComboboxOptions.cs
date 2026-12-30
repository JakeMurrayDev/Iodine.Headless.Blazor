using System.Text.Json.Serialization;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 Amendments 2026-11-03 (4) and (6) (chosen by the user 2026-11-03): the `combobox` component module under the
// placement rule. One handle per part element (input, trigger, clear, input group, chips, chip remove, list, popup); values
// never cross, only ids, flags, the committed text and its revision. Handlers read the options of the latest update. The
// names are track 10's, published in its interface commit and refined at L3 by a dated line in the PR.
/// <summary>
/// The options of the <c>combobox</c> module, sent on <c>attach</c> and on every <c>update</c>: one combobox-family part's
/// keyboard, pointer and text handling that the composite, interactions and focus-manager modules do not own.
/// </summary>
internal sealed record ComboboxOptions : TwinOptions
{
    /// <summary>Gets the part the handle serves.</summary>
    /// <value>One of the part literals of <see cref="ComboboxTwin"/>; the default is <see cref="ComboboxTwin.InputPart"/>.</value>
    public string Part { get; init; } = ComboboxTwin.InputPart;

    /// <summary>Gets a value indicating whether the input renders inside the popup.</summary>
    public bool InsidePopup { get; init; }

    /// <summary>Gets a value indicating whether the list renders without a popup.</summary>
    public bool Inline { get; init; }

    /// <summary>Gets a value indicating whether the combobox is disabled.</summary>
    public bool Disabled { get; init; }

    /// <summary>Gets a value indicating whether the value cannot be changed.</summary>
    public bool ReadOnly { get; init; }

    /// <summary>Gets a value indicating whether the root keeps several values.</summary>
    public bool Multiple { get; init; }

    /// <summary>Gets a value indicating whether a value is selected, Base UI's <c>isClear</c> condition; the closed Escape's fallback and Backspace into the chips read it.</summary>
    public bool HasValue { get; init; }

    /// <summary>Gets a value indicating whether the list renders a window of its items, which owns its scroll.</summary>
    public bool Virtualized { get; init; }

    /// <summary>Gets the id of the chips container, or <see langword="null"/> while none renders.</summary>
    public string? ChipsId { get; init; }

    /// <summary>Gets the id of the list, or <see langword="null"/> while none renders.</summary>
    public string? ListId { get; init; }

    /// <summary>Gets the id of the popup, or <see langword="null"/> while none renders.</summary>
    public string? PopupId { get; init; }

    /// <summary>Gets the committed input text the module writes when it differs from the live text since its last write.</summary>
    /// <value>The text, or <see langword="null"/> on handles other than the input.</value>
    public string? Value { get; init; }

    /// <summary>Gets the revision of <see cref="Value"/>, raised by every committed write.</summary>
    public int ValueRevision { get; init; }

    /// <summary>
    /// Gets the number of the last input report C# had processed when it committed <see cref="Value"/>; the writer writes the
    /// value only when no newer report is out (the Combobox audit's F4, 2026-12-01).
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int InputAck { get; init; }

    /// <summary>
    /// Gets the number of the last numbered report C# is done with (an Enter, an Escape on the closed input, or the question of keys
    /// that wait), in an update that follows its renders; the next of those keys runs then.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int KeyAck { get; init; }

    // A string, not a bool: on WebAssembly each number or bool that is left out at its default costs every update 32 bytes.
    /// <summary>Gets what the root selects when that is no item: its value is the text then, as in an Autocomplete.</summary>
    /// <value><c>none</c>, or <see langword="null"/> when the root selects items and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Selection { get; init; }

    /// <summary>Gets when the root highlights the first item by itself, from which the arrows typed ahead of a query's items move on.</summary>
    /// <value><c>input-change</c>, <c>always</c>, or <see langword="null"/> when it does not and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AutoHighlight { get; init; }

    // Issue 541 (ComboboxInput.tsx:296-306): a string, as Selection.
    /// <summary>Gets what an input emptied by typing does to the popup an earlier text opened, which the keys typed behind it meet.</summary>
    /// <value><c>close</c> when the root does not open on an input press, or <see langword="null"/> when the popup stays and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Emptied { get; init; }

    // CMB-DIS-02 on Server (ADR 04 Amendments 2026-12-25, "an Escape behind a text that matches nothing"): a string, as Selection.
    /// <summary>Gets what an Escape does on the open list while no item matches the text, which the popup around the input may close with as well.</summary>
    /// <value><c>passes</c> when the root has items and renders no empty state, or <see langword="null"/> when the Escape stays in the list, in WebAssembly, whose page has the answer in the key's own event, and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Unmatched { get; init; }

    // The review of issues 541, 544 and 545 (2026-12-21): a string, as Selection.
    /// <summary>Gets what a highlight writes into the input, whose acknowledgement of a typed text carries the completion the keys typed behind it edit.</summary>
    /// <value><c>label</c> for an Autocomplete's inline completion under autoHighlight, or <see langword="null"/> otherwise and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Completion { get; init; }

    // The review of the issue 541, 544 and 545 fixes (2026-12-21): the index travels with the value it fills.
    /// <summary>Gets the highlighted index whose label or text the input's value follows, sent with that value: on Server the keys typed behind an arrow wait until it is the index the list shows.</summary>
    /// <value>The index, or <c>-1</c> for none, where the root's highlight fills the input (an Autocomplete's Mode Both or Inline); <see langword="null"/> otherwise and on handles other than the input.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Highlighted { get; init; }

    /// <summary>Gets a value indicating whether the popup is open, for Enter's activation.</summary>
    public bool Open { get; init; }

    /// <summary>Gets a value indicating whether the popup is mounted; the Escape of a closed, unmounted popup clears.</summary>
    public bool Mounted { get; init; }

    /// <summary>Gets a value indicating whether the reading direction is right to left, for Home and End.</summary>
    public bool Rtl { get; init; }

    /// <summary>Gets the id of the input, which a press elsewhere keeps the focus on.</summary>
    public string? InputId { get; init; }

    /// <summary>Gets a value indicating whether the popup was opened by touch, so the focus is not redirected to the input.</summary>
    public bool TouchOpened { get; init; }

    /// <summary>Gets the ids of the chips in order, which a chips container's handle keeps for the chip keys and the input.</summary>
    /// <value>The ids, or <see langword="null"/> for a part other than the chips container.</value>
    public IReadOnlyList<string>? ChipIds { get; init; }

    /// <summary>Gets the id of the internal dismiss button beside the handle's element, whose press closes the popup.</summary>
    /// <value>The id, or <see langword="null"/> while none renders.</value>
    public string? DismissId { get; init; }

    /// <summary>Gets the revision of the form submission an item press asked for; the input's handle submits its form when it moves.</summary>
    /// <value>The revision, or <see langword="null"/> before the first request and on handles other than the input.</value>
    public int? SubmitRevision { get; init; }

    /// <summary>Gets the index, in the update's references, of the hidden validation input whose form is submitted first.</summary>
    /// <value>The index, or <see langword="null"/> when the update sends none.</value>
    public int? SubmitFormElement { get; init; }

    /// <summary>Gets a value indicating whether C# holds the consumer's <c>onKeyDown</c>, so the input's handle asks <c>navigate</c> before its keys.</summary>
    public bool DecidesKeyDown { get; init; }

    /// <summary>Gets a value indicating whether C# holds the consumer's <c>onMouseDown</c>, so the press asks <c>press</c> first.</summary>
    public bool DecidesPress { get; init; }

    /// <summary>Gets a value indicating whether the input's handle focuses the input as it attaches.</summary>
    /// <value><see langword="true"/> for an input that mounts with the open a chip's arrow key asked for, which the chip's focus could not reach yet.</value>
    public bool FocusOnAttach { get; init; }
}
