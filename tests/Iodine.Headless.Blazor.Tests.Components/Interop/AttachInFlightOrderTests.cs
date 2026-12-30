using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

// The runtime here is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>
/// The renders that wait for one attach resume in no set order: on WebAssembly the first one goes first and the others
/// newest first. A render that resumes after a newer one has sent its options sends nothing, so the module ends on the
/// options of the last render. A popup opened while its module attached could end on the options of a closed render before
/// it: no cut-out over the trigger and no scroll lock until the next change (ADR 04 Amendments 2026-12-17).
/// </summary>
public sealed class AttachInFlightOrderTests
{
    private static readonly TimeSpan s_bound = TimeSpan.FromSeconds(5);
    private static readonly ElementReference s_element = new("part");
    private static readonly ElementReference s_root = new("root");

    [Theory(DisplayName = "port: a part that changes while its module attaches ends on the last render's options, whatever order the renders resume in")]
    [InlineData("popup")]
    [InlineData("navigation-menu")]
    [InlineData("toast")]
    [InlineData("scroll-area")]
    [InlineData("menu-filter")]
    [InlineData("portal")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "PSH-PTR-05")]
    public async Task A_part_ends_on_the_last_renders_options(string module)
    {
        HeldRuntime runtime = new();
        await using Part part = Part.Create(module, runtime);

        EndAll(runtime, part, [false, false, true]);

        Assert.Equal([true], runtime.Updates.Select(part.IsOn));
    }

    // The Select attachment dropped an older render's options already (the Select audit's F2), so its case guards that.
    [Fact(DisplayName = "port: a select part that opens while its module attaches ends on the last render's options, whatever order the renders resume in")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "SEL-POS-07")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_select_part_ends_on_the_last_renders_options()
    {
        HeldRuntime runtime = new();
        await using Part part = Part.Create("select", runtime);

        EndAll(runtime, part, [false, false, true]);

        Assert.Equal([true], runtime.Updates.Select(part.IsOn));
    }

    [Theory(DisplayName = "port: a part that changes and changes back while its module attaches ends on the last render's options, whatever order the renders resume in")]
    [InlineData("popup")]
    [InlineData("select")]
    [InlineData("navigation-menu")]
    [InlineData("toast")]
    [InlineData("scroll-area")]
    [InlineData("menu-filter")]
    [InlineData("portal")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "PSH-PTR-05")]
    public async Task A_part_that_changes_back_ends_on_the_last_renders_options(string module)
    {
        HeldRuntime runtime = new();
        await using Part part = Part.Create(module, runtime);

        EndAll(runtime, part, [false, true, false]);

        Assert.DoesNotContain(runtime.Updates.TakeLast(1), part.IsOn);
    }

    [Fact(DisplayName = "port: options a popup part sends without its element stand against an older render that still waits for the attach")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "FLT-FOC-06")]
    public async Task Options_sent_without_the_element_stand_against_an_older_render()
    {
        HeldRuntime runtime = new();
        await using PopupModuleAttachment attachment = new(runtime);
        PopupOptions first = new() { Trigger = new PopupTriggerOptions { Guards = true } };
        PopupOptions answered = new() { Trigger = new PopupTriggerOptions { Guards = true, Answered = 1 } };
        Task[] calls = await Dispatcher.CreateDefault().InvokeAsync(() => new[]
        {
            AnswerAsync(),
            attachment.SyncAsync(s_element, first),
            attachment.SyncAsync(s_element, first with { }),
        });

        runtime.Release();
        await Task.WhenAll(calls).WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Contains("\"answered\":1", Assert.Single(runtime.Updates), StringComparison.Ordinal);

        async Task AnswerAsync()
        {
            await attachment.Attached;
            await attachment.UpdateAttachedAsync(answered);
        }
    }

    [Fact(DisplayName = "port: a navigation menu part whose element is replaced ends on the last render's options, also when an older render waited for the old handle's release")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "NAV-STA-12")]
    public async Task A_replaced_element_ends_on_the_last_renders_options()
    {
        HeldRuntime runtime = new();
        await using NavigationMenuModule module = new(runtime);
        ElementReference second = new("second");
        TaskCompletionSource released = new(TaskCreationOptions.RunContinuationsAsynchronously);
        runtime.Release();
        runtime.HoldDisposals(released.Task);
        Task[] calls = await Dispatcher.CreateDefault().InvokeAsync(async () =>
        {
            await module.SyncAsync(s_element, new NavigationMenuOptions { Mounted = false }, s_root);
            Task older = module.SyncAsync(second, new NavigationMenuOptions { Mounted = false }, s_root);
            await module.SyncAsync(second, new NavigationMenuOptions { Mounted = true }, s_root);
            return new[] { older };
        });

        released.SetResult();
        await Task.WhenAll(calls).WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Empty(runtime.Updates);
    }

    [Fact(DisplayName = "port: a portal that returns to its first container as the attach completes stays there")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "FLT-API-13")]
    public async Task A_portal_that_returns_to_its_first_container_stays_there()
    {
        HeldRuntime runtime = new();
        await using PopupPortalBehavior portal = new(runtime, () => { });
        NewestFirstContext context = new();
        Task[] calls = context.Run(() => new[] { SyncAsync("#first"), SyncAsync("#second") });
        runtime.Release();
        context.RunUntil(portal.Context.Moved);
        Assert.False(calls[1].IsCompleted);

        Task last = context.Run(() => SyncAsync("#first"));
        context.RunUntil(Task.WhenAll([.. calls, last]));

        Assert.Empty(runtime.Updates);

        Task SyncAsync(string container) => portal.OnAfterRenderAsync(s_element, new PortalContainerValue(container));
    }

    // The request to submit the form names the hidden input by a reference.
    [Fact(DisplayName = "port: the options a combobox part sends after its attach carry the elements they name")]
    [Trait("Requirement", "ADR04-attach-after-render")]
    [Trait("Requirement", "CMB-KEY-04")]
    public async Task Options_sent_after_the_attach_carry_their_own_references()
    {
        HeldRuntime runtime = new();
        await using ComboboxTwin twin = new(runtime);
        ComboboxHandleSync<ComboboxTwin, ComboboxOptions> sync = new();
        TwinReferences hidden = new();
        hidden.Add(s_root);
        Task[] calls = await Dispatcher.CreateDefault().InvokeAsync(() => new[]
        {
            sync.SyncAsync(twin, s_element, new ComboboxOptions { Part = ComboboxTwin.InputPart }),
            sync.SyncAsync(twin, s_element, new ComboboxOptions { Part = ComboboxTwin.InputPart, SubmitRevision = 1, SubmitFormElement = 0 }, hidden),
        });

        runtime.Release();
        await Task.WhenAll(calls).WaitAsync(s_bound, TestContext.Current.CancellationToken);

        Assert.Equal([1], runtime.UpdateReferences);
    }

    // The renders call in order while the attach is held.
    private static void EndAll(HeldRuntime runtime, Part part, bool[] renders)
    {
        NewestFirstContext context = new();
        Task[] calls = context.Run(() => renders.Select(part.Sync).ToArray());
        Assert.All(calls, call => Assert.False(call.IsCompleted));

        runtime.Release();
        Task all = Task.WhenAll(calls);
        context.RunUntil(all);
        Assert.True(all.IsCompletedSuccessfully, all.Exception?.ToString());
    }

    // One attachment, whose options are on or off.
    private sealed class Part(Func<bool, Task> sync, string on, Func<ValueTask> dispose) : IAsyncDisposable
    {
        public Func<bool, Task> Sync { get; } = sync;

        public static Part Create(string module, HeldRuntime runtime)
        {
            switch (module)
            {
                case "popup":
                    PopupModuleAttachment popup = new(runtime);
                    return new Part(
                        on => popup.SyncAsync(s_element, new PopupOptions { Positioner = new PopupPositionerOptions { Cutout = on, ScrollLock = on, ActiveTriggerId = "trigger" } }),
                        "\"scrollLock\":true",
                        popup.DisposeAsync);
                case "select":
                    SelectModuleAttachment select = new(runtime);
                    return new Part(on => select.SyncAsync(s_element, new SelectOptions { Open = on }), "\"open\":true", select.DisposeAsync);
                case "navigation-menu":
                    NavigationMenuModule navigation = new(runtime);
                    return new Part(on => navigation.SyncAsync(s_element, new NavigationMenuOptions { Mounted = on }, s_root), "\"mounted\":true", navigation.DisposeAsync);
                case "toast":
                    ToastPartHandle toast = new(runtime, handsOverStyle: false);
                    return new Part(on => toast.SyncAsync(s_element, new ToastOptions { Hovering = on }, []), "\"hovering\":true", () => Disposed(toast.Dispose));
                case "portal":
                    PopupPortalBehavior portal = new(runtime, () => { });
                    return new Part(on => portal.OnAfterRenderAsync(s_element, new PortalContainerValue(on ? "#on" : "#off")), "\"containerSelector\":\"#on\"", portal.DisposeAsync);
                case "scroll-area":
                    ScrollAreaHandle scroll = new(runtime, handsOverStyle: false);
                    return new Part(on => scroll.SyncAsync(s_element, new ScrollAreaOptions { Rtl = on }, s_root), "\"rtl\":true", () => Disposed(scroll.Dispose));
                default:
                    MenuFilterModuleAttachment filter = new(runtime);
                    return new Part(on => filter.SyncAsync(s_element, new MenuFilterOptions { Open = on }), "\"open\":true", filter.DisposeAsync);
            }
        }

        public bool IsOn(string options) => options.Contains(on, StringComparison.Ordinal);

        public ValueTask DisposeAsync() => dispose();

        private static ValueTask Disposed(Action dispose)
        {
            dispose();
            return ValueTask.CompletedTask;
        }
    }

    // Resumes what waits for one task newest first, each in a turn of its own, as WebAssembly's one thread does with every
    // waiting render but the first.
    private sealed class NewestFirstContext(Stack<(SendOrPostCallback Callback, object? State)> posted) : SynchronizationContext
    {
        public NewestFirstContext()
            : this([])
        {
        }

        public override void Post(SendOrPostCallback d, object? state)
        {
            lock (posted)
            {
                posted.Push((d, state));
            }
        }

        public T Run<T>(Func<T> action)
        {
            SynchronizationContext? previous = Current;

            // An instance per turn: a continuation never finds the context it captured, so none runs inside another's turn.
            SetSynchronizationContext(new NewestFirstContext(posted));
            try
            {
                return action();
            }
            finally
            {
                SetSynchronizationContext(previous);
            }
        }

        public void RunUntil(Task done)
        {
            DateTime end = DateTime.UtcNow + s_bound;
            while (!done.IsCompleted)
            {
                Assert.True(DateTime.UtcNow < end, "The renders did not finish.");
                if (Take() is not { } turn)
                {
                    Thread.Sleep(1);
                    continue;
                }

                Run(() =>
                {
                    turn.Callback(turn.State);
                    return 0;
                });
            }
        }

        private (SendOrPostCallback Callback, object? State)? Take()
        {
            lock (posted)
            {
                return posted.TryPop(out (SendOrPostCallback Callback, object? State) turn) ? turn : null;
            }
        }
    }

    // The import completes at once and the attach when the test releases it; the handle records its updates.
    private sealed class HeldRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource attach = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly List<string> updates = [];
        private readonly List<int> updateReferences = [];
        private Task disposed = Task.CompletedTask;

        public IReadOnlyList<string> Updates
        {
            get
            {
                lock (updates)
                {
                    return [.. updates];
                }
            }
        }

        /// <summary>Gets the number of elements each update carried.</summary>
        public IReadOnlyList<int> UpdateReferences
        {
            get
            {
                lock (updates)
                {
                    return [.. updateReferences];
                }
            }
        }

        public void Release() => attach.SetResult();

        /// <summary>Holds the release of every handle until <paramref name="released"/> completes.</summary>
        /// <param name="released">The task.</param>
        public void HoldDisposals(Task released) => disposed = released;

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            switch (identifier)
            {
                case "import":
                    return ValueTask.FromResult((TValue)(object)this);
                case "attach":
                    return new ValueTask<TValue>(attach.Task.ContinueWith(_ => (TValue)(object)this, TaskScheduler.Default));
                case "dispose":
                    return new ValueTask<TValue>(disposed.ContinueWith(_ => default(TValue)!, TaskScheduler.Default));
                case "update":
                    lock (updates)
                    {
                        updates.Add((string)args![0]!);
                        updateReferences.Add(args is [_, object[] references, ..] ? references.Length : 0);
                    }

                    break;
            }

            return ValueTask.FromResult(default(TValue)!);
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}

#pragma warning restore BL0016
