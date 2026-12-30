using Bunit;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Floating;

/// <summary>The script of a page's first popup that gives the focus back: a person can press Close as soon as the popup shows.</summary>
public sealed class FocusManagerImportTests
{
    // ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came": the import waited for the portal's move, so the
    // manager came a round trip after the page showed the popup and knew its Close.
    [Theory(DisplayName = "port: the script of a popup's focus manager is asked for with the popup, not once its portal has moved")]
    [Trait("Requirement", "FLT-FOC-07")]
    [InlineData("AlertDialog")]
    [InlineData("Combobox")]
    [InlineData("Dialog")]
    [InlineData("Drawer")]
    [InlineData("Menu")]
    [InlineData("Popover")]
    [InlineData("Select")]
    public async Task The_focus_managers_script_is_asked_for_with_the_popup(string family)
    {
        await using BunitContext context = new();
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        HeldAttachRuntime runtime = new(context.JSInterop.JSRuntime, "portal.js", dispatcher: () => context.Renderer.Dispatcher);
        context.Services.AddSingleton<IJSRuntime>(runtime);
        context.Services.AddIodineHeadlessBlazor();
        context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));

        context.Render<RemovableTree>(parameters => parameters
            .Add(tree => tree.Family, family)
            .Add(tree => tree.Root, new Dictionary<string, object>(StringComparer.Ordinal) { ["DefaultOpen"] = true }));

        Assert.Contains(runtime.Imports, static path => path.EndsWith("/portal.js", StringComparison.Ordinal));
        Assert.Single(runtime.Imports, static path => path.EndsWith("/focus-manager.js", StringComparison.Ordinal));
    }
}
