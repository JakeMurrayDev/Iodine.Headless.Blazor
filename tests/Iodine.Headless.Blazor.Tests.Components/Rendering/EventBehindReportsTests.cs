using System.Text.Json;
using Bunit;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Tests.Components;

// ADR 04 Amendments 2026-12-25, "the application's event behind edits that wait for a render". The module says of an event the application
// can have a handler for, a press on its button or an Enter that saves, that it comes behind the reports sent so far, before Blazor sends it.
/// <summary>
/// The edits of a field whose consumer's renders are held back (<see cref="BusyScreen{TValue}"/>), and an event of the application's behind
/// them: its handler finds every edit made, as in Base UI, whose edits end inside their own events.
/// </summary>
public sealed class EventBehindReportsTests : IDisposable
{
    private readonly NumberFieldTestContext number = new();
    private readonly SliderTestContext slider = new();
    private readonly OtpFieldTestContext otp = new();
    private readonly List<string> log = [];

    /// <inheritdoc />
    public void Dispose()
    {
        number.Dispose();
        slider.Dispose();
        otp.Dispose();
    }

    [Theory(DisplayName = "port: the number field's edits are made before the application's event behind them")]
    [Trait("Requirement", "NUM-EVT-01")]
    [InlineData("ArrowUp ArrowUp ArrowUp", "21 21! 22 22! 23 23! 23", "40")]
    [InlineData("201 2012 20123", "201 2012 20123 20123", "20123")]
    [InlineData("201 ArrowUp 2023 blur", "201 202 202! 2023 2023! 2023", "40")]
    public async Task The_number_fields_edits_are_made_before_the_applications_event_behind_them(string acts, string expected, string text)
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField();

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Act(cut, acts);
            number.NumberFieldTwin().OnEventBehind("{}");
            log.Add($"{cut.Instance.Value}");
            _ = cut.Instance.ValueChanged.InvokeAsync(40);
        });

        Assert.Equal(expected, string.Join(' ', log));
        // A text that is still being typed stays until the focus leaves it, as in Base UI (NUM-STA-06).
        Assert.Equal((40, text, "40"), (cut.Instance.Value, number.Text, number.FormOptions[^1].Value));
    }

    // What waits for a render goes on behind the batch, as work of its own, which the page's next messages can come before.
    [Fact(DisplayName = "port: the edits are made before the application's event that comes right behind the render they waited for")]
    [Trait("Requirement", "NUM-EVT-01")]
    public async Task The_edits_are_made_before_the_applications_event_that_comes_right_behind_the_render_they_waited_for()
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField();

        await cut.InvokeAsync(() =>
        {
            _ = cut.Instance.WhileRendersAreHeldBackAsync(() => Act(cut, "ArrowUp ArrowUp ArrowUp"));
            number.NumberFieldTwin().OnEventBehind("{}");
            log.Add($"{cut.Instance.Value}");
            _ = cut.Instance.ValueChanged.InvokeAsync(40);
        });

        cut.WaitForAssertion(() => Assert.Equal((40, "40"), (cut.Instance.Value, number.Text)));
        Assert.Equal("21 21! 22 22! 23 23! 23", string.Join(' ', log));
    }

    [Fact(DisplayName = "port: an edit made behind the application's event starts from the value it left")]
    [Trait("Requirement", "NUM-KEY-12")]
    public async Task An_edit_made_behind_the_applications_event_starts_from_the_value_it_left()
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField();

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Act(cut, "ArrowUp ArrowUp");
            number.NumberFieldTwin().OnEventBehind("{}");
            _ = cut.Instance.ValueChanged.InvokeAsync(40);
            Act(cut, "ArrowUp ArrowUp");
        });

        Assert.Equal("21 21! 22 22! 41 41! 42 42!", string.Join(' ', log));
        Assert.Equal((42, "42"), (cut.Instance.Value, number.Text));
    }

    [Fact(DisplayName = "port: the number field shows the value its consumer kept behind an event of the application's")]
    [Trait("Requirement", "NUM-STA-01")]
    public async Task The_number_field_shows_the_value_its_consumer_kept_behind_an_event_of_the_applications()
    {
        IRenderedComponent<BusyScreen<double?>> cut = RenderNumberField(refuses: true);

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Act(cut, "ArrowUp ArrowUp");
            number.NumberFieldTwin().OnEventBehind("{}");
        });

        Assert.Equal((20, "20", "20", 2), (cut.Instance.Value, number.Text, number.FormOptions[^1].Value, number.SentRevision));
    }

    [Fact(DisplayName = "port: the slider's steps are made before the application's event behind them")]
    [Trait("Requirement", "SLD-EVT-01")]
    public async Task The_sliders_steps_are_made_before_the_applications_event_behind_them()
    {
        IRenderedComponent<BusyScreen<double?>> cut = await RenderSliderAsync();

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Step(cut, 21, 22, 23);
            slider.SliderTwin().OnEventBehind("{}");
            log.Add($"{cut.Instance.Value}");
            _ = cut.Instance.ValueChanged.InvokeAsync(40);
        });

        Assert.Equal("21 21! 22 22! 23 23! 23", string.Join(' ', log));
        Assert.Equal(40, cut.Instance.Value);
        Assert.Equal((40, 3), (slider.LastOptions.GetProperty("values")[0].GetDouble(), slider.LastOptions.GetProperty("revision").GetInt32()));
    }

    // The module computes its newest step again from the value the consumer kept, once it hears that the ones before were refused.
    [Fact(DisplayName = "port: the slider goes back to the value its consumer kept behind an event of the application's")]
    [Trait("Requirement", "SLD-STA-10")]
    public async Task The_slider_goes_back_to_the_value_its_consumer_kept_behind_an_event_of_the_applications()
    {
        IRenderedComponent<BusyScreen<double?>> cut = await RenderSliderAsync(refuses: true);
        int before = slider.SliderUpdates.Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            Step(cut, 21, 22);
            slider.SliderTwin().OnEventBehind("{}");
        });

        JsonElement[] updates = [.. slider.SliderUpdates.Skip(before).Select(update => JsonDocument.Parse(update).RootElement)];
        Assert.Contains(updates, update => update.TryGetProperty("rollback", out JsonElement rollback) && rollback.GetBoolean());
        Assert.All(updates, update => Assert.Equal(20, update.GetProperty("values")[0].GetDouble()));
        Assert.Equal(2, slider.LastOptions.GetProperty("revision").GetInt32());
    }

    [Theory(DisplayName = "port: the edits behind a complete code are made before the application's event behind them")]
    [Trait("Requirement", "OTP-EVT-10")]
    [InlineData("123456<<9", "1 12 123 1234 12345 123456 123456! 12345 1234 1239 1239")]
    [InlineData("123456", "1 12 123 1234 12345 123456 123456! 123456")]
    [InlineData("1234", "1 12 123 1234 1234")]
    public async Task The_edits_behind_a_complete_code_are_made_before_the_applications_event_behind_them(string keys, string expected)
    {
        IRenderedComponent<BusyScreen<string>> cut = otp.Context.Render<BusyScreen<string>>(p => p
            .Add(x => x.Value, string.Empty)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<OtpFieldRoot>(root => root
                .Add(x => x.Length, 6)
                .Add(x => x.Value, screen.Value)
                .Add(x => x.OnValueChange, Callback<ValueChangeEventArgs<string>>(args => log.Add(args.Value)))
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .Add(x => x.OnValueComplete, Callback<OtpFieldCompleteEventArgs>(args => log.Add($"{args.Value}!")))
                .Add(x => x.ChildContent, OtpFieldTestContext.Slots(6)))));

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            for (int i = 0; i < keys.Length; i++)
            {
                string edit = OtpFieldTestContext.EditJson(0, keys[i] == '<' ? "backspace" : "input", keys[i] == '<' ? string.Empty : $"{keys[i]}", i + 1, follows: i > 0, open: i == 0);
                _ = cut.InvokeAsync(() => otp.OtpTwin().OnEdit(edit));
            }

            otp.OtpTwin().OnEventBehind("{}");
            log.Add(cut.Instance.Value);
            _ = cut.Instance.ValueChanged.InvokeAsync("77");
        });

        Assert.Equal(expected, string.Join(' ', log));
        Assert.Equal(("77", "77", keys.Length), (cut.Instance.Value, otp.OtpOptions[^1].Value, otp.OtpOptions[^1].Revision));
    }

    private EventCallback<T> Callback<T>(Action<T> record) => EventCallback.Factory.Create(this, record);

    /// <summary>Presses the step keys, types the texts and leaves the field, as the module reports them.</summary>
    private void Act(IRenderedComponent<BusyScreen<double?>> cut, string acts)
    {
        string text = "20";
        foreach (string act in acts.Split(' '))
        {
            _ = act switch
            {
                "ArrowUp" => number.KeyAsync(cut, act, text: text),
                "blur" => number.BlurAsync(cut, text),
                _ => number.ChangeAsync(cut, text = act),
            };
        }
    }

    private void Step(IRenderedComponent<BusyScreen<double?>> cut, params double[] values)
    {
        foreach (double value in values)
        {
            _ = slider.RequestAsync(cut, "keyboard", 0, [value], baseRevision: 0);
        }
    }

    private IRenderedComponent<BusyScreen<double?>> RenderNumberField(bool refuses = false) => number.Context.Render<BusyScreen<double?>>(p => p
        .Add(x => x.Value, 20)
        .Add(x => x.Refuses, refuses)
        .Add(x => x.ChildContent, screen => SliderTestContext.Part<NumberFieldRoot>(root => root
            .Add(x => x.Value, screen.Value)
            .Add(x => x.OnValueChange, Callback<ValueChangeEventArgs<double?>>(args => log.Add($"{args.Value}")))
            .Add(x => x.ValueChanged, screen.ValueChanged)
            .Add(x => x.OnValueCommitted, Callback<ValueCommittedEventArgs<double?>>(args => log.Add($"{args.Value}!")))
            .Add(x => x.ChildContent, SliderTestContext.Part<NumberFieldInput>()))));

    private async Task<IRenderedComponent<BusyScreen<double?>>> RenderSliderAsync(bool refuses = false)
    {
        IRenderedComponent<BusyScreen<double?>> cut = slider.Context.Render<BusyScreen<double?>>(p => p
            .Add(x => x.Value, 20)
            .Add(x => x.Refuses, refuses)
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<SliderRoot>(root => root
                .Add(x => x.Value, screen.Value)
                .Add(x => x.OnValueChange, Callback<ValueChangeEventArgs<double>>(args => log.Add($"{args.Value}")))
                .Add(x => x.ValueChanged, screen.ValueChanged)
                .Add(x => x.OnValueCommitted, Callback<ValueCommittedEventArgs<double>>(args => log.Add($"{args.Value}!")))
                .Add(x => x.ChildContent, SliderTestContext.Part<SliderControl>(control => control.Add(x => x.ChildContent, SliderTestContext.Part<SliderThumb>()))))));
        await slider.ReportThumbsAsync(cut);
        return cut;
    }
}
