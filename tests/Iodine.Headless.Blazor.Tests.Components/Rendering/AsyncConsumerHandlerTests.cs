using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// The handler chain with asynchronous substitute and consumer handlers (RND-EVT-02/03/04, ADR 04 §3; the infrastructure
/// audit's F1 and F2, 2026-12-01). Base UI's <c>mergeEventHandlers</c> calls its own handler as soon as the consumer's
/// returns and never awaits the promise (<c>merge-props/mergeProps.ts:218-237</c>): only the synchronous part of a handler
/// can veto, the part acts at once, and the rest of the consumer's handler runs on, its failure still reaching the renderer.
/// </summary>
public sealed class AsyncConsumerHandlerTests : BunitContext
{
    public AsyncConsumerHandlerTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    [Fact(DisplayName = "port: a consumer onclick still awaiting its task does not hold the toggle's press")]
    [Trait("Requirement", "RND-EVT-02")]
    [Trait("Requirement", "TGL-PTR-01")]
    public async Task A_consumer_onclick_still_awaiting_its_task_does_not_hold_the_toggles_press()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        List<string> log = [];
        IRenderedComponent<Toggle> cut = Render<Toggle>(p => p
            .Add(x => x.DefaultPressed, false)
            .Add(x => x.OnPressedChange, args => log.Add($"toggle:{args.Value}"))
            .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async _ =>
            {
                log.Add("consumer");
                await pending.Task;
                log.Add("consumer done");
            })));
        Assert.Equal("false", cut.Find("button").GetAttribute("aria-pressed"));

        Task click = cut.Find("button").ClickAsync(new MouseEventArgs());

        Assert.Equal(["consumer", "toggle:True"], log);
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-pressed"));
        Assert.False(click.IsCompleted);

        pending.SetResult();
        await click;
        Assert.Equal(["consumer", "toggle:True", "consumer done"], log);
    }

    [Fact(DisplayName = "port: a menu item whose onclick awaits a pending task closes the menu at the click")]
    [Trait("Requirement", "RND-EVT-02")]
    [Trait("Requirement", "MNU-PTR-15")]
    public async Task A_menu_item_whose_onclick_awaits_a_pending_task_closes_the_menu_at_the_click()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<AsyncConsumerMenuHost> cut = Render<AsyncConsumerMenuHost>(p => p.Add(x => x.Click, async _ => await pending.Task));
        Assert.Equal("true", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));

        Task click = cut.Find("#item").ClickAsync(new MouseEventArgs());

        Assert.Equal(["False:ItemPress"], cut.Instance.OpenChanges);
        Assert.Equal("false", cut.Find("[data-testid=trigger]").GetAttribute("aria-expanded"));

        pending.SetResult();
        await click;
    }

    // A guard of the veto the base already honoured (a coverage title): red with a planted fault that ignores the veto.
    [Fact(DisplayName = "port: a PreventPartHandler() in the synchronous part of an asynchronous consumer handler vetoes the part")]
    [Trait("Requirement", "RND-EVT-04")]
    [Trait("Coverage", "audit-2026-12-01")]
    public async Task A_veto_in_the_synchronous_part_of_an_asynchronous_consumer_handler_vetoes_the_part()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<Toggle> cut = Render<Toggle>(p => p
            .Add(x => x.DefaultPressed, false)
            .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async e =>
            {
                e.PreventPartHandler();
                await pending.Task;
            })));

        Task click = cut.Find("button").ClickAsync(new MouseEventArgs());
        Assert.Equal("false", cut.Find("button").GetAttribute("aria-pressed"));

        pending.SetResult();
        await click;
        Assert.Equal("false", cut.Find("button").GetAttribute("aria-pressed"));
    }

    [Fact(DisplayName = "port: a PreventPartHandler() after the consumer handler's first await does not veto the part")]
    [Trait("Requirement", "RND-EVT-04")]
    public async Task A_veto_after_the_consumer_handlers_first_await_does_not_veto_the_part()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        IRenderedComponent<Toggle> cut = Render<Toggle>(p => p
            .Add(x => x.DefaultPressed, false)
            .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async e =>
            {
                await pending.Task;
                e.PreventPartHandler();
            })));

        Task click = cut.Find("button").ClickAsync(new MouseEventArgs());
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-pressed"));

        pending.SetResult();
        await click;
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-pressed"));
    }

    [Fact(DisplayName = "port: a pending substitute handler holds neither the consumer's handler nor the part's")]
    [Trait("Requirement", "RND-EVT-02")]
    public async Task A_pending_substitute_handler_holds_neither_the_consumers_handler_nor_the_parts()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        List<string> log = [];
        IRenderedComponent<SampleRoot> cut = Render<SampleRoot>(p => p
            .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), _ => log.Add("consumer")))
            .Add(x => x.Render, (RenderFragment)(builder =>
            {
                builder.OpenElement(0, "div");
                builder.AddAttribute(1, "onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async _ =>
                {
                    log.Add("substitute");
                    await pending.Task;
                }));
                builder.CloseElement();
            })));

        Task click = cut.Find("div").ClickAsync(new MouseEventArgs());

        Assert.Equal(["substitute", "consumer"], log);
        Assert.Equal(1, cut.Instance.HandlerRuns);
        Assert.False(click.IsCompleted);

        pending.SetResult();
        await click;
    }

    [Fact(DisplayName = "port: the failure of an asynchronous consumer handler's rest reaches the renderer after the part acted")]
    [Trait("Requirement", "ADR16-8")]
    public async Task The_failure_of_an_asynchronous_consumer_handlers_rest_reaches_the_renderer_after_the_part_acted()
    {
        TaskCompletionSource pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        Task<Exception> unhandled = Renderer.UnhandledException;
        IRenderedComponent<Toggle> cut = Render<Toggle>(p => p
            .Add(x => x.DefaultPressed, false)
            .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async _ =>
            {
                await pending.Task;
                throw new InvalidOperationException("The consumer's rest failed on purpose.");
            })));

        Task click = cut.Find("button").ClickAsync(new MouseEventArgs());
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-pressed"));
        Assert.False(unhandled.IsCompleted);

        pending.SetResult();
        await click;
        Exception error = await unhandled.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("The consumer's rest failed on purpose.", error.Message);
    }

    [Fact(DisplayName = "port: a consumer delegate with no receiver whose task completes off the renderer leaves the part on the renderer")]
    [Trait("Requirement", "RND-EVT-02")]
    public async Task A_consumer_delegate_with_no_receiver_whose_task_completes_off_the_renderer_leaves_the_part_on_the_renderer()
    {
        // A non-capturing lambda's target is the compiler's closure class, which is no IHandleEvent: the delegate gets no
        // receiver, so nothing brings the chain back to the renderer's context but the chain itself (audit F2).
        Task<Exception> unhandled = Renderer.UnhandledException;
        IRenderedComponent<Toggle> cut = Render<Toggle>(p => p
            .Add(x => x.DefaultPressed, false)
            .AddUnmatched("onclick", (Func<MouseEventArgs, Task>)(_ => Task.Delay(20))));

        await cut.Find("button").ClickAsync(new MouseEventArgs());

        Assert.False(unhandled.IsCompleted, unhandled.IsCompleted ? (await unhandled).ToString() : null);
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-pressed"));
    }

    // The review of the audit's fixes, item 4: a dispatch whose consumer handler's rest fails and whose part handler throws
    // too reports both, as two handlers of one event that both throw would each surface in Base UI.
    [Fact(DisplayName = "port: when the consumer handler's rest and the part's handler both fail, both failures reach the error boundary")]
    [Trait("Requirement", "ADR16-8")]
    [Trait("Requirement", "RND-EVT-02")]
    public async Task When_the_consumer_handlers_rest_and_the_parts_handler_both_fail_both_failures_reach_the_error_boundary()
    {
        IRenderedComponent<RecordingErrorBoundary> cut = Render<RecordingErrorBoundary>(p => p
            .AddChildContent<SampleRoot>(s => s
                .Add(x => x.ThrowOnClick, true)
                .AddUnmatched("onclick", EventCallback.Factory.Create<MouseEventArgs>(new Receiver(), async _ =>
                {
                    // The next turn of the renderer's: a failure that comes later no longer holds the part's back (ADR 05 Amendments 2026-12-30).
                    await Task.Yield();
                    throw new InvalidOperationException("The consumer's rest failed on purpose.");
                }))));

        await cut.Find("div").ClickAsync(new MouseEventArgs());

        // One dispatch: an error boundary disposes its subtree at the first exception, so both failures travel together.
        cut.WaitForAssertion(() => Assert.Single(cut.Instance.Errors), TimeSpan.FromSeconds(5));
        AggregateException both = Assert.IsAssignableFrom<AggregateException>(cut.Instance.Errors[0]);
        Assert.Equal(
            ["The consumer's rest failed on purpose.", "SampleRoot click failed on purpose."],
            both.InnerExceptions.Select(error => error.Message));
    }

    private sealed class Receiver : IHandleEvent
    {
        /// <inheritdoc />
        public Task HandleEventAsync(EventCallbackWorkItem item, object? arg) => item.InvokeAsync(arg);
    }
}
