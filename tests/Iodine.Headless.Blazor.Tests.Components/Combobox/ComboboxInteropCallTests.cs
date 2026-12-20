using System.Globalization;
using Bunit;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// Issue 554 (CMB-API-59's note of 2026-12-20): opening a Combobox of 1,000 items made about 2,000 JavaScript interop calls, two per item: each
// item imported the `button` module and attached a handle of its own (bUnit's runtime is in-process, so each twin imports
// for itself, as on WebAssembly). The items' button behaviour is now the list's `composite` handle's, as Select's and Menu's
// is (a delegated button), so the calls an opening makes do not grow with the number of items: 20 at 10 items and at 1,000,
// against 40 and 2,020 before. With development warnings on, as in a Debug build, each item still attaches a handle of its
// own for the development check of its element, as Select's and Menu's items do; this class turns them off, as a
// production app has them.
/// <summary>The JavaScript interop calls a Combobox makes as it opens, at L2.</summary>
[Collection(DevelopmentWarningsOffCollection.Name)]
public sealed class ComboboxInteropCallTests
{
    [Fact(DisplayName = "port: opening a Combobox makes as many JavaScript calls with 1,000 items as with 10")]
    [Trait("Requirement", "CMB-API-59")]
    public void Opening_a_Combobox_makes_as_many_JavaScript_calls_with_1000_items_as_with_10()
    {
        AppContext.SetSwitch("Iodine.Headless.Blazor.DevelopmentWarnings", false);
        try
        {
            (int Calls, string Breakdown) few = OpeningCalls(10);
            (int Calls, string Breakdown) many = OpeningCalls(1000);

            Assert.True(few.Calls == many.Calls, $"10 items: {few.Calls} calls ({few.Breakdown}); 1,000 items: {many.Calls} calls ({many.Breakdown})");
        }
        finally
        {
            AppContext.SetSwitch("Iodine.Headless.Blazor.DevelopmentWarnings", true);
        }
    }

    // The calls from the render that opens the root until every item has rendered and every handle has its options.
    private static (int Calls, string Breakdown) OpeningCalls(int count)
    {
        using ComboboxTestContext test = new();
        IReadOnlyList<string> items = [.. Enumerable.Range(0, count).Select(i => "v" + i.ToString(CultureInfo.InvariantCulture))];
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = items, ["Open"] = false }));
        int before = test.AllInvocations().Length;

        cut.Render(p => p.Add(x => x.RootParameters, new Dictionary<string, object?> { ["Items"] = items, ["Open"] = true }));
        cut.WaitForAssertion(() => Assert.Equal(count, cut.FindAll("[role=option]").Count));
        IRenderedComponent<ComboboxItem<string>> last = cut.FindComponents<ComboboxItem<string>>()[^1];
        cut.InvokeAsync(() => last.Instance.TwinAttached).GetAwaiter().GetResult();

        JSRuntimeInvocation[] opening = test.AllInvocations()[before..];
        string breakdown = string.Join(", ", opening.GroupBy(invocation => invocation.Identifier).Select(group => $"{group.Key}: {group.Count()}"));
        return (opening.Length, breakdown);
    }
}
