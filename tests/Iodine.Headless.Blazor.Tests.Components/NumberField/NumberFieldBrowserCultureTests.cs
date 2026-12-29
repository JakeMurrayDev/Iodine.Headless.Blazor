using System.Globalization;
using System.Text.Json;
using Bunit;
using Microsoft.AspNetCore.Components;

// The namespace is the project's root: a namespace named after the family would hide the parts' types.
namespace Iodine.Headless.Blazor.Tests.Components;

// The audit's NUM F3 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)", shared-utilities.md
// §10 item 14): Base UI's `locale` left undefined is the browser's default locale on every render and on both modes
// (NUM-API-12), while CultureInfo.CurrentCulture is the circuit's on Server. A root with no Culture formats and parses
// under the browser's culture, which the scoped BrowserCulture service reads once from the `dom` module's readDefaultLocale;
// until it lands the root uses the current culture, and a text the user is typing when it lands stays as typed. The read
// goes through bUnit's module interop here, with the test's current culture (en-US) standing in for the server's; L4
// (number-field.input.spec.ts) runs it in a de-DE browser on both modes.
/// <summary>The number field's default culture: the browser's locale.</summary>
public sealed class NumberFieldBrowserCultureTests : IDisposable
{
    private const string DomModulePath = "./_content/Iodine.Headless.Blazor/js/dom.js";

    private static readonly CultureInfo s_enUs = CultureInfo.GetCultureInfo("en-US");

    private readonly NumberFieldTestContext test = new();
    private readonly CultureInfo previousCulture = CultureInfo.CurrentCulture;
    private readonly List<double?> changes = [];

    /// <inheritdoc />
    public void Dispose()
    {
        CultureInfo.CurrentCulture = previousCulture;
        test.Dispose();
    }

    [Fact(DisplayName = "port: a root with no Culture formats, steps and parses under the browser's locale once it is read, not under the server's culture")]
    [Trait("Requirement", "NUM-API-12")]
    [Trait("Requirement", "NUM-I18N-01")]
    [Trait("Requirement", "UTL-I18N-08")]
    public async Task A_root_with_no_culture_formats_and_parses_under_the_browsers_locale()
    {
        CultureInfo.CurrentCulture = s_enUs;
        var locale = test.Context.JSInterop.SetupModule(DomModulePath).Setup<string>("readDefaultLocale");
        IRenderedComponent<NumberFieldRoot> cut = Render(defaultValue: 1234.5);

        // Before the read lands (a prerender, and every render until the round trip ends) the current culture formats.
        Assert.Equal("1,234.5", test.Text);

        await cut.InvokeAsync(() => locale.SetResult("de-DE"));

        cut.WaitForAssertion(() => Assert.Equal("1.234,5", test.Text));
        Assert.Equal(",", Decimal(test));

        await test.KeyAsync(cut, "ArrowUp");
        Assert.Equal("1.235,5", test.Text);

        await test.ChangeAsync(cut, "2,5");
        await test.BlurAsync(cut, "2,5");
        Assert.Equal(2.5, changes[^1]);
        Assert.Equal("2,5", test.Text);
    }

    [Fact(DisplayName = "port: a text typed before the browser's locale arrives stays as typed, and its blur formats it under the locale")]
    [Trait("Requirement", "NUM-API-12")]
    [Trait("Requirement", "NUM-STA-06")]
    [Trait("Requirement", "UTL-I18N-08")]
    public async Task A_text_typed_before_the_locale_arrives_stays_as_typed()
    {
        CultureInfo.CurrentCulture = s_enUs;
        var locale = test.Context.JSInterop.SetupModule(DomModulePath).Setup<string>("readDefaultLocale");
        IRenderedComponent<NumberFieldRoot> cut = Render(defaultValue: null);
        await test.ChangeAsync(cut, "1234");
        Assert.Equal("1234", test.Text);

        await cut.InvokeAsync(() => locale.SetResult("de-DE"));

        // The culture landed (the input's options carry its decimal separator again), and the typed text was left alone.
        cut.WaitForAssertion(() => Assert.Equal(",", Decimal(test)));
        Assert.Equal("1234", test.Text);

        await test.BlurAsync(cut, "1234");
        Assert.Equal("1.234", test.Text);
    }

