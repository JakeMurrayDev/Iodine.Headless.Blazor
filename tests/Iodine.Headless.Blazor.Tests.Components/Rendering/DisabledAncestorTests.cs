using System.Text.Json.Nodes;
using AngleSharp.Dom;
using Bunit;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// ADR 16 rules 8 and 11: an item derives its <c>aria-disabled</c> and the registration the keyboard module reads from its
/// root's disabled state, which changes without a parameter set of the item when a consumer's own component stands between.
/// The item's subscription renders it then, and both must follow.
/// </summary>
public sealed class DisabledAncestorTests : BunitContext
{
    private readonly RecordingRuntime runtime = new();

    public DisabledAncestorTests()
    {
        Services.AddSingleton<IJSRuntime>(runtime);
        Services.AddIodineHeadlessBlazor();
        Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
    }

    [Theory(DisplayName = "port: an ancestor's disabled state reaches the items of an open popup inside a component Blazor does not render again")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("Select", "[role=option]", 2)]
    [InlineData("Combobox", "[role=option]", 3)]
    [InlineData("Autocomplete", "[role=option]", 3)]
    [InlineData("Combobox with the app's own items", "[role=option]", 2)]
    public void An_ancestors_disabled_state_reaches_the_items(string family, string items, int buttons)
    {
        IRenderedComponent<DisabledAncestorConsumer> cut = Render<DisabledAncestorConsumer>(p => p.Add(x => x.Family, family));
        Assert.All(cut.FindAll(items), item => Assert.Null(item.GetAttribute("aria-disabled")));
        Assert.Equal([false, false], Registered(cut.FindAll(items)));

        // Combobox and Autocomplete have a third item, a cell in a row.
        Assert.Equal(Enumerable.Repeat(false, buttons), DisabledButtons());

        cut.Render(p => p.Add(x => x.Disabled, true));
        Assert.All(cut.FindAll(items), item => Assert.Equal("true", item.GetAttribute("aria-disabled")));
        Assert.Equal([true, true], Registered(cut.FindAll(items)));
        Assert.Equal(Enumerable.Repeat(true, buttons), DisabledButtons());

        cut.Render(p => p.Add(x => x.Disabled, false));
        Assert.All(cut.FindAll(items), item => Assert.Null(item.GetAttribute("aria-disabled")));
        Assert.Equal([false, false], Registered(cut.FindAll(items)));
        Assert.Equal(Enumerable.Repeat(false, buttons), DisabledButtons());
    }

    [Fact(DisplayName = "port: a menubar's disabled state reaches a menu's trigger inside a component Blazor does not render again")]
    [Trait("Requirement", "ADR16-11")]
    public void A_menubars_disabled_state_reaches_the_trigger()
    {
        IRenderedComponent<DisabledAncestorConsumer> cut = Render<DisabledAncestorConsumer>(p => p.Add(x => x.Family, "Menu"));
        Assert.Equal([false], Registered(cut.FindAll("button[aria-haspopup=menu]")));

        cut.Render(p => p.Add(x => x.Disabled, true));

        // A trigger renders for the bar's values after the bar's notification ended.
        cut.WaitForAssertion(() => Assert.True(IsDisabled(cut.Find("button[aria-haspopup=menu]"))));
        cut.WaitForAssertion(() => Assert.Equal([true], Registered(cut.FindAll("button[aria-haspopup=menu]"))));
    }

    [Theory(DisplayName = "port: a control that mounted in a disabled field or menubar is usable once that is enabled, inside a component Blazor does not render again")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("Select", "button")]
    [InlineData("Combobox", "input")]
    [InlineData("Autocomplete", "input")]
    [InlineData("Menu", "button[aria-haspopup=menu]", Traits = ["Coverage", "release-readiness"])]
    [InlineData("Checkbox", "[role=checkbox]", Traits = ["Coverage", "release-readiness"])]
    [InlineData("Switch", "[role=switch]", Traits = ["Coverage", "release-readiness"])]
    [InlineData("NumberField", "input", Traits = ["Coverage", "release-readiness"])]
    [InlineData("OtpField", "input", Traits = ["Coverage", "release-readiness"])]
    [InlineData("Slider", "input", Traits = ["Coverage", "release-readiness"])]
    [InlineData("RadioGroup", "[role=radio]", Traits = ["Coverage", "release-readiness"])]
    [InlineData("CheckboxGroup", "[role=checkbox]", Traits = ["Coverage", "release-readiness"])]
    public void A_control_mounted_disabled_is_usable_once_enabled(string family, string control)
    {
        IRenderedComponent<DisabledAncestorConsumer> cut = Render<DisabledAncestorConsumer>(p => p.Add(x => x.Family, family).Add(x => x.Disabled, true));
        cut.WaitForAssertion(() => Assert.True(IsDisabled(cut.Find(control))));

        cut.Render(p => p.Add(x => x.Disabled, false));

        cut.WaitForAssertion(() => Assert.False(IsDisabled(cut.Find(control)), cut.Find(control).OuterHtml));
    }

    private static bool IsDisabled(IElement element) =>
        element.HasAttribute("disabled") || element.HasAttribute("data-disabled") || string.Equals(element.GetAttribute("aria-disabled"), "true", StringComparison.Ordinal);

    // Whether the press behavior of each item is disabled.
    private IEnumerable<bool> DisabledButtons() =>
        runtime.Behaviors.Options("button.js").Select(static options => JsonNode.Parse(options)!).Where(static options => options["composite"]!.GetValue<bool>() && !options["native"]!.GetValue<bool>()).Select(static options => options["disabled"]!.GetValue<bool>());

    // Whether the keyboard module holds each element as a disabled item.
    private bool[] Registered(IReadOnlyList<IElement> elements)
    {
        Dictionary<string, bool> items = new(StringComparer.Ordinal);
        foreach (string options in runtime.Behaviors.Options("composite.js"))
        {
            foreach (JsonNode? item in JsonNode.Parse(options)!["items"]?.AsArray() ?? [])
            {
                items[(string)item!["id"]!] = (bool?)item["disabled"] ?? false;
            }
        }

        return [.. elements.Select(element => items[element.Id!])];
    }
}
