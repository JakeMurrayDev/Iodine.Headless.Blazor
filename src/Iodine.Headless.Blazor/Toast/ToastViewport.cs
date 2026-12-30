using System.Globalization;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// TST §3.3 state object (toast/viewport/ToastViewport.tsx:235-237); TST-STA-26.
/// <summary>Represents the state of a toast viewport, which the part exposes as data attributes.</summary>
/// <param name="Expanded">A value indicating whether the stack of toasts is expanded: hovered, or focused by keyboard.</param>
[PartState]
public sealed partial record ToastViewportState(bool Expanded);

// toast/viewport/ToastViewportDataAttributes.ts:5 (TST-DOM-02).
/// <summary>Provides the data attributes a toast viewport renders.</summary>
public static class ToastViewportDataAttributes
{
    /// <summary>Present while the stack of toasts is expanded.</summary>
    public const string Expanded = "data-expanded";
}

// toast/viewport/ToastViewportCssVars.ts:5 (TST-DOM-03).
/// <summary>Provides the CSS variables a toast viewport sets.</summary>
public static class ToastViewportCssVars
{
    /// <summary>The height of the first toast in the list, in pixels, once it is measured and while it is not closing.</summary>
    public const string FrontmostHeight = "--toast-frontmost-height";
}

// Base UI's Toast.Viewport (toast/viewport/ToastViewport.tsx); TST-STR-02, TST-STR-12, TST-DOM-01..05, TST-DOM-23,
// TST-ARIA-01, TST-A11Y-01, TST-A11Y-03. C# renders the host's role, live-region and label attributes, `data-expanded`
// (the M6 plan's decision 19 (a) keeps its C# writer) and `--toast-frontmost-height` (TST §16 Q2 replicated: the first
// toast's height, ending or not); the part carries no JS-owned style. The alert region for high-priority toasts follows
// the host (BuildAfterElement, ADR 02 Amendments 2026-10-22), ending toasts included (§16 Q7 replicated). The Viewport's
// listeners are the `toast` module's (ADR 04 Amendments 2026-11-18; M6 track 9b): no C# mouse, focus or key handler here
// (ADR 16 rule 6). Its handle reports hover, focus, F6, the window's focus and touches outside, which the store applies;
// it is sent the store's flags, the first focusable toast's element and each close's focus hand-off (DP3 (i), chosen by
// the user 2026-11-19). C# renders the three focus guards (TST-DOM-04, the shared renderer of DP3 (a)) while the list is
// non-empty, out of the tab order until this viewport's module has recorded the previous focus at F6; the module makes
// them tabbable in its F6 handler, F6's own event as Base UI's guards render in F6's state update, and routes their focus
// (audit F2). The previous focus is the module's, so a viewport created again starts without one (audit F8). The roots
// inside it send their stack variables through its one update (audit F4, the ToastViewportStack it cascades).
// The toast list is a template parameter beside the base's ChildContent: PartBase already declares
// `ChildContent : RenderFragment?`, so a `RenderFragment<…>` of that name throws at the first render (M6 track 9a, the DP5
// fact, pending the user).
/// <summary>
/// Represents the region that holds the toasts: a landmark and a polite live region that announces added toasts. Base
/// UI's <c>Toast.Viewport</c>; it renders a <c>div</c>.
/// </summary>
/// <typeparam name="TData">The type of the custom data the toasts carry.</typeparam>
/// <remarks>
/// Render the toasts with <see cref="ToastsContent"/>, which receives the toasts, newest first, and is rendered again
/// whenever they change.
/// </remarks>
public sealed partial class ToastViewport<TData> : PartBase<ToastViewportState>
{
    private readonly RenderFragment guardedContent;
    private readonly Action<ToastReport> onReport;
    private readonly Action onHandOff;
    private readonly ToastViewportStack stack;
    private ToastProviderContext<TData>? provider;
    private ToastPartHandle? handle;
    private ElementReference? syncedElement;
    private bool previousFocusRecorded;
    private bool synced;
    private ElementReference[]? references;
    private ElementReference? referencedFocus;
    private ElementReference? referencedHandOff;
    private int? focusRef;
    private int? handOffRef;
    private ToastHandOffOptions? handOffOptions;
    private RenderFragment? innerContent;
    private int appliedRevision;
    private ReceivedDataReader? data;
    private bool disposed;
    private StoreSelection<ToastStoreState<TData>, IReadOnlyList<ToastObject<TData>>>? toasts;
    private StoreSelection<ToastStoreState<TData>, bool>? expanded;
    private StoreSelection<ToastStoreState<TData>, bool>? focused;
    private RenderFragment? supplied;
    private RenderFragment? listContent;
    private IReadOnlyList<ToastObject<TData>>? listFor;
    private RenderFragment<IReadOnlyList<ToastObject<TData>>>? listTemplate;
    private ToastViewportState state = new(false);

