namespace Iodine.Headless.Blazor;

// POP-ANI-07, MNU-ANI-08 (useTriggerSwitchTransition.ts:49-112). ADR 04 Amendments 2026-12-24, "a move between triggers before the
// module attaches": the page reports the end of a move once it has seen the trigger change, so a handle that attaches after the move
// is told the trigger before it first. Read in the render, as the after-render waits on Server for the browser's acknowledgement.
/// <summary>The trigger an open popup's last move came from, kept while its positioner renders.</summary>
internal struct PopupTriggerMove
{
    private string? current;

    /// <summary>Gets the trigger the open popup had before its last move, also when it closed between the two.</summary>
    /// <value>The id, or <see langword="null"/>, the default, while the popup is closed or has not moved.</value>
    public string? From { get; private set; }

    /// <summary>Takes the trigger of this render.</summary>
    /// <param name="open">Whether the popup is open.</param>
    /// <param name="triggerId">The active trigger's id, or <see langword="null"/>.</param>
    public void Follow(bool open, string? triggerId)
    {
        if (triggerId is not null && !string.Equals(triggerId, current, StringComparison.Ordinal))
        {
            From = open ? current : null;
            current = triggerId;
        }
        else if (!open)
        {
            From = null;
        }
    }
}
