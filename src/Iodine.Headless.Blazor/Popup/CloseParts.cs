using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

// ADR 04 Amendments 2026-12-24, "the keys behind a popup's Close": a Close part's click is C#'s, through Blazor, so on Server the page cannot
// tell it from any other button's. The popup's floating handle names the parts to it. A part joins before it renders, and its element is asked
// for once the batch is done, so that the popup's first message brings the names of the parts that came with it.
/// <summary>The close parts of one popup, by the names the browser side finds them under.</summary>
internal sealed class CloseParts
{
    private List<IClosePart>? parts;
    private string?[] named = [];
    private string? names;

    /// <summary>Gets the names of the parts that have rendered, separated by spaces.</summary>
    /// <value><see langword="null"/> while there is none.</value>
    public string? Names
    {
        get
        {
            if (parts is not { Count: > 0 })
            {
                return null;
            }

            if (parts.Count == 1)
            {
                return parts[0].ElementName;
            }

            bool changed = named.Length != parts.Count;
            if (changed)
            {
                named = new string?[parts.Count];
            }

            for (int index = 0; index < named.Length; index++)
            {
                string? name = parts[index].ElementName;
                changed |= !string.Equals(name, named[index], StringComparison.Ordinal);
                named[index] = name;
            }

            if (changed)
            {
                string joined = string.Join(' ', named.Where(static name => name is not null));
                names = joined.Length == 0 ? null : joined;
            }

            return names;
        }
    }

    /// <summary>Gets or sets what sends the names when the page has others.</summary>
    /// <value>The popup's floating handle sets it; <see langword="null"/> while there is none.</value>
    public Func<Task>? Sender { get; set; }

    /// <summary>Gets the name of a close part's element.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The element, or <see langword="null"/> under a substitute callback.</param>
    /// <param name="id">The id the part rendered.</param>
    /// <returns>The element's capture id, or its id behind a <c>#</c>; <see langword="null"/> without an element.</returns>
    public static string? NameOf(bool enabled, ElementReference? element, string? id) =>
        !enabled ? null : element is { } captured ? captured.Id : id is null ? null : "#" + id;

    /// <summary>Adds a close part, before it renders.</summary>
    /// <param name="part">The part.</param>
    public void Add(IClosePart part) => (parts ??= []).Add(part);

    /// <summary>Removes a close part.</summary>
    /// <param name="part">The part.</param>
    public void Remove(IClosePart part) => parts?.Remove(part);

    /// <summary>Sends the names after a close part rendered, unless the page has them.</summary>
    /// <returns>A task that completes when the page has the names, or will get them with the popup's attach.</returns>
    public Task SyncAsync() => Sender?.Invoke() ?? Task.CompletedTask;
}

/// <summary>A part whose click closes its popup.</summary>
internal interface IClosePart
{
    /// <summary>Gets the name the browser side finds the part's element under.</summary>
    /// <value>The name (<see cref="CloseParts.NameOf"/>), or <see langword="null"/> while the part has no element.</value>
    string? ElementName { get; }
}
