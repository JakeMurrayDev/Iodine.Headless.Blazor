using System.Text.Json.Serialization;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (form row, Amendments 2026-10-18) and §3; FFI-ALG-02/04/08/10/16, FFI-FRM-09/10, FFI-PTR-01..04,
// FFI-FOC-05, FFI-STA-09. One options record per twin, with one sub-record per attaching role (DomOptions.Image's shape):
// a control and its validation input, a label; Form (track 2) adds the submit role.
/// <summary>
/// The options of the <c>form</c> module, sent on <c>attach</c> and on every <c>update</c>. Exactly one role is set per
/// attached element.
/// </summary>
/// <remarks>The module owns no style property, so a part leaves <see cref="TwinOptions.Style"/> unset.</remarks>
internal sealed record FormOptions : TwinOptions
{
    /// <summary>Gets the options of a control or of a control's validation input.</summary>
    /// <value>The control options, or <see langword="null"/>.</value>
    public FormControlOptions? Control { get; init; }

    /// <summary>Gets the options of a field label.</summary>
    /// <value>The label options, or <see langword="null"/>.</value>
    public FormLabelOptions? Label { get; init; }

    /// <summary>Gets the options of a form element.</summary>
    /// <value>The submit options, or <see langword="null"/>.</value>
    public FormSubmitOptions? Submit { get; init; }
}

// FRM-FOC-02, FFI-FOC-03 (M2 track 2): the form element's submit half. The submissions themselves are invocations, not options.
/// <summary>The options of an attached form element: the focus request after a passed submission.</summary>
internal sealed record FormSubmitOptions
{
    /// <summary>Gets the token the module registers the form element under.</summary>
    /// <value>The token the form's controls carry as <see cref="FormControlOptions.FormId"/>; it is never rendered.</value>
    public string? Token { get; init; }

    /// <summary>Gets the focus request counter.</summary>
    /// <value>An increase asks the module to focus the first control of <see cref="Focus"/> by document order.</value>
    public int FocusRevision { get; init; }

    /// <summary>Gets the ids of the invalid fields' controls, in registration order.</summary>
    /// <value>The ids, or <see langword="null"/>.</value>
    public IReadOnlyList<string>? Focus { get; init; }

    /// <inheritdoc />
    public bool Equals(FormSubmitOptions? other) =>
        other is not null && string.Equals(Token, other.Token, StringComparison.Ordinal) && FocusRevision == other.FocusRevision && (ReferenceEquals(Focus, other.Focus) || (Focus is not null && other.Focus is not null && Focus.SequenceEqual(other.Focus)));

    /// <inheritdoc />
    public override int GetHashCode() => FocusRevision;
}

/// <summary>The options of an attached control: its value, its validity and the reports it sends.</summary>
internal sealed record FormControlOptions
{
    // ADR 16 rule 7: ValueRevision and Rollback share one int, the revision complemented for a rollback, so the record keeps
    // the 72 bytes every options record of a form-participation input costs (one more bool would round it to 80).
    private readonly int valueEcho;

    // ADR 16 rule 7 as above: a consumer-owned control has no default value, so one slot carries the default value of a
    // control that owns its value and the value of a consumer-owned control's waiting commit (ADR 04 Amendments
    // 2026-12-03); each property reads it only for its own kind of control.
    private readonly string? defaultOrCommitValue;

    // ADR 16 rule 7 as above: ReportKeys, ReportFocus and Moved share one byte, the last the record has before it grows to 80.
    private readonly Reports extraReports;

    /// <summary>Gets the token of the enclosing form.</summary>
    /// <value>
    /// The token the form's own attach registered its element under, which the module compares the input's form owner
    /// with and enrols the control on; or <see langword="null"/> outside a form.
    /// </value>
    public string? FormId { get; init; }

    /// <summary>Gets the custom message the field installs on the element.</summary>
    /// <value>The message, or <see langword="null"/> to withdraw the field's own message.</value>
    public string? CustomValidity { get; init; }

    /// <summary>Gets a value indicating whether the consumer owns the value.</summary>
    /// <value><see langword="true"/> when the element shows <see cref="Value"/>; the default is <see langword="false"/>.</value>
    public bool Controlled { get; init; }

