using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// toast/provider/ToastProviderContext.ts:9-15 (TST-EDGE-01): the Provider's store, which the Viewport, Root, Close and
// Positioner read. Base UI's message names `useToastManager`, a hook the port does not have; the port's names the Provider
// (a dated deviation note on TST-EDGE-01).
internal sealed class ToastProviderContext<TData>(ToastStore<TData> store)
{
    internal const string MissingMessage = "Iodine: `ToastProviderContext` is missing. Toast parts must be used within `<ToastProvider>`.";

    public ToastStore<TData> Store { get; } = store;

    public static ToastProviderContext<TData> Require(ToastProviderContext<TData>? context) => context ?? throw new InvalidOperationException(MissingMessage);
}

// Base UI's Toast.Provider (toast/provider/ToastProvider.tsx); TST-STR-01, TST-API-01..05, TST-EDGE-05, TST-EDGE-06,
// TST-EDGE-09. It renders no element (the TooltipProvider shape). ADR 05 Amendments 2026-11-18 item 3 (chosen by the user
// 2026-11-18) and 2026-12-01 (audit F1):
// - one store per Provider instance, created once (DP2, settled by the orchestrator 2026-11-18);
// - the cascaded manager, the useToastManager equivalent, is a manager of the Provider's own that only this Provider
//   subscribes to, so its calls act on this store alone and its Toasts and Changed are this store's (useToastManager.ts:9-23,
//   which returns the nearest store's methods; TST-STR-01, TST-API-05);
// - the Provider also acts on the calls of an outside manager: the Manager parameter (Base UI's toastManager prop), else
//   the one registered for the scope, so a manager injected outside the tree reaches it (TST-API-03, TST-EDGE-05);
// - it subscribes in OnInitialized when the render is interactive, earlier than Base UI's after-paint, so an add made by a
//   descendant's first render is seen; it does not subscribe during prerendering, where an add is lost;
// - a change of Manager unsubscribes from the previous manager and subscribes to the new one (TST-API-03); the cascaded
//   manager does not change;
// - Timeout and Limit are written to the store in OnParametersSet, before any descendant renders (TST-API-04; ADR 01's
//   UTL-STA-19..22 row), and a parameter set that fails before OnParametersSet writes nothing (TST-EDGE-09, design point
//   9, settled by the orchestrator 2026-11-18);
// - the timers run on the scope's TimeProvider, else the system's, and its disposal clears them (TST-EDGE-06);
// - an exception from work posted to the renderer that no caller can observe, a manager call made off its context, a
//   timer's close or a task's settlement, goes to the renderer's exception dispatch (audit F9).
// Its generic shape is M6 track 9a design point 5, pending the user.
/// <summary>
/// Provides toasts to its content: it holds its toasts and cascades a manager that acts on them. Base UI's
/// <c>Toast.Provider</c>; it renders no element.
/// </summary>
/// <typeparam name="TData">The type of the custom data the toasts carry.</typeparam>
/// <remarks>
/// <para>
/// Its content receives a <see cref="ToastManager{TData}"/> as a cascading value, the provider's own: its calls act on
/// this provider's toasts only, and its <see cref="ToastManager{TData}.Toasts"/> and
/// <see cref="ToastManager{TData}.Changed"/> are this provider's. Two providers are independent.
/// </para>
/// <para>
/// The provider also acts on the calls of <see cref="Manager"/>, else of the manager registered for the application
/// (<c>AddIodineHeadlessBlazor</c> registers a <see cref="ToastManager"/>, which can be injected anywhere, outside the provider
/// included). Every provider given the same manager, or using the registered one, acts on its calls.
/// </para>
/// <para>
/// It starts receiving calls when it is first rendered interactively, so a toast added by its content's first render is
/// shown. While it is prerendered it receives none, and a toast added then is not shown.
/// </para>
/// </remarks>
[CascadingTypeParameter(nameof(TData))]
public sealed class ToastProvider<TData> : ComponentBase, IDisposable
{
    private ToastStore<TData>? store;
    private ToastProviderContext<TData>? context;
    private ToastManager<TData>? own;
    private ToastProviderLink<TData>? ownLink;
    private ToastManager<TData>? outside;
    private ToastProviderLink<TData>? outsideLink;
    private ToastManager<TData>? registered;
    private bool registeredResolved;
    private RenderFragment? cascadedContent;
    private RenderFragment? cascade;
    private Func<Exception, Task>? fault;
    private ILogger? failureLogger;

    [Inject]
    private IServiceProvider Services { get; set; } = null!;

    /// <summary>Gets or sets how long a toast stays before it is dismissed automatically.</summary>
    /// <value>
    /// The delay used by every toast that has no <c>Timeout</c> of its own, or <see langword="null"/> (the default) for
    /// 5000 milliseconds. A delay of zero keeps such toasts until they are closed. A change applies to timers started after it.
    /// </value>
    [Parameter]
    public Duration? Timeout { get; set; }

    /// <summary>Gets or sets the number of toasts shown at once.</summary>
    /// <value>
    /// The limit; the default is 3. Older toasts beyond it stay rendered but are marked limited and made inert. Zero
    /// limits every toast.
    /// </value>
    [Parameter]
    public int Limit { get; set; } = 3;

