using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2, the sweep of the fire-and-forget calls (2026-12-02; ADR 05 Amendments 2026-12-02, ADR 16 rule 8): a consumer
/// callback that the <c>otp-field</c> module's edit report (Server) or edit decision (WebAssembly) runs fails into the error
/// boundary, never into a discarded task.
/// </summary>
public sealed class OtpFieldReportFailureTests : IDisposable
{
    private readonly OtpFieldTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: an OnValueChange that throws on the module's edit report reaches the error boundary")]
    [Trait("Requirement", "OTP-EVT-01")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnValueChange_that_throws_on_the_modules_edit_report_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render(r => r.Add(x => x.OnValueChange, (ValueChangeEventArgs<string> _) => throw new InvalidOperationException("The edit's value change failed on purpose.")));

        await test.EditAsync(cut, 0, "input", "7", 1);

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The edit's value change failed on purpose.", cut.Instance.Errors[0].Message);
    }

    [Fact(DisplayName = "port: an OnValueInvalid that fails after an await on the module's edit report reaches the error boundary")]
    [Trait("Requirement", "OTP-EVT-07")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnValueInvalid_that_fails_after_an_await_on_the_modules_edit_report_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render(r => r.Add(x => x.OnValueInvalid, (OtpFieldInvalidEventArgs _) => ReportFailureProbes.FailAfterAwait("The invalid notification failed on purpose.")));

        await test.EditAsync(cut, 0, "input", "x", 1);

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The invalid notification failed on purpose.", cut.Instance.Errors[0].Message);
    }

    // WebAssembly runs the edit inside the module's `edit` decision and answers before the edit's task completes; a failure
    // of the task after that answer was dropped (only a task already failed at the answer was dispatched).
    [Fact(DisplayName = "port: an OnValueInvalid that fails after an await inside the edit decision reaches the error boundary")]
    [Trait("Requirement", "OTP-EVT-07")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnValueInvalid_that_fails_after_an_await_inside_the_edit_decision_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render(r => r.Add(x => x.OnValueInvalid, (OtpFieldInvalidEventArgs _) => ReportFailureProbes.FailAfterAwait("The decided edit's invalid notification failed on purpose.")));

        Assert.Equal("run", await test.DecideEditAsync(cut, 0, "input", "x", 1));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The decided edit's invalid notification failed on purpose.", cut.Instance.Errors[0].Message);
    }

    // The slot's own handler, which the decision runs too and answers the browser at its first await.
    [Fact(DisplayName = "port: a slot's onkeydown that fails after an await inside the edit decision reaches the error boundary")]
    [Trait("Requirement", "OTP-EVT-16")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_slots_onkeydown_that_fails_after_an_await_inside_the_edit_decision_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(p => p.AddChildContent<OtpFieldRoot>(r => r
            .Add(x => x.Length, 6)
            .Add(x => x.DefaultValue, "12")
            .AddChildContent(builder =>
            {
                for (int i = 0; i < 6; i++)
                {
                    builder.OpenComponent<OtpFieldInput>(0);
                    builder.SetKey(i);
                    builder.AddAttribute(1, "onkeydown", EventCallback.Factory.Create<KeyboardEventArgs>(this, () => ReportFailureProbes.FailAfterAwait("The slot's handler failed on purpose.")));
                    builder.CloseComponent();
                }
            })));

        Assert.Equal("run", await test.DecideEditAsync(cut, 1, "backspace", string.Empty, 1));

        cut.WaitForAssertion(() => Assert.Equal("The slot's handler failed on purpose.", Assert.Single(cut.Instance.Errors).Message), TimeSpan.FromSeconds(5));
    }

    private IRenderedComponent<RecordingErrorBoundary> Render(Action<ComponentParameterCollectionBuilder<OtpFieldRoot>> parameters) =>
        test.Context.Render<RecordingErrorBoundary>(p => p.AddChildContent<OtpFieldRoot>(r =>
        {
            r.Add(x => x.Length, 6);
            parameters(r);
            r.AddChildContent(OtpFieldTestContext.Slots(6));
        }));
}
