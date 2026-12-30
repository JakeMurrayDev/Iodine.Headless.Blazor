using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: <c>MenuItem.test.tsx</c>'s titles over <see cref="MenuItemHost"/> (MNU-STR-07, EDGE-03, API-34, API-35, API-39,
/// PTR-15, EVT-15). A press is the item's C# <c>onclick</c>; the closing titles read the root's recorded change.
/// </summary>
public sealed class MenuItemTests : BunitContext
{
    public MenuItemTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    [Fact(DisplayName = "throws when rendered outside Menu.Root")]
    [Trait("Requirement", "MNU-STR-07")]
    [Trait("Requirement", "MNU-EDGE-03")]
    public void Throws_when_rendered_outside_the_root()
    {
        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => Render<MenuItemHost>(p => p.Add(x => x.Outside, true)));

        Assert.Equal("Iodine: The `MenuRoot` context is missing. Menu parts must be placed within `<MenuRoot>`.", error.Message);
    }

    [Fact(DisplayName = "calls the onClick handler when clicked")]
    [Trait("Requirement", "MNU-API-39")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Requirement", "MNU-EVT-15")]
    public void Calls_the_onclick_handler_when_clicked()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>();

        Item(cut).Click();

        Assert.Equal(1, cut.Instance.Clicks);
    }

    [Fact(DisplayName = "does not close the menu when onClick prevents Base UI handler")]
    [Trait("Requirement", "MNU-API-39")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Requirement", "MNU-EVT-15")]
    public void Does_not_close_the_menu_when_onclick_prevents_the_part_handler()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.PreventOnClick, true));

        Item(cut).Click();

        Assert.Equal(1, cut.Instance.Clicks);
        Assert.Empty(cut.Instance.OpenChanges);
        Assert.Equal("true", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
    }

    [Fact(DisplayName = "allows onMouseDown to call preventBaseUIHandler")]
    [Trait("Requirement", "MNU-API-39")]
    [Trait("Requirement", "MNU-EVT-15")]
    public void Allows_onmousedown_to_call_prevent_part_handler()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.PreventOnMouseDown, true));

        Exception? error = Record.Exception(() => Item(cut).MouseDown());

        Assert.Null(error);
    }

    [Fact(DisplayName = "closes the menu when the item is clicked by default")]
    [Trait("Requirement", "MNU-API-34")]
    [Trait("Requirement", "MNU-PTR-15")]
    public void Closes_the_menu_when_the_item_is_clicked_by_default()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>();

        Item(cut).Click();

        Assert.Equal(["False:ItemPress"], cut.Instance.OpenChanges);
        Assert.Equal("false", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
    }

    [Fact(DisplayName = "when `closeOnClick=false` does not close the menu when the item is clicked")]
    [Trait("Requirement", "MNU-API-34")]
    [Trait("Requirement", "MNU-PTR-15")]
    public void Does_not_close_the_menu_with_close_on_click_false()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.CloseOnClick, false));

        Item(cut).Click();

        Assert.Empty(cut.Instance.OpenChanges);
        Assert.Equal("true", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
    }

    [Fact(DisplayName = "can be focused but not interacted with when disabled")]
    [Trait("Requirement", "MNU-API-35")]
    public void Can_be_focused_but_not_interacted_with_when_disabled()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.Disabled, true));
        IElement item = Item(cut);

        // Focusable when disabled: no `disabled` attribute, `aria-disabled` instead (the focus itself is the L4 title's).
        Assert.False(item.HasAttribute("disabled"));
        Assert.Equal("true", item.GetAttribute("aria-disabled"));

        item.KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs { Key = "Enter" });
        // Issue 87: a disabled item declines the consumer's keyup and adds no keyup of its own, so none reaches C#.
        Assert.False(item.HasAttribute("blazor:onkeyup"));
        item.Click();

        Assert.Equal((0, 0, 0), (cut.Instance.KeyDowns, cut.Instance.KeyUps, cut.Instance.Clicks));
        Assert.Empty(cut.Instance.OpenChanges);
    }

    // MNU-PTR-15, MNU-DIS-07 (useMenuItemCommonProps.ts:103; MenuPositioner.tsx:261): Base UI closes the tree inside the
    // click and the closed Positioner is inert, so no later click reaches an item. On Server a second click the browser
    // already sent reaches the still-mounted item after C#'s close (the Menu audit's F1, 2026-12-01).
    [Fact(DisplayName = "port: a click on an item of a menu an earlier click closed runs neither the consumer's handler nor a second close")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Requirement", "MNU-DIS-07")]
    public void A_click_after_the_close_is_ignored()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>();

        Item(cut).Click(new MouseEventArgs { Detail = 1 });
        Assert.Equal("false", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
        Item(cut).Click(new MouseEventArgs { Detail = 2 });

        Assert.Equal(1, cut.Instance.Clicks);
        Assert.Equal(["False:ItemPress"], cut.Instance.OpenChanges);
    }

    // useMenuItemCommonProps.ts:100-106 with mergeProps: Base UI calls the consumer's onClick and closes the tree in the same
    // click, whether or not the handler returns a promise; only its synchronous part can veto (ADR 04 §3). A second click
    // then finds the menu closed. The review of 2026-12-01: the port had awaited the consumer's whole task before the close.
    [Fact(DisplayName = "port: an item whose consumer handler awaits closes the menu without waiting for it, and a second click finds it closed")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Requirement", "MNU-DIS-07")]
    public async Task An_awaiting_consumer_handler_does_not_hold_the_close()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.PendingClick, pending));

        // The click's own task ends with the handler's, as a plain button's does, so that its failure is the click's (ADR 05 Amendments
        // 2026-12-30). The menu does not wait for it.
        Task first = Item(cut).ClickAsync(new MouseEventArgs { Detail = 1 });
        cut.WaitForAssertion(() => Assert.Equal("false", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded")), TimeSpan.FromSeconds(5));
        Assert.False(pending.Task.IsCompleted);
        Assert.Equal(["False:ItemPress"], cut.Instance.OpenChanges);

        await Item(cut).ClickAsync(new MouseEventArgs { Detail = 2 });
        Assert.False(pending.Task.IsCompleted);
        await cut.InvokeAsync(pending.SetResult);
        await first;

        Assert.Equal(1, cut.Instance.Clicks);
        Assert.Equal(["False:ItemPress"], cut.Instance.OpenChanges);
    }

    // A consumer handler that never completes (a dialog left open) must not hold the tree: another item's press runs at once,
    // as it does in Base UI, where nothing awaits the first handler.
    [Fact(DisplayName = "port: an awaiting consumer handler of one item does not hold another item's activation")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Coverage", "review-2026-12-01-menu-activation")]
    public async Task An_awaiting_consumer_handler_does_not_hold_another_item()
    {
        TaskCompletionSource never = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p
            .Add(x => x.PendingClick, never)
            .Add(x => x.CloseOnClick, false)
            .Add(x => x.WithSecond, true)
            .Add(x => x.SecondCloseOnClick, false));

        _ = Item(cut).ClickAsync(new MouseEventArgs { Detail = 1 });
        Task second = cut.Find("#second").ClickAsync(new MouseEventArgs { Detail = 1 });

        Assert.Same(second, await Task.WhenAny(second, Task.Delay(TimeSpan.FromSeconds(2), Xunit.TestContext.Current.CancellationToken)));
        Assert.Equal((1, 1), (cut.Instance.Clicks, cut.Instance.SecondClicks));
    }

    // Base UI's disabled item ignores the click (useButton's handler returns at once); a click the port queued behind an earlier
    // activation is judged when it runs, so an item disabled meanwhile does not activate.
    // Since the audit branches were combined (2026-12-01): ADR 05 Amendments 2026-12-01 (the infrastructure audit) commits a
    // popup request without waiting for the rest of the Root's OnOpenChange, so an awaiting OnOpenChange no longer holds the
    // tree's earlier activation (the next title). The title holds the tree's activation chain itself, as an earlier
    // activation whose part work awaits would.
    [Fact(DisplayName = "port: an item disabled while its click waits for an earlier activation does not activate")]
    [Trait("Requirement", "MNU-PTR-15")]
    [Trait("Requirement", "MNU-API-35")]
    public async Task An_item_disabled_while_queued_does_not_activate()
    {
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p.Add(x => x.WithSecond, true));
        MenuRootContext tree = cut.FindComponent<CascadingValue<MenuRootContext>>().Instance.Value!;
        TaskCompletionSource earlier = new(TaskCreationOptions.RunContinuationsAsynchronously);
        await cut.InvokeAsync(() => { tree.ItemActivation = earlier.Task; });

        Task second = cut.Find("#second").ClickAsync(new MouseEventArgs { Detail = 1 });
        Assert.False(second.IsCompleted);
        cut.Render(p => p.Add(x => x.SecondDisabled, true));
        await cut.InvokeAsync(earlier.SetResult);
        await second;

        Assert.Equal("true", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
        Assert.Empty(cut.Instance.OpenChanges);
        Assert.Equal(0, cut.Instance.SecondClicks);
    }

    // ADR 05 Amendments 2026-12-01 with the Menu audit's F1 (combined 2026-12-01): the Root's OnOpenChange is read after its
    // synchronous part, which cancels the first item's close here, and its awaiting rest holds neither the tree nor the next
    // item, as Base UI's synchronous close holds nothing; the second item, enabled when clicked, activates at once.
    [Fact(DisplayName = "port: a Root's OnOpenChange that awaits holds neither the tree nor the next item's activation")]
    [Trait("Coverage", "integration-2026-12-01-menu-activation")]
    [Trait("Requirement", "MNU-PTR-15")]
    public async Task An_awaiting_open_change_does_not_hold_the_next_activation()
    {
        TaskCompletionSource pendingChange = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<MenuItemHost> cut = Render<MenuItemHost>(p => p
            .Add(x => x.WithSecond, true)
            .Add(x => x.CancelClose, true)
            .Add(x => x.PendingOpenChange, pendingChange));

        Task first = Item(cut).ClickAsync(new MouseEventArgs { Detail = 1 });
        Task second = cut.Find("#second").ClickAsync(new MouseEventArgs { Detail = 1 });
        cut.Render(p => p.Add(x => x.SecondDisabled, true));
        await cut.InvokeAsync(pendingChange.SetResult);
        await Task.WhenAll(first, second);

        Assert.Equal("true", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));
        Assert.Equal(["False:ItemPress", "False:ItemPress"], cut.Instance.OpenChanges);
        Assert.Equal((1, 1), (cut.Instance.Clicks, cut.Instance.SecondClicks));
    }

    private static IElement Item(IRenderedComponent<MenuItemHost> cut) => cut.Find("#item");
}
