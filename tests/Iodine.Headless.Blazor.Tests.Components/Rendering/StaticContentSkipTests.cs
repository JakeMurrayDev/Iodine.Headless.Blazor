using System.Globalization;
using Bunit;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// ADR 16 Amendments 2026-12-12 (rule 11, chosen by the user the same day): a part, and the Dialog, Menu and Select roots,
/// skip the render their parent asks for when nothing else changed and their content is a compiler-cached lambda that
/// captures nothing. Such content can still read static data (a resource string after a culture change, a static store), so
/// the skip keeps its last render, where Blazor would render it again; the runtime switch
/// <c>Iodine.Headless.Blazor.SkipStaticContentRenders</c> set to <see langword="false"/> turns the skip off. The library
/// reads the switch once, so each title sets it and makes the library read it again, and the class runs alone.
/// </summary>
[Collection(StaticContentSkipCollection.Name)]
public sealed class StaticContentSkipTests : BunitContext
{
    private const string Switch = "Iodine.Headless.Blazor.SkipStaticContentRenders";

    private static readonly string[] s_parts = ["button", "dialog", "menu", "select"];

    public StaticContentSkipTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        Consumers.StaticContentConsumer.Label = "one";
    }

    [Fact(DisplayName = "port: with the static-content skip off, a part and the Dialog, Menu and Select roots render again content that reads static data when their parent renders")]
    [Trait("Requirement", "ADR16-11")]
    public void With_the_skip_off_parts_render_again_content_that_reads_static_data()
    {
        string[] texts = RenderWithSkip(enabled: false);

        Assert.Equal(s_parts.Select(part => $"{part}: two"), texts);
    }

    [Fact(DisplayName = "port: with the static-content skip on, the default, a part and the Dialog, Menu and Select roots keep content that captures nothing when their parent renders with nothing else changed")]
    [Trait("Requirement", "ADR16-11")]
    public void With_the_skip_on_parts_keep_content_that_captures_nothing()
    {
        string[] texts = RenderWithSkip(enabled: true);

        Assert.Equal(s_parts.Select(part => $"{part}: one"), texts);
    }

    [Theory(DisplayName = "port: with the static-content skip on, a part and the Dialog, Menu and Select roots render again content that captures nothing when the culture changed")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("de-DE", "en-US")]
    [InlineData("en-US", "de-DE")]
    public void With_the_skip_on_parts_render_again_content_after_a_culture_change(string culture, string uiCulture)
    {
        (CultureInfo Culture, CultureInfo UICulture) before = (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture);
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("en-US");
            string[] texts = RenderWithSkip(enabled: true, () => (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture) = (CultureInfo.GetCultureInfo(culture), CultureInfo.GetCultureInfo(uiCulture)));

            Assert.Equal(s_parts.Select(part => $"{part}: two"), texts);
        }
        finally
        {
            (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture) = before;
        }
    }

    // Renders the host, changes the static text its parts read and renders the host again with the switch as given; the
    // switch goes back on, as every other test has it, before the method returns.
    private string[] RenderWithSkip(bool enabled, Action? change = null)
    {
        AppContext.SetSwitch(Switch, enabled);
        PartRenderFragments.ResetSwitch();
        try
        {
            IRenderedComponent<Consumers.StaticContentConsumer> cut = Render<Consumers.StaticContentConsumer>();
            Assert.Equal(s_parts.Select(part => $"{part}: one"), Texts(cut));

            Consumers.StaticContentConsumer.Label = "two";
            change?.Invoke();
            cut.Render(p => p.Add(x => x.Revision, 1));

            return Texts(cut);
        }
        finally
        {
            AppContext.SetSwitch(Switch, true);
            PartRenderFragments.ResetSwitch();
        }
    }

    private static string[] Texts(IRenderedComponent<Consumers.StaticContentConsumer> cut) =>
        [.. s_parts.Select(part => $"{part}: {cut.Find($"[data-testid='{part}']").TextContent}")];
}
