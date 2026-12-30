using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// The Combobox audit's F6 follow-up and its independent review (ADR 04 Amendments 2026-12-02): the input's acknowledgement of a
// typed report that changed the filtered items waits until the mounted lists have rendered them (ComboboxStore's
// ItemsRenderPending), so the keys the input's handle replays at the acknowledgement meet the query's items. The review asked
// that every mounted list count, that a list registering twice count once, and that the wait be bounded, so a list that
// never renders the items cannot stall the held keys and a controlled write.
/// <summary>The store's wait for the lists' render of a typed report's items, at L2.</summary>
public sealed class AutocompleteItemsRenderTests : IDisposable
{
    private readonly ComboboxTestContext test = AutocompleteTesting.CreateContext();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: a typed change of the filtered items waits for every mounted list's render, and a list registered twice counts once")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task A_typed_change_of_the_filtered_items_waits_for_every_mounted_lists_render()
    {
        IRenderedComponent<AutocompleteStoreHost> cut = test.Context.Render<AutocompleteStoreHost>();
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        object first = new();
        object second = new();
        store.RegisterListPart(first);
        store.RegisterListPart(first);
        store.RegisterListPart(second);
        int rendered = 0;
        store.ItemsRendered += () => rendered++;

        // `l` leaves alpha alone of alpha and beta.
        await cut.InvokeAsync(() => store.HandleInputChangeAsync("l", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1));
        int revision = store.State.MembershipRevision;
        bool pendingAtFirst = store.ItemsRenderPending;
        store.NoteListRendered(first, revision);
        bool pendingAtSecond = store.ItemsRenderPending;
        store.NoteListRendered(second, revision);

        Assert.Equal((true, true, false, 1), (pendingAtFirst, pendingAtSecond, store.ItemsRenderPending, rendered));
    }

    // The review of issues 541, 544 and 545 (2026-12-21): a typed text that opens the popup again once its list has unmounted
    // renders the input before the Portal's content, so the acknowledgement went with no list registered, ahead of the list the
    // open mounts. On Server the keys held behind an emptied text that closed the list ran there: l, Backspace, l and Enter
    // submitted the form, where WebAssembly chooses Oslo.
    [Fact(DisplayName = "port: a typed change that opens the popup again after its list unmounted waits for the list the open mounts")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task A_typed_change_that_opens_the_popup_again_after_its_list_unmounted_waits_for_the_list_the_open_mounts()
    {
        IRenderedComponent<AutocompleteStoreHost> cut = test.Context.Render<AutocompleteStoreHost>();
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        object earlier = new();
        store.RegisterListPart(earlier);
        store.UnregisterListPart(earlier);
        int rendered = 0;
        store.ItemsRendered += () => rendered++;

        await cut.InvokeAsync(() => store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.InputChange, EventSnapshot.CreatePlaceholder())));
        await cut.InvokeAsync(() => store.HandleInputChangeAsync("l", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1));
        bool pendingWithoutList = store.ItemsRenderPending;
        object mounted = new();
        store.RegisterListPart(mounted);
        bool pendingRegistered = store.ItemsRenderPending;
        store.NoteListRendered(mounted, store.State.MembershipRevision);

