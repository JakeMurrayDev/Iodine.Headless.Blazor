using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// A test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// Text typed before the <c>form</c> module attached (the scenario suite, 2026-12-15). The module keeps it and reports it
/// inside its <c>attach</c>, so on Server the report reaches C# ahead of the attach's answer.
/// </summary>
public sealed class InputHandoverTests : IDisposable
{
    private readonly FieldTestContext host = new();

    /// <inheritdoc />
    public void Dispose() => host.Dispose();

    [Fact(DisplayName = "port: text reported by the attach is not rendered over what the user types meanwhile")]
    [Trait("Requirement", "FLD-API-15")]
    public async Task Text_reported_by_the_attach_is_not_rendered_over_what_the_user_types_meanwhile()
    {
        EarlyTextRuntime runtime = new(host.Context.JSInterop.JSRuntime, "ab");
        host.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<BusyScreen<string?>> cut = host.Context.Render<BusyScreen<string?>>(p => p
            .Add(x => x.ChildContent, screen => SliderTestContext.Part<Input>(input => input
                .Add(x => x.Value, screen.Value)
                .Add(x => x.ValueChanged, screen.ValueChanged))));

        // The consumer has the text and rendered it; the page may hold more by the time that render arrives.
        Assert.Equal("ab", cut.Instance.Value);
        Assert.False(cut.Find("input").HasAttribute("value"));

        await cut.InvokeAsync(runtime.Release);

        // The module gets it as an update behind the attach, and writes it only where nothing newer was typed.
        Assert.True(await HeldAttachRuntime.SentUpdateAsync(host.Context.Renderer.Dispatcher, host.FormHandle, options =>
            FieldTestContext.Parse(options).Control is { Value: "ab", Rollback: false }));
        Assert.False(cut.Find("input").HasAttribute("value"));
    }

    private sealed class EarlyTextRuntime(IJSRuntime inner, string text) : IJSRuntime
    {
        private readonly TaskCompletionSource released = new();

        private string Text => text;

        public void Release() => released.SetResult();

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
            return args is [FieldTestContext.FormModulePath] ? new ValueTask<TValue>(WrapAsync(invocation)) : invocation;
        }

        private async Task<TValue> WrapAsync<TValue>(ValueTask<TValue> import) => (TValue)(object)new Module(this, (IJSObjectReference)(await import)!);

        private sealed class Module(EarlyTextRuntime runtime, IJSObjectReference inner) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => inner.DisposeAsync();

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
                identifier == "attach" ? new ValueTask<TValue>(AttachAsync<TValue>(cancellationToken, args)) : inner.InvokeAsync<TValue>(identifier, cancellationToken, args);

            private async Task<TValue> AttachAsync<TValue>(CancellationToken cancellationToken, object?[]? args)
            {
                ((DotNetObjectReference<FormTwin>)args![2]!).Value.OnControlReport(JsonSerializer.Serialize(
                    new FormControlReport { Type = "input", Value = runtime.Text, Validity = NativeValidity.Default, Revision = 1 },
                    IodineJsonContext.Default.FormControlReport));
                await runtime.released.Task;
                return await inner.InvokeAsync<TValue>("attach", cancellationToken, args);
            }
        }
    }
}

#pragma warning restore BL0016
