namespace Iodine.Headless.Blazor;

// FLT-FOC-10's note of 2026-12-17. Base UI's return focus calls `finalFocus` from the effect an open arms, once the popup has
// gone, whoever closed it (FloatingFocusManager.tsx:872-902). The port asks at each close, also where the popup opens again
// before it has gone; nothing uses that answer. The popups keep one of these in a field, not readonly.
/// <summary>Asks a popup's <c>FinalFocusResolver</c> once for each close, and keeps its answer until the next one.</summary>
internal struct FinalFocusAnswer
{
    private bool armed;
    private FocusTargetValue? answer;

    /// <summary>Gets the target of the popup's return focus.</summary>
    /// <param name="open">Whether the popup is open.</param>
    /// <param name="resolver">The popup's resolver, or <see langword="null"/>.</param>
    /// <param name="closeEvent">The event of this close, or <see langword="null"/> when the page closed the popup itself.</param>
    /// <param name="recorded">The interaction type the focus manager recorded.</param>
    /// <returns>The resolver's answer for this close; <see langword="null"/> while open, before the first open, and without a resolver.</returns>
    public FocusTargetValue? Resolve(bool open, Func<InteractionType, FocusTargetValue?>? resolver, EventSnapshot? closeEvent, InteractionType? recorded)
    {
        if (open)
        {
            armed = true;
            answer = default(FocusTargetValue?);
        }
        else if (armed)
        {
            armed = false;

            // A null result is Base UI's undefined: no focus is moved.
            answer = resolver is null ? default(FocusTargetValue?) : resolver(CloseTypeClassifier.Classify(closeEvent, recorded)) ?? new FocusTargetValue(false);
        }

        return answer;
    }
}
