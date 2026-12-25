namespace Iodine.Headless.Blazor;

// ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
/// <summary>A part whose requests start from its controlled value, so it needs the one asked for last while renders are held back.</summary>
internal interface IControlledValueOwner
{
    /// <summary>Renders the part, behind every render asked for before it.</summary>
    /// <param name="state">The <see cref="Controlled{T}"/> that asks.</param>
    /// <returns>A completed task when the renderer ran the render at once, or the part's requests don't start from this value; otherwise a task that completes after it.</returns>
    Task ReachAnswerAsync(object state);
}
