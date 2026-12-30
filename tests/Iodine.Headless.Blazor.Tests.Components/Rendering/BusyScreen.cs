using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A consumer that owns one value, on a screen whose renders can be held back as Blazor Server holds them while ten batches
/// wait for the client's acknowledgement: the held work runs inside a render batch, where the renderer queues every render.
/// </summary>
/// <typeparam name="TValue">The type of the value.</typeparam>
public sealed class BusyScreen<TValue> : ComponentBase
{
    private Queue queue = null!;
    private bool emptied;

    /// <summary>Gets or sets the value the consumer holds.</summary>
    [Parameter]
    public TValue Value { get; set; } = default!;

    /// <summary>Gets or sets a value indicating whether the consumer keeps its value whatever a part asks for.</summary>
    [Parameter]
    public bool Refuses { get; set; }

    /// <summary>Gets or sets the screen's content.</summary>
    [Parameter]
    public RenderFragment<BusyScreen<TValue>>? ChildContent { get; set; }

    /// <summary>Gets the consumer's binding callback.</summary>
    public EventCallback<TValue> ValueChanged => EventCallback.Factory.Create<TValue>(this, value => Value = Refuses ? Value : value);

    /// <summary>Runs work whose renders are held back, then lets them run.</summary>
    /// <param name="work">The work.</param>
    /// <returns>A task that completes after the renders and what they left for after the batch.</returns>
    public async Task WhileRendersAreHeldBackAsync(Action work)
    {
        await InvokeAsync(() => queue.Run(work));
        for (int i = 0; i < 4; i++)
        {
            await InvokeAsync(() => { });
        }
    }

    /// <summary>
    /// Gives the consumer another value and runs work once the content has rendered for it, before the page has acknowledged that
    /// render: the parts' <c>OnAfterRenderAsync</c> has still to run, as on Blazor Server for a round trip.
    /// </summary>
    /// <param name="value">The value.</param>
    /// <param name="work">The work.</param>
    /// <returns>A task that completes after the acknowledgement and what it left to do.</returns>
    public async Task BeforeTheAcknowledgementAsync(TValue value, Action work)
    {
        await InvokeAsync(() => queue.Run(() =>
        {
            Value = value;
            StateHasChanged();
            RunBehind(60);
        }));
        for (int i = 0; i < 4; i++)
        {
            await InvokeAsync(() => { });
        }

        // The renderer takes the renders of a batch in turn, a level of the content at a time.
        void RunBehind(int levels) => queue.Run(levels == 0 ? work : () => RunBehind(levels - 1));
    }

    /// <summary>Takes the content off the screen.</summary>
    public void Empty()
    {
        emptied = true;
        StateHasChanged();
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.AddContent(0, emptied ? null : ChildContent?.Invoke(this));
        builder.OpenComponent<Queue>(1);
        builder.AddComponentReferenceCapture(2, captured => queue = (Queue)captured);
        builder.CloseComponent();
    }

    private sealed class Queue : ComponentBase
    {
        private Action? work;

        public void Run(Action next)
        {
            work = next;
            StateHasChanged();
        }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            Action? next = work;
            work = null;
            next?.Invoke();
        }
    }
}
