using Microsoft.AspNetCore.Components;
using Iodine.Headless.Blazor.Utilities;

namespace Iodine.Headless.Blazor;

// The part-local contexts (CMB §2: Item, Chip, Chips, Group; ADR 08 §3's <Part>Context row), each cascaded IsFixed with a
// listener list (ADR 16 rule 9). The positioner and the portal reuse the shared PositionerContext and PopupPortalContext.
/// <summary>The state an item shares with its indicator.</summary>
internal sealed class ComboboxItemContext
{
    private readonly List<Action> listeners = [];

    /// <summary>Gets a value indicating whether the item is selected.</summary>
    public bool Selected { get; private set; }

    /// <summary>Gets the item's index in the list, or <c>-1</c> before it is known.</summary>
    public int Index { get; private set; } = -1;

    /// <summary>Adds a listener that runs when <see cref="Selected"/> changes.</summary>
    /// <param name="listener">The listener.</param>
    public void AddListener(Action listener) => listeners.Add(listener);

    /// <summary>Removes a listener added with <see cref="AddListener"/>.</summary>
    /// <param name="listener">The listener.</param>
    public void RemoveListener(Action listener) => listeners.Remove(listener);

    /// <summary>Records the item's state and notifies the listeners when its selection changed.</summary>
    /// <param name="selected">Whether the item is selected.</param>
    /// <param name="index">The item's index.</param>
    public void Set(bool selected, int index)
    {
        Index = index;
        if (Selected == selected)
        {
            return;
        }

        Selected = selected;
        foreach (Action listener in listeners.ToArray())
        {
            listener();
        }
    }
}

/// <summary>The state a group shares with its label, independent of the type of its items.</summary>
internal interface IComboboxGroupContext
{
    /// <summary>Gets the slot the label writes its id into.</summary>
    LabelIdSlot LabelId { get; }
}

/// <summary>The state a group shares with its label and a collection inside it.</summary>
/// <typeparam name="TValue">The type of the items' values.</typeparam>
internal sealed class ComboboxGroupContext<TValue> : IComboboxGroupContext
{
    /// <summary>Initializes a new instance of the <see cref="ComboboxGroupContext{TValue}"/> class.</summary>
    /// <param name="labelChanged">Asks the group to render when its label's id changes.</param>
    public ComboboxGroupContext(Action labelChanged)
    {
        LabelId = new LabelIdSlot { Changed = labelChanged };
    }

    /// <inheritdoc />
    public LabelIdSlot LabelId { get; }

    /// <summary>Gets or sets the group's items, or <see langword="null"/> when the group was given none.</summary>
    public IReadOnlyList<TValue>? Items { get; set; }
}

// ADR 04 Amendments 2026-12-25, "chips without a key": C# hears which render the page has through the chips' own renders, so each of them
// keeps the list it was for. The numbers tell an older list from a newer one.
/// <summary>The selected values the chips render for.</summary>
/// <param name="Number">The number of the list, higher than that of the one before.</param>
/// <param name="Values">The store's copy of the values, which nothing changes.</param>
internal sealed record ComboboxChipValues(int Number, object Values);

/// <summary>The state a chips container shares with its chips: the registry.</summary>
internal sealed class ComboboxChipsContext
{
    private readonly RegistrationOrder<ComboboxChipContext> chips = new();

    private readonly Action changed;

    // The chips by position, with each chip's position set; dropped when a chip joins, leaves or changes its index.
    private ComboboxChipContext[]? order;

    // The number of the values the page can show without a chip's render telling so, 0 for none.
    private int unheard;

    /// <summary>Initializes a new instance of the <see cref="ComboboxChipsContext"/> class.</summary>
    /// <param name="list">The composite list the chips register in.</param>
    /// <param name="changed">Called when a chip joins, leaves, or changes its id or index.</param>
    public ComboboxChipsContext(CompositeListContext list, Action changed)
    {
        List = list;
        this.changed = changed;
    }

    /// <summary>Gets the composite list the chips register in.</summary>
    public CompositeListContext List { get; }

    /// <summary>Gets or sets the action that asks the chips behind their values to render, once the values' own renders have run.</summary>
    public Action? RenderBehind { get; set; }

    /// <summary>Gets the number of chips that are rendered.</summary>
    public int Count => chips.Count;

    /// <summary>Gets a value indicating whether a chip has another value at its place and hasn't rendered since.</summary>
    public bool HasChipBehind => Array.Exists(InOrder, static chip => chip.Behind);

    /// <summary>Gets the selected values the page shows in the chips, by the last of their renders it has acknowledged.</summary>
    /// <value>The values, or <see langword="null"/> while they aren't known.</value>
    public ComboboxChipValues? PageValues { get; private set; }

