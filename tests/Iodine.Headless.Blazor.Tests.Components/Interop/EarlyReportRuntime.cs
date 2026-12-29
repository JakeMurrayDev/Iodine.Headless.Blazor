using Microsoft.JSInterop;

// A test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A runtime whose <paramref name="module"/> reports to its twin inside its first <c>attach</c>, as a module does with what
/// the user typed before it listened, and answers that attach only once released: Server's order, where the report reaches C#
/// ahead of the answer.
/// </summary>
/// <typeparam name="TTwin">The type of the twin.</typeparam>
/// <param name="inner">The runtime that records the calls.</param>
/// <param name="module">The path of the module.</param>
/// <param name="report">The reports the attach makes.</param>
internal sealed class EarlyReportRuntime<TTwin>(IJSRuntime inner, string module, Action<TTwin> report) : IJSRuntime
    where TTwin : class
{
    private readonly TaskCompletionSource released = new();
    private bool reported;

    /// <summary>Answers the attach.</summary>
    public void Release() => released.SetResult();

    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
    {
        ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
        return args is [string path] && path == module ? new ValueTask<TValue>(WrapAsync(invocation)) : invocation;
    }

    private async Task<TValue> WrapAsync<TValue>(ValueTask<TValue> import) => (TValue)(object)new Module(this, (IJSObjectReference)(await import)!);

    private sealed class Module(EarlyReportRuntime<TTwin> runtime, IJSObjectReference inner) : IJSObjectReference
    {
        public ValueTask DisposeAsync() => inner.DisposeAsync();

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
            identifier == "attach" && !runtime.reported && args is [_, _, DotNetObjectReference<TTwin> twin, ..]
                ? new ValueTask<TValue>(AttachAsync<TValue>(twin.Value, cancellationToken, args))
                : inner.InvokeAsync<TValue>(identifier, cancellationToken, args);

        private async Task<TValue> AttachAsync<TValue>(TTwin twin, CancellationToken cancellationToken, object?[]? args)
        {
            runtime.reported = true;
            runtime.ReportTo(twin);
            await runtime.released.Task;
            return await inner.InvokeAsync<TValue>("attach", cancellationToken, args);
        }
    }

    private void ReportTo(TTwin twin) => report(twin);
}

#pragma warning restore BL0016
