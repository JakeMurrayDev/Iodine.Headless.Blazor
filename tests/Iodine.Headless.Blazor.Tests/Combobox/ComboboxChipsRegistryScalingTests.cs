using Iodine.Headless.Blazor.Rendering;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests;

/// <summary>
/// The cost of adding and removing a chips container's chips (ADR 16, no O(n²) over items; found with the Select registry,
/// 2026-12-02). Each selected value of a multiple combobox renders a chip that joins its container (CMB-STR-09), so
/// mounting or unmounting n chips, as clearing a selection of n values does, costs O(n) bookkeeping. The cost is the
/// context's own count of the list slots its registry's bookkeeping touches, not a wall time, as
/// <c>StoreScalingTests</c> counts the store's subscriptions.
/// </summary>
public sealed class ComboboxChipsRegistryScalingTests
{
    private const int Small = 2_000;
    private const int Large = Small * 8;

    // A chip touches one slot as it is added and one as it is removed, its membership tests one each, and at most three of
    // the compactions and renumbering its removal takes part in: 7 per chip. A scan per removal, as the registry had
    // before, touches thousands of slots per chip here.
    private const int SlotsPerChip = 10;

    [Fact(DisplayName = "port: adding and removing n chips grows linearly with n")]
    [Trait("Requirement", "CMB-STR-09")]
    public void Adding_and_removing_n_chips_grows_linearly_with_n()
    {
        long small = MountAndUnmount(Small, lastFirst: true) + MountAndUnmount(Small, lastFirst: false);
        long large = MountAndUnmount(Large, lastFirst: true) + MountAndUnmount(Large, lastFirst: false);

        Assert.True(small <= 2L * SlotsPerChip * Small, $"{Small} chips touched {small} slots in the two orders, over {SlotsPerChip} per chip and order.");
        Assert.True(large <= 2L * SlotsPerChip * Large, $"{Large} chips touched {large} slots in the two orders, over {SlotsPerChip} per chip and order.");
        Assert.True(large < small * 9, $"{Large} chips touched {large} slots, {large / (double)small:F1} times the {small} of {Small} (linear is about 8, quadratic about 64).");
    }

    // A guard of what the container reads from its registry (ADR 11 Amendments 2026-11-19, a coverage title): the ids of the
    // chips the list indexed, in index order, then of those it has not reported yet (ADR 04 Amendments 2026-12-23).
    [Fact(DisplayName = "port: the chips' ordered ids leave out a removed chip and end with those the page has not reported")]
    [Trait("Requirement", "CMB-STR-09")]
    [Trait("Coverage", "registry-2026-12-02")]
    public void The_chips_ordered_ids_leave_out_a_removed_chip_and_end_with_the_unreported_ones()
    {
        ComboboxChipsContext chips = new(new CompositeListBehavior(null!, new PartIdGenerator(), static () => { }).Context, static () => { });
        ComboboxChipContext[] mounted = new ComboboxChipContext[12];
        for (int i = 0; i < mounted.Length; i++)
        {
            mounted[i] = new ComboboxChipContext { Id = "chip-" + i, Index = mounted.Length - 1 - i };
            chips.Add(mounted[i]);
        }

        mounted[3].Index = -1;
        chips.Changed();
        for (int i = 0; i < mounted.Length; i += 2)
        {
            chips.Remove(mounted[i]);
        }

        Assert.Equal(["chip-11", "chip-9", "chip-7", "chip-5", "chip-1", "chip-3"], chips.OrderedIds());

        chips.Add(mounted[0]);
        Assert.Equal(["chip-11", "chip-9", "chip-7", "chip-5", "chip-1", "chip-0", "chip-3"], chips.OrderedIds());
    }

    // Every chip joins its container, as a selection's chips mount, then leaves; the last added first, as Blazor disposes a
    // list's children, or the first, as a selection that drops its leading values does.
    private static long MountAndUnmount(int count, bool lastFirst)
    {
        ComboboxChipsContext chips = new(new CompositeListBehavior(null!, new PartIdGenerator(), static () => { }).Context, static () => { });
        ComboboxChipContext[] mounted = new ComboboxChipContext[count];
        for (int i = 0; i < count; i++)
        {
            mounted[i] = new ComboboxChipContext { Id = "chip-" + i };
            chips.Add(mounted[i]);
        }

        for (int step = 0; step < count; step++)
        {
            chips.Remove(mounted[lastFirst ? count - 1 - step : step]);
        }

        return chips.RegistrySlots;
    }
}