    /// <summary>Gets the chips in order: by the index the composite list reported, then those it has not reported yet, as they joined.</summary>
    /// <value>The chips; the same array until a chip joins, leaves or changes its index.</value>
    public ComboboxChipContext[] InOrder => order ??= Order();

    // A deterministic measure of the registry's bookkeeping, which ComboboxChipsRegistryScalingTests reads instead of a wall
    // time (the StoreScalingTests precedent, ADR 05 Amendments 2026-12-01).
    /// <summary>Gets the number of list slots the chip registry's bookkeeping has touched since the context was created.</summary>
    /// <value>One per membership test, addition and removal, plus every slot a compaction passes over.</value>
    internal long RegistrySlots => chips.TouchedSlots;

    /// <summary>Adds a chip.</summary>
    /// <param name="chip">The chip's context.</param>
    public void Add(ComboboxChipContext chip)
    {
        chips.Add(chip);
        order = null;
        changed();
    }

    /// <summary>Removes a chip.</summary>
    /// <param name="chip">The chip's context.</param>
    public void Remove(ComboboxChipContext chip)
    {
        if (chips.Remove(chip))
        {
            order = null;
            foreach (int number in chip.NumbersOnTheWay)
            {
                if (!WillHearOf(number))
                {
                    MissRender(number);
                }
            }

            changed();
        }
    }

    /// <summary>Records that the page has acknowledged the oldest of a chip's renders it had not.</summary>
    /// <param name="chip">The chip.</param>
    public void AcknowledgeRender(ComboboxChipContext chip)
    {
        (ComboboxChipValues values, bool passedOver) = chip.EndRender();
        if (values.Number > unheard || (values.Number == unheard && passedOver))
        {
            unheard = 0;
            PageValues = values;
        }
    }

    /// <summary>Asks the chips Blazor passed over in the renders of a change of the values for a render of their own.</summary>
    /// <param name="values">The changed values.</param>
    public void RenderPassedOver(ComboboxChipValues values)
    {
        ComboboxChipContext[] passedOver = Array.FindAll(InOrder, static chip => chip.Behind);
        if (passedOver.Length == 0)
        {
            return;
        }

        // The page moves these chips with the change, before it has their own renders.
        MissRender(values.Number);
        foreach (ComboboxChipContext chip in passedOver)
        {
            chip.Render?.Invoke();
        }
    }

    /// <summary>Records that a chip's id or index changed.</summary>
    public void Changed()
    {
        order = null;
        changed();
    }

    /// <summary>Finds a chip by its id.</summary>
    /// <param name="id">The id the chip renders.</param>
    /// <returns>The chip, or <see langword="null"/> when it is no longer rendered.</returns>
    public ComboboxChipContext? Find(string? id) => Array.Find(InOrder, chip => string.Equals(chip.Id, id, StringComparison.Ordinal));

    /// <summary>Gets the ids of the chips in order.</summary>
    /// <returns>The ids; a chip without one is left out.</returns>
    public string[] OrderedIds() => [.. InOrder.Where(static chip => chip.Id is not null).Select(static chip => chip.Id!)];

    // Whether the page's acknowledgement of a chip's render tells when it shows those values.
    private bool WillHearOf(int number)
    {
        foreach (ComboboxChipContext chip in chips)
        {
            if (chip.NumbersOnTheWay.Contains(number))
            {
                return true;
            }
        }

        return false;
    }

    private void MissRender(int number)
    {
        unheard = Math.Max(unheard, number);
        PageValues = null;
    }

    private ComboboxChipContext[] Order()
    {
        List<ComboboxChipContext> indexed = new(chips.Count);
        List<ComboboxChipContext> others = [];
        foreach (ComboboxChipContext chip in chips)
        {
            (chip.Index >= 0 ? indexed : others).Add(chip);
        }

        indexed.Sort(static (left, right) => left.Index.CompareTo(right.Index));
        ComboboxChipContext[] ordered = [.. indexed, .. others];
        for (int i = 0; i < ordered.Length; i++)
        {
            ordered[i].Position = i;
        }

        return ordered;
    }
}

/// <summary>The state a chip shares with its remove button.</summary>
internal sealed class ComboboxChipContext : IRegistrationSlot
{
    // The renders before the last one that the page has not acknowledged, the oldest first; mostly there is none.
    private Queue<(ComboboxChipValues Values, bool PassedOver)>? earlier;

    private (ComboboxChipValues Values, bool PassedOver) last;

    // Of the renders on the way, those the chip asked for itself: they show the value it had already.
    private int ownRendersOnTheWay;

    /// <summary>Gets or sets the id the chip renders.</summary>
    public string? Id { get; set; }

    /// <summary>Gets or sets the index the composite list reported, or -1 before it did; behind the render after a removal.</summary>
    public int Index { get; set; } = -1;

