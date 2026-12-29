using System.Runtime.ExceptionServices;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.RenderTree;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: a close whose render Blazor Server holds back, because ten render batches wait for the page's acknowledgement. The acknowledgement
/// that comes next runs the popup's <c>OnAfterRenderAsync</c> of the open first: C# holds the close then, and the popup has not rendered it.
/// </summary>
public sealed class HeldBackCloseTests : IAsyncLifetime
{
    private static readonly EventSnapshot s_escape = new() { Kind = EventKind.KeyboardEvent, Type = "keydown", Key = "Escape" };

    private readonly BunitContext context = new();
    private readonly BunitJSModuleInterop focusHandle;

    public HeldBackCloseTests()
    {
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        context.Services.AddIodineHeadlessBlazor();
        focusHandle = context.JSInterop.SetupModule("./_content/Iodine.Headless.Blazor/js/focus-manager.js").SetupModule("attach", _ => true);
        focusHandle.Mode = JSRuntimeMode.Loose;
    }

    /// <inheritdoc />
    public ValueTask InitializeAsync() => ValueTask.CompletedTask;

    /// <inheritdoc />
    public ValueTask DisposeAsync() => context.DisposeAsync();

    // ADR 04 Amendments 2026-12-30, "a FinalFocusResolver that renders the page": the answer has to come with the close, for the page moves the
    // focus as soon as the popup shows closed. Asked between two renders, the resolver rendered the popup while its answer was still open.
    [Theory(DisplayName = "port: a FinalFocusResolver that renders the page is asked by the popup's own closing render, and the page hears its answer with the close")]
    [Trait("Requirement", "FLT-FOC-10")]
    [InlineData("popover", true)]
    [InlineData("popover", false, Traits = ["Coverage", "release-readiness"])]
    [InlineData("menu", true, Traits = ["Coverage", "release-readiness"])]
    [InlineData("menu", false, Traits = ["Coverage", "release-readiness"])]
    [InlineData("drawer", true, Traits = ["Coverage", "release-readiness"])]
    [InlineData("drawer", false, Traits = ["Coverage", "release-readiness"])]
    [InlineData("select", true)]
    [InlineData("select", false, Traits = ["Coverage", "release-readiness"])]
    [InlineData("combobox", true)]
    [InlineData("combobox", false)]
    public async Task A_held_back_close_comes_with_the_resolvers_answer(string family, bool heldBack)
    {
        await using HeldBackRenderer renderer = new(context.Services);
        BoundCloseHost host = await renderer.RenderAsync(family);
        await renderer.AcknowledgeAsync();

        // A render whose acknowledgement is on its way as the close comes.
        await renderer.Dispatcher.InvokeAsync(() => host.SetOpen(true));
        renderer.HoldsBack = heldBack;
        await renderer.Dispatcher.InvokeAsync(() => RequestCloseAsync(renderer, family));
        renderer.HoldsBack = false;
        await renderer.AcknowledgeAsync();

        Assert.Equal([InteractionType.Keyboard], host.Calls);
        Assert.NotEmpty(ClosingOptions());
        Assert.All(ClosingOptions(), options => Assert.Contains("\"returnFocusId\":\"elsewhere\"", options, StringComparison.Ordinal));
    }

    private static Task RequestCloseAsync(HeldBackRenderer renderer, string family)
    {
        OpenChangeEventDetails details = new(EventReason.EscapeKey, s_escape);
        return family switch
        {
            "popover" => renderer.Find<PopoverRoot<NoPayload>>().Store.RequestOpenAsync(false, details),
            "menu" => renderer.Find<MenuRoot<NoPayload>>().Store.RequestOpenAsync(false, details),
            "drawer" => renderer.Find<DrawerRoot<NoPayload>>().Store.RequestOpenAsync(false, details),
            "select" => renderer.Find<SelectRoot<string>>().Store.RequestOpenAsync(false, details),
            _ => renderer.Find<ComboboxRoot<string>>().Store.RequestOpenAsync(false, details),
        };
    }

    // The options the focus manager's handle was sent for the close, in order.
    private List<string> ClosingOptions() =>
        [.. focusHandle.Invocations.SelectMany(call => call.Arguments).OfType<string>().Where(text => text.Contains("\"closeInteractionType\":\"keyboard\"", StringComparison.Ordinal))];

    /// <summary>A renderer that queues every render while it <see cref="HoldsBack"/>, and answers a render only on <see cref="AcknowledgeAsync"/>, as Blazor Server's.</summary>
    private sealed class HeldBackRenderer : Renderer
    {
        private readonly List<IComponent> components;
        private readonly Queue<TaskCompletionSource> unacknowledged = new();

        public HeldBackRenderer(IServiceProvider services)
            : this(services, [])
        {
        }

        private HeldBackRenderer(IServiceProvider services, List<IComponent> components)
            : base(services, NullLoggerFactory.Instance, new Recorder(services, components)) => this.components = components;

        /// <inheritdoc />
        public override Dispatcher Dispatcher { get; } = Dispatcher.CreateDefault();

        /// <summary>Gets or sets a value indicating whether renders wait.</summary>
        public bool HoldsBack { get; set; }

        /// <inheritdoc />
        protected override RendererInfo RendererInfo { get; } = new("Server", isInteractive: true);

        public TComponent Find<TComponent>() => components.OfType<TComponent>().Single();

        public Task<BoundCloseHost> RenderAsync(string family) => Dispatcher.InvokeAsync(() =>
        {
            BoundCloseHost host = (BoundCloseHost)InstantiateComponent(typeof(BoundCloseHost));
            _ = RenderRootComponentAsync(AssignRootComponentId(host), ParameterView.FromDictionary(new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                [nameof(BoundCloseHost.Family)] = family,
                [nameof(BoundCloseHost.Own)] = true,
                [nameof(BoundCloseHost.Renders)] = true,
            }));
            return host;
        });

        /// <summary>Answers every render there is, oldest first, until none is left; each answer lets held back renders run, as on Blazor Server.</summary>
        /// <returns>A task that completes once the page is quiet.</returns>
        public async Task AcknowledgeAsync()
        {
            for (int quiet = 0; quiet < 3; quiet++)
            {
                await Dispatcher.InvokeAsync(() =>
                {
                    while (unacknowledged.TryDequeue(out TaskCompletionSource? next))
                    {
                        quiet = 0;
                        next.SetResult();
                        ProcessPendingRender();
                    }
                });
                await Task.Yield();
            }
        }

        /// <inheritdoc />
        protected override void HandleException(Exception exception) => ExceptionDispatchInfo.Throw(exception);

        /// <inheritdoc />
        protected override void ProcessPendingRender()
        {
            if (!HoldsBack)
            {
                base.ProcessPendingRender();
            }
        }

        /// <inheritdoc />
        protected override Task UpdateDisplayAsync(in RenderBatch renderBatch)
        {
            TaskCompletionSource answer = new();
            unacknowledged.Enqueue(answer);
            return answer.Task;
        }

        private sealed class Recorder(IServiceProvider services, List<IComponent> components) : IComponentActivator
        {
            public IComponent CreateInstance(Type componentType)
            {
                IComponent component = (IComponent)ActivatorUtilities.CreateInstance(services, componentType);
                components.Add(component);
                return component;
            }
        }
    }
}
