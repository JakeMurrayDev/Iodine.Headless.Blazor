using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>
/// ADR 04 Amendments 2026-10-29 (gap 17 of M4 track 5): an attach whose twin is disposed while it is in flight names an
/// element that may be gone; the twin yields a no-op handle, as it does when the circuit disconnects, instead of the
/// module's error surfacing in the part's OnAfterRenderAsync.
/// </summary>
public sealed class TwinAttachDisposalTests
{
    [Fact(DisplayName = "port: an attach whose twin is disposed in flight yields a no-op handle instead of the module's error")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    public async Task An_attach_whose_twin_is_disposed_in_flight_yields_a_no_op_handle()
    {
        StallingRuntime runtime = new();
        TestTwin twin = new(runtime);

        Task<TwinHandle<TestTwinOptions>> attaching = twin.AttachAsync("base-ui-1", new TestTwinOptions()).AsTask();
        ValueTask disposing = twin.DisposeAsync();
        runtime.FailAttach(new JSException("Iodine: no element for the reference"));

        TwinHandle<TestTwinOptions> handle = await attaching;
        await disposing;
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 1 });
        Assert.Equal(["import", "attach"], runtime.Calls);
    }

    // A part that stays can lose its element while the module loads: items arrive and take a menu's Empty part, or `Enabled`
    // goes off. On Server the message carries the script's stack.
    // A part whose element a callback renders has no reference and attaches by id; most such parts attach once. The page cannot tell
    // an element that left from one the callback never gave the id, so development warnings name the id.
    [Theory(DisplayName = "port: an attach whose element has left the page yields a no-op handle")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task An_attach_whose_element_has_left_the_page_yields_a_no_op_handle(bool byReference)
    {
        StallingRuntime runtime = new();
        await using TestTwin twin = new(runtime);

        Task<TwinHandle<TestTwinOptions>> attaching = (byReference ? twin.AttachAsync(new ElementReference("1"), new TestTwinOptions()) : twin.AttachAsync("base-ui-1", new TestTwinOptions())).AsTask();
        string message = byReference ? "Iodine: no element for the reference" : "Iodine: no element for id 'base-ui-1'";
        runtime.FailAttach(new JSException($"{message}\nError: {message}\n    at resolveElement"));

        TwinHandle<TestTwinOptions> handle = await attaching;
        await handle.UpdateAsync(new TestTwinOptions { Threshold = 1 });
        Assert.Equal(byReference ? ["import", "attach"] : ["import", "attach", "console.error"], runtime.Calls);
    }

    [Theory(DisplayName = "port: an attach that fails for another reason reports the error")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [InlineData("element", false, "Iodine: the module failed")]
    [InlineData("element that the part attaches again itself", true, "Iodine: no element for the reference")]
    [InlineData("id", false, "Iodine: the module failed")]
    [InlineData("id", true, "Iodine: no element for id 'base-ui-1'")]
    [Trait("Coverage", "release-readiness")]
    public async Task An_attach_that_fails_for_another_reason_reports_the_error(string target, bool throwsWhenGone, string message)
    {
        StallingRuntime runtime = new();
        await using TestTwin twin = new(runtime);

        ValueTask<TwinHandle<TestTwinOptions>> attaching = target is "id" ? throwsWhenGone ? twin.AttachOrThrowAsync("base-ui-1", new TestTwinOptions()) : twin.AttachAsync("base-ui-1", new TestTwinOptions())
            : throwsWhenGone ? twin.AttachOrThrowAsync(new ElementReference("1"), new TestTwinOptions())
            : twin.AttachAsync(new ElementReference("1"), new TestTwinOptions());
        runtime.FailAttach(new JSException(message));

        JSException reported = await Assert.ThrowsAsync<JSException>(attaching.AsTask);
        Assert.Equal(message, reported.Message);
    }

    // The module import completes at once; the attach waits until the test fails it. Every call is recorded.
    private sealed class StallingRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource<IJSObjectReference> attach = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public List<string> Calls { get; } = [];

        public void FailAttach(Exception exception) => attach.SetException(exception);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            Calls.Add(identifier);
            return identifier switch
            {
                "import" => ValueTask.FromResult((TValue)(object)this),
                "attach" => new ValueTask<TValue>(attach.Task.ContinueWith(task => (TValue)task.GetAwaiter().GetResult(), TaskScheduler.Default)),
                _ => ValueTask.FromResult(default(TValue)!),
            };
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}

#pragma warning restore BL0016
