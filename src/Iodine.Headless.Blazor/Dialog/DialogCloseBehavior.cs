using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The close button every dialog family composes (dialog/close/DialogClose.tsx; ADR 08 Amendments 2026-10-27): ButtonBehavior
// plus the part's own C# onclick, the CollapsibleTrigger shape (ADR 04 §1 gives `interactions` press-to-toggle only, and a
// close does not toggle). The consumer's onclick runs first through the pipeline's chain and may veto with
// PreventPartHandler() on both modes (DLG-PTR-19, RND-EVT-02/03). While open, a click requests a close with the reason
// close-press and the click's snapshot (ADR 04 Amendments 2026-10-21); while closed it requests nothing; disabled, the button
// mechanism blocks the click (DLG-API-23, UBT-PTR-01).
/// <summary>The behavior of a dialog-family close button.</summary>
internal sealed class DialogCloseBehavior : IDisposable
{
    private readonly IJSRuntime jsRuntime;
    private readonly ILogger logger;
    private readonly ButtonDevelopmentLog developmentLog;
    private readonly PartIdGenerator idGenerator;
    private readonly Action requestRender;
    private readonly Func<Exception, Task> dispatchException;
    private EventCallback onKeyDown;
    private EventCallback onKeyUp;
    private ButtonBehavior? button;
    private IDialogRootContext? context;
    private bool nativeButton = true;
    private bool disabled;
    private IClosePart? part;

