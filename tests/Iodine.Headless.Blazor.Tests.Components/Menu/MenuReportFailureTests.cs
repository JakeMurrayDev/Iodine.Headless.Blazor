using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2, the sweep of the fire-and-forget calls (2026-12-02; ADR 05 Amendments 2026-12-02, ADR 16 rule 8): a consumer
/// callback that a module's report runs outside any part's dispatch fails into the error boundary, never into a discarded
/// task: the popup's transitions completion, the list's highlight report, a trigger guard's focus-out close and the filter
/// input's query report.
/// </summary>
public sealed class MenuReportFailureTests : BunitContext
{
    private const string Prefix = "./_content/Iodine.Headless.Blazor/js/";

    private const string KeyJson = """{"kind":"KeyboardEvent","type":"keydown","key":"ArrowDown","code":"ArrowDown","altKey":false,"ctrlKey":false,"metaKey":false,"shiftKey":false,"pointerType":null,"detail":0,"buttons":0,"target":null,"defaultPrevented":false,"timeStamp":1}""";

    private readonly BunitJSModuleInterop transitions;
    private readonly BunitJSModuleInterop composite;
    private readonly BunitJSModuleInterop popup;
    private readonly BunitJSModuleInterop filter;
    private readonly BunitJSModuleInterop filterHandle;

