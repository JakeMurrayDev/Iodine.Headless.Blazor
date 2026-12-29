using System.Reflection;
using Bunit;
using Bunit.Rendering;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Popup;

/// <summary>A close the application keeps mounted (<see cref="OpenChangeEventDetails.PreventUnmountOnClose"/>) in every family that has one.</summary>
public sealed class RetainedClosePartsTests
{
    private static readonly string[] s_transitioned = ["Popup", "Backdrop", "Viewport"];

    // ADR 04 Amendments 2026-12-30, "the parts beside the popup hear of a close the application keeps". Each part has a transitions handle of its own,
    // which hides its element once a close is over: one that does not know of the opt-out goes ahead of the popup.
    [Theory(DisplayName = "port: every part of a popup with a transition of its own hears of a close the application keeps, and of its end")]
    [Trait("Requirement", "TRN-ANI-23")]
    [InlineData("AlertDialog", 3)]
    [InlineData("Autocomplete", 2)]
    [InlineData("Combobox", 2)]
    [InlineData("ContextMenu", 2)]
    [InlineData("Dialog", 3)]
    [InlineData("Drawer", 3)]
    [InlineData("Menu", 2)]
    [InlineData("NavigationMenu", 2)]
    [InlineData("Popover", 2)]
    [InlineData("PreviewCard", 2)]
    [InlineData("Select", 2)]
    [InlineData("Tooltip", 1)]
    public async Task Every_part_hears_of_a_close_the_application_keeps(string family, int parts)
    {
        await using BunitContext context = new();
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        context.Services.AddIodineHeadlessBlazor();
        context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        string[] atTheCall = [];
        void Keep(ChangeEventDetails details)
        {
            ((OpenChangeEventDetails)details).PreventUnmountOnClose();
            atTheCall = Announced(true);
        }

        Dictionary<string, object> root = family is "NavigationMenu"
            ? new(StringComparer.Ordinal)
            {
                ["DefaultValue"] = "a",
                ["OnValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string?>>(this, args => Keep(args.Details)),
            }
            : new(StringComparer.Ordinal)
            {
                ["DefaultOpen"] = true,
                ["OnOpenChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args => Keep(args.Details)),
            };
        IRenderedComponent<RemovableTree> cut = context.Render<RemovableTree>(p => p.Add(x => x.Family, family).Add(x => x.Root, root));

        // No render follows an attach, so it is looked for until every part has sent its own.
        string[] elements = [];
        for (int poll = 0; poll < 200 && elements.Length < parts; poll++)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
            elements = await cut.InvokeAsync(Attached);
        }

        Assert.Equal(parts, elements.Length);

        ComponentBase instance = cut.FindComponents<ComponentBase>().First(component => component.Instance.GetType().Name.StartsWith(family + "Root", StringComparison.Ordinal)).Instance;
        Assert.Empty(Announced(true));
        await CallAsync("CloseAsync");
        Assert.Equal(elements, Announced(true));

        // At the call, ahead of any render the callback makes; a NavigationMenu's store records the opt-out once the callback has returned.
        Assert.Equal(family is "NavigationMenu" ? [] : elements, atTheCall);
        Assert.Empty(Announced(false));

        await CallAsync("Unmount");
        Assert.Equal(elements, Announced(false));

        Task CallAsync(string method) => cut.InvokeAsync(() => instance.GetType().GetMethod(method, BindingFlags.Instance | BindingFlags.Public)!.Invoke(instance, null) as Task ?? Task.CompletedTask);

        string[] Attached() =>
        [
            .. s_transitioned.Select(part => cut.FindComponents<ComponentBase>().FirstOrDefault(component => component.Instance.GetType().Name == family + part)?.Instance)
                .Select(static part => (part?.GetType().GetProperty("Element")?.GetValue(part) as ElementReference?)?.Id)
                .OfType<string>()
                .Where(id => context.JSInterop.Invocations.Any(call => call.Identifier is "attach" && call.Arguments is [ElementReference element, string options, ..] && element.Id == id && options.Contains("\"suppressEndingStyle\"", StringComparison.Ordinal)))
                .Order(StringComparer.Ordinal),
        ];

        string[] Announced(bool retain) =>
        [
            .. context.JSInterop.Invocations.Where(call => call.Identifier is "retainExit" && (bool)call.Arguments[1]! == retain)
                .Select(static call => ((ElementReference)call.Arguments[0]!).Id)
                .Order(StringComparer.Ordinal),
        ];
    }
}
