using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

// ADR 04 Amendments 2026-12-29, "C# has the last word on a press on an item". Blazor uses an element again for another item where the application
// sets no `@key`, and on Server the page shows the item before it for a round trip. Blazor runs a part's OnAfterRenderAsync once the page has
// acknowledged the render, ahead of the events and reports the page sends after it, so counting the renders tells what the page showed at a press.
/// <summary>Follows the value and the id the page shows in an item while renders that bring it another one are on their way.</summary>
/// <typeparam name="TValue">The type of the value.</typeparam>
internal struct ComboboxShownValue<TValue>
{
    // What the page shows and what it shows before the item's own value and id, or null when it shows those.
    private Earlier? earlier;

    private ushort rendersOnTheWay;

    // The acknowledgements until the page shows the item's own value and id.
    private ushort rendersToOwn;

    private ushort rendersToOwnValue;

    // The acknowledgements until the page shows what the application last gave the item. Its highlight renders it too.
    private ushort rendersToParameters;

    private bool hasNewParameters;

    private bool rendered;

    /// <summary>Gets a value indicating whether the page shows the item's own value.</summary>
    public readonly bool IsOwn => rendered && rendersToOwnValue == 0;

    /// <summary>Gets a value indicating whether a render with parameters the page has not shown yet is on its way.</summary>
    public readonly bool AwaitsParameters => rendersToParameters > 0;

    /// <summary>Records that the application gave the item its parameters, which its next render brings to the page.</summary>
    public void TakeParameters() => hasNewParameters = true;

    /// <summary>Records a render that goes to the page.</summary>
    public void StartRender()
    {
        rendersOnTheWay++;
        if (hasNewParameters)
        {
            hasNewParameters = false;
            rendersToParameters = rendersOnTheWay;
        }
    }

    /// <summary>Records that the page has acknowledged the oldest render on its way.</summary>
    public void EndRender()
    {
        rendered = true;
        rendersOnTheWay--;
        if (rendersToParameters > 0)
        {
            rendersToParameters--;
        }

        if (rendersToOwnValue > 0)
        {
            rendersToOwnValue--;
        }

        if (earlier is not null)
        {
            rendersToOwn--;
            if (--earlier.Renders == 0)
            {
                earlier = earlier.Next;
            }
        }
    }

    /// <summary>Records that the item gets another value or id, which its next render brings to the page.</summary>
    /// <param name="previous">The value it had.</param>
    /// <param name="previousId">The id it had.</param>
    /// <param name="valueChanges">Whether the value is another one.</param>
    public void Change(ItemSlot<TValue> previous, string? previousId, bool valueChanges)
    {
        if (!rendered && rendersOnTheWay == 0)
        {
            return;
        }

        int renders = rendersOnTheWay + 1 - rendersToOwn;
        rendersToOwn = (ushort)(rendersOnTheWay + 1);
        if (valueChanges)
        {
            rendersToOwnValue = rendersToOwn;
        }

        // No render has drawn what another change replaces before the render.
        if (renders == 0)
        {
            return;
        }

        Earlier added = new(previous, previousId, renders);
        if (earlier is null)
        {
            earlier = added;
            return;
        }

        Earlier last = earlier;
        while (last.Next is { } next)
        {
            last = next;
        }

        last.Next = added;
    }

    /// <summary>Gets the value and the id the page shows in the item.</summary>
    /// <param name="own">The item's own value.</param>
    /// <param name="ownId">The item's own id.</param>
    /// <param name="shown">The value the page shows.</param>
    /// <param name="shownId">The id the page shows.</param>
    /// <returns><see langword="false"/> while the page has shown none of the item's renders.</returns>
    public readonly bool TryGet(ItemSlot<TValue> own, string? ownId, out ItemSlot<TValue> shown, out string? shownId)
    {
        (shown, shownId) = earlier is null ? (own, ownId) : (earlier.Value, earlier.Id);
        return rendered;
    }

    private sealed class Earlier(ItemSlot<TValue> value, string? id, int renders)
    {
        public ItemSlot<TValue> Value { get; } = value;

        public string? Id { get; } = id;

        public int Renders { get; set; } = renders;

        public Earlier? Next { get; set; }
    }
}

/// <summary>The composite item of a combobox's item, which knows the value and the id the page shows in it.</summary>
/// <typeparam name="TValue">The type of the item's value.</typeparam>
/// <param name="context">The cascaded registry of the list, or <see langword="null"/>.</param>
/// <param name="part">The name of the item's part, for the error of an item outside a list.</param>
/// <param name="onKeyDown">The part's own <c>onkeydown</c> handler.</param>
/// <param name="highlightChanged">Renders the part again when the highlight on it changed.</param>
internal sealed class ComboboxCompositeItem<TValue>(CompositeRootContext? context, string part, EventCallback onKeyDown, Action highlightChanged)
    : CompositeItemBehavior(context, part, onKeyDown, highlightChanged)
{
    private ComboboxShownValue<TValue> shown;

    /// <summary>Gets a value indicating whether the page shows the item's own value.</summary>
    public bool ShowsOwnValue => shown.IsOwn;

    /// <inheritdoc cref="ComboboxShownValue{TValue}.AwaitsParameters" />
    public bool AwaitsParameters => shown.AwaitsParameters;

    /// <inheritdoc cref="ComboboxShownValue{TValue}.TakeParameters" />
    public void TakeParameters() => shown.TakeParameters();

    /// <inheritdoc cref="ComboboxShownValue{TValue}.StartRender" />
    public void StartRender() => shown.StartRender();

    /// <inheritdoc cref="ComboboxShownValue{TValue}.EndRender" />
    public void EndRender() => shown.EndRender();

    /// <inheritdoc cref="ComboboxShownValue{TValue}.Change" />
    public void Change(ItemSlot<TValue> previous, string? previousId, bool valueChanges) => shown.Change(previous, previousId, valueChanges);

    /// <summary>Gets the value the page shows in the item, if the page shows the item under an id.</summary>
    /// <param name="id">The id.</param>
    /// <param name="own">The item's own value.</param>
    /// <param name="value">The value the page shows.</param>
    /// <returns>Whether the page shows the item under the id.</returns>
    public bool TryGetShownValue(string id, ItemSlot<TValue> own, out ItemSlot<TValue> value) =>
        shown.TryGet(own, Registration.Id, out value, out string? shownId) && string.Equals(shownId, id, StringComparison.Ordinal);
}
