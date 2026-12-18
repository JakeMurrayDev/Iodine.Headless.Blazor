using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: the filter query's reset when a filterable menu closes (MNU-EVT-18, API-58; M5 track 12), over
/// <see cref="MenuFilterInputHost"/>.
/// </summary>
public sealed class MenuFilterCloseTests : BunitContext
{
    private readonly BunitJSModuleInterop module;
    private readonly BunitJSModuleInterop handle;

    public MenuFilterCloseTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        module = JSInterop.SetupModule("./_content/Iodine.Headless.Blazor/js/menu-filter.js");
        handle = module.SetupModule("attach", _ => true);
        handle.SetupVoid("update", _ => true).SetVoidResult();
    }

    [Fact(DisplayName = "reports popup-close when a controlled close discards the query")]
    [Trait("Requirement", "MNU-EVT-18")]
    [Trait("Requirement", "MNU-API-58")]
    public void Reports_popup_close()
    {
        List<(string Value, EventReason Reason)> requests = [];
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, "ren")
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => requests.Add((args.Value, args.Details.Reason))));

        cut.Render(p => p.Add(x => x.Open, false));

        cut.WaitForAssertion(() => Assert.Equal([("", EventReason.PopupClose)], requests));
    }

    [Fact(DisplayName = "port: a reopened menu starts from an empty query")]
    [Trait("Requirement", "MNU-EVT-18")]
    public void A_reopened_menu_starts_empty()
    {
        List<EventReason> requests = [];
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, "ren")
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => requests.Add(args.Details.Reason)));

        // The reset runs once the close has committed; a person reopens after it.
        cut.Render(p => p.Add(x => x.Open, false));
        cut.WaitForAssertion(() => Assert.Equal([EventReason.PopupClose], requests));
        cut.Render(p => p.Add(x => x.Open, true));

        // The input's rendered value is its first render's; the module writes the reset from the handle's update.
        cut.WaitForAssertion(() =>
        {
            string update = LastUpdate();
            Assert.Contains("\"open\":true", update, StringComparison.Ordinal);
            Assert.Contains("\"value\":\"\"", update, StringComparison.Ordinal);
        });
    }

    [Fact(DisplayName = "keeps the query when the popup-close reset is canceled")]
    [Trait("Requirement", "MNU-EVT-18")]
    [Trait("Requirement", "MNU-API-58")]
    public void Keeps_the_query_when_the_reset_is_canceled()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, "ren")
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) =>
            {
                if (args.Details.Reason == EventReason.PopupClose)
                {
                    args.Details.Cancel();
                }
            }));

        cut.Render(p => p.Add(x => x.Open, false));
        cut.Render(p => p.Add(x => x.Open, true));

        cut.WaitForAssertion(() => Assert.Contains("\"open\":true", LastUpdate(), StringComparison.Ordinal));
        Assert.Contains("\"value\":\"ren\"", LastUpdate(), StringComparison.Ordinal);
        Assert.Contains("\"valueRevision\":0", LastUpdate(), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: with the popup kept mounted, the reset is written to the input when the menu reopens")]
    [Trait("Requirement", "MNU-EVT-18")]
    public void A_kept_mounted_input_is_cleared_on_reopen()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, "ren")
            .Add(x => x.KeepMounted, true));

        cut.Render(p => p.Add(x => x.Open, false));
        cut.WaitForAssertion(() => Assert.Contains("\"open\":false", LastUpdate(), StringComparison.Ordinal));
        Assert.Contains("\"value\":\"ren\"", LastUpdate(), StringComparison.Ordinal);

        cut.Render(p => p.Add(x => x.Open, true));

        cut.WaitForAssertion(() =>
        {
            string update = LastUpdate();
            Assert.Contains("\"open\":true", update, StringComparison.Ordinal);
            Assert.Contains("\"value\":\"\"", update, StringComparison.Ordinal);
            Assert.Contains("\"valueRevision\":1", update, StringComparison.Ordinal);
        });
    }

    // MNU-ANI-09 and FOC-14, their notes of 2026-12-17: an update sent after the render reaches a Server page a round trip
    // after the popup was drawn, and the keys typed until then meet an input with the old open state.
    [Theory(DisplayName = "port: the input hears of a change of the open state with the commit, before the popup is drawn")]
    [Trait("Requirement", "MNU-ANI-09")]
    [Trait("Requirement", "MNU-FOC-14")]
    [InlineData(false)]
    [InlineData(true)]
    public void The_input_hears_of_the_open_state_with_the_commit(bool opens)
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.Open, !opens)
            .Add(x => x.KeepMounted, true));
        cut.WaitForAssertion(() => Assert.Single(module.Invocations["attach"], i => ((string)i.Arguments[1]!).Contains("\"part\":\"input\"", StringComparison.Ordinal)));
        string drawn = opens ? "data-open" : "data-closed";
        Assert.False(cut.Find("[role=dialog]").HasAttribute(drawn));
        List<bool> drawnAtUpdate = [];
        handle.SetupVoid("update", invocation =>
        {
            string json = (string)invocation.Arguments[0]!;
            if (json.Contains("\"part\":\"input\"", StringComparison.Ordinal) && json.Contains(opens ? "\"open\":true" : "\"open\":false", StringComparison.Ordinal))
            {
                drawnAtUpdate.Add(cut.Find("[role=dialog]").HasAttribute(drawn));
            }

            return true;
        }).SetVoidResult();

        cut.Render(p => p.Add(x => x.Open, opens));

        cut.WaitForAssertion(() => Assert.True(cut.Find("[role=dialog]").HasAttribute(drawn)));
        Assert.NotEmpty(drawnAtUpdate);
        Assert.False(drawnAtUpdate[0]);
    }

    // MNU-STA-21, its note of 2026-12-17: on Server an edit typed before the close reached the browser arrives after the close.
    [Theory(DisplayName = "port: drops an edit that arrives after the menu closed, and the input shows the closing query again")]
    [Trait("Requirement", "MNU-STA-21")]
    [Trait("Requirement", "MNU-ANI-09")]
    [InlineData("", "n", "input-change")]
    [InlineData("ren", "rena", "input-change")]
    [InlineData("ren", "", "input-clear")]
    public async Task Drops_an_edit_that_arrives_after_the_close(string query, string edit, string reason)
    {
        List<(string Value, EventReason Reason)> requests = [];
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, query)
            .Add(x => x.KeepMounted, true)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => requests.Add((args.Value, args.Details.Reason))));
        MenuFilterTwin twin = ((DotNetObjectReference<MenuFilterTwin>)module.Invocations["attach"].Last(i => ((string)i.Arguments[1]!).Contains("\"part\":\"input\"", StringComparison.Ordinal)).Arguments[2]!).Value;
        (string, EventReason)[] reset = query.Length == 0 ? [] : [("", EventReason.PopupClose)];
        cut.Render(p => p.Add(x => x.Open, false));
        cut.WaitForAssertion(() => Assert.Equal(reset, requests));

        await cut.InvokeAsync(() => twin.OnValueChange($$"""{"value":"{{edit}}","reason":"{{reason}}","event":null,"seq":1}"""));

        Assert.Equal(reset, requests);

        // The kept input shows the edit, so the closing query is written back.
        cut.WaitForAssertion(() =>
        {
            string update = LastUpdate();
            Assert.Contains($"\"value\":\"{query}\"", update, StringComparison.Ordinal);
            Assert.Contains("\"valueRevision\":1", update, StringComparison.Ordinal);
            Assert.Contains("\"inputAck\":1", update, StringComparison.Ordinal);
        });

        cut.Render(p => p.Add(x => x.Open, true));
        cut.WaitForAssertion(() =>
        {
            string update = LastUpdate();
            Assert.Contains("\"open\":true", update, StringComparison.Ordinal);
            Assert.Contains("\"value\":\"\"", update, StringComparison.Ordinal);
        });
        Assert.Equal(reset, requests);
    }

    // MNU-EVT-18's note of 2026-12-17: Base UI's effect sees the closed menu and the new query together; here the close
    // commits inside the request, ahead of the query.
    [Theory(DisplayName = "port: a menu that OnValueChange closes opens again unfiltered")]
    [Trait("Requirement", "MNU-EVT-18")]
    [InlineData("", "n")]
    [InlineData("ren", "rena", Traits = ["Coverage", "release-readiness"])]
    public async Task A_menu_its_own_query_closes_is_reset(string query, string edit)
    {
        List<(string Value, EventReason Reason)> requests = [];
        IRenderedComponent<MenuFilterInputHost> cut = null!;
        cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, query)
            .Add(x => x.KeepMounted, true)
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) =>
            {
                requests.Add((args.Value, args.Details.Reason));
                cut.Render(p => p.Add(x => x.Open, false));
            }));
        MenuFilterTwin twin = ((DotNetObjectReference<MenuFilterTwin>)module.Invocations["attach"].Last(i => ((string)i.Arguments[1]!).Contains("\"part\":\"input\"", StringComparison.Ordinal)).Arguments[2]!).Value;

        await cut.InvokeAsync(() => twin.OnValueChange($$"""{"value":"{{edit}}","reason":"input-change","event":null,"seq":1}"""));
        cut.WaitForAssertion(() => Assert.Equal([(edit, EventReason.InputChange), ("", EventReason.PopupClose)], requests));

        cut.Render(p => p.Add(x => x.Open, true));
        cut.WaitForAssertion(() =>
        {
            string update = LastUpdate();
            Assert.Contains("\"open\":true", update, StringComparison.Ordinal);
            Assert.Contains("\"value\":\"\"", update, StringComparison.Ordinal);
        });
    }

    private string LastUpdate() =>
        (string)handle.Invocations["update"].Last(i => ((string)i.Arguments[0]!).Contains("\"part\":\"input\"", StringComparison.Ordinal)).Arguments[0]!;
}