    /// <summary>Gets or sets a manager whose calls the provider acts on, beside those of the manager it cascades.</summary>
    /// <value>
    /// The manager, or <see langword="null"/> (the default) for the one registered for the application, if any. Its calls
    /// reach every provider it is given to.
    /// </value>
    [Parameter]
    public ToastManager<TData>? Manager { get; set; }

    /// <summary>Gets or sets the content.</summary>
    /// <value>The child content, or <see langword="null"/>.</value>
    [Parameter]
    public RenderFragment? ChildContent { get; set; }

    // For the tests and the fixtures: the provider's store.
    internal ToastStore<TData> Store => store!;

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        TimeProvider time = Services.GetService<TimeProvider>() ?? TimeProvider.System;
        fault = Fault;
        failureLogger = Services.GetService<PartIdGenerator>()?.ConsumerFailureLogger;
        store = new ToastStore<TData>(ToastStore<TData>.ProviderTimeout(Timeout), Limit, time, Post);
        context = new ToastProviderContext<TData>(store);

        // TST-STR-01, TST-API-05: the useToastManager equivalent, whose only subscriber is this provider.
        own = new ToastManager<TData>();
        ownLink = RendererInfo.IsInteractive ? new ToastProviderLink<TData>(own, store, InvokeAsync, fault) : null;
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        store!.SyncProviderProps(ToastStore<TData>.ProviderTimeout(Timeout), Limit);

        // ADR 16 rule 11: the app may have changed a toast's data in place before it rendered the provider.
        if (cascade is not null && ParameterChange.InPlace<TData>() && typeof(TData) != typeof(NoPayload) && store.State.Toasts.Count > 0)
        {
            store.Data.Receive();
        }

        ToastManager<TData>? next = Manager ?? Registered();
        if (!ReferenceEquals(next, outside))
        {
            outside = next;
            outsideLink?.Dispose();
            outsideLink = RendererInfo.IsInteractive && next is not null ? new ToastProviderLink<TData>(next, store, InvokeAsync, fault) : null;
        }

        if (cascade is null || !ReferenceEquals(cascadedContent, ChildContent))
        {
            cascadedContent = ChildContent;
            cascade = Cascade(context!, own!, cascadedContent);
        }
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder) => builder.AddContent(0, cascade);

    /// <inheritdoc />
    protected override void OnAfterRender(bool firstRender) => store!.Data.AfterRender();

    /// <inheritdoc />
    public void Dispose()
    {
        ownLink?.Dispose();
        ownLink = null;
        outsideLink?.Dispose();
        outsideLink = null;
        store?.Dispose();
    }

    // The provider context and the provider's own manager, both fixed for its lifetime (IOD2001).
    private static RenderFragment Cascade(ToastProviderContext<TData> context, ToastManager<TData> manager, RenderFragment? content) => builder =>
    {
        builder.OpenComponent<CascadingValue<ToastProviderContext<TData>>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<ToastProviderContext<TData>>.Value), context);
        builder.AddComponentParameter(2, nameof(CascadingValue<ToastProviderContext<TData>>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<ToastProviderContext<TData>>.ChildContent), (RenderFragment)(inner =>
        {
            inner.OpenComponent<CascadingValue<ToastManager<TData>>>(0);
            inner.AddComponentParameter(1, nameof(CascadingValue<ToastManager<TData>>.Value), manager);
            inner.AddComponentParameter(2, nameof(CascadingValue<ToastManager<TData>>.IsFixed), true);
            inner.AddComponentParameter(3, nameof(CascadingValue<ToastManager<TData>>.ChildContent), content);
            inner.CloseComponent();
        }));
        builder.CloseComponent();
    };

    // Audit F9: the store's own work on the renderer, a timer's close or a task's settlement, which no caller observes: an
    // exception it throws, at once (on the context, or WebAssembly's inline dispatcher) or in the posted task, goes to the
    // renderer's exception dispatch, so an error boundary receives it.
    private Task Post(Action action)
    {
        Task task;
        try
        {
            task = InvokeAsync(action);
        }
        catch (Exception exception)
        {
            return fault!(exception);
        }

        if (!task.IsCompletedSuccessfully)
        {
            ToastProviderLink<TData>.ObserveFault(task, fault!);
        }

        return task;
    }

    // The review of audit F9 (2026-12-01): work posted before the disposal can fault after it (a task settled later, a call
    // posted from another thread), and the renderer refuses a component it no longer has. Such a fault is logged as an unhandled
    // error, as every other owner that is gone has its failure logged (ADR 05 Amendments 2026-12-30); it was dropped before.
    private Task Fault(Exception exception) => ConsumerTasks.DispatchOrLogAsync(DispatchExceptionAsync, exception, failureLogger);

    // The scope's manager for this data type, read once: the default ToastManager that AddIodineHeadlessBlazor registers, or a
    // consumer's own registration of ToastManager<TData>; null when there is none.
    private ToastManager<TData>? Registered()
    {
        if (!registeredResolved)
        {
            registeredResolved = true;
            registered = typeof(TData) == typeof(NoPayload) && Services.GetService<ToastManager>() is ToastManager<TData> scoped
                ? scoped
                : Services.GetService<ToastManager<TData>>();
        }

        return registered;
    }
}
