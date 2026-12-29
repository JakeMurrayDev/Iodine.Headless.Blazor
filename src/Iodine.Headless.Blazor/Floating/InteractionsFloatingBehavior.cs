using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// Design points 2 and 8 of M4 track 3 (the floating role; Floating/; both settled by the orchestrator 2026-10-27): the floating element (a Positioner, or Dialog's Popup) carries the inside-press marks, the floating keydown
// and the hover leave (FLT-DIS-04/12, FLT-KEY-01, FLT-PTR-23/24), and publishes the tree node's context (FLT-STR-08). The
// Positioner carries a second handle (positioning's), so the attach order of the two is pinned by an L4 title. Inside a
// portal the first attach awaits the portal's move (PopupPortalContext.WhenMoved; design point 3 of M4 track 1, settled by
// the orchestrator 2026-10-27), or only its sending where the popup has Close parts (2026-12-30).
/// <summary>The floating element's handle on the <c>interactions</c> module: its tree node, its hover close and its requests.</summary>
internal sealed class InteractionsFloatingBehavior : IAsyncDisposable
{
    private readonly Func<OpenChangeRequest, Task<bool>> requestOpenChange;
    private readonly Func<Exception, Task> dispatchException;
    private readonly InteractionsAttachment attachment;
    private CloseParts? closeParts;
    private Func<Task>? closePartsSender;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="InteractionsFloatingBehavior"/> class.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="requestOpenChange">Runs the popup store's open-change sequence for a request and returns whether the store applied it.</param>
    /// <param name="dispatchException">Routes an exception of a request to the part.</param>
    /// <param name="closeSettler">Answers a click on a close part of the popup (<see cref="InteractionsTwin.CloseSettler"/>), for a popup that has such parts.</param>
    public InteractionsFloatingBehavior(IJSRuntime jsRuntime, Func<OpenChangeRequest, Task<bool>> requestOpenChange, Func<Exception, Task> dispatchException, Func<Task>? closeSettler = null)
    {
        this.requestOpenChange = requestOpenChange;
        this.dispatchException = dispatchException;
        InteractionsTwin twin = new(jsRuntime) { CloseSettler = closeSettler };
        twin.RequestHandler = OnRequest;
        attachment = new InteractionsAttachment(twin);
    }

    /// <summary>Gets or sets the session token of the popup.</summary>
    /// <value>The token the popup root cascades.</value>
    public string? SessionToken { get; set; }

    /// <summary>Gets or sets the context of the portal the floating element renders in.</summary>
    /// <value>
    /// The enclosing portal's context, whose move the first attach awaits; <see langword="null"/> outside any portal.
    /// </value>
    public PopupPortalContext? PortalContext { get; set; }

    /// <summary>Gets or sets the popup's close parts, which the handle names to the module.</summary>
    /// <value>The parts, or <see langword="null"/> for a popup without any.</value>
    public CloseParts? CloseParts
    {
        get => closeParts;
        set
        {
            if (ReferenceEquals(closeParts, value))
            {
                return;
            }

            LeaveCloseParts();
            closeParts = value;
            closeParts?.Sender = closePartsSender ??= SendCloseParts;
        }
    }

    /// <summary>Gets or sets the floating element's options.</summary>
    /// <value>The options the part builds each render; compared by value, so an equal record sends nothing.</value>
    public InteractionsFloatingOptions Options { get; set; } = new();

    /// <summary>Gets the number of option records sent to the module since the attach, the attach's included.</summary>
    /// <value>The count, which an unchanged render does not move.</value>
    internal int Sends => attachment.Sends;

    /// <summary>Gets a task that completes when the handle is attached.</summary>
    /// <value>A task that completes after the first interactive render has attached the handle.</value>
    internal Task TwinAttached => attachment.Attached;

    /// <inheritdoc />
    /// <remarks>Releases the floating element's handle and the twin. Idempotent.</remarks>
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        LeaveCloseParts();
        await attachment.DisposeAsync();
    }

    /// <summary>Attaches the handle after the first render that showed the floating element, then sends the options that changed.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The element, or <see langword="null"/> under a substitute callback.</param>
    /// <param name="id">The id the part rendered on its own element.</param>
    /// <returns>A task that completes when the module has the options.</returns>
    public Task AfterRenderAsync(bool enabled, ElementReference? element, string? id)
    {
        if (!enabled)
        {
            return attachment.DetachAsync();
        }

        // ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came": the page has to know a popup's Close as soon as it
        // shows it, so on Server the handle that names it goes right behind the portal's move.
        Task ready = closeParts is null ? PopupPortalContext.WhenMoved(PortalContext) : PopupPortalContext.WhenMoveSent(PortalContext);
        return attachment.SyncAsync(new InteractionsTarget(element, element is null ? id : null, null), Unchanged, BuildOptions, ready);
    }

    private bool Unchanged(InteractionsOptions sent) =>
        string.Equals(sent.SessionToken, SessionToken, StringComparison.Ordinal) && Equals(sent.Floating, Options)
        && string.Equals(sent.CloseParts, CloseParts?.Names, StringComparison.Ordinal);

    private InteractionsOptions BuildOptions() => new() { SessionToken = SessionToken, Floating = Options, CloseParts = CloseParts?.Names };

    // A popup that has been rendered anew may have taken the parts over.
    private void LeaveCloseParts()
    {
        if (closeParts is not null && closeParts.Sender == closePartsSender)
        {
            closeParts.Sender = null;
        }
    }

    // For a close part that renders after the attach; before it, the attach brings the name.
    private Task SendCloseParts() =>
        attachment.SentOptions is not { } sent || Unchanged(sent) ? Task.CompletedTask : attachment.SyncAsync(default, Unchanged, BuildOptions);

    // ADR 04 Amendments 2026-12-04 (gap 14's last case): the request's answer is the store's result.
    private ValueTask<bool> OnRequest(InteractionsRequest request) =>
        InteractionsRequests.RunAsync(requestOpenChange(InteractionsRequests.From(request)), dispatchException);
}