        Assert.Equal((true, true, false, 1), (pendingWithoutList, pendingRegistered, store.ItemsRenderPending, rendered));
    }

    [Fact(DisplayName = "port: the wait for a list that never renders a typed change's items ends at the input's bound of one second")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task The_wait_for_a_list_that_never_renders_ends_at_the_inputs_bound()
    {
        Microsoft.Extensions.Time.Testing.FakeTimeProvider clock = new();
        using ComboboxTestContext clocked = new();
        clocked.Context.Services.AddSingleton<TimeProvider>(clock);
        clocked.Context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        IRenderedComponent<AutocompleteStoreHost> cut = clocked.Context.Render<AutocompleteStoreHost>();
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        store.RegisterListPart(new object());
        int rendered = 0;
        store.ItemsRendered += () => rendered++;

        await cut.InvokeAsync(() => store.HandleInputChangeAsync("l", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1));
        bool pending = store.ItemsRenderPending;
        clock.Advance(TimeSpan.FromMilliseconds(999));
        int beforeBound = rendered;
        clock.Advance(TimeSpan.FromMilliseconds(1));
        cut.WaitForState(() => rendered == 1);

        Assert.Equal((true, 0, false), (pending, beforeBound, store.ItemsRenderPending));
    }

    // The review of the release-readiness work (2026-12-17): the acknowledgement runs the keys typed behind the text, and it
    // reached the page ahead of the items the query brought back, so Enter after a Backspace took the first item of the old query.
    [Fact(DisplayName = "port: on Server the list sends a typed change's items before the input's acknowledgement")]
    [Trait("Requirement", "CMB-KEY-02")]
    [Trait("Requirement", "CMB-KEY-03")]
    public async Task The_list_sends_a_typed_changes_items_before_the_acknowledgement()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderOpen(test);
        await TypeAsync(cut, "lis", seq: 1);
        await TypeAsync(cut, "li", seq: 2);

        Assert.Equal(["2 items", "ack 1", "3 items", "ack 2"], Sent(test));
    }

    // The review of the fix above: a kept-mounted list has its items before the typed text opens it, so the highlight came a round
    // trip after the popup, and an Enter pressed between them chose nothing.
    [Fact(DisplayName = "port: a typed text that opens a kept-mounted list without changing its items highlights the first one with the open")]
    [Trait("Requirement", "CMB-KEY-03")]
    public async Task A_typed_text_that_opens_a_kept_mounted_list_highlights_the_first_item_with_the_open()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(test, open: false, keepMounted: true, "alpha", "alpine", "beta");
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        (bool Open, int? Active) atOnce = default;

        await ActAsync(cut, async () =>
        {
            await store.HandleInputChangeAsync("a", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1);
            atOnce = (store.State.Lifecycle.Open, store.State.ActiveIndex);
        });

        Assert.Equal((true, (int?)0), atOnce);
    }

    // Issue 541 (AriaCombobox.tsx:1104-1113, 1123-1189): Base UI highlights a typed query's first item in that change's commit, and a
    // text emptied after it keeps the place. On Server the emptied text reached C# before the boundary that asks the list for the
    // query's highlight, took that request over, and the list was never asked: a key after the Backspace started from no item.
    [Fact(DisplayName = "port: a text emptied before the boundary of the query before it has the list highlight that query's first item")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task A_text_emptied_before_the_boundary_of_the_query_has_the_list_highlight_its_first_item()
    {
        IRenderedComponent<ComboboxHarness> cut = RenderOpen(test);
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        List<string> before = test.HighlightRequests();

        await ActAsync(cut, async () =>
        {
            await store.HandleInputChangeAsync("l", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1);
            await store.HandleInputChangeAsync(string.Empty, typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 2);
        });
        await cut.InvokeAsync(store.AtBatchBoundaryAsync);
        List<string> requests = test.HighlightRequests();

        Assert.Equal((0, true), (before.Count, store.State.Lifecycle.Open));
        Assert.Contains(requests, request => request.StartsWith("\"highlight\":{\"index\":0,", StringComparison.Ordinal));
    }

    // The review of issues 541, 544 and 545 (2026-12-21): the same for an emptied text that closes the popup, where the root does
    // not open on an input press (ComboboxInput.tsx:296-306). Base UI keeps the index through the close, so an arrow during its
    // exit opens the list on the query's first item, which Enter chooses; on Server the list opened on no item, and Enter
    // submitted the form.
    [Fact(DisplayName = "port: a text emptied before the boundary of the query that opened the popup closes it on that query's first place")]
    [Trait("Requirement", "CMB-KEY-02")]
    public async Task A_text_emptied_before_the_boundary_of_the_query_that_opened_the_popup_closes_it_on_its_first_place()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(test, open: false, openOnInputClick: false);
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        (bool Open, int? Active) closed = default;

        await ActAsync(cut, async () =>
        {
            await store.HandleInputChangeAsync("l", typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1);
            await store.HandleInputChangeAsync(string.Empty, typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 2);
            closed = (store.State.Lifecycle.Open, store.State.ActiveIndex);
        });

        Assert.Equal((false, (int?)0), closed);
    }

    // AriaCombobox.tsx:1028-1035 (closeQueryReleased), found by the same review: Enter chose Lisbon, and an arrow opened the list again
    // before the close had ended. The list started from the item at Lisbon's place in the filtered list.
    [Fact(DisplayName = "port: an open that interrupts the close of a filtered list starts from the selected item's place in the whole list")]
    [Trait("Requirement", "CMB-STA-25")]
    public async Task An_open_that_interrupts_the_close_starts_from_the_selected_items_place_in_the_whole_list()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(test, open: true);
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        await TypeAsync(cut, "lis", seq: 1);
        cut.Find("[data-testid=item-Lisbon]").Click();
        int? whileClosing = store.State.SelectedIndex;
        bool stillMounted = cut.FindAll("[data-testid=popup]").Count == 1;

        await ActAsync(cut, () => store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.ListNavigation, EventSnapshot.CreatePlaceholder())));

        Assert.Equal(("Lisbon", true, 0, 2), (store.State.InputValue, stillMounted, whileClosing, store.State.SelectedIndex));
        Assert.Contains("\"selectedIndex\":2", test.LastListNavigationOptions(), StringComparison.Ordinal);
    }

    // AriaCombobox.tsx:994-1040, found by the fourth review of the lost messages, 2026-12-17: on Server an arrow key reached C# behind
    // the Backspace that deleted the chosen text, before the boundary of that change. The list opened on the deleted item, and Enter
    // chose it again.
    [Fact(DisplayName = "port: an open that comes right behind the cleared text starts from no item")]
    [Trait("Requirement", "CMB-STA-25")]
    public async Task An_open_that_comes_right_behind_the_cleared_text_starts_from_no_item()
    {
        IRenderedComponent<ComboboxHarness> cut = Render(test, open: true);
        ComboboxStore<string> store = cut.Instance.Root!.Store;
        cut.Find("[data-testid=item-Lisbon]").Click();
        await cut.InvokeAsync(store.AtBatchBoundaryAsync);
        int? chosen = store.State.SelectedIndex;
        (bool Open, int? Selected) atOnce = default;

        await ActAsync(cut, async () =>
        {
            await store.HandleInputChangeAsync(string.Empty, typed: true, composing: false, EventSnapshot.CreatePlaceholder(), seq: 1);
            await store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.ListNavigation, EventSnapshot.CreatePlaceholder()));
            atOnce = (store.State.Lifecycle.Open, store.State.SelectedIndex);
        });

        Assert.Equal(((int?)2, true, (int?)null), (chosen, atOnce.Open, atOnce.Selected));
        Assert.DoesNotContain("\"selectedIndex\":2", test.LastListNavigationOptions(), StringComparison.Ordinal);
    }

    // The held runtime is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016
    [Fact(DisplayName = "port: on Server a typed change's items that come while the list attaches reach it before the input's acknowledgement")]
    [Trait("Requirement", "CMB-KEY-02")]
    [Trait("Requirement", "CMB-KEY-03")]
    public async Task Items_that_come_while_the_list_attaches_reach_it_before_the_acknowledgement()
    {
        using ComboboxTestContext held = new();
        HeldAttachRuntime runtime = new(held.Context.JSInterop.JSRuntime, "composite.js", dispatcher: () => held.Context.Renderer.Dispatcher);
        held.Context.Services.AddSingleton<IJSRuntime>(runtime);
        held.Context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        IRenderedComponent<ComboboxHarness> cut = RenderOpen(held);
        await runtime.WaitForHeldAttachAsync(options => options.Contains("\"items\":[{", StringComparison.Ordinal));
        await TypeAsync(cut, "lis", seq: 1);
        string[] whileHeld = Sent(held);

        runtime.Release();
        bool acknowledged = await HeldAttachRuntime.SentUpdateAsync(
            held.Context.Renderer.Dispatcher,
            held.ComboboxHandle,
            options => options.Contains("\"inputAck\":1", StringComparison.Ordinal));

        Assert.True(acknowledged);
        Assert.Empty(whileHeld);
        Assert.Equal(["2 items", "ack 1"], Sent(held));
    }

    // ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script": the input reports the text typed before its script as it attaches,
    // ahead of the attach's answer. The text committed meanwhile was never acknowledged, so an Enter behind it waited for good.
    [Fact(DisplayName = "port: a text the input reports as it attaches is acknowledged once it has, behind the items the text filters")]
    [Trait("Requirement", "CMB-KEY-02")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    public async Task A_text_reported_during_the_attach_is_acknowledged()
    {
        using ComboboxTestContext held = new();
        HeldAttachRuntime runtime = new(held.Context.JSInterop.JSRuntime, "combobox.js", dispatcher: () => held.Context.Renderer.Dispatcher, holdAnswer: true);
        held.Context.Services.AddSingleton<IJSRuntime>(runtime);
        held.Context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        IRenderedComponent<ComboboxHarness> cut = RenderOpen(held);
        await runtime.WaitForHeldAttachAsync(options => options.Contains("\"part\":\"input\"", StringComparison.Ordinal));
        await TypeAsync(cut, "lis", seq: 1);

        runtime.Release();
        bool acknowledged = await HeldAttachRuntime.SentUpdateAsync(
            held.Context.Renderer.Dispatcher,
            held.ComboboxHandle,
            options => options.Contains("\"inputAck\":1", StringComparison.Ordinal) && options.Contains("\"value\":\"lis\"", StringComparison.Ordinal));

        Assert.True(acknowledged);
        Assert.Equal(["2 items", "ack 1"], Sent(held));
    }
#pragma warning restore BL0016

    private static IRenderedComponent<ComboboxHarness> RenderOpen(ComboboxTestContext context) => Render(context, open: true);

    private static IRenderedComponent<ComboboxHarness> Render(ComboboxTestContext context, bool open, bool keepMounted = false, params string[] items) =>
        Render(context, open, openOnInputClick: true, keepMounted, items);

    private static IRenderedComponent<ComboboxHarness> Render(ComboboxTestContext context, bool open, bool openOnInputClick, bool keepMounted = false, params string[] items)
    {
        Task Act(ChangeEventArgs e)
        {
            if (e.Value is Func<Task> act)
            {
                return act();
            }

            context.TwinOf(ComboboxTwin.InputPart).OnInputChange((string)e.Value!);
            return Task.CompletedTask;
        }

        void Button(RenderTreeBuilder builder)
        {
            builder.OpenElement(0, "button");
            builder.AddAttribute(1, "data-testid", "act");
            builder.AddAttribute(2, "onclick", EventCallback.Factory.Create<ChangeEventArgs>(context, Act));
            builder.CloseElement();
        }

        return context.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.Extra, (RenderFragment)Button)
            .Add(x => x.KeepMounted, keepMounted)
            .Add(x => x.RootParameters, new Dictionary<string, object?>
            {
                ["Items"] = items.Length != 0 ? items : ["Bern", "Lima", "Lisbon", "Elis"],
                ["DefaultOpen"] = open,
                ["AutoHighlight"] = true,
                ["OpenOnInputClick"] = openOnInputClick,
            }));
    }

    // Inside an event handler, which renders once it returned: the parts' after-render then comes when the store knows the typed
    // change, as on Server, where it waits for the browser.
    private static Task TypeAsync(IRenderedComponent<ComboboxHarness> cut, string text, int seq)
    {
        string json = $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{seq}},"event":{{ComboboxTestContext.InputEvent}}}""";
        return cut.Find("[data-testid=act]").TriggerEventAsync("onclick", new ChangeEventArgs { Value = json });
    }

    private static Task ActAsync(IRenderedComponent<ComboboxHarness> cut, Func<Task> act) =>
        cut.Find("[data-testid=act]").TriggerEventAsync("onclick", new ChangeEventArgs { Value = act });

    // The updates that carried the list's items or a new acknowledgement, in the order the page gets them.
    private static string[] Sent(ComboboxTestContext context)
    {
        List<string> sent = [];
        foreach (JSRuntimeInvocation call in context.AllInvocations())
        {
            if (call.Identifier != "update" || call.Arguments is not [string json, ..])
            {
                continue;
            }

            using JsonDocument options = JsonDocument.Parse(json);
            if (options.RootElement.TryGetProperty("items", out JsonElement items) && items.ValueKind == JsonValueKind.Array)
            {
                sent.Add($"{items.GetArrayLength()} items");
            }
            else if (options.RootElement.TryGetProperty("inputAck", out JsonElement ack) && ack.ValueKind == JsonValueKind.Number)
            {
                string text = $"ack {ack.GetInt32()}";
                if (!sent.Contains(text))
                {
                    sent.Add(text);
                }
            }
        }

        return [.. sent];
    }
}
