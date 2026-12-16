using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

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
    private readonly CheckboxTestContext checkbox = new();
    private readonly List<object?> validated = [];
    private readonly List<object?> submitted = [];

    /// <inheritdoc />
    public void Dispose()
    {
        host.Dispose();
        slider.Dispose();
        number.Dispose();
        checkbox.Dispose();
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

    // What follows the wait, here the field's touched state, must not wait until the slider is turned on again.
    [Fact(DisplayName = "port: a slider turned off while its step waits for a held back render finishes the step")]
    [Trait("Requirement", "SLD-EVT-01")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_slider_turned_off_while_its_step_waits_for_a_held_back_render_finishes_the_step()
    {
        bool on = true;
        IRenderedComponent<FieldRoot> cut = slider.Context.Render<FieldRoot>(field => field
            .AddUnmatched("data-testid", "field")
            .Add(x => x.ChildContent, SliderTestContext.Part<BusyScreen<double?>>(p => p
                .Add(x => x.Value, 20)
                .Add(x => x.ChildContent, screen => SliderTestContext.Part<SliderRoot>(root => root
                    .Add(x => x.Enabled, on)
                    .Add(x => x.Value, screen.Value)
                    .Add(x => x.ValueChanged, screen.ValueChanged)
                    .Add(x => x.ChildContent, SliderTestContext.Part<SliderControl>(control => control.Add(x => x.ChildContent, SliderTestContext.Part<SliderThumb>()))))))));
        await slider.ReportThumbsAsync(cut);
        BusyScreen<double?> busy = cut.FindComponent<BusyScreen<double?>>().Instance;

        await busy.WhileRendersAreHeldBackAsync(() =>
        {
            _ = slider.RequestAsync(cut, "keyboard", 0, [21], baseRevision: 0);
            on = false;
        });

        Assert.True(cut.Find("[data-testid=field]").HasAttribute("data-touched"));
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
    [Trait("Coverage", "release-readiness")]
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

    // The review of the scenario suite, 2026-12-16: what a submission validates is what it submits. The validator was asked
    // about the text before the edit, and the form submitted the text after it.
    [Theory(DisplayName = "port: a submission validates and submits the text whose render is held back")]
    [Trait("Requirement", "FFI-FRM-04")]
    [InlineData("ab")]
    [InlineData("kept")]
    public async Task A_submission_validates_and_submits_the_text_whose_render_is_held_back(string valid)
    {
        host.UseServerRuntime();
        IRenderedComponent<BusyScreen<string?>> cut = RenderForm(valid);
        FormTwin twin = host.Module.Control.Twin!;
        string id = cut.Find("input").GetAttribute("id")!;
        Task<FormSubmitAnswer>? request = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "ab", 1, s_input));
            request = host.Module.FormElement.StartSubmit(cut, null, new FormControlState { Id = id, Value = "ab", Validity = NativeValidity.Default });
        });
        host.Module.Settle(cut);

        FormSubmitAnswer answer = await request!;
        if (answer.Verdict == FormSubmitAnswer.ProceedVerdict)
        {
            await host.Module.FormElement.StartCommit(cut);
        }

        Assert.Equal(["ab"], validated);
        Assert.Equal(valid == "ab" ? ["ab"] : [], submitted);
    }

    [Fact(DisplayName = "port: a submission submits the text it validated when an edit arrives during its refresh")]
    [Trait("Requirement", "FFI-FRM-04")]
    public async Task A_submission_submits_the_text_it_validated_when_an_edit_arrives_during_its_refresh()
    {
        host.UseServerRuntime();
        IRenderedComponent<BusyScreen<string?>> cut = RenderForm("next");
        FormTwin twin = host.Module.Control.Twin!;
        string id = cut.Find("input").GetAttribute("id")!;
        cut.Render(p => p.Add(x => x.Value, "next"));
        Task<FormSubmitAnswer> request = host.Module.FormElement.StartSubmit(cut, null, new FormControlState { Id = id, Value = "kept", Validity = NativeValidity.Default });
        cut.WaitForAssertion(() => Assert.Contains(host.UpdateOptions(), json => FieldTestContext.Parse(json).Control is { Revision: > 0 }));
        int refresh = FieldTestContext.Parse(host.UpdateOptions()[^1]).Control!.Revision;
        Assert.False(request.IsCompleted);
        Task<FormSubmitAnswer>? commit = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "ab", 1, s_input));
            twin.OnControlReport(Report("sync", "ab", refresh, s_input));
            commit = host.Module.FormElement.StartCommit(cut);
        });
        await request;
        await commit!;

        Assert.Equal("next", validated[0]);
        Assert.Equal(["next"], submitted);
    }

    [Fact(DisplayName = "port: a submission whose edit's render never runs submits nothing")]
    [Trait("Requirement", "FFI-FRM-04")]
    public async Task A_submission_whose_edits_render_never_runs_submits_nothing()
    {
        host.UseServerRuntime();
        IRenderedComponent<BusyScreen<string?>> cut = RenderForm("kept");
        FormTwin twin = host.Module.Control.Twin!;
        string id = cut.Find("input").GetAttribute("id")!;
        Task<FormSubmitAnswer>? request = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            twin.OnControlReport(Report("input", "ab", 1, s_input));
            request = host.Module.FormElement.StartSubmit(cut, null, new FormControlState { Id = id, Value = "ab", Validity = NativeValidity.Default });
            host.Clock.Advance(TimeSpan.FromSeconds(5));
        });

        Assert.Equal(FormSubmitAnswer.HandledVerdict, (await request!).Verdict);
        Assert.Empty(validated);
        Assert.Empty(submitted);
    }

    // The review of the scenario suite, 2026-12-16: a form whose controls all show what C# last rendered reads nothing before it
    // validates, so a tick whose render waits was judged by the value before it, and "Accept the terms" answered a ticked box.
    [Fact(DisplayName = "port: a submission judges the tick whose render is held back")]
    [Trait("Requirement", "FFI-FRM-04")]
    public async Task A_submission_judges_the_tick_whose_render_is_held_back()
    {
        checkbox.Context.Services.AddSingleton<IJSRuntime>(new ServerShapedRuntime(checkbox.Context.JSInterop.JSRuntime));
        IRenderedComponent<BusyScreen<bool>> cut = checkbox.Context.Render<BusyScreen<bool>>(p => p
            .Add(x => x.Value, false)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<Form>(form => form
                .Add(x => x.ChildContent, SliderTestContext.Part<FieldRoot>(field => field
                    .Add(x => x.Name, "terms")
                    .Add(x => x.Validate, arguments =>
                    {
                        validated.Add(arguments.Value);
                        return ValueTask.FromResult<FieldValidationResult?>(arguments.Value is true ? null : "Accept the terms.");
                    })
                    .Add(x => x.ChildContent, SliderTestContext.Part<CheckboxRoot>(box => box
                        .Add(x => x.Checked, screen.Value)
                        .Add(x => x.CheckedChanged, screen.ValueChanged))))))));
        Task<FormSubmitAnswer>? request = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = checkbox.ToggleAsync(cut, true);
            request = checkbox.SubmitAsync(cut, _ => NativeValidity.Default);
        });

        Assert.Equal(FormSubmitAnswer.ProceedVerdict, (await request!).Verdict);
        Assert.Equal([true], validated);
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

    private IRenderedComponent<BusyScreen<string?>> RenderForm(string valid) => host.Context.Render<BusyScreen<string?>>(p => p
        .Add(x => x.Value, "kept")
        .Add(x => x.ChildContent, screen => SliderTestContext.Part<Form>(form => form
            .Add(x => x.OnFormSubmit, EventCallback.Factory.Create<FormSubmitEventArgs>(this, arguments => submitted.Add(arguments.Values["name"])))
            .Add(x => x.ChildContent, SliderTestContext.Part<FieldRoot>(field => field
                .Add(x => x.Name, "name")
                .Add(x => x.Validate, arguments =>
                {
                    validated.Add(arguments.Value);
                    return ValueTask.FromResult<FieldValidationResult?>(Equals(arguments.Value, valid) ? null : "Not a name.");
                })
                .Add(x => x.ChildContent, SliderTestContext.Part<Input>(input => input
                    .Add(x => x.Value, screen.Value)
                    .Add(x => x.ValueChanged, screen.ValueChanged))))))));

    private static string Report(string type, string value, int revision, EventSnapshot snapshot) =>
        JsonSerializer.Serialize(new FormControlReport { Type = type, Value = value, Validity = NativeValidity.Default, Event = snapshot, Revision = revision }, IodineJsonContext.Default.FormControlReport);
}
