using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>
/// The <c>select</c> attachment follows its part's element and recovers from a failed attach, as the popup attachment does
/// (the Select audit's F2, 2026-12-01; the infrastructure audit's F11 for <c>PopupModuleAttachment</c>). Base UI reads the
/// elements live, so a part whose element is re-created (a <c>Render</c> substitute that switches tag, a keyed re-creation)
/// drives the new one; a failed attach is reported to the render that started it, and the next render attaches again.
/// </summary>
public sealed class SelectModuleReattachTests
{
    [Fact(DisplayName = "port: a select part whose element is replaced attaches the select module to the new element and disposes the old handle")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "SEL-POS-07")]
    public async Task A_select_part_whose_element_is_replaced_attaches_to_the_new_element_and_disposes_the_old_handle()
    {
        RecordingRuntime runtime = new();
        await using SelectModuleAttachment attachment = new(runtime);

        await attachment.SyncAsync(new ElementReference("div-1"), new SelectOptions());
        await attachment.SyncAsync(new ElementReference("div-1"), new SelectOptions());
        await attachment.SyncAsync(new ElementReference("section-2"), new SelectOptions());

        Assert.Equal(["attach div-1", "dispose div-1", "attach section-2"], runtime.Calls);
    }

    [Fact(DisplayName = "port: a render after a failed select attach attaches again instead of rethrowing the old failure")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "SEL-POS-07")]
    public async Task A_render_after_a_failed_attach_attaches_again_instead_of_rethrowing_the_old_failure()
    {
        RecordingRuntime runtime = new() { FailNextAttach = new JSException("Iodine: the module failed") };
        await using SelectModuleAttachment attachment = new(runtime);

        await Assert.ThrowsAsync<JSException>(() => attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions()));
        await attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions());

        Assert.Equal(["attach positioner", "attach positioner"], runtime.Calls);
        Assert.True(attachment.Attached.IsCompletedSuccessfully);
    }

    // The review of the Select audit's fixes (2026-12-01): a failed attach must not leave the renders that wait for the
    // attachment's first attach waiting for good; that task fails, and the next render's attach completes a fresh one.
    [Fact(DisplayName = "port: a failed select attach fails the task that waits for the attach, and the next render's attach completes a fresh one")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "SEL-POS-07")]
    public async Task A_failed_attach_fails_the_task_that_waits_for_the_attach_and_the_next_attach_completes_a_fresh_one()
    {
        RecordingRuntime runtime = new() { FailNextAttach = new JSException("Iodine: the module failed") };
        await using SelectModuleAttachment attachment = new(runtime);
        Task waiting = attachment.Attached;

        await Assert.ThrowsAsync<JSException>(() => attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions()));

        Assert.True(waiting.IsFaulted);
        await attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions());
        Assert.True(attachment.Attached.IsCompletedSuccessfully);
    }

    // The review of the Select audit's fixes (2026-12-01): a part disposed while its attach is in flight leaves no live
    // handle behind and sends nothing more. Coverage: TwinBase's disposal already disposes a handle whose attach is in flight
    // (it is in the twin's handles from the call), so the base passes; the attachment now disposes the late handle itself
    // too, which a planted fault in TwinBase's disposal (no handle disposed) shows (red against the base, green here).
    [Fact(DisplayName = "port: a select part disposed while its attach is in flight disposes the handle the attach returns and sends nothing more")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "SEL-POS-07")]
    [Trait("Coverage", "audit-2026-12-01-select-F2")]
    public async Task A_select_part_disposed_while_its_attach_is_in_flight_disposes_the_late_handle_and_sends_nothing_more()
    {
        RecordingRuntime runtime = new() { HoldAttach = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously) };
        SelectModuleAttachment attachment = new(runtime);

        Task first = attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions());
        Task waiting = attachment.SyncAsync(new ElementReference("positioner"), new SelectOptions { Open = true });
        ValueTask disposing = attachment.DisposeAsync();
        runtime.HoldAttach.SetResult();
        await first;
        await waiting;
        await disposing;

        Assert.Equal(["attach positioner", "dispose positioner"], runtime.Calls);
        Assert.Equal(0, attachment.Updates);
        Assert.True(attachment.Attached.IsCompleted);
    }

    // The import and every attach complete at once, or when HoldAttach completes; each attach answers a handle that records
    // its `dispose` and its `update`.
    private sealed class RecordingRuntime : IJSRuntime, IJSObjectReference
    {
        public List<string> Calls { get; } = [];

        public Exception? FailNextAttach { get; set; }

        public TaskCompletionSource? HoldAttach { get; set; }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            if (identifier == "import")
            {
                return ValueTask.FromResult((TValue)(object)this);
            }

            if (identifier != "attach")
            {
                return ValueTask.FromResult(default(TValue)!);
            }

            string id = ((ElementReference)args![0]!).Id;
            Calls.Add("attach " + id);
            if (FailNextAttach is { } failure)
            {
                FailNextAttach = null;
                return ValueTask.FromException<TValue>(failure);
            }

            Handle handle = new(this, id);
            return HoldAttach is { } hold
                ? new ValueTask<TValue>(hold.Task.ContinueWith(_ => (TValue)(object)handle, TaskScheduler.Default))
                : ValueTask.FromResult((TValue)(object)handle);
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private sealed class Handle(RecordingRuntime runtime, string id) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                if (identifier is "dispose" or "update")
                {
                    runtime.Calls.Add(identifier + " " + id);
                }

                return ValueTask.FromResult(default(TValue)!);
            }

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}

#pragma warning restore BL0016
