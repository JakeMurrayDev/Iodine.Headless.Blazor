using Bunit;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2, the sweep of the fire-and-forget calls (2026-12-02; ADR 05 Amendments 2026-12-02, ADR 16 rule 8): the audit of
/// 2026-12-01 observed the Combobox parts' report tasks, but a report arrives on the renderer's dispatcher, which runs the
/// work inline, so a callback that throws before any await escaped <c>InvokeAsync</c> to the module's interop call, before
/// a task existed to observe.
/// </summary>
public sealed class ComboboxReportFailureTests : IDisposable
{
    private const string Failure = "The save failed.";

    private static readonly IReadOnlyList<string> s_chips = ["apple", "cherry"];

    private readonly ComboboxTestContext test = new();
    private readonly RecordingLoggerFactory logs = new();
    private readonly TaskCompletionSource save = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: an OnOpenChangeComplete that throws synchronously on the transitions module's report reaches the error boundary")]
    [Trait("Requirement", "CMB-API-08")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnOpenChangeComplete_that_throws_synchronously_reaches_the_error_boundary()
    {
        BunitJSModuleInterop transitions = ReportFailureProbes.RecordTransitions(test.Context.JSInterop);
        IRenderedComponent<RecordingErrorBoundary> cut = test.Context.Render<RecordingErrorBoundary>(p => p
            .AddChildContent<ComboboxHarness>(h => h
                .Add(x => x.StaticItems, ["apple", "banana"])
                .Add(x => x.RootParameters, new Dictionary<string, object?>
                {
                    [nameof(ComboboxRoot<string>.DefaultOpen)] = true,
                    [nameof(ComboboxRoot<string>.OnOpenChangeComplete)] = EventCallback.Factory.Create<bool>(this, (bool _) => throw new InvalidOperationException("The open change completion threw on purpose.")),
                })));
        TransitionsTwin twin = await cut.InvokeAsync(() => ReportFailureProbes.PopupTransitions(transitions));

        await cut.InvokeAsync(() => twin.ReportCompletion(open: true));

        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        Assert.Equal("The open change completion threw on purpose.", cut.Instance.Errors[0].Message);
    }

    // ADR 05 Amendments 2026-12-30: the choice closes the popup, so the pressed item has left the page when the application's save
    // fails. A plain Blazor button's failure reaches the error boundary then (GonePartFailureTests holds the measure).
    [Theory(DisplayName = "port: the failure of an item's asynchronous onclick reaches the error boundary once after the popup left")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "CMB-EVT-12")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_items_failure_reaches_the_boundary_after_the_popup_left(bool itemStays)
    {
        BunitJSModuleInterop transitions = ReportFailureProbes.RecordTransitions(test.Context.JSInterop);
        Dictionary<string, object> click = new() { ["onclick"] = EventCallback.Factory.Create<MouseEventArgs>(new object(), _ => SaveAsync()) };
        IRenderedComponent<RecordingErrorBoundary> cut = RenderLogged(p => p
            .AddChildContent<ComboboxStaticHost>(h => h
                .Add(x => x.RootParameters, new Dictionary<string, object?> { ["DefaultOpen"] = true })
                .Add(x => x.Values, ["one", "two"])
                .Add(x => x.ItemAttributes, value => value == "one" ? click : null)));

        Task press = cut.InvokeAsync(() => cut.Find("[data-testid=item-one]").ClickAsync(new MouseEventArgs()));
        Assert.Equal("one", cut.FindComponent<ComboboxStaticHost>().Instance.Root!.Store.SelectedValue);
        if (!itemStays)
        {
            await ClosePopupAsync(cut, transitions);
            Assert.Empty(cut.FindAll("[role=option]"));
        }

        await AssertReachesTheBoundaryOnceAsync(cut);
        await press;
    }

    [Fact(DisplayName = "port: the failure of an asynchronous OnValueChange reaches the error boundary once, as thrown, after the chosen item left")]
    [Trait("Requirement", "EVD-ALG-04")]
    [Trait("Requirement", "ADR16-8")]
    public async Task An_OnValueChanges_failure_reaches_the_boundary_after_the_chosen_item_left()
    {
        BunitJSModuleInterop transitions = ReportFailureProbes.RecordTransitions(test.Context.JSInterop);
        IRenderedComponent<RecordingErrorBoundary> cut = RenderLogged(p => p
            .AddChildContent<ComboboxStaticHost>(h => h
                .Add(x => x.RootParameters, new Dictionary<string, object?>
                {
                    ["DefaultOpen"] = true,
                    ["OnValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(new object(), _ => SaveAsync()),
                })
                .Add(x => x.Values, ["one", "two"])));

        Task press = cut.InvokeAsync(() => cut.Find("[data-testid=item-one]").ClickAsync(new MouseEventArgs()));
        await ClosePopupAsync(cut, transitions);
        Assert.Empty(cut.FindAll("[role=option]"));

        await AssertReachesTheBoundaryOnceAsync(cut);
        await press;
    }

    [Fact(DisplayName = "port: an OnOpenChangeComplete that throws once the closed popup left reaches the error boundary once")]
    [Trait("Requirement", "CMB-API-08")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_completions_failure_reaches_the_boundary_after_the_popup_left()
    {
        BunitJSModuleInterop transitions = ReportFailureProbes.RecordTransitions(test.Context.JSInterop);
        IRenderedComponent<RecordingErrorBoundary> cut = RenderLogged(p => p
            .AddChildContent<ComboboxStaticHost>(h => h
                .Add(x => x.RootParameters, new Dictionary<string, object?>
                {
                    ["DefaultOpen"] = true,
                    ["OnOpenChangeComplete"] = EventCallback.Factory.Create<bool>(new object(), (bool open) =>
                    {
                        if (!open)
                        {
                            throw new InvalidOperationException(Failure);
                        }
                    }),
                })
                .Add(x => x.Values, ["one", "two"])));

        // The boundary renders its content afresh once it has the failure, so the page shows a new popup by then.
        await cut.InvokeAsync(() => cut.Find("[data-testid=item-one]").ClickAsync(new MouseEventArgs()));
        await ClosePopupAsync(cut, transitions);

        await AssertReachesTheBoundaryOnceAsync(cut);
    }

    // On Server the module reports the press after the browser took it; on WebAssembly the removal runs inside the dispatch.
    [Theory(DisplayName = "port: the failure of a chip's remove button's asynchronous onclick reaches the error boundary once after the chip left")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "CMB-PTR-10")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_chip_removes_failure_reaches_the_boundary_after_the_chip_left(bool decided)
    {
        IRenderedComponent<RecordingErrorBoundary> cut = RenderLogged(p => p
            .AddChildContent<ComboboxHarness>(h => h
                .Add(x => x.RootParameters, new Dictionary<string, object?> { ["Multiple"] = true, ["DefaultValues"] = s_chips })
                .Add(x => x.Extra, (RenderFragment)Chips)));
        await PublishChipsAsync(cut);
        ComboboxTwin remove = test.Snap(test.Combobox, "attach")
            .Where(attach => attach.Arguments[1] is string json && json.Contains("\"part\":\"chip-remove\"", StringComparison.Ordinal))
            .Select(attach => ((DotNetObjectReference<ComboboxTwin>)attach.Arguments[2]!).Value).First();

        await cut.InvokeAsync(() =>
        {
            if (decided)
            {
                remove.Decide(ComboboxTwin.RemovePoint, ComboboxTestContext.Click);
            }
            else
            {
                remove.OnRemove($$"""{"event":{{ComboboxTestContext.Click}}}""");
            }
        });
        Assert.Single(cut.FindAll("[data-testid^=chip-]"));

        await AssertReachesTheBoundaryOnceAsync(cut);
    }

    private async Task SaveAsync()
    {
        await save.Task;
        throw new InvalidOperationException(Failure);
    }

    private void Chips(RenderTreeBuilder builder)
    {
        builder.OpenComponent<ComboboxChips>(0);
        builder.AddComponentParameter(1, "ChildContent", (RenderFragment)(inner =>
        {
            inner.OpenComponent<ComboboxValue<string>>(0);
            inner.AddComponentParameter(1, nameof(ComboboxValue<>.ValuesContent), (RenderFragment<IReadOnlyList<string>>)(values => list =>
            {
                foreach (string value in values)
                {
                    list.OpenComponent<ComboboxChip>(0);
                    list.SetKey(value);
                    list.AddComponentParameter(1, "data-testid", "chip-" + value);
                    list.AddComponentParameter(2, "ChildContent", (RenderFragment)(chip =>
                    {
                        chip.OpenComponent<ComboboxChipRemove>(0);
                        chip.AddComponentParameter(1, "onclick", EventCallback.Factory.Create<MouseEventArgs>(new object(), _ => SaveAsync()));
                        chip.CloseComponent();
                    }));
                    list.CloseComponent();
                }
            }));
            inner.CloseComponent();
        }));
        builder.CloseComponent();
    }

    private IRenderedComponent<RecordingErrorBoundary> RenderLogged(Action<ComponentParameterCollectionBuilder<RecordingErrorBoundary>> parameters)
    {
        test.Context.Services.AddSingleton<ILoggerFactory>(logs);
        return test.Context.Render(parameters);
    }

    // The order of the chips, as the chips' `composite` handle reports it once they attached.
    private Task PublishChipsAsync(IRenderedComponent<RecordingErrorBoundary> cut)
    {
        JSRuntimeInvocation attach = test.Snap(test.Composite, "attach").Last(invocation => invocation.Arguments[1] is string json && json.Contains("\"registrationOnly\":true", StringComparison.Ordinal));
        CompositeTwin order = ((DotNetObjectReference<CompositeTwin>)attach.Arguments[2]!).Value;
        string ids = string.Join(',', cut.FindAll("[data-testid^=chip-]").Select(chip => "\"" + chip.Id + "\""));
        return cut.InvokeAsync(() => order.OnItemsChange("{\"ids\":[" + ids + "]}"));
    }

    private static async Task ClosePopupAsync(IRenderedComponent<RecordingErrorBoundary> cut, BunitJSModuleInterop transitions)
    {
        TransitionsTwin popup = await cut.InvokeAsync(() => ReportFailureProbes.PopupTransitions(transitions));
        await cut.InvokeAsync(() => popup.ReportCompletion(open: false));
    }

    private async Task AssertReachesTheBoundaryOnceAsync(IRenderedComponent<RecordingErrorBoundary> cut)
    {
        await cut.InvokeAsync(save.SetResult);
        cut.WaitForAssertion(() => Assert.NotEmpty(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        for (int turn = 0; turn < 5; turn++)
        {
            await cut.InvokeAsync(static () => { });
            await Task.Yield();
        }

        Exception error = Assert.Single(cut.Instance.Errors);
        Assert.IsType<InvalidOperationException>(error);
        Assert.Equal(Failure, error.Message);
        Assert.DoesNotContain(logs.Entries, entry => entry.Exception is not null);
        Assert.False(test.Context.Renderer.UnhandledException.IsCompleted);
    }
}
