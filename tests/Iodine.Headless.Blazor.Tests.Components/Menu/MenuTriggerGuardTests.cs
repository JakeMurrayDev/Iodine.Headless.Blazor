using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>L2: what the page hears of the focus guards beside a menu's trigger (<see cref="PopupTriggerOptions"/>).</summary>
public sealed class MenuTriggerGuardTests : BunitContext
{
    // ADR 04 Amendments 2026-12-29, "the guards of a popup that is open again".
    [Fact(DisplayName = "port: the options of a Menu's trigger tell the guards of a menu that opened again from the ones before")]
    [Trait("Requirement", "MNU-FOC-06")]
    public async Task The_options_tell_the_guards_of_a_menu_that_opened_again_from_the_ones_before()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        BunitJSModuleInterop popup = JSInterop.SetupModule("./_content/Iodine.Headless.Blazor/js/popup.js");
        BunitJSModuleInterop handle = popup.SetupModule("attach", _ => true);
        IRenderedComponent<MenuRoot<NoPayload>> cut = Render<MenuRoot<NoPayload>>(p => p
            .Add(x => x.DefaultOpen, true)
            .Add(x => x.ChildContent, (RenderFragment)Content));
        string trigger = cut.Find("button").Id!;
        string first = (string)popup.Invocations["attach"].Single(attach => IsTriggers(attach.Arguments[1])).Arguments[1]!;

        await RequestAsync(open: false);
        await RequestAsync(open: true);

        string again = (string)handle.Invocations["update"].Last(update => IsTriggers(update.Arguments[0])).Arguments[0]!;
        Assert.Contains("\"guards\":true", first, StringComparison.Ordinal);
        Assert.Contains("\"guards\":true", again, StringComparison.Ordinal);
        Assert.NotEqual(first, again);

        Task RequestAsync(bool open) => cut.InvokeAsync(() => cut.Instance.Store.RequestOpenAsync(open, new OpenChangeEventDetails(EventReason.TriggerPress) { Trigger = new EventTrigger(trigger, null) }));
    }

    private static bool IsTriggers(object? options) => options is string json && json.Contains("\"trigger\":", StringComparison.Ordinal);

    private static void Content(RenderTreeBuilder root)
    {
        root.OpenComponent<MenuTrigger<NoPayload>>(0);
        root.CloseComponent();
        root.OpenComponent<MenuPortal>(1);
        root.AddComponentParameter(2, nameof(MenuPortal.ChildContent), (RenderFragment)(portal =>
        {
            portal.OpenComponent<MenuPositioner>(0);
            portal.AddComponentParameter(1, nameof(MenuPositioner.ChildContent), (RenderFragment)(positioner =>
            {
                positioner.OpenComponent<MenuPopup>(0);
                positioner.CloseComponent();
            }));
            portal.CloseComponent();
        }));
        root.CloseComponent();
    }
}