    /// <summary>Initializes a new instance of the <see cref="DialogCloseBehavior"/> class.</summary>
    /// <param name="jsRuntime">The runtime the button's twin imports its module through.</param>
    /// <param name="logger">The part's logger.</param>
    /// <param name="developmentLog">The button mechanism's development log.</param>
    /// <param name="idGenerator">The scoped id generator.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    /// <param name="dispatchException">Routes an exception to the part.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler.</param>
    public DialogCloseBehavior(IJSRuntime jsRuntime, ILogger logger, ButtonDevelopmentLog developmentLog, PartIdGenerator idGenerator, Action requestRender, Func<Exception, Task> dispatchException, EventCallback onKeyDown, EventCallback onKeyUp)
    {
        this.jsRuntime = jsRuntime;
        this.logger = logger;
        this.developmentLog = developmentLog;
        this.idGenerator = idGenerator;
        this.requestRender = requestRender;
        this.dispatchException = dispatchException;
        this.onKeyDown = onKeyDown;
        this.onKeyUp = onKeyUp;
        if (DevelopmentWarnings.IsEnabled)
        {
            button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp);
        }
    }

    /// <summary>Gets a task that completes once the button's handle has attached.</summary>
    public Task TwinAttached => button?.TwinAttached ?? Task.CompletedTask;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeydown</c> handler.</summary>
    public bool HasConsumerKeyDown => button?.HasConsumerKeyDown ?? false;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeyup</c> handler.</summary>
    public bool HasConsumerKeyUp => button?.HasConsumerKeyUp ?? false;

    /// <summary>Attaches the button's handle after the render.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The element, or <see langword="null"/> under a substitute callback.</param>
    /// <param name="id">The id the part rendered.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <returns>A task that completes when the handle has its options.</returns>
    public Task OnAfterRenderAsync(bool enabled, ElementReference? element, string? id, bool disabled)
    {
        this.disabled = disabled;
        Task named = context!.CloseParts.SyncAsync();
        if (button is null)
        {
            if (!disabled && nativeButton && !DevelopmentWarnings.IsEnabled)
            {
                return named;
            }

            button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp)
            {
                Native = nativeButton,
                FocusableWhenDisabled = null,
            };
        }

        button.Disabled = disabled;
        Task attached = button.AfterRenderAsync(enabled, element, id, composite: false);
        return named.IsCompletedSuccessfully ? attached : Task.WhenAll(named, attached);
    }

    /// <inheritdoc />
    public void Dispose()
    {
        if (part is not null)
        {
            context!.CloseParts.Remove(part);
        }

        button?.Dispose();
    }

    /// <summary>Sets the part's key handlers lazily once a consumer supplies <c>onkeydown</c> or <c>onkeyup</c>.</summary>
    /// <param name="keyDown">The part's <c>onkeydown</c> handler.</param>
    /// <param name="keyUp">The part's <c>onkeyup</c> handler.</param>
    public void SetKeyHandlers(EventCallback keyDown, EventCallback keyUp)
    {
        onKeyDown = keyDown;
        onKeyUp = keyUp;
        button?.SetKeyHandlers(keyDown, keyUp);
    }

    /// <summary>Configures the button at each parameter set.</summary>
    /// <param name="closePart">The part.</param>
    /// <param name="rootContext">The enclosing root's context.</param>
    /// <param name="nativeButton">The part's <c>NativeButton</c>.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <param name="additionalAttributes">The part's unmatched attributes.</param>
    public void Apply(IClosePart closePart, IDialogRootContext rootContext, bool nativeButton, bool disabled, IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        if (!ReferenceEquals(context, rootContext))
        {
            context?.CloseParts.Remove(closePart);
            rootContext.CloseParts.Add(closePart);
            context = rootContext;
            part = closePart;
        }

        this.nativeButton = nativeButton;
        this.disabled = disabled;
        if (button is null && (DevelopmentWarnings.IsEnabled || !nativeButton || disabled || ButtonBehavior.HasConsumerKeyHandlers(additionalAttributes)))
        {
            button = new ButtonBehavior(jsRuntime, logger, developmentLog, idGenerator, requestRender, dispatchException, onKeyDown, onKeyUp);
        }

        if (button is not null)
        {
            button.Native = nativeButton;
            button.FocusableWhenDisabled = null;
            button.Disabled = disabled;
            button.SetConsumerAttributes(additionalAttributes);
        }
    }

    /// <summary>Adds the button's attributes and the part's <c>onclick</c>.</summary>
    /// <param name="attributes">The part's attributes.</param>
    /// <param name="id">The id the part renders.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <param name="onClick">The part's own <c>onclick</c> handler.</param>
    public void AddAttributes(AttributeList attributes, string? id, bool disabled, EventCallback onClick)
    {
        this.disabled = disabled;
        attributes.Set("onclick", onClick);
        if (button is not null)
        {
            button.Disabled = disabled;
            button.AddAttributes(attributes, id, composite: false);
        }
        else
        {
            ButtonAttributeWriter.Write(attributes, nativeButton, disabled, focusableWhenDisabled: null, composite: false);
        }
    }

    /// <summary>Determines whether the consumer's handler for an event is rendered on the element.</summary>
    /// <param name="eventName">The event's attribute name in lowercase.</param>
    /// <returns><see langword="false"/> for a handler the button runs or withholds; otherwise <see langword="true"/>.</returns>
    public bool ForwardsConsumerHandler(string eventName) =>
        button is not null ? button.ForwardsConsumerHandler(eventName) : ButtonBehavior.ForwardsWhenDelegated(eventName, disabled);

    /// <summary>Requests the close of an open dialog, after the consumer's <c>onclick</c> did not veto it.</summary>
    /// <param name="e">The click's arguments.</param>
    /// <param name="disabled">The part's <c>Disabled</c>.</param>
    /// <returns>A task that completes when the request has run.</returns>
    public Task HandleClickAsync(MouseEventArgs e, bool disabled)
    {
        if (disabled || context is not { Open: true } root)
        {
            return Task.CompletedTask;
        }

        return root.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.ClosePress, EventSnapshot.FromEventArgs(e)));
    }

    /// <summary>Runs the consumer's <c>onkeydown</c> through the button.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs e) => button?.HandleKeyDownAsync(e) ?? Task.CompletedTask;

    /// <summary>Runs the consumer's <c>onkeyup</c> through the button.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs e) => button?.HandleKeyUpAsync(e) ?? Task.CompletedTask;
}
