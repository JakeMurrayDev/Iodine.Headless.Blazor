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
#pragma warning restore BL0016

    private static IRenderedComponent<ComboboxHarness> RenderOpen(ComboboxTestContext context)
    {
        void TypeButton(RenderTreeBuilder builder)
        {
            builder.OpenElement(0, "button");
            builder.AddAttribute(1, "data-testid", "type");
            builder.AddAttribute(2, "onclick", EventCallback.Factory.Create<ChangeEventArgs>(context, e => context.TwinOf(ComboboxTwin.InputPart).OnInputChange((string)e.Value!)));
            builder.CloseElement();
        }

        return context.Context.Render<ComboboxHarness>(p => p
            .Add(x => x.Extra, (RenderFragment)TypeButton)
            .Add(x => x.RootParameters, new Dictionary<string, object?>
            {
                ["Items"] = new[] { "Bern", "Lima", "Lisbon", "Elis" },
                ["DefaultOpen"] = true,
                ["AutoHighlight"] = true,
            }));
    }

    // Inside an event handler, which renders once it returned: the parts' after-render then comes when the store knows the typed
    // change, as on Server, where it waits for the browser.
    private static Task TypeAsync(IRenderedComponent<ComboboxHarness> cut, string text, int seq)
    {
        string json = $$"""{"text":"{{text}}","typed":true,"composing":false,"seq":{{seq}},"event":{{ComboboxTestContext.InputEvent}}}""";
        return cut.Find("[data-testid=type]").TriggerEventAsync("onclick", new ChangeEventArgs { Value = json });
    }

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
