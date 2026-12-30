using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>
/// The popup attachment follows its part's element and recovers from a failed attach (the infrastructure audit's F11,
/// 2026-12-01). Base UI's popup effects take the element as a dependency, so a ref change re-runs them; a part's element
/// is re-created when a <c>Render</c> substitute switches tag or a keyed re-creation happens. A failed attach is reported
/// once, and the next render attaches again, as <c>NumberFieldScrubArea</c> does (issue 375).
/// </summary>
public sealed class PopupModuleReattachTests
{
    [Fact(DisplayName = "port: a popup part whose element is replaced attaches the popup module to the new element and disposes the old handle")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    public async Task A_popup_part_whose_element_is_replaced_attaches_to_the_new_element_and_disposes_the_old_handle()
    {
        RecordingRuntime runtime = new();
        await using PopupModuleAttachment attachment = new(runtime);

        await attachment.SyncAsync(new ElementReference("div-1"), new PopupOptions());
        await attachment.SyncAsync(new ElementReference("div-1"), new PopupOptions());
        await attachment.SyncAsync(new ElementReference("section-2"), new PopupOptions());

        Assert.Equal(["attach div-1", "dispose div-1", "attach section-2"], runtime.Calls);
    }

    [Fact(DisplayName = "port: a render after a failed attach attaches again instead of rethrowing the old failure")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    public async Task A_render_after_a_failed_attach_attaches_again_instead_of_rethrowing_the_old_failure()
    {
        RecordingRuntime runtime = new() { FailNextAttach = new JSException("Iodine: the module failed") };
        await using PopupModuleAttachment attachment = new(runtime);

        await Assert.ThrowsAsync<JSException>(() => attachment.SyncAsync(new ElementReference("popup"), new PopupOptions()));
        await attachment.SyncAsync(new ElementReference("popup"), new PopupOptions());

        Assert.Equal(["attach popup", "attach popup"], runtime.Calls);
        Assert.True(attachment.Attached.IsCompletedSuccessfully);
    }

    // The import and every attach complete at once; each attach answers a handle that records its `dispose`.
    private sealed class RecordingRuntime : IJSRuntime, IJSObjectReference
    {
        public List<string> Calls { get; } = [];

        public Exception? FailNextAttach { get; set; }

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

            return ValueTask.FromResult((TValue)(object)new Handle(this, id));
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private sealed class Handle(RecordingRuntime runtime, string id) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                if (identifier == "dispose")
                {
                    runtime.Calls.Add("dispose " + id);
                }

                return ValueTask.FromResult(default(TValue)!);
            }

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}

#pragma warning restore BL0016