    /// <summary>Initializes a new instance of the <see cref="ToastViewport{TData}"/> class.</summary>
    public ToastViewport()
    {
        guardedContent = RenderGuardedContent;
        onReport = report => _ = InvokeAsync(() => ApplyReport(report));
        onHandOff = () => _ = disposed ? Task.CompletedTask : SyncAsync();
        stack = new ToastViewportStack(() => disposed || !synced ? Task.CompletedTask : SyncAsync());
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private ToastProviderContext<TData>? ProviderContext { get; set; }

    [CascadingParameter]
    private PopupPortalContext? Portal { get; set; }

    /// <summary>Gets or sets the template that renders the toasts.</summary>
    /// <value>
    /// The template, given the toasts, newest first; or <see langword="null"/> to render
    /// <see cref="PartBase{TState}.ChildContent"/> instead.
    /// </value>
    [Parameter]
    public RenderFragment<IReadOnlyList<ToastObject<TData>>>? ToastsContent { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "div";

    /// <inheritdoc />
    protected override ToastViewportState State
    {
        get
        {
            if (state.Expanded != expanded!.Value)
            {
                state = new ToastViewportState(expanded.Value);
            }

            return state;
        }
    }

    // For the tests: the part's twin, whose reports the tests send.
    internal ToastTwin? Twin => handle?.Twin;

    // For the fixtures: completes when the viewport's handle has attached.
    internal Task TwinAttached => handle!.Attached;

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        provider = ToastProviderContext<TData>.Require(ProviderContext);
        handle = new ToastPartHandle(JSRuntime, handsOverStyle: false);
        handle.Twin.Reported += onReport;
        provider.Store.HandOffRequested += onHandOff;
        data = new ReceivedDataReader(provider.Store.Data, StateHasChanged);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        // A parameter set that does not supply ChildContent leaves this part's own content in it.
        supplied = ReferenceEquals(ChildContent, guardedContent) || (listContent is not null && ReferenceEquals(ChildContent, listContent)) ? supplied : ChildContent;
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        if (ToastsContent is { } template)
        {
            IReadOnlyList<ToastObject<TData>> list = toasts!.Value;
            if (listContent is null || !ReferenceEquals(listFor, list) || !ReferenceEquals(listTemplate, template))
            {
                listFor = list;
                listTemplate = template;
                listContent = template(list);
            }

            innerContent = listContent;
        }
        else
        {
            innerContent = supplied;
        }

        // TST-DOM-04, TST-DOM-23: the inner guards wrap the consumer's content last, so it cannot replace them.
        ChildContent = guardedContent;
        data!.Rendered(reads: ToastsContent is not null);
        base.BuildRenderTree(builder);
    }

    // Issue 316 (ADR 04 Amendments 2026-11-26): the module reads the viewport's owner window and document at its attach, so a
    // viewport inside a ToastPortal attaches after the portal moved its node (into a same-origin iframe, the frame's own).
    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        await PopupPortalContext.WhenMoved(Portal);
        if (!disposed)
        {
            synced = true;
            await SyncAsync();
        }
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            if (handle is not null)
            {
                handle.Twin.Reported -= onReport;
                handle.Dispose();
            }

            if (provider is not null)
            {
                provider.Store.HandOffRequested -= onHandOff;
                data?.Dispose();
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void SubscribeSelectors()
    {
        SelectorSubscription<ToastStoreState<TData>> subscription = SubscribeTo(provider!.Store);
        toasts = subscription.Select(ToastSelectors<TData>.Toasts);
        expanded = subscription.Select(ToastSelectors<TData>.Expanded);
        focused = subscription.Select(ToastSelectors<TData>.Focused);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        // TST-DOM-01, TST-ARIA-01: each overridable by the consumer (TST-DOM-23).
        attributes.Set("tabindex", "-1");
        attributes.Set("role", "region");
        attributes.Set("aria-live", "polite");
        attributes.Set("aria-atomic", "false");
        attributes.Set("aria-relevant", "additions text");
        attributes.Set("aria-label", "Notifications");

        // TST-DOM-03: the first toast's height when positive, before the consumer's style (RND-DOM-16).
        IReadOnlyList<ToastObject<TData>> list = toasts!.Value;
        if (list.Count > 0 && list[0].Height is > 0 and double height)
        {
            attributes.Set("style", string.Create(CultureInfo.InvariantCulture, $"{ToastViewportCssVars.FrontmostHeight}: {height}px"));
        }
    }

    // TST-DOM-04: the guard before the host element.
    /// <inheritdoc />
    protected override void BuildBeforeElement(RenderTreeBuilder builder)
    {
        if (toasts!.Value.Count > 0)
        {
            FocusGuard.Render(builder, tabbable: previousFocusRecorded);
        }
    }

    // TST-DOM-05, TST-A11Y-01, TST-A11Y-03: while the viewport is not focused and a high-priority toast is in the list,
    // ending ones included, one alert per such toast in list order, with its title and description: the rich content when
    // the toast has it, else the text (audit F5).
    /// <inheritdoc />
    protected override void BuildAfterElement(RenderTreeBuilder builder)
    {
        if (focused!.Value)
        {
            return;
        }

        IReadOnlyList<ToastObject<TData>> list = toasts!.Value;
        bool any = false;
        for (int i = 0; i < list.Count; i++)
        {
            if (list[i].Priority == ToastPriority.High)
            {
                any = true;
                break;
            }
        }

        if (!any)
        {
            return;
        }

        builder.OpenElement(0, "div");
        builder.AddAttribute(1, "style", VisuallyHidden.Style);
        for (int i = 0; i < list.Count; i++)
        {
            ToastObject<TData> toast = list[i];
            if (toast.Priority != ToastPriority.High)
            {
                continue;
            }

            builder.OpenElement(2, "div");
            builder.SetKey(toast.Id);
            builder.AddAttribute(3, "role", "alert");
            builder.AddAttribute(4, "aria-atomic", "true");
            // Audit F5: the rich content the Title and Description parts render instead of the strings, so a toast with rich
            // content alone is announced (Base UI renders the title and description nodes, ToastViewport.tsx:263-272).
            builder.OpenElement(5, "div");
            if (toast.TitleContent is { } titleContent)
            {
                builder.AddContent(6, titleContent);
            }
            else
            {
                builder.AddContent(7, toast.Title);
            }

            builder.CloseElement();
            builder.OpenElement(8, "div");
            if (toast.DescriptionContent is { } descriptionContent)
            {
                builder.AddContent(9, descriptionContent);
            }
            else
            {
                builder.AddContent(10, toast.Description);
            }

            builder.CloseElement();
            builder.CloseElement();
        }

        builder.CloseElement();
    }

    // TST-DOM-04: the guards as the host's first and last children, the consumer's content between them.
    private void RenderGuardedContent(RenderTreeBuilder builder)
    {
        bool withGuards = toasts!.Value.Count > 0;
        if (withGuards)
        {
            FocusGuard.Render(builder, tabbable: previousFocusRecorded);
        }

        // Audit F4: the roots inside send their stack variables through this viewport's update.
        builder.OpenComponent<CascadingValue<ToastViewportStack>>(1);
        builder.AddComponentParameter(2, nameof(CascadingValue<ToastViewportStack>.Value), stack);
        builder.AddComponentParameter(3, nameof(CascadingValue<ToastViewportStack>.IsFixed), true);
        builder.AddComponentParameter(4, nameof(CascadingValue<ToastViewportStack>.ChildContent), innerContent);
        builder.CloseComponent();
        if (withGuards)
        {
            FocusGuard.Render(builder, tabbable: previousFocusRecorded);
        }
    }

    // A report of the viewport's role, applied to the store; the revision it carries is sent back with the next options.
    private Task ApplyReport(ToastReport report)
    {
        if (disposed)
        {
            return Task.CompletedTask;
        }

        // TST-FOC-01, TST-FOC-13 (audit F2): the module recorded the previous focus and made the guards tabbable at F6; C#
        // renders them so from now on. A store write that does not change the focused flag renders nothing, so the render
        // is asked for then.
        ToastStore<TData> store = provider!.Store;
        bool rerender = false;
        if (report.Kind == "f6" && !previousFocusRecorded)
        {
            previousFocusRecorded = true;
            rerender = store.State.Focused;
        }

        store.ApplyViewportReport(report.Kind, report.Resume == true);
        if (rerender)
        {
            StateHasChanged();
        }

        appliedRevision = Math.Max(appliedRevision, report.Revision);
        store.OnReportApplied(report.Kind);
        return SyncAsync();
    }

    private Task SyncAsync()
    {
        // TST-FOC-13 (audit F8): a new element is a new module, with no previous focus; its attach keeps the guards out of
        // the tab order, and C# renders them so from now on.
        if (!ToastPartHandle.SameElement(Element, syncedElement))
        {
            syncedElement = Element;
            previousFocusRecorded = false;
        }

        ToastStore<TData> store = provider!.Store;
        ToastStoreState<TData> current = store.State;

        // Audit F4: the roots' stack variables, then the first focusable toast and the hand-off target, which are roots too.
        // The references are built again only when one of them changed, so a hover allocates no list.
        bool stackChanged = stack.Refresh();
        ElementReference? focusElement = store.ElementOf(store.FirstFocusableToast());
        ToastHandOff? request = store.HandOff;
        ElementReference? handOffElement = request is null ? null : store.ElementOf(request.TargetId);
        if (stackChanged || references is null || !ToastPartHandle.SameElement(focusElement, referencedFocus) || !ToastPartHandle.SameElement(handOffElement, referencedHandOff))
        {
            List<ElementReference> list = [.. stack.Elements];
            focusRef = ToastPartHandle.Reference(list, focusElement);
            handOffRef = ToastPartHandle.Reference(list, handOffElement);
            references = [.. list];
            referencedFocus = focusElement;
            referencedHandOff = handOffElement;
        }

        if (request is null)
        {
            handOffOptions = null;
        }
        else if (handOffOptions is not { } sent || sent.Revision != request.Revision || sent.TargetRef != handOffRef)
        {
            handOffOptions = new ToastHandOffOptions(request.Revision, request.TargetId is null, handOffRef);
        }

        ToastOptions options = new()
        {
            Part = ToastTwin.ViewportPart,
            Revision = appliedRevision,
            Empty = current.Toasts.Count == 0,
            Hovering = current.Hovering,
            Focused = current.Focused,
            HasEnding = current.Toasts.HasEnding,
            FocusTargetRef = focusRef,
            HandOff = handOffOptions,
            Stacks = stack.Entries.Count > 0 ? stack.Entries : null,
        };
        return handle!.SyncAsync(Element, options, references);
    }
}
