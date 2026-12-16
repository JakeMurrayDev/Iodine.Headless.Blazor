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
    [InlineData("select")]
    public async Task A_bound_close_tells_the_resolver_what_closed_it(string family)
    {
        IRenderedComponent<BoundCloseHost> cut = Render<BoundCloseHost>(p => p.Add(x => x.Family, family));
        Assert.Empty(cut.Instance.Calls);

        await RequestAsync(cut, family, open: false, EventReason.EscapeKey, new EventSnapshot { Kind = EventKind.KeyboardEvent, Type = "keydown", Key = "Escape" });
        cut.WaitForAssertion(() => Assert.Equal([InteractionType.Keyboard], cut.Instance.Calls));

        await RequestAsync(cut, family, open: true, EventReason.TriggerPress, Press("mouse"));
        await RequestAsync(cut, family, open: false, EventReason.OutsidePress, Press("touch"));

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
            _ => cut.FindComponent<SelectRoot<string>>().Instance.Store.RequestOpenAsync(open, details),
        });
    }
}
