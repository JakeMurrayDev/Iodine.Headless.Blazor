using AngleSharp.Dom;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// CMB §3.4..3.6 at L2: what C# renders for the chips, the order the composite module reports and C# sends back to the chips'
// handle, and the removals and the open the `combobox` module reports (its keys and focus moves are L3). Base UI's chip
// titles are browser interactions (L4); these are port titles over the requests C# runs.
/// <summary>Combobox's Chips, Chip and ChipRemove at L2.</summary>
public sealed class ComboboxChipsTests : IDisposable
{
    private static readonly string[] s_values = ["apple", "cherry"];

    private readonly ComboboxTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    // ADR 04 Amendments 2026-11-10: as the input group's (CMB-PTR-08's preventBaseUIHandler clause).
    [Fact(DisplayName = "port: the chips' onmousedown runs once inside press, and its PreventPartHandler() vetoes the press")]
    [Trait("Requirement", "CMB-PTR-08")]
    public async Task The_chips_onmousedown_runs_once_inside_press()
    {
        int calls = 0;
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxChips>(0);
            builder.AddComponentParameter(1, "data-testid", "chips");
            builder.AddComponentParameter(2, "onmousedown", EventCallback.Factory.Create<MouseEventArgs>(this, e =>
            {
                calls++;
                e.PreventPartHandler();
            }));
            builder.CloseComponent();
        }

        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.Extra, (RenderFragment)Extra));
        Assert.Contains("\"decidesPress\":true", test.LastOptions(ComboboxTwin.ChipsPart), StringComparison.Ordinal);
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.ChipsPart);

        Assert.Equal("stop", await cut.InvokeAsync(() => twin.Decide(ComboboxTwin.PressPoint, ComboboxTestContext.Event(ComboboxTestContext.Click, "mousedown", 2))));
        await cut.InvokeAsync(() => cut.Find("[data-testid=chips]").MouseDown(new MouseEventArgs { Type = "mousedown", Detail = 1 }));
        Assert.Equal(1, calls);
        await cut.InvokeAsync(() => cut.Find("[data-testid=chips]").MouseDown(new MouseEventArgs { Type = "mousedown", Detail = 1 }));

        Assert.Equal(2, calls);
    }

    [Fact(DisplayName = "port: the chips container is a toolbar only while a value is selected")]
    [Trait("Requirement", "CMB-STR-09")]
    public void The_chips_container_is_a_toolbar_only_while_a_value_is_selected()
    {
        Assert.Equal("toolbar", Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values }).Find("[data-testid=chips]").GetAttribute("role"));
        Assert.False(Render(new() { ["Multiple"] = true }, chips: []).Find("[data-testid=chips]").HasAttribute("role"));
    }

    [Fact(DisplayName = "port: a chip has tabindex -1, and aria-disabled and aria-readonly from the root")]
    [Trait("Requirement", "CMB-ARIA-17")]
    [Trait("Requirement", "CMB-STA-03")]
    public void A_chip_carries_the_roots_disabled_and_readonly_state()
    {
        IElement chip = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values, ["Disabled"] = true, ["ReadOnly"] = true }).Find("[data-testid=chip-apple]");

        Assert.Equal("div", chip.TagName.ToLowerInvariant());
        Assert.Equal("-1", chip.GetAttribute("tabindex"));
        Assert.Equal("true", chip.GetAttribute("aria-disabled"));
        Assert.Equal("true", chip.GetAttribute("aria-readonly"));
        Assert.True(chip.HasAttribute("data-disabled"));
    }

    [Fact(DisplayName = "port: the chips' handle receives the chips' ids in the order the composite module reports")]
    [Trait("Requirement", "CMB-KEY-07")]
    public async Task The_chips_handle_receives_the_reported_order()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        string apple = cut.Find("[data-testid=chip-apple]").Id!;
        string cherry = cut.Find("[data-testid=chip-cherry]").Id!;

        await ReportOrderAsync(cut, cherry, apple);

        Assert.Contains($"\"chipIds\":[\"{cherry}\",\"{apple}\"]", ChipsOptions(), StringComparison.Ordinal);
        Assert.Contains($"\"chipsId\":\"{cut.Find("[data-testid=chips]").Id}\"", test.LastInputOptions(), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: Backspace on a chip removes its value with the reason none")]
    [Trait("Requirement", "CMB-KEY-08")]
    public async Task Backspace_on_a_chip_removes_its_value()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        string cherry = cut.Find("[data-testid=chip-cherry]").Id!;
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cherry);
        ComboboxTwin chips = test.TwinOf(ComboboxTwin.ChipsPart);

        await cut.InvokeAsync(() => chips.OnRemove($$"""{"chipId":"{{cherry}}","event":{{ComboboxTestContext.Key("Backspace")}}}"""));

        (IReadOnlyList<string> values, EventReason reason) = Assert.Single(cut.Instance.ValuesChanges);
        Assert.Equal(["apple"], values);
        Assert.Equal(EventReason.None, reason);
    }

    // AriaCombobox.tsx:1592-1610: React renders the root, and with it an input per value, at every change of the values. The page here
    // renders nothing for the change (it takes no callback), so only the library's own render can bring the form up to date.
    [Theory(DisplayName = "port: the form has the values that are left after a removal, and is required again after the last")]
    [Trait("Requirement", "CMB-DOM-19")]
    [Trait("Requirement", "CMB-API-28")]
    [InlineData("Backspace in the input", "apple")]
    [InlineData("Delete on a chip", "cherry")]
    [InlineData("a press on a chip's remove button", "cherry")]
    [InlineData("Escape in the closed input", "")]
    public async Task The_form_has_the_values_that_are_left_after_a_removal(string by, string left)
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["Name"] = "fruit", ["Required"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values }, chips: null, followsSelection: true);
        string apple = cut.Find("[data-testid=chip-apple]").Id!;
        await ReportOrderAsync(cut, apple, cut.Find("[data-testid=chip-cherry]").Id!);
        string[] Posted() => [.. cut.FindAll("input[name=fruit]").Select(input => input.GetAttribute("value")!)];
        IElement Main() => cut.Find("input[aria-hidden=true]");
        Assert.Equal(s_values, Posted());
        Assert.False(Main().HasAttribute("required"));

        await cut.InvokeAsync(() =>
        {
            switch (by)
            {
                case "Backspace in the input":
                    test.TwinOf(ComboboxTwin.InputPart).OnRemove($$"""{"event":{{ComboboxTestContext.Key("Backspace")}}}""");
                    break;
                case "Delete on a chip":
                    test.TwinOf(ComboboxTwin.ChipsPart).OnRemove($$"""{"chipId":"{{apple}}","event":{{ComboboxTestContext.Key("Delete")}}}""");
                    break;
                case "a press on a chip's remove button":
                    RemoveTwins()[0].OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}""");
                    break;
                default:
                    test.TwinOf(ComboboxTwin.InputPart).OnClear($$"""{"event":{{ComboboxTestContext.Key("Escape")}}}""");
                    break;
            }
        });

        Assert.Equal(left.Length == 0 ? [] : [left], Posted());
        Assert.Equal(left.Length == 0, Main().HasAttribute("required"));
    }

    // ComboboxChip.tsx:62-80 and ComboboxChipRemove.tsx:76-90 read the chip's index in the last commit. Here the page reports the
    // chips' new order a round trip after a removal, and a second key or press before that is about the chip it is on.
    [Theory(DisplayName = "port: a second removal before the page has reported the chips' new order removes the chip it is on")]
    [Trait("Requirement", "CMB-KEY-09")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_second_removal_before_the_new_order_removes_its_own_chip(bool key)
    {
        string[] values = ["apple", "banana", "cherry"];
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)values }, chips: null, followsSelection: true);
        string[] ids = [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)];
        await ReportOrderAsync(cut, ids);
        ComboboxTwin chips = test.TwinOf(ComboboxTwin.ChipsPart);
        List<ComboboxTwin> removes = RemoveTwins();

        for (int i = 0; i < 2; i++)
        {
            string id = ids[i];
            ComboboxTwin remove = removes[i];
            await cut.InvokeAsync(() =>
            {
                if (key)
                {
                    chips.OnRemove($$"""{"chipId":"{{id}}","event":{{ComboboxTestContext.Key("Delete")}}}""");
                }
                else
                {
                    remove.OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}""");
                }
            });
        }

        Assert.Equal([["banana", "cherry"], ["cherry"]], cut.Instance.ValuesChanges.Select(change => change.Item1));
    }

    // ADR 04 Amendments 2026-12-24, "a chip's remove button waits for the keys before it": the button reports the press as it comes, and
    // the input, whose keys come first, tells when it runs. Here a key before it has taken a chip out by then.
    [Fact(DisplayName = "port: a removal that waits for the keys before it removes the value the page showed in its chip at the press")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task A_removal_that_waits_removes_the_value_shown_at_the_press()
    {
        string[] values = ["apple", "banana", "cherry"];
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)values }, chips: null, followsSelection: true);
        string[] ids = [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)];
        await ReportOrderAsync(cut, ids);
        List<ComboboxTwin> removes = RemoveTwins();
        ComboboxTwin input = test.TwinOf(ComboboxTwin.InputPart);
        string Press(int number) => $$"""{"event":{{ComboboxTestContext.Click}},"number":{{number}}}""";

        await cut.InvokeAsync(() => removes[0].OnRemove(Press(1)));
        await cut.InvokeAsync(() => removes[1].OnRemove(Press(2)));
        Assert.Empty(cut.Instance.ValuesChanges);

        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.ChipsPart).OnRemove($$"""{"chipId":"{{ids[0]}}","event":{{ComboboxTestContext.Key("Delete")}}}"""));
        await cut.InvokeAsync(() => input.OnRemove(Press(2)));
        // Once it has run, and for a press that was dropped before it, the number asks for nothing.
        await cut.InvokeAsync(() => input.OnRemove(Press(1)));
        await cut.InvokeAsync(() => input.OnRemove(Press(2)));

        Assert.Equal([["banana", "cherry"], ["cherry"]], cut.Instance.ValuesChanges.Select(change => change.Item1));
        Assert.Equal(EventReason.ChipRemovePress, cut.Instance.ValuesChanges[^1].Item2);
    }

    // The review of 2026-12-23. Blazor skips an application's own chip while the text it is given stays the same, so nothing told
    // the chip of the new value it stands for, and no key or press removed it.
    [Theory(DisplayName = "port: a chip that shows the same text for another value the application set removes that value")]
    [Trait("Requirement", "CMB-KEY-09")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_chip_that_shows_the_same_text_for_another_value_removes_that_value(bool key)
    {
        static RenderFragment Chips(string[] values) => builder =>
        {
            builder.OpenComponent<ComboboxChips>(0);
            builder.AddComponentParameter(1, "ChildContent", (RenderFragment)(inner =>
            {
                for (int i = 0; i < values.Length; i++)
                {
                    inner.OpenComponent<NamedChip>(0);
                    inner.SetKey(i);
                    inner.AddComponentParameter(1, nameof(NamedChip.Name), values[i].Split('/')[0]);
                    inner.CloseComponent();
                }
            }));
            builder.CloseComponent();
        };
        static Dictionary<string, object?> Root(string[] values) => new() { ["Multiple"] = true, ["Values"] = (IReadOnlyList<string>)values };

        string[] before = ["apple/1", "cherry/1"];
        string[] after = ["apple/2", "cherry/2"];
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, Root(before)).Add(x => x.Extra, Chips(before)));
        string cherry = cut.Find("[data-testid=chip-cherry]").Id!;
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cherry);
        ComboboxTwin chips = test.TwinOf(ComboboxTwin.ChipsPart);
        ComboboxTwin remove = RemoveTwins()[1];

        cut.Render(p => p.Add(x => x.RootParameters, Root(after)).Add(x => x.Extra, Chips(after)));
        await cut.InvokeAsync(() =>
        {
            if (key)
            {
                chips.OnRemove($$"""{"chipId":"{{cherry}}","event":{{ComboboxTestContext.Key("Delete")}}}""");
            }
            else
            {
                remove.OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}""");
            }
        });

        Assert.Equal(["apple/2"], Assert.Single(cut.Instance.ValuesChanges).Values);
    }

    // ADR 04 Amendments 2026-12-25, "chips without a key": Blazor gives a removed chip's element to the next value, and C# can have taken
    // away the chip of the element the page made the key on.
    [Theory(DisplayName = "port: a removal takes the value at the chip's place on the page, also through a chip C# no longer renders")]
    [Trait("Requirement", "CMB-KEY-09")]
    [InlineData(0, "banana,cherry")]
    [InlineData(1, "apple,cherry")]
    [InlineData(2, "apple,banana")]
    // ComboboxChipRemove.tsx:76-90: an index that holds nothing sets the unchanged values.
    [InlineData(3, "apple,banana,cherry")]
    [InlineData(-1, null)]
    public async Task A_removal_takes_the_value_at_the_chips_place(int place, string? left)
    {
        string[] values = ["apple", "banana", "cherry"];
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)values }, chips: null, followsSelection: true);
        ComboboxTwin chips = test.TwinOf(ComboboxTwin.ChipsPart);

        await cut.InvokeAsync(() => chips.OnRemove($$"""{"chipId":"gone","event":{{ComboboxTestContext.Key("Delete")}},"place":{{place}}}"""));

        Assert.Equal(left, cut.Instance.ValuesChanges.Select(change => string.Join(',', change.Item1)).SingleOrDefault());
    }

    // ComboboxInput.tsx:369-391, ComboboxChip.tsx:62-80 and ComboboxChipRemove.tsx:55-90 clear the highlight and set the values in one handler.
    // Here the clear waited for the page's answer, or for the application's OnItemHighlighted, before the values were stored: what the
    // person did meanwhile was written over with the values from before it.
    [Theory(DisplayName = "port: what the person does right behind the removal of the highlighted value stays")]
    [Trait("Requirement", "CMB-KEY-08")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData("press", "press", "page", "apple")]
    [InlineData("press", "choice", "page", "apple,cherry,lime")]
    [InlineData("Backspace", "choice", "page", "apple,banana,lime")]
    [InlineData("Delete", "choice", "page", "apple,cherry,lime")]
    [InlineData("press", "press", "handler", "apple")]
    [InlineData("Backspace", "choice", "handler", "apple,banana,lime")]
    public async Task What_the_person_does_behind_the_removal_of_the_highlighted_value_stays(string by, string next, string waitsFor, string left)
    {
        string[] values = ["apple", "banana", "cherry"];
        int removed = by == "Backspace" ? 2 : 1;
        TaskCompletionSource handler = new();
        bool holds = false;
        IRenderedComponent<ComboboxHarness> cut = Render(
            new()
            {
                ["Items"] = (string[])[.. values, "lime"],
                ["Multiple"] = true,
                ["DefaultOpen"] = true,
                ["DefaultValues"] = (IReadOnlyList<string>)values,
                ["OnItemHighlighted"] = EventCallback.Factory.Create<ComboboxItemHighlightedEventArgs<string>>(this, _ => holds && waitsFor == "handler" ? handler.Task : Task.CompletedTask),
            },
            chips: null,
            followsSelection: true);
        await ReportOrderAsync(cut, [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)]);
        await HighlightAsync(cut, removed);
        holds = true;
        JSRuntimeInvocationHandler? clear = waitsFor == "page" ? HoldHighlightClear() : null;
        List<ComboboxTwin> removes = RemoveTwins();

        await RemoveAsync(cut, by, removed);
        await cut.InvokeAsync(() =>
        {
            if (next == "press")
            {
                removes[2].OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}""");
            }
            else
            {
                cut.Find("[data-testid=item-lime]").Click();
            }
        });
        await cut.InvokeAsync(() =>
        {
            handler.SetResult();
            clear?.SetVoidResult();
        });

        Assert.Equal(left, string.Join(',', ((ComboboxStore<string>)(object)cut.Instance.Root!.Store).SelectedValues));
        Assert.Null(cut.Instance.Root.Store.State.ActiveIndex);
        Assert.Equal(2, cut.Instance.ValuesChanges.Count);
    }

    // ADR 04 Amendments 2026-12-23: a submission behind a removal waits for C#'s answer. The answer came while the values were still to be
    // stored, so the page could let the submission go with the removed one.
    [Theory(DisplayName = "port: the page is told that the removal of the highlighted value is done once the form has the values it leaves")]
    [Trait("Requirement", "CMB-KEY-08")]
    [Trait("Requirement", "CMB-DOM-19")]
    [InlineData("Backspace", "apple,banana")]
    [InlineData("press", "apple,cherry")]
    [InlineData("Delete", "apple,cherry")]
    public async Task The_page_is_told_of_a_removal_once_the_form_has_the_values_it_leaves(string by, string left)
    {
        string[] values = ["apple", "banana", "cherry"];
        int removed = by == "Backspace" ? 2 : 1;
        IRenderedComponent<ComboboxHarness> cut = Render(
            new() { ["Items"] = values, ["Multiple"] = true, ["Name"] = "fruit", ["DefaultOpen"] = true, ["DefaultValues"] = (IReadOnlyList<string>)values },
            chips: null,
            followsSelection: true);
        await ReportOrderAsync(cut, [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)]);
        await test.EchoAsync(cut);
        await HighlightAsync(cut, removed);
        JSRuntimeInvocationHandler clear = HoldHighlightClear();
        ComboboxTwin input = test.TwinOf(ComboboxTwin.InputPart);

        await RemoveAsync(cut, by, removed);
        await cut.InvokeAsync(() => input.OnKeysWait("""{"event":null,"number":7}"""));
        Assert.True(await test.InputSentAsync(options => options.Contains("\"keyAck\":7", StringComparison.Ordinal)));
        string posted = string.Join(',', cut.FindAll("input[name=fruit]").Select(hidden => hidden.GetAttribute("value")));
        await cut.InvokeAsync(clear.SetVoidResult);

        Assert.Equal(left, posted);
    }

    // ComboboxInput.tsx:383-388: onItemHighlighted(undefined) comes before onValueChange, both in the key's own event.
    [Fact(DisplayName = "port: the removal of the highlighted value reports the cleared highlight before the new values, both in its own event")]
    [Trait("Requirement", "CMB-EVT-05")]
    public async Task The_removal_of_the_highlighted_value_reports_the_highlight_first()
    {
        string[] values = ["apple", "banana", "cherry"];
        List<string> calls = [];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new()
            {
                ["Items"] = values,
                ["Multiple"] = true,
                ["DefaultOpen"] = true,
                ["DefaultValues"] = (IReadOnlyList<string>)values,
                ["OnItemHighlighted"] = EventCallback.Factory.Create<ComboboxItemHighlightedEventArgs<string>>(this, args => calls.Add("highlight " + (args.Value ?? "none"))),
                ["OnValuesChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<IReadOnlyList<string>>>(this, args => calls.Add("values " + string.Join(',', args.Value))),
            },
            chips: null,
            followsSelection: true);
        await ReportOrderAsync(cut, [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)]);
        await HighlightAsync(cut, 2);
        JSRuntimeInvocationHandler clear = HoldHighlightClear();

        await RemoveAsync(cut, "Backspace", 2);

        Assert.Equal(["highlight cherry", "highlight none", "values apple,banana"], calls);
        await cut.InvokeAsync(clear.SetVoidResult);
        Assert.Equal(3, calls.Count);
    }

    // ComboboxChip.tsx:69 and ComboboxChipRemove.tsx:85 filter by the index. Only an application supplies equal values.
    [Theory(DisplayName = "port: a removal takes one of two equal values, the one at the chip's place")]
    [Trait("Requirement", "CMB-KEY-08")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData("press", 2, "apple/1,cherry/1")]
    [InlineData("press", 0, "cherry/1,apple/2")]
    [InlineData("Delete", 2, "apple/1,cherry/1")]
    [InlineData("Delete at its place", 2, "apple/1,cherry/1")]
    [InlineData("Delete at its place", 0, "cherry/1,apple/2")]
    public async Task A_removal_takes_one_of_two_equal_values(string by, int index, string left)
    {
        string[] values = ["apple/1", "cherry/1", "apple/2"];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new()
            {
                ["Multiple"] = true,
                ["DefaultValues"] = (IReadOnlyList<string>)values,
                ["IsItemEqualToValue"] = (Func<string, string, bool>)((item, value) => item.Split('/')[0] == value.Split('/')[0]),
            },
            chips: null,
            followsSelection: true);
        await ReportOrderAsync(cut, [.. values.Select(value => cut.Find($"[data-testid='chip-{value}']").Id!)]);

        await RemoveAsync(cut, by, index);

        Assert.Equal(left, string.Join(',', Assert.Single(cut.Instance.ValuesChanges).Values));
    }

    // Server: the second press or key is made on the page from before the first removal, with the place and the value that page shows.
    [Theory(DisplayName = "port: a second removal before the page shows the first takes its own chip's value, of two equal ones too")]
    [Trait("Requirement", "CMB-KEY-08")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData(1, 2, "apple/1")]
    [InlineData(0, 2, "cherry/1")]
    [InlineData(2, 0, "cherry/1")]
    public async Task A_second_removal_takes_its_own_chips_value_of_two_equal_ones(int first, int second, string left)
    {
        string[] values = ["apple/1", "cherry/1", "apple/2"];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new()
            {
                ["Multiple"] = true,
                ["DefaultValues"] = (IReadOnlyList<string>)values,
                ["IsItemEqualToValue"] = (Func<string, string, bool>)((item, value) => item.Split('/')[0] == value.Split('/')[0]),
            },
            chips: null,
            followsSelection: true);
        ComboboxStore store = cut.Instance.Root!.Store;

        foreach (int index in (int[])[first, second])
        {
            ComboboxChipContext pressed = new() { Position = index, ShowsValue = true, ShownValue = values[index] };
            await cut.InvokeAsync(() => store.RemoveChipAsync(pressed, EventReason.ChipRemovePress, EventSnapshot.CreatePlaceholder()));
        }

        Assert.Equal(left, string.Join(',', cut.Instance.ValuesChanges[^1].Values));
    }

    // A part with Enabled set to false renders without its attributes, so nothing had noted the render the page then acknowledged.
    [Fact(DisplayName = "port: a chip that is not enabled renders no element, and is removed by its own button once it is")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task A_chip_that_is_not_enabled_renders_nothing_until_it_is()
    {
        string[] values = ["apple", "banana", "cherry"];
        bool enabled = false;
        IRenderedComponent<ComboboxHarness> cut = Render(
            new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)values },
            chips: null,
            chipAttributes: value => value == "banana" ? new Dictionary<string, object>(StringComparer.Ordinal) { [nameof(ComboboxChip.Enabled)] = enabled } : null,
            followsSelection: true);
        List<int> shown = [cut.FindAll("[data-testid^=chip-]").Count];
        foreach (bool next in (bool[])[true, false, true])
        {
            enabled = next;
            cut.Render(static _ => { });
            shown.Add(cut.FindAll("[data-testid^=chip-]").Count);
        }

        await ReportOrderAsync(cut, [.. values.Select(value => cut.Find($"[data-testid=chip-{value}]").Id!)]);
        await cut.InvokeAsync(() => test.TwinOf(ComboboxTwin.ChipsPart).OnRemove($$"""{"chipId":"{{cut.Find("[data-testid=chip-banana]").Id}}","event":{{ComboboxTestContext.Key("Delete")}},"place":1}"""));

        Assert.Equal([2, 3, 2, 3], shown);
        Assert.Equal(["apple", "cherry"], Assert.Single(cut.Instance.ValuesChanges).Values);
    }

    // ComboboxChip.tsx:113, ComboboxInput.tsx:323. The page asks for no removal while the root is disabled or read-only, but on Server it learns of
    // that later than C#, so a key on its way took a value out of a list the application had just closed to changes.
    [Theory(DisplayName = "port: a key the page sent before it knew that the root is disabled or read-only removes nothing")]
    [Trait("Requirement", "CMB-KEY-09")]
    [InlineData("Disabled", ComboboxTwin.ChipsPart)]
    [InlineData("ReadOnly", ComboboxTwin.ChipsPart)]
    [InlineData("Disabled", ComboboxTwin.InputPart)]
    [InlineData("ReadOnly", ComboboxTwin.InputPart)]
    public async Task A_key_on_its_way_removes_nothing_from_a_disabled_or_readonly_root(string parameter, string part)
    {
        Dictionary<string, object?> root = new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values };
        IRenderedComponent<ComboboxHarness> cut = Render(root, chips: null, followsSelection: true);
        string apple = cut.Find("[data-testid=chip-apple]").Id!;
        await ReportOrderAsync(cut, apple, cut.Find("[data-testid=chip-cherry]").Id!);
        string request = part == ComboboxTwin.ChipsPart
            ? $$"""{"chipId":"{{apple}}","event":{{ComboboxTestContext.Key("Delete")}},"place":0}"""
            : $$"""{"event":{{ComboboxTestContext.Key("Backspace")}}}""";

        cut.Render(p => p.Add(x => x.RootParameters, new(root) { [parameter] = true }));
        await cut.InvokeAsync(() => test.TwinOf(part).OnRemove(request));
        Assert.Empty(cut.Instance.ValuesChanges);

        cut.Render(p => p.Add(x => x.RootParameters, new(root) { [parameter] = false }));
        await cut.InvokeAsync(() => test.TwinOf(part).OnRemove(request));
        Assert.Single(cut.Instance.ValuesChanges);
    }

    // The rows in combobox.keys.spec.ts: while ten render batches wait for the page's answer, Blazor holds back the renders of a change for longer
    // than the turn the container waited, so chips that were about to render counted as passed over, and a press on a remove button did nothing.
    [Theory(DisplayName = "port: while Blazor holds back the renders of a change, the chips' values stay those the page shows")]
    [Trait("Requirement", "CMB-KEY-09")]
    [Trait("Requirement", "CMB-PTR-10")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task While_the_renders_of_a_change_are_held_back_the_values_stay(bool passedOver)
    {
        IRenderedComponent<ComboboxHarness> cut = test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values }));
        ComboboxStore store = cut.Instance.Root!.Store;
        await using ComboboxChipsBehavior chips = new(new ComboboxPartServices("Combobox", test.Context.JSInterop.JSRuntime, NullLogger.Instance, new PartIdGenerator(), static () => { }, work => cut.InvokeAsync(work), static _ => Task.CompletedTask));
        List<ComboboxChipContext> asked = [];
        ComboboxChipContext first = new();
        ComboboxChipContext last = new();
        await cut.InvokeAsync(() =>
        {
            chips.Subscribe(store, static root => new SelectorSubscription<ComboboxStoreState>(root, static () => { }));
            foreach (ComboboxChipContext chip in (ComboboxChipContext[])[first, last])
            {
                chip.Render = () => asked.Add(chip);
                chips.Context.Add(chip);
                chip.StartRender(store.ChipValues);
                chips.Context.AcknowledgeRender(chip);
                store.RecordShownValue(chips.Context, chip);
            }
        });
        ComboboxChipValues? shown = chips.Context.PageValues;

        await cut.InvokeAsync(() => store.RemoveChipAsync(first, EventReason.ChipRemovePress, EventSnapshot.CreatePlaceholder()));
        await RunTurnsAsync();
        ComboboxChipValues? held = chips.Context.PageValues;
        await cut.InvokeAsync(() =>
        {
            if (!passedOver)
            {
                first.StartRender(store.ChipValues);
                chips.Context.Remove(last);
            }

            // The container's own render, behind those of the change.
            chips.BeforeRender();
        });
        await RunTurnsAsync();

        Assert.NotNull(shown);
        Assert.Same(shown, held);
        Assert.Equal(passedOver ? [first, last] : [], asked);
        Assert.Equal(passedOver ? null : shown, chips.Context.PageValues);

        async Task RunTurnsAsync()
        {
            for (int i = 0; i < 4; i++)
            {
                await cut.InvokeAsync(static () => { });
            }
        }
    }

    // ComboboxInput.tsx:369-391 reads the chips its last commit rendered. The page learns of a chip round trips after the chip
    // shows, so it reports no count (ADR 04 Amendments 2026-12-23).
    [Fact(DisplayName = "port: Backspace in the empty input removes the last chip C# has rendered, also before the page has reported it")]
    [Trait("Requirement", "CMB-KEY-07")]
    public async Task Backspace_in_the_input_removes_the_last_rendered_chip()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        ComboboxTwin input = test.TwinOf(ComboboxTwin.InputPart);

        await cut.InvokeAsync(() => input.OnRemove($$"""{"event":{{ComboboxTestContext.Key("Backspace")}}}"""));

        (IReadOnlyList<string> values, EventReason reason) = Assert.Single(cut.Instance.ValuesChanges);
        Assert.Equal(["apple"], values);
        Assert.Equal(EventReason.None, reason);
    }

    [Fact(DisplayName = "port: ArrowDown on a chip opens the popup with list-navigation")]
    [Trait("Requirement", "CMB-KEY-09")]
    public async Task ArrowDown_on_a_chip_opens_the_popup()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        ComboboxTwin chips = test.TwinOf(ComboboxTwin.ChipsPart);

        await cut.InvokeAsync(() => chips.OnOpenRequest(ComboboxTestContext.Key("ArrowDown")));

        (bool open, EventReason reason) = Assert.Single(cut.Instance.OpenChanges);
        Assert.True(open);
        Assert.Equal(EventReason.ListNavigation, reason);
    }

    [Fact(DisplayName = "port: a chip remove button's report removes its chip's value with chip-remove-press")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task A_chip_remove_report_removes_the_value()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);
        ComboboxTwin remove = RemoveTwins()[0];

        await cut.InvokeAsync(() => remove.OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}"""));

        (IReadOnlyList<string> values, EventReason reason) = Assert.Single(cut.Instance.ValuesChanges);
        Assert.Equal(["cherry"], values);
        Assert.Equal(EventReason.ChipRemovePress, reason);
    }

    [Fact(DisplayName = "port: a chip leaves at its remove button's report while the button's asynchronous onclick still runs, and a PreventPartHandler() behind the first await does nothing")]
    [Trait("Requirement", "CMB-PTR-10")]
    [Trait("Requirement", "RND-EVT-02")]
    public async Task A_chip_leaves_while_its_remove_buttons_asynchronous_onclick_still_runs()
    {
        TaskCompletionSource save = new();
        EventCallback<MouseEventArgs> onClick = EventCallback.Factory.Create<MouseEventArgs>(this, async e =>
        {
            await save.Task;
            e.PreventPartHandler();
        });
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values }, removeClick: onClick);
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);

        await RemoveAsync(cut, "press", 0);

        Assert.Equal(["cherry"], Assert.Single(cut.Instance.ValuesChanges).Values);
        await cut.InvokeAsync(save.SetResult);
        Assert.Single(cut.Instance.ValuesChanges);
    }

    [Fact(DisplayName = "port: on WebAssembly the remove point removes the chip's value and stops the event")]
    [Trait("Requirement", "CMB-PTR-10")]
    [Trait("Requirement", "CMB-KEY-10")]
    public async Task The_remove_point_removes_and_stops()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);
        ComboboxTwin remove = RemoveTwins()[1];

        string verdict = await cut.InvokeAsync(() => remove.Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Click));

        Assert.Equal("stop", verdict);
        (IReadOnlyList<string> values, EventReason reason) = Assert.Single(cut.Instance.ValuesChanges);
        Assert.Equal(["apple"], values);
        Assert.Equal(EventReason.ChipRemovePress, reason);
    }

    // ComboboxChipRemove.tsx:76-114: removeChip filters the selection by the chip's index and calls setSelectedValue whatever the
    // index holds, so a chip whose value is already gone still reports the change and its allowPropagation() lets the event through
    // (the second activation of "allows click and keyboard events to propagate when requested").
    [Fact(DisplayName = "port: a chip remove whose value is already removed still reports the change, and allowPropagation() lets the event through")]
    [Trait("Requirement", "CMB-KEY-10")]
    [Trait("Requirement", "CMB-EVT-09")]
    public async Task A_chip_remove_whose_value_is_already_removed_still_reports_the_change()
    {
        List<IReadOnlyList<string>> changes = [];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new()
            {
                ["Multiple"] = true,
                ["DefaultValues"] = (IReadOnlyList<string>)["apple"],
                ["OnValuesChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<IReadOnlyList<string>>>(this, args =>
                {
                    changes.Add(args.Value);
                    args.Details.AllowPropagation();
                }),
            },
            ["apple"]);
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!);
        ComboboxTwin remove = RemoveTwins()[0];

        Assert.Equal("run", await cut.InvokeAsync(() => remove.Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Click)));
        Assert.Equal("run", await cut.InvokeAsync(() => remove.Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Key("Enter"))));

        Assert.Equal(2, changes.Count);
        Assert.All(changes, Assert.Empty);
    }

    // M2's Chips batch (2026-11-11): a render while the first attach awaits the module must not lose its options. The
    // combobox module's import is held; the chips register meanwhile; once it resolves, the chips' handle has their ids.
#pragma warning disable BL0016 // The calls below go to the test's fake runtime, not to JavaScript.
    [Fact(DisplayName = "port: options that change while the chips' attach is in flight reach the module once it attaches")]
    [Trait("Requirement", "CMB-KEY-08")]
    public async Task Options_that_change_while_the_attach_is_in_flight_reach_the_module()
    {
        HeldModuleRuntime runtime = new(ComboboxTestContext.ComboboxPath);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        string apple = cut.Find("[data-testid=chip-apple]").Id!;
        string cherry = cut.Find("[data-testid=chip-cherry]").Id!;
        // The registry's handle attaches after the composite module's import resolves, which a parallel run can delay past the
        // render: the title polls for it on the renderer's thread, as it polls for the options below.
        CompositeTwin? FindRegistry() => runtime.Twins().OfType<CompositeTwin>().FirstOrDefault(twin => runtime.AttachedOptionsOrNull(twin)?.Contains("\"registrationOnly\":true", StringComparison.Ordinal) == true);
        CompositeTwin? registry = await cut.InvokeAsync(FindRegistry);
        for (int wait = 0; wait < 500 && registry is null; wait++)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
            registry = await cut.InvokeAsync(FindRegistry);
        }

        Assert.NotNull(registry);
        await cut.InvokeAsync(() => registry.OnItemsChange("{\"ids\":[\"" + apple + "\",\"" + cherry + "\"]}"));

        await cut.InvokeAsync(runtime.Release);

        // The update renders nothing, so a wait that re-checks on renders can miss it under load: the title polls the
        // module's record, on the renderer's thread that writes it (it timed out in a full Combobox run, 2026-11-11).
        bool Sent(string[] options) => Array.Exists(options, json => json.Contains(apple, StringComparison.Ordinal) && json.Contains(cherry, StringComparison.Ordinal));
        for (int wait = 0; wait < 500 && !Sent(await cut.InvokeAsync(runtime.ChipsOptions)); wait++)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.True(Sent(await cut.InvokeAsync(runtime.ChipsOptions)));
    }
#pragma warning restore BL0016

    [Fact(DisplayName = "should remove chip on click when enabled")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task Should_remove_chip_on_click_when_enabled()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);

        await cut.InvokeAsync(() => RemoveTwins()[0].Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Click));

        (IReadOnlyList<string> values, _) = Assert.Single(cut.Instance.ValuesChanges);
        Assert.Equal(["cherry"], values);
    }

    [Fact(DisplayName = "should not remove chip when disabled")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task Should_not_remove_chip_when_disabled()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["Disabled"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);

        await cut.InvokeAsync(() => RemoveTwins()[0].Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Click));
        await cut.InvokeAsync(() => RemoveTwins()[0].OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}"""));

        Assert.Empty(cut.Instance.ValuesChanges);
        Assert.NotNull(cut.Find("[data-testid=chip-apple]"));
    }

    [Fact(DisplayName = "should render disabled attribute when disabled")]
    [Trait("Requirement", "CMB-PTR-10")]
    public void Should_render_disabled_attribute_when_disabled()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["Disabled"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });

        Assert.Equal("true", cut.Find("[data-testid=remove-apple]").GetAttribute("aria-disabled"));
    }

    [Fact(DisplayName = "should have proper tab index")]
    [Trait("Requirement", "CMB-PTR-10")]
    public void Should_have_proper_tab_index()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });

        Assert.Equal("-1", cut.Find("[data-testid=remove-apple]").GetAttribute("tabindex"));
    }

    // Focus is the browser's: the L2 half is that the button stays focusable (no disabled attribute) and removes nothing.
    [Fact(DisplayName = "should be focusable but not functional when readOnly")]
    [Trait("Requirement", "CMB-PTR-10")]
    public async Task Should_be_focusable_but_not_functional_when_readOnly()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["Multiple"] = true, ["ReadOnly"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values });
        await ReportOrderAsync(cut, cut.Find("[data-testid=chip-apple]").Id!, cut.Find("[data-testid=chip-cherry]").Id!);
        Assert.False(cut.Find("[data-testid=remove-apple]").HasAttribute("disabled"));

        await cut.InvokeAsync(() => RemoveTwins()[0].Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Key("Enter")));

        Assert.Empty(cut.Instance.ValuesChanges);
        Assert.NotNull(cut.Find("[data-testid=remove-apple]"));
    }

    [Fact(DisplayName = "throws a descriptive error when rendered outside <Combobox.Chip>")]
    [Trait("Requirement", "CMB-STR-02")]
    public void Throws_a_descriptive_error_when_rendered_outside_a_chip()
    {
        RenderFragment extra = builder =>
        {
            builder.OpenComponent<ComboboxChips>(0);
            builder.AddComponentParameter(1, "ChildContent", (RenderFragment)(inner =>
            {
                inner.OpenComponent<ComboboxChipRemove>(0);
                inner.CloseComponent();
            }));
            builder.CloseComponent();
        };

        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => test.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Multiple"] = true })
            .Add(x => x.Extra, extra)));

        Assert.StartsWith("Iodine: `ComboboxChipContext` is missing.", error.Message, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: a chip outside the chips container throws the missing chips error")]
    [Trait("Requirement", "CMB-STR-02")]
    public void A_chip_outside_the_chips_container_throws()
    {
        RenderFragment extra = builder =>
        {
            builder.OpenComponent<ComboboxChip>(0);
            builder.CloseComponent();
        };

        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => test.Context.Render<ComboboxHarness>(p => p.Add(x => x.Extra, extra)));

        Assert.StartsWith("Iodine: `ComboboxChipsContext` is missing.", error.Message, StringComparison.Ordinal);
    }

    // ComboboxChip.tsx:100-127 with mergeProps: the consumer's onKeyDown and onMouseDown run before the chip's own handling and
    // the Chips' press, and preventBaseUIHandler() skips them. The chips module stops the keys and decides the press before
    // Blazor's document-level dispatch, so a Chip declines the two handlers and runs them in its own handle's `navigate` and
    // `press` points (option (a), settled by the orchestrator 2026-11-11); a chip without them attaches no handle.
    [Fact(DisplayName = "port: a chip's consumer onkeydown and onmousedown run inside its own handle's navigate and press points, and PreventPartHandler() stops the chip's handling")]
    [Trait("Requirement", "CMB-KEY-10")]
    [Trait("Requirement", "CMB-PTR-08")]
    public async Task A_chips_consumer_handlers_run_inside_its_handles_points()
    {
        List<string> ran = [];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values },
            chipAttributes: value => value != "apple" ? null : new Dictionary<string, object>
            {
                ["onkeydown"] = EventCallback.Factory.Create<KeyboardEventArgs>(this, args =>
                {
                    ran.Add("key:" + args.Key);
                    if (args.Key == "Enter")
                    {
                        args.PreventPartHandler();
                    }
                }),
                ["onmousedown"] = EventCallback.Factory.Create<MouseEventArgs>(this, args =>
                {
                    ran.Add("down");
                    args.PreventPartHandler();
                }),
            });
        IElement apple = cut.Find("[data-testid=chip-apple]");
        Assert.False(apple.HasAttribute("blazor:onkeydown"));
        Assert.False(apple.HasAttribute("blazor:onmousedown"));
        ComboboxTwin chip = Assert.Single(ChipTwins());

        string enter = await cut.InvokeAsync(() => chip.Decide(ComboboxTwin.NavigatePoint, ComboboxTestContext.Key("Enter")));
        string letter = await cut.InvokeAsync(() => chip.Decide(ComboboxTwin.NavigatePoint, ComboboxTestContext.Key("a")));
        string press = await cut.InvokeAsync(() => chip.Decide(ComboboxTwin.PressPoint, ComboboxTestContext.Event(ComboboxTestContext.Click, "mousedown", 2)));

        Assert.Equal(["stop", "run", "stop"], [enter, letter, press]);
        Assert.Equal(["key:Enter", "key:a", "down"], ran);
    }

    [Fact(DisplayName = "port: on Server a chip's consumer onkeydown runs from its own handle's report")]
    [Trait("Requirement", "CMB-KEY-10")]
    public async Task On_server_a_chips_consumer_onkeydown_runs_from_its_handles_report()
    {
        List<string> ran = [];
        IRenderedComponent<ComboboxHarness> cut = Render(
            new() { ["Multiple"] = true, ["DefaultValues"] = (IReadOnlyList<string>)s_values },
            chipAttributes: value => value != "apple" ? null : new Dictionary<string, object>
            {
                ["onkeydown"] = EventCallback.Factory.Create<KeyboardEventArgs>(this, args => ran.Add("key:" + args.Key)),
            });

        await cut.InvokeAsync(() => Assert.Single(ChipTwins()).OnChipEvent(ComboboxTestContext.Key("Enter")));

        Assert.Equal(["key:Enter"], ran);
    }

    private List<ComboboxTwin> ChipTwins()
    {
        List<ComboboxTwin> twins = [];
        foreach (JSRuntimeInvocation attach in test.Snap(test.Combobox, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains("\"part\":\"chip\"", StringComparison.Ordinal))
            {
                twins.Add(((DotNetObjectReference<ComboboxTwin>)attach.Arguments[2]!).Value);
            }
        }

        return twins;
    }

    // The list's highlight, as the composite module reports an arrow's.
    private Task HighlightAsync(IRenderedComponent<ComboboxHarness> cut, int index)
    {
        JSRuntimeInvocation list = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string options && options.Contains("\"virtual\":true", StringComparison.Ordinal));
        CompositeTwin twin = ((DotNetObjectReference<CompositeTwin>)list.Arguments[2]!).Value;
        string id = cut.FindAll("[role=option]")[index].Id!;
        return cut.InvokeAsync(() => twin.OnListHighlight($$"""{"index":{{index}},"itemId":"{{id}}","event":{{ComboboxTestContext.Key("ArrowDown")}},"revision":1000,"act":1}"""));
    }

    // The page's answer to a highlight C# asks the list for stays out until the handler is completed: a round trip on Server.
    private JSRuntimeInvocationHandler HoldHighlightClear() =>
        test.CompositeHandle.SetupVoid("update", invocation => invocation.Arguments[0] is string json && json.Contains("\"highlight\":{\"revision\":", StringComparison.Ordinal));

    private Task RemoveAsync(IRenderedComponent<ComboboxHarness> cut, string by, int index)
    {
        ComboboxTwin twin = by switch
        {
            "Backspace" => test.TwinOf(ComboboxTwin.InputPart),
            "press" => RemoveTwins()[index],
            _ => test.TwinOf(ComboboxTwin.ChipsPart),
        };
        string chip = cut.FindAll("[data-testid^=chip-]")[index].Id!;
        string request = by switch
        {
            "Backspace" => $$"""{"event":{{ComboboxTestContext.Key("Backspace")}}}""",
            "press" => $$"""{"event":{{ComboboxTestContext.Click}}}""",
            "Delete" => $$"""{"chipId":"{{chip}}","event":{{ComboboxTestContext.Key("Delete")}}}""",
            _ => $$"""{"chipId":"{{chip}}","event":{{ComboboxTestContext.Key("Delete")}},"place":{{index}}}""",
        };
        return cut.InvokeAsync(() => twin.OnRemove(request));
    }

    private Task ReportOrderAsync(IRenderedComponent<ComboboxHarness> cut, params string[] ids)
    {
        JSRuntimeInvocation attach = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string json && json.Contains("\"registrationOnly\":true", StringComparison.Ordinal));
        CompositeTwin twin = ((DotNetObjectReference<CompositeTwin>)attach.Arguments[2]!).Value;
        string payload = "{\"ids\":[" + string.Join(',', ids.Select(id => "\"" + id + "\"")) + "]}";
        return cut.InvokeAsync(() => twin.OnItemsChange(payload));
    }

    private string ChipsOptions() => Options("chips").Last();

    private List<string> RemoveOptions() => Options("chip-remove");

    private List<string> Options(string part)
    {
        string marker = "\"part\":\"" + part + "\"";
        List<string> options = [];
        foreach (JSRuntimeInvocation attach in test.Snap(test.Combobox, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains(marker, StringComparison.Ordinal))
            {
                options.Add(json);
            }
        }

        foreach (JSRuntimeInvocation update in test.Snap(test.ComboboxHandle, "update"))
        {
            if (update.Arguments[0] is string json && json.Contains(marker, StringComparison.Ordinal))
            {
                options.Add(json);
            }
        }

        return options;
    }

    private List<ComboboxTwin> RemoveTwins()
    {
        List<ComboboxTwin> twins = [];
        foreach (JSRuntimeInvocation attach in test.Snap(test.Combobox, "attach"))
        {
            if (attach.Arguments[1] is string json && json.Contains("\"part\":\"chip-remove\"", StringComparison.Ordinal))
            {
                twins.Add(((DotNetObjectReference<ComboboxTwin>)attach.Arguments[2]!).Value);
            }
        }

        return twins;
    }

    private IRenderedComponent<ComboboxHarness> Render(Dictionary<string, object?> root, IReadOnlyList<string>? chips = null, Func<string, IReadOnlyDictionary<string, object>?>? chipAttributes = null, bool followsSelection = false, EventCallback<MouseEventArgs>? removeClick = null)
    {
        void Extra(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxChips>(0);
            builder.AddComponentParameter(1, "data-testid", "chips");
            builder.AddComponentParameter(2, "ChildContent", followsSelection
                ? inner =>
                {
                    inner.OpenComponent<ComboboxValue<string>>(0);
                    inner.AddComponentParameter(1, nameof(ComboboxValue<>.ValuesContent), (RenderFragment<IReadOnlyList<string>>)ChipsOf);
                    inner.CloseComponent();
                }
                : ChipsOf(chips ?? s_values));
            builder.CloseComponent();
        }

        RenderFragment ChipsOf(IReadOnlyList<string> values) => inner =>
        {
            foreach (string value in values)
            {
                inner.OpenComponent<ComboboxChip>(0);
                inner.SetKey(value);
                inner.AddComponentParameter(1, "data-testid", "chip-" + value);
                if (chipAttributes?.Invoke(value) is { } attributes)
                {
                    inner.AddMultipleAttributes(1, attributes);
                }

                inner.AddComponentParameter(2, "ChildContent", (RenderFragment)(chip =>
                {
                    chip.AddContent(0, value);
                    chip.OpenComponent<ComboboxChipRemove>(1);
                    chip.AddComponentParameter(2, "data-testid", "remove-" + value);
                    if (removeClick is { } handler)
                    {
                        chip.AddComponentParameter(3, "onclick", handler);
                    }

                    chip.CloseComponent();
                }));
                inner.CloseComponent();
            }
        };

        return test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, root).Add(x => x.Extra, (RenderFragment)Extra));
    }

    // An application's own chip: Blazor renders it again only for another name.
    private sealed class NamedChip : ComponentBase
    {
        [Parameter]
        public string Name { get; set; } = "";

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenComponent<ComboboxChip>(0);
            builder.AddComponentParameter(1, "data-testid", "chip-" + Name);
            builder.AddComponentParameter(2, "ChildContent", (RenderFragment)(chip =>
            {
                chip.AddContent(0, Name);
                chip.OpenComponent<ComboboxChipRemove>(1);
                chip.CloseComponent();
            }));
            builder.CloseComponent();
        }
    }

    // A JS runtime for one title: the held module's import stays pending until Release; every other import resolves at once.
    // Each handle records the options it receives. A test fake: nothing here calls JavaScript, so BL0016 does not apply.
    // The modules' calls can arrive off the renderer's thread while the title polls, so every write and every read of the
    // records below takes the one gate, and each read returns a copy (CI run 42997538015: "Collection was modified").