    /// <summary>Gets or sets the chip's position among the chips that are rendered.</summary>
    public int Position { get; set; }

    /// <summary>Gets the number of the chip's renders the page has not acknowledged.</summary>
    public int RendersOnTheWay { get; private set; }

    /// <summary>Gets a value indicating whether a render on its way can bring the chip another value, so the page may show one that <see cref="ShownValue"/> isn't.</summary>
    public bool IsChanging => RendersOnTheWay > ownRendersOnTheWay;

    /// <summary>Gets the numbers of the selected values the renders on the way are for.</summary>
    public IEnumerable<int> NumbersOnTheWay =>
        RendersOnTheWay == 0 ? [] : earlier is { Count: > 0 } ? earlier.Append(last).Select(static render => render.Values.Number) : [last.Values.Number];

    /// <summary>Gets or sets a value indicating whether another value came to the chip's place and no render of the chip has followed.</summary>
    public bool Behind { get; set; }

    /// <summary>Gets or sets the action that renders the chip.</summary>
    public Action? Render { get; set; }

    /// <summary>Gets or sets a value indicating whether the value the page shows in the chip is known.</summary>
    public bool ShowsValue { get; set; }

    /// <summary>Gets or sets the value the page shows in the chip, while <see cref="ShowsValue"/>.</summary>
    public object? ShownValue { get; set; }

    /// <inheritdoc />
    public int RegistrationSlot { get; set; } = -1;

    /// <summary>Records a render that goes to the page.</summary>
    /// <param name="values">The selected values it is for.</param>
    public void StartRender(ComboboxChipValues values)
    {
        if (RendersOnTheWay++ > 0)
        {
            (earlier ??= new()).Enqueue(last);
        }

        // A chip that is still behind renders because it asked to.
        last = (values, Behind);
        ownRendersOnTheWay += Behind ? 1 : 0;
        Behind = false;
    }

    /// <summary>Records that the page has the oldest render on its way.</summary>
    /// <returns>The selected values it is for, and whether the chip had asked for it itself.</returns>
    public (ComboboxChipValues Values, bool PassedOver) EndRender()
    {
        RendersOnTheWay--;
        (ComboboxChipValues Values, bool PassedOver) render = earlier is { Count: > 0 } ? earlier.Dequeue() : last;
        ownRendersOnTheWay -= render.PassedOver ? 1 : 0;
        return render;
    }

}

// combobox/positioner/ComboboxPositionerContext.tsx: the family's own positioner context. The shared PositionerContext is
// cascaded by every family's positioner, so a Combobox inside another family's popup reads this one to tell whether its
// Input is inside a combobox popup and whether its Popup and Arrow are inside a combobox positioner.
/// <summary>Marks the content of a combobox positioner and carries its shared positioner context.</summary>
/// <param name="positioner">The positioner's shared context.</param>
internal sealed class ComboboxPositionerContext(PositionerContext positioner)
{
    /// <summary>Gets the positioner's shared context.</summary>
    public PositionerContext Positioner { get; } = positioner;
}

// combobox/row/ComboboxRow.tsx's ComboboxRowContext: an item inside a row is a gridcell.
/// <summary>Marks the items inside a combobox row.</summary>
internal sealed class ComboboxRowContext
{
    /// <summary>Gets the one instance a row cascades.</summary>
    public static ComboboxRowContext Instance { get; } = new();
}

// CMB §3.23 (ComboboxRow.tsx): a row cascades its context, so its items render as gridcells. The behaviour is the row's whole
// logic, so a shell over it (Autocomplete's Row) declares only its parameters (ADR 08 Amendments 2026-11-03 (3)).
/// <summary>The behavior of a combobox row: the cascade that makes its items gridcells, kept while the content is unchanged.</summary>
internal sealed class ComboboxRowBehavior
{
    private RenderFragment? cascadedContent;

    private RenderFragment? cascade;

    /// <summary>Wraps the row's content in its context's cascade.</summary>
    /// <param name="content">The part's <c>ChildContent</c>.</param>
    /// <returns>The cascade, the same instance while <paramref name="content"/> is.</returns>
    public RenderFragment Cascade(RenderFragment? content)
    {
        if (cascade is null || !ReferenceEquals(cascadedContent, content))
        {
            cascadedContent = content;
            cascade = builder =>
            {
                builder.OpenComponent<CascadingValue<ComboboxRowContext>>(0);
                builder.AddComponentParameter(1, nameof(CascadingValue<ComboboxRowContext>.Value), ComboboxRowContext.Instance);
                builder.AddComponentParameter(2, nameof(CascadingValue<ComboboxRowContext>.IsFixed), true);
                builder.AddComponentParameter(3, nameof(CascadingValue<ComboboxRowContext>.ChildContent), content);
                builder.CloseComponent();
            };
        }

        return cascade;
    }
}
