using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Fixtures.Client.AccessibilityFixtures;

/// <summary>
/// The base of the accessibility fixtures (tests/browser/accessibility*.spec.ts): pages composed as a consumer would
/// compose them, with labels, headings and landmarks. Renders <c>data-attached</c> once every listed handle has attached,
/// and again after a render that lists a new one (a nested popup's trigger), so a specification never presses a part
/// whose module is still loading.
/// </summary>
public abstract class AccessibilityFixtureBase : ComponentBase
{
    /// <summary>Gets a value indicating whether every listed handle has attached.</summary>
    protected bool Attached { get; private set; }

    /// <summary>Gets the attach tasks of the parts the specifications press.</summary>
    protected abstract IEnumerable<Task?> Attachments { get; }

    /// <summary>Renders the page again after a popup opened or closed, so a nested part's handle is listed.</summary>
    /// <param name="args">The root's callback arguments.</param>
    protected void OnPopupChange(ValueChangeEventArgs<bool> args)
    {
        _ = args;
        StateHasChanged();
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (!RendererInfo.IsInteractive)
        {
            return;
        }

        Task[] pending = [.. Attachments.OfType<Task>().Where(static task => !task.IsCompleted)];
        if (pending.Length > 0)
        {
            if (Attached)
            {
                Attached = false;
                StateHasChanged();
            }

            await Task.WhenAll(pending);
        }

        if (!Attached && Attachments.OfType<Task>().All(static task => task.IsCompleted))
        {
            Attached = true;
            StateHasChanged();
        }
    }
}
