using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using Xunit;

namespace Iodine.Headless.Blazor.Tests.Components;

// ADR 04 Amendments 2026-12-30, "the focus a popup gives back before its focus manager's script has come": the keys pressed until that script came went
// to the page's body, and those behind them opened the list again and chose another item.
// BL0016 asks callers of JS interop to guard the call; these are calls of the runtime itself, which only answers.
#pragma warning disable BL0016
public sealed class FocusManagerLateScriptTests
{
    [Theory(DisplayName = "port: a popup closed before its focus manager's script has come returns the focus once, by the portal's script")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task A_close_returns_the_focus_without_the_late_script(bool webAssembly, bool unmounts)
    {
        PortalAloneRuntime runtime = webAssembly ? new InProcessRuntime() : new PortalAloneRuntime();
        PopupPortalContext portal = new();
        portal.CompleteMove();
        FocusManagerBehavior behavior = Create(runtime, portal);
        behavior.SetInputs(new FocusManagerInputs { Open = true, DomReferenceId = "trigger" });
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger" });
        ValueTask disposal = unmounts ? behavior.DisposeAsync() : ValueTask.CompletedTask;

        (string identifier, string options) = Assert.Single(runtime.Sent);
        Assert.Equal("returnFocus", identifier);
        Assert.Contains("\"domReferenceId\":\"trigger\"", options, StringComparison.Ordinal);

        runtime.Load();
        await attach;
        await disposal;
        await behavior.DisposeAsync();

        // The handle that comes with the script has no close to make up for.
        Assert.Single(runtime.Sent, static call => string.Equals(call.Identifier, "returnFocus", StringComparison.Ordinal));
        Assert.DoesNotContain(runtime.Sent, static call => call.Options.Contains("\"closedBeforeAttach\":true", StringComparison.Ordinal));
    }

    [Fact(DisplayName = "port: a popup closed before its focus manager's script has come sends its FinalFocus with the return of the focus")]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task A_close_sends_its_target()
    {
        PortalAloneRuntime runtime = new();
        await CloseAsync(runtime, null);

        (string identifier, string options) = runtime.Sent[0];
        Assert.Equal("returnFocus", identifier);
        Assert.Contains("\"returnFocusId\":\"elsewhere\"", options, StringComparison.Ordinal);
    }

    // A Select's popup stays mounted. The options of its close reached the focus manager in the next open, and turned it off: the focus left the list.
    [Fact(DisplayName = "port: a popup closed and opened again before its focus manager's script has come sends that script nothing of the close")]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task A_reopened_popup_sends_nothing_of_the_close()
    {
        PortalAloneRuntime runtime = new();
        PopupPortalContext portal = new();
        portal.CompleteMove();
        FocusManagerBehavior behavior = Create(runtime, portal);
        FocusManagerInputs open = new() { Open = true, DomReferenceId = "trigger" };
        behavior.SetInputs(open);
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger", Disabled = true });
        behavior.SetInputs(open);
        runtime.Load();
        await attach;

        Assert.Equal(["returnFocus", "attach"], runtime.Sent.Select(static call => call.Identifier));
        await behavior.DisposeAsync();
    }

    [Fact(DisplayName = "port: a popup the pointer left before its focus manager's script has come returns no focus")]
    [Trait("Requirement", "FLT-FOC-07")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_close_by_the_pointer_that_leaves_returns_no_focus()
    {
        PortalAloneRuntime runtime = new();
        await CloseAsync(runtime, new EventSnapshot { Type = "mouseleave" });

        Assert.DoesNotContain(runtime.Sent, static call => string.Equals(call.Identifier, "returnFocus", StringComparison.Ordinal));
    }

    [Fact(DisplayName = "port: a popup closed before its portal has moved asks the focus manager's script for the return of the focus")]
    [Trait("Requirement", "FLT-FOC-07")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_close_before_the_portal_moved_asks_the_focus_managers_script()
    {
        PortalAloneRuntime runtime = new();
        FocusManagerBehavior behavior = Create(runtime, new PopupPortalContext());
        behavior.SetInputs(new FocusManagerInputs { Open = true, DomReferenceId = "trigger" });
        behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger" });

        Assert.Empty(runtime.Sent);
        await behavior.DisposeAsync();
        Assert.DoesNotContain(runtime.Imports, static module => module.EndsWith("/portal.js", StringComparison.Ordinal));
    }

    // Opens a popup with a FinalFocus, closes it with the event before the script has come, and lets the script come.
    private static async Task CloseAsync(PortalAloneRuntime runtime, EventSnapshot? closeEvent)
    {
        PopupPortalContext portal = new();
        portal.CompleteMove();
        FocusManagerBehavior behavior = Create(runtime, portal);
        FocusManagerInputs open = new() { Open = true, DomReferenceId = "trigger", ReturnFocus = new FocusTargetValue("elsewhere") };
        behavior.SetInputs(open);
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        behavior.SetInputs(open with { Open = false, CloseEvent = closeEvent });
        runtime.Load();
        await attach;
        await behavior.DisposeAsync();
    }

    private static FocusManagerBehavior Create(PortalAloneRuntime runtime, PopupPortalContext portal) =>
        new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask) { Portal = portal };

    /// <summary>A page with <c>portal.js</c> alone until <see cref="Load"/>; the popup has left it by the attach.</summary>
    private class PortalAloneRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource loaded = new();

        public List<string> Imports { get; } = [];

        public List<(string Identifier, string Options)> Sent { get; } = [];

        public void Load() => loaded.TrySetResult();

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public async ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            string module = args?[0] as string ?? string.Empty;
            Imports.Add(module);
            if (!module.EndsWith("/portal.js", StringComparison.Ordinal))
            {
                await loaded.Task;
            }

            return (TValue)(object)this;
        }

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, object?[]? args) => Module<TValue>(identifier, args);

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Module<TValue>(identifier, args);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private ValueTask<TValue> Module<TValue>(string identifier, object?[]? args)
        {
            Sent.Add((identifier, string.Join(' ', args?.OfType<string>() ?? [])));
            return string.Equals(identifier, "attach", StringComparison.Ordinal) ? ValueTask.FromException<TValue>(new JSException("The element is gone.")) : ValueTask.FromResult(default(TValue)!);
        }
    }

    private sealed class InProcessRuntime : PortalAloneRuntime, IJSInProcessRuntime
    {
        public TResult Invoke<TResult>(string identifier, params object?[]? args) => throw new NotSupportedException();
    }
}
#pragma warning restore BL0016
