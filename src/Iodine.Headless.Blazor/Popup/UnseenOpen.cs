namespace Iodine.Headless.Blazor;

// ADR 04 Amendments 2026-12-30, "a part no render showed open stays hidden": an application that opens and closes a popup in one handler makes one
// render, which carries the close alone. React shows nothing of it. The part lost its `hidden` in that render, and the page could put it back only
// once the part's script had come, so a popup kept in the page was seen for two round trips after the page on Server. A close the application keeps
// (PreventUnmountOnClose) shows the part until its request, as before (ADR 04 Amendments 2026-12-29, "an open and a close the page never showed").
/// <summary>Follows whether a render has shown a part since it was hidden last, for the parts that hide with <c>hidden</c>.</summary>
internal struct UnseenOpen
{
    private bool shown;

    /// <summary>Gets a value indicating whether the last render carried a close whose open no render has shown.</summary>
    public bool IsCurrent { get; private set; }

    /// <summary>Determines whether this render hides the part; call it once in each render.</summary>
    /// <param name="open">Whether the popup is open.</param>
    /// <param name="mounted">Whether the popup is mounted, which it is through its exit.</param>
    /// <param name="retained">Whether the application keeps the close mounted.</param>
    /// <returns><see langword="true"/> while the popup is unmounted, and through a close whose open no render has shown.</returns>
    public bool Hides(bool open, bool mounted, bool retained)
    {
        IsCurrent = !shown && mounted && !open && !retained;
        shown = mounted && !IsCurrent;
        return !shown;
    }
}
