using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor;

// ADR 04 Amendments 2026-12-29, "C# has the last word on a press on an item". Blazor uses an element again for another item where the application
// sets no `@key`, and on Server the page shows the item before it for a round trip. Blazor runs a part's OnAfterRenderAsync once the page has
// acknowledged the render, ahead of the events and reports the page sends after it, so counting the renders tells what the page showed at a press.
/// <summary>Follows the value the page shows in an item while renders that bring it another one are on their way.</summary>
/// <typeparam name="TValue">The type of the value.</typeparam>
internal struct ComboboxShownValue<TValue>
{
    // The value the page shows and the ones it shows before the item's own, or null when it shows that.
    private Earlier? earlier;

    private ushort rendersOnTheWay;

    // The acknowledgements until the page shows the item's own value.
    private ushort rendersToOwn;

    private bool rendered;

    /// <summary>Gets a value indicating whether the page shows the item's own value.</summary>
    public readonly bool IsOwn => rendered && earlier is null;

    /// <summary>Records a render that goes to the page.</summary>
    public void StartRender() => rendersOnTheWay++;

    /// <summary>Records that the page has acknowledged the oldest render on its way.</summary>
    public void EndRender()
    {
        rendered = true;
        rendersOnTheWay--;
        if (earlier is not null)
        {
            rendersToOwn--;
            if (--earlier.Renders == 0)
            {
                earlier = earlier.Next;
            }
        }
    }

    /// <summary>Records that the item gets another value, which its next render brings to the page.</summary>
    /// <param name="previous">The value it had.</param>
    public void Change(ItemSlot<TValue> previous)
    {
        // No render has drawn an item's first value yet, nor one that another change replaces before the render.
        int renders = rendersOnTheWay + 1 - rendersToOwn;
        if (renders == 0 || (!rendered && rendersOnTheWay == 0))
        {
            return;
        }

        rendersToOwn = (ushort)(rendersOnTheWay + 1);
        Earlier added = new(previous, renders);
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

    /// <summary>Gets the value the page shows in the item.</summary>
    /// <param name="own">The item's own value.</param>
    /// <param name="shown">The value the page shows.</param>
    /// <returns><see langword="false"/> while the page has shown none of the item's renders.</returns>
    public readonly bool TryGet(ItemSlot<TValue> own, out ItemSlot<TValue> shown)
    {
        shown = earlier is null ? own : earlier.Value;
        return rendered;
    }

    private sealed class Earlier(ItemSlot<TValue> value, int renders)
    {
        public ItemSlot<TValue> Value { get; } = value;

        public int Renders { get; set; } = renders;

        public Earlier? Next { get; set; }
    }
}

/// <summary>The composite item of a combobox's item, which knows the value the page shows in it.</summary>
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

    /// <inheritdoc cref="ComboboxShownValue{TValue}.StartRender" />
    public void StartRender() => shown.StartRender();

    /// <inheritdoc cref="ComboboxShownValue{TValue}.EndRender" />
    public void EndRender() => shown.EndRender();

    /// <inheritdoc cref="ComboboxShownValue{TValue}.Change" />
    public void ChangeValue(ItemSlot<TValue> previous) => shown.Change(previous);

    /// <inheritdoc cref="ComboboxShownValue{TValue}.TryGet" />
    public bool TryGetShownValue(ItemSlot<TValue> own, out ItemSlot<TValue> value) => shown.TryGet(own, out value);
}