    public MenuReportFailureTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        transitions = ReportFailureProbes.RecordTransitions(JSInterop);
        composite = JSInterop.SetupModule(Prefix + "composite.js");
        composite.SetupModule("attach", _ => true);
        popup = JSInterop.SetupModule(Prefix + "popup.js");
        popup.SetupModule("attach", _ => true);
        filter = JSInterop.SetupModule(Prefix + "menu-filter.js");
        filterHandle = filter.SetupModule("attach", _ => true);
    }

    [Fact(DisplayName = "port: an OnOpenChangeComplete that fails after an await on the transitions module's report reaches the error boundary")]
    [Trait("Requirement", "MNU-API-04")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnOpenChangeComplete_that_fails_after_an_await_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent(Menu(onOpenChangeComplete: _ => ReportFailureProbes.FailAfterAwait("The open change completion failed on purpose."))));
        TransitionsTwin twin = await cut.InvokeAsync(() => ReportFailureProbes.PopupTransitions(transitions));

        await cut.InvokeAsync(() => twin.ReportCompletion(open: true));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The open change completion failed on purpose.", cut.Instance.Errors[0].Message);
    }

    [Fact(DisplayName = "port: an OnItemHighlighted that fails after an await on the list's highlight report reaches the error boundary")]
    [Trait("Requirement", "MNU-EVT-10")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnItemHighlighted_that_fails_after_an_await_on_the_lists_highlight_report_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent(Menu(onItemHighlighted: _ => ReportFailureProbes.FailAfterAwait("The highlight notification failed on purpose."))));
        string itemId = cut.Find("[role=menuitem]").Id!;
        CompositeTwin twin = await cut.InvokeAsync(() => CompositeTwinWhere("\"floating\":{"));

        await cut.InvokeAsync(() => twin.OnListHighlight($$"""{"index":0,"itemId":"{{itemId}}","event":{{KeyJson}},"revision":0}"""));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The highlight notification failed on purpose.", cut.Instance.Errors[0].Message);
    }

    [Fact(DisplayName = "port: an OnOpenChange that throws on a focused trigger guard's close reaches the error boundary")]
    [Trait("Requirement", "MNU-FOC-06")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnOpenChange_that_throws_on_a_focused_trigger_guards_close_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent(Menu(onOpenChange: args =>
        {
            if (!args.Value)
            {
                throw new InvalidOperationException("The guard's close failed on purpose.");
            }
        })));
        PopupTwin twin = await cut.InvokeAsync(() => ((DotNetObjectReference<PopupTwin>)popup.Invocations["attach"].Last(attach => attach.Arguments[1] is string json && json.Contains("\"trigger\":", StringComparison.Ordinal)).Arguments[2]!).Value);

        await cut.InvokeAsync(() => twin.OnGuardFocus("""{"guard":"before","event":{"kind":"FocusEvent","type":"focusin"}}"""));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The guard's close failed on purpose.", cut.Instance.Errors[0].Message);
    }

    [Fact(DisplayName = "port: a FilterProvider OnValueChange that throws on the input's query report reaches the error boundary")]
    [Trait("Requirement", "MNU-EVT-16")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_FilterProvider_OnValueChange_that_throws_on_the_inputs_query_report_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent<MenuFilterInputHost>(h => h
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> _) => throw new InvalidOperationException("The query change failed on purpose."))));
        MenuFilterTwin twin = await cut.InvokeAsync(() => ((DotNetObjectReference<MenuFilterTwin>)filter.Invocations["attach"].Last(attach => attach.Arguments[1] is string json && json.Contains("\"part\":\"input\"", StringComparison.Ordinal)).Arguments[2]!).Value);

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"ap","reason":"input-change","event":null}"""));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The query change failed on purpose.", cut.Instance.Errors[0].Message);
    }

    [Fact(DisplayName = "port: the input's update of a change of the open state that fails in the browser reaches the error boundary")]
    [Trait("Requirement", "MNU-FOC-14")]
    [Trait("Requirement", "ADR16-8")]
    public void The_inputs_update_that_fails_reaches_the_error_boundary()
    {
        filterHandle.SetupVoid("update", invocation => ((string)invocation.Arguments[0]!).Contains("\"part\":\"input\"", StringComparison.Ordinal))
            .SetException(new JSException("The update failed on purpose."));
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent<MenuFilterInputHost>(h => h
            .Add(x => x.Open, false)
            .Add(x => x.KeepMounted, true)));
        cut.WaitForAssertion(() => Assert.Contains(filter.Invocations["attach"], attach => attach.Arguments[1] is string json && json.Contains("\"part\":\"input\"", StringComparison.Ordinal)));
        MenuStore<NoPayload> store = cut.FindComponent<MenuRoot<NoPayload>>().Instance.Store;

        _ = cut.InvokeAsync(() => store.RequestOpenAsync(true, new OpenChangeEventDetails(EventReason.ImperativeAction)));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The update failed on purpose.", cut.Instance.Errors[0].Message);
    }

    // The list's texts report filters the items again inside the report, so the consumer's Filter runs synchronously on the
    // renderer's dispatcher, which runs the work inline: a throw escaped InvokeAsync to the module's interop call.
    [Fact(DisplayName = "port: a FilterProvider Filter that throws on the list's texts report reaches the error boundary")]
    [Trait("Requirement", "MNU-API-54")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_FilterProvider_Filter_that_throws_on_the_lists_texts_report_reaches_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p.AddChildContent(FilterableMenu((text, query) =>
            text == "Boom" ? throw new InvalidOperationException("The filter failed on purpose.") : text.Contains(query, StringComparison.OrdinalIgnoreCase))));
        string itemId = cut.Find("[role=menuitem]").Id!;
        MenuFilterTwin twin = await cut.InvokeAsync(() => ((DotNetObjectReference<MenuFilterTwin>)filter.Invocations["attach"].Last(attach => attach.Arguments[1] is string json && json.Contains("\"part\":\"list\"", StringComparison.Ordinal)).Arguments[2]!).Value);

        await cut.InvokeAsync(() => twin.OnTexts($$"""{"ids":["{{itemId}}"],"texts":["Boom"]}"""));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The filter failed on purpose.", cut.Instance.Errors[0].Message);
    }

    private RenderFragment FilterableMenu(Func<string, string, bool> match) => builder =>
    {
        builder.OpenComponent<MenuFilterProvider>(0);
        builder.AddComponentParameter(1, nameof(MenuFilterProvider.DefaultValue), "re");
        builder.AddComponentParameter(2, nameof(MenuFilterProvider.Filter), match);
        builder.AddComponentParameter(3, nameof(MenuFilterProvider.ChildContent), (RenderFragment)(provider =>
        {
            provider.OpenComponent<MenuRoot<NoPayload>>(0);
            provider.AddComponentParameter(1, nameof(MenuRoot<NoPayload>.DefaultOpen), true);
            provider.AddComponentParameter(2, nameof(MenuRoot<NoPayload>.ChildContent), (RenderFragment)(root =>
            {
                root.OpenComponent<MenuPortal>(0);
                root.AddComponentParameter(1, nameof(MenuPortal.ChildContent), (RenderFragment)(portal =>
                {
                    portal.OpenComponent<MenuPositioner>(0);
                    portal.AddComponentParameter(1, nameof(MenuPositioner.ChildContent), (RenderFragment)(positioner =>
                    {
                        positioner.OpenComponent<MenuPopup>(0);
                        positioner.AddComponentParameter(1, nameof(MenuPopup.ChildContent), (RenderFragment)(popup =>
                        {
                            popup.OpenComponent<MenuList>(0);
                            popup.AddComponentParameter(1, nameof(MenuList.ChildContent), (RenderFragment)(list =>
                            {
                                list.OpenComponent<MenuItem>(0);
                                list.AddComponentParameter(1, nameof(MenuItem.ChildContent), (RenderFragment)(text => text.AddContent(0, "Rename")));
                                list.CloseComponent();
                            }));
                            popup.CloseComponent();
                        }));
                        positioner.CloseComponent();
                    }));
                    portal.CloseComponent();
                }));
                root.CloseComponent();
            }));
            provider.CloseComponent();
        }));
        builder.CloseComponent();
    };

    private CompositeTwin CompositeTwinWhere(string fragment) =>
        ((DotNetObjectReference<CompositeTwin>)composite.Invocations["attach"].Last(attach => attach.Arguments[1] is string json && json.Contains(fragment, StringComparison.Ordinal)).Arguments[2]!).Value;

    private RenderFragment Menu(
        Func<bool, Task>? onOpenChangeComplete = null,
        Func<MenuItemHighlightedEventArgs, Task>? onItemHighlighted = null,
        Action<ValueChangeEventArgs<bool>>? onOpenChange = null) => builder =>
    {
        builder.OpenComponent<MenuRoot<NoPayload>>(0);
        builder.AddComponentParameter(1, nameof(MenuRoot<NoPayload>.DefaultOpen), true);
        if (onOpenChangeComplete is not null)
        {
            builder.AddComponentParameter(2, nameof(MenuRoot<NoPayload>.OnOpenChangeComplete), EventCallback.Factory.Create(this, onOpenChangeComplete));
        }

        if (onItemHighlighted is not null)
        {
            builder.AddComponentParameter(3, nameof(MenuRoot<NoPayload>.OnItemHighlighted), EventCallback.Factory.Create(this, onItemHighlighted));
        }

        if (onOpenChange is not null)
        {
            builder.AddComponentParameter(4, nameof(MenuRoot<NoPayload>.OnOpenChange), EventCallback.Factory.Create(this, onOpenChange));
        }

        builder.AddComponentParameter(5, nameof(MenuRoot<NoPayload>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<MenuTrigger<NoPayload>>(0);
            root.AddComponentParameter(1, nameof(MenuTrigger<NoPayload>.ChildContent), (RenderFragment)(text => text.AddContent(0, "Open")));
            root.CloseComponent();
            root.OpenComponent<MenuPortal>(2);
            root.AddComponentParameter(3, nameof(MenuPortal.ChildContent), (RenderFragment)(portal =>
            {
                portal.OpenComponent<MenuPositioner>(0);
                portal.AddComponentParameter(1, nameof(MenuPositioner.ChildContent), (RenderFragment)(positioner =>
                {
                    positioner.OpenComponent<MenuPopup>(0);
                    positioner.AddComponentParameter(1, nameof(MenuPopup.ChildContent), (RenderFragment)(content =>
                    {
                        content.OpenComponent<MenuItem>(0);
                        content.AddComponentParameter(1, nameof(MenuItem.ChildContent), (RenderFragment)(text => text.AddContent(0, "Rename")));
                        content.CloseComponent();
                    }));
                    positioner.CloseComponent();
                }));
                portal.CloseComponent();
            }));
            root.CloseComponent();
        }));
        builder.CloseComponent();
    };
}