    /// <summary>Gets the consumer's value.</summary>
    /// <value>The value the module shows when <see cref="Controlled"/>, re-asserted after an edit the consumer did not apply.</value>
    public string? Value { get; init; }

    // ADR 04 Amendments 2026-11-18 decision 6, widened to the form module (Amendments 2026-12-01, audit F1): C# echoes the input
    // revision it applied, so the module does not write an echo of an earlier keystroke over the keys typed since.
    /// <summary>Gets the input revision of the last <c>input</c> report the consumer's value answers.</summary>
    /// <value>
    /// The revision; the module writes <see cref="Value"/> only when it is not older than its last <c>input</c> report. The
    /// default, 0, is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int ValueRevision
    {
        get => valueEcho < 0 ? ~valueEcho : valueEcho;
        init => valueEcho = valueEcho < 0 ? ~value : value;
    }

    // FLD-API-15 under the revision rule: the answer to an edit the consumer did not apply.
    /// <summary>Gets a value indicating whether the update reverts an edit the consumer did not apply.</summary>
    /// <value>
    /// <see langword="true"/> on the one update that answers the rejected edit, which is sent although <see cref="Value"/>
    /// has not changed. The default, <see langword="false"/>, is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Rollback
    {
        get => valueEcho < 0;
        init => valueEcho = value == valueEcho < 0 ? valueEcho : ~valueEcho;
    }

    /// <summary>Gets the default value.</summary>
    /// <value>The element's default value when not <see cref="Controlled"/>; the live value follows it until the user edits.</value>
    public string? DefaultValue
    {
        get => Controlled ? null : defaultOrCommitValue;
        init => defaultOrCommitValue = value ?? defaultOrCommitValue;
    }

    // ADR 04 Amendments 2026-12-03 (the final review of the follow-up of the field and form audit's F11, item 4).
    /// <summary>Gets the value a waiting commit of a consumer-owned control validates.</summary>
    /// <value>
    /// Set on that commit's refresh only (with a <see cref="Revision"/>): before the <c>sync</c> answering it, the module
    /// reports as a <c>commit</c> the state of each of this value and <see cref="Value"/> that the element does not show, read
    /// from a detached copy of the input. <see langword="null"/>, which is not sent, otherwise.
    /// </value>
    public string? CommitValue
    {
        get => Controlled ? defaultOrCommitValue : null;
        init => defaultOrCommitValue = value ?? defaultOrCommitValue;
    }

    /// <summary>Gets the refresh counter.</summary>
    /// <value>An increase asks the module to report the element's value and validity with this revision.</value>
    public int Revision { get; init; }

    /// <summary>Gets a value indicating whether the module reports every keydown.</summary>
    /// <value><see langword="true"/> while the consumer has a keydown handler; otherwise only Enter on an input is reported.</value>
    public bool ReportKeys
    {
        get => (extraReports & Reports.Keys) != 0;
        init => extraReports = value ? extraReports | Reports.Keys : extraReports & ~Reports.Keys;
    }

    // FLD-FOC-01; ADR 04 Amendments 2026-12-16.
    /// <summary>Gets a value indicating whether the module reports each focus of the element.</summary>
    /// <value>
    /// <see langword="true"/> for a field's control without a focus handler of the consumer's: the report carries no value,
    /// which a Blazor event handler on the element would send with every focus. The default, <see langword="false"/>, is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool ReportFocus
    {
        get => (extraReports & Reports.Focus) != 0;
        init => extraReports = value ? extraReports | Reports.Focus : extraReports & ~Reports.Focus;
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): the renderer created the control's new element with
    // the value frozen at the first attach, which is no edit of the person's. In the byte of ReportKeys (ADR 16 rule 7).
    /// <summary>Gets a value indicating whether the attach is to the element the part was given in place of its old one.</summary>
    /// <value>
    /// <see langword="true"/> for a moved handle's attach: the module shows the consumer's value in the element instead of taking
    /// what it shows for an edit made before the module listened. The default, <see langword="false"/>, is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Moved
    {
        get => (extraReports & Reports.Moved) != 0;
        init => extraReports = value ? extraReports | Reports.Moved : extraReports & ~Reports.Moved;
    }

