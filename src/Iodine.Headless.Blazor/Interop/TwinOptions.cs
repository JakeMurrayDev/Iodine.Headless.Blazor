namespace Iodine.Headless.Blazor.Interop;

/// <summary>
/// The base of every twin options record. A twin serializes its options record to JSON and hands it to the
/// JavaScript module on <c>attach</c> and on every <c>update</c>.
/// </summary>
internal abstract record TwinOptions
{
    /// <summary>
    /// Gets the consumer's merged style string. Once <c>attach</c> has succeeded, JavaScript owns
    /// <c>element.style</c> and composes it from this value plus the module's own declarations.
    /// </summary>
    /// <value>The style string to apply to the host element, or <see langword="null"/> for none.</value>
    public string? Style { get; init; }

    // Issue 553 (ADR 04 Amendments 2026-12-20): a handle moved to another element attaches with the newest options it was sent.
    /// <summary>Gets a value indicating whether these options carry everything the module keeps, as the options of an attach do.</summary>
    /// <value><see langword="true"/> unless an update left out a part the module keeps from before.</value>
    internal virtual bool IsComplete => true;

    /// <summary>Returns these options with what they left out taken from older options that carried it.</summary>
    /// <param name="complete">The newest options for which <see cref="IsComplete"/> was <see langword="true"/>, of the same type.</param>
    /// <returns>The completed options; these options when they are complete.</returns>
    internal virtual TwinOptions CompleteWith(TwinOptions complete) => this;
}
