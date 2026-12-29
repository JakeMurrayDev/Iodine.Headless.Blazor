using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

// L2 (ADR 06 §1) for the C# half of OtpField's interactions (issue 278, M6 track 7): the module's edit, focus and blur reports
// over a fake twin, turned into Base UI's requests (OTPFieldRoot.tsx:228-266 `setValue`, OTPFieldInput.tsx:101-133
// `commitValue` and the keyboard edits :256-303), the queued focus and completion (:207-226), AutoSubmit's revision, the
// cancel split of ADR 05 Amendments 2026-11-18 item 1 (decision 9 (a)), design points 1–7 (a) (chosen by the user
// 2026-11-19) and the WebAssembly decision. The events themselves come from the module: their [L4] rows run in a browser.
public sealed class OtpFieldInteractionTests : IDisposable
{
    private readonly OtpFieldTestContext test = new();

    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the module attaches to the root with the slots' ids in order, the value, the slot pattern and the optimistic advance")]
    public async Task AttachesWithTheSlots()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.DefaultValue, "12").Add(r => r.Id, "code"));
        await test.PublishSlotsAsync(cut);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(["code", "code-2", "code-3", "code-4", "code-5", "code-6"], options.Slots);
        Assert.Equal(("12", 6, @"\d{1}", true, 2), (options.Value, options.Length, options.SlotPattern, options.Optimistic, options.ActiveIndex));
        Assert.Equal(test.OtpFieldModule.Invocations["attach"][0].Arguments[0], cut.Instance.Element);
    }

    [Fact(DisplayName = "port: a controlled field or one with NormalizeValue is not optimistic")]
    public void ControlledIsNotOptimistic()
    {
        IRenderedComponent<OtpFieldRoot> controlled = test.RenderSix(p => p.Add(r => r.Value, "1"));
        IRenderedComponent<OtpFieldRoot> normalized = test.RenderSix(p => p.Add(r => r.NormalizeValue, (Func<string, string>)(v => v)));

        Assert.Equal(2, test.OtpOptions.Count);
        Assert.All(test.OtpOptions, options => Assert.Null(options.Optimistic));
        Assert.NotNull(controlled.Instance.Element);
        Assert.NotNull(normalized.Instance.Element);
    }

    [Fact(DisplayName = "port: a typed edit commits the normalized value with reason input-change and the update echoes its revision")]
    public async Task TypedEditCommits()
    {
        List<ValueChangeEventArgs<string>> changes = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => changes.Add(e)));

        await test.EditAsync(cut, 0, "input", "7", 1);

        Assert.Equal([("7", EventReason.InputChange)], changes.Select(c => (c.Value, c.Details.Reason)));
        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("7", 1, 1), (options.Value, options.Revision, options.Focus!.Index));
        Assert.True(cut.Find("[role=group]").HasAttribute("data-filled"));
    }

    [Fact(DisplayName = "port: typing several characters into a slot distributes them and queues focus after the last")]
    public async Task TypedTextDistributes()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.DefaultValue, "1"));

        await test.EditAsync(cut, 1, "input", "2a34", 1);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("1234", 4), (options.Value, options.Focus!.Index));
    }

    [Fact(DisplayName = "port: an advanced edit queues no focus")]
    public async Task AdvancedEditQueuesNoFocus()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix();

        await test.EditAsync(cut, 0, "input", "7", 1, advanced: true);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("7", 1), (options.Value, options.Revision));
        Assert.Null(options.Focus);
    }

    [Fact(DisplayName = "port: a paste raises onValueChange with input-paste and queues focus after the pasted characters")]
    public async Task PasteCommits()
    {
        List<EventReason> reasons = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => reasons.Add(e.Details.Reason)));

        await test.EditAsync(cut, 0, "paste", "12 3", 1);

        Assert.Equal([EventReason.InputPaste], reasons);
        Assert.Equal(("123", 3), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Focus!.Index));
    }

    [Theory(DisplayName = "port: the editing keys remove with reason keyboard and focus their target")]
    [InlineData(3, "backspace", "12", 2)]
    [InlineData(1, "backspace", "13", 0)]
    [InlineData(1, "delete", "13", 1)]
    [InlineData(2, "clear", "", 0)]
    public async Task EditingKeys(int index, string kind, string expected, int focus)
    {
        List<EventReason> reasons = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => reasons.Add(e.Details.Reason)));

        await test.EditAsync(cut, index, kind, string.Empty, 1);

        Assert.Equal([EventReason.Keyboard], reasons);
        Assert.Equal((expected, focus), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Focus!.Index));
    }

    [Fact(DisplayName = "port: rejected characters raise onValueInvalid with the raw text and the reason")]
    public async Task RejectedCharactersAreInvalid()
    {
        List<OtpFieldInvalidEventArgs> invalid = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueInvalid, (OtpFieldInvalidEventArgs e) => invalid.Add(e)));

        await test.EditAsync(cut, 0, "paste", "1a2", 1);
        await test.EditAsync(cut, 2, "input", "x", 2);

        Assert.Equal([("1a2", EventReason.InputPaste), ("x", EventReason.InputChange)], invalid.Select(e => (e.Value, e.Details.Reason)));
        Assert.Equal(("12", 2), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));
    }

    [Fact(DisplayName = "port: an emptied slot commits with reason input-clear")]
    public async Task EmptiedSlotClears()
    {
        List<EventReason> reasons = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => reasons.Add(e.Details.Reason)));

        await test.EditAsync(cut, 1, "input", string.Empty, 1);

        Assert.Equal([EventReason.InputClear], reasons);
        Assert.Equal("13", test.OtpOptions[^1].Value);
    }

    [Fact(DisplayName = "port: a canceled keyboard edit changes nothing and the update restores the slots with the echoed revision")]
    public async Task CanceledKeyboardEditChangesNothing()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => e.Details.Cancel()));

        await test.EditAsync(cut, 2, "backspace", string.Empty, 1);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("123", 1), (options.Value, options.Revision));
        Assert.Null(options.Focus);
    }

    // OTP-EVT-04 as written, restored 2026-12-01 (the Tabs, ScrollArea and OtpField audit, F5; ADR 05 Amendments 2026-12-01):
    // a canceled typed edit commits nothing, as Base UI's "keeps focus in place when typing is canceled" asserts. It replaces
    // the title of decision 9 (a), under which the typed character committed.
    [Fact(DisplayName = "port: a canceled typed edit commits nothing, moves no focus and raises no completion (OTP-EVT-04)")]
    public async Task CanceledTypedEditCommitsNothing()
    {
        int completions = 0;
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "12345")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => e.Details.Cancel())
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs _) => completions++));

        await test.EditAsync(cut, 5, "input", "6", 1);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12345", 1), (options.Value, options.Revision));
        Assert.Null(options.Focus);
        Assert.Equal(0, completions);
    }

    [Fact(DisplayName = "port: a canceled slot clear commits nothing (OTP-EVT-04)")]
    public async Task CanceledClearCommitsNothing()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => e.Details.Cancel()));

        await test.EditAsync(cut, 1, "input", string.Empty, 1);

        Assert.Equal(("123", 1), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));
    }

    [Fact(DisplayName = "port: a canceled advanced edit rolls the slot and focus back (design point 4 (a), OTP-EVT-04)")]
    public async Task CanceledAdvancedEditRollsBack()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => e.Details.Cancel()));

        await test.EditAsync(cut, 0, "input", "4", 1, advanced: true);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal((string.Empty, 1, true, 0), (options.Value, options.Revision, options.Rollback, options.Focus!.Index));
    }

    // Audit F1 (decision 6 (a), variant (ii)): the module deleted the character and moved focus before C# answered, so C#
    // queues no focus move of its own.
    [Fact(DisplayName = "port: an advanced Backspace commits and queues no focus request")]
    public async Task AdvancedBackspaceQueuesNoFocus()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.DefaultValue, "123"));

        await test.EditAsync(cut, 3, "backspace", string.Empty, 1, advanced: true);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("12", 1), (options.Value, options.Revision));
        Assert.Null(options.Focus);
    }

    [Fact(DisplayName = "port: a canceled advanced Backspace rolls the slots and focus back to its slot (OTP-KEY-11)")]
    public async Task CanceledAdvancedBackspaceRollsBack()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => e.Details.Cancel()));

        await test.EditAsync(cut, 3, "backspace", string.Empty, 1, advanced: true);

        OtpFieldOptions options = test.OtpOptions[^1];
        Assert.Equal(("123", 1, true, 3), (options.Value, options.Revision, options.Rollback, options.Focus!.Index));
    }

    // Audit F1, the half without the optimistic act: on a controlled field focus follows the committed value a round trip
    // late, so a press can come from a slot past the value's end. It acts on the end slot, where OTP-FOC-03's redirect would
    // have put focus, so no press is lost.
    [Fact(DisplayName = "port: a Backspace reported from a slot past the committed value's end deletes the last character (OTP-KEY-10, OTP-FOC-03)")]
    public async Task BackspacePastTheEndActsOnTheEndSlot()
    {
        List<string> changes = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.Value, "12")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => changes.Add(e.Value)));

        await test.EditAsync(cut, 5, "backspace", string.Empty, 1);

        Assert.Equal(["1"], changes);
    }

    // Audit F2: Base UI's onValueChange is synchronous, so the next keystroke reads the committed value. An asynchronous
    // OnValueChange must not let a second edit read the value from before the first one's commit.
    [Fact(DisplayName = "port: an edit waits for the previous edit's asynchronous OnValueChange and reads its commit (OTP-STA-01)")]
    public async Task EditsWaitForAnAsynchronousOnValueChange()
    {
        TaskCompletionSource gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        List<string> changes = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueChange, async (ValueChangeEventArgs<string> e) =>
        {
            changes.Add(e.Value);
            await gate.Task;
        }));

        await test.EditAsync(cut, 0, "input", "1", 1, advanced: true);
        await test.EditAsync(cut, 1, "input", "2", 2, advanced: true);
        await cut.InvokeAsync(gate.SetResult);

        cut.WaitForAssertion(() => Assert.Equal(2, test.OtpOptions[^1].Revision));
        Assert.Equal(["1", "12"], changes);
        Assert.Equal("12", test.OtpOptions[^1].Value);
    }

    // The rest of ADR 05 Amendments 2026-12-01 (2026-12-29): Base UI's onValueInvalid returns nothing the field waits for
    // (OTPFieldInput.tsx:101-133), so a message shown for seconds, or one that never ends, holds no digit.
    [Fact(DisplayName = "port: a digit behind a rejected character whose OnValueInvalid still runs is taken (OTP-EVT-07)")]
    [Trait("Requirement", "OTP-EVT-07")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task DigitsAreTakenWhileAnOnValueInvalidRuns()
    {
        TaskCompletionSource message = new();
        List<string> calls = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.OnValueInvalid, (OtpFieldInvalidEventArgs e) =>
            {
                calls.Add($"invalid {e.Value}");
                return message.Task;
            })
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => calls.Add($"change {e.Value}")));
        FormTwin form = ((DotNetObjectReference<FormTwin>)test.FormModule.Invocations["attach"]
            .First(i => ((string)i.Arguments[1]!).Contains("\"reportAutofill\":true", StringComparison.Ordinal)).Arguments[2]!).Value;

        await test.EditAsync(cut, 0, "input", "x", 1);
        await test.EditAsync(cut, 0, "input", "1", 2);
        await test.EditAsync(cut, 1, "input", "2", 3);
        Assert.Equal(("12", 3), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));

        await cut.InvokeAsync(() => form.OnAutofill($$"""{"text":"34x","event":{{OtpFieldTestContext.EventJson("input")}}}"""));
        await test.EditAsync(cut, 2, "input", "5", 4);

        Assert.Equal(["invalid x", "change 1", "change 12", "invalid 34x", "change 34", "change 345"], calls);
        Assert.Equal("345", test.OtpOptions[^1].Value);
        await cut.InvokeAsync(message.SetResult);
    }

    [Fact(DisplayName = "port: completing the code raises onValueComplete once, after onValueChange, and AutoSubmit raises the submit revision")]
    public async Task CompletionAndAutoSubmit()
    {
        List<string> calls = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "12345")
            .Add(r => r.AutoSubmit, true)
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => calls.Add($"change {e.Value}"))
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs e) => calls.Add($"complete {e.Value} {e.Details.Reason}")));
        int submitBefore = test.OtpOptions[^1].SubmitRevision;

        await test.EditAsync(cut, 5, "input", "6", 1);

        Assert.Equal(["change 123456", "complete 123456 InputChange"], calls);
        Assert.Equal(submitBefore + 1, test.OtpOptions[^1].SubmitRevision);
    }

    // OTP-API-12, OTP-EVT-13 (OTPFieldRoot.tsx:192-199): onValueComplete is called, then the form is submitted, whatever the
    // callback's promise does.
    [Theory(DisplayName = "port: AutoSubmit submits right after the synchronous part of OnValueComplete (OTP-API-12, OTP-EVT-13)")]
    [InlineData("input", "12345", "6")]
    [InlineData("paste", "123456", "123456")]
    [Trait("Requirement", "OTP-API-12")]
    [Trait("Requirement", "OTP-EVT-13")]
    public async Task AutoSubmitGoesBehindTheSynchronousPartOfOnValueComplete(string kind, string value, string raw)
    {
        TaskCompletionSource check = new();
        IRenderedComponent<OtpFieldRoot> cut = null!;
        List<int> submitsAtCall = [];
        cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, value)
            .Add(r => r.AutoSubmit, true)
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs _) =>
            {
                submitsAtCall.Add(test.OtpOptions[^1].SubmitRevision);
                return check.Task;
            }));

        await test.EditAsync(cut, kind == "paste" ? 0 : 5, kind, raw, 1);

        Assert.Equal([0], submitsAtCall);
        Assert.Equal((1, "123456"), (test.OtpOptions[^1].SubmitRevision, test.OtpOptions[^1].SubmitValue));
        await cut.InvokeAsync(check.SetResult);
        Assert.Equal(1, test.OtpOptions[^1].SubmitRevision);
    }

    [Fact(DisplayName = "port: an edit behind a code pasted again is made while its OnValueComplete still runs (OTP-EVT-10)")]
    [Trait("Requirement", "OTP-EVT-10")]
    [Trait("Requirement", "EVD-ALG-03")]
    public async Task AnEditBehindARepastedCodeIsMadeWhileItsOnValueCompleteRuns()
    {
        TaskCompletionSource check = new();
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123456")
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs _) => check.Task));

        await test.EditAsync(cut, 0, "paste", "123456", 1);
        await test.EditAsync(cut, 5, "backspace", string.Empty, 2);

        Assert.Equal(("12345", 2), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));
        await cut.InvokeAsync(check.SetResult);
    }

    [Theory(DisplayName = "port: an OnValueComplete that fails reaches the error boundary, and submits nothing where it fails before its first await")]
    [InlineData(false, 0)]
    [InlineData(true, 1)]
    [Trait("Requirement", "OTP-EVT-13")]
    [Trait("Requirement", "ADR16-8")]
    public async Task AnOnValueCompleteThatFailsReachesTheErrorBoundary(bool behind, int submits)
    {
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(b => b.AddChildContent<OtpFieldRoot>(p => p
            .Add(r => r.Length, 6)
            .Add(r => r.DefaultValue, "123456")
            .Add(r => r.AutoSubmit, true)
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs _) => behind
                ? ReportFailureProbes.FailAfterAwait("The check failed on purpose.")
                : throw new InvalidOperationException("The check failed on purpose."))
            .AddChildContent(OtpFieldTestContext.Slots(6))));

        await test.EditAsync(cut, 0, "paste", "123456", 1);

        cut.WaitForAssertion(() => Assert.Equal("The check failed on purpose.", Assert.Single(cut.Instance.Errors).Message), TimeSpan.FromSeconds(5));
        Assert.Equal(submits, test.OtpOptions.Max(options => options.SubmitRevision));
    }

    [Fact(DisplayName = "port: pasting the complete value again raises onValueComplete without a change")]
    public async Task RepastedValueCompletes()
    {
        List<string> calls = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p
            .Add(r => r.DefaultValue, "123456")
            .Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => calls.Add("change"))
            .Add(r => r.OnValueComplete, (OtpFieldCompleteEventArgs e) => calls.Add($"complete {e.Details.Reason}")));

        await test.EditAsync(cut, 0, "paste", "123456", 1);

        Assert.Equal(["complete InputPaste"], calls);
    }

    [Fact(DisplayName = "port: on WebAssembly the edit decision runs the request inside the dispatch")]
    public async Task DecisionRunsTheRequest()
    {
        List<string> changes = [];
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.OnValueChange, (ValueChangeEventArgs<string> e) => changes.Add(e.Value)));

        string verdict = await test.DecideEditAsync(cut, 0, "input", "9", 1);

        Assert.Equal(("run", "9"), (verdict, string.Join(",", changes)));
        Assert.Equal(("9", 1), (test.OtpOptions[^1].Value, test.OtpOptions[^1].Revision));
    }

    [Fact(DisplayName = "port: on WebAssembly a slot's onKeyDown that calls PreventPartHandler stops the edit (OTP-KEY-01, OTP-EVT-16)")]
    public async Task ConsumerKeyDownVetoesTheEdit()
    {
        List<string> keys = [];
        IRenderedComponent<OtpFieldRoot> cut = test.Context.Render<OtpFieldRoot>(p => p
            .Add(r => r.Length, 3)
            .Add(r => r.DefaultValue, "12")
            .AddChildContent(builder =>
            {
                for (int i = 0; i < 3; i++)
                {
                    builder.OpenComponent<OtpFieldInput>(0);
                    builder.SetKey(i);
                    builder.AddAttribute(1, "onkeydown", EventCallback.Factory.Create<KeyboardEventArgs>(this, e =>
                    {
                        keys.Add(e.Key);
                        e.PreventPartHandler();
                    }));
                    builder.CloseComponent();
                }
            }));

        string verdict = await test.DecideEditAsync(cut, 1, "backspace", string.Empty, 1);

        Assert.Equal(("stop", "Backspace"), (verdict, string.Join(",", keys)));
        Assert.Equal("12", test.OtpOptions[^1].Value);
        Assert.Equal([OtpFieldTwin.KeyPoint], test.OtpOptions[^1].Points!);
        Assert.Null(cut.Find("input").GetAttribute("onkeydown"));
    }

    [Fact(DisplayName = "port: a focus report sets data-focused, and a blur that leaves the root clears it")]
    public async Task FocusAndBlurReports()
    {
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix(p => p.Add(r => r.DefaultValue, "12"));

        await test.FocusAsync(cut, 1);
        bool focused = cut.Find("[role=group]").HasAttribute("data-focused");
        await test.BlurAsync(cut, 1);

        Assert.True(focused);
        Assert.False(cut.Find("[role=group]").HasAttribute("data-focused"));
    }

    // Issue 424: slot 0's label handle (OTP-ARIA-04) built a new FormTwin on every render while its first attach was in flight,
    // so a render in that window attached the `form` module a second time and left the first twin, and its handle, undisposed.
    // The `form` module's label attach is held; slot 0 re-renders meanwhile; once released, the slot is removed.
    [Fact(DisplayName = "port: a render while slot 0's label attach is in flight attaches the label once, and removing the slot disposes that handle")]
    [Trait("Requirement", "OTP-ARIA-04")]
    public async Task A_render_during_the_label_attach_attaches_the_label_once()
    {
        HeldLabelRuntime runtime = new();
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix();
        IRenderedComponent<OtpFieldInput> first = cut.FindComponents<OtpFieldInput>()[0];
        Assert.Equal(1, runtime.LabelAttaches);

        first.Render();
        await cut.InvokeAsync(runtime.Release);
        await test.Context.DisposeComponentsAsync();
        for (int wait = 0; wait < 500 && runtime.LabelDisposals == 0; wait++)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.Equal((1, 1), (runtime.LabelAttaches, runtime.LabelDisposals));
    }

    // Issue 424 with design point 10-132a (b): a render in that window that ends the fallback (here the root gains an
    // aria-labelledby, which names the group instead) reaches the module as one update once the attach completes, rather
    // than waiting for a later render.
    [Fact(DisplayName = "port: a render that ends slot 0's label fallback while its attach is in flight sends the change once the attach completes")]
    [Trait("Requirement", "OTP-ARIA-04")]
    public async Task A_render_that_ends_the_label_fallback_during_the_attach_sends_it_after()
    {
        HeldLabelRuntime runtime = new();
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<OtpFieldRoot> cut = test.RenderSix();
        Assert.Equal(1, runtime.LabelAttaches);

        cut.Render(p => p.AddUnmatched("aria-labelledby", "group-label"));
        cut.FindComponents<OtpFieldInput>()[0].Render();
        await cut.InvokeAsync(runtime.Release);
        for (int wait = 0; wait < 500 && runtime.LabelUpdates.Count == 0; wait++)
        {
            await Task.Delay(10, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.Equal(1, runtime.LabelAttaches);
        Assert.False(Assert.Single(runtime.LabelUpdates).Control!.LabelFallback);
    }

    // The modules' imports and attaches, answered at once except the `form` module's label attach (LabelFallback), which waits
    // for Release. BL0016 asks callers of JS interop to guard the call; this is the runtime itself, which only answers
    // (NavigationMenuRootTests' RefusingFirstAttachRuntime precedent).
#pragma warning disable BL0016
    private sealed class HeldLabelRuntime : IJSRuntime
    {
        private readonly List<TaskCompletionSource<IJSObjectReference>> held = [];
        private int labelAttaches;
        private int labelDisposals;

        public List<FormOptions> LabelUpdates { get; } = [];

        public int LabelAttaches => Volatile.Read(ref labelAttaches);

        public int LabelDisposals => Volatile.Read(ref labelDisposals);

        public void Release()
        {
            TaskCompletionSource<IJSObjectReference>[] pending;
            lock (held)
            {
                pending = [.. held];
                held.Clear();
            }

            foreach (TaskCompletionSource<IJSObjectReference> attach in pending)
            {
                attach.TrySetResult(new Handle(this, label: true));
            }
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => new((TValue)(object)new Module(this, (string)args![0]!));

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<TValue>(identifier, args);

        private static async ValueTask<TValue> Later<TValue>(Task<IJSObjectReference> attach) => (TValue)(object)await attach;

        private sealed class Module(HeldLabelRuntime runtime, string path) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args)
            {
                if (identifier != "attach")
                {
                    return new(default(TValue)!);
                }

                if (path == OtpFieldTestContext.FormModulePath && args![1] is string json && json.Contains("\"labelFallback\":true", StringComparison.Ordinal))
                {
                    Interlocked.Increment(ref runtime.labelAttaches);
                    TaskCompletionSource<IJSObjectReference> attach = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    lock (runtime.held)
                    {
                        runtime.held.Add(attach);
                    }

                    return Later<TValue>(attach.Task);
                }

                return new((TValue)(object)new Handle(runtime, label: false));
            }

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<TValue>(identifier, args);
        }

        private sealed class Handle(HeldLabelRuntime runtime, bool label) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args)
            {
                if (label && identifier == "dispose")
                {
                    Interlocked.Increment(ref runtime.labelDisposals);
                }
                else if (label && identifier == "update")
                {
                    lock (runtime.LabelUpdates)
                    {
                        runtime.LabelUpdates.Add(System.Text.Json.JsonSerializer.Deserialize((string)args![0]!, IodineJsonContext.Default.FormOptions)!);
                    }
                }

                return new(default(TValue)!);
            }

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<TValue>(identifier, args);
        }
    }
#pragma warning restore BL0016
}
