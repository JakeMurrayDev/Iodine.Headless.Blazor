using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

// Issue 553 (ADR 04 Amendments 2026-12-20): `Render` can give a mounted part another element, `Enabled` takes it and gives a
// new one back, and a `RenderFunction` can render another element with the same id. The behaviors on the element are attached
// by twins of many types, some of them other parts', so the handles of one runtime are listed here by the element they are on,
// and the part whose element changed moves them all (`PartBase`). A handle joins at its attach and leaves at its disposal; the
// list of an element is threaded through its handles, so a part that never changes its element pays one entry per element.
/// <summary>The handles of one runtime that are attached to an element, by the element's reference id or element id.</summary>
internal sealed class ElementHandles
{
    private static readonly ConditionalWeakTable<IJSRuntime, ElementHandles> s_runtimes = new();

    private readonly Dictionary<string, IElementHandle> first = new(StringComparer.Ordinal);

    // An attach can be started for the element a part rendered and wait (for a portal, a module) past the render that replaced
    // it; it attaches the part's element then. Keyed by the old id's string itself, which only such a waiting attach still
    // holds, so an entry goes with the last of them.
    private readonly ConditionalWeakTable<string, IElementOwner> replaced = new();
    private Dictionary<object, DeferredMove>? deferred;

    /// <summary>Gets the handles of a runtime, creating the list at its first handle.</summary>
    /// <param name="jsRuntime">The runtime of the circuit or the WebAssembly application.</param>
    /// <returns>The list.</returns>
    public static ElementHandles For(IJSRuntime jsRuntime) => s_runtimes.GetValue(jsRuntime, static _ => new ElementHandles());

    /// <summary>Gets the handles of a runtime, when one was ever attached there.</summary>
    /// <param name="jsRuntime">The runtime of the circuit or the WebAssembly application.</param>
    /// <returns>The list, or <see langword="null"/>.</returns>
    public static ElementHandles? Find(IJSRuntime jsRuntime) => s_runtimes.TryGetValue(jsRuntime, out ElementHandles? handles) ? handles : null;

    /// <summary>Determines whether a handle is attached to an element.</summary>
    /// <param name="key">The element's reference id or element id.</param>
    /// <returns><see langword="true"/> when one is.</returns>
    public bool Any(string key) => first.ContainsKey(key);

    /// <summary>Lists a handle under its key.</summary>
    /// <param name="handle">The handle, which is in no list.</param>
    public void Add(IElementHandle handle)
    {
        handle.NextOnElement = first.TryGetValue(handle.Key, out IElementHandle? head) ? head : null;
        first[handle.Key] = handle;
    }

    /// <summary>Takes a handle out of the list of its key, when it is in it.</summary>
    /// <param name="handle">The handle.</param>
    public void Remove(IElementHandle handle)
    {
        if (!first.TryGetValue(handle.Key, out IElementHandle? head))
        {
            return;
        }

        if (ReferenceEquals(head, handle))
        {
            if (handle.NextOnElement is { } next)
            {
                first[handle.Key] = next;
            }
            else
            {
                first.Remove(handle.Key);
            }

            handle.NextOnElement = null;
            return;
        }

        for (IElementHandle previous = head; previous.NextOnElement is { } current; previous = current)
        {
            if (ReferenceEquals(current, handle))
            {
                previous.NextOnElement = handle.NextOnElement;
                handle.NextOnElement = null;
                return;
            }
        }
    }

    /// <summary>Notes that a part's element was replaced, so that an attach still on its way to the old element attaches the new one.</summary>
    /// <param name="previous">The reference id of the old element, the string the part captured.</param>
    /// <param name="part">The part, which knows its element now.</param>
    public void Replaced(string previous, IElementOwner part) => replaced.AddOrUpdate(previous, part);

    /// <summary>Gets the element that replaced the one an attach names, when its part replaced it.</summary>
    /// <param name="element">The element the attach names.</param>
    /// <returns>The part's element now, or <see langword="null"/> when the element was not replaced or the part has none.</returns>
    public ElementReference? Replacement(ElementReference element) =>
        element.Id is { } id && replaced.TryGetValue(id, out IElementOwner? part) && part.Element is { } current && !string.Equals(current.Id, id, StringComparison.Ordinal)
            ? current
            : null;

    /// <summary>Notes the handles a part moves at its next after-render, once its new element is on the page.</summary>
    /// <param name="part">The part.</param>
    /// <param name="from">The reference id or element id of the old element.</param>
    /// <param name="id">The id of a substitute callback's new element, or <see langword="null"/> for the part's element.</param>
    public void Defer(object part, string from, string? id) =>
        (deferred ??= new Dictionary<object, DeferredMove>(ReferenceEqualityComparer.Instance))[part] = new DeferredMove(from, id);

    /// <summary>Moves the handles a part noted to its element now.</summary>
    /// <param name="part">The part.</param>
    /// <param name="element">The part's element, or <see langword="null"/> when it has none now.</param>
    /// <returns><see langword="true"/> when nothing is left to move; <see langword="false"/> while the part has no element to move them to.</returns>
    public bool MoveDeferred(object part, ElementReference? element)
    {
        if (deferred is null || !deferred.TryGetValue(part, out DeferredMove move))
        {
            return true;
        }

        if (move.Id is null && element is null)
        {
            return false;
        }

        deferred.Remove(part);
        Move(move.From, move.Id is null ? element : null, move.Id);
        return true;
    }

    /// <summary>Drops the move a part noted.</summary>
    /// <param name="part">The part, which leaves.</param>
    public void Forget(object part) => deferred?.Remove(part);

    /// <summary>Moves every handle on an element to the part's new element, or to the element that has an id now.</summary>
    /// <param name="from">The reference id or element id the handles are on.</param>
    /// <param name="element">The new element, or <see langword="null"/> to attach by <paramref name="id"/>.</param>
    /// <param name="id">The id of the element a substitute callback rendered, when <paramref name="element"/> is <see langword="null"/>.</param>
    public void Move(string from, ElementReference? element, string? id)
    {
        if (!first.TryGetValue(from, out IElementHandle? head))
        {
            return;
        }

        // A move takes the handle out of this list, so the list is read first.
        List<IElementHandle> moving = [];
        for (IElementHandle? handle = head; handle is not null; handle = handle.NextOnElement)
        {
            moving.Add(handle);
        }

        foreach (IElementHandle handle in moving)
        {
            handle.MoveTo(element, id);
        }
    }
}

/// <summary>A part, which knows its element.</summary>
internal interface IElementOwner
{
    /// <summary>Gets the part's element.</summary>
    ElementReference? Element { get; }
}

/// <summary>A handle attached to an element, which can be moved to another.</summary>
internal interface IElementHandle
{
    /// <summary>Gets the reference id or element id the handle is attached to.</summary>
    string Key { get; }

    /// <summary>Gets or sets the next handle on the same element.</summary>
    IElementHandle? NextOnElement { get; set; }

    /// <summary>Detaches the handle from its element and attaches it to another, with the newest options it was sent.</summary>
    /// <param name="element">The new element, or <see langword="null"/> to attach by <paramref name="id"/>.</param>
    /// <param name="id">The id of the new element, when <paramref name="element"/> is <see langword="null"/>.</param>
    void MoveTo(ElementReference? element, string? id);
}

/// <summary>The handles a part moves at its next after-render.</summary>
/// <param name="From">The reference id or element id of the old element.</param>
/// <param name="Id">The id of a substitute callback's new element, or <see langword="null"/> for the part's element.</param>
internal readonly record struct DeferredMove(string From, string? Id);