#pragma warning disable BL0016
    private sealed class HeldModuleRuntime(string heldPath) : IJSRuntime
    {
        // Completed inline by Release, inside the renderer's dispatcher.
        private readonly TaskCompletionSource<IJSObjectReference> held = new();

        private readonly Lock gate = new();

        private readonly List<FakeHandle> handles = [];

        private readonly List<object> twins = [];

        public void Release() => held.SetResult(new FakeModule(this));

        public object[] Twins()
        {
            lock (gate)
            {
                return [.. twins];
            }
        }

        public string? AttachedOptionsOrNull(object twin)
        {
            lock (gate)
            {
                return handles.FirstOrDefault(handle => ReferenceEquals(handle.Twin, twin))?.Options[0];
            }
        }

        public string[] ChipsOptions()
        {
            lock (gate)
            {
                return [.. handles.Where(handle => handle.Options[0].Contains("\"part\":\"chips\"", StringComparison.Ordinal)).SelectMany(handle => handle.Options)];
            }
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier, args);

        private ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
        {
            if (identifier == "import" && args is [string path, ..])
            {
                return path == heldPath
                    ? new ValueTask<TValue>((Task<TValue>)(object)held.Task)
                    : ValueTask.FromResult((TValue)(object)new FakeModule(this));
            }

            return ValueTask.FromResult(default(TValue)!);
        }

        private sealed class FakeModule(HeldModuleRuntime runtime) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier, args);

            private ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
            {
                if (identifier == "attach" && args is [_, string options, DotNetObjectReference<CompositeTwin> composite, ..])
                {
                    return Attach<TValue>(options, composite.Value);
                }

                if (identifier == "attach" && args is [_, string json, ..])
                {
                    return Attach<TValue>(json, null);
                }

                return ValueTask.FromResult(default(TValue)!);
            }

            private ValueTask<TValue> Attach<TValue>(string options, object? twin)
            {
                FakeHandle handle = new(runtime, twin, options);
                lock (runtime.gate)
                {
                    runtime.handles.Add(handle);
                    if (twin is not null)
                    {
                        runtime.twins.Add(twin);
                    }
                }

                return ValueTask.FromResult((TValue)(object)handle);
            }
        }

        private sealed class FakeHandle(HeldModuleRuntime runtime, object? twin, string options) : IJSObjectReference
        {
            public object? Twin { get; } = twin;

            // Read and written only under the runtime's gate.
            public List<string> Options { get; } = [options];

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier, args);

            private ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
            {
                if (identifier == "update" && args is [string json, ..])
                {
                    lock (runtime.gate)
                    {
                        Options.Add(json);
                    }
                }

                return ValueTask.FromResult(default(TValue)!);
            }
        }
    }
#pragma warning restore BL0016
}
