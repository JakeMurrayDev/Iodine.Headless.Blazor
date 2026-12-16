using Bunit;
using Microsoft.Extensions.DependencyInjection;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: FLT-FOC-10's close type for a popup whose open state the page binds (the release-readiness work of 2026-12-17). The
/// page's <c>@bind-Open</c> closes the root inside the request, before the request's own write, so what the request records
/// has to come with it. Drawer stands for Dialog and Alert Dialog, whose store and popup it shares.
/// </summary>
public sealed class BoundCloseTests : BunitContext
{
    private static readonly EventSnapshot s_escape = new() { Kind = EventKind.KeyboardEvent, Type = "keydown", Key = "Escape" };

    public BoundCloseTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    [Theory(DisplayName = "port: a popup whose open state the page binds calls FinalFocusResolver once for each close, with what closed it")]
    [Trait("Requirement", "FLT-FOC-10")]
    [InlineData("popover")]
    [InlineData("menu")]
    [InlineData("drawer")]
    [InlineData("select", Traits = ["Coverage", "release-readiness"])]
    [InlineData("combobox")]
    public async Task A_bound_close_tells_the_resolver_what_closed_it(string family)
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, family));
        Assert.Empty(cut.Instance.Calls);

        await RequestAsync(cut, family, open: false, EventReason.EscapeKey, s_escape);
        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Keyboard], cut.Instance.Calls));

        await RequestAsync(cut, family, open: true, EventReason.TriggerPress, Press("mouse"));
        await RequestAsync(cut, family, open: false, EventReason.OutsidePress, Press("touch"));

        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Keyboard, InteractionType.Touch], cut.Instance.Calls));
    }

    [Theory(DisplayName = "port: a popup the page itself closes calls FinalFocusResolver once for each close, with no interaction type")]
    [Trait("Requirement", "FLT-FOC-10")]
    [InlineData("popover")]
    [InlineData("menu")]
    [InlineData("drawer")]
    [InlineData("select")]
    [InlineData("combobox")]
    public async Task A_close_of_the_page_asks_the_resolver_too(string family)
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, family));

        await cut.InvokeAsync(() => cut.Instance.SetOpen(false));
        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Unknown], cut.Instance.Calls));

        // What closed it before is forgotten at the next open, whoever opens it.
        await cut.InvokeAsync(() => cut.Instance.SetOpen(true));
        await RequestAsync(cut, family, open: false, EventReason.EscapeKey, s_escape);
        await cut.InvokeAsync(() => cut.Instance.SetOpen(true));
        await cut.InvokeAsync(() => cut.Instance.SetOpen(false));
        await RequestAsync(cut, family, open: true, EventReason.TriggerPress, Press("mouse"));
        await cut.InvokeAsync(() => cut.Instance.SetOpen(false));

        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Unknown, InteractionType.Keyboard, InteractionType.Unknown, InteractionType.Unknown], cut.Instance.Calls));
    }

    [Theory(DisplayName = "port: a popup the page closes some time after the request tells FinalFocusResolver what the request was")]
    [Trait("Requirement", "FLT-FOC-10")]
    [InlineData("popover", Traits = ["Coverage", "release-readiness"])]
    [InlineData("menu", Traits = ["Coverage", "release-readiness"])]
    [InlineData("drawer", Traits = ["Coverage", "release-readiness"])]
    [InlineData("select", Traits = ["Coverage", "release-readiness"])]
    [InlineData("combobox")]
    public async Task A_late_close_keeps_the_request(string family)
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, family).Add(x => x.Holds, true));

        await RequestAsync(cut, family, open: false, EventReason.EscapeKey, s_escape);
        Assert.Empty(cut.Instance.Calls);
        await cut.InvokeAsync(() => cut.Instance.SetOpen(false));

        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Keyboard], cut.Instance.Calls));
    }

    // TRN-ANI-28 reads the record as it was before the change. Read again after the bound write, a closed popover that another
    // trigger opens looks like an open one that moves there.
    [Fact(DisplayName = "port: a bound popover that another trigger opens again from the keyboard opens at once, as an unbound one")]
    [Trait("Requirement", "FLT-FOC-10")]
    public async Task A_bound_open_is_recorded_once()
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, "popover"));
        PopoverStore<NoPayload> store = cut.FindComponent<PopoverRoot<NoPayload>>().Instance.Store;
        await cut.InvokeAsync(() => store.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.EscapeKey, s_escape)));

        EventSnapshot enter = new() { Kind = EventKind.PointerEvent, Type = "click", PointerType = "", Detail = 0 };
        foreach (string trigger in new[] { "first", "second" })
        {
            await cut.InvokeAsync(() => store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.TriggerPress, enter) { Trigger = new EventTrigger(trigger, null) }));
            Assert.Equal(PopoverInstantType.Click, store.State.InstantType);
            await cut.InvokeAsync(() => store.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.EscapeKey, s_escape)));
        }
    }

    // MNU-STA-05 (MenuRoot.tsx:381-402): the guard returns before the reason is recorded, while the page and the focus manager have
    // heard of the close.
    [Fact(DisplayName = "port: a touch close the menu's guard declines records no reason when the page closes the menu")]
    [Trait("Requirement", "MNU-STA-05")]
    public async Task A_declined_touch_close_records_nothing()
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, "menu"));
        MenuStore<NoPayload> store = cut.FindComponent<MenuRoot<NoPayload>>().Instance.Store;
        await cut.InvokeAsync(() => store.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.EscapeKey, s_escape)));
        await cut.InvokeAsync(() => store.RequestOpenAsync(true, MenuSubmenuTouchGuardClockTests.FocusOpen()));

        await cut.InvokeAsync(() => store.RequestOpenAsync(false, MenuSubmenuTouchGuardClockTests.TouchClick()));

        Assert.False(store.IsOpen);
        Assert.Equal(EventReason.TriggerFocus, store.State.OpenChangeReason);
        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Keyboard, InteractionType.Touch], cut.Instance.Calls));
    }

    private static EventSnapshot Press(string pointerType) => new() { Kind = EventKind.PointerEvent, Type = "pointerdown", PointerType = pointerType, Detail = 1 };

    private static Task RequestAsync(IRenderedComponent<BoundCloseHost> cut, string family, bool open, EventReason reason, EventSnapshot cause)
    {
        OpenChangeEventDetails details = new(reason, cause);
        return cut.InvokeAsync(() => family switch
        {
            "popover" => cut.FindComponent<PopoverRoot<NoPayload>>().Instance.Store.RequestOpenAsync(open, details),
            "menu" => cut.FindComponent<MenuRoot<NoPayload>>().Instance.Store.RequestOpenAsync(open, details),
            "drawer" => cut.FindComponent<DrawerRoot<NoPayload>>().Instance.Store.RequestOpenAsync(open, details),
            "select" => cut.FindComponent<SelectRoot<string>>().Instance.Store.RequestOpenAsync(open, details),
            _ => cut.FindComponent<ComboboxRoot<string>>().Instance.Store.RequestOpenAsync(open, details),
        });
    }
}
