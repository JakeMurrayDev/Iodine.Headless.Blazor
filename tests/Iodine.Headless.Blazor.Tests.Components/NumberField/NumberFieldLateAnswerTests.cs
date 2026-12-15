using System.Globalization;
using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// The wait for an update is a test helper, not interop.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A number field whose answers reach the page late (the release-readiness work of 2026-12-16, scenario findings 5, 7 and 8):
/// an edit made on a text that a step has replaced since is made again on C#'s own text, and the text typed before the
/// module attached is kept.
/// </summary>
public sealed class NumberFieldLateAnswerTests : IDisposable
{
    private readonly NumberFieldTestContext test = new();
    private readonly List<(double? Value, EventReason Reason)> changes = [];
    private readonly List<double?> commits = [];

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: an edit made before a step's answer is made on the stepped text")]
    [InlineData("3", 0, 0, "163", 163)]
    [InlineData("3", 1, 0, "136", 136)]
    [InlineData("3", null, 0, "316", 316)]
    [InlineData("", 0, 1, "1", 1)]
    [InlineData("8", 0, null, "8", 8)]
    [InlineData("", 0, null, "", null)]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task An_edit_made_before_a_steps_answer_is_made_on_the_stepped_text(string insert, int? tail, int? removed, string text, int? value)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(15);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, "15", insert, tail, removed);

        Assert.Equal(text, test.Text);
        Assert.Equal([(16, EventReason.Keyboard), (value, insert.Length == 0 && value is null ? EventReason.InputClear : EventReason.InputChange)], changes);
    }

    [Theory(DisplayName = "port: the step can come from a key, a stepper, the wheel or a scrub")]
    [InlineData("key")]
    [InlineData("stepper")]
    [InlineData("wheel")]
    [InlineData("scrub")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_step_can_come_from_a_key_a_stepper_the_wheel_or_a_scrub(string step)
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await (step switch
        {
            "key" => test.KeyAsync(cut, "ArrowUp"),
            "stepper" => test.ClickAsync(cut, cut.FindComponent<NumberFieldIncrement>().Instance),
            "wheel" => test.WheelAsync(cut, 1),
            _ => ScrubAsync(cut),
        });
        await test.EditAsync(cut, "5", "3");

        Assert.Equal("63", test.Text);
        Assert.Equal((63, EventReason.InputChange), changes[^1]);
    }

    [Fact(DisplayName = "port: a paste made before a step's answer is spliced into the stepped text")]
    [Trait("Requirement", "NUM-EVT-16")]
    public async Task A_paste_made_before_a_steps_answer_is_spliced_into_the_stepped_text()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, "5", "34", paste: true);

        Assert.Equal("634", test.Text);
        Assert.Equal((634, EventReason.InputPaste), changes[^1]);
    }

    [Fact(DisplayName = "port: the edit is counted in the text the field's culture formats")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task The_edit_is_counted_in_the_text_the_fields_culture_formats()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(1234.5, CultureInfo.GetCultureInfo("de-DE"));

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, "1.234,5", "2");

        Assert.Equal("1.235,52", test.Text);
        Assert.Equal((1235.52, EventReason.InputChange), changes[^1]);
    }

    // The reports still name the text the page showed: what a module sent before this change, and what C# must not use.
    [Fact(DisplayName = "port: a step and a blur before the answer start from the text C# holds, not the one the page shows")]
    [Trait("Requirement", "NUM-KEY-12")]
    [Trait("Requirement", "NUM-EVT-06")]
    public async Task A_step_and_a_blur_before_the_answer_start_from_the_text_CSharp_holds()
    {
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        await test.KeyAsync(cut, "ArrowUp");
        await test.EditAsync(cut, "5", "3");
        await test.KeyAsync(cut, "ArrowUp", text: "53");
        await test.EditAsync(cut, "53", "2");
        await test.BlurAsync(cut, "532", revision: 5);

        Assert.Equal([6, 63, 64, 642], changes.Select(change => change.Value));
        Assert.Equal([6, 64, 642], commits);
        Assert.Equal("642", test.Text);
    }

    [Fact(DisplayName = "port: text reported by the attach is not rendered over what the user types meanwhile")]
    [Trait("Requirement", "NUM-EVT-15")]
    public async Task Text_reported_by_the_attach_is_not_rendered_over_what_the_user_types_meanwhile()
    {
        EarlyReportRuntime<NumberFieldTwin> runtime = new(test.Context.JSInterop.JSRuntime, NumberFieldTestContext.NumberFieldModulePath, twin =>
            twin.OnInputChange("""{"text":"577","edit":{"before":"5","insert":"77","tail":0,"removed":0},"revision":1}"""));
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<NumberFieldRoot> cut = Render(5);

        Assert.Equal([(577, EventReason.InputChange)], changes);
        Assert.Equal("5", cut.Find("input[type=text]").GetAttribute("value"));

        await cut.InvokeAsync(runtime.Release);

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.NumberFieldHandle, options =>
            JsonDocument.Parse(options).RootElement is var sent && sent.TryGetProperty("value", out JsonElement value) && value.GetString() == "577" && sent.GetProperty("revision").GetInt32() == 1));
        Assert.Equal("5", cut.Find("input[type=text]").GetAttribute("value"));
    }

    private async Task ScrubAsync(IRenderedComponent<NumberFieldRoot> cut)
    {
        await test.ScrubStartAsync(cut);
        await test.ScrubStepAsync(cut, 1);
    }

    private IRenderedComponent<NumberFieldRoot> Render(double value, CultureInfo? culture = null) => test.Context.Render<NumberFieldRoot>(p => p
        .Add(x => x.DefaultValue, value)
        .Add(x => x.AllowWheelScrub, true)
        .Add(x => x.Culture, culture ?? CultureInfo.GetCultureInfo("en-US"))
        .Add(x => x.OnValueChange, (ValueChangeEventArgs<double?> e) => changes.Add((e.Value, e.Details.Reason)))
        .Add(x => x.OnValueCommitted, (ValueCommittedEventArgs<double?> e) => commits.Add(e.Value))
        .Add(x => x.ChildContent, (RenderFragment)(b =>
        {
            b.OpenComponent<NumberFieldScrubArea>(0);
            b.CloseComponent();
            b.OpenComponent<NumberFieldInput>(1);
            b.CloseComponent();
            b.OpenComponent<NumberFieldIncrement>(2);
            b.CloseComponent();
        })));
}

#pragma warning restore BL0016
