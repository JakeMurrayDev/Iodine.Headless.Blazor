using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// The wait for an update is a test helper, not interop.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A one-time code field whose answers reach the page late (the release-readiness work of 2026-12-16, scenario findings 5 and
/// 7): an edit that follows an unanswered one is made at the slot that one moves focus to, and the text typed before the
/// module attached is kept.
/// </summary>
public sealed class OtpFieldLateAnswerTests : IDisposable
{
    private readonly OtpFieldTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    // Each key as the module reports it while no answer arrives: every edit names slot 0, where focus still is. `<` is
    // Backspace, `d` Delete, `c` Ctrl+Backspace, and `l`, `r`, `h` and `e` are ArrowLeft, ArrowRight, Home and End.
    [Theory(DisplayName = "port: the edits before the answer land where the same keys land when focus moves at once")]
    [InlineData("12<9", "19", 2)]
    [InlineData("1234<<56", "1256", 4)]
    [InlineData("123456<9", "12349", 5)]
    [InlineData("12l9", "19", 2)]
    [InlineData("1234lld9", "129", 3)]
    [InlineData("123c45", "45", 2)]
    [InlineData("12h98", "98", 2)]
    [InlineData("12h19", "19", 2)]
    [InlineData("12he3", "123", 3)]
    [InlineData("12hrr3", "123", 3)]
    [InlineData("12x3", "123", 3)]
    [InlineData("1<<", "", 0)]
    [InlineData("12x", "12", 2)]
    [Trait("Requirement", "OTP-FOC-10")]
    public async Task The_edits_before_the_answer_land_where_the_same_keys_land_when_focus_moves_at_once(string keys, string expected, int focus)
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        await TypeAsync(cut, keys);

        Assert.Equal(expected, cut.Instance.Value);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal((expected, focus), (options.Value, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: an edit that follows keeps its slot when the app refuses the edit before it")]
    [Trait("Requirement", "OTP-FOC-10")]
    public async Task An_edit_that_follows_keeps_its_slot_when_the_app_refuses_the_edit_before_it()
    {
        List<string> requests = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(x => x.Value, "12")
            .Add(x => x.ValueChanged, (string value) => requests.Add(value)));

        await test.EditAsync(cut, 1, "input", "3", 1);
        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(1, "input", "4", 2, follows: true)));

        Assert.Equal(["13", "14"], requests);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 2, 1), (options.Value, options.Revision, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: keeps the digits when the consumer's renders are held back")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Keeps_the_digits_when_the_consumers_renders_are_held_back()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();

        string? submitted = null;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = TypeAsync(cut, "123");
            submitted = cut.Instance.Value;
        });

        // A submit that reaches C# right after the digits finds them all.
        Assert.Equal("123", submitted);
        Assert.Equal("123", cut.Instance.Value);
        Assert.Equal("123", test.OtpOptions[^1].Value);
    }

    // A circuit runs the after-render of a batch once the page acknowledges it. That can come after a later edit was handled,
    // while the render that brings the edit's value still waits: here the acknowledgement of the batch before the digits.
    [Fact(DisplayName = "port: answers an edit once its value rendered, not from the after-render of an earlier batch")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Answers_an_edit_once_its_value_rendered_not_from_the_after_render_of_an_earlier_batch()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        IHandleAfterRender field = cut.FindComponent<OtpFieldRoot>().Instance;
        int before = test.OtpOptions.Count;

        await cut.Instance.WhileRendersAreHeldBackAsync(() =>
        {
            _ = TypeAsync(cut, "1");
            _ = field.OnAfterRenderAsync();
        });

        Assert.Equal("1", cut.Instance.Value);
        OtpFieldOptions answer = Assert.Single(test.OtpOptions.Skip(before), options => options.Revision == 1);
        Assert.Equal(("1", 1), (answer.Value, answer.Focus!.Index));
    }

    [Fact(DisplayName = "port: shows the value the consumer kept once its held back render ran")]
    [Trait("Requirement", "OTP-STA-01")]
    public async Task Shows_the_value_the_consumer_kept_once_its_held_back_render_ran()
    {
        IRenderedComponent<BusyScreen<string>> cut = Render();
        await TypeAsync(cut, "12");
        cut.Render(p => p.Add(x => x.Refuses, true));

        await cut.Instance.WhileRendersAreHeldBackAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(2, "backspace", string.Empty, 3)));
        await cut.InvokeAsync(() => test.OtpTwin().OnEdit(OtpFieldTestContext.EditJson(2, "input", "9", 4, follows: true)));

        // The Backspace would have moved focus to slot 1; refused, it leaves the next digit, and focus, at slot 2.
        Assert.Equal("12", cut.Instance.Value);
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 4, 2), (options.Value, options.Revision, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: text reported by the attach is not rendered over what the user types meanwhile")]
    [Trait("Requirement", "OTP-DOM-08")]
    public async Task Text_reported_by_the_attach_is_not_rendered_over_what_the_user_types_meanwhile()
    {
        EarlyReportRuntime<OtpFieldTwin> runtime = new(test.Context.JSInterop.JSRuntime, OtpFieldTestContext.OtpFieldModulePath, twin =>
            twin.OnEdit(OtpFieldTestContext.EditJson(0, "input", "123", 1)));
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<BusyScreen<string>> cut = Render();

        Assert.Equal("123", cut.Instance.Value);
        Assert.All(cut.FindAll("input:not([aria-hidden])"), slot => Assert.Equal(string.Empty, slot.GetAttribute("value")));

        await cut.InvokeAsync(runtime.Release);

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.OtpFieldHandle, json =>
            System.Text.Json.JsonSerializer.Deserialize(json, IodineJsonContext.Default.OtpFieldOptions) is { Value: "123", Revision: 1, Focus.Index: 3 }));
        Assert.All(cut.FindAll("input:not([aria-hidden])"), slot => Assert.Equal(string.Empty, slot.GetAttribute("value")));
    }

    private async Task TypeAsync(IRenderedComponent<BusyScreen<string>> cut, string keys)
    {
        int revision = 0;
        List<string> moves = [];
        foreach (char key in keys)
        {
            if (key switch { 'l' => "previous", 'r' => "next", 'h' => "first", 'e' => "end", _ => null } is { } move)
            {
                moves.Add(move);
                continue;
            }

            string kind = key switch { '<' => "backspace", 'd' => "delete", 'c' => "clear", _ => "input" };
            revision++;
            string json = OtpFieldTestContext.EditJson(0, kind, kind == "input" ? key.ToString() : string.Empty, revision, follows: revision > 1, moves: moves.Count > 0 ? [.. moves] : null);
            moves.Clear();
            await cut.InvokeAsync(() => test.OtpTwin().OnEdit(json));
        }
    }

    private IRenderedComponent<BusyScreen<string>> Render() => test.Context.Render<BusyScreen<string>>(p => p
        .Add(x => x.Value, string.Empty)
        .Add(x => x.ChildContent, screen => SliderTestContext.Part<OtpFieldRoot>(root => root
            .Add(x => x.Length, 6)
            .Add(x => x.Value, screen.Value)
            .Add(x => x.ValueChanged, screen.ValueChanged)
            .Add(x => x.ChildContent, OtpFieldTestContext.Slots(6)))));
}

#pragma warning restore BL0016
