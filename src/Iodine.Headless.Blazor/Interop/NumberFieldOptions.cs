using System.Text.Json.Serialization;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (the `number-field` component module) and Amendments 2026-11-18; issue 277, design points 2 (b) and 7 (a),
// settled by the orchestrator 2026-11-18: 6a's options, the visible input's text and the echoed revision. 6b adds the gate's
// allowed set and locale symbols, the wheel and the scrub.
/// <summary>The options of the <c>number-field</c> module attached to a number field's visible input.</summary>
internal sealed record NumberFieldOptions : TwinOptions
{
    // NUM-STA-05/06: the module owns the input's `value` from attach and writes this text (C# → JS).
    /// <summary>Gets the text the visible input shows.</summary>
    /// <value>The display text C# computed.</value>
    public string Value { get; init; } = string.Empty;

    // The revision rule of ADR 04 Amendments 2026-11-18, widened to typing (design point 7 (a)).
    /// <summary>Gets the revision of the last input report C# applied, echoed so the module ignores an older update.</summary>
    /// <value>The revision; 0 before any report.</value>
    public int Revision { get; init; }

    // NUM-EVT-15, note of 2026-12-16. Sent with a text C# changed by itself, so an update that only echoes an edit stays small.
    /// <summary>
    /// Gets the number of times C# changed the text by itself, or <see langword="null"/> when that did not change. An edit
    /// names the one the input showed, so C# knows whether the person saw the text it has.
    /// </summary>
    /// <value>The count; 0 for the text of the first render.</value>
    public int? Version { get; init; }

    // NUM-EVT-16, NUM-KEY-01.
    /// <summary>Gets the caret or selection in the text, or <see langword="null"/> for a caret at its end.</summary>
    /// <value>The index the selection starts from and the caret's, sent with <see cref="Version"/>.</value>
    public int[]? Caret { get; init; }

    // ADR 16 rule 7: the input role's configuration travels apart, at attach and when it changes, so a step's update carries
    // only the text and the revision.
    /// <summary>Gets the input role's configuration, or <see langword="null"/> to keep the last one the module received.</summary>
    /// <value>The configuration, sent when it changes.</value>
    public NumberFieldInputOptions? Input { get; init; }

    // Audit finding F7 (2026-12-01): a submit that comes before C# answered the input's reports waits for this update and for
    // the `form` module's write of this value into the hidden input, which arrive in either order; the `form` module reports
    // the hidden input's validity in that write's update, so the submit reaches C# after the report.
    /// <summary>Gets the hidden input's value, or <see langword="null"/> to keep the last one the module received.</summary>
    /// <value>The serialized value C# holds, sent when it changes.</value>
    public string? Hidden { get; init; }

    // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): the renderer created the input's new element with
    // the text frozen at the first attach, which is no text the person typed. Sent only with the attach of a moved handle.
    /// <summary>Gets a value indicating whether the attach is to the element the part was given in place of its old one.</summary>
    /// <value><see langword="true"/> for a moved handle's attach, whose element shows <see cref="Value"/> from then on.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Moved { get; init; }
}

// NUM-KEY-02, NUM-KEY-07, NUM-KEY-09, NUM-KEY-11, NUM-PTR-07, NUM-PTR-09, NUM-EDGE-03 (decision 7 (a); issue 277, 6b).
/// <summary>The input role's configuration of the <c>number-field</c> module: the keydown gate, the bounds and the wheel.</summary>
internal sealed record NumberFieldInputOptions
{
    // NUM-KEY-07: the keydown gate tests membership in this set; C# re-validates every text.
    /// <summary>Gets the characters other than numerals that the input accepts for the locale and format.</summary>
    /// <value>The allowed characters, or <see langword="null"/> before the input role is configured.</value>
    public string? Allowed { get; init; }

    // NUM-KEY-09.
    /// <summary>Gets the locale's decimal separator, which the input accepts once.</summary>
    /// <value>The separator, or <see langword="null"/>.</value>
    public string? Decimal { get; init; }

    /// <summary>Gets the currency symbol the format writes, which the input accepts once.</summary>
    /// <value>The symbol, or <see langword="null"/> when the format writes none.</value>
    public string? Currency { get; init; }

    /// <summary>Gets the percent sign the format writes, which the input accepts once.</summary>
    /// <value>The sign, or <see langword="null"/> when the format writes none.</value>
    public string? Percent { get; init; }

    // NUM-KEY-02.
    /// <summary>Gets whether a minimum is set, so Home steps to it.</summary>
    /// <value><see langword="true"/> when the root has a <c>Min</c>; <see langword="null"/> when unset.</value>
    public bool? Min { get; init; }

    /// <summary>Gets whether a maximum is set, so End steps to it.</summary>
    /// <value><see langword="true"/> when the root has a <c>Max</c>; <see langword="null"/> when unset.</value>
    public bool? Max { get; init; }

    // NUM-PTR-07, NUM-PTR-09.
    /// <summary>Gets whether the wheel steps the focused input.</summary>
    /// <value><see langword="true"/> while <c>AllowWheelScrub</c> is set on an enabled, editable root.</value>
    public bool? Wheel { get; init; }

    // NUM-KEY-11, NUM-EVT-16.
    /// <summary>Gets whether the root is disabled, when the keydown and paste handlers do nothing.</summary>
    /// <value>The root's effective disabled state; <see langword="null"/> when unset.</value>
    public bool? Disabled { get; init; }

    /// <summary>Gets whether the root is read-only, when the keydown and paste handlers do nothing.</summary>
    /// <value>The root's read-only state; <see langword="null"/> when unset.</value>
    public bool? ReadOnly { get; init; }

    // NUM-EDGE-03.
    /// <summary>Gets whether development warnings are on.</summary>
    /// <value><see langword="true"/> to warn when the clipboard cannot be read during a paste.</value>
    public bool? DevelopmentChecks { get; init; }
}