    [Fact(DisplayName = "port: a number typed over the whole text while the browser's locale is on its way replaces the text")]
    [Trait("Requirement", "NUM-API-12")]
    [Trait("Requirement", "NUM-EVT-15")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_number_typed_over_the_whole_text_while_the_locale_is_on_its_way_replaces_the_text()
    {
        CultureInfo.CurrentCulture = s_enUs;
        var locale = test.Context.JSInterop.SetupModule(DomModulePath).Setup<string>("readDefaultLocale");
        IRenderedComponent<NumberFieldRoot> cut = Render(defaultValue: 1234.5);

        await cut.InvokeAsync(() => locale.SetResult("de-DE"));
        cut.WaitForAssertion(() => Assert.Equal("1.234,5", test.Text));

        // The page still showed "1,234.5", all of it selected.
        await test.EditAsync(cut, new { insert = "9", start = 0, end = 7 }, text: "9");
        await test.EditAsync(cut, new { insert = "8", start = 1, end = 1 }, text: "98");

        Assert.Equal("98", test.Text);
        Assert.Equal([9, 98], changes);
    }

    // NUM-API-12, NUM-I18N-03: an explicit locale is never overridden. A guard of the behaviour as it stood: Culture was
    // always the one the root used.
    [Fact(DisplayName = "port: an explicit Culture is kept when the browser's locale is read")]
    [Trait("Coverage", "integration-2026-12-01-NUM-F3")]
    [Trait("Requirement", "NUM-API-12")]
    public async Task An_explicit_culture_is_kept_when_the_browsers_locale_is_read()
    {
        CultureInfo.CurrentCulture = s_enUs;
        test.Context.JSInterop.SetupModule(DomModulePath).Setup<string>("readDefaultLocale").SetResult("de-DE");
        IRenderedComponent<NumberFieldRoot> cut = Render(defaultValue: 1234.5, culture: s_enUs);

        await test.KeyAsync(cut, "ArrowUp");

        Assert.Equal("1,235.5", test.Text);
        Assert.Equal(".", Decimal(test));
    }

    // NUM-I18N-03: with no locale, Arabic-Indic digits make the parse Arabic whatever the default locale is. A guard of the
    // behaviour as it stood: the browser's culture must not take the place of the inference.
    [Fact(DisplayName = "port: with no Culture, Arabic-Indic digits typed under the browser's locale still parse as Arabic")]
    [Trait("Coverage", "integration-2026-12-01-NUM-F3")]
    [Trait("Requirement", "NUM-I18N-03")]
    public async Task Arabic_indic_digits_still_parse_as_arabic_under_the_browsers_locale()
    {
        CultureInfo.CurrentCulture = s_enUs;
        test.Context.JSInterop.SetupModule(DomModulePath).Setup<string>("readDefaultLocale").SetResult("de-DE");
        IRenderedComponent<NumberFieldRoot> cut = Render(defaultValue: null);

        await test.ChangeAsync(cut, "١٢٣٫٥");

        Assert.Equal(123.5, changes[^1]);
    }

    private static string Decimal(NumberFieldTestContext test) =>
        JsonDocument.Parse(test.NumberFieldOptions.Last(o => o.Contains("\"input\":", StringComparison.Ordinal))).RootElement.GetProperty("input").GetProperty("decimal").GetString()!;

    private IRenderedComponent<NumberFieldRoot> Render(double? defaultValue, CultureInfo? culture = null)
    {
        return test.Context.Render<NumberFieldRoot>(p =>
        {
            p.Add(x => x.DefaultValue, defaultValue);
            if (culture is not null)
            {
                p.Add(x => x.Culture, culture);
            }

            p.Add(x => x.OnValueChange, EventCallback.Factory.Create<ValueChangeEventArgs<double?>>(this, e => changes.Add(e.Value)));
            p.Add(x => x.ChildContent, (RenderFragment)(builder =>
            {
                builder.OpenComponent<NumberFieldInput>(0);
                builder.CloseComponent();
            }));
        });
    }
}
