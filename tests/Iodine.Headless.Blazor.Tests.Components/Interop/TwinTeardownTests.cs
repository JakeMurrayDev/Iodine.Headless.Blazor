using Iodine.Headless.Blazor.Interop;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>
/// A twin's teardown after one of its attaches failed (the infrastructure audit's F10, 2026-12-01): on Server an attach in
/// flight fails with a <see cref="TaskCanceledException"/> when the interop call times out (a client offline longer than
/// <c>JSInteropDefaultCallTimeout</c> while the circuit is retained). Disposing the twin must still dispose every other
/// handle, so their document listeners go, and the <see cref="DotNetObjectReference{TValue}"/> the module calls back through.
/// The disposal's own calls time out the same way (the scenario suite, 2026-12-15): nobody can act on that failure, and the
/// renderer ends the circuit for a component whose disposal throws, so the teardown completes quietly.
/// </summary>
public sealed class TwinTeardownTests
{
    private static readonly TimeSpan s_bound = TimeSpan.FromSeconds(5);

    [Fact(DisplayName = "port: a twin whose attach in flight fails still disposes its other handles and its object reference")]
    [Trait("Requirement", "ADR04-reattach-in-flight")]
    public async Task A_twin_whose_attach_in_flight_fails_still_disposes_its_other_handles_and_its_object_reference()
    {
        TwoAttachRuntime runtime = new();
        TestTwin twin = new(runtime);
        Task<TwinHandle<TestTwinOptions>> failing = twin.AttachAsync("base-ui-1", new TestTwinOptions { Threshold = 1 }).AsTask();
        await twin.AttachAsync("base-ui-2", new TestTwinOptions { Threshold = 2 });
        DotNetObjectReference<TestTwin> reference = runtime.SelfReference!;
        Assert.Same(twin, reference.Value);

        Task disposal = twin.DisposeAsync().AsTask();
        runtime.FailFirstAttach(new TaskCanceledException("The interop call timed out."));
        await disposal.WaitAsync(s_bound, Xunit.TestContext.Current.CancellationToken);

        // The attach's own caller still sees its failure; the teardown does not.
        await Assert.ThrowsAsync<TaskCanceledException>(() => failing);
        Assert.Equal(["base-ui-2"], runtime.Disposed);
        Assert.Throws<ObjectDisposedException>(() => reference.Value);
    }

    // The circuit's end cancels every call still waiting for the browser's answer, and a client that is away lets it time out:
    // both reach the disposal as a canceled task, which ended the circuit.
    [Theory(DisplayName = "port: a twin whose dispose call times out while the client is away tears down quietly")]
    [Trait("Requirement", "ADR04-reattach-in-flight")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_twin_whose_dispose_call_times_out_while_the_client_is_away_tears_down_quietly(bool asTask)
    {
        const string Message = "The interop call timed out.";
        TwoAttachRuntime runtime = new() { DisposeFailure = asTask ? new TaskCanceledException(Message) : new OperationCanceledException(Message) };
        TestTwin twin = new(runtime);
        await twin.AttachAsync("base-ui-2", new TestTwinOptions { Threshold = 1 });
        await twin.AttachAsync("base-ui-3", new TestTwinOptions { Threshold = 2 });
        DotNetObjectReference<TestTwin> reference = runtime.SelfReference!;

        await twin.DisposeAsync().AsTask().WaitAsync(s_bound, Xunit.TestContext.Current.CancellationToken);

        Assert.Equal(["base-ui-2", "base-ui-3"], runtime.Disposed);
        Assert.Throws<ObjectDisposedException>(() => reference.Value);
    }

    // `attach` of base-ui-1 waits until FailFirstAttach; every other attach answers at once with a handle that records its
    // `dispose`.
    private sealed class TwoAttachRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource<IJSObjectReference> first = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public List<string> Disposed { get; } = [];

        public Exception? DisposeFailure { get; init; }

        public DotNetObjectReference<TestTwin>? SelfReference { get; private set; }

        public void FailFirstAttach(Exception exception) => first.SetException(exception);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            switch (identifier)
            {
                case "import":
                    return ValueTask.FromResult((TValue)(object)this);
                case "attach":
                    SelfReference = (DotNetObjectReference<TestTwin>)args![2]!;
                    string key = (string)args[0]!;
                    return key == "base-ui-1"
                        ? new ValueTask<TValue>(first.Task.ContinueWith(task => (TValue)task.GetAwaiter().GetResult(), TaskScheduler.Default))
                        : ValueTask.FromResult((TValue)(object)new Handle(this, key));
                default:
                    return ValueTask.FromResult(default(TValue)!);
            }
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private sealed class Handle(TwoAttachRuntime runtime, string key) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                if (identifier == "dispose")
                {
                    runtime.Disposed.Add(key);
                    if (runtime.DisposeFailure is { } failure)
                    {
                        return ValueTask.FromException<TValue>(failure);
                    }
                }

                return ValueTask.FromResult(default(TValue)!);
            }

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}

#pragma warning restore BL0016