    /// <summary>Gets a value indicating whether the control is disabled.</summary>
    /// <value>When it turns <see langword="false"/>, the module reports whether the element already has focus.</value>
    public bool Disabled { get; init; }

    /// <summary>Gets a value indicating whether the module reports the element's events.</summary>
    /// <value><see langword="true"/>, the default; <see langword="false"/> for a validation input whose control reports elsewhere.</value>
    public bool ReportEvents { get; init; } = true;

    // FLD-FOC-04, INP-API-07 (DP10, settled by the orchestrator 2026-10-22, ADR 02 verification item 1 and ADR 15): Blazor replaces a prerendered element when the page becomes
    // interactive, which loses the focus the browser's autofocus gave it.
    /// <summary>Gets a value indicating whether the module focuses the element when it attaches.</summary>
    /// <value><see langword="true"/> for an autofocus control; the module focuses it only when nothing else has focus.</value>
    public bool AutoFocus { get; init; }

    /// <summary>Gets the id of the element focus moves to when the attached element receives focus.</summary>
    /// <value>The visible control of a form-participation input, or <see langword="null"/>.</value>
    public string? FocusTarget { get; init; }

    // CHK-KEY-03..07, FFI-KEY-02, FFI-ALG-10; design point C2 of M2 track 5 (settled by the orchestrator 2026-10-23): ADR 04 §1's form row owns
    // the Enter-to-submit path.
    /// <summary>Gets a value indicating whether Enter on the element submits the form its hidden input belongs to.</summary>
    /// <value>
    /// <see langword="true"/> for a checkbox root: Enter cancels its native default and, unless a listener prevents it,
    /// clicks the form's default submit button after the dispatch; nothing while <see cref="Disabled"/>. The default is
    /// <see langword="false"/>, which is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool EnterSubmit { get; init; }

    // CHK-ARIA-07/08, FFI-ALG-08, FFI-ARIA-06; design point C4 of M2 track 5 (settled by the orchestrator 2026-10-23).
    /// <summary>Gets a value indicating whether the module looks for the element's native label.</summary>
    /// <value>
    /// <see langword="true"/> while the part's accessible name comes from the input's native label: the module looks for
    /// the label on <c>attach</c>, on every <c>update</c> and after every change of the document's labels and ids, gives an
    /// id-less one the id <c>&lt;element id&gt;-label</c> and reports the label's id when it changed. The default is
    /// <see langword="false"/>, which is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool LabelFallback { get; init; }

    // M5 track 4, design point 4 (a)+(i) (settled by the orchestrator 2026-11-04): a list root's form-participation input. With
    // ReportEvents false, the module reports each `change` once as OnAutofill and restores the committed value inside the
    // dispatch; the root applies a matched value through `update`.
    /// <summary>Gets or sets a value indicating whether each <c>change</c> is reported as an autofill and the committed value restored.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool ReportAutofill { get; init; }

    [Flags]
    private enum Reports : byte
    {
        None = 0,
        Keys = 1,
        Focus = 2,
        Moved = 4,
    }
}

/// <summary>The options of an attached field label.</summary>
internal sealed record FormLabelOptions
{
    /// <summary>Gets a value indicating whether the label is a native <c>label</c>.</summary>
    /// <value><see langword="true"/>, the default, for association through <c>for</c>; <see langword="false"/> for click-to-focus.</value>
    public bool Native { get; init; } = true;

    /// <summary>Gets the id of the control a non-native label focuses.</summary>
    /// <value>The control id, or <see langword="null"/>.</value>
    public string? ControlId { get; init; }

    /// <summary>Gets a value indicating whether the consumer's C# pointer handlers run inside the dispatch first.</summary>
    /// <value><see langword="true"/> while the consumer has a mousedown, click or pointerdown handler.</value>
    public bool Decides { get; init; }

    /// <summary>Gets a value indicating whether the module reports a label element that contradicts <see cref="Native"/>.</summary>
    /// <value>The development warnings switch.</value>
    public bool DevelopmentChecks { get; init; }
}
