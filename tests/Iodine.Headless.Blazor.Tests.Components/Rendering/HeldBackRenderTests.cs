using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A controlled part whose consumer's render is held back (the scenario suite, 2026-12-15): Blazor Server queues the renders
/// components ask for while ten batches wait for the client's acknowledgement, so a binding has stored the new value and the
/// part has not received it yet (<see cref="BusyScreen{TValue}"/>).
/// </summary>
public sealed class HeldBackRenderTests : IDisposable
{
    private static readonly EventSnapshot s_input = new() { Kind = EventKind.InputEvent, Type = "input", Target = new EventTargetInfo { TagName = "INPUT" } };
    private static readonly EventSnapshot s_blur = new() { Kind = EventKind.FocusEvent, Type = "blur", Target = new EventTargetInfo { TagName = "INPUT" } };

    private readonly FieldTestContext host = new();
    private readonly SliderTestContext slider = new();
    private readonly NumberFieldTestContext number = new();
    private readonly List<object?> validated = [];

    /// <inheritdoc />
    public void Dispose()
    {
        host.Dispose();
        slider.Dispose();
        number.Dispose();
    }

    [Fact(DisplayName = "port: keeps the typed text when the consumer's render is held back")]
    [Trait("Requirement", "FLD-API-15")]
    public async Task Keeps_the_typed_text_when_the_consumers_render_is_held_back()
    {
        IRenderedComponent<BusyScreen<string?>> cut = RenderInput();
        FormTwin twin = host.Module.Control.Twin!;
        int before = host.UpdateOptions().Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "a", 1, s_input));
            twin.OnControlReport(Report("input", "ab", 2, s_input));
        });

        Assert.Equal("ab", cut.Instance.Value);
        FormControlOptions[] updates = [.. host.UpdateOptions().Skip(before).Select(json => FieldTestContext.Parse(json).Control!)];
        Assert.DoesNotContain(updates, update => update.Rollback);
        Assert.DoesNotContain(updates, update => update.ValueRevision == 2 && update.Value != "ab");
    }

    [Fact(DisplayName = "port: takes back the text the consumer refused once its held back render ran")]
    [Trait("Requirement", "FLD-API-15")]
    public async Task Takes_back_the_text_the_consumer_refused_once_its_held_back_render_ran()
    {
        IRenderedComponent<BusyScreen<string?>> cut = RenderInput(refuses: true);
        FormTwin twin = host.Module.Control.Twin!;
        int before = host.UpdateOptions().Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "a", 1, s_input));
            twin.OnControlReport(Report("input", "ab", 2, s_input));
        });

        FormControlOptions update = Assert.Single(host.UpdateOptions().Skip(before).Select(json => FieldTestContext.Parse(json).Control!), update => update.Rollback);
        Assert.Equal("kept", update.Value);
        Assert.Equal(2, update.ValueRevision);
    }

    [Fact(DisplayName = "port: a blur validates the text whose render is held back")]
    [Trait("Requirement", "FLD-FRM-17")]
    public async Task A_blur_validates_the_text_whose_render_is_held_back()
    {
        IRenderedComponent<BusyScreen<string?>> cut = RenderInput();
        FormTwin twin = host.Module.Control.Twin!;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "a", 1, s_input));
            twin.OnControlReport(Report("blur", "a", 0, s_blur));
        });

        Assert.Equal(["a"], validated);
    }

    [Fact(DisplayName = "port: keeps the slider's steps when the consumer's renders are held back")]
    [Trait("Requirement", "SLD-EVT-01")]
    public async Task Keeps_the_sliders_steps_when_the_consumers_renders_are_held_back()
    {
        IRenderedComponent<BusyScreen<double?>> cut = slider.Context.Render<BusyScreen<double?>>(p => p
            .Add(x => x.Value, 20)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<SliderRoot>(root => root
                .Add(x => x.Value, screen.Value)
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .Add(x => x.ChildContent, SliderTestContext.Part<SliderControl>(control => control.Add(x => x.ChildContent, SliderTestContext.Part<SliderThumb>()))))));
        await slider.ReportThumbsAsync(cut);
        int before = slider.SliderUpdates.Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = slider.RequestAsync(cut, "keyboard", 0, [21], baseRevision: 0);
            _ = slider.RequestAsync(cut, "keyboard", 0, [22], baseRevision: 0);
            _ = slider.RequestAsync(cut, "keyboard", 0, [23], baseRevision: 0);
        });

        Assert.Equal(23, cut.Instance.Value);
        Assert.DoesNotContain(slider.SliderUpdates.Skip(before), update => JsonDocument.Parse(update).RootElement.TryGetProperty("rollback", out JsonElement rollback) && rollback.GetBoolean());
        Assert.Equal(23, slider.LastOptions.GetProperty("values")[0].GetDouble());
    }

    [Fact(DisplayName = "port: keeps the number field's steps when the consumer's renders are held back")]
    [Trait("Requirement", "NUM-KEY-12")]
    public async Task Keeps_the_number_fields_steps_when_the_consumers_renders_are_held_back()
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField();

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = number.KeyAsync(cut, "ArrowUp");
            _ = number.KeyAsync(cut, "ArrowUp");
            _ = number.KeyAsync(cut, "ArrowUp");
        });

        Assert.Equal(23, cut.Instance.Value);
        Assert.Equal("23", number.Text);
    }

    [Fact(DisplayName = "port: steps the number field from the value the consumer kept once its held back render ran")]
    [Trait("Requirement", "NUM-KEY-12")]
    public async Task Steps_the_number_field_from_the_value_the_consumer_kept_once_its_held_back_render_ran()
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField(refuses: true);

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = number.KeyAsync(cut, "ArrowUp");
            _ = number.KeyAsync(cut, "ArrowUp");
        });

        Assert.Equal(20, cut.Instance.Value);
        Assert.Equal("20", number.Text);
    }

    private IRenderedComponent<BusyScreen<double?>> RenderNumberField(bool refuses = false) => number.Context.Render<BusyScreen<double?>>(p => p
        .Add(x => x.Value, 20)
        .Add(x => x.Refuses, refuses)
        .Add(x => x.ChildContent, screen => SliderTestContext.Part<NumberFieldRoot>(root => root
            .Add(x => x.Value, screen.Value)
            .Add(x => x.ValueChanged, screen.ValueChanged)
            .Add(x => x.ChildContent, SliderTestContext.Part<NumberFieldInput>()))));

    private IRenderedComponent<BusyScreen<string?>> RenderInput(bool refuses = false) => host.Context.Render<BusyScreen<string?>>(p => p
        .Add(x => x.Value, "kept")
        .Add(x => x.Refuses, refuses)
        .Add(x => x.ChildContent, screen => SliderTestContext.Part<FieldRoot>(field => field
            .Add(x => x.ValidationMode, ValidationMode.OnBlur)
            .Add(x => x.Validate, arguments =>
            {
                validated.Add(arguments.Value);
                return ValueTask.FromResult<FieldValidationResult?>(null);
            })
            .Add(x => x.ChildContent, SliderTestContext.Part<Input>(input => input
                .Add(x => x.Value, screen.Value)
                .Add(x => x.ValueChanged, screen.ValueChanged))))));

    private static string Report(string type, string value, int revision, EventSnapshot snapshot) =>
        JsonSerializer.Serialize(new FormControlReport { Type = type, Value = value, Validity = NativeValidity.Default, Event = snapshot, Revision = revision }, IodineJsonContext.Default.FormControlReport);
}
