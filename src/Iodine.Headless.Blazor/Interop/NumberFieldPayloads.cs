namespace Iodine.Headless.Blazor.Interop;

// ADR 21 Amendments 2026-12-30, "no report ahead of one the connection took".
/// <summary>What each report in the line of a number field's input has.</summary>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal abstract record NumberFieldLineReport(int Revision, int After);

// NUM-FOC-05, NUM-FRM-07 (NumberFieldInput.tsx:131-136)
/// <summary>The payload of the <c>number-field</c> module's focus report.</summary>
/// <param name="Event">The snapshot of the <c>focus</c> event.</param>
/// <param name="Behind">How many events of its kind Blazor has told C# of since, whose reports are still to come.</param>
internal sealed record NumberFieldFocusReport(EventSnapshot Event, int Behind = 0);

// NUM-EVT-06..08 (NumberFieldInput.tsx:137-230)
/// <summary>The payload of the <c>number-field</c> module's blur report.</summary>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="Event">The snapshot of the <c>blur</c> event.</param>
/// <param name="Again">Whether the module sent the report before and heard no answer.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
/// <param name="Behind">How many events of its kind Blazor has told C# of since, whose reports are still to come.</param>
internal sealed record NumberFieldBlurReport(int Revision, EventSnapshot Event, bool Again = false, int After = 0, int Behind = 0) : NumberFieldLineReport(Revision, After);

// NUM-FRM-01, note of 2026-12-24: a stepper's own reports carry no revision, so a submission had nothing to wait for.
/// <summary>The payload of the <c>number-field</c> module's question behind the reports of a stepper.</summary>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal sealed record NumberFieldStepperReport(int Revision, int After = 0) : NumberFieldLineReport(Revision, After);

// NUM-KEY-01, NUM-KEY-02, NUM-KEY-12 (NumberFieldInput.tsx:351-404)
/// <summary>The payload of the <c>number-field</c> module's key step report.</summary>
/// <param name="Key">The step key: <c>ArrowUp</c>, <c>ArrowDown</c>, <c>Home</c> or <c>End</c>.</param>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="Event">The snapshot of the <c>keydown</c>, whose modifiers pick the amount.</param>
/// <param name="Again">Whether the module sent the report before and heard no answer.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
/// <param name="Behind">How many events of its kind Blazor has told C# of since, whose reports are still to come.</param>
internal sealed record NumberFieldKeyStepReport(string Key, int Revision, EventSnapshot Event, bool Again = false, int After = 0, int Behind = 0) : NumberFieldLineReport(Revision, After);

// NUM-EVT-15, note of 2026-12-16: on Server a step, a press of a stepper or the app can change the text while the edit of the
// text before it is on its way, so what the person did travels with the text it left.
/// <summary>The caret or selection of a text.</summary>
/// <param name="Anchor">The index the selection started from.</param>
/// <param name="Focus">The index of the caret.</param>
internal readonly record struct NumberFieldCaret(int Anchor, int Focus)
{
    /// <summary>Gets the first index of the selection.</summary>
    public int Start => Math.Min(Anchor, Focus);

    /// <summary>Gets the index after the selection.</summary>
    public int End => Math.Max(Anchor, Focus);

    /// <summary>Gets the caret after the last character of a text, where the browser puts it when the text is written.</summary>
    /// <param name="text">The text.</param>
    /// <returns>The caret.</returns>
    public static NumberFieldCaret After(string text) => new(text.Length, text.Length);
}

/// <summary>A move of the caret the person made while the visible input did not show the field's text yet.</summary>
/// <param name="Step"><c>-1</c> for one character back, <c>1</c> for one forward, or 0 for a move to a place.</param>
/// <param name="Extend">A value indicating whether a step extends the selection.</param>
/// <param name="Start">
/// The characters after the selection's start, counted from the end of the text, or <see langword="null"/> for the start of
/// the text.
/// </param>
/// <param name="End">The characters after the selection's end, counted in the same way.</param>
internal sealed record NumberFieldMove(int Step = 0, bool Extend = false, int? Start = 0, int? End = 0)
{
    /// <summary>Makes the move in a text.</summary>
    /// <param name="text">The text.</param>
    /// <param name="caret">The caret before the move.</param>
    /// <returns>The caret after it.</returns>
    public NumberFieldCaret From(string text, NumberFieldCaret caret)
    {
        if (Step == 0)
        {
            return new(Place(Start), Place(End));
        }

        // Without Shift a selection collapses to its side, and no character is passed.
        int focus = !Extend && caret.Anchor != caret.Focus
            ? (Step < 0 ? caret.Start : caret.End)
            : Math.Clamp(caret.Focus + Step, 0, text.Length);
        return new(Extend ? caret.Anchor : focus, focus);

        int Place(int? fromEnd) => fromEnd is int count ? Math.Max(0, text.Length - count) : 0;
    }
}

