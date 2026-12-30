namespace Iodine.Headless.Blazor.Interop;

// ADR 04 Amendments 2026-11-03 (4): the `combobox` module's reports (names track 10's, refined at L3 by a dated line). A
// module-owned event reaches C# as a twin report carrying JavaScript's snapshot (ADR 04 Amendments 2026-10-18 item 1).
/// <summary>The payload of a change of the input text the module classified.</summary>
/// <param name="Text">The input's text after the change.</param>
/// <param name="Typed">
/// Whether the change is typed input (an <c>inputType</c> other than <c>insertReplacementText</c>, or a composition's end);
/// otherwise it is autofill-like and opens nothing.
/// </param>
/// <param name="Composing">Whether a composition is in progress, so the text is shown but not committed.</param>
/// <param name="Event">The snapshot of the <c>input</c> or <c>compositionend</c>.</param>
/// <param name="Seq">
/// The report's number, raised by every report that is not composing; C# acknowledges it with the committed text (the
/// Combobox audit's F4, 2026-12-01).
/// </param>
/// <param name="CompositionEnd">Whether the report is a composition's end, which only writes the text (ComboboxInput.tsx:230-238).</param>
/// <param name="Acted">
/// For a text sent again, as the connection took it: whether the person pressed something or cleared
/// with Escape since it was typed, so a choice C# has made since is the newer act.
/// </param>
/// <param name="Closed">For a text sent again: whether the person has left the input or pressed Escape since, which closed the popup it opened in Base UI.</param>
internal sealed record ComboboxInputChange(string Text, bool Typed, bool Composing, EventSnapshot Event, int Seq = 0, bool CompositionEnd = false, bool Acted = false, bool Closed = false);

// CMB-KEY-05, KEY-10, PTR-10, EVT-09: on Server the point's fallback ran in the dispatch, and C# runs the request now.
// `Text`: ADR 21 Amendments 2026-12-23, as `Acted` and `Closed` above.
/// <summary>The payload of a clear or a removal the module started.</summary>
/// <param name="Event">The snapshot of the keydown or click.</param>
/// <param name="ChipId">The id of the chip a key removes; <see langword="null"/> for any other request.</param>
/// <param name="PendingOpen">
/// Whether an Escape came while a typed open had not reached the module: C# closes the popup when it is open by then, else
/// clears (the Autocomplete audit's F3, 2026-12-01).
/// </param>
/// <param name="Number">
/// The number of such an Escape, which C# acknowledges once it ran it, as an Enter's (<c>KeyAck</c>); the keys pressed after it
/// wait for that. Or the number of a press on a chip's remove button behind keys that have still to run: the button's request notes
/// the press, and the input's, behind those keys, runs it. <c>0</c> for any other request.
/// </param>
/// <param name="Text">
/// The number of the unanswered text whose popup an Escape closes in Base UI. Where C# never received that text, the Escape has
/// nothing to close and clears nothing. <c>0</c> for any other request.
/// </param>
/// <param name="Place">
/// For the removal of a chip: its place among the chips the page shows; <c>-1</c> while the page shows one C# has not told it of, and
/// for any other request.
/// </param>
internal sealed record ComboboxRequest(EventSnapshot Event, string? ChipId = null, bool PendingOpen = false, int Number = 0, int Text = 0, int Place = -1);

// CMB-KEY-04 (parts.ts:46-58: the selection is attributed to the keydown) and the close without a highlight (FRM-07).
/// <summary>The payload of a keydown the module handled, or of the question of the keys that wait at the input.</summary>
/// <param name="Event">The snapshot of the keydown, or <see langword="null"/> when a selection's attribution ends and for the question.</param>
/// <param name="Number">
/// The number of the Enter whose last report this is, or of the question, which C# acknowledges once it is done; <c>0</c> on
/// WebAssembly, where it has run when the report returns, and on the first report of an Enter that chooses an item.
/// </param>
/// <param name="Kept">
/// The number the page gave the Enter when it kept it for the keys before it (<c>OnEnterKept</c>); <c>0</c> for one that ran in its
/// keydown.
/// </param>
/// <param name="Text">
/// For the question behind a press that changes the value: the number C# acknowledges first, with the text the press leaves, which is
/// all a letter behind it waits for; <c>0</c> for any other question.
/// </param>
internal sealed record ComboboxKeyReport(EventSnapshot? Event, int Number = 0, int Kept = 0, int Text = 0);

// CMB-PTR-05 (AriaCombobox.tsx:885-892): a press inside an `<a href>` is the link's; a `#` link also closes the popup.
/// <summary>The payload of a press inside a link of an item: before its click is dispatched, and after it.</summary>
/// <param name="Href">The link's <c>href</c>, or <see langword="null"/> once the click was dispatched.</param>
internal sealed record ComboboxLinkPress(string? Href);

// ADR 04 Amendments 2026-12-29, "C# has the last word on a press on an item".
/// <summary>The payload of a press on an item, on Server, as the button goes down.</summary>
/// <param name="Id">The id of the item's element.</param>
/// <param name="Number">The page's number for the press.</param>
internal sealed record ComboboxItemPress(string Id, int Number);

/// <summary>The payload of the end of such a press, ahead of its click, where C# may not know all of it.</summary>
/// <param name="Id">The id of the element the page clicks, or <see langword="null"/> where the browser's click follows.</param>
/// <param name="Number">The page's number for the press.</param>
/// <param name="Changed">Whether the element shows another text than at the press.</param>
internal sealed record ComboboxItemPressEnd(string? Id, int Number, bool Changed);
