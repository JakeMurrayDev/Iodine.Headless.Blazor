using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// A consumer that owns one value, on a screen whose renders can be held back as Blazor Server holds them while ten batches
/// wait for the client's acknowledgement: the held work runs inside a render batch, where the renderer queues every render.
/// </summary>
/// <typeparam name="TValue">The type of the value.</typeparam>
internal sealed class BusyScreen<TValue> : ComponentBase
{
    private Queue queue = null!;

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

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.AddContent(0, ChildContent?.Invoke(this));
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