/// <summary>What the person did in the visible input, so it can be done again in a text the page did not show yet.</summary>
/// <param name="Insert">The text inserted at the caret, or over the selection.</param>
/// <param name="Erase">The characters removed before the caret, or <see langword="null"/> for all of them.</param>
/// <param name="Delete">The characters removed after the caret, or <see langword="null"/> for all of them.</param>
/// <param name="Start">The start of the input's selection before the edit, in the text it showed.</param>
/// <param name="End">The end of that selection.</param>
/// <param name="Move">The move of the caret, when it was no edit.</param>
/// <param name="Unjudged">
/// A value indicating whether the module let a typed symbol in without judging whether the text has one already, because the
/// input did not show the field's text yet.
/// </param>
internal sealed record NumberFieldEdit(string Insert = "", int? Erase = 0, int? Delete = 0, int Start = 0, int End = 0, NumberFieldMove? Move = null, bool Unjudged = false)
{
    /// <summary>Does the edit or the move in a text.</summary>
    /// <param name="text">The text.</param>
    /// <param name="caret">The caret or selection the edit starts from.</param>
    /// <returns>The text and the caret it leaves.</returns>
    public (string Text, NumberFieldCaret Caret) MakeIn(string text, NumberFieldCaret caret)
    {
        if (Move is not null)
        {
            return (text, Move.From(text, caret));
        }

        // Backspace, Delete and their relatives take a selection, and nothing more, when there is one. The places come from the
        // page, so they can name a text this one is not.
        int start = Math.Min(caret.Start, text.Length);
        int end = Math.Min(caret.End, text.Length);
        if (start == end)
        {
            start = Erase is int before ? Math.Max(0, start - before) : 0;
            end = Delete is int after ? Math.Min(text.Length, end + after) : text.Length;
        }

        int focus = start + Insert.Length;
        return (string.Concat(text.AsSpan(0, start), Insert, text.AsSpan(end)), new(focus, focus));
    }
}

// NUM-EVT-15 (NumberFieldInput.tsx:225-262)
/// <summary>The payload of the <c>number-field</c> module's change report.</summary>
/// <param name="Text">The text the input shows after an edit whose characters are all allowed, or the text it was reverted to.</param>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="Event">The snapshot of the <c>input</c> event.</param>
/// <param name="Rejected">
/// A value indicating whether the edit had a character the input does not accept and was reverted: it only marks the text
/// as typed (NumberFieldInput.tsx:237; audit finding F13).
/// </param>
/// <param name="Edit">What the person did, or <see langword="null"/> for a reverted edit and for a text a script or the browser's autofill wrote whole.</param>
/// <param name="Seen">The version of the field's text the input showed before the edit.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal sealed record NumberFieldChangeReport(string Text, int Revision, EventSnapshot Event, bool Rejected = false, NumberFieldEdit? Edit = null, int Seen = 0, int After = 0) : NumberFieldLineReport(Revision, After);

// NUM-EVT-16 (NumberFieldInput.tsx:406-445)
/// <summary>The payload of the <c>number-field</c> module's paste report.</summary>
/// <param name="Text">The display text with the pasted text spliced in at the selection.</param>
/// <param name="Revision">The revision of this report, which C# echoes in its next options.</param>
/// <param name="Event">The snapshot of the <c>paste</c> event.</param>
/// <param name="Edit">The text pasted and the selection it replaces.</param>
/// <param name="Seen">The version of the field's text the input showed.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal sealed record NumberFieldPasteReport(string Text, int Revision, EventSnapshot Event, NumberFieldEdit? Edit = null, int Seen = 0, int After = 0) : NumberFieldLineReport(Revision, After);

// NUM-PTR-07, NUM-PTR-08
/// <summary>The payload of the <c>number-field</c> module's wheel step report.</summary>
/// <param name="Direction"><c>1</c> for a step up, <c>-1</c> for a step down.</param>
/// <param name="Event">The snapshot of the <c>wheel</c> event, whose modifiers pick the amount.</param>
/// <param name="Revision">The revision of this report, which C# echoes in its next options (audit finding F7).</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal sealed record NumberFieldWheelReport(int Direction, EventSnapshot Event, int Revision = 0, int After = 0) : NumberFieldLineReport(Revision, After);

// NUM-FRM-05
/// <summary>The payload of the <c>number-field</c> module's autofill report.</summary>
/// <param name="Value">The hidden input's <c>valueAsNumber</c>, or <see langword="null"/> when it is not a number.</param>
/// <param name="Event">The snapshot of the hidden input's <c>change</c> event.</param>
internal sealed record NumberFieldAutofillReport(double? Value, EventSnapshot Event);


// NUM-PTR-10, NUM-STR-06 (NumberFieldScrubArea.tsx:304-349)
/// <summary>The payload of the <c>number-field</c> module's scrub start report.</summary>
/// <param name="Cursor">A value indicating whether the pointer can have a virtual cursor: neither touch nor WebKit.</param>
/// <param name="Event">The snapshot of the <c>pointerdown</c>.</param>
internal sealed record NumberFieldScrubStartReport(bool Cursor, EventSnapshot Event);

// NUM-PTR-10, NUM-EDGE-09
/// <summary>The payload of the <c>number-field</c> module's pointer-lock report, sent when the outcome differs from the last one.</summary>
/// <param name="Denied">A value indicating whether the pointer-lock request was denied.</param>
internal sealed record NumberFieldScrubLockReport(bool Denied);

// NUM-PTR-11 (NumberFieldScrubArea.tsx:226-260)
/// <summary>The payload of the <c>number-field</c> module's scrub step report.</summary>
/// <param name="Delta">The crossing move's delta on the scrub axis: <c>movementX</c>, or <c>-movementY</c> when vertical.</param>
/// <param name="Revision">The revision of this report, which C# echoes in the input's next options.</param>
/// <param name="Event">The snapshot of the <c>pointermove</c>, whose modifiers pick the amount.</param>
/// <param name="After">The revision of the report before it, where that one had no answer yet; otherwise 0.</param>
internal sealed record NumberFieldScrubStepReport(double Delta, int Revision, EventSnapshot Event, int After = 0) : NumberFieldLineReport(Revision, After);

// NUM-PTR-13 (NumberFieldScrubArea.tsx:165-224)
/// <summary>The payload of the <c>number-field</c> module's scrub end report.</summary>
/// <param name="Event">The snapshot of the <c>pointerup</c>.</param>
internal sealed record NumberFieldScrubEndReport(EventSnapshot Event);
